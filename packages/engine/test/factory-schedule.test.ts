import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { nothingToDo, parseBrief } from "../src/factories/brief.js";
import { managerOf, parseOutdated } from "../src/factories/gather.js";
import { DEPENDENCY_KEEPER, DOCS_KEEPER, lineIssues, TEST_WRITER } from "../src/factories/playbooks.js";
import { scheduleOf, scheduleWords } from "../src/factories/schedule.js";
import { git, setup } from "./factory-line.js";

/** Work on a schedule (docs/spec/56 SF46), and the lines that start from what Piopio gathers (SF47). */

const MADRID = "Europe/Madrid";
const at = (iso: string) => Date.parse(iso);
const commit = (repo: string, message: string, files: Record<string, string>) => {
	for (const [f, text] of Object.entries(files)) {
		mkdirSync(join(repo, f, ".."), { recursive: true });
		writeFileSync(join(repo, f), text);
	}
	git(repo, "add", "-A");
	git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", message);
	return git(repo, "rev-parse", "--short", "HEAD").trim();
};

test("a schedule says when it comes next, in its own time zone, and refuses what isn't one", () => {
	const s = scheduleOf({ every: "week", day: 1, at: "09:00", tz: MADRID, what: " Update  it " }, "2026-12-28T10:00:00Z");
	expect(s).toMatchObject({ what: "Update it", next: at("2027-01-04T08:00:00Z") });
	expect(scheduleWords(s)).toBe("every Monday at 09:00");
	expect(scheduleWords(scheduleOf({ every: "month", day: 1, at: "08:30", tz: MADRID, what: "x" }, "2026-12-28T10:00:00Z"))).toBe("every month on day 1 at 08:30");
	expect(scheduleWords(scheduleOf({ every: "weekday", at: "08:30", tz: MADRID, what: "x" }, "2026-12-28T10:00:00Z"))).toBe("every weekday at 08:30");
	const no = (d: object) => () => scheduleOf({ every: "week", day: 1, at: "09:00", tz: MADRID, what: "x", ...d } as never, "2026-12-28T10:00:00Z");
	expect(no({ what: " " })).toThrow(/Say what to do/);
	expect(no({ at: "9:00" })).toThrow(/like 09:00/);
	expect(no({ day: 7 })).toThrow(/day of the week/);
	expect(no({ every: "month", day: 31 })).toThrow(/1 to 28/);
	expect(no({ tz: "Mars/Base" })).toThrow(/time zone/);
});

test("its item enters once at its time, is skipped while the last one is under way, and what fell due while stopped isn't owed", () => {
	const t = setup();
	const { factories: f, clock } = t;
	const id = t.factory.id;
	clock.now = at("2026-12-28T10:00:00Z");
	f.update(id, { schedule: { every: "week", day: 1, at: "09:00", tz: MADRID, what: "Tidy up" } });
	f.due();
	expect(f.queue(id)).toEqual([]);
	// Three weeks asleep: it comes once.
	clock.now = at("2027-01-19T10:00:00Z");
	f.due();
	f.due();
	expect(f.queue(id)).toMatchObject([{ title: "Tidy up", source: "schedule" }]);
	expect(f.get(id).sources?.schedule?.next).toBe(at("2027-01-25T08:00:00Z"));

	const job = f.take(id, f.queue(id)[0]!.id);
	clock.now = at("2027-01-25T08:01:00Z");
	f.due();
	expect(f.queue(id)).toEqual([]);
	expect(f.get(id).sources?.schedule?.skipped).toBe("2027-01-25T08:01:00.000Z");
	f.cancel(job.id);

	f.stop(id);
	clock.now = at("2027-02-02T08:00:00Z");
	f.due();
	f.resume(id);
	f.due();
	expect(f.queue(id)).toEqual([]);
	expect(f.get(id).sources?.schedule?.next).toBe(at("2027-02-08T08:00:00Z"));
	// Once it comes in time, nothing says it was skipped.
	clock.now = at("2027-02-08T08:00:00Z");
	f.due();
	expect(f.queue(id)).toHaveLength(1);
	expect(f.get(id).sources?.schedule?.skipped).toBeUndefined();
	f.update(id, { schedule: null });
	expect(f.get(id).sources?.schedule).toBeUndefined();
});

