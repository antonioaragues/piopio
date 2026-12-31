/**
 * A conversation run by an ACP agent (docs/spec/31, phase A3): Antigravity CLI or Codex, started from the user's own
 * install and sign-in. One agent process per open conversation; its `session/update`s become Piopio's timeline, its
 * permission requests Piopio's prompts (the composer tray), and Piopio's approval mode, model and thinking level its
 * session settings. The transcript is kept as Piopio's own copy (pi-shaped messages, as for Claude Code) with the
 * agent's session id, which is loaded again when the conversation reopens.
 */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { readsOnly } from "@piopio/pi-extensions";
import { AcpConnection, acpEnv, CLIENT_CAPABILITIES, type AcpAgent, type ConfigOption } from "../acp.js";
import { EngineError } from "../models.js";
import type { ApprovalMode } from "@piopio/protocol";
import { emptyUsage, type PiContentBlock } from "@piopio/runtime";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { bridgeScript, TOOLS_URL_VAR, type ToolServer } from "../tool-server.js";
import { collectTools, PIOPIO_MCP, type CapturedTool } from "./claude-code-tools.js";
import type { ToolAsk } from "./claude-code.js";
import { CodingAgentRuntime, type CodingAgentOptions, type Input } from "./coding-agent-runtime.js";
type Streaming = { id: string; index: number; blocks: PiContentBlock[]; lastKind?: "text" | "thinking"; part: number; messageId?: string };
type ToolState = { name: string; args: Record<string, unknown>; at: number; terminal: string; exitCode?: number; done: boolean; leftRunning?: boolean };
/** A tool call as ACP describes it (`tool_call` and `tool_call_update`). */
type AcpToolCall = {
	toolCallId: string;
	title?: string;
	kind?: string;
	status?: string;
	rawInput?: Record<string, unknown>;
	rawOutput?: { output?: unknown; exit_code?: unknown } & Record<string, unknown>;
	locations?: { path: string }[];
	content?: ({ type: "content"; content: { type: string; text?: string; data?: string; mimeType?: string } } | { type: "diff"; path: string; oldText?: string | null; newText: string } | { type: "terminal"; terminalId: string })[];
	_meta?: { terminal_output_delta?: { data?: string }; terminal_exit?: { exit_code?: number } };
};

export type AcpOpenOptions = CodingAgentOptions & {
	cwd: string;
	agent: AcpAgent;
	onAttention?: (message: string) => void;
	/** Piopio's own tools (docs/spec/31 CA8), served to the agent as the MCP server "piopio" by `toolServer`. */
	tools?: (ask: ToolAsk) => ExtensionFactory[];
	toolServer?: ToolServer;
	/**
	 * The project's own setup files that keep the agent from starting (project-trust.ts `agentSetupBlocking`): an
	 * untrusted project's hooks and MCP servers, which the agent would run as it starts. Asked at every start.
	 */
	setupBlocking?: () => string[];
};

