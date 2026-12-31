/** The git side of a task another agent builds (docs/spec/60 HW6, HW7), on real repositories. */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { addWorktree, removeWorktree } from "../src/git.js";
import { commitTaskWork, commitThreadWork, gitDirOf, landTaskWork, workInProgress, type TaskWork } from "../src/task-changes.js";

// Each test runs dozens of git commands: more than 5 seconds on a busy Mac.
vi.setConfig({ testTimeout: 40_000 });

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const TEN = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n";

function repo(commit = true): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-changes-")));
	sh(dir, "init", "-q", "-b", "main");
	sh(dir, "config", "user.email", "t@example.com");
	sh(dir, "config", "user.name", "T");
	writeFileSync(join(dir, "a.txt"), TEN);
	writeFileSync(join(dir, "b.txt"), "b\n");
	if (commit) {
		sh(dir, "add", "-A");
		sh(dir, "commit", "-qm", "first");
	}
	return dir;
}
async function child(dir: string): Promise<{ path: string; work: TaskWork; put: (f: string, text: string | Buffer) => void }> {
	const start = await workInProgress(dir);
	const path = join(realpathSync(mkdtempSync(join(tmpdir(), "piopio-changes-wt-"))), "w");
	await addWorktree(dir, path, "task/x-1234", start);
	return { path, work: { start, gitDir: await gitDirOf(path) }, put: (f, text) => writeFileSync(join(path, f), text) };
}
const state = (dir: string) => [sh(dir, "status", "--porcelain"), sh(dir, "log", "--format=%H"), sh(dir, "diff"), sh(dir, "diff", "--cached")].join("--");

test("it starts from your uncommitted and new files, and your branch, index and files stay as they were", async () => {
	const dir = repo();
	writeFileSync(join(dir, "a.txt"), `${TEN}mine\n`);
	writeFileSync(join(dir, "new.txt"), "new\n");
	writeFileSync(join(dir, "b.txt"), "staged\n");
	sh(dir, "add", "b.txt");
	const before = state(dir);
	const c = await child(dir);
	expect(readFileSync(join(c.path, "a.txt"), "utf8")).toBe(`${TEN}mine\n`);
	expect(readFileSync(join(c.path, "new.txt"), "utf8")).toBe("new\n");
	expect(readFileSync(join(c.path, "b.txt"), "utf8")).toBe("staged\n");
	expect(state(dir)).toBe(before);
	expect(await workInProgress(repo())).toMatch(/^[0-9a-f]{40}$/);
});

test("changes away from yours come in as one commit with only its work, and yours stay uncommitted", async () => {
	const dir = repo();
	writeFileSync(join(dir, "a.txt"), `${TEN}mine\n`);
	writeFileSync(join(dir, "new.txt"), "new\n");
	const c = await child(dir);
	c.put("c.txt", "theirs\n");
	await commitTaskWork(c.path, c.work, "Build c");
	c.put("c.txt", "theirs, second round\n");
	c.put("b.txt", "b2\n");
	const { tip, files } = await commitTaskWork(c.path, c.work, "Build c");
	expect(files).toEqual(["b.txt", "c.txt"]);
	expect(await landTaskWork(dir, c.work, tip, "Build c")).toEqual({ as: "commit", files: ["b.txt", "c.txt"] });
	expect(sh(dir, "log", "--format=%s")).toBe("Build c\nfirst\n");
	expect(sh(dir, "show", "--name-only", "--format=").trim().split("\n")).toEqual(["b.txt", "c.txt"]);
	expect(sh(dir, "status", "--porcelain")).toBe(" M a.txt\n?? new.txt\n");
	expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe(`${TEN}mine\n`);
});

test("changes in files you're also changing are merged into them, uncommitted, with your later edits kept", async () => {
	const dir = repo();
	writeFileSync(join(dir, "a.txt"), `${TEN}mine\n`);
	writeFileSync(join(dir, "new.txt"), "new\n");
	const c = await child(dir);
	c.put("a.txt", `${TEN}mine\n`.replace("1\n2\n", "one\n2\n"));
	c.put("new.txt", "new\nand theirs\n");
	c.put("bin", Buffer.from([0, 255, 200, 10, 13, 0]));
	rmSync(join(c.path, "b.txt"));
	const { tip } = await commitTaskWork(c.path, c.work, "x");
	writeFileSync(join(dir, "a.txt"), `${TEN}mine, later\n`);
	const index = sh(dir, "ls-files", "-s");
	expect((await landTaskWork(dir, c.work, tip, "x")).as).toBe("uncommitted");
	expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe(`${TEN}mine, later\n`.replace("1\n2\n", "one\n2\n"));
	expect(readFileSync(join(dir, "new.txt"), "utf8")).toBe("new\nand theirs\n");
	expect([...readFileSync(join(dir, "bin"))]).toEqual([0, 255, 200, 10, 13, 0]);
	expect(existsSync(join(dir, "b.txt"))).toBe(false);
	expect(sh(dir, "log", "--format=%s")).toBe("first\n");
	expect(sh(dir, "ls-files", "-s")).toBe(index);
});

