/**
 * Factories (docs/spec/56): a line a project keeps running. Work comes in (the factory's queue in FA-0a), each item
 * becomes a job that goes through the playbook's stations in its own worktree, each requirement is proved by evidence
 * the engine records on the exact commit, and you're asked only at the gates.
 *
 * These are the plain types, the confirmed numbers (56 §3, confirmed 2026-12-18) and the rules that follow from a
 * station's kind. `store.ts` keeps them, `playbooks.ts` holds the lines, `service.ts` is what the protocol calls.
 *
 * Invariants an edit here must keep:
 * - A factory lives in Piopio's data folder, never in the repository (SF1): nothing a job writes can change it.
 * - A job works from `config`, a snapshot taken when it was made (SF1). Only tighter limits, revoked permissions and
 *   Stop reach a job that has started; everything else applies to new jobs.
 * - Only Implement edits files and only Ship writes to the remote (SF3): `KIND_ALLOWS` is the one place that says so.
 */
import type { JobRule } from "./rules.js";

/** The eight kinds a station can be (SF3). The kind sets what the station may do; its name may differ (Reproduce, Fix). */
export type StationKind = "triage" | "research" | "specify" | "design" | "implement" | "check" | "review" | "ship";

/** What a kind may do, and nothing more (SF3, 56 §5.2's chips). `edit` and `push` belong to one kind each. */
export type Capability = "read" | "edit" | "bash" | "push";
export const KIND_ALLOWS: Record<StationKind, readonly Capability[]> = {
	triage: ["read"],
	research: ["read"],
	specify: ["read"],
	design: ["read"],
	implement: ["read", "edit", "bash"],
	// Check is code: it runs commands and records what they showed, with no model (SF9).
	check: ["bash"],
	review: ["read"],
	// Ship is code too: it pushes and opens the draft pull request through recorded intents (SF12, SF14).
	ship: ["push"],
};

/** Kinds that write a note the stations after them read (SF45). They may ask you to approve it; Specify and Ship always ask. */
export const WRITES_NOTE: ReadonlySet<StationKind> = new Set(["research", "design"]);

/**
 * The station that makes the change, which returns go to: the last Implement before `from` (Fix, not Reproduce). A
 * Check between two Implements goes back to the first; what comes from Ship, to the last (SF45).
 */
export function fixerOf(line: readonly Station[], from: string): Station | undefined {
	const makes = (s: Station) => s.kind === "implement" && !s.reproduces;
	return line.slice(0, line.findIndex((s) => s.id === from)).findLast(makes) ?? line.findLast(makes);
}

/** Kinds that run no model: their station has a command or code, not a runtime. */
export const KIND_IS_CODE: Record<StationKind, boolean> = { triage: false, research: false, specify: false, design: false, implement: false, check: true, review: false, ship: true };

/** A station of a playbook's line (SF2). `gate`: it asks you before the job goes on (Supervised: Specify and Ship, SF15). */
export type Station = {
	/** Unique within the line: "specify", "implement", "check"… */
	id: string;
	name: string;
	kind: StationKind;
	/** A few words for Setup's row: "Writes the brief". */
	does: string;
	/** What the station's session is told (its part of the playbook). Empty for code stations. */
	instructions: string;
	gate?: boolean;
	/** An Implement that writes only a failing test (Bug fixer's Reproduce, SF8): the engine proves it fails before the fix. */
	reproduces?: boolean;
	/** A Research that starts from facts the engine gathers, and may find there's nothing to do (SF47, gather.ts). */
	gathers?: "outdated" | "untested" | "merged";
	/** An Implement that changes only these files (SF47): the engine looks at what it changed. */
	only?: "tests" | "docs";
};

