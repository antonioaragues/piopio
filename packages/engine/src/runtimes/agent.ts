/**
 * A local agent (docs/spec/06-agents §3, §5.4): one pi-durable session, one conversation per person. The owner's is
 * the agent's Chat (the in-app channel); other people's are reached through their channels, or, for now, the
 * channel simulator ("talk as María"). Before a turn the memory relevant to the message is recalled into the
 * system section; after it the message and the answer are retained in the person's partition (ME2, ME2a).
 * A turn's tool calls show as one `steps` line (UI2). Schedules, the heartbeat, reminders and triggers start runs,
 * each its own read-only conversation (`run:<id>`, 06 §6); what the agent sends on its own shows in the person's
 * conversation as an outbound message. Tool calls that need the owner show an approval item until answered, and
 * changes show result cards with Undo (06 §4.2, §9).
 */
import { durableConnectorsExtension } from "../connectors/extension.js";
import { durableImagesExtension, type ImagesBridge } from "../tools/images-tool.js";
import { connectorTools, offeredNow } from "../connectors/tools.js";
import type { ConnectorHub } from "../connectors/hub.js";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ConversationBusy, createRegistry, Harness, type Conversation, type Extension, type SubmissionDraft } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createToolSearchExtension } from "@earendil-works/pi-durable/tool-search";
import type { AssistantItem, ContainerRef, SessionEvent, Snapshot, UtilityChoice } from "@piopio/protocol";
import type { AgentFileInfo, AgentFilesBridge } from "@piopio/runtime";
import type { KeptAttachment } from "../attachment-files.js";
import { AgentConversationView, AgentCore, type CallWords, CannotShow, DELETES, EVENT_CHANGES, GUESTS, awayBrowserSection, type AgentCoreOptions, type ConversationWho, modelOf, ownerOf, routeTo, type AgentDefinition, type Approval, type MemoryProvider, type RunRecord } from "@piopio/runtime";
import { BOT_TOKEN } from "../channels/telegram.js";
import { buildInput } from "../input.js";
import { EngineError, type ModelHub } from "../models.js";
import { toUsage, type PiMessage } from "@piopio/runtime";
import { createWebExtension, type WebOptions } from "../tools/web.js";
import { durableBrowserExtension, type BrowserCall } from "../tools/browser-tools.js";
import { durableComputerExtension, type AgentComputerCall } from "../tools/computer-tools.js";
import { replacedVisuals } from "../tools/visuals.js";
import type { Runtime, SubmitOptions } from "./runtime.js";
import { outsideText } from "@piopio/pi-extensions";
import { OUTSIDE } from "../automations/service.js";

/** What an event brings, at most 20,000 characters of it. */
const cut = (text: string) => (text.length > 20_000 ? `${text.slice(0, 20_000)}\n… (cut)` : text);

const ctx = BACKGROUND_CONTEXT;

