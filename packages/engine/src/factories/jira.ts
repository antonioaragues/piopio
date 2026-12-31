/**
 * Jira as a factory's tracker (docs/spec/56 SF31–SF34), through Atlassian's own server and the user's sign-in (12 C3).
 *
 * - **Who's one of yours** (SF33): someone Jira says has an Atlassian account ("atlassian"), both as the issue's creator
 *   and its reporter. A portal's customer, an app, and anyone Jira doesn't describe are outside; so is everyone in a
 *   service project, where a customer can have an Atlassian account too and Jira doesn't tell them apart.
 * - Atlassian documents neither its tools' arguments nor their answers. The arguments are named as each tool's own
 *   schema names them, and a tool that needs something Piopio doesn't know is an error that names it. The answers are
 *   read as Jira's API gives them, wrapped or not, and one without what's needed is an error, never "no issues".
 * - A project is kept as "<site>/<KEY>", since one sign-in can reach several sites. An issue keeps its account and site
 *   as "<account>#<site>".
 * - A state is a status, and moving there is a transition the project's workflow has to offer from where the issue is.
 */
import type { McpToolInfo } from "../connectors/types.js";
import { NeedsSignIn } from "../connectors/hub.js";
import type { TrackerSource } from "./model.js";
import { CRITERIA, isEnded, leftWhere, type FullTrackerIssue, type Json, type Named, nameOf, num, obj, parseAnswer, RANK, STATUS_MARK, str, type TrackerAccount, type TrackerAdapter, type TrackerChoices, type TrackerIssue, type TrackerState } from "./trackers.js";

const PAGES = 40;
const KEEP_MS = 10 * 60_000;
const FIELDS = ["summary", "status", "resolution", "priority", "labels", "creator", "reporter", "assignee", "project", "created", "updated"];

type Site = Named & { url: string };
/** A signed-in account at one of its sites. */
type At = TrackerAccount & { site: Site };
type Fields = { estimate?: string; criteria?: string };

/** What an argument may be called in a tool's schema. The first is used for a tool that says nothing. */
const ARGS: Record<string, readonly string[]> = {
	cloudId: ["cloudId"],
	issue: ["issueIdOrKey", "issueKey", "issueId", "key"],
	project: ["projectIdOrKey", "projectKey", "projectId", "projectKeyOrId"],
	type: ["issueTypeId", "issueType"],
	user: ["accountId"],
	jql: ["jql"],
	fields: ["fields"],
	limit: ["maxResults", "limit", "pageSize"],
	page: ["nextPageToken", "pageToken", "cursor"],
	from: ["startAt", "offset"],
	body: ["commentBody", "body", "comment"],
	comment: ["commentId", "id"],
	transition: ["transition", "transitionId"],
	written: ["contentFormat"],
	read: ["responseContentFormat"],
};
/** Left out when a tool has no such argument; without any other, the call can't mean what it should. */
const OPTIONAL = new Set(["fields", "limit", "page", "from", "written", "read"]);

export class JiraIssues implements TrackerAdapter {
	readonly name = "Jira";
	private readonly kept = new Map<string, { at: number; value: Promise<unknown> }>();

	constructor(
		/** The connected Atlassian account with that id (the first, without one), or why there's none. */
		private readonly account: (id?: string) => TrackerAccount,
		private readonly now: () => number = Date.now,
	) {}

	accountOf(s: Pick<TrackerSource, "account" | "team">): string {
		return `${s.account ?? ""}#${split(s.team.id).site}`;
	}

