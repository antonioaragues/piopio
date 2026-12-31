/** Codex through `codex app-server` (docs/spec/70 P1), against the pretend app-server (codex-fake-server.ts). */
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEvent, Snapshot } from "@piopio/protocol";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { CodexAgent, codexBilling } from "../src/codex.js";
import { bareCommand, CODEX_MODES, codexTool } from "../src/runtimes/codex.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

type Ctx = { home: string; engine: Engine; client: TestClient };
const open: Ctx[] = [];

beforeAll(() => {
	process.env.PIOPIO_FAKE_ACP = "1";
});

async function start(home = mkdtempSync(join(tmpdir(), "piopio-codex-"))): Promise<Ctx> {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	const ctx = { home, engine, client };
	open.push(ctx);
	return ctx;
}

async function stop(ctx: Ctx) {
	ctx.client.close();
	await ctx.engine.stop();
	open.splice(open.indexOf(ctx), 1);
}

afterEach(async () => {
	for (const ctx of [...open]) await stop(ctx);
});

type State = Snapshot["state"];
const states = (a: Ctx, sub: string) => a.client.events.filter((n) => n.subscriptionId === sub).flatMap((n) => n.events).filter((e): e is Extract<SessionEvent, { type: "state" }> => e.type === "state");
async function stateWhere(a: Ctx, sub: string, predicate: (s: State) => boolean): Promise<State> {
	await a.client.waitFor(() => Boolean(states(a, sub).at(-1) && predicate(states(a, sub).at(-1)!.state)), 15_000);
	return states(a, sub).at(-1)!.state;
}
const answers = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "assistant" ? [i.parts.filter((p) => p.type === "text").map((p) => p.text).join("")] : []));
const CODEX = { provider: "codex-cli", id: "gpt-6.2-sol" };

async function project(a: Ctx) {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-codex-project-")));
	writeFileSync(join(folder, "package.json"), "{}");
	const { project } = await a.client.call("projects.add", { path: folder });
	await a.client.call("projects.configure", { id: project.id, network: "open" });
	return folder;
}

async function turn(a: Ctx, ref: unknown, sub: string, text: string) {
	const before = states(a, sub).length;
	await a.client.call("sessions.submit", { ref, input: { text } });
	await a.client.waitFor(() => states(a, sub).slice(before).some((e) => e.state.status === "running") && states(a, sub).at(-1)!.state.status === "idle", 15_000);
}

test("Codex is found through app-server without opening a thread, with its plan and each model's own levels", async () => {
	const agent = new CodexAgent({ fake: true });
	const s = await agent.status();
	expect(s).toMatchObject({ signedIn: true, plan: "ChatGPT Plus plan", version: "0.170.0" });
	expect((await agent.modelInfos()).map((m) => [m.id, m.thinking])).toEqual([
		["gpt-6.2-sol", ["low", "medium", "high", "xhigh"]],
		["gpt-6.2-astra", ["low", "medium", "high", "xhigh", "max"]],
		["gpt-6-luna", ["low", "medium", "high"]],
	]);
	expect((await agent.providerInfo()).agent).toMatchObject({ install: "npm install -g @openai/codex", signIn: "codex login" });
	expect([codexBilling({ type: "apiKey" }), codexBilling(null), codexBilling({ type: "chatgpt", planType: "pro" })]).toEqual(["OpenAI API via Codex", "ChatGPT plan", "ChatGPT Pro plan"]);
	agent.close();
});

