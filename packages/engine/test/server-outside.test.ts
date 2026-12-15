/**
 * Outside agents on your own server (docs/spec/41 MS3): the server's front door serves `/mcp` and its sign-in at the
 * address clients reach it by, and you approve on your Mac's sheet, which the server reaches through the Mac Bridge.
 * Settings on the Mac turns it on and lists its grants (`on: "cloud"`). Both engines are real; the door is plain HTTP
 * here, as behind a proxy that does TLS (PIOPIO_SERVER_HTTP), so the SDK's client can reach it as is.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import { FrontDoor } from "../src/host/front-door.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import { ServerState } from "../src/host/server-state.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

let server: Engine;
let door: FrontDoor;
let state: ServerState;
let mac: Engine;
let client: TestClient;
let url: string;
const asked: { client: string; where?: string; agents?: { name: string }[] }[] = [];

const engineFor = (home: string, host?: ConstructorParameters<typeof Engine>[0]["host"]) =>
	new Engine({ paths: enginePaths(home), faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, ...(host ? { host } : {}) });

beforeAll(async () => {
	const serverHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-server-outside-")));
	state = new ServerState(serverHome);
	server = engineFor(serverHome, { secrets: new FileSecretStore(serverHome), ownerToken: () => state.ownerToken() });
	await server.listen();
	door = new FrontDoor({
		engine: { acceptStream: (s) => server.acceptStream(s), hostedAgents: () => server.hosted.list(), acceptBridge: (s) => server.acceptBridge(s), outside: server.outside },
		version: "test",
		ownerToken: () => state.ownerToken(),
		pair: (code) => state.pair(code),
	});
	url = `http://127.0.0.1:${await door.listen(0, "127.0.0.1")}`;

	const macHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-mac-outside-")));
	mac = engineFor(macHome);
	await mac.listen();
	client = await TestClient.connect(enginePaths(macHome).socket);
	client.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	client.appConsent = (p) => {
		asked.push(p);
		return { decision: "allow", scope: { access: "read_only", allProjects: true, projects: [], loose: false, memory: { aboutMe: false, notes: false } } };
	};
	await client.call("engine.hello", { token: readFileSync(enginePaths(macHome).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set", "app.consent"] });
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

/** Registration, the authorize page and its wait, as a hosted client does them; the code's redirect, or the page. */
async function signIn(base: string) {
	const registered = await (await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"] }) })).json();
	const verifier = randomBytes(32).toString("base64url");
	const authorize = new URL(`${base}/authorize`);
	const params = { response_type: "code", client_id: registered.client_id, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s1" };
	for (const [k, v] of Object.entries(params)) authorize.searchParams.set(k, v);
	const page = await fetch(authorize);
	const html = await page.text();
	const wait = /authorize\/wait\?id=([\w-]+)/.exec(html)?.[1];
	const back = wait ? new URL((await until(async () => (await fetch(`${base}/authorize/wait?id=${wait}`)).json(), (s: { state: string }) => s.state !== "pending")).location) : undefined;
	return { registered, verifier, page: { status: page.status, html }, back };
}

test("off, the door knows nothing of /mcp; on, the Mac shows the server's address and its grants apart from its own", async () => {
	expect((await fetch(`${url}/.well-known/oauth-protected-resource`)).status).toBe(404);
	expect((await fetch(`${url}/mcp`, { method: "POST" })).status).toBe(404);
	const on = await client.call("outside.enable", { enabled: true, on: "cloud" });
	expect(on).toMatchObject({ enabled: true, url: `${url}/mcp`, certificate: "trusted", grants: [] });
	// This Mac's own stays off.
	expect(await client.call("outside.status")).toEqual({ enabled: false, grants: [] });
	// Behind a proxy that does TLS, the addresses it gives are https.
	const meta = await (await fetch(`${url}/.well-known/oauth-protected-resource`, { headers: { "x-forwarded-proto": "https" } })).json();
	expect(meta).toMatchObject({ resource: `${url.replace("http:", "https:")}/mcp`, authorization_servers: [url.replace("http:", "https:")] });
});

test("a hosted client signs in, you approve on the Mac, it reads; revoked from the Mac, it can't", async () => {
	await until(() => server.serverBridge!.connected, Boolean);
	await client.call("outside.enable", { enabled: true, on: "cloud" });
	const { registered, verifier, page, back } = await signIn(url);
	expect(page.html).toContain("on your server");
	expect(asked.at(-1)).toMatchObject({ client: "ChatGPT", where: "server" });
	expect(back!.searchParams.get("state")).toBe("s1");
	const code = back!.searchParams.get("code")!;
	const tokens = await (await fetch(`${url}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: registered.client_id, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect", code_verifier: verifier }) })).json();
	expect(tokens.access_token).toBeTruthy();

	const mcp = new Client({ name: "chatgpt", version: "1" });
	await mcp.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
	const names = (await mcp.listTools()).tools.map((t) => t.name);
	expect(names).toContain("capabilities");
	expect(names).not.toContain("start");
	const caps = (await mcp.callTool({ name: "capabilities", arguments: {} })) as { content: { text: string }[] };
	expect(caps.content[0]!.text).toContain("read_only");
	await mcp.close();

	// The grant is the server's, listed and revoked from the Mac.
	const status = await client.call<{ grants: { id: string; client: string }[] }>("outside.status", { on: "cloud" });
	expect(status.grants.map((g) => g.client)).toEqual(["ChatGPT"]);
	await client.call("outside.grants.revoke", { id: status.grants[0]!.id, on: "cloud" });
	const refused = await fetch(`${url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }) });
	expect(refused.status).toBe(401);
});

test("a browser page elsewhere can't call it, and with Piopio closed on the Mac the sign-in says where to approve", async () => {
	await client.call("outside.enable", { enabled: true, on: "cloud" });
	expect((await fetch(`${url}/mcp`, { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);
	// The Mac's engine is up but its app isn't: the bridge asks, and nobody there can answer.
	const before = asked.length;
	client.close();
	await new Promise((r) => setTimeout(r, 200));
	const { back } = await signIn(url);
	expect(asked.length).toBe(before);
	expect(back!.searchParams.get("error")).toBe("access_denied");
	expect(back!.searchParams.get("error_description")).toContain("Open Piopio on your Mac");
});