/** A playbook: how the work is made (SF2). A built-in one, or a copy kept as a skill in your library. */
export type Playbook = {
	/** `builtin:<name>` or the library skill's name. */
	ref: string;
	name: string;
	description: string;
	stations: Station[];
	builtIn: boolean;
	/** The GitHub label its issues usually carry: Setup's suggestion ("bug"); `factory` when it says none. */
	label?: string;
	/** A copy's: the built-in playbook it began as, through every copy of it. */
	from?: string;
	/** Work a new factory with it starts with (SF46). A copy has the one of the playbook it began as. */
	schedule?: Pick<Schedule, "every" | "day" | "at" | "what">;
};

/** The ceilings (SF10, SF17, SF22, SF27, SF28), as confirmed on 2026-12-18. */
export type Limits = {
	/** Jobs working at once: 1 or 2 (SF17). A job waiting for you or for CI doesn't hold a place. */
	atOnce: number;
	perJobUsd: number;
	perDayUsd: number;
	/** Minutes of work per job across its stations, returns included; waiting for you or CI doesn't count. */
	jobMinutes: number;
	/** Model turns per job across its stations. */
	jobTurns: number;
	/** Jobs waiting for you before the line starts no new one. */
	waitingForYou: number;
	/** Goal rounds Implement gets before it stops and keeps the diff. */
	rounds: number;
	/** Automatic returns to Implement, shared by Check, Review and CI. */
	returns: number;
	/** Output tokens a single model request may ask for (SF17), per station unless the binding says otherwise. */
	outputCap: number;
};

export const DEFAULT_LIMITS: Limits = { atOnce: 2, perJobUsd: 3, perDayUsd: 15, jobMinutes: 90, jobTurns: 150, waitingForYou: 3, rounds: 8, returns: 2, outputCap: 16_000 };
/** A job waiting for you gets a reminder after this many days, and is cancelled after the second (SF22). */
export const WAITING_REMIND_DAYS = 7;
export const WAITING_CANCEL_DAYS = 30;
/** Limits you may not go past: two jobs at once (SF17), and the returns and rounds stay small. */
export const LIMIT_RANGE: Record<keyof Limits, { min: number; max: number }> = {
	atOnce: { min: 1, max: 2 },
	perJobUsd: { min: 0.1, max: 100 },
	perDayUsd: { min: 0.1, max: 500 },
	jobMinutes: { min: 5, max: 600 },
	jobTurns: { min: 10, max: 1000 },
	waitingForYou: { min: 1, max: 20 },
	rounds: { min: 1, max: 20 },
	returns: { min: 0, max: 5 },
	outputCap: { min: 1_000, max: 128_000 },
};

/** What you set in Setup as worth a closer look (SF44): folders and files, and the lines a diff may have before it's a lot to read. */
export type LookAt = { paths: string[]; lines: number };

/**
 * Something worth a closer look in a job's diff (SF44): it changes what CI runs, what agents are told or stored data, may
 * hold a key, adds dependencies (`names`), touches one of your paths, or is a lot to read at once.
 */
export type LookReason = { what: "ci" | "agents" | "data" | "key" | "dependency" | "yours" | "size"; paths: string[]; names?: string[] };
/** What Check saw in the diff. `lines`: added and removed, without lock files or generated code. */
export type JobLook = { lines: number; reasons: LookReason[] };

/** Per station, what runs it (within what its kind allows): a model id or a coding agent ("claude-code"); none = the project's Build role. */
export type Binding = { station: string; runtime?: string; outputCap?: number };

/** `draft` (set up, nothing runs and no source is read, SF19), `active`, or `stopped` (SF16). */
export type FactoryState = "draft" | "active" | "stopped";
/**
 * When it asks you (SF15): `supervised`, the brief and the merge; `hands_off`, the merge, with the brief approved by the
 * factory unless `asksAnyway` finds a reason to ask (SF51). `lights_out` can't be chosen yet.
 */
export type Preset = "supervised" | "hands_off" | "lights_out";
/** Where its jobs run (SF18): this Mac in FA-0a. */
export type Place = "mac" | "server";

/**
 * A factory changing side (SF42), kept in its record on the side that asked (the Mac) and, while it arrives or waits
 * to leave, on the server too. `turn` is the one it'll have on the other side. While `moving` or `unanswered` it runs
 * on neither; `waiting` it finishes its jobs and takes no new one; `failed` it stayed, with why.
 */