test("Piopio's modes as Codex's sandbox and approval policy, and Codex's items under Piopio's names", () => {
	expect(Object.entries(CODEX_MODES).map(([m, v]) => `${m}: ${v.sandbox} · ${v.approvalPolicy}`)).toEqual(["read_only: read-only · on-request", "ask: workspace-write · untrusted", "auto_edit: workspace-write · on-request", "full_auto: danger-full-access · never"]);
	expect(codexTool({ type: "commandExecution", id: "c", command: "ls -la", cwd: "/p" })).toEqual({ name: "bash", args: { command: "ls -la", cwd: "/p" } });
	expect(codexTool({ type: "fileChange", id: "f", changes: [{ path: "/p/new.md", kind: { type: "add" }, diff: "hello" }] })).toEqual({ name: "write", args: { path: "/p/new.md", content: "hello" } });
	expect(codexTool({ type: "fileChange", id: "f", changes: [{ path: "/p/a.ts", kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-x\n+y" }] })).toEqual({ name: "edit", args: { path: "/p/a.ts" } });
	// Piopio's own tool by its own name; another server's, with the server's name: it can't pass for Piopio's.
	expect(codexTool({ type: "mcpToolCall", id: "m", server: "piopio", tool: "search_conversations", arguments: { query: "x" } })).toEqual({ name: "search_conversations", args: { query: "x" } });
	expect(codexTool({ type: "mcpToolCall", id: "m", server: "other", tool: "search_conversations", arguments: {} })?.name).toBe("other.search_conversations");
	expect(codexTool({ type: "agentMessage", id: "a" })).toBeUndefined();
	// The command inside Codex's shell wrapper, so an "Always" rule is for printf, not for the shell.
	expect(bareCommand(`/bin/zsh -lc "printf 'hi from codex.' > hello.txt"`)).toBe("printf 'hi from codex.' > hello.txt");
	expect(bareCommand(`/bin/zsh -lc 'echo \\"x\\"'`)).toBe('echo \\"x\\"');
	expect(bareCommand(`/bin/zsh -lc "echo \\"quoted\\" \\$HOME"`)).toBe('echo "quoted" $HOME');
	expect(bareCommand("ls -la")).toBe("ls -la");
});

test("Ask: Codex asks in the tray before writing and running, a denial reaches it, and it resumes its thread after a restart", { timeout: 30_000 }, async () => {
	const a = await start();
	const folder = await project(a);
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, model: CODEX });
	const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;
	await a.client.call("sessions.configure", { ref, approvalMode: "ask" });
	await a.client.call("sessions.submit", { ref, input: { text: "write: notes.md | hello\n$ rm -rf build\nplan: Read | Fix | Test" } });
	let waiting = await stateWhere(a, sub, (s) => s.status === "waiting_approval");
	expect(waiting.prompts![0]).toMatchObject({ kind: "approval", title: "Write notes.md", tool: "write", detail: join(folder, "notes.md"), rule: { kind: "tool", pattern: "write" } });
	await a.client.call("sessions.respond", { ref, promptId: waiting.prompts![0]!.id, response: { decision: "allow" } });
	waiting = await stateWhere(a, sub, (s) => s.status === "waiting_approval" && s.prompts![0]!.tool === "bash");
	expect(waiting.prompts![0]).toMatchObject({ title: "Run a command", detail: "rm -rf build", rule: { kind: "command", pattern: "rm" } });
	await a.client.call("sessions.respond", { ref, promptId: waiting.prompts![0]!.id, response: { decision: "deny" } });
	const idle = await stateWhere(a, sub, (s) => s.status === "idle" && s.usage.outputTokens > 0);

	expect(readFileSync(join(folder, "notes.md"), "utf8")).toBe("hello");
	const snap: Snapshot = await a.client.call("sessions.open", { ref });
	const tools = snap.items.flatMap((i) => (i.kind === "tool" ? [i] : []));
	expect(tools.map((t) => [t.tool, t.status])).toEqual([
		["write", "done"],
		["bash", "error"],
	]);
	expect(answers(snap).at(-1)).toMatch(/^Echo: write: notes.md/);
	// Its checklist, from turn/plan/updated with update_plan on in the thread's config (CX7).
	expect(idle.todos?.map((t) => [t.text, t.status])).toEqual([
		["Read", "in_progress"],
		["Fix", "pending"],
		["Test", "pending"],
	]);
	expect(idle.context).toEqual({ tokens: 10, window: 200000 });
	const threadId = JSON.parse(readFileSync(join(a.home, "chats", "agents", `${ref.id}.json`), "utf8")).sessionId as string;
	expect(threadId).toMatch(/^fake-thread-/);

	// After a restart: the same thread, resumed with the settings of now (CX12).
	await stop(a);
	const b = await start(a.home);
	const sub2 = (await b.client.call("sessions.subscribe", { ref })).subscriptionId as string;
	await b.client.call("sessions.configure", { ref, model: { provider: "codex-cli", id: "gpt-6.2-astra" }, thinking: "low", approvalMode: "full_auto" });
	await turn(b, ref, sub2, "model?");
	await turn(b, ref, sub2, "effort?");
	await turn(b, ref, sub2, "mode?");
	const after: Snapshot = await b.client.call("sessions.open", { ref });
	expect(answers(after).slice(-3)).toEqual(["Model: gpt-6.2-astra", "Effort: low", "Mode: danger-full-access · never"]);
	expect(JSON.parse(readFileSync(join(a.home, "chats", "agents", `${ref.id}.json`), "utf8")).sessionId).toBe(threadId);
});

test("Read only declines Codex's writes without asking and lets a command that only reads run", { timeout: 20_000 }, async () => {
	const a = await start();
	const folder = await project(a);
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, model: CODEX });
	const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;
	await a.client.call("sessions.configure", { ref, approvalMode: "read_only" });
	await turn(a, ref, sub, "write: x.txt | nope\n$ ls\n$ touch y.txt");
	expect(existsSync(join(folder, "x.txt"))).toBe(false);
	const snap: Snapshot = await a.client.call("sessions.open", { ref });
	expect(snap.items.flatMap((i) => (i.kind === "tool" ? [[i.tool, i.status, i.args.command ?? ""]] : []))).toEqual([
		["write", "error", ""],
		["bash", "done", "ls"],
		["bash", "error", "touch y.txt"],
	]);
	expect(states(a, sub).some((e) => e.state.status === "waiting_approval")).toBe(false);
});

test("one app-server for every Codex conversation (CX2); a mode changed mid-conversation reaches the next turn", { timeout: 30_000 }, async () => {
	const a = await start();
	const first = await a.client.call("sessions.create", { kind: "thread", model: CODEX });
	const second = await a.client.call("sessions.create", { kind: "thread", model: CODEX });
	const s1 = (await a.client.call("sessions.subscribe", { ref: first.ref })).subscriptionId as string;
	const s2 = (await a.client.call("sessions.subscribe", { ref: second.ref })).subscriptionId as string;
	await turn(a, first.ref, s1, "process?");
	await turn(a, second.ref, s2, "process?");
	const pids = [first.ref, second.ref].map(async (ref) => answers((await a.client.call("sessions.open", { ref })) as Snapshot).at(-1));
	const [p1, p2] = await Promise.all(pids);
	expect(p1).toMatch(/^Process: \d+$/);
	expect(p2).toBe(p1);
	// A chat runs in Auto-edit, whatever is chosen (docs/spec/31 CA4).
	await turn(a, first.ref, s1, "mode?");
	expect(answers((await a.client.call("sessions.open", { ref: first.ref })) as Snapshot).at(-1)).toBe("Mode: workspace-write · on-request");
});

test("at its plan's limit the turn fails with Codex's words, which Piopio reads as running out", { timeout: 20_000 }, async () => {
	const a = await start();
	const { ref } = await a.client.call("sessions.create", { kind: "thread", model: CODEX });
	const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;
	await turn(a, ref, sub, "limit!");
	const snap: Snapshot = await a.client.call("sessions.open", { ref });
	expect(snap.items.some((i) => i.kind === "system" && i.level === "error" && /usage limit/.test(i.text))).toBe(true);
});

describe("how much of Codex's plan is left (docs/spec/70 CX8)", () => {
	afterEach(() => {
		delete process.env.PIOPIO_FAKE_CODEX_PLAN;
		delete process.env.PIOPIO_FAKE_CLAUDE_CODE;
	});

	test("read once in five minutes, in Settings, updated by a turn's notice, and the app hears of each change", async () => {
		process.env.PIOPIO_FAKE_CODEX_PLAN = "session=42,weekly=10";
		const agent = new CodexAgent({ fake: true });
		const told: number[] = [];
		agent.onPlan = (r) => void told.push(r.windows[0]!.percent);
		const first = await agent.planWindows();
		expect(first?.windows.map((w) => [w.kind, w.percent])).toEqual([
			["session", 42],
			["weekly", 10],
		]);
		expect((await agent.planWindows())?.at).toBe(first!.at);
		expect((await agent.providerInfo()).agent?.plan?.windows).toEqual(first!.windows);
		expect(await agent.fullUntil({ id: "gpt-6.2-sol", name: "6.2 Sol" })).toBeUndefined();
		agent.noteRateLimits({ rateLimits: { limitId: "codex", primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: Math.round(Date.now() / 1000) + 600 }, secondary: null } });
		expect(await agent.fullUntil({ id: "gpt-6.2-sol", name: "6.2 Sol" })).toEqual({ until: expect.any(Number) });
		expect(told).toEqual([42, 100]);
		agent.close();
	});

	test("with Codex's session full, the message goes to the next of the list and Codex gets no turn (QP7)", { timeout: 30_000 }, async () => {
		process.env.PIOPIO_FAKE_CODEX_PLAN = "session=100";
		process.env.PIOPIO_FAKE_CLAUDE_CODE = "1";
		const a = await start();
		const CLAUDE = { provider: "claude-code", id: "opus" };
		await a.client.call("settings.set", { models: { next: [CODEX, CLAUDE] } });
		const { ref } = await a.client.call("sessions.create", { kind: "thread", model: CODEX });
		const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;
		await turn(a, ref, sub, "hello");
		const snap: Snapshot = await a.client.call("sessions.open", { ref });
		expect(snap.state.model).toEqual(CLAUDE);
		expect(snap.items.find((i) => i.kind === "assistant" && i.model)).toMatchObject({ model: "claude-code/opus" });
		const codex = (await a.engine.hub.listModels()).find((m) => m.provider === CODEX.provider && m.id === CODEX.id)!;
		expect(a.engine.sessions.whenOut.usedUp.until(codex)! - Date.now()).toBeGreaterThan(115 * 60_000);
	});
});