const WRITES = new Set(["edit", "delete", "move", "execute"]);
const STALE_MODEL_WARNING = /^Warning: This session was recorded with model `[^`]+` but is resuming with `[^`]+`\.[^\n]*\n*/;

/** An ACP tool call under Piopio's names and arguments, so the transcript gives it its file, diff and terminal details. */
export function acpTool(call: Pick<AcpToolCall, "kind" | "title" | "rawInput" | "locations" | "content">): { name: string; args: Record<string, unknown> } {
	const raw = call.rawInput ?? {};
	const path = call.locations?.[0]?.path ?? (typeof raw.path === "string" ? raw.path : typeof raw.Path === "string" ? raw.Path : typeof raw.file_path === "string" ? raw.file_path : undefined);
	const diff = call.content?.find((c) => c.type === "diff") as { oldText?: string | null; newText: string; path: string } | undefined;
	switch (call.kind) {
		case "execute": {
			const command = typeof raw.command === "string" ? raw.command : Array.isArray(raw.command) ? raw.command.join(" ") : typeof raw.CommandLine === "string" ? raw.CommandLine : (call.title ?? "");
			// Antigravity's daemon is a command left running in the background, as Piopio's own are.
			return { name: "bash", args: { ...raw, command, ...(raw.IsDaemon === true ? { background: true } : {}) } };
		}
		case "edit":
			if (diff && !diff.oldText) return { name: "write", args: { ...raw, path: diff.path ?? path, content: diff.newText } };
			return { name: "edit", args: { ...raw, ...(path ? { path } : {}) } };
		case "read":
			return { name: "read", args: { ...raw, ...(path ? { path } : {}) } };
		case "search":
			return { name: "grep", args: { ...raw, pattern: call.title ?? "" } };
		case "fetch":
			return { name: "web_fetch", args: { ...raw, url: call.title ?? "" } };
		default:
			return { name: call.title?.split(/\s/)[0] || call.kind || "tool", args: raw };
	}
}

/** A Markdown checklist's items: "- [ ] 1. Read a.md" pending, "- [x]" done, "- [/]" or "- [-]" in progress. */
export function checklist(text: string): { text: string; status: "pending" | "in_progress" | "done" }[] {
	return text.split(/\r?\n/).flatMap((line) => {
		const m = /^\s*[-*]\s+\[([ xX/-])\]\s+(.+)$/.exec(line);
		if (!m) return [];
		const item = m[2]!.replace(/^\d+[.)]\s+/, "").replace(/`/g, "").trim();
		return item ? [{ text: item, status: m[1] === " " ? ("pending" as const) : m[1] === "/" || m[1] === "-" ? ("in_progress" as const) : ("done" as const) }] : [];
	});
}

/**
 * Antigravity keeps its plan in a task.md of its own (in its brain folder, written as an "artifact"), not with a plan
 * tool: the file as this call leaves it (`Content` whole, or `Target` replaced with `Replacement` in what it was), so the
 * call reads as Piopio's checklist. Nil for any other call.
 */
export function antigravityPlan(raw: Record<string, unknown>, before: (path: string) => string): { path: string; text: string } | undefined {
	const path = typeof raw.Path === "string" ? raw.Path : undefined;
	if (!path || !raw.ArtifactMetadata || !/\/brain\/[^/]+\/task\.md$/.test(path)) return undefined;
	if (typeof raw.Content === "string") return { path, text: raw.Content };
	let text = before(path);
	const chunks = Array.isArray(raw.ReplacementChunks) ? (raw.ReplacementChunks as { TargetContent?: unknown; ReplacementContent?: unknown }[]).map((c) => [c.TargetContent, c.ReplacementContent]) : [[raw.Target, raw.Replacement]];
	for (const [target, replacement] of chunks) if (typeof target === "string" && typeof replacement === "string") text = text.replace(target, replacement);
	return { path, text };
}

/** A file's start, for a read the agent didn't report (Antigravity sends none): what it read, as far as can be told. */
function fileStart(path: string): string {
	try {
		if (statSync(path).size > 2_000_000) return "";
		return readFileSync(path, "utf8").split("\n").slice(0, 400).join("\n");
	} catch {
		return "";
	}
}

/** An edit's diff content as a unified patch, for the diff card. */
function patchOf(content: AcpToolCall["content"]): string | undefined {
	const diffs = (content ?? []).filter((c): c is { type: "diff"; path: string; oldText?: string | null; newText: string } => c.type === "diff");
	const hunks = diffs.map((d) => {
		const old = d.oldText ? d.oldText.replace(/\n$/, "").split("\n") : [];
		const neu = d.newText.replace(/\n$/, "").split("\n");
		return `@@ -${old.length ? 1 : 0},${old.length} +1,${neu.length} @@\n${[...old.map((l) => `-${l}`), ...neu.map((l) => `+${l}`)].join("\n")}`;
	});
	return hunks.length ? hunks.join("\n") : undefined;
}

export class AcpRuntime extends CodingAgentRuntime {
	private conn?: AcpConnection;
	private sessionId?: string;
	private config: ConfigOption[] = [];
	/** While the agent replays a loaded session: its updates are history Piopio already has. */
	private loading = false;
	private current?: Streaming;
	private readonly tools = new Map<string, ToolState>();
	private starting?: Promise<void>;
	/** Piopio's tools for this conversation, and their address at the tool server. */
	private piopio?: { tools: CapturedTool[]; url: string; close: () => void; prompt: () => Promise<string> };
	/** The agent's calls `piopioName` recognized as Piopio's own when they began: only these pass without asking. */
	private readonly piopioIds = new Set<string>();
	/** What Piopio's tools answered, by call: the card's output when the agent doesn't report it (Antigravity). */
	private readonly piopioResults = new Map<string, string>();
	/** Antigravity's task.md as its last call left it: its next edit applies to this. */
	private planFile?: { path: string; text: string };
	/** The agent can load its session again: only then does its process end when the conversation is idle. */
	private canLoad = false;

	protected get provider(): string {
		return this.options.agent.spec.id;
	}

	private constructor(private readonly options: AcpOpenOptions) {
		super(options);
		this.broker.onAdded = (prompt) => options.onAttention?.(prompt.title);
	}

	static async open(options: AcpOpenOptions): Promise<AcpRuntime> {
		return new AcpRuntime(options);
	}

	protected get agentName(): string {
		return this.options.agent.spec.name;
	}

	// ── The session ──────────────────────────────────────────────────────────

	/** Starts the agent and its session once: the stored one loaded again when it can, else a new one. */
	private ensureSession(): Promise<void> {
		if (this.conn?.alive && this.sessionId) return Promise.resolve();
		this.starting ??= this.startSession().finally(() => (this.starting = undefined));
		return this.starting;
	}

	private async startSession(): Promise<void> {
		const status = await this.options.agent.status();
		const cmd = this.options.agent.command();
		if (!cmd || !status.path) throw new EngineError("AUTH", `${this.agentName} isn't installed on this Mac. Install it, or pick another model.`);
		if (!status.signedIn) throw new EngineError("AUTH", status.problem ?? `${this.agentName} is signed out. Run \`${this.options.agent.spec.signIn}\` in Terminal to sign in, or pick another model.`);
		const network = this.options.networkBlocking?.();
		if (network) throw new EngineError("INVALID", network);
		const blocking = this.options.setupBlocking?.() ?? [];
		if (blocking.length) throw new EngineError("INVALID", `${this.agentName} would run this project's own setup (${blocking.join(", ")}) as it starts, and you haven't trusted the project. Trust it (the project's settings › Permissions, or the banner above the conversation), or pick another model.`);
		const conn = new AcpConnection(cmd.command, cmd.args, this.options.cwd, acpEnv(this.options.agent.spec));
		this.conn = conn;
		conn.onNotification = (method, params) => {
			if (method === "session/update" && params.sessionId === this.sessionId) this.update(params.update as Record<string, unknown> & { sessionUpdate: string });
		};
		conn.onRequest = (method, params) => this.request(method, params);
		conn.onExit = (message) => {
			if (this.conn !== conn) return;
			this.conn = undefined;
			this.sessionId = undefined;
			this.broker.cancelAll();
			if (this.busy) this.fail(message);
		};
		type Caps = { loadSession?: boolean; mcpCapabilities?: { http?: boolean }; sessionCapabilities?: { systemPrompt?: unknown }; _meta?: { antigravity?: { systemPrompt?: { append?: unknown } } } };
		const init = await conn.request<{ agentCapabilities?: Caps }>("initialize", { protocolVersion: 1, clientCapabilities: CLIENT_CAPABILITIES }, 30_000);
		this.canLoad = Boolean(init.agentCapabilities?.loadSession);
		const mcpServers = await this.mcpServers(Boolean(init.agentCapabilities?.mcpCapabilities?.http));
		// What Piopio's tools add to the instructions (connected apps, About me, visuals), the way each agent takes it:
		// ACP's `systemPrompt` in append mode (Codex), or Antigravity's `_meta.antigravity.systemPrompt.append`.
		const append = (await this.piopio?.prompt().catch(() => "")) ?? "";
		const extra = append
			? {
					...(init.agentCapabilities?.sessionCapabilities?.systemPrompt ? { systemPrompt: { mode: "append", content: [{ type: "text", text: append }] } } : {}),
					...(init.agentCapabilities?._meta?.antigravity?.systemPrompt?.append ? { _meta: { antigravity: { systemPrompt: { append } } } } : {}),
				}
			: {};
		let session: { sessionId?: string; configOptions?: ConfigOption[] } | undefined;
		if (this.stored.sessionId && init.agentCapabilities?.loadSession) {
			this.loading = true;
			this.sessionId = this.stored.sessionId;
			session = await conn.request<{ configOptions?: ConfigOption[] }>("session/load", { sessionId: this.stored.sessionId, cwd: this.options.cwd, mcpServers, ...extra }, 60_000).catch(() => undefined);
			this.loading = false;
			if (session) session.sessionId = this.stored.sessionId;
		}
		if (!session) {
			session = await conn.request<{ sessionId: string; configOptions?: ConfigOption[] }>("session/new", { cwd: this.options.cwd, mcpServers, ...extra }, 60_000);
			this.stored.sessionId = session.sessionId;
			this.save();
		}
		this.sessionId = session.sessionId;
		this.config = session.configOptions ?? [];
		// A loaded session may say it's on the model it was recorded with while running another (Codex): set it anyway.
		await this.setOption("model", this.model.id, true);
		await this.applyThinking();
		await this.applyMode();
	}

	/**
	 * Piopio's tools as an MCP server the agent reaches: by address when it can use HTTP (Codex), else through the stdio
	 * bridge it starts (Antigravity CLI).
	 */
	private async mcpServers(http: boolean): Promise<unknown[]> {
		if (!this.options.tools || !this.options.toolServer) return [];
		if (!this.piopio) {
			const { tools: collected, prompt, turn } = collectTools(this.options.tools(this.ask));
			this.piopioTurn = turn;
			if (!collected.length) return [];
			const tools = this.keepingDetails(collected).map((t): CapturedTool => ({
				...t,
				execute: async (callId, params, signal, onUpdate, ctx) => {
					// Why it failed is its answer too: Antigravity doesn't report a tool's result either way.
					const r = await t.execute(callId, params, signal, onUpdate, ctx).catch((error: Error) => ({ content: [{ type: "text", text: error.message }], isError: true }));
					this.piopioResults.set(callId, (r.content ?? []).flatMap((c) => (c.type === "text" ? [c.text ?? ""] : [])).join("\n"));
					return r;
				},
			}));
			const served = await this.options.toolServer.register({ tools: () => tools, callIdFor: (name, args) => this.callIdFor(name, args), signal: () => this.turnAbort.signal });
			this.piopio = { tools, prompt, ...served };
		}
		return http ? [{ type: "http", name: PIOPIO_MCP, url: this.piopio.url, headers: [] }] : [{ name: PIOPIO_MCP, command: process.execPath, args: [bridgeScript()], env: [{ name: TOOLS_URL_VAR, value: this.piopio.url }] }];
	}

	/** One of Piopio's tools asks the user. */
	private ask: ToolAsk = (request, signal) => this.broker.ask({ kind: "approval", title: request.title, tool: request.tool, callId: request.callId, ...(request.detail ? { detail: request.detail } : {}) }, signal);

	/**
	 * One of Piopio's tools, if the agent's tool call is one (agents name MCP tools in their own ways). Its calls are let
	 * through without asking, so a match is strict: a command, an edit or a move never is one, whatever its title says
	 * (a command's title is the command, and "echo web_fetch && …" isn't web_fetch), and the name is the whole call
	 * name or title, or the title as "mcp.piopio.search_conversations" (Codex) or "mcp_piopio_…" (Antigravity), with
	 * nothing after it but its arguments in parentheses: a permission request may not say what kind of call it is.
	 * Codex (codex-acp 2.7) sends an MCP call as kind "execute" with `rawInput` `{ server, tool, arguments }`: that
	 * structure, naming Piopio's server and one of its tools, is a match whatever the kind (a command's `rawInput` is
	 * its command line, never a server).
	 */
	private piopioName(call: Pick<AcpToolCall, "title" | "kind" | "rawInput"> & { name?: string }): string | undefined {
		if (!this.piopio) return undefined;
		const raw = call.rawInput as { server?: unknown; tool?: unknown } | undefined;
		if (raw?.server === PIOPIO_MCP && typeof raw.tool === "string") return this.piopio.tools.find((t) => t.name === raw.tool)?.name;
		if (WRITES.has(call.kind ?? "")) return undefined;
		// Antigravity CLI 1.5 titles them "Run mcp_piopio_browser_open".
		const title = (call.title ?? "").trim().replace(/^Run\s+(?=(?:mcp[._])?piopio)/, "");
		return this.piopio.tools.find((t) => call.name === t.name || title === t.name || new RegExp(`^(?:mcp[._])?piopio(?:\\.|__|_)${t.name}(?:\\(|$)`).test(title))?.name;
	}

	/** Changes one of the session's settings when the agent offers that value. */
	private async setOption(id: string, value: string | undefined, force = false): Promise<void> {
		const option = this.config.find((o) => o.id === id || o.category === id);
		if (!value || !option || (option.currentValue === value && !force) || !option.options?.some((o) => o.value === value) || !this.conn || !this.sessionId) return;
		const r = await this.conn.request<{ configOptions?: ConfigOption[] }>("session/set_config_option", { sessionId: this.sessionId, configId: option.id, value }, 20_000).catch(() => undefined);
		if (r?.configOptions) this.config = r.configOptions;
		else option.currentValue = value;
	}

	private applyMode(): Promise<void> {
		const mode = this.options.chat ? "auto_edit" : this.options.approvalMode();
		return this.setOption("mode", this.options.agent.spec.modes[mode]);
	}

	/** Piopio's thinking level as the agent's ("off" is its lowest). */
	private applyThinking(): Promise<void> {
		if (!this.thinking || this.thinking === "default") return Promise.resolve();
		const levels = this.config.find((o) => o.id === this.options.agent.spec.thinking)?.options?.map((o) => o.value) ?? [];
		const wanted = this.thinking === "off" || this.thinking === "minimal" ? levels[0] : levels.includes(this.thinking) ? this.thinking : undefined;
		return this.setOption(this.options.agent.spec.thinking, wanted);
	}

	// ── Turns ────────────────────────────────────────────────────────────────

	protected async send(input: Input): Promise<void> {
		await this.ensureSession();
		const prompt = [
			...input.attachments.map((a) => (a.kind === "image" ? { type: "image", data: a.data, mimeType: a.mimeType } : { type: "resource", resource: { uri: `file:///${encodeURIComponent(a.path ?? a.name)}`, mimeType: a.mimeType ?? "text/plain", text: a.text } })),
			{ type: "text", text: input.text },
		];
		this.conn!.request<{ stopReason?: string; usage?: Record<string, number> }>("session/prompt", { sessionId: this.sessionId, prompt })
			.then((r) => this.turnEnded(r))
			.catch((error: Error) => this.fail(error.message));
	}

	private turnEnded(result: { stopReason?: string; usage?: Record<string, number> }): void {
		this.endAssistant();
		// A command still going when the turn ends (a dev server the agent left serving) didn't fail: it shows what it
		// printed and that it's still running. Anything else left open, or a turn you stopped, ends as failed.
		for (const [id, t] of this.tools) {
			if (t.done) continue;
			const running = t.name === "bash" && result.stopReason !== "cancelled";
			if (running) {
				t.terminal = `${t.terminal}${t.terminal && !t.terminal.endsWith("\n") ? "\n" : ""}Still running in ${this.agentName} when its turn ended.`;
				t.leftRunning = true;
			}
			this.endTool(id, { toolCallId: id, status: running ? "completed" : "failed" }, t);
		}
		// The plan pays (CA6): tokens, no spending.
		const u = result.usage;
		if (u) {
			const usage = { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cacheRead: u.cachedReadTokens ?? 0, cacheWrite: u.cachedWriteTokens ?? 0, cost: { total: 0 } };
			const last = [...this.stored.messages].reverse().find((m) => m.role === "assistant") as { usage?: typeof usage } | undefined;
			if (last) last.usage = usage;
			const cur = this.builder.snapshot().state.usage ?? emptyUsage();
			this.builder.setState({ usage: { ...cur, inputTokens: cur.inputTokens + usage.input, outputTokens: cur.outputTokens + usage.output, cacheReadTokens: cur.cacheReadTokens + usage.cacheRead, cacheWriteTokens: cur.cacheWriteTokens + usage.cacheWrite } });
			this.save();
		}
		if (result.stopReason === "refusal") this.turnError = `${this.agentName} declined to go on.`;
		else if (result.stopReason === "max_tokens" || result.stopReason === "max_turn_requests") this.turnError = `${this.agentName} stopped: it reached its limit for one turn.`;
		if (result.stopReason === "refusal") this.builder.system(`e${Date.now()}`, "warn", `${this.agentName} declined to go on.`);
		else if (result.stopReason === "max_tokens" || result.stopReason === "max_turn_requests") this.builder.system(`e${Date.now()}`, "warn", `${this.agentName} stopped: it reached its limit for one turn.`);
		this.finishTurn();
	}

	/** Only an agent that loads its sessions again is ended when idle: one that can't would forget the conversation. */
	protected armIdle(): void {
		if (this.conn && this.canLoad && this.stored.sessionId) this.idle.arm();
	}

	protected endIdle(): void {
		if (this.starting) return this.idle.arm();
		void this.endConnection();
	}

	/** Ends the agent's process; Piopio's tool server stays, for the session loaded on the next message. */
	private async endConnection(): Promise<void> {
		const conn = this.conn;
		const sessionId = this.sessionId;
		this.conn = undefined;
		this.sessionId = undefined;
		if (conn && sessionId) await conn.request("session/close", { sessionId }, 3000).catch(() => undefined);
		conn?.close();
	}

	// ── What the agent says ──────────────────────────────────────────────────

	private beginAssistant(): Streaming {
		const index = this.stored.messages.length;
		this.stored.messages.push({ role: "assistant", content: [], provider: this.options.agent.spec.id, model: this.model.id, timestamp: Date.now() });
		const s: Streaming = { id: `m${index}`, index, blocks: [], part: -1 };
		this.current = s;
		this.builder.assistantStart(s.id, `${this.options.agent.spec.id}/${this.model.id}`);
		return s;
	}

	private chunk(kind: "text" | "thinking", text: string, messageId?: string): void {
		if (!text) return;
		const s = this.current ?? this.beginAssistant();
		if (s.lastKind !== kind) {
			s.part++;
			s.lastKind = kind;
			s.blocks.push(kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
		} else if (messageId && s.messageId && messageId !== s.messageId) {
			// Another of its messages, right after the last (Codex says "Halfway there" between two steps): a new paragraph.
			const last = s.blocks[s.blocks.length - 1]!;
			const so = last.type === "text" ? last.text : last.type === "thinking" ? last.thinking : "";
			if (so && !so.endsWith("\n\n")) text = `${so.endsWith("\n") ? "\n" : "\n\n"}${text}`;
		}
		if (messageId) s.messageId = messageId;
		const block = s.blocks[s.blocks.length - 1]!;
		if (block.type === "text") block.text += text;
		else if (block.type === "thinking") block.thinking += text;
		this.builder.assistantDelta(s.part, kind, text);
	}

	protected endAssistant(): void {
		const s = this.current;
		if (!s) return;
		this.current = undefined;
		// Codex warns, when a session loads, that it resumes on its default model; Piopio sets the recorded one right after.
		for (const b of s.blocks) if (b.type === "text") b.text = b.text.replace(STALE_MODEL_WARNING, "");
		const message = { role: "assistant" as const, content: s.blocks, provider: this.options.agent.spec.id, model: this.model.id, timestamp: (this.stored.messages[s.index]?.timestamp as number | undefined) ?? Date.now() };
		this.stored.messages[s.index] = message;
		this.save();
		this.builder.assistantEnd(message);
		for (const b of s.blocks) if (b.type === "toolCall") this.builder.toolStart(b.id, b.name, b.arguments);
	}

	private update(u: Record<string, unknown> & { sessionUpdate: string }): void {
		if (this.loading) return;
		const content = u.content as { type?: string; text?: string } | undefined;
		switch (u.sessionUpdate) {
			case "agent_message_chunk":
			case "agent_message":
				if (content?.type === "text") this.chunk("text", content.text ?? "", typeof u.messageId === "string" ? u.messageId : undefined);
				break;
			case "agent_thought_chunk":
			case "agent_thought":
				if (content?.type === "text") this.chunk("thinking", content.text ?? "");
				break;
			case "tool_call":
				this.toolCall(u as unknown as AcpToolCall);
				break;
			case "tool_call_update":
				this.toolUpdate(u as unknown as AcpToolCall);
				break;
			case "plan": {
				const entries = (u.entries as { content?: string; status?: string }[] | undefined) ?? [];
				const todos = entries.map((e) => ({ text: e.content ?? "", status: e.status === "completed" ? ("done" as const) : e.status === "in_progress" ? ("in_progress" as const) : ("pending" as const) }));
				this.stored.todos = todos; // for whoever takes the conversation over (handoff.ts)
				this.save();
				this.builder.setState({ todos });
				break;
			}
			case "usage_update":
				if (typeof u.used === "number" && typeof u.size === "number") this.builder.setState({ context: { tokens: u.used, window: u.size } });
				break;
			case "config_option_update":
				if (Array.isArray(u.configOptions)) this.config = u.configOptions as ConfigOption[];
				break;
		}
		this.emit();
	}

	/** A new tool call: it ends the answer so far and shows as running (its arguments may still grow). */
	private toolCall(call: AcpToolCall): void {
		if (this.tools.has(call.toolCallId)) return this.toolUpdate(call);
		const own = this.piopioName(call as AcpToolCall & { name?: string });
		// Codex wraps an MCP call's arguments: { server, tool, arguments }. Antigravity adds its own `toolSummary`.
		const { toolSummary: _summary, ...bare } = (call.rawInput ?? {}) as Record<string, unknown>;
		const ownArgs = (call.rawInput?.arguments && typeof call.rawInput.arguments === "object" ? call.rawInput.arguments : bare) as Record<string, unknown>;
		const plan = own ? undefined : antigravityPlan((call.rawInput ?? (call as { args?: Record<string, unknown> }).args ?? {}) as Record<string, unknown>, (path) => (this.planFile?.path === path ? this.planFile.text : fileStart(path)));
		const items = plan ? checklist(plan.text) : [];
		if (plan) this.planFile = plan;
		if (items.length) {
			this.stored.todos = items; // for whoever takes the conversation over (handoff.ts)
			this.builder.setState({ todos: items });
		}
		const tool = own ? { name: own, args: ownArgs } : items.length ? { name: "todo", args: { items, path: plan!.path } } : acpTool(call);
		if (own) {
			this.piopioCalls.push({ id: call.toolCallId, name: own, input: JSON.stringify(ownArgs) });
			this.piopioIds.add(call.toolCallId);
		}
		const s = this.current ?? this.beginAssistant();
		s.blocks.push({ type: "toolCall", id: call.toolCallId, name: tool.name, arguments: tool.args });
		this.tools.set(call.toolCallId, { name: tool.name, args: tool.args, at: Date.now(), terminal: call._meta?.terminal_output_delta?.data ?? "", done: false });
		this.endAssistant();
		if (call.status === "completed" || call.status === "failed") this.endTool(call.toolCallId, call, this.tools.get(call.toolCallId)!);
	}

	private toolUpdate(call: AcpToolCall): void {
		const t = this.tools.get(call.toolCallId);
		if (!t || t.done) return;
		if (call._meta?.terminal_output_delta?.data) t.terminal += call._meta.terminal_output_delta.data;
		if (typeof call._meta?.terminal_exit?.exit_code === "number") t.exitCode = call._meta.terminal_exit.exit_code;
		if (call.status === "completed" || call.status === "failed") this.endTool(call.toolCallId, call, t);
		else if (t.terminal) this.builder.toolOutput(call.toolCallId, { set: t.terminal });
	}

	private endTool(id: string, call: AcpToolCall, t: ToolState): void {
		t.done = true;
		this.tools.delete(id);
		this.piopioIds.delete(id);
		const texts = (call.content ?? []).flatMap((c) => (c.type === "content" && c.content.type === "text" ? [c.content.text ?? ""] : []));
		const images = (call.content ?? []).flatMap((c) => (c.type === "content" && c.content.type === "image" && c.content.data ? [{ type: "image" as const, data: c.content.data, mimeType: c.content.mimeType ?? "image/png" }] : []));
		// Codex reports an MCP tool's result as `rawOutput.result.content`.
		const mcp = (call.rawOutput?.result as { content?: { type: string; text?: string }[] } | undefined)?.content ?? [];
		const raw = typeof call.rawOutput?.output === "string" ? call.rawOutput.output : mcp.flatMap((c) => (c.type === "text" ? [c.text ?? ""] : [])).join("\n");
		let output = texts.join("\n") || t.terminal || raw || this.piopioResults.get(id) || "";
		// Its plan as Piopio's checklist says how far it is; a read it didn't report shows the file it read.
		if (!output && t.name === "todo" && Array.isArray(t.args.items)) {
			const list = t.args.items as { status: string }[];
			output = `${list.filter((i) => i.status === "done").length} of ${list.length} done.`;
		}
		if (!output && t.name === "read" && typeof t.args.path === "string" && call.status !== "failed") output = fileStart(t.args.path);
		this.piopioResults.delete(id);
		const exit = t.exitCode ?? (typeof call.rawOutput?.exit_code === "number" ? call.rawOutput.exit_code : undefined);
		const failed = call.status === "failed" || (exit !== undefined && exit !== 0);
		if (t.name === "bash" && exit !== undefined && !/exited with code/.test(output)) output = `${output}${output.endsWith("\n") || !output ? "" : "\n"}Command exited with code ${exit}`;
		const patch = t.name === "edit" || t.name === "write" ? patchOf(call.content) : undefined;
		const taken = patch && t.name === "edit" ? { details: { patch } as Record<string, unknown> } : this.takeDetails(id);
		const details = t.leftRunning ? { details: { ...((taken as { details?: Record<string, unknown> } | undefined)?.details ?? {}), leftRunning: true } } : taken;
		const piContent: PiContentBlock[] = [{ type: "text", text: output }, ...images];
		this.stored.messages.push({ role: "toolResult", toolCallId: id, toolName: t.name, content: piContent, ...details, isError: failed, timestamp: Date.now() });
		this.save();
		this.builder.toolEnd(id, output, failed, Date.now() - t.at, { ...details, content: piContent });
	}

	// ── What the agent asks ──────────────────────────────────────────────────

	private async request(method: string, params: Record<string, unknown>): Promise<unknown> {
		if (method !== "session/request_permission") throw Object.assign(new Error("Method not found"), { code: -32601 });
		const call = (params.toolCall ?? {}) as AcpToolCall;
		const options = (params.options as { optionId: string; name: string; kind: string }[] | undefined) ?? [];
		const pick = (...kinds: string[]) => options.find((o) => kinds.includes(o.kind))?.optionId;
		// Piopio's own tools ask the user themselves where they need to (docs/spec/31 CA8). Codex's request names only the
		// call: then it's Piopio's only if `piopioName` said so when the call began, never because the name the card gives
		// it matches (an agent's own tool titled "browser_open …" would be named `browser_open`; audit 2026-12-11, M-12).
		const known = this.tools.get(call.toolCallId);
		if (this.piopioName(call as AcpToolCall & { name?: string }) || this.piopioIds.has(call.toolCallId)) return { outcome: { outcome: "selected", optionId: pick("allow_once", "allow_always") } };
		const reject = { outcome: { outcome: "selected", optionId: pick("reject_once", "reject_always") } };
		// Read only refuses changes outright (an agent's "read-only" may still ask), and lets a command that only reads run,
		// as Ask does without asking: Antigravity asks even for `git diff`, and a review needs it (docs/spec/60 §11).
		if (!this.options.chat && this.options.approvalMode() === "read_only" && call.kind === "execute" && this.onlyReads(call.rawInput)) {
			const once = pick("allow_once");
			if (once) return { outcome: { outcome: "selected", optionId: once } };
		}
		if (!this.options.chat && this.options.approvalMode() === "read_only" && WRITES.has(call.kind ?? "")) return pick("reject_once", "reject_always") ? reject : { outcome: { outcome: "cancelled" } };
		// Codex's request may name only the call: the card then shows the call as Piopio already has it.
		const tool = known && !call.rawInput && !call.title ? { name: known.name, args: known.args } : acpTool(call);
		const file = typeof tool.args.path === "string" ? tool.args.path.split("/").pop() : undefined;
		const title = tool.name === "bash" ? "Run a command" : tool.name === "write" ? `Write ${file ?? "a file"}` : tool.name === "edit" ? `Edit ${file ?? "a file"}` : `Use ${call.title ?? tool.name}`;
		const detail = tool.name === "bash" ? String(tool.args.command ?? "") : typeof tool.args.path === "string" ? tool.args.path : undefined;
		const always = pick("allow_always");
		const answer = await this.broker.ask({
			kind: "approval",
			title,
			...(detail ? { detail } : {}),
			tool: tool.name,
			callId: call.toolCallId,
			...(always ? { rule: tool.name === "bash" ? { kind: "command" as const, pattern: String(tool.args.command ?? "").trim().split(/\s+/)[0] ?? "" } : { kind: "tool" as const, pattern: tool.name } } : {}),
		});
		if (!answer) return { outcome: { outcome: "cancelled" } };
		if (answer.decision === "always" && always) return { outcome: { outcome: "selected", optionId: always } };
		if (answer.decision === "allow" || answer.decision === "always") return { outcome: { outcome: "selected", optionId: pick("allow_once", "allow_always") } };
		return reject;
	}

	/** Whether the command a request carries only reads the project (policy.ts `readsOnly`), run where the conversation is. */
	private onlyReads(raw: Record<string, unknown> | undefined): boolean {
		const command = raw?.command ?? raw?.CommandLine;
		const where = raw?.cwd ?? raw?.Cwd;
		if (typeof command !== "string" || !command.trim()) return false;
		if (where !== undefined && (typeof where !== "string" || resolve(where) !== resolve(this.options.cwd))) return false;
		return readsOnly(command, this.options.cwd, homedir());
	}

	// ── Controls ─────────────────────────────────────────────────────────────

	protected async interrupt(): Promise<void> {
		if (this.conn && this.sessionId) this.conn.notify("session/cancel", { sessionId: this.sessionId });
	}

	protected setAgentModel(id: string): Promise<void> {
		return this.setOption("model", id);
	}

	protected setAgentThinking(): Promise<void> {
		return this.applyThinking();
	}

	protected setAgentMode(): Promise<void> {
		return this.applyMode();
	}

	/** The agent's own sandbox, in the modes its spec says (Codex's read-only and workspace-write). */
	protected sandboxIn(mode: ApprovalMode): boolean {
		return this.options.agent.spec.sandboxed?.includes(mode) ?? false;
	}

	protected async closeAgent(): Promise<void> {
		const conn = this.conn;
		this.conn = undefined;
		if (conn && this.sessionId) await conn.request("session/close", { sessionId: this.sessionId }, 3000).catch(() => undefined);
		conn?.close();
		this.piopio?.close();
		this.piopio = undefined;
	}
}
