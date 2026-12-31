/**
 * The network filter (docs/spec/39): in a project you haven't trusted yet, a Build session's sandboxed commands reach
 * the internet only through this proxy, on 127.0.0.1 (the sandbox lets them reach nothing else outside this Mac).
 *
 * - HTTPS goes through as a tunnel (CONNECT host:443): nothing is decrypted, the host is all the filter sees. Plain
 *   HTTP is forwarded. Ports 80 and 443 only.
 * - A host passes when it's on the built-in list (package registries, GitHub), matches one of the project's rules
 *   ("example.com", "*.example.com"), or the user allowed it in this session. Any other host waits while the user is
 *   asked, once per host (or was, on the card of a command that names it): Allow (this session), Always (a rule of the project) or Deny (refused for the session).
 * - A stopped run refuses what was waiting without deciding: the next command that wants the host asks again.
 * - A name is resolved once, here, and the connection goes to the address checked: a name that resolves to this Mac or
 *   a private network (a LAN, 169.254.x.x) is refused, so an allowed name can't be pointed at them (DNS rebinding).
 *   An IP address is asked about as itself. Trusting the project opens the network, LAN included.
 * - With the project's network off (`off`), every host but this Mac's is refused without asking.
 * - It keeps a list of what it refused, which the bash tool turns into a note for the agent.
 */
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { lookup } from "node:dns/promises";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { connect as tcpConnect, createServer as createNetServer, isIP, type Server as NetServer, type Socket } from "node:net";
import { filterSocket } from "@piopio/pi-extensions";
import { isPrivateAddress } from "./tools/web.js";

/** Hosts a project's commands reach without asking: where installs and builds get their packages, and GitHub (reads: commands are signed out of it in the sandbox). */
export const BUILT_IN_HOSTS = [
	// npm, Yarn, pnpm and Bun (npm's registry), Deno and JSR, Node's headers for native modules
	"registry.npmjs.org",
	"registry.yarnpkg.com",
	"jsr.io",
	"*.jsr.io",
	"deno.land",
	"*.deno.land",
	"nodejs.org",
	// Python
	"pypi.org",
	"files.pythonhosted.org",
	// Rust
	"crates.io",
	"index.crates.io",
	"static.crates.io",
	// Go
	"proxy.golang.org",
	"sum.golang.org",
	// Ruby
	"rubygems.org",
	"index.rubygems.org",
	// Java and Kotlin
	"repo.maven.apache.org",
	"repo1.maven.org",
	"plugins.gradle.org",
	"services.gradle.org",
	"downloads.gradle.org",
	// Android: the Android Gradle Plugin and AndroidX come from Google's Maven (docs/spec/68 AN4).
	"dl.google.com",
	"maven.google.com",
	// GitHub: clones, releases, raw files, the API
	"github.com",
	"api.github.com",
	"codeload.github.com",
	"*.githubusercontent.com",
];

const PORTS = new Set([80, 443]);

/** Whether `host` matches `pattern`: the same name, or a name under "*.domain" (not the domain itself). */
export function hostMatches(host: string, pattern: string): boolean {
	const p = pattern.trim().toLowerCase().replace(/\.$/, "");
	if (p.startsWith("*.")) return host.endsWith(p.slice(1)) && host.length > p.length - 1;
	return host === p;
}

export type NetworkDecision = "once" | "always" | "deny";

export type NetworkFilterOptions = {
	/** The project's "host" rules, read on every connection. */
	rules: () => readonly string[];
	/** Asks the user about a host; undefined when nobody can answer (the run stopped): refused. */
	ask: (host: string) => Promise<NetworkDecision | undefined>;
	/** Always: the project keeps the host as a rule. */
	addRule: (pattern: string) => void;
	builtIn?: readonly string[];
	/** The project's network is off: nothing outside this Mac, not even the built-in hosts, and nobody is asked. Read on every connection. */
	off?: () => boolean;
	/** Tests: where a host really is (no resolving, no address check). */
	route?: (host: string, port: number) => { host: string; port: number };
	/** Tests: a name's addresses. */
	resolve?: (host: string) => Promise<string[]>;
};

