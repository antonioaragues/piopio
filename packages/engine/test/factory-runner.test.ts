import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parseBrief } from "../src/factories/brief.js";
import type { Job, Station } from "../src/factories/model.js";
import { FactoryRunner, parseTests, type RunnerHost, type Turn } from "../src/factories/runner.js";
import { Factories } from "../src/factories/service.js";
import { NOBODY, unattendedAnswer } from "../src/factories/unattended.js";

// The factory's line, FA-0a (docs/spec/56): a job goes Specify → (your Approve) → Implement → Check → Review → Ship →
// (your answer, or the merge on GitHub). The stations' models and GitHub are fakes; git, the worktrees and the
// commands are real, so the evidence is about real commits.

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

const BRIEF = `## What changes
A feature file appears.

## Done when
1. **critical** The feature file exists. Check: \`test -f feature.txt\`
2. The readme is still there (**keeps working**). Check: \`test -f README.md\`

## Won't do
Anything else.`;

type Script = {
	brief?: string;
	/** What Implement does in its worktree on each of its turns (the first, then rounds and returns). */
	implement?: ((cwd: string) => void)[];
	review?: string[];
	check?: string;
};

function setup(script: Script = {}) {
	const home = mkdtempSync(join(tmpdir(), "piopio-runner-"));
	const repo = join(home, "shop");
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	writeFileSync(join(repo, "README.md"), "shop\n");
	git(repo, "add", "-A");
	git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
	const calls: string[] = [];
	const prs: { number: number; head: string; state: "open" | "closed" | "merged" }[] = [];
	const remote = new Map<string, string>();
	let implementTurn = 0;
	let reviewTurn = 0;
	const factories = new Factories({ home, skillsRoot: join(home, "skills"), project: (id) => (id === "p1" ? { id, name: "shop", path: repo, git: true, trusted: true } : undefined), changed: () => {} });
	const turn = (conversation: string, text: string): Turn => ({ conversation, text, usd: 0.1, turns: 1, ms: 1000 });
	const fail = { pr: false, findPr: false };
	const host: RunnerHost = {
		async startStation(o) {
			calls.push(`start:${o.station.id}`);
			if (o.station.kind === "specify") return { ...turn("c-specify", script.brief ?? BRIEF), cwd: o.cwd };
			if (o.station.kind === "implement") {
				const cwd = join(home, "worktrees", o.job.id);
				git(repo, "worktree", "add", "-q", "-b", o.worktree!.branch, cwd, o.worktree!.baseCommit);
				(script.implement?.[implementTurn++] ?? ((c: string) => writeFileSync(join(c, "feature.txt"), "on\n")))(cwd);
				return { ...turn("c-implement", "Done."), cwd };
			}
			return { ...turn(`c-${o.station.id}`, script.review?.[reviewTurn++] ?? "All good.\nVerdict: ship"), cwd: o.cwd };
		},
		async continueStation(conversation, text) {
			calls.push(`continue:${conversation}:${text.split("\n")[0]}`);
			const job = factories.jobs(factories.list()[0]!.id).at(-1)!;
			script.implement?.[implementTurn++]?.(job.worktree!);
			return turn(conversation, "Fixed.");
		},
		async stopStation(c) {
			calls.push(`stop:${c}`);
		},
		project: () => ({ path: repo, branch: "main", ...(script.check ? { check: script.check } : {}) }),
		async run(command, cwd) {
			const r = spawnSync("/bin/sh", ["-c", command], { cwd, encoding: "utf8" });
			return { exit: r.status, output: `${r.stdout}${r.stderr}`, ms: 5, timedOut: false };
		},
		git: async (cwd, args) => git(cwd, ...args),
		async baseWorktree(r, commit) {
			const path = join(home, "base", commit.slice(0, 7) + Math.random().toString(36).slice(2, 6));
			git(r, "worktree", "add", "-q", "--detach", path, commit);
			return { path, remove: async () => void git(r, "worktree", "remove", "--force", path) };
		},
		async push(cwd, branch) {
			calls.push(`push:${branch}`);
			remote.set(branch, git(cwd, "rev-parse", "HEAD").trim());
		},
		remoteHead: async (_cwd, branch) => remote.get(branch),
		async openDraft(_cwd, o) {
			calls.push(`pr:${o.head}->${o.base}`);
			if (fail.pr) throw new Error("Piopio quit");
			prs.push({ number: prs.length + 1, head: o.head, state: "open" });
			return { number: prs.length, url: `https://github.com/o/shop/pull/${prs.length}` };
		},
		async findPr(_cwd, head) {
			if (fail.findPr) throw new Error("GitHub didn't answer");
			const pr = prs.findLast((p) => p.head === head);
			return pr ? { number: pr.number, url: `https://github.com/o/shop/pull/${pr.number}`, state: pr.state } : undefined;
		},
		async closePr(_cwd, n) {
			calls.push(`close:${n}`);
			prs[n - 1]!.state = "closed";
		},
		async endWorktree(job) {
			calls.push(`end:${job.status}`);
			if (job.worktree && existsSync(job.worktree)) git(repo, "worktree", "remove", "--force", job.worktree);
		},
		log: () => {},
	};
	const runner = new FactoryRunner(factories, host);
	const factory = factories.create({ project: "p1" });
	/** Adds an item and runs the line until it waits. */
	const start = async (title = "Add the feature") => {
		factories.addItem(factory.id, { title });
		await runner.kick(factory.id);
		return factories.jobs(factory.id).at(-1)!;
	};
	/** The job once the line has stopped moving it: at a gate, ended, or failed. */
	const settled = async (id: string) => {
		for (let i = 0; i < 600; i++) {
			const j = factories.job(id);
			if (j.status !== "working" && j.status !== "queued") return j;
			await Promise.all(runner.kickAll());
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error(`The job didn't settle: ${factories.job(id).status} at ${factories.job(id).station}`);
	};
	/** Answers the job's gate and runs the line until it waits again. */
	const answer = async (job: Job, a: string, o: { text?: string; head?: string } = {}) => {
		const gate = factories.job(job.id).gate!;
		await runner.answer(job.id, { gate: gate.id, answer: a, ...o, ...(gate.head && !o.head ? { head: gate.head } : {}) });
		return settled(job.id);
	};
	return { home, repo, factories, runner, factory, host, calls, prs, remote, fail, start, answer };
}

test("a job goes from the brief to a draft pull request, and is shipped when GitHub says it merged", async () => {
	const s = setup({ check: "test -f README.md" });
	let job = await s.start();
	expect(job).toMatchObject({ status: "waiting_you", station: "specify", gate: { kind: "brief", answers: ["approve", "edit", "decline"] } });
	expect(readFileSync(join(s.factories.store.jobDir(job), "job.md"), "utf8")).toContain("The feature file exists");
	// Nothing changes before your Approve (SF7): no worktree yet.
	expect(job.worktree).toBeUndefined();
	expect(s.calls).toEqual(["start:specify"]);

	job = await s.answer(job, "approve");
	expect(job).toMatchObject({ status: "waiting_you", station: "ship", gate: { kind: "ship", answers: ["send_back", "close_pr"] }, pr: { number: 1, draft: true } });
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
	s.prs[0]!.state = "merged";
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id)).toMatchObject({ status: "shipped" });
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

test("Check sends the job back with what failed; after two returns it waits for you (SF10)", async () => {
	const s = setup({ implement: [() => {}, () => {}, () => {}, () => {}] });
	let job = await s.start();
	job = await s.answer(job, "approve");
	expect(job.returns).toBe(2);
	expect(job).toMatchObject({ status: "waiting_you", gate: { kind: "returns_used", answers: ["edit_brief", "cancel", "requeue"] } });
	const sentBack = s.calls.filter((c) => c.startsWith("continue:c-implement"));
	expect(sentBack).toEqual(["continue:c-implement:Check sent it back (return 1 of 2). What failed:", "continue:c-implement:Check sent it back (return 2 of 2). What failed:"]);
	// Nothing was pushed.
	expect(s.calls.some((c) => c.startsWith("push"))).toBe(false);

	// Re-queue: cancelled, its evidence kept, and a fresh item first in the queue.
	job = await s.answer(job, "requeue");
	expect(job.status).toBe("cancelled");
	expect(job.evidence.length).toBeGreaterThan(0);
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
	s.prs.push({ number: 7, head: job.branch!, state: "open" });
	s.fail.pr = false;
	s.factories.saveJob({ ...job, status: "queued", station: "ship" });
	await s.runner.kick(s.factory.id);
	job = s.factories.job(job.id);
	expect(job).toMatchObject({ status: "waiting_you", pr: { number: 7 } });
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
	expect(parseBrief("## Needs clarifying\nWhich page?").needsClarifying).toBe("Which page?");
	expect(parseBrief("## Split\n- Sign up\n- Sign in").split).toEqual(["Sign up", "Sign in"]);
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