export type AgentOpenOptions = {
	/** Connected apps: their tools, with changes going through the agent's approvals. */
	connectors?: ConnectorHub;
	/** More extensions, asked for at each run (About me when it's shared with agents). */
	extraExtensions?: () => Extension[];
	ref: ContainerRef;
	file: string;
	hub: ModelHub;
	definition: () => AgentDefinition;
	instructions: () => string;
	memory: () => MemoryProvider;
	webOptions?: WebOptions;
	/** A person's conversation answered, a run started or settled, a message went out (catalog recency, sidebar). */
	onActivity?: () => void;
	/** Tests move the clock. */
	now?: () => Date;
	/** Pause, spend or the Inbox changed (catalog, badges). */
	onStatus?: () => void;
	/** An approval was asked or answered (notifications). */
	onApproval?: (approval: Approval) => void;
	/** A call the owner allowed ended (docs/spec/59 WC14). */
	onEnded?: AgentCoreOptions["onEnded"];
	/** A person's turn ended with this answer (channels send it back where the message came from). */
	/** A turn ended: what was said, the answer, and the visuals it showed (docs/spec/25 §8). */
	/** The answer, with the visuals it showed and the pictures it made (docs/spec/44 IG2), for Telegram. */
	onAnswer?: (contactId: string, said: string, answer: string, visuals: { title: string; html: string }[], pictures?: { path: string; caption: string }[]) => void;
	/** make_image (docs/spec/44 IG2): pictures in the agent's folder, priced under the agent. */
	images?: ImagesBridge;
	/** The agent sent a message on its own (channels deliver it). */
	onOutbound?: (to: string, text: string, from: string) => void;
	/** The owner pasted a Telegram bot token in the chat: connect it and say what happened (docs/spec/19 S4). */
	connectTelegram?: (token: string) => Promise<string>;
	/** The agent sets itself up (docs/spec/19 S2): saved to its definition and instructions; returns what they were. */
	updateSelf?: AgentCoreOptions["updateSelf"];
	/** Event routines (docs/spec/19 S3): a webhook watch's URL, and a notice that the agent's watches changed. */
	watchUrl?: (watchId: string) => string | undefined;
	onWatches?: () => void;
	/** Automations (docs/spec/27): the agent makes its own through these; the engine keeps and fires them. */
	automations?: AgentCoreOptions["automations"];
	/** A run started or settled (an automation's run follows it). */
	onRun?: (run: RunRecord) => void;
	/** Files kept in its folder (docs/spec/06-agents §14): what it reads, and keeping what the owner sends. */
	files?: { bridge: AgentFilesBridge; keep(attachments: readonly KeptAttachment[], from: string): AgentFileInfo[] };
	/** Apple app tools through the Mac app (06 §4.1). */
	appTool?: AgentCoreOptions["appTool"];
	/** Where it runs: the Mac, or a Piopio Server (a reminder's card says so). */
	place?: AgentCoreOptions["place"];
	/** Piopio's browser through the Mac app (docs/spec/22 W3), offered when the definition turns it on. */
	browser?: BrowserCall;
	/** Apps on the owner's Mac through the Mac app (docs/spec/23 U4), offered when the definition turns it on. */
	computer?: AgentComputerCall;
	/** Whether a connected app runs computer use now (read each turn: the app connects after agents open). */
	computerReady?: () => boolean;
	/** The other agents (06 §7). */
	peers?: AgentCoreOptions["peers"];
	askTimeoutMs?: number;
	/** Tests: the utility model for learned facts (default: the engine's), and how quiet a conversation must be. */
	learn?: AgentCoreOptions["learn"];
	learnQuietMs?: number;
	onLearned?: AgentCoreOptions["onLearned"];
};

export class AgentRuntime implements Runtime {
	private readonly views = new Map<string, Promise<AgentView>>();
	/** The views attached, to route approvals and undos to their conversation. */
	readonly live = new Set<AgentConversationView>();
	private owner!: AgentView;

	private constructor(
		private readonly options: AgentOpenOptions,
		private readonly harness: Harness,
		readonly core: AgentCore,
		private readonly storage?: Awaited<ReturnType<typeof openNodeSqliteStorage>>,
	) {}

	/**
	 * Every priced answer in the agent, in all its conversations (people, runs, other agents, its own tasks), as the
	 * usage ledger reads them (docs/spec/34 §8.1): a view shows only a window of the latest entries. Ids are the entry
	 * ids the views use, so an answer a view already showed is the same row. Usage and model only.
	 */
	async answers(): Promise<AssistantItem[]> {
		if (!this.storage) return [];
		const out = new Map<string, AssistantItem>();
		let cursor: unknown;
		do {
			const page = await this.storage.scanConversations({}, 100, cursor as never, ctx);
			for (const record of page.items) {
				const conversation = await this.harness.conversation(record.id, ctx);
				let at: unknown;
				do {
					const entries = await conversation!.entries({}, 200, at as never, ctx);
					for (const entry of entries.items) {
						const m = (entry as { kind?: string; model?: PiMessage[] }).kind === "pi.assistant" ? (entry as { model?: PiMessage[] }).model?.[0] : undefined;
						if (m?.role !== "assistant" || out.has(String(entry.id))) continue;
						const a = m as Extract<PiMessage, { role: "assistant" }>;
						const usage = toUsage(a.usage);
						if (!usage) continue;
						out.set(String(entry.id), { kind: "assistant", id: String(entry.id), at: new Date(typeof a.timestamp === "number" ? a.timestamp : Date.now()).toISOString(), parts: [], status: "done", usage, ...(a.model ? { model: a.provider ? `${a.provider}/${a.model}` : a.model } : {}) });
					}
					at = entries.next;
				} while (at);
			}
			cursor = page.next;
		} while (cursor);
		return [...out.values()];
	}

