/**
 * A conversation run by a coding agent (docs/spec/31), whichever runs it: Claude Code through its SDK (claude-code.ts),
 * or an ACP agent, Codex or Antigravity (acp.ts). What they have in common is here, once: Piopio's copy of the
 * transcript, the timeline and the composer tray's prompts, the user's message going in, follow-ups waiting for the
 * turn, the turn's end, Stop, changing the model, thinking or approval mode, and matching a run of Piopio's tools to
 * the agent's tool call. What differs (starting the agent, handing it the message, reading what it sends back,
 * applying a setting) is each runtime's, through the abstract members below.
 *
 * The agent's own tools run in its process, where Piopio's guards can't wrap them (CA13): Piopio turns on the agent's
 * own sandbox where it has one and names it in the toolbar, and takes a checkpoint of the project's folder before and
 * after each turn, shown and restorable as Build's are.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ApprovalMode, Attachment, AttachmentInfo, CheckpointItem, ContainerRef, FileChange, ModelRef, PromptResponse, SessionEvent, Snapshot, Todo } from "@piopio/protocol";
import { contentText, TimelineBuilder, type PiContentBlock, type PiMessage, type ToolImageKeeper } from "@piopio/runtime";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import type { CheckpointStore } from "../checkpoints.js";
import { EngineError } from "../models.js";
import { PromptBroker } from "./prompts.js";
import type { CapturedTool } from "./claude-code-tools.js";
import { agentIdleMs, Emitter, IdleTimer, type Runtime, type SubmitOptions, withoutNote } from "./runtime.js";

/**
 * Piopio's copy of the conversation: pi-shaped messages, as `TimelineBuilder` reads them, and the agent's session id;
 * its checkpoints (`before`: the message one precedes), the folder as the latest turn found it (`turnBase`), and the
 * reports that wait for your next message (`notes`); the agent's plan, when it isn't one of its tool calls (`todos`).
 */
export type Stored = { version: 1; sessionId?: string; messages: PiMessage[]; checkpoints?: (CheckpointItem & { before?: string })[]; turnBase?: string; notes?: string[]; todos?: Todo[] };
/** A message from the user, with its attachments and where Piopio keeps each. */
export type Input = {
	text: string;
	attachments: (Attachment & { stored?: string })[];
	note?: string;
	/** Sent to go now, but it waits for the turn to end after all, and why (docs/spec/67 MT6, MT8). */
	waits?: string;
};

/** A message sent to go now (⌥↩, docs/spec/67 MT1): with the agent, until it reads it. */
type Steer = { id: string; input: Input; /** The agent has it in its queue: only now can it be taken back. */ queued: boolean; /** Remove was pressed. */ withdraw?: boolean };

/** What every coding agent's conversation opens with. */
export type CodingAgentOptions = {
	ref: ContainerRef;
	model: ModelRef;
	thinking?: string;
	/** Piopio's copy of the transcript (JSON). */
	file: string;
	/** The conversation's approval mode, read when a session starts and when it changes (CA4). */
	approvalMode: () => ApprovalMode;
	/** A chat (no project): runs in its own folder, in Auto-edit, with no approval mode to show. */
	chat?: boolean;
	keepImages?: ToolImageKeeper;
	/** How long the agent's process may sit idle before it's ended (AGENT_IDLE_MS). */
	idleMs?: number;
	/** The project's folder, checkpointed around each turn (CA13); not in a chat. */
	checkpoints?: { store: CheckpointStore; cwd: string };
	/** Settings › Build › sandbox (default on): turns on the agent's own sandbox where Piopio chooses it (Claude Code). */
	sandbox?: () => boolean;
	/**
	 * Why the project's network keeps the agent from starting, if it does: the agent runs its commands itself, outside
	 * Piopio's sandbox and network filter, so in a project whose network is filtered or off it would reach anything
	 * (docs/spec/39 §6, 47 G3). Read when a session starts.
	 */
	networkBlocking?: () => string | undefined;
};