test("the three lines keep the rules, start with their schedule, and so does a copy of one", () => {
	const t = setup();
	for (const p of [DEPENDENCY_KEEPER, TEST_WRITER, DOCS_KEEPER]) {
		expect(lineIssues(p.stations)).toEqual([]);
		const made = t.factories.create({ project: "p1", playbook: p.ref });
		expect(made.sources?.schedule).toMatchObject({ every: "week", what: p.schedule!.what });
		expect(made.state).toBe("draft");
	}
	const f = t.factories.create({ project: "p1", playbook: DOCS_KEEPER.ref });
	const line = DOCS_KEEPER.stations.map((s) => ({ id: s.id, name: s.id === "write" ? "Write" : s.name, kind: s.kind, instructions: s.instructions, gate: s.gate }));
	const mine = t.factories.playbooks.get(t.factories.setLine(f.id, { name: "Our docs", stations: line }).playbook);
	expect(mine.stations.find((s) => s.id === "write")).toMatchObject({ name: "Write", only: "docs" });
	expect(mine.stations[0]!.gathers).toBe("merged");
	expect(t.factories.create({ project: "p1", playbook: mine.ref }).sources?.schedule?.day).toBe(5);
	t.factories.due();
	expect(t.factories.queue(f.id)).toEqual([]);
});

test("what a package manager lists is split in what to update and new majors to name", () => {
	const npm = JSON.stringify({ vite: { current: "5.1.0", wanted: "5.4.2", latest: "7.0.0" }, zod: { current: "3.1.0", wanted: "3.1.0", latest: "3.2.0" }, early: { current: "0.3.1", wanted: "0.3.4", latest: "0.4.0" }, fresh: { current: "1.0.0", wanted: "1.0.0", latest: "1.0.0" }, git: { current: "git", wanted: "git", latest: "git" }, gone: { wanted: "2.0.0", latest: "2.1.0" } });
	const all = [
		{ name: "early", current: "0.3.1", to: "0.3.4", major: "0.4.0" },
		{ name: "gone", current: "2.0.0", to: "2.1.0" },
		{ name: "vite", current: "5.1.0", to: "5.4.2", major: "7.0.0" },
		{ name: "zod", current: "3.1.0", to: "3.2.0" },
	];
	expect(parseOutdated("npm", `npm warn something\n${npm}\n`)).toEqual(all);
	expect(parseOutdated("pnpm", "{}\n")).toEqual([]);
	expect(parseOutdated("npm", '{"error":{"code":"ENOTFOUND"}}')).toBeUndefined();
	expect(parseOutdated("pnpm", "ERR_PNPM_FETCH")).toBeUndefined();
	const yarn = `{"type":"info","data":"x"}\n${JSON.stringify({ type: "table", data: { head: [], body: [["zod", "3.1.0", "3.1.0", "3.2.0", "dependencies", ""]] } })}`;
	expect(parseOutdated("yarn", yarn)).toEqual([all[3]]);
	const dir = mkdtempSync(join(tmpdir(), "piopio-packages-"));
	expect(managerOf(dir)).toMatchObject({ why: expect.stringContaining("npm, pnpm and Yarn 1") });
	writeFileSync(join(dir, "yarn.lock"), "");
	expect(managerOf(dir)).toEqual({ manager: "yarn" });
	writeFileSync(join(dir, ".yarnrc.yml"), "");
	expect(managerOf(dir)).toMatchObject({ why: expect.stringContaining("Yarn 2") });
});

test("words the lines end with, and the commit a test covers", () => {
	expect(nothingToDo("All three are renames.\nVerdict: nothing to do.")).toBe("All three are renames.");
	expect(nothingToDo("There is work. Verdict: nothing to do comes later.\nMore.")).toBeUndefined();
	const [r] = parseBrief("## Done when\n1. **critical** Empty is 0 (**covers** `3ef5a45`). Check: `npm test`").requirements;
	expect(r).toMatchObject({ covers: "3ef5a45", command: "npm test" });
});

/** A line of the three, active, with an item of its schedule in the queue. */
async function scheduled(playbook: string, script: Parameters<typeof setup>[0] = {}, before?: (repo: string) => void) {
	const t = setup(Object.assign(script, { playbook }));
	before?.(t.repo);
	await t.runner.checkBase(t.factory.id);
	const go = async () => {
		t.clock.now = t.factories.get(t.factory.id).sources!.schedule!.next;
		t.factories.due();
		t.clock.now = undefined;
		await t.runner.kick(t.factory.id);
		return t.settled(t.factories.jobs(t.factory.id).at(-1)!.id);
	};
	return { ...t, go };
}