	get ref(): ContainerRef {
		return this.options.ref;
	}

	static async open(options: AgentOpenOptions): Promise<AgentRuntime> {
		const storage = await openNodeSqliteStorage(options.file);
		const registry = createRegistry();
		const web = createWebExtension(options.hub, { ...options.webOptions, scope: options.ref.id }) as unknown as Extension;
		const wantsWeb = () => options.definition().tools.builtin.some((t) => t === "web_search" || t === "web_fetch");
		// Connected apps: changes ask through the agent's own approvals (durable), so the tool itself doesn't ask.
		const hub = options.connectors;
		// Rebuilt when the connected apps' tools change (Linear connected while the agent is open), so they're offered.
		let built: { key: string; extensions: Extension[] } | undefined;
		const toolSearch = createToolSearchExtension() as unknown as Extension;
		const appExtensions = (): Extension[] => {
			if (!hub || !(hub.calendars("agent").length || hub.mailboxes("agent").length || hub.mcpUses("agent").length)) return [];
			const tools = connectorTools(hub, "agent").filter((t) => offeredNow(t.name, hub, "agent"));
			const key = tools.map((t) => `${t.name}${t.deferred ? "*" : ""}`).join(",");
			if (built?.key !== key) {
				const apps = durableConnectorsExtension(hub, "agent", () => async () => ({ approved: true })) as unknown as Extension;
				// Apps with many tools: the agent finds the rest with tool_search.
				built = { key, extensions: tools.some((t) => t.deferred) ? [apps, toolSearch] : [apps] };
			}
			return built.extensions;
		};
		const definition = () => withConnectorApprovals(options.definition(), hub);
		// The browser (docs/spec/22 W3): acting on a site it isn't allowed asks the owner like its other approvals.
		let runtime: AgentRuntime | undefined;
		const browser = options.browser
			? (durableBrowserExtension(options.browser, (api, context) => async (request) => {
					const core = runtime?.core;
					if (!core) return { approved: false, reason: "the agent isn't ready" };
					const site = request.site;
					const page = typeof request.args.url === "string" ? request.args.url : undefined;
					return core.safety.ask({ callId: `${api.callId}:site:${site}`, tool: "browser_site", args: { site, ...(page ? { page } : {}) }, key: `browser_site:${site}` }, api as never, context as never);
					// On your server, the prompt says so (and how the owner signs it in: Live View).
				}, options.place === "server" ? awayBrowserSection("server") : undefined) as unknown as Extension)
			: undefined;
		const wantsBrowser = () => Boolean(browser && options.definition().tools.browser);
		// Computer use (docs/spec/23 U4): an app it may not use yet, a step that takes the pointer, or a locked Mac asks
		// the owner like its other approvals, and the call waits for the answer.
		const computer = options.computer
			? (durableComputerExtension(options.computer, (api, context) => async (request) => {
					const core = runtime?.core;
					if (!core) return { approved: false, reason: "the agent isn't ready" };
					const app = request.need === "see" || request.need === "use";
					const args = { app: request.id, name: request.name, need: request.need, ...(request.detail ? { detail: request.detail } : {}) };
					return core.safety.ask({ callId: `${api.callId}:computer:${request.need}:${request.id}`, tool: app ? "computer_app" : "computer_once", args, key: app ? `computer_app:${request.id}` : `computer_once:${request.id}` }, api as never, context as never);
				}) as unknown as Extension)
			: undefined;
		const wantsComputer = () => Boolean(computer && options.definition().tools.computer && (options.computerReady?.() ?? true));
		const images = options.images ? (durableImagesExtension(options.images) as unknown as Extension) : undefined;
		const harness = await Harness.open(storage, { models: options.hub.models, registry }, ctx);
		// The extra extensions (writing, About me, visuals) must be installed too, or their tools are never offered and
		// their sections never read: a conversation's config names extensions, the registry holds them. Installing by
		// name replaces, so this is safe on every read.
		const extras = () => {
			const list = options.extraExtensions?.() ?? [];
			for (const e of list) registry.install(e as never);
			return list;
		};
		const core = new AgentCore({
			harness,
			definition,
			instructions: options.instructions,
			memory: options.memory,
			extensions: () => {
				const apps = appExtensions();
				for (const e of apps) registry.install(e as never);
				return [...(wantsWeb() ? [web] : []), ...(wantsBrowser() ? [browser!] : []), ...(wantsComputer() ? [computer!] : []), ...(images ? [images] : []), ...apps, ...extras()];
			},
			context: ctx,
			...(options.now ? { now: options.now } : {}),
			...(options.appTool ? { appTool: options.appTool } : {}),
			...(options.place ? { place: options.place } : {}),
			...(options.peers ? { peers: options.peers } : {}),
			...(options.askTimeoutMs ? { askTimeoutMs: options.askTimeoutMs } : {}),
			// Learned facts (docs/spec/14-memory M2) on the utility model, after a conversation goes quiet.
			// On the agent's own provider (automatic), unless its models.utility or Settings › Models says otherwise.
			learn: options.learn ?? ((system, prompt) => {
				const { provider, modelId } = modelOf(options.definition().models.default);
				return options.hub.utility(system, prompt, options.ref.id, { model: { provider, id: modelId }, ...agentUtility(options.definition().models.utility) });
			}),
			// Web search and learned facts are recorded under this agent's id (scope): they count toward its budget.
			extraSpend: (month) => options.hub.ledger.costMonthUsd(options.ref.id, month),
			...(options.learnQuietMs ? { learnQuietMs: options.learnQuietMs } : {}),
			...(options.onLearned ? { onLearned: options.onLearned } : {}),
			onPeerLog: () => options.onActivity?.(),
			onRun: (run) => {
				options.onActivity?.();
				options.onRun?.(run);
					if (runtime) routeTo.run(runtime, run);
			},
			onOutbound: (to, text, from) => {
				options.onActivity?.();
				options.onOutbound?.(to, text, from);
			},
			// A person's turn ended (the core's durable follow-up, runtime/src/agents/core.ts `turnEnded`): the answer goes
			// back where the message came from, with the visuals it showed (docs/spec/25 §8).
			onTurn: (turn) => {
				// Only the last version of each: one a later call replaced isn't sent (docs/spec/25 §3.4).
				const replaced = replacedVisuals(turn.items);
				const visuals = turn.items.flatMap((i) => {
					if (i.kind !== "tool" || i.tool !== "show_visual" || i.status === "error" || replaced.has(i.id)) return [];
					const a = (i.args ?? {}) as { title?: unknown; html?: unknown };
					return typeof a.html === "string" && a.html.trim() ? [{ title: typeof a.title === "string" && a.title.trim() ? a.title.trim() : "Visual", html: a.html }] : [];
				});
				// The pictures it made (docs/spec/44 IG2): sent after the answer, as visuals are.
				const pictures = turn.items.flatMap((i) => {
					if (i.kind !== "tool" || i.tool !== "make_image" || i.status !== "done" || i.details?.type !== "files") return [];
					const caption = typeof (i.args as { prompt?: unknown })?.prompt === "string" ? ((i.args as { prompt: string }).prompt).slice(0, 200) : "";
					return i.details.files.filter((f) => !f.missing).map((f) => ({ path: f.path, caption }));
				});
				options.onAnswer?.(turn.contactId, turn.said, turn.answer, visuals, pictures);
				options.onActivity?.();
			},
			words: (tool, args) => connectorWords(hub, tool, args),
			guests: async (tool, args) => (hub ? await connectorTools(hub, "agent").find((t) => t.name === tool)?.guests?.(args) : undefined) ?? true,
			onApproval: (approval) => {
				if (runtime) routeTo.approval(runtime, approval);
				options.onApproval?.(approval);
			},
			...(options.onEnded ? { onEnded: options.onEnded } : {}),
			onUndo: (undo) => {
				if (runtime) routeTo.undo(runtime, undo);
			},
			onStatus: () => options.onStatus?.(),
			...(options.watchUrl ? { watchUrl: options.watchUrl } : {}),
			...(options.onWatches ? { onWatches: options.onWatches } : {}),
			...(options.automations ? { automations: options.automations } : {}),
			...(options.files ? { files: options.files.bridge } : {}),
			...(options.updateSelf ? { updateSelf: options.updateSelf } : {}),
		});
		for (const e of [web, core.extension, ...(browser ? [browser] : []), ...(computer ? [computer] : []), ...(images ? [images] : []), ...appExtensions()]) registry.install(e as never);
		runtime = new AgentRuntime(options, harness, core, storage);
		runtime.owner = await runtime.view(ownerOf(options.definition()));
		await core.configureAll();
		harness.resume();
		await core.start();
		return runtime;
	}

