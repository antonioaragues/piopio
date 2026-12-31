/**
 * Tools that wait for tool_search (performance plan 2026-12, tools/deferred.ts): what Build and chats declare in their
 * first request, how a deferred tool loads, and a budget for what every request carries before the conversation.
 */
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, resolveTranscript, toToolDeclaration, type FauxResponseStep, type Tool } from "@earendil-works/pi-ai";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { DEFERRED_TOOLS, firstSentence } from "../src/tools/deferred.js";
import { NOT_HERE } from "../src/tools/chat-profile.js";
import { MANAGE } from "../src/tools/side.js";
import { VISUALS_HOW } from "../src/tools/visuals.js";
import { TestClient } from "./client.js";

/** One model request: its sections, and its declared tools with their declarations' size. */
type Request = { sections: Record<string, string>; tools: Map<string, number> };
type Ctx = { engine: Engine; client: TestClient; requests: Map<string, Request[]> };
const open: Ctx[] = [];

afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

const textOf = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((c: { text?: string }) => c.text ?? "").join("") : "");

/** Requests are kept under the `TEST:<name>` in a user message; `CALL <tool> <json>` as the last message calls it. */
function reply(requests: Map<string, Request[]>): FauxResponseStep {
	return (context) => {
		const resolved = resolveTranscript(context, false);
		const messages = resolved.messages as { role: string; content?: unknown; sections?: Record<string, string | null>; toolsAdded?: unknown[] }[];
		const marker = messages.map((m) => (m.role === "user" ? /TEST:(\w+)/.exec(textOf(m.content))?.[1] : undefined)).find(Boolean);
		const system = messages.filter((m) => m.role === "system");
		if (marker && system.some((m) => (m.toolsAdded?.length ?? 0) > 3)) {
			const sections: Record<string, string> = {};
			for (const m of system) for (const [name, text] of Object.entries(m.sections ?? {})) text === null ? delete sections[name] : (sections[name] = text);
			const tools = new Map<string, number>();
			for (const m of system) for (const t of (m.toolsAdded ?? []) as Tool[]) tools.set(t.name, JSON.stringify(toToolDeclaration(t)).length);
			requests.set(marker, [...(requests.get(marker) ?? []), { sections, tools }]);
		}
		const last = messages.at(-1);
		const call = last?.role === "user" ? /^CALL (\w+) (\{.*\})$/m.exec(textOf(last.content)) : undefined;
		if (call) return fauxAssistantMessage([fauxToolCall(call[1]!, JSON.parse(call[2]!))], { stopReason: "toolUse" });
		return fauxAssistantMessage("Done.");
	};
}

async function start(): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-deferred-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	// make_factory is offered only with factories on (docs/spec/56 SF43).
	await client.call("settings.set", { experimental: { factories: true } });
	const requests = new Map<string, Request[]>();
	engine.hub.faux!.setResponses(Array.from({ length: 200 }, () => reply(requests)));
	const ctx = { engine, client, requests };
	open.push(ctx);
	return ctx;
}

async function turn(a: Ctx, ref: unknown, text: string): Promise<void> {
	const users = async () => ((await a.client.call("sessions.open", { ref })) as { items: { kind: string }[] }).items.filter((i) => i.kind === "user").length;
	const before = await users();
	await a.client.call("sessions.submit", { ref, input: { text } });
	for (let i = 0; i < 300; i++) {
		const s = (await a.client.call("sessions.open", { ref })) as { state: { status: string }; items: { kind: string }[] };
		if (s.state.status === "idle" && (await users()) > before && s.items.at(-1)?.kind === "assistant") return;
		await new Promise((r) => setTimeout(r, 30));
	}
	throw new Error(`no answer to ${text}`);
}

const build = async (a: Ctx) => {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-deferred-build-")));
	return ((await a.client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: unknown }).ref;
};
const chat = async (a: Ctx) => ((await a.client.call("sessions.create", { kind: "thread", model: { provider: "faux", id: "faux-1" } })) as { ref: unknown }).ref;

