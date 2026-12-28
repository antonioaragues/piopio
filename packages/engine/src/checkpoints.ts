/**
 * Checkpoints (docs/spec/05-build §7): snapshots of a working tree in a shadow git repository,
 * `<home>/checkpoints/<hash of the folder>.git`, so the user's own repository is never touched.
 * Untracked files are included; .gitignore applies, plus a few heavy folders and a per-file size cap.
 *
 * A project of a server's workshop (docs/spec/56 SF38) has its shadow repository there too, beside its own, and every
 * step runs there as the project's user: its commands could change it, which reaches nothing but their own files.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { gitMissing } from "@piopio/pi-extensions";
import { git as userGit, workshopOf } from "./git.js";
import { EngineError } from "./models.js";
import type { WorkshopProjects } from "./workshop/projects.js";
import { quote } from "./workshop/tools.js";

export type FileChange = { path: string; status: "added" | "modified" | "deleted"; added: number; removed: number; binary?: boolean };
/** pi session entry type for checkpoints (kept in the session file, not sent to the model). */
export const CHECKPOINT_ENTRY = "piopio.checkpoint";
export type Checkpoint = { id: string; files: number };

/** Never snapshotted, even without a .gitignore. */
const DEFAULT_EXCLUDES = ["node_modules/", ".build/", "DerivedData/", ".venv/", "venv/", "__pycache__/", ".next/", ".turbo/", ".DS_Store", "*.xcuserstate"];
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Retention (CK3): the newest 50 per folder, plus anything from the last 14 days. */
const KEEP_COUNT = 50;
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;

export class CheckpointStore {
	private queues = new Map<string, Promise<unknown>>();
	private snapshots = 0;

	constructor(
		private readonly root: string,
		private readonly keep: { count: number; ms: number } = { count: KEEP_COUNT, ms: KEEP_MS },
	) {}

	/** Records the folder as it is now. `files`: how many differ from the previous checkpoint. */
	snapshot(cwd: string, message: string): Promise<Checkpoint> {
		return this.serial(cwd, async () => {
			const git = await this.repo(cwd);
			await this.excludeLargeFiles(git, cwd);
			await git(["add", "-A", "."]);
			const tree = (await git(["write-tree"])).trim();
			const parent = (await git(["rev-parse", "-q", "--verify", "refs/piopio/latest"]).catch(() => "")).trim();
			// No parent: each checkpoint stands alone. Chained to the one before, every old checkpoint stayed reachable from
			// refs/piopio/latest, so dropping its own ref in prune() freed nothing and the shadow repo only ever grew.
			const commit = (await git(["commit-tree", tree, "-m", message])).trim();
			await git(["update-ref", "refs/piopio/latest", commit]);
			await git(["update-ref", `refs/piopio/cp/${Date.now()}-${commit.slice(0, 12)}`, commit]);
			const files = parent ? (await git(["diff", "--no-renames", "--name-only", "-z", parent, commit])).split("\0").filter(Boolean).length : 0;
			if (++this.snapshots % 20 === 0) void this.prune(cwd).catch(() => undefined);
			return { id: commit, files };
		});
	}

	/** What differs between a checkpoint and the folder now. */
	changes(cwd: string, base: string): Promise<FileChange[]> {
		return this.serial(cwd, async () => {
			const git = await this.repo(cwd);
			await this.verify(git, base);
			await git(["add", "-A", "."]);
			return parseChanges(await git(["diff", "--cached", "--no-renames", "--name-status", "-z", base]), await git(["diff", "--cached", "--no-renames", "--numstat", "-z", base]));
		});
	}

