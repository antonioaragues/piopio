/**
 * Factories (docs/spec/56): the `factories.*` methods and the `factory.changed` event. index.ts spreads them into
 * `methods` and `notifications`; their handlers are packages/engine/src/handlers/factories.ts. The engine's own types
 * are packages/engine/src/factories/model.ts: a view here is what the app reads of them.
 */
import { Type, type Static, type TSchema } from "typebox";
import { literals, named } from "./schema-kit.js";

export const FactoryStationKind = named("FactoryStationKind", literals("triage", "research", "specify", "design", "implement", "check", "review", "ship"));
export type FactoryStationKind = Static<typeof FactoryStationKind>;

/** What a station's kind allows (SF3), Setup's chips: only Implement edits, only Ship pushes. */
export const FactoryCapability = named("FactoryCapability", literals("read", "edit", "bash", "push"));

export const FactoryStation = named("FactoryStation", Type.Object({
	id: Type.String(),
	name: Type.String(),
	kind: FactoryStationKind,
	does: Type.String({ description: "A few words for Setup's row: “Writes the brief”" }),
	instructions: Type.String(),
	gate: Type.Optional(Type.Boolean({ description: "It asks you before the job goes on (Setup's “Asks you”)" })),
	/** Bug fixer's Reproduce (SF8): it writes only a test, which has to fail before the fix. */
	reproduces: Type.Optional(Type.Boolean()),
	/** A Research that starts from facts Piopio gathers at no cost, and may find nothing to do (SF47). */
	gathers: Type.Optional(literals("outdated", "untested", "merged")),
	/** An Implement that may change only these files (SF47). */
	only: Type.Optional(literals("tests", "docs")),
	allows: Type.Array(FactoryCapability),
	/** It runs no model (Check, Ship): no runtime to pick. */
	code: Type.Boolean(),
	runtime: Type.Optional(Type.String({ description: "A model id or a coding agent; none: the project's Build role" })),
	outputCap: Type.Optional(Type.Integer()),
}));
export type FactoryStation = Static<typeof FactoryStation>;

/** A station in the line editor (SF45): one the line has, by its `id`, or a new one. Its place in the list is its place in the line. */
export const FactoryStationDraft = named("FactoryStationDraft", Type.Object({
	id: Type.Optional(Type.String()),
	name: Type.String(),
	kind: FactoryStationKind,
	does: Type.Optional(Type.String()),
	instructions: Type.String(),
	gate: Type.Optional(Type.Boolean()),
	reproduces: Type.Optional(Type.Boolean()),
}));
export type FactoryStationDraft = Static<typeof FactoryStationDraft>;

/** Instructions of one station with a Reproduce in the line, and without: unedited ones change when it comes or goes (SF45). */
export const FactoryPairedText = named("FactoryPairedText", Type.Object({ reproduce: Type.String(), general: Type.String() }));

const scheduleFields = {
	every: literals("day", "weekday", "week", "month"),
	day: Type.Optional(Type.Integer({ description: "Of the week (0, Sunday, to 6) or of the month (1 to 28)" })),
	at: Type.String({ description: "HH:MM, in `tz`" }),
	what: Type.String({ description: "What goes in the queue each time" }),
};
/** The same item in the queue every so often (SF46). `tz`: this Mac's, without it. */
export const FactorySchedule = named("FactorySchedule", Type.Object({ ...scheduleFields, tz: Type.Optional(Type.String()) }));
export type FactorySchedule = Static<typeof FactorySchedule>;
/** The same as the factory has it. `next`: epoch ms; `skipped`: the last time it was due with the one before still under way. */
export const FactoryScheduleOn = named("FactoryScheduleOn", Type.Object({ ...scheduleFields, tz: Type.String(), since: Type.String(), next: Type.Number(), skipped: Type.Optional(Type.String()) }));

/** An automation whose findings are work here (SF48). `auto`: one that starts at a time, whose findings start without your Accept. */
export const FactoryAutomation = named("FactoryAutomation", Type.Object({ id: Type.String(), auto: Type.Optional(Type.Boolean()) }));
export type FactoryAutomation = Static<typeof FactoryAutomation>;

export const FactoryPlaybook = named("FactoryPlaybook", Type.Object({
	ref: Type.String({ description: "builtin:<name>, or the library skill's name" }),
	name: Type.String(),
	description: Type.String(),
	builtIn: Type.Boolean(),
	/** The GitHub label its issues usually carry (“bug”), Setup's suggestion. */
	label: Type.Optional(Type.String()),
	/** The work a new factory with it starts with. */
	schedule: Type.Optional(FactorySchedule),
	stations: Type.Array(FactoryStation),
}));
export type FactoryPlaybook = Static<typeof FactoryPlaybook>;

export const FactoryLimits = named("FactoryLimits", Type.Object({
	atOnce: Type.Integer(),
	perJobUsd: Type.Number(),
	perDayUsd: Type.Number(),
	jobMinutes: Type.Integer(),
	jobTurns: Type.Integer(),
	waitingForYou: Type.Integer(),
	rounds: Type.Integer(),
	returns: Type.Integer(),
	outputCap: Type.Integer(),
}));
export type FactoryLimits = Static<typeof FactoryLimits>;

/** What you set as worth a closer look (SF44): folders and files, and the lines a diff may have before it's a lot to read. */
export const FactoryLookAt = named("FactoryLookAt", Type.Object({ paths: Type.Array(Type.String()), lines: Type.Integer() }));
export type FactoryLookAt = Static<typeof FactoryLookAt>;

/** Why a job's diff is worth a closer look (SF44). `names`: the dependencies it adds. */
export const FactoryLookReason = named("FactoryLookReason", Type.Object({
	what: literals("ci", "agents", "data", "key", "dependency", "yours", "size"),
	paths: Type.Array(Type.String()),
	names: Type.Optional(Type.Array(Type.String())),
}));

/** What Check saw in the diff: `lines` added and removed, without lock files or generated code. It only informs. */
export const FactoryLook = named("FactoryLook", Type.Object({ lines: Type.Integer(), reasons: Type.Array(FactoryLookReason) }));

export const FactoryBaseCheck = named("FactoryBaseCheck", Type.Object({
	commit: Type.String(),
	at: Type.String(),
	command: Type.String(),
	/** `failed`: the tests it names are broken on the base; `unavailable`: no useful result, so the line doesn't start; `none`: no check. */
	result: literals("passed", "failed", "unavailable", "none"),
	why: Type.Optional(Type.String({ description: "Why it's unavailable, in a line" })),
	ms: Type.Optional(Type.Number()),
	notCovered: Type.Array(Type.Object({ test: Type.String(), why: literals("base", "sandbox"), note: Type.Optional(Type.String()) })),
}));

export const FactoryJobStatus = named("FactoryJobStatus", literals("waiting_accept", "queued", "working", "waiting_you", "waiting_ci", "waiting_jobs", "unverified", "shipped", "declined", "cancelled", "failed"));

/** Where an issue that isn't GitHub's comes from. */
export const FactoryTracker = named("FactoryTracker", literals("linear", "jira"));

/**
 * A factory's last trial, as Setup, All factories and Activate say it (SF21). `done`: it reached its local preview.
 * `earlier`: the factory's setup changed since, so it tried an earlier draft.
 */
export const FactoryTrial = named("FactoryTrial", Type.Object({
	job: Type.String(),
	title: Type.String(),
	issue: Type.Optional(Type.Integer()),
	tracker: Type.Optional(FactoryTracker),
	key: Type.Optional(Type.String()),
	status: FactoryJobStatus,
	done: Type.Boolean(),
	earlier: Type.Boolean(),
	usd: Type.Number(),
	why: Type.Optional(Type.String()),
	at: Type.String(),
}));

export const FactoryPlace = named("FactoryPlace", literals("mac", "server"));
export type FactoryPlace = Static<typeof FactoryPlace>;

/**
 * A factory changing side (SF42). `waiting`: for the jobs under way (`jobs`) to end, and it takes no new ones;
 * `moving`; `unanswered`: the server's answer was lost, so this Mac starts nothing until it hears it; `failed`: it
 * stayed where it was, with why.
 */
