/**
 * `@codex` in a message (docs/spec/60 HW-2): the agent running the conversation is told, out of sight, whose work it is.
 * Against the pretend Claude Code and ACP agents.
 */
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContainerRef, SessionSummary, Snapshot } from "@piopio/protocol";
import { afterEach, beforeAll, expect, test } from "vitest";
import { handedTo, handNote, mentioned } from "../src/consult.js";
import { enginePaths } from "../src/paths.js";
import { innerOf } from "../src/runtimes/segments.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

type Ctx = { engine: Engine; client: TestClient; folder: string };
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
	const home = mkdtempSync(join(tmpdir(), "piopio-hm-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-hm-project-")));
	writeFileSync(join(folder, "package.json"), "{}");
	const { project } = await client.call("projects.add", { path: folder });
	await client.call("projects.configure", { id: project.id, trust: true, network: "open" });
	const ctx = { engine, client, folder };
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
const build = async (c: Ctx, model?: { provider: string; id: string }) => ((await c.client.call("sessions.create", { kind: "build", cwd: c.folder, approvalMode: "full_auto", ...(model ? { model } : {}) })) as { ref: ContainerRef }).ref;
const snap = (c: Ctx, ref: ContainerRef) => c.client.call("sessions.open", { ref }) as Promise<Snapshot>;
const say = (c: Ctx, ref: ContainerRef, text: string) => c.client.call("sessions.submit", { ref, input: { text } });
/** What it answered ("Echo: …" repeats all it was sent) and what the transcript shows you wrote. */
const told = async (c: Ctx, ref: ContainerRef, text: string) => {
	const before = (await snap(c, ref)).items.filter((i) => i.kind === "assistant").length;
	await say(c, ref, text);
	const s = await until(() => snap(c, ref), (x) => x.state.status === "idle" && x.items.filter((i) => i.kind === "assistant").length > before);
	return { answer: JSON.stringify(s.items.filter((i) => i.kind === "assistant").at(-1)), shown: s.items.flatMap((i) => (i.kind === "user" ? [i.text] : [])).at(-1) };
};

test("@codex, @claude and @antigravity are found in your words, in order, and nowhere else", () => {
	expect(handedTo("Plan it, have @codex build it, then @Claude Code reviews.")).toEqual(["codex", "claude"]);
	expect(handedTo("@CODEX: fix csv.js")).toEqual(["codex"]);
	expect(handedTo("ask (@antigravity)")).toEqual(["antigravity"]);
	expect(handedTo("ask @codex.")).toEqual(["codex"]);
	for (const no of ["codex", "me@codex", "a@claude.ai", "@codex/cli", "@codex-cli", "@codex.md", "@codexes", "src/@codex", "@claude.ai", "what does `@codex` do?", "> @codex review\nwhat is this?", "```\n@codex review\n```\nwhy?"]) expect(handedTo(no), no).toEqual([]);
});

test("one of your agents called Codex comes in as @agent:Codex in Build, and as @Codex in a chat", () => {
	const agents = [
		{ id: "a1", name: "Codex" },
		{ id: "a2", name: "Claude reviewer" },
	];
	const ids = (text: string, reserved: boolean) => mentioned(text, agents, reserved).map((a) => a.id);
	expect(ids("@codex fix it", true)).toEqual([]);
	expect(ids("@agent:Codex fix it", true)).toEqual(["a1"]);
	expect(ids("@codex fix it", false)).toEqual(["a1"]);
	expect(handedTo("@agent:Codex fix it", agents)).toEqual([]);
	// A longer name of yours isn't the coding agent it starts with.
	expect(handedTo("@Claude reviewer, look", agents)).toEqual([]);
	expect(ids("@Claude reviewer, look", true)).toEqual(["a2"]);
});