	/**
	 * Of `paths` (relative to the folder), those that at checkpoint `base` already differed from the folder's last commit:
	 * files you had edited and not committed when the session began, so committing one now commits your edits with the
	 * agent's. Blob ids compare content across the two repositories; a repository whose filters (LFS, line endings) store
	 * a file differently counts it as differing, which errs toward asking. [] outside a git repository.
	 */
	async uncommittedAt(cwd: string, base: string, paths: string[]): Promise<string[]> {
		if (paths.length === 0) return [];
		const inRepo = await userGit(cwd, ["rev-parse", "--is-inside-work-tree"]).then(
			(out) => out.trim() === "true",
			() => false,
		);
		if (!inRepo) return [];
		const literal = { env: { GIT_LITERAL_PATHSPECS: "1" } };
		// No commit yet: nothing was committed, so every file that existed differed.
		const hasHead = await userGit(cwd, ["rev-parse", "-q", "--verify", "HEAD"]).then(
			() => true,
			() => false,
		);
		const committed = hasHead ? await blobs(paths, (chunk) => userGit(cwd, ["ls-tree", "-r", "-z", "HEAD", "--", ...chunk], literal)) : new Map<string, string>();
		const before = await this.serial(cwd, async () => {
			const git = await this.repo(cwd);
			await this.verify(git, base);
			return blobs(paths, (chunk) => git(["--literal-pathspecs", "ls-tree", "-r", "-z", base, "--", ...chunk]));
		});
		return paths.filter((path) => before.get(path) !== committed.get(path));
	}

	/** Unified diff of one file between a checkpoint and now. */
	diff(cwd: string, base: string, path: string): Promise<string> {
		return this.serial(cwd, async () => {
			const git = await this.repo(cwd);
			await this.verify(git, base);
			await git(["add", "-A", "--", path]).catch(() => undefined);
			return git(["diff", "--cached", "--no-renames", "--no-color", "-U4", base, "--", path]);
		});
	}

	/** Puts files back as they were at `target` (all of them, or `paths`). Returns what was changed. */
	restore(cwd: string, target: string, paths?: string[]): Promise<FileChange[]> {
		return this.serial(cwd, async () => {
			const git = await this.repo(cwd);
			await this.verify(git, target);
			await git(["add", "-A", "."]);
			let changes = parseChanges(await git(["diff", "--cached", "--no-renames", "--name-status", "-z", target]), await git(["diff", "--cached", "--no-renames", "--numstat", "-z", target]));
			if (paths) changes = changes.filter((c) => paths.includes(c.path));
			const added = changes.filter((c) => c.status === "added").map((c) => c.path);
			const there = workshopOf(cwd);
			if (there && added.length) await inside(there, cwd, "xargs -0 rm -f --", added.map((path) => `./${path}\0`).join(""));
			else for (const path of added) unlinkSync(join(cwd, path));
			const back = changes.filter((c) => c.status !== "added").map((c) => c.path);
			if (back.length) await git(["checkout", target, "--pathspec-from-file=-", "--pathspec-file-nul"], back.join("\0"));
			await git(["add", "-A", "."]);
			return changes;
		});
	}

	/**
	 * Deletes a folder's checkpoints (its shadow repository): the folder was a worktree that's gone, or a project the user
	 * removed. Its history of the folder's files shouldn't outlive it.
	 */
	forget(cwd: string): Promise<void> {
		return this.serial(cwd, async () => {
			const there = workshopOf(cwd);
			// The folder may be gone by now: from the project's repository, which is there.
			if (there) await inside(there, there.folder(there.projectAt(cwd)!), `rm -rf -- ${quote(this.gitDir(cwd, there))}`);
			else rmSync(this.gitDir(cwd), { recursive: true, force: true });
		});
	}

	/** Drops checkpoints beyond the retention window, then lets git collect them. */
	async prune(cwd: string): Promise<number> {
		return this.serial(cwd, async () => {
			const git = await this.repo(cwd);
			const refs = (await git(["for-each-ref", "--format=%(refname)", "refs/piopio/cp/"])).split("\n").filter(Boolean).sort().reverse();
			const now = Date.now();
			const old = refs.slice(this.keep.count).filter((ref) => now - Number(ref.split("/").at(-1)!.split("-")[0]) > this.keep.ms);
			for (const ref of old) await git(["update-ref", "-d", ref]);
			// Collected now, not after git's two-week grace: these are unreachable on purpose, and this queue is the only writer.
			if (old.length) await git(["-c", "gc.pruneExpire=now", "gc", "--quiet"]).catch(() => undefined);
			return old.length;
		});
	}

