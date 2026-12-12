/**
 * Piopio Server PS0 end to end (docs/spec/33): a server (the engine hosting agents, behind its TLS front door with its
 * own certificate) and a Mac's engine that pairs with it by code, pins its certificate, gives it its model key, moves
 * an agent up, talks to it, reads its memory and its own changes, and brings it back. Both engines are real; the model
 * is the faux one.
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
let store: FileSecretStore;
let fingerprint: string;
let url: string;
let mac: Engine;
let client: TestClient;

const engineFor = (home: string, host?: ConstructorParameters<typeof Engine>[0]["host"]) =>
	new Engine({ paths: enginePaths(home), faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, ...(host ? { host } : {}) });

beforeAll(async () => {
	const serverHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-server-")));
	state = new ServerState(serverHome);
	store = new FileSecretStore(serverHome);
	server = engineFor(serverHome, { secrets: store, ownerToken: () => state.ownerToken() });
	await server.listen();
	const tls = serverTls(serverHome, { host: "127.0.0.1" });
	fingerprint = tls.fingerprint;
	door = new FrontDoor({ engine: { acceptStream: (s) => server.acceptStream(s), hostedAgents: () => server.hosted.list() }, version: "test", ownerToken: () => state.ownerToken(), pair: (code) => state.pair(code), tls, limits: { failures: 3, windowMs: 60_000, lockMs: 60_000 } });
	url = `https://127.0.0.1:${await door.listen(0, "127.0.0.1")}`;

	const macHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-mac-")));
	mac = engineFor(macHome);
	await mac.listen();
	client = await TestClient.connect(enginePaths(macHome).socket);
	client.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	await client.call("engine.hello", { token: readFileSync(enginePaths(macHome).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
}, 60_000);

afterAll(async () => {
	client?.close();
	await mac?.stop();
	await door?.close();
	await server?.stop();
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 500)}`);
		await new Promise((r) => setTimeout(r, 50));
	}
}

const text = (items: { kind: string; text?: string; parts?: { text: string }[] }[]) => items.map((i) => i.text ?? i.parts?.map((p) => p.text).join("") ?? "").join("\n");

test("the front door: only health and pairing are open, and bad tokens lock an address out", async () => {
	// Node's fetch won't take the server's own certificate; this test asks the way the Mac does (pinned).
	const { pinnedFetch, presentedCertificate } = await import("../src/host/pinned.js");
	const presented = await presentedCertificate(url);
	expect(presented).toMatchObject({ authorized: false, fingerprint });
	const f = pinnedFetch(presented.pem);
	expect(await (await f(`${url}/v1/health`)).json()).toMatchObject({ ok: true, kind: "server", paired: false });
	// Not paired yet: everything else says so.
	expect((await f(`${url}/v1/agents`, { headers: { Authorization: "Bearer x" } })).status).toBe(503);
	expect((await f(`${url}/v1/nope`)).status).toBe(404);
});

test("pair, move an agent up, talk to it, its memory and own changes, bring it back", async () => {
	// A wrong code is refused; the printed one works once.
	state.newCode();
	await expect(client.call("cloud.pair", { url, code: "WRNG-CODE" })).rejects.toThrow(/pairing code is wrong/);
	const { code } = state.newCode();
	const paired = await client.call<{ connected: boolean; kind: string; fingerprint: string; reachable: boolean }>("cloud.pair", { url, code: code.toLowerCase() });
	expect(paired).toMatchObject({ connected: true, kind: "server", fingerprint, reachable: true });
	await expect(client.call("cloud.pair", { url, code })).rejects.toThrow(/wrong, used or expired/);
	// The Mac gave the server its model key, and nothing else.
	await until(() => store.names(), (n) => n.includes("provider.openrouter.apiKey"));
	expect(await store.get("provider.openrouter.apiKey")).toBe("sk-or-test-not-a-real-key");

	const { ref } = await client.call("agents.create", { name: "Helper", owner: "Ana", template: "personal-assistant", model: { provider: "faux", id: "faux-1" } });
	await client.call("automations.add", { runsAs: ref.id, when: "0 8 * * 1-5", prompt: "Tell me what's ahead today" });
	await mac.memory.builtin.retain(`${ref.id}/owner`, { content: "Ana lives in Bilbao", kind: "fact", createdBy: "agent" });

	const up = await client.call<{ lines: string[] }>("agents.move", { ref, to: "cloud" });
	expect(up.lines[0]).toBe("Helper runs in your cloud now: it keeps going with your Mac off.");
	expect(up.lines).toEqual(expect.arrayContaining(["Automations: 1 now run in the cloud.", "Memory: 1 record."]));
	// On the server: hosted, with its automation and memory there; gone from the Mac.
	expect(server.hosted.list()).toEqual([expect.objectContaining({ id: ref.id, name: "Helper" })]);
	expect((await client.call<{ agents: { id: string }[] }>("cloud.status")).agents.map((a) => a.id)).toEqual([ref.id]);
	expect(server.automations!.list().filter((a) => a.runsAs === ref.id).map((a) => a.cron)).toEqual(["0 8 * * 1-5"]);
	expect((await server.memory.builtin.recall([`${ref.id}/owner`], "Bilbao")).map((h) => h.text)).toContain("Ana lives in Bilbao");
	expect(mac.memory.builtin.banks().filter((b) => b.bank.startsWith(ref.id))).toEqual([]);

	// Its conversation, through the Mac's engine.
	const people = await client.call<{ people: { contactId: string }[] }>("agents.conversations", { ref });
	const mine = { ...ref, conversationId: `person:${people.people[0]!.contactId}` };
	await client.call("sessions.subscribe", { ref: mine });
	await client.call("sessions.submit", { ref: mine, input: { text: "Hello from the Mac" } });
	await until(() => client.call<{ items: never[] }>("sessions.open", { ref: mine }).then((s) => text(s.items)), (s) => s.includes("Hello from the Mac") && /Echo|faux/i.test(s), 15_000);

	// Pause and its status; Run now.
	await client.call("agents.pause", { ref, paused: true });
	const agentOf = async () => (await client.call<{ sessions: { ref: { id: string }; agent?: { status?: { paused: boolean } } }[] }>("sessions.list", { kind: "agent" })).sessions.find((s) => s.ref.id === ref.id)?.agent;
	expect((await agentOf())?.status?.paused).toBe(true);
	await client.call("agents.pause", { ref, paused: false });
	const { runId } = await client.call<{ runId: string }>("agents.runNow", { ref, prompt: "Run your usual check now." });
	await until(() => client.call<{ runs: { id: string; status: string }[] }>("agents.runs", { ref }), (r) => r.runs.some((x) => x.id === runId && x.status === "done"), 15_000);

	// Its memory view reads the server's.
	const memory = await client.call<{ provider: string; partitions: { bank: string }[] }>("agents.memory", { ref });
	expect(memory.provider).toBe("cloud");
	await client.call("memory.add", { provider: "cloud", bank: memory.partitions[0]!.bank, text: "Ana takes the 8:10 train" });
	expect((await server.memory.builtin.recall([`${ref.id}/owner`], "train")).map((h) => h.text)).toContain("Ana takes the 8:10 train");

	// A change it makes itself on the server is read into the Mac's folder; a stale Mac edit is refused.
	await server.sessions.agents.updateAgentSelf(ref.id, { name: "Ayudante" });
	await client.call("agents.pause", { ref, paused: false });
	const renamed = await client.call<{ definition: Record<string, unknown> & { name: string }; instructions: string; history: { message: string }[] }>("agents.get", { ref });
	expect(renamed.definition.name).toBe("Ayudante");
	expect(renamed.history[0]?.message).toBe("In your cloud: Change its name or line");
	await server.sessions.agents.updateAgentSelf(ref.id, { description: "Keeps Ana on time" });
	await expect(client.call("agents.save", { ref, definition: { ...renamed.definition, description: "From the Mac" }, instructions: renamed.instructions })).rejects.toThrow(/changed itself in your cloud since/);
	const fresh = await client.call<{ definition: Record<string, unknown>; instructions: string }>("agents.get", { ref });
	expect(fresh.definition.description).toBe("Keeps Ana on time");
	expect(await client.call("agents.save", { ref, definition: { ...fresh.definition, name: "Helper" }, instructions: fresh.instructions })).toMatchObject({ saved: true });
	expect(server.sessions.agents.agentDefinition(ref.id).definition.name).toBe("Helper");

	// Back: memory and the automation come home; nothing of it stays on the server.
	const down = await client.call<{ lines: string[] }>("agents.move", { ref, to: "local" });
	expect(down.lines[0]).toBe("Helper runs on this Mac again: it stops while your Mac sleeps or is off.");
	expect(down.lines).toEqual(expect.arrayContaining(["Automations: 1 run on this Mac again."]));
	expect((await mac.memory.builtin.recall([`${ref.id}/owner`], "train")).map((h) => h.text)).toContain("Ana takes the 8:10 train");
	expect((await client.call<{ automations: { runsAs: string; cron?: string }[] }>("automations.list", {})).automations.filter((a) => a.runsAs === ref.id).map((a) => a.cron)).toEqual(["0 8 * * 1-5"]);
	expect(server.hosted.list()).toEqual([]);
	expect(server.automations!.list().filter((a) => a.runsAs === ref.id)).toEqual([]);
	expect(server.memory.builtin.banks().filter((b) => b.bank.startsWith(ref.id))).toEqual([]);
	await client.call("cloud.disconnect");
}, 120_000);

test("a socket with a bad token is refused at the door, and the address is locked out after a few", async () => {
	const { pinnedWebSocket } = await import("../src/host/pinned.js");
	const pem = (await (await import("../src/host/pinned.js")).presentedCertificate(url)).pem;
	const open = (token: string) =>
		new Promise<string>((resolve) => {
			const ws = pinnedWebSocket(pem)(`${url.replace("https", "wss")}/v1/ws?agent=agt_x`, token) as unknown as import("ws").WebSocket;
			ws.on("open", () => (ws.close(), resolve("open")));
			ws.on("unexpected-response", (_req, res) => resolve(String(res.statusCode)));
			ws.on("error", () => resolve("error"));
		});
	expect(await open("nope")).toBe("401");
	expect(await open("nope")).toBe("401");
	expect(await open("nope")).toBe("401");
	// Locked out now, even with the right token.
	expect(await open(state.ownerToken() ?? "")).toBe("429");
});