export abstract class CodingAgentRuntime implements Runtime {
	readonly ref: ContainerRef;
	protected readonly builder: TimelineBuilder;
	protected readonly emitter = new Emitter();
	protected readonly broker = new PromptBroker();
	protected stored: Stored;
	protected model: ModelRef;
	protected thinking?: string;
	protected busy = false;
	/** Stopped by the user: the turn's end isn't an error. */
	protected stopping = false;
	protected followUps: Input[] = [];
	/** Messages sent to go now that the agent hasn't read yet (MT1); the messages that wait go after them. */
	protected steering: Steer[] = [];
	/** Calls to Piopio's tools the agent made and Piopio hasn't run yet: their ids key the transcript's cards. */
	protected piopioCalls: { id: string; name: string; input: string }[] = [];
	/** Aborted by Stop: Piopio's tools running for this turn end with it. */
	protected turnAbort = new AbortController();
	/** Piopio's tools hosted for the agent (claude-code-tools.ts): told when a turn starts, with the user's words. */
	protected piopioTurn?: (text: string) => void;
	/** What this turn failed with, said by the agent; read when it ends. */
	protected turnError?: string;
	/** How the latest turn ended: a coding agent's answers don't say (a subagent's report does, docs/spec/60). */
	lastEnd?: { status: "done" | "stopped" } | { status: "error"; error: string; /** The messages that waited and were dropped with it. */ unsent?: string[] };
	/**
	 * What the agent said about its plan in this turn (docs/spec/62): refused at the limit, or past it on paid extra
	 * usage, when it's back, and the only models it holds for ("opus"), if not all.
	 */
	planLimit?: { rejected?: boolean; overage?: boolean; resetsAt?: number; family?: string };
	/** What Piopio's `task` said beside its text (the subagent it started), by tool call: MCP carries only the text. */
	private readonly taskDetails = new Map<string, unknown>();
	/** Ends the agent's process when the conversation has been idle a while (`endIdle`). */
	protected readonly idle: IdleTimer;

	/** Who runs it, in what the user reads ("Claude Code", "Codex"). */
	protected abstract get agentName(): string;
	/** The provider its models are listed under: another provider's model needs another runner (Sessions `switchRunner`). */
	protected abstract get provider(): string;
	/** Hands the user's message (already in the transcript) to the agent. The turn ends in `finishTurn` or `fail`. */
	protected abstract send(input: Input): Promise<void>;
	/** Closes the answer being streamed, if any, before the turn ends. */
	protected abstract endAssistant(): void;
	/** Arms the idle timer when the agent's process may end on its own (it can pick the conversation up again). */
	protected abstract armIdle(): void;
	/** The conversation has been idle long enough, with nothing running or waiting on you: end the agent's process. */
	protected abstract endIdle(): void;
	/** Stop: tells the agent to stop its turn. */
	protected abstract interrupt(): Promise<void>;
	/** Applies a setting the user changed to the agent's session, if it has one now. */
	protected abstract setAgentModel(id: string): Promise<void>;
	protected abstract setAgentThinking(): Promise<void>;
	protected abstract setAgentMode(mode: ApprovalMode): Promise<void>;
	/** Ends the agent's process and anything this runtime started for it. */
	protected abstract closeAgent(): Promise<void>;
	/** Whether the agent's own sandbox guards its commands in this mode (CA13). */
	protected abstract sandboxIn(mode: ApprovalMode): boolean;
	/** What the agent is told with the user's next message: files the user restored. */
	private restoredNote?: string;

