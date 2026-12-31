/**
 * Git for Build (docs/spec/05-build §8, G1–G3, BP5): status, branches, commit, push/pull/fetch and worktrees,
 * run with the user's own git and settings (unlike checkpoints). Never prompts: credentials come from the
 * user's helpers (Keychain, gh), and a missing one is reported as an error.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { gitMissing, sandboxArgv, sandboxProfile, sandboxUnavailable } from "@piopio/pi-extensions";
import { EngineError } from "./models.js";
import type { WorkshopProjects } from "./workshop/projects.js";

export type GitFile = {
	path: string;
	/** For display: what happened to the file, staged or not. */
	status: "added" | "modified" | "deleted" | "renamed" | "conflicted" | "untracked";
	staged: boolean;
	/** Renames: the old path. */
	from?: string;
	/** Lines added and removed against HEAD (untracked: the file's lines); absent for binary files. */
	added?: number;
	removed?: number;
};
export type GitStatus = { repo: boolean; branch?: string; detached?: boolean; upstream?: string; ahead: number; behind: number; files: GitFile[] };
export type GitBranch = { name: string; upstream?: string; lastCommitAt?: string; current: boolean };
export type GitCommit = { hash: string; subject: string; at: string; files?: { path: string; added: number; removed: number }[] };

/**
 * What every git call of the engine's sets, so reading a repository never runs a program its `.git/config` names:
 * a confined command may write that file (installs do: husky), and the engine's calls run outside the sandbox, often
 * with nobody asking (a status for the sidebar). `core.fsmonitor` runs a command on status, diff and add (off here);
 * `diff.external` and textconv drivers on diff, log and show (`--no-ext-diff --no-textconv` there: an empty
 * `diff.external` would make git try to run ""). Hooks still run on the user's own commits and pushes, as in their
 * terminal. Clean/smudge filters, which status can run too, can't be turned off without breaking real ones (Git LFS,
 * git-crypt): reads run inside the project's sandbox instead (`CONFINED_READS`), where a planted one stays confined.
 */
export const SAFE_GIT_CONFIG = ["-c", "core.fsmonitor=false"] as const;

/** `args` with the options that keep diff and log from running programs, for the commands that take them. */
export function safeGitArgs(args: readonly string[]): string[] {
	const [command, ...rest] = args;
	const diffLike = command === "diff" || command === "log" || command === "show";
	return [...SAFE_GIT_CONFIG, ...(command ? [command] : []), ...(diffLike ? ["--no-ext-diff", "--no-textconv"] : []), ...rest];
}

/**
 * git commands that only look at the repository. The engine runs them on its own (the sidebar's status, a diff for a
 * commit message), so they run inside the project's sandbox profile (packages/extensions sandbox.ts): whatever a
 * repository's config makes them run (a clean filter on status) runs confined. Commands that change the repository
 * or reach the network (commit, push, fetch) are the user's, and run as in their terminal.
 */
const CONFINED_READS = new Set(["status", "diff", "log", "show", "ls-files", "blame", "rev-parse", "rev-list", "merge-base", "for-each-ref", "branch", "describe", "cat-file", "symbolic-ref", "shortlog", "ls-tree"]);

/** The program and arguments for `git args` in `cwd`: a read inside the sandbox where there is one. */
export function gitCommand(cwd: string, args: readonly string[]): { command: string; args: string[] } {
	const full = safeGitArgs(args);
	const read = CONFINED_READS.has(args[0] ?? "") && !(args[0] === "branch" && args.some((a) => !a.startsWith("-") || /^-(d|D|m|M|c|C|f)$|^--(delete|move|copy|force|set-upstream|unset-upstream|edit-description)/.test(a)));
	if (!read || sandboxUnavailable()) return { command: "git", args: full };
	const [command, ...argv] = sandboxArgv(sandboxProfile(cwd), ["git", ...full]);
	return { command: command!, args: argv };
}

/** On a server, the projects whose files are in the workshop: their git runs there (docs/spec/56 SF38). */
let workshopProjects: WorkshopProjects | undefined;
export function gitThrough(projects: WorkshopProjects | undefined): void {
	workshopProjects = projects;
}

/** The workshop's projects, when `path` is in one of them. */
export const workshopOf = (path: string): WorkshopProjects | undefined => (workshopProjects?.projectAt(path) ? workshopProjects : undefined);

