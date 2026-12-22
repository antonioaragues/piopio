/**
 * Handing work to another agent (docs/spec/60, HW-0): a Build conversation on any agent gives a read-only piece to
 * another with `task`, and hears back. Against the pretend Claude Code and ACP agents.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContainerRef, SessionSummary, Snapshot } from "@piopio/protocol";
import { readOnlyRefuses } from "../src/runtimes/claude-code.js";
import { afterEach, beforeAll, expect, test } from "vitest";
import { agentModelNamed } from "../src/coding-agents.js";
import { enginePaths } from "../src/paths.js";
import { billedPerUse } from "../src/providers.js";
import { CodingAgentRuntime } from "../src/runtimes/coding-agent-runtime.js";
import { fakeQueryOptions } from "../src/runtimes/claude-code-fake.js";
import { innerOf } from "../src/runtimes/segments.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

type Ctx = { home: string; engine: Engine; client: TestClient; folder: string };
const open: Ctx[] = [];

beforeAll(() => {
	process.env.PIOPIO_FAKE_CLAUDE_CODE = "1";
	process.env.PIOPIO_FAKE_ACP = "1";
});
afterEach(async () => {
	for (const c of open.splice(0)) {
		c.client.close();
		await c.engine.stop();
	}
});

async function start(): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-hw-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-hw-project-")));
	writeFileSync(join(folder, "package.json"), "{}");
	const { project } = await client.call("projects.add", { path: folder });
	await client.call("projects.configure", { id: project.id, trust: true, network: "open" });
	const ctx = { home, engine, client, folder };
	open.push(ctx);
	return ctx;
}

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 30_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 2000)}`);
		await new Promise((r) => setTimeout(r, 60));
	}
}

const CLAUDE = { provider: "claude-code", id: "opus" };
const CODEX = { provider: "codex-cli", id: "gpt-6.2-sol" };
const AGY = { provider: "antigravity-cli", id: "gemini-4-neon" };
const build = async (c: Ctx, model?: { provider: string; id: string }) => ((await c.client.call("sessions.create", { kind: "build", cwd: c.folder, approvalMode: "full_auto", ...(model ? { model } : {}) })) as { ref: ContainerRef }).ref;
const snap = (c: Ctx, ref: ContainerRef) => c.client.call("sessions.open", { ref }) as Promise<Snapshot>;
const say = (c: Ctx, ref: ContainerRef, text: string) => c.client.call("sessions.submit", { ref, input: { text } });
const task = (args: Record<string, unknown>) => `call: task | ${JSON.stringify({ description: "Look at it", prompt: "what do you think?", ...args })}`;
const kids = async (c: Ctx, parent: ContainerRef) => ((await c.client.call("sessions.list", { kind: "build" })) as { sessions: SessionSummary[] }).sessions.filter((s) => s.parent?.id === parent.id);
const reports = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "user" && i.text.startsWith("[Task]") ? [i.text] : []));
/** The child's report arrived and nothing runs. */
const settled = (c: Ctx, ref: ContainerRef) => until(() => snap(c, ref), (s) => reports(s).length === 1 && s.state.status === "idle");
const taskCall = (s: Snapshot) => s.items.find((i) => i.kind === "tool" && i.tool === "task") as { status: string; output?: string; details?: { sessionId?: string; status?: string } } | undefined;

test.each([
	["Claude Code", CLAUDE, "codex", "Codex", "codex-cli"],
	["Codex", CODEX, "antigravity", "Antigravity", "antigravity-cli"],
	["Antigravity", AGY, "claude", "Claude Code", "claude-code"],
	["Piopio's agent", undefined, "antigravity", "Antigravity", "antigravity-cli"],
] as const)("from %s to another agent: a row, a read-only child, and its answer back", async (_from, model, agent, name, provider) => {
	const c = await start();
	const ref = await build(c, model);
	await say(c, ref, task({ agent }));
	const after = await until(() => snap(c, ref), (s) => reports(s).length === 1 && s.state.status === "idle");
	const [child] = await kids(c, ref);
	expect(child).toMatchObject({ title: "Look at it", model: { provider }, approvalMode: "read_only", parent: { agent: name, state: "done" } });
	// The transcript's row knows its subagent, whoever runs the conversation.
	expect(taskCall(after)).toMatchObject({ status: "done", output: expect.stringContaining(`Started ${child!.ref.id}`), details: { sessionId: child!.ref.id, status: "started" } });
	expect(reports(after)[0]).toContain("finished.");
	expect(reports(after)[0]).toContain("what do you think?");
}, 60_000);

