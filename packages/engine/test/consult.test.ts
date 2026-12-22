import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { Snapshot } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { mentioned } from "../src/consult.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { detectChecks } from "../src/work/fit.js";
import { TestClient } from "./client.js";

// Your agents in a conversation (docs/spec/21 D6, 26 CL8: @Name, ask_agent) and the fit check for parallel work.

type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];
async function start(): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-d6-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {}, agentAskTimeoutMs: 30_000 });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	const ctx = { engine, client };
	open.push(ctx);
	return ctx;
}
afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

async function until<T>(read: () => Promise<T>, ready: (value: T) => boolean, timeout = 20_000): Promise<T> {
	const end = Date.now() + timeout;
	for (;;) {
		const value = await read();
		if (ready(value)) return value;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(value)}`);
		await new Promise((r) => setTimeout(r, 150));
	}
}

test("@mentions find your agents by name, longest first, and not inside a longer word", () => {
	const agents = [
		{ id: "a1", name: "Code" },
		{ id: "a2", name: "Code reviewer" },
		{ id: "a3", name: "Rita" },
	];
	expect(mentioned("@Code reviewer, is this safe?", agents).map((a) => a.id)).toEqual(["a2"]);
	expect(mentioned("ask @code and @RITA", agents).map((a) => a.id).sort()).toEqual(["a1", "a3"]);
	expect(mentioned("@Ritas list", agents)).toEqual([]);
	expect(mentioned("no mention", agents)).toEqual([]);
});

test("an agent that can't answer says why: to a conversation, to another agent, and in the trace", async () => {
	const a = await start();
	const faux = { provider: "faux", id: "faux-1" };
	const make = async (name: string) => (await a.client.call("agents.create", { name, owner: "Antonio", instructions: `You are ${name}.`, model: faux })).ref as { kind: "agent"; id: string };
	const rita = await make("Rita"), scout = await make("Scout");
	const got = await a.client.call("agents.get", { ref: scout });
	await a.client.call("agents.save", { ref: scout, definition: { ...got.definition, tools: { builtin: ["memory"], agents: [rita.id] } }, instructions: got.instructions });
	const ask = fauxAssistantMessage([fauxToolCall("ask_agent", { agent: "Rita", message: "Is this safe?" })], { stopReason: "toolUse" });
	const refused = fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid api key" });
	const why = "Rita couldn't answer. Faux didn't accept the sign-in or key. Reconnect it in Settings › Models.";

	// Your conversation: a failed call with the reason, not "(No answer.)" as if it were one.
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-d6-w-")));
	await a.client.call("projects.add", { path: folder });
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "full_auto" });
	a.engine.hub.faux!.setResponses([ask, refused, fauxAssistantMessage("Rita can't answer now.")]);
	await a.client.call("sessions.submit", { ref, input: { text: "Ask Rita" } });
	const settled = (xs: Snapshot["items"]) => xs.at(-1)?.kind === "assistant" && (xs.at(-1) as { status?: string }).status === "done" && JSON.stringify(xs).includes("can't answer now");
	const xs = await until(() => a.client.call("sessions.open", { ref }).then((s: Snapshot) => s.items), settled);
	const call = xs.find((i) => i.kind === "tool" && i.tool === "ask_agent");
	expect(call).toMatchObject({ status: "error", output: why, details: { status: "failed" } });

	// Another agent: the same, and the trace keeps the reason.
	a.engine.hub.faux!.setResponses([ask, refused, fauxAssistantMessage("Rita can't answer now.")]);
	await a.client.call("sessions.submit", { ref: scout, input: { text: "Ask Rita" } });
	const ys = await until(() => a.client.call("sessions.open", { ref: scout }).then((s: Snapshot) => s.items), settled);
	const message = ys.find((i) => i.kind === "agent_msg") as Extract<Snapshot["items"][number], { kind: "agent_msg" }>;
	expect(message).toMatchObject({ direction: "out", status: "failed", reply: why });
	const trace = await a.client.call("agents.trace", { traceId: message.traceId! });
	expect(trace.hops).toEqual([expect.objectContaining({ status: "failed", error: why })]);

	// The provider has no key (nothing is sent): what to do about it, not "(No answer.)".
	await a.client.call("agents.create", { name: "Nina", owner: "Antonio", instructions: "You are Nina.", model: { provider: "openrouter", id: "anthropic/claude-haiku-5.5" } });
	const { ref: other } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "full_auto" });
	a.engine.hub.faux!.setResponses([fauxAssistantMessage([fauxToolCall("ask_agent", { agent: "Nina", message: "Is this safe?" })], { stopReason: "toolUse" }), fauxAssistantMessage("Nina can't answer now.")]);
	await a.client.call("sessions.submit", { ref: other, input: { text: "Ask Nina" } });
	const ns = await until(() => a.client.call("sessions.open", { ref: other }).then((s: Snapshot) => s.items), settled);
	expect(ns.find((i) => i.kind === "tool" && i.tool === "ask_agent")).toMatchObject({ status: "error", output: "Nina couldn't answer. OpenRouter isn't connected. Connect it in Settings › Models, or pick a model from another provider." });

	// An answer with no words says so too.
	a.engine.hub.faux!.setResponses([ask, fauxAssistantMessage(""), fauxAssistantMessage("Rita can't answer now, again.")]);
	await a.client.call("sessions.submit", { ref: scout, input: { text: "Ask Rita again" } });
	const zs = await until(() => a.client.call("sessions.open", { ref: scout }).then((s: Snapshot) => s.items), (x) => JSON.stringify(x.at(-1)).includes("now, again"));
	expect(zs.filter((i) => i.kind === "agent_msg").at(-1)).toMatchObject({ status: "failed", reply: "Rita couldn't answer. It finished without writing an answer." });
}, 60_000);

test("a conversation asks one of your agents: it answers in its conversation with Piopio, and the call says whether @ brought it in", async () => {
	const a = await start();
	const faux = { provider: "faux", id: "faux-1" };
	const { ref: rita } = await a.client.call("agents.create", { name: "Rita", owner: "Antonio", instructions: "You review code.", model: faux });
	// Rita accepts only one agent: your conversations still reach her.
	const got = await a.client.call("agents.get", { ref: rita });
	await a.client.call("agents.save", { ref: rita, definition: { ...got.definition, acceptFrom: ["nobody"] }, instructions: got.instructions });

	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-d6-p-")));
	await a.client.call("projects.add", { path: folder });
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "full_auto" });
	const items = () => a.client.call("sessions.open", { ref, fold: true }).then((s: Snapshot) => s.items);
	const tools = (xs: Snapshot["items"]) => xs.filter((i): i is Extract<Snapshot["items"][number], { kind: "tool" }> => i.kind === "tool" && i.tool === "ask_agent");

	await a.client.call("sessions.submit", { ref, input: { text: `call: ask_agent | ${JSON.stringify({ agent: "Rita", message: "@Rita is this safe?" })}` } });
	let xs = await until(items, (x) => tools(x).some((t) => t.status === "done") && x.at(-1)?.kind === "assistant");
	const call = tools(xs)[0]!;
	expect(call.output).toContain("Echo: For the user, from their conversation");
	expect(call.output).toContain("@Rita is this safe?");
	expect(call.details).toEqual({ type: "agent", agent: { id: rita.id, name: "Rita" }, joined: true, status: "replied" });

	// Asked on its own (no @): not "joined".
	await a.client.call("sessions.submit", { ref, input: { text: `call: ask_agent | ${JSON.stringify({ agent: "rita", message: "Any risks?" })}` } });
	xs = await until(items, (x) => tools(x).filter((t) => t.status === "done").length === 2 && x.at(-1)?.kind === "assistant");
	expect(tools(xs)[1]!.details).toEqual({ type: "agent", agent: { id: rita.id, name: "Rita" }, status: "replied" });

	// Someone who isn't one of your agents.
	await a.client.call("sessions.submit", { ref, input: { text: `call: ask_agent | ${JSON.stringify({ agent: "Bob", message: "hi" })}` } });
	xs = await until(items, (x) => tools(x).length === 3 && tools(x)[2]!.status !== "running" && x.at(-1)?.kind === "assistant");
	expect(tools(xs)[2]).toMatchObject({ status: "error", output: expect.stringContaining("No agent called “Bob”") });

	// Rita's side: she answered in her own conversation, which isn't one of her people.
	const people = (await a.client.call("agents.conversations", { ref: rita })).people as { role: string }[];
	expect(people.filter((p) => p.role === "agent")).toEqual([]);
}, 60_000);

test("the fit check: git, the checks it can run, AGENTS.md", async () => {
	const a = await start();
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-d6-f-")));
	expect(await a.client.call("work.fitCheck", { cwd: folder })).toEqual({ git: false, agentsMd: false });
	mkdirSync(join(folder, ".git"));
	writeFileSync(join(folder, "AGENTS.md"), "# Agents\n");
	writeFileSync(join(folder, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
	writeFileSync(join(folder, "pnpm-lock.yaml"), "");
	expect(await a.client.call("work.fitCheck", { cwd: folder })).toEqual({ git: true, checks: "pnpm test", agentsMd: true, language: "JavaScript" });

	const other = realpathSync(mkdtempSync(join(tmpdir(), "piopio-d6-g-")));
	writeFileSync(join(other, "package.json"), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
	expect(detectChecks(other)).toBeUndefined();
	writeFileSync(join(other, "Package.swift"), "// swift-tools-version:5.9\n");
	expect(detectChecks(other)).toBe("swift test");
	writeFileSync(join(other, "Makefile"), "build:\n\tcc x.c\ntest:\n\t./run\n");
	expect(detectChecks(other)).toBe("swift test");
});
