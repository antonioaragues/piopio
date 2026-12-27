/**
 * AgentDO: one per agent. pi-durable runs inside it through the Agents SDK `PiHarness`, on this
 * object's SQLite. Clients reach it over a hibernatable WebSocket speaking a subset of the
 * Engine Protocol (JSON-RPC 2.0, one message per text frame).
 *
 * Subscriptions live in each connection's attachment, so they survive hibernation. The pi watches
 * behind them are in memory only: after any wake (WebSocket message, alarm, request) the object
 * reopens them and sends each subscriber a `resnapshot`.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, Harness, type Extension } from "@earendil-works/pi-durable";
import { methods, PROTOCOL_VERSION, type TimelineItem, type ContainerRef, type JsonRpcId, type MethodName, type ModelRef, type Params, type Result, type SessionEvent } from "@piopio/protocol";
import { PiHarness, ROOT_SESSION, type PiSession } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { WebSockets } from "agents/websockets";
import { DurableObject } from "cloudflare:workers";
import { Value } from "typebox/value";
import { AppUnavailable, MAC_AWAY, OUTSIDE_PEER, type Envelope, placeExtension, type BridgeAnswer, approvalRules, browserCaller, durableBrowserExtension, remoteAppWords, remoteEventGuests, remoteMcpExtension, webExtension, type RemoteConnector, AGENT_MEMORY_METHODS, AgentConversationView, alwaysLabel, applySelfChange, type SelfChange, buildInput, InputError, memoryMethods, modelOf, routeTo, channelInfo, type ChannelsHost, connectSlack, type Inbound, placeKey, preferChannel, validate, type AgentDefinition, type AgentViewHost, type ConversationWho, type MemoryRecord, type Reminder, type RunRecord } from "@piopio/runtime";
import { AgentHost, defaultAgent, type StoredAgent } from "./agent.js";
import { sameSecret, tokenTag } from "./auth.js";
import { CloudSlack } from "./slack.js";
import { CloudTelegram } from "./telegram.js";
import type { Env } from "./env.js";
import { createCloudModels, defaultModel } from "./models.js";
import { REGISTRY_NAME } from "./registry-do.js";
import { CLOUD_BROWSER_SECTION, cloudBrowser, cloudCheckUrl } from "./browser.js";

/** The Piopio this Worker came from, which its deploy says (`PIOPIO_VERSION`); "dev" without one. */
export const cloudVersion = (env: Env): string => env.PIOPIO_VERSION || "dev";

/** `session`: pi's session id inside the object; `conversation`: what refs call it (`person:<id>`, `run:<id>`). */
type Subscription = { id: string; session: string; conversation?: string; seq: number };
/** Where a ref goes: pi's session, its public name, and the person who writes there (none for a run, which names its run). */
type Target = { session: string; conversation: string; contactId?: string; run?: RunRecord };
/** `owner`: the tag of the owner's token the connection signed in with (`tokenTag`); none before `engine.hello`. */
type ConnState = { owner?: string; subs?: Subscription[] };
type Connection = ReturnType<WebSockets["getConnections"]> extends IterableIterator<infer C> ? C : never;
type ErrorCode = "NOT_FOUND" | "BUSY" | "AUTH" | "INVALID" | "CONFLICT" | "INTERNAL";

class RpcError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
	) {
		super(message);
	}
}

export class AgentDO extends DurableObject<Env> {
	/** Changes on every cold start or wake, so tests can tell a hibernation from a warm object. */
	readonly instanceId = crypto.randomUUID();
	private readonly startedAt = Date.now();
	/** Open conversations by pi session, drawn as the Mac draws them (`@piopio/runtime`'s view). */
	private readonly views = new Map<string, Promise<AgentConversationView>>();
	/** Each subscription's listener on its view, to stop it on unsubscribe. */
	private readonly unlisten = new Map<string, () => void>();
	/** What the views read of the agent; `live` routes approvals, undos and runs to them. */
	private readonly viewHost: AgentViewHost = (() => {
		const self = this;
		return {
			get ref(): ContainerRef {
				return { kind: "agent", id: self.agentId };
			},
			definition: () => self.agentDef!.definition,
			get core() {
				return self.host!.core;
			},
			live: new Set<AgentConversationView>(),
		};
	})();

	/** The agent (spike S7): its definition, and AgentCore on the harness pi opens with. */
	private agentDef?: StoredAgent;
	private host?: AgentHost;
	private hostReady?: Promise<AgentHost>;

	readonly harness = new PiHarness({
		// onWake hands pi's sleeping timers to the object's alarm, so a sleeping task doesn't pin it in memory.
		harness: async ({ storage, context, onWake }) => {
			const registry = createRegistry();
			this.piRegistry = registry;
			// Web search and fetch (K4): the Worker's own fetch, OpenRouter's key, each search's cost toward the budget.
			const web = webExtension({ key: () => this.env.OPENROUTER_API_KEY, onCost: (_model, cost) => void this.addSpend(cost ?? 0) });
			registry.install(web);
			registry.install(CLOUD_PLACE);
			// The browser (K6): Browser Run, driven as a server's Chromium is; acting on a site its setup doesn't allow asks
			// the owner like its other approvals, and the call parks until they answer.
			const browserExt = this.browser ? this.browserExtension() : undefined;
			if (browserExt) registry.install(browserExt);
			const pi = await Harness.open(storage, { models: await createCloudModels(this.env), registry, onWake }, context);
			const model = defaultModel(this.env);
			this.agentDef = (await this.ctx.storage.get<StoredAgent>(AGENT_KEY)) ?? defaultAgent(this.agentId, `${model.provider}:${model.id}`);
			const hostExtensions: Extension[] = [];
			const host: AgentHost = new AgentHost(pi, () => this.withApps(this.agentDef!), this.ctx.storage, context, {
				channels: this.channels,
				// Approvals, undos and runs show in the conversation they belong to, as on the Mac; one that waits is said on
				// the owner's channel too (docs/spec/63 CN10).
				onApproval: (approval) => {
					routeTo.approval(this.viewHost, approval);
					if (approval.status === "pending") this.ctx.waitUntil(host.core.channels.approval(approval).catch((error: unknown) => console.error(`Approvals: ${(error as Error).message}`)));
				},
				words: async (tool, args) => this.apps?.words(tool, args),
				guests: async (tool, args) => (await this.apps?.guests(tool, args)) ?? true,
				onUndo: (undo) => routeTo.undo(this.viewHost, undo),
				onRun: (run) => routeTo.run(this.viewHost, run),
				// It sets itself up (19 S2) up here too: the Mac reads the change and keeps it in the agent's folder.
				extraSpend: (month) => this.spend(month),
				// Apple apps through the owner's Mac (the Mac Bridge, K5); "needs your Mac" at once when it's away.
				place: "cloud",
				// No other agents in this object; an outside agent's question (41 MS3) is answered here, and its answer
				// comes back through deliver to the call waiting for it (askOutside).
				peers: {
					directory: async () => [],
					deliver: async (to, envelope) => {
						if (envelope.mode === "reply" && to.startsWith(OUTSIDE_PEER)) return void this.outsideAsks.get(envelope.requestId ?? "")?.(envelope);
						throw new Error("No other agents here.");
					},
					traceCost: async () => 0,
					sharedBanks: async () => [],
				},
				appTool: async (call) => {
					// Durable Object RPC types refuse the `unknown` args and card: they're JSON, as sent.
					const answer = (await this.env.REGISTRY.getByName(REGISTRY_NAME).appTool(call as never)) as unknown as BridgeAnswer;
					if (answer.unavailable || !answer.result) throw new AppUnavailable(answer.unavailable ?? MAC_AWAY, true);
					return answer.result as never;
				},
				updateSelf: async (change) => {
					let previous: SelfChange = {};
					await this.changeItself((stored) => {
						const next = applySelfChange(stored.definition, stored.instructions, change);
						previous = next.previous;
						return { ...stored, definition: next.definition, instructions: next.instructions };
					}, applySelfChange(this.agentDef!.definition, this.agentDef!.instructions, change).message);
					return previous;
				},
			}, () => {
				// Connected apps (K4): installed as they are now, after the owner connected or removed one.
				if (this.apps) registry.install(this.apps.extension);
				const wantsBrowser = Boolean(browserExt && this.agentDef?.definition.tools.browser);
				return [...hostExtensions, ...(wantsBrowser ? [browserExt!] : []), ...(this.apps ? [this.apps.extension] : [])];
			});
			registry.install(host.core.extension);
			hostExtensions.push(web, CLOUD_PLACE);
			await host.core.configureAll();
			this.host = host;
			return pi;
		},
		defaults: { model: defaultModel(this.env) },
	});