	protected constructor(private readonly common: CodingAgentOptions) {
		this.ref = common.ref;
		this.model = common.model;
		if (common.thinking) this.thinking = common.thinking;
		this.builder = new TimelineBuilder(common.ref);
		if (common.keepImages) this.builder.keepImages = common.keepImages;
		this.stored = CodingAgentRuntime.load(common.file);
		this.builder.reset(this.stored.messages, (i) => `m${i}`, false);
		for (const { before, ...item } of this.stored.checkpoints ?? []) this.builder.checkpoint(item, before ?? this.builder.firstAfter(item.at), false);
		this.builder.setState({ status: "idle", model: this.model, prompts: [], ...(this.thinking ? { thinking: this.thinking } : {}), ...(common.chat ? {} : { approvalMode: common.approvalMode() }) });
		this.idle = new IdleTimer(common.idleMs ?? agentIdleMs(), () => {
			if (this.busy || this.broker.list().length) return this.idle.arm();
			this.endIdle();
		});
		this.builder.flush();
		// After the subclass's fields are set: its sandbox may read them.
		queueMicrotask(() => {
			this.showSandbox();
			this.emit();
		});
		this.broker.onChange = (prompts, changed, added) => {
			if (changed.callId) this.builder.toolStatus(changed.callId, added ? "pending_approval" : "running");
			this.builder.setState({ prompts, status: prompts.length ? "waiting_approval" : this.busy ? "running" : "idle" });
			this.emit();
		};
	}

	private static load(file: string): Stored {
		const s = readJsonFile<Partial<Stored>>(file, () => ({}));
		return {
			version: 1,
			...(s.sessionId ? { sessionId: s.sessionId } : {}),
			messages: Array.isArray(s.messages) ? s.messages : [],
			...(Array.isArray(s.checkpoints) ? { checkpoints: s.checkpoints } : {}),
			...(s.turnBase ? { turnBase: s.turnBase } : {}),
			...(Array.isArray(s.notes) && s.notes.length ? { notes: s.notes } : {}),
			...(Array.isArray(s.todos) ? { todos: s.todos } : {}),
		};
	}

	protected save(): void {
		mkdirSync(dirname(this.common.file), { recursive: true });
		writeFileAtomic(this.common.file, JSON.stringify(this.stored), { mode: 0o600 });
	}

	snapshot(): Snapshot {
		return this.builder.snapshot();
	}

	onEvents(listener: (events: SessionEvent[]) => void): () => void {
		return this.emitter.on(listener);
	}

	protected emit(): void {
		this.emitter.emit(this.builder.flush());
	}

	respond(promptId: string, response: PromptResponse): void {
		this.broker.respond(promptId, response);
	}

	/**
	 * A message while the agent works waits for the turn to end, unless it should be refused. Sent to go now (⌥↩), it
	 * reaches an agent that can read it within its turn (Claude Code: docs/spec/67 MT1); the others say why it waits.
	 */
	async submit(text: string, options: SubmitOptions): Promise<{ disposition: "started" | "queued" }> {
		const input: Input = { text, attachments: options.attachments ?? [], ...(options.note ? { note: options.note } : {}) };
		if (this.busy) {
			if (options.whenBusy === "reject") throw new EngineError("BUSY", `${this.agentName} is still working.`);
			const now = options.whenBusy === "steer" ? this.steerable(input) : undefined;
			if (now === true) {
				await this.steer(input);
				this.showQueue();
				this.emit();
				return { disposition: "queued" };
			}
			this.followUps.push(now ? { ...input, waits: now } : input);
			this.showQueue();
			this.emit();
			return { disposition: "queued" };
		}
		await this.start(input);
		return { disposition: "started" };
	}

	/** Whether the agent can read `input` within the turn it's in (true), or why it waits for the turn to end. */
	protected steerable(_input: Input): true | string {
		return `${this.agentName} reads it when its turn ends`;
	}

	/** Hands the agent a message to read within its turn; it's in `steering` until the agent reads it or lets it go. */
	protected async steer(_input: Input): Promise<void> {
		throw new EngineError("INVALID", `${this.agentName} can't read a message before its turn ends.`);
	}

	/** Takes back a message sent to go now (Remove), if the agent still can give it back. */
	protected async withdrawSteer(_id: string): Promise<void> {}

