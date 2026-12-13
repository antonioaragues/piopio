/**
 * K2 end to end (docs/spec/30 K2): a chat moves from the Mac's engine to the Worker (Miniflare here), keeps answering
 * there through the Mac, is renamed there, comes back with both halves of its history and runs on the Mac again, then
 * moves up again and is deleted there. Both are real: the Mac's engine and the Worker bundle; the models are faux.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { enginePaths } from "../../engine/src/paths.js";
import { Engine } from "../../engine/src/server.js";
import { TestClient } from "../../engine/test/client.js";

const TOKEN = "k2-test-owner-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };

let mf: Miniflare;
let base: string;
let engine: Engine;
let client: TestClient;
let home: string;

beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true }, CHAT: { className: "ChatDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "200" },
		}),
	);
	base = (await mf.ready).href.replace(/\/$/, "");
	home = mkdtempSync(join(tmpdir(), "piopio-k2-"));
	const paths = enginePaths(home);
	engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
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
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 500)}`);
		await new Promise((r) => setTimeout(r, 100));
	}
}

const text = (items: { kind: string; text?: string; parts?: { text: string }[] }[]) => items.map((i) => i.text ?? i.parts?.map((p) => p.text).join("") ?? "").join("\n");

test("a chat moves to the Worker, answers there through the Mac, and comes back whole", async () => {
	const { ref } = await client.call<{ ref: { kind: "thread"; id: string } }>("sessions.create", { kind: "thread", model: { provider: "faux", id: "faux-1" } });
	await client.call("sessions.subscribe", { ref });
	const open = () => client.call<{ items: never[]; state: { status: string } }>("sessions.open", { ref });
	const items = async () => text((await open()).items);
	const idle = () => until(async () => (await open()).state.status, (s) => s === "idle");
	await client.call("sessions.submit", { ref, input: { text: "First, on the Mac" }, whenBusy: "followUp" });
	await until(items, (s) => /First, on the Mac/.test(s) && /Echo|faux/i.test(s));
	await idle();
	const entry = () => (engine.sessions as unknown as { entries: Map<string, { sessionFile?: string; model?: { id: string } }> }).entries.get(ref.id);
	const sessionFile = entry()!.sessionFile!;

	const moved = await client.call<{ location?: string }>("sessions.moveToCloud", { ref });
	expect(moved.location).toBe("cloud");
	expect(existsSync(sessionFile)).toBe(false);
	// The Worker has its history, and answers through the Mac.
	await until(items, (s) => /First, on the Mac/.test(s));
	await client.call("sessions.submit", { ref, input: { text: "Second, in the cloud" }, whenBusy: "followUp" });
	await until(items, (s) => /Second, in the cloud/.test(s) && (s.match(/Echo|echo/g) ?? []).length >= 2);
	await idle();

	await client.call("sessions.rename", { ref, title: "Named in the cloud" });
	await until(async () => (await client.call<{ sessions: { ref: { id: string }; title: string }[] }>("sessions.list", { kind: "thread" })).sessions.find((s) => s.ref.id === ref.id)?.title, (t) => t === "Named in the cloud");
	// Something the Worker's chat can't do says so.
	await expect(client.call("sessions.regenerate", { ref, itemId: "x" })).rejects.toThrow(/can't do that yet .* Bring it back/);

	const back = await client.call<{ location?: string; title: string }>("sessions.moveToMac", { ref });
	expect(back).toMatchObject({ title: "Named in the cloud" });
	expect(back.location).toBeUndefined();
	expect(entry()!.model?.id).toBe("faux-1");
	expect(await items()).toMatch(/First, on the Mac[\s\S]*Second, in the cloud/);
	await client.call("sessions.submit", { ref, input: { text: "Third, home again" }, whenBusy: "followUp" });
	await until(items, (s) => /Third, home again/.test(s) && (s.match(/Echo|echo|faux/gi) ?? []).length >= 3);
	await idle();

	// Up again, then deleted there: gone on both sides.
	await client.call("sessions.moveToCloud", { ref });
	await client.call("sessions.delete", { ref });
	expect((await client.call<{ sessions: { ref: { id: string } }[] }>("sessions.list", { kind: "thread" })).sessions.some((s) => s.ref.id === ref.id)).toBe(false);
}, 90_000);

test("a Build session needs the Worker's build machine (K7): without one, the move says so", async () => {
	const { ref } = await client.call<{ ref: { kind: "build"; id: string } }>("sessions.create", { kind: "build", cwd: home, model: { provider: "faux", id: "faux-1" } });
	await expect(client.call("sessions.moveToCloud", { ref })).rejects.toThrow(/no build machine yet: click Update/);
});
