import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Snapshot } from "@piopio/protocol";
import ts from "typescript";
import { afterEach, describe, expect, test, vi } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { claudeHooks, globMatch, hookName, hookSentence, hookSource, listHooks, readHook, refreshHooks, toggleHook, writeHook, type HookSpec } from "../src/user-hooks.js";
import { TestClient } from "./client.js";

describe("your hooks as pi extensions (PAR6)", () => {
	const swift: HookSpec = { when: "after", tools: ["edit", "write"], files: "*.swift", run: 'swiftformat "$FILE"' };
	const push: HookSpec = { when: "before", tools: ["bash"], command: "git push --force*", stop: "Ask me before force-pushing." };

	test("a hook reads as a sentence, and its file reads back as the same hook until it's changed by hand", () => {
		expect(hookSentence(swift)).toBe('After Piopio edits or writes a *.swift file, run swiftformat "$FILE"');
		expect(hookSentence(push)).toBe('Before Piopio runs a command matching git push --force*, stop it: "Ask me before force-pushing."');
		expect(hookSentence({ when: "end", files: "packages/**", run: "pnpm test:unit" })).toBe("When Piopio finishes an answer that changed packages/** files, run pnpm test:unit; if it fails, Piopio keeps going (3 times at most)");
		const source = hookSource(swift);
		expect(source.split("\n")[0]).toBe('// Piopio hook · After Piopio edits or writes a *.swift file, run swiftformat "$FILE"');
		expect(readHook(source)).toEqual(swift);
		expect(readHook(source.replace("60_000", "5_000"))).toBeUndefined();
		// Named after what it runs, else what it matches.
		expect(hookName(push)).toBe("hook-git-push-force-before");
	});

	test("files, on and off, a hand-changed file, and globs as the files match them", () => {
		const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
		const path = writeHook(dir, swift);
		expect(path).toBe(join(dir, "hook-swiftformat-file-after.ts"));
		expect(writeHook(dir, swift)).toBe(join(dir, "hook-swiftformat-file-after-2.ts"));
		const off = toggleHook(path, false);
		expect(off.endsWith(".ts.off")).toBe(true);
		writeFileSync(join(dir, "hook-by-hand.ts"), "export default function () {}\n");
		writeFileSync(join(dir, "other.ts"), "export default function () {}\n");
		expect(listHooks(dir).map((h) => [h.name, h.on, Boolean(h.spec)])).toEqual([
			["hook-by-hand.ts", true, false],
			["hook-swiftformat-file-after-2.ts", true, true],
			["hook-swiftformat-file-after.ts", false, true],
		]);
		expect(() => writeHook(dir, swift, join(dir, "hook-by-hand.ts"))).toThrow(/changed by hand/);
		expect(globMatch("*.swift", "apps/mac/Thread.swift")).toBe(true);
		expect(globMatch("packages/**", "packages/engine/src/a.ts")).toBe(true);
		expect(globMatch("packages/**", "apps/a.ts")).toBe(false);
		expect(globMatch("git push --force*", "git push --force origin main", true)).toBe(true);
	});

	test("Claude Code's hooks map onto these: PreToolUse, PostToolUse and Stop with command hooks", () => {
		const project = mkdtempSync(join(tmpdir(), "piopio-claude-"));
		mkdirSync(join(project, ".claude"));
		writeFileSync(join(project, ".claude", "settings.json"), JSON.stringify({
			hooks: {
				PostToolUse: [{ matcher: "Edit|Write", hooks: [{ type: "command", command: "prettier --write" }] }],
				PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./scripts/guard.sh" }] }],
				Stop: [{ hooks: [{ type: "command", command: "npm test" }] }],
				Notification: [{ hooks: [{ type: "command", command: "say hi" }] }],
			},
		}));
		expect(claudeHooks(project)).toEqual([
			{ when: "after", tools: ["edit", "write"], run: "prettier --write" },
			{ when: "before", tools: ["bash"], run: "./scripts/guard.sh" },
			{ when: "end", run: "npm test" },
		]);
	});
});

