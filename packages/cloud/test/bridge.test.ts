/**
 * K5, the Mac Bridge (docs/spec/30 §5): with Cloudflare connected, the Mac's engine keeps one outbound socket to the
 * Worker, and a cloud agent adds an Apple Reminder through it (the Mac app answers, with the agent's grants as the Mac
 * has them). With the bridge down, the agent's call says at once that it needs the owner's Mac. Both are real: the
 * Worker in Miniflare, the Mac's engine; the test client answers `app.tool` as the Mac app does.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { enginePaths } from "../../engine/src/paths.js";
import { Engine } from "../../engine/src/server.js";
import { TestClient } from "../../engine/test/client.js";

const TOKEN = "k5-test-owner-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };
let mf: Miniflare;
let engine: Engine;
let client: TestClient;
const asked: { name: string; args: Record<string, unknown>; agent: { id: string }; groups: string[] }[] = [];

beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true }, CHAT: { className: "ChatDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "400" },
		}),
	);
	const base = (await mf.ready).href.replace(/\/$/, "");
	const home = mkdtempSync(join(tmpdir(), "piopio-k5-"));
	const paths = enginePaths(home);
	engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	client = await TestClient.connect(paths.socket);
	client.appTool = (p) => {
		asked.push(p);
		return { ok: true, output: `Added “${String(p.args?.title)}” to Reminders.` };
	};
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set", "app.tool"] });
	await client.call("cloud.connect", { url: base, token: TOKEN });
}, 60_000);

afterAll(async () => {
	client?.close();
	await engine?.stop();
	await mf?.dispose();
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 600)}`);
		await new Promise((r) => setTimeout(r, 100));
	}
}

test("a cloud agent adds an Apple Reminder through the Mac, and says it needs the Mac when the bridge is down", async () => {
	await until(async () => (await client.call<{ bridge?: string }>("cloud.status")).bridge, (b) => b === "connected");
	const { ref } = await client.call<{ ref: { kind: "agent"; id: string } }>("agents.create", { name: "Helper", owner: "Ana", model: { provider: "faux", id: "faux-1" } });
	const got = await client.call<{ definition: Record<string, unknown> & { tools: Record<string, unknown> }; instructions: string }>("agents.get", { ref });
	await client.call("agents.save", { ref, definition: { ...got.definition, tools: { ...got.definition.tools, apple: ["reminders"] } }, instructions: got.instructions });
	await client.call("agents.move", { ref, to: "cloud" });

	const tools = async () => {
		const items = (await client.call<{ items: { kind: string; tools?: { tool: string; status: string; output?: string }[]; tool?: string; status?: string; output?: string }[] }>("sessions.open", { ref })).items;
		return items.flatMap((i) => (i.kind === "steps" ? (i.tools ?? []) : i.kind === "tool" ? [i as { tool: string; status: string; output?: string }] : [])).filter((t) => t.tool === "apple_reminders_create" && (t.status === "done" || t.status === "error"));
	};
	await client.call("sessions.subscribe", { ref });
	await client.call("sessions.submit", { ref, input: { text: '/call apple_reminders_create {"title":"Buy milk"}' } });
	const done = await until(tools, (t) => t.length >= 1);
	expect(done[0]!.output).toContain("Added “Buy milk” to Reminders.");
	// The Mac answered with its own grants for this agent.
	expect(asked[0]).toMatchObject({ name: "apple_reminders_create", args: { title: "Buy milk" }, agent: { id: ref.id }, groups: ["reminders"] });

	// The Mac goes away: the agent hears it at once, and nothing reaches the Mac app.
	engine.bridge.stop();
	await until(async () => (await client.call<{ bridge?: string }>("cloud.status")).bridge, (b) => b === "off");
	await new Promise((r) => setTimeout(r, 300));
	await client.call("sessions.submit", { ref, input: { text: '/call apple_reminders_create {"title":"Call the dentist"}' }, whenBusy: "followUp" });
	const away = await until(tools, (t) => t.length >= 2);
	expect(away[1]!.output).toMatch(/owner's Mac isn't reachable now/);
	expect(asked).toHaveLength(1);

	// And comes back.
	engine.bridge.start();
	await until(async () => (await client.call<{ bridge?: string }>("cloud.status")).bridge, (b) => b === "connected");
}, 90_000);
