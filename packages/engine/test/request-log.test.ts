import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Snapshot } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { UsageLedger } from "../src/ledger.js";
import { enginePaths } from "../src/paths.js";
import { toolTokens } from "../src/runtimes/context-breakdown.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

type Ctx = { home: string; engine: Engine; client: TestClient };
const open: Ctx[] = [];

async function start(): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-reqlog-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	const ctx = { home, engine, client };
	open.push(ctx);
	return ctx;
}

afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

async function idle(a: Ctx, ref: unknown, assistants: number): Promise<Snapshot> {
	for (let i = 0; i < 300; i++) {
		const s: Snapshot = await a.client.call("sessions.open", { ref });
		if (s.state.status === "idle" && s.items.filter((x) => x.kind === "assistant").length >= assistants && s.items.at(-1)?.kind === "assistant") return s;
		await new Promise((r) => setTimeout(r, 30));
	}
	throw new Error("did not settle");
}

test("each model request of a Build turn is logged: the provider's counts and the input by category and tool", async () => {
	const a = await start();
	const project = mkdtempSync(join(tmpdir(), "piopio-reqlog-project-"));
	writeFileSync(join(project, "notes.txt"), "a line of notes\n".repeat(400));
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: project, approvalMode: "full_auto" });
	await a.client.call("sessions.subscribe", { ref });
	await a.client.call("sessions.submit", { ref, input: { text: "read: notes.txt" } });
	await idle(a, ref, 1);
	const rows = a.engine.hub.ledger.requests(new Date(0)).filter((r) => r.source === ref.id);
	// One request that called read, one that answered after reading.
	expect(rows.length).toBeGreaterThanOrEqual(2);
	expect(rows.every((r) => r.purpose === "turn" && r.sourceKind === "build" && r.groups.conversation! > 0)).toBe(true);
	expect(rows[0]!.tools.read ?? 0).toBe(0);
	const after = rows.at(-1)!;
	// The file's 6,400 characters came back as read's result: about 1,600 tokens of it.
	expect(after.tools.read).toBeGreaterThan(1_500);
	expect(after.groups.toolUse).toBeGreaterThanOrEqual(after.tools.read!);
	expect(after.messages).toBeGreaterThan(rows[0]!.messages!);
	// Numbers and names only: nothing of the file.
	expect(JSON.stringify(rows)).not.toContain("a line of notes");
}, 30_000);

test("toolTokens counts calls and results per tool name; a failed answer's calls don't count", () => {
	const call = (name: string, stopReason = "toolUse") => ({ role: "assistant", stopReason, content: [{ type: "toolCall", id: name, name, arguments: { path: "x" } }] });
	const result = (name: string, text: string) => ({ role: "toolResult", toolCallId: name, toolName: name, content: [{ type: "text", text }], isError: false });
	const tokens = toolTokens([call("read"), result("read", "x".repeat(4_000)), call("grep", "error"), result("grep", "y".repeat(400))] as never);
	expect(tokens.read).toBeGreaterThan(1_000);
	expect(tokens.grep).toBeGreaterThan(90);
	expect(tokens.grep).toBeLessThan(150);
});

test("request mixes older than 90 days go when the ledger opens", () => {
	const file = join(mkdtempSync(join(tmpdir(), "piopio-reqlog-db-")), "usage.db");
	const row = { source: "bld_1", sourceKind: "build", purpose: "turn", input: 10, output: 2, cacheRead: 100, cacheWrite: 0, groups: { conversation: 5 }, tools: {} };
	const ledger = new UsageLedger(file);
	ledger.recordRequest({ ...row, at: new Date(Date.now() - 91 * 86_400_000).toISOString() });
	ledger.recordRequest({ ...row, at: new Date().toISOString() });
	ledger.close();
	const reopened = new UsageLedger(file);
	expect(reopened.requests(new Date(0))).toEqual([expect.objectContaining({ source: "bld_1", cacheRead: 100, groups: { conversation: 5 } })]);
	reopened.close();
});

test("scripts/request-mix.mjs reports the baseline from a ledger", () => {
	const file = join(mkdtempSync(join(tmpdir(), "piopio-reqlog-db-")), "usage.db");
	const ledger = new UsageLedger(file);
	const at = new Date().toISOString();
	ledger.recordRequest({ at, source: "bld_1", sourceKind: "build", purpose: "turn", provider: "anthropic", model: "claude-sonnet-5-5", input: 1_000, output: 300, cacheRead: 18_000, cacheWrite: 1_000, usd: 0.01, messages: 9, groups: { instructions: 6_000, toolUse: 9_000 }, tools: { read: 6_000, bash: 3_000 } });
	ledger.recordRequest({ at, source: "bld_1", sourceKind: "utility", purpose: "follow_ups", provider: "anthropic", model: "claude-haiku-5-5", input: 900, output: 2, cacheRead: 0, cacheWrite: 0, messages: 1, groups: {}, tools: {} });
	ledger.close();
	const out = execFileSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "request-mix.mjs"), "--db", file], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	expect(out).toContain("1 conversation requests in 1 conversations; 1 utility requests.");
	// Cache reads were 18,000 of 20,000 input tokens.
	expect(out).toContain("| anthropic/claude-sonnet-5-5 | 1 | 1,000 | 18,000 | 1,000 | 300 | 90.0% | 0.0100 |");
	expect(out).toContain("| toolUse | 9,000 | 60.0% |");
	expect(out).toContain("| read | 6,000 | 40.0% |");
	expect(out).toContain("| follow_ups | 1 | 900 | 2 | 100.0% | 0.0000 |");
});