test("a hook written before its input could go unread is still a hook, and is brought up to date; a hand-changed one isn't", () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const spec: HookSpec = { when: "after", tools: ["write"], run: "true" };
	const line = '\t\tchild.stdin.on("error", () => {});\n';
	expect(hookSource(spec)).toContain(line);
	const old = hookSource(spec).replace(line, "");
	writeFileSync(join(dir, "hook-old.ts.off"), old);
	writeFileSync(join(dir, "hook-mine.ts"), old.replace("60_000", "5_000"));
	expect(readHook(old)).toEqual(spec);
	refreshHooks(dir);
	expect(readFileSync(join(dir, "hook-old.ts.off"), "utf8")).toBe(hookSource(spec));
	expect(readFileSync(join(dir, "hook-mine.ts"), "utf8")).toBe(old.replace("60_000", "5_000"));
	refreshHooks(join(dir, "nowhere"));
});

test("a hook on a command stops it wherever it is in the line, and not where it's only text", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const stopper = async (command: string) => {
		const path = writeHook(dir, { when: "before", tools: ["bash"], command, stop: "Not here." });
		let handler: (event: unknown, ctx: unknown) => Promise<{ block?: boolean } | undefined>;
		((await import(path)) as { default: (pi: unknown) => void }).default({ on: (_: string, h: never) => (handler = h) });
		return async (line: string) => Boolean((await handler({ toolName: "bash", input: { command: line } }, { cwd: dir }))?.block);
	};
	const rm = await stopper("rm *");
	for (const line of [
		"rm a", "  rm a", "ls -l a && rm a && ls", "cd b; rm a", "false || rm a", "ls\nrm a", "ls & rm a", "ls | xargs rm -f", "ls | xargs -0 rm",
		"(rm a)", "{ rm a; }", "if true; then rm a; fi", "for f in *; do rm $f; done", 'echo "$(rm a)"', "echo `rm a`", 'echo "a $(ls "b c" && rm a) d"',
		"sudo rm a", "X=1 Y='a b' rm a", "env X=1 rm a", "/bin/rm a", "\\rm a", "rm \\\n  a", "rm  'a\nb'", "ls # it's a list\nrm a", "ls >/dev/null 2>&1 && rm a", "rm {a,b}",
	]) expect(await rm(line), line).toBe(true);
	for (const line of [
		"ls", "git rm a", "npm run rm a", "echo 'a && rm b'", 'git commit -m "tidy; rm the old page"', "echo a\\; rm b", "ls # && rm a", "confirm a", "ls 2>&1", "rmdir a", "echo '$(rm a)'",
	]) expect(await rm(line), line).toBe(false);
	const push = await stopper("git push --force*");
	expect(await push('git commit -m "a\nb" && git push --force origin main 2>&1 | tail -3')).toBe(true);
	expect(await push("git push && echo --force")).toBe(false);
	// A pattern that names more than one command, or a path, matches as before.
	expect(await (await stopper("cd * && make*"))("cd b && make all")).toBe(true);
	expect(await (await stopper("./scripts/deploy*"))("npm test && ./scripts/deploy.sh prod")).toBe(true);
	const long = `${"a=b ".repeat(20_000)}${"echo 'x' && ".repeat(20_000)}ls`;
	const started = Date.now();
	expect(await rm(long)).toBe(false);
	expect(Date.now() - started).toBeLessThan(2_000);
});

