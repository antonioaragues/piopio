import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parseBrief, straightCommands } from "../src/factories/brief.js";
import { decisionOf } from "../src/factories/decisions.js";
import type { Station } from "../src/factories/model.js";
import { parseTests } from "../src/factories/test-output.js";
import { FactoryRunner } from "../src/factories/runner.js";
import { NOBODY, unattendedAnswer } from "../src/factories/unattended.js";
import { BRIEF, git, setup } from "./factory-line.js";

// The factory's line, FA-0a (docs/spec/56): a job goes Specify → (your Approve) → Implement → Check → Review → Ship →
// (your answer, or the merge on GitHub). The stations' models and GitHub are fakes; git, the worktrees and the
// commands are real, so the evidence is about real commits.

test("a job goes from the brief to a draft pull request, and is shipped when GitHub says it merged", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	expect(job).toMatchObject({ status: "waiting_you", station: "specify", gate: { kind: "brief", answers: ["approve", "edit", "decline"] } });
	expect(readFileSync(join(s.factories.store.jobDir(job), "job.md"), "utf8")).toContain("The feature file exists");
	// Nothing changes before your Approve (SF7): no worktree yet.
	expect(job.worktree).toBeUndefined();
	expect(s.calls).toEqual(["start:specify"]);

	job = await s.answer(job, "approve");
	expect(job).toMatchObject({ status: "waiting_you", station: "ship", gate: { kind: "ship", answers: ["merge", "send_back", "close_pr"] }, pr: { number: 1, draft: true }, ci: { summary: "passing" } });
	const head = git(job.worktree!, "rev-parse", "HEAD").trim();
	expect(job.gate!.head).toBe(head);
	// Implement's edits were committed (evidence is about a commit).
	expect(git(job.worktree!, "status", "--porcelain")).toBe("");
	expect(job.evidence.map((e) => [e.requirement, e.result, e.commit])).toEqual([
		["project", "passed", head],
		["1", "passed", head],
		["2", "passed", head],
	]);
	// What the Ship card counts: the files changed against the base.
	expect(job.diff).toEqual([{ path: "feature.txt", added: 1, removed: 0 }]);
	// The new requirement's check failed on the base first: that's what makes it evidence (SF9).
	expect(job.evidence.find((e) => e.requirement === "1")?.failedOnBase).toBe(true);
	expect(job.steps.map((st) => [st.station, st.status])).toEqual([
		["specify", "done"],
		["implement", "done"],
		["check", "done"],
		["review", "done"],
		["ship", "done"],
	]);
	// Each write to GitHub has its intent and its result (SF14).
	expect(job.ops.map((o) => [o.what, Boolean(o.result)])).toEqual([
		["push", true],
		["pr", true],
	]);
	expect(s.calls.filter((c) => c.startsWith("push") || c.startsWith("pr"))).toEqual([`push:${job.branch}`, `pr:${job.branch}->main`]);
	expect(job.usd).toBeCloseTo(0.3);

	// You merge on GitHub; the factory notices and ends the worktree (SF12, SF22).
	Object.assign(s.prs[0]!, { state: "merged", mergedBy: "ana" });
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id)).toMatchObject({ status: "shipped", mergedBy: "ana" });
	expect(s.calls.at(-1)).toBe("end:shipped");
	expect(existsSync(job.worktree!)).toBe(false);
});

test("a requirement whose test passes on the base proves nothing, and a critical one with no command stays unverified", async () => {
	const brief = `## Done when
1. **critical** The readme exists. Check: \`test -f README.md\`
2. **critical** It looks right. Check: look at the page`;
	const s = setup({ brief });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job.evidence.map((e) => [e.requirement, e.result])).toEqual([
		["1", "unverified"],
		["2", "unverified"],
	]);
	expect(job.evidence[0]!.failedOnBase).toBe(false);
	expect(job.steps.find((st) => st.station === "check")?.summary).toMatch(/0 of 2 proved .* 2 critical unverified/);
});

test("a test that fails on the base because nothing is built there proves nothing, until Setup builds it (SF9)", async () => {
	const brief = "## Done when\n1. **critical** The feature works. Check: `test -f built && test -f feature.txt`";
	// The project's check builds it, in the job's worktree only; what's built isn't in git.
	const line = () => {
		const s = setup({ brief, check: "touch built" });
		writeFileSync(join(s.repo, ".gitignore"), "built\n");
		git(s.repo, "add", "-A");
		git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "ignore");
		return s;
	};
	const s = line();
	const job = await s.answer(await s.start(), "approve");
	const e = job.evidence.find((x) => x.requirement === "1")!;
	expect(e).toMatchObject({ result: "unverified", exit: 0, why: expect.stringContaining("fails with the change too") });
	expect(e.failedOnBase).toBeUndefined();
	expect(readFileSync(join(s.factories.store.jobDir(job), e.output), "utf8")).toContain("in a clean copy with the change, attempt 2, exit 1");
	expect(job.steps.find((x) => x.station === "check")?.summary).toMatch(/0 of 1 proved .* 1 critical unverified/);
	expect(decisionOf(s.factories, job, job.gate!).content.body).toMatch(/^! 1 · .*The feature works.* \(in a clean copy its test fails with the change too/m);
	// Both copies are gone: only the project and the job's worktree are left.
	expect(git(s.repo, "worktree", "list").trim().split("\n")).toHaveLength(2);

	const built = line();
	const make = built.host.baseWorktree;
	built.host.baseWorktree = async (...args) => {
		const copy = await make(...args);
		writeFileSync(join(copy.path, "built"), "");
		return copy;
	};
	const proved = await built.answer(await built.start(), "approve");
	expect(proved.evidence.find((x) => x.requirement === "1")).toMatchObject({ result: "passed", failedOnBase: true });
});

test("Check sends the job back with what failed; after two returns it waits for you (SF10)", async () => {
	let n = 0;
	const wrong = (cwd: string) => writeFileSync(join(cwd, `wrong-${n++}.txt`), "\n");
	const s = setup({ implement: [wrong, wrong, wrong, wrong] });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job.returns).toBe(2);
	expect(job).toMatchObject({ status: "waiting_you", gate: { kind: "returns_used", answers: ["edit_brief", "cancel", "requeue"] } });
	const sentBack = s.calls.filter((c) => c.startsWith("continue:c-implement"));
	expect(sentBack).toEqual(["continue:c-implement:Check sent it back (return 1 of 2). What failed:", "continue:c-implement:Check sent it back (return 2 of 2). What failed:"]);
	// Nothing was pushed.
	expect(s.calls.some((c) => c.startsWith("push"))).toBe(false);

	// Re-queue reads the issue first: if GitHub can't be read, the gate is still there to answer.
	s.host.requeue = async () => {
		throw new Error("GitHub didn't answer");
	};
	await expect(s.answer(job, "requeue")).rejects.toThrow("GitHub didn't answer");
	expect(s.factories.job(job.id)).toMatchObject({ status: "waiting_you", gate: { id: job.gate!.id } });
	delete s.host.requeue;

	// Re-queue: cancelled, its evidence kept, and a fresh item first in the queue.
	job = await s.answer(job, "requeue");
	expect(job.status).toBe("cancelled");
	expect(job.evidence.length).toBeGreaterThan(0);
});

