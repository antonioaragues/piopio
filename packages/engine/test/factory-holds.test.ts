import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { factoryDecisions } from "../src/factories/decisions.js";
import { errorIn } from "../src/factories/failures.js";
import { BRIEF, setup } from "./factory-line.js";

/** Lines that stop or wait by themselves (docs/spec/56 SF16), and jobs that change the same files (SF23). */

const VITE = BRIEF.replace("test -f feature.txt", "echo \"Error: Cannot find module 'vite'\"; exit 1");

/** Waits until nothing works on the job. */
const rests = (line: ReturnType<typeof setup>, id: string) => expect.poll(() => line.factories.job(id).status, { timeout: 10_000 }).not.toBe("working");

/** Runs jobs until each has used its returns at Check. */
async function failThree(line: ReturnType<typeof setup>, titles = ["One", "Two", "Three"]) {
	line.factories.update(line.factory.id, { limits: { returns: 0, waitingForYou: 10, atOnce: 1 } });
	const jobs = [];
	for (const title of titles) jobs.push(await line.answer(await line.start(title), "approve"));
	return jobs;
}

test("three jobs in a row with one error at one step stop the line, and Resume starts the count again", async () => {
	const line = setup({ brief: VITE });
	const jobs = await failThree(line);
	expect(jobs.map((j) => j.gate?.kind)).toEqual(["returns_used", "returns_used", "returns_used"]);
	const f = line.factories.get(line.factory.id);
	expect(f).toMatchObject({ state: "stopped", failures: { station: "check", name: "Check", error: "Cannot find module 'vite'", jobs: jobs.map((j) => ({ id: j.id })) } });
	line.factories.addItem(f.id, { title: "Four" });
	expect(line.factories.next(f.id)).toBeUndefined();

	const decisions = factoryDecisions(line.factories, line.runner);
	const stop = (await decisions.list()).find((d) => d.title.startsWith("The line stopped"))!;
	expect(stop).toMatchObject({ line: "Three jobs in a row failed at Check with the same error", source: { ref: f.id }, answers: [{ id: "resume", label: "Resume" }] });
	await decisions.answer(stop, "resume", undefined, {});
	expect(line.factories.get(f.id)).toMatchObject({ state: "active" });
	expect(line.factories.get(f.id).failures).toBeUndefined();
	await expect(decisions.answer(stop, "resume", undefined, {})).rejects.toThrow("already answered");
	// Four fails the same way: one isn't three.
	const four = await line.settled(line.factories.jobs(f.id).at(-1)!.id);
	await line.answer(four, "approve");
	expect(line.factories.get(f.id).state).toBe("active");
});

test("one that gets past the step, or another error, breaks the row", async () => {
	const other = setup({ brief: VITE });
	await failThree(other, ["One", "Two"]);
	const job = other.factories.jobs(other.factory.id)[1]!;
	other.factories.saveJob({ ...job, failure: { ...job.failure!, error: "Error: out of memory" } });
	await other.answer(await other.start("Three"), "approve");
	expect(other.factories.get(other.factory.id).state).toBe("active");
	await other.runner.close();
});

test("a line that stopped by itself lets what had begun finish and merge; Stop stops that too", async () => {
	const line = setup();
	let job = await line.start("Add the feature");
	const f = line.factories.get(line.factory.id);
	line.factories.store.put({ ...f, state: "stopped", stoppedAt: new Date().toISOString(), failures: { station: "check", name: "Check", error: "x", jobs: [] } });
	job = await line.answer(job, "approve");
	expect(job.gate).toMatchObject({ kind: "ship", answers: ["merge", "send_back", "close_pr"] });
	line.factories.stop(f.id);
	expect(line.factories.get(f.id).failures).toBeUndefined();
	await expect(line.runner.answer(job.id, { gate: job.gate!.id, answer: "merge", head: job.gate!.head })).rejects.toThrow("The line is stopped");
	line.factories.resume(f.id);
	expect((await line.answer(job, "merge")).status).toBe("shipped");
});

