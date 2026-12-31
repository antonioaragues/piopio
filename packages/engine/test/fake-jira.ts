import type { McpCall, McpToolInfo } from "../src/connectors/types.js";
import { JiraIssues } from "../src/factories/jira.js";

type Who = { accountId: string; displayName: string; accountType?: string; active?: boolean };
type FakeIssue = { key: string; summary: string; description: unknown; status: string; labels: string[]; creator: Who; reporter: Who; priority?: string; points?: number; criteria?: unknown; resolution?: string; updated: string; type?: string };

const text = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { type: "string" }]));
const list = { type: "array", items: { type: "string" } };
/** Each tool's arguments as Atlassian's first server named them; the second doesn't document its own. */
const SCHEMAS: Record<string, { properties: Record<string, unknown>; required: string[] }> = {
	getAccessibleAtlassianResources: { properties: {}, required: [] },
	getJiraCurrentUser: { properties: text("cloudId"), required: ["cloudId"] },
	getJiraUser: { properties: text("cloudId", "accountId"), required: ["cloudId", "accountId"] },
	listJiraProjects: { properties: { ...text("cloudId"), maxResults: { type: "number", maximum: 50 }, startAt: { type: "number" } }, required: ["cloudId"] },
	listJiraStatuses: { properties: { ...text("cloudId"), maxResults: { type: "number" }, startAt: { type: "number" } }, required: ["cloudId"] },
	listJiraProjectIssueTypesMetadata: { properties: text("cloudId", "projectIdOrKey"), required: ["cloudId", "projectIdOrKey"] },
	getJiraIssueTypeMetaWithFields: { properties: text("cloudId", "projectIdOrKey", "issueTypeId"), required: ["cloudId", "projectIdOrKey", "issueTypeId"] },
	searchJiraIssuesUsingJql: { properties: { ...text("cloudId", "jql", "nextPageToken"), fields: list, maxResults: { type: "number" } }, required: ["cloudId", "jql"] },
	getJiraIssue: { properties: { ...text("cloudId", "issueIdOrKey"), fields: list, responseContentFormat: { type: "string", enum: ["adf", "markdown"] } }, required: ["cloudId", "issueIdOrKey"] },
	listJiraIssueComments: { properties: { ...text("cloudId", "issueIdOrKey"), maxResults: { type: "number" }, startAt: { type: "number" } }, required: ["cloudId", "issueIdOrKey"] },
	listJiraIssueTransitions: { properties: text("cloudId", "issueIdOrKey"), required: ["cloudId", "issueIdOrKey"] },
	transitionJiraIssue: { properties: { ...text("cloudId", "issueIdOrKey"), transition: { type: "object", properties: { id: { type: "string" } } } }, required: ["cloudId", "issueIdOrKey", "transition"] },
	addOrEditJiraIssueComment: { properties: { ...text("cloudId", "issueIdOrKey", "commentBody", "commentId"), contentFormat: { type: "string", enum: ["adf", "markdown"] } }, required: ["cloudId", "issueIdOrKey", "commentBody"] },
};