test("a return that changes nothing isn't tried twice: you see what Implement said, and your edit's typed quotes still run (SF10)", async () => {
	const brief = BRIEF.replace("test -f feature.txt", "git diff --quiet HEAD~1 -- 'feature.txt' && false");
	const s = setup({ brief, says: ["Done.", "The check can't pass: it's wrong, not the code."] });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job).toMatchObject({ status: "waiting_you", returns: 1, gate: { kind: "returns_used", title: "Check failed again, and Implement changed nothing", said: "The check can't pass: it's wrong, not the code." } });
	const shown = decisionOf(s.factories, job, job.gate!);
	expect(JSON.stringify(shown.content)).toContain("The check can't pass");
	// macOS makes the quotes curly while you type.
	job = await s.answer(job, "edit_brief", { text: BRIEF.replace("test -f feature.txt", "test -f ‘feature.txt’").replace("A feature file", "“A” feature file") });
	expect(job).toMatchObject({ status: "waiting_you", gate: { kind: "ship" } });
	const saved = s.factories.readFile(job, "job.md")!;
	expect(saved).toContain("`test -f 'feature.txt'`");
	expect(saved).toContain("“A” feature file");
});

test("commands keep the typographic quotes the brief already had", () => {
	expect(straightCommands("`grep ’ a` and `echo “b”`", "`grep ’ a`")).toBe("`grep ’ a` and `echo \"b\"`");
	expect(straightCommands("`npm test — -t x`")).toBe("`npm test -- -t x`");
});

test("a failure that passes when run again keeps both attempts", async () => {
	const flaky = `## Done when
1. **critical** A flaky check. Check: \`test -f .ran || (touch .ran; exit 1)\``;
	const s = setup({ brief: flaky });
	let job = await s.start();
	job = await s.answer(job, "approve");
	const e = job.evidence.find((x) => x.requirement === "1")!;
	expect(e.attempts).toBe(2);
	expect(readFileSync(join(s.factories.store.jobDir(job), e.output), "utf8")).toMatch(/attempt 1, exit 1[\s\S]*attempt 2, exit 0/);
});

test("Review's blocking finding is a return; your send back at Ship carries your words", async () => {
	const s = setup({ review: ["A finding.\nVerdict: send back", "Verdict: ship", "Verdict: ship"] });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job.returns).toBe(1);
	expect(job.gate?.kind).toBe("ship");
	job = await s.answer(job, "send_back", { text: "Call it feature.md" });
	expect(s.calls).toContain("continue:c-implement:Sent back by the person: Call it feature.md");
	// Your send back isn't one of the automatic returns.
	expect(job.returns).toBe(1);
	expect(job.gate?.kind).toBe("ship");
});

test("gate answers are for the gate shown and the commit it was about (SF29)", async () => {
	const s = setup();
	const job = await s.start();
	const gate = s.factories.job(job.id).gate!;
	await expect(s.runner.answer(job.id, { gate: "g-old", answer: "approve" })).rejects.toThrow(/already answered/);
	await expect(s.runner.answer(job.id, { gate: gate.id, answer: "merge" })).rejects.toThrow(/isn't an answer here/);
	const shipped = await s.answer(job, "approve");
	await expect(s.runner.answer(job.id, { gate: shipped.gate!.id, answer: "close_pr", head: "0000000" })).rejects.toThrow(/commit changed/);
	const closed = await s.answer(shipped, "close_pr");
	expect(closed.status).toBe("cancelled");
	expect(s.calls).toContain("close:1");
	expect(closed.ops.map((o) => o.what)).toEqual(["push", "pr", "close"]);
});

test("Decline ends the job before anything changed", async () => {
	const s = setup();
	const job = await s.answer(await s.start(), "decline");
	expect(job.status).toBe("declined");
	expect(s.calls).toEqual(["start:specify", "end:declined"]);
});

test("Edit changes what Implement gets", async () => {
	const s = setup();
	let job = await s.start();
	job = await s.answer(job, "edit", { text: "## Done when\n1. **critical** The readme. Check: `test -f README.md`" });
	expect(readFileSync(join(s.factories.store.jobDir(job), "job.md"), "utf8")).toContain("The readme.");
	expect(job.brief).toMatchObject({ requirements: 1 });
	expect(job.evidence.map((e) => e.requirement)).toEqual(["1"]);
});

test("after a quit between a write and its record, what GitHub shows settles it; when it can't tell, it asks (SF14)", async () => {
	const s = setup();
	let job = await s.start();
	s.fail.pr = true;
	await s.answer(job, "approve");
	job = s.factories.job(job.id);
	// The push happened and was recorded; the pull request's intent has no result.
	expect(job.status).toBe("failed");
	expect(job.ops.map((o) => [o.what, Boolean(o.result)])).toEqual([
		["push", true],
		["pr", false],
	]);
	// Say GitHub did open it before Piopio went away.
	s.prs.push({ number: 7, head: job.branch!, state: "open", draft: true });
	s.fail.pr = false;
	s.factories.saveJob({ ...job, status: "queued", station: "ship" });
	await s.runner.kick(s.factory.id);
	job = s.factories.job(job.id);
	// It waits for CI on the pull request GitHub had (SF12).
	expect(job).toMatchObject({ status: "waiting_ci", pr: { number: 7 } });
	// One push, one pull request: nothing made twice.
	expect(s.calls.filter((c) => c.startsWith("push"))).toHaveLength(1);
	expect(s.calls.filter((c) => c.startsWith("pr:"))).toHaveLength(1);

	// GitHub doesn't answer: the job asks instead of retrying blindly.
	const t = setup();
	let other = await t.start();
	t.fail.pr = true;
	await t.answer(other, "approve");
	t.fail.findPr = true;
	t.factories.saveJob({ ...t.factories.job(other.id), status: "queued", station: "ship" });
	await t.runner.kick(t.factory.id);
	other = t.factories.job(other.id);
	expect(other.gate).toMatchObject({ kind: "unsure", answers: ["it_is_there", "it_is_not", "cancel"] });
});

test("a job past its dollars waits with its diff kept (SF17, SF28)", async () => {
	const s = setup();
	s.factories.update(s.factory.id, { limits: { perJobUsd: 0.15 } });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job).toMatchObject({ status: "waiting_you", gate: { kind: "limit", answers: ["cancel", "requeue"] } });
	expect(job.gate!.title).toMatch(/spent its \$0\.15/);
});

test("a job past its limit with only Check, a review that stands and Ship left gets to the Ship gate: they run no model", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job.gate?.kind).toBe("ship");
	s.factories.update(s.factory.id, { limits: { perJobUsd: 0.1 } });
	onMain(s.repo, "other.txt", "elsewhere\n");
	await s.runner.watchPullRequests();
	job = await s.answer(s.factories.job(job.id), "update_merge");
	// The review stands (its diff didn't change), so Check and Ship were all that was left.
	expect(job).toMatchObject({ status: "waiting_you", gate: { kind: "ship", answers: ["merge", "send_back", "close_pr"] } });
});

