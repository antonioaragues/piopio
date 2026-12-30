/**
 * A conversation run by Claude Code (docs/spec/31, phase A1): the user's own `claude`, signed in with their plan,
 * driven through the Claude Agent SDK in streaming-input mode. Claude Code runs its own loop, tools and settings; this
 * runtime turns its messages into Piopio's timeline, its permission requests into Piopio's prompts (the composer tray),
 * and keeps Piopio's copy of the transcript (pi-shaped messages, as `TimelineBuilder` reads them) with Claude Code's
 * session id, so a reopened conversation shows its history and continues the same Claude Code session.
 */
import { randomUUID } from "node:crypto";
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
			// Its own background flag, as Piopio's: the command reads as one left running.
			return { name: "bash", args: input.run_in_background === true ? { ...input, background: true } : input };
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
		case "TodoWrite":
			return new ClaudeTaskTracker().apply(name, input)!;
		case "TaskCreate":
		case "TaskUpdate":
			return { name: "todo", args: input };
		default:
			return { name, args: input };
	}
}

type TrackedTask = { id: string; text: string; status: "pending" | "in_progress" | "done"; activeForm?: string };

function taskStatus(status: unknown): "pending" | "in_progress" | "done" {
	return status === "completed" || status === "done" ? "done" : status === "in_progress" ? "in_progress" : "pending";
}

function parseCreatedTaskId(output: string): string | undefined {
	const trimmed = output.trim();
	if (!trimmed) return undefined;
	if (trimmed.startsWith("{")) {
		try {
			const parsed = JSON.parse(trimmed) as { task?: { id?: unknown }; id?: unknown };
			const id = parsed.task?.id ?? parsed.id;
			if (id !== undefined && id !== null && String(id).trim()) return String(id).trim();
		} catch {
			// Fall back to text parsing below.
		}
	}
	return /\bTask\s+#([^\s:.,;]+)/i.exec(trimmed)?.[1];
}

/**
 * Turns Claude Code's checklist tools (`TodoWrite`, `TaskCreate`, `TaskUpdate`) into Piopio's `todo` tool arguments
 * (`items` + optional `focus`), keeping the task list across calls and reconciling IDs from `TaskCreate` results.
 */
export class ClaudeTaskTracker {
	private tasks: TrackedTask[] = [];
	private nextId = 1;

	constructor(initial?: readonly { text: string; status: string }[]) {
		if (!initial?.length) return;
		this.tasks = initial.map((t, i) => ({
			id: String(i + 1),
			text: t.text,
			status: taskStatus(t.status),
		}));
		this.nextId = this.tasks.length + 1;
	}

	/**
	 * The list as a session left it, replayed from its stored `todo` calls (they keep Claude Code's own arguments) and
	 * `TaskCreate` results, so Claude Code's own task ids ("#10") still match after the session is reopened. A session
	 * with no such calls (an ACP agent's, or pi's before a handoff) starts from `fallback`.
	 */
	static replay(messages: readonly unknown[], fallback?: readonly { text: string; status: string }[]): ClaudeTaskTracker {
		const tracker = new ClaudeTaskTracker();
		const created = new Map<string, TrackedTask>();
		let replayed = false;
		for (const m of messages) {
			const msg = m as { role?: string; content?: unknown; toolCallId?: string; isError?: boolean };
			if (msg.role === "assistant" && Array.isArray(msg.content)) {
				for (const b of msg.content as { type?: string; id?: string; name?: string; arguments?: Record<string, unknown> }[]) {
					if (b.type !== "toolCall" || b.name !== "todo" || !b.arguments) continue;
					const a = b.arguments;
					const original = Array.isArray(a.todos) ? "TodoWrite" : a.taskId !== undefined && a.taskId !== null ? "TaskUpdate" : typeof a.subject === "string" ? "TaskCreate" : undefined;
					if (!original) continue;
					const r = tracker.apply(original, a);
					replayed = true;
					if (r?.createdTask && b.id) created.set(b.id, r.createdTask);
				}
			} else if (msg.role === "toolResult" && msg.toolCallId && created.has(msg.toolCallId)) {
				const text = Array.isArray(msg.content) ? (msg.content as { type?: string; text?: string }[]).map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("") : String(msg.content ?? "");
				tracker.onCreateResult(created.get(msg.toolCallId)!, text, Boolean(msg.isError));
				created.delete(msg.toolCallId);
			}
		}
		return replayed || !fallback?.length ? tracker : new ClaudeTaskTracker(fallback);
	}

