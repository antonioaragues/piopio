/**
 * A conversation run by Codex through `codex app-server` (docs/spec/70): a thread of the one app-server process the
 * engine shares (codex.ts), its items Piopio's timeline, its approval requests Piopio's prompts (the composer tray), and
 * Piopio's approval mode, model and thinking level the thread's sandbox, approval policy, model and effort (CX4). The
 * transcript is kept as Piopio's own copy (pi-shaped messages, as for Claude Code and ACP agents) with the thread's id,
 * which resumes without replaying it (CX12). Sessions codex-acp kept resume the same way (CX15, P0 §2).
 */
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { readsOnly } from "@piopio/pi-extensions";
import type { ApprovalMode } from "@piopio/protocol";
import { emptyUsage, type PiContentBlock } from "@piopio/runtime";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { CodexAgent, CodexApproval, CodexItem, CodexSandbox } from "../codex.js";
import { EngineError } from "../models.js";
import type { ToolServer } from "../tool-server.js";
import { collectTools, PIOPIO_MCP, type CapturedTool } from "./claude-code-tools.js";
import type { ToolAsk } from "./claude-code.js";
import { CodingAgentRuntime, type CodingAgentOptions, type Input } from "./coding-agent-runtime.js";

export type CodexOpenOptions = CodingAgentOptions & {
	cwd: string;
	agent: CodexAgent;
	onAttention?: (message: string) => void;
	/** Piopio's own tools (docs/spec/31 CA8), served to Codex as the MCP server "piopio" by `toolServer` (CX5). */
	tools?: (ask: ToolAsk) => ExtensionFactory[];
	toolServer?: ToolServer;
	/** The project's own setup files that keep Codex from starting until the project is trusted (project-trust.ts). */
	setupBlocking?: () => string[];
};

/** Piopio's approval modes as Codex's sandbox and approval policy (CX4, checked in P0 §3). */
export const CODEX_MODES: Record<ApprovalMode, { sandbox: CodexSandbox; approvalPolicy: CodexApproval }> = {
	read_only: { sandbox: "read-only", approvalPolicy: "on-request" },
	ask: { sandbox: "workspace-write", approvalPolicy: "untrusted" },
	auto_edit: { sandbox: "workspace-write", approvalPolicy: "on-request" },
	full_auto: { sandbox: "danger-full-access", approvalPolicy: "never" },
};

type Streaming = { id: string; index: number; blocks: PiContentBlock[]; part: number; lastKind?: "text" | "thinking"; itemId?: string };
type ToolState = { name: string; args: Record<string, unknown>; at: number; output: string; done: boolean };

/**
 * The command inside Codex's shell wrapper: it runs `/bin/zsh -lc "printf hi > a.txt"` and reports it so. The card, and
 * an "Always" rule made from it, need the command itself, not the shell (seen on the real CLI, 2026-12-31).
 */
