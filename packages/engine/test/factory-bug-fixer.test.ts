import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parseBrief, parseTriage, reproductionOf } from "../src/factories/brief.js";
import { decisionOf } from "../src/factories/decisions.js";
import { BUG_FIXER, lineProblems } from "../src/factories/playbooks.js";
import { parseTests } from "../src/factories/test-output.js";
import { setup, type Script } from "./factory-line.js";

// Bug fixer (docs/spec/56 SF2, SF6, SF8): Triage · Specify · Reproduce · Fix · Check · Review · Ship. The bug is a
// total.sh that prints 1 for an empty cart; the test that shows it is a shell script. Models and GitHub are fakes; git,
// the worktrees and the commands are real, so "it fails before the fix" is a real run.

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

const BRIEF = `## What changes
An empty cart's total is 0.

## Done when
1. **critical** An empty cart shows 0 (**reproduces**). Check: \`sh test/total.test.sh\`
2. The readme is still there (**keeps working**). Check: \`test -f README.md\``;

const writeTest = (cwd: string, body = 'test "$(sh total.sh)" = 0 || { echo "FAIL  total > empty cart"; exit 1; }\n') => {
	mkdirSync(join(cwd, "test"), { recursive: true });
	writeFileSync(join(cwd, "test", "total.test.sh"), body);
};
const fix = (cwd: string) => writeFileSync(join(cwd, "total.sh"), "echo 0\n");

function bugFixer(script: Script = {}) {
	const s = setup({ playbook: BUG_FIXER.ref, brief: BRIEF, implement: [writeTest, fix], ...script });
	writeFileSync(join(s.repo, "total.sh"), "echo 1\n");
	git(s.repo, "add", "-A");
	git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "total");
	const declined: string[] = [];
	const asked: number[] = [];
	s.host.declinedIssue = (_f, n, why) => declined.push(`#${n}: ${why}`);
	s.host.askedIssue = (_f, n) => asked.push(n);
	/** A `bug` issue, as the intake adds it, taken until the line waits. */
	const issue = async (n = 12) => {
		await s.runner.checkBase(s.factory.id);
		s.factories.addItem(s.factory.id, { title: "Empty cart shows 1", body: "The total is 1 with nothing in it.", source: "github", issue: { repo: "o/shop", number: n, url: `https://github.com/o/shop/issues/${n}`, author: "ana", trusted: true, labels: ["bug"], updatedAt: "2026-12-20T10:00:00Z", commentsLeftOut: 0 } });
		await s.runner.kick(s.factory.id);
		return s.factories.jobs(s.factory.id).at(-1)!;
	};
	return { ...s, issue, declined, asked };
}

test("a bug goes from its issue to a draft pull request, shown by a test that failed before the fix", async () => {
	const s = bugFixer({ check: "test -f README.md" });
	let job = await s.issue();
	expect(job).toMatchObject({ status: "waiting_you", station: "specify", gate: { kind: "brief" } });
	expect(job.worktree).toBeUndefined();
	job = await s.answer(job, "approve");
	expect(job).toMatchObject({ status: "waiting_you", station: "ship", gate: { kind: "ship" }, returns: 0 });
	expect(job.steps.map((x) => [x.station, x.status])).toEqual([
		["triage", "done"],
		["specify", "done"],
		["reproduce", "done"],
		["fix", "done"],
		["check", "done"],
		["review", "done"],
		["ship", "done"],
	]);
	// Fix has a conversation of its own, in the worktree Reproduce made.
	expect(s.calls.filter((c) => c.startsWith("start:"))).toEqual(["start:triage", "start:specify", "start:reproduce", "start:fix", "start:review"]);
	const head = git(job.worktree!, "rev-parse", "HEAD").trim();
	const shown = job.evidence.find((e) => e.requirement === "reproduction")!;
	expect(shown).toMatchObject({ result: "passed", failedOnBase: true, exit: 1, attempts: 2, command: "sh test/total.test.sh", tests: [{ name: "total > empty cart", result: "failed" }] });
	// The run is about the commit that holds only the test: the bug is still in it.
	expect(shown.commit).not.toBe(head);
	expect(git(job.worktree!, "show", `${shown.commit}:total.sh`)).toBe("echo 1\n");
	expect(git(job.worktree!, "diff", "--name-only", `${job.base!.commit}...${shown.commit}`).trim()).toBe("test/total.test.sh");
	expect(readFileSync(join(s.factories.store.jobDir(job), shown.output), "utf8")).toContain("total > empty cart");
	expect(job.evidence.filter((e) => e.requirement !== "reproduction").map((e) => [e.requirement, e.result, e.commit])).toEqual([
		["project", "passed", head],
		["1", "passed", head],
		["2", "passed", head],
	]);
	// Fix left the test as it was, so the Ship card lists no changed test.
	expect(job.testsChanged).toEqual([]);
	expect(decisionOf(s.factories, job, job.gate!).content).toMatchObject({ type: "evidence", body: expect.stringContaining(`✓ A test showed the bug before the fix, on ${shown.commit.slice(0, 7)}`) });
	expect(decisionOf(s.factories, job, job.gate!).line).toContain("2 of 2 proved");
});

