import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { runWorkshopCommand } from "../src/factories/command.js";
import { git, gitThrough } from "../src/git.js";
import { NetworkFilter } from "../src/network-filter.js";
import { factoryOn, scripted, serverWithWorkshop, until } from "./server-factory.js";

// The line on a server (docs/spec/56 §17.3 step 4), both sides of it on this machine: what's kept apart there is shown
// on the real containers, not here.
const closing: (() => unknown)[] = [];
afterEach(async () => {
	for (const c of closing.splice(0).reverse()) await c();
	gitThrough(undefined);
});

const server = (problems?: string[]) => serverWithWorkshop(closing, problems);

test("a job on a server: from GitHub's base as it is now, checked in the workshop, and what's published is the commit that was checked", async () => {
	const s = await server([]);
	const { id, repo } = await factoryOn(s.client);
	// Nobody pulls on a server: main moved since the clone.
	writeFileSync(join(s.origin, "later.txt"), "later\n");
	s.github.there("add", "-A");
	s.github.there("commit", "-qm", "later");
	const base = s.github.there("rev-parse", "trunk");
	await scripted(s.engine);
	await s.client.call("factories.activate", { id, issues: [1] });

	let job = await until(s.engine, (j) => j.gate?.kind === "brief");
	expect((await git(repo, ["rev-parse", "HEAD"])).trim()).toBe(base);
	// The check its files suggest, run on that base there.
	expect(s.engine.factories.get(id).baseCheck).toMatchObject({ commit: base, command: "npm run check", result: "passed" });
	await s.client.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "approve" });
	job = await until(s.engine, (j) => j.gate?.kind === "ship");
	expect(job.worktree).toMatch(/\/projects\/shop\/worktrees\//);
	expect(job.base).toEqual({ branch: "trunk", commit: base });
	expect(job.evidence.map((e) => e.result)).toEqual(["passed", "passed", "passed"]);
	const head = (await git(job.worktree!, ["rev-parse", "HEAD"])).trim();
	expect(s.github.there("rev-parse", job.branch!)).toBe(head);
	expect(s.github.prs).toMatchObject([{ head: job.branch, base: "trunk", draft: true }]);
	expect(s.asked.filter((a) => a.startsWith("push"))).toEqual([`push --quiet -- origin ${head}:refs/heads/${job.branch}`]);
	expect(((await s.client.call("factories.diff", { job: job.id })) as { diff: string }).diff).toContain("+++ b/feature.txt");
	// The worktrees for new tests on the base are gone.
	expect((await git(repo, ["worktree", "list"])).split("\n").filter((l) => l.includes("factory-base"))).toEqual([]);

	await s.client.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "merge", head });
	job = await until(s.engine, (j) => j.status === "shipped");
	expect(s.github.there("log", "-1", "--format=%s", "trunk")).toBe("Merge 1");
	await expect.poll(() => existsSync(job.worktree!), { timeout: 10_000 }).toBe(false);
}, 60_000);

test("a trial on a server works in the workshop, and publishes nothing", async () => {
	const s = await server([]);
	const { id } = await factoryOn(s.client);
	writeFileSync(join(s.origin, "later.txt"), "later\n");
	s.github.there("add", "-A");
	s.github.there("commit", "-qm", "later");
	await scripted(s.engine, "git push origin HEAD:other; echo push=$?");
	const { plan } = (await s.client.call("factories.trial.plan", { id })) as { plan: { needs: unknown[]; check?: string } };
	expect(plan).toMatchObject({ needs: [], check: "npm run check" });
	await s.client.call("factories.trial", { id, issue: 1 });
	let job = await until(s.engine, (j) => j.gate?.kind === "brief");
	await s.client.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "approve" });
	job = await until(s.engine, (j) => j.gate?.kind === "trial");
	expect(await git(job.worktree!, ["show", "HEAD:out.log"])).not.toContain("push=0");
	expect(s.asked.filter((a) => a.startsWith("push"))).toEqual([]);
	expect(s.github.there("branch", "--format=%(refname:short)")).toBe("trunk");
}, 60_000);

test("a server without a workshop, or with a hole in it, runs no factory, and says why (SF41)", async () => {
	const none = await server();
	await expect(none.client.call("factories.get", { id: "x" })).rejects.toThrow(/nowhere apart to run commands/);
	const hole = await server(["Commands there can read Piopio's keys."]);
	await expect(hole.client.call("factories.get", { id: "x" })).rejects.toThrow("Commands there can read Piopio's keys.");
	expect(hole.engine.factoriesOn()).toBe(false);
});

test("a commit asked for by its name is published as that one, and a command there ends when its time does", async () => {
	const s = await server([]);
	const { repo } = await factoryOn(s.client);
	const head = (await git(repo, ["rev-parse", "HEAD"])).trim();
	await expect(s.projects.push(repo, head.replace(/./g, "a"), "x")).rejects.toThrow();
	await s.projects.push(repo, head, "x");
	expect(s.github.there("rev-parse", "x")).toBe(head);
	const filter = new NetworkFilter({ off: () => true, rules: () => [], ask: async () => "deny", addRule: () => {} });
	const run = (command: string, o: { timeoutMs?: number; signal?: AbortSignal } = {}) => runWorkshopCommand(s.projects, filter, command, repo, { timeoutMs: 20_000, signal: new AbortController().signal, graceMs: 200, ...o });
	expect(await run("echo CI=$CI; echo é >&2; exit 3")).toMatchObject({ exit: 3, output: expect.stringContaining("CI=1"), timedOut: false });
	// One that doesn't listen to being asked is ended.
	expect(await run("trap '' TERM; echo on; while :; do sleep 0.1; done", { timeoutMs: 300 })).toMatchObject({ output: "on\n", timedOut: true });
	const stop = new AbortController();
	setTimeout(() => stop.abort(), 200);
	expect(await run("sleep 30", { signal: stop.signal })).toMatchObject({ timedOut: false });
});
