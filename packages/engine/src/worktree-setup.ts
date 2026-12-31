/**
 * A worktree's project scripts (docs/spec/52 §A): Setup runs once when a worktree is made, Archive before it's
 * removed (PJ1). Neither runs before the project is trusted (PJ3, 47 G3), and both run as the agent's `bash` does in
 * the project's mode: through `project-commands.ts`, in the sandbox and behind the project's network, as a background
 * command (05 TM4's `ProcessManager`), so a Build conversation shows Setup as a terminal tab (PJ7). Before Setup, the
 * heavy folders of the main checkout come over as APFS clones (PJ5), so Setup only has to reconcile.
 *
 * Build calls these from `Sessions` (create, finish); a factory job (spec 56) calls `setUpWorktree` and
 * `tearDownWorktree` with the host `Sessions.worktreeHost()` gives it.
 */
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { type Launch, ProcessManager } from "@piopio/pi-extensions";
import { addWorktree, git, inWorkshop, mergeWorktree, removeWorktree, validBranch } from "./git.js";
import { EngineError } from "./models.js";
import type { NetworkFilter } from "./network-filter.js";
import { gitKey, oneAtATime } from "./sessions/one-at-a-time.js";

/** Folders copied from the main checkout as clones before Setup (PJ5), at the root and in the folders under it. */
export const HEAVY_FOLDERS = ["node_modules", ".build", "Pods", ".venv", "target"] as const;
/** How deep under the root a heavy folder is looked for (a monorepo's `packages/engine/node_modules` is 2). */
const CLONE_DEPTH = 3;
/** Setup's longest run; the first turn waits this long at most (PJ7). */
export const SETUP_TIMEOUT_MS = 10 * 60_000;
/** Archive's time to finish before the worktree goes (PJ1, PJ8). */
export const ARCHIVE_TIMEOUT_MS = 2 * 60_000;
/** The lines of output an outcome keeps (what the agent is told, and a factory's evidence). */
const LAST_LINES = 20;

/** A project's scripts (52 PJ1), one shell command line each. */
export type ProjectScripts = { setup?: string; archive?: string };

/** How one run of a project script went. */
export type ScriptOutcome = {
	/** It ran and exited 0; also true when there was nothing to run. */
	ok: boolean;
	exit: number | null;
	/** Its last lines of output. */
	lastLines: string;
	/** It ran past its time and was stopped. */
	timedOut: boolean;
	ms: number;
	/** Why it didn't run: no script set, or the project isn't trusted yet (PJ3). */
	skipped?: "none" | "untrusted";
};

/** Setup's outcome, with the heavy folders that came over as clones (paths relative to the worktree). */
export type SetupOutcome = ScriptOutcome & { cloned: string[] };

/** What the scripts need from the engine. */
export type WorktreeHost = {
	/** The project's scripts, and whether it's trusted (47 G3): `repo` is the project's own folder. */
	scripts(repo: string): ProjectScripts & { trusted: boolean };
	/** The command line that runs `command` in `cwd` as the project's commands run (`projectCommandLine`). */
	commandLine(command: string, cwd: string, repo: string): string;
	shell: string;
	/** Where it runs when that isn't this machine (a server's workshop). */
	launch?(repo: string): Launch | undefined;
	/** There, what its commands may reach (docs/spec/56 SF40). */
	network?(repo: string): NetworkFilter | undefined;
};

/** Where a script runs: a session's background commands (shown as a terminal tab), or a manager of its own. */
export type ScriptRun = { processes?: ProcessManager; timeoutMs?: number; signal?: AbortSignal };

const NOTHING: ScriptOutcome = { ok: true, exit: null, lastLines: "", timedOut: false, ms: 0, skipped: "none" };
const UNTRUSTED: ScriptOutcome = { ...NOTHING, ok: false, skipped: "untrusted" };

/**
 * Runs `commandLine` (`command`, confined) in `cwd` as a background command marked as the `script`, and waits for it to
 * end, `timeoutMs` to pass (it's stopped, with what it started) or `signal` to abort.
 */
export async function runScript(command: string, commandLine: string, cwd: string, o: { shell: string; script: "setup" | "archive"; timeoutMs: number; processes?: ProcessManager; launch?: Launch | undefined; signal?: AbortSignal }): Promise<ScriptOutcome> {
	const processes = o.processes ?? new ProcessManager(o.launch);
	const started = Date.now();
	const p = processes.start(command, commandLine, cwd, { shell: o.shell, description: o.script === "setup" ? "Setup" : "Archive", script: o.script });
	const end = await processes.wait(p.id, { ms: o.timeoutMs, ...(o.signal ? { signal: o.signal } : {}) });
	const timedOut = end === "timeout";
	if (end !== "ended") await processes.stop(p.id);
	const out = processes.output(p.id, { tail: LAST_LINES, markRead: false });
	const exit = out.process.exitCode ?? null;
	return { ok: end === "ended" && exit === 0, exit, lastLines: out.text.trimEnd(), timedOut, ms: Date.now() - started };
}