const BROWSER_REST = ["browser_read", "browser_map", "browser_find", "browser_screenshot", "browser_click", "browser_type"];
/** Characters a request carries before the conversation: its sections and its tools' declarations (about 4 a token). */
const carried = (r: Request) => Object.values(r.sections).join("").length + [...r.tools.values()].reduce((s, n) => s + n, 0);

test.each(["build", "chat"] as const)("%s: the rarely used tools wait for tool_search, which is on, and are named in a short list", async (kind) => {
	const a = await start();
	const ref = kind === "build" ? await build(a) : await chat(a);
	await turn(a, ref, "TEST:first Hello");
	const first = a.requests.get("first")![0]!;
	expect(first.tools.has("tool_search")).toBe(true);
	for (const name of [...DEFERRED_TOOLS, ...BROWSER_REST]) expect(first.tools.has(name), name).toBe(false);
	expect(first.tools.has("automate")).toBe(true);
	expect(first.tools.has("browser_open")).toBe(true);
	const list = first.sections["more-tools"] ?? "";
	for (const name of DEFERRED_TOOLS) expect(list).toContain(`- ${name}: `);
	expect(first.sections.browser).toContain("Opening one loads the other browser tools");
});

test("with factories off, a conversation isn't offered make_factory", async () => {
	const a = await start();
	await a.client.call("settings.set", { experimental: { factories: false } });
	await turn(a, await chat(a), "TEST:first Hello");
	const list = a.requests.get("first")![0]!.sections["more-tools"] ?? "";
	expect(list).toContain("- make_app: ");
	expect(list).not.toContain("make_factory");
});

test("a chat has no side conversations; Build keeps them", async () => {
	const a = await start();
	await turn(a, await chat(a), "TEST:chat Hello");
	await turn(a, await build(a), "TEST:build Hello");
	const side = (r: Request) => [...r.tools.keys()].filter((n) => n.startsWith("side_"));
	expect(side(a.requests.get("chat")![0]!)).toEqual([]);
	expect(a.requests.get("chat")![0]!.sections["side-conversations"]).toBeUndefined();
	expect(side(a.requests.get("build")![0]!)).toContain("side_start");
	// The tools for side conversations that exist wait until there's one, and so do their rules.
	for (const name of MANAGE) expect(side(a.requests.get("build")![0]!)).not.toContain(name);
	expect(a.requests.get("build")![0]!.sections["side-conversations"]).not.toContain("[Side]");
	await expect(a.client.call("sessions.side.start", { ref: await chat(a), brief: "Something else" })).rejects.toThrow(/Build sessions/);
});

test("tool_search loads a deferred tool for the next request, and it stays", async () => {
	const a = await start();
	const ref = await chat(a);
	await turn(a, ref, "TEST:search Hello");
	await turn(a, ref, `CALL tool_search {"query":"make_app"}`);
	await turn(a, ref, "Thanks");
	const requests = a.requests.get("search")!;
	expect(requests[0]!.tools.has("make_app")).toBe(false);
	expect(requests.at(-1)!.tools.has("make_app")).toBe(true);
	// The list doesn't change when one loads: the cached prefix stays.
	expect(requests.at(-1)!.sections["more-tools"]).toBe(requests[0]!.sections["more-tools"]);
});

test("the first browser_open brings the other browser tools and how to use them", async () => {
	const a = await start();
	const ref = await build(a);
	await turn(a, ref, "TEST:browser Hello");
	await turn(a, ref, `CALL browser_open {"url":"https://example.com"}`);
	await turn(a, ref, "Thanks");
	const requests = a.requests.get("browser")!;
	for (const name of BROWSER_REST) expect(requests.at(-1)!.tools.has(name), name).toBe(true);
	expect(requests.at(-1)!.sections.browser).toContain("Act by ref");
	const items = ((await a.client.call("sessions.open", { ref })) as { items: { kind: string; tool?: string; output?: string }[] }).items;
	expect(items.find((i) => i.tool === "browser_open")?.output).toContain("The other browser tools are loaded now");
});