test("while main fails nothing starts or merges, what had begun goes on, and it ends when main passes", async () => {
	const line = setup();
	const id = line.factory.id;
	let job = await line.start();
	line.main.summary = "failing";
	await line.runner.watchMain();
	expect(line.factories.hold(id)).toMatchObject({ what: "main", branch: "main", commit: "3ef5a45", checks: [{ name: "test" }], url: "https://github.com/o/shop/actions/runs/9" });
	line.factories.addItem(id, { title: "Next" });
	expect(line.factories.next(id)).toBeUndefined();
	job = await line.answer(job, "approve");
	expect(job.gate?.kind).toBe("ship");
	await expect(line.answer(job, "merge")).rejects.toThrow("main is failing on GitHub (test)");
	expect(line.factories.job(job.id).gate?.id).toBe(job.gate!.id);
	// A new commit still running says nothing yet.
	line.main.summary = "pending";
	await line.runner.watchMain();
	expect(line.factories.hold(id)?.what).toBe("main");
	line.main.summary = "passing";
	await line.runner.watchMain();
	expect(line.factories.hold(id)).toBeUndefined();
	expect((await line.answer(job, "merge")).status).toBe("shipped");
});

test("Start Anyway starts and merges with main failing, until it passes again", async () => {
	const line = setup();
	const id = line.factory.id;
	line.main.summary = "failing";
	await line.runner.checkBase(id);
	expect(line.factories.hold(id)?.what).toBe("main");
	line.factories.startAnyway(id);
	expect(line.factories.hold(id)).toBeUndefined();
	const job = await line.answer(await line.start("Fix main"), "approve");
	line.main.commit = "aaaaaaa";
	expect((await line.answer(job, "merge")).status).toBe("shipped");
	line.main.summary = "passing";
	await line.runner.watchMain();
	line.main.summary = "failing";
	await line.runner.watchMain();
	expect(line.factories.hold(id)?.what).toBe("main");
});

test("a spent day holds every job where it is, until midnight or a higher limit", async () => {
	const line = setup();
	const id = line.factory.id;
	line.clock.now = new Date(2026, 11, 28, 12).getTime();
	const job = await line.start();
	line.factories.update(id, { limits: { perJobUsd: 0.1, perDayUsd: 0.1 } });
	await line.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
	await rests(line, job.id);
	expect(line.factories.job(job.id)).toMatchObject({ status: "queued", station: "implement" });
	expect(line.factories.get(id).state).toBe("active");
	expect(line.factories.hold(id)).toEqual({ what: "budget", usd: 0.1, until: new Date(2026, 11, 29).getTime() });
	line.clock.now = new Date(2026, 11, 29, 0, 1).getTime();
	expect(line.factories.hold(id)).toBeUndefined();
	expect(line.factories.next(id)).toMatchObject({ job: { id: job.id } });
	line.factories.update(id, { limits: { perJobUsd: 3, perDayUsd: 5 } });
	expect((await line.settled(job.id)).gate?.kind).toBe("ship");
});

test("a request the day can't pay for leaves the job at its step; a higher limit lets it go on", async () => {
	const line = setup();
	const id = line.factory.id;
	const job = await line.start();
	const start = line.host.startStation;
	line.host.startStation = async (o) => {
		line.host.startStation = start;
		line.refusals.set(o.job.id, { why: "Too much for today.", day: true });
		throw new Error("aborted");
	};
	await line.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
	await rests(line, job.id);
	expect(line.factories.job(job.id)).toMatchObject({ status: "queued", station: "implement" });
	expect(line.factories.hold(id)?.what).toBe("budget");
	line.factories.update(id, { limits: { perDayUsd: 20 } });
	expect(line.factories.hold(id)).toBeUndefined();
	expect((await line.settled(job.id)).gate?.kind).toBe("ship");
});

