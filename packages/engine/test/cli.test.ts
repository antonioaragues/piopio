import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { ask, follow, HEADLESS_DENIAL, parseArgs, parseFollow } from "../src/cli.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";

// piopio ask (roadmap PAR11): a Build conversation from a script, against the engine the app uses, with nobody there
// to approve anything.

const open: Engine[] = [];
afterEach(async () => {
	for (const e of open.splice(0)) await e.stop();
});

async function start() {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-cli-")));
	const engine = new Engine({ paths: enginePaths(home), faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	open.push(engine);
	return { home, folder: realpathSync(mkdtempSync(join(tmpdir(), "piopio-cli-folder-"))) };
}

function capture() {
	const out: string[] = [];
	const err: string[] = [];
	return { out, err, io: { out: (s: string) => void out.push(s), err: (s: string) => void err.push(s) } };
}

test("the command line: ask, a prompt and its options; anything else says how", () => {
	expect(parseArgs(["ask", "Fix the test", "--mode", "auto-edit", "--model", "openrouter/anthropic/claude-sonnet-5.5", "--json", "--cwd", "/tmp"])).toEqual({ prompt: "Fix the test", mode: "auto_edit", model: { provider: "openrouter", id: "anthropic/claude-sonnet-5.5" }, json: true, cwd: "/tmp" });
	expect(parseArgs(["ask", "Hi"], "/here")).toEqual({ prompt: "Hi", cwd: "/here", json: false });
	expect(parseArgs([])).toEqual({ error: expect.stringContaining("Usage: piopio ask") });
	expect(parseArgs(["run", "x"])).toEqual({ error: expect.stringContaining("Unknown command “run”") });
	expect(parseArgs(["ask", "x", "--mode", "yolo"])).toEqual({ error: expect.stringContaining("read-only, ask, auto-edit or full-auto") });
	expect(parseArgs(["ask", "x", "--model", "sonnet"])).toEqual({ error: expect.stringContaining("<provider>/<id>") });
	expect(parseArgs(["ask", "x", "y"])).toEqual({ error: expect.stringContaining("One prompt") });
});

test("ask: a Build conversation in the folder; its answer on stdout, its progress on stderr, 0 when it's done; then it's in the app's list", async () => {
	const { home, folder } = await start();
	const c = capture();
	const code = await ask({ prompt: "write: notes.md | hello\nSay hi.", cwd: folder, mode: "auto_edit", json: false }, { ...c.io, home });
	expect(code).toBe(0);
	expect(readFileSync(join(folder, "notes.md"), "utf8")).toBe("hello");
	expect(c.out.join("")).toContain("Echo: write: notes.md | hello");
	expect(c.err.join("")).toMatch(/Piopio · ses_\w+ in /);
	expect(c.err.join("")).toContain("· write notes.md");
}, 30_000);

test("nobody to approve: a call that would ask is refused and said so; --json gives the events and a result line", async () => {
	const { home, folder } = await start();
	const c = capture();
	const code = await ask({ prompt: "write: secret.txt | x", cwd: folder, mode: "ask", json: true }, { ...c.io, home });
	expect(code).toBe(0);
	expect(existsSync(join(folder, "secret.txt"))).toBe(false);
	expect(c.err.join("")).toContain("Refused (needs your OK): Write a file: secret.txt");
	const lines = c.out.join("").trim().split("\n").map((l) => JSON.parse(l) as { type: string; status?: string; events?: { item?: { tool?: string; output?: string } }[] });
	expect(lines.at(-1)).toMatchObject({ type: "result", status: "done" });
	const write = lines.flatMap((l) => l.events ?? []).map((e) => e.item).filter((i) => i?.tool === "write").at(-1);
	expect(write?.output).toContain(HEADLESS_DENIAL);
}, 30_000);

test("no engine: it says so and exits 3, without starting the app's", async () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-cli-none-")));
	const c = capture();
	expect(await ask({ prompt: "Hi", cwd: home, json: false }, { ...c.io, home })).toBe(3);
	expect(c.err.join("")).toContain("Piopio's engine isn't running.");
});

// list, read, send and wait (spec 41 MS4): following your conversations from a script.

test("the follow commands' lines", () => {
	expect(parseFollow(["list", "--project", "shop", "--json"])).toEqual({ command: "list", project: "shop", json: true });
	expect(parseFollow(["read", "ses_1", "--last"])).toEqual({ command: "read", id: "ses_1", last: true, json: false });
	expect(parseFollow(["send", "ses_1", "and the docs", "--wait", "--timeout", "30"])).toEqual({ command: "send", id: "ses_1", text: "and the docs", wait: true, timeout: 30, json: false });
	expect(parseFollow(["wait", "ses_1"])).toEqual({ command: "wait", id: "ses_1", timeout: 600, json: false });
	expect(parseFollow(["send", "ses_1"])).toEqual({ error: expect.stringContaining("One message") });
	expect(parseFollow(["wait"])).toEqual({ error: expect.stringContaining("Which conversation") });
	expect(parseFollow(["ask", "x"])).toBeUndefined();
	expect(parseArgs(["ask", "x", "--project", "shop", "--wait"], "/here")).toEqual({ prompt: "x", cwd: "/here", project: "shop", json: false });
});

test("ask in a project by name, then list, read, send --wait and wait follow it; a command that needs you exits 4", async () => {
	const { home, folder } = await start();
	const { TestClient } = await import("./client.js");
	const client = await TestClient.connect(enginePaths(home).socket);
	await client.call("engine.hello", { token: readFileSync(enginePaths(home).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	const { project } = await client.call("projects.add", { path: folder });
	client.close();
	const first = capture();
	expect(await ask({ prompt: "Say hi.", cwd: "/", project: project.name, mode: "ask", json: false }, { ...first.io, home })).toBe(0);
	const id = /Piopio · (ses_\w+) in (.+)/.exec(first.err.join(""))!;
	expect(id[2]).toBe(folder);

	const listed = capture();
	expect(await follow({ command: "list", project: project.name, json: true }, { ...listed.io, home })).toBe(0);
	expect(JSON.parse(listed.out.join(""))).toEqual([expect.objectContaining({ id: id[1], project: project.name })]);
	const read = capture();
	expect(await follow({ command: "read", id: id[1]!, last: true, json: false }, { ...read.io, home })).toBe(0);
	expect(read.out.join("")).toContain("Echo: Say hi.");

	const sent = capture();
	expect(await follow({ command: "send", id: id[1]!, text: "And again.", wait: true, timeout: 30, json: false }, { ...sent.io, home })).toBe(0);
	expect(sent.out.join("")).toContain("Echo: And again.");
	// A write in Ask waits for you in the app: wait says what for and exits 4.
	const asks = capture();
	expect(await follow({ command: "send", id: id[1]!, text: "write: x.txt | y", wait: true, timeout: 30, json: false }, { ...asks.io, home })).toBe(4);
	expect(asks.err.join("")).toContain("Needs you in Piopio: Write a file");
	const again = capture();
	expect(await follow({ command: "wait", id: id[1]!, timeout: 1, json: true }, { ...again.io, home })).toBe(4);
	expect(await follow({ command: "read", id: "ses_nope", last: false, json: false }, { ...capture().io, home })).toBe(2);
}, 60_000);
