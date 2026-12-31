/**
 * A pretend Claude Code with the Agent SDK's `query` shape (PIOPIO_FAKE_CLAUDE_CODE=1, tests): it answers
 * "Echo: <message>", and lines of the message script tool calls first, asking through `canUseTool` as the real one
 * does:
 *   write: <path> | <content>     Write (the file is written once allowed)
 *   $ <command>                    Bash (not run; the output says so)
 *   ask: <question> | <option>…    AskUserQuestion
 *   call: <tool> | <JSON arguments>  one of Piopio's tools, through the "piopio" MCP server it was given (as the real one)
 *   wait: <ms>                     a Bash command running that long in the foreground, a task 30 ms in; it can be moved to
 *                                  the background (backgroundTasks), and a message sent at priority "next" is read after it
 *                                  ("Read: <message>" in the answer), as the real CLI 2.1.358 does (docs/spec/67 P0 §3)
 *   hold: <ms>                     the same, but never a task it can move (as a tool other than Bash or a subagent)
 *
 * Its plan (docs/spec/67), as the usage call answers it: PIOPIO_FAKE_CLAUDE_PLAN="session=100,weekly=40,opus=100" (used,
 * in percent; the session resets in two hours, the weeks in three days). Unset, it says 0 % of each.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { AgentMessage, AgentModel, AgentPermissionMode, AgentQuery, AgentUserMessage, CanUseTool, QueryFn } from "../coding-agents.js";

let counter = 0;
/** Each query is one Claude Code process: "process?" says which, and whether it resumed a session. */
let queries = 0;

/** The options each fake query was started with, newest last (tests read what Piopio passes the SDK). */
export const fakeQueryOptions: Record<string, unknown>[] = [];
export const fakeClaudeQuery: QueryFn = ({ prompt, options }) => {
	fakeQueryOptions.push(options as Record<string, unknown>);
	return new FakeQuery(prompt, options);
};

/** How many times its plan was asked, by any query (tests check it isn't asked again within five minutes). */
export const fakeUsageReads = { count: 0 };

/** The usage call's answer, in the real CLI's shape (2.1.358). */
export function fakeUsage(spec = process.env.PIOPIO_FAKE_CLAUDE_PLAN ?? "", now = Date.now()): Record<string, unknown> {
	const used = Object.fromEntries(spec.split(",").flatMap((part) => {
		const [k, v] = part.split("=").map((x) => x.trim());
		return k && v && Number.isFinite(Number(v)) ? [[k, Number(v)]] : [];
	})) as Record<string, number>;
	const session = new Date(now + 2 * 3_600_000).toISOString();
	const week = new Date(now + 3 * 86_400_000).toISOString();
	const limits = [
		{ kind: "session", group: "session", percent: Math.round(used.session ?? 0), percent_precise: used.session ?? 0, resets_at: session, severity: "normal", is_active: true, scope: null },
		{ kind: "weekly_all", group: "weekly", percent: Math.round(used.weekly ?? 0), percent_precise: used.weekly ?? 0, resets_at: week, severity: "normal", is_active: false, scope: null },
		...(used.opus === undefined ? [] : [{ kind: "weekly_scoped", group: "weekly", percent: Math.round(used.opus), percent_precise: used.opus, resets_at: week, severity: "normal", is_active: false, scope: { model: { display_name: "Opus", id: null }, surface: null } }]),
	];
	return {
		session: { total_cost_usd: 0, total_api_duration_ms: 0, total_duration_ms: 0, total_lines_added: 0, total_lines_removed: 0, model_usage: {} },
		subscription_type: "pro",
		rate_limits_available: true,
		rate_limits: { five_hour: { utilization: used.session ?? 0, resets_at: session }, seven_day: { utilization: used.weekly ?? 0, resets_at: week }, seven_day_opus: null, seven_day_sonnet: null, limits },
		behaviors: null,
	};
}

export const FAKE_MODELS: AgentModel[] = [
	{ value: "opus", displayName: "Opus 5.5", description: "Best for everyday, complex tasks", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
	{ value: "sonnet", displayName: "Sonnet 5.5", description: "Efficient for routine tasks", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "max"] },
	{ value: "haiku", displayName: "Haiku 5.5", description: "Fastest for quick answers", supportsEffort: false },
];

class FakeQuery implements AgentQuery {
	model: string;
	mode: AgentPermissionMode;
	private interrupted = false;
	private closed = false;
	private readonly sessionId: string;
	private readonly instance = ++queries;
	private mcp?: Promise<Client>;