/** Whether `path` is in a project of the workshop: the engine has no such folder, and looks at nothing of it by itself. */
export const inWorkshop = (path: string): boolean => workshopProjects?.projectAt(path) !== undefined;

export async function git(cwd: string, args: string[], options: { stdin?: string; timeoutMs?: number; env?: Record<string, string>; /** An exit code that's an answer, not a failure (`merge-tree`'s 1: conflicts). */ allow?: number } = {}): Promise<string> {
	if (workshopProjects?.projectAt(cwd)) {
		// No sandbox of its own there: the workshop is what confines it, and it has nothing of the engine's.
		const r = await workshopProjects.git(cwd, safeGitArgs(args), { timeoutMs: options.timeoutMs ?? 60_000, ...(options.stdin ? { input: options.stdin } : {}), ...(options.env ? { env: options.env } : {}) });
		if (r.exit === 0 || (r.exit !== null && r.exit === options.allow)) return r.out.toString();
		throw new EngineError("INVALID", friendly(args[0] ?? "git", (r.err.toString() || r.out.toString()).trim(), r.exit));
	}
	const missing = gitMissing();
	if (missing) throw new EngineError("INVALID", missing);
	return new Promise((resolve, reject) => {
		const { command, args: argv } = gitCommand(cwd, args);
		const child = spawn(command, argv, {
			cwd,
			env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes", LC_ALL: "C", ...options.env },
		});
		let out = "";
		let err = "";
		const timer = setTimeout(() => child.kill("SIGTERM"), options.timeoutMs ?? 60_000);
		child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
		child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
		child.on("error", (e) => {
			clearTimeout(timer);
			// spawn says ENOENT for a folder that isn't there as for a program that isn't, and git was found above.
			reject(new EngineError("INVALID", !existsSync(cwd) ? `The folder ${cwd} isn't there any more.` : `git is not available: ${e.message}`));
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0 || (code !== null && code === options.allow)) resolve(out);
			else reject(new EngineError("INVALID", friendly(args[0] ?? "git", (err || out).trim(), code)));
		});
		// git can exit before reading its input; the write then fails with EPIPE, and an unhandled 'error' on the stream
		// crashed the engine. The exit code is what tells the story.
		child.stdin.on("error", () => {});
		child.stdin.end(options.stdin ?? "");
	});
}

/**
 * Branch, upstream, ahead/behind and changed files (porcelain v2). `repo: false` outside a repository. A branch with no
 * upstream yet is ahead by the commits no remote has, which Push would send; 0 when there's no remote to send them to.
 */
export async function status(cwd: string): Promise<GitStatus> {
	let out: string;
	try {
		out = await git(cwd, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]);
	} catch (error) {
		if (String((error as Error).message).includes("not a git repository")) return { repo: false, ahead: 0, behind: 0, files: [] };
		throw error;
	}
	const result: GitStatus = { repo: true, ahead: 0, behind: 0, files: [] };
	const records = out.split("\0");
	for (let i = 0; i < records.length; i++) {
		const r = records[i]!;
		if (r.startsWith("# branch.head ")) {
			const head = r.slice(14);
			if (head === "(detached)") result.detached = true;
			else result.branch = head;
		} else if (r.startsWith("# branch.upstream ")) result.upstream = r.slice(18);
		else if (r.startsWith("# branch.ab ")) {
			const [a, b] = r.slice(12).split(" ");
			result.ahead = Math.abs(Number(a));
			result.behind = Math.abs(Number(b));
		} else if (r.startsWith("1 ") || r.startsWith("2 ")) {
			const parts = r.split(" ");
			const xy = parts[1]!;
			const path = parts.slice(r.startsWith("1 ") ? 8 : 9).join(" ");
			const staged = xy[0] !== ".";
			const code = staged ? xy[0]! : xy[1]!;
			const file: GitFile = { path, status: code === "A" ? "added" : code === "D" ? "deleted" : code === "R" ? "renamed" : "modified", staged };
			if (r.startsWith("2 ")) file.from = records[++i]!;
			result.files.push(file);
		} else if (r.startsWith("u ")) result.files.push({ path: r.split(" ").slice(10).join(" "), status: "conflicted", staged: false });
		else if (r.startsWith("? ")) result.files.push({ path: r.slice(2), status: "untracked", staged: false });
	}
	result.files.sort((a, b) => a.path.localeCompare(b.path));
	if (result.branch && !result.upstream && (await git(cwd, ["remote"])).trim()) {
		// No commits yet: nothing to push.
		result.ahead = Number(await git(cwd, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).catch(() => 0));
	}
	await addLineCounts(cwd, result.files);
	return result;
}

