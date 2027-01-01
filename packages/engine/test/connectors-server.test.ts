/**
 * A sign-in made on the Mac for your own server (docs/spec/56 FA-1): the server keeps it as its own account, so its
 * factories read Linear and Jira there. A fake Linear MCP server answers its tools and who signed in.
 */
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ConnectorHub } from "../src/connectors/hub.js";
import { SecretBroker } from "../src/secrets.js";

let base: string;
let close: () => void;

beforeAll(async () => {
	const server = createServer((req, res) => {
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const json = (status: number, body: unknown, headers: Record<string, string> = {}) => (res.writeHead(status, { "content-type": "application/json", ...headers }), res.end(JSON.stringify(body)));
			if (req.headers.authorization !== "Bearer mac-made") return json(401, { error: "unauthorized" }, { "www-authenticate": 'Bearer error="invalid_token"' });
			const m = JSON.parse(raw) as { id?: number; method: string; params?: { protocolVersion?: string; name?: string } };
			if (m.id === undefined) return (res.writeHead(202), res.end());
			if (m.method === "initialize") return json(200, { jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "linear", version: "1" } } });
			if (m.method === "tools/list") return json(200, { jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "get_user", description: "A user", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "list_issues", description: "Issues", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
			if (m.method === "tools/call") return json(200, { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify({ id: "u-ana", email: "ana@example.test" }) }] } });
			json(200, { jsonrpc: "2.0", id: m.id, result: {} });
		});
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
	base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	close = () => server.close();
});

afterAll(() => close?.());

test("a server keeps a Linear sign-in made on the Mac as its own account; others, and one without tokens, are refused", async () => {
	const secrets = new SecretBroker({});
	const hub = new ConnectorHub(secrets, { home: mkdtempSync(join(tmpdir(), "piopio-server-apps-")), endpoints: { linear: { mcpUrl: `${base}/mcp` } } });
	const state = { tokens: { access_token: "mac-made", token_type: "Bearer", refresh_token: "r" }, clientInformation: { client_id: "dcr-1" } };
	const account = await hub.adoptMcp("linear", state as never);
	expect(account).toMatchObject({ id: "linear:u-ana", connector: "linear", label: "ana@example.test" });
	expect(hub.accounts("linear").map((a) => a.id)).toEqual(["linear:u-ana"]);
	expect(JSON.parse((await secrets.get("connector.linear.u-ana"))!)).toMatchObject({ tokens: { access_token: "mac-made" } });
	await expect(hub.adoptMcp("google-calendar", state as never)).rejects.toThrow(/can't be connected for your server yet/);
	await expect(hub.adoptMcp("linear", {} as never)).rejects.toThrow(/without its tokens/);
});
