import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Job } from "../src/factories/model.js";
import { FactoryIntake } from "../src/factories/intake.js";
import type { LabeledIssue } from "../src/github.js";
import { git, setup, type Script } from "./factory-line.js";

// Try one issue (docs/spec/56 SF21) on the runner: a trial is a real run that publishes nothing and uses nothing up, and
// activating with it takes its evidence straight to Ship when nothing changed. The confinement itself is in
// factory-trial-confined.test.ts, through the real engine.

const ISSUE: LabeledIssue = { number: 12, title: "Add the feature", body: "It's missing.", url: "https://github.com/o/shop/issues/12", author: "ana", trusted: true, labels: ["bug"], updatedAt: "2026-12-20T10:00:00Z", comments: 0 } as LabeledIssue;

function draft(script: Script = {}, issues: LabeledIssue[] = [{ ...ISSUE }]) {
	const s = setup(script);
	const id = s.factories.create({ project: "p1", ...(script.playbook ? { playbook: script.playbook } : {}) }).id;
	s.factories.update(id, { github: { label: "bug" } });
	const ran: { command: string; trial: boolean }[] = [];
	const run = s.host.run;
	s.host.run = (command, cwd, repo, o) => (ran.push({ command, trial: Boolean(o.trial) }), run(command, cwd, repo, o));
	const intake = new FactoryIntake(s.factories, {
		repoOf: async () => "o/shop",
		issuesLabeled: async () => issues,
		issue: async (_r, n) => ({ ...issues.find((i) => i.number === n)!, thread: [] }) as never,
		openPullRequests: async () => [],
		project: () => ({ name: "shop", path: s.repo, trusted: true }),
		signedIn: async () => true,
		kick: (f) => void s.runner.kick(f),
		cancel: (job, why) => s.runner.cancel(job, why),
		finishedTrial: (f) => s.runner.finishedTrial(f),
		changedSinceTrial: (job, item) => s.runner.changedSinceTrial(job, item),
		carry: (job, item) => s.runner.carry(job, item),
		log: () => {},
	});
	/** A trial of the issue, taken to its local preview. */
	const tried = async () => {
		const job = await intake.trial(id, { issue: 12 });
		expect((await s.settled(job.id)).gate?.kind).toBe("brief");
		return s.answer(job, "approve");
	};
	return { ...s, id, intake, issues, ran, tried, writes: () => s.calls.filter((c) => /^(push|pr|close|ready|merge|comment):/.test(c)) };
}
const commit = (repo: string, file: string, text: string) => {
	writeFileSync(join(repo, file), text);
	git(repo, "add", "-A");
	git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", `change ${file}`);
};

test("a trial stops at your brief, runs the line confined and ends at a local preview; nothing is sent and nothing is used up", async () => {
	const s = draft({ check: "true" });
	const job = await s.tried();
	expect(job).toMatchObject({ trial: true, status: "waiting_you", gate: { kind: "trial", answers: ["send_back"] }, ops: [] });
	expect(job.gate!.head).toBe(git(job.worktree!, "rev-parse", "HEAD").trim());
	expect(job.evidence.map((e) => [e.requirement, e.result])).toEqual([["project", "passed"], ["1", "passed"], ["2", "passed"]]);
	expect(job.diff).toEqual([{ path: "feature.txt", added: 1, removed: 0 }]);
	expect(s.writes()).toEqual([]);
	// Every command the engine ran for it was a trial's, the check on the base too.
	expect(s.ran.length).toBeGreaterThan(3);
	expect(s.ran.filter((r) => !r.trial)).toEqual([]);
	// Not one of the line's jobs: no place, no queue, no intake. What it spent counts today.
	expect(s.factories.jobs(s.id)).toEqual([]);
	expect(s.factories.waiting(s.id)).toEqual([]);
	expect(s.factories.queue(s.id)).toEqual([]);
	expect(s.factories.store.intake(s.id)).toBeUndefined();
	expect(s.factories.get(s.id).state).toBe("draft");
	expect(s.factories.spentToday(s.id)).toBeCloseTo(job.usd);
	expect((await s.intake.preview(s.id)).matches).toMatchObject([{ number: 12, status: "eligible" }]);
	// One at a time.
	await expect(s.intake.trial(s.id, { text: "Another" })).rejects.toThrow(/has a trial already/);
});

