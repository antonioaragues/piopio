/**
 * The git side of a task another agent builds (docs/spec/60 HW6, HW7): where its worktree starts, what it changed, and
 * bringing that into the folder of the conversation that asked. Built with plumbing, so your branch, your index and
 * what you haven't committed are only touched when a merge is sure to work.
 *
 * The agent can write anything in its worktree, so nothing there may choose what the engine's git runs: hooks are off
 * (a repository's `core.hooksPath` can point at files in the worktree), and its git folder is the one noted when the
 * worktree was made, whatever its `.git` file says now.
 */
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { git as plainGit, status, workshopOf } from "./git.js";
import { EngineError } from "./models.js";
import { quote } from "./workshop/tools.js";

/** For every call here, not only commits: `git add` runs a hook too (post-index-change). In the environment, so a read still runs confined. */
const NO_HOOKS = { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null", GIT_CONFIG_KEY_1: "commit.gpgSign", GIT_CONFIG_VALUE_1: "false" };
const git: typeof plainGit = (cwd, args, o = {}) => plainGit(cwd, args, { ...o, env: { ...NO_HOOKS, ...o.env } });
const SLOW = { timeoutMs: 120_000 };

/** A task's work: the commit it started at, and its worktree's own git folder. */
export type TaskWork = { start: string; gitDir: string };

/** What came into the folder: as one commit, or in the files, uncommitted, where you had changes of your own. */
export type Landed = { as: "commit" | "uncommitted" | "nothing"; files: string[] };

const top = async (cwd: string) => (await git(cwd, ["rev-parse", "--show-toplevel"])).replace(/\n$/, "");
const head = async (cwd: string) => (await git(cwd, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]).catch(() => "")).trim() || undefined;
const treeOf = async (cwd: string, commit: string) => (await git(cwd, ["rev-parse", `${commit}^{tree}`])).trim();

/** You, or Piopio where git has no identity set (git won't guess one on Linux). */
async function identity(cwd: string): Promise<string[]> {
	return (await git(cwd, ["config", "user.email"]).catch(() => "")).trim() ? [] : ["-c", "user.name=Piopio", "-c", "user.email=piopio@localhost"];
}

