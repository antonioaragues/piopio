/**
 * A conversation run by Claude Code (docs/spec/31, phase A1): the user's own `claude`, signed in with their plan,
 * driven through the Claude Agent SDK in streaming-input mode. Claude Code runs its own loop, tools and settings; this
 * runtime turns its messages into Piopio's timeline, its permission requests into Piopio's prompts (the composer tray),
 * and keeps Piopio's copy of the transcript (pi-shaped messages, as `TimelineBuilder` reads them) with Claude Code's
 * session id, so a reopened conversation shows its history and continues the same Claude Code session.
 */
import { homedir } from "node:os";
import { dirname, resolve, sep } from "node:path";
import { readsOnly } from "@piopio/pi-extensions";
import type { ApprovalMode, PromptResponse } from "@piopio/protocol";
import { CLAUDE_CODE, CLAUDE_CODE_NAME, type AgentMessage, type AgentPermissionMode, type AgentQuery, type AgentUserMessage, type CanUseTool, type ClaudeCodeAgent } from "../coding-agents.js";
import { EngineError } from "../models.js";
import type { PiContentBlock, PiUsage } from "@piopio/runtime";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { collectTools, PIOPIO_MCP, PIOPIO_MCP_PREFIX, piopioServer } from "./claude-code-tools.js";
import { CLAUDE_CODE_TOOLS_OFF, claudeCodeEnv } from "./claude-code-env.js";
import { CodingAgentRuntime, type CodingAgentOptions, type Input } from "./coding-agent-runtime.js";

export type ClaudeCodeOpenOptions = CodingAgentOptions & {
	cwd: string;
	agent: ClaudeCodeAgent;
	/** Something waits on the user (an approval, a question), for notifications. */
	onAttention?: (kind: "approval" | "question", message: string) => void;
	/**
	 * Piopio's own tools (docs/spec/31 CA8): the extensions Build loads, given a way to ask the user. Served to Claude Code
	 * as the "piopio" MCP server.
	 */
	tools?: (ask: ToolAsk) => ExtensionFactory[];
	/**
	 * May the project's own Claude Code settings load (hooks, MCP servers, CLAUDE.md)? Read when a session starts;
	 * without it they do. Untrusted, only the user's own setup applies.
	 */
	projectTrusted?: () => boolean;
	/** A task another agent handed it (docs/spec/60): it answers in its last message, so Read only isn't plan mode. */
	handed?: boolean;
};

/** How one of Piopio's tools asks the user (a connector's change, acting on a site): through the composer tray. */
export type ToolAsk = (request: { title: string; tool: string; callId: string; detail?: string }, signal: AbortSignal | undefined) => Promise<PromptResponse | undefined>;

/** Claude Code's tools that change files or may, and those of them that run a command. */
const CHANGES: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash", "Monitor"]);
const COMMANDS: ReadonlySet<string> = new Set(["Bash", "Monitor"]);
const READ_ONLY = "This conversation is read only: it can't change files or run commands that might, tests included. Read with cat, grep, ls or git diff, and say what you'd change instead.";

/**
 * Whether Read only refuses this call: an edit, or a command that does more than read (policy.ts `readsOnly`, as on
 * Codex and Antigravity). Claude Code's plan mode doesn't refuse them itself: it runs `node x.js` in its sandbox and
 * leaves the rest to the model. `plans`: plan mode's own plan file, in Claude Code's folder, may be written.
 */
export function readOnlyRefuses(tool: string, input: Record<string, unknown>, cwd: string, plans: boolean, home = homedir()): boolean {
	if (!CHANGES.has(tool)) return false;
	if (COMMANDS.has(tool)) return typeof input.command !== "string" || !readsOnly(input.command, cwd, home);
	const folder = resolve(process.env.CLAUDE_CONFIG_DIR ?? `${home}/.claude`, "plans") + sep;
	return !(plans && typeof input.file_path === "string" && resolve(cwd, input.file_path).startsWith(folder));
}