	definition(): AgentDefinition {
		return this.options.definition();
	}

	/** Keeps the files the owner sent (06 §14 FL2) and says, for the model, what each was kept as. */
	keepFiles(attachments: readonly KeptAttachment[], contactId: string): string | undefined {
		const def = this.options.definition();
		if (!this.options.files || !attachments.length || !def.tools.builtin.includes("files") || contactId !== ownerOf(def)) return undefined;
		const kept = this.options.files.keep(attachments, contactId);
		return kept.length ? `[Kept in your files: ${kept.map((f) => f.name).join(", ")}]` : undefined;
	}

	/** A run's conversation, read-only. */
	async runView(runId: string): Promise<AgentView> {
		const key = `run:${runId}`;
		let pending = this.views.get(key);
		if (!pending) {
			pending = (async () => {
				const run = (await this.core.proactive.overview()).runs.find((r) => r.id === runId);
				if (!run) throw new EngineError("NOT_FOUND", `No run “${runId}”.`);
				const conversation = await this.harness.conversation(Number(run.conversationId) as never, ctx);
				if (!conversation) throw new EngineError("NOT_FOUND", "That run's conversation is gone.");
				return AgentView.attach(this, { run }, conversation);
			})();
			this.views.set(key, pending);
			pending.catch(() => this.views.delete(key));
		}
		return pending;
	}

