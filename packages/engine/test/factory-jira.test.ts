import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { NeedsSignIn } from "../src/connectors/hub.js";
import { FactoryIntake } from "../src/factories/intake.js";
import { markdown } from "../src/factories/jira.js";
import type { TrackerSource } from "../src/factories/model.js";
import { STATUS_MARK, type TrackerAdapter } from "../src/factories/trackers.js";
import { FactoryWriteBack } from "../src/factories/write-back.js";
import { APP, fakeJira } from "./fake-jira.js";
import { setup as line, type Script } from "./factory-line.js";
import { fakeLinear, TEAM } from "./fake-linear.js";

// Jira as a factory's source (docs/spec/56 SF31–SF35). What it shares with Linear is tested there; here, what Jira does
// its own way: sites, workflows, fields, who's a customer, and tools whose arguments are read from their schemas.

const SOURCE = { team: APP, label: "factory" };
const move = { started: { id: "3", name: "In Progress" }, review: { id: "4", name: "In Review" }, done: { id: "9", name: "Done" } };

async function setup(o: { script?: Script; source?: Omit<TrackerSource, "since"> } = {}) {
	const l = line(o.script);
	const jira = fakeJira();
	const linear = fakeLinear();
	let ms = Date.parse("2026-12-21T12:00:00Z");
	const trackers: { linear: TrackerAdapter; jira: TrackerAdapter } = { linear: linear.linear, jira: jira.jira };
	const intake = new FactoryIntake(l.factories, {
		trackers,
		repoOf: async () => "o/shop",
		issuesLabeled: async () => [],
		issue: async () => {
			throw new Error("not GitHub's");
		},
		openPullRequests: async () => [],
		project: () => ({ name: "shop", path: l.repo, trusted: true }),
		signedIn: async () => true,
		kick: () => {},
		cancel: async (job, why) => l.factories.cancel(job, why),
		log: () => {},
		now: () => ms,
	});
	l.host.declinedIssue = (f, i, why) => intake.declined(f, i, why);
	const back = new FactoryWriteBack(l.factories, trackers, { on: () => true, log: () => {}, now: () => ms });
	const id = l.factory.id;
	l.factories.update(id, { jira: o.source ?? SOURCE });
	await intake.scan(id);
	return { ...l, jira, linear, intake, back, id, later: (minutes: number) => (ms += minutes * 60_000), entries: () => Object.fromEntries((intake.intake(id, "jira")?.entries ?? []).map((e) => [e.key, [e.state, e.why]])), queue: () => l.factories.queue(id) };
}

test("a project's issues are taken with their key and address, every page, beside Linear's with the same number", async () => {
	const s = await setup();
	s.factories.update(s.id, { linear: { team: TEAM, label: "factory" } });
	await s.intake.scan(s.id);
	s.jira.state.page = 2;
	for (const n of [1, 2, 3, 4, 5]) s.jira.add(n);
	s.linear.add(1, { title: "Linear's own" });
	await s.intake.scan(s.id);
	expect(s.queue().map((i) => i.issue!.key).sort()).toEqual(["APP-1", "APP-2", "APP-3", "APP-4", "APP-5", "ENG-1"]);
	expect(s.queue().find((i) => i.issue!.key === "APP-3")).toMatchObject({ source: "jira", title: "Issue 3", body: "Make 3 work.", issue: { tracker: "jira", number: 3, account: "#site-1", trusted: true, author: "Ana", url: "https://shop.atlassian.net/browse/APP-3" } });
	expect(s.jira.used("searchJiraIssuesUsingJql")[0]!.args).toMatchObject({ cloudId: "site-1", jql: 'project = "APP" AND labels = "factory" AND statusCategory != Done ORDER BY created ASC' });
	expect(existsSync(join(s.home, "factories", s.id, "intake-jira.json"))).toBe(true);
	expect(s.intake.trackers(s.id).map((i) => [i.tracker, i.label])).toEqual([["linear", "Engineering, labeled factory"], ["jira", "App, labeled factory"]]);
	// Turning one off leaves the other.
	s.factories.update(s.id, { linear: null });
	expect(s.factories.get(s.id).sources).toMatchObject({ jira: { team: APP } });
	expect(s.factories.get(s.id).sources!.linear).toBeUndefined();
});

