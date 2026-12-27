/**
 * RegistryDO (docs/spec/30 §8, K1): one object, named "registry", that knows which agents live in this Worker. An
 * AgentDO adds itself when the Mac deploys it and removes itself when it's retired; `GET /v1/agents` reads the list.
 * Durable Objects can't be enumerated, so without it a reinstalled Mac (or the phone, K3) couldn't find its agents.
 * Later phases keep routing, deploy history and the Mac Bridge's connection here too. It also serves outside agents
 * (docs/spec/41 MS3): the MCP server and its sign-in, its grants and tokens in this object's SQLite.
 */
import { DurableObject } from "cloudflare:workers";
import { BridgeCalls, PHONE_MESSAGE_BYTES, PhoneGateway, phoneNotify, type BridgeAnswer, type BridgeCall, type GatewayAnswer, type GatewayPhone, type RemoteConnector } from "@piopio/runtime";
import { outsideOwns } from "@piopio/runtime/outside-agents";
import { cloudVersion } from "./agent-do.js";
import { bearer, sameSecret } from "./auth.js";
import type { Env } from "./env.js";
import type { SlackListener } from "./slack.js";
import { WorkerOutside } from "./outside/server.js";
import { OutsideStore } from "./outside/store.js";

/** `description`: what it does (its definition's line), for outside agents' list_agents; absent on agents deployed before. */
export type RegisteredAgent = { id: string; name: string; avatar?: string; description?: string; deployedAt: string };

export type RegisteredChat = { id: string; title: string; movedAt: string };

const PREFIX = "agent:";
const CHAT = "chat:";
const APP = "app:";
const APP_STATE = "appstate:";
const APPS_VERSION = "apps:version";
const WEBHOOK = "webhook:";
const SLACK = "slack:";
const SLACK_CURSOR = "slackcursor:";
const SLACK_TURN = "slackturn";

const PHONE = "phone:";
const PHONE_CODE = "phonecode";

const BRIDGE_TAG = "bridge";
/** Every phone's socket; each also has `phone:<id>` and `conn:<id of the socket>`. */
const PHONE_TAG = "phones";

export class RegistryDO extends DurableObject<Env> {
	/** Calls sent to the Mac, waiting for its answer (in memory: a call keeps the object awake while it waits). */
	private readonly calls = new BridgeCalls();

	/** Outside agents' MCP server (docs/spec/41 MS3): off until the owner turns it on from their Mac. */
	private readonly outside = new WorkerOutside(new OutsideStore(this.ctx.storage.sql), {
		version: cloudVersion(this.env),
		agents: () => this.list(),
		consent: () => {
			const ws = this.ctx.getWebSockets(BRIDGE_TAG).at(-1);
			return ws ? (request) => this.calls.consent((text) => ws.send(text), request, "worker") : undefined;
		},
		macConnected: () => this.ctx.getWebSockets(BRIDGE_TAG).length > 0,
		// Durable Object RPC types refuse the timeline's `unknown` details: it's JSON, as sent.
		ask: (agentId, input) => this.env.AGENT.getByName(agentId).askOutside(input) as never,
		conversation: async (agentId, input) => (await this.env.AGENT.getByName(agentId).outsideConversation(input)) as never,
		...(this.env.PIOPIO_TEST_ASK_WAIT_MS ? { askWaitMs: Number(this.env.PIOPIO_TEST_ASK_WAIT_MS) } : {}),
	});

	/** The phones' gateway (docs/spec/57 PP2): their tokens and the pairing code here, their requests to the Mac's bridge. */
	private readonly phones = new PhoneGateway({
		cloud: "Cloudflare",
		store: {
			phones: async () => [...(await this.ctx.storage.list<GatewayPhone>({ prefix: PHONE })).values()],
			phone: (id) => this.ctx.storage.get<GatewayPhone>(`${PHONE}${id}`),
			put: (phone) => this.ctx.storage.put(`${PHONE}${phone.id}`, phone),
			remove: async (id) => void (await this.ctx.storage.delete(`${PHONE}${id}`)),
			setCode: async (code) => void (await (code ? this.ctx.storage.put(PHONE_CODE, code) : this.ctx.storage.delete(PHONE_CODE))),
			// One transaction, so two scans at once can't both have it.
			takeCode: (hash) =>
				this.ctx.storage.transaction(async (tx) => {
					const code = await tx.get<{ hash: string; until: number }>(PHONE_CODE);
					if (code?.hash !== hash) return undefined;
					await tx.delete(PHONE_CODE);
					return code;
				}),
		},
		mac: () => {
			const ws = this.ctx.getWebSockets(BRIDGE_TAG).at(-1);
			return ws && { request: (method, params, timeoutMs) => this.calls.request((text) => ws.send(text), method, params, timeoutMs) };
		},
		drop: (phone) => {
			for (const ws of this.ctx.getWebSockets(`${PHONE}${phone}`)) ws.close(4401, "This phone was removed.");
		},
	});