/**
 * Whether `dir` (a new worktree) can take clones of `from`'s files: the same volume, and it's APFS. Elsewhere `cp -c`
 * quietly makes full copies instead, which is Setup's work. (Node's COPYFILE_FICLONE_FORCE isn't implemented on macOS.)
 */
export async function canClone(from: string, dir: string): Promise<boolean> {
	try {
		if (statSync(from).dev !== statSync(dir).dev) return false;
		return (await fileSystem(dir)) === "apfs";
	} catch {
		return false;
	}
}

/** The type of the file system `path` is on ("apfs", "hfs", "smbfs"…), from `df` and `mount`. */
async function fileSystem(path: string): Promise<string | undefined> {
	const df = await output("/bin/df", ["-P", path]);
	// "Filesystem 512-blocks Used Available Capacity Mounted on": the mount point is the rest of the line after five fields.
	const mountPoint = /^\S+\s+\d+\s+\d+\s+\d+\s+\d+%\s+(.+)$/.exec(df.split("\n")[1] ?? "")?.[1];
	if (!mountPoint) return undefined;
	// "/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse)"
	const line = (await output("/sbin/mount", [])).split("\n").find((l) => l.includes(` on ${mountPoint} (`));
	return line && /\(([^,)]+)/.exec(line.slice(line.lastIndexOf(` on ${mountPoint} (`)))?.[1];
}

function output(file: string, args: string[]): Promise<string> {
	return new Promise((done, fail) => execFile(file, args, { timeout: 10_000 }, (error, stdout) => (error ? fail(error) : done(stdout))));
}

/** `cp -cR`: copy-on-write clones of every file under `src`, at `dst`. */
export function cpClone(src: string, dst: string): Promise<void> {
	return new Promise((done, fail) => {
		execFile("/bin/cp", ["-cR", src, dst], { timeout: 5 * 60_000 }, (error) => (error ? fail(error) : done()));
	});
}

/**
 * The heavy folders of `main` (the main checkout) that `worktree` lacks, cloned into it (PJ5): at its root and in the
 * folders under it that git checked out (up to `CLONE_DEPTH`). Off APFS nothing is cloned; a clone that fails is
 * removed. Either way Setup does the work.
 */
export async function cloneHeavyFolders(main: string, worktree: string, o: { clone?: (src: string, dst: string) => Promise<void>; canClone?: (from: string, dir: string) => Promise<boolean> } = {}): Promise<string[]> {
	const pairs = heavyFolders(main, worktree);
	if (!pairs.length || !(await (o.canClone ?? canClone)(main, worktree))) return [];
	const clone = o.clone ?? cpClone;
	const cloned: string[] = [];
	for (const [src, dst] of pairs) {
		try {
			await clone(src, dst);
			cloned.push(relative(worktree, dst));
		} catch {
			rmSync(dst, { recursive: true, force: true });
		}
	}
	return cloned;
}

