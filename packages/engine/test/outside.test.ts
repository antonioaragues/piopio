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
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcp as piopioMcp } from "../src/cli.js";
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
	expect(asked).toEqual([{ client: "Claude Code", redirect: "localhost:51200", requested: "supervised", projects: expect.arrayContaining([{ id: work.id, name: work.name }]), agents: [] }]);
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
	expect((await mcp.listTools()).tools.map((t) => t.name)).toEqual(["capabilities", "list_projects", "list_conversations", "read_conversation", "search_conversations", "list_agents", "ask_agent", "recall_memory"]);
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

test("a client's metadata document is fetched from public addresses only, read up to its limit, and sign-ins are limited", async () => {
	const a = await start();
	const { url } = await a.client.call("outside.enable", { enabled: true });
	const base = url.replace(/\/mcp$/, "");
	const challenge = createHash("sha256").update("v".repeat(43)).digest("base64url");
	const authorize = (id: string) => fetch(`${base}/authorize?${new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: "http://127.0.0.1:8765/callback", code_challenge: challenge, code_challenge_method: "S256" })}`);
	// Private ranges and local names never get a request (no outside fetch is injected here: the engine's own transport).
	for (const id of ["https://172.16.0.1/client.json", "https://100.64.0.1/client.json", "https://0.0.0.0/client.json", "https://app.localhost/client.json", "https://127.1/client.json"]) expect((await authorize(id)).status, id).toBe(400);
	// Then the minute's sign-ins run out.
	let status = 0;
	for (let i = 0; i < 40 && status !== 429; i++) status = (await authorize("https://172.16.0.1/client.json")).status;
	expect(status).toBe(429);
});

test("a client's metadata document over its size limit isn't read whole", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-outside-big-"));
	const id = "https://pi.example/oauth/client.json";
	const paths = enginePaths(home);
	const padding = " ".repeat(200_000);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, outsideFetch: (async () => new Response(JSON.stringify({ client_id: id, client_name: "pi", redirect_uris: ["http://127.0.0.1:8765/callback"] }) + padding)) as typeof fetch });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["app.consent"] });
	open.push({ home, engine, client });
	const { url } = await client.call("outside.enable", { enabled: true });
	const challenge = createHash("sha256").update("v".repeat(43)).digest("base64url");
	const res = await fetch(`${url.replace(/\/mcp$/, "")}/authorize?${new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: "http://127.0.0.1:8765/callback", code_challenge: challenge, code_challenge_method: "S256" })}`);
	expect(res.status).toBe(400);
});

// MS1 (41 §4.2): start, send, wait and stop.