	private async verify(git: Git, sha: string): Promise<void> {
		if (!/^[0-9a-f]{7,64}$/.test(sha)) throw new EngineError("INVALID", "Not a checkpoint id.");
		await git(["cat-file", "-e", `${sha}^{commit}`]).catch(() => {
			throw new EngineError("NOT_FOUND", "That checkpoint is gone (older than the retention window).");
		});
	}

	private gitDir(cwd: string, there?: WorkshopProjects): string {
		return join(there ? there.beside(cwd, "checkpoints") : this.root, `${createHash("sha256").update(cwd).digest("hex").slice(0, 16)}.git`);
	}

	private async repo(cwd: string): Promise<Git> {
		const there = workshopOf(cwd);
		if (there) {
			const gitDir = this.gitDir(cwd, there);
			const git: Git = async (args, stdin) => {
				const r = await there.git(cwd, [...SHADOW_CONFIG, ...args], { env: { ...SHADOW_ENV, GIT_DIR: gitDir, GIT_WORK_TREE: cwd }, input: stdin ?? "", timeoutMs: 10 * 60_000 });
				if (r.exit !== 0) throw new Error(`git ${args[0]}: ${r.err.toString().trim() || `exit ${r.exit}`}`);
				return r.out.toString();
			};
			const d = quote(gitDir);
			await inside(there, cwd, `[ -f ${d}/HEAD ] || { mkdir -p ${d} && GIT_DIR=${d} git init -q && mkdir -p ${d}/info && cat >> ${d}/info/exclude; }`, `${DEFAULT_EXCLUDES.join("\n")}\n`);
			return git;
		}
		if (!existsSync(cwd)) throw new EngineError("NOT_FOUND", `No such folder: ${cwd}`);
		const gitDir = this.gitDir(cwd);
		const git = gitRunner(gitDir, cwd);
		if (!existsSync(join(gitDir, "HEAD"))) {
			mkdirSync(gitDir, { recursive: true });
			await git(["init", "-q"]);
			mkdirSync(join(gitDir, "info"), { recursive: true });
			appendFileSync(join(gitDir, "info", "exclude"), `${DEFAULT_EXCLUDES.join("\n")}\n`);
			appendFileSync(join(gitDir, "piopio-folder"), `${cwd}\n`);
		}
		return git;
	}

	/** New or changed files over the cap stay out of checkpoints. */
	private async excludeLargeFiles(git: Git, cwd: string): Promise<void> {
		const candidates = (await git(["ls-files", "-z", "--others", "--modified", "--exclude-standard"])).split("\0").filter(Boolean);
		const there = workshopOf(cwd);
		if (there) {
			if (candidates.length) await inside(there, cwd, `xargs -0 sh -c 'find "$@" -maxdepth 0 -type f -size +${MAX_FILE_BYTES}c -print' sh | sed -e 's/^\\.//' -e 's/[][*?\\\\]/\\\\&/g' >> ${quote(join(this.gitDir(cwd, there), "info", "exclude"))}`, candidates.map((path) => `./${path}\0`).join(""));
			return;
		}
		const large = candidates.filter((path) => {
			try {
				return statSync(join(cwd, path)).size > MAX_FILE_BYTES;
			} catch {
				return false;
			}
		});
		if (large.length) appendFileSync(join(await this.gitDirOf(git), "info", "exclude"), `${large.map((p) => `/${p.replace(/[[\]*?\\]/g, "\\$&")}`).join("\n")}\n`);
	}

	private async gitDirOf(git: Git): Promise<string> {
		return (await git(["rev-parse", "--absolute-git-dir"])).trim();
	}