test("Stop the line stops the job in flight; nothing is pushed, and it goes back to the queue at its station (SF16)", async () => {
	const s = setup();
	let job = await s.start();
	let release!: () => void;
	const original = s.host.startStation;
	s.host.startStation = async (o) => {
		if (o.station.kind === "implement") await new Promise<void>((r) => (release = r));
		return original(o);
	};
	const gate = s.factories.job(job.id).gate!;
	await s.runner.answer(job.id, { gate: gate.id, answer: "approve" });
	await new Promise((r) => setTimeout(r, 20));
	expect(s.factories.job(job.id).status).toBe("working");
	s.factories.stop(s.factory.id, "Paused.");
	await s.runner.stopFactory(s.factory.id);
	release();
	await new Promise((r) => setTimeout(r, 50));
	job = s.factories.job(job.id);
	expect(job.status).toBe("queued");
	expect(s.calls.some((c) => c.startsWith("push"))).toBe(false);
	expect(s.runner.kick(s.factory.id)).toBeUndefined();
});

test("after a restart, a job that was working starts again at its station", () => {
	const s = setup();
	s.factories.addItem(s.factory.id, { title: "One" });
	const job = s.factories.take(s.factory.id, s.factories.queue(s.factory.id)[0]!.id);
	s.factories.saveJob({ ...job, status: "working", station: "implement", steps: [{ station: "implement", startedAt: new Date().toISOString(), status: "working" }] });
	s.runner.recover();
	expect(s.factories.job(job.id)).toMatchObject({ status: "queued", station: "implement", steps: [{ status: "stopped" }] });
});

// Found in FA-0b's run (2026-12-31): Piopio quit during Implement's first turn, and at the next start making its
// worktree again failed on the branch the first try had made.
test("after a quit during Implement's first turn, the next start goes on in its conversation and worktree", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	const start = s.host.startStation.bind(s.host);
	s.host.startStation = async (o) => (o.station.kind === "implement" ? (await start(o), new Promise<never>(() => {})) : start(o));
	void s.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
	for (let i = 0; i < 100 && !s.calls.includes("start:implement"); i++) await new Promise((r) => setTimeout(r, 10));
	job = s.factories.job(job.id);
	expect(job).toMatchObject({ status: "working", station: "implement", branch: expect.stringMatching(/^factory\//), base: { branch: "main" } });
	expect(job.worktree).toBeUndefined();

	// The next start: a runner of its own, on the same factories.
	s.host.startStation = start;
	const after = new FactoryRunner(s.factories, s.host);
	after.recover();
	await after.kick(s.factory.id);
	for (let i = 0; i < 400 && s.factories.job(job.id).status !== "waiting_you"; i++) {
		if (s.factories.job(job.id).status === "waiting_ci") await after.watchPullRequests();
		await new Promise((r) => setTimeout(r, 25));
	}
	job = s.factories.job(job.id);
	expect(job.gate?.kind).toBe("ship");
	expect(job.worktree).toBe(join(s.home, "worktrees", job.id));
	expect(s.calls.filter((c) => c === "start:implement")).toHaveLength(1);
	expect(s.calls).toContain("continue:c-implement:Go on with the brief (job.md) where you left off.");
});

test("a job starts from the base as GitHub has it, not from commits this Mac hasn't pushed; with no remote to read, from here", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	const pushed = git(s.repo, "rev-parse", "main").trim();
	const unpushed = onMain(s.repo, "local.txt", "not pushed\n");
	s.host.fetchBase = async () => pushed;
	job = await s.answer(job, "approve");
	expect(job).toMatchObject({ station: "ship", gate: { kind: "ship" }, base: { branch: "main", commit: pushed } });
	expect(job.diff).toEqual([{ path: "feature.txt", added: 1, removed: 0 }]);
	expect(existsSync(join(job.worktree!, "local.txt"))).toBe(false);

	const t = setup({ check: "test -f README.md" });
	const logged: string[] = [];
	t.host.log = (line) => void logged.push(line);
	let other = await t.start();
	const here = onMain(t.repo, "local.txt", "not pushed\n");
	t.host.fetchBase = async () => {
		throw new Error("This repository has no origin on GitHub.");
	};
	other = await t.answer(other, "approve");
	expect(other.base).toEqual({ branch: "main", commit: here });
	expect(logged.join("\n")).toContain("couldn't be read, so it starts from this Mac's");
	expect(unpushed).not.toBe(pushed);
});

test("Check that fails on its way (a git error, not a failing command) waits and runs once more before the job fails", async () => {
	const s = setup({ check: "test -f README.md" });
	s.runner.checkAgainMs = 0;
	let job = await s.start();
	const { baseWorktree } = s.host;
	let refusals = 1;
	s.host.baseWorktree = async (...a) => {
		if (refusals-- > 0) throw new Error("git worktree: fatal: Could not write new index file.");
		return baseWorktree(...a);
	};
	job = await s.answer(job, "approve");
	expect(job.gate?.kind).toBe("ship");
	expect(job.steps.filter((st) => st.station === "check").map((st) => [st.status, st.summary])).toEqual([
		["failed", "git worktree: fatal: Could not write new index file. · tried again"],
		["done", expect.stringMatching(/proved on/)],
	]);

	// Twice is the job's failure, with what git said.
	const t = setup({ check: "test -f README.md" });
	t.runner.checkAgainMs = 0;
	let other = await t.start();
	t.host.baseWorktree = async () => {
		throw new Error("git checkout: exit null");
	};
	other = await t.answer(other, "approve");
	expect(other).toMatchObject({ status: "failed", why: "git checkout: exit null" });
});

test("Cancel and Re-queue close the draft pull request the job left open; one already closed is left as it is", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(s.prs[0]).toMatchObject({ number: 1, state: "open" });
	job = await s.runner.cancel(job.id);
	expect(job.status).toBe("cancelled");
	expect(s.prs[0]!.state).toBe("closed");
	expect(job.ops.filter((o) => o.what === "close").map((o) => o.result)).toEqual(["#1 closed"]);
	await s.runner.closeLeftPr(job.id);
	expect(s.factories.job(job.id).ops.filter((o) => o.what === "close")).toHaveLength(1);

	// One that failed with its pull request open: re-queued, it's closed (what the intake asks after the requeue).
	const t = setup({ check: "test -f README.md" });
	let other = await t.start();
	other = await t.answer(other, "approve");
	t.factories.saveJob({ ...t.factories.job(other.id), status: "failed", why: "git checkout: exit null" });
	t.factories.requeue(other.id);
	await t.runner.closeLeftPr(other.id);
	expect(t.prs[0]!.state).toBe("closed");
	// Closed on GitHub already: nothing is written.
	const u = setup({ check: "test -f README.md" });
	let third = await u.start();
	third = await u.answer(third, "approve");
	u.prs[0]!.state = "closed";
	third = await u.runner.cancel(third.id);
	expect(third.ops.some((o) => o.what === "close")).toBe(false);
});