	runs() {
		return this.core.proactive.overview();
	}

	/** The conversation with another agent (`agent:<id>`), read-only. */
	async peerView(peerId: string): Promise<AgentView> {
		const key = `agent:${peerId}`;
		let pending = this.views.get(key);
		if (!pending) {
			pending = (async () => {
				const peer = (await this.options.peers?.directory())?.find((a) => a.id === peerId);
				if (!peer) throw new EngineError("NOT_FOUND", `No agent “${peerId}”.`);
				const conversation = await this.core.agentConversation(peerId);
				return AgentView.attach(this, { peer: { id: peer.id, name: peer.name } }, conversation);
			})();
			this.views.set(key, pending);
			pending.catch(() => this.views.delete(key));
		}
		return pending;
	}

	/** Runs a schedule from the definition now, or any prompt (a manual run). */
	/** Now: a schedule, or a prompt. A trial run (right after it's set up, docs/spec/21 D4) says so in the chat. */
	async runNow(scheduleId?: string, prompt?: string, trial = false): Promise<RunRecord> {
		await this.ensureCredential();
		if (scheduleId) {
			const s = (this.options.definition().schedules ?? []).find((x) => x.id === scheduleId);
			if (!s) throw new EngineError("NOT_FOUND", `No schedule “${scheduleId}”.`);
			return this.core.proactive.startRun("manual", trial ? "trial" : s.id, s.prompt, s.deliverTo);
		}
		if (!prompt?.trim()) throw new EngineError("INVALID", "Give a schedule or a prompt.");
		return this.core.proactive.startRun("manual", trial ? "trial" : "manual", prompt.trim());
	}

	/** A webhook trigger fired: its prompt with the body in `{{body}}` runs (PR3). `deliveryId` makes a retry a no-op. */
	async trigger(triggerId: string, body: string, deliveryId?: string): Promise<RunRecord> {
		const t = (this.options.definition().triggers ?? []).find((x) => x.id === triggerId);
		if (!t) {
			// A webhook routine the agent set itself (the `watch` tool).
			const w = (await this.core.proactive.watches()).find((x) => x.id === triggerId && x.on === "webhook");
			if (!w) throw new EngineError("NOT_FOUND", `No trigger “${triggerId}”.`);
			const run = await this.fireWatch(w.id, body, deliveryId ?? `${Date.now()}`);
			if (!run) throw new EngineError("NOT_FOUND", `No trigger “${triggerId}”.`);
			return run;
		}
		await this.ensureCredential();
		const text = outsideText(cut(body), OUTSIDE.webhook!);
		const prompt = t.prompt.includes("{{body}}") ? t.prompt.replaceAll("{{body}}", text) : `${t.prompt}\n\n${text}`;
		return this.core.proactive.startRun("trigger", t.id, prompt, undefined, deliveryId ? `trigger:${t.id}:${deliveryId}` : undefined);
	}