/** A Jira for tests: Atlassian's tools with their schemas, and answers as Jira's own API gives them. */
export function fakeJira() {
	const ana: Who = { accountId: "u-ana", displayName: "Ana", accountType: "atlassian", active: true };
	const bo: Who = { accountId: "u-bo", displayName: "Bo", active: true };
	const cus: Who = { accountId: "u-cus", displayName: "A customer", accountType: "customer", active: true };
	const bot: Who = { accountId: "u-bot", displayName: "Mail Handler", accountType: "app", active: true };
	const people: Who[] = [ana, { ...bo, accountType: "atlassian" }, cus, bot];
	const cat = (key: string) => ({ key, name: { new: "To Do", indeterminate: "In Progress", done: "Done" }[key] });
	const statuses = [
		{ id: "1", name: "To Do", statusCategory: cat("new") },
		{ id: "3", name: "In Progress", statusCategory: cat("indeterminate") },
		{ id: "4", name: "In Review", statusCategory: cat("indeterminate") },
		{ id: "9", name: "Done", statusCategory: cat("done") },
		{ id: "77", name: "Another project's", statusCategory: cat("new"), scope: { type: "PROJECT", project: { id: "999" } } },
	];
	const projects = [{ id: "100", key: "APP", name: "App", projectTypeKey: "software" }, { id: "200", key: "HELP", name: "Help desk", projectTypeKey: "service_desk" }];
	const issues: FakeIssue[] = [];
	const comments: { id: string; key: string; body: unknown; author: Who; created: string }[] = [];
	const calls: { tool: string; args: Record<string, unknown> }[] = [];
	const state = { fail: undefined as Error | undefined, canWrite: true, page: 50, clock: 0, sites: 1, from: {} as Record<string, string[]>, trouble: undefined as string | undefined };
	const tick = () => new Date(Date.parse("2026-12-21T10:00:00Z") + ++state.clock * 1000).toISOString().replace("Z", "+0000");
	const tools: McpToolInfo[] = Object.entries(SCHEMAS).map(([name, inputSchema]) => ({ name, description: name, inputSchema: { type: "object", ...inputSchema }, access: "read" }));
	const raw = (i: FakeIssue, fields?: string[]) => {
		const all: Record<string, unknown> = {
			summary: i.summary,
			description: i.description,
			status: statuses.find((s) => s.name === i.status),
			resolution: i.resolution ? { name: i.resolution } : null,
			priority: i.priority ? { name: i.priority } : null,
			labels: i.labels,
			creator: i.creator,
			reporter: i.reporter,
			assignee: null,
			project: projects.find((p) => i.key.startsWith(`${p.key}-`)),
			created: i.updated,
			updated: i.updated,
			customfield_10016: i.points ?? null,
			customfield_10050: i.criteria ?? null,
		};
		return { id: `1${i.key.split("-")[1]}`, key: i.key, fields: fields ? Object.fromEntries(fields.map((f) => [f, all[f]])) : all };
	};
	const placed = (name: string, all: unknown[], a: Record<string, unknown>) => {
		const from = Number(a.startAt ?? 0);
		const to = from + state.page;
		return { [name]: all.slice(from, to), startAt: from, maxResults: state.page, total: all.length };
	};
	const answers: Record<string, (a: Record<string, unknown>) => unknown> = {
		// One entry for each app of a site.
		getAccessibleAtlassianResources: () => [{ id: "site-1", name: "shop", url: "https://shop.atlassian.net", scopes: ["read:jira:agent-interface"] }, { id: "site-1", name: "shop", url: "https://shop.atlassian.net", scopes: ["read:confluence:agent-interface"] }, ...(state.sites > 1 ? [{ id: "site-2", name: "other", url: "https://other.atlassian.net", scopes: [] }] : [])],
		getJiraCurrentUser: () => ana,
		getJiraUser: (a) => people.find((p) => p.accountId === a.accountId) ?? {},
		listJiraProjects: (a) => placed("values", projects, a),
		listJiraStatuses: (a) => placed("values", statuses, a),
		listJiraProjectIssueTypesMetadata: () => ({ issueTypes: [{ id: "10", name: "Task", subtask: false }, { id: "11", name: "Sub-task", subtask: true }] }),
		getJiraIssueTypeMetaWithFields: () => ({ fields: [{ fieldId: "summary", name: "Summary" }, { fieldId: "customfield_10016", name: "Story point estimate" }, { fieldId: "customfield_10050", name: "Acceptance Criteria" }] }),
		searchJiraIssuesUsingJql: (a) => {
			const jql = String(a.jql);
			// Jira's own words for a query it can't read.
			if (/\bnonsense\b/.test(jql)) throw new Error("Error in the JQL Query: The character 'n' is a reserved JQL character.");
			const label = jql.match(/labels = "([^"]+)"/)?.[1];
			// A query of your own: `key in (APP-1, APP-3)`, which may name what's done too.
			const keys = jql.match(/key in \(([^)]*)\)/)?.[1]?.split(",").map((k) => k.trim());
			const all = keys ? issues.filter((i) => keys.includes(i.key)) : issues.filter((i) => jql.includes(`project = "${i.key.split("-")[0]}"`) && (!label || i.labels.includes(label)) && i.status !== "Done");
			const from = Number(a.nextPageToken ?? 0);
			const to = from + state.page;
			return { issues: all.slice(from, to).map((i) => raw(i, a.fields as string[])), isLast: to >= all.length, ...(to < all.length ? { nextPageToken: String(to) } : {}) };
		},
		getJiraIssue: (a) => {
			const i = issues.find((x) => x.key === a.issueIdOrKey);
			if (!i) throw new Error("Issue does not exist or you do not have permission to see it.");
			return raw(i, a.fields as string[]);
		},
		listJiraIssueComments: (a) => placed("comments", comments.filter((c) => c.key === a.issueIdOrKey), a),
		listJiraIssueTransitions: (a) => {
			const at = issues.find((x) => x.key === a.issueIdOrKey)!.status;
			return { transitions: statuses.filter((s) => (state.from[at] ?? ["To Do", "In Progress", "In Review", "Done"]).includes(s.name)).map((to) => ({ id: `t-${to.id}`, name: `Go to ${to.name}`, to })) };
		},
		transitionJiraIssue: (a) => {
			const i = issues.find((x) => x.key === a.issueIdOrKey)!;
			i.status = statuses.find((s) => `t-${s.id}` === (a.transition as { id: string }).id)!.name;
			i.updated = tick();
			return undefined;
		},
		addOrEditJiraIssueComment: (a) => {
			const had = comments.find((c) => c.id === a.commentId);
			if (had) had.body = a.commentBody;
			const c = had ?? { id: `${comments.length + 500}`, key: String(a.issueIdOrKey), body: a.commentBody, author: ana, created: tick() };
			if (!had) comments.push(c);
			issues.find((x) => x.key === c.key)!.updated = tick();
			return c;
		},
	};
	const call: McpCall = async (tool, args) => {
		calls.push({ tool, args });
		if (state.fail) throw state.fail;
		try {
			const answer = answers[tool]!(args);
			return { text: answer === undefined ? "Done." : JSON.stringify(answer), isError: false };
		} catch (error) {
			return { text: (error as Error).message, isError: true };
		}
	};
	const add = (n: number, o: Partial<FakeIssue> = {}): FakeIssue => {
		const i: FakeIssue = { key: `APP-${n}`, summary: `Issue ${n}`, description: `Make ${n} work.`, status: "To Do", labels: ["factory"], creator: ana, reporter: ana, updated: tick(), ...o };
		issues.push(i);
		return i;
	};
	const jira = new JiraIssues(() => ({ id: "atlassian:u-ana", label: "ana@example.com", call, tools, canWrite: state.canWrite, ...(state.trouble ? { trouble: state.trouble } : {}) }));
	return { jira, issues, comments, statuses, calls, state, tools, add, tick, ana, bo, cus, bot, used: (tool: string) => calls.filter((c) => c.tool === tool) };
}

export const APP = { id: "site-1/APP", name: "App" };
