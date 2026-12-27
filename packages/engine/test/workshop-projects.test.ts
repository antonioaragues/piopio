import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { packWorkshop, unpackWorkshop } from "../src/host/workshop-files.js";
import { CheckpointStore } from "../src/checkpoints.js";
import { listDir, readProjectFile, searchFiles, writeProjectFile } from "../src/files.js";
import { addWorktree, git, gitThrough, status } from "../src/git.js";
import { commitTaskWork, gitDirOf, landTaskWork, workInProgress } from "../src/task-changes.js";
import { Workshop } from "../src/workshop/client.js";
import { WorkshopProjects } from "../src/workshop/projects.js";
import { WorkshopService } from "../src/workshop/service.js";

// A server's projects through the workshop (docs/spec/56 SF38, SF39), with both sides on this machine and one user.
const closing: { close(): void }[] = [];
afterEach(() => {
	gitThrough(undefined);
	for (const c of closing.splice(0)) c.close();
});

async function made() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "pp-")));
	const at = { exec: join(dir, "e.sock"), proxy: join(dir, "p.sock") };
	const workshop = new Workshop(at);
	await workshop.start();
	const service = new WorkshopService({ work: dir, ...at, proxyPort: 0, sameUser: true });
	await service.listen();
	closing.push(workshop, service);
	const origin = join(dir, "origin");
	mkdirSync(origin);
	const there = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: origin, encoding: "utf8" }).trim();
	there("init", "-q", "-b", "trunk");
	const commit = (file: string, text: string) => {
		writeFileSync(join(origin, file), text);
		there("add", "-A");
		there("commit", "-qm", `${file} ${text.trim()}`);
		return there("rev-parse", "HEAD");
	};
	const signed: string[] = [];
	const mirrors = join(dir, "mirrors");
	const projects = new WorkshopProjects(workshop, { work: dir, mirrors, git: async (cwd, args) => (signed.push(args[0]!), execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })) });
	return { dir, origin, there, commit, projects, signed, mirrors };
}

test("a repository is brought in through one of the engine's own, and what's new at origin follows", async () => {
	const { origin, there, commit, projects, mirrors } = await made();
	commit("a.txt", "one\n");
	there("tag", "v1");
	there("branch", "old");
	const { path: cwd } = await projects.clone("shop", origin);
	expect(cwd).toBe(projects.folder("shop"));
	expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("one\n");
	const said = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	expect([said("branch", "--show-current"), said("rev-parse", "--abbrev-ref", "@{u}"), said("remote", "get-url", "origin"), said("tag")]).toEqual(["trunk", "origin/trunk", origin, "v1"]);

	// New commits, a new branch, one that's gone, and one moved back.
	const second = commit("a.txt", "two\n");
	there("checkout", "-qb", "feature/x");
	const x = commit("b.txt", "x\n");
	there("branch", "-D", "old");
	await projects.fetch("shop");
	expect([said("rev-parse", "origin/trunk"), said("rev-parse", "origin/feature/x")]).toEqual([second, x]);
	expect(said("for-each-ref", "--format=%(refname:short)", "refs/remotes")).toBe("origin\norigin/feature/x\norigin/trunk");
	there("reset", "-q", "--hard", second);
	await projects.fetch("shop");
	expect(said("rev-parse", "origin/feature/x")).toBe(second);
	await projects.fetch("shop");
	// Your branch stays where it was, and nothing is left of the way in.
	expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("one\n");
	expect([...readdirSync(mirrors), ...readdirSync(join(cwd, ".git"))].filter((f) => f.includes("bundle"))).toEqual([]);
});

test("an empty repository comes in with its branch's name; one that isn't there leaves nothing", async () => {
	const { origin, projects, dir, mirrors } = await made();
	const { path: cwd } = await projects.clone("fresh", origin);
	expect(execFileSync("git", ["symbolic-ref", "--short", "HEAD"], { cwd, encoding: "utf8" }).trim()).toBe("trunk");
	await expect(projects.clone("none", join(dir, "nowhere"))).rejects.toThrow();
	expect([await projects.free("none"), await projects.free("fresh")]).toEqual([true, false]);
	expect(readdirSync(mirrors)).toEqual(["fresh.git"]);
});