	/**
	 * An automation fired (docs/spec/27): a run with its prompt, told where its result goes and its budget. `key` makes
	 * the same fire the same run.
	 */
	async runAutomation(automation: { id: string; name: string; result: string; deliverTo?: string; budgetPerRunUsd?: number }, prompt: string, key: string): Promise<RunRecord> {
		await this.ensureCredential();
		const owner = ownerOf(this.options.definition());
		const to = automation.deliverTo ?? owner;
		const note =
			automation.result === "quiet"
				? `Only message “${to}” if something needs their attention; otherwise send nothing.`
				: automation.result === "telegram"
					? `Send the result to “${to}” with send_message; it goes to them on Telegram.`
					: `Send the result to “${to}” with send_message, even when it's short.`;
		return this.core.proactive.startRun("automation", automation.id, prompt, automation.deliverTo, key, { label: automation.name, note, ...(automation.budgetPerRunUsd ? { budgetUsd: automation.budgetPerRunUsd } : {}) });
	}

	/** The reminders and watches it set itself, handed to automations (docs/spec/27 §6), and its runs. */
	async handOver() {
		const legacy = await this.core.proactive.handOver();
		return { ...legacy, runs: legacy.runs.length ? legacy.runs : (await this.core.proactive.overview()).runs };
	}

	/**
	 * Something a routine waits for happened (a file, an email, a webhook): a run (docs/spec/19 S3). What happened was
	 * written by whoever sent the email, named the file or called the URL, so it goes in fenced as outside text, as an
	 * automation's does (security audit 2026-12-11, M-13).
	 */
	async fireWatch(watchId: string, happened: string, key: string): Promise<RunRecord | undefined> {
		await this.ensureCredential();
		const w = (await this.core.proactive.watches()).find((x) => x.id === watchId);
		if (!w) return undefined;
		return this.core.proactive.fireWatch(watchId, outsideText(cut(happened), OUTSIDE[w.on] ?? "something that happened"), key);
	}

	/** Its first words to the owner, written by the engine (an agent that interviews, docs/spec/19 S2). */
	greet(text: string, suggestions?: string[]): Promise<void> {
		return this.core.proactive.greet(text, suggestions);
	}

	/** The routines the agent set that wait for events. */
	watches() {
		return this.core.proactive.watches();
	}

	/** A person's conversation: `person:<contactId>`, or the owner's. */
	async view(contactId?: string): Promise<AgentView> {
		const id = contactId ?? ownerOf(this.options.definition());
		if (!this.core.contact(id)) throw new EngineError("NOT_FOUND", `No contact “${id}” in this agent.`);
		let pending = this.views.get(id);
		if (!pending) {
			pending = (async () => {
				const conversation = await this.core.conversation(id);
				return AgentView.attach(this, { contactId: id }, conversation);
			})();
			this.views.set(id, pending);
			pending.catch(() => this.views.delete(id));
		}
		return pending;
	}

	/** The definition changed: every conversation takes the new model and tools. */
	async reconfigure(): Promise<void> {
		await this.core.configureAll();
		for (const view of await Promise.allSettled(this.views.values())) if (view.status === "fulfilled") await view.value.reloadSettings();
	}

	/** Who has a conversation, with its last message (the Conversations tab). */
	async people(): Promise<{ contactId: string; started: boolean; lastAt?: string; preview?: string }[]> {
		const started = await this.core.people();
		const out = [];
		for (const c of this.options.definition().contacts) {
			if (!started[c.id]) {
				out.push({ contactId: c.id, started: false });
				continue;
			}
			const items = (await this.view(c.id)).snapshot().items.filter((i) => i.kind === "user" || i.kind === "assistant");
			const last = items.at(-1);
			const preview = last?.kind === "user" ? last.text : last?.kind === "assistant" ? last.parts.filter((p) => p.type === "text").map((p) => p.text).join("") : undefined;
			out.push({ contactId: c.id, started: true, ...(last ? { lastAt: last.at } : {}), ...(preview ? { preview: preview.replace(/\s+/g, " ").slice(0, 140) } : {}) });
		}
		return out;
	}