export type Move = {
	to: Place;
	state: "waiting" | "moving" | "unanswered" | "failed";
	turn: number;
	problem?: string;
	at: string;
	/** What you said when you asked: to cancel its jobs, to trust the project there, and models for stations whose own isn't there. */
	cancel?: boolean;
	trust?: boolean;
	bind?: Binding[];
	/** On a server: its arrival ended (`ready`), or can't (`refused`, with `problem`). */
	arrived?: "ready" | "refused";
};

/** What the project's check showed on the base, before any change (SF30). */
export type BaseCheck = {
	commit: string;
	at: string;
	command: string;
	/**
	 * `passed`: it exits 0 on the base. `failed`: it doesn't, and the tests it names are listed as broken on the base
	 * (a job can't be blamed for them, or pass because of them). `unavailable`: it failed without naming a test, or ran
	 * out of time, so it can't give a useful result and the line doesn't start (SF30). `none`: the project has no check.
	 */
	result: "passed" | "failed" | "unavailable" | "none";
	/** Why it's unavailable, in a line; its output is factories/<id>/base-check.txt. */
	why?: string;
	ms?: number;
	/** Tests that fail on the base, or that can't run in the sandbox (you mark those, with why). */
	notCovered: { test: string; why: "base" | "sandbox"; note?: string }[];
};

/** What the base branch's checks show on GitHub while they fail (SF16): its commit and the checks that failed. */
export type MainFailing = {
	branch: string;
	commit: string;
	checks: { name: string; url?: string }[];
	url?: string;
	at: string;
	/** You said Start Anyway: jobs start and merge though it fails, until it passes again. */
	anyway?: true;
};

/** Three jobs in a row that failed at one step with the same error (SF16): what stopped the line. */
export type Failures = { station: string; name: string; error: string; jobs: { id: string; title: string; issue?: number; key?: string }[] };

/** Why a line is on hold (SF16): it goes on by itself once that's over. `until`, epoch ms, when it's known. */
export type Hold =
	| { what: "main"; branch: string; commit: string; checks: { name: string; url?: string }[]; url?: string }
	| { what: "budget"; usd: number; until: number }
	/** `credits`: an account paid per use, not a plan. */
	| { what: "plan"; who: string; credits?: true; until?: number };

export type Factory = {
	id: string;
	project: string;
	name: string;
	playbook: string;
	state: FactoryState;
	stoppedWhy?: string;
	stoppedAt?: string;
	/** It stopped by itself (SF16): its jobs under way finish, and none new starts. */
	failures?: Failures;
	/** When you last resumed it: failures before don't stop it again. */
	resumedAt?: string;
	/** Its base branch fails on GitHub, as last looked at. */
	mainFailing?: MainFailing;
	/** The day's room ran out before the day's budget did: a request could have cost more than what was left. */
	dayOut?: { until: number; usd: number };
	preset: Preset;
	place: Place;
	/** Grows with each change of side (SF42); a factory that never moved has none. */
	turn?: number;
	move?: Move;
	/** On this Mac, while it's on your server: the stations' models it went with there, so its own come back with it. */
	boundThere?: Binding[];
	limits: Limits;
	bind: Binding[];
	/**
	 * A merge of its that was reverted turned Lights out off (SF56): merges before `at` don't count towards turning it on
	 * again. `seen`: you were told.
	 */
	lightsOff?: { at: string; job: string; title: string; pr?: number; seen?: true };
	/** Keep this Mac awake while a job works (52 PH3). */
	keepAwake?: boolean;
	/** What you want to look at closely before a merge (SF44); none, the defaults. */
	look?: LookAt;
	/**
	 * Where its work comes from besides its queue (SF4): open GitHub issues with a label. `since`: when it was turned
	 * on; issues that already matched then start only when you pick them (SF19).
	 */
	sources?: { github?: { label: string; since: string; board?: Board }; linear?: TrackerSource; jira?: TrackerSource; schedule?: Schedule; automations?: AutomationSource[] };
	baseCheck?: BaseCheck;
	createdAt: string;
	updatedAt: string;
};