export const FactoryMove = named("FactoryMove", Type.Object({
	to: FactoryPlace,
	state: literals("waiting", "moving", "unanswered", "failed"),
	jobs: Type.Optional(Type.Integer()),
	problem: Type.Optional(Type.String()),
	at: Type.String(),
}));
export type FactoryMove = Static<typeof FactoryMove>;

/** A station that runs a model, for the move: the one it has here, and whether your server has it (SF42). */
export const FactoryMoveModel = named("FactoryMoveModel", Type.Object({ station: Type.String(), name: Type.String(), model: Type.String(), there: Type.Boolean() }));

/**
 * Before a factory moves: what goes, what's missing on the other side (`needs`: each with where it's solved) and the
 * jobs under way, which end first or are cancelled. Nothing moves.
 */
export const FactoryMoveReview = named("FactoryMoveReview", Type.Object({
	to: FactoryPlace,
	/** What goes, a line each: the queue, the intake, the limits, the stations, the history. */
	goes: Type.Array(Type.String()),
	needs: Type.Array(Type.Object({ what: literals("server", "update", "workshop", "origin", "github", "trust", "model", "project", "automations", "linear", "jira"), text: Type.String() })),
	jobs: Type.Array(Type.Object({ id: Type.String(), title: Type.String(), status: FactoryJobStatus })),
	models: Type.Array(FactoryMoveModel),
	/** The models your server offers, for a station whose own isn't there. */
	offered: Type.Array(Type.String()),
}));
export type FactoryMoveReview = Static<typeof FactoryMoveReview>;

/**
 * A factory between your Mac and your server: plain data the other side's engine checks as it reads it. `factory`,
 * `queue`, `intake`, `jobs` (ended ones, without their files) and `playbook` (a copy of yours) are the engine's records.
 */
export const FactoryPack = named("FactoryPack", Type.Object({
	factory: Type.Record(Type.String(), Type.Unknown()),
	queue: Type.Array(Type.Unknown()),
	intake: Type.Optional(Type.Unknown()),
	jobs: Type.Array(Type.Unknown()),
	playbook: Type.Optional(Type.Unknown()),
	/** What Look back has read and proposes (SF55), as it's kept. */
	lookBack: Type.Optional(Type.Unknown()),
	/** Your rules for Review (SF54), as they're kept. */
	rules: Type.Optional(Type.Unknown()),
	/** Your scenarios (SF11), as they're kept. */
	scenarios: Type.Optional(Type.Unknown()),
	/** Conversations its jobs had there, to fetch one by one (`factories.conversation`). */
	conversations: Type.Optional(Type.Array(Type.String())),
}));
export type FactoryPack = Static<typeof FactoryPack>;

/** Its base branch fails on GitHub: the commit, and the checks that failed (SF16). */
export const FactoryMainFailing = named("FactoryMainFailing", Type.Object({
	what: Type.Literal("main"),
	branch: Type.String(),
	commit: Type.String(),
	checks: Type.Array(Type.Object({ name: Type.String(), url: Type.Optional(Type.String()) })),
	url: Type.Optional(Type.String()),
}));

/** Why the line is on hold (SF16). It goes on by itself once that's over; `until`, epoch ms, when it's known. */
export const FactoryHold = named("FactoryHold", Type.Object({
	what: literals("main", "budget", "plan"),
	/** `main`. */
	branch: Type.Optional(Type.String()),
	commit: Type.Optional(Type.String()),
	checks: Type.Optional(Type.Array(Type.Object({ name: Type.String(), url: Type.Optional(Type.String()) }))),
	url: Type.Optional(Type.String()),
	/** `budget`: the day's. */
	usd: Type.Optional(Type.Number()),
	/** `plan`: “Claude”; `credits`: an account paid per use, not a plan. */
	who: Type.Optional(Type.String()),
	credits: Type.Optional(Type.Boolean()),
	until: Type.Optional(Type.Number()),
}));

/** Three jobs in a row that failed at one step with the same error (SF16): what stopped the line. */
export const FactoryFailures = named("FactoryFailures", Type.Object({
	station: Type.String(),
	name: Type.String(),
	error: Type.String(),
	jobs: Type.Array(Type.Object({ id: Type.String(), title: Type.String(), issue: Type.Optional(Type.Integer()), key: Type.Optional(Type.String()) })),
}));

const Named = Type.Object({ id: Type.String(), name: Type.String() });
/**
 * Issues from Linear or Jira as a source (SF32): a team's (in Jira a project's), narrowed by a label, a state or a person. `maxEstimate`: a larger one
 * is left out. `move`: the state its issue goes to when the job starts, when its pull request opens and when it's
 * merged; `comment`: one comment kept with where the job is (SF34). `account`: the workspace; the connected one, without it.
 */
const trackerFields = {
	account: Type.Optional(Type.String()),
	team: Named,
	label: Type.Optional(Type.String()),
	state: Type.Optional(Named),
	assignee: Type.Optional(Named),
	/** Jira only: a query of your own, used as you typed it, in place of the label, the state and the person. The project still gives the site and its statuses. */
	jql: Type.Optional(Type.String()),
	maxEstimate: Type.Optional(Type.Number()),
	move: Type.Optional(Type.Object({ started: Type.Optional(Named), review: Type.Optional(Named), done: Type.Optional(Named) })),
	comment: Type.Optional(Type.Literal(true)),
};
export const FactoryTrackerSource = named("FactoryTrackerSource", Type.Object(trackerFields));
/**
 * A GitHub Projects board its GitHub issues move on (SF34): a single-select field of the board (its Status, as a rule) and
 * the option for when the job starts, when its pull request opens and when it's merged. Only an issue already on the
 * board moves, never back to an earlier option.
 */
export const FactoryBoard = named("FactoryBoard", Type.Object({ project: Named, field: Named, move: Type.Object({ started: Type.Optional(Named), review: Type.Optional(Named), done: Type.Optional(Named) }) }));
export type FactoryBoard = Static<typeof FactoryBoard>;
export type FactoryTrackerSource = Static<typeof FactoryTrackerSource>;
/** The same as the factory has it; `since`: when it was turned on. */
export const FactoryTrackerOn = named("FactoryTrackerOn", Type.Object({ ...trackerFields, since: Type.String() }));