	/** Other agents it has talked with (the Conversations tab). */
	async peers(): Promise<{ id: string; name: string; lastAt?: string; preview?: string }[]> {
		const directory = (await this.options.peers?.directory()) ?? [];
		const out = [];
		for (const peerId of Object.keys((await this.core.peers.logs()).reduce((m, l) => ({ ...m, [l.from.id === this.ref.id ? l.to.id : l.from.id]: true }), {} as Record<string, boolean>))) {
			const peer = directory.find((a) => a.id === peerId);
			if (!peer || peer.id === this.ref.id) continue;
			const last = (await this.core.peers.logs()).filter((l) => l.from.id === peerId || l.to.id === peerId).at(-1);
			out.push({ id: peer.id, name: peer.name, ...(last ? { lastAt: last.at, preview: (last.reply ?? last.text).replace(/\s+/g, " ").slice(0, 140) } : {}) });
		}
		return out;
	}

	activity(): void {
		this.options.onActivity?.();
	}

	answered(contactId: string, said: string, answer: string, visuals: { title: string; html: string }[] = []): void {
		this.options.onAnswer?.(contactId, said, answer, visuals);
	}

	/** A note in the owner's conversation, from the app (not the agent, not seen by the model). */
	notice(text: string): Promise<void> {
		return this.core.proactive.notice(text);
	}

	connectTelegram(token: string): Promise<string> | undefined {
		return this.options.connectTelegram?.(token);
	}

	submission(id: string) {
		return this.harness.submission(Number(id) as never, ctx);
	}

	ensureCredential(): Promise<void> {
		const def = this.options.definition();
		const provider = def.models.default.includes(":") ? def.models.default.split(":")[0]! : "openrouter";
		return this.options.hub.ensureCredential(provider).catch(() => undefined);
	}

	// ── Runtime: the owner's conversation ──

	snapshot(): Snapshot {
		return this.owner.snapshot();
	}

	onEvents(listener: (events: SessionEvent[]) => void): () => void {
		return this.owner.onEvents(listener);
	}

	submit(text: string, options: SubmitOptions) {
		return this.owner.submit(text, options);
	}

	abort(): Promise<void> {
		return this.owner.abort();
	}

	async configure(): Promise<void> {
		throw new EngineError("INVALID", "An agent's model is part of its definition: change it in the Definition tab.");
	}

	removeQueued(queueId: string): Promise<void> {
		return this.owner.removeQueued(queueId);
	}

	/**
	 * After the Mac slept: pi-durable's sleeping tasks that fell due meanwhile run now (a schedule, a held message, an
	 * approval's or a question's deadline). Their timers run on a clock that stops during sleep, so without this they
	 * would be late by as long as it slept. `resume()` is pi's own call for a host that was woken.
	 */
	woke(): void {
		this.harness.resume();
	}

	async close(): Promise<void> {
		for (const view of await Promise.allSettled(this.views.values())) if (view.status === "fulfilled") await view.value.stop();
		await this.harness.close(ctx);
	}
}

/**
 * One person's conversation with the agent, as a session the client subscribes to: the shared view
 * (`@piopio/runtime`'s `AgentConversationView`, which the cloud draws with too), plus what the Mac adds to sending a
 * message: its attachments, the files it keeps, a pasted Telegram token and the provider's credential.
 */
export class AgentView extends AgentConversationView implements Runtime {
	private constructor(
		private readonly agent: AgentRuntime,
		who: ConversationWho,
		conversation: Conversation,
	) {
		super(agent, who, conversation);
	}

	static attach(agent: AgentRuntime, who: ConversationWho, conversation: Conversation): Promise<AgentView> {
		return new AgentView(agent, who, conversation).start();
	}

