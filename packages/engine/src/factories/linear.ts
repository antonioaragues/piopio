/**
 * Linear as a factory's tracker (docs/spec/56 SF31–SF34), through the connector the user already signed in to (12 C3):
 * code calls Linear's tools, never a model. It finds the issues a filter matches, every page; reads one in full; says
 * who wrote it; and, when Setup says so, moves its state and keeps one comment.
 *
 * - **Who's one of yours** (SF33): a member of the workspace who isn't a guest. An issue an integration made (Linear
 *   Asks, a support tool) has no member as its author, so it counts as outside, as does anyone Linear doesn't describe.
 * - Linear doesn't publish the shape of its answers, so they're read leniently where a value may come in more than one
 *   form, and an answer without what's needed is an error, never "no issues".
 * - The list leaves the descriptions out: they're read when an issue is taken.
 */
import type { McpCall } from "../connectors/types.js";
import type { Issue, LabeledIssue } from "../github.js";
import { EngineError } from "../models.js";
import type { LinearSource } from "./model.js";

/** A workspace's connection: its calls, and whether Settings lets Piopio change things there. */
export type LinearAccount = { id: string; label: string; call: McpCall; canWrite: boolean; /** Settings knows it needs a new sign-in. */ trouble?: string };

type Json = Record<string, unknown>;
type Named = { id: string; name: string };
/** A state of a team's workflow; `type`: Linear's own ("backlog", "unstarted", "started", "completed", "canceled"…). */
export type LinearState = Named & { type: string };
type Person = Named & { member: boolean };

/** An issue as a tracker has it, beside what GitHub's have (SF32). */
export type TrackerIssue = LabeledIssue & { tracker: "linear"; key: string; priority?: number; estimate?: number; state?: string; stateType?: string; team?: string };
export type FullTrackerIssue = TrackerIssue & Pick<Issue, "thread">;

/** What the source's sheet offers. */
export type LinearChoices = { workspace: string; canWrite: boolean; teams: Named[]; states: LinearState[]; labels: string[]; people: Named[] };

const PAGES = 40;
const PEOPLE_MS = 10 * 60_000;
const FIELDS = ["id", "title", "priority", "estimate", "url", "createdAt", "updatedAt", "status", "statusType", "labels", "createdBy", "createdById", "assignee", "assigneeId", "team", "teamId"];

const obj = (v: unknown): Json | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** A value that comes as itself or inside an object ({ value: 1, name: "Urgent" }). */
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : obj(v) ? num(obj(v)!.value) : undefined);
const nameOf = (v: unknown): string | undefined => str(v) ?? str(obj(v)?.displayName) ?? str(obj(v)?.name);

export const isEnded = (type?: string) => type === "completed" || type === "canceled" || type === "duplicate";
/** How far along a type of state is: an issue is never moved to an earlier one. */
const RANK: Record<string, number> = { triage: 0, backlog: 1, unstarted: 2, started: 3, completed: 4, canceled: 5, duplicate: 5 };

export class LinearIssues {
	private readonly people = new Map<string, { at: number; list: Promise<Map<string, Person>> }>();

	constructor(
		/** The connected workspace with that account id (the first, without one), or why there's none. */
		private readonly account: (id?: string) => LinearAccount,
		private readonly now: () => number = Date.now,
	) {}

	/** Every open issue the filter matches, oldest first. */
	async issues(s: LinearSource): Promise<TrackerIssue[]> {
		const a = this.account(s.account);
		const people = await this.members(a);
		const found = await this.all(a, "list_issues", "issues", {
			team: s.team.id,
			...(s.label ? { label: s.label } : {}),
			...(s.state ? { state: s.state.id } : {}),
			...(s.assignee ? { assignee: s.assignee.id } : {}),
			orderBy: "createdAt",
			fields: FIELDS,
		});
		return found
			.map((i) => this.issueOf(i, people))
			.filter((i) => !isEnded(i.stateType))
			.sort((x, y) => x.number - y.number);
	}