	/** Every open issue the filter matches, oldest first. */
	async issues(s: TrackerSource): Promise<TrackerIssue[]> {
		const a = await this.at(this.accountOf(s));
		const { key } = split(s.team.id);
		const { estimate } = s.maxEstimate === undefined ? {} : await this.fields(a, key);
		if (s.maxEstimate !== undefined && !estimate) throw new Error(`Jira has no story points for ${s.team.name}. Clear “Leave out estimates over” in Setup.`);
		// Your own query is used as you typed it; what's done there is left out after, as for any.
		const jql = s.jql ?? [
			`project = ${quoted(key)}`,
			...(s.label ? [`labels = ${quoted(s.label)}`] : []),
			...(s.state ? [`status = ${/^\d+$/.test(s.state.id) ? s.state.id : quoted(s.state.name)}`] : []),
			...(s.assignee ? [`assignee = ${quoted(s.assignee.id)}`] : []),
			"statusCategory != Done",
		].join(" AND ");
		const found = await this.all(a, "searchJiraIssuesUsingJql", ["issues"], { jql: /\border\s+by\b/i.test(jql) ? jql : `${jql} ORDER BY created ASC`, fields: [...FIELDS, ...(estimate ? [estimate] : [])] });
		const out: TrackerIssue[] = [];
		for (const raw of found) out.push(await this.issueOf(a, raw, estimate));
		return out.filter((i) => !isEnded(i.stateType)).sort((x, y) => x.number - y.number);
	}

	/** One issue with its text and comments; nothing when Jira says it isn't there. */
	async issue(key: string, account?: string): Promise<FullTrackerIssue | undefined> {
		const a = await this.at(account);
		const { criteria } = await this.fields(a, key.slice(0, key.lastIndexOf("-"))).catch((): Fields => ({}));
		const raw = await this.get(a, key, [...FIELDS, "description", ...(criteria ? [criteria] : [])]);
		if (!raw) return undefined;
		const f = fieldsOf(raw);
		const thread: FullTrackerIssue["thread"] = [];
		for (const c of await this.comments(a, key)) {
			const body = markdown(c.body);
			if (body) thread.push({ author: nameOf(c.author) ?? "Someone", trusted: !desk(f) && (await this.member(a, c.author)), body, at: iso(c.created) });
		}
		thread.sort((x, y) => x.at.localeCompare(y.at));
		const wanted = criteria ? markdown(f[criteria]) : "";
		const body = [markdown(f.description), ...(wanted ? [`${CRITERIA}\n\n${wanted}`] : [])].filter(Boolean).join("\n\n");
		return { ...(await this.issueOf(a, raw)), body, thread, comments: thread.length };
	}

	/** What the source can be set to: the projects of every site, and a project's statuses. Jira lists neither its labels nor who may be assigned. */
	async choices(team?: string, account?: string): Promise<TrackerChoices> {
		const a = this.signedIn(account);
		const sites = await this.sites(a);
		const teams: Named[] = [];
		for (const site of sites) {
			for (const p of await this.all({ ...a, site }, "listJiraProjects", ["projects", "values"], {})) {
				const [key, name] = [str(p.key), nameOf(p)];
				if (key && name) teams.push({ id: `${site.id}/${key}`, name: sites.length > 1 ? `${name} · ${site.name}` : name });
			}
		}
		teams.sort((x, y) => x.name.localeCompare(y.name));
		const base = { workspace: a.label, canWrite: a.canWrite, teams, labels: [] };
		if (!team) return { ...base, states: [], people: [] };
		const { site, key } = split(team);
		const there: At = { ...a, site: sites.find((s) => s.id === site) ?? gone() };
		const [states, me, fields] = await Promise.all([this.states(there, key), this.me(there), this.fields(there, key).catch((): Fields => ({}))]);
		return { ...base, states, people: me ? [me] : [], estimates: Boolean(fields.estimate) };
	}

	/**
	 * Moves an issue to a status, looking at where it is now first: never backwards, and not when it's there already or
	 * someone took it further. Only by a transition its workflow offers from there.
	 */
	async move(key: string, to: Named, o: { from?: string; account?: string } = {}): Promise<{ said: string; at?: string }> {
		const a = this.writable(await this.at(o.account));
		const raw = await this.get(a, key, ["status", "resolution"]);
		if (!raw) throw new Error(`${key} can't be read in Jira any more.`);
		const now = stateOf(fieldsOf(raw));
		const at = now?.name ?? "";
		if (now && (now.id === to.id || at === to.name)) return { said: `at ${at} already`, at };
		const target = (await this.states(a, key.slice(0, key.lastIndexOf("-")))).find((s) => s.id === to.id);
		if (!target) throw new Error(`Its project in Jira has no state ${to.name} any more. Pick another in Setup.`);
		if (now && leftWhere({ at, type: now.type }, target, o.from)) return { said: `left at ${at}` };
		const ways = await this.all(a, "listJiraIssueTransitions", ["transitions"], { issue: key }, { paged: false });
		const way = ways.map((t) => ({ id: idOf(t.id), to: status(obj(t.to)) })).find((t) => t.to?.id === to.id);
		if (!way?.id) throw new Error(`Jira's workflow has no way from ${at || "where it is"} to ${to.name}. Pick another state in Setup, or move it there.`);
		await this.do(a, "transitionJiraIssue", { issue: key, transition: way.id });
		return { said: `moved to ${target.name}`, at: target.name };
	}

