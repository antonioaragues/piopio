/**
 * A Piopio Server's front door (docs/spec/33 §2, §8): the Worker's routes, on HTTP and WebSocket, in front of the
 * engine. The Mac's CloudLink connects to it as it connects to a Worker, so nothing on the Mac changes but where it
 * points.
 *
 * - `GET /v1/health`: the one open route for anyone, and `POST /v1/hooks/<tracker>/<factory>`, which only a
 *   webhook signed with that factory's secret gets past (docs/spec/56 FA-5b).
 * - `POST /v1/pair`: a pairing code the server printed, once, for the owner's token (33 §4.2).
 * - `GET /v1/agents`: the agents hosted here (owner only).
 * - `GET /v1/ws?agent=<id>`: the Engine Protocol over a WebSocket (owner only, checked at the upgrade and again by
 *   `engine.hello`), one JSON-RPC message per text frame, as the Worker's.
 * - `GET /v1/bridge`: the owner's Mac's end of the Mac Bridge (owner only; 33 §3, the Worker's K5): hosted agents reach
 *   the Mac's Apple apps through it. Pairing again closes it at its next message.
 * - `/v1/phones…` (owner only) and `/v1/phone/…` (a phone's token, or a pairing code): the phones' gateway (57 PP2).
 * - `POST /v1/update`, `GET /v1/backup`, `POST /v1/restore` (owner only; 33 §18): the Mac's server bundle installed,
 *   the data streamed out, a backup put back. Each ends with the server restarting.
 *
 * Who may use it (33 §6.2): the owner's token, from the first byte. Repeated bad tokens or codes from one address slow
 * down and then lock that address out for a while.
 */