/** +/− per uncommitted file (the Inspector's "Not saved yet"): numstat against HEAD; an untracked file counts its lines. */
async function addLineCounts(cwd: string, files: GitFile[]): Promise<void> {
	if (files.length === 0) return;
	let out = "";
	try {
		out = await git(cwd, ["diff", "--numstat", "--no-renames", "HEAD", "--"]);
	} catch {
		out = ""; // no commits yet: every file is untracked or newly added
	}
	const counts = parseNumstat(out);
	for (const file of files) {
		const c = counts.get(file.path);
		if (c) {
			if (c.added !== undefined) file.added = c.added;
			if (c.removed !== undefined) file.removed = c.removed;
		} else if (file.status === "untracked" || file.status === "added") {
			const lines = await textLines(join(cwd, file.path));
			if (lines !== undefined) {
				file.added = lines;
				file.removed = 0;
			}
		}
	}
}

/** "12\t3\tpath" lines; binary files ("-\t-") have no counts. */
export function parseNumstat(out: string): Map<string, { added?: number; removed?: number }> {
	const map = new Map<string, { added?: number; removed?: number }>();
	for (const line of out.split("\n")) {
		const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
		if (!m) continue;
		map.set(m[3]!, m[1] === "-" ? {} : { added: Number(m[1]), removed: Number(m[2]) });
	}
	return map;
}

/** A text file's line count (up to 2 MB), or undefined for binary or unreadable files. */
async function textLines(path: string): Promise<number | undefined> {
	try {
		const info = await stat(path);
		if (!info.isFile() || info.size > 2_000_000) return undefined;
		const data = await readFile(path);
		if (data.includes(0)) return undefined;
		const text = data.toString("utf8");
		return text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
	} catch {
		return undefined;
	}
}

/** Local branches, most recently committed first. */
export async function branches(cwd: string): Promise<GitBranch[]> {
	const out = await git(cwd, ["for-each-ref", "--sort=-committerdate", "--format=%(HEAD)%00%(refname:short)%00%(upstream:short)%00%(committerdate:iso-strict)", "refs/heads/"]);
	return out
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [head, name, upstream, date] = line.split("\0");
			return { name: name!, current: head === "*", ...(upstream ? { upstream } : {}), ...(date ? { lastCommitAt: date } : {}) };
		});
}

/** The current branch's commits, newest first, since a moment (a session's start). An empty repo has none. */
export async function log(cwd: string, since?: string, limit = 20): Promise<GitCommit[]> {
	const n = Math.max(1, Math.min(200, Math.floor(limit)));
	// "2026-11-04 22:55:50 +0000": a form git always reads (ISO with milliseconds or a far year may not be).
	const from = since && !Number.isNaN(Date.parse(since)) ? `${new Date(since).toISOString().replace("T", " ").slice(0, 19)} +0000` : undefined;
	let out: string;
	try {
		// Each commit starts with \x1e; its numstat lines follow (the Inspector's timeline shows them per commit).
		out = await git(cwd, ["log", `-n${n}`, "--no-renames", "--numstat", "--format=%x1e%H%x1f%s%x1f%cI", ...(from ? [`--since=${from}`] : [])]);
	} catch {
		return []; // no commits yet
	}
	return parseLog(out);
}

export function parseLog(out: string): GitCommit[] {
	return out
		.split("\x1e")
		.filter((chunk) => chunk.trim())
		.map((chunk) => {
			const [head, ...rest] = chunk.split("\n");
			const [hash, subject, at] = head!.split("\x1f");
			const files = [...parseNumstat(rest.join("\n"))].map(([path, c]) => ({ path, added: c.added ?? 0, removed: c.removed ?? 0 }));
			return { hash: hash!, subject: subject ?? "", at: at ?? "", files };
		});
}

/** Switches branch, or creates one (from `base`, default HEAD). Uncommitted changes come along, as with git. */
export async function checkout(cwd: string, branch: string, create = false, base?: string): Promise<void> {
	validBranch(branch);
	if (base !== undefined) validStart(base);
	await git(cwd, create ? ["switch", "-c", branch, "--", ...(base ? [base] : [])] : ["switch", "--", branch]);
}