	private piRegistry?: ReturnType<typeof createRegistry>;
	/** Outside agents' questions waiting for their answer (askOutside), by request id. */
	private readonly outsideAsks = new Map<string, (answer: Envelope) => void>();
	/** Its browser (K6): Browser Run, or none on a Worker deployed without the binding. */
	private readonly browser = cloudBrowser(this.env, this.ctx.storage);

	/** The agent's browser tools over Browser Run, one call at a time on its tabs, with the sites its setup allows. */
	private browserExtension(): Extension {
		const call = browserCaller({ tool: (p) => this.browser!.tool(p) }, { kind: "agent", id: this.agentId }, {
			checkUrl: cloudCheckUrl,
			unavailable: "Your cloud's browser isn't available now. Try again later.",
			agent: {
				profile: () => undefined,
				sites: () => {
					const b = this.agentDef?.definition.tools.browser;
					return b?.use === "allowed" ? (b.sites ?? []) : [];
				},
			},
		});
		return durableBrowserExtension(
			call,
			(api, context) => async (request) => {
				const core = this.host?.core;
				if (!core) return { approved: false, reason: "the agent isn't ready" };
				const site = request.site;
				const page = typeof request.args.url === "string" ? request.args.url : undefined;
				return core.safety.ask({ callId: `${api.callId}:site:${site}`, tool: "browser_site", args: { site, ...(page ? { page } : {}) }, key: `browser_site:${site}` }, api as never, context as never) as never;
			},
			CLOUD_BROWSER_SECTION,
		) as unknown as Extension;
	}
	/** The cloud's connected apps (K4) as this agent last read them: their tools, and the approvals their changes need. */
	private apps?: { version: number; extension: Extension; rules: string[]; words: ReturnType<typeof remoteAppWords>; guests: ReturnType<typeof remoteEventGuests> };

	/** Its definition with the apps' approvals: writes, sends and deletes in a connected app ask the owner first. */
	private withApps(stored: StoredAgent): StoredAgent {
		if (!this.apps?.rules.length) return stored;
		const rules = [...new Set([...(stored.definition.policies?.requireApproval ?? []), ...this.apps.rules])];
		return { ...stored, definition: { ...stored.definition, policies: { ...stored.definition.policies, requireApproval: rules } } };
	}

	/** Reads the connected apps again when the registry's list changed since; reconfigures the agent with them. */
	private async refreshApps(): Promise<void> {
		const registry = this.env.REGISTRY.getByName(REGISTRY_NAME);
		const version = await registry.appsVersion();
		if (this.apps?.version === version || (!this.apps && version === 0)) return;
		// Durable Object RPC types refuse a tool's `unknown` input schema: it's JSON, as stored.
		const { apps } = (await registry.apps()) as unknown as { apps: RemoteConnector[] };
		const states = { load: async (id: string) => (await registry.appState(id)) as never, save: (id: string, state: unknown) => registry.saveAppState(id, state) };
		this.apps = { version, extension: remoteMcpExtension(apps, states), rules: approvalRules(apps), words: remoteAppWords(apps, states), guests: remoteEventGuests(apps, states) };
		await this.host?.core.configureAll();
	}

	/** What its web searches cost this month (K4), beside its model's spend, toward its budget. */
	private async spend(month: string): Promise<number> {
		return (await this.ctx.storage.get<number>(`${SPEND_KEY}${month}`)) ?? 0;
	}

	private async addSpend(cost: number): Promise<void> {
		if (!cost) return;
		const key = `${SPEND_KEY}${new Date().toISOString().slice(0, 7)}`;
		await this.ctx.storage.put(key, ((await this.ctx.storage.get<number>(key)) ?? 0) + cost);
	}

	/** The agent's Telegram bot, read by webhook (docs/spec/63 §4, 13 §5.3). */
	readonly telegram: CloudTelegram = (() => {
		const self = this;
		return new CloudTelegram({
			get agentId() {
				return self.agentId;
			},
			storage: this.ctx.storage,
			definition: () => self.agentDef!.definition,
			save: (change, message) =>
				self.changeItself((stored) => {
					change(stored.definition);
					return stored;
				}, message),
			origin: () => self.ctx.storage.get<string>(ORIGIN_KEY),
			channels: async () => (await self.agent()).core.channels,
			answer: async (owed) => (await self.harness.wait(owed.operationId, { session: owed.session })).text,
			waitUntil: (work) => self.ctx.waitUntil(work),
			webhook: (secret) => self.env.REGISTRY.getByName(REGISTRY_NAME).setWebhook(self.agentId, secret),
			...(this.env.PIOPIO_TEST_TELEGRAM_API ? { api: this.env.PIOPIO_TEST_TELEGRAM_API } : {}),
		});
	})();

	/** The agent's Slack app, which the Worker listens to in turns (docs/spec/63 §8.1). */
	readonly slack: CloudSlack = (() => {
		const self = this;
		return new CloudSlack({
			get agentId() {
				return self.agentId;
			},
			env: this.env,
			storage: this.ctx.storage,
			name: () => self.agentDef!.definition.name,
			receive: async (event) => (await self.agent()).core.channels.receive("slack", event),
			stopped: async (why) => (await self.agent()).core.channels.stopped("slack", why),
			waitUntil: (work) => self.ctx.waitUntil(work),
		});
	})();

	/** Its channels from here: Telegram's webhook, and Slack's turns. */
	private readonly channels: ChannelsHost = {
		...this.telegram.channels,
		adapters: [...this.telegram.channels.adapters, this.slack.adapter],
		secrets: (channel) => (channel === "slack" ? this.slack.secrets() : this.telegram.channels.secrets(channel)),
		keep: (channel, secrets, account, pairing) => (channel === "slack" ? (this.slack.keep(secrets, account, pairing) as never) : this.telegram.channels.keep(channel, secrets, account, pairing)),
		connected: async (channel) => {
			if (channel === "slack" && this.agentDef?.definition.channels?.slack) await this.slack.start();
		},
		drop: (channel) => (channel === "slack" ? this.slack.disconnect() : this.telegram.disconnect()),
		pairing: async (channel) => (channel === "slack" ? (await this.slack.state())?.pairing : this.telegram.channels.pairing(channel)),
		paired: (channel) => (channel === "slack" ? this.slack.paired() : this.telegram.channels.paired(channel)),
	};

