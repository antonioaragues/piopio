/**
 * What a factory's trackers have in common (docs/spec/56 SF31): Linear and Jira are read and written through the
 * connector the user already signed in to (12 C3), by code and never by a model. Each is one adapter (linear.ts,
 * jira.ts) that finds the issues a source matches, reads one in full, says who wrote it, and, when Setup says so, moves
 * its state and keeps one comment.
 */
import type { McpCall, McpToolInfo } from "../connectors/types.js";
import type { Issue, LabeledIssue } from "../github.js";
import { EngineError } from "../models.js";
import type { Tracker, TrackerSource } from "./model.js";

export const TRACKERS: readonly Tracker[] = ["linear", "jira"];
export const TRACKER_NAME: Record<Tracker, string> = { linear: "Linear", jira: "Jira" };
/** Whose people are yours there (SF33), after "someone outside". */
/** The connector each reads through (12 C3): Jira is Atlassian's. */
export const CONNECTOR_OF: Record<Tracker, string> = { linear: "linear", jira: "atlassian" };
export const TRACKER_HOME: Record<Tracker, string> = { linear: "your workspace", jira: "your Jira site" };
/** Marks the comment Piopio keeps on an issue (SF34), which isn't part of what's asked. */
export const STATUS_MARK = "piopio:status:";

/** A signed-in account: its calls, its server's tools, and whether Settings lets Piopio change things there. */
export type TrackerAccount = { id: string; label: string; call: McpCall; tools?: McpToolInfo[]; canWrite: boolean; /** Settings knows it needs a new sign-in. */ trouble?: string };

/** The heading over what Jira keeps in a field of its own (SF32). */
export const CRITERIA = "## Acceptance criteria";

export type Json = Record<string, unknown>;
export type Named = { id: string; name: string };
/** A state of a team's or project's workflow; `type`, in Linear's words: "backlog", "unstarted", "started", "completed", "canceled"… */
export type TrackerState = Named & { type: string };

/** An issue as a tracker has it, beside what GitHub's have (SF32). */
export type TrackerIssue = LabeledIssue & { tracker: Tracker; key: string; priority?: number; estimate?: number; state?: string; stateType?: string; team?: string };
export type FullTrackerIssue = TrackerIssue & Pick<Issue, "thread">;

/** What the source's sheet offers: `teams` are Jira's projects. No `labels`: the tracker doesn't list them. `estimates` false: none to go by. */
export type TrackerChoices = { workspace: string; canWrite: boolean; teams: Named[]; states: TrackerState[]; labels: string[]; people: Named[]; estimates?: boolean };

export interface TrackerAdapter {
	readonly name: string;
	/** Where a source's issues are, kept with each one it takes: the adapter's own words, for the calls below. */
	accountOf(s: Pick<TrackerSource, "account" | "team">): string | undefined;
	issues(s: TrackerSource): Promise<TrackerIssue[]>;
	issue(key: string, account?: string): Promise<FullTrackerIssue | undefined>;
	choices(team?: string, account?: string): Promise<TrackerChoices>;
	move(key: string, to: Named, o?: { from?: string; account?: string }): Promise<{ said: string; at?: string }>;
	stateOf(key: string, account?: string): Promise<string | undefined>;
	comment(key: string, body: string, o?: { id?: string; account?: string }): Promise<string | undefined>;
	commentWith(key: string, marker: string, account?: string): Promise<string | undefined>;
	problem(s: TrackerSource): string | undefined;
}
export type Trackers = Record<Tracker, TrackerAdapter>;

export const obj = (v: unknown): Json | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : undefined);
export const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** A value that comes as itself or inside an object ({ value: 1, name: "Urgent" }). */
export const num = (v: unknown): number | undefined => (typeof v === "number" ? v : obj(v) ? num(obj(v)!.value) : undefined);
export const nameOf = (v: unknown): string | undefined => str(v) ?? str(obj(v)?.displayName) ?? str(obj(v)?.name);

