/**
 * Project scripts and worktree setup (docs/spec/52 §A: PJ1, PJ3, PJ5, PJ7's part for Build): Setup once per worktree,
 * after the heavy folders came over as clones; nothing before the project is trusted; Setup's timeout; Archive before
 * the worktree goes.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEvent, Snapshot } from "@piopio/protocol";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Projects } from "../src/projects.js";
import { Engine } from "../src/server.js";
import { canClone, cloneHeavyFolders, mergeAndTearDown, restoreWorktree, runScript, setUpWorktree, setupNote, tearDownWorktree, type WorktreeHost } from "../src/worktree-setup.js";
import { TestClient } from "./client.js";

// Claude Code's own trust (~/.claude.json) counts as trust: none here.
beforeAll(() => {
	process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "piopio-claude-"));
});

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const temp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `piopio-${name}-`)));

/** A repository with a `node_modules` (and a workspace package's) as an install would leave them, untracked. */
function repo(): string {
	const dir = temp("wt-repo");
	sh(dir, "init", "-q", "-b", "main");
	sh(dir, "config", "user.email", "t@example.com");
	sh(dir, "config", "user.name", "Test");
	writeFileSync(join(dir, ".gitignore"), "node_modules\n");
	writeFileSync(join(dir, "package.json"), "{}\n");
	mkdirSync(join(dir, "packages", "app"), { recursive: true });
	writeFileSync(join(dir, "packages", "app", "package.json"), "{}\n");
	sh(dir, "add", ".");
	sh(dir, "commit", "-qm", "Initial commit");
	mkdirSync(join(dir, "node_modules", "left-pad"), { recursive: true });
	writeFileSync(join(dir, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
	mkdirSync(join(dir, "packages", "app", "node_modules"), { recursive: true });
	writeFileSync(join(dir, "packages", "app", "node_modules", "marker"), "app\n");
	return dir;
}

/** Scripts run as they are here (no sandbox): what's tested is when they run, not how they're confined. */
function host(scripts: { setup?: string; archive?: string; trusted?: boolean }): WorktreeHost {
	return { scripts: () => ({ trusted: true, ...scripts }), commandLine: (command) => command, shell: "/bin/sh" };
}

describe("PJ5: heavy folders as clones", () => {
	test.skipIf(process.platform !== "darwin")("node_modules come over as clones, at the root and in a workspace package", async () => {
		const main = repo();
		const worktree = join(temp("wt"), "tree");
		sh(main, "worktree", "add", "-q", "-b", "piopio/clones", "--", worktree);
		expect(await canClone(main, worktree)).toBe(true);
		expect((await cloneHeavyFolders(main, worktree)).sort()).toEqual(["node_modules", "packages/app/node_modules"]);
		expect(readFileSync(join(worktree, "node_modules", "left-pad", "index.js"), "utf8")).toBe("module.exports = 1;\n");
		expect(readFileSync(join(worktree, "packages", "app", "node_modules", "marker"), "utf8")).toBe("app\n");
		// The worktree's git sees nothing new: they're ignored, as in the main checkout.
		expect(sh(worktree, "status", "--porcelain")).toBe("");
	});

	test("off APFS nothing is cloned, and a clone that fails is taken away: Setup does the work", async () => {
		const main = repo();
		const worktree = join(temp("wt"), "tree");
		sh(main, "worktree", "add", "-q", "-b", "piopio/no-clones", "--", worktree);
		let tried = 0;
		expect(await cloneHeavyFolders(main, worktree, { canClone: async () => false, clone: async () => void tried++ })).toEqual([]);
		expect(tried).toBe(0);
		const failing = async (_src: string, dst: string) => {
			mkdirSync(dst, { recursive: true });
			writeFileSync(join(dst, "half"), "");
			throw new Error("cp: clonefile failed");
		};
		expect(await cloneHeavyFolders(main, worktree, { canClone: async () => true, clone: failing })).toEqual([]);
		expect(existsSync(join(worktree, "node_modules"))).toBe(false);
		expect(existsSync(join(worktree, "packages", "app", "node_modules"))).toBe(false);
		// And Setup still runs.
		const outcome = await setUpWorktree({ repo: main, branch: "piopio/after-fallback", base: "main", path: join(temp("wt"), "tree") }, host({ setup: "echo installing" }));
		expect(outcome).toMatchObject({ ok: true, exit: 0, lastLines: "installing" });
	});
});

describe("PJ1: Setup and Archive", () => {
	test("Setup runs in the new worktree after the clones, and says how it went", async () => {
		const main = repo();
		const path = join(temp("wt"), "tree");
		const outcome = await setUpWorktree({ repo: main, branch: "piopio/setup", base: "main", path }, host({ setup: "ls node_modules > seen.txt 2>/dev/null; echo ready" }));
		expect(outcome).toMatchObject({ ok: true, exit: 0, lastLines: "ready", timedOut: false });
		expect(outcome.ms).toBeGreaterThanOrEqual(0);
		expect(sh(path, "branch", "--show-current")).toBe("piopio/setup");
		if (process.platform === "darwin") expect(readFileSync(join(path, "seen.txt"), "utf8")).toBe("left-pad\n");
	});

	test("a Setup that fails keeps the worktree, and the agent hears it in one line", async () => {
		const main = repo();
		const path = join(temp("wt"), "tree");
		const outcome = await setUpWorktree({ repo: main, branch: "piopio/broken", base: "main", path }, host({ setup: "echo 'ERR_PNPM_OFFLINE no such package'; exit 3" }));
		expect(outcome).toMatchObject({ ok: false, exit: 3, timedOut: false });
		expect(existsSync(path)).toBe(true);
		expect(setupNote(outcome, "pnpm install --offline")).toBe("[Setup] Setup failed: `pnpm install --offline` exited 3; its last lines: ERR_PNPM_OFFLINE no such package");
		expect(setupNote({ ...outcome, ok: true, exit: 0 })).toBeUndefined();
	});

	test("Setup that runs past its time is stopped, with what it started", async () => {
		const dir = temp("wt-timeout");
		const outcome = await runScript("sleep 30", "echo started; sleep 30 & wait", dir, { shell: "/bin/sh", script: "setup", timeoutMs: 400 });
		expect(outcome).toMatchObject({ ok: false, timedOut: true, lastLines: "started" });
		expect(outcome.ms).toBeLessThan(10_000);
		expect(setupNote({ ...outcome, cloned: [], ms: 600_000 }, "sleep 30")).toBe("[Setup] Setup failed: `sleep 30` was stopped after 10 minutes; its last lines: started");
	});

	test("Archive runs in the worktree before it's removed, and the worktree goes even when Archive fails", async () => {
		const main = repo();
		const path = join(temp("wt"), "tree");
		const saw = join(temp("wt-archive"), "saw.txt");
		await setUpWorktree({ repo: main, branch: "piopio/archive", base: "main", path }, host({}));
		const outcome = await tearDownWorktree({ repo: main, branch: "piopio/archive", path, force: true }, host({ archive: `test -f package.json && pwd > ${saw}; exit 1` }));
		expect(outcome).toMatchObject({ ok: false, exit: 1 });
		expect(readFileSync(saw, "utf8").trim()).toBe(path);
		expect(existsSync(path)).toBe(false);
		expect(sh(main, "branch", "--list", "piopio/archive")).toBe("");
	});

	// Found in FA-0b's run (docs/spec/56, 2026-12-31): four jobs at the Ship gate had lost their folders.
	test("a worktree whose folder went is put back on its branch, with its commits and Setup; one that's there is left alone", async () => {
		const main = repo();
		const path = join(temp("wt"), "tree");
		const scripts = host({ setup: "echo set up > setup.txt" });
		await setUpWorktree({ repo: main, branch: "factory/job", base: "main", path }, scripts);
		writeFileSync(join(path, "feature.txt"), "on\n");
		sh(path, "add", "feature.txt");
		sh(path, "commit", "-qm", "The feature");
		const head = sh(path, "rev-parse", "HEAD");
		expect(await restoreWorktree({ repo: main, branch: "factory/job", path }, scripts)).toBeUndefined();
		rmSync(path, { recursive: true, force: true });
		expect(await restoreWorktree({ repo: main, branch: "factory/job", path }, scripts)).toMatchObject({ ok: true, exit: 0 });
		expect(sh(path, "branch", "--show-current")).toBe("factory/job");
		expect(sh(path, "rev-parse", "HEAD")).toBe(head);
		expect(readFileSync(join(path, "feature.txt"), "utf8")).toBe("on\n");
		expect(readFileSync(join(path, "setup.txt"), "utf8")).toBe("set up\n");
	});

	test("a branch the repository no longer has is fetched, or the error names it", async () => {
		const main = repo();
		const path = join(temp("wt"), "tree");
		await expect(restoreWorktree({ repo: main, branch: "factory/gone", path }, host({}))).rejects.toThrow("Its branch factory/gone isn't in the repository any more.");
		let fetched = false;
		const fetch = async () => {
			fetched = true;
			sh(main, "branch", "factory/gone", "main");
		};
		await restoreWorktree({ repo: main, branch: "factory/gone", path, fetch }, host({}));
		expect(fetched).toBe(true);
		expect(sh(path, "branch", "--show-current")).toBe("factory/gone");
	});

	test("Merge into base runs Archive after the merge, and not at all when the merge has conflicts", async () => {
		const main = repo();
		const path = join(temp("wt"), "tree");
		const saw = join(temp("wt-archive"), "saw.txt");
		const scripts = host({ archive: `echo archived >> ${saw}` });
		await setUpWorktree({ repo: main, branch: "piopio/merge", base: "main", path }, scripts);
		writeFileSync(join(path, "package.json"), '{ "name": "worktree" }\n');
		sh(path, "commit", "-qam", "From the worktree");
		writeFileSync(join(main, "package.json"), '{ "name": "main" }\n');
		sh(main, "commit", "-qam", "From main");
		await expect(mergeAndTearDown({ repo: main, branch: "piopio/merge", base: "main", path }, scripts)).rejects.toThrow(/conflicts/);
		expect(existsSync(saw)).toBe(false);
		expect(existsSync(path)).toBe(true);
		sh(main, "reset", "-q", "--hard", "HEAD~1");
		expect(await mergeAndTearDown({ repo: main, branch: "piopio/merge", base: "main", path }, scripts)).toMatchObject({ ok: true, exit: 0 });
		expect(readFileSync(saw, "utf8")).toBe("archived\n");
		expect(existsSync(path)).toBe(false);
	});
});

describe("PJ3: nothing runs before trust", () => {
	test("an untrusted project's Setup and Archive don't run", async () => {
		const main = repo();
		const path = join(temp("wt"), "tree");
		const untrusted = host({ setup: "touch setup-ran", archive: `touch ${join(main, "archive-ran")}`, trusted: false });
		const setup = await setUpWorktree({ repo: main, branch: "piopio/untrusted", base: "main", path }, untrusted);
		expect(setup).toMatchObject({ ok: false, skipped: "untrusted", exit: null });
		expect(setupNote(setup)).toBe("[Setup] The project's Setup script didn't run: the project isn't trusted yet.");
		expect(existsSync(join(path, "setup-ran"))).toBe(false);
		expect(await tearDownWorktree({ repo: main, branch: "piopio/untrusted", path, force: true }, untrusted)).toMatchObject({ skipped: "untrusted" });
		expect(existsSync(join(main, "archive-ran"))).toBe(false);
		expect(existsSync(path)).toBe(false);
	});

	test("projects.json keeps the scripts; they may run once the project is trusted, whatever its network", () => {
		const home = temp("wt-projects");
		const projects = new Projects(join(home, "projects.json"), join(home, "pi-agent"));
		const main = repo();
		const project = projects.add(main);
		expect(project.network).toBe("filtered");
		projects.configure(project.id, { setup: "  pnpm install --offline  ", archive: "docker compose down" });
		expect(projects.get(project.id).scripts).toEqual({ setup: "pnpm install --offline", archive: "docker compose down" });
		expect(projects.scriptsFor(main)).toEqual({ setup: "pnpm install --offline", archive: "docker compose down", trusted: false });
		expect(projects.get(project.id).scriptsWaitForTrust).toBe(true);
		// Turning the network off isn't trust (audit 2026-12-11, M-12).
		projects.configure(project.id, { network: "off" });
		expect(projects.scriptsFor(main).trusted).toBe(false);
		projects.configure(project.id, { trust: true });
		expect(projects.scriptsFor(join(main, "packages"))).toMatchObject({ trusted: true });
		expect(projects.get(project.id).scriptsWaitForTrust).toBeUndefined();
		expect(() => projects.configure(project.id, { setup: "pnpm install\nrm -rf /" })).toThrow(/one command line/);
		projects.configure(project.id, { setup: "", archive: null });
		expect(projects.get(project.id).scripts).toBeUndefined();
		// Kept across a restart.
		projects.configure(project.id, { setup: "make deps" });
		expect(new Projects(join(home, "projects.json"), join(home, "pi-agent")).scriptsFor(main).setup).toBe("make deps");
	});
});

// ── A Build conversation in a worktree (PJ7's part): Setup as a terminal tab, and the first turn waits for it ─────

type Ctx = { home: string; engine: Engine; client: TestClient };
const open: Ctx[] = [];

async function start(home = mkdtempSync(join(tmpdir(), "piopio-test-"))): Promise<Ctx> {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	const ctx = { home, engine, client };
	open.push(ctx);
	return ctx;
}

async function stop(ctx: Ctx) {
	ctx.client.close();
	await ctx.engine.stop();
	open.splice(open.indexOf(ctx), 1);
}

afterEach(async () => {
	for (const ctx of [...open]) await stop(ctx);
});

const settled = (subscriptionId: string) => (n: { subscriptionId: string; events: SessionEvent[] }) => n.subscriptionId === subscriptionId && n.events.some((e) => e.type === "state" && e.state.status === "idle");

async function answered(ctx: Ctx, ref: { kind: "build"; id: string }): Promise<Snapshot> {
	for (let i = 0; i < 200; i++) {
		const snap: Snapshot = await ctx.client.call("sessions.open", { ref });
		if (snap.state.status === "idle" && snap.items.some((x) => x.kind === "assistant")) return snap;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error("no answer");
}

const userText = (snap: Snapshot) => snap.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));

describe("a Build conversation in a worktree", () => {
	test("its first turn waits for Setup, in the sandbox, which runs once; the clones came first", async () => {
		const a = await start();
		const main = repo();
		const { project } = await a.client.call("projects.add", { path: main });
		// Slow enough that the first message has to wait. Clones are APFS's: elsewhere Setup finds no node_modules.
		const cloned = process.platform === "darwin" ? "test -d node_modules/left-pad || exit 9; " : "";
		await a.client.call("projects.configure", { id: project.id, trust: true, setup: `sleep 1; ${cloned}echo run >> setup-runs.txt; echo set up` });
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: main, workOn: { kind: "worktree", branch: "piopio/with-setup" } });
		const sub = await a.client.call("sessions.subscribe", { ref });
		const { disposition } = await a.client.call("sessions.submit", { ref, input: { text: "hello after setup" } });
		expect(disposition).toBe("queued");
		await a.client.waitFor(settled(sub.subscriptionId), 30_000);
		const snap = await answered(a, ref);
		const worktree = (await a.client.call("sessions.list", { kind: "build" })).sessions.find((s: { ref: { id: string } }) => s.ref.id === ref.id).cwd as string;
		expect(readFileSync(join(worktree, "setup-runs.txt"), "utf8")).toBe("run\n");
		// Setup is a background command of the session's: the terminal's "Setup · worktree" tab.
		expect(snap.state.processes).toEqual([expect.objectContaining({ command: expect.stringContaining("sleep 1"), script: "setup", status: "exited", exitCode: 0 })]);
		// It went well: the agent hears nothing about it.
		expect(userText(snap)).toEqual(["hello after setup"]);
		await stop(a);

		// Reopened: Setup ran once for this worktree.
		const b = await start(a.home);
		await b.client.call("sessions.submit", { ref, input: { text: "again" } });
		for (let i = 0; i < 100 && userText(await b.client.call("sessions.open", { ref })).length < 2; i++) await new Promise((r) => setTimeout(r, 100));
		expect(readFileSync(join(worktree, "setup-runs.txt"), "utf8")).toBe("run\n");
		expect(((await b.client.call("sessions.open", { ref })) as Snapshot).state.processes ?? []).toEqual([]);
	}, 60_000);

	test("a failed Setup still starts the turn, and the agent is told in one line; an untrusted project's doesn't run", async () => {
		const a = await start();
		const main = repo();
		const { project } = await a.client.call("projects.add", { path: main });
		const outside = join(homedir(), `.piopio-setup-test-${process.pid}`);
		await a.client.call("projects.configure", { id: project.id, trust: true, setup: `echo 'no lockfile'; touch ${outside}; exit 4` });
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: main, workOn: { kind: "worktree", branch: "piopio/broken-setup" } });
		await a.client.call("sessions.submit", { ref, input: { text: "go" } });
		const [text] = userText(await answered(a, ref));
		expect(text!.startsWith(`go\n\n[Setup] Setup failed: \`echo 'no lockfile'; touch ${outside}; exit 4\` exited 4; its last lines: no lockfile`)).toBe(true);
		// In the sandbox (macOS), as the agent's bash: the write outside the worktree was refused.
		if (process.platform === "darwin") {
			expect(text).toMatch(/Operation not permitted/);
			expect(existsSync(outside)).toBe(false);
		}
		rmSync(outside, { force: true });

		const other = repo();
		const added = (await a.client.call("projects.add", { path: other })).project;
		await a.client.call("projects.configure", { id: added.id, setup: "touch setup-ran" });
		const untrusted = (await a.client.call("sessions.create", { kind: "build", cwd: other, workOn: { kind: "worktree", branch: "piopio/untrusted" } })).ref;
		await a.client.call("sessions.submit", { ref: untrusted, input: { text: "hi" } });
		expect(userText(await answered(a, untrusted))).toEqual(["hi\n\n[Setup] The project's Setup script didn't run: the project isn't trusted yet."]);
		const tree = (await a.client.call("sessions.list", { kind: "build" })).sessions.find((s: { ref: { id: string } }) => s.ref.id === untrusted.id).cwd as string;
		expect(existsSync(join(tree, "setup-ran"))).toBe(false);
		// Its clones came over all the same: copying files runs nothing.
		if (process.platform === "darwin") expect(existsSync(join(tree, "node_modules", "left-pad", "index.js"))).toBe(true);
	}, 60_000);

	test("Discard runs the project's Archive in the worktree before removing it", async () => {
		const a = await start();
		const main = repo();
		const saw = join(temp("wt-archive"), "saw.txt");
		const { project } = await a.client.call("projects.add", { path: main });
		// Full access: Archive here writes outside the worktree (a real one would stop a container).
		await a.client.call("projects.configure", { id: project.id, trust: true, approvalMode: "full_auto", archive: `test -f package.json && echo archived > ${saw}` });
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: main, workOn: { kind: "worktree", branch: "piopio/discard-me" } });
		await a.client.call("sessions.submit", { ref, input: { text: "hi" } });
		await answered(a, ref);
		await a.client.call("sessions.finish", { ref, action: "discard" });
		expect(readFileSync(saw, "utf8")).toBe("archived\n");
		expect(sh(main, "worktree", "list").split("\n")).toHaveLength(1);
	}, 60_000);
});
