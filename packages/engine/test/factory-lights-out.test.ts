import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { factoryDecisions } from "../src/factories/decisions.js";
import { forThePerson, MERGES_FIRST, mergesInARow } from "../src/factories/lights-out.js";
import type { Job } from "../src/factories/model.js";
import { git, setup, type Script } from "./factory-line.js";

/** Lights out (docs/spec/56 SF56): the factory merges by itself, asks when something isn't plainly fine, and stops after a revert. */

const REVIEWED = "Nothing wrong.\n\n## For the person\nNone\n\nVerdict: ship";
const brief = (n: number) => `## What changes\nPackage ${n} is updated.\n\n## Done when\n1. **critical** It's there. Check: \`test -f update-${n}.txt\`\n\n## Touches\n- \`update-${n}.txt\``;
const put = (cwd: string, path: string) => {
	mkdirSync(dirname(join(cwd, path)), { recursive: true });
	writeFileSync(join(cwd, path), "on\n");
};

/** A line whose `n`th job writes update-n.txt, with the merges it needs behind it, and a GitHub that really merges. */
function line(o: { behind?: number; on?: boolean; also?: Record<number, string[]>; review?: string[] } = {}) {
	const script: Script = { check: "test -f README.md", review: o.review ?? Array.from({ length: 40 }, () => REVIEWED) };
	const s = setup(script);
	let n = 0;
	const start = s.host.startStation;
	s.host.startStation = async (x) => {
		if (x.station.kind === "specify") script.brief = brief(Number(/\d+/.exec(x.job.item.title)![0]));
		if (x.station.kind === "implement") {
			const mine = Number(/\d+/.exec(x.job.item.title)![0]);
			script.implement = Array.from({ length: 200 }, () => (cwd: string) => [`update-${mine}.txt`, ...(o.also?.[mine] ?? [])].forEach((p) => put(cwd, p)));
		}
		return start(x);
	};
	const merge = s.host.merge;
	s.host.merge = async (cwd, number, sha) => {
		const r = await merge(cwd, number, sha);
		git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "-m", `Merge #${number}`, sha);
		return { ...r, sha: git(s.repo, "rev-parse", "HEAD").trim() };
	};
	const past = (i: number, over: Partial<Job> = {}) => ({ id: `j-${String(i).padStart(8, "0")}`, factory: s.factory.id, config: s.factories.snapshot(s.factory.id), item: { id: "i", title: `Past ${i}`, body: "", source: "queue", addedAt: "" }, status: "shipped", station: "ship", steps: [], evidence: [], testsChanged: [], returns: 0, pr: { number: 900 + i, url: "", head: "", draft: false }, ops: [], usd: 0, turns: 0, workMs: 0, youMs: 0, createdAt: new Date(Date.now() - 86_400_000 * 9 + i * 60_000).toISOString(), updatedAt: "", endedAt: new Date(Date.now() - 86_400_000 * 9 + i * 60_000).toISOString(), ...over }) as Job;
	for (let i = 0; i < (o.behind ?? MERGES_FIRST); i++) s.factories.store.putJob(past(i));
	const turnOn = () => {
		s.factories.lightsOutReady(s.factory.id, s.protection.required);
		return s.factories.lightsOut(s.factory.id);
	};
	if (o.on !== false) turnOn();
	return { ...s, past, turnOn, preset: () => s.factories.get(s.factory.id).preset, next: async () => s.settled((await s.start(`Update ${++n}`)).id) };
}

test("ten updates merge with nobody asked, and the one that touches a workflow asks, with why", async () => {
	const s = line({ also: { 11: [".github/workflows/ci.yml"] } });
	expect(s.factories.get(s.factory.id)).toMatchObject({ preset: "lights_out", keepAwake: true });
	for (let i = 1; i <= 10; i++) expect(await s.next(), `update ${i}`).toMatchObject({ status: "shipped", mergedItself: true, merged: { method: "squash" } });
	expect(s.calls.filter((c) => c.startsWith("merge:"))).toHaveLength(10);
	const job = await s.next();
	expect(job).toMatchObject({ status: "waiting_you", gate: { kind: "ship", because: ["It changes what CI runs: .github/workflows/ci.yml."], answers: ["merge", "send_back", "close_pr"] } });
	expect(job.mergedItself).toBeUndefined();
	expect(s.preset()).toBe("lights_out");
	const shown = factoryDecisions(s.factories, s.runner).list().find((d) => d.source.ref === job.id)!;
	expect(shown.content.body).toContain("It didn't merge on its own:\n! It changes what CI runs: .github/workflows/ci.yml.");
	// It's looked at again and again, and it's still yours: nothing takes the question back.
	await s.runner.watchPullRequests();
	expect(s.factories.job(job.id).gate?.id).toBe(job.gate!.id);
	const merged = await s.answer(job, "merge");
	expect(merged.status).toBe("shipped");
	expect(merged.mergedItself).toBeUndefined();
}, 60_000);