	/** The Mac came or went: every open phone hears it, with the run of the engine to sign for. */
	private async tellPhones(sockets = this.ctx.getWebSockets(PHONE_TAG)): Promise<void> {
		if (!sockets.length) return;
		const text = JSON.stringify({ method: "gateway.mac", params: await this.phones.macState() });
		for (const ws of sockets) send(ws, text);
	}

	private tellMac(method: string, params: unknown): void {
		const ws = this.ctx.getWebSockets(BRIDGE_TAG).at(-1);
		if (ws) send(ws, JSON.stringify({ jsonrpc: "2.0", method, params }));
	}

	private async onPhones(request: Request, path: string): Promise<Response> {
		const json = ({ status, body }: GatewayAnswer) => Response.json(body, { status });
		// Pairing says a name, a key and a seal: nothing long.
		const small = async () => {
			const raw = await request.text();
			try {
				return raw.length <= 4096 ? JSON.parse(raw) : undefined;
			} catch {
				return undefined;
			}
		};
		if (path.startsWith("/v1/phones")) return json(await this.phones.owner(request.method, path, request.method === "POST" ? await small() : undefined));
		if (path === "/v1/phone/pair") return request.method === "POST" ? json(await this.phones.pair(await small())) : json({ status: 405, body: { error: "Method not allowed" } });
		const phone = await this.phones.signIn(bearer(request));
		if (!phone) return json({ status: 401, body: { error: "This phone isn't paired with this cloud." } });
		const conn = crypto.randomUUID();
		if (path === "/v1/phone/request") {
			if (request.method !== "POST") return json({ status: 405, body: { error: "Method not allowed" } });
			if (Number(request.headers.get("content-length") ?? 0) > PHONE_MESSAGE_BYTES) return json({ status: 413, body: { error: "Too large" } });
			const answer = await this.phones.message(phone.id, conn, await request.text());
			this.tellMac("phone.closed", { conn });
			return answer === undefined ? json({ status: 400, body: { error: "That isn't a request." } }) : new Response(answer, { headers: { "content-type": "application/json" } });
		}
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], [PHONE_TAG, `${PHONE}${phone.id}`, `conn:${conn}`]);
		pair[1].serializeAttachment({ phone: phone.id, conn });
		this.ctx.waitUntil(this.tellPhones([pair[1]]));
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	/**
	 * The Mac Bridge (docs/spec/30 §5, K5): the owner's Mac keeps one outbound WebSocket here (no port open on the Mac),
	 * hibernatable, with pings answered without waking the object. A newer one replaces the older (one Mac).
	 *
	 * Also outside agents' routes (41 MS3): the owner's `/v1/outside/…` (the Worker checked the owner's token) and the
	 * MCP server's public paths (404 while it's off).
	 */
	async fetch(request: Request): Promise<Response> {
		const path = new URL(request.url).pathname;
		if (path.startsWith("/v1/outside/")) return this.outside.owner(request);
		if (outsideOwns(path)) return this.outside.handle(request);
		if (path.startsWith("/v1/phone")) return this.onPhones(request, path);
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
		for (const old of this.ctx.getWebSockets(BRIDGE_TAG)) old.close(1000, "Another connection took over.");
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], [BRIDGE_TAG]);
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
		this.ctx.waitUntil(this.tellPhones());
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		if (typeof message !== "string") return;
		const phone = phoneOf(ws);
		if (phone) {
			const answer = await this.phones.message(phone.phone, phone.conn, message);
			if (answer !== undefined) send(ws, answer);
			return;
		}
		const forPhone = phoneNotify(message);
		if (!forPhone) return this.calls.answer(message);
		for (const to of this.ctx.getWebSockets(`conn:${forPhone.conn}`)) send(to, forPhone.message);
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
		await this.closed(ws);
		ws.close();
	}

	async webSocketError(ws: WebSocket): Promise<void> {
		await this.closed(ws);
	}

	private async closed(ws: WebSocket): Promise<void> {
		const phone = phoneOf(ws);
		if (phone) return this.tellMac("phone.closed", { conn: phone.conn });
		// The Mac went, unless a newer connection already took over.
		if (this.ctx.getWebSockets(BRIDGE_TAG).some((other) => other !== ws && other.readyState === WebSocket.OPEN)) return;
		this.calls.dropAll();
		const text = JSON.stringify({ method: "gateway.mac", params: { awake: false, cloud: "Cloudflare" } });
		for (const to of this.ctx.getWebSockets(PHONE_TAG)) send(to, text);
	}

	/** Whether the owner's Mac is reachable now. */
	async bridged(): Promise<boolean> {
		return this.ctx.getWebSockets(BRIDGE_TAG).length > 0;
	}

	/** A cloud agent's call to the owner's Mac; `unavailable` at once when the Mac isn't there. */
	async appTool(call: BridgeCall): Promise<BridgeAnswer> {
		const ws = this.ctx.getWebSockets(BRIDGE_TAG).at(-1);
		return this.calls.call(ws ? (text) => ws.send(text) : undefined, call);
	}

	async put(agent: RegisteredAgent): Promise<void> {
		await this.ctx.storage.put(`${PREFIX}${agent.id}`, agent);
	}

	async remove(id: string): Promise<void> {
		await this.ctx.storage.delete(`${PREFIX}${id}`);
	}

	/**
	 * An agent's Telegram webhook secret (or none: no webhook), kept here so the Worker turns away a POST without it
	 * before any agent's object starts: starting one opens pi and its tasks, and any name makes a new object.
	 */
	async setWebhook(id: string, secret: string | undefined): Promise<void> {
		if (secret) await this.ctx.storage.put(`${WEBHOOK}${id}`, secret);
		else await this.ctx.storage.delete(`${WEBHOOK}${id}`);
	}

	async webhookAllowed(id: string, given: string): Promise<boolean> {
		const secret = await this.ctx.storage.get<string>(`${WEBHOOK}${id}`);
		return secret !== undefined && (await sameSecret(given, secret));
	}

	/**
	 * Slack, for the turns that listen (slack.ts, docs/spec/63 §8.1): each agent that has it, with its keys, and how far
	 * it was read. Here, so a turn finds them without waking an agent. Returns how far this app was read before.
	 */
	async slackListen(agent: SlackListener): Promise<string | undefined> {
		const { cursor, ...listener } = agent;
		const before = await this.ctx.storage.get<SlackListener>(`${SLACK}${agent.id}`);
		// Another app has its own conversations: it's read from now on.
		if (before && before.secrets.app !== agent.secrets.app) await this.ctx.storage.delete(`${SLACK_CURSOR}${agent.id}`);
		if (cursor) await this.ctx.storage.put(`${SLACK_CURSOR}${agent.id}`, cursor);
		await this.ctx.storage.put(`${SLACK}${agent.id}`, listener);
		return this.slackCursor(agent.id);
	}

	async slackForget(id: string): Promise<void> {
		await this.ctx.storage.delete([`${SLACK}${id}`, `${SLACK_CURSOR}${id}`]);
	}

	async slackListeners(): Promise<SlackListener[]> {
		const [all, cursors] = await Promise.all([this.ctx.storage.list<SlackListener>({ prefix: SLACK }), this.ctx.storage.list<string>({ prefix: SLACK_CURSOR })]);
		return [...all.values()].map((a) => ({ ...a, ...(cursors.has(`${SLACK_CURSOR}${a.id}`) ? { cursor: cursors.get(`${SLACK_CURSOR}${a.id}`)! } : {}) }));
	}

	async slackCursor(id: string): Promise<string | undefined> {
		return this.ctx.storage.get<string>(`${SLACK_CURSOR}${id}`);
	}

	/** Two turns overlap: it only goes forward. One that stopped being listened for isn't kept. */
	async slackRead(id: string, cursor: string): Promise<void> {
		const before = await this.slackCursor(id);
		if ((before !== undefined && Number(before) >= Number(cursor)) || !(await this.ctx.storage.get(`${SLACK}${id}`))) return;
		await this.ctx.storage.put(`${SLACK_CURSOR}${id}`, cursor);
	}

	/** Whether Slack takes its key; either way, its own object doesn't listen any more. */
	async slackBroken(id: string, broken: boolean): Promise<void> {
		const agent = await this.ctx.storage.get<SlackListener>(`${SLACK}${id}`);
		if (!agent) return;
		const { broken: _was, alone: _alone, ...rest } = agent;
		await this.ctx.storage.put(`${SLACK}${id}`, { ...rest, ...(broken ? { broken: true } : {}) } satisfies SlackListener);
	}

	/** The turn that's listening, which lets the one before go. An older one that's late doesn't take it back. */
	async slackTurn(turn: string, due: number): Promise<void> {
		const now = await this.ctx.storage.get<{ turn: string; due: number }>(SLACK_TURN);
		if (!now || due >= now.due) await this.ctx.storage.put(SLACK_TURN, { turn, due });
	}

	async slackTurnNow(): Promise<string | undefined> {
		return (await this.ctx.storage.get<{ turn: string }>(SLACK_TURN))?.turn;
	}

	/** The chats moved here (docs/spec/30 K2): a reinstalled Mac, or the phone (K3), finds them by this list. */
	async putChat(chat: RegisteredChat): Promise<void> {
		await this.ctx.storage.put(`${CHAT}${chat.id}`, chat);
	}

	async removeChat(id: string): Promise<void> {
		await this.ctx.storage.delete(`${CHAT}${id}`);
	}

	async chats(): Promise<RegisteredChat[]> {
		const all = await this.ctx.storage.list<RegisteredChat>({ prefix: CHAT });
		return [...all.values()].sort((a, b) => b.movedAt.localeCompare(a.movedAt));
	}

	/**
	 * Connected apps for cloud agents (docs/spec/30 §4.1, K4): each signed in for the cloud on its own (the Mac ran the
	 * sign-in and sent the tokens here; its Keychain has nothing of it). The OAuth state (tokens, the client) is kept
	 * apart from the record agents read, and only the agents' objects read it, to call the app.
	 */
	async putApp(app: RemoteConnector, state: unknown): Promise<void> {
		await this.ctx.storage.put({ [`${APP}${app.id}`]: app, [`${APP_STATE}${app.id}`]: state, [APPS_VERSION]: ((await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0) + 1 });
	}

	async removeApp(id: string): Promise<boolean> {
		const had = (await this.ctx.storage.get(`${APP}${id}`)) !== undefined;
		await this.ctx.storage.delete([`${APP}${id}`, `${APP_STATE}${id}`]);
		await this.ctx.storage.put(APPS_VERSION, ((await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0) + 1);
		return had;
	}

	async apps(): Promise<{ version: number; apps: RemoteConnector[] }> {
		const all = await this.ctx.storage.list<RemoteConnector>({ prefix: APP });
		return { version: (await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0, apps: [...all.values()] };
	}

	async appsVersion(): Promise<number> {
		return (await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0;
	}

	async appState(id: string): Promise<unknown> {
		return this.ctx.storage.get(`${APP_STATE}${id}`);
	}

	async saveAppState(id: string, state: unknown): Promise<void> {
		if ((await this.ctx.storage.get(`${APP}${id}`)) !== undefined) await this.ctx.storage.put(`${APP_STATE}${id}`, state);
	}

	async list(): Promise<RegisteredAgent[]> {
		const all = await this.ctx.storage.list<RegisteredAgent>({ prefix: PREFIX });
		return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
	}
}

/** Which phone a socket is, and its own name; undefined for the Mac's bridge. Kept with the socket while it hibernates. */
function phoneOf(ws: WebSocket): { phone: string; conn: string } | undefined {
	return ws.deserializeAttachment() ?? undefined;
}

/** To a socket that may be closing: then it's dropped. */
function send(ws: WebSocket, text: string): void {
	try {
		ws.send(text);
	} catch {
		// It went.
	}
}

export const REGISTRY_NAME = "registry";