test("a child that's asked to write in Read only doesn't, though its parent has Full access", async () => {
	const c = await start();
	for (const [model, agent] of [[CODEX, "claude"], [CLAUDE, "codex"], [CLAUDE, "antigravity"]] as const) {
		const ref = await build(c, model);
		await say(c, ref, task({ agent, prompt: "write: made.txt | no" }));
		await settled(c, ref);
		expect(existsSync(join(c.folder, "made.txt")), agent).toBe(false);
	}
}, 60_000);

test("in Read only, a reviewer's commands that only read run, and the rest are refused, without asking", async () => {
	const c = await start();
	for (const [model, agent] of [[CODEX, "antigravity"], [CODEX, "claude"]] as const) {
		const ref = await build(c, model);
		const commands = ['git status -s && echo "--- DIFF ---" && git diff', "git diff > out.txt", "npm test", "cat ~/.ssh/id_ed25519", "git diff --ext-diff"];
		await say(c, ref, task({ agent, prompt: commands.map((x) => `$ ${x}`).join("\n") }));
		await settled(c, ref);
		const child = await snap(c, (await kids(c, ref))[0]!.ref);
		expect(child.items.flatMap((i) => (i.kind === "tool" ? [[(i.args as { command: string }).command, i.status]] : []))).toEqual(commands.map((x, i) => [x, i === 0 ? "done" : "error"]));
	}
}, 60_000);

test("each agent is offered the others and never itself; a child and a chat get no task", async () => {
	const c = await start();
	const tools = async (ref: ContainerRef) => {
		const entry = (c.engine.sessions as unknown as { entries: Map<string, unknown> }).entries.get(ref.id);
		const { collectTools } = await import("../src/runtimes/claude-code-tools.js");
		return collectTools((c.engine.sessions as unknown as { piopioTools(e: unknown, ask: unknown): never[] }).piopioTools(entry, async () => undefined)).tools;
	};
	const agents = async (ref: ContainerRef) => {
		const t = (await tools(ref)).find((x) => x.name === "task")!;
		const p = t.parameters as { properties: { agent: { anyOf: { const: string }[] }; wait?: unknown }; required: string[] };
		expect(p.required).toContain("agent");
		expect(p.properties.wait).toBeUndefined();
		return p.properties.agent.anyOf.map((x) => x.const);
	};
	const claude = await build(c, CLAUDE);
	expect(await agents(claude)).toEqual(["piopio", "codex", "antigravity"]);
	expect(await agents(await build(c, CODEX))).toEqual(["piopio", "claude", "antigravity"]);
	expect(await agents(await build(c, AGY))).toEqual(["piopio", "claude", "codex"]);
	const chat = ((await c.client.call("sessions.create", { kind: "thread", model: CLAUDE })) as { ref: ContainerRef }).ref;
	expect((await tools(chat)).map((t) => t.name)).not.toContain("task");
	await say(c, claude, task({ agent: "codex" }));
	const [child] = await until(() => kids(c, claude), (k) => k.length === 1);
	expect((await tools(child!.ref)).map((t) => t.name)).not.toContain("task");
	await settled(c, claude);
}, 60_000);

test("Piopio's agent from a coding agent runs on a provider's model, never on the parent's", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	await say(c, ref, task({ agent: "piopio", prompt: "hello" }));
	await settled(c, ref);
	expect((await kids(c, ref))[0]).toMatchObject({ model: { provider: "faux" }, approvalMode: "read_only", parent: { agent: "Piopio" } });
}, 60_000);