	constructor(
		private readonly prompt: string | AsyncIterable<AgentUserMessage>,
		private readonly options: Record<string, unknown>,
	) {
		this.model = (options.model as string | undefined) ?? "opus";
		this.mode = (options.permissionMode as AgentPermissionMode | undefined) ?? "default";
		this.sessionId = (options.resume as string | undefined) ?? `fake-session-${++counter}`;
	}

	/** A client of the in-process "piopio" MCP server the runtime passed. */
	private piopio(): Promise<Client> {
		this.mcp ??= (async () => {
			const server = (this.options.mcpServers as { piopio?: { instance: { connect: (t: unknown) => Promise<void> } } } | undefined)?.piopio;
			if (!server) throw new Error("No piopio MCP server.");
			const [client, transport] = InMemoryTransport.createLinkedPair();
			await server.instance.connect(transport);
			const c = new Client({ name: "fake-claude-code", version: "1.0.0" });
			await c.connect(client);
			return c;
		})();
		return this.mcp;
	}

	private costSoFar = 0;
	/** Messages from the prompt, as they come; "next" ones wait in Claude Code's queue until a step ends. */
	private readonly incoming: AgentUserMessage[] = [];
	/** The "next" messages already said to be queued. */
	private readonly announced = new Set<string>();
	/** What a control request made happen, said at the next step (a message taken back, a moved command ending). */
	private readonly events: AgentMessage[] = [];
	private ended = false;
	private wake?: () => void;
	/** The `wait:` command running in the foreground. */
	private running?: { id: string; task: string; started: boolean; moved: boolean; left: () => number };

	/** Something came while nobody waited: the next wait returns at once. */
	private poked = false;

	private poke(): void {
		const w = this.wake;
		this.wake = undefined;
		if (w) w();
		else this.poked = true;
	}

	private arrived(ms?: number): Promise<void> {
		if (this.poked) {
			this.poked = false;
			return Promise.resolve();
		}
		return new Promise((resolve) => {
			const timer = ms !== undefined ? setTimeout(() => this.poke(), Math.max(0, ms)) : undefined;
			this.wake = () => {
				clearTimeout(timer);
				resolve();
			};
		});
	}

	private async pump(messages: AsyncIterable<AgentUserMessage>): Promise<void> {
		for await (const m of messages) {
			this.incoming.push(m);
			this.poke();
		}
		this.ended = true;
		this.poke();
	}

	/** What happened since the last step: messages now queued, and control requests' results. */
	private *news(): Generator<AgentMessage> {
		for (const m of this.incoming) {
			if (m.priority === "next" && m.uuid && !this.announced.has(m.uuid)) {
				this.announced.add(m.uuid);
				yield { type: "command_lifecycle", command_uuid: m.uuid, state: "queued", session_id: this.sessionId };
			}
		}
		yield* this.events.splice(0);
	}

	async backgroundTasks(toolUseId?: string): Promise<boolean> {
		const r = this.running;
		if (!r || (toolUseId && r.id !== toolUseId) || !r.started || r.moved) return false;
		r.moved = true;
		const left = r.left();
		this.events.push({ type: "system", subtype: "task_updated", task_id: r.task, patch: { is_backgrounded: true } });
		setTimeout(() => {
			this.events.push({ type: "system", subtype: "task_notification", task_id: r.task, tool_use_id: r.id, status: "completed", summary: "Slept" });
			this.poke();
		}, left);
		this.poke();
		return true;
	}

	async cancelAsyncMessage(uuid: string): Promise<boolean> {
		const at = this.incoming.findIndex((m) => m.uuid === uuid);
		if (at < 0 || !this.announced.has(uuid)) return false;
		this.incoming.splice(at, 1);
		this.events.push({ type: "command_lifecycle", command_uuid: uuid, state: "cancelled", session_id: this.sessionId });
		this.poke();
		return true;
	}

	async interrupt(): Promise<void> {
		this.interrupted = true;
	}
	async setModel(model?: string): Promise<void> {
		if (model) this.model = model;
	}
	async setPermissionMode(mode: AgentPermissionMode): Promise<void> {
		this.mode = mode;
	}
	async supportedModels(): Promise<AgentModel[]> {
		return FAKE_MODELS;
	}
	async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(): Promise<unknown> {
		fakeUsageReads.count++;
		return fakeUsage();
	}
	close(): void {
		this.closed = true;
	}

