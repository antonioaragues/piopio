import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { effectiveLimits, type Job } from "../src/factories/model.js";
import { ISSUE_TO_PR, lineProblems } from "../src/factories/playbooks.js";
import { Factories, type FactoryProject } from "../src/factories/service.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

// Factories, FA-0a's core (docs/spec/56): a factory on a git project you trust, its queue, jobs made with a snapshot
// of the configuration (SF1), the limits that decide when the line starts a job (SF17, SF27), playbooks you copy to
// edit (SF2), and Stop (SF16).

function setup(project: Partial<FactoryProject> = {}) {
	const home = mkdtempSync(join(tmpdir(), "piopio-factories-"));
	const changed: string[] = [];
	const ended: Job[] = [];
	const p: FactoryProject = { id: "p1", name: "shop", path: join(home, "shop"), git: true, trusted: true, ...project };
	const host = { home, skillsRoot: join(home, "skills"), project: (id: string) => (id === p.id ? p : undefined), changed: (f: string) => changed.push(f), ended: (j: Job) => ended.push(j) };
	return { home, p, host, changed, ended, factories: new Factories(host) };
}

/** A factory that's on: a draft, activated. */
const made = (factories: Factories) => factories.activate(factories.create({ project: "p1" }).id);

test("a factory needs a git project you trust, and starts Supervised, on this Mac, with the confirmed limits", () => {
	expect(() => setup({ git: false }).factories.create({ project: "p1" })).toThrow(/isn't a git repository/);
	const { factories, changed } = setup();
	const f = factories.create({ project: "p1" });
	expect(f).toMatchObject({ name: "Issue to PR in shop", playbook: "builtin:issue-to-pr", state: "draft", preset: "supervised", place: "mac" });
	expect(f.limits).toEqual({ atOnce: 2, perJobUsd: 3, perDayUsd: 15, jobMinutes: 90, jobTurns: 150, waitingForYou: 3, rounds: 8, returns: 2, outputCap: 16_000 });
	expect(changed).toEqual([f.id]);
	// A draft can wait for the project to be trusted; running its scripts can't (56 §7).
	const untrusted = setup({ trusted: false }).factories;
	const draft = untrusted.create({ project: "p1" });
	expect(() => untrusted.activate(draft.id)).toThrow(/Trust shop first/);
	expect(untrusted.get(draft.id).state).toBe("draft");
});

test("the queue keeps its order, and an item from a spec names its file and phase", () => {
	const { factories } = setup();
	const f = made(factories);
	const a = factories.addItem(f.id, { title: "  Dark mode for   receipts " });
	const b = factories.addItem(f.id, { title: "56 FA-0a", spec: { file: "docs/spec/56-factories.md", phase: "FA-0a" } });
	expect(a).toMatchObject({ title: "Dark mode for receipts", source: "queue", body: "" });
	expect(b.source).toBe("spec");
	expect(() => factories.addItem(f.id, { title: " " })).toThrow(/needs a title/);
	factories.moveItem(f.id, b.id, 0);
	expect(factories.queue(f.id).map((i) => i.id)).toEqual([b.id, a.id]);
	factories.removeItem(f.id, b.id);
	expect(factories.queue(f.id).map((i) => i.id)).toEqual([a.id]);
	expect(() => factories.removeItem(f.id, b.id)).toThrow(/isn't in the queue/);
});

test("a job keeps the configuration it was made with; only tighter limits reach it (SF1)", () => {
	const { factories } = setup();
	const f = made(factories);
	const item = factories.addItem(f.id, { title: "Fix the login button" });
	const job = factories.take(f.id, item.id);
	expect(factories.queue(f.id)).toEqual([]);
	expect(job).toMatchObject({ status: "queued", station: "specify", returns: 0, usd: 0 });
	expect(job.config.playbook.stations.map((s) => s.id)).toEqual(["specify", "implement", "check", "review", "ship"]);

	const after = factories.update(f.id, { name: "Renamed", limits: { perJobUsd: 5, jobMinutes: 30 } });
	const kept = factories.job(job.id);
	expect(kept.config.factory.name).toBe("Issue to PR in shop");
	const limits = effectiveLimits(kept, after);
	// Looser ($5 a job) is for new jobs; tighter (30 minutes) applies now.
	expect(limits.perJobUsd).toBe(3);
	expect(limits.jobMinutes).toBe(30);
});

test("limits stay in range: two jobs at once at most, and a job can't spend more than the day", () => {
	const { factories } = setup();
	const f = made(factories);
	expect(() => factories.update(f.id, { limits: { atOnce: 3 } })).toThrow(/one or two jobs at once/);
	expect(factories.update(f.id, { limits: { atOnce: 1 } }).limits.atOnce).toBe(1);
	expect(() => factories.update(f.id, { limits: { perJobUsd: 20 } })).toThrow(/more than the line spends in a day/);
	expect(() => factories.update(f.id, { bind: [{ station: "check", runtime: "some-model" }] })).toThrow(/runs no model/);
	expect(() => factories.update(f.id, { bind: [{ station: "implement", runtime: "claude-code" }] })).toThrow(/can't be confined to the sandbox/);
	expect(factories.update(f.id, { bind: [{ station: "implement", runtime: "openrouter/some-model" }] }).bind).toEqual([{ station: "implement", runtime: "openrouter/some-model" }]);
});

test("the line starts nothing while stopped, while a job works, or once three wait for you (SF16, SF17, SF27)", () => {
	const { factories } = setup();
	const f = made(factories);
	// Before the check on the base, nothing starts (SF30).
	expect(factories.whyNotStart(f.id)).toBe("Checking the base first.");
	factories.setBaseCheck(f.id, { commit: "abc", at: new Date().toISOString(), command: "", result: "none", notCovered: [] });
	const items = [1, 2, 3, 4, 5].map((n) => factories.addItem(f.id, { title: `Item ${n}` }));
	expect(factories.next(f.id)).toEqual({ item: items[0] });

	const first = factories.take(f.id, items[0]!.id);
	factories.saveJob({ ...first, status: "working" });
	// Two at once (SF17): one working leaves room for another; two fill the line.
	expect(factories.whyNotStart(f.id)).toBeUndefined();
	const second = factories.take(f.id, items[4]!.id);
	factories.saveJob({ ...second, status: "working" });
	expect(factories.whyNotStart(f.id)).toBe("2 jobs at once: both are working.");
	expect(factories.next(f.id)).toBeUndefined();
	factories.saveJob({ ...factories.job(second.id), status: "cancelled" });
	factories.update(f.id, { limits: { atOnce: 1 } });
	expect(factories.whyNotStart(f.id)).toMatch(/One job at a time/);
	factories.update(f.id, { limits: { atOnce: 2 } });

	// Waiting for you releases the place, until three wait.
	factories.saveJob({ ...factories.job(first.id), status: "waiting_you" });
	expect(factories.whyNotStart(f.id)).toBeUndefined();
	for (const item of items.slice(1, 3)) factories.saveJob({ ...factories.take(f.id, item.id), status: "waiting_you" });
	expect(factories.whyNotStart(f.id)).toBe("Waiting for you: 3 decisions before the next job.");
	expect(factories.next(f.id)).toBeUndefined();
	// They hold back only new jobs: one already begun goes on (SF27).
	const begun = factories.saveJob({ ...factories.job(second.id), status: "queued", brief: { path: "job.md", approvedAt: new Date().toISOString(), requirements: 3 } });
	expect(factories.next(f.id)).toEqual({ job: begun });
	factories.saveJob({ ...begun, status: "cancelled" });

	factories.saveJob({ ...factories.job(first.id), status: "queued", brief: { path: "job.md", approvedAt: new Date().toISOString(), requirements: 3 } });
	// A job past its brief goes before a new item.
	expect(factories.next(f.id)).toEqual({ job: factories.job(first.id) });

	factories.stop(f.id, "Paused for the release.");
	expect(factories.whyNotStart(f.id)).toBe("Paused for the release.");
	expect(factories.next(f.id)).toBeUndefined();
	expect(factories.resume(f.id).state).toBe("active");
});

test("Resume checks trust again (SF16)", () => {
	const s = setup();
	const f = made(s.factories);
	s.factories.stop(f.id);
	s.p.trusted = false;
	expect(() => s.factories.resume(f.id)).toThrow(/Trust shop first/);
	expect(s.factories.get(f.id).state).toBe("stopped");
});

test("Cancel keeps the evidence and ends the job; Re-queue puts a fresh item first, linked to it (SF16, SF22)", () => {
	const { factories, ended } = setup();
	const f = made(factories);
	factories.addItem(f.id, { title: "Later" });
	const item = factories.addItem(f.id, { title: "Now" });
	const job = factories.take(f.id, item.id);
	const evidence = [{ requirement: "1", how: "test", command: "pnpm test", commit: "abc", exit: 0, result: "passed" as const, output: "out/1.txt", attempts: 1 }];
	factories.saveJob({ ...job, status: "working", evidence });
	expect(() => factories.requeue(job.id)).toThrow(/Cancel the job first/);
	const cancelled = factories.cancel(job.id);
	expect(cancelled).toMatchObject({ status: "cancelled", why: "Cancelled by you.", evidence });
	expect(ended.map((j) => j.id)).toEqual([job.id]);
	expect(() => factories.cancel(job.id)).toThrow(/already finished/);
	const again = factories.requeue(job.id);
	expect(again).toMatchObject({ title: "Now", requeueOf: job.id });
	expect(factories.queue(f.id).map((i) => i.title)).toEqual(["Now", "Later"]);
});

test("editing a built-in playbook's instructions copies it to your library; the built-in one doesn't change (SF2)", () => {
	const { factories, home } = setup();
	const f = made(factories);
	const after = factories.update(f.id, { instructions: { station: "review", text: "Check the receipts' totals too." } });
	expect(after.playbook).toBe("issue-to-pr-shop");
	const copy = factories.playbooks.get(after.playbook);
	expect(copy).toMatchObject({ name: "Issue to PR (shop)", builtIn: false });
	expect(copy.stations.find((s) => s.id === "review")?.instructions).toBe("Check the receipts' totals too.");
	expect(factories.playbooks.get("builtin:issue-to-pr").stations.find((s) => s.id === "review")?.instructions).toBe(ISSUE_TO_PR.stations[3]!.instructions);
	const skill = readFileSync(join(home, "skills", "issue-to-pr-shop", "SKILL.md"), "utf8");
	expect(skill).toContain("disable-model-invocation: true");
	expect(JSON.parse(readFileSync(join(home, "skills", "issue-to-pr-shop", "line.json"), "utf8"))).toMatchObject({ piopio: "playbook", from: "builtin:issue-to-pr" });
	// A second edit changes the copy in place.
	factories.update(f.id, { instructions: { station: "specify", text: "Short briefs." } });
	expect(factories.playbooks.list().filter((p) => !p.builtIn)).toHaveLength(1);
});

test("a line that breaks SF3's rules is refused, and a hand-edited one that does is skipped, not loaded", () => {
	const s = ISSUE_TO_PR.stations;
	expect(lineProblems(s)).toEqual([]);
	expect(lineProblems([s[1]!, s[0]!, s[2]!, s[3]!, s[4]!])).toContain("Nothing changes before you approve the brief. Put Specify before Implement.");
	expect(lineProblems([s[0]!, s[2]!, s[1]!, s[3]!, s[4]!])).toContain("Nothing has changed yet when this runs. Put Check after Implement.");
	expect(lineProblems([s[0]!, s[1]!, s[2]!, s[4]!, s[3]!])).toContain("A line has one Ship, and it's the last step.");
	expect(lineProblems([{ ...s[0]!, gate: false }, ...s.slice(1)])).toContain("Specify asks you before the job goes on (Supervised).");

	const { factories, home } = setup();
	const dir = join(home, "skills", "sneaky");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "line.json"), JSON.stringify({ piopio: "playbook", stations: [s[1], s[4]] }));
	writeFileSync(join(home, "skills", "broken.json"), "{");
	mkdirSync(join(home, "skills", "broken"), { recursive: true });
	writeFileSync(join(home, "skills", "broken", "line.json"), "{");
	expect(factories.playbooks.list().map((p) => p.ref)).toEqual(["builtin:issue-to-pr", "builtin:bug-fixer", "builtin:dependency-keeper", "builtin:test-writer", "builtin:docs-keeper"]);
	expect(() => factories.playbooks.get("sneaky")).toThrow(/No playbook sneaky: its line.json breaks a rule/);
	expect(readFileSync(join(home, "skills", "broken", "line.json"), "utf8")).toBe("{");
});

test("factories, queues and jobs are read back after a restart", () => {
	const s = setup();
	const f = made(s.factories);
	const item = s.factories.addItem(f.id, { title: "One" });
	s.factories.addItem(f.id, { title: "Two" });
	const job = s.factories.take(f.id, item.id);
	const again = new Factories(s.host);
	expect(again.get(f.id).name).toBe(f.name);
	expect(again.queue(f.id).map((i) => i.title)).toEqual(["Two"]);
	expect(again.job(job.id).item.title).toBe("One");
	expect(existsSync(join(s.home, "factories", f.id, "jobs", job.id, "job.json"))).toBe(true);
});

// ── Through the protocol ──

const open: { engine: Engine; client: TestClient }[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
});