export const Factory = named("Factory", Type.Object({
	id: Type.String(),
	project: Type.String(),
	projectName: Type.String(),
	name: Type.String(),
	playbook: FactoryPlaybook,
	state: literals("draft", "active", "stopped"),
	stoppedWhy: Type.Optional(Type.String()),
	stoppedAt: Type.Optional(Type.String()),
	/** It stopped by itself; none when you stopped it. */
	failures: Type.Optional(FactoryFailures),
	hold: Type.Optional(FactoryHold),
	/** Its base branch fails and you said Start Anyway. */
	startedAnyway: Type.Optional(Type.Boolean()),
	preset: literals("supervised", "hands_off", "lights_out"),
	/** Where it runs (SF42): this Mac, or your server. One side at a time. */
	place: FactoryPlace,
	/** Grows each time it changes side: of two engines that know it, the one with the higher number is right. */
	turn: Type.Optional(Type.Integer()),
	/** Changing side now, or asked to, or why it couldn't. */
	move: Type.Optional(FactoryMove),
	/** It runs on your server and this Mac can't read it: what's shown is as it was at `since`. Nothing starts here by itself. */
	away: Type.Optional(Type.Object({ since: Type.String(), why: literals("unreachable", "gone"), text: Type.String() })),
	limits: FactoryLimits,
	keepAwake: Type.Optional(Type.Boolean()),
	/** A revert turned Lights out off (SF56): of which job, and whether you were told. */
	lightsOff: Type.Optional(Type.Object({ at: Type.String(), job: Type.String(), title: Type.String(), pr: Type.Optional(Type.Integer()), seen: Type.Optional(Type.Boolean()) })),
	/** What to look at closely before a merge (SF44); none from an engine before it. */
	look: Type.Optional(FactoryLookAt),
	/** Open GitHub issues with this label, and Linear's and Jira's, as sources (SF4 a, SF32); `since`: when each was turned on. */
	sources: Type.Optional(Type.Object({ github: Type.Optional(Type.Object({ label: Type.String(), since: Type.String(), board: Type.Optional(FactoryBoard) })), linear: Type.Optional(FactoryTrackerOn), jira: Type.Optional(FactoryTrackerOn), schedule: Type.Optional(FactoryScheduleOn), automations: Type.Optional(Type.Array(FactoryAutomation)) })),
	baseCheck: Type.Optional(FactoryBaseCheck),
	/** The check on the base is running now. */
	checkingBase: Type.Boolean(),
	/** Jobs waiting for your decision (the sidebar's count, SF24), working, and items in the queue. */
	waiting: Type.Integer(),
	working: Type.Integer(),
	queued: Type.Integer(),
	/** Why it can't start a job now (“Waiting for you: 3 decisions before the next job”), or nothing. */
	whyNotStart: Type.Optional(Type.String()),
	/**
	 * The jobs at each station that has any (All factories' dots, 56 §5.1): waiting for you, working, or `held` there
	 * without working (queued again, waiting for CI).
	 */
	stationJobs: Type.Array(Type.Object({ station: Type.String(), waiting: Type.Integer(), working: Type.Integer(), held: Type.Integer() })),
	/** The last thing it did: a job that ended, or a station that did its part (`summary`: what it did). */
	last: Type.Optional(Type.Object({ job: Type.String(), title: Type.String(), issue: Type.Optional(Type.Integer()), key: Type.Optional(Type.String()), what: literals("shipped", "declined", "cancelled", "failed", "station"), summary: Type.Optional(Type.String()), at: Type.String() })),
	/** Its last trial (SF21), which isn't one of its jobs. */
	trial: Type.Optional(FactoryTrial),
	/** Jobs shipped since Monday, in local time. */
	shippedThisWeek: Type.Integer(),
	spentTodayUsd: Type.Number(),
	/** When the day's budget starts again: the next local midnight, epoch ms. */
	nextResetAt: Type.Number(),
	createdAt: Type.String(),
	updatedAt: Type.String(),
}));
export type Factory = Static<typeof Factory>;

export const FactoryItem = named("FactoryItem", Type.Object({
	id: Type.String(),
	title: Type.String(),
	body: Type.String(),
	/** `initiative`: a part of one (SF50); `part` says which, of which job. */
	source: literals("queue", "initiative", "schedule", "automation", "conversation", "spec", "github", "linear", "jira"),
	spec: Type.Optional(Type.Object({ file: Type.String(), phase: Type.String() })),
	conversation: Type.Optional(Type.String()),
	/** The run that found it (SF48): its automation, and `conversation` in `agent`, or Piopio's. `outside`: it read what others send. */
	automation: Type.Optional(Type.Object({ id: Type.String(), name: Type.String(), run: Type.String(), conversation: Type.Optional(Type.String()), agent: Type.Optional(Type.String()), outside: Type.Boolean() })),
	part: Type.Optional(Type.Object({ of: Type.String(), n: Type.Integer() })),
	addedAt: Type.String(),
	requeueOf: Type.Optional(Type.String()),
	/**
	 * An issue (SF5): `trusted` when its author is one of the repository's people, or a member of the workspace; outsiders'
	 * comments left out, counted. `tracker` and `key` ("ENG-123"): one that isn't GitHub's, with its `priority` there (1, urgent, to
	 * 4, low) and how many images were left out.
	 */
	issue: Type.Optional(Type.Object({ repo: Type.String(), number: Type.Integer(), url: Type.String(), author: Type.String(), trusted: Type.Boolean(), labels: Type.Array(Type.String()), updatedAt: Type.String(), commentsLeftOut: Type.Integer(), tracker: Type.Optional(FactoryTracker), key: Type.Optional(Type.String()), priority: Type.Optional(Type.Integer()), imagesLeftOut: Type.Optional(Type.Integer()), account: Type.Optional(Type.String()) })),
}));
export type FactoryItem = Static<typeof FactoryItem>;

export const FactoryStep = named("FactoryStep", Type.Object({
	station: Type.String(),
	startedAt: Type.String(),
	endedAt: Type.Optional(Type.String()),
	status: literals("working", "done", "sent_back", "failed", "stopped"),
	summary: Type.Optional(Type.String()),
	conversation: Type.Optional(Type.String()),
	usd: Type.Optional(Type.Number()),
	turns: Type.Optional(Type.Integer()),
	ms: Type.Optional(Type.Number()),
	/** Done in its trial, before it joined the line (SF21). */
	trial: Type.Optional(Type.Boolean()),
}));

/** How a scenario's command went on the base (SF11). */
export const FactoryScenarioTry = named("FactoryScenarioTry", Type.Object({
	commit: Type.String(),
	at: Type.String(),
	result: literals("passed", "failed", "unverified"),
	observed: Type.Optional(Type.String()),
	ms: Type.Number(),
	output: Type.String(),
}));
export type FactoryScenarioTry = Static<typeof FactoryScenarioTry>;

/** A check you keep that the agents writing the code never see (SF11). */
export const FactoryScenario = named("FactoryScenario", Type.Object({
	id: Type.String({ description: "“S1”" }),
	name: Type.String(),
	happens: Type.String(),
	expected: Type.String({ description: "What an agent is told if it fails, with what was seen" }),
	command: Type.String(),
	critical: Type.Optional(Type.Boolean()),
	tried: Type.Optional(FactoryScenarioTry),
}));
export type FactoryScenario = Static<typeof FactoryScenario>;

export const FactoryEvidence = named("FactoryEvidence", Type.Object({
	requirement: Type.String({ description: "The brief's number, or “project” for the project's check, “reproduction” for the test that failed before the fix, or a scenario's ID (“S1”)" }),
	how: Type.String(),
	command: Type.String(),
	commit: Type.String(),
	exit: Type.Integer(),
	tests: Type.Optional(Type.Array(Type.Object({ name: Type.String(), result: literals("passed", "failed", "skipped") }))),
	/** How many tests it ran, by the runner's own totals, where it prints them. */
	counts: Type.Optional(Type.Object({ passed: Type.Integer(), failed: Type.Integer(), skipped: Type.Integer() })),
	failedOnBase: Type.Optional(Type.Boolean()),
	/** A scenario of yours (SF11): its name, whether a failure sends the job back, and what it saw. */
	scenario: Type.Optional(Type.Object({ name: Type.String(), critical: Type.Optional(Type.Boolean()), observed: Type.Optional(Type.String()), told: Type.Optional(Type.String({ description: "What Implement was told of this failure" })), caught: Type.Optional(Type.Boolean({ description: "It failed earlier in this job, and was sent back" })) })),
	result: literals("passed", "failed", "unverified", "not_covered"),
	/** The project's check: failed tests listed as not covered here, which don't fail the job. */
	excused: Type.Optional(Type.Array(Type.String())),
	/** Why it isn't proved, where there's more to say than its result. */
	why: Type.Optional(Type.String()),
	output: Type.String(),
	attempts: Type.Integer(),
}));

/** A gate waiting for your answer (SF29): what it's about, the head it was shown on, and the answers allowed. */
export const FactoryGate = named("FactoryGate", Type.Object({
	id: Type.String(),
	station: Type.String(),
	/**
	 * `limit`: its time, turns or dollars ran out; `unsure`: a write to GitHub may or may not have happened; `clarify`:
	 * the item needs an answer (`question`); `split`: it holds several jobs (`parts`); `reproduce`: no test shows the bug;
	 * `trial`: a trial's local preview; `note`: a Research or Design that asks you (`said`: its first sentence);
	 * `item_ended`: its issue was cancelled, completed or taken out in its tracker while the job ran (SF35). An
	 * initiative's (SF50): `plan`, with the `problems` that stop it from being approved; `part`, one of its jobs ended
	 * without merging (`said`: why); `whole`, all of them merged and the whole doesn't work yet.
	 */
	kind: literals("brief", "note", "ship", "returns_used", "limit", "unsure", "accept", "clarify", "split", "reproduce", "trial", "item_ended", "plan", "part", "whole"),
	title: Type.String({ description: "“The brief is ready · 4 requirements”" }),
	head: Type.Optional(Type.String()),
	question: Type.Optional(Type.String()),
	options: Type.Optional(Type.Array(Type.String())),
	parts: Type.Optional(Type.Array(Type.String())),
	problems: Type.Optional(Type.Array(Type.String())),
	because: Type.Optional(Type.Array(Type.String({ description: "A brief's, in Hands-off, or a merge's, in Lights out: why it asks you after all" }))),
	part: Type.Optional(Type.Integer()),
	said: Type.Optional(Type.String({ description: "What Implement answered last, when a check kept failing; a note's first sentence" })),
	hash: Type.String(),
	answers: Type.Array(Type.String()),
	at: Type.String(),
}));