	/** Translates `TodoWrite`, `TaskCreate`, or `TaskUpdate` into `{ name: "todo", args }`, or returns undefined for other tools. */
	apply(name: string, input: Record<string, unknown>): { name: "todo"; args: Record<string, unknown>; createdTask?: TrackedTask } | undefined {
		if (name === "TodoWrite") {
			const todos = Array.isArray(input.todos) ? (input.todos as { content?: unknown; status?: unknown; activeForm?: unknown }[]) : [];
			this.tasks = todos.map((t, i) => ({
				id: String(i + 1),
				text: String(t.content ?? ""),
				status: taskStatus(t.status),
				...(typeof t.activeForm === "string" && t.activeForm.trim() ? { activeForm: t.activeForm.trim() } : {}),
			}));
			this.nextId = this.tasks.length + 1;
			return { name: "todo", args: { ...input, ...this.payload() } };
		}
		if (name === "TaskCreate") {
			const id = String(this.nextId++);
			const text = typeof input.subject === "string" ? input.subject.trim() : "";
			const activeForm = typeof input.activeForm === "string" && input.activeForm.trim() ? input.activeForm.trim() : undefined;
			const task: TrackedTask = { id, text: text || `Task ${id}`, status: "pending", ...(activeForm ? { activeForm } : {}) };
			this.tasks.push(task);
			return { name: "todo", args: { ...input, ...this.payload() }, createdTask: task };
		}
		if (name === "TaskUpdate") {
			const rawId = input.taskId === undefined || input.taskId === null ? "" : String(input.taskId);
			const index = this.findIndex(rawId);
			if (input.status === "deleted") {
				if (index >= 0) this.tasks.splice(index, 1);
				return { name: "todo", args: { ...input, ...this.payload() } };
			}
			const existing = index >= 0 ? this.tasks[index] : undefined;
			const subject = typeof input.subject === "string" && input.subject.trim() ? input.subject.trim() : undefined;
			const activeForm = typeof input.activeForm === "string" && input.activeForm.trim() ? input.activeForm.trim() : undefined;
			if (existing) {
				if (subject) existing.text = subject;
				if (input.status !== undefined) existing.status = taskStatus(input.status);
				if (activeForm) existing.activeForm = activeForm;
			} else if (subject) {
				const id = rawId || String(this.nextId++);
				this.tasks.push({ id, text: subject, status: taskStatus(input.status), ...(activeForm ? { activeForm } : {}) });
				const numeric = Number(id);
				if (Number.isInteger(numeric) && numeric >= this.nextId) this.nextId = numeric + 1;
			}
			return { name: "todo", args: { ...input, ...this.payload() } };
		}
		return undefined;
	}

	/** Reconciles the tentative ID assigned on `TaskCreate` with the authoritative ID from its result (or drops it on error). */
	onCreateResult(task: TrackedTask, output: string, isError: boolean): void {
		if (isError) {
			const i = this.tasks.indexOf(task);
			if (i >= 0) this.tasks.splice(i, 1);
			return;
		}
		const id = parseCreatedTaskId(output);
		if (!id) return;
		task.id = id;
		const numeric = Number(id);
		if (Number.isInteger(numeric) && numeric >= this.nextId) this.nextId = numeric + 1;
	}

	private findIndex(id: string): number {
		if (!id) return -1;
		const exact = this.tasks.findIndex((t) => t.id === id);
		if (exact >= 0) return exact;
		const numeric = Number(id);
		if (Number.isInteger(numeric) && numeric >= 1 && numeric <= this.tasks.length) return numeric - 1;
		return -1;
	}