/**
 * An automation whose runs' findings are work here (SF48). `auto`: one that starts at a time may start jobs without your
 * Accept. `since`: only runs from then on count. `seen`: the runs already looked at.
 */
export type AutomationSource = { id: string; auto?: true; since: string; seen?: string[] };

/**
 * The same item, put in the queue every so often (SF46). `day`: of the week (0, Sunday) or of the month (1 to 28). `next`:
 * when it comes next, epoch ms. `skipped`: the last time it was due with the one before still under way.
 */
export type Schedule = { every: "day" | "weekday" | "week" | "month"; day?: number; at: string; tz: string; what: string; since: string; next: number; skipped?: string };

/** Where issues come from besides GitHub (SF31): read through the app's connector. */
export type Tracker = "linear" | "jira";

type Named = { id: string; name: string };
/**
 * Issues from Linear or Jira (SF32): a team's (a Jira project's, as "site/KEY"), with a label, a state or a person. `maxEstimate`: a larger one is left out, too
 * big for one job. `move`: the state the issue goes to when its job starts, when its pull request opens and when it's
 * merged; `comment`: one comment kept with where the job is. Both write in the tracker, and both are off unless you turn them on (SF34).
 */
/** A GitHub Projects board a factory's GitHub issues move on (SF34): a single-select field, an option for each moment. */
export type Board = { project: Named; field: Named; move: { started?: Named; review?: Named; done?: Named } };
export type TrackerSource = { since: string; account?: string; team: Named; label?: string; state?: Named; assignee?: Named; /** Jira: your own query, in place of label, state and person. */ jql?: string; maxEstimate?: number; move?: { started?: Named; review?: Named; done?: Named }; comment?: true };

/** Where an item came from (SF4): typed or pasted, sent from a conversation, a phase of a spec ("56 FA-0a"), its schedule, an automation's run, or an issue. */
export type ItemSource = "queue" | "initiative" | "schedule" | "automation" | "conversation" | "spec" | "github" | Tracker;

/**
 * A GitHub issue as its job's copy has it (SF5): frozen when the job is made. `trusted`: its author is one of the
 * repository's people (OWNER, MEMBER or COLLABORATOR, SF33); otherwise it waited for your Accept before any model read
 * it. Comments from outsiders are left out, counted.
 */
export type IssueRef = { repo: string; number: number; url: string; author: string; trusted: boolean; labels: string[]; updatedAt: string; commentsLeftOut: number; } & FromTracker & {
	/** A tracker's: 1 (urgent) to 4 (low), and the images its text had, which aren't read. */
	priority?: number;
	imagesLeftOut?: number;
	account?: string;
};
/** Set for an issue that isn't GitHub's: `key` is what it's called there ("ENG-123"), and `number` only its last part. */
export type FromTracker = { tracker?: Tracker; key?: string };

/** What an issue is called: "#412", "ENG-123". */
export const issueName = (i: { number: number; key?: string }): string => i.key ?? `#${i.number}`;
/** Which issue it is, among every place a factory takes them from: GitHub's by its number, another's as "linear:ENG-123". */
export type IssueId = number | string;
export const issueId = (i: { number: number } & FromTracker): IssueId => (i.tracker ? `${i.tracker}:${i.key}` : i.number);
/** The same for a view: its number, and its key when it has one. */
export const issueView = (i?: { number: number; key?: string }) => (i ? { issue: i.number, ...(i.key ? { key: i.key } : {}) } : {});