/** Piopio's approval modes as Claude Code's permission modes (CA4). */
export function permissionMode(mode: ApprovalMode): AgentPermissionMode {
	if (mode === "read_only") return "plan";
	if (mode === "auto_edit") return "acceptEdits";
	if (mode === "full_auto") return "bypassPermissions";
	return "default";
}

/** Piopio's thinking levels as Claude Code's effort. */
function effortFor(thinking: string | undefined): string | undefined {
	if (!thinking || thinking === "default") return undefined;
	if (thinking === "off" || thinking === "minimal") return "low";
	return ["low", "medium", "high", "xhigh", "max"].includes(thinking) ? thinking : undefined;
}

/**
 * Claude Code's tools under Piopio's names, so the transcript gives them its file, diff and terminal details
 * (`timeline/tool-details.ts`); other tools keep their own names.
 */
export function piopioTool(name: string, input: Record<string, unknown>): { name: string; args: Record<string, unknown> } {
	// Piopio's own tools, by their own names (the transcript draws visuals, browser and connector calls as it does in Build).
	if (name.startsWith(PIOPIO_MCP_PREFIX)) return { name: name.slice(PIOPIO_MCP_PREFIX.length), args: input };
	const path = typeof input.file_path === "string" ? input.file_path : typeof input.notebook_path === "string" ? input.notebook_path : undefined;
	switch (name) {
		case "Bash":
			return { name: "bash", args: input };
		case "Read":
			return { name: "read", args: { ...input, ...(path ? { path } : {}) } };
		case "Write":
			return { name: "write", args: { ...input, ...(path ? { path } : {}) } };
		case "Edit":
		case "MultiEdit":
		case "NotebookEdit":
			return { name: "edit", args: { ...input, ...(path ? { path } : {}) } };
		case "Grep":
			return { name: "grep", args: input };
		case "Glob":
			return { name: "find", args: input };
		case "WebSearch":
			return { name: "web_search", args: input };
		case "WebFetch":
			return { name: "web_fetch", args: input };
		case "TodoWrite": {
			const todos = Array.isArray(input.todos) ? (input.todos as { content?: unknown; status?: unknown }[]) : [];
			const items = todos.map((t) => ({ text: String(t.content ?? ""), status: t.status === "completed" ? "done" : t.status === "in_progress" ? "in_progress" : "pending" }));
			return { name: "todo", args: { ...input, items } };
		}
		default:
			return { name, args: input };
	}
}

/** An Edit's change as a unified patch (old lines out, new lines in), for the diff card. */
export function editPatch(input: Record<string, unknown>): string | undefined {
	const edits = Array.isArray(input.edits) ? (input.edits as { old_string?: unknown; new_string?: unknown }[]) : [{ old_string: input.old_string, new_string: input.new_string }];
	const hunks = edits.flatMap((e) => {
		if (typeof e.old_string !== "string" || typeof e.new_string !== "string") return [];
		const old = e.old_string.split("\n");
		const neu = e.new_string.split("\n");
		return [`@@ -1,${old.length} +1,${neu.length} @@\n${[...old.map((l) => `-${l}`), ...neu.map((l) => `+${l}`)].join("\n")}`];
	});
	return hunks.length ? hunks.join("\n") : undefined;
}