test("it can be turned on with ten merges in a row, a check GitHub requires and a project you trust", () => {
	const s = line({ behind: 6, on: false });
	expect(s.factories.lightsNeeds(s.factory.id)).toEqual({ merges: 6, trusted: true });
	expect(s.turnOn).toThrow("it has 6");
	expect(() => s.factories.update(s.factory.id, { preset: "lights_out" })).toThrow("turned on by itself");
	for (let i = 6; i < 10; i++) s.factories.store.putJob(s.past(i));
	s.protection.required = [];
	expect(s.turnOn).toThrow("requires no check");
	s.protection.required = ["test"];
	expect(s.turnOn().preset).toBe("lights_out");

	const jobs = Array.from({ length: 12 }, (_, i) => s.past(i));
	expect(mergesInARow(jobs)).toBe(10);
	expect(mergesInARow(jobs.map((j, i) => (i === 8 ? { ...j, reverted: { at: "" } } : j)))).toBe(3);
	expect(mergesInARow(jobs, jobs[9]!.endedAt)).toBe(2);
	// A trial, an initiative's own record and one that didn't merge aren't merges.
	expect(mergesInARow([{ ...jobs[0]!, trial: true }, { ...jobs[1]!, initiative: { parts: [] } }, { ...jobs[2]!, status: "cancelled" }])).toBe(0);
});

test("a revert turns it off for the whole factory: you're told once, and it needs ten more", async () => {
	const s = line();
	const job = await s.next();
	expect(job.status).toBe("shipped");
	git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "revert", "--no-edit", "-m", "1", job.merged!.sha);
	await s.runner.watchReverts();
	expect(s.factories.get(s.factory.id)).toMatchObject({ preset: "hands_off", lightsOff: { job: job.id, pr: 1 } });
	expect(s.factories.lightsNeeds(s.factory.id).merges).toBe(0);
	const source = factoryDecisions(s.factories, s.runner);
	const told = source.list().find((d) => d.title.startsWith("Back to Hands-off"))!;
	expect(told).toMatchObject({ line: "PR #1 was reverted · it asks you before each merge again", answers: [{ id: "ok" }] });
	await source.answer(told, "ok");
	expect(source.list()).toEqual([]);
	expect(s.turnOn).toThrow("it has 0");
	// The next one asks, as in Hands-off.
	expect(await s.next()).toMatchObject({ status: "waiting_you", gate: { kind: "ship" } });
}, 30_000);

test("one you marked as reverted by mistake: its merges count again, and it's still yours to turn on", async () => {
	const s = line();
	const job = await s.next();
	s.factories.setReverted(job.id, true);
	expect(s.preset()).toBe("hands_off");
	s.factories.setReverted(job.id, false);
	expect(s.factories.get(s.factory.id).lightsOff).toBeUndefined();
	expect(s.preset()).toBe("hands_off");
	expect(s.turnOn().preset).toBe("lights_out");
});

test("what isn't plainly fine asks: Review's remarks, a missing check, someone's review, a dependency", async () => {
	const remark = line({ review: ["Fine.\n\n## For the person\n- The old name stays in the docs.\n\nVerdict: ship"] });
	expect((await remark.next()).gate!.because).toEqual(["Review: The old name stays in the docs."]);
	expect(remark.told.review).toContain('"## For the person"');

	const silent = line({ review: ["Fine.\nVerdict: ship"] });
	expect((await silent.next()).gate!.because).toEqual(["Review didn't say whether there's something for you to see."]);

	const missing = line();
	missing.protection.required = ["test", "security"];
	expect((await missing.next()).gate!.because).toEqual(["security, which GitHub requires, didn't pass."]);

	const reviewed = line();
	reviewed.protection.review = true;
	expect((await reviewed.next()).gate!.because).toEqual(["GitHub wants someone to review it first."]);

	const none = line();
	none.ci.summary = "none";
	none.protection.required = [];
	const started = await none.start("Update 1");
	await none.settled(started.id).catch(() => undefined);
	none.clock.now = Date.now() + 6 * 60_000;
	expect((await none.settled(started.id)).gate!.because).toContain("GitHub requires no check on main any more.");

	for (const s of [remark, silent, missing, reviewed, none]) expect(s.calls.some((c) => c.startsWith("merge:"))).toBe(false);
}, 60_000);