test("two jobs work at once (SF17); with one at a time, the second waits for the first's place", async () => {
	const s = setup();
	await s.runner.checkBase(s.factory.id);
	// Specify answers only when let go, so both jobs are seen working together.
	let release = () => {};
	const held = new Promise<void>((r) => (release = r));
	const start = s.host.startStation.bind(s.host);
	s.host.startStation = async (o) => (o.station.kind === "specify" ? (await held, start(o)) : start(o));
	for (const title of ["One", "Two", "Three"]) s.factories.addItem(s.factory.id, { title });
	const running = s.runner.kick(s.factory.id);
	await new Promise((r) => setTimeout(r, 20));
	expect(s.factories.jobs(s.factory.id).map((j) => [j.item.title, j.status])).toEqual([
		["One", "working"],
		["Two", "working"],
	]);
	expect(s.factories.queue(s.factory.id).map((i) => i.title)).toEqual(["Three"]);
	release();
	await running;
	// Both wait for you at their briefs, which frees their places: the third starts too.
	await new Promise((r) => setTimeout(r, 50));
	expect(s.factories.jobs(s.factory.id).map((j) => j.status)).toEqual(["waiting_you", "waiting_you", "waiting_you"]);

	const one = setup();
	await one.runner.checkBase(one.factory.id);
	one.factories.update(one.factory.id, { limits: { atOnce: 1 } });
	let let1 = () => {};
	const held1 = new Promise<void>((r) => (let1 = r));
	const start1 = one.host.startStation.bind(one.host);
	one.host.startStation = async (o) => (await held1, start1(o));
	for (const title of ["One", "Two"]) one.factories.addItem(one.factory.id, { title });
	const first = one.runner.kick(one.factory.id);
	expect(one.factories.jobs(one.factory.id).map((j) => j.status)).toEqual(["working"]);
	expect(one.runner.kick(one.factory.id)).toBeUndefined();
	let1();
	await first;
	await new Promise((r) => setTimeout(r, 50));
	expect(one.factories.jobs(one.factory.id).map((j) => j.status)).toEqual(["waiting_you", "waiting_you"]);
});

test("after a restart, what a job spent before Piopio quit is counted on the step it happened in", () => {
	const s = setup();
	s.factories.addItem(s.factory.id, { title: "One" });
	const job = s.factories.take(s.factory.id, s.factories.queue(s.factory.id)[0]!.id);
	s.factories.saveJob({ ...job, status: "working", station: "implement", usd: 0.2, steps: [{ station: "specify", startedAt: new Date().toISOString(), status: "done", usd: 0.2 }, { station: "implement", startedAt: new Date().toISOString(), status: "working" }] });
	const leftovers = new Map([[job.id, { settledUsd: 0.3, openUsd: 0.5, open: 1 }]]);
	s.host.leftoverJobs = () => [...leftovers.keys()];
	s.host.takeLeftover = (id) => {
		const l = leftovers.get(id);
		leftovers.delete(id);
		return l;
	};
	s.runner.recover();
	const after = s.factories.job(job.id);
	expect(after.usd).toBeCloseTo(1);
	expect(after.steps[1]).toMatchObject({ status: "stopped", usd: 0.8 });
	expect(after.steps[1]!.summary).toMatch(/a request unanswered when Piopio quit, counted at the most it could cost/);
	expect(s.factories.spentToday(s.factory.id)).toBeCloseTo(1);
	expect(leftovers.size).toBe(0);
});

test("a station nobody watches is answered at once: confined commands run, everything else is refused", () => {
	const approval = (o: Partial<{ tool: string; reason: string }>) => ({ kind: "approval" as const, title: "Run a command", tool: o.tool ?? "bash", ...(o.reason ? { reason: o.reason } : {}) });
	expect(unattendedAnswer(approval({}), { kind: "implement", confined: true })).toEqual({ decision: "allow" });
	expect(unattendedAnswer(approval({}), { kind: "implement", confined: false }).decision).toBe("deny");
	expect(unattendedAnswer(approval({ reason: "Runs outside the sandbox, so it can write anywhere" }), { kind: "implement", confined: true }).decision).toBe("deny");
	expect(unattendedAnswer(approval({}), { kind: "review", confined: true }).decision).toBe("deny");
	expect(unattendedAnswer(approval({ tool: "write", reason: "Writes outside the project" }), { kind: "implement", confined: true }).decision).toBe("deny");
	expect(unattendedAnswer({ kind: "question", title: "Which color?" }, { kind: "implement", confined: true })).toEqual({ text: NOBODY });
	expect(unattendedAnswer({ kind: "plan", title: "The plan" }, { kind: "implement", confined: true })).toEqual({ decision: "allow" });
});

test("the brief's requirements, their checks and the tests a runner reports", () => {
	const b = parseBrief(BRIEF);
	expect(b.requirements).toEqual([
		{ n: 1, text: "**critical** The feature file exists. Check: `test -f feature.txt`", critical: true, keepsWorking: false, command: "test -f feature.txt", how: "test -f feature.txt" },
		{ n: 2, text: "The readme is still there (**keeps working**). Check: `test -f README.md`", critical: false, keepsWorking: true, command: "test -f README.md", how: "test -f README.md" },
	]);
	// A file named in what to look at isn't a command: run as one, it failed a check nothing could fix.
	expect(parseBrief("## Done when\n1. A. Check: read the diff of `src/a.test.ts` and confirm the `catch`.\n2. B. Check: run `./check.sh`\n3. C. Check: `./check.sh`\n4. D. Checked by: the test `npx vitest run a.test.ts`").requirements.map((r) => r.command)).toEqual([undefined, "./check.sh", "./check.sh", "npx vitest run a.test.ts"]);
	expect(parseBrief("## Needs clarifying\nWhich page?").needsClarifying).toBe("Which page?");
	expect(parseBrief("## Split\n- Sign up\n- Sign in").split).toEqual(["Sign up", "Sign in"]);
	// As Vitest writes it where CI is set, which is how a factory runs it.
	expect(parseTests("\x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m test/outside.test.ts\x1b[2m > \x1b[22mover stdio\n   \x1b[31m\x1b[31m×\x1b[31m over stdio\x1b[39m\x1b[32m 263\x1b[2mms\x1b[22m\x1b[39m")).toEqual([
		{ name: "test/outside.test.ts > over stdio", result: "failed" },
		{ name: "over stdio", result: "failed" },
	]);
	expect(parseTests(" ✓ receipts > dark 12ms\n × receipts > light\n ↓ receipts > print\n--- PASS: TestX\nTest Case '-[A.B testY]' failed")).toEqual([
		{ name: "receipts > dark", result: "passed" },
		{ name: "receipts > light", result: "failed" },
		{ name: "receipts > print", result: "skipped" },
		{ name: "TestX", result: "passed" },
		{ name: "A.B testY", result: "failed" },
	]);
});

// Keep the station type in use for readers: a line's station is what a host gets.
export type _Station = Station;

test("Keep this Mac awake holds only while a job of that factory works", async () => {
	const s = setup();
	const calls: boolean[] = [];
	s.host.keepAwake = (on) => calls.push(on);
	s.factories.update(s.factory.id, { keepAwake: true });
	await s.start();
	expect(calls).toEqual([true, false]);
	const t = setup();
	const off: boolean[] = [];
	t.host.keepAwake = (on) => off.push(on);
	await t.start();
	expect(off.every((on) => !on)).toBe(true);
});

// ── The check on the base (SF30) ──