	/** The state it's in now. */
	async stateOf(key: string, account?: string): Promise<string | undefined> {
		const raw = await this.get(await this.at(account), key, ["status"]);
		return raw && stateOf(fieldsOf(raw))?.name;
	}

	/** Writes the comment `id`, or a new one, and says its id. */
	async comment(key: string, body: string, o: { id?: string; account?: string } = {}): Promise<string | undefined> {
		const a = this.writable(await this.at(o.account));
		if (!o.id && body.includes(STATUS_MARK)) {
			// In a service project a comment is a reply to the customer unless it says otherwise.
			const raw = await this.get(a, key, ["project"]);
			if (raw && desk(fieldsOf(raw))) throw new Error("It's in a service project, where its customer would read the comment. Turn the comment off in Setup.");
		}
		const saved = await this.do(a, "addOrEditJiraIssueComment", { issue: key, body, written: "markdown", ...(o.id ? { comment: o.id } : {}) });
		return o.id ?? idOf(saved.id) ?? idOf(obj(saved.comment)?.id);
	}

	/** The comment that has `marker` in it, for one whose answer was lost. */
	async commentWith(key: string, marker: string, account?: string): Promise<string | undefined> {
		const found = (await this.comments(await this.at(account), key)).find((c) => markdown(c.body).includes(marker));
		return found && idOf(found.id);
	}

	/** Why a source can't be used now: no sign-in, or changes turned off for one that makes some. Asks Jira nothing. */
	problem(s: TrackerSource): string | undefined {
		try {
			const a = this.signedIn(s.account);
			if (s.move || s.comment) this.writable(a);
			return a.trouble;
		} catch (error) {
			return (error as Error).message;
		}
	}

	private writable<A extends TrackerAccount>(a: A): A {
		if (!a.canWrite) throw new Error("Creating and changing issues is off for Jira in Settings › Connectors.");
		return a;
	}

	private signedIn(account?: string): TrackerAccount {
		return this.account(account || undefined);
	}

	/** The account and site that `accountOf` wrote. */
	private async at(where = ""): Promise<At> {
		const i = where.lastIndexOf("#");
		const a = this.signedIn(i < 0 ? where : where.slice(0, i));
		const id = i < 0 ? "" : where.slice(i + 1);
		const sites = await this.sites(a);
		return { ...a, site: (id ? sites.find((s) => s.id === id) : sites[0]) ?? gone() };
	}

	/** The Jira sites the sign-in reaches. */
	private sites(a: TrackerAccount): Promise<Site[]> {
		return this.keep(`sites ${a.id}`, async () => {
			const raw = await this.do(a, "getAccessibleAtlassianResources", {});
			const list = listIn(raw, ["resources", "sites"]);
			if (!list) throw new Error("Jira's getAccessibleAtlassianResources answered in a way Piopio can't read.");
			const out = new Map<string, Site>();
			for (const s of list) {
				const id = str(s.id) ?? str(s.cloudId);
				const scopes = Array.isArray(s.scopes) ? s.scopes.map(String) : [];
				// One entry for each app of a site, or one for all of them.
				if (id && (!scopes.length || scopes.some((x) => /jira/i.test(x)))) out.set(id, { id, name: nameOf(s) ?? id, url: (str(s.url) ?? "").replace(/\/$/, "") });
			}
			if (!out.size) throw new Error("Your Atlassian sign-in reaches no Jira site. Sign in again and pick one.");
			return [...out.values()];
		});
	}

