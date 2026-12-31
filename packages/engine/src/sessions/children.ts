/**
 * A conversation's children (docs/spec/26 §7.1): its subagents (`task`, docs/spec/17 §3) and its side conversations
 * (docs/spec/24). Each is a conversation of its own in the catalog, with a link to its parent (`parent` for a subagent,
 * `side` for a side conversation); they share how they run, how their state shows, and how they report back: a note
 * that wakes the parent, at most WAKE_LIMIT times in a row without you, and once for a burst.
 *
 * Everything this needs from the conversations comes through `ChildrenHost`, which Sessions implements.
 */
import { randomUUID } from "node:crypto";
import type { ApprovalMode, ContainerRef, ModelRef, WorkOn } from "@piopio/protocol";
import type { Subagent } from "../custom-subagents.js";
import { EngineError } from "../models.js";
import { changedSince, git as runGit, identity, status as gitStatus } from "../git.js";
import { commitTaskWork, commitThreadWork, gitDirOf, type Landed, landTaskWork, workInProgress } from "../task-changes.js";
import { gitKey, oneAtATime } from "./one-at-a-time.js";
import { BuildRuntime } from "../runtimes/build.js";
import { CodingAgentRuntime } from "../runtimes/coding-agent-runtime.js";
import { innerOf } from "../runtimes/segments.js";
import type { TaskInput, TaskResult } from "@piopio/pi-extensions";
import type { Runtime } from "../runtimes/runtime.js";
import type { Settings } from "../settings.js";
import { AGENT_NAMES, agentSignIn, externalAgentOf, type ExternalAgent, isCodingAgent, isExternalAgent } from "../coding-agents.js";
import { billedPerUse } from "../providers.js";
import { type CoordinatorBridge, NOTE_PREFIX, type SideBridge, type SideLine } from "../tools/side.js";
import type { WatchdogRule } from "../watchdog.js";
import { progressLine } from "../progress-line.js";
import { CONTINUE_PREFIX } from "./turn-marks.js";
import type { CatalogEntry } from "./catalog-entry.js";
import type { Coordinators } from "./coordinators.js";
import type { Sessions } from "../sessions.js";

/** At most this many subagents run at once per session (docs/spec/05-build §4). */
const MAX_SUBAGENTS = 3;
/** Side conversations (docs/spec/24 §4–§5): at most this many of one parent run at once, and their notes wake it at most this many turns in a row without you. */
const SIDE_MAX = 4;
const WAKE_LIMIT = 5;
/**
 * A coordinator's reports (docs/spec/61 §5.4): they wait this long from the first one, so several cost one turn, never
 * for the threads still working; they wake it at most this many turns in a row without you; and they carry this much of
 * the thread's answer (an ordinary conversation's, SIDE_REPORT_CHARS).
 */
const REPORT_WINDOW_MS = 5_000;
const COORDINATOR_WAKE_LIMIT = 20;
/**
 * What a coordinator writes to a thread, with the project's folder said from the thread's own copy: it only knows the
 * main folder's path, and a thread that reads it there goes to work there (2026-12-28). `/p/app/src/a.ts` is
 * `./src/a.ts`, and `cd /p/app` is `cd ./`.
 */
