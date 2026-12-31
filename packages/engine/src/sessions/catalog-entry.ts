/**
 * What the engine keeps about each conversation, beyond what clients see (`SessionSummary`): the catalog's entries,
 * saved in catalog.json by Sessions. The parts of Sessions that live in src/sessions/ read and change these through
 * their host, and Sessions saves.
 */
import type { TaskWork } from "../task-changes.js";
import type { ApprovalMode, ContainerRef, ModelRef, SessionSummary } from "@piopio/protocol";
import type { AgentDefinition, AskedFrom, ProjectLevel } from "@piopio/runtime";
import type { Automation } from "../automations/model.js";
import type { Segment } from "../runtimes/segments.js";
import type { StationKind } from "../factories/model.js";
import type { QueuedMessage } from "./turn-marks.js";

/** What the usage ledger calls a temporary chat. */
export const TEMPORARY_TITLE = "Temporary chat";

/** What an agent has of Slack, kept here while it's in a cloud that doesn't have it (docs/spec/63 §5.6). */
export type KeptSlack = { entry: NonNullable<NonNullable<AgentDefinition["channels"]>["slack"]>; people: Record<string, string>; preferred: string[] };

/**
 * A conversation an agent started with Piopio in a project (docs/spec/65): the agent, the project, the agent's
 * conversation it came from (`from`, with where to answer), the level it was asked at, and its reports: `since`, when
 * the latest message went in (what it stands for is read from then); `reported`, the state last reported for it;
 * `wakes`, reports in a row since a person's message (PA10, at most 5); `quiet`, the wakes stopped.
 * A change's end (PA18): `pr` is `waiting` for your yes, `opened`, or `declined`. `takenOver`: you wrote in it (PA21),
 * so only its end goes back.
 */
export type AskedThrough = { agent: { id: string; name: string }; project: string; from: AskedFrom; level: ProjectLevel; since: string; reported?: string; wakes?: number; quiet?: true; pr?: "waiting" | "opened" | "declined"; takenOver?: true };