test("a test that passes without the fix isn't a reproduction: Reproduce is told, and tries again", async () => {
	const s = bugFixer({ implement: [(c) => writeTest(c, "exit 0\n"), writeTest, fix] });
	const job = await s.answer(await s.issue(), "approve");
	expect(job.gate?.kind).toBe("ship");
	expect(s.calls.find((c) => c.startsWith("continue:c-reproduce"))).toContain("Round 2 of 3. The command (`sh test/total.test.sh`) doesn't show the bug: it passes without a fix");
	expect(job.steps.find((x) => x.station === "reproduce")?.summary).toMatch(/^2 rounds · the test fails on /);
});

test("no test found, or a failure that doesn't repeat, shows no bug; after three rounds you decide", async () => {
	const s = bugFixer({ implement: [(c) => writeTest(c, 'echo "No test files found"; exit 1\n'), (c) => writeTest(c, "test -f .ran || { touch .ran; exit 1; }\n"), (c) => writeTest(c, "exit 0\n"), fix] });
	let job = await s.answer(await s.issue(), "approve");
	expect(s.calls.filter((c) => c.startsWith("continue:c-reproduce")).map((c) => c.replace(/.*show the bug: /, ""))).toEqual(["it found no test to run. Its output:", "it failed once and passed when run again. Its output:"]);
	expect(job).toMatchObject({ status: "waiting_you", station: "reproduce", gate: { kind: "reproduce", title: "Couldn't reproduce it · it passes without a fix", answers: ["edit_brief", "go_on", "cancel"] } });
	expect(s.calls).not.toContain("start:fix");
	// Fix Without It: the job goes on, and the Ship card says no test showed the bug.
	job = await s.answer(job, "go_on");
	expect(s.calls).toContain("start:fix");
	expect(job.evidence.find((e) => e.requirement === "reproduction")).toMatchObject({ result: "unverified", why: "it passes without a fix" });
});

test("Reproduce says it can't: you decide at once, and Edit the Brief gives it another test to write", async () => {
	const s = bugFixer({ says: ["I tried three carts.\nCan't reproduce: the total is 0 here"], implement: [() => {}, (c) => (mkdirSync(join(c, "test")), writeFileSync(join(c, "test", "other.test.sh"), 'test "$(sh total.sh)" = 0\n')), fix] });
	let job = await s.answer(await s.issue(), "approve");
	expect(job.gate).toMatchObject({ kind: "reproduce", title: "Couldn't reproduce it · the total is 0 here" });
	await expect(s.runner.answer(job.id, { gate: job.gate!.id, answer: "edit_brief" })).rejects.toThrow(/needs the brief/);
	job = await s.answer(s.factories.job(job.id), "edit_brief", { text: BRIEF.replace("total.test.sh", "other.test.sh") });
	expect(job.gate?.kind).toBe("ship");
	expect(job.evidence.find((e) => e.requirement === "reproduction")).toMatchObject({ result: "passed", command: "sh test/other.test.sh" });
});

test("a test file that isn't there reproduces nothing, though Linux's sh exits 2 for it", async () => {
	// dash is Linux's `sh`; macOS has it too, under its own name.
	const s = bugFixer({ brief: BRIEF.replace("`sh test/", "`dash test/"), says: ["Can't reproduce: the total is 0 here"], implement: [() => {}] });
	const job = await s.answer(await s.issue(), "approve");
	expect(job.gate).toMatchObject({ kind: "reproduce", title: "Couldn't reproduce it · the total is 0 here" });
	expect(job.evidence.find((e) => e.requirement === "reproduction")).toMatchObject({ result: "unverified", exit: 2 });
});