test("with nothing to do it ends without asking and without a model; when Research finds nothing worth it, too", async () => {
	const t = await scheduled(DOCS_KEEPER.ref, { notes: { research: ["Only a rename.\n\nVerdict: nothing to do"] } });
	let job = await t.go();
	expect(job).toMatchObject({ status: "declined", nothing: true, usd: 0, why: "Nothing to do: no code changed in the last week" });
	expect(t.calls).toEqual([]);

	commit(t.repo, "Rename a thing", { "src/a.ts": "export const a = 1;\n" });
	job = await t.go();
	expect(t.told.research).toMatch(/Commits that changed code since the last time[\s\S]*Rename a thing\n {2}src\/a\.ts/);
	expect(job).toMatchObject({ status: "declined", nothing: true, why: "Nothing to do: only a rename." });
	expect(t.factories.waiting(t.factory.id)).toEqual([]);
	// What it looked at isn't looked at again.
	job = await t.go();
	expect(job.why).toBe("Nothing to do: no code changed since the last time");
});

test("Dependency keeper lists what's behind before its model reads anything, and one that can't be listed fails with why", async () => {
	const t = await scheduled(DEPENDENCY_KEEPER.ref, {}, (repo) => commit(repo, "npm", { "package-lock.json": "{}", "package.json": "{}" }));
	const run = t.host.run;
	let answer = JSON.stringify({ vite: { current: "5.1.0", wanted: "5.1.0", latest: "7.0.0" } });
	t.host.run = async (command, ...rest) => (command.startsWith("npm outdated") ? { exit: 1, output: answer, ms: 1, timedOut: false } : run(command, ...rest));
	expect(await t.go()).toMatchObject({ nothing: true, why: "Nothing to do: only new major versions are left: vite 7.0.0" });
	expect(t.calls).toEqual([]);
	answer = JSON.stringify({ zod: { current: "3.1.0", wanted: "3.2.0", latest: "3.2.0" } });
	const job = await t.go();
	expect(job.gate?.kind).toBe("brief");
	expect(t.told.research).toContain("- zod: 3.1.0 → 3.2.0");
	t.factories.cancel(job.id);
	answer = "npm error network";
	expect(await t.go()).toMatchObject({ status: "failed", why: expect.stringContaining("npm couldn't list what's behind. npm error network") });
});

test("Test writer runs each test on the code from before the change it covers, and changes only tests", async () => {
	let sha = "";
	const brief = () => `## Done when\n1. **critical** Total adds (**covers** \`${sha}\`). Check: \`sh tests/total.sh\`\n2. The name is there (**covers** \`${sha}\`). Check: \`sh tests/name.sh\``;
	const script = {
		brief: "",
		implement: [
			(cwd: string) => {
				mkdirSync(join(cwd, "tests"), { recursive: true });
				writeFileSync(join(cwd, "tests/total.sh"), "grep -q sum src/total.js\n");
				writeFileSync(join(cwd, "tests/name.sh"), "test -f README.md\n");
				writeFileSync(join(cwd, "src/total.js"), "sum fixed\n");
			},
			(cwd: string) => git(cwd, "checkout", "HEAD~1", "--", "src/total.js"),
		],
	};
	const t = await scheduled(TEST_WRITER.ref, script, (repo) => {
		commit(repo, "start", { "src/total.js": "nothing\n" });
		sha = commit(repo, "Add totals", { "src/total.js": "sum\n" });
		commit(repo, "With its test", { "src/b.js": "b\n", "tests/b.sh": "true\n" });
	});
	script.brief = brief();
	let job = await t.go();
	expect(t.told.research).toContain(`${sha} Add totals`);
	expect(t.told.research).not.toContain("With its test");
	job = await t.answer(job, "approve");
	expect(t.calls.some((c) => c.includes("Only tests may change here"))).toBe(true);
	expect(job.gate?.kind).toBe("ship");
	expect(job.evidence.filter((e) => e.requirement !== "project")).toMatchObject([
		{ requirement: "1", result: "passed", failedOnBase: true },
		{ requirement: "2", result: "unverified", why: `it passes on the code from before ${sha} too, so it doesn't show that change` },
	]);
	expect(git(job.worktree!, "diff", "--name-only", "main...HEAD").trim().split("\n")).toEqual(["tests/name.sh", "tests/total.sh"]);
	expect(readFileSync(join(t.factories.store.jobDir(job), "gathered.txt"), "utf8")).toContain("Add totals");
});

test("a Docs keeper that won't leave the code alone waits for you", async () => {
	const t = await scheduled(DOCS_KEEPER.ref, { implement: Array.from({ length: 10 }, () => (cwd: string) => writeFileSync(join(cwd, "src/a.ts"), `${Math.random()}\n`)) }, (repo) => commit(repo, "Code", { "src/a.ts": "a\n" }));
	t.factories.update(t.factory.id, { limits: { rounds: 2 } });
	const job = await t.answer(await t.go(), "approve");
	expect(job.gate).toMatchObject({ kind: "returns_used", title: "Write docs kept changing files that aren't documentation" });
	expect(t.calls.some((c) => c.startsWith("push:"))).toBe(false);
});