	/** The agent read a message sent to go now: it shows in the transcript where it was read, as part of this turn (MT4, MT7). */
	protected steerRead(id: string): void {
		const at = this.steering.findIndex((x) => x.id === id);
		if (at < 0) return;
		const [{ input }] = this.steering.splice(at, 1) as [Steer];
		this.endAssistant();
		// The turn had ended: the agent started another for it.
		if (!this.busy) {
			this.idle.disarm();
			this.busy = true;
			this.turnAbort = new AbortController();
		}
		const index = this.stored.messages.length;
		const attachments = attachmentInfos(input);
		const now = Date.now();
		this.stored.messages.push({ role: "user", content: input.text, timestamp: now, ...(attachments.length ? { attachments } : {}) } as PiMessage);
		this.save();
		this.builder.user(`m${index}`, input.text, now, attachments);
		this.builder.setState({ status: this.broker.list().length ? "waiting_approval" : "running" });
		this.piopioTurn?.(input.text);
		this.showQueue();
		this.emit();
	}

	/** The agent let a message sent to go now go (taken back): what waited for it may go. */
	protected steerGone(id: string): void {
		const at = this.steering.findIndex((x) => x.id === id);
		if (at < 0) return;
		this.steering.splice(at, 1);
		this.showQueue();
		this.emit();
		if (!this.busy && !this.steering.length) this.next();
	}

	/** Send now: a follow-up that the agent can read within its turn goes to it, as ⌥↩ would have sent it (MT1). */
	async steerQueued(queueId: string): Promise<void> {
		const at = Number(queueId.slice(1));
		const queued = queueId.startsWith("q") && Number.isInteger(at) ? this.followUps[at] : undefined;
		if (!queued) throw new EngineError("NOT_FOUND", "That message is no longer queued.");
		const { waits: _waits, ...input } = queued;
		const now = this.steerable(input);
		if (now !== true) throw new EngineError("INVALID", now);
		this.followUps.splice(at, 1);
		if (this.busy) await this.steer(input);
		else await this.start(input);
		this.showQueue();
		this.emit();
	}

	/** Remove on a message that waits: a follow-up leaves the queue; one sent to go now is taken back from the agent. */
	async removeQueued(queueId: string): Promise<void> {
		if (queueId.startsWith("s:")) {
			const steer = this.steering.find((x) => x.id === queueId.slice(2));
			if (steer) {
				steer.withdraw = true;
				await this.withdrawSteer(steer.id);
			}
		} else {
			const at = Number(queueId.slice(1));
			if (Number.isInteger(at) && this.followUps[at]) this.followUps.splice(at, 1);
		}
		this.showQueue();
		this.emit();
	}

	/** The user's message into the transcript, then to the agent. */
	private async start(input: Input): Promise<void> {
		this.idle.disarm();
		this.busy = true;
		delete this.planLimit;
		const index = this.stored.messages.length;
		const attachments = attachmentInfos(input);
		const now = Date.now();
		this.stored.messages.push({ role: "user", content: input.text, timestamp: now, ...(attachments.length ? { attachments } : {}) } as PiMessage);
		this.save();
		this.builder.user(`m${index}`, input.text, now, attachments);
		this.builder.setState({ status: "running" });
		this.emit();
		if (this.common.checkpoints) await this.checkpointBefore(`m${index}`);
		this.piopioTurn?.(input.text);
		const notes = [...(this.stored.notes ?? []), ...(this.restoredNote ? [this.restoredNote] : [])];
		delete this.restoredNote;
		delete this.stored.notes;
		try {
			await this.send({ ...input, text: [...notes, input.text, ...(input.note ? [input.note] : [])].join("\n\n") });
		} catch (error) {
			// The reports it didn't get wait for the next message.
			if (notes.length) this.stored.notes = notes;
			this.fail((error as Error).message);
		}
	}

