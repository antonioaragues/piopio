/**
 * Outside agents, MS0 (docs/spec/41): Piopio as an MCP server on loopback, behind OAuth with consent in the app. An
 * MCP client from the SDK reads what its grant allows and nothing else.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { redirectAllowed, sameRedirect } from "../src/outside/server.js";
import { transcriptMarkdown } from "../src/outside/tools.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

type Ctx = { home: string; engine: Engine; client: TestClient };
const open: Ctx[] = [];

async function start(home = mkdtempSync(join(tmpdir(), "piopio-outside-"))): Promise<Ctx> {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["app.consent"] });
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

async function until<T>(get: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error("timed out");
		await new Promise((r) => setTimeout(r, 100));
	}
}

async function project(a: Ctx, name: string) {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), `piopio-${name}-`)));
	writeFileSync(join(folder, "package.json"), "{}");
	const { project: p } = await a.client.call("projects.add", { path: folder });
	return p as { id: string; name: string; path: string };
}

/** A conversation with one exchange, answered. */
async function said(a: Ctx, create: object, text: string): Promise<string> {
	const { ref } = await a.client.call("sessions.create", create);
	await a.client.call("sessions.submit", { ref, input: { text } });
	await until(
		() => a.client.call("sessions.open", { ref }),
		(s: { items: { kind: string }[] }) => s.items.some((i) => i.kind === "assistant"),
	);
	return ref.id;
}