/** One of an initiative's jobs (SF50). `state`: `ended`, its job finished without merging; the rest of its fields are its job's. */
export const FactoryPart = named("FactoryPart", Type.Object({
	n: Type.Integer(),
	title: Type.String(),
	text: Type.Optional(Type.String()),
	after: Type.Array(Type.Integer({ description: "The parts it waits for" })),
	tests: Type.Optional(Type.Array(Type.Integer({ description: "The whole's requirements whose checks it writes" }))),
	state: literals("waiting", "ready", "queued", "under_way", "merged", "ended", "dropped"),
	dropped: Type.Optional(Type.Boolean()),
	fix: Type.Optional(Type.Boolean({ description: "You added it when the whole didn't work" })),
	job: Type.Optional(Type.String()),
	status: Type.Optional(FactoryJobStatus),
	station: Type.Optional(Type.String({ description: "Its job's station, by name" })),
	pr: Type.Optional(Type.Integer()),
}));
export type FactoryPart = Static<typeof FactoryPart>;

/** A rule of yours for Review (SF54), kept in Piopio for every factory of the project. */
export const FactoryRule = named("FactoryRule", Type.Object({
	id: Type.String({ description: "“R1”" }),
	text: Type.String(),
	sends: Type.Optional(Type.Boolean({ description: "Breaking it sends the job back; without it, you're told at Ship" })),
	at: Type.String(),
	from: Type.Optional(Type.Integer({ description: "Look back proposed it, from this many jobs" })),
	caught: Type.Optional(Type.Integer({ description: "In how many jobs it caught something" })),
}));
export type FactoryRule = Static<typeof FactoryRule>;

/** Your rules, and what the repository's own `REVIEW.md` lists, which only tells you. */
export const FactoryRules = named("FactoryRules", Type.Object({ list: Type.Array(FactoryRule), file: Type.Array(Type.String()) }));
export type FactoryRules = Static<typeof FactoryRules>;

/** What a factory proposes from what you put right (SF55). Nothing changes until you save it. */
export const FactorySuggestion = named("FactorySuggestion", Type.Object({
	id: Type.String({ description: "“L1”" }),
	at: Type.String(),
	kind: literals("rule", "lesson", "instructions", "test", "scenario"),
	text: Type.String({ description: "The rule, the lesson, what the step is told, or the test's or the scenario's name" }),
	why: Type.String(),
	from: Type.Array(Type.Object({ job: Type.String(), what: literals("brief", "note", "send_back", "comment", "reverted") })),
	step: Type.Optional(Type.String({ description: "instructions: the step's name" })),
	body: Type.Optional(Type.String({ description: "test: what the job is asked" })),
	happens: Type.Optional(Type.String()),
	expected: Type.Optional(Type.String()),
	command: Type.Optional(Type.String()),
	/** scenario: how its command went on the code that was undone, and on the base. None: it has no command that caught it. */
	tried: Type.Optional(Type.Object({ reverted: literals("passed", "failed", "unverified"), main: literals("passed", "failed", "unverified") })),
}));
export type FactorySuggestion = Static<typeof FactorySuggestion>;

/** The last look back with something to propose: over how many jobs, and what it cost. */
export const FactoryLookBack = named("FactoryLookBack", Type.Object({ at: Type.String(), jobs: Type.Integer(), usd: Type.Number(), list: Type.Array(FactorySuggestion) }));
export type FactoryLookBack = Static<typeof FactoryLookBack>;

/** What Review said of a rule in a job. `file`: it's from `REVIEW.md`. `caught`: it sent the job back once, and holds now. */
export const FactoryJobRule = named("FactoryJobRule", Type.Object({
	id: Type.String(),
	text: Type.String(),
	sends: Type.Optional(Type.Boolean()),
	file: Type.Optional(Type.Boolean()),
	result: literals("holds", "broken", "unsaid"),
	path: Type.Optional(Type.String()),
	line: Type.Optional(Type.Integer()),
	what: Type.Optional(Type.String()),
	caught: Type.Optional(Type.Boolean()),
}));

const FactoryPeriod = named("FactoryPeriod", Type.Object({
	ended: Type.Integer(),
	shipped: Type.Integer(),
	youMs: Type.Number({ description: "Your time on the shipped ones, all together" }),
	usd: Type.Number({ description: "What the shipped ones cost, all together" }),
	firstTime: Type.Integer({ description: "Shipped with nothing sent back" }),
	reverted: Type.Integer(),
}));

/** How it did over the last four weeks, beside the four before (SF53): on top of History. */
export const FactoryFigures = named("FactoryFigures", Type.Object({
	now: FactoryPeriod,
	before: FactoryPeriod,
	/** Why jobs went back, the most frequent first: a station's name, CI, or you. */
	returns: Type.Array(Type.Object({ who: Type.String(), you: Type.Optional(Type.Boolean()), n: Type.Integer() })),
	unshipped: Type.Object({ ended: Type.Object({ declined: Type.Optional(Type.Integer()), cancelled: Type.Optional(Type.Integer()), failed: Type.Optional(Type.Integer()) }), n: Type.Integer(), usd: Type.Number() }),
}));
export type FactoryFigures = Static<typeof FactoryFigures>;