	/**
	 * A report the agent reads with the next message, without a turn of its own (docs/spec/24 §5, 60 §5.2); it shows as
	 * a line with its summary.
	 */
	async sideNote(text: string, summary: string): Promise<void> {
		this.stored.notes = [...(this.stored.notes ?? []), text];
		this.save();
		this.builder.system(`n${Date.now()}-${this.stored.notes.length}`, "info", summary);
		this.emit();
	}

	/** Takes a report back out of the messages that wait for the turn (`BuildRuntime.withdrawQueued`). */
	async withdrawQueued(note: string): Promise<"message" | "part" | undefined> {
		const at = this.followUps.findIndex((f) => f.text.includes(note));
		if (at < 0) return undefined;
		const rest = withoutNote(this.followUps[at]!.text, note);
		if (rest.trim()) this.followUps[at] = { ...this.followUps[at]!, text: rest };
		else this.followUps.splice(at, 1);
		this.showQueue();
		this.emit();
		return rest.trim() ? "part" : "message";
	}

	/** Piopio's tools as the agent calls them, keeping what `task` says about its subagent for the transcript's row. */
	protected keepingDetails(tools: readonly CapturedTool[]): CapturedTool[] {
		return tools.map((t) =>
			t.name !== "task"
				? t
				: {
						...t,
						execute: async (callId, ...rest) => {
							const r = await t.execute(callId, ...rest);
							if (r.details) this.taskDetails.set(callId, r.details);
							return r;
						},
					},
		);
	}

	protected takeDetails(callId: string): { details?: unknown } {
		const details = this.taskDetails.get(callId);
		this.taskDetails.delete(callId);
		return details ? { details } : {};
	}

	// ── Checkpoints (CA13; docs/spec/05-build §7) ──────────────────────────

	private get turns(): number {
		return this.stored.messages.filter((m) => m.role === "user").length;
	}

	/** Snapshots the folder; shown when it's the first or something changed since the one before. */
	private async checkpoint(label: string, before: string | undefined, always: boolean): Promise<{ id: string; item?: CheckpointItem } | undefined> {
		const c = this.common.checkpoints;
		if (!c) return undefined;
		const at = new Date().toISOString();
		const snapshot = await c.store.snapshot(c.cwd, label).catch(() => undefined);
		if (!snapshot) return undefined;
		const previous = this.stored.checkpoints ?? [];
		if (!always && previous.length && snapshot.files === 0) return { id: snapshot.id };
		const item: CheckpointItem = { kind: "checkpoint", id: `cp:${snapshot.id.slice(0, 12)}:${Date.now().toString(36)}`, at, checkpointId: snapshot.id, label, ...(previous.length ? { files: snapshot.files } : {}) };
		const anchor = before ?? this.builder.firstAfter(at);
		this.stored.checkpoints = [...previous, { ...item, ...(anchor ? { before: anchor } : {}) }];
		this.builder.checkpoint(item, anchor);
		this.save();
		this.emit();
		return { id: snapshot.id, item };
	}

	/** Before the turn's message reaches the agent: the folder as it found it. */
	private async checkpointBefore(message: string): Promise<void> {
		const first = !this.stored.checkpoints?.length;
		const taken = await this.checkpoint(first ? "Session start" : `Before turn ${this.turns}`, message, first);
		if (taken) {
			this.stored.turnBase = taken.id;
			this.save();
		}
	}

	/** After a turn: what it changed, when it changed something. Closing waits for it. */
	private afterTurn?: Promise<unknown>;
	private checkpointAfter(): void {
		if (this.common.checkpoints) this.afterTurn = this.checkpoint(`After turn ${this.turns}`, undefined, false).catch(() => undefined);
	}

	/** Files that differ from the conversation's first checkpoint, or from the folder as the latest turn found it. */
	async changes(since: "session" | "turn"): Promise<{ base?: string; files: FileChange[] }> {
		const c = this.checkpointing();
		const base = this.base(since);
		return base ? { base, files: await c.store.changes(c.cwd, base) } : { files: [] };
	}