test("the engine's git on a project of the workshop runs there, and elsewhere as before", async () => {
	const { origin, commit, projects, signed } = await made();
	commit("a.txt", "one\n");
	const { path: cwd } = await projects.clone("shop", origin);
	gitThrough(projects);
	const before = signed.length;
	writeFileSync(join(cwd, "a.txt"), "two\nit's ñ\n");
	writeFileSync(join(cwd, "new file.txt"), "x\n");
	const s = await status(cwd);
	expect(s).toMatchObject({ repo: true, branch: "trunk", upstream: "origin/trunk", ahead: 0, behind: 0 });
	expect(s.files.map((f) => [f.path, f.status])).toEqual([["a.txt", "modified"], ["new file.txt", "untracked"]]);
	expect(await git(cwd, ["diff"])).toContain("+it's ñ");
	expect((await git(cwd, ["hash-object", "--stdin"], { stdin: "one\n" })).trim()).toBe((await git(cwd, ["rev-parse", "HEAD:a.txt"])).trim());
	await expect(git(cwd, ["rev-parse", "--verify", "nope"])).rejects.toThrow();
	// In a worktree of it too, which is beside the repository.
	expect(projects.projectAt(join(cwd, "../worktrees/one"))).toBe("shop");
	expect(projects.projectAt(origin)).toBeUndefined();
	expect((await git(origin, ["log", "--format=%s"])).trim()).toBe("a.txt one");
	expect(signed.length).toBe(before);
});

test("what's committed there goes out through the engine's own copy, to the repository it came from", async () => {
	const { dir, origin, there, commit, projects, mirrors } = await made();
	commit("a.txt", "one\n");
	const { path: cwd } = await projects.clone("shop", origin);
	gitThrough(projects);
	const said = (...args: string[]) => execFileSync("git", ["-c", "user.name=w", "-c", "user.email=w@w", ...args], { cwd, encoding: "utf8" }).trim();
	const work = (text: string) => (writeFileSync(join(cwd, "b.txt"), text), said("add", "-A"), said("commit", "-qm", text.trim()), said("rev-parse", "HEAD"));
	said("checkout", "-qb", "fix");
	const one = work("one\n");
	// Where it goes isn't the project's to say: a command there may have changed its origin.
	const other = join(dir, "other");
	execFileSync("git", ["init", "-q", "--bare", other]);
	said("remote", "set-url", "origin", other);
	expect(await projects.push(cwd, "refs/heads/fix", "fix")).toBe(one);
	expect(there("rev-parse", "fix")).toBe(one);
	expect(execFileSync("git", ["for-each-ref"], { cwd: other, encoding: "utf8" })).toBe("");
	expect(said("rev-parse", "origin/fix")).toBe(one);

	// Again with more; and a commit origin has already, under another name.
	const two = work("two\n");
	await projects.push(cwd, two, "fix");
	await projects.push(cwd, two, "copy");
	expect([there("rev-parse", "fix"), there("rev-parse", "copy")]).toEqual([two, two]);

	// Never with force: history rewritten there isn't taken.
	said("reset", "-q", "--hard", "HEAD~2");
	work("else\n");
	await expect(projects.push(cwd, "HEAD", "fix")).rejects.toThrow();
	expect(there("rev-parse", "fix")).toBe(two);
	// Nothing of the way out is left, on either side.
	expect(said("for-each-ref", "refs/piopio")).toBe("");
	expect(execFileSync("git", ["for-each-ref", "refs/piopio"], { cwd: join(mirrors, "shop.git"), encoding: "utf8" })).toBe("");
	expect(readdirSync(mirrors)).toEqual(["shop.git"]);
	await expect(projects.push(cwd, "--output=x", "fix")).rejects.toThrow();
});