test("a model is found by name within that agent; one it doesn't have is refused with why", async () => {
	const c = await start();
	const ref = await build(c, CODEX);
	await say(c, ref, task({ agent: "claude", model: "Sonnet 5.5" }));
	await settled(c, ref);
	expect((await kids(c, ref))[0]!.model).toEqual({ provider: "claude-code", id: "sonnet" });
	const other = await build(c, CODEX);
	await say(c, other, task({ agent: "claude", model: "gpt-9" }));
	const s = await until(() => snap(c, other), (x) => x.state.status === "idle" && Boolean(taskCall(x)?.output));
	expect(taskCall(s)!.output).toContain("Claude Code has no model called “gpt-9”");
	expect(await kids(c, other)).toEqual([]);
	// Antigravity doesn't report a tool's result: the card still says why.
	const agy = await build(c, AGY);
	await say(c, agy, task({ agent: "claude", model: "gpt-9" }));
	expect(taskCall(await until(() => snap(c, agy), (x) => x.state.status === "idle" && taskCall(x)?.status === "error"))!.output).toContain("no model called “gpt-9”");
	const models = [{ provider: "claude-code", id: "opus", name: "Opus 5.5" }, { provider: "claude-code", id: "opus[1m]", name: "Opus 5.5 (1M)" }, { provider: "x", id: "haiku", name: "Haiku" }];
	expect(agentModelNamed("claude", "opus", models)?.id).toBe("opus");
	expect(agentModelNamed("claude", "1m", models)?.id).toBe("opus[1m]");
	expect(agentModelNamed("claude", "5.5", models)).toBeUndefined();
	expect(agentModelNamed("claude", "haiku", models)).toBeUndefined();
}, 60_000);

test("an agent that can't start is a failure the parent hears about, with the reason", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	// Filtered after the parent started: a coding agent doesn't start there (39 §6).
	const { projects } = (await c.client.call("projects.list")) as { projects: { id: string; path: string }[] };
	await say(c, ref, "hi");
	await until(() => snap(c, ref), (s) => s.state.status === "idle" && s.items.length > 1);
	await c.client.call("projects.configure", { id: projects.find((p) => p.path === c.folder)!.id, network: "filtered" });
	await say(c, ref, task({ agent: "codex" }));
	const s = await settled(c, ref);
	expect(reports(s)[0]).toContain("failed.");
	expect(reports(s)[0]).toMatch(/network/i);
	expect((await kids(c, ref))[0]!.parent!.state).toBe("failed");
}, 60_000);

test("one at its plan's limit fails with what it said about it, not \"Internal error\" alone", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	await say(c, ref, task({ agent: "codex", prompt: "limit!" }));
	const s = await settled(c, ref);
	expect(reports(s)[0]).toContain("failed.");
	expect(reports(s)[0]).toContain("Try again at 1:58 PM.");
}, 60_000);

test("a report that doesn't wake a coding agent reaches it with the next message; a collected one leaves its queue", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	const inner = innerOf(await c.engine.sessions.runtime(ref)) as CodingAgentRuntime;
	expect(inner).toBeInstanceOf(CodingAgentRuntime);
	await inner.sideNote("[Side] “Other” (ses_x) finished.", "Message from Other · done");
	await say(c, ref, "and now?");
	const s = await until(() => snap(c, ref), (x) => x.state.status === "idle" && x.items.at(-1)?.kind === "assistant");
	// The agent read it; the transcript shows its line and your words as you wrote them.
	const answer = s.items.at(-1) as { parts: { text: string }[] };
	expect(answer.parts.map((p) => p.text).join("")).toContain("[Side] “Other” (ses_x) finished.");
	expect(s.items.flatMap((i) => (i.kind === "user" ? [i.text] : []))).toEqual(["and now?"]);
	expect(s.items.flatMap((i) => (i.kind === "system" ? [i.text] : []))).toContain("Message from Other · done");

	const q = inner as unknown as { followUps: { text: string; attachments: [] }[] };
	q.followUps = [{ text: "note A\n\nnote B", attachments: [] }, { text: "note C", attachments: [] }];
	expect(await inner.withdrawQueued("note A")).toBe("part");
	expect(await inner.withdrawQueued("note C")).toBe("message");
	expect(await inner.withdrawQueued("note Z")).toBeUndefined();
	expect(q.followUps.map((f) => f.text)).toEqual(["note B"]);
	q.followUps = [];
}, 60_000);