	private payload(): { items: { text: string; status: "pending" | "in_progress" | "done" }[]; focus?: string } {
		const items = this.tasks.map(({ text, status }) => ({ text, status }));
		const active = this.tasks.find((t) => t.status === "in_progress" && t.activeForm);
		return { items, ...(active?.activeForm ? { focus: active.activeForm } : {}) };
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
	private readonly tasks: ClaudeTaskTracker;
	private readonly toolStarted = new Map<string, { name: string; toolName: string; input: Record<string, unknown>; at: number; createdTask?: TrackedTask }>();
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
	/** Bash commands and subagents running in the foreground, by tool call: they keep Claude from reading a message (MT2). */
	private readonly foreground = new Set<string>();
	/** Those moved to the background so Claude could read your message: their cards say so. */
	private readonly moved = new Set<string>();
	private moving = false;
	/** Messages taken back before Claude Code had them queued: taken back as soon as it does. */
	private readonly takeBack = new Set<string>();

	protected readonly agentName = CLAUDE_CODE_NAME;
	protected readonly provider = CLAUDE_CODE;

	private constructor(private readonly options: ClaudeCodeOpenOptions) {
		super(options);
		this.tasks = ClaudeTaskTracker.replay(this.stored.messages, this.builder.snapshot().state.todos);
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

	/** A message sent to go now: Claude Code reads it within the turn, except a slash command, which it holds for after (MT6). */
	protected steerable(input: Input): true | string {
		if (/^\s*\//.test(input.text)) return "commands go after the turn";
		return this.query && this.inbox ? true : super.steerable(input);
	}

	/** At priority "next", with an id of its own: Claude reads it at its next step (MT1), never cutting an answer (MT3). */
	protected async steer(input: Input): Promise<void> {
		const id = randomUUID();
		this.steering.push({ id, input, queued: false });
		const text = [input.text, ...(input.note ? [input.note] : [])].join("\n\n");
		this.inbox!.push({ type: "user", message: { role: "user", content: this.content({ ...input, text }) }, parent_tool_use_id: null, priority: "next", uuid: id });
		void this.moveForSteer();
	}

	/** Only once Claude Code has it queued; before that, as soon as it does (MT5). Once it read it, it stays. */
	protected async withdrawSteer(id: string): Promise<void> {
		const steer = this.steering.find((x) => x.id === id);
		if (!steer?.queued) {
			this.takeBack.add(id);
			return;
		}
		const taken = await this.query?.cancelAsyncMessage?.(id).catch(() => false);
		if (taken) this.steerGone(id);
	}

	/** Where a message sent to go now is in Claude Code's queue (checked on the real CLI 2.1.358, P0 §4). */
	private lifecycle(id: string, state: string): void {
		const steer = this.steering.find((x) => x.id === id);
		if (state === "queued") {
			if (steer) steer.queued = true;
			if (this.takeBack.delete(id) || steer?.withdraw) void this.query?.cancelAsyncMessage?.(id).catch(() => false);
		} else if (state === "started") {
			this.takeBack.delete(id);
			this.steerRead(id);
		} else if (state === "cancelled") {
			this.takeBack.delete(id);
			this.steerGone(id);
		}
	}

	/**
	 * A message waits while a Bash command or a subagent runs in the foreground: it moves to the background, so Claude reads
	 * the message at once and the command goes on (MT2). Claude Code takes about three seconds to make one a task it can
	 * move, so this runs again when one is (`task_started`), and once a second while it says not yet.
	 */
	private async moveForSteer(): Promise<void> {
		if (this.moving) return;
		this.moving = true;
		try {
			for (let tries = 0; tries < 15; tries++) {
				const q = this.query;
				const ids = [...this.foreground].filter((id) => !this.moved.has(id));
				if (!q?.backgroundTasks || !ids.length || !this.steering.some((x) => !x.withdraw)) return;
				let notYet = false;
				for (const id of ids) {
					// It throws when background tasks are off: the message waits for the step to end.
					const moved = await q.backgroundTasks(id).catch(() => undefined);
					if (moved === undefined) return;
					if (moved) {
						this.moved.add(id);
						this.foreground.delete(id);
					} else notYet = true;
				}
				if (!notYet) return;
				await new Promise((r) => setTimeout(r, 1000));
			}
		} finally {
			this.moving = false;
		}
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
		const checklist = "Your built-in task/todo tools (TaskCreate/TaskUpdate or TodoWrite) update Piopio's checklist directly.";
		const append = [
			tools,
			checklist,
			...(this.options.handed ? [`Another agent handed you this task and reads only your last message: put your whole answer in it.${this.options.approvalMode() === "read_only" ? ` ${READ_ONLY}` : ""}`] : []),
		]
			.filter(Boolean)
			.join("\n\n");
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
		this.options.agent.opened(this.query);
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
			this.options.agent.closed(q);
			if (this.query === q) {
				this.query = undefined;
				this.inbox = undefined;
			}
		}
	}

	/**
	 * A command Claude Code left running in the background ended (its task notification names the call): its result
	 * says so as Piopio's own do, "It already ended (exit 3).", so its line and the turn's answer show how it went.
	 */
	private backgroundEnded(callId: string, status: string, summary: string): void {
		const result = this.stored.messages.find((m) => (m as { role?: string; toolCallId?: string }).role === "toolResult" && (m as { toolCallId?: string }).toolCallId === callId) as { content?: PiContentBlock[]; details?: Record<string, unknown> } | undefined;
		if (!result) return;
		const code = /exit code (-?\d+)/i.exec(summary)?.[1] ?? (status === "completed" ? "0" : undefined);
		const note = status === "stopped" ? "It was stopped." : code !== undefined ? `It already ended (exit ${code}).` : "It already ended (failed).";
		const text = textOf(result.content ?? []);
		if (text.includes(note)) return;
		const output = `${text}\n${note}`;
		result.content = [{ type: "text", text: output }, ...(result.content ?? []).filter((b) => b.type !== "text")];
		const ended = status === "stopped" ? { stopped: true } : code !== undefined ? { exitCode: Number(code) } : {};
		result.details = { ...(result.details ?? {}), ended };
		this.builder.toolEnd(callId, output, false, undefined, { details: result.details, content: result.content });
		this.save();
		this.emit();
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
		if (m.type === "command_lifecycle" && typeof m.command_uuid === "string") return this.lifecycle(m.command_uuid, String(m.state ?? ""));
		if (m.type === "system" && m.subtype === "task_started" && typeof m.tool_use_id === "string") {
			if (m.is_backgrounded === false) {
				this.foreground.add(m.tool_use_id);
				void this.moveForSteer();
			}
			return;
		}
		if (m.type === "system" && m.subtype === "task_notification" && typeof m.tool_use_id === "string") {
			this.foreground.delete(m.tool_use_id);
			return this.backgroundEnded(m.tool_use_id, String(m.status ?? ""), String(m.summary ?? ""));
		}
		if (m.type === "rate_limit_event") return this.rateLimit(m.rate_limit_info as RateLimitInfo | undefined);
		if (m.type === "stream_event") return this.streamEvent(m.event as { type: string; index?: number; delta?: { type: string; text?: string; thinking?: string }; message?: { id?: string } });
		if (m.type === "assistant") return this.assistant(m);
		if (m.type === "user") return this.toolResults(m);
		if (m.type === "result") return this.result(m);
	}

	/** How its plan is doing (docs/spec/62): only refused, or going on with paid extra usage, matters. */
	private rateLimit(info: RateLimitInfo | undefined): void {
		// Its session and week, for Settings and for the next conversation (docs/spec/67 QP3).
		this.options.agent.noteRateLimit(info);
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
				const tracked = this.tasks.apply(b.name, input);
				const tool = tracked ?? piopioTool(b.name, input);
				s.blocks.push({ type: "toolCall", id: b.id, name: tool.name, arguments: tool.args });
				this.toolStarted.set(b.id, { name: b.name, toolName: tool.name, input, at: Date.now(), ...(tracked?.createdTask ? { createdTask: tracked.createdTask } : {}) });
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
			const toolName = started?.toolName ?? piopioTool(started?.name ?? "tool", started?.input ?? {}).name;
			const output = textOf(r.content);
			if (started?.createdTask) this.tasks.onCreateResult(started.createdTask, output, Boolean(r.is_error));
			const images = imagesOf(r.content);
			const patch = toolName === "edit" && !r.is_error ? editPatch(started?.input ?? {}) : undefined;
			const taken = patch ? { details: { patch } } : this.takeDetails(callId);
			this.foreground.delete(callId);
			// Moved so Claude could read your message: its card says so (MT2), and its end comes as a task notification.
			const details = this.moved.has(callId) ? { details: { ...((taken.details as Record<string, unknown> | undefined) ?? {}), movedForMessage: true } } : taken;
			const piContent: PiContentBlock[] = [{ type: "text", text: output }, ...images];
			this.stored.messages.push({ role: "toolResult", toolCallId: callId, toolName, content: piContent, ...details, isError: Boolean(r.is_error), timestamp: Date.now() });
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
		if (this.query) this.options.agent.closed(this.query);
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
