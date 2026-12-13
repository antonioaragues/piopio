/**
 * BoxDO (docs/spec/30 §18, K7): your build machine in Cloudflare. One object, named "box", with a container it starts
 * when needed: Cloudflare's managed image (Debian, Node), into which it installs the Piopio Server bundle the Mac
 * uploaded (`POST /v1/box/bundle`), and runs it. Build sessions moved to your cloud live there, as on a server of your
 * own (docs/spec/33 §16): the Mac's socket (`/v1/ws?agent=_box`) goes straight through to that server, whose owner's
 * token is the Worker's own, so nobody pairs.
 *
 * The container's disk is fresh after it sleeps, so the box snapshots it (its worktrees, conversations, GitHub sign-in):
 * after the bundle is installed, then every half hour while it runs, and starts from the newest snapshot next time.
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.js";

const SERVER_PORT = 8443;
/** The box's machine: 1 vCPU, 6 GiB, 12 GB of disk. */
const INSTANCE = "standard-2";
/** How long it stays awake with nothing to do (Cloudflare allows six hours at most). */
const IDLE_MS = 30 * 60_000;
const SNAPSHOT_EVERY_MS = 30 * 60_000;
const CHUNK = 1024 * 1024;
/** The bundle Cloudflare's request body limit and DO storage take comfortably. */
const MAX_BUNDLE = 64 * 1024 * 1024;

/** Waits for the bundle, then runs the server (plain HTTP inside: Cloudflare's edge is the TLS). */
const ENTRY = "while [ ! -f /opt/piopio/ready ]; do sleep 0.2; done; exec node /opt/piopio/server.js serve";
/** Installs the bundle from stdin, and git (Build needs it; the managed image has none), once per disk. */
const INSTALL = [
	"set -e",
	"mkdir -p /opt/piopio /data",
	"rm -rf /opt/piopio/*",
	"tar -xzf - -C /opt/piopio",
	"command -v git >/dev/null 2>&1 || (apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends git ca-certificates openssl >/dev/null)",
	"touch /opt/piopio/ready",
	"echo installed",
].join("\n");

type Snapshot = { handle: unknown; version: string; at: number };
type Container = {
	running: boolean;
	start(options: Record<string, unknown>): void;
	getTcpPort(port: number): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
	exec(cmd: string[], options?: { stdin?: ReadableStream; env?: Record<string, string> }): Promise<{ output(): Promise<{ stdout?: ReadableStream | null; stderr?: ReadableStream | null; exitCode?: number }>; exitCode?: Promise<number> | number }>;
	snapshotContainer(options?: { name?: string }): Promise<unknown>;
	setInactivityTimeout?(ms: number): void;
	destroy?(): Promise<void>;
};

export class BoxDO extends DurableObject<Env> {
	private starting?: Promise<void>;

	private get container(): Container {
		const c = (this.ctx as unknown as { container?: Container }).container;
		if (!c) throw new Error("This Worker has no build machine (containers aren't set up for it).");
		return c;
	}

	private sql() {
		this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS bundle (i INTEGER PRIMARY KEY, data BLOB NOT NULL)");
		return this.ctx.storage.sql;
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		// Deployed without its container (the Mac's one-token deploy can't set containers up; Workers Paid needs them).
		if (!(this.ctx as unknown as { container?: Container }).container) return Response.json({ error: "This Worker has no build machine: containers aren't set up for it. It needs Cloudflare's Workers Paid plan and one deploy with wrangler (docs/setup.md)." }, { status: 501 });
		if (url.pathname === "/v1/box/bundle" && request.method === "POST") return this.takeBundle(request);
		if (url.pathname === "/v1/box" && request.method === "GET") {
			return Response.json({ version: (await this.ctx.storage.get<string>("version")) ?? null, running: this.container.running, snapshot: Boolean(await this.ctx.storage.get("snapshot")) });
		}
		// Started and answering before the Mac opens its socket: a first start installs Piopio and git (a minute or two).
		if (url.pathname === "/v1/box/start" && request.method === "POST") {
			try {
				await this.ensure();
				return Response.json({ ok: true });
			} catch (error) {
				return new Response(`Your build machine didn't start: ${(error as Error).message}`, { status: 503 });
			}
		}
		if (url.pathname === "/v1/ws") {
			try {
				await this.ensure();
			} catch (error) {
				return new Response(`Your build machine didn't start: ${(error as Error).message}`, { status: 503 });
			}
			// The upgrade goes through to the server in the container, as it is (its response keeps the WebSocket).
			return this.container.getTcpPort(SERVER_PORT).fetch(request);
		}
		return new Response("Not found", { status: 404 });
	}

	/** The Mac's server bundle for this version (a tar.gz), kept in chunks; a new one replaces it at the next start. */
	private async takeBundle(request: Request): Promise<Response> {
		const version = request.headers.get("x-piopio-version");
		if (!version) return new Response("Which version is it?", { status: 400 });
		const bytes = new Uint8Array(await request.arrayBuffer());
		if (!bytes.length || bytes.length > MAX_BUNDLE) return new Response("That bundle is empty or too big.", { status: 413 });
		const sql = this.sql();
		sql.exec("DELETE FROM bundle");
		for (let i = 0; i * CHUNK < bytes.length; i++) sql.exec("INSERT INTO bundle (i, data) VALUES (?, ?)", i, bytes.subarray(i * CHUNK, (i + 1) * CHUNK));
		await this.ctx.storage.put("version", version);
		return Response.json({ ok: true, version, bytes: bytes.length });
	}