test.each(["build", "chat"] as const)("%s: show_visual waits for tool_search and brings how to make a visual", async (kind) => {
	const a = await start();
	const ref = kind === "build" ? await build(a) : await chat(a);
	await turn(a, ref, "TEST:visual Hello");
	await turn(a, ref, `CALL tool_search {"query":"show_visual"}`);
	await turn(a, ref, "Thanks");
	const requests = a.requests.get("visual")!;
	expect(requests[0]!.tools.has("show_visual")).toBe(false);
	expect(requests[0]!.sections.visuals).toContain("load show_visual with tool_search");
	expect(requests[0]!.sections.visuals).not.toContain("piopio-lib://");
	// The guide comes in the tool's description, so it's at least that long.
	expect(requests.at(-1)!.tools.get("show_visual")).toBeGreaterThan(VISUALS_HOW.length);
	// The section doesn't change when it loads: the cached prefix stays.
	expect(requests.at(-1)!.sections.visuals).toBe(requests[0]!.sections.visuals);
});

/**
 * What every request carries before the conversation, on a fresh install (no connectors, agents or MCP servers). On
 * 2026-12-12 it went from about 58k characters to 42k in Build, and from 49k to 25k in a chat, once the rarely used
 * tools waited and chats lost side conversations. A new tool or section that pushes past this belongs behind
 * tool_search (tools/deferred.ts), or the budget changes on purpose. Then ~39k in Build once side_send, side_read,
 * side_stop and side_dismiss waited for a side conversation, and pi's Windows-only powershell left Macs.
 *
 * 2026-12-31: on a Mac Build also carries the sandbox's rule (extensions' SANDBOX_GUIDELINE, about 700), which CI's Linux
 * doesn't, so the test failed on every Mac from 2026-12-13 while CI passed. A Mac's limit adds that rule's own length,
 * and the same budget holds on both. Then ~37.5k on a Mac (~36.8k elsewhere) once show_visual and its guide waited for
 * tool_search, and ~22.5k in a chat. When it fails, the message lists what the request carries, largest first.
 */
test.each([
	["build", 39_000],
	["chat", 25_000],
] as const)("%s: the fixed part of a request stays under its budget", async (kind, budget) => {
	const a = await start();
	await turn(a, kind === "build" ? await build(a) : await chat(a), "TEST:budget Hello");
	const request = a.requests.get("budget")![0]!;
	const sandbox = /^- Commands run in a sandbox.*$/m.exec(request.sections.rules ?? "")?.[0].length ?? 0;
	const limit = budget + sandbox;
	const rows = [...Object.entries(request.sections).map(([name, text]) => [`section ${name}`, text.length] as const), ...[...request.tools].map(([name, size]) => [`tool ${name}`, size] as const)].sort((x, y) => y[1] - x[1]);
	const breakdown = `${carried(request)} characters, over ${limit} (${budget}${sandbox ? ` + ${sandbox} for the Mac's sandbox rule` : ""}):\n${rows.map(([name, size]) => `${String(size).padStart(6)}  ${name}`).join("\n")}`;
	expect(carried(request), breakdown).toBeLessThan(limit);
});

test("Build on a Mac has bash but not pi's powershell, which runs only on Windows", async () => {
	const a = await start();
	await turn(a, await build(a), "TEST:shell Hello");
	const first = a.requests.get("shell")![0]!;
	expect(first.tools.has("bash")).toBe(true);
	expect(first.tools.has("powershell")).toBe(process.platform === "win32");
	expect(first.sections.rules ?? "").not.toContain("PowerShell");
	expect(NOT_HERE("darwin")).toEqual(["powershell"]);
	expect(NOT_HERE("win32")).toEqual([]);
});