test("the check on the base: a pass, failures it names (broken on the base), and no useful result, which stops the line", async () => {
	const ok = setup({ check: "true" });
	await ok.runner.checkBase(ok.factory.id);
	expect(ok.factories.get(ok.factory.id).baseCheck).toMatchObject({ result: "passed", command: "true", notCovered: [] });
	expect(readFileSync(join(ok.factories.store.dir(ok.factory.id), "base-check.txt"), "utf8")).toMatch(/exit 0/);

	const named = setup({ check: "printf ' ✓ export > keeps\\n × sandbox > nested\\n'; exit 1" });
	await named.runner.checkBase(named.factory.id);
	expect(named.factories.get(named.factory.id).baseCheck).toMatchObject({ result: "failed", notCovered: [{ test: "sandbox > nested", why: "base" }] });
	// Broken on the base doesn't stop the line: jobs are judged against it.
	expect(named.factories.whyNotStart(named.factory.id)).toBeUndefined();

	const silent = setup({ check: "exit 2" });
	await silent.runner.checkBase(silent.factory.id);
	expect(silent.factories.get(silent.factory.id).baseCheck).toMatchObject({ result: "unavailable", why: "it exited 2 without naming a failing test" });
	expect(silent.factories.whyNotStart(silent.factory.id)).toMatch(/gives no useful result on the base: it exited 2/);
	silent.factories.addItem(silent.factory.id, { title: "Anything" });
	expect(silent.runner.kick(silent.factory.id)).toBeUndefined();
});

test("a test you mark as can't run in the sandbox stays marked when the check runs again", async () => {
	const s = setup({ check: "printf ' × sandbox > nested\\n'; exit 1" });
	await s.runner.checkBase(s.factory.id);
	s.factories.markNotCovered(s.factory.id, "sandbox > nested", "sandbox", "a sandbox inside a sandbox");
	await s.runner.checkBase(s.factory.id);
	expect(s.factories.get(s.factory.id).baseCheck?.notCovered).toEqual([{ test: "sandbox > nested", why: "sandbox", note: "a sandbox inside a sandbox" }]);
	s.factories.markNotCovered(s.factory.id, "sandbox > nested", null);
	expect(s.factories.get(s.factory.id).baseCheck?.notCovered).toEqual([]);
});

test("Check excuses only the tests listed as not covered; any other failure is a regression", async () => {
	// Fails the listed test always; fails another one once the feature file exists (a regression the job made).
	const check = "if [ -f feature.txt ] && [ -f .regress ]; then printf ' × export > other\\n'; fi; printf ' × sandbox > nested\\n ✓ export > keeps\\n'; exit 1";
	const s = setup({ check });
	await s.runner.checkBase(s.factory.id);
	let job = await s.answer(await s.start(), "approve");
	const project = job.evidence.find((e) => e.requirement === "project")!;
	expect(project).toMatchObject({ result: "passed", excused: ["sandbox > nested"] });

	const t = setup({ check, implement: [(cwd) => { writeFileSync(join(cwd, "feature.txt"), "on\n"); writeFileSync(join(cwd, ".regress"), ""); }] });
	await t.runner.checkBase(t.factory.id);
	job = await t.answer(await t.start(), "approve");
	expect(t.factories.job(job.id).evidence.find((e) => e.requirement === "project")?.result).toBe("failed");
});

// ── Per-request caps and reservations (SF17) ──

test("a request refused before it's sent leaves the job waiting at its limit, its diff kept", async () => {
	const s = setup();
	const job = await s.start();
	const original = s.host.startStation;
	s.host.startStation = async (o) => {
		if (o.station.kind === "implement") {
			s.refusals.set(o.job.id, { why: "Its next request could cost up to $0.80, and the job has $0.40 of its $3.00 left." });
			throw new Error("Implement stopped: aborted");
		}
		return original(o);
	};
	const waiting = await s.answer(job, "approve");
	expect(waiting).toMatchObject({ status: "waiting_you", gate: { kind: "limit", answers: ["cancel", "requeue"] } });
	expect(waiting.gate!.title).toMatch(/could cost up to \$0\.80/);
});

// ── Gates as decisions (56 SF29, 57 PP6) ──

test("a gate is a decision: its content, its answers and a hash; the first answer for that content is taken", async () => {
	const { Decisions } = await import("../src/decisions.js");
	const { factoryDecisions } = await import("../src/factories/decisions.js");
	const s = setup();
	const events: { count: number; added: { id: string }[]; gone: string[] }[] = [];
	const decisions = new Decisions((e) => events.push(e));
	decisions.add(factoryDecisions(s.factories, s.runner));
	await decisions.prime();
	let job = await s.start();
	await decisions.refresh();
	const [brief] = decisions.list();
	expect(brief).toMatchObject({ kind: "gate", title: "Brief ready · Add the feature", source: { kind: "factory", ref: job.id, title: "Issue to PR in shop", place: "mac" }, content: { type: "text" } });
	expect(brief!.content.body).toContain("The feature file exists");
	expect(brief!.answers.map((a) => [a.id, a.role, a.phone, a.note ?? ""])).toEqual([
		["approve", "allow", true, ""],
		["edit", "other", false, "required"],
		["decline", "deny", true, ""],
	]);
	// Announced once, as new.
	expect(events.at(-1)).toMatchObject({ count: 1, added: [{ id: brief!.id }] });

	// An answer for other content is refused with what waits now; a note where one is needed.
	expect(await decisions.answer({ decision: brief!.id, answer: "approve", hash: "old" })).toMatchObject({ result: "changed", decision: { id: brief!.id } });
	await expect(decisions.answer({ decision: brief!.id, answer: "edit", hash: brief!.hash })).rejects.toThrow(/Edit needs a note/);

	expect(await decisions.answer({ decision: brief!.id, answer: "approve", hash: brief!.hash })).toEqual({ result: "taken" });
	// Answered from two places: the first counts.
	expect(await decisions.answer({ decision: brief!.id, answer: "decline", hash: brief!.hash })).toEqual({ result: "already" });

	job = await (async () => {
		for (let i = 0; i < 200; i++) {
			const j = s.factories.job(job.id);
			if (j.status === "waiting_ci") await s.runner.watchPullRequests();
			else if (j.status !== "working" && j.status !== "queued") return j;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error("stuck");
	})();
	await decisions.refresh();
	const [ship] = decisions.list();
	expect(ship).toMatchObject({ title: "Ready to ship · Add the feature", line: "PR #1 · CI passed · 2 of 2 proved", content: { type: "evidence" } });
	expect(ship!.content.body).toMatch(/Evidence on [0-9a-f]{7}, run by Piopio:\n✓ The project's check|Evidence on [0-9a-f]{7}, run by Piopio:\n✓ 1 · /);
	// Merge is answered with the evidence in front of you, never from a glance (SF29).
	expect(ship!.answers.map((a) => [a.id, a.phone])).toEqual([
		["merge", false],
		["send_back", true],
		["close_pr", false],
	]);
	expect(ship!.content.body).toContain("Draft PR #1 · CI passed");
	// The answered brief went (its notification is withdrawn); the Ship gate came, announced once.
	expect(events.some((e) => e.gone.includes(brief!.id))).toBe(true);
	expect(events.at(-1)).toMatchObject({ added: [{ id: ship!.id }] });

	// A restart knows what waits: nothing is announced again.
	const again = new Decisions((e) => events.push(e));
	again.add(factoryDecisions(s.factories, s.runner));
	await again.prime();
	const before = events.length;
	await again.refresh();
	expect(events.length).toBe(before);
});

// ── CI and merging (FA-0b: SF10, SF12, SF13, SF14) ──

/** A commit on the project's main, as someone else's merge would make. */
const onMain = (repo: string, file: string, text: string) => {
	writeFileSync(join(repo, file), text);
	git(repo, "add", "-A");
	git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", `main: ${file}`);
	return git(repo, "rev-parse", "HEAD").trim();
};

test("after the draft, the job waits for CI without its place; pending stays, a pass shows the gate with Merge", async () => {
	const s = setup();
	s.ci.summary = "pending";
	let job = await s.start();
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
	for (let i = 0; i < 200 && s.factories.job(job.id).status !== "waiting_ci"; i++) await new Promise((r) => setTimeout(r, 25));
	job = s.factories.job(job.id);
	expect(job).toMatchObject({ status: "waiting_ci", ci: { summary: "pending" } });
	expect(s.factories.whyNotStart(s.factory.id)).toBeUndefined();
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id).status).toBe("waiting_ci");
	// No CI at all counts as none only after a grace period.
	s.ci.summary = "none";
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id).status).toBe("waiting_ci");
	s.ci.summary = "passing";
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id)).toMatchObject({ status: "waiting_you", gate: { kind: "ship", answers: ["merge", "send_back", "close_pr"], title: "Ready to merge · PR #1 · CI passed" } });
});