const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "::1"]);

export class NetworkFilter {
	private server?: Server;
	private local?: NetServer;
	private listening?: Promise<number>;
	private readonly allowed = new Set<string>();
	private readonly denied = new Set<string>();
	private readonly asking = new Map<string, Promise<boolean>>();
	private readonly refused: { host: string; at: number }[] = [];
	private readonly sockets = new Set<Socket>();

	constructor(private readonly opts: NetworkFilterOptions) {}

	/** Starts listening (once) on 127.0.0.1 and gives the port. */
	start(): Promise<number> {
		this.listening ??= new Promise<number>((resolve, reject) => {
			const server = createServer((req, res) => void this.forward(req, res));
			server.on("connect", (req: IncomingMessage, socket: Socket, head: Buffer) => void this.tunnel(req, socket, head));
			server.on("connection", (socket: Socket) => {
				this.sockets.add(socket);
				socket.on("close", () => this.sockets.delete(socket));
			});
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => {
				const { port } = server.address() as { port: number };
				if (process.platform !== "linux") return resolve(port);
				// A filtered command has no network on Linux: it reaches the proxy by this socket (extensions sandbox-linux.ts).
				// Without it, it reaches nothing.
				const path = filterSocket(port);
				this.local = createNetServer((socket) => void server.emit("connection", socket));
				this.local.once("error", () => resolve(port));
				try {
					mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
					rmSync(path, { force: true });
				} catch {
					return resolve(port);
				}
				this.local.listen(path, () => {
					chmodSync(path, 0o600);
					resolve(port);
				});
			});
			this.server = server;
		});
		return this.listening;
	}

	/** The hosts refused since `at` (ms), each once. */
	refusedSince(at: number): string[] {
		return [...new Set(this.refused.filter((r) => r.at >= at).map((r) => r.host))];
	}

	/** Told when it closes. */
	onClose?: () => void;

	close(): void {
		this.onClose?.();
		for (const s of this.sockets) s.destroy();
		this.server?.close();
		this.local?.close();
	}

	/** Whether reaching `host` would ask the user: not on a list, nor answered in this session. */
	asks(host: string): boolean {
		const h = host.toLowerCase().replace(/\.$/, "");
		return !(LOCAL_NAMES.has(h) || this.opts.off?.() || this.denied.has(h) || this.listed(h));
	}

	/** The user allowed `host` before the connection came, on the command's own card. */
	allow(host: string, decision: "once" | "always"): void {
		const h = host.toLowerCase().replace(/\.$/, "");
		if (decision === "always") this.opts.addRule(h);
		this.allowed.add(h);
	}

	private listed(h: string): boolean {
		return this.allowed.has(h) || [...(this.opts.builtIn ?? BUILT_IN_HOSTS), ...this.opts.rules()].some((p) => hostMatches(h, p));
	}

	/** Whether `host` may be reached now: the lists, else the user (one question per host at a time). */
	async allows(host: string): Promise<boolean> {
		const h = host.toLowerCase().replace(/\.$/, "");
		if (LOCAL_NAMES.has(h)) return true;
		if (this.opts.off?.()) return false;
		if (this.denied.has(h)) return false;
		if (this.listed(h)) return true;
		let pending = this.asking.get(h);
		if (!pending) {
			pending = this.opts.ask(h).then(
				(decision) => {
					if (decision === "always") this.opts.addRule(h);
					if (decision === "once" || decision === "always") this.allowed.add(h);
					// A stopped run isn't a no: the next command asks again.
					else if (decision === "deny") this.denied.add(h);
					return decision === "once" || decision === "always";
				},
				() => (this.denied.add(h), false),
			);
			this.asking.set(h, pending);
			void pending.finally(() => this.asking.delete(h));
		}
		return pending;
	}

	/**
	 * Where to connect for an allowed `host` on `port`: the test route, the host itself when it's an address (asked
	 * about as such) or this Mac, else the name's first address, refused when any of them is local or private.
	 */
	private async destination(host: string, port: number): Promise<{ host: string; port: number } | { refused: string }> {
		if (this.opts.route) return this.opts.route(host, port);
		if (isIP(host) || LOCAL_NAMES.has(host)) return { host, port };
		const addresses = await (this.opts.resolve?.(host) ?? lookup(host, { all: true }).then((r) => r.map((a) => a.address))).catch(() => [] as string[]);
		if (!addresses.length) return { refused: `${host} doesn't resolve` };
		if (addresses.some(isPrivateAddress)) return { refused: `${host} resolves to a local or private address` };
		return { host: addresses[0]!, port };
	}

	private refuse(host: string): void {
		this.refused.push({ host, at: Date.now() });
		if (this.refused.length > 500) this.refused.splice(0, this.refused.length - 500);
	}

	/** HTTPS (and anything else tunneled): CONNECT host:port, then the bytes both ways, unread. */
	async tunnel(req: IncomingMessage, client: Socket, head: Buffer): Promise<void> {
		client.on("error", () => {});
		const target = parseTarget(req.url ?? "");
		if (!target || !PORTS.has(target.port)) {
			if (target) this.refuse(`${target.host}:${target.port}`);
			return void client.end("HTTP/1.1 403 Forbidden\r\nX-Piopio: network filter\r\n\r\n");
		}
		if (!(await this.allows(target.host))) {
			this.refuse(target.host);
			return void client.end("HTTP/1.1 403 Forbidden\r\nX-Piopio: network filter\r\n\r\n");
		}
		const to = await this.destination(target.host, target.port);
		if ("refused" in to) {
			this.refuse(target.host);
			return void client.end(`HTTP/1.1 403 Forbidden\r\nX-Piopio: network filter (${to.refused})\r\n\r\n`);
		}
		const upstream = tcpConnect(to.port, to.host, () => {
			client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
			if (head.length) upstream.write(head);
			upstream.pipe(client);
			client.pipe(upstream);
		});
		upstream.on("error", () => client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
		client.on("close", () => upstream.destroy());
	}

	/** Plain HTTP through the proxy: an absolute URL ("GET http://host/path"). */
	async forward(req: IncomingMessage, res: ServerResponse): Promise<void> {
		let url: URL;
		try {
			url = new URL(req.url ?? "");
		} catch {
			return void res.writeHead(400).end("Piopio's network filter takes proxy requests only.");
		}
		const port = Number(url.port || 80);
		if (url.protocol !== "http:" || !PORTS.has(port)) {
			this.refuse(`${url.hostname}:${port}`);
			return void res.writeHead(403, { "x-piopio": "network filter" }).end();
		}
		if (!(await this.allows(url.hostname))) {
			this.refuse(url.hostname);
			return void res.writeHead(403, { "x-piopio": "network filter" }).end(`Piopio's network filter didn't let this project's commands reach ${url.hostname}.`);
		}
		const to = await this.destination(url.hostname.replace(/^\[|\]$/g, ""), port);
		if ("refused" in to) {
			this.refuse(url.hostname);
			return void res.writeHead(403, { "x-piopio": "network filter" }).end(`Piopio's network filter didn't let this project's commands reach ${url.hostname}: ${to.refused}.`);
		}
		// Connected by address; the Host header still names the site, so virtual hosts answer as usual.
		const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith("proxy-")));
		const out = httpRequest({ host: to.host, port: to.port, method: req.method, path: `${url.pathname}${url.search}`, headers }, (up) => {
			res.writeHead(up.statusCode ?? 502, up.headers);
			up.pipe(res);
		});
		out.on("error", () => res.headersSent ? res.destroy() : res.writeHead(502).end());
		req.pipe(out);
	}
}

/** "host:port" (or "[v6]:port") from a CONNECT line. */
function parseTarget(raw: string): { host: string; port: number } | undefined {
	const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(raw.trim());
	if (!m) return undefined;
	const host = m[1]!.toLowerCase();
	if (!host || (!isIP(host) && !/^[a-z0-9.-]+$/.test(host))) return undefined;
	return { host, port: Number(m[2]) };
}