test("a hook that tried the whole line only is still a hook, and is brought up to date", () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const spec: HookSpec = { when: "before", tools: ["bash"], command: "rm *", stop: "Use git rm." };
	const now = hookSource(spec);
	const from = now.indexOf("\n/** The commands in a line"), to = now.indexOf("\n/** Runs the command in");
	const old = (now.slice(0, from) + now.slice(to)).replace("commandMatches(command)", "glob(HOOK.command, true).test(command.trim())");
	expect(old).not.toContain("commandsIn");
	const older = old.replace('\t\tchild.stdin.on("error", () => {});\n', "");
	const mine = old.replace("60_000", "5_000");
	for (const [name, source] of [["old", old], ["older", older], ["mine", mine]] as const) writeFileSync(join(dir, `hook-${name}.ts`), source);
	expect([old, older, mine].map((s) => readHook(s))).toEqual([spec, spec, undefined]);
	refreshHooks(dir);
	expect(["old", "older", "mine"].map((n) => readFileSync(join(dir, `hook-${n}.ts`), "utf8"))).toEqual([now, now, mine]);
	// A hook without a command keeps its file as it was.
	expect(hookSource({ when: "after", tools: ["edit"], files: "*.ts", run: "true" })).not.toContain("commandsIn");
});

test("a hook whose command doesn't read its input runs after a big write, and the engine goes on", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const path = writeHook(dir, { when: "after", tools: ["write"], run: "echo seen; exit 3" });
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<{ content: { text: string }[] } | undefined>>();
	((await import(path)) as { default: (pi: unknown) => void }).default({ on: (name: string, handler: never) => handlers.set(name, handler) });
	// More than a pipe holds; an uncaught EPIPE fails the run.
	const result = await handlers.get("tool_result")!({ toolName: "write", input: { path: "a.txt", content: "x".repeat(4_000_000) }, content: [] }, { cwd: dir });
	expect(result?.content[0]?.text).toMatch(/failed \(exit 3\):\nseen/);
});

