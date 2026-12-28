import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { decisionOf } from "../src/factories/decisions.js";
import { parsePlan, planIssues } from "../src/factories/initiatives.js";
import { FINISHED, type Job } from "../src/factories/model.js";
import { git, setup } from "./factory-line.js";

// Initiatives (docs/spec/56 SF26, SF50): an item too big for one job, as a plan of jobs that's done when the whole works.

const PLAN = `## What changes
People can have an account.

## Done when
1. **critical** A person can sign up with an email. Check: \`sh e2e.sh signup\`
2. **critical** That person can sign in. Check: \`sh e2e.sh signin\`
3. The form reads well. Check: look at the sign-up screen

## Jobs
1. Users in the database
   The table and what reads it.
2. The form, with sample data
3. The sign-up API (after 1)
4. The sign-in API (after 1)
5. Join the form to the API (after 2, 3 and 4) (tests 1, 2)

## Won't do
Passwords by email.`;

const FILE: Record<string, string> = { "Users in the database": "users", "The form, with sample data": "form", "The sign-up API": "signup", "The sign-in API": "signin", "Join the form to the API": "e2e.sh" };
const E2E = 'for f in users form "$1"; do test -f $f || { echo "Error: no $f"; exit 1; }; done\n';

/** A line whose merges land on GitHub's main and not on this Mac's, with Specify answering each part's own brief. */
function line(o: { plans?: string[]; atOnce?: number; onMerge?: (file: string, push: (file: string, text?: string) => void) => void } = {}) {
	const t = setup();
	const origin = join(t.home, "origin");
	execFileSync("git", ["clone", "-q", t.repo, origin]);
	const commit = (cwd: string, what: string) => (git(cwd, "add", "-A"), git(cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", what));
	t.factories.update(t.factory.id, { limits: { atOnce: o.atOnce ?? 2, waitingForYou: 10 } });
	const plans = [...(o.plans ?? [PLAN])];
	const specify: { title: string; text: string; sees: string[] }[] = [];
	const { startStation, continueStation, merge } = t.host;
	const bases: Record<string, string> = {};
	let writing = 0;
	const seen = { most: 0 };
	t.host.startStation = async (s) => {
		const said = (text: string) => ({ conversation: `c-${s.job.id}-${s.station.id}`, text, usd: 0.1, turns: 1, ms: 1000, cwd: s.cwd });
		if (s.station.kind === "specify") {
			specify.push({ title: s.job.item.title, text: s.text, sees: git(s.cwd, "ls-files").trim().split("\n") });
			if (!s.job.item.part) return said(s.job.oneJob ? "## Done when\n1. **critical** It's there. Check: `test -f feature.txt`" : plans.shift()!);
			const file = FILE[s.job.item.title] ?? "fixed";
			return said(`## Done when\n1. **critical** It's there. Check: \`test -f ${file}\``);
		}
		if (s.station.kind === "implement" && s.job.item.part) {
			seen.most = Math.max(seen.most, ++writing);
			await new Promise((r) => setTimeout(r, 60));
			writing--;
			const cwd = join(t.home, "worktrees", s.job.id);
			bases[s.job.item.title] = s.worktree!.baseCommit;
			git(t.repo, "worktree", "add", "-q", "-b", s.worktree!.branch, cwd, s.worktree!.baseCommit);
			const file = FILE[s.job.item.title] ?? "fixed";
			writeFileSync(join(cwd, file), file === "e2e.sh" ? E2E : `${file}\n`);
			if (file === "fixed") writeFileSync(join(cwd, "signin"), "signin\n");
			return { ...said("Done."), cwd };
		}
		return startStation(s);
	};
	t.host.continueStation = async (c, text, signal) => (c.endsWith("specify") ? (specify.push({ title: "again", text, sees: [] }), { conversation: c, text: plans.shift()!, usd: 0.1, turns: 1, ms: 1000 }) : continueStation(c, text, signal));
	t.host.fetchBase = async () => (git(t.repo, "fetch", "-q", origin, "main"), git(t.repo, "rev-parse", "FETCH_HEAD").trim());
	const bodies: string[] = [];
	const { openDraft } = t.host;
	t.host.openDraft = async (cwd, d) => (bodies.push(d.body), openDraft(cwd, d));
	t.host.merge = async (cwd, n, sha) => {
		const done = await merge(cwd, n, sha);
		git(origin, "fetch", "-q", t.repo, sha);
		git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-edit", "FETCH_HEAD");
		const job = t.factories.jobs(t.factory.id).find((j) => j.pr?.number === n)!;
		o.onMerge?.(job.item.title, (file, text) => (text === undefined ? git(origin, "rm", "-q", file) : writeFileSync(join(origin, file), text), commit(origin, "someone else")));
		return done;
	};
	const jobs = () => t.factories.jobs(t.factory.id);
	const parent = () => jobs().find((j) => !j.item.part)!;
	const part = (n: number) => t.factories.job(parent().initiative!.parts.find((p) => p.n === n)!.job!);
	const states = () => parent().initiative!.parts.map((p) => t.factories.partState(parent(), p));
	/** Runs the line until nothing in it moves by itself. */
	const rest = async () => {
		for (let i = 0; i < 400; i++) {
			await t.runner.watchPullRequests();
			await Promise.all(t.runner.kickAll());
			if (!jobs().some((j) => ["working", "queued", "waiting_ci"].includes(j.status)) && (!ready() || t.factories.whyNotStart(t.factory.id))) return;
			await new Promise((r) => setTimeout(r, 10));
		}
		throw new Error(jobs().map((j) => `${j.item.title}: ${j.status}`).join(", "));
	};
	const ready = () => parent().status === "waiting_jobs" && states().includes("ready");
	const say = async (job: Job, answer: string, text?: string) => {
		const gate = t.factories.job(job.id).gate!;
		await t.runner.answer(job.id, { gate: gate.id, answer, ...(text ? { text } : {}), ...(gate.head ? { head: gate.head } : {}) });
		await rest();
	};
	/** Says yes to everything the parts ask, until `n` of them have merged or nothing more asks. */
	const merges = async (n = 99) => {
		for (let i = 0; i < 60; i++) {
			if (parent().initiative!.parts.filter((p) => t.factories.partState(parent(), p) === "merged").length >= n) return;
			const asks = jobs().find((j) => j.item.part && j.gate);
			if (!asks) return;
			await say(asks, asks.gate!.answers.find((a) => ["approve", "merge", "update_merge"].includes(a))!);
		}
	};
	const plan = async () => {
		await t.runner.checkBase(t.factory.id);
		t.factories.addItem(t.factory.id, { title: "Sign-up and sign-in" });
		await rest();
		return parent();
	};
	return { ...t, origin, specify, bases, bodies, seen, jobs, parent, part, states, rest, say, merges, plan };
}

test("“Sign-up and sign-in” is five jobs: the independent ones together, each on what the others merged, and it ends only when the whole works", async () => {
	// Someone breaks signing in on main just as the last one merges: every pull request merged, and the whole doesn't work.
	const t = line({ onMerge: (title, push) => title === "Join the form to the API" && push("signin") });
	const planned = await t.plan();
	expect(planned.gate).toMatchObject({ kind: "plan", title: "Planned 5 jobs", answers: ["approve", "edit", "one_job", "decline"] });
	expect(t.specify[0]!.text).toContain("## Jobs");
	expect(t.jobs()).toHaveLength(1);

	await t.say(planned, "approve");
	expect(t.parent().status).toBe("waiting_jobs");
	expect(t.states()).toEqual(["under_way", "under_way", "waiting", "waiting", "waiting"]);
	// Both approved, both are written at the same time.
	await Promise.all([1, 2].map((n) => t.runner.answer(t.part(n).id, { gate: t.part(n).gate!.id, answer: "approve" })));
	await t.rest();
	expect([t.part(1), t.part(2)].map((j) => j.gate?.kind)).toEqual(["ship", "ship"]);
	expect(t.states()[2]).toBe("waiting");
	expect(t.bodies[0]).toMatch(/^Part [12] of 5 of “Sign-up and sign-in”\./);

	await t.say(t.part(1), "merge");
	expect(t.states()).toEqual(["merged", "under_way", "under_way", "under_way", "waiting"]);
	// Its brief is written on the code the first one merged, which this Mac's own main doesn't have.
	const api = t.specify.find((s) => s.title === "The sign-up API")!;
	expect(existsSync(join(t.repo, "users"))).toBe(false);
	expect(api.sees).toContain("users");
	expect(api.text).toContain("- 1. Users in the database: merged");
	expect(api.text).not.toContain("splits it into 2 to 8 jobs");

	await t.merges();
	const join5 = t.specify.find((s) => s.title === "Join the form to the API")!;
	expect(join5.sees).toEqual(expect.arrayContaining(["users", "form", "signup", "signin"]));
	expect(join5.text).toContain("This job also writes the checks of the whole. Each has to run with exactly this command:\n- **critical** A person can sign up with an email. Check: `sh e2e.sh signup`");
	expect(t.states()).toEqual(["merged", "merged", "merged", "merged", "merged"]);

	const open = t.parent();
	expect(open).toMatchObject({ status: "waiting_you", gate: { kind: "whole", answers: ["add_fix", "check_again", "cancel"] } });
	expect(open.evidence.map((e) => [e.requirement, e.result])).toEqual([["1", "passed"], ["2", "failed"], ["3", "unverified"]]);
	expect(open.evidence[0]!.commit).toBe(git(t.origin, "rev-parse", "HEAD").trim());
	expect(decisionOf(t.factories, open, open.gate!)).toMatchObject({ title: "The whole doesn't work yet · Sign-up and sign-in", answers: [{ label: "Add a Job to Fix It" }, { label: "Check Again" }, { label: "Stop the Initiative" }] });
	expect(decisionOf(t.factories, open, open.gate!).content.body).toContain("✗ 2 ·");

	await t.say(open, "add_fix", "Look at the last merge");
	const fix = t.parent().initiative!.parts[5]!;
	expect(fix).toMatchObject({ n: 6, title: "Fix: That person can sign in", fix: true, after: [1, 2, 3, 4, 5] });
	expect(t.specify.at(-1)!.text).toContain("The person says: Look at the last merge");
	expect(t.specify.at(-1)!.text).toContain("Error: no signin");
	await t.merges();
	expect(t.parent()).toMatchObject({ status: "shipped" });
	expect(t.parent().pr).toBeUndefined();
	expect(t.parent().evidence.map((e) => e.result)).toEqual(["passed", "passed", "unverified"]);
	// Two at once, never three, and no copy left behind.
	expect(t.seen.most).toBe(2);
	expect(git(t.repo, "worktree", "list").trim().split("\n")).toHaveLength(1);
}, 60_000);

test("a part that ends without merging holds only what waits for it, until you say: again, without it, or stop", async () => {
	const t = line();
	await t.say(await t.plan(), "approve");
	const first = t.part(1);
	await t.say(first, "decline");
	const asks = t.parent();
	expect(asks.gate).toMatchObject({ kind: "part", part: 1, title: "“Users in the database” was declined", answers: ["again", "without", "cancel"] });
	expect(decisionOf(t.factories, asks, asks.gate!).content.body).toContain("Jobs 3 and 4 wait for it. The rest goes on.");
	// The other one goes on meanwhile.
	await t.say(t.part(2), "approve");
	expect(t.part(2).gate?.kind).toBe("ship");
	await t.say(t.parent(), "again");
	expect(t.part(1).id).not.toBe(first.id);
	expect(t.part(1).item.requeueOf).toBe(first.id);
	expect(t.parent().status).toBe("waiting_jobs");
	// Done again from its own page, the question goes away by itself.
	const second = t.part(1);
	await t.runner.cancel(second.id);
	expect(t.parent().gate?.kind).toBe("part");
	t.factories.requeue(second.id);
	expect(() => t.factories.requeue(first.id)).toThrow("has another job for this already");
	await t.rest();
	expect(t.parent()).toMatchObject({ status: "waiting_jobs" });
	expect(t.parent().gate).toBeUndefined();
	await t.runner.cancel(t.part(1).id);
	await t.say(t.parent(), "without");
	expect(t.states()).toEqual(["dropped", "under_way", "under_way", "under_way", "waiting"]);
	// Stopped: its jobs end with it, and nothing of it starts again.
	await t.runner.cancel(t.parent().id);
	await t.rest();
	expect(t.jobs().every((j) => FINISHED.has(j.status))).toBe(true);
	expect(t.part(2).why).toBe("Its initiative was stopped.");
	expect(t.factories.queue(t.factory.id)).toEqual([]);
	// One of its jobs done again after that is a job like any other.
	expect(t.factories.requeue(t.part(2).id).part).toBeUndefined();
}, 60_000);

test("a plan that can't work goes back to Specify once, and what's still wrong is yours to edit", async () => {
	const bad = PLAN.replace("(after 1)", "(after 5)").replace(" (tests 1, 2)", " (tests 1)");
	const t = line({ plans: [bad, bad] });
	const job = await t.plan();
	expect(t.specify[1]!.text).toContain("- Jobs 3, 5 wait for each other, so none could start.\n- No job writes the check of requirement 2");
	expect(job.gate).toMatchObject({ kind: "plan", answers: ["edit", "one_job", "decline"], problems: [expect.stringContaining("Jobs 3, 5"), expect.stringContaining("requirement 2")] });
	await expect(t.runner.answer(job.id, { gate: job.gate!.id, answer: "edit", text: bad })).rejects.toThrow("wait for each other");
	expect(t.parent().gate?.id).toBe(job.gate!.id);
	await t.say(job, "edit", PLAN);
	expect(t.parent().status).toBe("waiting_jobs");
});

test("one job instead: Specify writes a brief for all of it, and isn't told how to plan", async () => {
	const t = line();
	await t.say(await t.plan(), "one_job", "It's a small app");
	expect(t.parent().gate?.kind).toBe("brief");
	expect(t.specify[1]!.text).not.toContain("## Jobs");
	expect(t.specify[1]!.text).toContain("Keep it as one job: write the brief for all of it. It's a small app");
});

test("its parts wait their turn like any job: not while you have too much to answer, nor in a stopped line; and they go before the queue", async () => {
	const t = line({ atOnce: 1 });
	t.factories.update(t.factory.id, { limits: { waitingForYou: 1 } });
	await t.say(await t.plan(), "approve");
	t.factories.addItem(t.factory.id, { title: "Something else" });
	expect(t.states().slice(0, 2)).toEqual(["under_way", "ready"]);
	t.factories.stop(t.factory.id);
	await t.runner.cancel(t.part(1).id);
	await Promise.all(t.runner.kickAll());
	expect(t.states()[1]).toBe("ready");
	t.factories.resume(t.factory.id);
	t.factories.update(t.factory.id, { limits: { waitingForYou: 2 } });
	await Promise.all(t.runner.kickAll());
	expect(t.part(2).status).toBe("waiting_you");
	expect(t.factories.queue(t.factory.id).map((i) => i.title)).toEqual(["Something else"]);
});

test("what a plan says, and what's wrong with one", () => {
	const plan = parsePlan(PLAN)!;
	expect(plan.parts.map(({ n, after, tests }) => [n, after, tests])).toEqual([[1, [], undefined], [2, [], undefined], [3, [1], undefined], [4, [1], undefined], [5, [2, 3, 4], [1, 2]]]);
	expect(plan.parts[0]).toMatchObject({ title: "Users in the database", text: "The table and what reads it." });
	expect(plan.parts[4]!.title).toBe("Join the form to the API");
	expect(planIssues(plan)).toEqual([]);
	expect(parsePlan("## Done when\n1. It works")).toBeUndefined();
	const issues = (jobs: string, done = "1. **critical** It works (**keeps working**). Check: `true`") => planIssues(parsePlan(`## Done when\n${done}\n\n## Jobs\n${jobs}`)!);
	expect(issues("1. All of it")).toEqual(["A plan has 2 to 8 jobs, and this one has 1."]);
	expect(issues("1. One\n2. Two (after 7) (tests 4)")).toEqual(["Job 2 waits for job 7, which isn't in the plan.", "Job 2 tests requirement 4, which isn't in Done when."]);
	expect(issues("1. One (after 1)\n2. Two")).toEqual(["Job 1 waits for itself, so none could start."]);
	expect(issues("1. One\n2. Two", "1. It works. Check: `true`")).toEqual([expect.stringContaining("marked critical")]);
	expect(issues("1. One\n2. Two", "1. **critical** It looks right. Check: look at it")).toEqual(["Requirement 1 is critical and has no command that checks it."]);
	// Words in brackets that aren't an order stay in the title.
	expect(parsePlan("## Jobs\n1. The page (after signing in)\n2. More (tests included)")!.parts.map((p) => p.title)).toEqual(["The page (after signing in)", "More (tests included)"]);
});