export function fromItsCopy(text: string, project: string): string {
	const path = project.replace(/\/+$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	if (!path) return text;
	// Not a part of another path: `/q/p/app`, `/p/app-old` and `/p/app.zip` stay as they are.
	return text.replace(new RegExp(`(?<![\\w./~-])${path}(?![\\w-]|\\.\\w)(/?)`, "g"), "./");
}

/** A thread's changed files named in its summary, for the links to them (docs/spec/61 §5.9). */
const PATHS_KEPT = 100;

/** It goes on, or its work was merged or discarded: what it changed, and that it was checked, isn't so any more. */
export function forgetCount(side: NonNullable<CatalogEntry["side"]>): void {
	delete side.files;
	delete side.paths;
	delete side.checked;
}

/** How the note Piopio adds to a thread's brief begins; the app hides it from the brief it shows. */
export const THREAD_NOTE = "(You're a thread of this project's coordinator";
const COORDINATOR_REPORT_CHARS = 2_000;
const SIDE_REPORT_CHARS = 400;
/** `context: "copy"` (docs/spec/24 §4): past this many tokens in the parent, a side conversation starts fresh instead. */
const COPY_MAX_TOKENS = 30_000;
/**
 * How long `task_wait` waits in a conversation on a coding agent (docs/spec/60 §5.2): an MCP client gives up on a call
 * after a while (Codex after 60 seconds unless told otherwise), and a wait it gave up on would lose the result.
 */
export const FOREIGN_WAIT_MS = 45_000;

/** On a task's row while it waits for you. */
const NEEDS_APPROVAL = "needs your approval";

/** A conversation that reads its children's reports: one of Piopio's own or a coding agent's. */
export const reader = (runtime: Runtime): BuildRuntime | CodingAgentRuntime | undefined => {
	const inner = innerOf(runtime);
	return inner instanceof BuildRuntime || inner instanceof CodingAgentRuntime ? inner : undefined;
};

/** How a child's latest turn ended, with its answer: a coding agent's runtime says it; Piopio's own answers do. */
function endOf(runtime: Runtime): { status: "done" | "error" | "stopped"; text: string } {
	const items = runtime.snapshot().items;
	const last = items[items.findLastIndex((i) => i.kind === "assistant")];
	const answer = last?.kind === "assistant" ? last.parts.filter((p) => p.type === "text").map((p) => p.text).join("") : "";
	const inner = innerOf(runtime);
	const end = inner instanceof CodingAgentRuntime ? inner.lastEnd : undefined;
	if (end) return end.status === "error" ? { status: "error", text: end.error } : { status: end.status, text: answer };
	if (last?.kind !== "assistant") return { status: "done", text: answer };
	return last.status === "aborted" ? { status: "stopped", text: answer } : last.status === "error" ? { status: "error", text: last.error ?? answer } : { status: "done", text: answer };
}

export interface ChildrenHost {
	entry(ref: ContainerRef): CatalogEntry;
	get(id: string): CatalogEntry | undefined;
	all(): Iterable<CatalogEntry>;
	create(params: Parameters<Sessions["create"]>[0]): Promise<ContainerRef>;
	runtime(ref: ContainerRef): Promise<Runtime>;
	/** Entries changed: write the catalog; `changed` tells clients about one. */
	save(): void;
	changed(entry: CatalogEntry): void;
	/** Projects' coordinators and their records (docs/spec/61). */
	coordinators(): Coordinators;
	touch(ref: ContainerRef, firstInput?: string): void;
	/** The approval mode a child gets at `place` (never wider than `mode`), and a folder's default. */
	modeAt(place: string, mode: ApprovalMode): ApprovalMode;
	defaultMode(cwd: string): ApprovalMode;
	chatSettings(): ReturnType<Settings["get"]>["chat"] | undefined;
	/** The model a task to a coding agent runs on: the one named, else `taskModel`'s; undefined when that agent has none here. */
	agentModel(agent: ExternalAgent, near?: ModelRef, named?: string): Promise<ModelRef | undefined>;
	/** The model Piopio's own agent runs on for a parent on a coding agent; undefined when no provider is connected. */
	piopioModel(): Promise<ModelRef | undefined>;
	/** Who bills for a model ("ChatGPT Plus plan", "OpenRouter credits"). */
	billingOf(model: ModelRef): Promise<string | undefined>;
	/** A custom subagent a conversation at `place` can hand work to (roadmap PAR12), by name. */
	subagentNamed(place: string, name: string): Subagent | undefined;
	/** A custom subagent's `model` as a model on this Mac, the conversation's provider first; undefined when none matches. */
	modelNamed(text: string, near?: ModelRef): Promise<ModelRef | undefined>;
	projectNamed(name: string): { id: string; path: string } | undefined;
	/** A new worktree's clones and the project's Setup (docs/spec/52 PJ5, PJ7), once; what to tell the agent when Setup didn't go well. */
	setUp(child: CatalogEntry, signal: AbortSignal): Promise<string | undefined>;
	/** Merges a task's changes, or drops them, and removes its worktree (`Sessions.finish`). */
	finish(ref: ContainerRef, action: "merge" | "discard", by: "you" | "lead"): Promise<string>;
	/** `child` goes on from a copy of `parent`'s active branch, cut before the answer that made `beforeCall` (docs/spec/24 §4). */
	copyHistory(parent: CatalogEntry, child: CatalogEntry, beforeCall?: string): Promise<void>;
	/** Its latest turn ended because its plan ran out (docs/spec/62): whether it goes on, asks or waits. Undefined otherwise. */
	afterRunningOut(id: string): Promise<boolean> | undefined;
}

export class Children {
	constructor(private readonly host: ChildrenHost) {}

	// ── Subagents (piopio-subagents, docs/spec/17 §3) ──────────────────────────

	/** A blocking `task`'s progress lines, `task_wait`'s waiters, and results nobody has collected yet, by child id. */
	private readonly taskProgress = new Map<string, (line: string) => void>();
	private readonly taskWaiters = new Map<string, ((result: TaskResult) => void)[]>();
	private readonly taskResults = new Map<string, TaskResult>();
	/** The [Task] note each uncollected result went out as, so task_wait can take it back (see withdrawNote). */
	private readonly taskNotes = new Map<string, string>();
	/** Worktrees being set up for a task that hasn't started yet, so Stop can stop that. */
	private readonly settingUp = new Map<string, AbortController>();

	/**
	 * Who does a `task` and on which model: a coding agent, a custom subagent (PAR12) or Piopio's own. `other` when it
	 * isn't the agent the parent runs on: then it only reads (docs/spec/60 HW5).
	 */
	private async whoDoes(parent: CatalogEntry, task: TaskInput): Promise<{ model?: ModelRef; label?: string; named?: Subagent; other: boolean }> {
		const here = externalAgentOf(parent.model?.provider);
		if (isExternalAgent(task.agent)) {
			const name = AGENT_NAMES[task.agent];
			const model = await this.host.agentModel(task.agent, parent.model);
			if (!model) throw new EngineError("NOT_FOUND", `${name} isn't ready on this Mac: it isn't installed, or it's signed out. Tell the user to install it or sign in (run \`${agentSignIn(task.agent)}\` in Terminal), and don't use another agent instead unless they say so.`);
			const chosen = task.model ? await this.host.agentModel(task.agent, parent.model, task.model) : model;
			if (!chosen) throw new EngineError("NOT_FOUND", `${name} has no model called “${task.model}” here. Leave \`model\` out for the one last used with it.`);
			return { model: chosen, label: name, other: task.agent !== here };
		}
		const named = task.agent && task.agent !== "piopio" ? this.host.subagentNamed(parent.projectPath ?? parent.cwd!, task.agent) : undefined;
		if (task.agent && task.agent !== "piopio" && !named) throw new EngineError("NOT_FOUND", `There's no subagent called ${task.agent} here.`);
		const foreign = isCodingAgent(parent.model?.provider);
		const chosen = task.model ? await this.host.modelNamed(task.model, parent.model) : undefined;
		if (task.model && !chosen) throw new EngineError("NOT_FOUND", `None of the user's providers has a model called “${task.model}”.`);
		// A coding agent's model is a conversation on that agent, not Piopio's: a parent on one lends no model.
		const model = chosen ?? (named?.model && (await this.host.modelNamed(named.model, parent.model))) ?? (foreign ? await this.host.piopioModel() : parent.model);
		if (foreign && !model) throw new EngineError("NOT_FOUND", "Piopio's agent has no model here: the user can connect a provider in Settings › Models.");
		const label = named?.name ?? (foreign ? "Piopio" : undefined);
		return { ...(model ? { model } : {}), ...(label ? { label } : {}), ...(named ? { named } : {}), other: foreign };
	}

	/** Who bills a `task` per use, when it goes to another agent and the parent doesn't already pay that way (60 HW10). */
	async credits(parentRef: ContainerRef, task: TaskInput): Promise<string | undefined> {
		const parent = this.host.entry(parentRef);
		// Why it can't start is `startTask`'s to say.
		const who = await this.whoDoes(parent, task).catch(() => undefined);
		if (!who?.other || !who.model || who.model.provider === parent.model?.provider) return undefined;
		const billing = await this.host.billingOf(who.model);
		return billedPerUse(billing) ? billing : undefined;
	}

	/**
	 * Starts a `task` as a child Build session (same folder, model and approval mode; read-only when it goes to another
	 * agent, or with that mode in a worktree of its own for `work: "change"`, docs/spec/60 HW5), one level deep, and returns at once. Past MAX_SUBAGENTS working for one parent it waits as queued. Its result goes back to the parent as a
	 * `[Task]` note (the side conversations' bridge, 26 §7.1), unless `task_wait` collects it.
	 */
	async startTask(parentRef: ContainerRef, task: TaskInput): Promise<{ sessionId: string; queued: boolean }> {
		const parent = this.host.entry(parentRef);
		const { model, label, named, other } = await this.whoDoes(parent, task);
		const place = parent.projectPath ?? parent.cwd!;
		const mode = this.host.modeAt(place, parent.approvalMode ?? this.host.defaultMode(place));
		const change = task.work === "change" ? await this.changeFrom(parent, task, mode, other) : undefined;
		// A child never gets more than its parent: the same profile (a Chat-lens parent has no bash) and the same tools
		// turned off (see `toolsOff` in build(), which also follows later changes to the parent).
		const ref = await this.host.create({ kind: "build", cwd: change ? place : parent.cwd!, ...(model ? { model } : {}), approvalMode: other && !change ? "read_only" : mode, title: task.description, ...(change ?? {}) });
		const child = this.host.entry(ref);
		if (change) child.taskWork = { start: change.startAt, gitDir: await gitDirOf(child.cwd!) };
		if (named) child.subagent = { name: named.name, instructions: named.instructions, ...(named.tools ? { tools: named.tools } : {}), ...(named.denied ? { denied: named.denied } : {}) };
		// Counted here, after the await and right before the child takes its place: tasks the model starts in one
		// message run in parallel, and counting before `create` let all of them past the limit.
		const working = this.childrenOf(parent.ref.id).filter((c) => c !== child && c.parent && c.parent.state === "working").length;
		child.parent = { id: parent.ref.id, callId: task.callId, state: working >= MAX_SUBAGENTS ? "queued" : "working", ...(working >= MAX_SUBAGENTS ? {} : { startedAt: new Date().toISOString() }), ...(label ? { agent: label } : {}) };
		if (parent.toolsOff?.length) child.toolsOff = [...parent.toolsOff];
		if (parent.projectPath) child.projectPath = parent.projectPath;
		const prompt = change ? `${task.prompt}\n\n(You're in a git worktree of your own, on the branch ${change.workOn.branch}, with the files as they were when this started. Make the changes here. Don't commit, push or switch branches: Piopio commits what you leave when you finish. End with what you changed and how you checked it.)` : task.prompt;
		if (child.parent.state === "queued") child.sideBrief = prompt;
		this.host.save();
		this.host.changed(child);
		if (child.parent.state === "working") await this.beginTask(child, prompt);
		return { sessionId: ref.id, queued: child.parent.state === "queued" };
	}

	/** Where a task that changes files starts (HW5, HW6): a branch of its own, from the parent's folder as it is now. */
	private async changeFrom(parent: CatalogEntry, task: TaskInput, mode: ApprovalMode, other: boolean): Promise<{ workOn: Extract<WorkOn, { kind: "worktree" }>; startAt: string }> {
		if (!other) throw new EngineError("INVALID", "Only another agent takes `work: \"change\"`: make these changes here yourself.");
		if (mode === "read_only") throw new EngineError("INVALID", "This conversation is in Read only, so what it hands over can't change files either. Tell the user to choose another mode first.");
		if (parent.planMode) throw new EngineError("INVALID", "This conversation is planning, so nothing changes files yet: propose the plan first.");
		const here = await gitStatus(parent.cwd!);
		if (!here.repo) throw new EngineError("INVALID", "This folder isn't a git repository, so another agent can't change files in a copy of its own. It can still review or research (`work: \"read\"`).");
		const slug = task.description.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "work";
		const startAt = await workInProgress(parent.cwd!);
		return { workOn: { kind: "worktree", branch: `task/${slug}-${randomUUID().slice(0, 4)}`, base: here.branch ?? "HEAD" }, startAt };
	}

	/** A task's first message. In a worktree just made its Setup runs first, which can take minutes: this doesn't wait for it. */
	private async beginTask(child: CatalogEntry, prompt: string): Promise<void> {
		if (!child.taskWork || !child.setupPending) return this.childSubmit(child, prompt);
		const stop = new AbortController();
		this.settingUp.set(child.ref.id, stop);
		child.parent!.line = "Setting up its worktree";
		child.sideBrief = prompt;
		this.host.save();
		this.host.changed(child);
		void (async () => {
			try {
				const note = await this.host.setUp(child, stop.signal);
				this.settingUp.delete(child.ref.id);
				delete child.sideBrief;
				if (stop.signal.aborted) await this.settle(child, { text: "", sessionId: child.ref.id, costUsd: 0, status: "stopped" });
				else await this.childSubmit(child, note ? `${prompt}\n\n${note}` : prompt);
			} catch (error) {
				this.settingUp.delete(child.ref.id);
				await this.settle(child, { text: (error as Error).message, sessionId: child.ref.id, costUsd: 0, status: "error" });
			}
		})().catch(() => undefined);
	}

	/**
	 * `task_send` (docs/spec/60 §5.1): another round with the same one, which keeps its context and its branch. Past
	 * MAX_SUBAGENTS it waits its turn, as a new one does.
	 */
	async sendTask(parentRef: ContainerRef, id: string, message: string): Promise<string> {
		const parent = this.host.entry(parentRef);
		const child = this.ownTask(parent, id);
		if (!message.trim()) throw new EngineError("INVALID", "Say what it should do.");
		await this.settling.get(id)?.catch(() => undefined);
		if (child.worktree?.finished) throw new EngineError("INVALID", `${id}'s changes were already ${child.worktree.finished}, and its worktree is gone. Start a new task.`);
		if (this.settingUp.has(id)) throw new EngineError("BUSY", `${id} hasn't started yet: its worktree is being set up. Send it when it has reported.`);
		if (this.addToQueuedBrief(child.ref, message)) return `Added to ${id}'s brief; it starts when there's room.`;
		// Its last answer is an earlier round's now: task_wait waits for the new one. A report on its way still arrives.
		this.taskResults.delete(id);
		this.taskNotes.delete(id);
		// A stop cut it while its worktree was being set up: it never got its brief.
		const text = [child.sideBrief, message.trim()].filter(Boolean).join("\n\n");
		delete child.sideBrief;
		if (child.parent!.state !== "working") {
			if (this.childrenOf(parent.ref.id).filter((c) => c.parent?.state === "working").length >= MAX_SUBAGENTS) {
				child.sideBrief = text;
				this.setChildState(child, "queued");
				return `${id} is queued (3 are running). Its answer comes back as a [Task] message.`;
			}
			this.setChildState(child, "working");
		}
		try {
			await this.beginTask(child, text);
		} catch (error) {
			this.setChildState(child, "failed");
			throw error;
		}
		return `Sent to ${id}. Its answer comes back as a [Task] message; task_wait waits for it.`;
	}

	/** `task_merge` (HW7): the lead merges on the user's word. */
	async mergeTask(parentRef: ContainerRef, id: string): Promise<string> {
		const parent = this.host.entry(parentRef);
		const child = this.ownTask(parent, id);
		if (!child.taskWork) throw new EngineError("INVALID", `${id} only read: there's nothing to merge.`);
		const place = parent.projectPath ?? parent.cwd!;
		if (this.host.modeAt(place, parent.approvalMode ?? this.host.defaultMode(place)) === "read_only") throw new EngineError("INVALID", "This conversation is in Read only: the user can click Merge on its row, or choose another mode.");
		return this.host.finish(child.ref, "merge", "lead");
	}

	/** Brings a task's changes into its parent's folder (HW7), committing first what's in its worktree. */
	async land(child: CatalogEntry): Promise<Landed> {
		const work = child.taskWork!;
		const { tip } = await commitTaskWork(child.cwd!, work, child.title);
		const folder = this.host.get(child.parent?.id ?? "")?.cwd ?? child.projectPath!;
		return oneAtATime(gitKey(child.projectPath!), () => landTaskWork(folder, work, tip, child.title));
	}

	/** Whether a task's worktree can't be merged or dropped now: it's working, or being set up. */
	taskBusy(child: CatalogEntry): boolean {
		return child.parent?.state === "working" || this.settingUp.has(child.ref.id);
	}

	/** You clicked Merge or Discard on its row: the lead reads it with its next message. */
	async finishedByYou(child: CatalogEntry, said: string): Promise<void> {
		const parent = this.host.get(child.parent?.id ?? "");
		if (!parent) return;
		await reader(await this.host.runtime(parent.ref))?.sideNote(`[Task] The user chose this for “${child.title}” (${child.ref.id}): ${said}`, `${child.worktree?.finished === "merged" ? "Merged" : "Discarded"} ${child.title}`);
	}

	/** After a turn of a task that changes files: its work committed on its branch, and what the lead is told about it. */
	private async taskChanges(child: CatalogEntry): Promise<string | undefined> {
		if (!child.taskWork || !child.worktree || child.worktree.finished) return undefined;
		try {
			const { tip, files } = await commitTaskWork(child.cwd!, child.taskWork, child.title);
			child.parent!.files = files.length;
			if (!files.length) return "It changed no files.";
			const some = files.slice(0, 20).join(", ");
			return `It changed ${files.length === 1 ? "1 file" : `${files.length} files`} on its branch ${child.worktree.branch}, not in this folder: ${some}${files.length > 20 ? ` and ${files.length - 20} more` : ""}. Read them with \`git diff ${child.taskWork.start.slice(0, 12)} ${tip.slice(0, 12)}\`. For another round use task_send. They come in only on the user's word: Merge on its row, or task_merge.`;
		} catch (error) {
			return `Its changes couldn't be committed on ${child.worktree.branch}: ${(error as Error).message}`;
		}
	}

	/** One of `parent`'s subagents, or an error for the model. */
	private ownTask(parent: CatalogEntry, id: string): CatalogEntry {
		const child = this.host.get(id);
		if (!child || child.parent?.id !== parent.ref.id) throw new EngineError("NOT_FOUND", `${id} isn't one of this conversation's subagents.`);
		return child;
	}

	/**
	 * `task_wait`: their results, as each finishes. A waited-for result doesn't also come back as a note. One that's
	 * given up on (Stop, or past `limitMs`: "working") does, when it ends.
	 */
	async waitTasks(parentRef: ContainerRef, ids: readonly string[], signal?: AbortSignal, limitMs?: number): Promise<TaskResult[]> {
		const parent = this.host.entry(parentRef);
		const children = ids.map((id) => this.ownTask(parent, id));
		return Promise.all(
			children.map(async (child) => {
				const id = child.ref.id;
				const kept = this.taskResults.get(id);
				if (kept) {
					this.taskResults.delete(id);
					await this.withdrawNote(parent, id);
					return kept;
				}
				if (child.parent!.state !== "working" && child.parent!.state !== "queued") return this.taskResultOf(child, await this.host.runtime(child.ref));
				return new Promise<TaskResult>((resolve, reject) => {
					let limit: ReturnType<typeof setTimeout> | undefined;
					const done = (r: TaskResult) => {
						clearTimeout(limit);
						signal?.removeEventListener("abort", stopped);
						resolve(r);
					};
					const giveUp = () => {
						clearTimeout(limit);
						const others = (this.taskWaiters.get(id) ?? []).filter((w) => w !== done);
						if (others.length) this.taskWaiters.set(id, others);
						else this.taskWaiters.delete(id);
					};
					const stopped = () => {
						giveUp();
						reject(new Error("Stopped waiting."));
					};
					this.taskWaiters.set(id, [...(this.taskWaiters.get(id) ?? []), done]);
					signal?.addEventListener("abort", stopped, { once: true });
					if (limitMs !== undefined) {
						limit = setTimeout(() => {
							giveUp();
							signal?.removeEventListener("abort", stopped);
							resolve({ text: child.parent?.alert === NEEDS_APPROVAL ? "It's waiting for the user's approval of something it wants to do: tell them, it's on its row." : "", sessionId: id, costUsd: 0, status: "working" });
						}, limitMs);
					}
				});
			}),
		);
	}

	/**
	 * task_wait collected a result whose [Task] note already went out (the subagent finished while the parent's turn
	 * ran, before it called task_wait): the note leaves the parent's pending notes, or its queue, so it doesn't wake
	 * the parent for a turn about what it already read. A note the model already has stays.
	 */
	private async withdrawNote(parent: CatalogEntry, childId: string): Promise<void> {
		const note = this.taskNotes.get(childId);
		this.taskNotes.delete(childId);
		if (!note) return;
		if (parent.sidePending?.includes(note)) {
			parent.sidePending = parent.sidePending.filter((n) => n !== note);
			this.host.save();
			return;
		}
		if ((await reader(await this.host.runtime(parent.ref))?.withdrawQueued(note)) === "message") {
			// That wake won't happen: it doesn't count toward WAKE_LIMIT.
			parent.sideWoke = Math.max(0, (parent.sideWoke ?? 0) - 1);
			this.host.save();
		}
	}

	/** `task_stop`: a queued one won't start; a working one's turn stops. */
	async stopTask(parentRef: ContainerRef, id: string): Promise<string> {
		const child = this.ownTask(this.host.entry(parentRef), id);
		if (child.parent!.state === "queued") {
			delete child.sideBrief;
			this.setChildState(child, "stopped");
			return `${id} won't start.`;
		}
		const setup = this.settingUp.get(id);
		if (setup) setup.abort();
		else await (await this.host.runtime(child.ref)).abort();
		return `Stopped ${id}.`;
	}

	private taskResultOf(child: CatalogEntry, runtime: Runtime): TaskResult {
		const { status, text } = endOf(runtime);
		// Said, so the lead doesn't wait again for a report that isn't coming, or take silence for "no problems".
		const said = text.trim() || status !== "done" ? text : "(It ended without an answer.)";
		return { text: said, sessionId: child.ref.id, costUsd: runtime.snapshot().state.usage.costUsd, status };
	}

	/** A subagent's turn ended: its result to whoever waits for it, else a [Task] note; the next queued one starts. */
	private async taskSettled(child: CatalogEntry, runtime: Runtime): Promise<void> {
		await this.settle(child, this.taskResultOf(child, runtime));
	}

	/** Reports being made (a change's commit takes a moment), so another round starts after them. */
	private readonly settling = new Map<string, Promise<void>>();

	private settle(child: CatalogEntry, result: TaskResult): Promise<void> {
		const run = this.report(child, result).finally(() => {
			if (this.settling.get(child.ref.id) === run) this.settling.delete(child.ref.id);
		});
		this.settling.set(child.ref.id, run);
		return run;
	}

	private async report(child: CatalogEntry, result: TaskResult): Promise<void> {
		// Before it's said to be done: Merge and Discard wait for that.
		const changes = await this.taskChanges(child);
		if (changes) result = { ...result, changes };
		if (child.parent && result.costUsd) child.parent.costUsd = result.costUsd;
		this.setChildState(child, result.status === "error" ? "failed" : result.status === "stopped" ? "stopped" : "done");
		const waiters = this.taskWaiters.get(child.ref.id);
		if (waiters?.length) {
			this.taskWaiters.delete(child.ref.id);
			for (const w of waiters) w(result);
		} else {
			this.taskResults.set(child.ref.id, result);
			const word = result.status === "done" ? "finished" : result.status === "error" ? "failed" : "was stopped";
			const text = result.text.length > 8000 ? `${result.text.slice(0, 8000).trimEnd()}… (read the rest with read_conversation ${child.ref.id})` : result.text;
			const note = `[Task] “${child.title}” (${child.ref.id}) ${word}.${result.costUsd ? ` It cost $${result.costUsd.toFixed(2)}.` : ""}${text.trim() ? `\n\n${text.trim().split("\n").map((l) => `> ${l}`).join("\n")}` : ""}${changes ? `\n\n${changes}` : ""}`;
			this.taskNotes.set(child.ref.id, note);
			await this.reportToParent(child, note, `Result from ${child.title} · ${result.status === "error" ? "failed" : result.status}`);
		}
		await this.startNext(child.parent!.id);
	}

	/**
	 * A `task` that waits (`wait: true`): runs it to completion, as a task conversation (Piopio's agent, a custom
	 * subagent, Claude Code or Codex), with its progress on the card.
	 */
	async runTask(
		parent: CatalogEntry,
		task: TaskInput,
		signal: AbortSignal | undefined,
		onStart: (sessionId: string) => void,
		onProgress: (line: string) => void,
	): Promise<TaskResult> {
		let started: { sessionId: string; queued: boolean };
		try {
			started = await this.startTask(parent.ref, task);
		} catch (error) {
			if (!isExternalAgent(task.agent)) throw error;
			return { text: (error as Error).message, sessionId: "", costUsd: 0, status: "error" };
		}
		const { sessionId, queued } = started;
		onStart(sessionId);
		if (queued) onProgress("Waiting for another subagent to finish…");
		this.taskProgress.set(sessionId, onProgress);
		const stop = () => void this.stopTask(parent.ref, sessionId).catch(() => undefined);
		signal?.addEventListener("abort", stop, { once: true });
		try {
			const [result] = await this.waitTasks(parent.ref, [sessionId]);
			return result!;
		} finally {
			this.taskProgress.delete(sessionId);
			signal?.removeEventListener("abort", stop);
		}
	}

	// ── Side conversations (docs/spec/24) ─────────────────────────────────

	/** A conversation's side conversations, oldest first. */
	sidesOf(parentId: string): CatalogEntry[] {
		return [...this.host.all()].filter((e) => e.side?.parent.id === parentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}

	private sideLine(e: CatalogEntry): SideLine {
		// A branch you merged or discarded is where a coordinator's thread stands (its panel says it so too).
		const state = e.worktree?.finished && this.isThread(e) ? `${e.side!.state.replace("_", " ")}, ${e.worktree.finished}` : e.side!.state.replace("_", " ");
		return { id: e.ref.id, title: e.title, state, ...(e.worktree?.branch ? { branch: e.worktree.branch } : {}), ...(e.side!.line ? { line: e.side!.line } : {}) };
	}

	/**
	 * A side conversation of `parentRef`: an ordinary conversation of the same kind in the same project, with the
	 * parent's model and permissions (never wider), in a worktree of its own when it will change files in a git project
	 * (SC5, SC6). The brief is its first message; past SIDE_MAX running, it waits as queued.
	 */
	async startSide(
		parentRef: ContainerRef,
		input: { title?: string; brief: string; workOn?: "worktree" | "here"; project?: string; context?: "fresh" | "copy" },
		how: NonNullable<CatalogEntry["side"]>["how"],
		from?: string,
		// A hand-off (SD4): the copy stops before the call that made it, and its worktree starts at the parent's work in progress.
		// `request`: in a coordinator, the one this thread works on.
		handoff: { before?: string; startAt?: string; request?: string } = {},
	): Promise<CatalogEntry> {
		const parent = this.host.entry(parentRef);
		// Build sessions only (2026-12-12): chats have none.
		if (parent.ref.kind !== "build" || parent.parent || parent.helper) throw new EngineError("INVALID", "Only your own Build sessions start side conversations.");
		const brief = input.brief.trim();
		if (!brief) throw new EngineError("INVALID", "Say what the side conversation should do.");
		const first = brief.split("\n")[0]!.replace(/\s+/g, " ");
		const title = (input.title?.trim() || (first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first)).slice(0, 80);
		// In another of your projects when it's plainly about it (SCQ5, 26 CL11): that project's folder and permissions.
		const elsewhere = input.project?.trim() ? this.host.projectNamed(input.project.trim()) : undefined;
		if (input.project?.trim() && !elsewhere) throw new EngineError("NOT_FOUND", `No project called “${input.project.trim()}”.`);
		const folder = elsewhere ? elsewhere.path : (parent.projectPath ?? parent.cwd!);
		const mode = elsewhere ? this.host.modeAt(elsewhere.path, this.host.defaultMode(elsewhere.path)) : this.host.modeAt(folder, parent.approvalMode ?? this.host.defaultMode(folder));
		let workOn: WorkOn | undefined;
		const slug = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "side";
		const branch = `side/${slug}-${randomUUID().slice(0, 4)}`;
		// Its branch merges where the parent's would: the parent's base, though it starts at the parent's work in progress.
		if (handoff.startAt && parent.worktree) workOn = { kind: "worktree", branch, base: parent.worktree.base };
		else if (input.workOn !== "here" && mode !== "read_only" && (await gitStatus(folder)).repo) workOn = { kind: "worktree", branch };
		const running = this.sidesOf(parent.ref.id).filter((s) => s.side!.state === "working").length;
		const ref = await this.host.create({ kind: "build", cwd: folder, ...(parent.model ? { model: parent.model } : {}), ...(parent.thinking ? { thinking: parent.thinking } : {}), ...(mode ? { approvalMode: mode } : {}), ...(parent.profile && !elsewhere ? { profile: parent.profile } : {}), title, ...(workOn ? { workOn } : {}), ...(handoff.startAt && workOn ? { startAt: handoff.startAt } : {}) });
		const child = this.host.entry(ref);
		child.side = { parent: { id: parent.ref.id, title: parent.title }, how, state: running >= SIDE_MAX ? "queued" : "working", ...(from ? { from } : {}) };
		child.sideBy = "parent";
		if (parent.toolsOff?.length && !elsewhere) child.toolsOff = [...parent.toolsOff];
		// A copy of this conversation first, then the brief (§4): always for a hand-off, which goes on with the work; for
		// side_start's copy only while the conversation is short, so a long one doesn't fill the new one's context.
		const tokens = input.context === "copy" && how !== "handoff" ? (await this.host.runtime(parent.ref)).snapshot().state.context?.tokens : undefined;
		const copied = input.context === "copy" && !elsewhere && (how === "handoff" || (tokens ?? 0) <= COPY_MAX_TOKENS);
		if (copied) await this.host.copyHistory(parent, child, handoff.before);
		const opening = copied
			? `${brief}\n\n(This is a side conversation that goes on from a copy of “${parent.title}” (${parent.ref.id}): what's above is that conversation so far. It works on its own from here and reports back there.)`
			: parent.coordinator
				? `${child.worktree ? fromItsCopy(brief, folder) : brief}\n\n${THREAD_NOTE}, “${parent.title}” (${parent.ref.id}), which reads your answer. End it with what you did, how you checked it, and what's left to decide, a line or two each.${child.worktree ? ` You work in a copy of the project, ${child.cwd}, already on your branch, ${child.worktree.branch}: use relative paths, run commands there without \`cd\`, and don't create or switch branches. Don't commit or merge: Piopio commits what you leave on that branch each time your turn ends. Run the project's checks there when your change needs them.${process.platform === "darwin" ? " Change files with your edit tool; this Mac's commands are the BSD ones, so it's \`sed -i ''\`, not \`sed -i\`." : ""} The project's main folder, ${folder}, is the user's: don't change anything there, whatever the task says.` : ""} Read that conversation with read_conversation only if you need its background.)`
				: `${brief}\n\n(This is a side conversation started from “${parent.title}” (${parent.ref.id}). It works on its own; read that conversation with read_conversation only if you need its background.)`;
		if (child.side.state === "queued") child.sideBrief = opening;
		// A thread you started yourself (a proposal's Start, /side) is a request of yours too, so its next steps can be (§5.3).
		if (parent.coordinator) {
			const coordinators = this.host.coordinators();
			coordinators.link(parent, handoff.request ?? coordinators.addRequest(parent, title, title).id, child.ref.id);
		}
		this.host.save();
		this.host.changed(child);
		if (child.side.state === "working") await this.childSubmit(child, opening);
		return child;
	}

	/**
	 * A hand-off (docs/spec/24 SD4): the user wrote about something else while this conversation worked, so the work in
	 * progress moves to a side conversation that goes on from a copy of this one, and this one answers them. In a
	 * worktree, what's uncommitted is committed first and the side conversation's worktree starts there; in the project
	 * folder it works in the same folder, where the unfinished edits are.
	 */
	async handOff(parentRef: ContainerRef, callId: string, input: { title: string; remaining: string }, steered: boolean): Promise<{ text: string; endTurn: boolean }> {
		const parent = this.host.entry(parentRef);
		const inner = innerOf(await this.host.runtime(parentRef));
		const queued = inner instanceof BuildRuntime ? inner.queuedWords() : [];
		if (!steered && !queued.length) throw new EngineError("INVALID", "Hand off only for a message the user sent while you work, and there's none: carry on.");
		const title = input.title.trim();
		const remaining = input.remaining.trim();
		if (!title || !remaining) throw new EngineError("INVALID", "Give the work in progress a title and say what's left of it.");
		let startAt: string | undefined;
		if (parent.worktree && !parent.worktree.finished && parent.cwd) {
			if ((await runGit(parent.cwd, ["status", "--porcelain"])).trim()) {
				// Piopio makes this commit, not you: with no git identity set (git won't guess one on Linux), it signs as Piopio.
				await runGit(parent.cwd, ["add", "-A"]);
				await runGit(parent.cwd, [...(await identity(parent.cwd)), "commit", "-q", "-m", `Work in progress on “${title}”, handed off to a side conversation`]);
			}
			startAt = (await runGit(parent.cwd, ["rev-parse", "HEAD"])).trim();
		}
		// Its background commands stay with it (05 §9 TM4): say which, so the side conversation neither waits on output it
		// can't read nor starts a second dev server on a port that's taken.
		const running = inner instanceof BuildRuntime ? inner.runningProcesses() : [];
		const theirs = running.length
			? `\n\nStill running in “${parent.title}”, and staying there (you can't read or stop them; start your own if you need one):\n${running.map((p) => `- ${p.description ? `${p.description}: ` : ""}\`${p.command}\`${p.urls.length ? ` at ${p.urls.join(", ")}` : ""}`).join("\n")}`
			: "";
		const brief = `Carry on with “${title}”. It was handed off to you from “${parent.title}” when the user brought up something else there; that conversation answers it, so leave it alone here.\n\nWhat's left:\n${remaining}${theirs}`;
		const child = await this.startSide(parentRef, { title, brief, workOn: startAt ? "worktree" : "here", context: "copy" }, "handoff", callId, { before: callId, ...(startAt ? { startAt } : {}) });
		const where = child.worktree ? ` on ${child.worktree.branch}${startAt ? `, from the work in progress committed at ${startAt.slice(0, 7)}` : ""}` : " in this folder";
		const next = queued.length ? "End your turn now with one short line; the user's message comes to you next." : "Now answer the user's latest message.";
		return { text: `Handed off to ${child.ref.id} “${child.title}”${where}. It goes on from a copy of this conversation and reports back here. ${next}`, endTurn: queued.length > 0 };
	}

	// ── Children: side conversations and subagents share one bridge (docs/spec/26 §7.1) ──

	/** A side conversation's or a subagent's parent. */
	private parentIdOf(e: CatalogEntry): string | undefined {
		return e.side?.parent.id ?? e.parent?.id;
	}

	/** A conversation's side conversations and subagents. */
	private childrenOf(parentId: string): CatalogEntry[] {
		return [...this.host.all()].filter((e) => this.parentIdOf(e) === parentId);
	}

	private async childSubmit(child: CatalogEntry, text: string): Promise<void> {
		const runtime = await this.host.runtime(child.ref);
		this.watchChild(child, runtime);
		await runtime.submit(text, { whenBusy: "followUp" });
		this.host.touch(child.ref, text);
	}

	private readonly childWatched = new WeakSet<Runtime>();

	/** Follows a child's turns: its live line, its state, and its report to the parent when a turn ends or it needs you. */
	watchChild(child: CatalogEntry, runtime: Runtime): void {
		if (this.childWatched.has(runtime)) return;
		this.childWatched.add(runtime);
		let started = runtime.snapshot().state.status === "running";
		let lineAt = 0;
		let lineTimer: ReturnType<typeof setTimeout> | undefined;
		// At most one line a second; the latest one always lands (a quick read then a long command shows the command).
		const showLine = (link: { line?: string }, line: string) => {
			clearTimeout(lineTimer);
			const wait = 1000 - (Date.now() - lineAt);
			const apply = () => {
				lineAt = Date.now();
				if ((child.side ?? child.parent)?.state !== "working") return;
				link.line = line;
				if (child.parent) delete child.parent.alert;
				this.host.changed(child);
			};
			if (wait <= 0) apply();
			else lineTimer = setTimeout(apply, wait);
		};
		runtime.onEvents((events) => {
			for (const e of events) {
				const link = child.side ?? child.parent;
				if (!link) return;
				if ((e.type === "item.added" || e.type === "item.updated") && e.item.kind === "tool" && e.item.status === "running") {
					const line = progressLine(e.item.tool, e.item.args);
					this.taskProgress.get(child.ref.id)?.(line);
					showLine(link, line);
				}
				if (e.type === "state" && e.state.status === "waiting_approval") this.taskProgress.get(child.ref.id)?.("Waiting for your approval in the subagent…");
				if (e.type !== "state") continue;
				// Its row says it waits for you, in place of what it was doing, until you answer (docs/spec/60 HW8).
				if (child.parent && child.parent.state === "working" && e.state.status === "waiting_approval" && child.parent.alert !== NEEDS_APPROVAL) {
					clearTimeout(lineTimer);
					child.parent.alert = NEEDS_APPROVAL;
					this.host.changed(child);
				} else if (child.parent?.alert === NEEDS_APPROVAL && e.state.status === "running") {
					delete child.parent.alert;
					this.host.changed(child);
				}
				// A thread you answered works again, and what it needed isn't news any more (docs/spec/61 §5.4).
				if (e.state.status === "running" && started && child.side?.state === "needs_you" && this.isThread(child)) {
					this.setChildState(child, "working");
					void this.withdrawNote(this.host.get(child.side.parent.id)!, child.ref.id).catch(() => undefined);
				}
				if (e.state.status === "running" && !started) {
					started = true;
					// You answered about its plan (`sideRanOut`): that isn't news any more either.
					if (child.side?.state === "needs_you" && this.isThread(child)) void this.withdrawNote(this.host.get(child.side.parent.id)!, child.ref.id).catch(() => undefined);
					this.setChildState(child, "working");
				} else if (e.state.status === "waiting_approval" && child.side && child.side.state !== "needs_you") {
					this.setChildState(child, "needs_you");
					let what = "it's waiting for an approval there";
					if (this.isThread(child)) {
						const prompt = runtime.snapshot().state.prompts?.[0];
						// An approval is yours alone, and Threads shows it: a turn of the coordinator's could only say so again
						// (2026-12-28). Its state in the record says it, whenever it next has a turn.
						if (prompt?.kind === "approval") continue;
						const about = prompt?.title.replace(/\s+/g, " ").trim().slice(0, 300);
						const asks = !prompt ? what : prompt.kind === "plan" ? "it proposed a plan there and waits for their yes" : "it asked them a question there";
						what = `${asks}${about ? `: “${about}”` : ""}`;
					}
					const note = `[Side] “${child.title}” (${child.ref.id}) needs the user: ${what}.`;
					if (this.isThread(child)) this.taskNotes.set(child.ref.id, note);
					void this.reportToParent(child, note, `Message from ${child.title} · needs you`).catch(() => undefined);
				} else if (e.state.status === "idle" && started) {
					// Another message waits for this turn's end (task_send while it worked): it isn't done, and that answer isn't the last.
					const now = runtime.snapshot().state;
					if (child.parent && (now.queue?.length || now.status !== "idle")) continue;
					started = false;
					// Its plan ran out: that isn't its end when it goes on with another model, asks or waits (docs/spec/62).
					const goesOn = child.side && this.host.afterRunningOut(child.ref.id);
					if (goesOn) {
						void goesOn.then((yes) => (yes ? this.sideRanOut(child) : this.sideSettled(child, runtime))).catch(() => undefined);
						continue;
					}
					void (child.side ? this.sideSettled(child, runtime) : this.taskSettled(child, runtime)).catch(() => undefined);
				}
			}
		});
	}

	private setChildState(child: CatalogEntry, state: NonNullable<CatalogEntry["side"]>["state"]): void {
		if (child.side) {
			child.side.state = state;
			if (state !== "working") delete child.side.line;
			if (state === "working" || state === "queued") forgetCount(child.side);
		} else if (child.parent && state !== "needs_you") {
			child.parent.state = state;
			// When its turn started and ended, for its row (docs/spec/37 SB2).
			if (state === "working") {
				child.parent.startedAt = new Date().toISOString();
				delete child.parent.endedAt;
			} else if (state !== "queued") child.parent.endedAt = new Date().toISOString();
			if (state !== "working") delete child.parent.line;
			delete child.parent.alert;
		} else return;
		this.host.save();
		this.host.changed(child);
	}

	/**
	 * A side conversation whose plan ran out (docs/spec/62) and isn't over: it needs you when it asks (before credits, or
	 * after a call that may have happened), and works while it waits for the plan. One that went on says so itself.
	 */
	async sideRanOut(child: CatalogEntry): Promise<void> {
		const cut = child.interrupted;
		if (!child.side || cut?.reason !== "limit") return;
		if (cut.next || cut.outside) {
			this.setChildState(child, "needs_you");
			const note = `[Side] “${child.title}” (${child.ref.id}) needs the user: ${cut.out ?? "its model"} ran out, and it asks before going on${cut.next ? ` with ${cut.next}` : ""}.`;
			if (this.isThread(child)) this.taskNotes.set(child.ref.id, note);
			return this.reportToParent(child, note, `Message from ${child.title} · needs you`);
		}
		const asked = child.side.state === "needs_you";
		this.setChildState(child, "working");
		child.side.line = `Waiting for ${cut.out ?? "its plan"}`;
		this.host.save();
		this.host.changed(child);
		const parent = this.host.get(child.side.parent.id);
		if (asked && parent?.coordinator) await this.withdrawNote(parent, child.ref.id);
	}

	/** You said no to going on, or stopped the wait: its turn ended where its plan ran out. */
	async sideGaveUp(child: CatalogEntry): Promise<void> {
		if (child.side) await this.sideSettled(child, await this.host.runtime(child.ref));
	}

	/** A side conversation's turn ended: its state, a note to its parent, and the next queued sibling starts. */
	private async sideSettled(child: CatalogEntry, runtime: Runtime): Promise<void> {
		const snap = runtime.snapshot();
		const end = endOf(runtime);
		const answer = end.text.trim();
		const state = end.status === "error" ? "failed" : end.status;
		const parentId = child.side!.parent.id;
		const max = this.isThread(child) ? COORDINATOR_REPORT_CHARS : SIDE_REPORT_CHARS;
		const uncommitted = this.isThread(child) ? await this.commitThread(child) : undefined;
		if (this.isThread(child)) await this.countFiles(child);
		// What it has cost so far, for its coordinator's cost line (docs/spec/61 §6).
		if (snap.state.usage?.costUsd) child.side!.costUsd = snap.state.usage.costUsd;
		this.setChildState(child, state);
		// Stopped while it waited for you: that note has nothing to ask any more.
		const parent = this.host.get(parentId);
		if (parent?.coordinator) await this.withdrawNote(parent, child.ref.id);
		const word = state === "done" ? "finished" : state === "failed" ? "failed" : "was stopped";
		const cut = answer.length > max ? `${answer.slice(0, max).trimEnd()}…` : answer;
		const branch = child.worktree && !child.worktree.finished ? ` Its work is on ${child.worktree.branch}, not in this checkout until the user merges it.${uncommitted ? ` ${uncommitted}` : ""}` : "";
		const cost = snap.state.usage?.costUsd ? ` It cost $${snap.state.usage.costUsd.toFixed(2)}.` : "";
		await this.reportToParent(child, `[Side] “${child.title}” (${child.ref.id}) ${word}.${branch}${cost}${cut ? `\n\n${cut.split("\n").map((l) => `> ${l}`).join("\n")}` : ""}`, `Message from ${child.title} · ${state}`);
		await this.startNext(parentId);
	}

	/**
	 * Starts `parentId`'s queued side conversations and subagents while it has room (SIDE_MAX and MAX_SUBAGENTS
	 * working), oldest first, each with the brief it was queued with.
	 */
	private async startNext(parentId: string): Promise<void> {
		const kids = () => this.childrenOf(parentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		for (;;) {
			const sides = kids().filter((c) => c.side);
			const tasks = kids().filter((c) => c.parent);
			const next =
				(sides.filter((c) => c.side!.state === "working").length < SIDE_MAX ? sides.find((c) => c.side!.state === "queued") : undefined) ??
				(tasks.filter((c) => c.parent!.state === "working").length < MAX_SUBAGENTS ? tasks.find((c) => c.parent!.state === "queued") : undefined);
			if (!next) return;
			const brief = next.sideBrief ?? next.title;
			delete next.sideBrief;
			this.setChildState(next, "working");
			await (next.parent ? this.beginTask(next, brief) : this.childSubmit(next, brief)).catch(() => undefined);
		}
	}

	/**
	 * After a restart (docs/spec/58 §14): children that were still queued when the engine stopped start as their parents
	 * have room, once the cut ones went on (they count as working). Those whose parent is gone stay stopped.
	 */
	async startQueued(): Promise<void> {
		const parents = new Set<string>();
		for (const e of this.host.all()) {
			if (e.side?.state !== "queued" && e.parent?.state !== "queued") continue;
			const parentId = this.parentIdOf(e)!;
			if (this.host.get(parentId)) parents.add(parentId);
			else this.setChildState(e, "stopped");
		}
		for (const id of parents) await this.startNext(id);
		// Reports a coordinator's window held when the engine stopped go now (docs/spec/61 §5.4).
		for (const e of [...this.host.all()]) if (e.coordinator && e.sidePending?.length) await this.sendReports(e.ref.id).catch(() => undefined);
	}

	/**
	 * A child's report to its parent (docs/spec/24 SC7, 17 §3). It wakes the parent (a follow-up message) unless you
	 * drove that turn yourself, the parent has been woken WAKE_LIMIT times in a row without you, waking is off for side
	 * conversations, or another child of the parent is still working (then it waits for it, so a burst costs one turn).
	 * A report that doesn't wake is shown and read on the parent's next turn.
	 */
	private async reportToParent(child: CatalogEntry, text: string, summary: string): Promise<void> {
		const parent = this.host.get(this.parentIdOf(child) ?? "");
		if (!parent) return;
		if (parent.coordinator) return this.reportToCoordinator(parent, child, text, summary);
		const quiet = child.sideBy === "you" || (parent.sideWoke ?? 0) >= WAKE_LIMIT || (!!child.side && this.host.chatSettings()?.sideWake === false);
		if (quiet) {
			await reader(await this.host.runtime(parent.ref))?.sideNote(text, summary);
			return;
		}
		parent.sidePending = [...(parent.sidePending ?? []), text];
		this.host.save();
		if (this.childrenOf(parent.ref.id).some((c) => c !== child && (c.side?.state === "working" || c.parent?.state === "working"))) return;
		const notes = parent.sidePending;
		parent.sidePending = [];
		parent.sideWoke = (parent.sideWoke ?? 0) + 1;
		this.host.save();
		const runtime = await this.host.runtime(parent.ref);
		await runtime.submit(notes.join("\n\n"), { whenBusy: "followUp" });
		this.host.touch(parent.ref);
	}

	/** How long a coordinator's reports wait for others (tests shorten it). */
	reportWindowMs = REPORT_WINDOW_MS;
	private readonly windows = new Map<string, ReturnType<typeof setTimeout>>();

	/** A conversation a coordinator follows (docs/spec/61). */
	isThread(entry: CatalogEntry): boolean {
		return !!entry.side && !!this.host.get(entry.side.parent.id)?.coordinator;
	}

	/**
	 * A thread's report (docs/spec/61 §5.4): it waits for others a moment from the first one, never for the threads still
	 * working. It doesn't wake the coordinator when you drove that turn, or after COORDINATOR_WAKE_LIMIT turns in a row
	 * without a word from you: then it says once that it paused, and your next message takes the reports in.
	 */
	private async reportToCoordinator(parent: CatalogEntry, child: CatalogEntry, text: string, summary: string): Promise<void> {
		const paused = (parent.sideWoke ?? 0) >= COORDINATOR_WAKE_LIMIT;
		if (child.sideBy === "you" || paused) {
			const runtime = reader(await this.host.runtime(parent.ref));
			if (paused && !parent.coordinator?.paused && parent.coordinator) {
				parent.coordinator.paused = true;
				this.host.save();
				await runtime?.sideNote(`[Side] Paused: ${COORDINATOR_WAKE_LIMIT} turns went by on reports alone. Reports wait here until the user writes.`, `Paused after ${COORDINATOR_WAKE_LIMIT} turns without you. Write to go on.`);
			}
			await runtime?.sideNote(text, summary);
			return;
		}
		parent.sidePending = [...(parent.sidePending ?? []), text];
		this.host.save();
		if (this.windows.has(parent.ref.id)) return;
		const timer = setTimeout(() => void this.sendReports(parent.ref.id).catch(() => undefined), this.reportWindowMs);
		timer.unref();
		this.windows.set(parent.ref.id, timer);
	}

	/** The window closed: what's still pending goes to the coordinator, as one turn. */
	private async sendReports(parentId: string): Promise<void> {
		this.closeWindow(parentId);
		const parent = this.host.get(parentId);
		if (!parent?.coordinator || !parent.sidePending?.length) return;
		const runtime = await this.host.runtime(parent.ref);
		// Read after opening it: one answered meanwhile was withdrawn.
		const notes = parent.sidePending ?? [];
		if (!notes.length) return;
		parent.sidePending = [];
		parent.sideWoke = (parent.sideWoke ?? 0) + 1;
		this.host.save();
		await runtime.submit(notes.join("\n\n"), { whenBusy: "followUp" });
		this.host.touch(parent.ref);
	}

	private closeWindow(parentId: string): void {
		clearTimeout(this.windows.get(parentId));
		this.windows.delete(parentId);
	}

	/** The engine stops: reports still in a window stay pending, and go after the next start. */
	stop(): void {
		for (const id of [...this.windows.keys()]) this.closeWindow(id);
	}

	/**
	 * A coordinator you removed (docs/spec/61 §4.4): its threads are conversations of their own from now on, and the
	 * working ones go on. Returns the ones that never started, which hold nothing, for the caller to delete.
	 */
	release(parent: CatalogEntry): CatalogEntry[] {
		this.closeWindow(parent.ref.id);
		delete parent.sidePending;
		delete parent.sideWoke;
		delete parent.sideFor;
		const threads = this.sidesOf(parent.ref.id);
		const unstarted = threads.filter((t) => t.side!.state === "queued");
		for (const t of threads) {
			this.taskNotes.delete(t.ref.id);
			delete t.side;
			delete t.sideBy;
			delete t.sideBrief;
		}
		this.host.save();
		for (const t of threads) if (!unstarted.includes(t)) this.host.changed(t);
		return unstarted;
	}

	/**
	 * A conversation of the project you moved into its coordinator (docs/spec/61 CO-2): a thread from now on, and your
	 * first message there is its request, so it's in your words (CO6). It goes on as it was: one that works reports when
	 * its turn ends. The coordinator isn't woken: its next turn's record has it.
	 */
	async adopt(parent: CatalogEntry, ref: ContainerRef): Promise<void> {
		const child = this.host.entry(ref);
		const folder = parent.projectPath ?? parent.cwd;
		if (child === parent) throw new EngineError("INVALID", "That's the coordinator itself.");
		if (child.ref.kind !== "build" || child.agent || (child.projectPath ?? child.cwd) !== folder) throw new EngineError("INVALID", "Only a Build conversation of this project can move into its coordinator.");
		if (child.side) throw new EngineError("CONFLICT", child.side.parent.id === parent.ref.id ? "It's already one of the coordinator's threads." : "It's a side conversation of another conversation.");
		if (child.parent || child.helper || child.factory) throw new EngineError("INVALID", "It belongs to another conversation or to a factory.");
		if (child.remote) throw new EngineError("INVALID", "It runs in your cloud: a coordinator's threads run on this Mac.");
		if (isCodingAgent(child.model?.provider)) throw new EngineError("INVALID", "It runs on another vendor's agent: a coordinator's threads run on Piopio's own.");
		if (this.sidesOf(child.ref.id).length) throw new EngineError("INVALID", "It has side conversations of its own, and a thread starts none (CO13).");
		const runtime = await this.host.runtime(child.ref);
		const snap = runtime.snapshot();
		const status = snap.state.status;
		const asks = status === "waiting_approval" || (snap.state.prompts?.length ?? 0) > 0;
		const state = asks ? "needs_you" : status === "running" ? "working" : status === "error" ? "failed" : child.interrupted ? "stopped" : "done";
		const said = snap.items.find((i) => i.kind === "user")?.text.trim() || child.title;
		child.side = { parent: { id: parent.ref.id, title: parent.title }, how: "coordinator", state };
		// Its report goes to the coordinator, though you started the turn it's in.
		child.sideBy = "parent";
		if (snap.state.usage?.costUsd) child.side.costUsd = snap.state.usage.costUsd;
		const coordinators = this.host.coordinators();
		const request = coordinators.addRequest(parent, said, said);
		coordinators.updateRequest(parent, request.id, { decision: `The user moved their conversation “${child.title}” in as a thread: it was theirs, so read it before you send it anything.` });
		coordinators.link(parent, request.id, child.ref.id);
		if (state !== "working" && state !== "needs_you") await this.countFiles(child);
		this.host.save();
		this.host.changed(child);
		this.watchChild(child, runtime);
	}

	/** A thread you moved out (docs/spec/61 CO-2): an ordinary conversation again, and its request says so. */
	letGo(parent: CatalogEntry, ref: ContainerRef): void {
		const child = this.host.entry(ref);
		if (child.side?.parent.id !== parent.ref.id) throw new EngineError("INVALID", "It isn't one of this coordinator's threads.");
		if (child.side.state === "queued") throw new EngineError("INVALID", "It hasn't started: Leave It keeps it from starting.");
		this.taskNotes.delete(child.ref.id);
		parent.sidePending = parent.sidePending?.filter((note) => !note.includes(`(${child.ref.id})`));
		if (!parent.sidePending?.length) delete parent.sidePending;
		const coordinators = this.host.coordinators();
		for (const request of coordinators.requests(parent.coordinator!.project).filter((r) => r.threads.includes(child.ref.id))) {
			coordinators.unlink(parent, request.id, child.ref.id);
			coordinators.updateRequest(parent, request.id, { decision: `The user moved thread “${child.title}” (${child.ref.id}) out: it's an ordinary conversation of theirs now, so don't follow it.` });
		}
		delete child.side;
		delete child.sideBy;
		delete child.sideBrief;
		this.host.save();
		this.host.changed(child);
		this.host.changed(parent);
	}

	/**
	 * Where a Watchdog note goes (docs/spec/17 §4): a side conversation's or a subagent's to its parent (as its
	 * report), yours to Needs you.
	 */
	watchdogNote(ref: ContainerRef, rule: WatchdogRule, text: string): "elsewhere" | "you" {
		const e = this.host.get(ref.id);
		if (!e) return "you";
		if (e.side || e.parent) {
			const kind = e.side ? "Side" : "Task";
			// On the subagent's row too, until it does something again (docs/spec/37).
			if (e.parent) {
				e.parent.alert = text.replace(/\.\s*$/, "");
				this.host.changed(e);
			}
			void this.reportToParent(e, `[${kind}] “${e.title}” (${e.ref.id}) ${text}`, `${e.side ? "Message" : "Result"} from ${e.title} · ${rule === "silent" ? "looks stuck" : "repeating itself"}`).catch(() => undefined);
			return "elsewhere";
		}
		return "you";
	}

	/**
	 * A child cut by a stop that won't go on by itself (docs/spec/58 PU5, PU8): its parent hears, as a report.
	 * "you" for your own conversations.
	 */
	stoppedInMiddle(e: CatalogEntry, text: string): "elsewhere" | "you" {
		if (e.side || e.parent) {
			if (e.side) this.setChildState(e, "needs_you");
			const kind = e.side ? "Side" : "Task";
			void this.reportToParent(e, `[${kind}] “${e.title}” (${e.ref.id}) ${text}`, `${e.side ? "Message" : "Result"} from ${e.title} · stopped in the middle`).catch(() => undefined);
			return "elsewhere";
		}
		return "you";
	}

	/**
	 * A message to a subagent still queued adds to its brief and doesn't start it: it starts in its turn, with the
	 * brief and what you added (docs/spec/37). A coordinator's queued thread, the same (docs/spec/61). False when it
	 * isn't queued.
	 */
	addToQueuedBrief(ref: ContainerRef, text: string): boolean {
		const entry = this.host.get(ref.id);
		const queued = entry?.parent?.state === "queued" || (entry?.side?.state === "queued" && this.isThread(entry));
		if (!entry || !queued || !text.trim()) return false;
		entry.sideBrief = `${entry.sideBrief ?? entry.title}\n\n${text.trim()}`;
		this.host.save();
		this.host.changed(entry);
		return true;
	}

	/** A thread's turn ended: what it left in its worktree is committed on its branch (§5.6), or why not, for its report. */
	private async commitThread(child: CatalogEntry): Promise<string | undefined> {
		if (!child.worktree || child.worktree.finished || !child.cwd || !child.projectPath) return undefined;
		try {
			await commitThreadWork(child.cwd, child.projectPath, child.title);
			return undefined;
		} catch (error) {
			return `Piopio couldn't commit what it left there: ${(error as Error).message}`;
		}
	}

	/** How many files a thread's branch changes, for Ready to review (docs/spec/61 §5.9): unset when git can't say, never none. */
	private async countFiles(child: CatalogEntry): Promise<void> {
		if (!child.worktree || child.worktree.finished || !child.cwd) return;
		const files = await changedSince(child.cwd, child.worktree.base).catch(() => undefined);
		// Merged or discarded while git counted: there's nothing to review any more.
		if (child.worktree.finished) return;
		delete child.side!.files;
		delete child.side!.paths;
		if (!files) return;
		child.side!.files = files.length;
		if (files.length) child.side!.paths = files.slice(0, PATHS_KEPT);
	}

	/**
	 * At the engine's start: counts the ended threads nobody counted (they ended before Piopio counted, git couldn't say,
	 * or the engine stopped in the middle), so their work doesn't pass for nothing to merge.
	 */
	async countUncounted(): Promise<void> {
		const ended = (e: CatalogEntry) => (e.side?.state === "done" || e.side?.state === "stopped") && (e.side.files === undefined || (e.side.files > 0 && !e.side.paths));
		for (const e of [...this.host.all()]) {
			if (!ended(e) || !this.isThread(e) || !e.worktree || e.worktree.finished) continue;
			await this.countFiles(e);
			// It went on meanwhile: its count comes when it ends.
			if (e.side!.state !== "done" && e.side!.state !== "stopped") forgetCount(e.side!);
			if (e.side!.files === undefined || this.host.get(e.ref.id) !== e) continue;
			this.host.save();
			this.host.changed(e);
		}
	}

	/** Your answer about a thread that failed, stopped halfway or hasn't started (docs/spec/61 §5.9). */
	async resolveThread(ref: ContainerRef, action: "continue" | "leave"): Promise<void> {
		const child = this.host.entry(ref);
		if (!child.side || !this.isThread(child)) throw new EngineError("INVALID", "That isn't one of a coordinator's threads.");
		if (action === "leave" && child.side.state === "queued") {
			delete child.sideBrief;
			this.setChildState(child, "stopped");
			return;
		}
		if (!["failed", "needs_you", "stopped"].includes(child.side.state)) throw new EngineError("CONFLICT", "It isn't stopped.");
		const runtime = await this.host.runtime(ref);
		if (runtime.snapshot().state.status !== "idle" && runtime.snapshot().state.status !== "error") throw new EngineError("CONFLICT", "It's waiting for an answer there, or already working.");
		if (action === "leave") {
			await this.countFiles(child);
			this.setChildState(child, "stopped");
			await this.withdrawNote(this.host.get(child.side.parent.id)!, ref.id);
			return;
		}
		// Not a message of yours: its report wakes the coordinator, which checks the work.
		child.sideBy = "parent";
		await this.childSubmit(child, `${CONTINUE_PREFIX}Your last turn ended before it was done. Go on with what you were doing, from where it stopped; check what already happened before doing it again.`);
	}

	/** You wrote in a conversation yourself: its side conversations may wake it again, and a side conversation you drive doesn't wake its parent. */
	youWrote(ref: ContainerRef): void {
		const entry = this.host.get(ref.id);
		if (!entry) return;
		entry.sideWoke = 0;
		if (entry.coordinator) delete entry.coordinator.paused;
		if (entry.side) entry.sideBy = "you";
		this.host.save();
	}

	/** One of `parent`'s side conversations, or an error for the model. */
	private ownSide(parent: CatalogEntry, id: string): CatalogEntry {
		const child = this.host.get(id);
		if (!child || child.side?.parent.id !== parent.ref.id) throw new EngineError("NOT_FOUND", `${id} isn't one of this conversation's side conversations.`);
		return child;
	}

	/** New conversation answers in a row (SCQ3): after three, the app offers Always start. */
	private sideStreak = 0;

	private sideSettings(): { onUnrelated: "ask" | "start" | "off"; propose: boolean } {
		const chat = this.host.chatSettings();
		return { onUnrelated: chat?.sideOnUnrelated ?? "ask", propose: chat?.sidePropose !== false };
	}

	/** Whether the turn now running began with your own words (not a note or a routine). */
	private async yourTurn(entry: CatalogEntry): Promise<boolean> {
		const user = [...(await this.host.runtime(entry.ref)).snapshot().items].reverse().find((i) => i.kind === "user");
		return !!user && user.kind === "user" && !NOTE_PREFIX.test(user.text);
	}

	/**
	 * Your answer to a side card (docs/spec/24 §1): an offer's New conversation or Do it here, a proposal's Start or
	 * Dismiss. Each card is answered once.
	 */
	async answerSide(ref: ContainerRef, id: string, choice: "new" | "here" | "start" | "dismiss"): Promise<{ ref?: ContainerRef; askAlways?: boolean }> {
		const entry = this.host.entry(ref);
		if (choice === "new" || choice === "here") {
			const offer = entry.sideOffers?.[id];
			if (!offer) throw new EngineError("NOT_FOUND", "That offer isn't here.");
			if (offer.answered) throw new EngineError("INVALID", offer.answered === "new" ? "It already has its own conversation." : "You chose to do it here.");
			offer.answered = choice;
			this.host.save();
			if (choice === "here") {
				this.sideStreak = 0;
				this.youWrote(ref);
				await (await this.host.runtime(ref)).submit("Do it here.", { whenBusy: "followUp" });
				this.host.touch(ref);
				return {};
			}
			// Its brief: the part of your words the offer named, else your whole message (§3: a fresh conversation would do it from your words alone).
			const user = [...(await this.host.runtime(ref)).snapshot().items].reverse().find((i) => i.kind === "user");
			const brief = offer.brief?.trim() || (user?.kind === "user" ? user.text : offer.title);
			const child = await this.startSide(ref, { title: offer.title, brief, ...(offer.project ? { project: offer.project } : {}) }, "offered", id);
			this.sideStreak++;
			return { ref: child.ref, ...(this.sideStreak >= 3 && this.sideSettings().onUnrelated === "ask" ? { askAlways: true } : {}) };
		}
		const proposal = entry.sideProposals?.find((p) => p.id === id);
		if (!proposal) throw new EngineError("NOT_FOUND", "That proposal is gone (started, dismissed or expired).");
		const brief = entry.sideBriefs?.[id] ?? proposal.title;
		const asked = entry.sideFor?.[id];
		this.dropProposal(entry, id);
		if (choice === "dismiss") {
			// The coordinator wanted to start it: it reads your no on its next turn.
			if (entry.coordinator) await reader(await this.host.runtime(ref))?.sideNote(`[Side] The user dismissed “${proposal.title}”${asked?.request ? `, for ${asked.request}` : ""}. Don't start or propose it again unless they ask.`, `Dismissed: ${proposal.title}`);
			return {};
		}
		const child = await this.startSide(ref, { title: proposal.title, brief, ...(asked?.workOn ? { workOn: asked.workOn } : {}), ...(proposal.project ? { project: proposal.project } : {}) }, "proposed", id, asked?.request && entry.coordinator ? { request: asked.request } : {});
		return { ref: child.ref };
	}

	private dropProposal(entry: CatalogEntry, id: string): void {
		entry.sideProposals = entry.sideProposals?.filter((p) => p.id !== id);
		if (!entry.sideProposals?.length) delete entry.sideProposals;
		if (entry.sideBriefs) delete entry.sideBriefs[id];
		if (entry.sideFor) delete entry.sideFor[id];
		this.host.save();
		this.host.changed(entry);
	}

	/** What you wrote that began the turn now running, or undefined when a note or a routine began it (a turn that goes on after a stop is still the one that was cut). */
	private async yourWords(entry: CatalogEntry): Promise<string | undefined> {
		const user = [...(await this.host.runtime(entry.ref)).snapshot().items].reverse().find((i) => i.kind === "user" && !i.text.startsWith("[Continue] "));
		return user?.kind === "user" && !NOTE_PREFIX.test(user.text) ? user.text : undefined;
	}

	/** A coordinator's record and its threads' start (docs/spec/61 §5.2, §5.3). */
	private coordinatorBridge(entry: CatalogEntry): CoordinatorBridge {
		const coordinators = this.host.coordinators();
		return {
			active: () => !!entry.coordinator,
			askFirst: () => entry.coordinator?.askFirst === true,
			requests: () => (entry.coordinator ? coordinators.requests(entry.coordinator.project) : []),
			add: async (words) => {
				const said = await this.yourWords(entry);
				if (said === undefined) throw new EngineError("INVALID", "Only the user's own message makes a request, and a report began this turn. To suggest work they didn't ask for, use side_propose.");
				return coordinators.addRequest(entry, words, said);
			},
			update: async (id, change) => {
				if (change.state === "open" && (await this.yourWords(entry)) === undefined) throw new EngineError("INVALID", "Only the user opens a request again.");
				return coordinators.updateRequest(entry, id, change);
			},
			checked: async (id, how) => {
				const child = this.ownSide(entry, id);
				const { state, files } = child.side!;
				if (state !== "done" && state !== "stopped") throw new EngineError("INVALID", `It's ${state.replace("_", " ")}: check its work when it finishes.`);
				if (!child.worktree || child.worktree.finished || files === 0) throw new EngineError("INVALID", "It has no changes waiting for the user's review.");
				if (!how.trim()) throw new EngineError("INVALID", "Say how you checked it.");
				child.side!.checked = how.trim().replace(/\s+/g, " ").slice(0, 200);
				this.host.save();
				this.host.changed(child);
				return `“${child.title}” shows as checked.`;
			},
			start: async (input, callId) => {
				const request = coordinators.openRequest(entry, input.request.trim());
				if (entry.coordinator?.askFirst) {
					const title = input.title.trim() || request.words.slice(0, 60);
					entry.sideProposals = [...(entry.sideProposals ?? []).filter((p) => Date.parse(p.expiresAt) > Date.now()), { id: callId, title, why: `For “${request.words.length > 160 ? `${request.words.slice(0, 159).trimEnd()}…` : request.words}”`, expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() }];
					entry.sideBriefs = { ...entry.sideBriefs, [callId]: input.brief.trim() || title };
					entry.sideFor = { ...entry.sideFor, [callId]: { request: request.id, ...(input.workOn ? { workOn: input.workOn } : {}) } };
					this.host.save();
					this.host.changed(entry);
					return { asked: true };
				}
				return { started: this.sideLine(await this.startSide(entry.ref, { title: input.title, brief: input.brief, ...(input.workOn ? { workOn: input.workOn } : {}) }, "coordinator", callId, { request: request.id })) };
			},
		};
	}

	/** The side tools for one of your conversations (tools/side.ts), or a project's coordinator (tools/coordinator.ts). */
	sideBridge(entry: CatalogEntry): SideBridge {
		return {
			...(entry.coordinator ? { coordinator: this.coordinatorBridge(entry) } : {}),
			settings: () => this.sideSettings(),
			list: () => [
				...this.sidesOf(entry.ref.id).map((s) => this.sideLine(s)),
				...(entry.sideProposals ?? []).filter((p) => Date.parse(p.expiresAt) > Date.now()).map((p) => ({ id: p.id, title: p.title, state: "proposed" })),
			],
			offer: async (callId, input) => {
				if (this.sideSettings().onUnrelated === "off") throw new EngineError("INVALID", "The user turned these offers off: do the work here.");
				if (!(await this.yourTurn(entry))) throw new EngineError("INVALID", "Offer a side conversation only for the user's own message.");
				if (input.project?.trim() && !this.host.projectNamed(input.project.trim())) throw new EngineError("NOT_FOUND", `No project called “${input.project.trim()}”.`);
				entry.sideOffers = { ...entry.sideOffers, [callId]: { title: input.title.trim(), ...(input.brief?.trim() ? { brief: input.brief.trim() } : {}), ...(input.project?.trim() ? { project: input.project.trim() } : {}) } };
				this.host.save();
				return "Offered: the card shows the user both choices. End your turn now, with nothing more or one short line; don't restate the choices or ask anything else.";
			},
			propose: async (callId, input) => {
				if (!this.sideSettings().propose) throw new EngineError("INVALID", "The user turned proposals off.");
				const open = (entry.sideProposals ?? []).filter((p) => Date.parse(p.expiresAt) > Date.now());
				if (open.some((p) => p.title.toLowerCase() === input.title.trim().toLowerCase())) throw new EngineError("INVALID", "That's already proposed.");
				if (open.length >= 6) throw new EngineError("INVALID", "Six proposals are waiting already: dismiss one first.");
				if (input.project?.trim() && entry.coordinator) throw new EngineError("INVALID", "Threads work in this project only.");
				if (input.project?.trim() && !this.host.projectNamed(input.project.trim())) throw new EngineError("NOT_FOUND", `No project called “${input.project.trim()}”.`);
				entry.sideProposals = [...open, { id: callId, title: input.title.trim(), why: input.why.trim(), ...(input.project?.trim() ? { project: input.project.trim() } : {}), expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() }];
				entry.sideBriefs = { ...entry.sideBriefs, [callId]: input.brief.trim() };
				this.host.save();
				this.host.changed(entry);
				return `Proposed as ${callId}. The user may start it until it expires in a week.`;
			},
			dismiss: async (id) => {
				if (!entry.sideProposals?.some((p) => p.id === id)) throw new EngineError("NOT_FOUND", `No proposal ${id}.`);
				this.dropProposal(entry, id);
				return `Withdrew ${id}.`;
			},
			handoff: (callId, input, steered) => this.handOff(entry.ref, callId, input, steered),
			queued: async () => {
				const inner = innerOf(await this.host.runtime(entry.ref));
				return inner instanceof BuildRuntime ? inner.queuedWords() : [];
			},
			start: async (input, callId) => {
				// Only on the user's own words: a turn a note or a routine started can't start one (§4).
				if (!(await this.yourTurn(entry))) throw new EngineError("INVALID", "Start a side conversation only when the user asks for separate work in their own message.");
				return this.sideLine(await this.startSide(entry.ref, input, "asked", callId));
			},
			send: async (id, message) => {
				const child = this.ownSide(entry, id);
				child.sideBy = "parent";
				const words = entry.coordinator && child.worktree && !child.worktree.finished && child.projectPath ? fromItsCopy(message, child.projectPath) : message;
				if (child.side!.state === "queued") {
					child.sideBrief = `${child.sideBrief ?? ""}\n\n${words}`;
					this.host.save();
					return `Added to ${id}'s brief; it starts when there's room.`;
				}
				await this.childSubmit(child, words);
				return `Sent to ${id}.`;
			},
			read: async (id, from = 0) => {
				const child = this.ownSide(entry, id);
				const snap = (await this.host.runtime(child.ref)).snapshot();
				const last = [...snap.items].reverse().find((i) => i.kind === "assistant");
				const answer = last?.kind === "assistant" ? last.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim() : "";
				const part = answer.slice(from, from + 6000);
				const changed = child.worktree ? (await runGit(child.cwd!, ["diff", "--stat", `${child.worktree.base ?? "HEAD"}...HEAD`]).catch(() => "")).trim() : "";
				const uncommitted = child.worktree ? (await runGit(child.cwd!, ["status", "--short"]).catch(() => "")).trim() : "";
				return [
					`${child.title} (${id}) · ${child.side!.state.replace("_", " ")}${child.worktree ? ` · branch ${child.worktree.branch}${child.worktree.finished ? ` (${child.worktree.finished})` : ""}` : ""} · $${(snap.state.usage?.costUsd ?? 0).toFixed(2)}`,
					changed ? `Committed on its branch:\n${changed}` : "",
					uncommitted ? `Changed and not committed:\n${uncommitted}` : "",
					`Its last answer${from ? ` from character ${from}` : ""}:\n${part || "(none yet)"}`,
					from + 6000 < answer.length ? `(More: side_read with from ${from + 6000}.)` : "",
				]
					.filter(Boolean)
					.join("\n\n");
			},
			stop: async (id) => {
				const child = this.ownSide(entry, id);
				if (child.side!.state === "queued") {
					delete child.sideBrief;
					this.setChildState(child, "stopped");
					return `${id} won't start.`;
				}
				await (await this.host.runtime(child.ref)).abort();
				return `Stopped ${id}'s turn.`;
			},
		};
	}
}