test("a failing check goes back to Implement with its log, as one of the two shared returns (SF10, SF12)", async () => {
	const s = setup();
	s.ci.summary = "failing";
	let job = await s.start();
	job = await s.answer(job, "approve");
	// Two returns to Implement, each with CI's log; then the job waits for you.
	expect(job).toMatchObject({ status: "waiting_you", returns: 2, gate: { kind: "returns_used", title: "CI failed after 2 returns" } });
	const sent = s.calls.filter((c) => c.startsWith("continue:c-implement:CI sent it back"));
	expect(sent).toEqual(["continue:c-implement:CI sent it back (return 1 of 2). What failed:", "continue:c-implement:CI sent it back (return 2 of 2). What failed:"]);
	// The third failure is recorded too, and with no return left the job waits for you.
	expect(job.steps.filter((st) => st.status === "sent_back").map((st) => st.summary)).toEqual(["CI failed · test", "CI failed · test", "CI failed · test"]);
});

test("a failed CI is run again once before it counts: a pass uses no return, and the old result isn't a second failure (SF10)", async () => {
	const s = setup();
	s.ci.summary = "failing";
	s.ci.running = true;
	s.ci.again = () => {};
	let job = await s.start();
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
	for (let i = 0; i < 200 && s.factories.job(job.id).status !== "waiting_ci"; i++) await new Promise((r) => setTimeout(r, 25));
	const reruns = () => s.calls.filter((c) => c.startsWith("rerun:"));
	// Another check still runs: GitHub wouldn't run it again yet.
	await s.runner.watchPullRequests();
	expect(reruns()).toEqual([]);
	s.ci.running = false;
	await s.runner.watchPullRequests();
	// GitHub still shows the old result: nothing more is asked, and nothing goes back.
	await s.runner.watchPullRequests();
	expect(reruns()).toEqual(["rerun:1"]);
	job = s.factories.job(job.id);
	expect(job).toMatchObject({ status: "waiting_ci", returns: 0 });
	expect(job.steps.at(-1)!.summary).toBe("CI failed · test · running it again once");
	s.ci.summary = "passing";
	s.ci.attempt = 2;
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id)).toMatchObject({ status: "waiting_you", returns: 0, gate: { kind: "ship", title: "Ready to merge · PR #1 · CI passed" } });
});

test("a CI that fails again on the same commit goes back to Implement, and isn't run a third time (SF10)", async () => {
	const s = setup();
	s.ci.summary = "failing";
	s.ci.again = () => void s.ci.attempt++;
	let job = await s.start();
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
	for (let i = 0; i < 200 && s.factories.job(job.id).status !== "waiting_ci"; i++) await new Promise((r) => setTimeout(r, 25));
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id)).toMatchObject({ status: "waiting_ci", returns: 0 });
	await s.runner.watchPullRequests();
	job = s.factories.job(job.id);
	expect(job.returns).toBe(1);
	expect(s.calls.filter((c) => c.startsWith("rerun:"))).toEqual(["rerun:1"]);
});

test("Merge marks the draft ready and merges the verified commit by name, each write recorded (SF12, SF14)", async () => {
	const s = setup();
	let job = await s.start();
	job = await s.answer(job, "approve");
	const head = job.gate!.head!;
	job = await s.runner.answer(job.id, { gate: job.gate!.id, answer: "merge", head });
	expect(job).toMatchObject({ status: "shipped", merged: { method: "squash" }, pr: { draft: false } });
	expect(s.calls.filter((c) => /^(ready|merge|end):/.test(c))).toEqual(["ready:1", `merge:1@${head.slice(0, 7)}`, "end:shipped"]);
	expect(job.ops.map((o) => [o.what, o.result])).toEqual([
		["push", `pushed ${head.slice(0, 7)}`],
		["pr", "#1"],
		["ready", "ready"],
		// The merge commit GitHub made.
		["merge", `merged m${head.slice(0, 6)}`],
	]);

	// GitHub refuses (the branch moved under it): nothing is marked shipped, and the gate says why.
	const t = setup();
	let other = await t.start();
	other = await t.answer(other, "approve");
	t.remote.set(other.branch!, "0".repeat(40));
	await expect(t.runner.answer(other.id, { gate: other.gate!.id, answer: "merge", head: other.gate!.head! })).rejects.toThrow(/Head branch was modified/);
	other = t.factories.job(other.id);
	expect(other).toMatchObject({ status: "waiting_you", gate: { kind: "ship", answers: ["merge", "send_back", "close_pr"] } });
	expect(other.gate!.title).toMatch(/^GitHub didn't merge it/);
	expect(other.ops.find((o) => o.what === "merge")?.result).toBe("not made");
});

test("a requirement that compares with the commit the brief was written on follows the job's base when main is merged in", async () => {
	const script: Parameters<typeof setup>[0] = { check: "true" };
	const s = setup(script);
	const written = git(s.repo, "rev-parse", "main").trim();
	script.brief = `## What changes\nA feature.\n\n## Done when\n1. **critical** The feature is there. Check: \`test -f feature.txt\`\n2. Nothing else changes (**keeps working**). Check: \`git diff --quiet ${written.slice(0, 8)} HEAD -- other.txt\``;
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job.gate?.kind).toBe("ship");
	// Someone else's change, on main: it isn't this job's.
	onMain(s.repo, "other.txt", "elsewhere\n");
	await expect(s.runner.answer(job.id, { gate: job.gate!.id, answer: "merge", head: job.gate!.head! })).rejects.toThrow(/base moved/);
	job = s.factories.job(job.id);
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "update_merge", head: job.gate!.head! });
	for (let i = 0; i < 400; i++) {
		job = s.factories.job(job.id);
		if (job.status === "waiting_ci") await s.runner.watchPullRequests();
		else if (job.status === "waiting_you") break;
		await new Promise((r) => setTimeout(r, 25));
	}
	expect(job.gate?.kind).toBe("ship");
	const e = job.evidence.find((x) => x.requirement === "2")!;
	expect(e).toMatchObject({ result: "passed", command: expect.stringContaining(git(s.repo, "rev-parse", "main").trim()) });
	expect(job.returns).toBe(0);
});