	async *[Symbol.asyncIterator](): AsyncIterator<AgentMessage> {
		// PIOPIO_FAKE_CLAUDE_KEY=1: signed in with an API key, not a plan (its cost is spending, CA6).
		yield { type: "system", subtype: "init", session_id: this.sessionId, model: this.model, permissionMode: this.mode, apiKeySource: process.env.PIOPIO_FAKE_CLAUDE_KEY === "1" ? "ANTHROPIC_API_KEY" : "none" };
		const messages: AsyncIterable<AgentUserMessage> =
			typeof this.prompt === "string" ? (async function* (p: string) { yield { type: "user", message: { role: "user", content: p }, parent_tool_use_id: null } as AgentUserMessage; })(this.prompt) : this.prompt;
		void this.pump(messages);
		for (;;) {
			while (!this.incoming.length && !this.ended && !this.closed) {
				yield* this.news();
				await this.arrived();
			}
			yield* this.news();
			const m = this.incoming.shift();
			if (this.closed || !m) return;
			this.interrupted = false;
			// One sent to go now that waited past a turn: Claude Code starts a turn of its own for it.
			if (m.uuid) yield { type: "command_lifecycle", command_uuid: m.uuid, state: "started", session_id: this.sessionId };
			yield* this.turn(textOf(m.message.content), m.uuid ? [m.uuid] : []);
			if (this.closed) return;
		}
	}

	/** A `wait:` command: Bash in the foreground, a task after 30 ms, done when its time is up or it's moved. */
	private async *wait(id: string, ms: number, movable = true): AsyncGenerator<AgentMessage, boolean> {
		const start = Date.now();
		const run = { id, task: `btask${++counter}`, started: false, moved: false, left: () => Math.max(0, ms - (Date.now() - start)) };
		this.running = run;
		try {
			while (!run.moved && run.left() > 0 && !this.interrupted && !this.closed) {
				await this.arrived(run.started ? run.left() : Math.min(run.left(), 30 - (Date.now() - start)));
				if (movable && !run.started && Date.now() - start >= 30) {
					run.started = true;
					yield { type: "system", subtype: "task_started", task_id: run.task, tool_use_id: id, is_backgrounded: false, task_type: "local_bash" };
				}
				yield* this.news();
			}
			return run.moved;
		} finally {
			this.running = undefined;
		}
	}