	async diff(path: string, since: "session" | "turn"): Promise<string> {
		const c = this.checkpointing();
		const base = this.base(since);
		return base ? c.store.diff(c.cwd, base, path) : "";
	}

	/** Puts files back as they were at a checkpoint, after one of the folder now; the agent hears with the next message. */
	async restore(checkpointId: string, paths: string[] | undefined, dryRun: boolean): Promise<FileChange[]> {
		const c = this.checkpointing();
		if (dryRun) {
			const files = await c.store.changes(c.cwd, checkpointId);
			return paths ? files.filter((f) => paths.includes(f.path)) : files;
		}
		if (this.busy) throw new EngineError("BUSY", `Stop ${this.agentName} before restoring files.`);
		const target = this.stored.checkpoints?.find((x) => x.checkpointId === checkpointId);
		await this.checkpoint("Before restore", undefined, true);
		const files = await c.store.restore(c.cwd, checkpointId, paths);
		if (files.length) {
			const where = target ? `“${target.label}”` : "an earlier checkpoint";
			const list = files.map((f) => `- ${f.path} (${f.status === "added" ? "removed again" : f.status === "deleted" ? "brought back" : "reverted"})`).join("\n");
			this.restoredNote = `[Piopio] The user restored ${paths ? "some files" : "the project"} to ${where}. These files changed on disk; re-read them before editing:\n${list}`;
			this.builder.system(`r${Date.now()}`, "info", `Restored ${files.length === 1 ? files[0]!.path : `${files.length} files`} to ${where}. ${this.agentName} is told with your next message.`);
			this.emit();
		}
		return files;
	}

	private checkpointing(): { store: CheckpointStore; cwd: string } {
		if (!this.common.checkpoints) throw new EngineError("INVALID", "This conversation has no checkpoints.");
		return this.common.checkpoints;
	}

	private base(since: "session" | "turn"): string | undefined {
		const all = this.stored.checkpoints ?? [];
		return since === "session" ? all[0]?.checkpointId : (this.stored.turnBase ?? all.at(-1)?.checkpointId);
	}

	// ── The agent's own sandbox (CA13) ─────────────────────────────────────

	/** The mode the agent runs in now: a chat's is Auto-edit. */
	protected currentMode(): ApprovalMode {
		return this.common.chat ? "auto_edit" : this.common.approvalMode();
	}

	/** Settings › Build › sandbox, for the agents where Piopio turns it on. */
	protected sandboxSetting(): boolean {
		return this.common.sandbox?.() ?? true;
	}

	protected showSandbox(mode: ApprovalMode = this.currentMode()): void {
		this.builder.setState({ agentSandbox: { on: this.sandboxIn(mode), by: this.agentName } });
	}

	protected showQueue(): void {
		this.builder.setState({
			queue: [
				...this.steering.filter((x) => !x.withdraw).map((x) => ({ id: `s:${x.id}`, mode: "steer" as const, text: x.input.text })),
				...this.followUps.map((f, i) => ({ id: `q${i}`, mode: "followUp" as const, text: f.text, ...(f.waits ? { waits: f.waits } : this.steerable(f) === true ? { now: true } : {}) })),
			],
		});
	}

	/** Between turns: the next message that waited goes, or the agent may rest. Not while it still has one sent to go now. */
	protected next(): void {
		if (this.steering.length) return;
		const next = this.followUps.shift();
		if (next) {
			this.showQueue();
			void this.start(next);
		} else this.armIdle();
	}

	/** The turn ended (however it went: say so first): the next message that waited goes, or the agent may rest. */
	protected finishTurn(): void {
		this.checkpointAfter();
		this.lastEnd = this.stopping ? { status: "stopped" } : this.turnError !== undefined ? { status: "error", error: this.turnError } : { status: "done" };
		delete this.turnError;
		this.busy = false;
		this.stopping = false;
		this.piopioCalls = [];
		this.builder.setState({ status: this.broker.list().length ? "waiting_approval" : "idle" });
		this.emit();
		// A message sent to go now that it hadn't read yet: the agent starts a turn of its own for it (steerRead).
		this.next();
	}

