/**
 * Piopio's tools for coding agents that take MCP servers by address (docs/spec/31 CA8): Antigravity CLI and Codex. A
 * loopback-only HTTP server (127.0.0.1, a port of its own, started when first needed) serves each open conversation's
 * tools at `/mcp/<secret>`, as MCP's Streamable HTTP without sessions (a fresh server per request, plain JSON answers).
 * An agent that can't reach HTTP gets the stdio bridge (`mcp-bridge.ts`) pointed at the same address.
 * Only the agents on this Mac call it: a request with an `Origin` (a web page) or a `Host` other than the loopback
 * address it listens on (DNS rebinding) is refused, and a body over `MAX_BODY` too (security audit 2026-12-11, M-9).
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { piopioServer, type CapturedTool } from "./runtimes/claude-code-tools.js";

/** What a conversation serves: its tools, how a call finds the agent's tool call, and the turn's stop signal. */
export type ToolRoute = { tools: () => readonly CapturedTool[]; callIdFor: (name: string, args: Record<string, unknown>) => string; signal: () => AbortSignal | undefined };

/** The largest request body read: a tool call's arguments, far below it (a picture is passed by path, not inline). */
export const MAX_BODY = 2 * 1024 * 1024;

export class ToolServer {
	private server?: Server;
	private port?: number;
	private starting?: Promise<number>;
	private readonly routes = new Map<string, ToolRoute>();

	/** Serves a conversation's tools; the address works until `close`. */
	async register(route: ToolRoute): Promise<{ url: string; close: () => void }> {
		const port = await this.start();
		const secret = randomBytes(18).toString("base64url");
		this.routes.set(secret, route);
		return { url: `http://127.0.0.1:${port}/mcp/${secret}`, close: () => this.routes.delete(secret) };
	}

	private start(): Promise<number> {
		this.starting ??= new Promise((resolve, reject) => {
			const server = createServer((req, res) => void this.handle(req, res));
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => resolve((this.port = (server.address() as { port: number }).port)));
			this.server = server;
		});
		return this.starting;
	}

	private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const secret = /^\/mcp\/([A-Za-z0-9_-]+)$/.exec(req.url ?? "")?.[1];
		const route = secret ? this.routes.get(secret) : undefined;
		if (!route) {
			res.writeHead(404).end();
			return;
		}
		if (req.method !== "POST") {
			res.writeHead(405, { allow: "POST" }).end();
			return;
		}
		if (req.headers.origin !== undefined || (req.headers.host !== `127.0.0.1:${this.port}` && req.headers.host !== `localhost:${this.port}`)) {
			res.writeHead(403).end();
			return;
		}
		if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) {
			res.writeHead(413, { connection: "close" }).end();
			return;
		}
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of req as AsyncIterable<Buffer>) {
			size += chunk.length;
			if (size > MAX_BODY) {
				res.writeHead(413, { connection: "close" }).end();
				req.destroy();
				return;
			}
			chunks.push(chunk);
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		} catch {
			res.writeHead(400).end();
			return;
		}
		const { instance } = piopioServer(route.tools(), route.callIdFor, route.signal);
		const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
		res.on("close", () => {
			void transport.close();
			void instance.close();
		});
		await instance.connect(transport);
		await transport.handleRequest(req, res, parsed);
	}

	async close(): Promise<void> {
		this.routes.clear();
		const server = this.server;
		this.server = undefined;
		this.starting = undefined;
		this.port = undefined;
		if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

/** The variable the stdio bridge reads the address from (mcp-bridge.ts): never an argument, which `ps` shows anyone. */
export const TOOLS_URL_VAR = "PIOPIO_TOOLS_URL";

/** The stdio bridge's script, next to this one (dist, the app's bundle) or as source (tests). */
export function bridgeScript(): string {
	const here = dirname(fileURLToPath(import.meta.url));
	return [join(here, "mcp-bridge.js"), join(here, "mcp-bridge.ts")].find(existsSync) ?? join(here, "mcp-bridge.js");
}