test("a wait past its limit says it's still working, and the result comes back by itself", async () => {
	const c = await start();
	const ref = await build(c);
	await say(c, ref, `call: task | ${JSON.stringify({ description: "Slow", prompt: "$ sleep 3" })}`);
	const [child] = await until(() => kids(c, ref), (k) => k[0]?.parent?.state === "working");
	const waited = await c.engine.sessions.children.waitTasks(ref, [child!.ref.id], undefined, 50);
	expect(waited).toMatchObject([{ status: "working", sessionId: child!.ref.id }]);
	// Stopping a wait doesn't lose it either.
	const stop = new AbortController();
	const stopped = c.engine.sessions.children.waitTasks(ref, [child!.ref.id], stop.signal);
	stop.abort();
	await expect(stopped).rejects.toThrow("Stopped waiting.");
	expect(reports(await settled(c, ref))[0]).toContain("finished.");
}, 60_000);

test("a task that would spend credits asks first; a plan doesn't", async () => {
	expect(["OpenRouter credits", "OpenAI API billing", "Anthropic API via Claude Code", "Acme account"].map(billedPerUse)).toEqual([true, true, true, true]);
	expect(["Claude Pro plan", "ChatGPT subscription", "On this Mac", "Your server", undefined].map(billedPerUse)).toEqual([false, false, false, false, false]);
	const c = await start();
	(c.engine.sessions.children as unknown as { host: { billingOf: () => Promise<string> } }).host.billingOf = async () => "OpenRouter credits";
	const ref = await build(c, CLAUDE);
	await say(c, ref, task({ agent: "piopio" }));
	const asked = await until(() => snap(c, ref), (s) => s.state.prompts.length === 1);
	expect(asked.state.prompts[0]).toMatchObject({ title: "Hand “Look at it” to Piopio's agent? It uses OpenRouter credits." });
	await c.client.call("sessions.respond", { ref, promptId: asked.state.prompts[0]!.id, response: { decision: "deny" } });
	const s = await until(() => snap(c, ref), (x) => x.state.status === "idle");
	expect(taskCall(s)!.output).toContain("didn't allow it");
	expect(await kids(c, ref)).toEqual([]);
	expect(fakeQueryOptions.length).toBeGreaterThan(0);
}, 60_000);

test("Read only on Claude Code: Piopio refuses what may change something, and lets plan mode write its plan", () => {
	const refuses = (tool: string, input: Record<string, unknown>, plans = true) => readOnlyRefuses(tool, input, "/tmp/p", plans, "/Users/x");
	for (const command of ["node stats.js", "npm test", "echo x > a.txt", "git commit -m x"]) expect(refuses("Bash", { command }), command).toBe(true);
	expect(refuses("Monitor", { command: "node stats.js" })).toBe(true);
	expect(refuses("Bash", {})).toBe(true);
	expect(refuses("Bash", { command: "git diff && ls" })).toBe(false);
	expect(refuses("Read", { file_path: "/tmp/p/a" })).toBe(false);
	expect(refuses("Write", { file_path: "/tmp/p/a" })).toBe(true);
	const plan = process.env.CLAUDE_CONFIG_DIR ? `${process.env.CLAUDE_CONFIG_DIR}/plans/a.md` : "/Users/x/.claude/plans/a.md";
	expect(refuses("Write", { file_path: plan })).toBe(false);
	expect(refuses("Write", { file_path: plan }, false)).toBe(true);
	expect(refuses("Write", { file_path: `${plan}/../../settings.json` })).toBe(true);
});

test("ask_agent sends the coding agents' work to task", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	await say(c, ref, `call: ask_agent | ${JSON.stringify({ agent: "Codex", message: "Review it" })}`);
	const s = await until(() => snap(c, ref), (x) => x.state.status === "idle" && x.items.some((i) => i.kind === "tool"));
	expect((s.items.find((i) => i.kind === "tool") as { output?: string }).output).toContain('with `task` and agent "codex"');
}, 30_000);

test("a conversation on a coding agent is told to use task for the others, not their command line", async () => {
	const c = await start();
	for (const [model, other, itself] of [[CODEX, 'Claude Code (agent "claude")', "Codex (agent"], [AGY, 'Codex (agent "codex")', "Antigravity (agent"]] as const) {
		const ref = await build(c, model);
		await say(c, ref, "instructions?");
		const s = await until(() => snap(c, ref), (x) => x.state.status === "idle" && x.items.some((i) => i.kind === "assistant"));
		const said = JSON.stringify(s.items.filter((i) => i.kind === "assistant")).replaceAll('\\"', '"');
		expect(said).toContain(other);
		expect(said).not.toContain(itself);
	}
}, 30_000);