	async submit(text: string, options: SubmitOptions) {
		if (!this.contactId) throw new EngineError("INVALID", this.peer ? "A conversation between agents is read-only." : "A run's conversation is read-only.");
		// A Telegram bot token pasted by the owner never reaches the model or the transcript (docs/spec/19 S4).
		const token = BOT_TOKEN.exec(text)?.[1];
		if (token && this.contactId === ownerOf(this.agent.definition())) {
			const said = await this.agent.connectTelegram(token);
			if (said) {
				await this.agent.notice(said);
				this.agent.activity();
				return { disposition: "started" as const };
			}
		}
		// /pause, /resume, and messages while paused or out of budget (06 §9 AS3–AS4) don't start a turn.
		if (await this.agent.core.intercept(this.contactId, text)) {
			this.agent.activity();
			return { disposition: "started" as const };
		}
		const busy = this.running;
		await this.agent.ensureCredential();
		await this.agent.core.beforeTurn(this.contactId, this.conversation.id, text).catch(() => undefined);
		const input = buildInput(text, options.attachments);
		// What the owner sent is kept in its files (06 §14): the model reads where, just before the words.
		const kept = this.agent.keepFiles(options.attachments ?? [], this.contactId);
		if (kept && Array.isArray(input.content)) input.content.splice(input.content.length - 1, 0, { type: "text", text: kept });
		try {
			const submission = await this.conversation.submit(
				{ type: "input", content: input.content, ...(input.entry ? { entry: input.entry } : {}), whenBusy: options.whenBusy, ...(options.requestId ? { requestId: options.requestId } : {}) } as SubmissionDraft,
				ctx,
			);
			this.queued(String(submission.id), text);
		} catch (error) {
			if (error instanceof ConversationBusy) throw new EngineError("BUSY", "This conversation is busy.");
			throw error;
		}
		this.agent.activity();
		return { disposition: busy ? ("queued" as const) : ("started" as const) };
	}

	async abort(): Promise<void> {
		await this.conversation.abort(ctx);
	}

	async configure(): Promise<void> {
		throw new EngineError("INVALID", "An agent's model is part of its definition: change it in the Definition tab.");
	}

	async removeQueued(queueId: string): Promise<void> {
		const submission = await this.agent.submission(queueId);
		if (!submission) throw new EngineError("NOT_FOUND", "That message is no longer queued.");
		await submission.abort(ctx);
	}

	/** Person views close with their agent. */
	async close(): Promise<void> {}
}

/** What a connected app's call would send or write, for the approval that asks about it (docs/spec/59 WC1). */
export async function connectorWords(hub: ConnectorHub | undefined, name: string, args: Record<string, unknown>): Promise<CallWords | undefined> {
	const tool = hub ? connectorTools(hub, "agent").find((t) => t.name === name) : undefined;
	if (!tool?.words) return undefined;
	try {
		return await tool.words(args);
	} catch (error) {
		if (error instanceof CannotShow) throw error;
		throw new CannotShow(`Piopio couldn't read what this would do to show the user (${(error as Error).message}), so they weren't asked and nothing was done.`);
	}
}

/** Connector writes, sends and deletes need the owner's OK in agents too (docs/spec/12 §1), except writes they said not to ask about. */
export function withConnectorApprovals(def: AgentDefinition, hub: ConnectorHub | undefined): AgentDefinition {
	if (!hub || hub.accounts().length === 0) return def;
	// A tool asks when any connected app's setting for it asks; sending and deleting always do (when not off).
	const asked = new Set<string>();
	const invites = new Set<string>();
	for (const c of hub.definitions) {
		if (!hub.accounts(c.id).length) continue;
		for (const g of hub.capabilities(c.id)) {
			if (g.permission === "ask") for (const t of g.tools) asked.add(t);
			// Inviting people is sending, even where events run without asking.
			if (g.permission === "runs") for (const t of g.tools) if (EVENT_CHANGES.has(t)) invites.add(`${t}${GUESTS}`);
			// Sending and deleting (mail_send, calendar_delete_event, an MCP app's delete tools) ask whenever they're on.
			if ((g.access === "send" || g.access === "destructive") && g.permission !== "off") for (const t of g.tools) asked.add(g.access === "destructive" ? `${t}${DELETES}` : t);
		}
	}
	const rules = [...new Set([...(def.policies?.requireApproval ?? []), ...asked, ...invites])];
	return { ...def, policies: { ...def.policies, requireApproval: rules } };
}

/** An agent definition's `models.utility`: "auto", "on-device", "off", or a model id ("provider:model"). */
export function agentUtility(value: string | undefined): { choice?: UtilityChoice } {
	if (!value || value === "auto") return {};
	if (value === "on-device") return { choice: "on_device" };
	if (value === "off") return { choice: "off" };
	const { provider, modelId } = modelOf(value);
	return { choice: { provider, id: modelId } };
}