/** An item in the factory's queue (SF4 b), until it becomes a job. */
export type QueueItem = {
	id: string;
	title: string;
	body: string;
	source: ItemSource;
	/** source "spec": the file and phase whose Done when becomes the brief's first requirements. */
	spec?: { file: string; phase: string };
	/** source "conversation": the conversation it was sent from. */
	conversation?: string;
	/** source "automation": the run that found it (SF48). `outside`: what started the run was written by others. */
	automation?: { id: string; name: string; run: string; conversation?: string; agent?: string; outside: boolean };
	/** source "initiative": the job it's a part of, and which (SF50). */
	part?: { of: string; n: number };
	addedAt: string;
	/** A Re-queue of an earlier job (SF22): the new job links to the old one. */
	requeueOf?: string;
	/** source "github": the issue, as it was when the item was taken. */
	issue?: IssueRef;
};

/**
 * What the factory's intake did with each issue it saw (SF4, SF6, SF19), kept in factories/<id>/intake.json: the
 * same issue enters once. `backlog`: it matched when the source was turned on, and starts only when you pick it;
 * `skipped`: the code filter left it out, with why; `taken`: it became a job (`job`); `declined`: you or Triage
 * declined it; `asked`: a question was posted on it, and it's taken again once someone answers (`updatedAt`: the issue's, as
 * last looked at). `closed`: at the last look it wasn't open with the label any more, so there's nothing to take; the
 * entry stays, in case it comes back.
 */
export type IntakeEntry = FromTracker & { closed?: true; number: number; title: string; url: string; author: string; trusted: boolean; state: "backlog" | "skipped" | "taken" | "declined" | "asked"; why?: string; job?: string; seenAt: string; updatedAt: string };
/** `label`: the filter, in words for a tracker. `signIn`: the last look failed because the app needs you to sign in again. */
export type Intake = { tracker?: Tracker; signIn?: true; label: string; since: string; primed: boolean; lookedAt?: string; error?: string; entries: IntakeEntry[] };

/**
 * What Preview matches says of an issue (SF20), from its metadata and the code filter, with no model: `eligible`, it'd go
 * in the queue; `needs_acceptance`, it's from outside the repository and waits for your Accept; `skipped`, with why.
 */
export type Match = FromTracker & { number: number; title: string; url: string; author: string; status: "eligible" | "needs_acceptance" | "skipped"; why?: string; updatedAt: string };
/** `error`: GitHub couldn't be read, so `matches` says nothing about what's there. */
export type Preview = { label?: string; matches: Match[]; lookedAt: string; error?: string };

/** Something a draft needs before it can be activated (SF19), said in words; `what` says where it's fixed. */
export type Missing = { what: "project" | "trust" | "origin" | "github" | "playbook" | "packages" | Tracker; text: string };

/**
 * What a trial needs before it starts, and what it will do (SF21). `needs`: what stops it, each with where it's fixed
 * (`sandbox`: Piopio's can't start here; `runtime`: a station's model can't be used). `notes`: what it can't show, which
 * doesn't stop it. `mostUsd`: the most it can spend, the job's cap or what's left of the day's.
 */
export type TrialPlan = {
	needs: { what: Missing["what"] | "sandbox" | "runtime" | "budget"; text: string }[];
	notes: string[];
	check?: string;
	setup?: string;
	mostUsd: number;
	minutes: number;
	models: { station: string; model: string }[];
};

/**
 * One write to the remote (SF14): its intent, then its result. `ready` and `merge` are Merge's two (SF12); `comment` is
 * the question you post on an issue (SF6), found again by its op's id in a hidden marker.
 */
export type Op = { id: string; what: "push" | "pr" | "close" | "ready" | "merge" | "comment"; at: string; result?: string; doneAt?: string };

/** What GitHub's checks showed on the job's head (SF12): read while it waits for CI, and on the Ship card. */
export type CiState = {
	head: string;
	summary: "pending" | "passing" | "failing" | "none";
	checks: { name: string; conclusion?: string; url?: string }[];
	/** When the head was pushed: with no checks at all, CI counts as none only after a grace period. */
	since: string;
	at: string;
	/** Its failed jobs were run again on this head, once (SF10): when, and the links of the ones that had failed. */
	again?: { at: string; failed: string[] };
};

/** A comment on the pull request from one of the repository's people (SF12): it reaches the Ship card, not the agent. */
export type PrComment = { author: string; body: string; at: string; url?: string; path?: string };