/** The heavy folders of `main` that `worktree` lacks, as [from, to]: at its root and in folders git checked out. */
export function heavyFolders(main: string, worktree: string): [string, string][] {
	const pairs: [string, string][] = [];
	const walk = (from: string, to: string, depth: number) => {
		let entries;
		try {
			entries = readdirSync(from, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			if (!e.isDirectory()) continue;
			const src = join(from, e.name);
			const dst = join(to, e.name);
			if ((HEAVY_FOLDERS as readonly string[]).includes(e.name)) {
				if (!existsSync(dst)) pairs.push([src, dst]);
			} else if (depth < CLONE_DEPTH && e.name !== ".git" && isFolder(dst)) walk(src, dst, depth + 1);
		}
	};
	walk(main, worktree, 1);
	return pairs;
}

/** Whether a worktree just made has anything to set up: a Setup script, or heavy folders to clone. */
export function needsSetup(repo: string, worktree: string, host: WorktreeHost): boolean {
	return Boolean(host.scripts(repo).setup) || heavyFolders(repo, worktree).length > 0;
}

function isFolder(path: string): boolean {
	try {
		return lstatSync(path).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Setup in a worktree just made: the clones, then the project's Setup when it has one and is trusted. Build calls it
 * with the session's background commands, after `git worktree add`.
 */
export async function runSetup(repo: string, worktree: string, host: WorktreeHost, run: ScriptRun = {}): Promise<SetupOutcome> {
	const cloned = await cloneHeavyFolders(repo, worktree).catch(() => []);
	const scripts = host.scripts(repo);
	if (!scripts.setup) return { ...NOTHING, cloned };
	if (!scripts.trusted) return { ...UNTRUSTED, cloned };
	const outcome = await runScript(scripts.setup, host.commandLine(scripts.setup, worktree, repo), worktree, { shell: host.shell, script: "setup", launch: host.launch?.(repo), timeoutMs: run.timeoutMs ?? SETUP_TIMEOUT_MS, ...(run.processes ? { processes: run.processes } : {}), ...(run.signal ? { signal: run.signal } : {}) });
	return { ...outcome, cloned };
}

/** The project's Archive in a worktree about to go (PJ1, PJ8), when it has one and is trusted; 2 minutes at most. */
export async function runArchive(repo: string, worktree: string, host: WorktreeHost, run: ScriptRun = {}): Promise<ScriptOutcome> {
	const scripts = host.scripts(repo);
	if (!scripts.archive || (!inWorkshop(worktree) && !existsSync(worktree))) return NOTHING;
	if (!scripts.trusted) return UNTRUSTED;
	return runScript(scripts.archive, host.commandLine(scripts.archive, worktree, repo), worktree, { shell: host.shell, script: "archive", launch: host.launch?.(repo), timeoutMs: run.timeoutMs ?? ARCHIVE_TIMEOUT_MS, ...(run.processes ? { processes: run.processes } : {}), ...(run.signal ? { signal: run.signal } : {}) });
}

/**
 * The entry point for a factory job (spec 56 SF8): a worktree at `path` on a new `branch` from `base` in `repo`, its
 * heavy folders cloned, and the project's Setup run in it. A failed Setup leaves the worktree in place; the outcome
 * says what happened.
 */
export async function setUpWorktree(params: { repo: string; branch: string; base: string; path: string }, host: WorktreeHost, run: ScriptRun = {}): Promise<SetupOutcome> {
	await oneAtATime(gitKey(params.repo), () => addWorktree(params.repo, params.path, params.branch, params.base));
	return runSetup(params.repo, params.path, host, run);
}

/**
 * A worktree whose folder went while its work wasn't finished (a cleanup, a restore from a backup) put back where it
 * was, on its `branch`, with Setup again: the conversation that worked there finds its folder, and nothing committed is
 * lost. `fetch` brings the branch from origin when the repository no longer has it. Nothing happens when it's there.
 */
export async function restoreWorktree(params: { repo: string; branch: string; path: string; fetch?: () => Promise<unknown> }, host: WorktreeHost, run: ScriptRun = {}): Promise<SetupOutcome | undefined> {
	if (inWorkshop(params.path) ? await git(params.path, ["rev-parse", "--git-dir"]).then(() => true, () => false) : existsSync(params.path)) return undefined;
	validBranch(params.branch);
	await oneAtATime(gitKey(params.repo), async () => {
		await git(params.repo, ["worktree", "prune"]);
		const here = await git(params.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${params.branch}`]).then(() => true, () => false);
		if (!here) {
			if (!params.fetch) throw new EngineError("NOT_FOUND", `Its branch ${params.branch} isn't in the repository any more.`);
			await params.fetch();
		}
		if (!inWorkshop(params.path)) mkdirSync(dirname(params.path), { recursive: true });
		await git(params.repo, ["worktree", "add", "-q", "--", params.path, params.branch]);
	});
	return runSetup(params.repo, params.path, host, run);
}

/**
 * The other end (spec 56 SF22): the project's Archive, then the worktree and its branch go (`force`: even with
 * unmerged or uncommitted work). Archive failing doesn't keep the worktree.
 */
export async function tearDownWorktree(params: { repo: string; branch: string; path: string; force?: boolean }, host: WorktreeHost, run: ScriptRun = {}): Promise<ScriptOutcome> {
	const archive = await runArchive(params.repo, params.path, host, run);
	await oneAtATime(gitKey(params.repo), () => removeWorktree(params.repo, params.path, params.branch, params.force ?? false));
	return archive;
}

/** Merge into base (BP5) with Archive between the merge and the removal: a merge with conflicts archives nothing. */
export async function mergeAndTearDown(params: { repo: string; branch: string; base: string; path: string }, host: WorktreeHost, run: ScriptRun = {}): Promise<ScriptOutcome> {
	let archive = NOTHING;
	await mergeWorktree(params.repo, params.path, params.branch, params.base, async () => {
		archive = await runArchive(params.repo, params.path, host, run);
	});
	return archive;
}

/** The one line the agent is told when Setup didn't go well (PJ7), or nothing. */
export function setupNote(outcome: SetupOutcome, command?: string): string | undefined {
	if (outcome.skipped === "none" || outcome.ok) return undefined;
	if (outcome.skipped === "untrusted") return "[Setup] The project's Setup script didn't run: the project isn't trusted yet.";
	const what = command ? `\`${command}\`` : "Setup";
	const lines = outcome.lastLines.split("\n").slice(-6).join(" ⏎ ").slice(-600);
	const how = outcome.timedOut ? `was stopped after ${Math.round(outcome.ms / 60_000)} minutes` : `exited ${outcome.exit ?? "on a signal"}`;
	return `[Setup] Setup failed: ${what} ${how}${lines ? `; its last lines: ${lines}` : ""}`;
}