test("the list's line for a tool is its description's first sentence", () => {
	expect(firstSentence("Make a picture: an icon, or a change. It costs money.\n- prompt: …")).toBe("Make a picture: an icon, or a change.");
	expect(firstSentence("Remove an automation, by id.")).toBe("Remove an automation, by id.");
	expect(firstSentence("No full stop")).toBe("No full stop");
});

test("make_factory, called in a chat: its card's draft is on the timeline, on its own, and nothing runs (56 §5.4)", async () => {
	const a = await start();
	const ref = await build(a);
	const folder = (a.engine.sessions as unknown as { cwdOf(ref: unknown): string }).cwdOf(ref);
	const { execFileSync } = await import("node:child_process");
	execFileSync("git", ["init", "-q", "-b", "main"], { cwd: folder });
	await a.client.call("projects.add", { path: folder });
	await turn(a, ref, "Hello");
	await turn(a, ref, `CALL tool_search {"query":"make_factory"}`);
	await turn(a, ref, `CALL make_factory {"playbook":"Bug fixer","name":"Bugs"}`);
	const { items } = (await a.client.call("sessions.open", { ref, fold: true })) as { items: { kind: string; tool?: string; details?: { type: string; factory?: { id: string; name: string } } }[] };
	const made = items.find((i) => i.tool === "make_factory");
	expect(made?.details).toMatchObject({ type: "factory", factory: { name: "Bugs", playbook: "Bug fixer" } });
	expect(a.engine.factories.get(made!.details!.factory!.id).state).toBe("draft");
	expect(a.engine.factories.jobs(made!.details!.factory!.id)).toEqual([]);
}, 60_000);

/**
 * An iOS project in Read only gets the simulator (spec 68 §4.10): looking at it is a read, and what changes it asks
 * (policy.ts). It once had none at all in Read only, though the guide said its taps asked.
 */
test.skipIf(process.platform !== "darwin")("an iOS project's conversation has the simulator in Read only too", async () => {
	const a = await start();
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-deferred-ios-")));
	writeFileSync(join(folder, "project.yml"), "name: Birds\ntargets:\n  Birds:\n    type: application\n    platform: iOS\n");
	for (const mode of ["read_only", "auto_edit"] as const) {
		const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: mode })) as { ref: unknown };
		await turn(a, ref, `TEST:sim${mode} Hello`);
		const tools = a.requests.get(`sim${mode}`)![0]!.tools;
		for (const name of ["simulator_devices", "simulator_screenshot", "simulator_logs", "simulator_run"]) expect(tools.has(name), `${mode} ${name}`).toBe(true);
	}
});

/**
 * An app project made during the conversation (spec 68 §4.11): the folder built nothing when the conversation opened,
 * and from the next message the simulator is there.
 */
test.skipIf(process.platform !== "darwin")("a conversation gets the simulator once its folder becomes an app project", async () => {
	const a = await start();
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-deferred-new-app-")));
	writeFileSync(join(folder, "NOTES.md"), "# A bird counter\n");
	const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "auto_edit" })) as { ref: unknown };
	await turn(a, ref, "TEST:empty Hello");
	expect(a.requests.get("empty")![0]!.tools.has("simulator_screenshot")).toBe(false);
	writeFileSync(join(folder, "project.yml"), "name: Birds\ntargets:\n  Birds:\n    type: application\n    platform: iOS\n");
	await turn(a, ref, "Now run it");
	// Requests are kept under the conversation's first marker: the second message's is the newest there.
	const requests = a.requests.get("empty")!;
	expect(requests.length).toBeGreaterThan(1);
	expect(requests.at(-1)!.tools.has("simulator_screenshot")).toBe(true);
	// The conversation goes on: what it said before is still there.
	const items = ((await a.client.call("sessions.open", { ref })) as { items: { kind: string }[] }).items;
	expect(items.filter((i) => i.kind === "user")).toHaveLength(2);
});
