import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CheckpointStore } from "../src/checkpoints.js";

function folder() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-cp-")));
	execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
	writeFileSync(join(dir, ".gitignore"), "ignored.log\n");
	writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
	writeFileSync(join(dir, "keep.txt"), "keep\n");
	writeFileSync(join(dir, "untracked.txt"), "never committed by the user\n");
	return dir;
}

test("snapshots include untracked files, skip ignored ones, and restore puts everything back", async () => {
	const dir = folder();
	const store = new CheckpointStore(mkdtempSync(join(tmpdir(), "piopio-cp-store-")));
	const userHead = execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });

	const first = await store.snapshot(dir, "Session start");
	expect(first.files).toBe(0);
	writeFileSync(join(dir, "a.txt"), "one\nTWO\nthree\n");
	writeFileSync(join(dir, "new.txt"), "new\n");
	writeFileSync(join(dir, "ignored.log"), "noise\n");
	execFileSync("rm", [join(dir, "untracked.txt")]);
	mkdirSync(join(dir, "node_modules"));
	writeFileSync(join(dir, "node_modules", "x.js"), "x\n");

	expect(await store.changes(dir, first.id)).toEqual([
		{ path: "a.txt", status: "modified", added: 2, removed: 1 },
		{ path: "new.txt", status: "added", added: 1, removed: 0 },
		{ path: "untracked.txt", status: "deleted", added: 0, removed: 1 },
	]);
	expect(await store.diff(dir, first.id, "a.txt")).toContain("-two\n+TWO\n+three");

	const second = await store.snapshot(dir, "Before turn 2");
	expect(second.files).toBe(3);

	// One file back, then the whole folder.
	expect((await store.restore(dir, first.id, ["a.txt"])).map((c) => c.path)).toEqual(["a.txt"]);
	expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("one\ntwo\n");
	expect(existsSync(join(dir, "new.txt"))).toBe(true);
	const undone = await store.restore(dir, first.id);
	expect(undone.map((c) => `${c.status} ${c.path}`)).toEqual(["added new.txt", "deleted untracked.txt"]);
	expect(existsSync(join(dir, "new.txt"))).toBe(false);
	expect(readFileSync(join(dir, "untracked.txt"), "utf8")).toBe("never committed by the user\n");
	expect(existsSync(join(dir, "ignored.log"))).toBe(true);
	expect(existsSync(join(dir, "node_modules", "x.js"))).toBe(true);
	expect(await store.changes(dir, first.id)).toEqual([]);

	// The second checkpoint still restores the later state.
	await store.restore(dir, second.id);
	expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("one\nTWO\nthree\n");

	// The user's repository is untouched (same status as before, plus our own edits to the files).
	expect(execFileSync("git", ["rev-list", "--all", "--count"], { cwd: dir, encoding: "utf8" }).trim()).toBe("0");
	expect(userHead).toContain("?? a.txt");
	await expect(store.restore(dir, "deadbeef")).rejects.toMatchObject({ code: "NOT_FOUND" });
});

test("pruned checkpoints are really gone: each stands alone, so dropping its ref frees it", async () => {
	const dir = folder();
	const root = mkdtempSync(join(tmpdir(), "piopio-cp-store-"));
	const store = new CheckpointStore(root, { count: 1, ms: -1 });
	const first = await store.snapshot(dir, "one");
	writeFileSync(join(dir, "a.txt"), "changed\n");
	const second = await store.snapshot(dir, "two");
	expect(second.files).toBe(1);
	const gitDir = join(root, readdirSync(root).find((f) => f.endsWith(".git"))!);
	expect(execFileSync("git", ["--git-dir", gitDir, "cat-file", "-p", second.id], { encoding: "utf8" })).not.toContain("parent ");

	expect(await store.prune(dir)).toBe(1);
	await expect(store.changes(dir, first.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
	expect(await store.changes(dir, second.id)).toEqual([]);
});

test("uncommittedAt names the files you had changed and not committed when the session began", async () => {
	const repo = realpathSync(mkdtempSync(join(tmpdir(), "piopio-cp-")));
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo });
	git("init", "-q", "-b", "main");
	// The project is a folder inside the repository: paths are relative to it, not to the repository's root.
	const dir = join(repo, "app");
	mkdirSync(dir);
	writeFileSync(join(dir, "cart.js"), "cart\n");
	writeFileSync(join(dir, "total.js"), "total\n");
	writeFileSync(join(dir, "odd [1].js"), "odd\n");
	git("add", "-A");
	git("commit", "-q", "-m", "first");
	// Yours, before the session: an edit and a file never committed.
	writeFileSync(join(dir, "cart.js"), "cart\nyours\n");
	writeFileSync(join(dir, "notes.md"), "yours\n");
	const store = new CheckpointStore(mkdtempSync(join(tmpdir(), "piopio-cp-store-")));
	const base = (await store.snapshot(dir, "Session start")).id;
	// The agent's.
	for (const f of ["cart.js", "total.js", "notes.md", "odd [1].js"]) writeFileSync(join(dir, f), `${readFileSync(join(dir, f), "utf8")}agent\n`);
	writeFileSync(join(dir, "new.js"), "agent\n");

	const paths = (await store.changes(dir, base)).map((c) => c.path);
	expect(paths).toEqual(["cart.js", "new.js", "notes.md", "odd [1].js", "total.js"]);
	expect(await store.uncommittedAt(dir, base, paths)).toEqual(["cart.js", "notes.md"]);

	// Outside a repository there's no last commit to compare with.
	const plain = realpathSync(mkdtempSync(join(tmpdir(), "piopio-cp-")));
	writeFileSync(join(plain, "a.txt"), "a\n");
	const plainBase = (await store.snapshot(plain, "Session start")).id;
	writeFileSync(join(plain, "a.txt"), "b\n");
	expect(await store.uncommittedAt(plain, plainBase, ["a.txt"])).toEqual([]);
});

test("a file over the cap stays out, also in a folder whose name reads as a pattern", async () => {
	const dir = folder();
	const store = new CheckpointStore(mkdtempSync(join(tmpdir(), "piopio-cp-store-")));
	const first = await store.snapshot(dir, "Session start");
	mkdirSync(join(dir, "[id]"));
	writeFileSync(join(dir, "[id]", "big.bin"), Buffer.alloc(20 * 1024 * 1024 + 1));
	expect((await store.snapshot(dir, "Before turn 2")).files).toBe(0);
	expect(await store.changes(dir, first.id)).toEqual([]);
});
