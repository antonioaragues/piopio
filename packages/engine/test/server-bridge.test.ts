/**
 * The Mac Bridge to your own server (docs/spec/33 §3; the Worker's is K5): the Mac's engine keeps one outbound socket to
 * its server's front door, and an agent hosted there adds an Apple Reminder through it (the Mac app answers, with the
 * agent's grants as the Mac has them). With the Mac away, the agent's call says so at once; pairing again closes an
 * old bridge. Both engines are real, the server behind its TLS front door; the test client answers `app.tool` as the
 * Mac app does.
 */
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { FrontDoor } from "../src/host/front-door.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import { ServerState } from "../src/host/server-state.js";
import { serverTls } from "../src/host/tls.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

let server: Engine;
let door: FrontDoor;
let state: ServerState;
let mac: Engine;
let client: TestClient;
let url: string;
const asked: { name: string; args: Record<string, unknown>; agent: { id: string }; groups: string[] }[] = [];

const engineFor = (home: string, host?: ConstructorParameters<typeof Engine>[0]["host"]) =>
	new Engine({ paths: enginePaths(home), faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, ...(host ? { host } : {}) });

beforeAll(async () => {
	const serverHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-server-bridge-")));
	state = new ServerState(serverHome);
	server = engineFor(serverHome, { secrets: new FileSecretStore(serverHome), ownerToken: () => state.ownerToken() });
	await server.listen();
	door = new FrontDoor({ engine: { acceptStream: (s) => server.acceptStream(s), hostedAgents: () => server.hosted.list(), acceptBridge: (s) => server.acceptBridge(s) }, version: "test", ownerToken: () => state.ownerToken(), pair: (code) => state.pair(code), tls: serverTls(serverHome, { host: "127.0.0.1" }) });
	url = `https://127.0.0.1:${await door.listen(0, "127.0.0.1")}`;

	const macHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-mac-bridge-")));
	mac = engineFor(macHome);
	await mac.listen();
	client = await TestClient.connect(enginePaths(macHome).socket);
	client.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	client.appTool = (p) => {
		asked.push(p);
		return { ok: true, output: `Added “${String(p.args?.title)}” to Reminders.` };
	};
	await client.call("engine.hello", { token: readFileSync(enginePaths(macHome).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set", "app.tool"] });
	await client.call("cloud.pair", { url, code: state.newCode().code });
}, 60_000);

afterAll(async () => {
	client?.close();
	await mac?.stop();
	await door?.close();
	await server?.stop();
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 600)}`);
		await new Promise((r) => setTimeout(r, 50));
	}
}

const bridge = async () => (await client.call<{ bridge?: string }>("cloud.status")).bridge;

test("an agent on your server adds an Apple Reminder through the Mac, and says it needs the Mac when it's away", async () => {
	await until(bridge, (b) => b === "connected");
	await until(() => server.serverBridge!.connected, Boolean);
	const { ref } = await client.call<{ ref: { kind: "agent"; id: string } }>("agents.create", { name: "Helper", owner: "Ana", model: { provider: "faux", id: "faux-1" } });
	const got = await client.call<{ definition: Record<string, unknown> & { tools: Record<string, unknown> }; instructions: string }>("agents.get", { ref });
	await client.call("agents.save", { ref, definition: { ...got.definition, tools: { ...got.definition.tools, apple: ["reminders"] } }, instructions: got.instructions });
	await client.call("agents.move", { ref, to: "cloud" });
	expect(server.hosted.list().map((a) => a.id)).toEqual([ref.id]);

	const tools = async () => {
		const items = (await client.call<{ items: { kind: string; tools?: { tool: string; status: string; output?: string }[]; tool?: string; status?: string; output?: string }[] }>("sessions.open", { ref })).items;
		return items.flatMap((i) => (i.kind === "steps" ? (i.tools ?? []) : i.kind === "tool" ? [i as { tool: string; status: string; output?: string }] : [])).filter((t) => t.tool === "apple_reminders_create" && (t.status === "done" || t.status === "error"));
	};
	await client.call("sessions.subscribe", { ref });
	await client.call("sessions.submit", { ref, input: { text: 'call: apple_reminders_create | {"title":"Buy milk"}' } });
	const done = await until(tools, (t) => t.length >= 1);
	expect(done[0]!.output).toContain("Added “Buy milk” to Reminders.");
	// The Mac answered with its own grants for this agent.
	expect(asked[0]).toMatchObject({ name: "apple_reminders_create", args: { title: "Buy milk" }, agent: { id: ref.id }, groups: ["reminders"] });

	// The Mac goes away: the agent hears it at once, in words it can act on, and nothing reaches the Mac app. The
	// server's Chromium answers tool calls too (only the browser's), as on a real server; its "not mine" doesn't win.
	const { AppUnavailable } = await import("@piopio/runtime");
	server.app.addToolServer(async () => {
		throw new AppUnavailable("Only the browser is served here.");
	}, { browser: true });
	mac.bridge.stop();
	await until(() => server.serverBridge!.connected, (c) => !c);
	await client.call("sessions.submit", { ref, input: { text: 'call: apple_reminders_create | {"title":"Call the dentist"}' }, whenBusy: "followUp" });
	const away = await until(tools, (t) => t.length >= 2);
	expect(away[1]!.output).toMatch(/owner's Mac isn't reachable now/);
	expect(asked).toHaveLength(1);

	// And comes back.
	mac.bridge.start();
	await until(bridge, (b) => b === "connected");
	await until(() => server.serverBridge!.connected, Boolean);
}, 90_000);

test("pairing the server again closes the old bridge at its next message", async () => {
	await until(() => server.serverBridge!.connected, Boolean);
	// Another pairing replaces the owner's token; the Mac's old socket stops counting at once.
	state.newCode();
	state.pair(state.newCode().code);
	(mac.bridge as unknown as { socket?: WebSocket }).socket?.send("ping");
	await until(() => server.serverBridge!.connected, (c) => !c);
});