test("the note says who and how, and says so when one isn't installed", () => {
	expect(handNote([], ["codex"])).toBeUndefined();
	expect(handNote(["codex"], ["codex"])).toContain('agent "codex"');
	const missing = handNote(["antigravity"], ["codex"])!;
	expect(missing).toContain("Antigravity");
	expect(missing).toContain("isn't installed");
	expect(missing).not.toContain("work: ");
});

test.each([
	["Claude Code", CLAUDE],
	["Codex", CODEX],
] as const)("on %s, naming another agent sends the note and doesn't show it; naming itself, or a report, doesn't", async (_name, model) => {
	const c = await start();
	const ref = await build(c, model);
	const other = model === CLAUDE ? "codex" : "claude";
	const named = await told(c, ref, `@${other} look at package.json`);
	expect(named.answer).toContain(`agent \\"${other}\\"`);
	expect(named.shown).toBe(`@${other} look at package.json`);
	expect((await told(c, ref, `@${model === CLAUDE ? "claude" : "codex"} look`)).answer).not.toContain("[Piopio]");
	expect((await told(c, ref, "just look")).answer).not.toContain("[Piopio]");
	// Not your words: a report or a comment that comes in by itself.
	const runtime = await c.engine.sessions.runtime(ref);
	const n = (await snap(c, ref)).items.filter((i) => i.kind === "assistant").length;
	await runtime.submit(`[PR] A comment: @${other} review`, { whenBusy: "followUp" });
	const s = await until(() => snap(c, ref), (x) => x.state.status === "idle" && x.items.filter((i) => i.kind === "assistant").length > n);
	expect(JSON.stringify(s.items.at(-1))).not.toContain("[Piopio]");
}, 60_000);

test("one sent while it works keeps its note for its own turn", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	await Promise.all([say(c, ref, "first"), say(c, ref, "@codex look")]);
	const s = await until(() => snap(c, ref), (x) => x.state.status === "idle" && x.items.filter((i) => i.kind === "assistant").length === 2);
	const answers = s.items.filter((i) => i.kind === "assistant").map((i) => JSON.stringify(i));
	expect(answers.filter((a) => a.includes("[Piopio]"))).toHaveLength(1);
	expect(answers.find((a) => a.includes("[Piopio]"))).toContain("@codex look");
}, 60_000);

test("on Piopio's own agent the note is kept with the message, and isn't shown", async () => {
	const c = await start();
	const ref = await build(c);
	const named = await told(c, ref, "@codex look at package.json");
	expect(named.shown).toBe("@codex look at package.json");
	const messages = (innerOf(await c.engine.sessions.runtime(ref)) as unknown as { session: { messages: { customType?: string; content: unknown }[] } }).session.messages;
	const notes = () => messages.filter((m) => m.customType === "piopio.mention");
	expect(notes()).toHaveLength(1);
	expect(JSON.stringify(notes()[0]!.content)).toContain("Codex");
	expect(JSON.stringify((await snap(c, ref)).items)).not.toContain("[Piopio]");
}, 60_000);

test("a task's own conversation has no one to hand work to", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	await say(c, ref, `call: task | ${JSON.stringify({ description: "Look at it", prompt: "look", agent: "codex" })}`);
	const kids = await until(async () => ((await c.client.call("sessions.list", { kind: "build" })) as { sessions: SessionSummary[] }).sessions.filter((s) => s.parent?.id === ref.id), (k) => k[0]?.parent?.state === "done");
	expect(c.engine.sessions.mentionNote(kids[0]!.ref, "@claude look")).toBeUndefined();
	expect(c.engine.sessions.mentionNote(ref, "@codex look")).toContain("Codex");
}, 60_000);

test("your own agents reach a coding agent the same way", async () => {
	const c = await start();
	await c.client.call("agents.create", { name: "Rita", owner: "Antonio", instructions: "You review code.", model: { provider: "faux", id: "faux-1" } });
	const ref = await build(c, CLAUDE);
	const named = await told(c, ref, "@Rita is this safe?");
	expect(named.answer).toContain("call ask_agent");
	expect(named.shown).toBe("@Rita is this safe?");
}, 60_000);
