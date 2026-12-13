/**
 * Live View (docs/spec/33 §19, 30 §4.2): the browser of an agent on your server, watched and taken over from the Mac.
 * The owner opens a site in the agent's own tab, clicks, types a sign-in (the password too: their hands, not the
 * agent's), and the agent then reads the page signed in. Real: both engines, the server behind its TLS front door, its
 * Chromium (Chrome where this runs); the Mac relays the frames to the app's connection. Skipped without Chromium.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { findChromium, ServerBrowser } from "../src/host/browser.js";
import { FrontDoor } from "../src/host/front-door.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import { ServerState } from "../src/host/server-state.js";
import { serverTls } from "../src/host/tls.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

const chromium = findChromium();
let site: Server;
let base: string;
let serverHome: string;
let server: Engine;
let browser: ServerBrowser;
let door: FrontDoor;
let mac: Engine;
let client: TestClient;
const signIns: string[] = [];

// A site with a sign-in: a form (its name field across the top, not focused: a click has to get there), a session
// cookie, then a greeting.
const FORM = `<!doctype html><title>Sign in</title><body style="margin:0">
<form method="post" action="/login"><input name="user" style="position:fixed;top:0;left:0;width:100%;height:120px;font-size:40px">
<input type="password" name="pw" style="margin-top:200px"><button>Sign in</button></form></body>`;

const engineFor = (home: string, host?: ConstructorParameters<typeof Engine>[0]["host"]) =>
	new Engine({ paths: enginePaths(home), faux: true, allowPrivateFetch: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, ...(host ? { host } : {}) });

beforeAll(async () => {
	if (!chromium) return;
	site = createServer((req, res) => {
		if (req.method === "POST" && req.url === "/login") {
			let body = "";
			req.on("data", (c) => (body += c));
			req.on("end", () => {
				const form = new URLSearchParams(body);
				signIns.push(`${form.get("user")}:${form.get("pw")}`);
				res.writeHead(303, { location: "/", "set-cookie": `session=${form.get("user")}; Path=/` });
				res.end();
			});
			return;
		}
		const who = /session=(\w+)/.exec(req.headers.cookie ?? "")?.[1];
		res.writeHead(200, { "content-type": "text/html" });
		res.end(who ? `<!doctype html><title>Account</title><h1>Hello, ${who}</h1><p>Your orders: none.</p>` : FORM);
	});
	await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
	base = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;

	serverHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-live-server-")));
	const state = new ServerState(serverHome);
	server = engineFor(serverHome, { secrets: new FileSecretStore(serverHome), ownerToken: () => state.ownerToken() });
	await server.listen();
	// As serve.ts: its Chromium answers the browser tools and streams Live View.
	browser = new ServerBrowser(serverHome, chromium);
	server.app.addToolServer((call) => browser.tool(call), { browser: true });
	server.liveBrowser = browser;
	door = new FrontDoor({ engine: { acceptStream: (s) => server.acceptStream(s), hostedAgents: () => server.hosted.list() }, version: "test", ownerToken: () => state.ownerToken(), pair: (code) => state.pair(code), tls: serverTls(serverHome, { host: "127.0.0.1" }) });
	const url = `https://127.0.0.1:${await door.listen(0, "127.0.0.1")}`;

	const macHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-live-mac-")));
	mac = engineFor(macHome);
	await mac.listen();
	client = await TestClient.connect(enginePaths(macHome).socket);
	client.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	await client.call("engine.hello", { token: readFileSync(enginePaths(macHome).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	await client.call("cloud.pair", { url, code: state.newCode().code });
}, 60_000);

afterAll(async () => {
	client?.close();
	await mac?.stop();
	await door?.close();
	browser?.stop();
	await server?.stop();
	site?.close();
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 400)}`);
		await new Promise((r) => setTimeout(r, 50));
	}
}

type Frame = { liveId: string; data: string; width: number; height: number; url?: string };
const frames = (liveId: string) => client.notifications.filter((n) => n.method === "browser.liveFrame" && n.params.liveId === liveId).map((n) => n.params as Frame);

test.skipIf(!chromium)("the owner watches an agent's browser on the server, signs it in by hand, and the agent reads the page signed in", async () => {
	const { ref } = await client.call<{ ref: { kind: "agent"; id: string } }>("agents.create", { name: "Shopper", owner: "Ana", model: { provider: "faux", id: "faux-1" } });
	const got = await client.call<{ definition: Record<string, unknown> & { tools: Record<string, unknown> }; instructions: string }>("agents.get", { ref });
	await client.call("agents.save", { ref, definition: { ...got.definition, tools: { ...got.definition.tools, browser: { use: "allowed", sites: ["127.0.0.1"] } } }, instructions: got.instructions });
	// Here, Live View isn't how you watch it: the app's own browser is.
	await expect(client.call("browser.liveStart", { ref })).rejects.toThrow(/on this Mac: watch it in Piopio's own browser/);
	await client.call("agents.move", { ref, to: "cloud" });

	// Watch: a blank tab in its own profile, streamed (JPEG frames with the page's size).
	const { liveId } = await client.call<{ liveId: string }>("browser.liveStart", { ref });
	const open = (event: Record<string, unknown>) => client.call<{ problem?: string }>("browser.liveInput", { liveId, event });
	expect(await open({ kind: "open", url: base })).toEqual({});
	const shown = await until(() => frames(liveId), (f) => f.some((x) => x.url === base));
	const frame = shown.at(-1)!;
	expect(Buffer.from(frame.data, "base64").subarray(0, 3).toString("hex")).toBe("ffd8ff");
	expect(frame.width).toBeGreaterThan(300);

	// A click where the frame shows the name field (a fraction of the frame), then the sign-in typed by the owner.
	await open({ kind: "mouse", type: "move", x: 0.5, y: 60 / frame.height });
	await open({ kind: "mouse", type: "down", x: 0.5, y: 60 / frame.height });
	await open({ kind: "mouse", type: "up", x: 0.5, y: 60 / frame.height });
	await open({ kind: "text", text: "ana" });
	await open({ kind: "key", key: "Tab" });
	await open({ kind: "text", text: "test-password-not-real" });
	await open({ kind: "key", key: "Enter" });
	await until(() => signIns, (s) => s.length === 1);
	expect(signIns).toEqual(["ana:test-password-not-real"]);
	// An address the server's browser mustn't open, refused.
	expect((await open({ kind: "open", url: "file:///etc/passwd" })).problem).toMatch(/http and https/);

	// The agent, in the same tab, reads the page signed in.
	await client.call("sessions.subscribe", { ref });
	await client.call("sessions.submit", { ref, input: { text: "call: browser_read | {}" } });
	const read = await until(
		async () => JSON.stringify((await client.call<{ items: unknown[] }>("sessions.open", { ref })).items),
		(t) => /Hello, ana/.test(t),
	);
	expect(read).toMatch(/Your orders: none/);

	// Stop: no more frames, and its input says it ended.
	await client.call("browser.liveStop", { liveId });
	const count = frames(liveId).length;
	await new Promise((r) => setTimeout(r, 500));
	expect(frames(liveId).length).toBe(count);
	await expect(open({ kind: "key", key: "Enter" })).rejects.toThrow(/ended/);

	// The sign-in outlives Chromium (33 §20): its cookies were kept, private, in the server's data folder...
	const jar = join(serverHome, "browser", "cookies", `agent_${ref.id}.json`);
	await until(() => existsSync(jar), Boolean);
	expect(statSync(jar).mode & 0o777).toBe(0o600);
	expect(readFileSync(jar, "utf8")).toMatch(/"name":"session","value":"ana"/);
	// ...so after Chromium starts again (a server restart), the agent's profile is still signed in.
	browser.stop();
	await new Promise((r) => setTimeout(r, 500));
	const again = await client.call<{ liveId: string }>("browser.liveStart", { ref });
	await client.call("browser.liveInput", { liveId: again.liveId, event: { kind: "open", url: base } });
	await until(() => frames(again.liveId), (f) => f.some((x) => x.url === base));
	await client.call("browser.liveStop", { liveId: again.liveId });
	const reads = async () => {
		const items = (await client.call<{ items: { kind: string; tools?: { tool: string; status: string; output?: string }[] }[] }>("sessions.open", { ref })).items;
		return items.flatMap((i) => i.tools ?? []).filter((t) => t.tool === "browser_read" && t.status === "done").map((t) => t.output ?? "");
	};
	const before = (await reads()).length;
	await client.call("sessions.submit", { ref, input: { text: "call: browser_read | {}" }, whenBusy: "followUp" });
	const after = await until(reads, (r) => r.length > before);
	expect(after.at(-1)).toMatch(/Hello, ana/);

	// It goes back to the Mac: its sign-ins don't stay behind on the server.
	await client.call("agents.move", { ref, to: "local" });
	expect(existsSync(jar)).toBe(false);
}, 90_000);