/** What an approval asks, in Piopio's words ("Run a command", "Edit notes.md"); the composer already names the agent. */
function approvalTitle(tool: string, input: Record<string, unknown>): { title: string; detail?: string } {
	const path = typeof input.file_path === "string" ? input.file_path : undefined;
	const file = path?.split("/").pop();
	if (tool === "Bash") return { title: "Run a command", ...(typeof input.command === "string" ? { detail: input.command } : {}) };
	if (tool === "Write") return { title: file ? `Write ${file}` : "Write a file", ...(path ? { detail: path } : {}) };
	if (tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") return { title: file ? `Edit ${file}` : "Edit a file", ...(path ? { detail: path } : {}) };
	if (tool === "WebFetch") return { title: "Open a page", ...(typeof input.url === "string" ? { detail: input.url } : {}) };
	if (tool.startsWith("mcp__")) return { title: `Use ${tool.split("__").slice(2).join("__") || tool}`, detail: JSON.stringify(input).slice(0, 400) };
	return { title: `Use ${tool}`, detail: JSON.stringify(input).slice(0, 400) };
}

/** The rule "Always allow" adds, in Piopio's words, from Claude Code's own suggestion. */
function ruleFor(tool: string, input: Record<string, unknown>, suggestions: unknown[] | undefined): { kind: "command" | "tool" | "path"; pattern: string } | undefined {
	if (!suggestions?.length) return undefined;
	if (tool === "Bash" && typeof input.command === "string") return { kind: "command", pattern: input.command.trim().split(/\s+/)[0] ?? input.command };
	if ((tool === "Write" || tool === "Edit" || tool === "MultiEdit") && typeof input.file_path === "string") return { kind: "path", pattern: `${dirname(input.file_path)}/**` };
	return { kind: "tool", pattern: tool };
}

const textOf = (content: unknown): string => {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return (content as { type?: string; text?: string }[]).map((b) => (b.type === "text" ? (b.text ?? "") : b.type === "image" ? "[image]" : "")).filter(Boolean).join("\n");
};

function imagesOf(content: unknown): PiContentBlock[] {
	if (!Array.isArray(content)) return [];
	return (content as { type?: string; source?: { type?: string; media_type?: string; data?: string } }[]).flatMap((b) =>
		b.type === "image" && b.source?.type === "base64" && b.source.data ? [{ type: "image" as const, mimeType: b.source.media_type ?? "image/png", data: b.source.data }] : [],
	);
}

/** An API key pays (Anthropic Console, a helper, an org key); a Claude plan signs in with OAuth and reports "none". */
export function billedByKey(source: unknown): boolean {
	return typeof source === "string" && source !== "none" && source !== "oauth";
}

function usageOf(u: unknown): PiUsage | undefined {
	if (!u || typeof u !== "object") return undefined;
	const x = u as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
	// A plan pays, not Piopio's spending (CA6); with an API key, the result's total is added (`charge`).
	return { input: x.input_tokens ?? 0, output: x.output_tokens ?? 0, cacheRead: x.cache_read_input_tokens ?? 0, cacheWrite: x.cache_creation_input_tokens ?? 0, cost: { total: 0 } };
}

/** A queue the SDK reads the user's messages from (streaming input); `end()` lets the session finish. */
class Inbox implements AsyncIterable<AgentUserMessage> {
	private queue: AgentUserMessage[] = [];
	private waiting?: (r: IteratorResult<AgentUserMessage>) => void;
	private ended = false;

	push(message: AgentUserMessage): void {
		if (this.waiting) {
			const w = this.waiting;
			this.waiting = undefined;
			w({ value: message, done: false });
		} else this.queue.push(message);
	}

	end(): void {
		this.ended = true;
		this.waiting?.({ value: undefined as never, done: true });
		this.waiting = undefined;
	}

	[Symbol.asyncIterator](): AsyncIterator<AgentUserMessage> {
		return {
			next: () => {
				const next = this.queue.shift();
				if (next) return Promise.resolve({ value: next, done: false });
				if (this.ended) return Promise.resolve({ value: undefined as never, done: true });
				return new Promise((resolve) => (this.waiting = resolve));
			},
		};
	}
}

/** The SDK's `rate_limit_event`: how the plan is doing. `resetsAt` is in seconds. */
type RateLimitInfo = { status?: string; resetsAt?: number; rateLimitType?: string; isUsingOverage?: boolean };

type Streaming = { id: string; index: number; messageId?: string; blocks: PiContentBlock[]; usage?: PiUsage; error?: string };

export class ClaudeCodeRuntime extends CodingAgentRuntime {
	private query?: AgentQuery;
	private inbox?: Inbox;
	private current?: Streaming;
	private readonly toolStarted = new Map<string, { name: string; input: Record<string, unknown>; at: number }>();
	private stderr = "";
	/**
	 * Claude Code signed in with an API key (not a plan): what it reports spending is spending (docs/spec/31 CA6 covers
	 * plans). `spent` is the query's running total already counted; the SDK's `total_cost_usd` is cumulative per query.
	 */
	private billed = false;
	private spent = 0;
	/** The thinking level changed: Claude Code's session restarts (resumed) with the new effort after this turn. */
	private restart = false;
	/** Whether the running session started in Claude Code's sandbox: set when it starts, so a change restarts it. */
	private querySandboxed = false;

	protected readonly agentName = CLAUDE_CODE_NAME;
	protected readonly provider = CLAUDE_CODE;

	private constructor(private readonly options: ClaudeCodeOpenOptions) {
		super(options);
		this.broker.onAdded = (prompt) => options.onAttention?.(prompt.kind === "question" ? "question" : "approval", prompt.title);
	}

	static async open(options: ClaudeCodeOpenOptions): Promise<ClaudeCodeRuntime> {
		return new ClaudeCodeRuntime(options);
	}

	/** Claude Code's own session id, once it started one. */
	get sessionId(): string | undefined {
		return this.stored.sessionId;
	}

	protected async send(input: Input): Promise<void> {
		await this.ensureQuery();
		this.inbox!.push({ type: "user", message: { role: "user", content: this.content(input) }, parent_tool_use_id: null });
	}

	/** The message as Claude Code reads it: words, text files inline, images as image blocks. */
	private content(input: Input): unknown {
		if (!input.attachments.length) return input.text;
		const blocks: unknown[] = [];
		for (const a of input.attachments) {
			if (a.kind === "image") blocks.push({ type: "image", source: { type: "base64", media_type: a.mimeType, data: a.data } });
			else blocks.push({ type: "text", text: `${a.path ?? a.name}:\n\n${a.text}` });
		}
		blocks.push({ type: "text", text: input.text });
		return blocks;
	}

	private async ensureQuery(): Promise<void> {
		if (this.query) return;
		const status = await this.options.agent.status();
		if (!status.path) throw new EngineError("AUTH", `${CLAUDE_CODE_NAME} isn't installed on this Mac. Install it, or pick another model.`);
		if (!status.signedIn) throw new EngineError("AUTH", `${CLAUDE_CODE_NAME} is signed out. Run \`claude\` in Terminal to sign in, or pick another model.`);
		const network = this.options.networkBlocking?.();
		if (network) throw new EngineError("INVALID", network);
		const query = await this.options.agent.queryFn();
		const mode = this.options.chat ? "acceptEdits" : this.permissions(this.options.approvalMode());
		this.querySandboxed = this.sandboxIn(this.currentMode());
		const effort = effortFor(this.thinking);
		const piopio = this.options.tools ? collectTools(this.options.tools(this.ask)) : undefined;
		this.piopioTurn = piopio?.turn;
		const tools = piopio ? await piopio.prompt().catch(() => "") : "";
		const append = this.options.handed ? `${tools}\n\nAnother agent handed you this task and reads only your last message: put your whole answer in it.${this.options.approvalMode() === "read_only" ? ` ${READ_ONLY}` : ""}`.trim() : tools;
		this.inbox = new Inbox();
		this.stderr = "";
		// A resumed session's first result carries its earlier turns' total, which its messages already count.
		this.spent = this.stored.sessionId ? this.stored.messages.reduce((sum, m) => sum + (((m as { usage?: PiUsage }).usage?.cost?.total as number | undefined) ?? 0), 0) : 0;
		this.query = query({
			prompt: this.inbox,
			options: {
				cwd: this.options.cwd,
				pathToClaudeCodeExecutable: status.path,
				model: this.model.id,
				permissionMode: mode,
				...(mode === "bypassPermissions" ? { allowDangerouslySkipPermissions: true } : {}),
				canUseTool: this.canUseTool,
				hooks: { PreToolUse: [{ hooks: [this.beforeTool] }] },
				includePartialMessages: true,
				thinking: { type: "adaptive", display: "summarized" },
				...(effort ? { effort } : {}),
				...(this.stored.sessionId ? { resume: this.stored.sessionId } : {}),
				...(piopio?.tools.length ? { mcpServers: { [PIOPIO_MCP]: piopioServer(this.keepingDetails(piopio.tools), (name, args) => this.callIdFor(name, args), () => this.turnAbort.signal) } } : {}),
				// Claude Code's own system prompt, with what Piopio's tools add (connected apps, About me, visuals).
				...(append ? { systemPrompt: { type: "preset", preset: "claude_code", append } } : {}),
				// The user's own Claude Code setup applies: CLAUDE.md, their settings, MCP servers and skills (CA2). The
				// project's only when it's trusted: its hooks and MCP servers run code on this Mac.
				settingSources: this.options.projectTrusted?.() === false ? ["user"] : ["user", "project", "local"],
				stderr: (data: string) => (this.stderr = (this.stderr + data).slice(-2000)),
				// Its environment and the tools of its own Piopio can't show (claude-code-env.ts).
				env: claudeCodeEnv(),
				disallowedTools: CLAUDE_CODE_TOOLS_OFF,
				// Its own sandbox (CA13): commands write only in the project, with the same asks as before; one that
				// needs out asks again through canUseTool. Off in Full access, as Piopio's own is.
				...(this.querySandboxed ? { sandbox: { enabled: true, failIfUnavailable: false, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: true } } : {}),
			},
		});
		void this.pump(this.query);
	}

	private async pump(q: AgentQuery): Promise<void> {
		try {
			for await (const m of q) this.apply(m);
			if (this.busy) this.fail(this.stderr.trim().split("\n").pop() || `${CLAUDE_CODE_NAME} stopped.`);
		} catch (error) {
			const message = (error as Error).message || `${CLAUDE_CODE_NAME} stopped.`;
			// A session Claude Code no longer has: the next message starts a new one.
			if (/no conversation found|session.*not found/i.test(message + this.stderr) && this.stored.sessionId) {
				delete this.stored.sessionId;
				this.save();
			}
			if (this.busy) this.fail(message);
		} finally {
			if (this.query === q) {
				this.query = undefined;
				this.inbox = undefined;
			}
		}
	}

	private apply(m: AgentMessage): void {
		if (m.parent_tool_use_id) return; // a subagent's inner messages (Claude Code's Task tool): its result arrives as the tool's output
		if (m.type === "system" && m.subtype === "init") this.billed = billedByKey(m.apiKeySource);
		if (m.type === "system" && m.subtype === "init" && typeof m.session_id === "string") {
			if (this.stored.sessionId !== m.session_id) {
				this.stored.sessionId = m.session_id;
				this.save();
			}
			return;
		}
		if (m.type === "rate_limit_event") return this.rateLimit(m.rate_limit_info as RateLimitInfo | undefined);
		if (m.type === "stream_event") return this.streamEvent(m.event as { type: string; index?: number; delta?: { type: string; text?: string; thinking?: string }; message?: { id?: string } });
		if (m.type === "assistant") return this.assistant(m);
		if (m.type === "user") return this.toolResults(m);
		if (m.type === "result") return this.result(m);
	}

	/** How its plan is doing (docs/spec/61): only refused, or going on with paid extra usage, matters. */
	private rateLimit(info: RateLimitInfo | undefined): void {
		const rejected = info?.status === "rejected" && !info.isUsingOverage;
		if (!info || (!rejected && !info.isUsingOverage)) return;
		const family = /^seven_day_(opus|sonnet)$/.exec(info.rateLimitType ?? "")?.[1];
		this.planLimit = { ...(rejected ? { rejected } : { overage: true }), ...(info.resetsAt ? { resetsAt: info.resetsAt * 1000 } : {}), ...(family ? { family } : {}) };
	}

	private beginAssistant(messageId?: string): Streaming {
		const index = this.stored.messages.length;
		// Reserved now, so the tool results that follow get the next places; filled in when the message ends.
		this.stored.messages.push({ role: "assistant", content: [], provider: CLAUDE_CODE, model: this.model.id, timestamp: Date.now() });
		const s: Streaming = { id: `m${index}`, index, blocks: [], ...(messageId ? { messageId } : {}) };
		this.current = s;
		this.builder.assistantStart(s.id, `${CLAUDE_CODE}/${this.model.id}`);
		return s;
	}

	private streamEvent(e: { type: string; index?: number; delta?: { type: string; text?: string; thinking?: string }; message?: { id?: string } }): void {
		if (e.type === "message_start") {
			this.endAssistant();
			this.beginAssistant(e.message?.id);
		} else if (e.type === "content_block_delta" && this.current) {
			if (e.delta?.type === "text_delta") this.builder.assistantDelta(e.index ?? 0, "text", e.delta.text ?? "");
			else if (e.delta?.type === "thinking_delta") this.builder.assistantDelta(e.index ?? 0, "thinking", e.delta.thinking ?? "");
		} else if (e.type === "message_stop") {
			this.endAssistant();
		}
		this.emit();
	}

	private assistant(m: AgentMessage): void {
		const message = (m.message ?? {}) as { id?: string; content?: { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: Record<string, unknown> }[]; usage?: unknown };
		let s = this.current;
		if (!s || (message.id && s.messageId && s.messageId !== message.id)) {
			this.endAssistant();
			s = this.beginAssistant(message.id);
		}
		s.messageId ??= message.id;
		for (const b of message.content ?? []) {
			if (b.type === "text" && b.text) s.blocks.push({ type: "text", text: b.text });
			else if (b.type === "thinking" && b.thinking) s.blocks.push({ type: "thinking", thinking: b.thinking });
			else if (b.type === "tool_use" && b.id && b.name) {
				const input = b.input ?? {};
				const tool = piopioTool(b.name, input);
				s.blocks.push({ type: "toolCall", id: b.id, name: tool.name, arguments: tool.args });
				this.toolStarted.set(b.id, { name: b.name, input, at: Date.now() });
				if (b.name.startsWith(PIOPIO_MCP_PREFIX)) this.piopioCalls.push({ id: b.id, name: tool.name, input: JSON.stringify(input) });
			}
		}
		const usage = usageOf(message.usage);
		if (usage) s.usage = usage;
		if (typeof m.error === "string") s.error = m.error;
		this.emit();
	}

	/** Completes the answer being written, then shows its tool calls as running. */
	protected endAssistant(): void {
		const s = this.current;
		if (!s) return;
		this.current = undefined;
		const message = {
			role: "assistant" as const,
			content: s.blocks,
			provider: CLAUDE_CODE,
			model: this.model.id,
			timestamp: (this.stored.messages[s.index]?.timestamp as number | undefined) ?? Date.now(),
			...(s.usage ? { usage: s.usage } : {}),
			...(s.error ? { stopReason: "error", errorMessage: s.error } : {}),
		};
		this.stored.messages[s.index] = message;
		this.save();
		this.builder.assistantEnd(message);
		for (const b of s.blocks) if (b.type === "toolCall") this.builder.toolStart(b.id, b.name, b.arguments);
	}

	private toolResults(m: AgentMessage): void {
		const content = (m.message as { content?: unknown } | undefined)?.content;
		if (!Array.isArray(content)) return;
		const results = (content as { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[]).filter((b) => b.type === "tool_result" && b.tool_use_id);
		if (!results.length) return;
		this.endAssistant();
		for (const r of results) {
			const callId = r.tool_use_id!;
			const started = this.toolStarted.get(callId);
			this.toolStarted.delete(callId);
			const tool = piopioTool(started?.name ?? "tool", started?.input ?? {});
			const output = textOf(r.content);
			const images = imagesOf(r.content);
			const patch = tool.name === "edit" && !r.is_error ? editPatch(started?.input ?? {}) : undefined;
			const details = patch ? { details: { patch } } : this.takeDetails(callId);
			const piContent: PiContentBlock[] = [{ type: "text", text: output }, ...images];
			this.stored.messages.push({ role: "toolResult", toolCallId: callId, toolName: tool.name, content: piContent, ...details, isError: Boolean(r.is_error), timestamp: Date.now() });
			this.builder.toolEnd(callId, output, Boolean(r.is_error), started ? Date.now() - started.at : undefined, { ...details, content: piContent });
		}
		this.save();
		this.emit();
	}

	private result(m: AgentMessage): void {
		this.endAssistant();
		if (this.billed && typeof m.total_cost_usd === "number") this.charge(m.total_cost_usd);
		if (!this.stopping && (m.subtype !== "success" || m.is_error === true)) {
			const errors = Array.isArray(m.errors) ? (m.errors as string[]).join(" ") : "";
			const text = errors || (typeof m.result === "string" ? m.result : "") || `${CLAUDE_CODE_NAME} couldn't finish.`;
			this.turnError = text;
			if (m.subtype !== "success") this.builder.system(`e${Date.now()}`, "error", `${CLAUDE_CODE_NAME}: ${text}`);
		}
		if (this.restart) {
			this.restart = false;
			this.endQuery();
		}
		this.finishTurn();
	}

	protected armIdle(): void {
		if (this.query) this.idle.arm();
	}

	protected endIdle(): void {
		this.endQuery();
	}

	/** What a result's running total adds (a /clear inside Claude Code starts it again), on the turn's last answer. */
	private charge(total: number): void {
		const added = total >= this.spent ? total - this.spent : total;
		this.spent = total;
		if (added <= 0) return;
		const last = [...this.stored.messages].reverse().find((m) => (m as { role?: string }).role === "assistant") as { usage?: PiUsage } | undefined;
		if (last) {
			const usage = last.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } };
			last.usage = { ...usage, cost: { ...usage.cost, total: ((usage.cost?.total as number | undefined) ?? 0) + added } } as PiUsage;
			this.save();
		}
		this.builder.chargeLastAnswer(added);
	}

	/** Claude Code's permission requests, as Piopio's prompts (CA4). */
	private canUseTool: CanUseTool = async (tool, input, options) => {
		// Piopio's own tools ask the user themselves where they need to (docs/spec/31 CA8).
		if (tool.startsWith(PIOPIO_MCP_PREFIX)) return { behavior: "allow", updatedInput: input };
		if (tool === "AskUserQuestion") return this.askQuestions(input, options.signal);
		if (tool === "ExitPlanMode") {
			if (!this.options.chat && this.options.approvalMode() === "read_only") {
				return { behavior: "deny", message: "This conversation is read only. The user can change its mode to let you make changes." };
			}
			const plan = typeof input.plan === "string" ? input.plan : "";
			const answer = await this.broker.ask({ kind: "confirm", title: `${CLAUDE_CODE_NAME}'s plan`, message: plan || "Start making changes?" }, options.signal);
			if (answer?.confirmed) return { behavior: "allow", updatedInput: input };
			return { behavior: "deny", message: answer ? "The user wants to keep planning." : "The plan wasn't answered." };
		}
		// Read only never asks about a change: refused (as `beforeTool` does), or a command that only reads.
		if (!this.options.chat && this.options.approvalMode() === "read_only" && CHANGES.has(tool)) {
			return this.refused(tool, input) ? { behavior: "deny", message: READ_ONLY } : { behavior: "allow", updatedInput: input };
		}
		const { title, detail } = approvalTitle(tool, input);
		const rule = ruleFor(tool, input, options.suggestions);
		const tool_ = piopioTool(tool, input);
		const answer = await this.broker.ask(
			{
				kind: "approval",
				title,
				...(detail ? { detail } : {}),
				tool: tool_.name,
				...(options.toolUseID ? { callId: options.toolUseID } : {}),
				...(options.decisionReason ? { reason: options.decisionReason } : {}),
				...(rule ? { rule } : {}),
			},
			options.signal,
		);
		if (!answer) return { behavior: "deny", message: "The user stopped this.", interrupt: true };
		if (answer.decision === "allow" || answer.decision === "always") {
			return { behavior: "allow", updatedInput: input, ...(answer.decision === "always" && options.suggestions?.length ? { updatedPermissions: options.suggestions } : {}) };
		}
		return { behavior: "deny", message: answer.text?.trim() ? `The user said no: ${answer.text.trim()}` : "The user said no." };
	};

	private async askQuestions(input: Record<string, unknown>, signal: AbortSignal) {
		const questions = Array.isArray(input.questions) ? (input.questions as { question?: string; options?: { label?: string }[] }[]) : [];
		const answers: Record<string, string> = {};
		for (const q of questions) {
			if (!q.question) continue;
			const options = (q.options ?? []).map((o) => o.label ?? "").filter(Boolean);
			const answer = await this.broker.ask({ kind: "question", title: q.question, ...(options.length ? { options } : {}) }, signal);
			const said = answer?.choice ?? answer?.text;
			if (!said) return { behavior: "deny" as const, message: "The user didn't answer." };
			answers[q.question] = said;
		}
		return { behavior: "allow" as const, updatedInput: { ...input, answers } };
	}

	/** One of Piopio's tools asks the user. */
	private ask: ToolAsk = (request, signal) => this.broker.ask({ kind: "approval", title: request.title, tool: request.tool, callId: request.callId, ...(request.detail ? { detail: request.detail } : {}) }, signal);

	/** Ends Claude Code's session; the next message starts it again, resumed (a new effort, docs/spec/31). */
	private endQuery(): void {
		this.inbox?.end();
		this.query?.close();
		this.query = undefined;
		this.inbox = undefined;
	}

	protected async interrupt(): Promise<void> {
		await this.query?.interrupt().catch(() => undefined);
	}

	protected async setAgentModel(id: string): Promise<void> {
		await this.query?.setModel(id).catch(() => undefined);
	}

	/** Effort is set when Claude Code's session starts: it starts again (resumed) for the next message. */
	protected async setAgentThinking(): Promise<void> {
		if (this.busy) this.restart = true;
		else this.endQuery();
	}

	private permissions(mode: ApprovalMode): AgentPermissionMode {
		return this.options.handed && mode === "read_only" ? "default" : permissionMode(mode);
	}

	private refused(tool: string, input: Record<string, unknown>, cwd = this.options.cwd): boolean {
		return !this.options.chat && this.options.approvalMode() === "read_only" && readOnlyRefuses(tool, input, cwd, !this.options.handed);
	}

	/** Before every tool, also those Claude Code wouldn't ask about: Read only's refusals. */
	private beforeTool = async (event: { tool_name?: string; tool_input?: unknown; cwd?: string }): Promise<Record<string, unknown>> => {
		if (!this.refused(event.tool_name ?? "", (event.tool_input ?? {}) as Record<string, unknown>, event.cwd)) return {};
		return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: READ_ONLY } };
	};

	protected async setAgentMode(mode: ApprovalMode): Promise<void> {
		await this.query?.setPermissionMode(this.permissions(mode)).catch(() => undefined);
		// The sandbox is set when the session starts: it starts again (resumed) in or out of it.
		if (this.query && this.sandboxIn(mode) !== this.querySandboxed) {
			if (this.busy) this.restart = true;
			else this.endQuery();
		}
	}

	/** Claude Code's sandbox, by Settings › Build › sandbox, off in Full access. */
	protected sandboxIn(mode: ApprovalMode): boolean {
		return this.sandboxSetting() && mode !== "full_auto";
	}

	protected async closeAgent(): Promise<void> {
		this.endQuery();
	}
}