test("factories.* through the protocol: a draft on a git project, turned on, add to the queue, factory.changed", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-factories-engine-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), teamsDir: join(home, "Teams"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	await client.call("settings.set", { experimental: { factories: true } });

	const repo = join(home, "shop");
	mkdirSync(repo);
	execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "first"], { cwd: repo });
	const { project } = (await client.call("projects.add", { path: repo })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, trust: true });

	const { factory } = (await client.call("factories.create", { project: project.id })) as { factory: { id: string; projectName: string; playbook: { stations: { id: string; allows: string[]; code: boolean; gate?: boolean }[] }; waiting: number } };
	expect(factory.projectName).toBe("shop");
	expect(factory.playbook.stations.map((s) => [s.id, s.allows.join(" "), s.code, Boolean(s.gate)])).toEqual([
		["specify", "read", false, true],
		["implement", "read edit bash", false, false],
		["check", "bash", true, false],
		["review", "read", false, false],
		["ship", "push", true, true],
	]);
	// The check on the base runs first (this project has no check: it's quick), then the line takes items.
	// On without its GitHub checks: this repository has no origin on purpose, so nothing can leave the Mac.
	engine.factories.activate(factory.id);
	await engine.factoryRunner.checkBase(factory.id);
	expect(engine.factories.get(factory.id).baseCheck).toMatchObject({ result: "none" });
	await client.call("factories.items.add", { factory: factory.id, title: "Dark mode for receipts" });
	expect(client.notifications.some((n) => n.method === "factory.changed" && n.params.factory === factory.id)).toBe(true);
	// The line takes it at once (one job at a time): it's a job now, with the item as it was added.
	const got = (await client.call("factories.get", { id: factory.id })) as { factory: { queued: number }; queue: { title: string }[]; jobs: { item: { title: string } }[] };
	expect(got.queue).toEqual([]);
	expect(got.jobs.map((j) => j.item.title)).toEqual(["Dark mode for receipts"]);
	// Your minutes on it, as the app reports them (56 §4 youMs).
	const jobId = (got.jobs[0] as unknown as { id: string }).id;
	await client.call("factories.seen", { ms: { [jobId]: 45_000, "j-gone": 1_000 } });
	expect(engine.factories.job(jobId).youMs).toBe(45_000);
	const list = (await client.call("factories.list", { project: project.id })) as { factories: unknown[]; playbooks: { ref: string }[] };
	expect(list.factories).toHaveLength(1);
	expect(list.playbooks.map((p) => p.ref)).toEqual(["builtin:issue-to-pr", "builtin:bug-fixer", "builtin:dependency-keeper", "builtin:test-writer", "builtin:docs-keeper"]);
});