/** Signs a client in the way Claude Code does: registration, the authorize page (you answer in the app), PKCE. */
async function signIn(base: string, clientId?: string) {
	const registered = clientId ? { client_id: clientId } : await (await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude Code", redirect_uris: ["http://localhost:33418/callback"] }) })).json();
	const verifier = randomBytes(32).toString("base64url");
	const challenge = createHash("sha256").update(verifier).digest("base64url");
	const authorize = new URL(`${base}/authorize`);
	for (const [k, v] of Object.entries({ response_type: "code", client_id: registered.client_id, redirect_uri: "http://localhost:51200/callback", code_challenge: challenge, code_challenge_method: "S256", state: "xyz" })) authorize.searchParams.set(k, v);
	const page = await fetch(authorize);
	const html = await page.text();
	const wait = /authorize\/wait\?id=([\w-]+)/.exec(html)?.[1];
	return { registered, verifier, page: { status: page.status, html }, wait };
}

async function finish(base: string, wait: string) {
	const done = await until(
		async () => (await fetch(`${base}/authorize/wait?id=${wait}`)).json(),
		(s: { state: string }) => s.state !== "pending",
	);
	return new URL(done.location as string);
}

test("an outside client signs in through the app's consent and reads only what its grant allows", async () => {
	const a = await start();
	expect(await a.client.call("outside.status")).toEqual({ enabled: false, grants: [] });
	const work = await project(a, "work");
	const other = await project(a, "other");
	const kept = await said(a, { kind: "build", cwd: work.path }, "We decided the cloud goes on Hetzner, not Azure.");
	const hidden = await said(a, { kind: "build", cwd: other.path }, "Hetzner prices for the other project.");
	const loose = await said(a, { kind: "thread" }, "My Hetzner password hint is the cat's name.");

	const status = await a.client.call("outside.enable", { enabled: true });
	expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
	const base = status.url.replace(/\/mcp$/, "");

	// Without a token: 401 pointing at the protected resource metadata, which points at the authorization server.
	const bare = await fetch(status.url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
	expect(bare.status).toBe(401);
	expect(bare.headers.get("www-authenticate")).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource"`);
	const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
	expect(resource).toMatchObject({ resource: status.url, authorization_servers: [base] });
	const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
	expect(meta).toMatchObject({ registration_endpoint: `${base}/register`, code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true });

	// You answer on the app's sheet, never on the page.
	const asked: { client: string; redirect: string; requested: string; projects: { id: string; name: string }[] }[] = [];
	a.client.appConsent = (p) => {
		asked.push(p);
		return { decision: "allow", scope: { access: "read_only", allProjects: false, projects: [work.id], loose: false, memory: { aboutMe: false, notes: false } } };
	};
	const { registered, verifier, page, wait } = await signIn(base);
	expect(page.status).toBe(200);
	expect(page.html).toContain("Approve in Piopio");
	const back = await finish(base, wait!);
	expect(asked).toEqual([{ client: "Claude Code", redirect: "localhost:51200", requested: "supervised", projects: expect.arrayContaining([{ id: work.id, name: work.name }]) }]);
	expect(back.searchParams.get("state")).toBe("xyz");
	const code = back.searchParams.get("code")!;
	// A wrong verifier fails, and the code is used up with it.
	const form = (extra: Record<string, string>) => new URLSearchParams({ grant_type: "authorization_code", code, client_id: registered.client_id, redirect_uri: "http://localhost:51200/callback", ...extra });
	expect((await fetch(`${base}/token`, { method: "POST", body: form({ code_verifier: "nope" }) })).status).toBe(400);
	const again = await signIn(base, registered.client_id);
	const code2 = (await finish(base, again.wait!)).searchParams.get("code")!;
	const tokens = await (await fetch(`${base}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: code2, client_id: again.registered.client_id, redirect_uri: "http://localhost:51200/callback", code_verifier: again.verifier }) })).json();
	expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
	void verifier;

	const mcp = new Client({ name: "test", version: "1" });
	await mcp.connect(new StreamableHTTPClientTransport(new URL(status.url), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
	expect(mcp.getInstructions()).toContain("search_conversations");
	expect((await mcp.listTools()).tools.map((t) => t.name)).toEqual(["capabilities", "list_projects", "list_conversations", "read_conversation", "search_conversations"]);
	const call = async (name: string, args: object = {}) => {
		const r = (await mcp.callTool({ name, arguments: args as Record<string, unknown> })) as { content: { text: string }[]; isError?: boolean };
		return { error: r.isError === true, text: r.content[0]!.text, json: () => JSON.parse(r.content[0]!.text) };
	};
	expect((await call("capabilities")).json()).toMatchObject({ client: "Claude Code", access: "read_only", projects: [work.name], loose_conversations: false, app_open: true });
	expect((await call("list_projects")).json().projects.map((p: { id: string }) => p.id)).toEqual([work.id]);
	expect((await call("list_conversations")).json().conversations.map((c: { id: string }) => c.id)).toEqual([kept]);
	const found = (await call("search_conversations", { query: "Hetzner" })).json();
	expect(found.results.map((r: { id: string }) => r.id)).toEqual([kept]);
	const read = (await call("read_conversation", { id: kept })).json();
	expect(read).toMatchObject({ id: kept, project: work.name, url: `piopio://conversation/${kept}` });
	expect(read.transcript).toContain("**User:** We decided the cloud goes on Hetzner, not Azure.");
	expect(read.note).toContain("Background");
	// Outside the grant: another project, and loose chats.
	expect(await call("read_conversation", { id: hidden })).toMatchObject({ error: true });
	expect(await call("read_conversation", { id: loose })).toMatchObject({ error: true });
	expect(await call("list_conversations", { loose: true })).toMatchObject({ error: true, text: expect.stringContaining("without a project") });
	expect(await call("list_conversations", { project: other.name })).toMatchObject({ error: true });

	// Settings: the grant, and an edit that applies at once.
	const grants = (await a.client.call("outside.status")).grants;
	expect(grants).toEqual([expect.objectContaining({ client: "Claude Code", scope: expect.objectContaining({ access: "read_only" }), expired: false })]);
	await a.client.call("outside.grants.update", { id: grants[0].id, scope: { access: "read_only", allProjects: true, projects: [], loose: true, memory: { aboutMe: false, notes: false } } });
	expect((await call("search_conversations", { query: "Hetzner" })).json().results.map((r: { id: string }) => r.id).sort()).toEqual([kept, hidden, loose].sort());

	// A refresh token works once.
	const refreshed = await (await fetch(`${base}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: again.registered.client_id }) })).json();
	expect(refreshed.access_token).toBeTruthy();
	expect((await fetch(`${base}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: again.registered.client_id }) })).status).toBe(400);

	// Revoked: its session ends and its tokens stop at once.
	await a.client.call("outside.grants.revoke", { id: grants[0].id });
	const after = await fetch(status.url, { method: "POST", headers: { authorization: `Bearer ${refreshed.access_token}`, "content-type": "application/json" }, body: "{}" });
	expect(after.status).toBe(401);
	await mcp.close().catch(() => undefined);
	expect((await a.client.call("outside.status")).grants).toEqual([]);

	// Off: nothing listens.
	await a.client.call("outside.enable", { enabled: false });
	await expect(fetch(status.url)).rejects.toThrow();
}, 60_000);

test("consent is refused, or can't be asked with the app closed; another site's name on the Host is refused", async () => {
	const a = await start();
	const { url } = await a.client.call("outside.enable", { enabled: true });
	const base = url.replace(/\/mcp$/, "");
	a.client.appConsent = () => ({ decision: "deny" });
	const denied = await signIn(base);
	const back = await finish(base, denied.wait!);
	expect(back.searchParams.get("error")).toBe("access_denied");
	expect((await a.client.call("outside.status")).grants).toEqual([]);

	// DNS rebinding: a page whose own name resolves to 127.0.0.1.
	const status = await new Promise<number>((resolve) => {
		const req = request(`${base}/.well-known/oauth-authorization-server`, { headers: { host: `evil.example:${new URL(base).port}` } }, (res) => resolve(res.statusCode ?? 0));
		req.end();
	});
	expect(status).toBe(421);

	// It stays on across a restart; with the app gone, a new client is told to open Piopio.
	a.client.close();
	await a.engine.stop();
	open.splice(open.indexOf(a), 1);
	const paths = enginePaths(a.home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(a.home, "pi-sessions"), piAgentDir: join(a.home, "pi-agent"), trashDir: join(a.home, "trash"), agentsDir: join(a.home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {} });
	await engine.listen();
	open.push({ home: a.home, engine, client: { close: () => {} } as TestClient });
	const now = engine.outside.status();
	expect(now.enabled).toBe(true);
	const closed = await signIn(now.url!.replace(/\/mcp$/, ""));
	expect(closed.page.status).toBe(503);
	expect(closed.page.html).toContain("Open Piopio to approve");
}, 60_000);

