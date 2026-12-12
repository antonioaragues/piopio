/**
 * What one assistant event costs the engine as a Build conversation grows (performance plan 2026-12, Wave 2).
 * Not part of the suite: run it with
 *
 *   PIOPIO_BENCH=1 npx vitest run test/bench/long-session.test.ts
 *
 * A real Build runtime on the faux model opens synthetic sessions of 500, 2,000 and 5,000 entries (one message of
 * yours in five: yours, a tool call, its result, another call and result, then an answer), linear or with an edit
 * every 25 messages of yours. It then times the work the runtime does on its events, method by method:
 * `message_start` runs showTyped + versions (and context), `message_end` runs usage (and context). The table is
 * printed; nothing is asserted but that the runtime opened the whole session.
 */
import { readdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../../src/paths.js";
import { Engine } from "../../src/server.js";
import { TestClient } from "../client.js";

type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];

async function start(home: string): Promise<Ctx> {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	const ctx = { engine, client };
	open.push(ctx);
	return ctx;
}

async function stop(ctx: Ctx): Promise<void> {
	open.splice(open.indexOf(ctx), 1);
	ctx.client.close();
	await ctx.engine.stop();
}

afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

const usage = { input: 1_000, output: 200, cacheRead: 5_000, cacheWrite: 0, totalTokens: 6_200, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 } };
const assistant = (content: unknown[], stopReason = "stop") => ({ role: "assistant", content, api: "faux", provider: "faux", model: "faux", usage, stopReason, timestamp: Date.now() }) as never;
const result = (id: string, text: string) => ({ role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text }], isError: false, timestamp: Date.now() }) as never;

/** Appends `rounds` turns of five entries to the session file; with `edits`, every 25th message of yours is also edited. */
function grow(file: string, rounds: number, edits: boolean): void {
	const sm = SessionManager.open(file);
	const body = "A line of a file the agent read.\n".repeat(60);
	for (let i = 0; i < rounds; i++) {
		const parent = sm.getLeafId();
		sm.appendMessage({ role: "user", content: `Step ${i}: read the next file`, timestamp: Date.now() });
		sm.appendMessage(assistant([{ type: "toolCall", id: `a${i}`, name: "read", arguments: { path: `f${i}.ts` } }], "toolUse"));
		sm.appendMessage(result(`a${i}`, body));
		sm.appendMessage(assistant([{ type: "toolCall", id: `b${i}`, name: "read", arguments: { path: `g${i}.ts` } }], "toolUse"));
		sm.appendMessage(result(`b${i}`, body));
		if (edits && i % 25 === 24 && parent) {
			// An edit: the same place in the tree, another version (left behind), then back to the newest.
			const leaf = sm.getLeafId()!;
			sm.branch(parent);
			sm.appendMessage({ role: "user", content: `Step ${i}, said again`, timestamp: Date.now() });
			sm.appendMessage(assistant([{ type: "text", text: "Another answer." }]));
			sm.branch(leaf);
		}
		sm.appendMessage(assistant([{ type: "text", text: `Read both for step ${i}.` }]));
	}
}

const p50 = (times: number[]) => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
function time(run: () => void, n = 15): number {
	for (let i = 0; i < 3; i++) run();
	const times: number[] = [];
	for (let i = 0; i < n; i++) {
		const t = performance.now();
		run();
		times.push(performance.now() - t);
	}
	return p50(times);
}

test.skipIf(!process.env.PIOPIO_BENCH)("long Build sessions: the engine's work per assistant event", async () => {
	type Runtime = { versions(): unknown; showTyped(emit: boolean): void; usage(): unknown; context(): unknown };
	const rows: string[] = [];
	for (const entries of [500, 2_000, 5_000]) {
		for (const edits of [false, true]) {
			const home = mkdtempSync(join(tmpdir(), "piopio-bench-"));
			const project = mkdtempSync(join(tmpdir(), "piopio-bench-project-"));
			let a = await start(home);
			const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: project, approvalMode: "full_auto" });
			await a.client.call("sessions.submit", { ref, input: { text: "hello" } });
			for (let i = 0; i < 300 && (await a.client.call("sessions.open", { ref })).state.status !== "idle"; i++) await new Promise((r) => setTimeout(r, 30));
			await stop(a);
			const dir = join(home, "pi-sessions");
			const file = readdirSync(dir, { recursive: true, encoding: "utf8" }).find((f) => f.endsWith(".jsonl"));
			grow(join(dir, file!), Math.round(entries / 6), edits);

			a = await start(home);
			const snapshot = await a.client.call("sessions.open", { ref });
			expect(snapshot.items.filter((i: { kind: string }) => i.kind === "user").length).toBeGreaterThan(entries / 7);
			const runtime = (await (a.engine.sessions as unknown as { open: Map<string, Promise<Runtime>> }).open.get(ref.id)!) as Runtime;
			const versions = time(() => runtime.versions());
			const typed = time(() => runtime.showTyped(false));
			const used = time(() => runtime.usage());
			const context = time(() => runtime.context());
			rows.push(`| ${entries.toLocaleString("en-US")} | ${edits ? "edits" : "linear"} | ${versions.toFixed(2)} | ${typed.toFixed(2)} | ${used.toFixed(2)} | ${context.toFixed(2)} | ${(versions + typed + context).toFixed(2)} | ${(used + context).toFixed(2)} |`);
			await stop(a);
		}
	}
	console.log(["", "p50 in ms, 15 runs after 3 warm-ups", "", "| Entries | Shape | versions | showTyped | usage | context | message_start | message_end |", "|---:|---|---:|---:|---:|---:|---:|---:|", ...rows, ""].join("\n"));
}, 300_000);