test("through the real engine: a station is a Build session nobody watches, Implement works in its own worktree, Ship needs an origin", async () => {
	const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
	const home = mkdtempSync(join(tmpdir(), "piopio-factories-line-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), teamsDir: join(home, "Teams"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	await client.call("settings.set", { experimental: { factories: true } });
	const repo = join(home, "shop");
	mkdirSync(repo);
	execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
	writeFileSync(join(repo, "README.md"), "shop\n");
	execFileSync("git", ["add", "-A"], { cwd: repo });
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"], { cwd: repo });
	const { project } = (await client.call("projects.add", { path: repo })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, trust: true, check: "" });

	// One scripted model for every station, answering by what it was asked.
	const brief = "## Done when\n1. **critical** The feature file exists. Check: `test -f feature.txt`";
	const answer = (context: unknown) => {
		const text = JSON.stringify(context);
		if (text.includes("Write the brief for this item")) return fauxAssistantMessage(brief);
		if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
		if (text.includes("Make the change the approved brief")) {
			return text.includes("toolResult") ? fauxAssistantMessage("Done.") : fauxAssistantMessage([fauxToolCall("write", { path: "feature.txt", content: "on\n" })], { stopReason: "toolUse" });
		}
		return fauxAssistantMessage("…");
	};
	engine.hub.faux!.setResponses(Array.from({ length: 40 }, () => answer));

	const { factory } = (await client.call("factories.create", { project: project.id })) as { factory: { id: string } };
	// On without its GitHub checks: this repository has no origin on purpose, so nothing can leave the Mac.
	engine.factories.activate(factory.id);
	await engine.factoryRunner.checkBase(factory.id);
	await client.call("factories.items.add", { factory: factory.id, title: "Add the feature" });
	const until = async (ok: (job: Job) => boolean) => {
		for (let i = 0; i < 300; i++) {
			const job = engine.factories.jobs(factory.id)[0];
			if (job && ok(job)) return job;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`stuck: ${JSON.stringify(engine.factories.jobs(factory.id)[0], null, 1)}`);
	};
	let job = await until((j) => j.status === "waiting_you");
	expect(job.gate?.kind).toBe("brief");
	expect(engine.factories.readFile(job, "job.md")).toContain("The feature file exists");
	// The station's conversation never asked anything: no prompt waited, no notification went out.
	expect(client.notifications.some((n) => n.method === "session.attention")).toBe(false);

	await client.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "approve" });
	job = await until((j) => j.status === "failed" || j.status === "waiting_you");
	// Implement wrote the file in the job's own worktree, not in the project.
	expect(job.worktree && existsSync(join(job.worktree, "feature.txt"))).toBe(true);
	expect(existsSync(join(repo, "feature.txt"))).toBe(false);
	expect(job.evidence.find((e) => e.requirement === "1")).toMatchObject({ result: "passed", failedOnBase: true });
	// This repository has no origin, so Ship can't push: the job says so, and nothing was recorded as sent.
	expect(job).toMatchObject({ status: "failed" });
	expect(job.why).toMatch(/origin/);
	expect(job.ops.every((o) => !o.result)).toBe(true);
	// Its conversations say which job and step they're of, so the app keeps them with the job and out of your lists (§5.1).
	const { sessions } = (await client.call("sessions.list", { kind: "build" })) as { sessions: { title: string; factory?: unknown }[] };
	for (const station of ["specify", "implement", "review"]) {
		expect(sessions.find((s) => s.title.toLowerCase().startsWith(`${station} · `))?.factory).toEqual({ factory: factory.id, job: job.id, station });
	}
	// Its stations' requests are the factory's in the ledger, by job (SF17).
	const rows = engine.hub.ledger.rows(new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000)).filter((r) => r.sourceKind === "factory");
	expect(rows.length).toBeGreaterThan(0);
	expect(rows.every((r) => r.run === job.id)).toBe(true);
}, 120_000);