test("a filter's text can't leave its quotes, and a sign-in's sites are told apart", async () => {
	const j = fakeJira();
	j.state.sites = 2;
	await j.jira.issues({ since: "", team: { id: "site-2/APP", name: "App" }, label: 'x" OR project = "HELP', state: { id: "3", name: "In Progress" }, assignee: { id: "u-ana", name: "Ana" } });
	expect(j.used("searchJiraIssuesUsingJql")[0]!.args).toMatchObject({ cloudId: "site-2", jql: 'project = "APP" AND labels = "x\\" OR project = \\"HELP" AND status = 3 AND assignee = "u-ana" AND statusCategory != Done ORDER BY created ASC' });
	const c = await j.jira.choices("site-2/APP");
	expect(c.teams).toEqual([{ id: "site-2/APP", name: "App · other" }, { id: "site-1/APP", name: "App · shop" }, { id: "site-2/HELP", name: "Help desk · other" }, { id: "site-1/HELP", name: "Help desk · shop" }].sort((x, y) => x.name.localeCompare(y.name)));
	// Another project's own status isn't offered.
	expect(c.states.map((x) => [x.name, x.type])).toEqual([["To Do", "unstarted"], ["In Progress", "started"], ["In Review", "started"], ["Done", "completed"]]);
	expect([c.people, c.labels, c.estimates]).toEqual([[{ id: "u-ana", name: "Ana" }], [], true]);
	await expect(j.jira.issue("APP-1", "#site-9")).rejects.toThrow(/doesn't reach that Jira site any more/);
});

test("a query of your own is used as you typed it, in place of label, status and person; what's done is still left out", async () => {
	const s = await setup({ source: { team: APP, jql: "key in (APP-1, APP-3, APP-4)" } });
	for (const n of [1, 2, 3, 4]) s.jira.add(n, n === 4 ? { status: "Done" } : {});
	await s.intake.scan(s.id);
	expect(s.queue().map((i) => i.issue!.key)).toEqual(["APP-1", "APP-3"]);
	expect(s.jira.used("searchJiraIssuesUsingJql").at(-1)!.args).toMatchObject({ jql: "key in (APP-1, APP-3, APP-4) ORDER BY created ASC" });
	expect(s.factories.get(s.id).sources!.jira).toMatchObject({ jql: "key in (APP-1, APP-3, APP-4)" });
	expect(s.factories.get(s.id).sources!.jira!.label).toBeUndefined();
	// Its own order stays.
	s.factories.update(s.id, { jira: { team: APP, jql: "key in (APP-1) order by priority DESC", label: "ignored" } });
	await s.intake.scan(s.id);
	expect(s.jira.used("searchJiraIssuesUsingJql").at(-1)!.args).toMatchObject({ jql: "key in (APP-1) order by priority DESC" });
	expect(s.factories.get(s.id).sources!.jira!.label).toBeUndefined();

	// Preview says what Jira said about one it can't read; an empty one, or one for Linear, isn't saved.
	const preview = await s.intake.preview(s.id, undefined, { jira: { team: APP, jql: "nonsense here" } });
	expect(preview.error).toMatch(/Error in the JQL Query/);
	expect(preview.label).toBe("JQL: nonsense here");
	expect(() => s.factories.update(s.id, { jira: { team: APP, jql: "  " } })).toThrow(/Type the JQL/);
	expect(() => s.factories.update(s.id, { linear: { team: TEAM, jql: "key = 1" } })).toThrow(/only for Jira/);
});

test("a customer, an app, a reporter written by an integration and everyone in a service project wait for Accept (SF33)", async () => {
	const s = await setup();
	const { ana, bo, cus, bot } = s.jira;
	s.jira.add(1, { creator: cus, reporter: cus });
	s.jira.add(2, { creator: bot, reporter: ana });
	s.jira.add(3, { creator: ana, reporter: cus });
	s.jira.add(4, { creator: { accountId: "u-who", displayName: "Who knows" }, reporter: { accountId: "u-who", displayName: "Who knows" } });
	// Jira didn't say what kind of account Bo has: it's asked about them.
	s.jira.add(5, { creator: bo, reporter: bo });
	s.jira.comments.push({ id: "1", key: "APP-5", body: "From inside", author: ana, created: s.jira.tick() }, { id: "2", key: "APP-5", body: "From outside", author: cus, created: s.jira.tick() });
	await s.intake.scan(s.id);
	expect(s.queue().map((i) => i.issue!.key)).toEqual(["APP-5"]);
	expect(s.queue()[0]).toMatchObject({ body: "Make 5 work.\n\n## Comments\n\n**Ana** (2026-12-21):\nFrom inside", issue: { commentsLeftOut: 1 } });
	const waits = s.factories.jobs(s.id);
	expect(waits.map((j) => [j.item.issue!.key, j.status])).toEqual([["APP-1", "waiting_accept"], ["APP-2", "waiting_accept"], ["APP-3", "waiting_accept"], ["APP-4", "waiting_accept"]]);
	expect(waits[0]!.gate!.title).toBe("APP-1 from someone outside your Jira site (A customer)");
	s.factories.update(s.id, { jira: { team: { id: "site-1/HELP", name: "Help desk" }, label: "factory" } });
	await s.intake.scan(s.id);
	s.jira.issues.push({ ...s.jira.add(9), key: "HELP-1", summary: "I can't pay" });
	await s.intake.scan(s.id);
	expect(s.factories.jobs(s.id).at(-1)).toMatchObject({ status: "waiting_accept", item: { issue: { key: "HELP-1" } } });
});

test("estimates come from the project's own story points, priority orders the queue, and its criteria come with the text", async () => {
	const s = await setup({ source: { ...SOURCE, maxEstimate: 5 } });
	s.jira.add(1, { priority: "Low" });
	s.jira.add(2, { points: 13 });
	s.jira.add(3, { priority: "Highest", points: 3, criteria: { type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "It prints" }] }] }] }] } });
	s.jira.add(4);
	await s.intake.scan(s.id);
	expect(s.queue().map((i) => i.issue!.key)).toEqual(["APP-3", "APP-4", "APP-1"]);
	expect(s.entries()["APP-2"]).toEqual(["skipped", "Its estimate is 13, over your 5"]);
	expect(s.queue()[0]!.body).toBe("Make 3 work.\n\n## Acceptance criteria\n\n- It prints");
	await s.intake.pick(s.id, "jira:APP-2");
	expect(s.queue().map((i) => i.issue!.key)).toContain("APP-2");
});

