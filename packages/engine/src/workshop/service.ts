/**
 * The workshop (docs/spec/56 SF37): the second container of a Piopio Server, `piopio-server workshop`. It has the
 * projects' files and runs every command, each project as a Linux user of its own, with no network and no key. The
 * engine, in the other container, asks for commands over a unix socket only it can open.
 *
 * One connection per command, JSON lines. The engine says `{hello}`, `{project, stop}` or `{project, command, …}`, then
 * `{in}`, `{eof}` and `{kill}`; back come `{out}`, `{err}` and `{exit}` or `{failed}`. A connection that closes ends its command.
 *
 * It runs as root only to change user and to hand each project its folder, with five of Docker's default capabilities
 * (host/rent.ts `dockerRuns`).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, chownSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { readJsonFile, writeFileAtomic } from "../atomic.js";

/** Raised when an engine and a workshop of different versions stop understanding each other: Update replaces only the engine. */
/** 2: ripgrep is there, and `term` asks a command to end. */
export const WORKSHOP_PROTOCOL = 2;
export const EXEC_SOCKET = "/run/exec/exec.sock";
export const PROXY_SOCKET = "/run/proxy/proxy.sock";
/** Where a command finds the proxy, inside the workshop: its only way out. */
export const PROXY_PORT = 3128;
/** The engine's user in the other container (server/Dockerfile). */
export const ENGINE_UID = 10001;
const FIRST_UID = 20_000;

export type WorkshopRequest = { hello?: true; project?: string; stop?: true; command?: string; cwd?: string; env?: Record<string, string>; token?: string };

export type WorkshopOptions = {
	/** The projects' folder, a volume. */
	work: string;
	exec?: string;
	proxy?: string;
	proxyPort?: number;
	/** Tests, where nobody is root: every command runs as this user. */
	sameUser?: boolean;
	log?: (line: string) => void;
};

export class WorkshopService {
	private readonly users: Record<string, number>;
	private readonly servers: Server[] = [];
	/** The proxy's port, once listening (tests take a free one). */
	port = PROXY_PORT;

	constructor(private readonly o: WorkshopOptions) {
		this.users = readJsonFile<Record<string, number>>(this.usersFile, () => ({}));
	}

	private get usersFile(): string {
		return join(this.o.work, "users.json");
	}

	async listen(): Promise<void> {
		const exec = this.o.exec ?? EXEC_SOCKET;
		rmSync(exec, { force: true });
		await this.open(createServer((s) => this.serve(s)), exec);
		chmodSync(exec, 0o600); // before it's the engine's: root has no FOWNER here
		if (!this.o.sameUser) chownSync(exec, ENGINE_UID, ENGINE_UID);
		// This container has no network: this port leads to the engine's filter and nowhere else.
		const relay = createServer((client) => {
			const up = connect(this.o.proxy ?? PROXY_SOCKET);
			client.pipe(up).pipe(client);
			client.on("error", () => up.destroy());
			up.on("error", () => client.destroy());
			client.on("close", () => up.destroy());
		});
		await this.open(relay, { host: "127.0.0.1", port: this.o.proxyPort ?? PROXY_PORT });
		this.port = (relay.address() as { port: number }).port;
	}

	private open(server: Server, at: string | { host: string; port: number }): Promise<void> {
		this.servers.push(server);
		return new Promise((done, fail) => {
			server.once("error", fail);
			server.listen(at as never, () => done());
		});
	}

	close(): void {
		for (const s of this.servers) s.close();
	}