// Found in FA-0b's run (2026-12-31): four jobs at the Ship gate had lost their worktrees' folders, and every two minutes
// reading their pull requests failed with "no origin on GitHub"; Update and merge said git wasn't there.
test("a job at the Ship gate whose worktree went gets it back from its branch: its pull request is read, and Update and merge goes on", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job.gate?.kind).toBe("ship");
	const head = job.gate!.head!;
	rmSync(job.worktree!, { recursive: true, force: true });
	await s.runner.watchPullRequests();
	expect(s.calls).toContain(`restored:${job.id}`);
	expect(git(job.worktree!, "rev-parse", "HEAD").trim()).toBe(head);

	rmSync(job.worktree!, { recursive: true, force: true });
	onMain(s.repo, "other.txt", "elsewhere\n");
	await expect(s.runner.answer(job.id, { gate: job.gate!.id, answer: "merge", head })).rejects.toThrow(/base moved 1 commit/);
	job = s.factories.job(job.id);
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "update_merge", head: job.gate!.head! });
	for (let i = 0; i < 400 && s.factories.job(job.id).status !== "waiting_you"; i++) {
		if (s.factories.job(job.id).status === "waiting_ci") await s.runner.watchPullRequests();
		await new Promise((r) => setTimeout(r, 25));
	}
	job = s.factories.job(job.id);
	expect(job.gate).toMatchObject({ kind: "ship", answers: ["merge", "send_back", "close_pr"] });
	expect(job.steps.slice(-4)[0]).toMatchObject({ station: "ship", summary: "Merged main in · 1 commit · the job's own diff didn't change" });
	expect(job.returns).toBe(0);
	// What Setup built came from the old base: Check set up again first, once (FA-0b's run: a stale build failed it).
	expect(s.calls.filter((c) => c === `setup-again:${job.id}`)).toHaveLength(1);
	expect(existsSync(join(s.factories.store.jobDir(job), "setup-again"))).toBe(false);
});

test("when main moves, Merge becomes Update and merge: main merged in, Check again, the review stands if the diff didn't change (SF13)", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	job = await s.answer(job, "approve");
	const gate = job.gate!;
	onMain(s.repo, "other.txt", "elsewhere\n");
	// Merge asked after the base moved is refused, and the gate turns into Update and merge.
	await expect(s.runner.answer(job.id, { gate: gate.id, answer: "merge", head: gate.head! })).rejects.toThrow(/base moved 1 commit/);
	job = s.factories.job(job.id);
	expect(job).toMatchObject({ gate: { kind: "ship", answers: ["update_merge", "send_back", "close_pr"], title: "Base moved · 1 commit · PR #1 · CI passed" }, baseMoved: { commits: 1 } });
	expect(s.calls.some((c) => c.startsWith("merge:"))).toBe(false);

	const reviews = s.calls.filter((c) => c === "start:review").length;
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "update_merge", head: job.gate!.head! });
	job = await (async () => {
		for (let i = 0; i < 400; i++) {
			const j = s.factories.job(job.id);
			if (j.status === "waiting_ci") await s.runner.watchPullRequests();
			else if (j.status === "waiting_you") return j;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error("stuck");
	})();
	// Check ran on the new commit, Review didn't: its verdict stands, marked with the commit it was made on.
	expect(s.calls.filter((c) => c === "start:review").length).toBe(reviews);
	const after = job.steps.slice(-4).map((st) => [st.station, st.summary]);
	expect(after[0]).toEqual(["ship", "Merged main in · 1 commit · the job's own diff didn't change"]);
	expect(after[1]![0]).toBe("check");
	expect(after[2]).toEqual(["review", `The review stands · made on ${gate.head!.slice(0, 7)}; the job's own diff didn't change`]);
	expect(job.gate).toMatchObject({ kind: "ship", answers: ["merge", "send_back", "close_pr"] });
	expect(job.gate!.head).not.toBe(gate.head);
	expect(job.evidence.every((e) => e.commit === job.gate!.head)).toBe(true);
	expect(job.base!.commit).toBe(git(s.repo, "rev-parse", "main").trim());
	// The diff summary is still only the job's own change.
	expect(job.diff).toEqual([{ path: "feature.txt", added: 1, removed: 0 }]);
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "merge", head: job.gate!.head! });
	expect(s.factories.job(job.id).status).toBe("shipped");
});

test("while the gate offers Update and merge, the commits the base moved are counted again in place", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	job = await s.answer(job, "approve");
	onMain(s.repo, "one.txt", "1\n");
	await s.runner.watchPullRequests();
	const gate = s.factories.job(job.id).gate!;
	expect(gate).toMatchObject({ answers: ["update_merge", "send_back", "close_pr"], title: "Base moved · 1 commit · PR #1 · CI passed" });
	onMain(s.repo, "two.txt", "2\n");
	onMain(s.repo, "three.txt", "3\n");
	await s.runner.watchPullRequests();
	job = s.factories.job(job.id);
	expect(job).toMatchObject({ gate: { id: gate.id, hash: gate.hash, title: "Base moved · 3 commits · PR #1 · CI passed" }, baseMoved: { commits: 3 } });
});

