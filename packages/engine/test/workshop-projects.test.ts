import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { git, gitThrough, status } from "../src/git.js";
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
	const cwd = await projects.clone("shop", origin);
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
	expect(said("for-each-ref", "--format=%(refname:short)", "refs/remotes")).toBe("origin/feature/x\norigin/trunk");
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
	const cwd = await projects.clone("fresh", origin);
	expect(execFileSync("git", ["symbolic-ref", "--short", "HEAD"], { cwd, encoding: "utf8" }).trim()).toBe("trunk");
	await expect(projects.clone("none", join(dir, "nowhere"))).rejects.toThrow();
	expect(readdirSync(mirrors)).toEqual(["fresh.git"]);
});

test("the engine's git on a project of the workshop runs there, and elsewhere as before", async () => {
	const { origin, commit, projects, signed } = await made();
	commit("a.txt", "one\n");
	const cwd = await projects.clone("shop", origin);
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