	/** The project's user and folder, made the first time: only that user can open it. */
	private userOf(project: string): { uid?: number; home: string } {
		if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(project)) throw new Error("That isn't a project's name.");
		if (!Object.hasOwn(this.users, project)) {
			// If the list was lost, a folder still says whose it is, and nobody else gets its number.
			const dir = join(this.o.work, "projects");
			const owners = this.o.sameUser || !existsSync(dir) ? {} : Object.fromEntries(readdirSync(dir).map((p) => [p, statSync(join(dir, p)).uid]));
			this.users[project] = Object.hasOwn(owners, project) ? owners[project]! : Math.max(FIRST_UID - 1, ...Object.values(this.users), ...Object.values(owners)) + 1;
			writeFileAtomic(this.usersFile, JSON.stringify(this.users), { mode: 0o600 });
		}
		const uid = this.o.sameUser ? undefined : this.users[project]!;
		const home = join(this.o.work, "projects", project);
		for (const dir of [join(this.o.work, "projects"), home, join(home, "repo"), join(home, "tmp")]) {
			if (existsSync(dir)) continue;
			const own = dir !== join(this.o.work, "projects");
			mkdirSync(dir, { mode: own ? 0o700 : 0o755 });
			if (own && uid !== undefined) chownSync(dir, uid, uid);
		}
		return { ...(uid !== undefined ? { uid } : {}), home };
	}

	private serve(socket: Socket): void {
		let over = false;
		const send = (m: object) => over || socket.write(`${JSON.stringify(m)}\n`);
		const end = (m: object) => {
			if (over) return;
			over = true;
			socket.end(`${JSON.stringify(m)}\n`);
		};
		let child: ChildProcess | undefined;
		socket.on("error", () => {});
		createInterface({ input: socket }).on("line", (line) => {
			// Answered already: what's left of the request is nothing's input.
			if (over) return;
			try {
				const m = JSON.parse(line) as WorkshopRequest & { in?: string; eof?: true; kill?: true; term?: true };
				if (child) {
					if (m.in && !child.stdin!.write(Buffer.from(m.in, "base64"))) {
						socket.pause();
						child.stdin!.once("drain", () => socket.resume());
					}
					if (m.eof) child.stdin!.end();
					if (m.kill) killGroup(child);
					if (m.term) killGroup(child, "SIGTERM");
					return;
				}
				if (m.hello) return void end({ protocol: WORKSHOP_PROTOCOL });
				const { uid, home } = this.userOf(m.project ?? "");
				if (m.stop) {
					// Everything the project left running, whatever group or session it moved to.
					if (uid !== undefined) spawnSync(process.execPath, ["-e", "try{process.kill(-1,'SIGKILL')}catch{}"], { uid, gid: uid, env: {} });
					return void end({ exit: 0 });
				}
				const cwd = resolve(home, "repo", m.cwd ?? ".");
				if (cwd !== home && !cwd.startsWith(home + sep)) throw new Error("That folder isn't the project's.");
				const proxy = `http://piopio:${m.token ?? ""}@127.0.0.1:${this.port}`;
				child = spawn("/bin/sh", ["-c", m.command ?? ""], {
					cwd,
					...(uid !== undefined ? { uid, gid: uid } : {}),
					detached: true,
					// Nothing of this process's own environment but where programs are.
					env: { PATH: process.env.PATH, LANG: "C.UTF-8", ...m.env, HOME: home, TMPDIR: join(home, "tmp"), HTTP_PROXY: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, https_proxy: proxy, NO_PROXY: "localhost,127.0.0.1", no_proxy: "localhost,127.0.0.1", NODE_USE_ENV_PROXY: "1" },
				});
				child.stdin!.on("error", () => {});
				// A command that ends without reading its input leaves the socket paused.
				child.on("exit", () => socket.resume());
				for (const [name, stream] of [["out", child.stdout!], ["err", child.stderr!]] as const) {
					stream.on("data", (d: Buffer) => {
						if (send({ [name]: d.toString("base64") })) return;
						stream.pause();
						socket.once("drain", () => stream.resume());
					});
				}
				child.on("error", (e) => end({ failed: e.message }));
				child.on("close", (code, signal) => end({ exit: code, ...(signal ? { signal } : {}) }));
			} catch (e) {
				end({ failed: (e as Error).message });
			}
		});
		socket.on("close", () => child && killGroup(child));
	}
}

function killGroup(child: ChildProcess, signal: "SIGTERM" | "SIGKILL" = "SIGKILL"): void {
	if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
	try {
		process.kill(-child.pid, signal);
	} catch {
		// Already gone.
	}
}