/**
 * A job's status (56 §4). After its draft pull request a job is `waiting_ci` (it holds no place, SF12), then at Ship's
 * gate (`waiting_you`) until you merge it or GitHub says it merged (`shipped`), or it's closed. `waiting_accept` comes
 * with issues from outside the repository (SF5). An initiative is `waiting_jobs` while its parts are done (SF50).
 */
export type JobStatus = "waiting_accept" | "queued" | "working" | "waiting_you" | "waiting_ci" | "waiting_jobs" | "unverified" | "shipped" | "declined" | "cancelled" | "failed";
export const FINISHED: ReadonlySet<JobStatus> = new Set(["shipped", "declined", "cancelled", "failed"]);
/** Statuses that hold one of the line's places (SF17): waiting for you or for CI releases it. */
export const HOLDS_A_PLACE: ReadonlySet<JobStatus> = new Set(["working"]);

/** What one station did for one job. */
export type StepResult = {
	station: string;
	startedAt: string;
	endedAt?: string;
	status: "working" | "done" | "sent_back" | "failed" | "stopped";
	/** One line for the timeline: "Wrote the brief · 4 requirements", "Sent back: test 2 failed". */
	summary?: string;
	/** The station's conversation, when it ran a model. */
	conversation?: string;
	usd?: number;
	turns?: number;
	ms?: number;
	/** It was done in the job's trial (SF21): its conversation stays confined, so the job's later work starts another. */
	trial?: true;
};

/** What a check showed for one requirement, on one commit (SF9). Recorded by the engine, never by a model. */
export type Evidence = {
	/**
	 * The requirement's number in the brief, "project" for the project's own check, or "reproduction" for Reproduce's
	 * test (SF8), which passes as evidence by failing before the fix, on the commit that holds only the test. "S1": a
	 * scenario of yours (SF11), whose `how` is what should happen.
	 */
	requirement: string;
	how: string;
	command: string;
	commit: string;
	exit: number;
	tests?: { name: string; result: "passed" | "failed" | "skipped" }[];
	/** How many it ran, by the runner's own totals: some name files or suites among their tests, or nothing. */
	counts?: { passed: number; failed: number; skipped: number };
	/** A new test must fail on the base before it counts (SF9); `keeps_working` requirements are exempt. */
	failedOnBase?: boolean;
	/**
	 * A scenario's: its name and what its command saw. Only you see them; one that isn't critical sends nothing back.
	 * `told`: what Implement was told of this failure. `caught`: it failed earlier in the job, and was sent back.
	 */
	scenario?: { name: string; critical?: true; observed?: string; told?: string; caught?: true };
	result: "passed" | "failed" | "unverified" | "not_covered";
	/** The project's check: tests that failed and are listed as not covered here (SF30), so they don't fail the job. */
	excused?: string[];
	/** Why it isn't proved: the reproduction's ("it passes without a fix"), a test that fails in any clean copy, or a run of no test. */
	why?: string;
	/** The output's file in the job's folder. */
	output: string;
	attempts: number;
};

/** Evidence for one of the brief's requirements, not the project's check or the reproduction. */
export const isRequirement = (e: Pick<Evidence, "requirement">) => /^\d+$/.test(e.requirement);