export const FactoryJob = named("FactoryJob", Type.Object({
	id: Type.String(),
	factory: Type.String(),
	item: FactoryItem,
	/** A trial (SF21): it publishes nothing, and ends at a local preview. `earlierDraft`: the setup changed since it was made. */
	trial: Type.Optional(Type.Boolean()),
	earlierDraft: Type.Optional(Type.Boolean()),
	/** It began as a trial: when it joined the line, the commit tried, and why it was checked again, if it was. */
	carried: Type.Optional(Type.Object({ at: Type.String(), head: Type.String(), again: Type.Optional(Type.Array(Type.String())) })),
	/**
	 * It's an initiative (SF50), or would be once you approve its plan (`approved`): its jobs, what they and it spent, your
	 * time on them all, and the most the plan's jobs can spend.
	 */
	initiative: Type.Optional(Type.Object({ approved: Type.Boolean(), parts: Type.Array(FactoryPart), usd: Type.Number(), youMs: Type.Number(), mostUsd: Type.Number() })),
	/** It's a part of one: its job, and which of how many. */
	partOf: Type.Optional(Type.Object({ job: Type.String(), title: Type.String(), n: Type.Integer(), of: Type.Integer() })),
	status: FactoryJobStatus,
	station: Type.String(),
	/** The line the job runs, from its snapshot (SF1). */
	stations: Type.Array(FactoryStation),
	steps: Type.Array(FactoryStep),
	branch: Type.Optional(Type.String()),
	worktree: Type.Optional(Type.String()),
	/** `byItself`: the factory approved it (SF51), so you haven't read it. */
	brief: Type.Optional(Type.Object({ path: Type.String(), approvedAt: Type.Optional(Type.String()), byItself: Type.Optional(Type.Boolean()), requirements: Type.Integer() })),
	/** What Research and Design wrote (SF45): read each with `factories.file`. `approvedAt`: you approved it. */
	notes: Type.Optional(Type.Array(Type.Object({ station: Type.String(), path: Type.String(), at: Type.String(), approvedAt: Type.Optional(Type.String()) }))),
	/** It ended because there was nothing to do this time (SF47): `declined`, with why. */
	nothing: Type.Optional(Type.Boolean()),
	evidence: Type.Array(FactoryEvidence),
	testsChanged: Type.Array(Type.String()),
	/** The test files that reproduce the bug, and the commit they were proved on (SF8). */
	reproduction: Type.Optional(Type.Object({ commit: Type.String(), files: Type.Array(Type.String()) })),
	/** What you answered when Triage or Specify asked (SF6). */
	answers: Type.Optional(Type.Array(Type.Object({ question: Type.String(), answer: Type.String() }))),
	/** What the job changed against its base, per file (binary files count 0). */
	diff: Type.Optional(Type.Array(Type.Object({ path: Type.String(), added: Type.Integer(), removed: Type.Integer() }))),
	look: Type.Optional(FactoryLook),
	/** Unfinished jobs of the project that change files this one changes too (SF23), the ones that share most first. */
	sameFiles: Type.Optional(Type.Array(Type.Object({ job: Type.String(), factory: Type.String(), title: Type.String(), issue: Type.Optional(Type.Integer()), key: Type.Optional(Type.String()), files: Type.Array(Type.String()), station: Type.String(), status: FactoryJobStatus }))),
	/** At Ship, while its base branch fails on GitHub: it can't be merged (SF16). */
	mainFailing: Type.Optional(FactoryMainFailing),
	returns: Type.Integer(),
	pr: Type.Optional(Type.Object({ number: Type.Integer(), url: Type.String(), head: Type.String(), draft: Type.Boolean() })),
	/** GitHub's checks on the head (SF12): read while it waits for CI, and on the Ship card. */
	ci: Type.Optional(Type.Object({
		head: Type.String(),
		summary: literals("pending", "passing", "failing", "none"),
		checks: Type.Array(Type.Object({ name: Type.String(), conclusion: Type.Optional(Type.String()), url: Type.Optional(Type.String()) })),
		since: Type.String(),
		at: Type.String(),
	})),
	/** Comments on the pull request from the repository's people (SF12): on the Ship card; Send back can carry them. */
	prComments: Type.Optional(Type.Array(Type.Object({ author: Type.String(), body: Type.String(), at: Type.String(), url: Type.Optional(Type.String()), path: Type.Optional(Type.String()) }))),
	/** How far the base moved when the Ship gate was shown (SF13): Merge becomes Update and merge. */
	baseMoved: Type.Optional(Type.Object({ head: Type.String(), commits: Type.Integer() })),
	/** The commit Review's verdict was made on, when it still holds after Update and merge (SF13). */
	reviewStands: Type.Optional(Type.String()),
	/** The merge commit, once Piopio merged it (SF12). */
	merged: Type.Optional(Type.Object({ sha: Type.String(), method: Type.String() })),
	/** What Review said of each rule (SF54), the last time it ran. */
	rules: Type.Optional(Type.Array(FactoryJobRule)),
	/** Remarks Review left for you, per review station (SF56): an empty list means Review explicitly found nothing. */
	remarks: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String()))),
	/** The factory merged it by itself (SF56). */
	mergedItself: Type.Optional(Type.Boolean()),
	/** Its merge was undone (SF52): by which commit and pull request, or because you marked it (`byYou`). */
	reverted: Type.Optional(Type.Object({ at: Type.String(), sha: Type.Optional(Type.String()), pr: Type.Optional(Type.Integer()), byYou: Type.Optional(Type.Boolean()) })),
	/** Who merged it on GitHub, when it wasn't merged from Piopio. */
	mergedBy: Type.Optional(Type.String()),
	/** When its issue changed on GitHub after the job was made (SF5): it works from its copy; Re-queue takes the new text. */
	itemChanged: Type.Optional(Type.String()),
	/** Its issue ended in its tracker, or left the filter, in words (SF35). `itemKept`: you chose to keep going. */
	itemEnded: Type.Optional(Type.String()),
	itemKept: Type.Optional(Type.Boolean()),
	base: Type.Optional(Type.Object({ branch: Type.String(), commit: Type.String() })),
	/** Writes to GitHub, each recorded before and after it's made (Stop's “anything already sent”). */
	ops: Type.Array(Type.Object({ id: Type.String(), what: literals("push", "pr", "close", "ready", "merge", "comment"), at: Type.String(), result: Type.Optional(Type.String()), doneAt: Type.Optional(Type.String()) })),
	gate: Type.Optional(FactoryGate),
	/** The limits it works under: its snapshot's, or the factory's where they're tighter now (SF1). */
	limits: FactoryLimits,
	usd: Type.Number(),
	turns: Type.Integer(),
	workMs: Type.Number(),
	/** Your time with it in front of you: its gate, brief or diff on screen while you were at the Mac (56 §4). */
	youMs: Type.Number(),
	why: Type.Optional(Type.String()),
	/** When it was reminded it waits for you (after 7 days at a gate; cancelled after 30). */
	remindedAt: Type.Optional(Type.String()),
	createdAt: Type.String(),
	updatedAt: Type.String(),
	endedAt: Type.Optional(Type.String()),
}));
export type FactoryJob = Static<typeof FactoryJob>;

/** One issue the intake saw (SF4 a): in the backlog, skipped by the code filter with why, taken, declined by you or Triage, or asked about on GitHub. */
export const FactoryIntakeEntry = named("FactoryIntakeEntry", Type.Object({
	tracker: Type.Optional(FactoryTracker),
	key: Type.Optional(Type.String()),
	number: Type.Integer(),
	title: Type.String(),
	url: Type.String(),
	author: Type.String(),
	trusted: Type.Boolean(),
	state: literals("backlog", "skipped", "taken", "declined", "asked"),
	why: Type.Optional(Type.String()),
	job: Type.Optional(Type.String()),
	/** At the last look it wasn't open with the label any more: nothing to take. */
	closed: Type.Optional(Type.Boolean()),
	seenAt: Type.String(),
	updatedAt: Type.String(),
}));

export const FactoryIntake = named("FactoryIntake", Type.Object({
	tracker: Type.Optional(FactoryTracker),
	/** The GitHub label, or a tracker's filter in words. */
	label: Type.String(),
	since: Type.String(),
	primed: Type.Boolean(),
	lookedAt: Type.Optional(Type.String()),
	/** Why the last look failed (a sign-in, GitHub not answering). */
	error: Type.Optional(Type.String()),
	/** It failed because the app needs you to sign in again. */
	signIn: Type.Optional(Type.Boolean()),
	entries: Type.Array(FactoryIntakeEntry),
}));

/** What Preview matches says of an issue (SF20): it'd go in the queue, it'd wait for your Accept, or it's skipped, with why. */
export const FactoryMatch = named("FactoryMatch", Type.Object({
	tracker: Type.Optional(FactoryTracker),
	key: Type.Optional(Type.String()),
	number: Type.Integer(),
	title: Type.String(),
	url: Type.String(),
	author: Type.String(),
	status: literals("eligible", "needs_acceptance", "skipped"),
	why: Type.Optional(Type.String()),
	updatedAt: Type.String(),
}));

/** Something a draft needs before it can be activated (SF19). `what`: where it's fixed. */
export const FactoryMissing = named("FactoryMissing", Type.Object({ what: literals("project", "trust", "origin", "github", "playbook", "packages", "linear", "jira"), text: Type.String() }));

/** What stops a trial (SF21), each with where it's fixed: a draft's own needs, or the sandbox, a station's model, the budget. */
export const FactoryTrialNeed = named("FactoryTrialNeed", Type.Object({ what: literals("project", "trust", "origin", "github", "playbook", "packages", "linear", "jira", "sandbox", "runtime", "budget"), text: Type.String() }));

/** What a trial runs and may cost, before you start it. */
export const FactoryTrialPlan = named("FactoryTrialPlan", Type.Object({
	needs: Type.Array(FactoryTrialNeed),
	/** What it can't show, which doesn't stop it. */
	notes: Type.Array(Type.String()),
	check: Type.Optional(Type.String()),
	setup: Type.Optional(Type.String()),
	mostUsd: Type.Number({ description: "The most it can spend: a job's cap, or what's left of the day's" }),
	minutes: Type.Integer(),
	models: Type.Array(Type.Object({ station: Type.String(), model: Type.String() })),
}));

