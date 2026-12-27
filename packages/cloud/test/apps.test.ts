/**
 * K4's connected apps in the Worker (docs/spec/30 §4.1): the Mac sends an app it signed in for the cloud (here, as a
 * test would), a cloud agent reads from it at once (its expired token refreshed by the Worker, the new one kept), and a
 * change waits for the owner's approval. Miniflare answers the Worker's requests: a remote MCP server and its OAuth
 * server, both at made-up public names.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { TimelineItem } from "@piopio/protocol";
import { WsClient } from "./client.js";

const TOKEN = "k4-apps-owner-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };
let mf: Miniflare;
let base: URL;
const calls: { tool: string; auth: string | null; args: unknown }[] = [];
let refreshes = 0;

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
			outboundService: async (request: Request) => {
				const url = new URL(request.url);
				if (url.hostname === "auth.example.test" && url.pathname.includes("well-known")) {
					return Response.json({ issuer: "https://auth.example.test", authorization_endpoint: "https://auth.example.test/authorize", token_endpoint: "https://auth.example.test/token", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
				}
				if (url.hostname === "auth.example.test" && url.pathname === "/token") {
					const form = new URLSearchParams(await request.text());
					if (form.get("grant_type") !== "refresh_token" || form.get("refresh_token") !== "refresh-1") return Response.json({ error: "invalid_grant" }, { status: 400 });
					refreshes++;
					return Response.json({ access_token: "access-2", token_type: "Bearer", expires_in: 3600, refresh_token: "refresh-1" });
				}
				if (url.hostname === "calendar.example.test") {
					if (request.method !== "POST") return new Response(null, { status: 405 });
					const auth = request.headers.get("authorization");
					if (auth !== "Bearer access-2") return new Response("unauthorized", { status: 401, headers: { "www-authenticate": 'Bearer error="invalid_token"' } });
					const m = (await request.json()) as { id?: number; method: string; params?: { name?: string; arguments?: unknown; protocolVersion?: string } };
					if (m.id === undefined) return new Response(null, { status: 202 });
					const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: m.id, result }, { headers: { "mcp-session-id": "s1" } });
					if (m.method === "initialize") return reply({ protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "calendar", version: "1" } });
					if (m.method === "tools/call") {
						calls.push({ tool: m.params!.name!, auth, args: m.params!.arguments });
						return reply({ content: [{ type: "text", text: m.params!.name === "list_events" ? "Tomorrow: Dentist at 10:00" : "Created: Lunch with Ana" }] });
					}
					return reply({});
				}
				return new Response("not here", { status: 404 });
			},
		} as never),
	);
	base = await mf.ready;
});

afterAll(async () => {
	await mf?.dispose();
});

const app = {
	id: "google-calendar:ana@example.test",
	connector: "google-calendar",
	name: "Google Calendar",
	account: "ana@example.test",
	url: "https://calendar.example.test/mcp",
	prefix: "calendar",
	settings: { clientId: "test-client", clientSecret: "test-secret-not-real", authServerMetadataUrl: "https://auth.example.test/.well-known/oauth-authorization-server" },
	tools: [
		{ name: "list_events", description: "Events in a range", inputSchema: { type: "object", properties: { day: { type: "string" } } }, access: "read" },
		{ name: "create_event", description: "Make an event", inputSchema: { type: "object", properties: { title: { type: "string" } } }, access: "write" },
	],
};
// Expired an hour ago: the Worker refreshes it before the first call.
const state = { serverUrl: app.url, tokens: { access_token: "access-1", token_type: "Bearer", refresh_token: "refresh-1" }, tokensExpireAt: Date.now() - 3_600_000 };

test("an app connected for the cloud: a cloud agent reads it, its token refreshed there, and a change asks first", async () => {
	const owner = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
	expect((await fetch(new URL("v1/connectors", base), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app, state }) })).status).toBe(401);
	expect((await fetch(new URL("v1/connectors", base), { method: "POST", headers: owner, body: JSON.stringify({ app: { ...app, url: "http://calendar.example.test/mcp" }, state }) })).status).toBe(400);
	expect((await fetch(new URL("v1/connectors", base), { method: "POST", headers: owner, body: JSON.stringify({ app, state }) })).status).toBe(200);
	// The list says what's connected, never the tokens.
	const listed = await (await fetch(new URL("v1/connectors", base), { headers: owner })).text();
	expect(JSON.parse(listed)).toEqual({ apps: [{ id: app.id, connector: "google-calendar", name: "Google Calendar", account: "ana@example.test", tools: 2 }] });
	expect(listed).not.toContain("access-1");

	const c = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=appsagent`, TOKEN);
	// It says what it serves here (tools say where they run).
	expect((await c.call<{ capabilities: { tools?: string[] } }>("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" })).capabilities.tools).toEqual(["web", "apps", "mac-apps", "slack"]);
	const ref = { kind: "agent" as const, id: "appsagent" };
	const sub = await c.call<{ subscriptionId: string; snapshot: { items: TimelineItem[] } }>("sessions.subscribe", { ref });
	const items = new Map(sub.snapshot.items.map((i) => [i.id, i]));
	const find = async <T extends TimelineItem>(ok: (i: TimelineItem) => boolean, what: string): Promise<T> => {
		const end = Date.now() + 15_000;
		for (;;) {
			for (const e of c.events.splice(0).flatMap((x) => (x.subscriptionId === sub.subscriptionId ? x.events : []))) {
				if (e.type === "item.added" || e.type === "item.updated") items.set(e.item.id, e.item);
				if (e.type === "resnapshot") for (const i of e.snapshot.items) items.set(i.id, i);
			}
			const all = [...items.values()].flatMap((i) => (i.kind === "steps" ? (i as unknown as { tools: TimelineItem[] }).tools : [i]));
			const hit = all.find(ok);
			if (hit) return hit as T;
			if (Date.now() > end) throw new Error(`no ${what}: ${JSON.stringify(all).slice(0, 800)}`);
			await new Promise((r) => setTimeout(r, 100));
		}
	};

	await c.call("sessions.submit", { ref, input: { text: '/call calendar_list_events {"day":"tomorrow"}' } });
	const read = await find<Extract<TimelineItem, { kind: "tool" }>>((i) => i.kind === "tool" && i.tool === "calendar_list_events" && i.status === "done", "the calendar read");
	expect(String(read.output)).toContain("Tomorrow: Dentist at 10:00");
	expect(calls[0]).toMatchObject({ tool: "list_events", auth: "Bearer access-2", args: { day: "tomorrow" } });
	expect(refreshes).toBe(1);

	// A change asks the owner first, then runs.
	await c.call("sessions.submit", { ref, input: { text: '/call calendar_create_event {"title":"Lunch with Ana"}' }, whenBusy: "followUp" });
	const asked = await find<Extract<TimelineItem, { kind: "approval" }>>((i) => i.kind === "approval" && i.status === "pending", "the approval");
	expect(asked).toMatchObject({ tool: "calendar_create_event" });
	expect(calls).toHaveLength(1);
	await c.call("agents.decide", { ref, approvalId: asked.approvalId, approve: true });
	await find((i) => i.kind === "tool" && i.tool === "calendar_create_event" && i.status === "done", "the change after approval");
	expect(calls[1]).toMatchObject({ tool: "create_event", args: { title: "Lunch with Ana" } });
	// The refreshed token was kept: no second refresh.
	expect(refreshes).toBe(1);

	expect((await fetch(new URL(`v1/connectors/${encodeURIComponent(app.id)}`, base), { method: "DELETE", headers: owner })).status).toBe(200);
	expect(await (await fetch(new URL("v1/connectors", base), { headers: owner })).json()).toEqual({ apps: [] });
	c.close();
}, 60_000);