	/** What a turn heard on Slack for this agent: saved once this returns. False when it isn't here, or has no Slack here. */
	async slackReceive(event: Inbound): Promise<boolean> {
		if ((await this.ctx.storage.get(RETIRED_KEY)) || !(await this.slack.state())) return false;
		await (await this.agent()).core.channels.receive("slack", event);
		return true;
	}

	/** A turn listens for it now, so this object doesn't have to. */
	async slackHeard(): Promise<void> {
		if ((await this.ctx.storage.get(RETIRED_KEY)) || !(await this.slack.state())) return;
		await this.slack.heard();
		await (await this.agent()).core.channels.works("slack");
	}

	/** Slack doesn't take its key any more. */
	async slackStopped(why: string): Promise<void> {
		if ((await this.ctx.storage.get(RETIRED_KEY)) || !(await this.slack.state())) return;
		await this.env.REGISTRY.getByName(REGISTRY_NAME).slackBroken(this.agentId, true);
		await (await this.agent()).core.channels.stopped("slack", why);
	}

	/**
	 * The agent changed its own definition up here (its set-up, a Telegram pairing): saved with the next revision, as
	 * its own change, so the Mac reads it (`agents.status`' `definitionRevision`, then `agents.definition`).
	 */
	private async changeItself(change: (stored: StoredAgent) => StoredAgent, message: string): Promise<void> {
		const next = change(structuredClone(this.agentDef!));
		// Only what this change broke: an agent nobody deployed has the object's name as its id, which a Mac's wouldn't.
		const before = new Set(validate(this.agentDef!.definition).map((e) => `${e.path} ${e.message}`));
		const errors = validate(next.definition).filter((e) => !before.has(`${e.path} ${e.message}`));
		if (errors.length) throw new Error(`That change doesn't validate: ${errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);
		const stored: StoredAgent = { ...next, revision: (this.agentDef!.revision ?? 0) + 1, changedBy: "cloud", message };
		await this.ctx.storage.put(AGENT_KEY, stored);
		this.agentDef = stored;
		await this.host?.core.configureAll();
		for (const view of this.viewHost.live) await view.reloadSettings();
	}

	/** Whether pi is answering anyone: a person's conversation, or the root session. */
	private async working(): Promise<boolean> {
		const people = Object.values(await this.host!.core.people());
		for (const id of [ROOT_SESSION, ...people]) if (await this.harness.session(id).busy()) return true;
		return false;
	}

	/** The agent, once pi is open and its tasks have started (after any wake). */
	async agent(): Promise<AgentHost> {
		this.hostReady ??= (async () => {
			if (await this.ctx.storage.get(RETIRED_KEY)) throw new RpcError("NOT_FOUND", "This agent moved back to the Mac.");
			await this.harness.session().busy(); // opens pi (and the agent, in the factory above)
			await this.refreshApps().catch(() => undefined);
			await this.host!.core.start();
			return this.host!;
		})();
		this.hostReady.catch(() => (this.hostReady = undefined));
		return this.hostReady;
	}

	readonly webSockets = new WebSockets({
		// Our own protocol on the socket: no Agents SDK identity/state frames.
		protocol: false,
		handlers: {
			// The Worker's public address, for the webhooks it sets (Telegram's).
			onConnect: (_connection, ctx) => this.ctx.storage.put(ORIGIN_KEY, new URL(ctx.request.url).origin),
			onMessage: (connection, message) => this.onMessage(connection as Connection, message),
			onClose: (connection) => this.dropSubscriptions(connection as Connection),
		},
	});

	readonly lifecycle = Lifecycle.install(this).use(this.harness).use(this.webSockets);

	/** The tag of the owner's token as the Worker has it now: one per instance, as a changed secret starts a new one. */
	private ownerTagNow?: string;

	private async ownerTag(): Promise<string | undefined> {
		if (!this.env.OWNER_TOKEN) return undefined;
		return (this.ownerTagNow ??= await tokenTag(this.env.OWNER_TOKEN));
	}

	/**
	 * Whether the connection signed in with the owner's token as it is now. One that signed in with another (the token
	 * was changed since, while the socket slept) is closed with 1008 and has to sign in again.
	 */
	private async signedIn(connection: Connection): Promise<boolean> {
		const now = await this.ownerTag();
		const owner = ((connection.state ?? {}) as ConnState).owner;
		if (now && owner && (await sameSecret(owner, now))) return true;
		try {
			connection.close(1008, "The owner token changed. Sign in again.");
		} catch {
			// Already closed.
		}
		return false;
	}

	private get agentId(): string {
		return this.lifecycle.name;
	}

	/** Runs on every cold start and every wake from hibernation, after pi has opened. */
	async onStart(): Promise<void> {
		// Moved back to the Mac: nothing runs here until it's deployed again.
		if (await this.ctx.storage.get(RETIRED_KEY)) return;
		await this.agent();
		this.telegram.resume();
		for (const connection of this.webSockets.getConnections<ConnState>()) {
			// Signed in with a token the Worker no longer has (it was changed while the socket slept): closed.
			if (connection.state?.owner && !(await this.signedIn(connection))) continue;
			const subs = connection.state?.subs ?? [];
			const live: Subscription[] = [];
			for (const sub of subs) {
				try {
					await this.attach(connection, sub);
					live.push(sub);
				} catch {
					// The session is gone; drop the subscription.
				}
			}
			if (live.length !== subs.length) connection.setState({ ...connection.state, subs: live } satisfies ConnState);
			for (const sub of live) {
				const view = await this.views.get(sub.session)!;
				this.send(connection, sub, [{ type: "resnapshot", snapshot: view.snapshot() }]);
			}
		}
	}

	/** Runs once per alarm invocation, after Lifecycle drove the due jobs (PiHarness wakes). */
	async onAlarm(): Promise<void> {
		// The last few alarm times (tests read them: an alarm between an eviction and a reconnect resumed the work).
		await this.ctx.storage.put(ALARMS_KEY, [...((await this.ctx.storage.get<number[]>(ALARMS_KEY)) ?? []), Date.now()].slice(-20));
	}

	async onRequest(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (request.method === "POST" && url.pathname.startsWith("/v1/channels/telegram/")) {
			await this.agent();
			return this.telegram.webhook(request);
		}
		if (this.env.PIOPIO_TEST_HOOKS) {
			if (url.pathname.startsWith("/__test/agent")) return this.agentTestRoute(url, request);
			// Its browser session ends, as Browser Run ends one left unused.
			if (url.pathname === "/__test/browser/lost" && request.method === "POST") {
				this.browser?.close();
				return Response.json({});
			}
			// The Worker's owner token as if it had been changed while sockets slept (a secret change starts a new instance).
			if (url.pathname === "/__test/owner" && request.method === "POST") {
				this.ownerTagNow = await tokenTag(String(((await request.json()) as { token?: unknown }).token ?? ""));
				return Response.json({});
			}
			if (url.pathname === "/__test/status") {
				return Response.json({
					instanceId: this.instanceId,
					startedAt: this.startedAt,
					alarm: await this.ctx.storage.getAlarm(),
					alarms: (await this.ctx.storage.get<number[]>(ALARMS_KEY)) ?? [],
					busy: await (async () => (await this.agent(), this.working()))(),
				});
			}
		}
		return new Response("Not found", { status: 404 });
	}

	/**
	 * Test routes for the agent (spike S7): `say` runs a person's turn the way the engine does (memory recalled
	 * before, retained after); `remind` adds a reminder; `overview` shows runs, upcoming fires and the wake alarm;
	 * `recall` searches memory.
	 */
	private async agentTestRoute(url: URL, request: Request): Promise<Response> {
		const host = await this.agent();
		const core = host.core;
		const body = request.method === "POST" ? ((await request.json()) as Record<string, unknown>) : {};
		switch (url.pathname) {
			case "/__test/agent/say": {
				const contact = String(body.contact ?? "owner");
				const text = String(body.text ?? "");
				const conversation = await core.conversation(contact);
				await core.beforeTurn(contact, conversation.id, text);
				const session = String(conversation.id);
				const receipt = await this.harness.submit(text, { session });
				if (body.wait === false) return Response.json({ session, operationId: receipt.operationId });
				const result = await this.harness.wait(receipt.operationId, { session });
				await core.afterTurn(contact, text, result.text ?? "", { ref: `agent:${this.agentId}` });
				return Response.json({ ...result, session });
			}
			case "/__test/agent/wait": {
				const result = await this.harness.wait(String(body.operationId), { session: String(body.session) });
				return Response.json(result);
			}
			case "/__test/agent/remind": {
				const at = Date.now() + Number(body.inMs ?? 2000);
				await core.proactive.restoreReminder({ id: `r${at.toString(36)}`, prompt: String(body.prompt ?? "Remind me"), at, createdAt: new Date().toISOString(), by: "owner" });
				return Response.json({ at });
			}
			// Its bot's state with what a version before the shared channel layer kept (telegram.ts `State`).
			case "/__test/agent/telegram-before": {
				const { buttons: _new, ...state } = (await this.ctx.storage.get<Record<string, unknown>>("piopio:telegram")) ?? {};
				await this.ctx.storage.put("piopio:telegram", { ...state, ...body });
				return Response.json({});
			}
			case "/__test/agent/overview":
				return Response.json({ ...(await core.proactive.overview()), alarm: await this.ctx.storage.getAlarm(), instanceId: this.instanceId });
			case "/__test/agent/list": {
				const bank = `${this.agentId}/${url.searchParams.get("partition") ?? "owner"}`;
				const fts = this.ctx.storage.sql.exec("SELECT count(*) AS n FROM memory_fts").toArray()[0];
				const triggers = this.ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'trigger'").toArray();
				return Response.json({ records: (await host.memory.list(bank, { limit: 50 })).records, fts, triggers });
			}
			case "/__test/agent/recall": {
				const hits = await host.memory.recall([`${this.agentId}/owner`], url.searchParams.get("q") ?? "", { budgetTokens: 400 });
				return Response.json({ hits });
			}
			default:
				return new Response("Not found", { status: 404 });
		}
	}

	// ── Outside agents (docs/spec/41 MS3), from the registry's MCP server ──

	/**
	 * An outside agent's question (`ask_agent`), in the grant's own conversation with this agent (`agent:outside:<grant>`):
	 * it comes as a message from that client, like another agent's, so the agent knows it isn't the owner's words (41 §8)
	 * and its memory there is the shared part only. The answer, or none when it takes longer than `waitMs` (it lands in
	 * that conversation, where read_conversation finds it); `problem` when the agent can't take it (paused, out of budget) or
	 * couldn't answer (its model failed), with what that cost.
	 */
	async askOutside(input: { grantId: string; client: string; message: string; waitMs: number }): Promise<{ answer?: string; costUsd?: number; problem?: string }> {
		const core = (await this.agent()).core;
		await this.refreshApps().catch(() => undefined);
		const id = `amsg_${crypto.randomUUID().slice(0, 12)}`;
		const envelope: Envelope = {
			id,
			mode: "ask",
			from: { id: `${OUTSIDE_PEER}${input.grantId}`, name: input.client },
			to: { id: this.agentId, name: this.agentDef!.definition.name },
			text: `[From ${input.client}, an outside agent working for the user]\n${input.message}`,
			traceId: `tr_${crypto.randomUUID().slice(0, 12)}`,
			hop: 1,
			requestId: id,
			at: new Date().toISOString(),
		};
		let timer: ReturnType<typeof setTimeout> | undefined;
		const answered = new Promise<Envelope | undefined>((resolve) => {
			this.outsideAsks.set(id, resolve);
			timer = setTimeout(() => resolve(undefined), input.waitMs);
		});
		try {
			try {
				await core.peers.receive(envelope);
			} catch (error) {
				return { problem: (error as Error).message };
			}
			const answer = await answered;
			if (answer === undefined) return {};
			const costUsd = (await core.peers.logs()).find((l) => l.id === id && l.side === "in")?.costUsd;
			return { ...(answer.failed ? { problem: answer.text } : { answer: answer.text }), ...(costUsd ? { costUsd } : {}) };
		} finally {
			clearTimeout(timer);
			this.outsideAsks.delete(id);
		}
	}

	/** The grant's conversation with this agent, as its view draws it; undefined when the client never asked anything. */
	async outsideConversation(input: { grantId: string; client: string }): Promise<{ items: TimelineItem[]; working: boolean } | undefined> {
		const core = (await this.agent()).core;
		const peer = `${OUTSIDE_PEER}${input.grantId}`;
		if (!(await core.peers.logs()).some((l) => l.side === "in" && l.from.id === peer)) return undefined;
		const conversation = await core.agentConversation(peer);
		const view = await new AgentConversationView(this.viewHost, { peer: { id: peer, name: input.client } }, conversation, () => this.modelRef()).start();
		try {
			return { items: [...view.snapshot().items], working: await this.harness.session(String(conversation.id)).busy() };
		} finally {
			await view.stop();
		}
	}

	// ── Engine Protocol over the socket ───────────────────────────────────

	private async onMessage(connection: Connection, message: unknown): Promise<void> {
		let id: JsonRpcId | undefined;
		try {
			if (typeof message !== "string") throw new RpcError("INVALID", "Binary frames are not supported.");
			const request = JSON.parse(message) as { jsonrpc?: string; id?: JsonRpcId; method?: string; params?: unknown };
			id = request.id;
			const result = await this.dispatch(connection, String(request.method), request.params ?? {});
			if (id !== undefined) connection.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
		} catch (error) {
			if (id === undefined) return;
			const code: ErrorCode = error instanceof RpcError ? error.code : "INTERNAL";
			const rpcCode = code === "INVALID" ? -32602 : code === "NOT_FOUND" && error instanceof RpcError && error.message.startsWith("Unknown method") ? -32601 : -32000;
			if (connection.readyState !== WebSocket.OPEN) return;
			connection.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code: rpcCode, message: error instanceof Error ? error.message : String(error), data: { code } } }));
		}
	}

	private async dispatch(connection: Connection, method: string, params: unknown): Promise<unknown> {
		if (!SUPPORTED.has(method)) throw new RpcError("NOT_FOUND", `Unknown method ${method}`);
		const schema = methods[method as MethodName].params;
		if (!Value.Check(schema, params)) {
			const first = [...Value.Errors(schema, params)][0];
			throw new RpcError("INVALID", `Invalid params for ${method}${first ? `: ${first.instancePath || "/"} ${first.message}` : ""}`);
		}
		const state = (connection.state ?? {}) as ConnState;
		if (method === "engine.hello") {
			const p = params as Params<"engine.hello">;
			if (!this.env.OWNER_TOKEN || !(await sameSecret(p.token, this.env.OWNER_TOKEN))) throw new RpcError("AUTH", "Bad owner token.");
			connection.setState({ ...state, owner: (await this.ownerTag())! } satisfies ConnState);
			const model = defaultModel(this.env);
			return {
				engineId: `cloud:${this.agentId}`,
				kind: "cloud",
				version: cloudVersion(this.env),
				protocolVersion: PROTOCOL_VERSION,
				capabilities: { runtimes: ["agent"], models: [`${model.provider}/${model.id}`], tools: ["web", "apps", "mac-apps", "slack", ...(this.browser ? (["browser"] as const) : [])] },
			} satisfies Result<"engine.hello">;
		}
		if (!state.owner) throw new RpcError("AUTH", "Call engine.hello first.");
		if (!(await this.signedIn(connection))) throw new RpcError("AUTH", "The owner token changed. Sign in again.");

		switch (method as MethodName) {
			// Live View (30 §4.2): its Browser Run tab streamed to the Mac that asked, which can take it over (a sign-in).
			case "browser.liveStart": {
				if (!this.browser) throw new RpcError("INVALID", "Your cloud has no browser: click Update in Settings › Cloud.");
				const send = (m: string, p: unknown) => {
					if (connection.readyState === WebSocket.OPEN) connection.send(JSON.stringify({ jsonrpc: "2.0", method: m, params: p }));
				};
				const view = await this.browser.live({ ref: { kind: "agent", id: this.agentId } }, (frame) => send("browser.liveFrame", { liveId: view.id, ...frame }), {
					checkUrl: cloudCheckUrl,
					onEnd: () => send("browser.liveEnded", { liveId: view.id }),
				});
				this.liveViews.set(view.id, connection.id);
				return { liveId: view.id } satisfies Result<"browser.liveStart">;
			}
			case "browser.liveInput": {
				const p = params as Params<"browser.liveInput">;
				const view = this.browser?.liveView(p.liveId);
				if (!view) throw new RpcError("NOT_FOUND", "That Live View has ended.");
				const problem = await view.input(p.event as never);
				return (problem ? { problem } : {}) satisfies Result<"browser.liveInput">;
			}
			case "browser.liveStop": {
				const p = params as Params<"browser.liveStop">;
				await this.browser?.liveView(p.liveId)?.stop();
				this.liveViews.delete(p.liveId);
				return {};
			}
			case "engine.status": {
				let subscriptions = 0;
				for (const c of this.webSockets.getConnections<ConnState>()) subscriptions += c.state?.subs?.length ?? 0;
				return {
					uptimeMs: Date.now() - this.startedAt,
					openSessions: this.views.size,
					subscriptions,
					runtime: "Cloudflare Workers (workerd)",
					memoryMB: 0, // not observable from inside a Worker
					dataPath: `Durable Object ${this.ctx.id.toString().slice(0, 12)}…`,
				} satisfies Result<"engine.status">;
			}
			case "sessions.subscribe": {
				const p = params as Params<"sessions.subscribe">;
				const { session, conversation } = await this.target(p.ref);
				const sub: Subscription = { id: `sub_${crypto.randomUUID().slice(0, 8)}`, session, conversation, seq: 0 };
				const view = await this.attach(connection, sub);
				connection.setState({ ...state, subs: [...(state.subs ?? []), sub] } satisfies ConnState);
				return { subscriptionId: sub.id, snapshot: view.snapshot() } satisfies Result<"sessions.subscribe">;
			}
			case "sessions.unsubscribe": {
				const p = params as Params<"sessions.unsubscribe">;
				const sub = state.subs?.find((s) => s.id === p.subscriptionId);
				if (sub) {
					this.unlisten.get(sub.id)?.();
					this.unlisten.delete(sub.id);
					connection.setState({ ...state, subs: state.subs!.filter((s) => s.id !== sub.id) } satisfies ConnState);
				}
				return {};
			}
			case "sessions.submit": {
				const p = params as Params<"sessions.submit">;
				const target = await this.target(p.ref);
				if (!target.contactId) throw new RpcError("INVALID", "A run's conversation is read-only.");
				const busy = await this.harness.session(target.session).busy();
				if (busy && p.whenBusy === "reject") throw new RpcError("BUSY", "The agent is busy.");
				await this.refreshApps().catch(() => undefined);
				const whenBusy = p.whenBusy === "steer" ? "steer" : "followUp";
				const started = await this.say(target, p.input.text, { whenBusy, ...(p.clientRequestId ? { operationId: p.clientRequestId } : {}) }, p.input.attachments);
				return { accepted: true, disposition: busy && started !== undefined ? "queued" : "started" } satisfies Result<"sessions.submit">;
			}
			case "agents.runs": {
				// The agent's runs, held messages and what's next (06 PR1), as the Mac's Runs tab reads them.
				const p = params as Params<"agents.runs">;
				this.ownAgent(p.ref);
				const o = await (await this.agent()).core.proactive.overview();
				const iso = (t: number | undefined) => (t === undefined ? undefined : new Date(t).toISOString());
				return {
					runs: o.runs.map((r) => ({ id: r.id, kind: r.kind, source: r.source, prompt: r.prompt, firedAt: r.firedAt, status: r.status, sent: r.sent, ...(r.summary ? { summary: r.summary } : {}), ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}) })),
					outbox: o.outbox.map((m) => ({ id: m.id, to: m.to, text: m.text, notBefore: iso(m.notBefore)!, reason: m.reason })),
					upcoming: o.upcoming.map((u) => ({ id: u.id, kind: u.kind, label: u.label, ...(u.next !== undefined ? { next: iso(u.next)! } : {}), ...(u.cron ? { cron: u.cron } : {}) })),
				} satisfies Result<"agents.runs">;
			}
			case "agents.runNow": {
				// Run now (06 §6): a schedule of its definition, or any prompt.
				const p = params as Params<"agents.runNow">;
				this.ownAgent(p.ref);
				const core = (await this.agent()).core;
				let run;
				if (p.scheduleId) {
					const s = (this.agentDef!.definition.schedules ?? []).find((x) => x.id === p.scheduleId);
					if (!s) throw new RpcError("NOT_FOUND", `No schedule “${p.scheduleId}”.`);
					run = await core.proactive.startRun("manual", p.trial ? "trial" : s.id, s.prompt, s.deliverTo);
				} else {
					if (!p.prompt?.trim()) throw new RpcError("INVALID", "Give a schedule or a prompt.");
					run = await core.proactive.startRun("manual", p.trial ? "trial" : "manual", p.prompt.trim());
				}
				return { runId: run.id } satisfies Result<"agents.runNow">;
			}
			case "agents.pause": {
				const p = params as Params<"agents.pause">;
				this.ownAgent(p.ref);
				await (await this.agent()).core.safety.setPaused(p.paused);
				return {} satisfies Result<"agents.pause">;
			}
			case "agents.decide": {
				const p = params as Params<"agents.decide">;
				this.ownAgent(p.ref);
				try {
					const a = await (await this.agent()).core.safety.decide(p.approvalId, { approve: p.approve, ...(p.args && typeof p.args === "object" ? { args: p.args as never } : {}), ...(p.ask ? { ask: p.ask } : {}), ...(p.always ? { always: true } : {}), ...(p.reason ? { reason: p.reason } : {}) });
					return { status: a.status } satisfies Result<"agents.decide">;
				} catch (error) {
					throw new RpcError("INVALID", (error as Error).message);
				}
			}
			case "agents.undo": {
				const p = params as Params<"agents.undo">;
				this.ownAgent(p.ref);
				try {
					await (await this.agent()).core.safety.undo(p.undoId);
				} catch (error) {
					throw new RpcError("INVALID", (error as Error).message);
				}
				return {} satisfies Result<"agents.undo">;
			}
			case "agents.status": {
				const p = params as Params<"agents.status">;
				this.ownAgent(p.ref);
				const host = await this.agent();
				const safety = await host.core.safety.status();
				const next = (await host.core.proactive.overview()).upcoming.map((u) => u.next).filter((n): n is number => typeof n === "number").sort((a, b) => a - b)[0];
				return { ...safety, ...(next && !safety.paused ? { nextRun: new Date(next).toISOString() } : {}), definitionRevision: this.agentDef!.revision ?? 0 } satisfies Result<"agents.status">;
			}
			case "inbox.list":
				return this.inbox();
			case "inbox.read": {
				const p = params as Params<"inbox.read">;
				const mine = p.items.filter((i) => i.agentId === this.agentId).map((i) => i.id);
				if (mine.length) await (await this.agent()).core.safety.markRead(mine);
				return {} satisfies Result<"inbox.read">;
			}
			case "agents.deploy":
				return this.deploy(params as Params<"agents.deploy">);
			case "agents.export":
				return this.exportAgent(params as Params<"agents.export">);
			case "agents.definition": {
				const p = params as Params<"agents.definition">;
				this.ownAgent(p.ref);
				await this.agent();
				const a = this.agentDef!;
				return { definition: a.definition, instructions: a.instructions, revision: a.revision ?? 0, changedBy: a.changedBy ?? "mac", ...(a.message ? { message: a.message } : {}) } satisfies Result<"agents.definition">;
			}
			case "channels.status":
			case "channels.slackKeys":
			case "channels.disconnect":
			case "channels.approve":
			case "channels.prefer":
			case "channels.letIn":
			case "channels.answerIn":
				return this.channel(method as MethodName, params);
			case "agents.retire":
				return this.retire(params as Params<"agents.retire">);
			case "agents.conversations": {
				const p = params as Params<"agents.conversations">;
				this.ownAgent(p.ref);
				const people = await (await this.agent()).core.people();
				return {
					people: [
						...this.agentDef!.definition.contacts.map((c) => ({ contactId: c.id, name: c.name, role: c.role, conversationId: `person:${c.id}`, started: people[c.id] !== undefined })),
						// The channels it has answered in, to read what was said there.
						...(this.agentDef!.definition.channels?.slack?.places ?? []).map((p) => ({ contactId: placeKey("slack", p.id), name: p.name, role: "place" as const, conversationId: `person:${placeKey("slack", p.id)}`, started: true })).filter((p) => people[p.contactId] !== undefined),
					],
				} satisfies Result<"agents.conversations">;
			}
			case "memory.list":
			case "memory.add":
			case "memory.forget":
			case "memory.update":
			case "memory.history":
			case "memory.recall": {
				// The agent's memory views on the Mac (30 §13): only this agent's banks, from its own provider here.
				const p = params as Params<"memory.list">;
				if (!p.bank.startsWith(`${this.agentId}/`)) throw new RpcError("NOT_FOUND", `This socket serves agent ${this.agentId}'s memory.`);
				const memory = (await this.agent()).memory;
				const name = method.slice("memory.".length) as keyof typeof memoryMethods;
				try {
					return await (memoryMethods[name] as (m: typeof memory, p: unknown) => Promise<unknown>)(memory, params);
				} catch (error) {
					throw new RpcError("INVALID", (error as Error).message);
				}
			}
			case "sessions.abort": {
				const p = params as Params<"sessions.abort">;
				await this.harness.session((await this.target(p.ref)).session).abort();
				return {};
			}
			default:
				throw new RpcError("NOT_FOUND", `Unknown method ${method}`);
		}
	}

	/** This agent's Inbox (06 §12), shaped as the Mac's `inbox.list` so the Mac's engine merges it with its own. */
	private async inbox(): Promise<Result<"inbox.list">> {
		const core = (await this.agent()).core;
		const def = this.agentDef!.definition;
		const ref = { kind: "agent" as const, id: this.agentId };
		const items: Result<"inbox.list">["items"] = [];
		for (const e of await core.safety.entries()) {
			const a = e.approval;
			items.push({
				id: e.id,
				agent: ref,
				agentName: def.name,
				...(def.avatar ? { avatar: def.avatar } : {}),
				kind: e.kind,
				at: e.at,
				title: e.title,
				body: e.body,
				needsYou: e.needsYou && (a ? true : !e.read),
				read: e.read ?? false,
				...(e.conversation ? { conversationId: e.conversation } : {}),
				...(a
					? {
							approval: {
								kind: "approval" as const,
								id: `approval:${a.id}`,
								at: a.requestedAt,
								approvalId: a.id,
								tool: a.tool,
								title: a.title,
								args: a.args,
								...(a.ask ? { ask: a.ask } : {}),
								status: a.status,
								...(a.editedArgs ? { editedArgs: a.editedArgs } : {}),
								...(a.reason ? { reason: a.reason } : {}),
								expiresAt: new Date(a.expiresAt).toISOString(),
								always: alwaysLabel(a.key, def),
							},
						}
					: {}),
			});
		}
		items.sort((x, y) => y.at.localeCompare(x.at));
		return { count: (await core.safety.status()).inbox, items };
	}

	// ── Moving between the Mac and the cloud (docs/spec/30 §3.2, K1) ───────

	/**
	 * The Mac sends the agent up as data: its definition and instructions, and on a move its memory, reminders and
	 * Telegram bot. The definition is checked first; nothing is stored when it doesn't validate.
	 */
	private async deploy(p: Params<"agents.deploy">): Promise<Result<"agents.deploy">> {
		this.ownAgent(p.ref);
		const definition = p.definition as AgentDefinition;
		const errors = validate(definition);
		if (errors.length) throw new RpcError("INVALID", `The definition doesn't validate: ${errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);
		if (definition.id !== this.agentId) throw new RpcError("INVALID", `This object is agent ${this.agentId}, not ${definition.id}.`);
		const before = (await this.ctx.storage.get(RETIRED_KEY)) ? undefined : await this.ctx.storage.get<StoredAgent>(AGENT_KEY);
		// An edit made on the Mac before it read the agent's own latest change would undo it without anyone seeing.
		if (p.baseRevision !== undefined && before?.changedBy === "cloud" && (before.revision ?? 0) > p.baseRevision) {
			throw new RpcError("CONFLICT", `${before.definition.name} changed itself in your cloud since (${before.message ?? "a change"}). Its definition on the Mac is being updated; make your change again.`);
		}
		await this.ctx.storage.delete(RETIRED_KEY);
		const stored: StoredAgent = { definition, instructions: p.instructions, revision: (before?.revision ?? 0) + 1, changedBy: "mac" };
		await this.ctx.storage.put(AGENT_KEY, stored);
		this.agentDef = stored;
		const host = await this.agent();
		await host.core.configureAll();
		const lines: string[] = [];
		if (p.memory?.length) {
			for (const r of p.memory) await host.memory.retain(`${this.agentId}/${r.partition}`, { content: r.text, kind: r.kind as MemoryRecord["kind"], createdBy: r.createdBy, at: r.at, ...(r.tags ? { tags: r.tags } : {}), ...(r.pinned ? { pinned: true } : {}) });
			lines.push(`Memory: ${p.memory.length} ${p.memory.length === 1 ? "record" : "records"}.`);
		}
		let reminders = 0;
		for (const r of (p.reminders ?? []) as Reminder[]) {
			try {
				await host.core.proactive.restoreReminder(r);
				reminders++;
			} catch {
				// its moment passed on the way
			}
		}
		if (reminders) lines.push(`Reminders: ${reminders}.`);
		if (p.telegram) lines.push(await host.core.channels.connect("telegram", { bot: p.telegram.token }, true));
		if (p.slack) {
			this.slack.startFrom(p.slack.cursor);
			// Slack can't be asked now: it's moved all the same, and Setup says how to connect it again.
			await host.core.channels.attach("slack", { bot: p.slack.bot, app: p.slack.app }, { moved: true }).catch((error: unknown) => host.core.channels.stopped("slack", (error as Error).message));
		}
		const deployedAt = new Date().toISOString();
		await this.env.REGISTRY.getByName(REGISTRY_NAME).put({ id: this.agentId, name: definition.name, ...(definition.avatar ? { avatar: definition.avatar } : {}), ...(definition.description ? { description: definition.description } : {}), deployedAt });
		return { deployedAt, lines, revision: stored.revision! };
	}

	/** Its channels, from Setup on the Mac (docs/spec/63 §4.4). */
	private async channel(method: MethodName, params: unknown): Promise<unknown> {
		const { agent } = params as { agent: string };
		if (agent !== this.agentId) throw new RpcError("INVALID", `This object is agent ${this.agentId}, not ${agent}.`);
		const channels = (await this.agent()).core.channels;
		const def = () => this.agentDef!.definition;
		try {
			switch (method) {
				case "channels.status":
					// Signing in to Slack is the Mac's: it adds its own.
					return { ...channelInfo(def(), await channels.status()), workspaces: [] } satisfies Result<"channels.status">;
				case "channels.slackKeys": {
					const p = params as Params<"channels.slackKeys">;
					return (await connectSlack(channels, p.keys, p.owner)) satisfies Result<"channels.slackKeys">;
				}
				case "channels.disconnect":
					await channels.disconnect((params as Params<"channels.disconnect">).channel);
					return {};
				case "channels.approve": {
					const p = params as Params<"channels.approve">;
					if (!def().channels?.[p.channel]) throw new Error("It isn't connected there.");
					await channels.approveFrom(p.channel, p.on);
					return {};
				}
				case "channels.prefer": {
					const change = preferChannel(def(), (params as Params<"channels.prefer">).channel);
					await this.changeItself((stored) => (change(stored.definition), stored), "Where it writes first");
					return {};
				}
				case "channels.letIn": {
					const p = params as Params<"channels.letIn">;
					await channels.letIn(p.channel, p.person);
					return {};
				}
				default: {
					const p = params as Params<"channels.answerIn">;
					await channels.answerIn(p.channel, p.place, p.on);
					return {};
				}
			}
		} catch (error) {
			throw error instanceof RpcError ? error : new RpcError("INVALID", (error as Error).message);
		}
	}

	/** Everything the Mac needs to run the agent again: read only, so a failed save on the Mac loses nothing here. */
	private async exportAgent(p: Params<"agents.export">): Promise<Result<"agents.export">> {
		this.ownAgent(p.ref);
		const host = await this.agent();
		const memory: Result<"agents.export">["memory"] = [];
		const prefix = `${this.agentId}/`;
		for (const { bank } of host.memory.banks().filter((b) => b.bank.startsWith(prefix))) {
			let cursor: string | undefined;
			do {
				const page = await host.memory.list(bank, { limit: 200, ...(cursor ? { cursor } : {}) });
				for (const r of page.records) {
					if (r.endedAt) continue;
					memory.push({ partition: bank.slice(prefix.length), text: r.text, kind: r.kind, createdBy: r.createdBy, at: r.at, ...(r.tags?.length ? { tags: r.tags } : {}), ...(r.pinned ? { pinned: true } : {}) });
				}
				cursor = page.cursor;
			} while (cursor);
		}
		const token = await this.telegram.token();
		const slack = await this.slack.pack();
		const conversations = await host.core.carryOut();
		return { definition: this.agentDef!.definition, instructions: this.agentDef!.instructions, memory, reminders: await host.core.proactive.reminders(), ...(token ? { telegram: { token } } : {}), ...(slack ? { slack } : {}), conversations };
	}

	/** The agent moved to the Mac: its bot's webhook stops, it leaves the registry, and its data here is deleted. */
	private async retire(p: Params<"agents.retire">): Promise<Result<"agents.retire">> {
		this.ownAgent(p.ref);
		if (!(await this.ctx.storage.get(RETIRED_KEY))) await this.agent();
		await this.telegram.disconnect();
		await this.slack.disconnect();
		await this.env.REGISTRY.getByName(REGISTRY_NAME).remove(this.agentId);
		this.hostReady = undefined;
		this.host = undefined;
		for (const view of this.views.values()) await (await view.catch(() => undefined))?.stop();
		this.views.clear();
		this.unlisten.clear();
		await this.harness.dispose();
		for (const connection of this.webSockets.getConnections<ConnState>()) connection.setState({ ...(connection.state?.owner ? { owner: connection.state.owner } : {}) } satisfies ConnState);
		await this.ctx.storage.deleteAlarm();
		await this.ctx.storage.deleteAll();
		await this.ctx.storage.put(RETIRED_KEY, new Date().toISOString());
		this.agentDef = undefined;
		// deleteAll also dropped the tables the Agents SDK made when this instance started (cf_agents_jobs, …), and
		// it remembers having made them: a deploy into this same instance would fail on the first message. So the
		// object restarts once the answer is out, and the next request starts a fresh instance that makes them again.
		setTimeout(() => this.ctx.abort("Retired: restarting with empty storage"), 50);
		return {};
	}

	// ── Subscriptions ─────────────────────────────────────────────────────

	/**
	 * The agent's own model, read as the runtime runs it ("provider:id", or a bare OpenRouter id as the Mac saves them),
	 * else the Worker's default. A bare id once read as no model, so the composer named the default (Haiku) while the
	 * agent answered with its own.
	 */
	private modelRef(): ModelRef {
		const id = this.agentDef?.definition.models.default;
		if (!id) return defaultModel(this.env);
		const { provider, modelId } = modelOf(id);
		return { provider, id: modelId };
	}

	private ownAgent(ref: Params<"sessions.subscribe">["ref"]): void {
		if (ref.kind !== "agent" || ref.id !== this.agentId) throw new RpcError("NOT_FOUND", `This socket serves agent ${this.agentId}.`);
	}

	/**
	 * Where a ref goes, as on the Mac: `person:<id>` is that person's conversation with the agent (the owner's when the
	 * ref names none), the one its runs write to and its memory follows; `run:<id>` is an automatic run's, read-only.
	 */
	private async target(ref: Params<"sessions.subscribe">["ref"]): Promise<Target> {
		this.ownAgent(ref);
		const core = (await this.agent()).core;
		const def = this.agentDef!.definition;
		const owner = def.contacts.find((c) => c.role === "owner")?.id ?? "owner";
		const conversation = ref.conversationId ?? `person:${owner}`;
		if (conversation.startsWith("person:")) {
			const contactId = conversation.slice("person:".length);
			if (!core.contact(contactId)) throw new RpcError("NOT_FOUND", `${def.name} has no contact ${contactId}.`);
			return { session: String((await core.conversation(contactId)).id), conversation, contactId };
		}
		if (conversation.startsWith("run:")) {
			const run = (await core.proactive.overview()).runs.find((r) => r.id === conversation.slice("run:".length));
			if (!run?.conversationId) throw new RpcError("NOT_FOUND", `No run ${conversation.slice("run:".length)}.`);
			return { session: String(run.conversationId), conversation, run };
		}
		throw new RpcError("NOT_FOUND", "A conversation is person:<contact id> or run:<run id>.");
	}

	/**
	 * A person's message, as the Mac's agent runtime takes it: /pause, /resume and messages while paused or out of
	 * budget answer without a turn; otherwise memory is recalled before, and what was said is kept once it's answered.
	 * False when no turn started.
	 */
	private async say(target: Target, text: string, options: { whenBusy: "followUp" | "steer"; operationId?: string }, attachments: Params<"sessions.submit">["input"]["attachments"] = []): Promise<{ operationId: string; session: string } | undefined> {
		// What was attached goes in the message as on the Mac (images as image blocks, files as tagged text); checked
		// before anything else, so a message that can't go changes nothing.
		let input;
		try {
			input = buildInput(text, attachments);
		} catch (error) {
			if (error instanceof InputError) throw new RpcError("INVALID", error.message);
			throw error;
		}
		const core = (await this.agent()).core;
		const contactId = target.contactId!;
		// The owner pasting a bot token connects Telegram there, and it never reaches the model or the transcript.
		if (await core.intercept(contactId, text)) return undefined;
		await core.beforeTurn(contactId, Number(target.session) as never, text).catch(() => undefined);
		const receipt = await this.harness.submit(input.content as never, { session: target.session, ...options, ...(input.entry ? { entry: input.entry as never } : {}) });
		// What follows the answer (its memory, the budget) is the agent's own durable task (@piopio/runtime, `turnEnded`):
		// it runs after the reply and an eviction doesn't lose it.
		return { operationId: receipt.operationId, session: target.session };
	}

	/** Opens (or reuses) the session's view and routes its events to `sub` on `connection`. */
	private async attach(connection: Connection, sub: Subscription): Promise<AgentConversationView> {
		let opening = this.views.get(sub.session);
		if (!opening) {
			opening = (async () => {
				const target = await this.target({ kind: "agent", id: this.agentId, ...(sub.conversation ? { conversationId: sub.conversation } : {}) });
				const who: ConversationWho = target.run ? { run: target.run } : { contactId: target.contactId! };
				const conversation = await (await this.agent()).pi.conversation(Number(sub.session) as never, BACKGROUND_CONTEXT);
				if (!conversation) throw new Error("its conversation is gone");
				return new AgentConversationView(this.viewHost, who, conversation, () => this.modelRef()).start();
			})();
			opening.catch(() => this.views.delete(sub.session));
			this.views.set(sub.session, opening);
		}
		let view: AgentConversationView;
		try {
			view = await opening;
		} catch (error) {
			throw new RpcError("NOT_FOUND", `No session ${sub.session}: ${error instanceof Error ? error.message : String(error)}`);
		}
		this.unlisten.get(sub.id)?.();
		this.unlisten.set(sub.id, view.onEvents((events) => this.send(connection, sub, events)));
		return view;
	}

	private send(connection: Connection, sub: Subscription, events: SessionEvent[]): void {
		// Events go only to a connection signed in with the owner's token as it is now (`signedIn` closes the others).
		if (this.ownerTagNow !== undefined && ((connection.state ?? {}) as ConnState).owner !== this.ownerTagNow) return;
		sub.seq += 1;
		connection.send(JSON.stringify({ jsonrpc: "2.0", method: "session.events", params: { subscriptionId: sub.id, seq: sub.seq, events } }));
		// Persist the sequence number so it continues after hibernation.
		const state = (connection.state ?? {}) as ConnState;
		connection.setState({ ...state, subs: (state.subs ?? []).map((s) => (s.id === sub.id ? { ...s, seq: sub.seq } : s)) } satisfies ConnState);
	}

	/** Live Views under way, with the connection each streams to (stopped when it closes). */
	private readonly liveViews = new Map<string, string>();

	private async dropSubscriptions(connection: Connection): Promise<void> {
		for (const [id, owner] of [...this.liveViews]) {
			if (owner !== connection.id) continue;
			this.liveViews.delete(id);
			void this.browser?.liveView(id)?.stop();
		}
		const subs = ((connection.state ?? {}) as ConnState).subs ?? [];
		for (const sub of subs) {
			const opening = this.views.get(sub.session);
			const view = await opening?.catch(() => undefined);
			this.unlisten.get(sub.id)?.();
			this.unlisten.delete(sub.id);
			if (!view) continue;
			// The last subscriber of this conversation left: stop following it.
			const others = [...this.webSockets.getConnections<ConnState>()].some((c) => c !== connection && (c.state?.subs ?? []).some((s) => s.session === sub.session));
			if (!others && this.views.get(sub.session) === opening) {
				this.views.delete(sub.session);
				await view.stop();
			}
		}
	}
}

/** Where it runs and what that means (K4), in the words a server's agents get too. */
const CLOUD_PLACE = placeExtension("cloud");

const ALARMS_KEY = "piopio:alarms";
const SPEND_KEY = "piopio:spend:";
const ORIGIN_KEY = "piopio:origin";
const AGENT_KEY = "piopio:agent";
/** Set when the agent moved back to the Mac (everything else was deleted). */
const RETIRED_KEY = "piopio:retired";

const SUPPORTED = new Set<string>([...AGENT_MEMORY_METHODS, "engine.hello", "engine.status", "sessions.subscribe", "sessions.unsubscribe", "sessions.submit", "sessions.abort", "agents.runs", "agents.conversations", "agents.deploy", "agents.export", "agents.definition", "agents.retire", "agents.runNow", "agents.pause", "agents.decide", "agents.undo", "agents.status", "inbox.list", "inbox.read", "browser.liveStart", "browser.liveInput", "browser.liveStop", "channels.status", "channels.slackKeys", "channels.disconnect", "channels.approve", "channels.prefer", "channels.letIn", "channels.answerIn"]);