	private async *turn(text: string, uuids: string[] = []): AsyncGenerator<AgentMessage> {
		const read: string[] = [];
		const canUseTool = this.options.canUseTool as CanUseTool | undefined;
		const cwd = (this.options.cwd as string | undefined) ?? process.cwd();
		// At its plan's limit, or PIOPIO_FAKE_CLAUDE_LIMIT (when it resets, in seconds): refused, as the real one says it.
		if (/^limit!/m.test(text) || process.env.PIOPIO_FAKE_CLAUDE_LIMIT) {
			const words = "You've hit your limit · resets 3pm";
			yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", ...(process.env.PIOPIO_FAKE_CLAUDE_LIMIT ? { resetsAt: Number(process.env.PIOPIO_FAKE_CLAUDE_LIMIT) } : {}) } };
			yield* this.message([{ type: "text", text: words }], true);
			yield { type: "result", subtype: "success", is_error: true, result: words, session_id: this.sessionId };
			return;
		}
		for (const line of text.split("\n")) {
			if (this.interrupted) break;
			const call = scripted(line, cwd);
			if (!call) continue;
			const id = `toolu_fake${++counter}`;
			yield* this.message([{ type: "tool_use", id, name: call.name, input: call.input }]);
			const auto = call.name.startsWith("mcp__") ? false : call.name !== "AskUserQuestion" && (this.mode === "bypassPermissions" || (this.mode === "acceptEdits" && call.name === "Write"));
			const hook = (this.options.hooks as { PreToolUse?: { hooks: ((e: unknown) => Promise<{ hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }>)[] }[] } | undefined)?.PreToolUse?.[0]?.hooks[0];
			const before = (await hook?.({ tool_name: call.name, tool_input: call.input, cwd }))?.hookSpecificOutput;
			// As the real one: a hook's refusal comes first, whatever the mode.
			const decision = before?.permissionDecision === "deny" ? { behavior: "deny" as const, message: before.permissionDecisionReason ?? "" } : auto || !canUseTool ? { behavior: "allow" as const, updatedInput: call.input } : await canUseTool(call.name, call.input, { signal: new AbortController().signal, suggestions: [{ type: "addRules" }], toolUseID: id });
			if (this.interrupted) break;
			let output: string;
			let isError = false;
			if (decision.behavior === "deny") {
				output = decision.message;
				isError = true;
			} else if (call.name === "Bash" && typeof call.input.wait === "number") {
				const moved = yield* this.wait(id, call.input.wait, call.input.hold !== true);
				output = moved ? "Command was manually backgrounded by user with ID: fake. Output is being written to: /tmp/fake.output" : "Slept";
			} else if (call.name === "Write") {
				const path = call.input.file_path as string;
				mkdirSync(dirname(path), { recursive: true });
				writeFileSync(path, call.input.content as string);
				output = `File created successfully at: ${path}`;
			} else if (call.name.startsWith("mcp__piopio__")) {
				const r = (await (await this.piopio()).callTool({ name: call.name.slice("mcp__piopio__".length), arguments: call.input })) as { content?: { type: string; text?: string }[]; isError?: boolean };
				output = (r.content ?? []).map((c) => c.text ?? `[${c.type}]`).join("\n");
				isError = Boolean(r.isError);
			} else if (call.name === "AskUserQuestion") {
				output = `The user answered: ${JSON.stringify((decision.updatedInput as { answers?: unknown } | undefined)?.answers ?? {})}`;
			} else output = `(pretend) ran ${String(call.input.command)}`;
			yield { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: output, is_error: isError }] }, parent_tool_use_id: null };
			// A step ended: the messages sent to go now are read here, within the turn.
			yield* this.news();
			for (const m of this.incoming.filter((x) => x.priority === "next" && x.uuid && this.announced.has(x.uuid))) {
				this.incoming.splice(this.incoming.indexOf(m), 1);
				uuids.push(m.uuid!);
				read.push(textOf(m.message.content));
				yield { type: "command_lifecycle", command_uuid: m.uuid, state: "started", session_id: this.sessionId };
			}
		}
		if (this.interrupted) {
			yield { type: "result", subtype: "error_during_execution", is_error: true, errors: ["Interrupted"], session_id: this.sessionId };
			return;
		}
		// "effort?": which effort the session started with (thinking level tests).
		// "process?": which process this is, and whether it resumed the session (idle tests).
		const answer =
			text.trim() === "effort?"
				? `Effort: ${(this.options.effort as string | undefined) ?? "default"}`
				: text.trim() === "process?"
					? `Process: ${this.instance} ${this.options.resume ? `resumed ${String(this.options.resume)}` : "new"}`
					: `Echo: ${text}${read.length ? `\nRead: ${read.join(" | ")}` : ""}`;
		yield* this.message([{ type: "text", text: answer }], true);
		for (const uuid of uuids) yield { type: "command_lifecycle", command_uuid: uuid, state: "completed", session_id: this.sessionId };
		// As the SDK reports it: the query's running total, $0.01 a turn.
		this.costSoFar += 0.01;
		yield { type: "result", subtype: "success", is_error: false, result: `Echo: ${text}`, session_id: this.sessionId, total_cost_usd: this.costSoFar, usage: { input_tokens: 10, output_tokens: 5 } };
	}

	/** One API message: stream events around the SDK's assistant message, deltas for text. */
	private async *message(content: { type: string; [key: string]: unknown }[], stream = false): AsyncGenerator<AgentMessage> {
		const id = `msg_fake${++counter}`;
		yield { type: "stream_event", event: { type: "message_start", message: { id, model: this.model } }, parent_tool_use_id: null };
		if (stream) {
			for (const [index, block] of content.entries()) {
				if (block.type !== "text") continue;
				for (const piece of String(block.text).match(/.{1,12}/gs) ?? []) yield { type: "stream_event", event: { type: "content_block_delta", index, delta: { type: "text_delta", text: piece } }, parent_tool_use_id: null };
			}
		}
		yield { type: "assistant", message: { id, content, usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null, session_id: this.sessionId };
		yield { type: "stream_event", event: { type: "message_stop" }, parent_tool_use_id: null };
	}
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return (content as { type?: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
}

function scripted(line: string, cwd: string): { name: string; input: Record<string, unknown> } | undefined {
	const write = /^write:\s*(.+?)\s*\|\s*(.*)$/.exec(line);
	if (write) return { name: "Write", input: { file_path: isAbsolute(write[1]!) ? write[1]! : join(cwd, write[1]!), content: write[2]!.replaceAll("\\n", "\n") } };
	const wait = /^(wait|hold):\s*(\d+)$/.exec(line);
	if (wait) return { name: "Bash", input: { command: `sleep ${Number(wait[2]) / 1000}`, wait: Number(wait[2]), ...(wait[1] === "hold" ? { hold: true } : {}) } };
	const bash = /^\$\s*(.+)$/.exec(line);
	if (bash) return { name: "Bash", input: { command: bash[1]! } };
	const piopio = /^call:\s*([a-z_]+)\s*\|\s*(.*)$/.exec(line);
	if (piopio) return { name: `mcp__piopio__${piopio[1]}`, input: JSON.parse(piopio[2]!) as Record<string, unknown> };
	const ask = /^ask:\s*(.+)$/.exec(line);
	if (ask) {
		const [question, ...options] = ask[1]!.split("|").map((s) => s.trim());
		return { name: "AskUserQuestion", input: { questions: [{ question, header: "", options: options.map((label) => ({ label, description: "" })), multiSelect: false }] } };
	}
	return undefined;
}