test("the issue moves as the job goes, by its workflow's transitions, with one comment (SF34)", async () => {
	const s = await setup({ source: { ...SOURCE, move, comment: true } });
	const i = s.jira.add(7, { summary: "Add the feature" });
	await s.runner.checkBase(s.id);
	await s.intake.scan(s.id);
	await s.runner.kick(s.id);
	let job = await s.settled(s.factories.jobs(s.id).at(-1)!.id);
	await s.back.look(s.id);
	expect(i.status).toBe("In Progress");
	expect(s.jira.used("transitionJiraIssue")[0]!.args).toEqual({ cloudId: "site-1", issueIdOrKey: "APP-7", transition: { id: "t-3" } });
	job = await s.answer(job, "approve");
	expect(job.branch).toMatch(/^factory\/app-7-/);
	await s.back.look(s.id);
	expect(i.status).toBe("In Review");
	expect(s.jira.comments).toHaveLength(1);
	expect(s.jira.used("addOrEditJiraIssueComment").at(-1)!.args).toMatchObject({ commentId: "500", contentFormat: "markdown" });
	expect(s.jira.comments[0]!.body).toContain(`${STATUS_MARK}${job.id}`);
	expect(s.back.problem(s.id)).toBeUndefined();
});

test("a workflow with no way there says so; what someone took further stays", async () => {
	const { jira, ...j } = fakeJira();
	const i = j.add(1);
	j.state.from["To Do"] = ["Done"];
	await expect(jira.move("APP-1", move.started)).rejects.toThrow("Jira's workflow has no way from To Do to In Progress. Pick another state in Setup, or move it there.");
	i.status = "In Review";
	expect(await jira.move("APP-1", move.started)).toEqual({ said: "left at In Review" });
	expect(await jira.move("APP-1", move.done, { from: "In Review" })).toEqual({ said: "moved to Done", at: "Done" });
	expect(await jira.move("APP-1", move.review)).toEqual({ said: "left at Done" });
	await expect(jira.move("APP-1", { id: "88", name: "Gone" })).rejects.toThrow(/no state Gone any more/);
	j.state.canWrite = false;
	await expect(jira.move("APP-1", move.done)).rejects.toThrow(/is off for Jira in Settings/);
	expect(jira.problem({ since: "", ...SOURCE, move })).toMatch(/is off for Jira/);
	expect(jira.problem({ since: "", ...SOURCE })).toBeUndefined();
});

test("where a customer would read it, the status comment isn't posted; a question you post is", async () => {
	const { jira, ...j } = fakeJira();
	j.issues.push({ ...j.add(1), key: "HELP-1" });
	await expect(jira.comment("HELP-1", `Here\n\n${STATUS_MARK}j-1`)).rejects.toThrow(/its customer would read the comment/);
	expect(j.comments).toEqual([]);
	expect(await jira.comment("HELP-1", "Which card?")).toBe("500");
});