/** A gate waiting for your answer (SF29): the shape 57's `decisions.*` will draw, with the commit it's about. */
export type Gate = {
	id: string;
	station: string;
	/**
	 * `limit`: the job's time, turns or dollars ran out (SF17, SF28); `unsure`: a write to GitHub may or may not have
	 * happened (SF14); `clarify` and `split`: Triage or Specify needs an answer, or found more than one job (SF6);
	 * `reproduce`: no test that fails before the fix (SF8); `trial`: a trial's end, its local preview (SF21); `note`:
	 * a Research or Design that asks you before the job goes on (SF45). An initiative's (SF50): `plan`, the jobs it would
	 * be; `part`, one of them ended without merging; `whole`, all of them merged and the whole doesn't work yet.
	 */
	kind: "brief" | "note" | "ship" | "returns_used" | "limit" | "unsure" | "accept" | "clarify" | "split" | "reproduce" | "trial" | "item_ended" | "plan" | "part" | "whole";
	/** What the gate is about, in one line: "The brief is ready · 4 requirements". At Ship it offers `merge`, or
	 * `update_merge` once the base moved (SF13). */
	title: string;
	/** The head the gate was shown on: an answer for another head is refused (SF29). */
	head?: string;
	/** `clarify`: the question, as it'd be posted on the issue. */
	question?: string;
	/** `clarify`: proposed short answers the user can pick in one click. */
	options?: string[];
	/** `split`: the jobs found in the item, one line each. */
	parts?: string[];
	/** `plan`: what stops it from being approved. */
	problems?: string[];
	/** `brief`, in Hands-off, and `ship`, in Lights out: why it asks you after all (SF51, SF56). */
	because?: string[];
	/** `part`: which one. */
	part?: number;
	/** `returns_used`: what Implement answered last, since it may be the brief's check that's wrong. `note`: its first sentence. */
	said?: string;
	/** A hash of what the gate shows, so an answer is for exactly that. */
	hash: string;
	answers: string[];
	at: string;
};

/** One of an initiative's jobs (SF50): what it waits for, the whole's requirements whose checks it writes, and its job now. */
export type InitiativePart = {
	n: number;
	title: string;
	text?: string;
	after: number[];
	tests?: number[];
	job?: string;
	/** You went on without it. */
	dropped?: true;
	/** You added it when the whole didn't work. */
	fix?: true;
};

/** `brief`, `note`: the lines you took out and put in. `send_back`: your words. */
export type Correction = { what: "brief" | "note" | "send_back"; at: string; text: string };