/** A draft made by asking (§5.4), as its card shows it when it was made. `matches`: the issues it'd take then. */
export const FactoryDraft = named("FactoryDraft", Type.Object({
	id: Type.String(),
	name: Type.String(),
	project: Type.String(),
	playbook: Type.String(),
	stations: Type.Array(Type.String()),
	label: Type.Optional(Type.String()),
	matches: Type.Optional(Type.Integer()),
	/** When its own work comes, for one with a schedule: "every Monday at 09:00". */
	schedule: Type.Optional(Type.String()),
	atOnce: Type.Integer(),
	perJobUsd: Type.Number(),
	perDayUsd: Type.Number(),
}));
export type FactoryDraft = Static<typeof FactoryDraft>;

const id = Type.Object({ id: Type.String() });
/** A factory at one of its turns (SF42). */
const turn = { id: Type.String(), turn: Type.Integer() };

export const factoryMethods = {
	/** Every factory (or one project's), and the playbooks a new one can use. */
	"factories.list": { params: Type.Object({ project: Type.Optional(Type.String()) }), result: Type.Object({ factories: Type.Array(Factory), playbooks: Type.Array(FactoryPlaybook) }) },
	/** One factory with its queue, in the order jobs will start, and its jobs. `missing`: what a draft needs before Activate. */
	"factories.get": { params: id, result: Type.Object({ factory: Factory, queue: Type.Array(FactoryItem), jobs: Type.Array(FactoryJob), missing: Type.Optional(Type.Array(FactoryMissing)), scenarios: Type.Optional(Type.Array(FactoryScenario)), figures: Type.Optional(FactoryFigures), rules: Type.Optional(FactoryRules), lookBack: Type.Optional(FactoryLookBack) }) },
	/** A new draft on a git project (SF19), which runs and reads nothing until it's activated: Issue to PR unless another playbook, Supervised, on this Mac. */
	"factories.create": {
		params: Type.Object({ project: Type.String(), playbook: Type.Optional(Type.String()), name: Type.Optional(Type.String()) }),
		result: Type.Object({ factory: Factory }),
	},
	/** Changes for new jobs; tighter limits reach every job. Editing a built-in playbook's instructions copies it to your library. */
	"factories.update": {
		params: Type.Object({
			id: Type.String(),
			name: Type.Optional(Type.String()),
			limits: Type.Optional(Type.Partial(FactoryLimits)),
			bind: Type.Optional(Type.Array(Type.Object({ station: Type.String(), runtime: Type.Optional(Type.String()), outputCap: Type.Optional(Type.Integer()) }))),
			keepAwake: Type.Optional(Type.Boolean()),
			/** When it asks you, for new jobs (SF51): the brief and the merge, the merge, or neither (SF56): refused until `factories.lightsOut` has nothing missing. */
			preset: Type.Optional(literals("supervised", "hands_off", "lights_out")),
			look: Type.Optional(FactoryLookAt),
			/** GitHub issues with this label as a source, or null to stop reading them (SF4 a). `board`: the Projects board they move on, null for none, left out to keep it. */
			github: Type.Optional(Type.Union([Type.Object({ label: Type.String(), board: Type.Optional(Type.Union([FactoryBoard, Type.Null()])) }), Type.Null()])),
			/** Issues from Linear as a source, or null to stop reading them (SF32). Another filter starts a fresh intake. */
			linear: Type.Optional(Type.Union([FactoryTrackerSource, Type.Null()])),
			/** The same for Jira. */
			jira: Type.Optional(Type.Union([FactoryTrackerSource, Type.Null()])),
			/** The same item every so often, or null to stop (SF46). */
			schedule: Type.Optional(Type.Union([FactorySchedule, Type.Null()])),
			/** The automations whose findings are work here; `[]` for none (SF48). */
			automations: Type.Optional(Type.Array(FactoryAutomation)),
			instructions: Type.Optional(Type.Object({ station: Type.String(), text: Type.String() })),
		}),
		result: Type.Object({ factory: Factory }),
	},
	/**
	 * Preview matches (SF20): every open issue the source would take, with its label or the one you're typing (`label`),
	 * from metadata and the code filter. No model, and nothing is kept. `error`: GitHub couldn't be read. `sample`: a
	 * pasted issue (its title, then its text) and what the filter says of it. `linear`, `jira`: that place only, with these settings.
	 */
	"factories.preview": {
		params: Type.Object({ id: Type.String(), label: Type.Optional(Type.String()), sample: Type.Optional(Type.String()), linear: Type.Optional(FactoryTrackerSource), jira: Type.Optional(FactoryTrackerSource) }),
		result: Type.Object({
			label: Type.Optional(Type.String()),
			matches: Type.Array(FactoryMatch),
			lookedAt: Type.String(),
			error: Type.Optional(Type.String()),
			sample: Type.Optional(Type.Object({ title: Type.String(), status: literals("eligible", "needs_acceptance", "skipped"), why: Type.Optional(Type.String()) })),
		}),
	},
	/**
	 * Activate (SF19): a draft starts taking what matches from now on. What matches already is the backlog; of it, only
	 * `issues` start. Refused, with nothing turned on, when something is missing or a selected issue no longer matches.
	 * `left`: selected issues that couldn't be read in full; they stay in the backlog. `trial`: its finished trial
	 * joins the line with its evidence (SF21), straight to Ship when nothing changed since; `carried` is the job. `refs`:
	 * selected issues from a tracker ("linear:ENG-123").
	 */
	"factories.activate": {
		params: Type.Object({ id: Type.String(), issues: Type.Optional(Type.Array(Type.Integer())), refs: Type.Optional(Type.Array(Type.String())), allOpen: Type.Optional(Type.Boolean()), trial: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ factory: Factory, left: Type.Array(Type.Object({ number: Type.Integer(), tracker: Type.Optional(FactoryTracker), key: Type.Optional(Type.String()), why: Type.String() })), carried: Type.Optional(FactoryJob) }),
	},
	/** What a trial of this draft needs, runs and may spend (SF21). Reads nothing from GitHub. */
	"factories.trial.plan": { params: id, result: Type.Object({ plan: FactoryTrialPlan }) },
	/**
	 * Try one issue (SF21): a real run of `issue` (open, with the draft's label; `ref`: a tracker's, "linear:ENG-123") or of a pasted `text` (its title, then
	 * its text), under a job's limits, with no way to publish. It ends at a local preview; the issue isn't used up.
	 * Cancelling it (`factories.cancel`) discards it.
	 */
	"factories.trial": {
		params: Type.Object({ id: Type.String(), issue: Type.Optional(Type.Integer()), ref: Type.Optional(Type.String()), text: Type.Optional(Type.String()) }),
		result: Type.Object({ job: FactoryJob }),
	},
	/** What changed since the finished trial, in words: nothing when activating with it goes straight to Ship. */
	"factories.trial.changed": { params: id, result: Type.Object({ changed: Type.Array(Type.String()) }) },
	/** Discards a draft. A factory that's been on can't be: stop it. */
	"factories.discard": { params: id, result: Type.Object({}) },
	/**
	 * Its line, to edit it (SF45): `name`, what a line of yours starts with; `add`, the steps it can have more of (their
	 * `id` is empty); `paired`, in a line that began as Bug fixer; `others`, factories that use the same copy of yours.
	 */
	"factories.line": {
		params: id,
		result: Type.Object({
			name: Type.String(),
			builtIn: Type.Boolean(),
			stations: Type.Array(FactoryStation),
			add: Type.Array(FactoryStation),
			paired: Type.Optional(Type.Object({ specify: FactoryPairedText, fix: FactoryPairedText })),
			others: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })),
		}),
	},
	/** The rules a line breaks (SF3), each with the step it's about (`at`, its index), or none. Nothing is saved. */
	"factories.line.check": { params: Type.Object({ stations: Type.Array(FactoryStationDraft) }), result: Type.Object({ problems: Type.Array(Type.Object({ at: Type.Optional(Type.Integer()), text: Type.String() })) }) },
	/**
	 * Saves the line for new jobs. A built-in playbook stays as it is: the line is a copy of yours. `also`: the other
	 * factories that get it too; those left out keep the old one.
	 */
	"factories.line.set": {
		params: Type.Object({ id: Type.String(), name: Type.String(), stations: Type.Array(FactoryStationDraft), also: Type.Optional(Type.Array(Type.String())) }),
		result: Type.Object({ factory: Factory }),
	},
	/** Stop the line (SF16): no new job and no write to the remote; work in flight pauses at its next safe boundary. */
	"factories.stop": { params: Type.Object({ id: Type.String(), why: Type.Optional(Type.String()) }), result: Type.Object({ factory: Factory }) },
	/** Resume, after checking the project's trust again. */
	"factories.resume": { params: id, result: Type.Object({ factory: Factory }) },
	/** Starts jobs, and lets them merge, though the base branch fails on GitHub, until it passes again (SF16). */
	"factories.startAnyway": { params: id, result: Type.Object({ factory: Factory }) },
	/** An item for the queue (SF4 b): typed or pasted, sent from a conversation, or a phase of a spec. */
	"factories.items.add": {
		params: Type.Object({
			factory: Type.String(),
			title: Type.String(),
			body: Type.Optional(Type.String()),
			spec: Type.Optional(Type.Object({ file: Type.String(), phase: Type.String() })),
			conversation: Type.Optional(Type.String()),
		}),
		result: Type.Object({ item: FactoryItem }),
	},
	/**
	 * What the GitHub intake saw and did with each issue (SF4 a, SF6, SF19); nothing when the factory has no GitHub
	 * source. `trackers`: the same for each tracker it reads. `look`: read them first, now (a stopped line isn't read).
	 * `unwritten`: why the last change to an issue in its tracker couldn't be made (SF34).
	 */
	"factories.intake": { params: Type.Object({ factory: Type.String(), look: Type.Optional(Type.Boolean()) }), result: Type.Object({ intake: Type.Optional(FactoryIntake), trackers: Type.Optional(Type.Array(FactoryIntake)), unwritten: Type.Optional(Type.String()) }) },
	/**
	 * What Linear's or Jira's source can be set to (SF32): the workspace, its teams (Jira's projects) and people, and `team`'s
	 * states and labels. No labels: the tracker doesn't list them, so it's typed. `estimates` false: it has none to go by.
	 * Fails with no sign-in.
	 */
	/**
	 * The GitHub Projects boards linked to the factory's repository, with their single-select fields (SF34), for Setup.
	 * Fails with what GitHub said, such as a sign-in without the `project` permission.
	 */
	"factories.boards": {
		params: Type.Object({ id: Type.String() }),
		result: Type.Object({ boards: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), fields: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), options: Type.Array(Named) })) })) }),
	},
	/**
	 * On your server: where a factory's Linear or Jira events go (the path on the server's own address) and the secret
	 * their webhook signs with, made the first time it's asked for (FA-5b). Refused on a Mac, which receives none.
	 */
	"factories.events": {
		params: Type.Object({ id: Type.String(), tracker: FactoryTracker }),
		result: Type.Object({ path: Type.String(), secret: Type.String() }),
	},
	"factories.tracker": {
		/** `factory`: for one on your server, its choices come from the server's own sign-in. */
		params: Type.Object({ tracker: FactoryTracker, team: Type.Optional(Type.String()), account: Type.Optional(Type.String()), factory: Type.Optional(Type.String()) }),
		result: Type.Object({
			workspace: Type.String(),
			/** Settings lets Piopio change issues there. */
			canWrite: Type.Boolean(),
			teams: Type.Array(Named),
			states: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), type: Type.String({ description: "Linear's own: backlog, unstarted, started, completed, canceled" }) })),
			labels: Type.Array(Type.String()),
			people: Type.Array(Named),
			estimates: Type.Optional(Type.Boolean()),
		}),
	},
	/** Takes an issue (`number`, or a tracker's `ref`) from the backlog now, or one that was skipped, declined or asked about (Undo). */
	"factories.intake.pick": { params: Type.Object({ factory: Type.String(), number: Type.Optional(Type.Integer()), ref: Type.Optional(Type.String()) }), result: Type.Object({ entry: FactoryIntakeEntry }) },
	/** Takes an item out of the queue; an issue is recorded in the intake as declined, which can be undone. */
	"factories.items.remove": { params: Type.Object({ factory: Type.String(), item: Type.String() }), result: Type.Object({}) },
	/** Moves an item to `index` in the queue. */
	"factories.items.move": { params: Type.Object({ factory: Type.String(), item: Type.String(), index: Type.Integer() }), result: Type.Object({}) },
	/** Saves a suggestion of Look back (SF55) as you left it. `file`: where a lesson was written. `give`: from a server, for its Mac to keep. */
	"factories.lookback.save": {
		params: Type.Object({
			id: Type.String(),
			suggestion: Type.String(),
			text: Type.Optional(Type.String()),
			body: Type.Optional(Type.String()),
			sends: Type.Optional(Type.Boolean()),
			scenario: Type.Optional(Type.Object({ happens: Type.String(), expected: Type.String(), command: Type.String(), critical: Type.Optional(Type.Boolean()) })),
		}),
		result: Type.Object({ file: Type.Optional(Type.String()), give: Type.Optional(Type.Unknown()) }),
	},
	/** You don't want it, and it isn't proposed again. `saved`: its Mac kept it. */
	"factories.lookback.dismiss": { params: Type.Object({ id: Type.String(), suggestion: Type.String(), saved: Type.Optional(Type.Boolean()) }), result: Type.Object({}) },
	/** Keeps a rule for Review (SF54) for every factory of this one's project: a new one without `rule`. */
	"factories.rules.set": { params: Type.Object({ id: Type.String(), rule: Type.Optional(Type.String()), text: Type.String(), sends: Type.Optional(Type.Boolean()) }), result: Type.Object({ rule: FactoryRule }) },
	"factories.rules.remove": { params: Type.Object({ id: Type.String(), rule: Type.String() }), result: Type.Object({}) },
	/** On a server: its Mac's rules for a factory that's there, whole. */
	"factories.rules.take": { params: Type.Object({ id: Type.String(), rules: Type.Unknown() }), result: Type.Object({}) },
	/** You say a shipped job's merge was undone by hand, or that it wasn't (SF52). */
	/**
	 * What Lights out needs before it can be turned on (SF56): how many of its last `of` merges it has with none reverted,
	 * your trust, and the checks GitHub requires on its base branch. `error`: GitHub couldn't be read.
	 */
	"factories.lightsOut": { params: id, result: Type.Object({ merges: Type.Integer(), of: Type.Integer(), trusted: Type.Boolean(), required: Type.Array(Type.String()), branch: Type.String(), url: Type.Optional(Type.String({ description: "Where that branch's checks are set on GitHub" })), error: Type.Optional(Type.String()) }) },
	/** You saw that a revert turned Lights out off. */
	"factories.lightsOut.seen": { params: id, result: Type.Object({}) },
	"factories.reverted": { params: Type.Object({ job: Type.String(), reverted: Type.Boolean() }), result: Type.Object({ job: FactoryJob }) },
	"factories.jobs": { params: Type.Object({ factory: Type.String() }), result: Type.Object({ jobs: Type.Array(FactoryJob) }) },
	"factories.job": { params: id, result: Type.Object({ job: FactoryJob }) },
	/** Cancel job: it stops and keeps its evidence; its worktree goes. */
	"factories.cancel": { params: Type.Object({ job: Type.String(), why: Type.Optional(Type.String()) }), result: Type.Object({ job: FactoryJob }) },
	/**
	 * Your answer to a gate (SF29): for that gate (`gate`, its id) and, where it's about a commit, that commit
	 * (`head`); refused when the job moved on. Brief: approve, edit (with `text`, the brief as you want it), decline.
	 * Note: approve, edit (with `text`), send_back (with `text`).
	 * Ship: send_back (with `text`), close_pr. Returns used: edit_brief (with `text`), cancel, requeue. Limit: cancel,
	 * requeue. Unsure: it_is_there, it_is_not, cancel. Accept: accept, decline. Clarify: post (the question on the
	 * issue, or `text`), answer (with `text`), decline. Split: split (its parts, or `text`, one a line), keep, decline.
	 * Reproduce: edit_brief (with `text`), go_on, cancel. Trial: send_back (with `text`); at the limit of a spent day, go_on.
	 */
	"factories.gate": {
		params: Type.Object({ job: Type.String(), gate: Type.String(), answer: Type.String(), text: Type.Optional(Type.String()), head: Type.Optional(Type.String()) }),
		result: Type.Object({ job: FactoryJob }),
	},
	/** Run Again: the project's check once on the base commit, in its own worktree and the sandbox (SF30). */
	"factories.checkBase": { params: id, result: Type.Object({ factory: Factory }) },
	/**
	 * Writes a scenario's command from your words (SF11), with a model that reads the project and changes nothing; its
	 * conversation is deleted. Nothing is kept until `factories.scenarios.set`.
	 */
	"factories.scenarios.write": { params: Type.Object({ id: Type.String(), happens: Type.String(), expected: Type.String() }), result: Type.Object({ name: Type.Optional(Type.String()), command: Type.String() }) },
	/** Runs a scenario's command on the base, in a clean copy. */
	"factories.scenarios.try": { params: Type.Object({ id: Type.String(), command: Type.String() }), result: Type.Object({ tried: FactoryScenarioTry }) },
	/** Keeps a scenario: a new one without `scenario`, its ID. */
	"factories.scenarios.set": {
		params: Type.Object({ id: Type.String(), scenario: Type.Optional(Type.String()), name: Type.Optional(Type.String()), happens: Type.String(), expected: Type.String(), command: Type.String(), critical: Type.Boolean() }),
		result: Type.Object({ scenario: FactoryScenario }),
	},
	"factories.scenarios.remove": { params: Type.Object({ id: Type.String(), scenario: Type.String() }), result: Type.Object({}) },
	/** Marks a test as not covered here: it can't run in the sandbox, or it's broken on the base; null takes the mark away. */
	"factories.notCovered": {
		params: Type.Object({ id: Type.String(), test: Type.String(), why: Type.Union([literals("sandbox", "base"), Type.Null()]), note: Type.Optional(Type.String()) }),
		result: Type.Object({ factory: Factory }),
	},
	/** A file of the job's folder: `job.md` (the brief), `review.md`, or an evidence output (`evidence/…`). */
	"factories.file": { params: Type.Object({ job: Type.String(), name: Type.String() }), result: Type.Object({ text: Type.Optional(Type.String()) }) },
	/** The job's diff against its base, or one file's (`path`), while its worktree is there. */
	"factories.diff": { params: Type.Object({ job: Type.String(), path: Type.Optional(Type.String()) }), result: Type.Object({ diff: Type.String() }) },
	/**
	 * Your time with these jobs in front of you since the last report (their gate, brief or diff on screen, while you
	 * were at the Mac), by job id, in ms: the jobs' `youMs`, your minutes on each.
	 */
	"factories.seen": { params: Type.Object({ ms: Type.Record(Type.String(), Type.Number()) }), result: Type.Object({}) },
	/**
	 * Re-queue (SF22): a fresh job from the item, first in the queue, linked to the old one. An issue is read again, so it
	 * takes its current text; when GitHub can't be read, nothing changes. `cancel`: cancels the job first if it's going.
	 */
	"factories.requeue": { params: Type.Object({ job: Type.String(), cancel: Type.Optional(Type.Boolean()) }), result: Type.Object({ item: FactoryItem }) },
	/** What moving it to the other side would take (SF42). Nothing moves. */
	"factories.move.review": { params: Type.Object({ id: Type.String(), to: FactoryPlace }), result: Type.Object({ review: FactoryMoveReview }) },
	/**
	 * Moves it to your server, or brings it back (SF42). Answers at once with `move`; how it goes comes with
	 * `factory.changed`. With jobs under way, `jobs` says whether to wait for them or cancel them; without it, it's
	 * refused. `trust`: you trust the project there too. `bind`: another model for stations whose own isn't there.
	 * Asked again after an answer was lost, it asks the server again.
	 */
	"factories.move": {
		params: Type.Object({
			id: Type.String(),
			to: FactoryPlace,
			jobs: Type.Optional(literals("wait", "cancel")),
			trust: Type.Optional(Type.Boolean()),
			bind: Type.Optional(Type.Array(Type.Object({ station: Type.String(), runtime: Type.String() }))),
		}),
		result: Type.Object({ factory: Factory }),
	},
	/** Takes back a move that waits or that nobody answered yet, or puts away one that failed: it goes on where it was. */
	"factories.move.cancel": { params: id, result: Type.Object({ factory: Factory }) },
	/**
	 * Start Again on This Mac (SF42): for a factory whose server doesn't answer or no longer has it. It starts from what
	 * this Mac last knew; the jobs under way there are lost, and what matches its source now waits for your pick.
	 */
	"factories.startHere": { params: id, result: Type.Object({ factory: Factory }) },
	/** On a server: whether a factory of this repository could run there, and what's missing. */
	"factories.room": {
		params: Type.Object({ repo: Type.String() }),
		result: Type.Object({ why: Type.Optional(Type.String()), gitHub: Type.Boolean(), trusted: Type.Boolean(), models: Type.Array(Type.String()), scenarios: Type.Optional(Type.Boolean({ description: "It runs scenarios (SF11): a server from before them would lose them" })), rules: Type.Optional(Type.Boolean({ description: "Its Review follows your rules (SF54)" })), trackers: Type.Optional(Type.Array(FactoryTracker, { description: "Linear and Jira, each where the server is signed in: a factory that takes their issues can move there" })) }),
	},
	/**
	 * On a server: a factory that comes from a Mac. It clones the project and runs its check there, and starts nothing.
	 * Asked again for the same turn (without `pack`), it says how that goes; `unknown`: send the pack.
	 */
	"factories.adopt": {
		params: Type.Object({
			...turn,
			pack: Type.Optional(FactoryPack),
			repo: Type.Optional(Type.String()),
			trust: Type.Optional(Type.Boolean()),
			project: Type.Optional(Type.Object({ check: Type.Optional(Type.String()), setup: Type.Optional(Type.String()), archive: Type.Optional(Type.String()), network: Type.Optional(literals("filtered", "off")), hosts: Type.Optional(Type.Array(Type.String())) })),
		}),
		result: Type.Object({ state: literals("unknown", "arriving", "ready", "refused"), why: Type.Optional(Type.String()) }),
	},
	/** On a server: its Mac handed it over, or keeps it there after all; it runs from now on. */
	"factories.start": { params: Type.Object(turn), result: Type.Object({}) },
	/** On a server: it stops here for its Mac to take it back. `waiting`: for its jobs under way, unless they're cancelled. */
	"factories.release": {
		params: Type.Object({ ...turn, cancel: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ state: literals("waiting", "ready"), jobs: Type.Optional(Type.Integer()), pack: Type.Optional(FactoryPack) }),
	},
	/** On a server: a job's files (its brief, its evidence), for the Mac it goes back to. */
	"factories.files": { params: Type.Object({ job: Type.String() }), result: Type.Object({ files: Type.Array(Type.Object({ name: Type.String(), data: Type.String({ description: "base64" }) })) }) },
	/** On a server: a conversation of one of its ended jobs, to read on the Mac. */
	"factories.conversation": { params: Type.Object({ id: Type.String(), conversation: Type.String() }), result: Type.Object({ pack: Type.Optional(Type.Unknown()) }) },
	/** On a server: forgets a factory that's on its Mac, with its jobs and their conversations. */
	"factories.retire": { params: Type.Object(turn), result: Type.Object({}) },
} satisfies Record<string, { params: TSchema; result: TSchema }>;

export const factoryNotifications = {
	/** A factory, its queue or one of its jobs changed: read it again. */
	"factory.changed": Type.Object({ factory: Type.String() }),
} satisfies Record<string, TSchema>;