	/** The project's statuses; another project's own aren't among them. */
	private states(a: At, project: string): Promise<TrackerState[]> {
		return this.keep(`states ${a.id} ${a.site.id} ${project}`, async () => {
			const own = idOf((await this.all(a, "listJiraProjects", ["projects", "values"], {})).find((p) => str(p.key) === project)?.id);
			const out = new Map<string, TrackerState>();
			const byProject = this.takes(a, "listJiraStatuses", "project");
			for (const s of await this.all(a, "listJiraStatuses", ["statuses", "values"], byProject ? { project } : {})) {
				// Listed as themselves, or inside each type of issue of the project.
				for (const x of listIn(s, ["statuses"]) ?? [s]) {
					const state = status(x);
					const scope = idOf(obj(obj(x.scope)?.project)?.id);
					if (state && (!scope || !own || scope === own)) out.set(state.id, state);
				}
			}
			return [...out.values()].sort((x, y) => (RANK[x.type] ?? 3) - (RANK[y.type] ?? 3));
		});
	}

	/** The project's story points and acceptance criteria, which Jira keeps in fields whose ids differ in each site. */
	private fields(a: At, project: string): Promise<Fields> {
		return this.keep(`fields ${a.id} ${a.site.id} ${project}`, async () => {
			const out: Fields = {};
			const types = (await this.all(a, "listJiraProjectIssueTypesMetadata", ["issueTypes", "values"], { project })).filter((t) => t.subtask !== true).slice(0, 10);
			for (const t of types) {
				const type = idOf(t.id);
				if (!type || (out.estimate && out.criteria)) continue;
				for (const f of await this.all(a, "getJiraIssueTypeMetaWithFields", ["fields", "values"], { project, type })) {
					const id = str(f.fieldId) ?? str(f.key) ?? str(f.id);
					const name = nameOf(f) ?? "";
					if (id && /^story points?( estimate)?$/i.test(name)) out.estimate ??= id;
					if (id && /^acceptance criteria$/i.test(name)) out.criteria ??= id;
				}
			}
			return out;
		});
	}

	private async me(a: At): Promise<Named | undefined> {
		const raw = await this.do(a, "getJiraCurrentUser", {});
		const u = obj(raw.user) ?? raw;
		const id = str(u.accountId);
		return id ? { id, name: nameOf(u) ?? "You" } : undefined;
	}

	/** Whether Jira says someone has an Atlassian account; asked about them when the issue doesn't say. */
	private async member(a: At, who: unknown): Promise<boolean> {
		const u = obj(who);
		const id = str(u?.accountId);
		if (!u || !id || u.active === false) return false;
		if (str(u.accountType)) return u.accountType === "atlassian";
		return this.keep(`user ${a.id} ${a.site.id} ${id}`, async () => {
			const raw = await this.do(a, "getJiraUser", { user: id });
			const full = obj(raw.user) ?? raw;
			return full.accountType === "atlassian" && full.active !== false;
		}).catch((error: unknown) => {
			if (error instanceof NeedsSignIn) throw error;
			return false;
		});
	}

	private async issueOf(a: At, i: Json, estimateField?: string): Promise<TrackerIssue> {
		const f = fieldsOf(i);
		const [key, title] = [str(i.key), str(f.summary)];
		if (!key || !/^[A-Z][A-Z0-9_]*-\d+$/i.test(key) || !title) throw new Error("Jira answered with an issue Piopio can't read.");
		const writer = f.creator ?? f.reporter;
		const trusted = !desk(f) && (await this.member(a, writer)) && (!f.reporter || (await this.member(a, f.reporter)));
		const priority = priorityOf(nameOf(f.priority));
		const estimate = estimateField ? num(f[estimateField]) : undefined;
		const state = stateOf(f);
		return {
			tracker: "jira",
			key,
			number: Number(key.split("-").at(-1)),
			title,
			url: a.site.url ? `${a.site.url}/browse/${key}` : (str(i.webUrl) ?? ""),
			author: nameOf(f.reporter) ?? nameOf(writer) ?? "someone Jira doesn't name",
			trusted,
			labels: Array.isArray(f.labels) ? f.labels.flatMap((l) => nameOf(l) ?? []) : [],
			comments: 0,
			updatedAt: iso(f.updated),
			body: "",
			...(priority ? { priority } : {}),
			...(estimate !== undefined ? { estimate } : {}),
			...(state ? { state: state.name, stateType: state.type } : {}),
			team: `${a.site.id}/${key.slice(0, key.lastIndexOf("-"))}`,
		};
	}

