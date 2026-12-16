/**
 * Outside agents on your Cloudflare cloud (docs/spec/41 §6.2, MS3): the Worker serves `/mcp` and its OAuth sign-in for
 * its agents only, while you have it on. You turn it on and see its grants from the Mac (`on: "cloud"`), and you approve
 * a client on the Mac's sheet, which the Worker reaches through the Mac Bridge (`where: "worker"`). All real: the Worker
 * in Miniflare with its faux model, the Mac's engine, the SDK's MCP client; the test client answers the sheet.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { enginePaths } from "../../engine/src/paths.js";
import { Engine } from "../../engine/src/server.js";
import { TestClient } from "../../engine/test/client.js";
import { Client, StreamableHTTPClientTransport } from "../../engine/test/mcp-client.js";

const TOKEN = "ms3-test-owner-token";
const REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };
let mf: Miniflare;
let base: string;
let engine: Engine;
let client: TestClient;
let helper: { kind: "agent"; id: string };
let other: { kind: "agent"; id: string };
const asked: { client: string; where?: string; projects: unknown[]; agents?: { id: string; name: string }[] }[] = [];

beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true }, CHAT: { className: "ChatDO", useSQLite: true } },
			// ask_agent waits 8 s here (50 s deployed), so a long answer shows what a slow agent does.
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "400", PIOPIO_TEST_ASK_WAIT_MS: "8000" },
		}),
	);
	base = (await mf.ready).href.replace(/\/$/, "");
	const home = mkdtempSync(join(tmpdir(), "piopio-ms3-worker-"));
	const paths = enginePaths(home);
	engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {} });
	await engine.listen();
	client = await TestClient.connect(paths.socket);
	// The sheet: you allow Helper only.
	client.appConsent = (p) => {
		asked.push(p);
		return { decision: "allow", scope: { access: "supervised", allProjects: false, projects: [], loose: false, memory: { aboutMe: false, notes: false }, agents: [helper.id] } };
	};
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set", "app.tool", "app.consent"] });
	await client.call("cloud.connect", { url: base, token: TOKEN });
	for (const name of ["Helper", "Other"]) {
		const { ref } = await client.call<{ ref: { kind: "agent"; id: string } }>("agents.create", { name, owner: "Ana", model: { provider: "faux", id: "faux-1" } });
		await client.call("agents.move", { ref, to: "cloud" });
		if (name === "Helper") helper = ref;
		else other = ref;
	}
}, 120_000);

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

/** Registration, the authorize page and its wait, as a hosted client does them: the redirect back, or the page. */
async function signIn(known?: { client_id: string }) {
	const registered = known ?? (await (await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "ChatGPT", redirect_uris: [REDIRECT] }) })).json()) as { client_id: string };
	const verifier = randomBytes(32).toString("base64url");
	const authorize = new URL(`${base}/authorize`);
	const params = { response_type: "code", client_id: registered.client_id, redirect_uri: REDIRECT, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s1" };
	for (const [k, v] of Object.entries(params)) authorize.searchParams.set(k, v);
	const page = await fetch(authorize);
	const html = await page.text();
	const wait = /authorize\/wait\?id=([\w-]+)/.exec(html)?.[1];
	const back = wait ? new URL((await until(async () => (await (await fetch(`${base}/authorize/wait?id=${wait}`)).json()) as { state: string; location: string }, (s) => s.state !== "pending")).location) : undefined;
	return { registered, verifier, page: { status: page.status, html }, back };
}

const token = (body: Record<string, string>) => fetch(`${base}/token`, { method: "POST", body: new URLSearchParams(body) });
const text = (result: unknown) => (result as { content: { text: string }[] }).content[0]!.text;

test("off, the Worker knows nothing of /mcp; on from the Mac, it shows the Worker's address apart from the Mac's own", async () => {
	expect((await fetch(`${base}/.well-known/oauth-protected-resource`)).status).toBe(404);
	expect((await fetch(`${base}/mcp`, { method: "POST" })).status).toBe(404);
	// Its switch is the owner's.
	expect((await fetch(`${base}/v1/outside/status`)).status).toBe(401);
	const on = await client.call("outside.enable", { enabled: true, on: "cloud" });
	expect(on).toEqual({ enabled: true, url: `${base}/mcp`, certificate: "trusted", grants: [] });
	expect(await client.call("outside.status")).toEqual({ enabled: false, grants: [] });
	const meta = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
	expect(meta).toMatchObject({ issuer: base, token_endpoint: `${base}/token`, code_challenge_methods_supported: ["S256"] });
	expect(await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()).toMatchObject({ resource: `${base}/mcp`, authorization_servers: [base] });
	// A redirect that isn't loopback, https or an app's scheme is refused at registration.
	expect((await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "x", redirect_uris: ["http://example.com/cb"] }) })).status).toBe(400);
});