	/**
	 * Why it stopped, for whoever handed it work. Codex says its plan's limit and when it resets as an answer, and then
	 * fails with "Internal error" (seen 2026-12-22): its words are the reason (docs/spec/60 HW10).
	 */
	private reasonFor(message: string): string {
		if (!/^internal error\.?$/i.test(message.trim())) return message;
		const last = this.stored.messages.at(-1);
		const said = last?.role === "assistant" ? contentText((last as { content: string | PiContentBlock[] }).content).trim() : "";
		return said ? `${said.slice(0, 500)} (${message})` : message;
	}

	/** The turn couldn't go on: why, as an error line; the messages that waited are dropped with it. */
	protected fail(message: string): void {
		this.checkpointAfter();
		this.endAssistant();
		const unsent = [...this.steering.map((x) => x.input.text), ...this.followUps.map((f) => f.text)];
		this.lastEnd = this.stopping ? { status: "stopped" } : { status: "error", error: this.reasonFor(message), ...(unsent.length ? { unsent } : {}) };
		delete this.turnError;
		this.builder.system(`e${Date.now()}`, "error", `${this.agentName}: ${message}`);
		this.busy = false;
		this.stopping = false;
		this.followUps = [];
		this.steering = [];
		this.builder.setState({ status: "idle", queue: [] });
		this.emit();
		this.armIdle();
	}

	/** The agent's tool call for this run of one of Piopio's tools (same name and arguments, else same name). */
	protected callIdFor(name: string, args: Record<string, unknown>): string {
		const json = JSON.stringify(args);
		const i = this.piopioCalls.findIndex((c) => c.name === name && c.input === json);
		const at = i >= 0 ? i : this.piopioCalls.findIndex((c) => c.name === name);
		if (at < 0) return `piopio-${Date.now()}`;
		return this.piopioCalls.splice(at, 1)[0]!.id;
	}

	async abort(): Promise<void> {
		this.turnAbort.abort();
		this.turnAbort = new AbortController();
		if (this.busy) this.stopping = true;
		this.followUps = [];
		// Stop means everything: what was sent to go now is taken back first, or it would start a turn of its own.
		for (const x of [...this.steering]) {
			x.withdraw = true;
			await this.withdrawSteer(x.id);
		}
		this.steering = [];
		this.broker.cancelAll();
		this.builder.setState({ queue: [] });
		this.emit();
		await this.interrupt();
	}

	async configure(change: { model?: ModelRef; thinking?: string; approvalMode?: ApprovalMode }): Promise<void> {
		if (change.model) {
			if (change.model.provider !== this.provider) throw new EngineError("INVALID", `This conversation runs in ${this.agentName}. Start a new conversation to use another model.`);
			this.model = change.model;
			await this.setAgentModel(change.model.id);
			this.builder.setState({ model: this.model });
		}
		if (change.thinking) {
			if (change.thinking === "default") delete this.thinking;
			else this.thinking = change.thinking;
			await this.setAgentThinking();
			this.builder.setState(this.thinking ? { thinking: this.thinking } : {});
		}
		if (change.approvalMode && !this.common.chat) {
			await this.setAgentMode(change.approvalMode);
			this.builder.setState({ approvalMode: change.approvalMode });
			this.showSandbox(change.approvalMode);
		}
		this.emit();
	}

	async close(): Promise<void> {
		await this.afterTurn;
		this.idle.disarm();
		this.broker.cancelAll();
		await this.closeAgent();
	}
}

function attachmentInfos(input: Input): AttachmentInfo[] {
	return input.attachments.map((a) => ({ name: a.name, kind: a.kind, ...(a.mimeType ? { mimeType: a.mimeType } : {}), ...(a.stored ? { stored: a.stored } : {}) }));
}
