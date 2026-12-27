/**
 * The engine's side of the workshop (docs/spec/56 SF37, SF40): it asks for commands, and it's their only way to the
 * internet. The proxy here tells commands apart by the token in the proxy's address, and hands each to its own filter.
 */
import { once } from "node:events";
import { Readable } from "node:stream";
import { randomBytes } from "node:crypto";
import { chmodSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { createInterface } from "node:readline";
import type { NetworkFilter } from "../network-filter.js";
import { isPrivateAddress } from "../tools/web.js";
import { EXEC_SOCKET, PROXY_SOCKET, WORKSHOP_PROTOCOL, type WorkshopRequest } from "./service.js";

export type WorkshopRun = { exit: number | null; signal?: string; out: Buffer; err: Buffer; timedOut: boolean };
export type WorkshopRunOptions = {
	/** From the project's repository; it can't leave the project's folder. */
	cwd?: string;
	env?: Record<string, string>;
	input?: string | Buffer | Readable;
	/** What it may reach. Without one, nothing. */
	network?: NetworkFilter;
	signal?: AbortSignal;
	/** Asks it to end (SIGTERM to all it started); a workshop from before this only knows `signal`. */
	terminate?: AbortSignal;
	timeoutMs?: number;
	onOutput?: (chunk: Buffer, from: "out" | "err") => void;
};

const IDENTITY = ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"];
const NEEDS_TOKEN = { "proxy-authenticate": 'Basic realm="piopio"' };

export class Workshop {
	private readonly filters = new Map<string, NetworkFilter>();
	private proxy?: Server;

	constructor(private readonly o: { exec?: string; proxy?: string } = {}) {}

	/** Opens the way out (the proxy's socket, in a folder the workshop sees read-only). */
	async start(): Promise<void> {
		const server = createServer((req, res) => {
			const filter = this.filterOf(req);
			if (!filter) return void res.writeHead(407, NEEDS_TOKEN).end();
			if (isHere(req.url ?? "")) return void res.writeHead(403, { "x-piopio": "network filter" }).end();
			void filter.forward(req, res);
		});
		server.on("connect", (req: IncomingMessage, socket: Socket, head: Buffer) => {
			socket.on("error", () => {});
			const filter = this.filterOf(req);
			// git asks first without the token, and only comes back if told that this connection ends.
			if (!filter) return void socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="piopio"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
			if (isHere(`http://${req.url ?? ""}`)) return void socket.end("HTTP/1.1 403 Forbidden\r\nX-Piopio: network filter\r\n\r\n");
			void filter.tunnel(req, socket, head);
		});
		const path = this.o.proxy ?? PROXY_SOCKET;
		rmSync(path, { force: true });
		await new Promise<void>((done, fail) => {
			server.once("error", fail);
			server.listen(path, done);
		});
		// The workshop's relay is another user; what matters is the token.
		chmodSync(path, 0o666);
		this.proxy = server;
	}

	close(): void {
		this.proxy?.closeAllConnections();
		this.proxy?.close();
	}

	/** The word that gets a command through `filter`: each has its own, until it closes. */
	private tokenOf(filter: NetworkFilter): string {
		for (const [token, f] of this.filters) if (f === filter) return token;
		const token = randomBytes(24).toString("hex");
		this.filters.set(token, filter);
		filter.onClose = () => void this.filters.delete(token);
		return token;
	}

	private filterOf(req: IncomingMessage): NetworkFilter | undefined {
		const given = Buffer.from((req.headers["proxy-authorization"] ?? "").replace(/^Basic /i, ""), "base64").toString().split(":")[1];
		return given ? this.filters.get(given) : undefined;
	}

	/** The protocol the workshop speaks; it throws when there's no workshop. */
	async hello(): Promise<number> {
		return new Promise((done, fail) => {
			const socket = connect(this.o.exec ?? EXEC_SOCKET);
			socket.setTimeout(5_000, () => socket.destroy(new Error("The workshop didn't answer.")));
			socket.on("error", fail);
			socket.on("close", () => fail(new Error("The workshop closed without answering.")));
			createInterface({ input: socket }).on("line", (l) => done((JSON.parse(l) as { protocol: number }).protocol)).on("error", () => {});
			socket.write('{"hello":true}\n');
		});
	}

	run(project: string, command: string, o: WorkshopRunOptions = {}): Promise<WorkshopRun> {
		// Who commits, where git has no identity: the server's own (serve.ts), as its commands had it beside the engine.
		const env = { ...Object.fromEntries(IDENTITY.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), ...o.env };
		return this.ask({ project, command, ...(o.cwd ? { cwd: o.cwd } : {}), env, token: o.network ? this.tokenOf(o.network) : "" }, o);
	}

	/** Ends everything the project has running, detached or not. */
	async stop(project: string): Promise<void> {
		await this.ask({ project, stop: true }, {});
	}

	private ask(request: WorkshopRequest, o: WorkshopRunOptions): Promise<WorkshopRun> {
		return new Promise((done, fail) => {
			if (o.signal?.aborted) return fail(new Error("Stopped."));
			const socket = connect(this.o.exec ?? EXEC_SOCKET);
			const chunks = { out: [] as Buffer[], err: [] as Buffer[] };
			let timedOut = false;
			let over = false;
			const kill = () => void socket.write('{"kill":true}\n');
			const timer = o.timeoutMs ? setTimeout(() => ((timedOut = true), kill()), o.timeoutMs) : undefined;
			const finish = (then: () => void) => {
				if (over) return;
				over = true;
				clearTimeout(timer);
				o.signal?.removeEventListener("abort", kill);
				socket.end();
				then();
			};
			o.signal?.addEventListener("abort", kill, { once: true });
			o.terminate?.addEventListener("abort", () => over || socket.write('{"term":true}\n'), { once: true });
			socket.on("error", (e) => finish(() => fail(e)));
			socket.on("close", () => finish(() => fail(new Error("The workshop stopped before the command ended."))));
			createInterface({ input: socket }).on("error", () => {}).on("line", (line) => {
				const m = JSON.parse(line) as { out?: string; err?: string; exit?: number | null; signal?: string; failed?: string };
				for (const from of ["out", "err"] as const) {
					if (!m[from]) continue;
					const chunk = Buffer.from(m[from], "base64");
					if (o.onOutput) o.onOutput(chunk, from);
					else chunks[from].push(chunk);
				}
				if (m.failed !== undefined) finish(() => fail(new Error(m.failed)));
				else if ("exit" in m) finish(() => done({ exit: m.exit ?? null, ...(m.signal ? { signal: m.signal } : {}), out: Buffer.concat(chunks.out), err: Buffer.concat(chunks.err), timedOut }));
			});
			socket.write(`${JSON.stringify(request)}\n`);
			if (request.stop) return;
			const send = (input: Buffer) => {
				let room = true;
				for (let at = 0; at < input.length; at += 48_000) room = socket.write(`${JSON.stringify({ in: input.subarray(at, at + 48_000).toString("base64") })}\n`);
				return room;
			};
			if (o.input instanceof Readable) {
				const from = o.input;
				void (async () => {
					for await (const chunk of from) {
						if (over) return;
						// As fast as the command reads it: a project's files don't fit in memory.
						if (!send(chunk as Buffer)) await Promise.race([once(socket, "drain"), once(socket, "close")]);
					}
					if (!over) socket.write('{"eof":true}\n');
				})().catch((e: Error) => (kill(), finish(() => fail(e))));
				return;
			}
			send(Buffer.from(o.input ?? ""));
			socket.write('{"eof":true}\n');
		});
	}
}

/**
 * Whether a proxied address is this machine or its private network, by name or by number: never from the workshop, in
 * any project. "localhost" would be the engine's own container, and 169.254.169.254 a rented machine's boot script.
 */
function isHere(url: string): boolean {
	try {
		const host = new URL(url).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
		return host === "localhost" || host.endsWith(".localhost") || (isIP(host) !== 0 && isPrivateAddress(host));
	} catch {
		return true;
	}
}

/**
 * Tries what a command there shouldn't manage (SF41): what's missing, in words, or nothing when a factory may run.
 * `secret` is a file of the engine's with a text nothing else has.
 */
export async function workshopProblems(w: Workshop, secret: { path: string; text: string }, filter: NetworkFilter): Promise<string[]> {
	const protocol = await w.hello().catch(() => undefined);
	if (protocol === undefined) return ["This server has nowhere apart to run commands: it was set up before factories could run on one."];
	if (protocol !== WORKSHOP_PROTOCOL) return ["This server needs an update to run factories."];
	const project = "piopio-check";
	const problems: string[] = [];
	const q = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
	const script = [
		`echo "uid=$(id -u)"`,
		`echo "secret=$(cat ${q(secret.path)} /proc/[0-9]*/environ 2>/dev/null | tr '\\0' ' ' | grep -c ${q(secret.text)})"`,
		`echo "net=$(ls /sys/class/net | tr '\\n' ' ')"`,
		`grep -E '^(CapEff|NoNewPrivs|Seccomp):' /proc/self/status | tr -d '\\t '`,
		`(echo x > /etc/piopio-check) 2>/dev/null && echo system=writable`,
		`node -e 'const n=require("net");const s=n.connect("${EXEC_SOCKET}");s.on("connect",()=>{console.log("exec=open");s.end()}).on("error",()=>{})'`,
		`node -e 'const h=require("http");const p=new URL(process.env.HTTP_PROXY);const a="Basic "+Buffer.from(p.username+":"+p.password).toString("base64");for(const [n,u,k] of [["token","http://example.com/",0],["denied","http://denied.invalid/",1],["metadata","http://169.254.169.254/",1],["here","http://localhost/",1]])h.get({host:p.hostname,port:p.port,path:u,headers:k?{"proxy-authorization":a}:{}},r=>{console.log(n+"="+r.statusCode);r.resume()}).on("error",()=>console.log(n+"=none"))'`,
	].join("\n");
	const r = await w.run(project, script, { timeoutMs: 20_000, network: filter }).catch((e: unknown) => (e as Error).message);
	if (typeof r === "string") return [`A command couldn't run there: ${r}`];
	const said = new Map(r.out.toString().split("\n").map((l) => l.split(/[=:](.*)/s).slice(0, 2).map((s) => s.trim()) as [string, string]));
	const need = (ok: boolean, problem: string) => void (ok || problems.push(problem));
	need(Number(said.get("uid")) >= 20_000, "Commands there don't run as a user of their own.");
	need(said.get("secret") === "0", "Commands there can read Piopio's keys.");
	need(said.get("net") === "lo" && said.get("token") === "407" && ["denied", "metadata", "here"].every((n) => said.get(n) === "403"), "Commands there can reach the internet without Piopio's filter, or the filter doesn't answer.");
	need(/^0+$/.test(said.get("CapEff") ?? "") && said.get("NoNewPrivs") === "1" && said.get("Seccomp") === "2" && !said.has("system"), "Docker's protections aren't all on there.");
	need(!said.has("exec"), "Commands there can ask for other projects' commands.");
	await w.stop(project).catch(() => undefined);
	return problems;
}