/** A signed-in MCP client with this scope. */
async function connected(a: Ctx, scope: object) {
	const status = await a.client.call("outside.enable", { enabled: true });
	const base = status.url.replace(/\/mcp$/, "");
	let last: { agents?: { name: string }[] } | undefined;
	a.client.appConsent = (p) => ((last = p), { decision: "allow", scope });
	const { registered, verifier, wait } = await signIn(base);
	const code = (await finish(base, wait!)).searchParams.get("code")!;
	const tokens = await (await fetch(`${base}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: registered.client_id, redirect_uri: "http://localhost:51200/callback", code_verifier: verifier }) })).json();
	const mcp = new Client({ name: "test", version: "1" });
	await mcp.connect(new StreamableHTTPClientTransport(new URL(status.url), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
	const call = async (name: string, args: object = {}) => {
		const r = (await mcp.callTool({ name, arguments: args as Record<string, unknown> })) as { content: { text: string }[]; isError?: boolean };
		const text = r.content[0]!.text;
		return { error: r.isError === true, text, json: () => JSON.parse(text) };
	};
	return { mcp, call, url: status.url, token: tokens.access_token as string, offered: () => last };
}

const scope = (access: string, extra: object = {}) => ({ access, allProjects: true, projects: [], loose: false, memory: { aboutMe: false, notes: false }, ...extra });

test("a Supervised client starts work, waits, gets needs_you for a command, and its next wait has the answer", async () => {
	const a = await start();
	const work = await project(a, "work");
	const yours = await said(a, { kind: "build", cwd: work.path }, "My own conversation.");
	const { call, mcp } = await connected(a, scope("supervised"));
	expect((await mcp.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(["start", "send", "wait", "stop"]));

	// Supervised caps it at Ask, whatever it asks for.
	const started = (await call("start", { prompt: "Say hello", project: work.name, permission: "full_auto" })).json();
	expect(started).toMatchObject({ conversation_id: expect.stringMatching(/^ses_/), attempt_id: expect.stringMatching(/^att_/), permission: "ask" });
	const id = started.conversation_id as string;
	const done = (await call("wait", { conversation_id: id, attempt_id: started.attempt_id, timeout_s: 20 })).json();
	expect(done).toMatchObject({ status: "done", answer: expect.any(String) });
	// An ordinary conversation in your sidebar, marked as the client's; its message says who wrote it.
	const listed = (await a.client.call("sessions.list", { kind: "build" })).sessions.find((s: { ref: { id: string } }) => s.ref.id === id);
	expect(listed.startedBy).toEqual({ client: "Claude Code", grantId: expect.stringMatching(/^grt_/), access: "supervised" });
	const opened = await a.client.call("sessions.open", { ref: { kind: "build", id } });
	expect(opened.items[0].text).toMatch(/^\[From Claude Code, an outside agent working for the user\]\nSay hello/);
	expect(opened.state.approvalMode).toBe("ask");

	// A command asks you in Piopio; the client only hears that it waits.
	const sent = (await call("send", { conversation_id: id, message: "$ git push origin main", attempt_id: started.attempt_id })).json();
	const waiting = (await call("wait", { conversation_id: id, attempt_id: sent.attempt_id, timeout_s: 20 })).json();
	expect(waiting).toMatchObject({ status: "needs_you", waiting_on: expect.stringContaining("git push origin main") });
	expect(await call("send", { conversation_id: id, message: "again", attempt_id: started.attempt_id })).toMatchObject({ text: expect.stringContaining("superseded") });
	expect((await call("wait", { conversation_id: id, attempt_id: started.attempt_id, timeout_s: 1 })).json()).toMatchObject({ status: "superseded", latest_attempt_id: sent.attempt_id });
	const prompts = (await a.client.call("sessions.open", { ref: { kind: "build", id } })).state.prompts;
	await a.client.call("sessions.respond", { ref: { kind: "build", id }, promptId: prompts[0].id, response: { decision: "allow" } });
	expect((await call("wait", { conversation_id: id, attempt_id: sent.attempt_id, timeout_s: 20 })).json()).toMatchObject({ status: "done" });

	// Not its own conversation; not without a project; nothing approved through it.
	expect(await call("send", { conversation_id: yours, message: "hi" })).toMatchObject({ error: true, text: expect.stringContaining("only conversations it started") });
	expect(await call("stop", { conversation_id: yours })).toMatchObject({ error: true });
	expect(await call("start", { prompt: "loose" })).toMatchObject({ error: true, text: expect.stringContaining("only in a project") });
	expect((await call("read_conversation", { id: yours })).error).toBe(false);
}, 90_000);

test("Read only can't start; a spent budget refuses; a client Piopio itself runs can't connect", async () => {
	const a = await start();
	const work = await project(a, "work");
	const reader = await connected(a, scope("read_only"));
	expect(await reader.call("start", { prompt: "hi", project: work.name })).toMatchObject({ error: true, text: expect.stringContaining("Read only") });
	const grants = (await a.client.call("outside.status")).grants;
	await a.client.call("outside.grants.update", { id: grants[0].id, scope: scope("full", { budgetUsd: 0 }) });
	expect(await reader.call("start", { prompt: "hi", project: work.name })).toMatchObject({ error: true, text: expect.stringContaining("QUOTA") });
	// Full may start at the project's own permission.
	await a.client.call("outside.grants.update", { id: grants[0].id, scope: scope("full") });
	expect((await reader.call("start", { prompt: "hi", project: work.name, permission: "auto_edit" })).json()).toMatchObject({ permission: "auto_edit" });

	// PM8: an agent Piopio runs (its process tree leads back to the engine) is refused.
	const home = mkdtempSync(join(tmpdir(), "piopio-outside-child-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, outsideIsChild: async () => true });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["app.consent"] });
	const b = { home, engine, client };
	open.push(b);
	await expect(connected(b, scope("supervised"))).rejects.toThrow();
}, 90_000);

// MS2 (41 §4.1, §4.5, §6.1): your agents, your memory, the handoff prompt, activity, and `piopio mcp`.

test("a client asks an allowed agent, reads the memory it may, and its calls show as activity", async () => {
	const a = await start();
	const faux = { provider: "faux", id: "faux-1" };
	const { ref: rita } = await a.client.call("agents.create", { name: "Rita", owner: "Antonio", instructions: "You know the calendar.", model: faux });
	await a.client.call("agents.create", { name: "Bob", owner: "Antonio", instructions: "Private.", model: faux });
	const work = await project(a, "work");
	writeFileSync(join(work.path, "NOTES.md"), "- Launch on March 3\n- Price is 9 EUR\n");
	const { call, mcp, offered } = await connected(a, scope("read_only", { agents: [rita.id], memory: { aboutMe: false, notes: true } }));
	// The sheet offers your agents to pick from.
	expect(offered()?.agents?.map((x: { name: string }) => x.name).sort()).toEqual(["Bob", "Rita"]);
	expect((await call("list_agents")).json()).toEqual({ agents: [{ name: "Rita" }] });
	const asked = (await call("ask_agent", { agent: "Rita", message: "What's on tomorrow?" })).json();
	expect(asked.agent).toBe("Rita");
	expect(asked.answer).toContain("Claude Code, an outside agent working for the user");
	expect(asked.answer).toContain("What's on tomorrow?");
	expect(await call("ask_agent", { agent: "Bob", message: "hi" })).toMatchObject({ error: true });
	const memory = (await call("recall_memory", { project: work.name, about: "launch" })).json().memory;
	expect(memory).toContain("March 3");
	expect(memory).not.toContain("9 EUR");
	expect((await call("recall_memory", { from: "about_me" })).json().memory).toContain("isn't shared");

	// The handoff prompt, for clients that show prompts as commands.
	const prompts = await mcp.listPrompts();
	expect(prompts.prompts.map((p) => p.name)).toEqual(["piopio_handoff"]);
	const prompt = await mcp.getPrompt({ name: "piopio_handoff", arguments: { task: "Run the tests", project: "work" } });
	expect((prompt.messages[0]!.content as { text: string }).text).toContain("call start");

	const grant = (await a.client.call("outside.status")).grants[0];
	const { calls } = await a.client.call("outside.grants.activity", { id: grant.id });
	expect(calls.map((c: { tool: string }) => c.tool).slice(0, 3)).toEqual(["recall_memory", "recall_memory", "ask_agent"]);
	expect(calls.find((c: { tool: string; error?: boolean }) => c.tool === "ask_agent" && c.error)).toBeTruthy();
}, 90_000);

test("piopio mcp: its own grant, approved once on the sheet, and MCP over stdio", async () => {
	const a = await start();
	const work = await project(a, "work");
	const kept = await said(a, { kind: "build", cwd: work.path }, "We chose Hetzner.");
	const io = { err: (_s: string) => {}, home: a.home };
	// Off: it says so.
	const off = InMemoryTransport.createLinkedPair();
	expect(await piopioMcp("Claude Desktop", { ...io, transport: off[1] })).toBe(3);
	await a.client.call("outside.enable", { enabled: true });
	let asked = 0;
	a.client.appConsent = (p) => (asked++, expect(p).toMatchObject({ client: "Claude Desktop", redirect: "this Mac (piopio mcp)" }), { decision: "allow", scope: scope("read_only") });
	const run = async () => {
		const [client, server] = InMemoryTransport.createLinkedPair();
		const done = piopioMcp("Claude Desktop", { ...io, transport: server });
		const mcp = new Client({ name: "Claude Desktop", version: "1" });
		await mcp.connect(client);
		return { mcp, done };
	};
	const first = await run();
	const found = (await first.mcp.callTool({ name: "search_conversations", arguments: { query: "Hetzner" } })) as { content: { text: string }[] };
	expect(JSON.parse(found.content[0]!.text).results.map((r: { id: string }) => r.id)).toEqual([kept]);
	await first.mcp.close();
	expect(await first.done).toBe(0);
	// The next start finds its grant: no sheet.
	const second = await run();
	expect((await second.mcp.listTools()).tools.map((t) => t.name)).toContain("read_conversation");
	await second.mcp.close();
	expect(asked).toBe(1);
	expect((await a.client.call("outside.status")).grants.map((g: { client: string }) => g.client)).toEqual(["Claude Desktop"]);
	// Under a process Piopio started, it refuses.
	process.env.PIOPIO_ENGINE_CHILD = "1";
	try {
		expect(await piopioMcp("x", { ...io, transport: InMemoryTransport.createLinkedPair()[1] })).toBe(2);
	} finally {
		delete process.env.PIOPIO_ENGINE_CHILD;
	}
}, 90_000);

test("wait sends a progress line as the work moves on, then the answer", async () => {
	const { workTools } = await import("../src/outside/work.js");
	const since = new Date().toISOString();
	const at = (ms: number) => new Date(Date.parse(since) + ms).toISOString();
	const snaps = [
		{ items: [{ kind: "tool", id: "t1", at: at(10), callId: "c1", tool: "bash", args: { command: "npm test" }, status: "running" }], state: { status: "running", queue: [] } },
		{ items: [{ kind: "tool", id: "t1", at: at(10), callId: "c1", tool: "bash", args: { command: "npm test" }, status: "done" }, { kind: "assistant", id: "a", at: at(20), parts: [{ type: "text", text: "All pass." }], status: "done" }], state: { status: "idle", queue: [] } },
	];
	let n = 0;
	const host = { projects: () => [], view: () => ({ conversation: () => ({ ref: { id: "ses_1" } }) }) } as never;
	const work = { snapshot: async () => snaps[Math.min(n++, 1)] } as never;
	const attempts = new Map([["ses_1", { attempt: "att_1", since }]]);
	const wait = workTools(host, work, () => ({ id: "g", client: "Claude Code", scope: scope("full") as never }), attempts).find((t) => t.name === "wait")!;
	const lines: string[] = [];
	const result = await wait.run({ conversation_id: "ses_1", attempt_id: "att_1", timeout_s: 5 }, (line) => lines.push(line));
	expect(result).toMatchObject({ status: "done", answer: "All pass." });
	expect(lines).toHaveLength(1);
	expect(lines[0]).toMatch(/^Worked \d+s · 1 step · /);
});