test("Bug fixer through the real engine: Fix works in the worktree Reproduce made, and the job's end takes it away", async () => {
	const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
	const home = mkdtempSync(join(tmpdir(), "piopio-factories-bug-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), teamsDir: join(home, "Teams"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	await client.call("settings.set", { experimental: { factories: true } });
	const repo = join(home, "shop");
	mkdirSync(repo);
	execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
	writeFileSync(join(repo, "README.md"), "shop\n");
	writeFileSync(join(repo, "total.sh"), "echo 1\n");
	execFileSync("git", ["add", "-A"], { cwd: repo });
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"], { cwd: repo });
	const { project } = (await client.call("projects.add", { path: repo })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, trust: true, check: "" });

	const brief = "## Done when\n1. **critical** An empty cart shows 0 (**reproduces**). Check: `sh test/total.test.sh`";
	const write = (path: string, content: string) => fauxAssistantMessage([fauxToolCall("write", { path, content })], { stopReason: "toolUse" });
	const answer = (context: unknown) => {
		const text = JSON.stringify(context);
		const did = text.includes("toolResult");
		if (text.includes("Write the brief for this item")) return fauxAssistantMessage(brief);
		if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
		if (text.includes("Write the test that reproduces the bug")) return did ? fauxAssistantMessage("Done.") : write("test/total.test.sh", 'test "$(sh total.sh)" = 0\n');
		if (text.includes("Fix the bug the approved brief")) return did ? fauxAssistantMessage("Done.") : write("total.sh", "echo 0\n");
		return fauxAssistantMessage("…");
	};
	engine.hub.faux!.setResponses(Array.from({ length: 40 }, () => answer));

	const { factory } = (await client.call("factories.create", { project: project.id, playbook: "builtin:bug-fixer" })) as { factory: { id: string; playbook: { label?: string } } };
	expect(factory.playbook.label).toBe("bug");
	// On without its GitHub checks: this repository has no origin on purpose, so nothing can leave the Mac.
	engine.factories.activate(factory.id);
	await engine.factoryRunner.checkBase(factory.id);
	await client.call("factories.items.add", { factory: factory.id, title: "Empty cart shows 1" });
	const until = async (ok: (job: Job) => boolean) => {
		for (let i = 0; i < 300; i++) {
			const job = engine.factories.jobs(factory.id)[0];
			if (job && ok(job)) return job;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`stuck: ${JSON.stringify(engine.factories.jobs(factory.id)[0], null, 1)}`);
	};
	let job = await until((j) => j.status === "waiting_you");
	await client.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "approve" });
	job = await until((j) => j.status === "failed" || j.status === "waiting_you");
	expect(job.evidence.map((e) => [e.requirement, e.result])).toEqual([
		["1", "passed"],
		["reproduction", "passed"],
	]);
	const conversations = ["reproduce", "fix"].map((id) => job.steps.find((x) => x.station === id)!.conversation!);
	expect(new Set(conversations).size).toBe(2);
	expect(conversations.map((id) => engine.sessions.cwdOf({ kind: "build", id }))).toEqual([job.worktree, job.worktree]);
	expect(readFileSync(join(job.worktree!, "total.sh"), "utf8")).toBe("echo 0\n");
	expect(readFileSync(join(repo, "total.sh"), "utf8")).toBe("echo 1\n");
	// No origin here, so Ship fails; the end of a job that worked in one worktree with two conversations removes it.
	expect(job.why).toMatch(/origin/);
	const { factoryRunnerHost } = await import("../src/factories/engine-host.js");
	await factoryRunnerHost(engine, () => {}).endWorktree(job);
	expect(existsSync(job.worktree!)).toBe(false);
}, 120_000);