	/** One issue with its text and comments; nothing when Linear says it isn't there. */
	async issue(key: string, account?: string): Promise<FullTrackerIssue | undefined> {
		const a = this.account(account);
		const raw = await this.get(a, key);
		if (!raw) return undefined;
		const [people, comments] = await Promise.all([this.members(a), this.all(a, "list_comments", "comments", { issueId: key, orderBy: "createdAt" }, 20)]);
		const thread = comments
			.map((c) => {
				const who = obj(c.author) ?? obj(c.user) ?? obj(c.createdBy);
				const id = str(who?.id) ?? str(c.authorId) ?? str(c.userId) ?? str(c.createdById);
				return { author: nameOf(who) ?? nameOf(c.author) ?? nameOf(c.createdBy) ?? "Someone", trusted: Boolean(id && people.get(id)?.member), body: str(c.body) ?? "", at: str(c.createdAt) ?? "" };
			})
			.filter((c) => c.body)
			.sort((x, y) => x.at.localeCompare(y.at));
		return { ...this.issueOf(raw, people), body: str(raw.description) ?? "", thread, comments: thread.length };
	}

	/** What the source can be set to: the teams, and a team's states and labels. */
	async choices(team?: string, account?: string): Promise<LinearChoices> {
		const a = this.account(account);
		const named = (x: Json): Named[] => (str(x.id) && nameOf(x) ? [{ id: str(x.id)!, name: nameOf(x)! }] : []);
		const teams = (await this.all(a, "list_teams", "teams", {})).flatMap(named);
		const [states, labels, people] = await Promise.all([team ? this.states(a, team) : [], team ? this.all(a, "list_issue_labels", "labels", { team }) : [], this.members(a)]);
		return { workspace: a.label, canWrite: a.canWrite, teams, states, labels: [...new Set(labels.flatMap((l) => nameOf(l) ?? []))].sort((x, y) => x.localeCompare(y)), people: [...people.values()].filter((p) => p.member).map(({ id, name }) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name)) };
	}

	/**
	 * Moves an issue to a state, looking at where it is now first: never backwards, and not when it's there already or
	 * someone (or Linear's own GitHub integration) took it further. `from`: the state it was in at the job's step before,
	 * which it may leave for another of the same type. Says what happened, and `at`: where it is, unless someone moved it.
	 */
	async move(key: string, to: Named, o: { from?: string; account?: string } = {}): Promise<{ said: string; at?: string }> {
		const a = this.writable(o.account);
		const raw = await this.get(a, key);
		if (!raw) throw new Error(`${key} can't be read in Linear any more.`);
		const team = str(raw.teamId) ?? nameOf(raw.team);
		const target = team ? (await this.states(a, team)).find((s) => s.id === to.id) : undefined;
		if (!target) throw new Error(`Its team in Linear has no state ${to.name} any more. Pick another in Setup.`);
		const at = nameOf(raw.status) ?? "";
		const type = str(raw.statusType) ?? "";
		if (at === target.name) return { said: `at ${at} already`, at };
		const [now, then] = [RANK[type] ?? 3, RANK[target.type] ?? 3];
		if (now > then || (now === then && at !== o.from)) return { said: `left at ${at}` };
		await this.do(a, "save_issue", { id: key, state: to.id });
		return { said: `moved to ${target.name}`, at: target.name };
	}

	/** The state it's in now. */
	async stateOf(key: string, account?: string): Promise<string | undefined> {
		return nameOf((await this.get(this.account(account), key))?.status);
	}

	/** Writes the comment `id`, or a new one, and says its id. */
	async comment(key: string, body: string, o: { id?: string; account?: string } = {}): Promise<string | undefined> {
		const saved = await this.do(this.writable(o.account), "save_comment", o.id ? { id: o.id, body } : { issueId: key, body });
		return o.id ?? str(saved.id) ?? str(obj(saved.comment)?.id);
	}

	/** The comment that has `marker` in it, for one whose answer was lost. */
	async commentWith(key: string, marker: string, account?: string): Promise<string | undefined> {
		const found = (await this.all(this.account(account), "list_comments", "comments", { issueId: key }, 20)).find((c) => str(c.body)?.includes(marker));
		return found && str(found.id);
	}

	/** Why a source can't be used now: no sign-in, or changes turned off for one that makes some. Asks Linear nothing. */
	problem(s: LinearSource): string | undefined {
		try {
			if (s.move || s.comment) this.writable(s.account);
			return this.account(s.account).trouble;
		} catch (error) {
			return (error as Error).message;
		}
	}

	private writable(account?: string): LinearAccount {
		const a = this.account(account);
		if (!a.canWrite) throw new Error("Creating and changing issues is off for Linear in Settings › Connectors.");
		return a;
	}

	private async states(a: LinearAccount, team: string): Promise<LinearState[]> {
		return (await this.all(a, "list_issue_statuses", "statuses", { team }, 0)).flatMap((s) => (str(s.id) && nameOf(s) ? [{ id: str(s.id)!, name: nameOf(s)!, type: str(s.type) ?? "" }] : [])).sort((x, y) => (RANK[x.type] ?? 3) - (RANK[y.type] ?? 3));
	}

	/** Everyone in the workspace, by id. */
	private members(a: LinearAccount): Promise<Map<string, Person>> {
		const had = this.people.get(a.id);
		if (had && this.now() - had.at < PEOPLE_MS) return had.list;
		const list = this.all(a, "list_users", "users", {}, 50).then(
			(users) =>
				new Map(
					users.flatMap((u): [string, Person][] => {
						const id = str(u.id);
						if (!id) return [];
						const guest = u.isGuest ?? u.guest;
						const active = u.isActive ?? u.active;
						// Only one Linear says isn't a guest, and is still there, is one of yours (SF33).
						return [[id, { id, name: nameOf(u) ?? id, member: guest === false && active !== false && u.app !== true }]];
					}),
				),
		);
		this.people.set(a.id, { at: this.now(), list });
		list.catch(() => this.people.delete(a.id));
		return list;
	}

	private issueOf(i: Json, people: Map<string, Person>): TrackerIssue {
		const key = [i.identifier, i.id].map(str).find((k) => k && /^[A-Z][A-Z0-9_]*-\d+$/i.test(k));
		const title = str(i.title);
		if (!key || !title) throw new Error("Linear answered with an issue Piopio can't read.");
		const author = str(i.createdById) ?? str(obj(i.createdBy)?.id);
		const labels = Array.isArray(i.labels) ? i.labels.flatMap((l) => nameOf(l) ?? []) : [];
		const [priority, estimate] = [num(i.priority), num(i.estimate)];
		return {
			tracker: "linear",
			key,
			number: Number(key.split("-").at(-1)),
			title,
			url: str(i.url) ?? "",
			author: (author && people.get(author)?.name) ?? nameOf(i.createdBy) ?? "an integration",
			trusted: Boolean(author && people.get(author)?.member),
			labels,
			comments: 0,
			updatedAt: str(i.updatedAt) ?? "",
			body: "",
			// 0 is Linear's "no priority".
			...(priority ? { priority } : {}),
			...(estimate !== undefined ? { estimate } : {}),
			...(nameOf(i.status) ? { state: nameOf(i.status)! } : {}),
			...(str(i.statusType) ? { stateType: str(i.statusType)! } : {}),
			...(str(i.teamId) ? { team: str(i.teamId)! } : {}),
		};
	}

	private async get(a: LinearAccount, key: string): Promise<Json | undefined> {
		const r = await a.call("get_issue", { id: key });
		if (r.isError) {
			if (/not found|could not find|no issue|doesn't exist|does not exist/i.test(r.text)) return undefined;
			throw new Error(`Linear (get_issue): ${r.text.slice(0, 300)}`);
		}
		const raw = parse(r.whole ?? r.text);
		return obj(raw.issue) ?? raw;
	}

	private async do(a: LinearAccount, tool: string, args: Json): Promise<Json> {
		const r = await a.call(tool, args);
		if (r.isError) throw new Error(`Linear (${tool}): ${r.text.slice(0, 300)}`);
		// It was done, whatever it answered.
		try {
			return parse(r.whole ?? r.text);
		} catch {
			return {};
		}
	}

	/** Every page of a list. `limit` 0: a tool that has no pages. */
	private async all(a: LinearAccount, tool: string, name: string, args: Json, limit = 50): Promise<Json[]> {
		const out: Json[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < PAGES; page++) {
			const r = await a.call(tool, { ...args, ...(limit ? { limit } : {}), ...(cursor ? { cursor } : {}) });
			if (r.isError) throw new Error(`Linear (${tool}): ${r.text.slice(0, 300)}`);
			const raw = parse(r.whole ?? r.text);
			const list = [raw[name], raw.items, raw.results, raw.nodes, raw.data].find((x): x is unknown[] => Array.isArray(x));
			if (!list) throw new Error(`Linear's ${tool} answered in a way Piopio can't read.`);
			out.push(...list.flatMap((x): Json[] => (obj(x) ? [obj(x)!] : [])));
			const info = obj(raw.pageInfo) ?? raw;
			if (info.hasNextPage !== true) return out;
			const next = str(info.cursor) ?? str(info.nextCursor) ?? str(info.endCursor);
			if (!next || next === cursor) throw new Error(`Linear's ${tool} has more pages and doesn't say how to read them.`);
			cursor = next;
		}
		throw new Error(`Linear has too many results for this. Narrow the filter in Setup.`);
	}
}