test("redirects: loopback http on any port, https or an app's scheme; never script or data", () => {
	expect(redirectAllowed("http://127.0.0.1:5000/cb")).toBe(true);
	expect(redirectAllowed("http://localhost/cb")).toBe(true);
	expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
	expect(redirectAllowed("cursor://anysphere.cursor-mcp/oauth/callback")).toBe(true);
	expect(redirectAllowed("http://example.com/cb")).toBe(false);
	expect(redirectAllowed("javascript:alert(1)")).toBe(false);
	expect(redirectAllowed("data:text/html,hi")).toBe(false);
	expect(sameRedirect("http://localhost:33418/callback", "http://localhost:51200/callback")).toBe(true);
	expect(sameRedirect("http://localhost:33418/callback", "http://localhost:51200/other")).toBe(false);
	expect(sameRedirect("https://a.example/cb", "https://b.example/cb")).toBe(false);
});

test("a transcript for a client: messages, a line per tool call, or just the last answer", () => {
	const items = [
		{ kind: "user", id: "u", at: "2026-12-01T10:00:00Z", text: "Run the tests" },
		{ kind: "tool", id: "t", at: "2026-12-01T10:00:01Z", callId: "c", tool: "bash", args: {}, status: "done", details: { type: "bash", command: "npm test\nmore" } },
		{ kind: "assistant", id: "a", at: "2026-12-01T10:00:02Z", parts: [{ type: "text", text: "All 12 pass." }] },
	] as never;
	expect(transcriptMarkdown("Tests", items)).toBe("# Tests\n\n**User:** Run the tests\n\n- `bash` npm test (done)\n\n**Piopio:** All 12 pass.");
	expect(transcriptMarkdown("Tests", items, { lastAnswerOnly: true })).toBe("All 12 pass.");
	expect(transcriptMarkdown("Tests", items, { since: "2026-12-01T10:00:01Z" })).toBe("# Tests\n\n**Piopio:** All 12 pass.");
});

test("a client can be known by its metadata document's URL instead of registering (MCP 2025-11)", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-outside-cimd-"));
	const id = "https://pi.example/oauth/client.json";
	const fetched: string[] = [];
	const paths = enginePaths(home);
	const engine = new Engine({
		paths,
		faux: true,
		piSessionDir: join(home, "pi-sessions"),
		piAgentDir: join(home, "pi-agent"),
		trashDir: join(home, "trash"),
		agentsDir: join(home, "Agents"),
		hooksPort: 0,
		outsidePort: 0,
		log: () => {},
		outsideFetch: (async (url: string) => {
			fetched.push(url);
			return new Response(JSON.stringify({ client_id: id, client_name: "pi", redirect_uris: ["http://127.0.0.1:8765/callback"] }));
		}) as typeof fetch,
	});
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["app.consent"] });
	open.push({ home, engine, client });
	const { url } = await client.call("outside.enable", { enabled: true });
	const base = url.replace(/\/mcp$/, "");
	const names: string[] = [];
	client.appConsent = (p) => (names.push(p.client), { decision: "allow", scope: { access: "read_only", allProjects: true, projects: [], loose: false, memory: { aboutMe: false, notes: false } } });
	const challenge = createHash("sha256").update("v".repeat(43)).digest("base64url");
	const authorize = (redirect: string) => fetch(`${base}/authorize?${new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256" })}`);
	// Its document's redirects only.
	expect((await authorize("http://127.0.0.1:9999/elsewhere")).status).toBe(400);
	const page = await (await authorize("http://127.0.0.1:8765/callback")).text();
	const back = await finish(base, /authorize\/wait\?id=([\w-]+)/.exec(page)![1]!);
	expect(names).toEqual(["pi"]);
	expect(fetched).toEqual([id, id]);
	const tokens = await (await fetch(`${base}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: id, redirect_uri: "http://127.0.0.1:8765/callback", code_verifier: "v".repeat(43) }) })).json();
	expect(tokens.access_token).toMatch(/^pio_at_/);
	expect((await client.call("outside.status")).grants[0].client).toBe("pi");
}, 30_000);