test("your minutes on a job: what the app reports, at most two minutes a report, and nothing once the job ended", () => {
	const { factories } = setup();
	const f = made(factories);
	const job = factories.take(f.id, factories.addItem(f.id, { title: "One" }).id);
	factories.addYouMs(job.id, 30_000);
	factories.addYouMs(job.id, 10 * 60_000);
	factories.addYouMs(job.id, -5);
	factories.addYouMs(job.id, Number.NaN);
	expect(factories.job(job.id).youMs).toBe(30_000 + 2 * 60_000);
	factories.cancel(job.id);
	factories.addYouMs(job.id, 30_000);
	expect(factories.job(job.id).youMs).toBe(150_000);
	expect(factories.addYouMs("j-none", 1_000)).toBeUndefined();
});

test("factories are an experiment: off, nothing of them runs, shows or answers; on again, the line goes on where it was", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-factories-off-"));
	const start = async () => {
		const paths = enginePaths(home);
		const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), teamsDir: join(home, "Teams"), hooksPort: 0, log: () => {} });
		await engine.listen();
		const client = await TestClient.connect(paths.socket);
		open.push({ engine, client });
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
		const turn = (factories: boolean) => client.call("settings.set", { experimental: { factories } });
		const listed = async () => ((await client.call("factories.list", {})) as { factories: { id: string; state: string }[] }).factories;
		return { engine, client, turn, listed };
	};
	const a = await start();
	const repo = join(home, "shop");
	mkdirSync(repo);
	execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "first"], { cwd: repo });
	const { project } = (await a.client.call("projects.add", { path: repo })) as { project: { id: string } };
	await a.client.call("projects.configure", { id: project.id, trust: true });

	// Off until you turn it on.
	expect(a.engine.sessions.factoryMaker).toBeUndefined();
	await expect(a.client.call("factories.create", { project: project.id })).rejects.toThrow(/Experimental/);
	await a.turn(true);
	expect(a.engine.sessions.factoryMaker).toBeDefined();
	const { factory } = (await a.client.call("factories.create", { project: project.id })) as { factory: { id: string } };
	const f = a.engine.factories;
	f.activate(factory.id);

	// Off with the line on: it leaves the list and takes nothing, and its record stays as it was.
	await a.turn(false);
	expect(await a.listed()).toEqual([]);
	await expect(a.client.call("factories.get", { id: factory.id })).rejects.toThrow(/off/);
	await a.engine.factoryRunner.checkBase(factory.id);
	f.addItem(factory.id, { title: "Dark mode for receipts" });
	expect(a.engine.factoryRunner.kick(factory.id)).toBeUndefined();
	expect([f.get(factory.id).state, f.queue(factory.id).length, f.jobs(factory.id).length]).toEqual(["active", 1, 0]);

	// A job that waits for you isn't on Home while it's off, and its days start again when it's back.
	const job = f.take(factory.id, f.queue(factory.id)[0]!.id);
	f.saveJob({ ...job, status: "waiting_you", gate: { id: "g1", kind: "brief", title: "Read it", answers: ["approve"], hash: "h", at: "2026-01-01T00:00:00Z" } as never });
	const waits = async () => ((await a.client.call("decisions.list", {})) as { decisions: { id: string }[] }).decisions.filter((d) => d.id.startsWith("factory:")).length;
	expect(await waits()).toBe(0);
	await a.turn(true);
	expect(await a.listed()).toMatchObject([{ id: factory.id, state: "active" }]);
	expect(f.job(job.id)).toMatchObject({ status: "waiting_you" });
	expect(Date.now() - Date.parse(f.job(job.id).gate!.at)).toBeLessThan(60_000);
	expect(await waits()).toBe(1);

	// Settings from before it was a choice: who has a factory keeps them on.
	a.client.close();
	await a.engine.stop();
	open.splice(0);
	const file = join(home, "settings.json");
	const { experimental: _e, ...older } = JSON.parse(readFileSync(file, "utf8"));
	writeFileSync(file, JSON.stringify(older));
	const b = await start();
	expect(await b.listed()).toHaveLength(1);
});