test("a conflict, in your files or with a later commit, changes nothing and says which file", async () => {
	for (const committed of [false, true]) {
		const dir = repo();
		const c = await child(dir);
		c.put("a.txt", TEN.replace("5", "theirs"));
		c.put("z.txt", "z\n");
		const { tip } = await commitTaskWork(c.path, c.work, "x");
		writeFileSync(join(dir, "a.txt"), TEN.replace("5", "yours"));
		if (committed) sh(dir, "commit", "-qam", "yours");
		const before = state(dir);
		await expect(landTaskWork(dir, c.work, tip, "x")).rejects.toThrow(/conflicts.*a\.txt.*Nothing was changed/);
		expect(state(dir)).toBe(before);
		expect(existsSync(join(dir, "z.txt"))).toBe(false);
	}
});

test("what you committed since it started isn't a conflict; nor is a repository with no commit yet", async () => {
	const dir = repo();
	writeFileSync(join(dir, "a.txt"), `${TEN}mine\n`);
	const c = await child(dir);
	c.put("a.txt", `${TEN}mine\n`.replace("1\n2\n", "one\n2\n"));
	const { tip } = await commitTaskWork(c.path, c.work, "x");
	sh(dir, "commit", "-qam", "mine");
	expect((await landTaskWork(dir, c.work, tip, "x")).as).toBe("commit");
	expect(sh(dir, "status", "--porcelain")).toBe("");

	const empty = repo(false);
	const d = await child(empty);
	d.put("c.txt", "c\n");
	const done = await commitTaskWork(d.path, d.work, "x");
	expect(done.files).toEqual(["c.txt"]);
	expect(await landTaskWork(empty, d.work, done.tip, "x")).toEqual({ as: "uncommitted", files: ["c.txt"] });
});

test("nothing the agent writes in its worktree makes Piopio's git run a program", async () => {
	const dir = repo();
	const ran = join(dir, "..", `ran-${Date.now()}`);
	mkdirSync(join(dir, "hooks"));
	sh(dir, "config", "core.hooksPath", "hooks");
	writeFileSync(join(dir, "hooks", "readme"), "");
	const c = await child(dir);
	for (const hook of ["pre-commit", "commit-msg", "post-commit", "post-merge", "post-index-change", "reference-transaction"]) {
		c.put(`hooks/${hook}`, `#!/bin/sh\ntouch "${ran}"\n`);
		chmodSync(join(c.path, "hooks", hook), 0o755);
	}
	// Its own .git, with a filter that runs a command.
	const evil = join(c.path, "evil");
	sh(c.path, "init", "-q", "--bare", evil);
	sh(evil, "config", "filter.x.clean", `touch "${ran}"; cat`);
	c.put(".gitattributes", "* filter=x\n");
	c.put(".git", `gitdir: ${evil}\n`);
	c.put("c.txt", "c\n");
	const { tip, files } = await commitTaskWork(c.path, c.work, "x");
	expect(files).toContain("c.txt");
	expect((await landTaskWork(dir, c.work, tip, "x")).as).toBe("commit");
	expect(existsSync(ran)).toBe(false);
	await removeWorktree(dir, c.path, "task/x-1234", true);
	expect(existsSync(c.path)).toBe(false);
	expect(sh(dir, "branch", "--format=%(refname:short)")).toBe("main\n");
});

test("a coordinator's thread: what it left is committed on its branch, through its own git folder and with no hooks", async () => {
	const dir = repo();
	const ran = join(dir, "..", `ran-thread-${Date.now()}`);
	mkdirSync(join(dir, "hooks"));
	sh(dir, "config", "core.hooksPath", "hooks");
	writeFileSync(join(dir, "hooks", "readme"), "");
	sh(dir, "add", "-A");
	sh(dir, "commit", "-qm", "hooks");
	const path = join(realpathSync(mkdtempSync(join(tmpdir(), "piopio-thread-wt-"))), "t1");
	await addWorktree(dir, path, "side/x-1234", "main");
	for (const hook of ["pre-commit", "commit-msg", "post-commit", "post-index-change", "reference-transaction"]) {
		writeFileSync(join(path, "hooks", hook), `#!/bin/sh\ntouch "${ran}"\n`);
		chmodSync(join(path, "hooks", hook), 0o755);
	}
	const evil = join(path, "evil");
	sh(path, "init", "-q", "--bare", evil);
	writeFileSync(join(path, ".git"), `gitdir: ${evil}\n`);
	writeFileSync(join(path, "c.txt"), "c\n");
	expect(await commitThreadWork(path, dir, "Thread")).toBe(true);
	expect(existsSync(ran)).toBe(false);
	expect(sh(dir, "log", "--format=%s", "side/x-1234", "-1")).toBe("Thread\n");
	expect(sh(dir, "diff", "--name-only", "main...side/x-1234").split("\n")).toContain("c.txt");
	expect(sh(path, "status", "--porcelain")).toBe("");
	expect(sh(dir, "branch", "--show-current")).toBe("main\n");
	expect(await commitThreadWork(path, dir, "Thread")).toBe(false);
	await expect(commitThreadWork(join(dir, ".."), dir, "x")).rejects.toThrow(/isn't a worktree/);
});