	/** One git operation at a time per folder: they share the shadow index. */
	private serial<T>(cwd: string, task: () => Promise<T>): Promise<T> {
		const previous = this.queues.get(cwd) ?? Promise.resolve();
		const next = previous.catch(() => undefined).then(task);
		this.queues.set(cwd, next);
		return next;
	}
}

type Git = (args: string[], stdin?: string) => Promise<string>;

/** A step that isn't git's, in the workshop. */
async function inside(there: WorkshopProjects, cwd: string, script: string, input = ""): Promise<void> {
	const r = await there.workshop.run(there.projectAt(cwd)!, script, { cwd, input });
	if (r.exit !== 0) throw new EngineError("INVALID", `The checkpoint couldn't be made in the workshop: ${r.err.toString().trim() || `exit ${r.exit}`}`);
}

const SHADOW_ENV = {
	GIT_AUTHOR_NAME: "Piopio",
	GIT_AUTHOR_EMAIL: "checkpoints@piopio.app",
	GIT_COMMITTER_NAME: "Piopio",
	GIT_COMMITTER_EMAIL: "checkpoints@piopio.app",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_TERMINAL_PROMPT: "0",
};
const SHADOW_CONFIG = ["-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-c", "commit.gpgSign=false", "-c", "gc.auto=256"];

/** git with the shadow repository, isolated from the user's git settings and hooks. */
function gitRunner(gitDir: string, workTree: string): Git {
	const env: NodeJS.ProcessEnv = {
		PATH: process.env.PATH ?? "/usr/bin:/bin",
		HOME: process.env.HOME,
		GIT_DIR: gitDir,
		GIT_WORK_TREE: workTree,
		...SHADOW_ENV,
	};
	return (args, stdin) =>
		new Promise((resolve, reject) => {
			const missing = gitMissing();
			if (missing) return reject(new Error(missing));
			const child = spawn("git", [...SHADOW_CONFIG, ...args], { cwd: workTree, env });
			let out = "";
			let err = "";
			child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
			child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
			child.on("error", reject);
			child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${err.trim() || `exit ${code}`}`))));
			// git can exit before reading its input (`git hash-object` on a bad path); the write then fails with EPIPE.
			// The exit code is what matters, and an unhandled 'error' on the stream crashed the engine.
			child.stdin.on("error", () => {});
			child.stdin.end(stdin ?? "");
		});
}

/** Path → blob id, from `ls-tree -r -z` run over `paths` a few hundred at a time (paths relative to the folder). */
async function blobs(paths: string[], lsTree: (chunk: string[]) => Promise<string>): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	for (let i = 0; i < paths.length; i += 200) {
		for (const entry of (await lsTree(paths.slice(i, i + 200))).split("\0").filter(Boolean)) {
			const tab = entry.indexOf("\t");
			const [, type, id] = entry.slice(0, tab).split(" ");
			if (type === "blob" && id) out.set(entry.slice(tab + 1), id);
		}
	}
	return out;
}

/** `--name-status -z` and `--numstat -z` output → changes. */
function parseChanges(nameStatus: string, numstat: string): FileChange[] {
	const stats = new Map<string, { added: number; removed: number; binary: boolean }>();
	for (const entry of numstat.split("\0").filter(Boolean)) {
		const [added, removed, path] = entry.split("\t");
		if (path) stats.set(path, { added: added === "-" ? 0 : Number(added), removed: removed === "-" ? 0 : Number(removed), binary: added === "-" });
	}
	const parts = nameStatus.split("\0").filter(Boolean);
	const changes: FileChange[] = [];
	for (let i = 0; i + 1 < parts.length; i += 2) {
		const code = parts[i]![0];
		const path = parts[i + 1]!;
		const s = stats.get(path) ?? { added: 0, removed: 0, binary: false };
		changes.push({ path, status: code === "A" ? "added" : code === "D" ? "deleted" : "modified", added: s.added, removed: s.removed, ...(s.binary ? { binary: true } : {}) });
	}
	return changes.sort((a, b) => a.path.localeCompare(b.path));
}