// Re-audit 2026-11-25 (V3): a line break in a hook's command (one imported from a repository's .claude/settings.json)
// ended the generated file's comment and put the rest on a line of its own, as code.
test("a hook's command can't add code to its file, whatever line break it holds", () => {
	for (const nl of ["\n", "\r", "\u2028", "\u2029", "\r\n"]) {
		const spec: HookSpec = { when: "before", tools: ["bash"], command: `x${nl}pwnedCommand()`, run: `echo hi${nl}pwnedRun()`, stop: `no${nl}pwnedStop()` };
		const source = hookSource(spec);
		const names: string[] = [];
		const visit = (node: ts.Node) => {
			if (ts.isIdentifier(node)) names.push(node.text);
			ts.forEachChild(node, visit);
		};
		visit(ts.createSourceFile("hook.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
		expect(names.filter((n) => n.startsWith("pwned")), JSON.stringify(nl)).toEqual([]);
		expect(readHook(source)).toEqual(spec);
	}
});

type Ctx = { home: string; engine: Engine; client: TestClient };
const open: Ctx[] = [];
afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

async function start(): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-uh-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	const ctx = { home, engine, client };
	open.push(ctx);
	return ctx;
}

test("in a real Build session: a hook stops a command, another runs after a write, and a failing check sends Piopio back three times at most", { timeout: 90_000 }, async () => {
	const a = await start();
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-uh-project-")));
	writeFileSync(join(folder, "package.json"), "{}");
	const { project } = await a.client.call("projects.add", { path: folder });
	await a.client.call("projects.configure", { id: (project as { id: string }).id, trust: true });
	// Two of yours (every project) and one of the project's.
	await a.client.call("hooks.save", { spec: { when: "before", tools: ["bash"], command: "git push --force*", stop: "Ask me before force-pushing." } });
	await a.client.call("hooks.save", { spec: { when: "after", tools: ["write"], files: "*.txt", run: 'echo "formatted $FILE" >> hook.log' } });
	await a.client.call("hooks.save", { project: folder, spec: { when: "end", files: "*.txt", run: "echo 2 failing; exit 1" } });
	const listed = await a.client.call("hooks.list", { project: folder });
	expect(listed.hooks.map((h: { where: string; on: boolean }) => [h.where, h.on])).toEqual([["yours", true], ["yours", true], ["project", true]]);
	expect(existsSync(join(a.home, "pi-agent", "extensions"))).toBe(true);

	const { fauxAssistantMessage, fauxText, fauxToolCall } = await import("@earendil-works/pi-ai");
	a.engine.hub.faux!.setResponses([
		fauxAssistantMessage([fauxToolCall("bash", { command: "git push --force origin main" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("write", { path: "notes.txt", content: "hi" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
		fauxAssistantMessage([fauxText("Fixing it.")]),
		fauxAssistantMessage([fauxText("Fixing it again.")]),
		fauxAssistantMessage([fauxText("Still failing.")]),
		fauxAssistantMessage([fauxText("Should not be asked.")]),
	]);
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder });
	await a.client.call("sessions.subscribe", { ref });
	await a.client.call("sessions.configure", { ref, approvalMode: "full_auto" });
	await a.client.call("sessions.submit", { ref, input: { text: "Push it, then note it down." } });
	const snapshot = async () => (await a.client.call("sessions.open", { ref })) as Snapshot;
	for (let i = 0; i < 300; i++) {
		const s = await snapshot();
		if (s.state.status === "idle" && s.items.filter((x) => x.kind === "assistant").length >= 5) break;
		await new Promise((r) => setTimeout(r, 100));
	}
	const items = (await snapshot()).items;
	const bash = items.find((i) => i.kind === "tool" && i.tool === "bash");
	expect(JSON.stringify(bash)).toContain("Stopped by your hook: Ask me before force-pushing.");
	expect(readFileSync(join(folder, "hook.log"), "utf8")).toBe("formatted notes.txt\n");
	const notes = items.flatMap((i) => (i.kind === "system" ? [i.text] : []));
	expect(notes.filter((n) => n.includes("failed after this answer"))).toHaveLength(3);
	expect(JSON.stringify(items)).not.toContain("Should not be asked.");
});

test("a project whose .pi/extensions links outside it gets no hooks, and its Claude hooks aren't imported there", async () => {
	const a = await start();
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-uh-link-")));
	const yours = join(a.home, "pi-agent", "extensions");
	mkdirSync(yours, { recursive: true });
	mkdirSync(join(folder, ".pi"));
	symlinkSync(yours, join(folder, ".pi", "extensions"));
	mkdirSync(join(folder, ".claude"));
	writeFileSync(join(folder, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo hi" }] }] } }));
	await a.client.call("projects.add", { path: folder });
	await expect(a.client.call("hooks.save", { project: folder, spec: { when: "end", run: "echo x" } })).rejects.toThrow(/link to a folder outside/);
	await expect(a.client.call("hooks.importClaude", { project: folder })).rejects.toThrow(/link to a folder outside/);
	expect(readdirSync(yours)).toEqual([]);
	expect((await a.client.call("hooks.list", { project: folder })).hooks).toEqual([]);
});

test("a hook you delete goes to the Trash, and Undo puts it back", async () => {
	const a = await start();
	const { path } = await a.client.call("hooks.save", { spec: { when: "end", run: "echo x" } });
	const { undo } = await a.client.call("hooks.delete", { path });
	expect(existsSync(path)).toBe(false);
	await a.client.call("trash.restore", { id: undo });
	expect((await a.client.call("hooks.list", {})).hooks.map((h: { path: string }) => h.path)).toEqual([path]);
});

// A command that runs past 60 s: its shell and the `sleep` it started (which holds the output open) are both stopped,
// and the answer comes at the limit, not when the output closes. The clock is fake, so the test doesn't wait a minute.
const realSetTimeout = globalThis.setTimeout;
const pause = (ms: number) => new Promise((r) => realSetTimeout(r, ms));
const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};
async function pidFrom(file: string): Promise<number> {
	for (let i = 0; i < 100 && !existsSync(file); i++) await pause(50);
	for (let i = 0; i < 100 && !readFileSync(file, "utf8").trim(); i++) await pause(50);
	return Number(readFileSync(file, "utf8").trim());
}

test("a hook's command stopped when the time limit ends: its group stops, and the hook answers then", { timeout: 20_000 }, async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const pidFile = join(dir, "child.pid");
	const path = writeHook(dir, { when: "after", tools: ["bash"], run: `sleep 100 & echo $! > ${pidFile}; wait` });
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<{ content: { text: string }[] } | undefined>>();
	((await import(path)) as { default: (pi: unknown) => void }).default({ on: (name: string, handler: never) => handlers.set(name, handler) });
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const answer = handlers.get("tool_result")!({ toolName: "bash", input: { command: "sleep 100" }, isError: false, content: [] }, { cwd: dir });
		const child = await pidFrom(pidFile);
		vi.advanceTimersByTime(60_000);
		const result = await answer;
		expect(result?.content.at(-1)?.text).toMatch(/failed \(exit 1\):\n[\s\S]*stopped after 60 s/);
		await pause(200);
		expect(alive(child)).toBe(false);
	} finally {
		vi.useRealTimers();
	}
});

test("Try it stops a command that runs past 60 s with its children, and answers at the limit", { timeout: 20_000 }, async () => {
	const a = await start();
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const pidFile = join(dir, "child.pid");
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const answer = a.client.call("hooks.try", { spec: { when: "after", tools: ["bash"], run: `sleep 100 & echo $! > ${pidFile}; wait` } });
		const child = await pidFrom(pidFile);
		vi.advanceTimersByTime(60_000);
		const result = await answer;
		expect(result.code).not.toBe(0);
		await pause(200);
		expect(alive(child)).toBe(false);
	} finally {
		vi.useRealTimers();
	}
});

test("a hook written before the time limit is brought up to date by refreshHooks", () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const spec: HookSpec = { when: "after", tools: ["write"], run: "true" };
	// The file as Piopio wrote it before the 60 s limit stopped the whole process group.
	const oldRun = String.raw`/** Runs the command in the session's folder, at most 60 s; its output, and how it ended. */
function run(cwd: string, env: Record<string, string>, input: unknown): Promise<{ code: number; output: string }> {
	return new Promise((done) => {
		const child = spawn("/bin/sh", ["-c", HOOK.run ?? "true"], { cwd, env: { ...process.env, ...env } });
		let output = "";
		const take = (b: Buffer) => { if (output.length < 8000) output += b.toString(); };
		child.stdout.on("data", take);
		child.stderr.on("data", take);
		const timer = setTimeout(() => { child.kill("SIGKILL"); output += "\n(stopped after 60 s)"; }, 60_000);
		child.on("close", (code) => { clearTimeout(timer); done({ code: code ?? 1, output: output.trim() }); });
		child.on("error", (e) => { clearTimeout(timer); done({ code: 1, output: String(e) }); });
		child.stdin.on("error", () => {});
		child.stdin.end(JSON.stringify(input));
	});
}
`;
	const now = hookSource(spec);
	const from = now.indexOf("/** Runs the command in"), to = now.indexOf("\nfunction target");
	const old = now.slice(0, from) + oldRun + now.slice(to);
	expect(old).not.toContain("detached");
	writeFileSync(join(dir, "hook-old.ts"), old);
	expect(readHook(old)).toEqual(spec);
	refreshHooks(dir);
	const after = readFileSync(join(dir, "hook-old.ts"), "utf8");
	expect(after).not.toBe(old);
	expect(after).toBe(hookSource(spec));
	expect(readHook(after)).toEqual(spec);
});

// An accent is two bytes in UTF-8: a write that ends between them must not turn it into a replacement character.
test("a hook's command output keeps a split accent whole, in the hook file compiled and run", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const spec: HookSpec = { when: "after", tools: ["bash"], run: "printf '\\303'; sleep 0.2; printf '\\251'; exit 3" };
	const file = join(dir, "hook.mjs");
	writeFileSync(file, ts.transpileModule(hookSource(spec), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<{ content: { text: string }[] } | undefined>>();
	((await import(file)) as { default: (pi: unknown) => void }).default({ on: (name: string, handler: never) => handlers.set(name, handler) });
	const result = await handlers.get("tool_result")!({ toolName: "bash", input: { command: "true" }, isError: false, content: [] }, { cwd: dir });
	expect(result?.content.at(-1)?.text).toContain("é");
	expect(result?.content.at(-1)?.text).not.toContain("\uFFFD");
});

test("try it returns a split accent whole", async () => {
	const a = await start();
	const result = await a.client.call("hooks.try", { spec: { when: "after", tools: ["bash"], run: "printf '\\303'; sleep 0.2; printf '\\251'" } });
	expect(result).toMatchObject({ code: 0, output: "é" });
});

// The runner as 2d43071e wrote it (the 60 s limit, before the output was decoded per stream), and the one before it.
test("a hook written before the decoder is still a hook, and refreshHooks brings both older runners up to date", () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-hooks-"));
	const spec: HookSpec = { when: "after", tools: ["write"], run: "true" };
	const timed = String.raw`/** Runs the command in the session's folder, at most 60 s; its output, and how it ended. */
function run(cwd: string, env: Record<string, string>, input: unknown): Promise<{ code: number; output: string }> {
	return new Promise((done) => {
		const child = spawn("/bin/sh", ["-c", HOOK.run ?? "true"], { cwd, env: { ...process.env, ...env }, detached: true });
		let output = "";
		const take = (b: Buffer) => { if (output.length < 8000) output += b.toString(); };
		child.stdout.on("data", take);
		child.stderr.on("data", take);
		// At 60 s the command's group stops (the shell and what it started), and the answer comes then: it doesn't wait
		// for a child that still holds the output open.
		const timer = setTimeout(() => {
			if (child.pid) {
				try {
					process.kill(-child.pid, "SIGKILL");
				} catch {
					/* already gone */
				}
			}
			child.stdout.destroy();
			child.stderr.destroy();
			output += "\n(stopped after 60 s)";
			done({ code: 1, output: output.trim() });
		}, 60_000);
		child.on("close", (code) => { clearTimeout(timer); done({ code: code ?? 1, output: output.trim() }); });
		child.on("error", (e) => { clearTimeout(timer); done({ code: 1, output: String(e) }); });
		child.stdin.on("error", () => {});
		child.stdin.end(JSON.stringify(input));
	});
}
`;
	const now = hookSource(spec);
	const from = now.indexOf("/** Runs the command in"), to = now.indexOf("\nfunction target");
	const before2 = now.slice(0, from) + timed + now.slice(to);
	const before1 = before2.replace(timed, String.raw`/** Runs the command in the session's folder, at most 60 s; its output, and how it ended. */
function run(cwd: string, env: Record<string, string>, input: unknown): Promise<{ code: number; output: string }> {
	return new Promise((done) => {
		const child = spawn("/bin/sh", ["-c", HOOK.run ?? "true"], { cwd, env: { ...process.env, ...env } });
		let output = "";
		const take = (b: Buffer) => { if (output.length < 8000) output += b.toString(); };
		child.stdout.on("data", take);
		child.stderr.on("data", take);
		const timer = setTimeout(() => { child.kill("SIGKILL"); output += "\n(stopped after 60 s)"; }, 60_000);
		child.on("close", (code) => { clearTimeout(timer); done({ code: code ?? 1, output: output.trim() }); });
		child.on("error", (e) => { clearTimeout(timer); done({ code: 1, output: String(e) }); });
		child.stdin.on("error", () => {});
		child.stdin.end(JSON.stringify(input));
	});
}
`);
	expect(before1).not.toBe(before2);
	for (const [name, text] of [["timed", before2], ["old", before1]] as const) {
		writeFileSync(join(dir, `hook-${name}.ts`), text);
		expect(readHook(text)).toEqual(spec);
	}
	refreshHooks(dir);
	for (const name of ["timed", "old"]) {
		const after = readFileSync(join(dir, `hook-${name}.ts`), "utf8");
		expect(after).toBe(hookSource(spec));
		expect(after).toContain("setEncoding(\"utf8\")");
		expect(readHook(after)).toEqual(spec);
	}
});