test("nothing a trial's gates offer posts, queues or merges, and a write asked for anyway is refused", async () => {
	const s = draft({ brief: "## Needs clarifying\nWhich feature?" });
	const job = await s.settled((await s.intake.trial(s.id, { issue: 12 })).id);
	expect(job.gate).toMatchObject({ kind: "clarify", answers: ["answer", "decline"] });
	await expect(s.runner.answer(job.id, { gate: job.gate!.id, answer: "post" })).rejects.toThrow(/isn't an answer here/);
	const write = (s.runner as unknown as { write(j: Job, what: string, act: () => Promise<string>): Promise<Job> }).write.bind(s.runner);
	await expect(write(job, "push", async () => "pushed")).rejects.toThrow(/nothing is sent/);
	// Declined: the trial ends, and the issue is still there to take.
	expect((await s.answer(job, "decline")).status).toBe("declined");
	expect(s.writes()).toEqual([]);
	expect((await s.intake.preview(s.id)).matches[0]!.status).toBe("eligible");
	expect(() => s.factories.requeue(job.id)).toThrow(/trial/);
});

test("an outsider's issue waits for your Accept in a trial too; a pasted text needs no issue", async () => {
	const s = draft({}, [{ ...ISSUE, trusted: false }]);
	const job = await s.intake.trial(s.id, { issue: 12 });
	await Promise.all(s.runner.kickAll());
	expect(s.factories.job(job.id)).toMatchObject({ status: "waiting_accept", gate: { kind: "accept" }, steps: [] });
	expect(s.calls.filter((c) => c.startsWith("start:"))).toEqual([]);
	await s.runner.cancel(job.id);
	const pasted = await s.intake.trial(s.id, { text: "# Add it\nPlease." });
	expect(pasted.item).toMatchObject({ title: "Add it", body: "Please.", source: "queue" });
	expect((await s.settled(pasted.id)).gate?.kind).toBe("brief");
});

test("activating with a finished trial and nothing changed goes straight to Ship with its evidence, and spends nothing again", async () => {
	const s = draft({ check: "true" });
	const trial = await s.tried();
	expect(await s.intake.changed(s.id)).toEqual([]);
	const starts = s.calls.filter((c) => /^(start|continue):/.test(c)).length;
	const commands = s.ran.length;
	const { carried, left } = await s.intake.activate(s.id, [12], { trial: true });
	expect(left).toEqual([]);
	expect(carried!.id).toBe(trial.id);
	const shipped = await s.settled(trial.id);
	expect(shipped).toMatchObject({ status: "waiting_you", gate: { kind: "ship", answers: ["merge", "send_back", "close_pr"] }, carried: { head: trial.gate!.head } });
	expect(shipped.trial).toBeUndefined();
	expect(shipped.carried!.again).toBeUndefined();
	expect(shipped.evidence).toEqual(trial.evidence);
	expect(shipped.usd).toBe(trial.usd);
	expect(s.factories.spentToday(s.id)).toBeCloseTo(trial.usd);
	expect(s.calls.filter((c) => /^(start|continue):/.test(c))).toHaveLength(starts);
	expect(s.ran).toHaveLength(commands);
	expect(s.writes()).toEqual([`push:${trial.branch}`, `pr:${trial.branch}->main`]);
	// Its issue is taken, once, by this job.
	expect(s.factories.jobs(s.id)).toHaveLength(1);
	expect(s.factories.trials(s.id)).toEqual([]);
	expect(s.intake.intake(s.id)!.entries).toMatchObject([{ number: 12, state: "taken", job: trial.id }]);
	expect((await s.answer(shipped, "merge")).status).toBe("shipped");
});

test("after main moved it takes main in and runs Check again; the review stands when the job's own diff didn't change", async () => {
	const s = draft();
	const trial = await s.tried();
	commit(s.repo, "other.txt", "x\n");
	expect(await s.intake.changed(s.id)).toEqual(["main moved"]);
	await s.intake.activate(s.id, [], { trial: true });
	const job = await s.settled(trial.id);
	expect(job.gate?.kind).toBe("ship");
	expect(job.carried!.again).toEqual(["main moved"]);
	expect(job.evidence[0]!.commit).not.toBe(trial.evidence[0]!.commit);
	const since = job.steps.filter((x) => !x.trial);
	expect(since.map((x) => x.station)).toEqual(["ship", "check", "review", "ship"]);
	expect(since[2]!.summary).toMatch(/The review stands/);
	expect(s.calls.filter((c) => c === "start:review")).toHaveLength(1);
	// The commands run as the line's now.
	expect(s.ran.at(-1)!.trial).toBe(false);
});

test("a changed setup, an edited issue or work left in the worktree checks it again, and says why", async () => {
	const s = draft();
	const trial = await s.tried();
	s.factories.update(s.id, { bind: [{ station: "review", outputCap: 20_000 }] });
	writeFileSync(join(trial.worktree!, "feature.txt"), "edited\n");
	s.issues[0] = { ...s.issues[0]!, body: "It's missing, and it should say hello.", updatedAt: "2026-12-21T10:00:00Z" };
	expect(await s.intake.changed(s.id)).toEqual(["its worktree has changes nobody committed", "the factory's setup changed", "the issue changed"]);
	await s.intake.activate(s.id, [], { trial: true });
	const job = await s.settled(trial.id);
	expect(job.itemChanged).toBe("2026-12-21T10:00:00Z");
	expect(job.config.factory.bind).toEqual([{ station: "review", outputCap: 20_000 }]);
	expect(git(job.worktree!, "status", "--porcelain")).toBe("");
	expect(s.calls.filter((c) => c === "start:review")).toHaveLength(2);
	expect(job.gate?.kind).toBe("ship");
});

test("work that comes back to Implement after a trial starts a conversation of its own, not the trial's confined one", async () => {
	const s = draft({ implement: [(c) => writeFileSync(join(c, "feature.txt"), "on\n"), (c) => writeFileSync(join(c, "feature.txt"), "better\n")] });
	const trial = await s.tried();
	await s.intake.activate(s.id, [], { trial: true });
	const at = await s.settled(trial.id);
	const before = s.calls.length;
	await s.answer(at, "send_back", { text: "Say better." });
	expect(s.calls.slice(before)).toContain("start:implement");
	expect(s.calls.slice(before).filter((c) => c.startsWith("continue:"))).toEqual([]);
});

test("Send Back in a trial goes on inside it; discarding it, or its draft, takes its worktree and leaves the issue", async () => {
	const s = draft({ implement: [(c) => writeFileSync(join(c, "feature.txt"), "on\n"), (c) => writeFileSync(join(c, "feature.txt"), "better\n")] });
	const trial = await s.answer(await s.tried(), "send_back", { text: "Say better." });
	expect(trial).toMatchObject({ trial: true, gate: { kind: "trial" } });
	expect(execFileSync("cat", [join(trial.worktree!, "feature.txt")], { encoding: "utf8" })).toBe("better\n");
	expect(s.writes()).toEqual([]);
	// Not finished with it, but the draft goes: so does the trial.
	await s.runner.discardDraft(s.id);
	expect(existsSync(trial.worktree!)).toBe(false);
	expect(() => s.factories.job(trial.id)).toThrow(/No job/);
	expect(s.factories.list().some((f) => f.id === s.id)).toBe(false);
});

test("a trial that was working when Piopio quit goes on; one whose check says nothing on the base ends before it spends", async () => {
	const s = draft();
	const job = await s.intake.trial(s.id, { issue: 12 });
	await s.settled(job.id);
	s.factories.saveJob({ ...s.factories.job(job.id), status: "working" });
	s.runner.recover();
	expect(s.factories.job(job.id).status).toBe("queued");
	expect((await s.settled(job.id)).status).toBe("waiting_you");

	const bad = draft({ check: "echo no; exit 3" });
	const failed = await bad.settled((await bad.intake.trial(bad.id, { issue: 12 })).id);
	expect(failed).toMatchObject({ status: "failed", usd: 0, steps: [] });
	expect(failed.why).toMatch(/no useful result on main: it exited 3.*Nothing was spent/);
});

test("a trial waits when the day's budget is spent, and goes on when there's more; its leftovers are committed confined, with no hook", async () => {
	const s = draft();
	const job = await s.settled((await s.intake.trial(s.id, { issue: 12 })).id);
	const hook = join(s.home, "ran");
	writeFileSync(join(s.repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${hook}\n`, { mode: 0o755 });
	const spent = s.factories.spentToday.bind(s.factories);
	s.factories.spentToday = () => 15;
	const held = await s.answer(job, "approve");
	expect(held.gate).toMatchObject({ kind: "limit", answers: ["go_on", "cancel"] });
	expect(s.factories.get(s.id).state).toBe("draft");
	s.factories.spentToday = spent;
	const end = await s.answer(held, "go_on");
	expect(end.gate?.kind).toBe("trial");
	// Implement left its file uncommitted: committed by a trial's command.
	expect(s.ran.find((r) => r.command.startsWith("git add -A"))).toMatchObject({ trial: true });
	expect(existsSync(hook)).toBe(false);
});

test("activating without its trial leaves the trial as it is, and with one that isn't done is refused", async () => {
	const s = draft();
	const job = await s.settled((await s.intake.trial(s.id, { issue: 12 })).id);
	await expect(s.intake.activate(s.id, [], { trial: true })).rejects.toThrow(/isn't done/);
	expect(s.factories.get(s.id).state).toBe("draft");
	await s.intake.activate(s.id, []);
	expect(s.factories.trials(s.id).map((j) => j.id)).toEqual([job.id]);
	// It still finishes, still publishing nothing.
	expect((await s.answer(job, "approve")).gate?.kind).toBe("trial");
	expect(s.writes()).toEqual([]);
});
