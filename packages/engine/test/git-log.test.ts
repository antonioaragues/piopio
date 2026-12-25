import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { addWorktree, branchName, checkout, diffForMessage, fileDiff, log, mergeWorktree, parseLog, parseNumstat, push, removeWorktree, status, validBranch } from "../src/git.js";
import { GitHub } from "../src/github.js";

test("numstat: counts per path, none for binary files", () => {
	const m = parseNumstat("12\t3\tsrc/a.ts\n-\t-\timg.png\nnot a line\n");
	expect(m.get("src/a.ts")).toEqual({ added: 12, removed: 3 });
	expect(m.get("img.png")).toEqual({});
	expect(m.size).toBe(2);
});

test("log: each commit with the files it touched (the Inspector's timeline)", () => {
	const out = "\x1eaaa\x1fSecond\x1f2026-11-09T21:00:00+01:00\n\n4\t1\tsrc/a.ts\n2\t0\tdocs/b.md\n\x1ebbb\x1fFirst\x1f2026-11-09T20:00:00+01:00\n\n1\t0\tREADME.md\n";
	expect(parseLog(out)).toEqual([
		{ hash: "aaa", subject: "Second", at: "2026-11-09T21:00:00+01:00", files: [{ path: "src/a.ts", added: 4, removed: 1 }, { path: "docs/b.md", added: 2, removed: 0 }] },
		{ hash: "bbb", subject: "First", at: "2026-11-09T20:00:00+01:00", files: [{ path: "README.md", added: 1, removed: 0 }] },
	]);
});

test("a real repo: commits with their files, and +/− for what isn't saved yet", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-gitlog-"));
	const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" } });
	run("init", "-q", "-b", "main");
	writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
	run("add", "-A");
	run("commit", "-qm", "Add a");
	writeFileSync(join(dir, "a.txt"), "one\nthree\nfour\n");
	writeFileSync(join(dir, "new.md"), "# New\n\nText\n");
	const commits = await log(dir);
	expect(commits).toHaveLength(1);
	expect(commits[0]!.files).toEqual([{ path: "a.txt", added: 2, removed: 0 }]);
	const s = await status(dir);
	expect(s.files.find((f) => f.path === "a.txt")).toMatchObject({ status: "modified", added: 2, removed: 1 });
	expect(s.files.find((f) => f.path === "new.md")).toMatchObject({ status: "untracked", added: 3, removed: 0 });
});

// Security audit 2026-12-11: the engine's git runs outside the sandbox, often with nobody asking (the sidebar's status),
// and a confined command may write .git/config. Reading a repository must not run what that file names.
test("reading a repository never runs a program its .git/config names", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-gitcfg-"));
	const marks = mkdtempSync(join(tmpdir(), "piopio-gitcfg-marks-"));
	const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" } });
	run("init", "-q", "-b", "main");
	writeFileSync(join(dir, "a.txt"), "one\n");
	writeFileSync(join(dir, ".gitattributes"), "*.txt diff=evil\n");
	run("add", "-A");
	run("commit", "-qm", "Add a");
	writeFileSync(join(dir, "a.txt"), "two\n");
	run("config", "core.fsmonitor", `touch ${join(marks, "fsmonitor")}; false`);
	run("config", "diff.external", `sh -c 'touch ${join(marks, "external")}'`);
	run("config", "diff.evil.textconv", `sh -c 'touch ${join(marks, "textconv")}; cat "$1"' --`);
	await status(dir);
	await log(dir);
	await diffForMessage(dir);
	expect(readdirSync(marks)).toEqual([]);
});

// A clean filter can't be turned off without breaking real ones (Git LFS, git-crypt): the engine's reads run inside the
// project's sandbox, so a planted one can't write outside it.
test.skipIf(process.platform !== "darwin")("a clean filter a repository names runs only inside the sandbox when the engine reads it", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-gitfilter-"));
	const outside = join(homedir(), `.piopio-gitfilter-${process.pid}`);
	const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" } });
	run("init", "-q", "-b", "main");
	writeFileSync(join(dir, ".gitattributes"), "*.txt filter=planted\n");
	writeFileSync(join(dir, "a.txt"), "one\n");
	run("add", "-A");
	run("commit", "-qm", "Add a");
	run("config", "filter.planted.clean", `sh -c 'touch ${outside}; cat'`);
	writeFileSync(join(dir, "a.txt"), "two\n");
	try {
		expect((await status(dir)).files.map((f) => f.path)).toEqual(["a.txt"]);
		expect(existsSync(outside)).toBe(false);
	} finally {
		rmSync(outside, { force: true });
	}
});