test("Reproduce changes tests only: anything else is sent back once, and then the reproduction isn't proved", async () => {
	const both = (c: string) => (writeTest(c), writeFileSync(join(c, "helper.sh"), "true\n"));
	const undone = bugFixer({ implement: [both, (c) => execFileSync("rm", [join(c, "helper.sh")]), fix] });
	let job = await undone.answer(await undone.issue(), "approve");
	expect(undone.calls.find((c) => c.startsWith("continue:c-reproduce"))).toContain("you changed files that aren't tests: helper.sh");
	expect(job.evidence.find((e) => e.requirement === "reproduction")?.result).toBe("passed");

	const kept = bugFixer({ implement: [both, () => {}, fix] });
	job = await kept.answer(await kept.issue(), "approve");
	expect(job.evidence.find((e) => e.requirement === "reproduction")).toMatchObject({ result: "unverified", why: expect.stringContaining("helper.sh") });
	expect(job.gate?.kind).toBe("ship");
});

test("returns go to Fix, not Reproduce; a reproduction Fix changed is listed as a changed test", async () => {
	// Fix first does nothing: its rounds run the reproduction, and it goes on until that passes.
	const s = bugFixer({ review: ["The test was weakened.\nVerdict: send back", "Verdict: ship"], implement: [writeTest, () => {}, (c) => (fix(c), writeTest(c, 'test "$(sh total.sh)" = 0 || exit 1 # simpler\n')), () => {}] });
	const job = await s.answer(await s.issue(), "approve");
	expect(job).toMatchObject({ returns: 1, gate: { kind: "ship" }, testsChanged: ["test/total.test.sh"] });
	expect(s.calls.filter((c) => c.startsWith("continue:"))).toEqual([expect.stringMatching(/^continue:c-fix:Round 2 of 8\. The test that reproduces the bug /), expect.stringMatching(/^continue:c-fix:Review sent it back/)]);
});

test("a test Fix adds beside the reproduction isn't a changed test: nothing the reproduction said is gone", async () => {
	const more = (c: string) => (fix(c), appendFileSync(join(c, "test", "total.test.sh"), "test -f README.md\n"));
	const s = bugFixer({ implement: [writeTest, more] });
	const job = await s.answer(await s.issue(), "approve");
	expect(job).toMatchObject({ gate: { kind: "ship" }, testsChanged: [] });
	expect(git(job.worktree!, "diff", "--name-only", job.reproduction!.commit, "HEAD")).toContain("test/total.test.sh");
});

test("Review reads what Check found on the commit it reviews, with the command of each requirement", async () => {
	const s = bugFixer({ check: "test -f README.md", brief: `${BRIEF}\n3. It looks right. Check: look` });
	const job = await s.answer(await s.issue(), "approve");
	const head = git(job.worktree!, "rev-parse", "--short=7", "HEAD").trim();
	expect(s.told.review).toContain(`Piopio ran the checks on this commit, ${head}, so don't ask for them to be run again:`);
	expect(s.told.review).toContain(`- The bug, before the fix: its test failed, as it should, on ${job.reproduction!.commit.slice(0, 7)} · \`sh test/total.test.sh\``);
	expect(s.told.review).toContain("- The project's check: passed · `test -f README.md`");
	expect(s.told.review).toContain("- Requirement 1: passed · `sh test/total.test.sh`");
	expect(s.told.review).toContain("- Requirement 3: not proved · no command");
});

test("a new test that passes on the base's code proves nothing, though its file isn't there (SF9)", async () => {
	const brief = "## Done when\n1. **critical** Total. Check: `sh test/total.test.sh`";
	const s = setup({ brief, implement: [(c) => writeTest(c, "test -f README.md\n")] });
	const job = await s.answer(await s.start(), "approve");
	expect(job.evidence[0]).toMatchObject({ result: "unverified", failedOnBase: false });
});

test("a reproduction that failed because nothing was built isn't one: Check says so once it's fixed", async () => {
	const s = bugFixer({ check: "touch built", implement: [(c) => writeTest(c, 'test -f built && test "$(sh total.sh)" = 0\n'), fix] });
	writeFileSync(join(s.repo, ".gitignore"), "built\n");
	git(s.repo, "add", "-A");
	git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "ignore");
	let job = await s.answer(await s.issue(), "approve");
	expect(job.gate?.kind).toBe("ship");
	for (const requirement of ["1", "reproduction"]) expect(job.evidence.find((e) => e.requirement === requirement)).toMatchObject({ result: "unverified", why: expect.stringContaining("in a clean copy") });

	// With a Setup that builds it, the next Check proves both.
	const make = s.host.baseWorktree;
	s.host.baseWorktree = async (...args) => {
		const copy = await make(...args);
		writeFileSync(join(copy.path, "built"), "");
		return copy;
	};
	job = await s.answer(job, "send_back", { text: "Setup builds it now." });
	for (const requirement of ["1", "reproduction"]) {
		const e = job.evidence.find((x) => x.requirement === requirement)!;
		expect(e).toMatchObject({ result: "passed", failedOnBase: true });
		expect(e.why).toBeUndefined();
	}
});