export type Job = {
	id: string;
	factory: string;
	/** The factory's configuration and playbook when the job was made (SF1). */
	config: { factory: Omit<Factory, "baseCheck" | "mainFailing" | "dayOut">; playbook: Playbook };
	/**
	 * A trial (SF21): a real run of one item with no way to publish, which ends at a local preview. It isn't one of the
	 * line's jobs (`Factories.trials`, not `jobs`) until you activate with it (`carried`).
	 */
	trial?: true;
	/** It began as a trial: when it joined the line, the commit its evidence was made on, and why it was checked again, if it was. */
	carried?: { at: string; head: string; again?: string[] };
	item: QueueItem;
	/** It's an initiative (SF50): its approved plan's jobs. `oneJob`: you asked for one job instead, so it plans no more. */
	initiative?: { parts: InitiativePart[] };
	oneJob?: true;
	status: JobStatus;
	/** The station it's at (or ended at). */
	station: string;
	steps: StepResult[];
	worktree?: string;
	branch?: string;
	/** `job.md` in the job's folder, and when you approved it (SF7). */
	/** `commit`: the one it was written on, which its commands may name. */
	/** `byItself`: the factory approved it (SF51) and you haven't changed it since, so Ship shows it with the evidence. */
	brief?: { path: string; approvedAt?: string; byItself?: true; requirements: number; commit?: string };
	/** What Research and Design wrote (SF45), in the job's folder: the stations after them read it. `approvedAt`: you said yes to it. */
	notes?: { station: string; path: string; at: string; approvedAt?: string }[];
	evidence: Evidence[];
	/** What the job changed against its base, per file, as Check last saw it (the Ship card's "3 files +86 −12"). */
	diff?: { path: string; added: number; removed: number }[];
	/** The files it changes, as last looked at in its worktree while it works (SF23). */
	touches?: string[];
	/** What of it is worth a closer look (SF44). None: Check hasn't seen it, or did before there was one. */
	look?: JobLook;
	/** Tests that existed on the base and the job changed: first on the Ship card (SF9). */
	testsChanged: string[];
	/** Reproduce's test files and the commit they were proved on (SF8): if Fix changes them, the Ship card says so. */
	reproduction?: { commit: string; files: string[] };
	/** What you answered when Triage or Specify asked (SF6): the stations after read it with the item. */
	answers?: { question: string; answer: string }[];
	/** The commit its Research gathered up to (SF47): the next one looks from there. */
	gathered?: string;
	/** It ended because there was nothing to do this time (SF47): `declined`, with why. */
	nothing?: true;
	returns: number;
	pr?: { number: number; url: string; head: string; draft: boolean };
	/** GitHub's checks on the head (SF12), while it waits for CI and on the Ship card. */
	ci?: CiState;
	/** Comments on the pull request from the repository's people (SF12), newest last; Send back can carry them. */
	prComments?: PrComment[];
	/** How far the base moved past the job's base commit when the Ship gate was shown (SF13): Merge becomes Update and merge. */
	baseMoved?: { head: string; commits: number };
	/** Review's verdict still holds after Update and merge, when the job's own diff didn't change (SF13): the commit it was made on. */
	reviewStands?: string;
	/** The merge commit, once Piopio merged it (SF12). */
	merged?: { sha: string; method: string };
	/** The factory merged it, or is about to (Lights out, SF56). */
	mergedItself?: true;
	/** It's taking the base in to merge itself: the others of its line wait their turn (SF13). */
	merging?: true;
	/** What each Review had to tell you, by station, where nobody reads the change before its merge (SF56). */
	remarks?: Record<string, string[]>;
	/** Who merged it on GitHub, when it wasn't merged from Piopio. */
	mergedBy?: string;
	/** Its merge was undone (SF52): when, by which commit and pull request, or because you said so. */
	reverted?: { at: string; sha?: string; pr?: number; byYou?: true };
	/** What Review said of each of your rules (SF54), the last time it ran. */
	rules?: JobRule[];
	/** What you put right in it (SF51): the brief as you changed it, and what you said when you sent it back. */
	corrections?: Correction[];
	/** When its issue changed on GitHub after the job was made (SF5): the job works from its copy; Re-queue takes the new text. */
	itemChanged?: string;
	/** Its issue ended in its tracker, or left the filter, while the job ran (SF35): why, in words. `itemKept`: you chose to keep going. */
	itemEnded?: string;
	itemKept?: true;
	/** The branch the job's worktree was cut from, and its commit then (the base its evidence compares with). */
	base?: { branch: string; commit: string };
	/** When it was reminded it waits for you (SF22): once per gate, after `WAITING_REMIND_DAYS`. */
	remindedAt?: string;
	/** What Implement's next turn is told: a return's failures (SF10), or your send back. */
	pending?: string;
	/** Writes to the remote, each recorded before it's made and after (SF14): an op with no result is reconciled first. */
	ops: Op[];
	gate?: Gate;
	usd: number;
	turns: number;
	/** Minutes of work so far (SF28), in ms; waiting for you or CI doesn't count. */
	workMs: number;
	/** Your minutes on the job (56 §4): time with its gate, brief or diff in front of you. */
	youMs: number;
	/** Why it stopped, was cancelled or failed. */
	why?: string;
	/** Where it failed for good, or used up its returns, and with what error (SF16). */
	failure?: { station: string; name: string; error: string; at: string };
	createdAt: string;
	updatedAt: string;
	endedAt?: string;
};

/**
 * The limits a job works under: its snapshot's, unless the factory's are tighter now (SF1: tighter limits apply at once
 * to every job; looser ones only to new jobs).
 */
export function effectiveLimits(job: Pick<Job, "config">, factory: Pick<Factory, "limits">): Limits {
	const out = { ...job.config.factory.limits };
	for (const k of Object.keys(out) as (keyof Limits)[]) out[k] = Math.min(out[k], factory.limits[k]);
	// The day's is the line's, not the job's: raising it lets the jobs that wait go on (SF16).
	out.perDayUsd = factory.limits.perDayUsd;
	return out;
}

/** A factory's name from its playbook and project: "Issue to PR in piopio". */
export const factoryName = (playbook: string, project: string) => `${playbook} in ${project}`;