	private bundleStream(): ReadableStream<Uint8Array> {
		const rows = this.sql().exec<{ data: ArrayBuffer }>("SELECT data FROM bundle ORDER BY i").toArray();
		return new ReadableStream({
			start(controller) {
				for (const r of rows) controller.enqueue(new Uint8Array(r.data));
				controller.close();
			},
		});
	}

	/** The server answering in the container: started from the newest snapshot of this version, or installed fresh. */
	private ensure(): Promise<void> {
		this.starting ??= this.start().finally(() => (this.starting = undefined));
		return this.starting;
	}

	private async start(): Promise<void> {
		const c = this.container;
		if (c.running && (await this.healthy())) return;
		const version = await this.ctx.storage.get<string>("version");
		if (!version) throw new Error("Piopio hasn't sent it its server yet. Move a Build session from the Mac again.");
		const snapshot = await this.ctx.storage.get<Snapshot>("snapshot");
		const fromSnapshot = snapshot?.version === version;
		const env: Record<string, string> = { PIOPIO_HOME: "/data", PIOPIO_PORT: String(SERVER_PORT), PIOPIO_SERVER_HTTP: "1", PIOPIO_OWNER_TOKEN: this.env.OWNER_TOKEN, ...testEnv(this.env) };
		if (!c.running) c.start({ ...(fromSnapshot ? { containerSnapshot: snapshot!.handle } : { image: "cloudflare/debian-trixie" }), instance: INSTANCE, enableInternet: true, entrypoint: ["sh", "-c", ENTRY], env });
		c.setInactivityTimeout?.(IDLE_MS);
		if (!fromSnapshot) {
			const run = await this.execWhenUp(["sh", "-c", INSTALL], this.bundleStream());
			if (!/installed/.test(run.out)) throw new Error(`installing the server failed (${run.err.trim().split("\n").pop() ?? "no details"})`);
		}
		for (let i = 0; i < 240; i++) {
			if (await this.healthy()) {
				if (!fromSnapshot) await this.snapshot(version);
				await this.ctx.storage.setAlarm(Date.now() + SNAPSHOT_EVERY_MS);
				return;
			}
			await new Promise((r) => setTimeout(r, 500));
		}
		throw new Error("its server didn't answer");
	}

	/** A command in the container, once it takes commands (start() returns before it's ready). */
	private async execWhenUp(cmd: string[], stdin?: ReadableStream): Promise<{ out: string; err: string }> {
		let last: unknown;
		for (let i = 0; i < 60; i++) {
			try {
				const p = await this.container.exec(cmd, stdin ? { stdin } : {});
				const o = await p.output();
				return { out: o.stdout ? await new Response(o.stdout).text() : "", err: o.stderr ? await new Response(o.stderr).text() : "" };
			} catch (error) {
				last = error;
				await new Promise((r) => setTimeout(r, 500));
			}
		}
		throw new Error(`the container didn't take commands (${(last as Error)?.message ?? "no details"})`);
	}

	private async healthy(): Promise<boolean> {
		try {
			return (await this.container.getTcpPort(SERVER_PORT).fetch("http://box/v1/health")).ok;
		} catch {
			return false;
		}
	}

	private async snapshot(version: string): Promise<void> {
		try {
			const handle = await this.container.snapshotContainer({ name: `box-${Date.now()}` });
			await this.ctx.storage.put("snapshot", { handle, version, at: Date.now() } satisfies Snapshot);
		} catch (error) {
			console.warn(`Build machine: no snapshot (${(error as Error).message})`);
		}
	}

	/** While it runs, a snapshot every half hour: what a sleep would otherwise take away. */
	async alarm(): Promise<void> {
		const version = await this.ctx.storage.get<string>("version");
		if (!this.container.running || !version) return;
		await this.snapshot(version);
		await this.ctx.storage.setAlarm(Date.now() + SNAPSHOT_EVERY_MS);
	}
}

/** Tests only (never deployed, PIOPIO_TEST_*): faux models, a GitHub token, and git's address for "GitHub" in the box. */
function testEnv(env: Env): Record<string, string> {
	const out: Record<string, string> = {};
	if (env.PIOPIO_TEST_BOX_FAUX) out.PIOPIO_FAUX = "1";
	if (env.PIOPIO_TEST_GITHUB_TOKEN) out.PIOPIO_TEST_GITHUB_TOKEN = env.PIOPIO_TEST_GITHUB_TOKEN;
	if (env.PIOPIO_TEST_GIT_GITHUB) Object.assign(out, { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: `url.${env.PIOPIO_TEST_GIT_GITHUB}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/", GIT_CONFIG_KEY_1: "user.email", GIT_CONFIG_VALUE_1: "box@example.test" });
	return out;
}