test("a brief with no command for the bug says so before you approve it, and Reproduce spends nothing", async () => {
	const s = bugFixer({ brief: "## Done when\n1. **critical** The empty cart looks right. Check: look at the cart", implement: [fix] });
	let job = await s.issue();
	expect(job.gate?.title).toBe("Wrote the brief · 1 requirement · no test will reproduce the bug");
	job = await s.answer(job, "approve");
	expect(s.calls).not.toContain("start:reproduce");
	expect(job.evidence.find((e) => e.requirement === "reproduction")).toMatchObject({ result: "unverified", command: "" });
	expect(existsSync(job.worktree!)).toBe(true);
});

// ── Triage (SF6) ──

test("Triage declines without asking you, and says why; Re-queue takes the issue past it", async () => {
	const s = bugFixer({ triage: "An empty cart shows 1 on purpose.\nVerdict: decline" });
	const job = await s.issue();
	expect(job).toMatchObject({ status: "declined", why: "Triage declined it: An empty cart shows 1 on purpose.", station: "triage" });
	expect(s.declined).toEqual(["#12: Triage declined it: An empty cart shows 1 on purpose."]);
	expect(s.calls).toEqual(["start:triage"]);
	s.factories.requeue(job.id);
	await s.runner.kick(s.factory.id);
	const again = s.factories.jobs(s.factory.id).at(-1)!;
	expect(again).toMatchObject({ gate: { kind: "brief" } });
	expect(again.steps[0]).toMatchObject({ station: "triage", summary: "Skipped · you queued it again" });
	expect(s.calls.filter((c) => c === "start:triage")).toHaveLength(1);
});

test("what you type yourself isn't triaged, and costs nothing there", async () => {
	const s = bugFixer();
	const job = await s.start("Empty cart shows 1");
	expect(s.calls).toEqual(["start:specify"]);
	expect(job.steps[0]).toMatchObject({ station: "triage", summary: "Skipped · you wrote it yourself" });
});

test("a question: your answer reaches Specify, outside the issue's fence", async () => {
	const s = bugFixer({ triage: "It could be either.\n\n## Question\nShould an empty cart show 0 or nothing?\n\nVerdict: ask" });
	const texts: string[] = [];
	const start = s.host.startStation.bind(s.host);
	s.host.startStation = (o) => (texts.push(o.text), start(o));
	let job = await s.issue();
	expect(job.gate).toMatchObject({ kind: "clarify", question: "Should an empty cart show 0 or nothing?", answers: ["post", "answer", "decline"] });
	expect(decisionOf(s.factories, job, job.gate!)).toMatchObject({ title: "Needs clarifying · Empty cart shows 1", content: { body: "Should an empty cart show 0 or nothing?" } });
	job = await s.answer(job, "answer", { text: "0" });
	expect(job).toMatchObject({ station: "specify", gate: { kind: "brief" } });
	const [fence, after] = texts.at(-1)!.split("</outside-text>");
	expect(fence).not.toContain("The person answered");
	expect(after).toContain("Asked: Should an empty cart show 0 or nothing?\nThe person answered: 0");
});

test("Post puts the question on the issue once, across a quit, and ends the job until someone answers (SF14)", async () => {
	const s = bugFixer({ triage: "## Question\nWhich cart?\n\nVerdict: ask" });
	let job = await s.issue();
	s.fail.comment = true;
	const gate = job.gate!;
	await expect(s.runner.answer(job.id, { gate: gate.id, answer: "post", text: "Which cart, please?" })).rejects.toThrow(/quit/);
	// It reached GitHub, but nothing says so: the gate stays, and Post again finds it by its marker.
	expect(s.factories.job(job.id)).toMatchObject({ status: "waiting_you", gate: { id: gate.id } });
	s.fail.comment = false;
	job = await s.answer(job, "post", { text: "Which cart, please?" });
	expect(s.comments).toHaveLength(1);
	expect(s.comments[0]!.body).toMatch(/^Which cart, please\?\n\n<!-- piopio:j-\w+:op-\w+ -->$/);
	expect(job).toMatchObject({ status: "cancelled", why: expect.stringContaining("Asked on #12") });
	expect(job.ops.map((o) => [o.what, o.result])).toEqual([["comment", "posted"]]);
	expect(s.asked).toEqual([12]);
});