/** Commits `paths` (or everything that changed), including new and deleted files. Returns the new commit. */
export async function commit(cwd: string, message: string, options: { paths?: string[]; amend?: boolean } = {}): Promise<string> {
	if (!message.trim() && !options.amend) throw new EngineError("INVALID", "Write a commit message first.");
	const amend = options.amend ? ["--amend"] : [];
	const text = message.trim() ? ["-m", message.trim()] : ["--no-edit"];
	if (options.paths?.length) {
		await git(cwd, ["add", "-A", "--", ...options.paths]);
		await git(cwd, ["commit", "-q", ...text, ...amend, "--only", "--", ...options.paths]);
	} else {
		await git(cwd, ["add", "-A"]);
		await git(cwd, ["commit", "-q", ...text, ...amend]);
	}
	return (await git(cwd, ["rev-parse", "HEAD"])).trim();
}

/**
 * What a commit message is written from: the diff of tracked files (staged or not) and the start of new
 * files. Read-only: the user's index is not touched.
 */
export async function diffForMessage(cwd: string, paths?: string[], maxChars = 24_000): Promise<string> {
	const s = await status(cwd);
	const chosen = paths?.length ? s.files.filter((f) => paths.includes(f.path)) : s.files;
	const tracked = chosen.filter((f) => f.status !== "untracked").map((f) => f.path);
	let out = "";
	if (tracked.length) {
		out += await git(cwd, ["diff", "HEAD", "--no-color", "-U2", "--", ...tracked]).catch(() => git(cwd, ["diff", "--cached", "--no-color", "-U2", "--", ...tracked]));
	}
	for (const f of chosen.filter((f) => f.status === "untracked").slice(0, 20)) {
		const head = await readHead(`${cwd}/${f.path}`, 60);
		out += `\nnew file: ${f.path}\n${head}\n`;
	}
	return out.length > maxChars ? `${out.slice(0, maxChars)}\n… (diff truncated)` : out;
}

/**
 * One file's uncommitted change against the last commit (staged or not), as the commit would take it: the commit
 * sheet's Review diff. A file Git doesn't track yet shows as all added lines. Read-only.
 */