export type CatalogEntry = SessionSummary & {
	thinking?: string;
	file?: string;
	sessionFile?: string;
	/** A conversation run by a coding agent (docs/spec/31): Piopio's copy of its transcript. */
	agentFile?: string;
	/** Earlier parts of a conversation that changed who runs it (docs/spec/31 CA7), oldest first. */
	segments?: Segment[];
	/** The model you picked, while another of your list goes on for it (docs/spec/62 UO6): it goes back when it can. */
	picked?: ModelRef;
	/** You said yes to credits here; it holds until a plan is back (docs/spec/62 UO4). */
	creditsOk?: boolean;
	/** A worktree just made whose clones and Setup script haven't run yet (docs/spec/52 PJ1): they run once, when it opens. */
	setupPending?: boolean;
	/** A task that changes files in a worktree of its own (docs/spec/60 HW5): where it started, for what it changed and its merge. */
	taskWork?: TaskWork;
	/** What waited on Home that the user asked about here, by decision id: `revise_waiting` changes only these (docs/spec/59 WC10). */
	about?: string[];
	/** The current part hasn't sent its first message yet: it carries the summary of the earlier ones. */
	handoff?: boolean;
	/**
	 * A factory job's station (docs/spec/56): nobody watches it, so what it asks is answered by the factory's rules
	 * (factories/unattended.ts), and its station's kind says what it may do.
	 */
	factory?: { factory: string; job: string; station: string; kind: StationKind; /** Of a trial (56 SF21): confined for good, with none of your sign-ins. */ trial?: true };
	/**
	 * Started for someone other than you through one of your agents (docs/spec/65 PA16): confined for good, whatever the
	 * project and Settings say (confined.ts). `questions`: Read only, with `QUESTION_TOOLS`. `changes`: Auto-edit in its
	 * worktree, with `CHANGE_TOOLS`, its commands signed out, filtered and kept from secrets.
	 */
	confined?: "questions" | "changes";
	/** Asked for through one of your agents (docs/spec/65): who asked, from where, and what was reported back. */
	askedThrough?: AskedThrough;
	/** A review by an agent (05-build "Review by an agent"): the session whose `review` its findings go to. */
	reviewFor?: ContainerRef;
	/** Original CLI file for recovered history; avoid importing a duplicate after restore. */
	restoredFromSessionFile?: string;
	/** Interrupted (docs/spec/58 PU6): the messages that were queued when the stop cut its turn, sent after it goes on. */
	interruptedQueue?: QueuedMessage[];
	/** The pi session file was seen on disk, so its disappearance means it was deleted. */
	onDisk?: boolean;
	/** Chats before 2026-11-15: the branch a pi-durable chat showed (read once, by the migration). */
	branches?: { active?: string };
	web?: boolean;
	/** Build: the session's approval mode (new sessions take their project's). */
	approvalMode?: ApprovalMode;
	/** Build: plan mode (piopio-plan). */
	planMode?: boolean;
	/** Agents: the definition folder. */
	agentFolder?: string;
	/**
	 * Agents in your cloud (docs/spec/30 K1): when it went up, and its automations that need this Mac (a folder, an
	 * email, a URL), kept here off until it comes back. `revision`: the cloud's definition revision this Mac's copy is
	 * at; a newer one there is a change the agent made itself, read into its folder (`pullCloudDefinition`). `model`:
	 * the cloud couldn't reach its own model, so it uses another there; the Mac's comes back with it. `timezone`: it has
	 * none of its own, so it went up with this Mac's, which its definition here doesn't keep.
	 */
	cloud?: { deployedAt: string; parked?: Automation[]; revision?: number; model?: { mac: string; cloud: string }; timezone?: string; slack?: KeptSlack };
	/**
	 * On a Piopio Server (docs/spec/33): an agent it hosts for a Mac. `revision` counts its definition's changes, and
	 * `changedBy` says whose the last one was (the Mac's, or the agent's own here, which the Mac reads in).
	 */
	hosted?: { deployedAt: string; revision: number; changedBy: "mac" | "cloud"; message?: string };
	/**
	 * A chat or Build session on your server (docs/spec/33 PS3): when it moved. This Mac keeps the entry, without files, mirrored from the
	 * server's catalog, and relays to it (sessions/remote.ts).
	 */
	remote?: {
		movedAt: string;
		/** A Build session: the project on this Mac it comes back to, and the branch its work travels on. */
		build?: { project: string; branch: string; base: string };
		/** It runs on another model there (a Worker's chat on the Worker's, K2): its own, restored when it comes back. */
		model?: ModelRef;
		/** The one it was given there, when it can be changed there: its own comes back only if this is still it. */
		modelThere?: ModelRef;
	};
	/** A side conversation (docs/spec/24): its brief while queued, and who drove its last turn (a turn you drove doesn't wake its parent). */
	sideBrief?: string;
	sideBy?: "parent" | "you";
	/** A conversation with side conversations: turns their notes woke in a row since your last message, and notes waiting for a sibling. */
	sideWoke?: number;
	sidePending?: string[];
	/** Offer cards this conversation left (by tool call id), answered or not; and its proposals' briefs. */
	sideOffers?: Record<string, { title: string; brief?: string; project?: string; answered?: "new" | "here" }>;
	sideBriefs?: Record<string, string>;
	/** A proposal's thread in a coordinator: the request it's for, and where it works (docs/spec/61 §5.3). */
	sideFor?: Record<string, { request?: string; workOn?: "worktree" | "here" }>;
	/**
	 * A project's coordinator (docs/spec/61 §5.1): the project, whether it asks before starting threads, and whether it
	 * said it paused after COORDINATOR_WAKE_LIMIT turns without you. Clients read it on the project (`ProjectInfo`).
	 */
	coordinator?: { project: string; askFirst?: true; paused?: true };
	/** /learn saves (docs/spec/14 M5), by tool call: what each wrote, so Undo takes exactly that back. */
	learnUndo?: Record<string, { project?: string; file?: string; created?: boolean; lines: string[]; facts: string[]; skillsMade?: string[]; skillsBefore?: { path: string; text: string }[] }>;
	/**
	 * A custom subagent's definition (roadmap PAR12), as it was when the task started: its instructions go into the
	 * system prompt, and `tools` (when set) are the only tools it gets, within its parent's.
	 */
	subagent?: { name: string; instructions: string; tools?: string[]; denied?: string[] };
	/** Its pull request's comments already seen, and the head whose failing checks it was told about (docs/spec/17 §5). */
	prSeen?: string[];
	prFailedSha?: string;
	/** The fix loop (roadmap PAR7): fixes sent for failing checks since they last passed. */
	prFixes?: number;
	/** The issue this conversation was started from (PAR7): its pull request closes it. */
	issue?: { repo: string; number: number; title: string; url: string };
};