test("a conflict with main is one of the shared returns: Implement resolves it, and Review runs again (SF13)", async () => {
	let main = "";
	const s = setup({
		implement: [
			(c) => writeFileSync(join(c, "feature.txt"), "on\n"),
			(c) => {
				try {
					// A merge needs a name even when it stops at a conflict; CI has none configured.
					git(c, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", main);
				} catch {
					// The conflict, resolved the way the brief wants.
				}
				writeFileSync(join(c, "feature.txt"), "on, with main's line\n");
				git(c, "add", "-A");
				git(c, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "Merge main");
			},
		],
	});
	let job = await s.start();
	job = await s.answer(job, "approve");
	main = onMain(s.repo, "feature.txt", "main's own\n");
	await s.runner.watchPullRequests();
	job = s.factories.job(job.id);
	expect(job.gate?.answers[0]).toBe("update_merge");
	const reviews = s.calls.filter((c) => c === "start:review").length;
	await s.runner.answer(job.id, { gate: job.gate!.id, answer: "update_merge", head: job.gate!.head! });
	job = await (async () => {
		for (let i = 0; i < 400; i++) {
			const j = s.factories.job(job.id);
			if (j.status === "waiting_ci") await s.runner.watchPullRequests();
			else if (j.status === "waiting_you") return j;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error("stuck");
	})();
	expect(job.returns).toBe(1);
	expect(s.calls.find((c) => c.startsWith("continue:c-implement:Update sent it back"))).toBeTruthy();
	expect(job.steps.find((st) => st.summary?.startsWith("Merging main in conflicts"))?.summary).toBe("Merging main in conflicts · feature.txt");
	expect(s.calls.filter((c) => c === "start:review").length).toBe(reviews + 1);
	expect(job.gate).toMatchObject({ kind: "ship", answers: ["merge", "send_back", "close_pr"] });
	expect(git(job.worktree!, "merge-base", "--is-ancestor", main, "HEAD")).toBe("");
});

test("after a quit during Merge, what GitHub shows settles the writes (SF14)", async () => {
	const s = setup();
	let job = await s.start();
	job = await s.answer(job, "approve");
	// The merge's intent was recorded and Piopio quit; GitHub merged it.
	s.factories.saveJob({ ...job, ops: [...job.ops, { id: "op-x", what: "merge", at: new Date().toISOString() }] });
	Object.assign(s.prs[0]!, { state: "merged", mergedBy: "you" });
	await s.runner.watchPullRequests();
	job = s.factories.job(job.id);
	expect(job.status).toBe("shipped");
	// It was merged from Piopio, so nobody else is named for it.
	expect(job.mergedBy).toBeUndefined();
	expect(job.ops.find((o) => o.id === "op-x")?.result).toBe("merged");

	// It didn't merge: the intent is settled as not made, and the gate stays to answer again.
	const t = setup();
	let other = await t.start();
	other = await t.answer(other, "approve");
	t.factories.saveJob({ ...other, ops: [...other.ops, { id: "op-y", what: "merge", at: new Date().toISOString() }] });
	await t.runner.watchPullRequests();
	other = t.factories.job(other.id);
	expect(other).toMatchObject({ status: "waiting_you", gate: { kind: "ship" } });
	expect(other.ops.find((o) => o.id === "op-y")?.result).toBe("not made");
});

test("an issue's job: Accept starts it, its text is fenced as outside text, and branch and PR name the issue (SF5, SF34)", async () => {
	const s = setup();
	await s.runner.checkBase(s.factory.id);
	const texts: string[] = [];
	const drafts: { title: string; body: string }[] = [];
	const start = s.host.startStation.bind(s.host);
	s.host.startStation = (o) => (texts.push(o.text), start(o));
	const open = s.host.openDraft.bind(s.host);
	s.host.openDraft = (cwd, o) => (drafts.push({ title: o.title, body: o.body }), open(cwd, o));
	const item = s.factories.addItem(s.factory.id, { title: "Add the feature", body: "Please add it.", source: "github", issue: { repo: "o/shop", number: 12, url: "https://github.com/o/shop/issues/12", author: "stranger", trusted: false, labels: ["factory"], updatedAt: "2026-12-20T10:00:00Z", commentsLeftOut: 2 } });
	let job = s.factories.take(s.factory.id, item.id);
	job = s.factories.saveJob({ ...job, status: "waiting_accept", gate: { id: "g-acc", station: "specify", kind: "accept", title: "#12 from someone outside the repository (stranger)", hash: "h", answers: ["accept", "decline"], at: new Date().toISOString() } });
	expect(s.runner.kick(s.factory.id)).toBeUndefined();
	await s.runner.answer(job.id, { gate: "g-acc", answer: "accept" });
	for (let i = 0; i < 200 && s.factories.job(job.id).status !== "waiting_you"; i++) await new Promise((r) => setTimeout(r, 25));
	expect(texts[0]).toContain('<outside-text from="issue #12">\nPlease add it.\n</outside-text>');
	expect(texts[0]).toContain("2 comments from outside the repository were left out");
	job = await s.answer(s.factories.job(job.id), "approve");
	expect(job.branch).toMatch(/^factory\/12-add-the-feature-/);
	expect(drafts[0]!.title).toBe("#12 Add the feature");
	expect(drafts[0]!.body.startsWith("Fixes #12\n\n")).toBe(true);

	// Declined at Accept: the job ends, and the intake hears it.
	const declined: number[] = [];
	s.host.declinedIssue = (_f, n) => declined.push(n);
	const other = s.factories.take(s.factory.id, s.factories.addItem(s.factory.id, { title: "Other", source: "github", issue: { repo: "o/shop", number: 13, url: "u", author: "x", trusted: false, labels: [], updatedAt: "t", commentsLeftOut: 0 } }).id);
	s.factories.saveJob({ ...other, status: "waiting_accept", gate: { id: "g-2", station: "specify", kind: "accept", title: "t", hash: "h", answers: ["accept", "decline"], at: new Date().toISOString() } });
	await s.runner.answer(other.id, { gate: "g-2", answer: "decline" });
	expect(s.factories.job(other.id)).toMatchObject({ status: "declined", why: "You declined the issue." });
	expect(declined).toEqual([13]);
});

// ── Jobs that wait for you don't wait forever (SF22) ──

test("a job waiting at a gate is reminded once after 7 days, and cancelled after 30 with its evidence kept", async () => {
	const s = setup();
	const reminded: [string, number][] = [];
	s.host.remind = (job, days) => reminded.push([job.id, days]);
	let job = await s.start();
	const ago = (days: number) => new Date(Date.now() - days * 24 * 3_600_000).toISOString();

	// Six days: nothing yet.
	s.factories.saveJob({ ...job, gate: { ...job.gate!, at: ago(6) } });
	s.runner.sweepWaiting();
	expect(reminded).toEqual([]);

	// Eight days: one reminder, not two.
	s.factories.saveJob({ ...s.factories.job(job.id), gate: { ...job.gate!, at: ago(8) } });
	s.runner.sweepWaiting();
	s.runner.sweepWaiting();
	expect(reminded).toEqual([[job.id, 8]]);
	expect(s.factories.job(job.id).remindedAt).toBeDefined();

	// A new gate starts the clock again: approved, the job goes on to Ship and waits there, freshly.
	job = await s.answer(s.factories.job(job.id), "approve");
	expect(job.gate?.kind).toBe("ship");
	s.runner.sweepWaiting();
	expect(reminded).toHaveLength(1);

	// Thirty-one days at Ship: cancelled, the evidence and the brief stay.
	s.factories.saveJob({ ...job, gate: { ...job.gate!, at: ago(31) } });
	s.runner.sweepWaiting();
	const ended = s.factories.job(job.id);
	expect(ended).toMatchObject({ status: "cancelled" });
	expect(ended.why).toMatch(/after waiting 30 days for you/);
	expect(ended.evidence.length).toBeGreaterThan(0);
	expect(existsSync(join(s.factories.store.jobDir(ended), "job.md"))).toBe(true);
});

test("a reminder is the gate's decision again, said with how long it has waited", async () => {
	const { Decisions } = await import("../src/decisions.js");
	const { decisionOf } = await import("../src/factories/decisions.js");
	const s = setup();
	const job = await s.start();
	const events: { reminded?: { decisions: { id: string }[]; days: number } }[] = [];
	const decisions = new Decisions((e) => events.push(e));
	decisions.remind([decisionOf(s.factories, job, job.gate!)], 9);
	expect(events).toEqual([{ count: 0, added: [], gone: [], reminded: { decisions: [expect.objectContaining({ id: `factory:${job.id}:${job.gate!.id}` })], days: 9 } }]);
	decisions.remind([], 9);
	expect(events).toHaveLength(1);
});