/// <reference path="./ws.d.ts" />
import { OutsideServer } from "../outside/server.js";
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { Duplex, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { WebSocketServer, type WebSocket } from "ws";
import { PHONE_MESSAGE_BYTES } from "@piopio/runtime";
import type { BridgeSocket } from "../bridge.js";

/** What the front door needs of the engine behind it. */
export interface HostedEngine {
	/** A new protocol connection over this stream (LF-delimited JSON-RPC, as the engine's socket speaks). */
	acceptStream(stream: Duplex): void;
	/** The agents hosted here, for `GET /v1/agents` (the Worker's registry). */
	hostedAgents(): { id: string; name: string; avatar?: string; deployedAt: string }[];
	/** The owner's Mac's bridge socket (`GET /v1/bridge`). */
	acceptBridge?(socket: BridgeSocket): void;
	/** The phones' gateway (docs/spec/57 PP2; host/phones.ts). */
	phones?: import("./phones.js").PhoneHost;
	/**
	 * Piopio as an MCP server for outside agents (docs/spec/41 MS3): while it's on, `/mcp` and its OAuth routes are
	 * handed over as they come. They carry their own tokens (a client's grant), never the owner's.
	 */
	outside?: { readonly servesPublic: boolean; handlePublic(request: IncomingMessage, response: ServerResponse, secure: boolean): Promise<void> };
	/**
	 * Linear's and Jira's events for a factory here (docs/spec/56 FA-5b; factories/events.ts): open to anyone, since
	 * each is checked by its own signature, never by the owner's token.
	 */
	events?: {
		owns(path: string): { tracker: "linear" | "jira"; factory: string } | undefined;
		receive(tracker: "linear" | "jira", factory: string, headers: IncomingMessage["headers"], body: Buffer): Promise<{ status: number; error?: string }>;
	};
}

/** A server's upkeep, done for the owner's Mac (33 §18); each is followed by `restart` once its answer is sent. */
export type Maintenance = {
	/** Unpacks the Mac's server bundle (tar.gz) as the version to run. */
	update(body: Readable, version: string): Promise<void>;
	/** Stops the engine and streams the data (tar.gz). */
	backup(): Promise<Readable>;
	/** Takes a backup (tar.gz) and checks it, the engine still running. */
	receiveRestore(body: Readable): Promise<void>;
	/** Stops the engine and puts the received backup in place. */
	restore(): Promise<void>;
	restart(): void;
};

export type FrontDoorOptions = {
	/** Update, Back up and Restore; none: those routes don't exist. */
	maintenance?: Maintenance;
	engine: HostedEngine;
	/** What it runs (asked each time: in tests a restart happens in the same process). */
	version: string | (() => string);
	/** When this server started: the Mac knows it restarted when this changes. Default: this process's start. */
	startedAt?: () => string;
	/** The owner's token as it is now (it changes when you pair again). */
	ownerToken(): string | undefined;
	/** Trades a pairing code for the owner's token; undefined when the code is wrong, used or expired. */
	pair(code: string): string | undefined;
	/** Its certificate and key (`tls.ts`); none: plain HTTP, for a proxy or private network that does TLS. */
	tls?: { cert: string; key: string };
	/** Tests: how many failures an address gets before it's locked out, and for how long. */
	limits?: { failures: number; windowMs: number; lockMs: number };
	log?: (line: string) => void;
};

const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const STARTED_AT = new Date().toISOString();

/** Constant-time comparison of two secrets (hashed first, so their lengths don't show). */
export function sameSecret(a: string, b: string): boolean {
	return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

/** The bearer token in `Authorization: Bearer <token>`, if any. */
function bearer(request: IncomingMessage): string | undefined {
	return /^Bearer\s+(\S+)\s*$/i.exec(request.headers.authorization ?? "")?.[1];
}

/** Failures by address: slow, then locked out (33 §6.2). */
class Doorman {
	private readonly seen = new Map<string, { failures: number[]; lockedUntil?: number }>();
	constructor(private readonly limits: { failures: number; windowMs: number; lockMs: number }) {}

	locked(address: string): boolean {
		const s = this.seen.get(address);
		return Boolean(s?.lockedUntil && s.lockedUntil > Date.now());
	}

	failed(address: string): void {
		const now = Date.now();
		const s = this.seen.get(address) ?? { failures: [] };
		s.failures = [...s.failures.filter((t) => now - t < this.limits.windowMs), now];
		if (s.failures.length >= this.limits.failures) {
			s.lockedUntil = now + this.limits.lockMs;
			s.failures = [];
		}
		this.seen.set(address, s);
		if (this.seen.size > 10_000) this.seen.delete(this.seen.keys().next().value!);
	}

	succeeded(address: string): void {
		this.seen.delete(address);
	}
}

/** A WebSocket as the byte stream the engine reads: each text frame is one line, each line written is one frame. */
class FrameStream extends Duplex {
	private buffer = "";
	constructor(private readonly ws: WebSocket) {
		super();
		ws.on("message", (data, binary) => {
			if (binary) {
				ws.close(1003, "Binary frames are not supported.");
				return;
			}
			// One message per frame; a newline inside one can't split it (JSON escapes them).
			this.push(`${String(data).replace(/\n/g, " ")}\n`);
		});
		ws.on("close", () => {
			this.push(null);
			this.destroy();
		});
		ws.on("error", () => this.destroy());
	}

	override _read(): void {}

	override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
		this.buffer += chunk.toString("utf8");
		let newline: number;
		while ((newline = this.buffer.indexOf("\n")) !== -1) {
			const line = this.buffer.slice(0, newline);
			this.buffer = this.buffer.slice(newline + 1);
			if (line && this.ws.readyState === this.ws.OPEN) this.ws.send(line);
		}
		done();
	}

	override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
		if (this.ws.readyState === this.ws.OPEN || this.ws.readyState === this.ws.CONNECTING) this.ws.close();
		done(error);
	}
}

export class FrontDoor {
	private server?: Server;
	private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
	private readonly doorman: Doorman;

	constructor(private readonly options: FrontDoorOptions) {
		this.doorman = new Doorman(options.limits ?? { failures: 10, windowMs: 10 * 60_000, lockMs: 15 * 60_000 });
	}