function parse(text: string): Json {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new Error("Linear answered in a way Piopio can't read.");
	}
	if (Array.isArray(value)) return { items: value };
	const o = obj(value);
	if (!o) throw new Error("Linear answered in a way Piopio can't read.");
	return o;
}

/** Checks a source as Setup sends it, and keeps only what it knows. */
export function linearSource(s: Omit<LinearSource, "since">): Omit<LinearSource, "since"> {
	const pair = (x: Named | undefined, what: string): Named | undefined => {
		if (!x) return undefined;
		if (!x.id.trim() || !x.name.trim() || x.id.length > 200 || x.name.length > 200) throw new EngineError("INVALID", `Pick ${what} from Linear.`);
		return { id: x.id, name: x.name };
	};
	const team = pair(s.team, "a team");
	if (!team) throw new EngineError("INVALID", "Pick a team from Linear.");
	const label = s.label?.trim();
	const state = pair(s.state, "a state");
	const assignee = pair(s.assignee, "a person");
	// A whole team's issues is more than anyone means to hand over.
	if (!label && !state && !assignee) throw new EngineError("INVALID", "Narrow it down with a label, a state or a person: without one it would take every issue of the team.");
	if (s.maxEstimate !== undefined && !(s.maxEstimate > 0 && s.maxEstimate <= 1000)) throw new EngineError("INVALID", "The largest estimate is a number above 0.");
	const move = s.move && { started: pair(s.move.started, "a state"), review: pair(s.move.review, "a state"), done: pair(s.move.done, "a state") };
	const moves = move && Object.fromEntries(Object.entries(move).filter(([, v]) => v));
	return { team, ...(label ? { label } : {}), ...(state ? { state } : {}), ...(assignee ? { assignee } : {}), ...(s.maxEstimate !== undefined ? { maxEstimate: s.maxEstimate } : {}), ...(s.account ? { account: s.account } : {}), ...(moves && Object.keys(moves).length ? { move: moves } : {}), ...(s.comment ? { comment: true as const } : {}) };
}

/** The filter as a line: what Preview and the intake say they looked for. A change of it starts a fresh intake. */
export const linearFilter = (s: Omit<LinearSource, "since">): string => [s.team.name, s.label ? `labeled ${s.label}` : undefined, s.state ? `in ${s.state.name}` : undefined, s.assignee ? `assigned to ${s.assignee.name}` : undefined].filter(Boolean).join(", ");
