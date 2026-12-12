/**
 * Piopio's tools for coding agents (tool-server.ts, mcp-bridge.ts). Security audit 2026-12-11, M-9: the conversation's
 * secret address never goes in a command line (`ps` shows it to every user), and the server answers only the agents on
 * this Mac: no web page (an `Origin`), no other host name (DNS rebinding), no oversized body.
 */
import { spawn } from "node:child_process";
import { request } from "node:http";
import { afterEach, expect, test } from "vitest";
import { bridgeScript, MAX_BODY, ToolServer, TOOLS_URL_VAR } from "../src/tool-server.js";

const servers: ToolServer[] = [];
afterEach(async () => {
	for (const s of servers.splice(0)) await s.close();
});

async function serve(): Promise<string> {
	const server = new ToolServer();
	servers.push(server);
	const { url } = await server.register({ tools: () => [], callIdFor: () => "call", signal: () => undefined });
	return url;
}

const INIT = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });

/** A POST with headers of our choosing (fetch won't send a forged Host). */
function post(url: string, body: string, headers: Record<string, string> = {}): Promise<number> {
	const u = new URL(url);
	return new Promise((resolve, reject) => {
		const req = request({ host: u.hostname, port: u.port, path: u.pathname, method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } }, (res) => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on("error", (e) => ((e as NodeJS.ErrnoException).code === "ECONNRESET" || (e as NodeJS.ErrnoException).code === "EPIPE" ? resolve(413) : reject(e)));
		req.end(body);
	});
}

test("the tool server answers the agents on this Mac only", async () => {
	const url = await serve();
	const port = new URL(url).port;
	expect(await post(url, INIT)).toBe(200);
	expect(await post(url, INIT, { host: `localhost:${port}` })).toBe(200);
	expect(await post(url, INIT, { origin: "https://evil.example" })).toBe(403);
	expect(await post(url, INIT, { host: `evil.example:${port}` })).toBe(403);
	expect(await post(url.replace(/\/mcp\/.*/, "/mcp/guess"), INIT)).toBe(404);
	expect(await post(url, "x".repeat(MAX_BODY + 1))).toBe(413);
});

test("the stdio bridge takes the address from its environment, never its arguments", async () => {
	const url = await serve();
	const run = (env: NodeJS.ProcessEnv) =>
		new Promise<{ code: number | null; out: string }>((resolve) => {
			const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", bridgeScript()], { env, stdio: ["pipe", "pipe", "pipe"] });
			let out = "";
			child.stdout.on("data", (d) => {
				out += d;
				if (out.includes("\n")) child.stdin.end();
			});
			child.on("exit", (code) => resolve({ code, out }));
			child.stdin.write(`${INIT}\n`);
		});
	const { [TOOLS_URL_VAR]: _drop, ...bare } = process.env;
	expect((await run(bare)).code).toBe(2);
	const ok = await run({ ...bare, [TOOLS_URL_VAR]: url });
	expect(JSON.parse(ok.out.split("\n")[0]!)).toMatchObject({ id: 1, result: { serverInfo: { name: expect.any(String) } } });
});