test("a hosted client signs in, you approve on the Mac, it asks only its agent and reads that conversation; revoked, it can't", async () => {
	await until(async () => (await client.call<{ bridge?: string }>("cloud.status")).bridge, (b) => b === "connected");
	const { registered, verifier, page, back } = await signIn();
	expect(page.html).toContain("your Piopio cloud");
	// The sheet says it's your Worker and offers its agents, no projects.
	expect(asked.at(-1)).toMatchObject({ client: "ChatGPT", where: "worker", projects: [] });
	expect(asked.at(-1)!.agents!.map((a) => a.name).sort()).toEqual(["Helper", "Other"]);
	expect(back!.searchParams.get("state")).toBe("s1");
	const code = back!.searchParams.get("code")!;
	// PKCE: the wrong verifier is refused, and the code is gone after one try.
	expect((await token({ grant_type: "authorization_code", code, client_id: registered.client_id, redirect_uri: REDIRECT, code_verifier: "wrong" })).status).toBe(400);
	expect((await token({ grant_type: "authorization_code", code, client_id: registered.client_id, redirect_uri: REDIRECT, code_verifier: verifier })).status).toBe(400);
	const again = await signIn(registered);
	const tokens = (await (await token({ grant_type: "authorization_code", code: again.back!.searchParams.get("code")!, client_id: registered.client_id, redirect_uri: REDIRECT, code_verifier: again.verifier })).json()) as { access_token: string; refresh_token: string; expires_in: number };
	expect(tokens).toMatchObject({ expires_in: 3600 });
	// A refresh token works once.
	const refreshed = (await (await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: registered.client_id })).json()) as { access_token: string };
	expect(refreshed.access_token).toMatch(/^pio_at_/);
	expect((await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: registered.client_id })).status).toBe(400);

	const mcp = new Client({ name: "chatgpt", version: "1" });
	await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${refreshed.access_token}` } } }));
	expect(mcp.getInstructions()).toContain("ask_agent");
	expect((await mcp.listTools()).tools.map((t) => t.name)).toEqual(["capabilities", "list_agents", "ask_agent", "read_conversation"]);
	expect(JSON.parse(text(await mcp.callTool({ name: "capabilities", arguments: {} })))).toMatchObject({ client: "ChatGPT", agents: ["Helper"], app_open: true });
	expect(JSON.parse(text(await mcp.callTool({ name: "list_agents", arguments: {} })))).toEqual({ agents: [{ name: "Helper" }] });
	const refused = (await mcp.callTool({ name: "ask_agent", arguments: { agent: "Other", message: "Hi" } })) as { isError?: boolean };
	expect([refused.isError, text(refused)]).toEqual([true, "No agent “Other” this client may ask. list_agents shows them."]);
	expect(other.id).toBeTruthy();

	// It asks Helper and gets its answer, from a conversation of its own marked as the client's.
	const asked1 = JSON.parse(text(await mcp.callTool({ name: "ask_agent", arguments: { agent: "Helper", message: "What's on the shopping list?" } })));
	expect(asked1).toMatchObject({ agent: "Helper", conversation_id: `agent:${helper.id}` });
	expect(asked1.answer).toContain("What's on the shopping list?");
	expect(asked1.answer).toContain("[From ChatGPT, an outside agent working for the user]");
	const read = JSON.parse(text(await mcp.callTool({ name: "read_conversation", arguments: { id: asked1.conversation_id } })));
	expect(read).toMatchObject({ id: `agent:${helper.id}`, kind: "agent", status: "idle", title: "ChatGPT and Helper" });
	expect(read.transcript).toContain("**ChatGPT:** [From ChatGPT, an outside agent working for the user]");
	expect(read.transcript).toContain("**Helper:**");
	const notYours = (await mcp.callTool({ name: "read_conversation", arguments: { id: `agent:${other.id}` } })) as { isError?: boolean };
	expect(notYours.isError).toBe(true);
	expect(text(notYours)).toMatch(/^No conversation agent:/);

	// A long answer: it says the agent is still working, and the answer is there to read later.
	const long = `Count with me: ${"one two three four ".repeat(800)}the end.`;
	const slow = JSON.parse(text(await mcp.callTool({ name: "ask_agent", arguments: { agent: "Helper", message: long } }, undefined, { timeout: 60_000 })));
	expect(slow).toMatchObject({ agent: "Helper", status: "working", conversation_id: `agent:${helper.id}` });
	const later = await until(async () => JSON.parse(text(await mcp.callTool({ name: "read_conversation", arguments: { id: slow.conversation_id, last_answer_only: true } }))), (r: { status: string; transcript: string }) => r.status === "idle" && r.transcript.includes("the end."), 60_000);
	expect(later.transcript).toContain("Count with me");
	await mcp.close();

	// The grant is the Worker's, with its activity, listed and revoked from the Mac.
	const status = await client.call<{ grants: { id: string; client: string; scope: { agents?: string[] } }[] }>("outside.status", { on: "cloud" });
	expect(status.grants.map((g) => [g.client, g.scope.agents])).toEqual([["ChatGPT", [helper.id]]]);
	const activity = await client.call<{ calls: { tool: string; conversation?: string; error?: boolean }[] }>("outside.grants.activity", { id: status.grants[0]!.id, on: "cloud" });
	expect(activity.calls.find((c) => c.tool === "ask_agent" && !c.error)).toMatchObject({ conversation: `agent:${helper.id}` });
	await client.call("outside.grants.revoke", { id: status.grants[0]!.id, on: "cloud" });
	await expect(client.call("outside.grants.activity", { id: status.grants[0]!.id, on: "cloud" })).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
	const gone = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${refreshed.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }) });
	expect(gone.status).toBe(401);
}, 120_000);

test("a browser page elsewhere can't call it, and with the Mac away the sign-in page says to open Piopio there", async () => {
	expect((await fetch(`${base}/mcp`, { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);
	const before = asked.length;
	engine.bridge.stop();
	await until(async () => (await client.call<{ bridge?: string }>("cloud.status")).bridge, (b) => b === "off");
	await new Promise((r) => setTimeout(r, 300));
	const { page } = await signIn();
	expect(page.status).toBe(503);
	expect(page.html).toContain("Open Piopio to approve");
	expect(page.html).toContain("on your Mac");
	expect(asked.length).toBe(before);
	engine.bridge.start();
	await until(async () => (await client.call<{ bridge?: string }>("cloud.status")).bridge, (b) => b === "connected");
	// Off again from the Mac: the Worker answers 404 there once more.
	await client.call("outside.enable", { enabled: false, on: "cloud" });
	expect((await fetch(`${base}/.well-known/oauth-protected-resource`)).status).toBe(404);
});