test("while GitHub can't say, or main fails, or the line is stopped, it waits instead of asking or merging", async () => {
	const s = line();
	s.protection.down = true;
	const { id } = await s.start("Update 1");
	const until = async (status: string) => {
		for (let i = 0; i < 200 && s.factories.job(id).status !== status; i++) {
			await Promise.all(s.runner.kickAll());
			await new Promise((r) => setTimeout(r, 25));
		}
		expect(s.factories.job(id).status).toBe(status);
	};
	await until("waiting_ci");
	const still = async () => {
		await s.runner.watchPullRequests();
		expect(s.factories.job(id)).toMatchObject({ status: "waiting_ci" });
		expect(s.calls.some((c) => c.startsWith("merge:"))).toBe(false);
	};
	await still();
	s.protection.down = false;
	s.main.summary = "failing";
	await still();
	s.main.summary = "passing";
	s.factories.stop(s.factory.id);
	await still();
	s.factories.resume(s.factory.id);
	expect((await s.settled(id)).status).toBe("shipped");
}, 30_000);

test("when main moves it takes it in and proves it again, one job at a time", async () => {
	const s = line();
	s.ci.summary = "pending";
	const a = await s.start("Update 1");
	const b = await s.start("Update 2");
	const waiting = () => [a, b].every((j) => s.factories.job(j.id).status === "waiting_ci");
	for (let i = 0; i < 400 && !waiting(); i++) {
		await Promise.all(s.runner.kickAll());
		await new Promise((r) => setTimeout(r, 25));
	}
	expect(waiting()).toBe(true);
	put(s.repo, "theirs.txt");
	git(s.repo, "add", "-A");
	git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "someone's");
	s.ci.summary = "passing";
	await s.runner.watchPullRequests();
	expect([a, b].filter((j) => s.factories.job(j.id).merging)).toHaveLength(1);
	expect(s.calls.some((c) => c.startsWith("merge:"))).toBe(false);
	for (const j of [a, b]) expect(await s.settled(j.id)).toMatchObject({ status: "shipped", mergedItself: true });
	// Neither was reviewed twice: their own diffs didn't change.
	expect(s.calls.filter((c) => c === "start:review")).toHaveLength(2);
}, 60_000);

test("a merge GitHub refuses is yours to answer; one a quit left open is settled by what GitHub shows", async () => {
	const s = line();
	const merge = s.host.merge;
	s.host.merge = async () => {
		throw new Error("GitHub said 405: Required status check is expected.");
	};
	const job = await s.next();
	expect(job).toMatchObject({ status: "waiting_you", gate: { kind: "ship", title: expect.stringContaining("GitHub didn't merge it") } });
	expect(job.mergedItself).toBeUndefined();
	s.host.merge = merge;
	const { gate: _g, ...rest } = job;
	s.factories.saveJob({ ...rest, status: "waiting_ci", mergedItself: true, ops: [...job.ops, { id: "op-1", what: "merge", at: "" }] });
	Object.assign(s.prs[0]!, { state: "merged", mergedBy: "you" });
	const after = await s.settled(job.id);
	expect(after).toMatchObject({ status: "shipped", mergedItself: true });
	expect(after.mergedBy).toBeUndefined();
}, 30_000);

test("a job that started before it was on asks, and so does one you sent back", async () => {
	const s = line({ on: false });
	s.factories.update(s.factory.id, { preset: "hands_off" });
	const { id } = await s.start("Update 1");
	s.turnOn();
	const job = await s.settled(id);
	expect(job.gate?.kind).toBe("ship");
	expect(job.gate?.because).toBeUndefined();

	const t = line();
	t.protection.review = true;
	const asked = await t.next();
	t.protection.review = false;
	expect((await t.answer(asked, "send_back", { text: "Name it better" })).gate!.because).toEqual(["You sent it back, so you see it first."]);
}, 30_000);

test("what Review says for the person", () => {
	expect(forThePerson(REVIEWED)).toEqual([]);
	expect(forThePerson("## For the person\n- None.\nVerdict: ship")).toEqual([]);
	expect(forThePerson("## For the person\n- One\n- Two\n\n## Rules\n- R1: holds\nVerdict: ship")).toEqual(["One", "Two"]);
	expect(forThePerson("## For the person\n\nVerdict: ship")).toBeUndefined();
	expect(forThePerson("Verdict: ship")).toBeUndefined();
});