export const isEnded = (type?: string) => type === "completed" || type === "canceled" || type === "duplicate";
/** How far along a type of state is: an issue is never moved to an earlier one. */
export const RANK: Record<string, number> = { triage: 0, backlog: 1, unstarted: 2, started: 3, completed: 4, canceled: 5, duplicate: 5 };

/** Whether an issue stays where it is: it's further along, or as far along in a state Piopio didn't leave it in (`from`). */
export function leftWhere(now: { at: string; type: string }, target: TrackerState, from?: string): boolean {
	const [a, b] = [RANK[now.type] ?? 3, RANK[target.type] ?? 3];
	return a > b || (a === b && now.at !== from);
}

export function parseAnswer(text: string, app: string): Json {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new Error(`${app} answered in a way Piopio can't read.`);
	}
	if (Array.isArray(value)) return { items: value };
	const o = obj(value);
	if (!o) throw new Error(`${app} answered in a way Piopio can't read.`);
	return o;
}

/** Checks a source as Setup sends it, and keeps only what it knows. */
export function trackerSource(s: Omit<TrackerSource, "since">, tracker: Tracker = "linear"): Omit<TrackerSource, "since"> {
	const name = TRACKER_NAME[tracker];
	const team1 = tracker === "jira" ? "a project" : "a team";
	const pair = (x: Named | undefined, what: string): Named | undefined => {
		if (!x) return undefined;
		if (!x.id.trim() || !x.name.trim() || x.id.length > 200 || x.name.length > 200) throw new EngineError("INVALID", `Pick ${what} from ${name}.`);
		return { id: x.id, name: x.name };
	};
	const team = pair(s.team, team1);
	if (!team) throw new EngineError("INVALID", `Pick ${team1} from ${name}.`);
	const jql = s.jql?.trim();
	if (jql !== undefined && tracker !== "jira") throw new EngineError("INVALID", `A query of your own is only for Jira.`);
	if (jql !== undefined && !jql) throw new EngineError("INVALID", "Type the JQL, or pick a label, a status or a person instead.");
	if (jql && jql.length > 2_000) throw new EngineError("INVALID", "That query is longer than 2,000 characters.");
	// Your own query says what it takes, in place of the three.
	const label = jql ? undefined : s.label?.trim();
	const state = jql ? undefined : pair(s.state, "a state");
	const assignee = jql ? undefined : pair(s.assignee, "a person");
	// A whole team's issues is more than anyone means to hand over.
	if (!jql && !label && !state && !assignee) throw new EngineError("INVALID", `Narrow it down with a label, a state or a person: without one it would take every issue of the ${tracker === "jira" ? "project" : "team"}.`);
	if (s.maxEstimate !== undefined && !(s.maxEstimate > 0 && s.maxEstimate <= 1000)) throw new EngineError("INVALID", "The largest estimate is a number above 0.");
	const move = s.move && { started: pair(s.move.started, "a state"), review: pair(s.move.review, "a state"), done: pair(s.move.done, "a state") };
	const moves = move && Object.fromEntries(Object.entries(move).filter(([, v]) => v));
	return { team, ...(jql ? { jql } : {}), ...(label ? { label } : {}), ...(state ? { state } : {}), ...(assignee ? { assignee } : {}), ...(s.maxEstimate !== undefined ? { maxEstimate: s.maxEstimate } : {}), ...(s.account ? { account: s.account } : {}), ...(moves && Object.keys(moves).length ? { move: moves } : {}), ...(s.comment ? { comment: true as const } : {}) };
}

/** The filter as a line: what Preview and the intake say they looked for. A change of it starts a fresh intake. */
export const trackerFilter = (s: Omit<TrackerSource, "since">): string => (s.jql ? `JQL: ${s.jql}` : [s.team.name, s.label ? `labeled ${s.label}` : undefined, s.state ? `in ${s.state.name}` : undefined, s.assignee ? `assigned to ${s.assignee.name}` : undefined].filter(Boolean).join(", "));
