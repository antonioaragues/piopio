import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { ask, HEADLESS_DENIAL, parseArgs } from "../src/cli.js";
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