const commitTree = async (cwd: string, tree: string, parent: string | undefined, message: string) => (await git(cwd, [...(await identity(cwd)), "commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message])).trim();

/** Runs `work` with a copy of the folder's index that holds every file as it is now; its tree. Your index isn't touched. */
async function withFilesAsTheyAre<T>(root: string, work: (tree: string, env: Record<string, string>) => Promise<T>): Promise<T> {
	const there = workshopOf(root);
	if (there) {
		// Beside the index itself: git there can't reach a folder of the engine's.
		const index = resolve(root, (await git(root, ["rev-parse", "--git-path", "index"])).trim());
		const env = { GIT_INDEX_FILE: `${index}-piopio-${randomBytes(6).toString("hex")}` };
		const run = (script: string) => there.workshop.run(there.projectAt(root)!, script, { cwd: root });
		try {
			await run(`[ ! -f ${quote(index)} ] || cp -- ${quote(index)} ${quote(env.GIT_INDEX_FILE)}`);
			await git(root, ["add", "-A"], { env, ...SLOW });
			return await work((await git(root, ["write-tree"], { env })).trim(), env);
		} finally {
			await run(`rm -f -- ${quote(env.GIT_INDEX_FILE)} ${quote(`${env.GIT_INDEX_FILE}.lock`)}`).catch(() => undefined);
		}
	}
	const dir = mkdtempSync(join(tmpdir(), "piopio-index-"));
	try {
		const env = { GIT_INDEX_FILE: join(dir, "index") };
		const index = resolve(root, (await git(root, ["rev-parse", "--git-path", "index"])).trim());
		if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE);
		await git(root, ["add", "-A"], { env, ...SLOW });
		return await work((await git(root, ["write-tree"], { env })).trim(), env);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** The folder as it is, uncommitted and new files included, as a commit on no branch; its HEAD when nothing changed. */
export async function workInProgress(cwd: string): Promise<string> {
	const root = await top(cwd);
	if ((await status(root)).files.some((f) => f.status === "conflicted")) throw new EngineError("CONFLICT", "This folder has a merge with conflicts: resolve them first.");
	const at = await head(root);
	return withFilesAsTheyAre(root, async (tree) => (at && (await treeOf(root, at)) === tree ? at : commitTree(root, tree, at, "Work in progress, where a task starts")));
}

/** Notes a new worktree's git folder, before any agent can write there. */
export async function gitDirOf(worktree: string): Promise<string> {
	return (await git(worktree, ["rev-parse", "--absolute-git-dir"])).replace(/\n$/, "");
}

const inWorktree = (path: string, work: Pick<TaskWork, "gitDir">) => ({ env: { GIT_DIR: work.gitDir, GIT_WORK_TREE: path }, ...SLOW });

/** Puts back the worktree's link to its git folder if the agent changed it, so git can also remove the worktree. */
export async function restoreGitLink(path: string, work: Pick<TaskWork, "gitDir">): Promise<void> {
	const link = join(path, ".git");
	const there = workshopOf(path);
	if (there) {
		const r = await there.workshop.run(there.projectAt(path)!, `cd -- ${quote(path)} 2>/dev/null || exit 0; rm -rf .git && cat > .git`, { input: `gitdir: ${work.gitDir}\n` });
		if (r.exit !== 0) throw new EngineError("INVALID", `The task's worktree couldn't be read in the workshop: ${r.err.toString().trim()}`);
		return;
	}
	if (!existsSync(path)) return;
	if (lstatSync(link, { throwIfNoEntry: false })) rmSync(link, { recursive: true, force: true });
	writeFileSync(link, `gitdir: ${work.gitDir}\n`);
}

/**
 * Commits what a coordinator's thread left in its worktree, on its branch, when its turn ends, so it never asks to
 * commit (docs/spec/61 §5.6). As a task's work: no hooks, and through the worktree's git folder as the project's own
 * repository has it, not as the worktree's `.git` file (which the thread can write) says. Whether it committed anything.
 */
export async function commitThreadWork(path: string, repo: string, message: string): Promise<boolean> {
	const common = (await git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).replace(/\n$/, "");
	// git names a worktree's folder after its own, which is the conversation's id.
	const work = { gitDir: join(common, "worktrees", basename(path)) };
	if (!workshopOf(path)) {
		const link = existsSync(join(work.gitDir, "gitdir")) ? readFileSync(join(work.gitDir, "gitdir"), "utf8").trim() : "";
		if (!link || !existsSync(dirname(link)) || realpathSync(dirname(link)) !== realpathSync(path)) throw new EngineError("INVALID", `${path} isn't a worktree of ${repo}.`);
	}
	await restoreGitLink(path, work);
	const o = inWorktree(path, work);
	await git(path, ["add", "-A"], o);
	if (!(await git(path, ["diff", "--cached", "--name-only", "-z"], o))) return false;
	await git(path, [...(await identity(path)), "commit", "-q", "--no-verify", "-m", message], o);
	return true;
}

/** Commits what the agent left in its worktree, on its branch, and says where it stands and which files it changed. */
export async function commitTaskWork(path: string, work: TaskWork, message: string): Promise<{ tip: string; files: string[] }> {
	await restoreGitLink(path, work);
	const o = inWorktree(path, work);
	await git(path, ["add", "-A"], o);
	if (await git(path, ["diff", "--cached", "--name-only", "-z"], o)) await git(path, [...(await identity(path)), "commit", "-q", "--no-verify", "-m", message], o);
	const tip = (await git(path, ["rev-parse", "HEAD"], o)).trim();
	return { tip, files: await changed(path, work.start, tip, o) };
}

async function changed(cwd: string, from: string, to: string, o: Parameters<typeof git>[2] = {}): Promise<string[]> {
	return (await git(cwd, ["diff", "--name-only", "--no-renames", "-z", from, to], o)).split("\0").filter(Boolean);
}

/** `ours` and `theirs` (trees) merged as if both started at `start`, or the files that conflict. Touches no folder. */
async function merged(root: string, start: string, ours: string, theirs: string): Promise<{ tree: string; conflicts: string[] }> {
	const [a, b] = [await commitTree(root, ours, start, "ours"), await commitTree(root, theirs, start, "theirs")];
	const [tree = "", ...conflicts] = (await git(root, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", a, b], { allow: 1, ...SLOW })).split("\0").filter(Boolean);
	return { tree, conflicts: [...new Set(conflicts)] };
}

/**
 * Brings the task's changes into `cwd`, and only those: what you hadn't committed when it started isn't in them. As one
 * commit on the current branch; or, when it changed files where you have uncommitted changes, merged into the files and
 * left uncommitted, so your unfinished work is never committed for you. With a conflict nothing changes.
 */
export async function landTaskWork(cwd: string, work: TaskWork, tip: string, message: string): Promise<Landed> {
	const root = await top(cwd);
	const files = await changed(root, work.start, tip);
	if (!files.length) return { as: "nothing", files };
	const theirs = await treeOf(root, tip);
	const now = (await status(root)).files;
	if (now.some((f) => f.status === "conflicted")) throw new EngineError("CONFLICT", "This folder has a merge with conflicts: resolve them first.");
	const yours = new Set(now.flatMap((f) => [f.path, ...(f.from ? [f.from] : [])]));
	const at = await head(root);
	const refuse = (conflicts: string[]) => new EngineError("CONFLICT", `It conflicts with what's in this folder now, in ${conflicts.slice(0, 10).join(", ")}${conflicts.length > 10 ? ` and ${conflicts.length - 10} more` : ""}. Nothing was changed.`);
	if (at && !files.some((f) => yours.has(f))) {
		const before = await treeOf(root, at);
		const { tree, conflicts } = await merged(root, work.start, before, theirs);
		if (conflicts.length) throw refuse(conflicts);
		if (tree === before) return { as: "nothing", files: [] };
		const commit = await commitTree(root, tree, at, message);
		// A fast-forward: it refuses, changing nothing, if a file it would write changed in the meantime.
		await git(root, ["merge", "-q", "--ff-only", commit], SLOW);
		return { as: "commit", files: await changed(root, at, commit) };
	}
	return withFilesAsTheyAre(root, async (ours, env) => {
		const { tree, conflicts } = await merged(root, work.start, ours, theirs);
		if (conflicts.length) throw refuse(conflicts);
		if (tree === ours) return { as: "nothing" as const, files: [] };
		// From the files as they are to the merged ones, as a checkout does it: all of them, or none.
		await git(root, ["read-tree", "-m", "-u", ours, tree], { env, ...SLOW });
		return { as: "uncommitted" as const, files: await changed(root, ours, tree) };
	});
}