test("a plan that runs out during a step keeps the job there, and it goes on when it's back or on another model", async () => {
	for (const how of ["back", "another"] as const) {
		const line = setup();
		const id = line.factory.id;
		const job = await line.start();
		const start = line.host.startStation;
		line.host.startStation = async (o) => {
			line.host.startStation = start;
			line.out.set("default", { who: "Claude", until: 5 });
			return { ...(await start(o)), error: "limit reached", out: { who: "Claude", until: 5 } };
		};
		await line.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
		await rests(line, job.id);
		const waits = line.factories.job(job.id);
		expect(waits).toMatchObject({ status: "queued", station: "implement" });
		expect(waits.steps.at(-1)).toMatchObject({ status: "stopped", summary: "Your Claude plan reached its limit" });
		expect(line.factories.hold(id)).toEqual({ what: "plan", who: "Claude", until: 5 });
		expect(line.factories.whyNotStart(id)).toBe("On hold: your Claude plan reached its limit.");
		expect(line.factories.next(id)).toBeUndefined();
		if (how === "back") line.out.clear();
		else line.factories.update(id, { bind: ["specify", "implement", "review"].map((station) => ({ station, runtime: "openrouter/x" })) });
		expect(line.factories.hold(id)).toBeUndefined();
		const done = await line.settled(job.id);
		expect(done.gate?.kind).toBe("ship");
		expect(done.config.factory.bind.length).toBe(how === "back" ? 0 : 2);
		// The same worktree and conversation, not another.
		expect(line.calls.filter((c) => c === "start:implement")).toHaveLength(1);
	}
});

test("jobs that change the same files say so on both, and in the Ship decision's line", async () => {
	const line = setup({ implement: [(c) => writeFileSync(join(c, "feature.txt"), "a\n"), (c) => { writeFileSync(join(c, "feature.txt"), "b\n"); writeFileSync(join(c, "other.txt"), "b\n"); }] });
	const one = await line.answer(await line.start("One"), "approve");
	expect(line.factories.sameFiles(one)).toEqual([]);
	const two = await line.answer(await line.start("Two"), "approve");
	expect(line.factories.sameFiles(line.factories.job(one.id))).toMatchObject([{ job: { id: two.id }, files: ["feature.txt"] }]);
	expect(line.factories.sameFiles(line.factories.job(two.id))).toMatchObject([{ job: { id: one.id }, files: ["feature.txt"] }]);
	const lines = (await factoryDecisions(line.factories, line.runner).list()).map((d) => d.line);
	expect(lines.some((l) => l.includes("also changed by “Two”"))).toBe(true);
	await line.answer(line.factories.job(one.id), "merge");
	expect(line.factories.sameFiles(line.factories.job(two.id))).toEqual([]);
});

test("files a job hasn't committed yet count while it works", async () => {
	const line = setup();
	const job = await line.answer(await line.start("One"), "approve");
	writeFileSync(join(job.worktree!, "draft.txt"), "x\n");
	await line.runner.watchFiles();
	expect(line.factories.job(job.id).touches).toEqual(["draft.txt", "feature.txt"]);
});

test("the error is the line that says why, not the ones that only say it failed", () => {
	expect(errorIn("$ pnpm test\n> vitest run\n\u001b[31mError: Cannot find module 'vite'\u001b[0m\n at x\n ELIFECYCLE  Command failed with exit code 1.\n")).toEqual({ text: "Cannot find module 'vite'", clear: true });
	expect(errorIn("$ x\nnope\nCommand failed with exit code 1\n")).toEqual({ text: "Command failed with exit code 1", clear: false });
});

test("a line that stopped by itself still keeps to the day's budget: its jobs wait, once", async () => {
	const line = setup();
	const job = await line.start();
	const f = line.factories.get(line.factory.id);
	line.factories.store.put({ ...f, limits: { ...f.limits, perDayUsd: 0.05 }, state: "stopped", stoppedAt: new Date().toISOString(), failures: { station: "check", name: "Check", error: "x", jobs: [] } });
	await line.runner.answer(job.id, { gate: job.gate!.id, answer: "approve" });
	await rests(line, job.id);
	expect(line.factories.next(f.id)).toBeUndefined();
	expect(line.factories.job(job.id)).toMatchObject({ status: "queued", station: "implement" });
});