export async function fileDiff(cwd: string, path: string): Promise<string> {
	if (!resolve(cwd, path).startsWith(resolve(cwd) + sep)) throw new EngineError("INVALID", "That file isn't in this folder.");
	const literal = { env: { GIT_LITERAL_PATHSPECS: "1" } };
	const tracked = await git(cwd, ["ls-files", "--error-unmatch", "--", path], literal).then(
		() => true,
		() => false,
	);
	if (tracked) {
		const args = ["--no-color", "--no-renames", "-U4", "--", path];
		// No commit yet: what's staged is all there is to compare with.
		return git(cwd, ["diff", "HEAD", ...args], literal).catch(() => git(cwd, ["diff", "--cached", ...args], literal));
	}
	let text: string;
	try {
		text = await readFile(join(cwd, path), "utf8");
	} catch {
		return "";
	}
	if (text.includes("\0")) return `Binary file ${path} is new`;
	const lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	return [`--- /dev/null`, `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join("\n") + "\n";
}

async function readHead(file: string, lines: number): Promise<string> {
	try {
		const { readFile } = await import("node:fs/promises");
		const text = await readFile(file, "utf8");
		if (text.includes("\0")) return "(binary)";
		return text.split("\n").slice(0, lines).map((l) => `+${l}`).join("\n");
	} catch {
		return "";
	}
}

/** Push, creating the upstream on the first push (G3). */
export async function push(cwd: string): Promise<string> {
	const s = await status(cwd);
	if (!s.branch) throw new EngineError("INVALID", "Check out a branch before pushing.");
	if (s.upstream) return git(cwd, ["push"], { timeoutMs: 120_000 });
	const remote = (await git(cwd, ["remote"])).split("\n").filter(Boolean);
	if (!remote.length) throw new EngineError("INVALID", "This repository has no remote to push to.");
	const target = remote.includes("origin") ? "origin" : remote[0]!;
	return git(cwd, ["push", "-u", "--", target, s.branch], { timeoutMs: 120_000 });
}

export const pull = (cwd: string) => git(cwd, ["pull", "--ff-only"], { timeoutMs: 120_000 });
export const fetchAll = (cwd: string) => git(cwd, ["fetch", "--all", "--prune"], { timeoutMs: 120_000 });

// ── Worktrees (BP5) ───────────────────────────────────────────────────────

/** The repository's worktrees (`git worktree list --porcelain`): each one's folder and its branch, none when detached. */
export async function listWorktrees(repo: string): Promise<{ path: string; branch?: string }[]> {
	const out = await git(repo, ["worktree", "list", "--porcelain"]);
	return out.split(/\n\s*\n/).flatMap((block) => {
		const path = /^worktree (.+)$/m.exec(block)?.[1];
		const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
		return path ? [{ path, ...(branch ? { branch } : {}) }] : [];
	});
}

/** A new worktree at `path` on a new branch from `base`. */
export async function addWorktree(repo: string, path: string, branch: string, base: string): Promise<void> {
	validBranch(branch);
	validStart(base);
	if (!inWorkshop(path)) mkdirSync(dirname(path), { recursive: true });
	await git(repo, ["worktree", "add", "-q", "-b", branch, "--", path, base]);
}

/**
 * Merges a worktree's branch into `base` in the main checkout, then removes the worktree and the branch.
 * The worktree must have no uncommitted changes, and the main checkout must be on `base`. `beforeRemove` runs between
 * the merge and the removal (the project's Archive script, docs/spec/52 PJ8).
 */
export async function mergeWorktree(repo: string, path: string, branch: string, base: string, beforeRemove?: () => Promise<void>): Promise<void> {
	validBranch(branch);
	const tree = await status(path);
	if (tree.files.length) throw new EngineError("CONFLICT", `Commit or discard the ${tree.files.length === 1 ? "change" : `${tree.files.length} changes`} in the worktree first.`);
	const main = await status(repo);
	if (main.branch !== base) throw new EngineError("CONFLICT", `The project is on ${main.branch ?? "a detached HEAD"}, not ${base}. Switch it to ${base} to merge.`);
	await git(repo, [...(await identity(repo)), "merge", "--no-edit", "--", branch]).catch(async (error) => {
		const conflicts = (await git(repo, ["diff", "--name-only", "--diff-filter=U"]).catch(() => "")).trim();
		await git(repo, ["merge", "--abort"]).catch(() => undefined);
		throw new EngineError("CONFLICT", `${conflicts ? "The merge has conflicts" : "Git couldn't merge"}; nothing was changed. ${String((error as Error).message).split("\n")[0]}`);
	});
	await beforeRemove?.();
	await removeWorktree(repo, path, branch, false);
}

/** The files that differ between where a worktree's branch left `base` and what's in it now, committed or not. */
export async function changedSince(cwd: string, base: string): Promise<string[]> {
	const from = (await git(cwd, ["merge-base", base, "HEAD"])).trim();
	const tracked = (await git(cwd, ["diff", "--name-only", "--no-renames", "-z", from, "--"])).split("\0");
	const fresh = (await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0");
	return [...new Set([...tracked, ...fresh].filter(Boolean))];
}

/** For the commits Piopio makes: yours, or Piopio's where git has no identity set (git won't guess one on Linux). */
export async function identity(cwd: string): Promise<string[]> {
	return (await git(cwd, ["config", "user.email"]).catch(() => "")).trim() ? [] : ["-c", "user.name=Piopio", "-c", "user.email=piopio@localhost"];
}

/** Commits what a worktree has uncommitted, if anything. */
export async function commitRest(cwd: string, message: string): Promise<void> {
	if (!(await git(cwd, ["status", "--porcelain"])).trim()) return;
	await git(cwd, ["add", "-A"]);
	await git(cwd, [...(await identity(cwd)), "commit", "-q", "--no-verify", "-m", message]);
}

/** Removes the worktree and its branch (`force`: even with unmerged or uncommitted work). */
export async function removeWorktree(repo: string, path: string, branch: string, force: boolean): Promise<void> {
	validBranch(branch);
	const there = inWorkshop(path);
	// Gone already there: git says so, and prune clears what's left of it.
	if (there) await git(repo, ["worktree", "remove", ...(force ? ["--force"] : []), "--", path]).catch((error: unknown) => git(repo, ["worktree", "prune"]).then(() => (force ? undefined : Promise.reject(error))));
	else if (existsSync(path)) await git(repo, ["worktree", "remove", ...(force ? ["--force"] : []), "--", path]);
	else await git(repo, ["worktree", "prune"]);
	if (!there) rmSync(path, { recursive: true, force: true });
	await git(repo, ["branch", force ? "-D" : "-d", "--", branch]).catch(() => undefined);
}

/** Words that say nothing about the work, in the languages people write to Piopio most. */
const FILLER = new Set([
	..."the a an to and of for in on with please".split(" "),
	..."el la los las un una unos unas de del al y o con para por en que se me mi favor".split(" "),
]);

/** `piopio/<slug>` from a prompt: lowercase words, at most 5; numbered when `taken` has it ("piopio/add-map-2"). */
export function branchName(prompt: string, taken: readonly string[] = []): string {
	const words = prompt
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9\s-]/g, " ")
		.split(/\s+/)
		.filter((w) => w && !FILLER.has(w))
		.slice(0, 5);
	const name = `piopio/${words.join("-") || "session"}`;
	// Git keeps branches as files, and a Mac's disk takes "Map" and "map" for the same one.
	const used = new Set(taken.map((b) => b.toLowerCase()));
	let free = name;
	for (let n = 2; used.has(free); n++) free = `${name}-${n}`;
	return free;
}

/**
 * A branch name git takes, and never one git would read as an option (a leading "-"). Every branch name that reaches
 * git from a conversation, a client or GitHub is checked here, and the call puts "--" (or "--end-of-options") before
 * it as well.
 */
export function validBranch(name: string): void {
	if (!name || /\s|\.\.|[~^:?*[\\]|^-|\/$|\.lock$|@\{|[\x00-\x1f\x7f]/.test(name)) throw new EngineError("INVALID", `“${name}” isn't a valid branch name.`);
}

/** A branch or commit to start from: anything git reads as a revision, never as an option. */
function validStart(rev: string): void {
	if (!rev.trim() || rev.startsWith("-") || /[\s\x00-\x1f\x7f]/.test(rev)) throw new EngineError("INVALID", `“${rev}” isn't a branch or commit to start from.`);
}

/** Git's error, minus noise, with hints for the common cases. */
function friendly(command: string, message: string, code: number | null): string {
	if (/could not read Username|Authentication failed|Permission denied \(publickey\)|terminal prompts disabled/i.test(message)) {
		return `git ${command}: the remote needs credentials. Sign in with \`gh auth login\` or set up SSH keys, then try again.`;
	}
	if (/no upstream|has no upstream/i.test(message)) return `git ${command}: this branch has no upstream yet. Push it first.`;
	if (/Not possible to fast-forward|diverging branches/i.test(message)) return `git ${command}: your branch and the remote have diverged. Pull with a merge or rebase in a terminal.`;
	const first = message.split("\n").filter((l) => l && !l.startsWith("hint:")).slice(0, 3).join(" ");
	return `git ${command}: ${first || `exit ${code}`}`;
}

const MESSAGE_SYSTEM = `You write git commit messages. Reply with the message only: no quotes, no code fences, no preamble.
First line: an imperative summary of at most 72 characters (e.g. "Add reconnect with resume to the WebSocket transport").
If the change needs it, add a blank line and up to four short lines explaining what and why. Match the style of the repository's recent subjects.`;

/** A commit message for `paths`, from the diff, by the utility model. Without a model, a plain summary. */
export async function commitMessage(cwd: string, paths: string[] | undefined, utility: (system: string, prompt: string) => Promise<string | undefined>): Promise<string> {
	const diff = await diffForMessage(cwd, paths);
	if (!diff.trim()) throw new EngineError("INVALID", "Nothing to commit.");
	const recent = await git(cwd, ["log", "-8", "--format=%s"]).catch(() => "");
	const written = await utility(MESSAGE_SYSTEM, `${recent.trim() ? `Recent commit subjects:\n${recent.trim()}\n\n` : ""}Diff:\n${diff}`);
	if (written) return written.replace(/^```\w*\n?|```$/g, "").replace(/^["']|["']$/g, "").trim();
	const files = (await status(cwd)).files.filter((f) => !paths?.length || paths.includes(f.path)).map((f) => f.path);
	return files.length <= 3 ? `Update ${files.join(", ")}` : `Update ${files.length} files`;
}