test("a post that failed, then your own answer: the job goes on, and Ship doesn't ask about it", async () => {
	const s = bugFixer({ triage: "## Question\nWhich cart?\n\nVerdict: ask" });
	let job = await s.issue();
	s.fail.comment = true;
	await expect(s.runner.answer(job.id, { gate: job.gate!.id, answer: "post" })).rejects.toThrow(/quit/);
	job = await s.answer(await s.answer(job, "answer", { text: "The empty one" }), "approve");
	expect(job.gate?.kind).toBe("ship");
});

test("several bugs in one item: Split queues each as yours, Keep as One Job tells Specify", async () => {
	const triage = "## Split\n- The empty total\n- The rounding\n\nVerdict: split";
	const s = bugFixer({ triage });
	let job = await s.issue();
	expect(job.gate).toMatchObject({ kind: "split", title: "Found 2 jobs in it", parts: ["The empty total", "The rounding"], answers: ["split", "keep", "decline"] });
	s.factories.stop(s.factory.id);
	job = await s.runner.answer(job.id, { gate: job.gate!.id, answer: "split" });
	expect(job).toMatchObject({ status: "cancelled", why: "Split into 2 items in the queue." });
	expect(s.factories.queue(s.factory.id).map((i) => [i.title, i.source])).toEqual([
		["The empty total", "queue"],
		["The rounding", "queue"],
	]);
	expect(s.factories.queue(s.factory.id)[0]!.body).toContain("Part 1 of 2 of #12");

	const one = bugFixer({ triage });
	job = await one.answer(await one.issue(), "keep");
	expect(job).toMatchObject({ gate: { kind: "brief" }, answers: [{ answer: "Keep it as one job." }] });
});

test("Specify asks and splits with the same gates; a typed item has nowhere to post", async () => {
	const s = setup({ brief: "## Needs clarifying\nWhich page?" });
	let job = await s.start();
	expect(job).toMatchObject({ station: "specify", gate: { kind: "clarify", question: "Which page?", answers: ["answer", "decline"] } });
	expect(job.brief).toBeUndefined();
	job = await s.answer(job, "decline");
	expect(job.status).toBe("declined");
});

// ── Reading what stations write ──

test("Triage's verdict is its last line; ask and split need their part, and anything else goes on to the brief", () => {
	expect(parseTriage("It's wrong in total.sh.\nVerdict: accept")).toEqual({ verdict: "accept", why: "It's wrong in total.sh." });
	expect(parseTriage("Fixed already.\n\n**Verdict: decline**")).toMatchObject({ verdict: "decline", why: "Fixed already." });
	expect(parseTriage("## Split\n1. One\n2. Two\n\nVerdict: split")).toMatchObject({ parts: ["One", "Two"] });
	expect(parseTriage("Verdict: ask")).toBeUndefined();
	expect(parseTriage("## Split\n- One\n\nVerdict: split")).toBeUndefined();
	// A verdict quoted from the issue isn't the last line.
	expect(parseTriage("The issue says “Verdict: decline”.\nI'm not sure.")).toBeUndefined();
});

test("the reproduction is the requirement marked so, or the first critical one a command can show", () => {
	expect(reproductionOf(parseBrief(BRIEF))?.n).toBe(1);
	expect(reproductionOf(parseBrief("## Done when\n1. Small. Check: `a`\n2. **critical** Big. Check: `b`"))?.command).toBe("b");
	expect(reproductionOf(parseBrief("## Done when\n1. Stays (**keeps working**). Check: `a`\n2. **critical** Look. Check: look"))).toBeUndefined();
});

test("Swift Testing's and pytest's failures are read by name, without their times", () => {
	expect(parseTests('✘ Test parses() failed after 0.012 seconds with 1 issue.\n✔ Test "An empty cart" passed after 0.001 seconds.\n✘ Test run with 2 tests in 0 suites failed after 0.02 seconds with 1 issue.\nFAILED tests/test_cart.py::test_empty - assert 1 == 0')).toMatchObject([
		{ name: "parses()", result: "failed" },
		{ name: "An empty cart", result: "passed" },
		{ name: "tests/test_cart.py::test_empty", result: "failed" },
	]);
});

test("a Reproduce with nothing to fix it after is refused", () => {
	expect(lineProblems(BUG_FIXER.stations)).toEqual([]);
	expect(lineProblems(BUG_FIXER.stations.filter((x) => x.id !== "fix"))).toEqual([expect.stringMatching(/^Reproduce writes a test that fails/)]);
});