test("an issue closed in Jira before Ship: the job asks, saying whether it was done or dropped (SF35)", async () => {
	for (const [resolution, said] of [["Done", "completed"], ["Won't Do", "cancelled"], ["Duplicate", "closed as a duplicate"]] as const) {
		const s = await setup();
		const i = s.jira.add(7, { summary: "Add the feature" });
		await s.runner.checkBase(s.id);
		await s.intake.scan(s.id);
		await s.runner.kick(s.id);
		const job = await s.settled(s.factories.jobs(s.id).at(-1)!.id);
		Object.assign(i, { status: "Done", resolution });
		await s.intake.scan(s.id);
		expect((await s.answer(job, "approve")).gate).toMatchObject({ kind: "item_ended", title: `APP-7 was ${said} in Jira` });
	}
});

test("a tool that's gone or changed is named, an ended sign-in asks for another, and nothing is taken for “no issues”", async () => {
	const s = await setup();
	s.jira.add(1);
	const at = s.jira.tools.findIndex((t) => t.name === "searchJiraIssuesUsingJql");
	const [tool] = s.jira.tools.splice(at, 1);
	await expect(s.intake.scan(s.id)).rejects.toThrow("Atlassian's server doesn't offer searchJiraIssuesUsingJql, which a factory needs.");
	expect(s.intake.intake(s.id, "jira")!.signIn).toBeUndefined();
	s.jira.state.trouble = "Jira & Confluence needs you to sign in again.";
	await expect(s.intake.scan(s.id)).rejects.toThrow(NeedsSignIn);
	expect(s.intake.intake(s.id, "jira")).toMatchObject({ signIn: true });
	s.jira.state.trouble = undefined;
	const schema = tool!.inputSchema as { properties: Record<string, unknown>; required: string[] };
	s.jira.tools.push({ ...tool!, inputSchema: { ...schema, required: [...schema.required, "reason"] } });
	await expect(s.intake.scan(s.id)).rejects.toThrow("Atlassian changed searchJiraIssuesUsingJql: it needs reason now. Update Piopio.");
	const { jql: _j, ...others } = schema.properties;
	s.jira.tools.splice(-1, 1, { ...tool!, inputSchema: { ...schema, properties: others, required: [] } });
	await expect(s.intake.scan(s.id)).rejects.toThrow("it takes no jql any more");
	s.jira.tools.splice(-1, 1, tool!);
	await s.intake.scan(s.id);
	expect(s.queue().map((i) => i.issue!.key)).toEqual(["APP-1"]);
});

test("Jira's own document format becomes Markdown, its images counted and left out", async () => {
	const p = (...content: unknown[]) => ({ type: "paragraph", content });
	const t = (text: string, ...marks: unknown[]) => ({ type: "text", text, marks });
	const doc = {
		type: "doc",
		content: [
			{ type: "heading", attrs: { level: 3 }, content: [t("Steps")] },
			p(t("Open "), t("the page", { type: "link", attrs: { href: "https://x.test" } }), t(" with "), t("npm start", { type: "code" }), { type: "hardBreak" }, { type: "mention", attrs: { text: "@Ana" } }),
			{ type: "orderedList", content: [{ type: "listItem", content: [p(t("One")), { type: "bulletList", content: [{ type: "listItem", content: [p(t("Inner"))] }] }] }, { type: "listItem", content: [p(t("Two", { type: "strong" }))] }] },
			{ type: "taskList", content: [{ type: "taskItem", attrs: { state: "DONE" }, content: [t("Did")] }, { type: "taskItem", attrs: { state: "TODO" }, content: [t("To do")] }] },
			{ type: "codeBlock", attrs: { language: "js" }, content: [t("a()")] },
			{ type: "mediaSingle", content: [{ type: "media", attrs: { id: "1" } }] },
		],
	};
	expect(markdown(doc)).toBe("### Steps\n\nOpen [the page](https://x.test) with `npm start`\n@Ana\n\n1. One\n  - Inner\n2. **Two**\n\n- [x] Did\n- [ ] To do\n\n```js\na()\n```\n\n![attachment](jira)");
	const s = await setup();
	s.jira.add(1, { description: doc });
	await s.intake.scan(s.id);
	expect(s.queue()[0]).toMatchObject({ issue: { imagesLeftOut: 1 } });
	expect(s.queue()[0]!.body).toContain("(an image, left out)");
});