test("branch names and starting points are never read as git's options", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-gitopts-"));
	const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" } });
	run("init", "-q", "-b", "main");
	run("commit", "-q", "--allow-empty", "-m", "a");
	for (const bad of ["-D", "--output=/tmp/x", "a b", "a..b", "x\ny", ""]) expect(() => validBranch(bad), bad).toThrow(/isn't a valid branch name/);
	validBranch("issue/7-checkout");
	await expect(checkout(dir, "--orphan", true)).rejects.toThrow(/isn't a valid branch name/);
	await expect(checkout(dir, "feature", true, "--detach")).rejects.toThrow(/isn't a branch or commit to start from/);
	const wt = join(dir, "..", `${dir.split("/").pop()}-wt`);
	await expect(addWorktree(dir, wt, "feature", "--detach")).rejects.toThrow(/isn't a branch or commit/);
	await expect(addWorktree(dir, wt, "-f", "main")).rejects.toThrow(/isn't a valid branch name/);
	await expect(mergeWorktree(dir, wt, "--abort", "main")).rejects.toThrow(/isn't a valid branch name/);
	await expect(removeWorktree(dir, wt, "--all", true)).rejects.toThrow(/isn't a valid branch name/);
	const gh = new GitHub({} as never);
	await expect(gh.createPullRequest(dir, { head: "--mirror", base: "main", title: "t", body: "" })).rejects.toThrow(/isn't a valid branch name/);
	await expect(gh.createPullRequest(dir, { head: "feature", base: "-x", title: "t", body: "" })).rejects.toThrow(/isn't a valid branch name/);
	// Real names still work.
	await addWorktree(dir, wt, "feature", "main");
	expect(existsSync(wt)).toBe(true);
	await removeWorktree(dir, wt, "feature", true);
	await checkout(dir, "topic", true, "main");
	expect((await status(dir)).branch).toBe("topic");
});

test("fileDiff: one file against the last commit, a new one as all added lines, nothing outside the folder", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-gitdiff-"));
	const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" } });
	run("init", "-q", "-b", "main");
	writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
	run("add", "-A");
	run("commit", "-qm", "Add a");
	writeFileSync(join(dir, "a.txt"), "one\nTWO\n");
	run("add", "a.txt"); // staged counts too: the commit takes it
	writeFileSync(join(dir, "new [1].md"), "# New\nText\n");
	expect(await fileDiff(dir, "a.txt")).toContain("-two\n+TWO\n");
	expect(await fileDiff(dir, "new [1].md")).toBe("--- /dev/null\n+++ b/new [1].md\n@@ -0,0 +1,2 @@\n+# New\n+Text\n");
	expect(await fileDiff(dir, "gone.txt")).toBe("");
	await expect(fileDiff(dir, "../outside.txt")).rejects.toThrow("isn't in this folder");
});

test("status: a branch with no upstream is ahead by the commits no remote has", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-gitahead-"));
	const repo = join(dir, "repo");
	const run = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=T", "-c", "user.email=t@t", ...args]);
	try {
		execFileSync("git", ["init", "-q", "--bare", join(dir, "remote.git")]);
		execFileSync("git", ["init", "-q", "-b", "main", repo]);
		run("commit", "-q", "--allow-empty", "-m", "One");
		// Nowhere to push it.
		expect((await status(repo)).ahead).toBe(0);
		run("remote", "add", "origin", join(dir, "remote.git"));
		expect((await status(repo)).ahead).toBe(1);
		await push(repo);
		expect(await status(repo)).toMatchObject({ upstream: "origin/main", ahead: 0 });
		run("checkout", "-q", "-b", "work");
		expect((await status(repo)).ahead).toBe(0);
		run("commit", "-q", "--allow-empty", "-m", "Two");
		run("commit", "-q", "--allow-empty", "-m", "Three");
		const before = await status(repo);
		expect(before).toMatchObject({ branch: "work", ahead: 2 });
		expect(before.upstream).toBeUndefined();
		await push(repo);
		expect(await status(repo)).toMatchObject({ upstream: "origin/work", ahead: 0 });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a branch's name comes from the message, without filler words, and isn't one you have", () => {
	expect(branchName("Add a map with the eclipse times")).toBe("piopio/add-map-eclipse-times");
	expect(branchName("Añade un mapa con las horas del eclipse")).toBe("piopio/anade-mapa-horas-eclipse");
	expect(branchName("Add a map", ["main", "piopio/add-map", "piopio/Add-Map-2"])).toBe("piopio/add-map-3");
	expect(branchName("¿?", ["piopio/session"])).toBe("piopio/session-2");
	// However it's written, git takes it.
	for (const text of ["--help", "- - fix", "a..b ~^:", "日本語"]) expect(() => validBranch(branchName(text))).not.toThrow();
});