	/** Listens on `port` (0: any free one); resolves with the port it got. */
	async listen(port: number, host = "0.0.0.0"): Promise<number> {
		const handle = (request: IncomingMessage, response: ServerResponse) => void this.route(request, response).catch((error: unknown) => this.fail(response, 500, (error as Error).message));
		const server: Server = this.options.tls ? createTlsServer({ cert: this.options.tls.cert, key: this.options.tls.key, minVersion: "TLSv1.2" }, handle) : createServer(handle);
		server.on("upgrade", (request, socket, head) => this.upgrade(request, socket as never, head));
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(port, host, () => resolve());
		});
		this.server = server;
		const address = server.address();
		return typeof address === "object" && address ? address.port : port;
	}

	/**
	 * Listens on another address, same port (Private only, 33 §5): the sockets open now are closed, so the Mac comes
	 * back by the new address.
	 */
	async rebind(host: string): Promise<void> {
		const port = (this.server?.address() as { port?: number } | null)?.port;
		if (!port) return;
		await this.close();
		await this.listen(port, host);
	}

	async close(): Promise<void> {
		for (const ws of this.sockets.clients) ws.terminate();
		await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
	}

	private address(request: IncomingMessage): string {
		return request.socket.remoteAddress ?? "unknown";
	}

	/** Undefined when the request carries the owner's token; otherwise why not (and the failure is counted). */
	private refused(request: IncomingMessage): { status: number; error: string } | undefined {
		const address = this.address(request);
		if (this.doorman.locked(address)) return { status: 429, error: "Too many bad tokens from this address. Try again later." };
		const owner = this.options.ownerToken();
		if (!owner) return { status: 503, error: "This server isn't paired yet. Pair it with the code it printed." };
		const token = bearer(request);
		if (token && sameSecret(token, owner)) {
			this.doorman.succeeded(address);
			return undefined;
		}
		this.doorman.failed(address);
		return { status: 401, error: token ? "Bad owner token." : "Send the owner token as Authorization: Bearer <token>." };
	}

	private async route(request: IncomingMessage, response: ServerResponse): Promise<void> {
		const url = new URL(request.url ?? "/", "http://server");
		if (url.pathname === "/v1/health") return this.json(response, 200, { ok: true, version: typeof this.options.version === "function" ? this.options.version() : this.options.version, startedAt: this.options.startedAt?.() ?? STARTED_AT, kind: "server", paired: Boolean(this.options.ownerToken()) });
		if (url.pathname === "/v1/pair") {
			if (request.method !== "POST") return this.fail(response, 405, "Method not allowed");
			const address = this.address(request);
			if (this.doorman.locked(address)) return this.fail(response, 429, "Too many bad codes from this address. Try again later.");
			const body = await readBody(request, 4096).catch(() => undefined);
			const code = (() => {
				try {
					return String((JSON.parse(body ?? "") as { code?: unknown }).code ?? "");
				} catch {
					return "";
				}
			})();
			const token = code ? this.options.pair(code.trim().toUpperCase()) : undefined;
			if (!token) {
				this.doorman.failed(address);
				return this.fail(response, 401, "That pairing code is wrong, used or expired. Run `piopio-server pair` on the server for a new one.");
			}
			this.doorman.succeeded(address);
			return this.json(response, 200, { token });
		}
		if (url.pathname === "/v1/agents") {
			const refused = this.refused(request);
			if (refused) return this.fail(response, refused.status, refused.error);
			if (request.method !== "GET") return this.fail(response, 405, "Method not allowed");
			return this.json(response, 200, { agents: this.options.engine.hostedAgents() });
		}
		if (this.options.engine.phones && /^\/v1\/phones?(\/|$)/.test(url.pathname)) return this.phones(url.pathname, request, response, this.options.engine.phones);
		if (url.pathname === "/v1/ws") return this.fail(response, 426, "Expected a WebSocket upgrade");
		const hook = this.options.engine.events?.owns(url.pathname);
		if (hook) return this.hook(hook, request, response, this.options.engine.events!);
		// Outside agents (41 MS3): before the owner's checks, since a client signs in with a grant of its own.
		const outside = this.options.engine.outside;
		if (outside?.servesPublic && OutsideServer.owns(url.pathname)) return outside.handlePublic(request, response, Boolean(this.options.tls));
		const upkeep = this.options.maintenance;
		if (upkeep && ["/v1/update", "/v1/backup", "/v1/restore"].includes(url.pathname)) {
			const refused = this.refused(request);
			if (refused) return this.fail(response, refused.status, refused.error);
			return this.upkeep(url.pathname, request, response, upkeep);
		}
		return this.fail(response, 404, "Not found");
	}

	/** The phones (57 §5.1): the owner's routes with the owner's token; a phone's own with its token, or a pairing code. */
	private async phones(path: string, request: IncomingMessage, response: ServerResponse, phones: import("./phones.js").PhoneHost): Promise<void> {
		const body = async (limit: number) => (request.method === "POST" ? readBody(request, limit).catch(() => "") : "");
		if (/^\/v1\/phones(\/|$)/.test(path)) {
			const refused = this.refused(request);
			if (refused) return this.fail(response, refused.status, refused.error);
			const answer = await phones.gateway.owner(request.method ?? "GET", path, parsed(await body(4096)));
			return this.json(response, answer.status, answer.body);
		}
		const address = this.address(request);
		if (this.doorman.locked(address)) return this.fail(response, 429, "Too many bad tokens from this address. Try again later.");
		if (path !== "/v1/phone/pair" && path !== "/v1/phone/request") return this.fail(response, 404, "Not found");
		if (request.method !== "POST") return this.fail(response, 405, "Method not allowed");
		if (path === "/v1/phone/pair") {
			const answer = await phones.gateway.pair(parsed(await body(4096)));
			if (answer.status === 401) this.doorman.failed(address);
			return this.json(response, answer.status, answer.body);
		}
		const phone = await phones.gateway.signIn(bearer(request));
		if (!phone) {
			this.doorman.failed(address);
			return this.fail(response, 401, "This phone isn't paired with this server.");
		}
		const answer = await phones.once(phone.id, await body(PHONE_MESSAGE_BYTES));
		return answer === undefined ? this.fail(response, 400, "That isn't a request.") : this.json(response, 200, JSON.parse(answer));
	}

	/** Update, Back up, Restore: the answer, then the restart (whatever happened once the engine stopped). */
	private async upkeep(path: string, request: IncomingMessage, response: ServerResponse, m: Maintenance): Promise<void> {
		let stopped = false;
		const restartAfter = () => response.once("close", () => m.restart());
		try {
			if (path === "/v1/update") {
				if (request.method !== "POST") return this.fail(response, 405, "Method not allowed");
				const version = String(request.headers["x-piopio-version"] ?? "");
				await m.update(request, version);
				restartAfter();
				return this.json(response, 202, { version });
			}
			if (path === "/v1/backup") {
				if (request.method !== "GET") return this.fail(response, 405, "Method not allowed");
				stopped = true;
				const data = await m.backup();
				restartAfter();
				response.writeHead(200, { "content-type": "application/gzip" });
				await pipeline(data, response).catch(() => response.destroy());
				return;
			}
			if (request.method !== "POST") return this.fail(response, 405, "Method not allowed");
			await m.receiveRestore(request);
			stopped = true;
			await m.restore();
			restartAfter();
			return this.json(response, 200, { restored: true });
		} catch (error) {
			if (stopped) restartAfter();
			this.options.log?.(`front door: ${path}: ${(error as Error).message}`);
			if (!response.headersSent) return this.fail(response, stopped ? 500 : 400, (error as Error).message);
			response.destroy();
		}
	}

	private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
		// Node hands an upgrade's socket over with no error listener: a peer that resets it (a Mac that disconnects, a
		// refused upgrade) would otherwise throw in the process and stop the server.
		socket.on("error", () => undefined);
		const url = new URL(request.url ?? "/", "http://server");
		const reject = (status: number, error: string) => {
			socket.end(`HTTP/1.1 ${status} ${status === 401 ? "Unauthorized" : status === 429 ? "Too Many Requests" : status === 503 ? "Service Unavailable" : "Bad Request"}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n${JSON.stringify({ error })}`);
		};
		const phones = this.options.engine.phones;
		if (url.pathname === "/v1/phone/ws" && phones) {
			const address = this.address(request);
			if (this.doorman.locked(address)) return reject(429, "Too many bad tokens from this address. Try again later.");
			void phones.gateway.signIn(bearer(request)).then((phone) => {
				if (phone) return this.sockets.handleUpgrade(request, socket as never, head, (ws) => phones.accept(ws, phone.id));
				this.doorman.failed(address);
				reject(401, "This phone isn't paired with this server.");
			});
			return;
		}
		const bridge = url.pathname === "/v1/bridge" && this.options.engine.acceptBridge;
		if (url.pathname !== "/v1/ws" && !bridge) return reject(404, "Not found");
		const refused = this.refused(request);
		if (refused) return reject(refused.status, refused.error);
		if (bridge) {
			const token = bearer(request)!;
			this.sockets.handleUpgrade(request, socket as never, head, (ws) => this.options.engine.acceptBridge!(this.bridgeSocket(ws, token)));
			return;
		}
		const agent = url.searchParams.get("agent") ?? "default";
		if (!AGENT_ID.test(agent)) return reject(400, "Bad agent id");
		this.sockets.handleUpgrade(request, socket as never, head, (ws) => this.options.engine.acceptStream(new FrameStream(ws)));
	}

	/** The Mac's bridge socket, for the engine: text frames only, and only while its token is still the owner's. */
	private bridgeSocket(ws: WebSocket, token: string): BridgeSocket {
		ws.on("error", () => ws.terminate());
		return {
			send: (text) => {
				if (ws.readyState === ws.OPEN) ws.send(text);
			},
			close: () => ws.close(1000, "Another connection took over."),
			onMessage: (listener) =>
				ws.on("message", (data, binary) => {
					const owner = this.options.ownerToken();
					if (!owner || !sameSecret(token, owner)) return void ws.close(4001, "This server was paired again.");
					if (!binary) listener(String(data));
				}),
			onClose: (listener) => ws.on("close", listener),
		};
	}

	/** A tracker's event: its body read whole, up to a megabyte, then judged by its signature. */
	private async hook(at: { tracker: "linear" | "jira"; factory: string }, request: IncomingMessage, response: ServerResponse, events: NonNullable<HostedEngine["events"]>): Promise<void> {
		if (request.method !== "POST") return this.fail(response, 405, "Method not allowed");
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of request as AsyncIterable<Buffer>) {
			size += chunk.length;
			if (size > 1024 * 1024) return this.fail(response, 413, "Too large");
			chunks.push(chunk);
		}
		const said = await events.receive(at.tracker, at.factory, request.headers, Buffer.concat(chunks)).catch((): { status: number; error?: string } => ({ status: 500, error: "It couldn't be taken" }));
		if (said.status === 204) {
			response.writeHead(204);
			return void response.end();
		}
		return this.fail(response, said.status, said.error ?? "Refused");
	}

	private json(response: ServerResponse, status: number, body: unknown): void {
		response.writeHead(status, { "content-type": "application/json" });
		response.end(JSON.stringify(body));
	}

	private fail(response: ServerResponse, status: number, error: string): void {
		if (status === 401) response.setHeader("WWW-Authenticate", 'Bearer realm="piopio-server"');
		if (status === 429) response.setHeader("retry-after", "900");
		this.json(response, status, { error });
	}
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function readBody(request: IncomingMessage, limit: number): Promise<string> {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks: Buffer[] = [];
		request.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > limit) {
				reject(new Error("too large"));
				request.destroy();
				return;
			}
			chunks.push(chunk);
		});
		request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		request.on("error", reject);
	});
}