describe("writing to Codex while it works (docs/spec/70 CX9)", () => {
	type Q = { id: string; mode: string; text?: string; waits?: string; now?: boolean };
	const queue = async (a: Ctx, ref: unknown) => (((await a.client.call("sessions.open", { ref })) as Snapshot).state.queue ?? []) as Q[];
	const users = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));
	async function working(a: Ctx, text: string) {
		const { ref } = await a.client.call("sessions.create", { kind: "thread", model: CODEX });
		const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;
		await a.client.call("sessions.submit", { ref, input: { text } });
		await stateWhere(a, sub, (s) => s.status === "running");
		// The long step has begun, so a message now comes halfway through the turn.
		await new Promise((r) => setTimeout(r, 150));
		return { ref, sub };
	}

	test("⌥↩ goes into the running turn with turn/steer: in the transcript once accepted, read when the step ends", { timeout: 30_000 }, async () => {
		const a = await start();
		const { ref, sub } = await working(a, "wait: 1500");
		expect(await a.client.call("sessions.submit", { ref, input: { text: "stop, the API stays" }, whenBusy: "steer" })).toMatchObject({ disposition: "queued" });
		// Accepted at once: in the transcript while the turn still runs, and not waiting in the queue.
		const during: Snapshot = await a.client.call("sessions.open", { ref });
		expect(during.state.status).toBe("running");
		expect(users(during)).toEqual(["wait: 1500", "stop, the API stays"]);
		expect(during.state.queue ?? []).toEqual([]);
		await stateWhere(a, sub, (s) => s.status === "idle");
		const after: Snapshot = await a.client.call("sessions.open", { ref });
		expect(answers(after).at(-1)).toBe("Echo: wait: 1500\nRead: stop, the API stays");
		// One turn: the steered message didn't start another.
		expect(after.items.filter((i) => i.kind === "assistant" && i.parts.some((p) => p.type === "text" && p.text.startsWith("Echo"))).length).toBe(1);
	});

	test("a follow-up can be sent now; a slash command waits for the turn and says why", { timeout: 30_000 }, async () => {
		const a = await start();
		const { ref, sub } = await working(a, "wait: 1500");
		await a.client.call("sessions.submit", { ref, input: { text: "/compact" }, whenBusy: "steer" });
		await a.client.call("sessions.submit", { ref, input: { text: "and also this" } });
		const waiting = await queue(a, ref);
		expect(waiting.map((q) => [q.text, q.waits, q.now])).toEqual([
			["/compact", "commands go after the turn", undefined],
			["and also this", undefined, true],
		]);
		await a.client.call("sessions.queue.steer", { ref, queueId: waiting[1]!.id });
		expect((await queue(a, ref)).map((q) => q.text)).toEqual(["/compact"]);
		// After the turn, the command goes in a turn of its own.
		for (let i = 0; i < 150 && users((await a.client.call("sessions.open", { ref })) as Snapshot).length < 3; i++) await new Promise((r) => setTimeout(r, 60));
		await stateWhere(a, sub, (s) => s.status === "idle");
		const after: Snapshot = await a.client.call("sessions.open", { ref });
		expect(users(after)).toEqual(["wait: 1500", "and also this", "/compact"]);
		expect(answers(after).find((t) => t.startsWith("Echo: wait"))).toContain("Read: and also this");
	});
});

