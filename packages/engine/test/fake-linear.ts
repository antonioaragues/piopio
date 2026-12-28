import type { McpCall } from "../src/connectors/types.js";
import { LinearIssues } from "../src/factories/linear.js";

/** A Linear for tests: its MCP tools' answers as JSON text, from what's in these lists. */
export type FakeIssue = { id: string; title: string; description: string; status: string; labels: string[]; createdById?: string; createdBy?: string; assigneeId?: string; priority: { value: number; name: string }; estimate?: { value: number; name: string }; updatedAt: string; teamId: string; team: string; url: string };

export function fakeLinear() {
	const statuses = [
		{ id: "s-back", type: "backlog", name: "Backlog" },
		{ id: "s-todo", type: "unstarted", name: "Todo" },
		{ id: "s-prog", type: "started", name: "In Progress" },
		{ id: "s-rev", type: "started", name: "In Review" },
		{ id: "s-done", type: "completed", name: "Done" },
		{ id: "s-can", type: "canceled", name: "Canceled" },
	];
	const users = [
		{ id: "u-ana", name: "Ana", isGuest: false, isActive: true },
		{ id: "u-bo", name: "Bo", isGuest: false, isActive: true },
		{ id: "u-gil", name: "Gil", isGuest: true, isActive: true },
		{ id: "u-ghost", name: "Who knows" },
	];
	const issues: FakeIssue[] = [];
	const comments: { id: string; issueId: string; body: string; author?: { id: string; name: string }; createdAt: string }[] = [];
	const calls: string[] = [];
	const state = { fail: undefined as Error | undefined, failTool: "", canWrite: true, page: 50, loseAnswer: false, clock: 0 };
	const tick = () => new Date(Date.parse("2026-12-21T10:00:00Z") + ++state.clock * 1000).toISOString();
	const withType = (i: FakeIssue) => ({ ...i, statusType: statuses.find((s) => s.name === i.status)?.type });
	const page = (name: string, all: unknown[], args: Record<string, unknown>) => {
		const from = Number(args.cursor ?? 0);
		const size = Math.min(state.page, Number(args.limit ?? 50));
		const next = from + size;
		return { [name]: all.slice(from, next), hasNextPage: next < all.length, ...(next < all.length ? { cursor: String(next) } : {}) };
	};
	const answers: Record<string, (a: Record<string, unknown>) => unknown> = {
		list_users: (a) => page("users", users, a),
		list_teams: (a) => page("teams", [{ id: "t-eng", name: "Engineering" }], a),
		list_issue_statuses: () => statuses,
		list_issue_labels: (a) => page("labels", [{ name: "factory" }, { name: "bug" }], a),
		list_issues: (a) => page("issues", issues.filter((i) => i.teamId === a.team && (!a.label || i.labels.includes(String(a.label))) && (!a.state || statuses.find((s) => s.id === a.state)?.name === i.status) && (!a.assignee || i.assigneeId === a.assignee)).map(({ description: _d, ...i }) => withType({ ...i, description: "" })), a),
		get_issue: (a) => {
			const i = issues.find((x) => x.id === a.id);
			if (!i) throw new Error("Entity not found: Issue");
			return withType(i);
		},
		list_comments: (a) => page("comments", comments.filter((c) => c.issueId === a.issueId), a),
		save_issue: (a) => {
			const i = issues.find((x) => x.id === a.id)!;
			i.status = statuses.find((s) => s.id === a.state)!.name;
			i.updatedAt = tick();
			return withType(i);
		},
		save_comment: (a) => {
			const had = comments.find((c) => c.id === a.id);
			if (had) had.body = String(a.body);
			const c = had ?? { id: `c-${comments.length + 1}`, issueId: String(a.issueId), body: String(a.body), author: { id: "u-ana", name: "Ana" }, createdAt: tick() };
			if (!had) comments.push(c);
			issues.find((x) => x.id === c.issueId)!.updatedAt = tick();
			if (state.loseAnswer) throw Object.assign(new Error("socket hang up"), { lost: true });
			return c;
		},
	};
	const call: McpCall = async (tool, args) => {
		calls.push(tool === "save_issue" ? `${tool}:${args.id}->${args.state}` : tool === "save_comment" ? `${tool}:${args.id ?? "new"}` : tool);
		if (state.fail && (!state.failTool || state.failTool === tool)) throw state.fail;
		try {
			return { text: JSON.stringify(answers[tool]!(args)), isError: false };
		} catch (error) {
			if ((error as { lost?: true }).lost) throw error;
			return { text: (error as Error).message, isError: true };
		}
	};
	const add = (n: number, o: Partial<FakeIssue> = {}): FakeIssue => {
		const i: FakeIssue = { id: `ENG-${n}`, title: `Issue ${n}`, description: `Make ${n} work.`, status: "Todo", labels: ["factory"], createdById: "u-ana", createdBy: "Ana", priority: { value: 0, name: "No priority" }, updatedAt: tick(), teamId: "t-eng", team: "Engineering", url: `https://linear.app/shop/issue/ENG-${n}`, ...o };
		issues.push(i);
		return i;
	};
	const linear = new LinearIssues(() => ({ id: "a-1", label: "Shop", call, canWrite: state.canWrite }));
	return { linear, issues, comments, users, statuses, calls, state, add, tick, say: (id: string, by: string, body: string) => comments.push({ id: `c-${comments.length + 1}`, issueId: id, body, author: { id: by, name: users.find((u) => u.id === by)?.name ?? by }, createdAt: tick() }) };
}

export const TEAM = { id: "t-eng", name: "Engineering" };
export const PROGRESS = { id: "s-prog", name: "In Progress" };
export const REVIEW = { id: "s-rev", name: "In Review" };
export const DONE = { id: "s-done", name: "Done" };
