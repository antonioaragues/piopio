import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, expect, test } from "vitest";
import { gitThrough, git, status } from "../src/git.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { Workshop } from "../src/workshop/client.js";
import { WorkshopProjects } from "../src/workshop/projects.js";
import { WorkshopService } from "../src/workshop/service.js";
import { TestClient } from "./client.js";

// A server whose projects are in its workshop (docs/spec/56 SF38), both sides on this machine: the workshop's folder is
// inside a link the engine is never given, so what it opened by itself would fail on a real server, not here; that's
// scripts/workshop-check.sh's to show.
const closing: (() => unknown)[] = [];
afterEach(async () => {
	for (const c of closing.splice(0).reverse()) await c();
	gitThrough(undefined);
});

test("a conversation started on a server from a repository: its project, its worktree and its work are in the workshop", async () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "ps-")));
	const work = realpathSync(mkdtempSync(join(tmpdir(), "pw-")));
	const at = { exec: join(work, "e.sock"), proxy: join(work, "p.sock") };
	const workshop = new Workshop(at);
	await workshop.start();
	const service = new WorkshopService({ work, ...at, proxyPort: 0, sameUser: true });
	await service.listen();
	closing.push(() => workshop.close(), () => service.close());
	const origin = join(home, "origin");
	mkdirSync(origin);
	const there = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: origin, encoding: "utf8" }).trim();
	there("init", "-q", "-b", "trunk");
	writeFileSync(join(origin, "a.txt"), "one\n");
	there("add", "-A");
	there("commit", "-qm", "first");

	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {}, github: { token: "t0ken", gh: false }, host: { secrets: new FileSecretStore(home), ownerToken: () => undefined } });
	await engine.listen();
	closing.push(() => engine.stop());
	const asked: string[] = [];
	engine.useWorkshop(new WorkshopProjects(workshop, { work, mirrors: join(home, "mirrors"), git: async (cwd, args) => (asked.push(args.join(" ")), execFileSync("git", ["-c", `url.${origin}.insteadOf=https://github.com/o/Shop.git`, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })) }));
	const client = await TestClient.connect(paths.socket);
	closing.push(() => client.close());
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });

	type Started = { ref: { kind: "build"; id: string }; branch: string; base: string };
	const [one, two] = await Promise.all(["Fix it", "Other"].map((title) => client.call("sessions.startFromRepo", { repo: "o/Shop", title, approvalMode: "auto_edit" }) as Promise<Started>));
	expect([one!.base, two!.base]).toEqual(["trunk", "trunk"]);
	// One clone for both, listed as a project that is there.
	expect(asked.filter((a) => a.startsWith("clone"))).toHaveLength(1);
	const { projects } = (await client.call("projects.list", {})) as { projects: { path: string; name: string; branch?: string; missing?: boolean; network?: string }[] };
	expect(projects).toMatchObject([{ name: "Shop", path: join(work, "projects/shop/repo"), branch: "trunk", network: "filtered" }]);
	expect(projects[0]!.missing).toBeUndefined();

	const cwd = engine.sessions.cwdOf(one!.ref)!;
	expect(cwd).toBe(join(work, "projects/shop/worktrees", one!.ref.id));
	engine.hub.faux!.setResponses([() => fauxAssistantMessage([fauxToolCall("write", { path: "b.txt", content: "new\n" })], { stopReason: "toolUse" }), () => fauxAssistantMessage("Done.")] as never);
	await client.call("sessions.submit", { ref: one!.ref, input: { text: "Add b" } });
	for (let i = 0; i < 300 && !existsSync(join(cwd, "b.txt")); i++) await new Promise((r) => setTimeout(r, 25));
	expect(await status(cwd)).toMatchObject({ branch: one!.branch, files: [{ path: "b.txt", status: "untracked" }] });
	expect((await status(engine.sessions.cwdOf(two!.ref)!)).files).toEqual([]);
	for (let i = 0; i < 300; i++) {
		if (((await client.call("sessions.open", { ref: one!.ref })) as { state: { status: string } }).state.status === "idle") break;
		await new Promise((r) => setTimeout(r, 25));
	}

	// Your sign-in doesn't go in there, whoever asks.
	await expect(engine.github.git(cwd, ["push", "origin", "HEAD"])).rejects.toThrow(/workshop/);

	// Changes' buttons: Push and Pull go by the engine's copy.
	const side = engine.sessions.cwdOf(two!.ref)!;
	await git(side, ["-c", "user.name=w", "-c", "user.email=w@w", "commit", "-q", "--allow-empty", "-m", "side"]);
	await client.call("git.sync", { cwd: side, action: "push" });
	expect(there("log", "-1", "--format=%s", two!.branch)).toBe("side");
	there("checkout", "-q", two!.branch);
	there("commit", "-q", "--allow-empty", "-m", "from elsewhere");
	there("checkout", "-q", "trunk");
	await client.call("git.sync", { cwd: side, action: "fetch" });
	expect(await status(side)).toMatchObject({ upstream: `origin/${two!.branch}`, ahead: 0, behind: 1 });
	await client.call("git.sync", { cwd: side, action: "pull" });
	expect((await git(side, ["log", "-1", "--format=%s"])).trim()).toBe("from elsewhere");

	// Back to the Mac: its work goes to GitHub from the engine's copy, and what looks like a secret with the conversation.
	writeFileSync(join(cwd, ".env"), "KEY=1\n");
	type Packed = { pack: { files: { role: string; name: string; data: string }[] }; git: { repo: string; branch: string; base: string } };
	const packed = (await client.call("sessions.pack", { ref: one!.ref })) as Packed;
	expect(packed.git).toEqual({ repo: "o/Shop", branch: one!.branch, base: "trunk" });
	expect(there("ls-tree", "--name-only", one!.branch).split("\n")).toEqual(["a.txt", "b.txt"]);
	expect(packed.pack.files.filter((f) => f.role === "kept")).toEqual([{ role: "kept", name: ".env", data: Buffer.from("KEY=1\n").toString("base64") }]);
	// Its folder is as it was: nothing committed, no index left behind.
	expect((await status(cwd)).files.map((f) => f.path).sort()).toEqual([".env", "b.txt"]);
	expect((await git(cwd, ["rev-parse", "--absolute-git-dir"]).then((d) => readdirSync(d.trim()))).filter((f) => f.startsWith("piopio-"))).toEqual([]);

	// And sent to the server again, as a new move: the same worktree with its files.
	const moved = structuredClone(packed.pack) as Packed["pack"] & { entry: { ref: { id: string } } };
	moved.entry.ref.id = "ses_again";
	await client.call("sessions.adoptBuild", { pack: moved, repo: "o/Shop", branch: one!.branch, base: "trunk" }).then(
		() => expect.unreachable("its branch is checked out by the other one"),
		(e: Error) => expect(e.message).toMatch(/already|checked out|used by/),
	);
	await git(cwd, ["checkout", "--quiet", "--detach"]);
	await client.call("sessions.adoptBuild", { pack: moved, repo: "o/Shop", branch: one!.branch, base: "trunk" });
	const again = join(work, "projects/shop/worktrees/ses_again");
	expect([readFileSync(join(again, ".env"), "utf8"), readFileSync(join(again, "b.txt"), "utf8")]).toEqual(["KEY=1\n", "new\n"]);

	// The project's scripts, once you trust it: Setup when a worktree is made, Archive before it goes, both there.
	const [shop] = ((await client.call("projects.list", {})) as { projects: { id: string }[] }).projects;
	await client.call("projects.configure", { id: shop!.id, setup: "pwd > setup.txt; echo ran", archive: "pwd > ../archived.txt", trust: true });
	const three = (await client.call("sessions.startFromRepo", { repo: "o/Shop", title: "Third" })) as Started;
	const third = engine.sessions.cwdOf(three.ref)!;
	await client.call("sessions.open", { ref: three.ref });
	await expect.poll(() => existsSync(join(third, "setup.txt")), { timeout: 10_000 }).toBe(true);
	expect(readFileSync(join(third, "setup.txt"), "utf8").trim()).toBe(third);
	await expect.poll(async () => ((await client.call("sessions.open", { ref: three.ref })) as { state: { processes?: { script?: string; status: string }[] } }).state.processes).toMatchObject([{ script: "setup", status: "exited" }]);
	await client.call("sessions.finish", { ref: three.ref, action: "discard" });
	expect(readFileSync(join(work, "projects/shop/worktrees/archived.txt"), "utf8").trim()).toBe(third);
	expect(existsSync(third)).toBe(false);

	// Claude Code and Codex would run beside the keys: not on a project of the workshop.
	const coded = (await client.call("sessions.startFromRepo", { repo: "o/Shop", title: "Coded", model: { provider: "claude-code", id: "default" } })) as Started;
	await expect(client.call("sessions.open", { ref: coded.ref })).rejects.toThrow(/Piopio's own agent/);

	// Deleted: a clean worktree goes; one with work not committed stays, with no Trash to put it in.
	await client.call("sessions.delete", { ref: two!.ref });
	await client.call("sessions.delete", { ref: one!.ref });
	for (let i = 0; i < 100 && existsSync(join(work, "projects/shop/worktrees", two!.ref.id)); i++) await new Promise((r) => setTimeout(r, 25));
	expect(existsSync(join(work, "projects/shop/worktrees", two!.ref.id))).toBe(false);
	expect(readFileSync(join(cwd, "b.txt"), "utf8")).toBe("new\n");
	expect((await git(projects[0]!.path, ["log", "--format=%s"])).trim()).toBe("first");
}, 30_000);
