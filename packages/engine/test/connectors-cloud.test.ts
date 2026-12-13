/**
 * Connecting an app for your cloud (docs/spec/30 §4.1, K4): a sign-in of the cloud's own, through the browser as any
 * other, whose tokens go to the Worker (here, to what `deliver` captures) and are never kept on the Mac: no account, no
 * Keychain item. Google Calendar connects to its own MCP server for the cloud, with Piopio's Google client. A fake
 * Google answers: OpenID discovery, the authorize page (which sends the browser back), the token, who signed in, and
 * the Calendar MCP server's tools.
 */
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ProviderAuthEvent } from "@piopio/protocol";
import { ConnectorHub } from "../src/connectors/hub.js";
import { SecretBroker } from "../src/secrets.js";

let base: string;
let close: () => void;
const tokenRequests: URLSearchParams[] = [];

beforeAll(async () => {
	const server = createServer((req, res) => {
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const url = new URL(req.url ?? "/", base);
			const json = (status: number, body: unknown, headers: Record<string, string> = {}) => (res.writeHead(status, { "content-type": "application/json", ...headers }), res.end(JSON.stringify(body)));
			if (url.pathname === "/.well-known/openid-configuration") return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, userinfo_endpoint: `${base}/userinfo`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
			if (url.pathname === "/authorize") {
				const back = new URL(url.searchParams.get("redirect_uri")!);
				back.searchParams.set("code", "code-1");
				back.searchParams.set("state", url.searchParams.get("state")!);
				res.writeHead(302, { location: back.toString() });
				return res.end();
			}
			if (url.pathname === "/token") {
				tokenRequests.push(new URLSearchParams(raw));
				return json(200, { access_token: "cloud-access", token_type: "Bearer", expires_in: 3600, refresh_token: "cloud-refresh" });
			}
			if (url.pathname === "/userinfo") return json(200, { sub: "g-123", email: "ana@example.test" });
			if (url.pathname === "/mcp") {
				if (req.headers.authorization !== "Bearer cloud-access") return json(401, { error: "unauthorized" }, { "www-authenticate": 'Bearer error="invalid_token"' });
				const m = JSON.parse(raw) as { id?: number; method: string; params?: { protocolVersion?: string } };
				if (m.id === undefined) return (res.writeHead(202), res.end());
				if (m.method === "initialize") return json(200, { jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "calendar", version: "1" } } });
				if (m.method === "tools/list")
					return json(200, { jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "list_events", description: "Events", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "create_event", description: "Make one", inputSchema: { type: "object" } }, { name: "delete_event", description: "Delete one", inputSchema: { type: "object" } }] } });
				return json(200, { jsonrpc: "2.0", id: m.id, result: {} });
			}
			json(404, { error: url.pathname });
		});
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
	base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	close = () => server.close();
});

afterAll(() => close?.());

test("Google Calendar connected for the cloud: its own sign-in, its tools, sent away and not kept here", async () => {
	const events: ProviderAuthEvent[] = [];
	const secrets = new SecretBroker({});
	const hub = new ConnectorHub(secrets, {
		home: mkdtempSync(join(tmpdir(), "piopio-cloud-apps-")),
		endpoints: { "google-calendar": { mcpUrl: `${base}/mcp`, authServer: `${base}/.well-known/openid-configuration`, userinfo: `${base}/userinfo` } },
		emit: (_id, _connector, event) => {
			events.push(event);
			// The browser: open the page, and it comes back to Piopio's loopback.
			if (event.type === "auth_url") void fetch(event.url, { redirect: "manual" }).then((page) => fetch(page.headers.get("location")!));
		},
	});
	hub.configure("google-calendar", { clientId: "g-client-test" });
	await secrets.set("connector.google-calendar.clientSecret", "g-secret-not-real");

	let delivered: { app: Record<string, unknown>; state: Record<string, unknown> } | undefined;
	hub.connectForCloud("google-calendar", async (app, state) => void (delivered = { app: app as never, state: state as never }));
	const end = Date.now() + 15_000;
	while (!events.some((e) => e.type === "done" || e.type === "failed")) {
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(events)}`);
		await new Promise((r) => setTimeout(r, 20));
	}
	expect(events.at(-1)).toEqual({ type: "done" });
	expect(delivered!.app).toMatchObject({
		id: "google-calendar:g-123",
		connector: "google-calendar",
		name: "Google Calendar",
		account: "ana@example.test",
		url: `${base}/mcp`,
		prefix: "calendar",
		settings: { clientId: "g-client-test", clientSecret: "g-secret-not-real", authServerMetadataUrl: `${base}/.well-known/openid-configuration` },
	});
	expect((delivered!.app.tools as { name: string; access: string }[]).map((t) => [t.name, t.access])).toEqual([["list_events", "read"], ["create_event", "write"], ["delete_event", "destructive"]]);
	expect(delivered!.state).toMatchObject({ tokens: { access_token: "cloud-access", refresh_token: "cloud-refresh" } });
	expect(tokenRequests[0]?.get("client_id") ?? tokenRequests[0]?.get("grant_type")).toBeTruthy();
	// Nothing of it on this Mac: no account, no Keychain item for it.
	expect(hub.accounts()).toEqual([]);
	expect(secrets.names?.().filter((n: string) => n.includes("google-calendar:")) ?? []).toEqual([]);
});

test("apps that can't connect to the cloud yet say so", () => {
	const hub = new ConnectorHub(new SecretBroker({}), { home: mkdtempSync(join(tmpdir(), "piopio-cloud-apps-")) });
	expect(() => hub.connectForCloud("github", async () => {})).toThrow(/doesn't connect to your cloud yet: it signs in with a token/);
	expect(() => hub.connectForCloud("outlook", async () => {})).toThrow(/doesn't connect to your cloud yet/);
});