export function bareCommand(command: string): string {
	const m = /^\/bin\/(?:zsh|bash|sh) -lc (["'])([\s\S]*)\1$/.exec(command.trim());
	if (!m) return command;
	return m[1] === '"' ? m[2]!.replace(/\\(["\\$`])/g, "$1") : m[2]!.replace(/'\\''/g, "'");
}

/** A Codex item that is a tool call, under Piopio's names and arguments (its file, diff and terminal details). */
export function codexTool(item: CodexItem): { name: string; args: Record<string, unknown> } | undefined {
	switch (item.type) {
		case "commandExecution":
			return { name: "bash", args: { command: bareCommand(String(item.command ?? "")), ...(typeof item.cwd === "string" ? { cwd: item.cwd } : {}) } };
		case "fileChange": {
			const changes = (item.changes as { path: string; kind?: { type?: string }; diff?: string }[] | undefined) ?? [];
			const first = changes[0];
			if (!first) return { name: "edit", args: {} };
			if (first.kind?.type === "add" && changes.length === 1) return { name: "write", args: { path: first.path, content: addedText(first.diff ?? "") } };
			return { name: "edit", args: { path: first.path, ...(changes.length > 1 ? { paths: changes.map((c) => c.path) } : {}) } };
		}
		case "mcpToolCall":
			return { name: item.server === PIOPIO_MCP ? String(item.tool) : `${String(item.server)}.${String(item.tool)}`, args: (item.arguments && typeof item.arguments === "object" ? item.arguments : {}) as Record<string, unknown> };
		case "webSearch":
			return { name: "web_search", args: { query: String(item.query ?? "") } };
		case "imageView":
			return { name: "read", args: { path: String(item.path ?? "") } };
		case "imageGeneration":
			return { name: "make_image", args: {} };
		default:
			return undefined;
	}
}

/** A new file's text, from its unified diff (Codex gives an added file as one). */
function addedText(diff: string): string {
	if (!/^@@|^\+/m.test(diff)) return diff;
	return diff
		.split("\n")
		.filter((l) => l.startsWith("+") && !l.startsWith("+++"))
		.map((l) => l.slice(1))
		.join("\n");
}

/** A file change's diff as one patch, for the diff card. */
function patchOf(item: CodexItem): string | undefined {
	const changes = (item.changes as { diff?: string }[] | undefined) ?? [];
	const diffs = changes.map((c) => c.diff ?? "").filter(Boolean);
	return diffs.length ? diffs.join("\n") : undefined;
}

export class CodexRuntime extends CodingAgentRuntime {
	private threadId?: string;
	private turnId?: string;
	private starting?: Promise<void>;
	/** The mode changed since the thread was set up: the next turn resumes it with the new one. */
	private modeChanged = false;
	private current?: Streaming;
	private readonly tools = new Map<string, ToolState>();
	/** Items seen, by id: a file change's paths, for its approval card. */
	private readonly items = new Map<string, CodexItem>();
	/** Messages whose text came in pieces: their whole text at the end isn't added again. */
	private readonly streamed = new Set<string>();
	private piopio?: { tools: CapturedTool[]; url: string; close: () => void; prompt: () => Promise<string> };
	/** The last token usage of the turn, saved with its answer when the turn ends. */
	private usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };

	protected readonly agentName = "Codex";

	protected get provider(): string {
		return this.options.agent.spec.id;
	}

	private constructor(private readonly options: CodexOpenOptions) {
		super(options);
		this.broker.onAdded = (prompt) => options.onAttention?.(prompt.title);
	}

	static async open(options: CodexOpenOptions): Promise<CodexRuntime> {
		return new CodexRuntime(options);
	}

	private get mode(): ApprovalMode {
		return this.options.chat ? "auto_edit" : this.options.approvalMode();
	}

	// ── The thread ───────────────────────────────────────────────────────────

	private ensureThread(): Promise<void> {
		if (this.threadId && !this.modeChanged) return Promise.resolve();
		this.starting ??= this.startThread().finally(() => (this.starting = undefined));
		return this.starting;
	}

	/** The thread with this conversation's settings: the stored one resumed (CX12, CX15), else a new one. */
	private async startThread(): Promise<void> {
		const status = await this.options.agent.status();
		if (!status.path) throw new EngineError("AUTH", "Codex isn't installed on this Mac. Install it, or pick another model.");
		if (!status.signedIn) throw new EngineError("AUTH", status.problem ?? `Codex is signed out. Run \`${this.options.agent.spec.signIn}\` in Terminal to sign in, or pick another model.`);
		const network = this.options.networkBlocking?.();
		if (network) throw new EngineError("INVALID", network);
		const blocking = this.options.setupBlocking?.() ?? [];
		if (blocking.length) throw new EngineError("INVALID", `Codex would run this project's own setup (${blocking.join(", ")}) as it starts, and you haven't trusted the project. Trust it (the project's settings › Permissions, or the banner above the conversation), or pick another model.`);
		const url = await this.toolsUrl();
		// What Piopio's tools add to the instructions (connected apps, About me, visuals): Codex's developer instructions (CX6).
		const instructions = (await this.piopio?.prompt().catch(() => "")) ?? "";
		const { sandbox, approvalPolicy } = CODEX_MODES[this.mode];
		const settings = {
			cwd: this.options.cwd,
			model: this.model.id,
			sandbox,
			approvalPolicy,
			...(instructions ? { developerInstructions: instructions } : {}),
			// Piopio's tools by address (CX5), and its plan tool on, so its plan is Piopio's checklist (CX7, P0 §5).
			config: { tools: { update_plan: { enabled: true } }, ...(url ? { mcp_servers: { [PIOPIO_MCP]: { url } } } : {}) },
		};
		const server = this.options.agent.server;
		if (this.threadId) server.leave(this.threadId);
		let threadId: string | undefined;
		if (this.stored.sessionId) {
			const resumed = await server.request<{ thread?: { id?: string } }>("thread/resume", { threadId: this.stored.sessionId, excludeTurns: true, ...settings }, 60_000).catch(() => undefined);
			threadId = resumed?.thread?.id;
		}
		if (!threadId) {
			const started = await server.request<{ thread?: { id?: string } }>("thread/start", settings, 60_000);
			threadId = started.thread?.id;
			if (!threadId) throw new EngineError("MODEL_ERROR", "Codex didn't start a conversation.");
			this.stored.sessionId = threadId;
			this.save();
		}
		this.threadId = threadId;
		this.modeChanged = false;
		server.join(threadId, {
			notify: (method, params) => this.notify(method, params),
			request: (method, params) => this.request(method, params),
			exit: (message) => {
				this.threadId = undefined;
				this.turnId = undefined;
				this.broker.cancelAll();
				if (this.busy) this.fail(message);
			},
		});
	}

	/** Piopio's tools for this conversation at the tool server, registered once. */
	private async toolsUrl(): Promise<string | undefined> {
		if (!this.options.tools || !this.options.toolServer) return undefined;
		if (!this.piopio) {
			const { tools: collected, prompt, turn } = collectTools(this.options.tools(this.ask));
			this.piopioTurn = turn;
			if (!collected.length) return undefined;
			const tools = this.keepingDetails(collected);
			const served = await this.options.toolServer.register({ tools: () => tools, callIdFor: (name, args) => this.callIdFor(name, args), signal: () => this.turnAbort.signal });
			this.piopio = { tools, prompt, ...served };
		}
		return this.piopio.url;
	}

	/** One of Piopio's tools asks the user. */
	private ask: ToolAsk = (request, signal) => this.broker.ask({ kind: "approval", title: request.title, tool: request.tool, callId: request.callId, ...(request.detail ? { detail: request.detail } : {}) }, signal);

	// ── Turns ────────────────────────────────────────────────────────────────

	/** The message as Codex reads it: text files inline, images as data URLs, then the words (and what the agent reads with them). */
	private inputOf(input: Input, withNote = true): Record<string, unknown>[] {
		return [
			...input.attachments.map((a): Record<string, unknown> => (a.kind === "image" ? { type: "image", url: `data:${a.mimeType ?? "image/png"};base64,${a.data}` } : { type: "text", text: `${a.path ?? a.name}:\n\n${a.text}`, text_elements: [] })),
			{ type: "text", text: [input.text, ...(withNote && input.note ? [input.note] : [])].join("\n\n"), text_elements: [] },
		];
	}

	/** ⌥↩ with a turn running: Codex takes it within the turn (CX9); a slash command waits for the turn (67 MT6). */
	protected steerable(input: Input): true | string {
		if (/^\s*\//.test(input.text)) return "commands go after the turn";
		return this.threadId && this.turnId ? true : super.steerable(input);
	}

	/**
	 * `turn/steer` with the running turn and an id of its own. Codex accepts it at once and echoes it as a `userMessage`
	 * with that id: it goes into the transcript then (`steerRead`), though Codex reads it only when the step it's on ends
	 * (P0 §4). If the turn ended in between, it waits for the next turn instead, first in the queue.
	 */
	protected async steer(input: Input): Promise<void> {
		const id = randomUUID();
		this.steering.push({ id, input, queued: false });
		try {
			await this.options.agent.server.request("turn/steer", { threadId: this.threadId, expectedTurnId: this.turnId, clientUserMessageId: id, input: this.inputOf(input) }, 30_000);
		} catch {
			if (!this.steering.some((x) => x.id === id)) return;
			this.steering = this.steering.filter((x) => x.id !== id);
			this.followUps.unshift(input);
			this.showQueue();
			this.emit();
			if (!this.busy) this.next();
		}
	}

	/** Codex has it as soon as it accepts it: there is nothing to take back. */
	protected async withdrawSteer(): Promise<void> {}

	protected async send(input: Input): Promise<void> {
		await this.ensureThread();
		// The note is already in the words here (CodingAgentRuntime.start).
		const items = this.inputOf(input, false);
		this.usage = undefined;
		const effort = this.thinking && this.thinking !== "default" ? this.thinking : undefined;
		const started = await this.options.agent.server.request<{ turn?: { id?: string } }>("turn/start", { threadId: this.threadId, input: items, model: this.model.id, ...(effort ? { effort } : {}) }, 60_000);
		this.turnId = started.turn?.id ?? this.turnId;
	}

	private notify(method: string, params: Record<string, unknown>): void {
		const item = params.item as CodexItem | undefined;
		switch (method) {
			case "turn/started":
				this.turnId = (params.turn as { id?: string } | undefined)?.id ?? this.turnId;
				break;
			case "item/started":
				if (item) this.itemStarted(item);
				break;
			case "item/completed":
				if (item) this.itemCompleted(item);
				break;
			case "item/agentMessage/delta":
				this.streamed.add(String(params.itemId ?? ""));
				this.chunk("text", String(params.delta ?? ""), String(params.itemId ?? ""));
				break;
			case "item/reasoning/summaryTextDelta":
			case "item/reasoning/textDelta":
				this.chunk("thinking", String(params.delta ?? ""), String(params.itemId ?? ""));
				break;
			case "item/commandExecution/outputDelta": {
				const t = this.tools.get(String(params.itemId));
				if (t && !t.done) {
					t.output += String(params.delta ?? "");
					this.builder.toolOutput(String(params.itemId), { set: t.output });
				}
				break;
			}
			case "turn/plan/updated": {
				const plan = (params.plan as { step?: string; status?: string }[] | undefined) ?? [];
				const todos = plan.map((p) => ({ text: p.step ?? "", status: p.status === "completed" ? ("done" as const) : p.status === "inProgress" ? ("in_progress" as const) : ("pending" as const) }));
				this.stored.todos = todos; // for whoever takes the conversation over (handoff.ts)
				this.save();
				this.builder.setState({ todos });
				break;
			}
			case "thread/tokenUsage/updated": {
				const u = params.tokenUsage as { total?: Record<string, number>; last?: Record<string, number>; modelContextWindow?: number | null } | undefined;
				const last = u?.last;
				if (last) this.usage = { input: (last.inputTokens ?? 0) - (last.cachedInputTokens ?? 0), output: last.outputTokens ?? 0, cacheRead: last.cachedInputTokens ?? 0, cacheWrite: last.cacheWriteInputTokens ?? 0 };
				if (u?.modelContextWindow && last) this.builder.setState({ context: { tokens: last.inputTokens ?? 0, window: u.modelContextWindow } });
				break;
			}
			case "error": {
				const error = params.error as { message?: string } | undefined;
				if (!params.willRetry && error?.message) this.turnError = error.message;
				break;
			}
			case "turn/completed":
				this.turnCompleted((params.turn as { status?: string; error?: { message?: string } | null } | undefined) ?? {});
				break;
		}
		this.emit();
	}

	private itemStarted(item: CodexItem): void {
		this.items.set(item.id, item);
		// A message sent with ⌥↩, accepted: into the transcript where the turn is now (CX9).
		if (item.type === "userMessage" && typeof item.clientId === "string" && this.steering.some((x) => x.id === item.clientId)) return this.steerRead(item.clientId);
		if (item.type === "agentMessage" || item.type === "reasoning" || item.type === "userMessage") return;
		const tool = codexTool(item);
		if (!tool || this.tools.has(item.id)) return;
		if (item.type === "mcpToolCall" && item.server === PIOPIO_MCP) this.piopioCalls.push({ id: item.id, name: tool.name, input: JSON.stringify(tool.args) });
		const s = this.current ?? this.beginAssistant();
		s.blocks.push({ type: "toolCall", id: item.id, name: tool.name, arguments: tool.args });
		this.tools.set(item.id, { name: tool.name, args: tool.args, at: Date.now(), output: "", done: false });
		this.endAssistant();
	}

	private itemCompleted(item: CodexItem): void {
		this.items.set(item.id, item);
		if (item.type === "agentMessage") {
			// The whole message, for when no deltas came (they normally do).
			if (typeof item.text === "string" && !this.streamed.has(item.id)) this.chunk("text", item.text, item.id);
			this.streamed.delete(item.id);
			return;
		}
		if (item.type === "reasoning" || item.type === "userMessage") return;
		if (!this.tools.has(item.id)) this.itemStarted(item);
		const t = this.tools.get(item.id);
		if (t && !t.done) this.endTool(item.id, item, t);
	}

	private turnCompleted(turn: { status?: string; error?: { message?: string } | null }): void {
		this.endAssistant();
		// A command still going when the turn ends (a dev server it left serving) didn't fail: it says it's still running.
		for (const [id, t] of this.tools) {
			if (t.done) continue;
			const running = t.name === "bash" && turn.status !== "interrupted";
			if (running) t.output = `${t.output}${t.output && !t.output.endsWith("\n") ? "\n" : ""}Still running in Codex when its turn ended.`;
			this.endTool(id, { type: running ? "commandExecution" : "unknown", id, status: running ? "completed" : "failed" }, t, running);
		}
		// The plan pays (CA6): tokens, no spending.
		if (this.usage) {
			const usage = { ...this.usage, cost: { total: 0 } };
			const last = [...this.stored.messages].reverse().find((m) => m.role === "assistant") as { usage?: typeof usage } | undefined;
			if (last) last.usage = usage;
			const cur = this.builder.snapshot().state.usage ?? emptyUsage();
			this.builder.setState({ usage: { ...cur, inputTokens: cur.inputTokens + usage.input, outputTokens: cur.outputTokens + usage.output, cacheReadTokens: cur.cacheReadTokens + usage.cacheRead, cacheWriteTokens: cur.cacheWriteTokens + usage.cacheWrite } });
			this.save();
		}
		if (turn.status === "failed") {
			const message = turn.error?.message ?? this.turnError ?? "Codex couldn't finish.";
			this.turnId = undefined;
			return this.fail(message);
		}
		this.turnId = undefined;
		this.finishTurn();
	}

	/** Its threads resume, so its share of app-server can end when the conversation is idle. */
	protected armIdle(): void {
		if (this.threadId) this.idle.arm();
	}

	protected endIdle(): void {
		if (this.starting) return this.idle.arm();
		if (this.threadId) this.options.agent.server.leave(this.threadId);
		this.threadId = undefined;
	}

	// ── What Codex says ──────────────────────────────────────────────────────

	private beginAssistant(): Streaming {
		const index = this.stored.messages.length;
		this.stored.messages.push({ role: "assistant", content: [], provider: this.provider, model: this.model.id, timestamp: Date.now() });
		const s: Streaming = { id: `m${index}`, index, blocks: [], part: -1 };
		this.current = s;
		this.builder.assistantStart(s.id, `${this.provider}/${this.model.id}`);
		return s;
	}

	private chunk(kind: "text" | "thinking", text: string, itemId: string): void {
		if (!text) return;
		const s = this.current ?? this.beginAssistant();
		if (s.lastKind !== kind) {
			s.part++;
			s.lastKind = kind;
			s.blocks.push(kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
		} else if (itemId && s.itemId && itemId !== s.itemId) {
			// Another of its messages right after the last: a new paragraph, not run together.
			const last = s.blocks[s.blocks.length - 1]!;
			const so = last.type === "text" ? last.text : last.type === "thinking" ? last.thinking : "";
			if (so && !so.endsWith("\n\n")) text = `${so.endsWith("\n") ? "\n" : "\n\n"}${text}`;
		}
		if (itemId) s.itemId = itemId;
		const block = s.blocks[s.blocks.length - 1]!;
		if (block.type === "text") block.text += text;
		else if (block.type === "thinking") block.thinking += text;
		this.builder.assistantDelta(s.part, kind, text);
	}

	protected endAssistant(): void {
		const s = this.current;
		if (!s) return;
		this.current = undefined;
		const message = { role: "assistant" as const, content: s.blocks, provider: this.provider, model: this.model.id, timestamp: (this.stored.messages[s.index]?.timestamp as number | undefined) ?? Date.now() };
		this.stored.messages[s.index] = message;
		this.save();
		this.builder.assistantEnd(message);
		for (const b of s.blocks) if (b.type === "toolCall") this.builder.toolStart(b.id, b.name, b.arguments);
	}

	private endTool(id: string, item: CodexItem, t: ToolState, leftRunning = false): void {
		t.done = true;
		this.tools.delete(id);
		let output = t.output;
		let failed = item.status === "failed" || item.status === "declined";
		if (item.type === "commandExecution") {
			if (typeof item.aggregatedOutput === "string" && item.aggregatedOutput) output = item.aggregatedOutput;
			if (item.status === "declined") output = output || "The user said no.";
			const exit = typeof item.exitCode === "number" ? item.exitCode : undefined;
			if (exit !== undefined && exit !== 0) failed = true;
			if (exit !== undefined && !/exited with code/.test(output)) output = `${output}${output.endsWith("\n") || !output ? "" : "\n"}Command exited with code ${exit}`;
		} else if (item.type === "mcpToolCall") {
			const result = item.result as { content?: { type?: string; text?: string }[] } | null | undefined;
			const error = item.error as { message?: string } | null | undefined;
			output = error?.message ?? (result?.content ?? []).flatMap((c) => (c.type === "text" ? [c.text ?? ""] : [])).join("\n");
			if (error) failed = true;
		} else if (item.type === "fileChange") {
			output = item.status === "declined" ? "The user said no." : failed ? "It couldn't change the file." : `Changed ${((item.changes as { path: string }[] | undefined) ?? []).map((c) => c.path.split("/").pop()).join(", ")}.`;
		} else if (item.type === "webSearch") {
			output = output || String(item.query ?? "");
		}
		const patch = (t.name === "edit" || t.name === "write") && !failed ? patchOf(item) : undefined;
		const taken = patch && t.name === "edit" ? { details: { patch } as Record<string, unknown> } : this.takeDetails(id);
		const details = leftRunning ? { details: { ...((taken as { details?: Record<string, unknown> } | undefined)?.details ?? {}), leftRunning: true } } : taken;
		const piContent: PiContentBlock[] = [{ type: "text", text: output }];
		this.stored.messages.push({ role: "toolResult", toolCallId: id, toolName: t.name, content: piContent, ...details, isError: failed, timestamp: Date.now() });
		this.save();
		this.builder.toolEnd(id, output, failed, Date.now() - t.at, { ...details, content: piContent });
	}

	// ── What Codex asks ──────────────────────────────────────────────────────

	private async request(method: string, params: Record<string, unknown>): Promise<unknown> {
		const itemId = String(params.itemId ?? "");
		switch (method) {
			case "item/commandExecution/requestApproval": {
				const command = bareCommand(String(params.command ?? (this.items.get(itemId)?.command as string | undefined) ?? ""));
				// Read only refuses changes outright, and lets a command that only reads run (docs/spec/60 §11).
				if (!this.options.chat && this.options.approvalMode() === "read_only") return { decision: this.onlyReads(command, params.cwd) ? "accept" : "decline" };
				const answer = await this.broker.ask({ kind: "approval", title: "Run a command", ...(command ? { detail: command } : {}), tool: "bash", callId: itemId, rule: { kind: "command", pattern: command.trim().split(/\s+/)[0] ?? "" } });
				return { decision: !answer ? "cancel" : answer.decision === "always" ? "acceptForSession" : answer.decision === "allow" ? "accept" : "decline" };
			}
			case "item/fileChange/requestApproval": {
				if (!this.options.chat && this.options.approvalMode() === "read_only") return { decision: "decline" };
				const item = this.items.get(itemId);
				const tool = item ? codexTool(item) : undefined;
				const path = typeof tool?.args.path === "string" ? tool.args.path : undefined;
				const name = tool?.name === "write" ? "write" : "edit";
				const answer = await this.broker.ask({ kind: "approval", title: `${name === "write" ? "Write" : "Edit"} ${path?.split("/").pop() ?? "a file"}`, ...(path ? { detail: path } : {}), tool: name, callId: itemId, rule: { kind: "tool", pattern: name } });
				return { decision: !answer ? "cancel" : answer.decision === "always" ? "acceptForSession" : answer.decision === "allow" ? "accept" : "decline" };
			}
			case "mcpServer/elicitation/request": {
				const meta = (params._meta ?? {}) as { codex_approval_kind?: string; tool_name?: string };
				if (meta.codex_approval_kind !== "mcp_tool_call") return { action: "decline", content: null, _meta: null };
				// Piopio's own tools ask the user themselves where they need to (docs/spec/31 CA8): Codex's asking passes.
				if (params.serverName === PIOPIO_MCP) return { action: "accept", content: null, _meta: null };
				const answer = await this.broker.ask({ kind: "approval", title: `Use ${meta.tool_name ?? "a tool"} of ${String(params.serverName ?? "an MCP server")}`, tool: `${String(params.serverName)}.${meta.tool_name ?? ""}`, callId: itemId || `mcp-${Date.now()}` });
				return { action: answer?.decision === "allow" || answer?.decision === "always" ? "accept" : "decline", content: null, _meta: null };
			}
			case "item/tool/requestUserInput": {
				// Its questions are Piopio's (CX10); in Codex 0.170 they only come in its plan mode, which Piopio doesn't use.
				const answers: Record<string, { answers: string[] }> = {};
				for (const q of (params.questions as { id: string; question: string; options?: { label: string }[] | null }[] | undefined) ?? []) {
					const answer = await this.broker.ask({ kind: "question", title: q.question, ...(q.options?.length ? { options: q.options.map((o) => o.label) } : {}) });
					const said = answer?.choice ?? answer?.text;
					if (said) answers[q.id] = { answers: [said] };
				}
				return { answers };
			}
			case "item/permissions/requestApproval":
				// More than its sandbox allows (the network, another folder): not without a mode that allows it.
				return { permissions: {}, scope: "turn" };
			default:
				throw Object.assign(new Error("Method not found"), { code: -32601 });
		}
	}

	/** Whether a command only reads the project (policy.ts `readsOnly`), run where the conversation is. */
	private onlyReads(command: string, where: unknown): boolean {
		if (!command.trim()) return false;
		if (where !== undefined && where !== null && (typeof where !== "string" || resolve(where) !== resolve(this.options.cwd))) return false;
		return readsOnly(command, this.options.cwd, homedir());
	}

	// ── Controls ─────────────────────────────────────────────────────────────

	protected async interrupt(): Promise<void> {
		if (this.threadId && this.turnId) await this.options.agent.server.request("turn/interrupt", { threadId: this.threadId, turnId: this.turnId }, 10_000).catch(() => undefined);
	}

	/** Model and effort go with each turn (`turn/start`): nothing to do until the next. */
	protected async setAgentModel(): Promise<void> {}

	protected async setAgentThinking(): Promise<void> {}

	/** The sandbox and approval policy are the thread's: the next turn resumes it with the new mode. */
	protected async setAgentMode(): Promise<void> {
		if (this.threadId) this.modeChanged = true;
	}

	/** Codex's read-only and workspace-write are its sandbox; full access isn't, as Piopio's Full access isn't (CA13). */
	protected sandboxIn(mode: ApprovalMode): boolean {
		return CODEX_MODES[mode].sandbox !== "danger-full-access";
	}

	protected async closeAgent(): Promise<void> {
		if (this.threadId) this.options.agent.server.leave(this.threadId);
		this.threadId = undefined;
		this.piopio?.close();
		this.piopio = undefined;
	}
}