test("files that travel apart from git: read and written there, never through a link nor over one that's there", async () => {
	const { origin, dir, commit, projects } = await made();
	commit("a.txt", "one\n");
	const { path: cwd } = await projects.clone("shop", origin);
	writeFileSync(join(cwd, ".env"), Buffer.from([0, 255, 10]));
	symlinkSync(join(dir, "origin/a.txt"), join(cwd, "link.pem"));
	expect(await projects.readFiles(cwd, [".env", "link.pem", "gone.key"])).toEqual([{ name: ".env", data: Buffer.from([0, 255, 10]) }]);
	await projects.writeFiles(cwd, [{ name: ".env", data: Buffer.from("no") }, { name: "link.pem", data: Buffer.from("no") }, { name: "it's/new.pem", data: Buffer.from("yes") }]);
	expect(readFileSync(join(cwd, ".env"))).toEqual(Buffer.from([0, 255, 10]));
	expect(readFileSync(join(origin, "a.txt"), "utf8")).toBe("one\n");
	expect(readFileSync(join(cwd, "it's/new.pem"), "utf8")).toBe("yes");
});

test("checkpoints of a project there are kept beside it, and put its files back", async () => {
	const { dir, origin, commit, projects } = await made();
	commit("a.txt", "one\n");
	const { path: cwd } = await projects.clone("shop", origin);
	gitThrough(projects);
	const store = new CheckpointStore(join(dir, "engine-checkpoints"));
	writeFileSync(join(cwd, "mine.txt"), "mine\n");
	const first = await store.snapshot(cwd, "Session start");
	writeFileSync(join(cwd, "a.txt"), "two\n");
	unlinkSync(join(cwd, "mine.txt"));
	const odd = ["-rf", "it's \"new\".txt", "línea\nrota.txt"];
	for (const name of odd) writeFileSync(join(cwd, name), "x\n");
	// Over the cap: neither kept nor, on the way back, deleted.
	mkdirSync(join(cwd, "big [1]"));
	writeFileSync(join(cwd, "big [1]/b.bin"), Buffer.alloc(20 * 1024 * 1024 + 1));
	const second = await store.snapshot(cwd, "Before turn 2");
	expect(second.files).toBe(5);
	expect(await store.diff(cwd, first.id, "a.txt")).toContain("-one\n+two");
	expect(await store.uncommittedAt(cwd, first.id, ["a.txt", "mine.txt"])).toEqual(["mine.txt"]);
	expect((await store.restore(cwd, first.id)).map((c) => c.path).sort()).toEqual(["a.txt", "mine.txt", ...odd].sort());
	expect(readdirSync(cwd).sort()).toEqual([".git", "a.txt", "big [1]", "mine.txt"]);
	expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("one\n");
	expect(existsSync(join(dir, "engine-checkpoints"))).toBe(false);
	expect(readdirSync(join(dir, "projects/shop/checkpoints"))).toHaveLength(1);
	await store.forget(cwd);
	expect(readdirSync(join(dir, "projects/shop/checkpoints"))).toEqual([]);
});