	private async get(a: At, key: string, fields: string[]): Promise<Json | undefined> {
		const r = await this.call(a, "getJiraIssue", { issue: key, fields, read: "markdown" });
		if (r.isError) {
			if (/does not exist|doesn't exist|not found|do not have permission to see/i.test(r.text)) return undefined;
			throw failed("getJiraIssue", r.text);
		}
		const raw = parse(r.whole ?? r.text);
		// Some of the server's tools wrap one issue as a list of one.
		return obj(raw.issue) ?? listIn(raw, ["issues"])?.[0] ?? raw;
	}

	private comments(a: At, key: string): Promise<Json[]> {
		return this.all(a, "listJiraIssueComments", ["comments", "values"], { issue: key, read: "markdown" });
	}

	private async do(a: TrackerAccount | At, tool: string, args: Json): Promise<Json> {
		const r = await this.call(a, tool, args);
		if (r.isError) throw failed(tool, r.text);
		try {
			return parse(r.whole ?? r.text);
		} catch (error) {
			// A change was made, whatever it answered.
			if (/^(transition|addOrEdit)/.test(tool)) return {};
			throw error;
		}
	}

	/** Every page of a list, whether its pages go by a token or by a position. */
	private async all(a: At, tool: string, names: string[], args: Json, o: { paged?: boolean } = {}): Promise<Json[]> {
		const out: Json[] = [];
		let next: Json = {};
		for (let page = 0; page < PAGES; page++) {
			const r = await this.call(a, tool, { ...args, ...(o.paged === false ? {} : { limit: 50 }), ...next });
			if (r.isError) throw failed(tool, r.text);
			const raw = parse(r.whole ?? r.text);
			const list = listIn(raw, names);
			if (!list) throw new Error(`Jira's ${tool} answered in a way Piopio can't read.`);
			out.push(...list);
			if (o.paged === false) return out;
			const info = [raw, ...names.map((n) => obj(raw[n])), obj(raw.pageInfo), ...names.map((n) => obj(obj(raw[n])?.pageInfo))].filter((x): x is Json => Boolean(x));
			const token = info.map((x) => str(x.nextPageToken) ?? str(x.nextCursor) ?? (x.hasNextPage === true ? str(x.endCursor) : undefined)).find(Boolean);
			const total = info.map((x) => (typeof x.total === "number" ? x.total : undefined)).find((x) => x !== undefined);
			const more = info.some((x) => x.isLast === false || x.hasNextPage === true) || (total !== undefined && out.length < total);
			if (token) {
				if (next.page === token || !this.takes(a, tool, "page")) throw unreadable(tool);
				next = { page: token };
			} else if (more) {
				// A position only moves on with something read: an empty page that says there's more would never end.
				if (!list.length || !this.takes(a, tool, "from")) throw unreadable(tool);
				next = { from: out.length };
			} else return out;
		}
		throw new Error("Jira has too many results for this. Narrow the filter in Setup.");
	}

	private tool(a: TrackerAccount, name: string): McpToolInfo | undefined {
		return a.tools?.find((t) => t.name === name);
	}

	/** Whether a tool has that argument, by any of its names. */
	private takes(a: TrackerAccount, tool: string, arg: string): boolean {
		const props = obj(this.tool(a, tool)?.inputSchema.properties) ?? {};
		return ARGS[arg]!.some((n) => n in props);
	}

	/** Calls a tool with each argument as the tool's own schema names and shapes it. */
	private call(a: TrackerAccount | At, name: string, args: Json) {
		const tool = this.tool(a, name);
		// Its server refused the sign-in, so the tools it last listed may be another's (those of Atlassian's first one).
		if (!tool && a.trouble) throw new NeedsSignIn(a.trouble);
		if (!tool) throw new Error(`Atlassian's server doesn't offer ${name}, which a factory needs. An admin of your site may have turned it off.`);
		const props = obj(tool.inputSchema.properties) ?? {};
		const known = Object.keys(props).length > 0;
		const given: Json = {};
		for (const [arg, value] of Object.entries({ ...("site" in a ? { cloudId: a.site.id } : {}), ...args })) {
			const key = known ? ARGS[arg]!.find((n) => n in props) : ARGS[arg]![0];
			if (key) given[key] = shaped(arg, value, obj(props[key]) ?? {});
			else if (!OPTIONAL.has(arg)) throw new Error(`Atlassian changed ${name}: it takes no ${ARGS[arg]![0]} any more. Update Piopio.`);
			if (key && given[key] === undefined) delete given[key];
		}
		const lacks = (Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required.map(String) : []).filter((k) => !(k in given));
		if (lacks.length) throw new Error(`Atlassian changed ${name}: it needs ${lacks.join(", ")} now. Update Piopio.`);
		return a.call(name, given);
	}

	/** Something that seldom changes, asked once every ten minutes. */
	private keep<T>(key: string, ask: () => Promise<T>): Promise<T> {
		const had = this.kept.get(key);
		if (had && this.now() - had.at < KEEP_MS) return had.value as Promise<T>;
		const value = ask();
		this.kept.set(key, { at: this.now(), value });
		value.catch(() => this.kept.delete(key));
		return value;
	}
}

const failed = (tool: string, text: string) => new Error(`Jira (${tool}): ${text.slice(0, 300)}`);
const unreadable = (tool: string) => new Error(`Jira's ${tool} has more pages and doesn't say how to read them.`);
const gone = (): never => {
	throw new Error("Your Atlassian sign-in doesn't reach that Jira site any more. Sign in again and pick it.");
};
const parse = (text: string): Json => parseAnswer(text, "Jira");
const idOf = (v: unknown): string | undefined => (typeof v === "number" ? String(v) : str(v));
const quoted = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;
const split = (team: string) => ({ site: team.slice(0, team.indexOf("/")), key: team.slice(team.indexOf("/") + 1) });
const fieldsOf = (i: Json): Json => obj(i.fields) ?? i;
/** Whether an issue is in a service project (Jira Service Management). */
const desk = (f: Json): boolean => str(obj(f.project)?.projectTypeKey) === "service_desk";
/** In one form, since they're compared as text: Jira's own have the site's time zone. */
const iso = (v: unknown): string => (str(v) && !Number.isNaN(Date.parse(str(v)!)) ? new Date(str(v)!).toISOString() : "");

/** The list in an answer: under one of `names`, or inside it as `nodes` or `values`, or the answer itself. */
function listIn(raw: Json, names: string[]): Json[] | undefined {
	for (const v of [...names.map((n) => raw[n]), raw.items, raw.results, raw.nodes, raw.data]) {
		const list = Array.isArray(v) ? v : [obj(v)?.nodes, obj(v)?.values, obj(v)?.items].find(Array.isArray);
		if (list) return (list as unknown[]).flatMap((x): Json[] => (obj(x) ? [obj(x)!] : []));
	}
	return undefined;
}

/** A value as the schema wants it: a list or one text, an object with an id, one of its own words. */
function shaped(arg: string, value: unknown, schema: Json): unknown {
	const types = [schema.type, ...(Array.isArray(schema.anyOf) ? schema.anyOf.map((x) => obj(x)?.type) : [])].flat();
	if (arg === "fields" && types.includes("string") && !types.includes("array")) return (value as string[]).join(",");
	if (arg === "transition") return types.includes("object") || (!types.includes("string") && !Object.keys(schema).length) ? { id: value } : value;
	if (arg === "written" || arg === "read") return Array.isArray(schema.enum) ? schema.enum.find((x) => new RegExp(String(value), "i").test(String(x))) : value;
	if (arg === "limit" && typeof schema.maximum === "number") return Math.min(Number(value), schema.maximum);
	return value;
}

/** Jira's three kinds of status, in the words of trackers.ts. */
function status(s?: Json): TrackerState | undefined {
	const [id, name] = [idOf(s?.id), nameOf(s)];
	const category = obj(s?.statusCategory);
	const kind = (str(category?.key) ?? nameOf(s?.statusCategory) ?? "").toLowerCase();
	const type = /^(new|to do|todo)$/.test(kind) ? "unstarted" : kind === "done" ? "completed" : kind ? "started" : "";
	return id && name ? { id, name, type } : undefined;
}

/** An issue's status; one that ended without being done says so in its resolution. */
function stateOf(f: Json): TrackerState | undefined {
	const s = status(obj(f.status));
	if (s?.type !== "completed") return s;
	const how = nameOf(f.resolution) ?? "";
	const words = `${how} ${s.name}`;
	return { ...s, type: /duplicate/i.test(words) ? "duplicate" : /won.?t|cancel|declin|reject|cannot reproduce|incomplete/i.test(words) ? "canceled" : "completed" };
}

/** 1 (urgent) to 4 (low), from Jira's usual names; a site's own names order nothing. */
function priorityOf(name?: string): number | undefined {
	const n = name?.toLowerCase() ?? "";
	return /^(highest|blocker|critical|urgent)$/.test(n) ? 1 : /^(high|major)$/.test(n) ? 2 : n === "medium" ? 3 : /^(low|lowest|minor|trivial)$/.test(n) ? 4 : undefined;
}

/** Text as Markdown: as it comes, or from Jira's own document format. */
export function markdown(v: unknown): string {
	if (typeof v === "string") return v.trim();
	const doc = obj(v);
	return doc ? blocks(doc).trim() : "";
}

const inside = (n: Json): Json[] => (Array.isArray(n.content) ? n.content.flatMap((x): Json[] => (obj(x) ? [obj(x)!] : [])) : []);

function blocks(n: Json): string {
	return inside(n).map(block).filter(Boolean).join("\n\n");
}

function block(n: Json): string {
	const attrs = obj(n.attrs) ?? {};
	const items = (mark: (x: Json, i: number) => string) =>
		inside(n)
			.map((x, i) => (/List$/.test(String(x.type)) ? block(x).replace(/^/gm, "  ") : `${mark(x, i)}${(inside(x).some((y) => /^(text|hardBreak)$/.test(String(y.type))) ? line(x) : inside(x).map(block).join("\n")).replace(/\n/g, "\n  ")}`))
			.join("\n");
	switch (n.type) {
		case "paragraph":
			return line(n);
		case "heading":
			return `${"#".repeat(num(attrs.level) ?? 2)} ${line(n)}`;
		case "bulletList":
			return items(() => "- ");
		case "orderedList":
			return items((_, i) => `${i + (num(attrs.order) ?? 1)}. `);
		case "taskList":
			return items((x) => (obj(x.attrs)?.state === "DONE" ? "- [x] " : "- [ ] "));
		case "codeBlock":
			return `\`\`\`${str(attrs.language) ?? ""}\n${inside(n).map((x) => String(x.text ?? "")).join("")}\n\`\`\``;
		case "blockquote":
		case "panel":
			return blocks(n).replace(/^/gm, "> ");
		case "rule":
			return "---";
		case "table":
			return inside(n).map((row) => `| ${inside(row).map((c) => blocks(c).replace(/\s*\n\s*/g, " ")).join(" | ")} |`).join("\n");
		case "mediaSingle":
		case "mediaGroup":
			return inside(n).filter((x) => x.type === "media").map(() => "![attachment](jira)").join("\n");
		default:
			return inside(n).some((x) => x.type === "text") ? line(n) : inside(n).length ? blocks(n) : piece(n);
	}
}

const line = (n: Json): string => inside(n).map(piece).join("");

/** A piece of a line: text with its marks, a mention, a link's card. */
function piece(n: Json): string {
	const attrs = obj(n.attrs) ?? {};
	if (n.type === "hardBreak") return "\n";
	if (n.type !== "text") return n.type === "date" ? iso(new Date(Number(attrs.timestamp)).toString()).slice(0, 10) : (str(attrs.text) ?? str(attrs.shortName) ?? str(attrs.url) ?? (n.type === "media" || n.type === "mediaInline" ? "![attachment](jira)" : ""));
	const text = String(n.text ?? "");
	return (Array.isArray(n.marks) ? n.marks : []).reduce((t: string, m) => {
		const mark = obj(m);
		if (mark?.type === "code") return `\`${t}\``;
		if (mark?.type === "strong") return `**${t}**`;
		if (mark?.type === "em") return `*${t}*`;
		if (mark?.type === "strike") return `~~${t}~~`;
		const href = mark?.type === "link" ? str(obj(mark.attrs)?.href) : undefined;
		return href ? `[${t}](${href})` : t;
	}, text);
}