test("its files in the viewer: listed, read and saved there, never through a link that leaves the project", async () => {
	const { dir, origin, commit, projects } = await made();
	commit("notes.md", "one\n");
	const { path: cwd } = await projects.clone("shop", origin);
	gitThrough(projects);
	mkdirSync(join(cwd, "src"));
	writeFileSync(join(cwd, "src/b.bin"), Buffer.from([1, 0, 2]));
	symlinkSync(join(dir, "origin/notes.md"), join(cwd, "out.md"));
	symlinkSync("notes.md", join(cwd, "in.md"));
	expect((await listDir(cwd, "")).map((e) => e.name)).toEqual(["src", "in.md", "notes.md", "out.md"]);
	expect((await searchFiles(cwd, "bin")).map((m) => m.path)).toEqual(["src/b.bin"]);
	expect(await readProjectFile(cwd, "in.md")).toEqual({ content: "one\n", size: 4, truncated: false, binary: false });
	expect(await readProjectFile(cwd, "src/b.bin")).toMatchObject({ binary: true, size: 3 });
	await writeProjectFile(cwd, "it's new.md", "two\n");
	expect(readFileSync(join(cwd, "it's new.md"), "utf8")).toBe("two\n");
	await expect(readProjectFile(cwd, "out.md")).rejects.toThrow(/link to somewhere outside/);
	await expect(writeProjectFile(cwd, "out.md", "x")).rejects.toThrow(/link to somewhere outside/);
	await expect(readProjectFile(cwd, "../../x")).rejects.toThrow(/outside the project/);
	await expect(readProjectFile(cwd, "gone.md")).rejects.toThrow(/No file/);
	await expect(readProjectFile(cwd, "src")).rejects.toThrow(/isn't a file/);
	expect(readFileSync(join(origin, "notes.md"), "utf8")).toBe("one\n");
});

test("a helper's work there starts from your unfinished files and comes back in, as a commit or merged into them", async () => {
	const { origin, commit, projects } = await made();
	commit("a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
	const { path: cwd } = await projects.clone("shop", origin);
	gitThrough(projects);
	writeFileSync(join(cwd, "new.txt"), "mine\n");
	const start = await workInProgress(cwd);
	const path = projects.worktree("shop", "ses_task");
	await addWorktree(cwd, path, "task/x", start);
	const work = { start, gitDir: await gitDirOf(path) };
	expect(readFileSync(join(path, "new.txt"), "utf8")).toBe("mine\n");
	// Its link to the repository, changed by the agent, is put back.
	writeFileSync(join(path, "c.txt"), "theirs\n");
	writeFileSync(join(path, ".git"), "gitdir: /tmp/elsewhere\n");
	const first = await commitTaskWork(path, work, "Build c");
	expect(first.files).toEqual(["c.txt"]);
	expect(await landTaskWork(cwd, work, first.tip, "Build c")).toEqual({ as: "commit", files: ["c.txt"] });
	expect((await status(cwd)).files.map((f) => f.path)).toEqual(["new.txt"]);
	// In a file you're changing too: merged, and left for you to commit.
	writeFileSync(join(cwd, "a.txt"), "1\n2\n3\n4\n5\n6\n7\nmine\n");
	writeFileSync(join(path, "a.txt"), "theirs\n2\n3\n4\n5\n6\n7\n8\n");
	const second = await commitTaskWork(path, work, "Change a");
	expect(await landTaskWork(cwd, work, second.tip, "Change a")).toEqual({ as: "uncommitted", files: ["a.txt"] });
	expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("theirs\n2\n3\n4\n5\n6\n7\nmine\n");
	expect(readdirSync(join(cwd, ".git")).filter((f) => f.includes("piopio"))).toEqual([]);
});

test("a backup takes each project's own files, and a restore puts them back with what was there set aside", async () => {
	const { dir, origin, commit, projects } = await made();
	commit("a.txt", "one\n");
	const { path: cwd } = await projects.clone("shop", origin);
	const big = Buffer.alloc(3_000_000, "piopio ");
	writeFileSync(join(cwd, "big.bin"), big);
	const home = join(dir, "data");
	mkdirSync(home);
	await packWorkshop(home, projects.workshop, ["shop"]);
	expect(readdirSync(join(home, "workshop-files"))).toEqual(["shop.tgz"]);
	// As restoreReceived leaves it for the next start.
	renameSync(join(home, "workshop-files"), join(home, "workshop-files.restored"));
	writeFileSync(join(cwd, "a.txt"), "later\n");
	writeFileSync(join(cwd, "later.txt"), "later\n");
	unlinkSync(join(cwd, "big.bin"));
	const said: string[] = [];
	await unpackWorkshop(home, projects.workshop, (l) => said.push(l));
	expect(said).toEqual([]);
	expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("one\n");
	expect(readFileSync(join(cwd, "big.bin")).equals(big)).toBe(true);
	expect(existsSync(join(cwd, "later.txt"))).toBe(false);
	const [aside] = readdirSync(join(dir, "projects/shop")).filter((f) => f.startsWith(".before-restore-"));
	expect(readFileSync(join(dir, "projects/shop", aside!, "repo/later.txt"), "utf8")).toBe("later\n");
	expect(readdirSync(home)).toEqual([]);
	// One left by a backup that was cut short isn't a restore.
	await packWorkshop(home, projects.workshop, ["shop"]);
	await unpackWorkshop(home, projects.workshop, () => {});
	expect([readdirSync(home), existsSync(join(cwd, "big.bin"))]).toEqual([[], true]);
});
