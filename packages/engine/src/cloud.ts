/**
 * CloudLink (docs/spec/30 §8, K1): the Mac's engine talking to your cloud, so the app keeps one connection, to this
 * engine. Settings › Cloud connects a Worker already deployed (its address and owner token); the token
 * lives in the Keychain. A cloud agent's conversations open here as `CloudAgentView`s: each one a subscription on that
 * agent's socket (`/v1/ws?agent=<id>`), its timeline kept in step from the events, and its messages sent up.
 *
 * One socket per cloud agent, opened when something needs it and reopened after a drop (the views subscribe again
 * and send a fresh snapshot). The gateway with one socket for everything (30 §8) waits for the phone app (K3).
 */
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CALL_TIMEOUT_MS, SECRET_OPENROUTER, SLOW_CALL_TIMEOUT_MS, SLOW_METHODS } from "@piopio/protocol";
import type { CloudStatus, ContainerRef, MethodName, ModelRef, Params, Result, SessionEvent, Snapshot } from "@piopio/protocol";
import { EngineError } from "./models.js";
import type { Runtime, SubmitOptions } from "./runtimes/runtime.js";
import { Emitter } from "./runtimes/runtime.js";
import type { SecretBroker } from "./secrets.js";
import { CloudflareApi, deploy, readBundle, type DeployPhase, type WranglerConfig } from "./cloud-deploy.js";
import { CloudOperations } from "./cloud-operation.js";
import { cloudflareClient, fresh, refreshCloudflare, revokeCloudflare, signInCloudflare, type CloudflareClient, type CloudflareTokens } from "./cloudflare-oauth.js";
import { readJsonFile, writeFileAtomic } from "./atomic.js";
import { pinnedFetch, pinnedWebSocket, presentedCertificate, serverRequest } from "./host/pinned.js";
import { openStream, sealStream } from "./host/sealed.js";
import { bundleVersion } from "./host/update.js";
import { fingerprintOf, iPhoneReads } from "./host/tls.js";
import { cloudInit, dockerRuns, HetznerApi, newPairingCode, RentError, SERVER_IMAGE } from "./host/rent.js";
import { bundleFiles, LINUX_REMOVE, linuxInstall, localServerBundle, MAC_REMOVE, macInstall, parseAddress, plan, probe, scriptError, SshError, SystemSsh, type ServerBundle, type SshRunner, type SshTarget } from "./host/ssh.js";
import { spawn } from "node:child_process";
import { ENGINE_VERSION } from "./version.js";

/** A provider's refusal as the engine says it. */
function rentError(error: unknown): never {
	if (error instanceof RentError) throw new EngineError(error.kind === "auth" ? "AUTH" : error.kind === "not_found" ? "NOT_FOUND" : "ENGINE_UNAVAILABLE", error.message);
	throw error;
}

/** An SSH refusal as the engine says it. */
function sshError(error: unknown): never {
	if (error instanceof SshError) throw new EngineError(error.kind === "invalid" ? "INVALID" : error.kind === "unreachable" ? "AUTH" : "ENGINE_UNAVAILABLE", error.message);
	throw error;
}

/** The Keychain item for the Worker's owner token. */
export const SECRET_CLOUD = "CLOUD_OWNER_TOKEN";
/** The Keychain item for the Cloudflare API token Piopio deployed with (to update the Worker later). */
export const SECRET_CLOUDFLARE = "CLOUD_CLOUDFLARE_TOKEN";
/** Signed in to Cloudflare in the browser instead (docs/spec/30 §3.3): its tokens, JSON (`CloudflareTokens`). */
export const SECRET_CLOUDFLARE_OAUTH = "CLOUD_CLOUDFLARE_OAUTH";
/** The Hetzner Cloud API token Rent one used, kept to delete the server later (docs/spec/33 §4.1). */
export const SECRET_HETZNER = "CLOUD_HETZNER_TOKEN";

/** `accountId`: set when Piopio deployed the Worker itself (Connect with a Cloudflare token), so it can update it. */
/**
 * The cloud this Mac is connected to. `kind`: your Cloudflare Worker (absent: one from before servers) or a Piopio
 * Server (docs/spec/33); `cert`: a server's certificate pinned when it paired, when no public authority signed it.
 */
export type CloudConfig = {
	url: string;
	connectedAt: string;
	version?: string;
	accountId?: string;
	kind?: "worker" | "server";
	cert?: string;
	/** A server Piopio made: rented (what Remove deletes) or installed over SSH (what Update and Remove reach). */
	machine?: RentedMachine | SshMachine;
	/** Private only (33 §5): reached at its tailnet address (`url`), and the public address it had (`publicUrl`). */
	private?: { address: string; publicUrl: string };
	/** A server that didn't get this Mac's model key, and why: its agents can't run until Update gives it again. */
	modelKey?: string;
};

/** A server Piopio rented (docs/spec/33 §4.1). The provider's token is in the Keychain. */
export type RentedMachine = { provider: "hetzner"; serverId: number; name: string; location: string; serverType: string; monthlyEur?: number };
/**
 * A server Piopio installed over SSH (33 §4 path B): `address` as you typed it (an alias in your SSH config works),
 * `host` what it resolved to (the server's address), `port` the server's own.
 */
export type SshMachine = { provider: "ssh"; address: string; user: string; host: string; system: "linux" | "mac"; port: number };

/** The server's port on a machine you have: not 443, which a machine you already run often uses itself. */
export const SSH_SERVER_PORT = 8443;

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
/** A server's own methods (`server.*`) go on a socket of their own, not an agent's. */
const SERVER_SOCKET = "_server";
/** In a Worker, the build machine's socket (docs/spec/30 K7): a Piopio Server in a container, answering as a server. */
const BOX_SOCKET = "_box";
const hex = (bytes: number) => randomBytes(bytes).toString("hex");

/**
 * Piopio's Worker as built: `index.js` (and any other modules) plus `wrangler.json` (its bindings and migrations).
 * In the app it's next to the engine (`cloud-worker/`); in the repo, packages/cloud/dist.
 */
export function findWorker(explicit?: string): { dir: string; config: WranglerConfig } {
	const here = dirname(fileURLToPath(import.meta.url));
	const candidates = [explicit, process.env.PIOPIO_CLOUD_WORKER, join(here, "cloud-worker"), join(here, "../../cloud/dist")].filter((d): d is string => Boolean(d));
	for (const dir of candidates) {
		if (!existsSync(join(dir, "index.js"))) continue;
		const configFile = [join(dir, "wrangler.json"), join(dirname(dir), "wrangler.json")].find((f) => existsSync(f));
		if (configFile) return { dir, config: JSON.parse(readFileSync(configFile, "utf8")) as WranglerConfig };
	}
	throw new EngineError("INTERNAL", "Piopio's Worker isn't in this build. In the repo: corepack pnpm --filter @piopio/cloud build.");
}

type Fetch = typeof fetch;
type Socket = WebSocket;
type Notification = { subscriptionId: string; seq: number; events: SessionEvent[] };

const RECONNECT_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** `https://piopio-cloud.x.workers.dev/` → `https://piopio-cloud.x.workers.dev`; refuses anything but http(s). */
export function cloudOrigin(raw: string): string {
	let url: URL;
	try {
		url = new URL(raw.trim().includes("://") ? raw.trim() : `https://${raw.trim()}`);
	} catch {
		throw new EngineError("INVALID", "That isn't an address. Paste the Worker's URL, like https://piopio-cloud.<you>.workers.dev.");
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") throw new EngineError("INVALID", "The Worker's address starts with https://.");
	// Plain http only for a Worker on this Mac (wrangler dev).
	if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new EngineError("INVALID", "Use the Worker's https:// address.");
	return url.origin;
}

/** The machine as typed, or the engine's INVALID with how to type it. */
function targetOf(address: string): SshTarget {
	try {
		return parseAddress(address);
	} catch (error) {
		return sshError(error);
	}
}

/** Where a server installed over SSH answers. */
function serverUrl(m: SshMachine): string {
	const host = m.host.includes(":") && !m.host.startsWith("[") ? `[${m.host}]` : m.host;
	return `https://${host}:${m.port}`;
}

export class CloudLink {
	/** Setting up your cloud as it goes: Cloudflare, Rent one, over SSH (kept, so it outlives Settings and the app). */
	readonly operations: CloudOperations;
	private readonly sockets = new Map<string, AgentSocket>();
	/** Open conversations to move to the new sockets after a (re)connect or a setup. */
	private readonly resets = new Set<() => void>();
	private readonly fetchImpl: Fetch;

	constructor(
		private readonly options: {
			/** Where the address is kept (the token isn't: it's in the Keychain). */
			file: string;
			secrets: SecretBroker;
			fetch?: Fetch;
			/** Tests: where Piopio's built Worker is (default: next to the engine, or packages/cloud/dist). */
			workerDir?: string;
			/** Tests: shorter waits for a new Worker's first health check. */
			healthRetryMs?: number;
			/** Tests: a WebSocket that takes `{ headers }` (Node's does). */
			webSocket?: (url: string, token: string) => Socket;
			/** Tests: Rent one against a fake provider (its API, the port the server answers on, shorter waits). */
			rent?: { api?: string; port?: number; waitMs?: number; retryMs?: number };
			/** Tests: SSH that runs the scripts here, and the bundle a Mac gets. */
			ssh?: SshRunner;
			serverBundle?: ServerBundle;
			log?: (line: string) => void;
			/** Setting up your cloud moved on (a step, its end), for the app. */
			onOperation?: (operation: import("@piopio/protocol").CloudOperation) => void;
			/** A step of signing in to Cloudflare (the page to open), for the app. */
			onSignIn?: (event: import("@piopio/protocol").ProviderAuthEvent) => void;
			/** Tests: Cloudflare's OAuth elsewhere, and a client. */
			cloudflareOAuth?: Partial<CloudflareClient>;
		},
	) {
		this.fetchImpl = options.fetch ?? fetch;
		this.operations = new CloudOperations(join(dirname(options.file), "cloud-operation.json"), (op) => options.onOperation?.(op));
	}

	config(): CloudConfig | undefined {
		return readJsonFile<CloudConfig | undefined>(this.options.file, () => undefined);
	}

	/** How to reach a cloud: as any https site, or pinned to the certificate a server presented when it paired. */
	private transport(cert = this.config()?.cert): { fetch: Fetch; webSocket: (url: string, token: string) => Socket } {
		if (cert) return { fetch: pinnedFetch(cert), webSocket: pinnedWebSocket(cert) };
		return { fetch: this.fetchImpl, webSocket: this.options.webSocket ?? ((u, t) => new WebSocket(u, { headers: { Authorization: `Bearer ${t}` } } as unknown as string[])) };
	}

	get connected(): boolean {
		return this.config() !== undefined;
	}

	/**
	 * Your server's address as this Mac reaches it, and whether its certificate is its own (pinned): what outside agents
	 * connect to (docs/spec/41 MS3). Private only: its tailnet address, reachable only from your tailnet.
	 */
	serverAddress(): { url: string; pinned: boolean } | undefined {
		const c = this.config();
		if (!c || c.kind !== "server") return undefined;
		return { url: c.url.replace(/\/+$/, ""), pinned: Boolean(c.cert) };
	}

	/** Your Cloudflare Worker's address, whose certificate is Cloudflare's (trusted): what outside agents connect to (41 MS3). */
	workerAddress(): { url: string; pinned: boolean } | undefined {
		const c = this.config();
		if (!c || c.kind === "server") return undefined;
		return { url: c.url.replace(/\/+$/, ""), pinned: false };
	}

	/** Cloudflare's Worker or your own server. */
	get kind(): "worker" | "server" {
		return this.config()?.kind ?? "worker";
	}

	private async token(): Promise<string> {
		const token = await this.options.secrets.get(SECRET_CLOUD, "Your cloud's owner token");
		if (!token) {
			const fix = this.config()?.accountId ? "Click Update in Settings › Cloud: Piopio makes a new one." : "Connect again in Settings › Cloud.";
			throw new EngineError("AUTH", `Piopio can't read your cloud's owner token from the Keychain. ${fix}`);
		}
		return token;
	}

	/** `/v1/health` (open), then `/v1/agents` (needs the token): the Worker answers, and the token is right. */
	private async check(url: string, token: string, cert = this.config()?.cert): Promise<{ version?: string; agents: CloudStatus["agents"] }> {
		const fetchImpl = this.transport(cert).fetch;
		let health: Response;
		try {
			health = await fetchImpl(`${url}/v1/health`, { signal: AbortSignal.timeout(10_000) });
		} catch (error) {
			throw new EngineError("ENGINE_UNAVAILABLE", `${url} didn't answer (${(error as Error).message}).`);
		}
		if (!health.ok) throw new EngineError("ENGINE_UNAVAILABLE", `${url}/v1/health answered ${health.status}. Is this a Piopio Worker?`);
		const { version } = (await health.json().catch(() => ({}))) as { version?: string };
		const res = await fetchImpl(`${url}/v1/agents`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
		if (res.status === 401) throw new EngineError("AUTH", "The Worker refused that owner token.");
		if (res.status === 404) throw new EngineError("ENGINE_UNAVAILABLE", "This Worker is older than Piopio: it has no agent registry. Deploy it again (packages/cloud: node scripts/deploy.ts).");
		if (!res.ok) throw new EngineError("ENGINE_UNAVAILABLE", `${url}/v1/agents answered ${res.status}.`);
		const { agents } = (await res.json()) as { agents: CloudStatus["agents"] };
		return { ...(version ? { version } : {}), agents };
	}

	async connect(rawUrl: string, token: string, accountId?: string, server?: { cert?: string }): Promise<CloudStatus> {
		const url = cloudOrigin(rawUrl);
		if (!token.trim()) throw new EngineError("INVALID", "Paste the Worker's owner token (OWNER_TOKEN when it was deployed).");
		const { version, agents } = await this.check(url, token.trim(), server?.cert);
		this.close();
		await this.options.secrets.set(SECRET_CLOUD, token.trim());
		const config: CloudConfig = { url, connectedAt: new Date().toISOString(), ...(version ? { version } : {}), ...(accountId ? { accountId } : {}), kind: server ? "server" : "worker", ...(server?.cert ? { cert: server.cert } : {}) };
		writeFileAtomic(this.options.file, JSON.stringify(config, null, "\t"));
		// The old sockets are closed: what's open on them subscribes again through the new ones.
		this.forgetBox();
		for (const reset of [...this.resets]) reset();
		return { connected: true, url, reachable: true, ...(version ? { version } : {}), ...this.updateFor(config, version), connectedAt: config.connectedAt, managed: Boolean(accountId), ...this.describe(config), agents };
	}

	/** What Settings shows of which cloud this is. */
	private describe(config: CloudConfig): Pick<CloudStatus, "kind" | "fingerprint" | "machine"> {
		const m = config.machine;
		const machine: CloudStatus["machine"] = !m
			? undefined
			: m.provider === "ssh"
				? { provider: "ssh", name: `${m.user}@${m.host}`, system: m.system }
				: { provider: m.provider, name: m.name, location: m.location, serverType: m.serverType, ...(m.monthlyEur !== undefined ? { monthlyEur: m.monthlyEur } : {}) };
		return { kind: config.kind ?? "worker", ...(config.cert ? { fingerprint: fingerprintOf(config.cert) } : {}), ...(machine ? { machine } : {}), ...(config.private ? { private: { address: config.private.address } } : {}) };
	}

	private saveMachine(machine: RentedMachine | SshMachine): CloudConfig {
		const config = { ...this.config()!, machine };
		writeFileAtomic(this.options.file, JSON.stringify(config, null, "\t"));
		return config;
	}

	/**
	 * A server just started with this Mac's code: pair as soon as it answers. Not answering yet is expected while it
	 * boots or installs; a refused code or anything else isn't. Throws once `waitMs` has passed.
	 */
	private async pairWhenUp(url: string, code: string, waitMs: number, signal?: AbortSignal): Promise<CloudStatus> {
		const until = Date.now() + waitMs;
		for (;;) {
			signal?.throwIfAborted();
			try {
				return await this.pairing(url, code);
			} catch (error) {
				const waiting = error instanceof EngineError && error.code === "ENGINE_UNAVAILABLE";
				if (!waiting || Date.now() > until) throw error;
				await sleep(this.options.rent?.retryMs ?? 5_000, signal);
			}
		}
	}

	private hetzner(token: string): HetznerApi {
		return new HetznerApi(token, this.fetchImpl, this.options.rent?.api);
	}

	/** Rent one, step 2 (33 §4.1): the sizes and places this token can rent, with prices, and the recommended one. */
	async rentOptions(apiToken: string): Promise<Result<"cloud.rentOptions">> {
		if (!apiToken.trim()) throw new EngineError("INVALID", "Paste the API token you made in Hetzner.");
		return this.hetzner(apiToken.trim()).options().catch(rentError);
	}

	/**
	 * Rent one (33 §4.1): the machine, with a first boot that runs the image with a code this Mac made; then wait for it
	 * to answer and pair with that code. One that doesn't come up in time is deleted again, so nothing is billed for it.
	 */
	async rent(apiToken: string, choice: { serverType: string; location: string }, log?: (line: string) => void): Promise<CloudStatus> {
		const token = apiToken.trim();
		if (!token) throw new EngineError("INVALID", "Paste the API token you made in Hetzner.");
		const api = this.hetzner(token);
		const options = await api.options().catch(rentError);
		const size = options.options.find((o) => o.id === choice.serverType);
		if (!size || !size.locations.includes(choice.location)) throw new EngineError("INVALID", `${choice.serverType} can't be rented in ${choice.location}.`);
		const code = newPairingCode();
		const version = ENGINE_VERSION === "dev" ? "latest" : ENGINE_VERSION;
		const steps = [
			{ id: "create", label: "Making the server at Hetzner" },
			{ id: "install", label: "Installing Piopio" },
			{ id: "pair", label: "Pairing with this Mac" },
			{ id: "key", label: "Giving it your model key" },
		];
		return this.operations.run("rent", `Renting a server at Hetzner`, steps, async (run) => {
			run.step("create");
			// Kept before anything is billed: Remove needs it later, and a Keychain that refuses it stops here, not after.
			await this.options.secrets.set(SECRET_HETZNER, token);
			const rented = await api.create(choice, cloudInit({ image: SERVER_IMAGE, version, code })).catch(rentError);
			// Known from here on, so it can be taken away even if Piopio stops halfway.
			run.left({ provider: "hetzner", serverId: rented.serverId, name: rented.name });
			log?.(`Made ${rented.name} in ${rented.location} (${rented.ip}); it's installing itself.`);
			const url = `https://${rented.ip}${this.options.rent?.port ? `:${this.options.rent.port}` : ""}`;
			try {
				run.step("install", `${rented.name} installs itself: a few minutes.`);
				const status = await this.pairWhenUp(url, code, this.options.rent?.waitMs ?? 8 * 60_000, run.signal);
				run.step("pair");
				const config = this.saveMachine({ provider: "hetzner", serverId: rented.serverId, name: rented.name, location: rented.location, serverType: rented.serverType, ...(size.monthlyEur !== undefined ? { monthlyEur: size.monthlyEur } : {}) });
				log?.("Paired.");
				run.step("key");
				const problem = await this.handServerKeys();
				return { ...status, ...this.describe(config), ...(problem ? { error: problem } : {}) };
			} catch (error) {
				const cancelled = run.signal.aborted;
				const why = (error as Error).message;
				const code = error instanceof EngineError ? error.code : "INTERNAL";
				// Said only as far as Hetzner confirmed it: a delete it refused leaves a machine that is still billed.
				const deleted = await api.remove(rented.serverId).then(
					() => undefined,
					(e: unknown) => (e as Error).message,
				);
				const what = cancelled ? "Cancelled." : `${rented.name} didn't come up (${why}).`;
				if (deleted === undefined) {
					run.left(undefined);
					throw new EngineError(code, `${what} Piopio deleted ${rented.name} and Hetzner confirmed it, so its bill has stopped.${cancelled ? "" : " Try again, or another place."}`);
				}
				throw new EngineError(code, `${what} Piopio couldn't delete ${rented.name} (${deleted}). It's still billed until it's deleted: choose Remove in Settings › Cloud, or delete it in Hetzner's console (console.hetzner.cloud).`);
			}
		});
	}

	/**
	 * The one command that starts a server by hand (33 §4 path C), for the address this Mac will reach it at: this
	 * Piopio's image and version, the address in its certificate, nothing left to edit. The same `docker run` as Rent
	 * one's and SSH's. It answers on 443, or on the port typed with the address.
	 */
	serverCommand(address: string): string {
		const typed = address.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
		// "host:port" or "[IPv6]:port"; an IPv6 address on its own has colons too, and no port.
		const [, host = typed, given] = /^([^:[\]]+|\[[^\]]+\]):(\d+)$/.exec(typed) ?? [];
		const publish = given ? Number(given) : 443;
		if (!host) throw new EngineError("INVALID", "Type the server's address first, like 203.0.113.7 or piopio.example.com.");
		if (!/^[A-Za-z0-9.:[\]-]+$/.test(host) || host.startsWith("-")) throw new EngineError("INVALID", "That isn't an address: type an IP address or a name, like 203.0.113.7 or piopio.example.com.");
		if (publish < 1 || publish > 65535) throw new EngineError("INVALID", "That address's port isn't one: use a number from 1 to 65535.");
		const version = ENGINE_VERSION === "dev" ? "latest" : ENGINE_VERSION;
		return dockerRuns({ image: SERVER_IMAGE, version, host, publish }).map((run) => `docker ${run}`).join(" && ");
	}

	private get ssh(): SshRunner {
		return this.options.ssh ?? new SystemSsh();
	}

	/**
	 * Over SSH, step 1 (33 §4 path B): signs in with your SSH keys and looks at the machine. Says what installing will
	 * do (Docker on Linux, natively on a Mac), whether Docker must be installed first (the app asks), or why it can't.
	 */
	async sshCheck(address: string): Promise<Result<"cloud.sshCheck">> {
		const target = targetOf(address);
		const resolved = await this.ssh.resolve(target).catch(sshError);
		const found = await probe(this.ssh, target).catch(sshError);
		const who = `${resolved.user}@${resolved.hostname}`;
		const p = plan(found, who, this.options.serverBundle ?? localServerBundle());
		const system = found.system === "other" ? undefined : found.system;
		if (!p.ok) return { name: who, ...(system ? { system } : {}), arch: found.arch, ready: false, needsDocker: false, problem: p.problem, notes: [] };
		return { name: who, ...(system ? { system } : {}), arch: found.arch, ready: true, needsDocker: p.needsDocker, notes: p.notes };
	}

	/**
	 * Over SSH, step 2: installs the server with a code this Mac made, waits for it to answer on `port`, pairs, pins its
	 * certificate and gives it the model key. One that doesn't answer is removed again (its port may be closed).
	 */
	async sshInstall(address: string, options: { port?: number; installDocker?: boolean } = {}, log?: (line: string) => void): Promise<CloudStatus> {
		const target = targetOf(address);
		const steps = [
			{ id: "signin", label: "Signing in over SSH" },
			{ id: "install", label: "Installing Piopio" },
			{ id: "pair", label: "Pairing with this Mac" },
			{ id: "key", label: "Giving it your model key" },
		];
		return this.operations.run("ssh", `Installing on ${address.trim()}`, steps, async (run) => {
			run.step("signin");
			const resolved = await this.ssh.resolve(target).catch(sshError);
			const found = await probe(this.ssh, target).catch(sshError);
			const who = `${resolved.user}@${resolved.hostname}`;
			const bundle = this.options.serverBundle ?? localServerBundle();
			const p = plan(found, who, bundle);
			if (!p.ok) throw new EngineError("INVALID", p.problem);
			if (p.needsDocker && !options.installDocker) throw new EngineError("INVALID", `Docker isn't installed on ${who}. Let Piopio install it, or install it yourself and try again.`);
			const port = options.port ?? SSH_SERVER_PORT;
			const code = newPairingCode();
			const machine: SshMachine = { provider: "ssh", address: address.trim(), user: resolved.user, host: resolved.hostname, system: found.system as "linux" | "mac", port };
			run.step("install", `Installing on ${who}: a minute or two${options.installDocker ? ", Docker first" : ""}.`);
			run.left({ provider: "ssh", address: machine.address, system: machine.system, name: `Piopio on ${who}` });
			log?.(`Installing on ${who}…`);
			const url = serverUrl(machine);
			try {
				await this.installOver(target, machine, bundle, { code, installDocker: Boolean(options.installDocker) }, p.ok && p.shipsNode);
				run.step("pair", `Waiting for it to answer at ${url}.`);
				const status = await this.pairWhenUp(url, code, this.options.rent?.waitMs ?? 3 * 60_000, run.signal);
				const config = this.saveMachine(machine);
				log?.("Paired.");
				run.step("key");
				const problem = await this.handServerKeys();
				return { ...status, ...this.describe(config), ...(problem ? { error: problem } : {}) };
			} catch (error) {
				const cancelled = run.signal.aborted;
				const removed = await this.ssh.run(target, machine.system === "mac" ? MAC_REMOVE : LINUX_REMOVE, undefined, 120_000).then(
					(r) => (r.code === 0 ? undefined : scriptError(target, r, "Removing it").message),
					(e: unknown) => (e as Error).message,
				);
				if (removed === undefined) run.left(undefined);
				const why = !cancelled && error instanceof EngineError && error.code === "ENGINE_UNAVAILABLE" ? ` Is port ${port} open in its firewall, and can this Mac reach ${machine.host}?` : "";
				const what = cancelled ? "Cancelled." : `The server on ${who} didn't answer at ${url} (${(error as Error).message}).`;
				const after = removed === undefined ? " Piopio removed it again." : ` Piopio couldn't remove it (${removed}): choose Remove in Settings › Cloud to try again.`;
				throw new EngineError(error instanceof EngineError ? error.code : "INTERNAL", `${what}${after}${why}`);
			}
		});
	}

	/** The install script for the machine's system; a Mac gets this Piopio's bundle (and Node) on stdin. */
	private async installOver(target: SshTarget, machine: SshMachine, bundle: ServerBundle | undefined, o: { code?: string; installDocker: boolean }, shipsNode: boolean): Promise<void> {
		const version = ENGINE_VERSION === "dev" ? "latest" : ENGINE_VERSION;
		const host = machine.host.includes(":") && !machine.host.startsWith("[") ? `[${machine.host}]` : machine.host;
		let script: string;
		let stdin: import("node:stream").Readable | undefined;
		let tar: import("node:child_process").ChildProcess | undefined;
		try {
			if (machine.system === "linux") script = linuxInstall({ image: SERVER_IMAGE, version, host, port: machine.port, installDocker: o.installDocker, ...(o.code ? { code: o.code } : {}) });
			else {
				script = macInstall({ host, port: machine.port, ...(o.code ? { code: o.code } : {}) });
				if (!bundle) throw new EngineError("INVALID", "This copy of Piopio has no server bundle to install on a Mac (a release has one).");
				const node = shipsNode && bundle.node ? ["-C", dirname(bundle.node), "node"] : [];
				tar = spawn("tar", ["-czf", "-", "-C", bundle.dir, ...bundleFiles(bundle.dir), ...node], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, COPYFILE_DISABLE: "1" } });
				stdin = tar.stdout!;
			}
		} catch (error) {
			return sshError(error);
		}
		const r = await this.ssh.run(target, script, stdin, 15 * 60_000).catch(sshError);
		tar?.kill();
		if (r.code !== 0) sshError(scriptError(target, r, "Installing"));
	}

	/**
	 * Update (33 §18): your server gets this Mac's server bundle when it runs another version, installs it and restarts
	 * on it; this waits until it answers with the new version (one that fails to start, the server sets aside and goes
	 * back to the version before, and this says so).
	 */
	private async updateServer(config: CloudConfig, log?: (line: string) => void): Promise<void> {
		const bundle = this.options.serverBundle ?? localServerBundle();
		if (!bundle) {
			log?.("This copy of Piopio has no server bundle to send (a release has one), so your server stays on its version.");
			return;
		}
		const archive = await serverArchive(bundle.dir);
		const before = await this.serverHealth(config);
		if (before?.version === archive.version) {
			log?.("Your server already runs this version.");
			return;
		}
		log?.(`Sending your server Piopio ${archive.version} (${Math.round(archive.data.length / 1024 / 1024)} MB)…`);
		const res = await serverRequest(`${config.url}/v1/update`, { method: "POST", headers: { authorization: `Bearer ${await this.token()}`, "x-piopio-version": archive.version, "content-type": "application/gzip", "content-length": String(archive.data.length) }, body: new Uint8Array(archive.data), ...(config.cert ? { pem: config.cert } : {}), timeoutMs: 5 * 60_000 }).catch(unreachable);
		if (res.statusCode !== 202) throw new EngineError(res.statusCode === 404 ? "INVALID" : "ENGINE_UNAVAILABLE", res.statusCode === 404 ? "Your server is too old to update from here: install it again." : `Your server didn't take the update: ${await errorOf(res)}`);
		res.resume();
		this.close();
		log?.("Your server is restarting on it…");
		const now = (await this.serverBack(config, before?.startedAt)).version;
		if (now !== archive.version) throw new EngineError("ENGINE_UNAVAILABLE", `Your server couldn't start Piopio ${archive.version}, so it went back to ${now ?? "its version before"}.`);
		writeFileAtomic(this.options.file, JSON.stringify({ ...config, version: now }, null, "\t"));
	}

	/** What `/v1/health` says: the version the server runs and when it started; nothing when it doesn't answer. */
	private async serverHealth(config: CloudConfig): Promise<{ version?: string; startedAt?: string } | undefined> {
		const res = await this.transport(config.cert)
			.fetch(`${config.url}/v1/health`, { signal: AbortSignal.timeout(10_000) })
			.catch(() => undefined);
		if (!res?.ok) return undefined;
		return (await res.json().catch(() => ({}))) as { version?: string; startedAt?: string };
	}

	/** Waits for your server to answer again having restarted (started after `before`); what it runs then. */
	private async serverBack(config: CloudConfig, before?: string): Promise<{ version?: string }> {
		const until = Date.now() + (this.options.rent?.waitMs ?? 3 * 60_000);
		for (;;) {
			const health = await this.serverHealth(config);
			if (health && (!before || !health.startedAt || health.startedAt !== before)) return health;
			if (Date.now() > until) throw new EngineError("ENGINE_UNAVAILABLE", "Your server didn't come back after restarting. Look at it where it runs.");
			await new Promise((r) => setTimeout(r, this.options.rent?.retryMs ?? 2_000));
		}
	}

	/**
	 * Back up your server (33 §18): it pauses, streams its data here, and restarts. The file is encrypted here with
	 * `password` (sealed.ts), which never leaves this Mac; the server's identity and keys aren't in it.
	 */
	async backupServer(path: string, password: string, log?: (line: string) => void): Promise<{ path: string; bytes: number }> {
		log ??= (line) => this.options.log?.(`Cloud: ${line}`);
		const config = this.config();
		if (config?.kind !== "server") throw new EngineError("INVALID", "Only your own server is backed up from here.");
		const seal = await sealStream(password, new URL(config.url).host).catch((error: unknown) => {
			throw new EngineError("INVALID", (error as Error).message);
		});
		log?.("Your server pauses while its data is copied…");
		const before = (await this.serverHealth(config))?.startedAt;
		const res = await serverRequest(`${config.url}/v1/backup`, { method: "GET", headers: { authorization: `Bearer ${await this.token()}` }, ...(config.cert ? { pem: config.cert } : {}), timeoutMs: 5 * 60_000 }).catch(unreachable);
		if (res.statusCode !== 200) throw new EngineError("ENGINE_UNAVAILABLE", `Your server didn't back up: ${await errorOf(res)}`);
		this.close();
		const partial = `${path}.partial`;
		try {
			await pipeline(res, seal, createWriteStream(partial, { mode: 0o600 }));
			renameSync(partial, path);
		} catch (error) {
			rmSync(partial, { force: true });
			throw new EngineError("ENGINE_UNAVAILABLE", `The backup didn't finish (${(error as Error).message}).`);
		}
		log?.("Saved. Your server is starting again…");
		await this.serverBack(config, before);
		return { path, bytes: statSync(path).size };
	}

	/**
	 * Restore your server from a backup made here (33 §18): opened with its password here, checked by the server, then
	 * put in place while it pauses; what it had is kept aside on the server. It stays paired, with its keys.
	 */
	async restoreServer(path: string, password: string, log?: (line: string) => void): Promise<void> {
		log ??= (line) => this.options.log?.(`Cloud: ${line}`);
		const config = this.config();
		if (config?.kind !== "server") throw new EngineError("INVALID", "Only your own server is restored from here.");
		if (!existsSync(path)) throw new EngineError("INVALID", "That backup file isn't there.");
		// Opened once to the end first, so a wrong password or a damaged file is known before the server is touched.
		await pipeline(createReadStream(path), openStream(password), new Writable({ write: (_c, _e, done) => done() })).catch((error: unknown) => {
			throw new EngineError("INVALID", (error as Error).message);
		});
		log?.("Sending the backup to your server…");
		const before = (await this.serverHealth(config))?.startedAt;
		const res = await serverRequest(`${config.url}/v1/restore`, { method: "POST", headers: { authorization: `Bearer ${await this.token()}`, "content-type": "application/gzip" }, body: createReadStream(path).pipe(openStream(password)), ...(config.cert ? { pem: config.cert } : {}), timeoutMs: 5 * 60_000 }).catch(unreachable);
		if (res.statusCode !== 200) throw new EngineError(res.statusCode === 400 ? "INVALID" : "ENGINE_UNAVAILABLE", `Your server didn't restore it: ${await errorOf(res)}`);
		res.resume();
		this.close();
		log?.("Restored. Your server is starting again…");
		await this.serverBack(config, before);
		const problem = await this.handServerKeys();
		if (problem) log?.(problem);
	}

	/**
	 * Takes away what a setup that didn't finish left (33 §4): the machine it rented (deleted, said only once Hetzner
	 * confirmed it), or what it installed over SSH. Then the setup is forgotten.
	 */
	async removeLeft(): Promise<void> {
		const left = this.operations.left();
		if (!left) throw new EngineError("INVALID", "Nothing was left by the last setup.");
		if (left.provider === "hetzner") {
			const token = await this.options.secrets.get(SECRET_HETZNER, "Delete the server left by a setup");
			if (!token) throw new EngineError("AUTH", `Piopio can't read your Hetzner token from the Keychain. Delete ${left.name} in Hetzner's console (console.hetzner.cloud).`);
			await this.hetzner(token).remove(left.serverId).catch((error: unknown) => {
				throw new EngineError("ENGINE_UNAVAILABLE", `Hetzner didn't delete ${left.name} (${(error as Error).message}). It's still billed: try again, or delete it in Hetzner's console.`);
			});
		} else {
			const target = targetOf(left.address);
			const r = await this.ssh.run(target, left.system === "mac" ? MAC_REMOVE : LINUX_REMOVE, undefined, 120_000).catch(sshError);
			if (r.code !== 0) sshError(scriptError(target, r, "Removing the server"));
		}
		this.operations.dismiss(true);
	}

	/** Remove (33 §4.1 step 6): deletes the server Piopio rented, so its bill stops, then forgets it here. */
	async removeServer(): Promise<void> {
		const machine = this.config()?.machine;
		if (!machine) throw new EngineError("INVALID", "Piopio didn't make this server, so it can't remove it. Stop it where it runs, then Disconnect.");
		if (machine.provider === "ssh") {
			const target = parseAddress(machine.address);
			const r = await this.ssh.run(target, machine.system === "mac" ? MAC_REMOVE : LINUX_REMOVE, undefined, 120_000).catch(sshError);
			if (r.code !== 0) sshError(scriptError(target, r, "Removing the server"));
			await this.disconnect();
			return;
		}
		const token = await this.options.secrets.get(SECRET_HETZNER, "Delete your server");
		if (!token) throw new EngineError("AUTH", "Piopio can't read your Hetzner token from the Keychain. Delete the server in Hetzner's console, then Disconnect.");
		await this.hetzner(token).remove(machine.serverId).catch(rentError);
		await this.disconnect();
		await this.options.secrets.delete(SECRET_HETZNER);
	}

	/**
	 * Pairs with a Piopio Server (docs/spec/33 §4.2): the code it printed buys this Mac its owner token, once. A
	 * certificate no public authority signed is pinned now (it's the one the server printed the fingerprint of). Then the
	 * server gets this Mac's model key, as a Worker does at setup.
	 */
	async pair(rawUrl: string, code: string): Promise<CloudStatus> {
		const status = await this.pairing(rawUrl, code);
		const problem = await this.handServerKeys();
		return { ...status, ...(problem ? { error: problem } : {}) };
	}

	/** Pairing itself: the code buys the owner token, the certificate is pinned, the cloud connected. No model key yet. */
	private async pairing(rawUrl: string, code: string): Promise<CloudStatus> {
		const url = cloudOrigin(rawUrl);
		if (!code.trim()) throw new EngineError("INVALID", "Type the pairing code the server printed.");
		let cert: string | undefined;
		if (url.startsWith("https:")) {
			try {
				const presented = await presentedCertificate(url);
				if (!presented.authorized) cert = presented.pem;
			} catch (error) {
				throw new EngineError("ENGINE_UNAVAILABLE", `${url} didn't answer (${(error as Error).message}). Is the server running, and its port open?`);
			}
		}
		const fetchImpl = this.transport(cert).fetch;
		let res: Response;
		try {
			res = await fetchImpl(`${url}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: code.trim() }), signal: AbortSignal.timeout(15_000) });
		} catch (error) {
			throw new EngineError("ENGINE_UNAVAILABLE", `${url} didn't answer (${(error as Error).message}).`);
		}
		const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
		if (res.status === 404) throw new EngineError("INVALID", `${url} isn't a Piopio Server (no pairing there).`);
		if (!res.ok || !body.token) throw new EngineError(res.status === 401 ? "AUTH" : "ENGINE_UNAVAILABLE", body.error ?? `${url}/v1/pair answered ${res.status}.`);
		return this.connect(url, body.token, undefined, { ...(cert ? { cert } : {}) });
	}

	/**
	 * Private only (docs/spec/33 §5). On: the server joins your tailnet, this Mac checks it reaches it at that address
	 * (nothing changes if it can't), the server closes its public door, and this Mac uses the tailnet address from then
	 * on; a rented machine's firewall then opens nothing. Off: the reverse.
	 */
	async setPrivate(on: boolean, authKey?: string): Promise<CloudStatus> {
		const config = this.config();
		if (config?.kind !== "server") throw new EngineError("INVALID", "Private only is for your own server.");
		if (on === Boolean(config.private)) return this.status();
		if (on) {
			const { address } = await this.serverCall<{ address?: string }>("server.private", { step: "join", ...(authKey?.trim() ? { authKey: authKey.trim() } : {}) });
			if (!address) throw new EngineError("INTERNAL", "Your server joined your tailnet but didn't say its address.");
			const port = new URL(config.url).port;
			const url = `https://${address}${port ? `:${port}` : ""}`;
			try {
				await this.check(url, await this.token(), config.cert);
			} catch (error) {
				throw new EngineError("ENGINE_UNAVAILABLE", `Your server is on your tailnet at ${address}, but this Mac can't reach it there (${(error as Error).message}). Is Tailscale on and signed in here, on the same tailnet? Nothing changed: it's still public.`);
			}
			await this.serverCall("server.private", { step: "close" });
			this.switchTo({ ...config, url, private: { address, publicUrl: config.url } });
		} else {
			await this.serverCall("server.private", { step: "open" });
			const { private: was, ...rest } = config;
			this.switchTo({ ...rest, url: was!.publicUrl });
		}
		const machine = config.machine;
		if (machine?.provider === "hetzner") {
			const token = await this.options.secrets.get(SECRET_HETZNER, "Close your server's firewall");
			if (token) await this.hetzner(token).setPrivate(machine.serverId, on).catch((error: unknown) => this.options.log?.(`Cloud: Hetzner's firewall wasn't changed (${(error as Error).message})`));
		}
		return this.status();
	}

	/** The same cloud at another address: saved, and the sockets reopened there. */
	private switchTo(config: CloudConfig): void {
		writeFileAtomic(this.options.file, JSON.stringify(config, null, "\t"));
		this.close();
		for (const reset of [...this.resets]) reset();
	}

	/** Your Cloudflare Worker's connected apps (docs/spec/30 §4.1, K4), by its HTTP routes with the owner's token. */
	private async apps(method: "GET" | "POST" | "DELETE", path = "", body?: unknown): Promise<Response> {
		const config = this.config();
		if (!config) throw new EngineError("INVALID", "No cloud is connected. Connect one in Settings › Cloud.");
		if (config.kind === "server") throw new EngineError("INVALID", "Your own server keeps its apps as its own accounts.");
		const res = await this.transport().fetch(`${config.url}/v1/connectors${path}`, {
			method,
			headers: { authorization: `Bearer ${await this.token()}`, ...(body ? { "content-type": "application/json" } : {}) },
			...(body ? { body: JSON.stringify(body) } : {}),
			signal: AbortSignal.timeout(30_000),
		}).catch((error: unknown) => {
			throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud didn't answer (${(error as Error).message}).`);
		});
		if (res.status === 404 && !path) throw new EngineError("ENGINE_UNAVAILABLE", "Your cloud is older than this Piopio: click Update in Settings › Cloud.");
		if (res.status === 401) throw new EngineError("AUTH", "Your cloud refused the owner token.");
		return res;
	}

	/**
	 * Outside agents on your Cloudflare Worker (docs/spec/41 MS3): its switch and grants, by its owner routes
	 * (`/v1/outside/…`).
	 */
	async workerOutside<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
		const config = this.config();
		if (!config) throw new EngineError("INVALID", "No cloud is connected. Connect one in Settings › Cloud.");
		if (config.kind === "server") throw new EngineError("INVALID", "Your server's outside agents are its own methods, not the Worker's routes.");
		const url = config.url.replace(/\/+$/, "");
		const res = await this.transport()
			.fetch(`${url}/v1/outside${path}`, {
				method,
				headers: { authorization: `Bearer ${await this.token()}`, ...(body ? { "content-type": "application/json" } : {}) },
				...(body ? { body: JSON.stringify(body) } : {}),
				signal: AbortSignal.timeout(30_000),
			})
			.catch((error: unknown) => {
				throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud didn't answer (${(error as Error).message}).`);
			});
		if (res.status === 401) throw new EngineError("AUTH", "Your cloud refused the owner token.");
		const answer = (await res.json().catch(() => undefined)) as { error?: string } | undefined;
		// A Worker deployed before outside agents knows none of these routes.
		if (res.status === 404 && !answer) throw new EngineError("ENGINE_UNAVAILABLE", "Your cloud is older than this Piopio: click Update in Settings › Cloud.");
		if (res.status === 404) throw new EngineError("NOT_FOUND", answer?.error ?? "Not found.");
		if (!res.ok || !answer) throw new EngineError(res.status === 400 ? "INVALID" : "ENGINE_UNAVAILABLE", answer?.error ?? `Your cloud answered ${res.status}.`);
		return answer as T;
	}

	/** Where a phone reaches your cloud (docs/spec/57 §5.1), with the certificate's fingerprint when this Mac pins it. */
	phoneAddress(): { url: string; fingerprint?: string; unreadable?: boolean } | undefined {
		const c = this.config();
		return c && { url: c.url.replace(/\/+$/, ""), ...(c.cert ? { fingerprint: fingerprintOf(c.cert), unreadable: !iPhoneReads(c.cert) } : {}) };
	}

	/** Your cloud's `/v1/phones…` routes (57 PP2), on the Worker and on a server alike. */
	async phones<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
		const at = this.phoneAddress();
		if (!at) throw new EngineError("INVALID", "No cloud is connected. Connect one in Settings › Cloud.");
		const res = await this.transport()
			.fetch(`${at.url}/v1/phones${path}`, {
				method,
				headers: { authorization: `Bearer ${await this.token()}`, ...(body ? { "content-type": "application/json" } : {}) },
				...(body ? { body: JSON.stringify(body) } : {}),
				signal: AbortSignal.timeout(15_000),
			})
			.catch((error: unknown) => {
				throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud didn't answer (${(error as Error).message}).`);
			});
		if (res.status === 401) throw new EngineError("AUTH", "Your cloud refused the owner token.");
		if (res.status === 404) throw new EngineError("ENGINE_UNAVAILABLE", "Your cloud is older than this Piopio: click Update in Settings › Cloud, then add the phone.");
		if (!res.ok) throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud answered ${res.status}.`);
		return (await res.json()) as T;
	}

	async cloudApps(): Promise<Result<"connectors.cloudApps">> {
		// Your own server keeps them as its engine's own accounts (56 FA-1).
		if (this.config()?.kind === "server") {
			const { connectors } = await this.serverCall<Result<"connectors.list">>("connectors.list", {});
			return { apps: connectors.flatMap((c) => c.accounts.map((a) => ({ id: a.id, connector: c.id, name: c.name, account: a.label, tools: c.capabilities.reduce((n, g) => n + g.tools.length, 0) }))) };
		}
		const res = await this.apps("GET");
		if (!res.ok) throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud answered ${res.status}.`);
		return (await res.json()) as Result<"connectors.cloudApps">;
	}

	/** An app signed in for the cloud: its record and OAuth state go to the Worker, nothing stays here. */
	async addCloudApp(app: unknown, state: unknown): Promise<void> {
		if (this.config()?.kind === "server") return void (await this.serverCall("connectors.adopt", { connector: (app as { connector: string }).connector, state }));
		const res = await this.apps("POST", "", { app, state });
		if (!res.ok) throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud didn't take it (${res.status}: ${(await res.text()).slice(0, 200)}).`);
	}

	async removeCloudApp(id: string): Promise<void> {
		if (this.config()?.kind === "server") return void (await this.serverCall("connectors.disconnect", { accountId: id }));
		const res = await this.apps("DELETE", `/${encodeURIComponent(id)}`);
		if (!res.ok && res.status !== 404) throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud answered ${res.status}.`);
	}

	/** A server's own method, or one for a chat there (docs/spec/33 PS3), on the server's socket. */
	async serverCall<T = unknown>(method: string, params: unknown): Promise<T> {
		// In a Worker, "your server" is its build machine (K7): its server bundle and model key first.
		if (this.config()?.kind !== "server") await this.ensureBox();
		return this.agent(this.serverSocket()).call<T>(method, params);
	}

	/** What your server, or a Worker's build machine, said it has (`engine.hello`). */
	async serverHello(): Promise<Result<"engine.hello">> {
		if (this.config()?.kind !== "server") await this.ensureBox();
		return this.agent(this.serverSocket()).hello();
	}

	/** Where a server's own methods go: your server, or a Worker's build machine. */
	private serverSocket(): string {
		return this.config()?.kind === "server" ? SERVER_SOCKET : BOX_SOCKET;
	}

	private boxReady?: Promise<void>;

	/**
	 * The Worker's build machine ready for this Mac (K7): it has this Piopio's server bundle (uploaded when its version
	 * differs; it installs it in its container) and this Mac's model key. Once per connection.
	 */
	ensureBox(): Promise<void> {
		this.boxReady ??= this.prepareBox().catch((error: unknown) => {
			this.boxReady = undefined;
			throw error;
		});
		return this.boxReady;
	}

	private async prepareBox(): Promise<void> {
		const config = this.config();
		if (!config) throw new EngineError("INVALID", "No cloud is connected. Connect one in Settings › Cloud.");
		const auth = { authorization: `Bearer ${await this.token()}` };
		const fetchImpl = this.transport().fetch;
		const res = await fetchImpl(`${config.url}/v1/box`, { headers: auth, signal: AbortSignal.timeout(30_000) }).catch((error: unknown) => {
			throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud didn't answer (${(error as Error).message}).`);
		});
		if (res.status === 404) throw new EngineError("INVALID", "Your cloud has no build machine yet: click Update in Settings › Cloud. It needs Cloudflare's Workers Paid plan.");
		if (res.status === 501) throw new EngineError("INVALID", ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Your cloud has no build machine: containers aren't set up for it.");
		if (!res.ok) throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud's build machine answered ${res.status}.`);
		const { version } = (await res.json()) as { version: string | null };
		const local = this.options.serverBundle ?? localServerBundle();
		if (!local) throw new EngineError("INVALID", "This copy of Piopio has no server bundle to send your build machine (a release has one).");
		const bundle = await serverArchive(local.dir);
		if (version !== bundle.version) {
			this.options.log?.(`Cloud: sending the build machine Piopio's server (${Math.round(bundle.data.length / 1024)} KB)`);
			const up = await fetchImpl(`${config.url}/v1/box/bundle`, { method: "POST", headers: { ...auth, "x-piopio-version": bundle.version, "content-type": "application/gzip" }, body: new Uint8Array(bundle.data), signal: AbortSignal.timeout(120_000) });
			if (!up.ok) throw new EngineError("ENGINE_UNAVAILABLE", `Your cloud didn't take the server bundle (${up.status}).`);
		}
		// Started and answering (a first start installs Piopio and git in its container) before the socket opens.
		this.options.log?.("Cloud: starting the build machine");
		const started = await fetchImpl(`${config.url}/v1/box/start`, { method: "POST", headers: auth, signal: AbortSignal.timeout(10 * 60_000) }).catch((error: unknown) => {
			throw new EngineError("ENGINE_UNAVAILABLE", `Your build machine didn't start (${(error as Error).message}).`);
		});
		if (!started.ok) throw new EngineError("ENGINE_UNAVAILABLE", (await started.text()).slice(0, 300) || `Your build machine didn't start (${started.status}).`);
		this.options.secrets.forget(SECRET_OPENROUTER);
		const key = await this.options.secrets.get(SECRET_OPENROUTER, "Give your build machine a model");
		if (key) await this.agent(BOX_SOCKET).call("server.secrets", { secrets: [{ name: SECRET_OPENROUTER, value: key }] });
	}

	/**
	 * Listens to the server's notifications on its socket, which then stays open and comes back after drops; `onUp`
	 * runs each time it's (re)connected, to catch up. Follows a new connection or setup.
	 */
	watchServer(listener: (method: string, params: unknown) => void, onUp: () => void): () => void {
		let stopSocket = () => {};
		const attach = () => {
			const socket = this.agent(this.serverSocket());
			socket.notifications.add(listener);
			const stopReconnect = socket.onReconnect(onUp);
			stopSocket = () => (socket.notifications.delete(listener), stopReconnect());
			// Not there yet (this Mac started offline, or before the app gave its keys): it goes on trying, as after a drop.
			void socket.hello().then(onUp, () => socket.scheduleReconnect());
		};
		attach();
		const stopReset = this.onReset(() => (stopSocket(), attach()));
		return () => (stopSocket(), stopReset());
	}

	/**
	 * A server's agents use the Mac's model keys: given at pairing, on Update and after a restore, so they never drift
	 * from the Mac's. One it couldn't give is kept in the config and shown with the status until Update gives it, since
	 * a server without a model looks connected but runs nothing. Returns that problem, or nothing when it's given.
	 */
	private async handServerKeys(): Promise<string | undefined> {
		let problem: string | undefined;
		try {
			this.options.secrets.forget(SECRET_OPENROUTER);
			const key = await this.options.secrets.get(SECRET_OPENROUTER, "Give your server a model");
			if (key) await this.agent(SERVER_SOCKET).call("server.secrets", { secrets: [{ name: SECRET_OPENROUTER, value: key }] });
			else problem = "Your server has no model yet: its agents use OpenRouter. Add your OpenRouter key in Settings › Models, then choose Update here.";
		} catch (error) {
			problem = `Your server didn't get this Mac's model key (${(error as Error).message}), so its agents can't run yet. Choose Update here to give it again.`;
		}
		const config = this.config();
		if (config && config.modelKey !== problem) {
			const { modelKey: _, ...rest } = config;
			writeFileAtomic(this.options.file, JSON.stringify(problem ? { ...rest, modelKey: problem } : rest, null, "\t"));
		}
		if (problem) this.options.log?.(`Cloud: ${problem}`);
		return problem;
	}

	/**
	 * Connect with a Cloudflare API token (docs/spec/30 §3.3): Piopio uploads its Worker to your account, makes the
	 * owner token itself (kept in the Keychain, never shown) and gives the Worker your OpenRouter key, so cloud agents
	 * have a model. With several accounts and none picked, it returns them to choose from. Running it again on the same
	 * account updates the Worker in place: its agents, their memory and conversations stay.
	 */
	async setup(apiToken: string | undefined, accountId?: string, log?: (line: string) => void): Promise<{ status?: CloudStatus; accounts?: { id: string; name: string }[] }> {
		// A pasted API token, or the sign-in in the browser that came before (`signIn`).
		const pasted = apiToken?.trim();
		const token = pasted || (await this.signedIn("Set up your cloud"));
		if (!token) throw new EngineError("INVALID", this.signInOffered() ? "Sign in to Cloudflare, or paste an API token you made there." : "Paste the API token you made in Cloudflare.");
		const accounts = await this.accounts(token);
		if (!accountId) {
			if (accounts.length === 0) throw new EngineError("INVALID", "That token can't see any Cloudflare account. Make it from the “Edit Cloudflare Workers” template, with your account included.");
			if (accounts.length > 1) return { accounts };
			accountId = accounts[0]!.id;
		} else if (accounts.length && !accounts.some((a) => a.id === accountId)) throw new EngineError("INVALID", "That token can't reach this account.");
		// Signing in again renews this cloud. Another account would be another cloud, and what's in this one left behind.
		const now = this.config();
		if (now?.accountId && now.accountId !== accountId) throw new EngineError("CONFLICT", "That's another Cloudflare account, not the one your cloud is in. Sign in to that one, or Disconnect first to set up a cloud here.");
		const key = await this.modelKey();
		const chosen = accountId;
		const steps = [
			{ id: "send", label: "Sending Piopio" },
			{ id: "start", label: "Starting it" },
			{ id: "connect", label: "Connecting to this Mac" },
		];
		return this.operations.run("setup", "Setting up your cloud", steps, async (run) => {
			run.step("send");
			const owner = hex(32);
			const url = await this.deployWorker(token, chosen, { OWNER_TOKEN: owner, OPENROUTER_API_KEY: key }, log, (phase) => run.step(phase === "health" ? "start" : "send")).catch((error: unknown) => {
				if (!run.signal.aborted) throw error;
				throw new EngineError("INVALID", "Cancelled. What was already sent stays in your Cloudflare account, costing nothing on its own; setting up again on that account reuses it.");
			});
			run.step("connect");
			await this.settled(url, owner, run.signal);
			// Kept for Update: the token pasted, or the sign-in (one or the other, the one used last).
			if (pasted) {
				await this.options.secrets.set(SECRET_CLOUDFLARE, pasted);
				await this.options.secrets.delete(SECRET_CLOUDFLARE_OAUTH);
			} else await this.options.secrets.delete(SECRET_CLOUDFLARE);
			return { status: await this.connect(url, owner, chosen) };
		});
	}

	/**
	 * Waits until the Worker takes the owner token just set. Cloudflare spreads a new secret over its machines for some
	 * seconds, and meanwhile some still answer with the old one: a yes can be followed by a no (seen on a real account,
	 * 2026-12-22), so it's several in a row.
	 */
	private async settled(url: string, owner: string, signal?: AbortSignal): Promise<void> {
		for (let attempt = 0, good = 0; attempt < 30; attempt++) {
			if (attempt) await new Promise((r) => setTimeout(r, this.options.healthRetryMs ?? 2_000));
			if (signal?.aborted) throw new EngineError("INVALID", "Cancelled. What was already sent stays in your Cloudflare account, costing nothing on its own; setting up again on that account reuses it.");
			try {
				await this.check(url, owner);
				if (++good === 3) return;
			} catch (error) {
				if (!(error instanceof EngineError) || error.code !== "AUTH") throw error;
				good = 0;
			}
		}
		throw new EngineError("ENGINE_UNAVAILABLE", "Piopio is in your Cloudflare account, but Cloudflare hasn't started using its new key yet. Wait a minute and try again.");
	}

	/**
	 * The Worker again, from this version of Piopio, with your current OpenRouter key (after a Piopio update, or when
	 * the key changed or expired). Only for a cloud Piopio deployed itself. When the Keychain lost the owner token (the
	 * Worker only keeps a write-only copy), a new one replaces it; agents in the cloud stay where they are.
	 */
	async update(log?: (line: string) => void): Promise<CloudStatus> {
		const config = this.config();
		if (!config) throw new EngineError("INVALID", "No cloud is connected.");
		// A server, however it was set up: this Piopio's server bundle when it runs another version (33 §18); then its
		// model key again.
		if (config.kind === "server") {
			await this.updateServer(config, log);
			log?.((await this.handServerKeys()) ?? "Gave the server this Mac's model key.");
			return this.status();
		}
		const token = (await this.options.secrets.get(SECRET_CLOUDFLARE, "Update your cloud")) ?? (await this.signedIn("Update your cloud"));
		if (!config.accountId || !token) throw new EngineError("INVALID", "This cloud was connected by its address and owner token, so Piopio can't update it. Set it up again with Cloudflare (same account: its agents stay).");
		this.options.secrets.forget(SECRET_CLOUD);
		const owner = (await this.options.secrets.get(SECRET_CLOUD, "Your cloud's owner token")) ? undefined : hex(32);
		await this.deployWorker(token, config.accountId, { OPENROUTER_API_KEY: await this.modelKey(), ...(owner ? { OWNER_TOKEN: owner } : {}) }, log);
		if (owner) {
			await this.settled(config.url, owner);
			return this.connect(config.url, owner, config.accountId);
		}
		this.close();
		return this.status();
	}

	/** Whether Piopio can sign in to Cloudflare in the browser (its client is registered, or one is set). */
	signInOffered(): boolean {
		return cloudflareClient(this.options.cloudflareOAuth) !== undefined;
	}

	private signInAbort: AbortController | undefined;

	/**
	 * Sign in to Cloudflare in the browser (docs/spec/30 §3.3): you choose the account there and allow Piopio; its
	 * tokens go to the Keychain, and the accounts it can reach come back, for `setup` to deploy to.
	 */
	async signIn(): Promise<{ accounts: { id: string; name: string }[] }> {
		const client = cloudflareClient(this.options.cloudflareOAuth);
		if (!client) throw new EngineError("INVALID", "Signing in to Cloudflare isn't available in this copy of Piopio yet: paste an API token instead.");
		this.signInAbort?.abort(new EngineError("INVALID", "Cancelled."));
		const abort = new AbortController();
		this.signInAbort = abort;
		try {
			const tokens = await signInCloudflare(client, { signal: abort.signal, emit: (event) => this.options.onSignIn?.(event), fetchImpl: this.fetchImpl });
			await this.options.secrets.set(SECRET_CLOUDFLARE_OAUTH, JSON.stringify(tokens));
			const accounts = await this.accounts(tokens.access);
			if (!accounts.length) throw new EngineError("INVALID", "Cloudflare didn't give Piopio any account. Sign in again and choose your account on the page that asks.");
			return { accounts };
		} finally {
			if (this.signInAbort === abort) this.signInAbort = undefined;
		}
	}

	cancelSignIn(): void {
		this.signInAbort?.abort(new EngineError("INVALID", "Cancelled."));
	}

	private async oauthTokens(reason: string): Promise<CloudflareTokens | undefined> {
		const raw = await this.options.secrets.get(SECRET_CLOUDFLARE_OAUTH, reason);
		if (!raw) return undefined;
		try {
			return JSON.parse(raw) as CloudflareTokens;
		} catch {
			return undefined;
		}
	}

	/** The access token of the sign-in, renewed when it's about to expire (and kept); none without a sign-in. */
	private async signedIn(reason: string): Promise<string | undefined> {
		this.options.secrets.forget(SECRET_CLOUDFLARE_OAUTH);
		const tokens = await this.oauthTokens(reason);
		if (!tokens) return undefined;
		if (fresh(tokens)) return tokens.access;
		const client = cloudflareClient(this.options.cloudflareOAuth);
		if (!client) throw new EngineError("AUTH", "Your Cloudflare sign-in expired, and this copy of Piopio can't renew it. Paste an API token instead.");
		const next = await refreshCloudflare(client, tokens, this.fetchImpl);
		await this.options.secrets.set(SECRET_CLOUDFLARE_OAUTH, JSON.stringify(next));
		return next.access;
	}

	/** Cloud agents use OpenRouter (the Worker can't use a subscription on this Mac): the key the Mac has. */
	private async modelKey(): Promise<string> {
		// From the Keychain now, not a copy from earlier: an update is often for a key that changed.
		this.options.secrets.forget(SECRET_OPENROUTER);
		const key = await this.options.secrets.get(SECRET_OPENROUTER, "Give your cloud a model");
		if (!key) throw new EngineError("INVALID", "Cloud agents use OpenRouter. Add your OpenRouter key in Settings › Models first.");
		return key;
	}

	private async accounts(token: string): Promise<{ id: string; name: string }[]> {
		let res: Response;
		try {
			res = await this.fetchImpl(`${CLOUDFLARE_API}/accounts?per_page=50`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
		} catch (error) {
			throw new EngineError("ENGINE_UNAVAILABLE", `Cloudflare didn't answer (${(error as Error).message}).`);
		}
		const json = (await res.json().catch(() => ({}))) as { success?: boolean; result?: { id: string; name: string }[]; errors?: { message: string }[] };
		if (res.status === 401 || res.status === 403) throw new EngineError("AUTH", "Cloudflare refused that token. Make a new one from the “Edit Cloudflare Workers” template and paste it.");
		if (!res.ok || json.success === false) throw new EngineError("ENGINE_UNAVAILABLE", `Cloudflare: ${json.errors?.map((e) => e.message).join("; ") || res.statusText}`);
		return (json.result ?? []).map((a) => ({ id: a.id, name: a.name }));
	}

	private async deployWorker(token: string, accountId: string, secrets: { OWNER_TOKEN?: string; OPENROUTER_API_KEY?: string }, log?: (line: string) => void, phase?: (phase: DeployPhase) => void): Promise<string> {
		const { dir, config } = findWorker(this.options.workerDir);
		try {
			return await deploy({
				api: new CloudflareApi(token, accountId, this.fetchImpl),
				config,
				bundle: readBundle(dir),
				secrets,
				vars: { PIOPIO_VERSION: ENGINE_VERSION },
				fetchImpl: this.fetchImpl,
				subdomain: () => `piopio-${hex(3)}`,
				...(this.options.healthRetryMs !== undefined ? { retryMs: this.options.healthRetryMs } : {}),
				...(phase ? { phase } : {}),
				log: (line) => {
					this.options.log?.(`Cloud: ${line}`);
					log?.(line);
				},
			});
		} catch (error) {
			const message = (error as Error).message;
			if (error instanceof EngineError) throw error;
			if (/\((401|403)\)/.test(message)) throw new EngineError("AUTH", `Cloudflare refused part of the deploy: ${message}. The token needs the “Edit Cloudflare Workers” template's permissions.`);
			throw new EngineError("ENGINE_UNAVAILABLE", message);
		}
	}

	/** A Worker Piopio deployed from another version than this one: Update would change it. */
	private updateFor(config: CloudConfig, version: string | undefined): { updateAvailable?: boolean } {
		if (config.kind === "server" || !config.accountId || !version) return {};
		return { updateAvailable: version !== ENGINE_VERSION };
	}

	async status(): Promise<CloudStatus> {
		const config = this.config();
		if (!config) return { connected: false, agents: [] };
		const bridge = this.bridgeState?.();
		const base = { connected: true, url: config.url, connectedAt: config.connectedAt, managed: Boolean(config.accountId), ...this.describe(config), ...(bridge ? { bridge } : {}) };
		try {
			const { version, agents } = await this.check(config.url, await this.token());
			return { ...base, reachable: true, ...(version ? { version } : {}), ...this.updateFor(config, version), ...(config.modelKey ? { error: config.modelKey } : {}), ...(await this.factoriesThere(config)), agents };
		} catch (error) {
			return { ...base, reachable: false, error: (error as Error).message, agents: [] };
		}
	}

	/** Whether factories can run on your server, as it said when this Mac connected; nothing when it doesn't say in time. */
	private async factoriesThere(config: CloudConfig): Promise<Pick<CloudStatus, "factories">> {
		if (config.kind !== "server") return {};
		let timer: ReturnType<typeof setTimeout> | undefined;
		const hello = await Promise.race([this.serverHello(), new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), 5_000)))]).catch(() => undefined);
		clearTimeout(timer);
		if (!hello) return {};
		const said = hello.capabilities.factories;
		return { factories: said ? { state: said.ready ? "ready" : "no", ...(said.why ? { why: said.why } : {}) } : { state: "update" } };
	}

	async disconnect(): Promise<void> {
		this.close();
		rmSync(this.options.file, { force: true });
		await this.options.secrets.delete(SECRET_CLOUD);
		await this.options.secrets.delete(SECRET_CLOUDFLARE);
		// A sign-in ends at Cloudflare too, as far as it answers.
		const signedIn = await this.oauthTokens("Disconnect your cloud");
		const client = cloudflareClient(this.options.cloudflareOAuth);
		if (signedIn && client) await revokeCloudflare(client, signedIn, this.fetchImpl);
		await this.options.secrets.delete(SECRET_CLOUDFLARE_OAUTH);
		// What follows the cloud (the Mac Bridge) sees it gone.
		for (const listener of [...this.disconnects]) {
			try {
				listener();
			} catch {
				// One listener's trouble doesn't stop the others.
			}
		}
	}

	private readonly disconnects = new Set<() => void>();

	/** Runs after the cloud was disconnected. */
	onDisconnect(listener: () => void): () => void {
		this.disconnects.add(listener);
		return () => this.disconnects.delete(listener);
	}

	/** The Mac Bridge's state, for Settings (set by the engine's MacBridge). */
	bridgeState?: () => "connected" | "connecting" | "off";

	/** Where the Mac Bridge goes (K5, 33 §3): your cloud's address and owner token (a Worker or your server); none without one. */
	async bridgeTarget(): Promise<{ url: string; token: string } | undefined> {
		const config = this.config();
		if (!config) return undefined;
		return { url: config.url, token: await this.token() };
	}

	/** Settles again after a new connection (the build machine is asked again). */
	private forgetBox(): void {
		this.boxReady = undefined;
	}

	/** A WebSocket to your cloud, as the agents' sockets open (pinned for a server, plain for a Worker). */
	openSocket(url: string, token: string): WebSocket {
		return this.transport().webSocket(url, token);
	}

	/** The socket to one cloud agent's object, opened on first use. */
	/**
	 * The socket a conversation away from this Mac answers on (Live View, 33 §19): an agent's own, else your server's
	 * (a chat or Build session there).
	 */
	socketFor(ref: ContainerRef): AgentSocket {
		return ref.kind === "agent" ? this.agent(ref.id) : this.agent(this.serverSocket());
	}

	agent(id: string): AgentSocket {
		const config = this.config();
		if (!config) throw new EngineError("ENGINE_UNAVAILABLE", "No cloud is connected. Connect one in Settings › Cloud.");
		let socket = this.sockets.get(id);
		if (!socket) {
			const url = `${config.url.replace(/^http/, "ws")}/v1/ws?agent=${encodeURIComponent(id)}`;
			socket = new AgentSocket(url, () => this.token(), this.transport(config.cert).webSocket, this.options.log);
			this.sockets.set(id, socket);
		}
		return socket;
	}

	/** Runs after a new connection or setup replaced the sockets (open conversations subscribe again). */
	onReset(listener: () => void): () => void {
		this.resets.add(listener);
		return () => this.resets.delete(listener);
	}

	/** Calls a method on one cloud agent's object. */
	call<M extends MethodName>(agentId: string, method: M, params: Params<M>): Promise<Result<M>> {
		return this.agent(agentId).call(method, params);
	}

	/** Closes one agent's socket (it moved back to the Mac). */
	drop(id: string): void {
		this.sockets.get(id)?.close();
		this.sockets.delete(id);
	}

	close(): void {
		for (const socket of this.sockets.values()) socket.close();
		this.sockets.clear();
	}

	/** After the Mac slept: every agent's socket starts again (watched ones subscribe again on their own). */
	woke(): void {
		for (const socket of this.sockets.values()) socket.woke();
	}
}

/**
 * One agent's socket: JSON-RPC calls, `session.events` routed to their subscriptions, and after a drop a new socket
 * on the next call (or on its own while something is subscribed), followed by `onReconnect` for the views.
 */
export class AgentSocket {
	private socket?: Socket;
	private opening?: Promise<Socket>;
	private nextId = 1;
	/** Calls waiting for their answer, with the socket they went out on (one that closes ends its own). */
	private readonly waiters = new Map<number, { ws: Socket; resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
	readonly subscriptions = new Map<string, (n: Notification) => void>();
	/** Other notifications the far engine sends (its `catalog.changed`, for chats on a server). */
	readonly notifications = new Set<(method: string, params: unknown) => void>();
	private readonly reconnectors = new Set<() => void>();
	private closed = false;
	private attempt = 0;
	private helloResult?: Result<"engine.hello">;
	private retry?: NodeJS.Timeout;

	constructor(
		private readonly url: string,
		private readonly token: () => Promise<string>,
		private readonly make: (url: string, token: string) => Socket,
		private readonly log?: (line: string) => void,
	) {}

	/** Runs after the socket came back from a drop (subscriptions on the old one are gone). */
	onReconnect(listener: () => void): () => void {
		this.reconnectors.add(listener);
		return () => this.reconnectors.delete(listener);
	}

	private open(): Promise<Socket> {
		if (this.socket && this.socket.readyState === 1 && !this.opening) return Promise.resolve(this.socket);
		this.opening ??= (async () => {
			const token = await this.token();
			const ws = await new Promise<Socket>((resolve, reject) => {
				const ws = this.make(this.url, token);
				const timer = setTimeout(() => (ws.close(), reject(new EngineError("ENGINE_UNAVAILABLE", "Your cloud didn't answer in time."))), 15_000);
				ws.addEventListener("open", () => (clearTimeout(timer), resolve(ws)), { once: true });
				ws.addEventListener("error", () => (clearTimeout(timer), reject(new EngineError("ENGINE_UNAVAILABLE", "Couldn't reach your cloud. Check the connection, or Settings › Cloud."))), { once: true });
			});
			ws.addEventListener("message", (e) => this.onMessage(String((e as MessageEvent).data)));
			ws.addEventListener("close", () => this.onClose(ws));
			// Current only once the cloud said hello: a call sent before it was refused.
			this.helloResult = await this.send<Result<"engine.hello">>(ws, "engine.hello", { token, client: "piopio-engine", protocolVersion: "1.0" });
			this.socket = ws;
			this.attempt = 0;
			return ws;
		})().finally(() => (this.opening = undefined));
		return this.opening;
	}

	/** What the object said at `engine.hello` (its models, among others). */
	async hello(): Promise<Result<"engine.hello">> {
		await this.open();
		return this.helloResult!;
	}

	async call<T = unknown>(method: string, params: unknown): Promise<T> {
		if (this.closed) throw new EngineError("ENGINE_UNAVAILABLE", "This cloud connection was closed.");
		return this.send<T>(await this.open(), method, params);
	}

	/**
	 * One call. An answer that doesn't come in its time means the socket is dead without having closed (half-open,
	 * across a sleep): it's closed, so the call fails and the socket comes back.
	 */
	private send<T>(ws: Socket, method: string, params: unknown): Promise<T> {
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			// One that's slow by nature gets the time the app gives it: writing a scenario there takes minutes.
			const wait = (SLOW_METHODS as readonly string[]).includes(method) ? SLOW_CALL_TIMEOUT_MS : CALL_TIMEOUT_MS;
			const timer = setTimeout(() => {
				if (!this.waiters.delete(id)) return;
				reject(new EngineError("ENGINE_UNAVAILABLE", "Your cloud didn't answer in time."));
				ws.close();
			}, wait);
			timer.unref?.();
			this.waiters.set(id, { ws, resolve: resolve as (v: unknown) => void, reject, timer });
			try {
				ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
			} catch (error) {
				clearTimeout(timer);
				this.waiters.delete(id);
				reject(new EngineError("ENGINE_UNAVAILABLE", `Couldn't send to your cloud: ${(error as Error).message}`));
			}
		});
	}

	/** After the Mac slept: the socket may be dead without knowing it, so it's closed and, while watched, comes back. */
	woke(): void {
		this.socket?.close();
	}

	private onMessage(raw: string): void {
		let message: { id?: number; method?: string; params?: Notification; result?: unknown; error?: { message: string; data?: { code?: string } } };
		try {
			message = JSON.parse(raw);
		} catch {
			return;
		}
		if (message.method === "session.events" && message.params) {
			this.subscriptions.get(message.params.subscriptionId)?.(message.params);
			return;
		}
		if (message.id === undefined) {
			if (message.method) for (const listener of this.notifications) listener(message.method, message.params);
			return;
		}
		const waiter = this.waiters.get(message.id);
		this.waiters.delete(message.id);
		if (!waiter) return;
		clearTimeout(waiter.timer);
		if (message.error) {
			const code = message.error.data?.code;
			waiter.reject(new EngineError(code === "BUSY" || code === "AUTH" || code === "NOT_FOUND" || code === "INVALID" || code === "CONFLICT" || code === "SECRETS" ? code : "INTERNAL", message.error.message));
		} else waiter.resolve(message.result);
	}

	private onClose(ws: Socket): void {
		// Its calls end with it, also engine.hello while it was opening (that one waited forever).
		for (const [id, w] of this.waiters) {
			if (w.ws !== ws) continue;
			clearTimeout(w.timer);
			this.waiters.delete(id);
			w.reject(new EngineError("ENGINE_UNAVAILABLE", "The connection to your cloud dropped."));
		}
		if (this.socket !== ws) return;
		this.socket = undefined;
		this.subscriptions.clear();
		this.scheduleReconnect();
	}

	/** While someone is watching, the socket comes back by itself, and they subscribe again. */
	scheduleReconnect(): void {
		if (this.closed || this.reconnectors.size === 0 || this.retry) return;
		const delay = RECONNECT_MS[Math.min(this.attempt++, RECONNECT_MS.length - 1)]!;
		this.retry = setTimeout(() => {
			this.retry = undefined;
			this.open()
				.then(() => {
					for (const listener of [...this.reconnectors]) listener();
				})
				.catch((error: Error) => {
					this.log?.(`Cloud: ${error.message}`);
					this.scheduleReconnect();
				});
		}, delay);
		this.retry.unref?.();
	}

	close(): void {
		this.closed = true;
		clearTimeout(this.retry);
		this.socket?.close();
		this.socket = undefined;
	}
}

/** Applies a batch of events to a snapshot, as the app does. */
export function applyEvents(snapshot: Snapshot, events: readonly SessionEvent[]): Snapshot {
	let s = snapshot;
	for (const e of events) {
		switch (e.type) {
			case "resnapshot":
				s = structuredClone(e.snapshot);
				break;
			case "state":
				s.state = e.state;
				break;
			case "item.added": {
				const at = e.before ? s.items.findIndex((i) => i.id === e.before) : -1;
				if (at >= 0) s.items.splice(at, 0, e.item);
				else s.items.push(e.item);
				break;
			}
			case "item.updated": {
				const at = s.items.findIndex((i) => i.id === e.item.id);
				if (at >= 0) s.items[at] = e.item;
				break;
			}
			case "item.replaced": {
				const at = s.items.findIndex((i) => i.id === e.oldId);
				if (at >= 0) s.items[at] = e.item;
				else s.items.push(e.item);
				break;
			}
			case "item.removed":
				s.items = s.items.filter((i) => i.id !== e.itemId);
				break;
			case "item.delta": {
				const item = s.items.find((i) => i.id === e.itemId) as { parts?: { type: string; text: string }[] } | undefined;
				if (!item?.parts) break;
				const part = item.parts[e.partIndex];
				if (part) part.text += e.textDelta;
				else item.parts[e.partIndex] = { type: e.partType, text: e.textDelta };
				break;
			}
		}
	}
	return s;
}

/**
 * One conversation of a cloud agent (a person's, or a run's), as a Runtime: what the app subscribes to through this
 * engine. The snapshot is the cloud's, kept in step here; sending goes to the cloud.
 */
export class CloudAgentView implements Runtime {
	private readonly emitter = new Emitter();
	private subscriptionId?: string;
	private socket: AgentSocket;
	private stopReconnect: () => void;
	private readonly stopReset: () => void;

	private constructor(
		readonly ref: ContainerRef,
		private readonly link: CloudLink,
		private current: Snapshot,
	) {
		this.socket = link.agent(ref.id);
		this.stopReconnect = this.socket.onReconnect(() => void this.resubscribe().catch(() => undefined));
		// A new connection or setup closed the old socket for good: take the new one (2026-11-20, Set Up Again).
		this.stopReset = link.onReset(() => {
			this.stopReconnect();
			this.socket = this.link.agent(this.ref.id);
			this.stopReconnect = this.socket.onReconnect(() => void this.resubscribe().catch(() => undefined));
			void this.resubscribe().catch(() => undefined);
		});
	}

	static async open(link: CloudLink, ref: ContainerRef): Promise<CloudAgentView> {
		const placeholder: Snapshot = { ref, items: [], state: { status: "idle", queue: [], usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } } as unknown as Snapshot["state"] };
		const view = new CloudAgentView(ref, link, placeholder);
		try {
			await view.resubscribe(false);
		} catch (error) {
			view.stopReconnect();
			view.stopReset();
			throw error;
		}
		return view;
	}

	/** Subscribes (again) on the agent's socket; after a drop, the app gets the fresh snapshot as a `resnapshot`. */
	private async resubscribe(emit = true): Promise<void> {
		const { subscriptionId, snapshot } = await this.socket.call<Result<"sessions.subscribe">>("sessions.subscribe", { ref: this.ref });
		this.subscriptionId = subscriptionId;
		this.current = { ...snapshot, ref: this.ref };
		this.socket.subscriptions.set(subscriptionId, (n) => {
			const events = n.events.map((e) => (e.type === "resnapshot" ? { ...e, snapshot: { ...e.snapshot, ref: this.ref } } : e));
			this.current = applyEvents(this.current, events);
			this.emitter.emit(events);
		});
		if (emit) this.emitter.emit([{ type: "resnapshot", snapshot: structuredClone(this.current) }]);
	}

	snapshot(): Snapshot {
		return structuredClone(this.current);
	}

	onEvents(listener: (events: SessionEvent[]) => void): () => void {
		return this.emitter.on(listener);
	}

	async submit(text: string, options: SubmitOptions): Promise<{ disposition: "started" | "queued" }> {
		// The files go up inline, as the protocol carries them; where this Mac keeps its copy stays here.
		const attachments = (options.attachments ?? []).map((a) => (a.kind === "image" ? { kind: a.kind, name: a.name, mimeType: a.mimeType, data: a.data } : { kind: a.kind, name: a.name, ...(a.mimeType ? { mimeType: a.mimeType } : {}), text: a.text }));
		const result = await this.socket.call<Result<"sessions.submit">>("sessions.submit", { ref: this.ref, input: { text, ...(attachments.length ? { attachments } : {}) }, whenBusy: options.whenBusy, ...(options.requestId ? { clientRequestId: options.requestId } : {}) });
		return { disposition: result.disposition === "queued" ? "queued" : "started" };
	}

	async abort(): Promise<void> {
		await this.socket.call("sessions.abort", { ref: this.ref });
	}

	async configure(_change: { model?: ModelRef; thinking?: string; web?: boolean }): Promise<void> {
		throw new EngineError("INVALID", "A cloud agent's model is in its definition: change it there.");
	}

	async close(): Promise<void> {
		this.stopReconnect();
		this.stopReset();
		if (!this.subscriptionId) return;
		this.socket.subscriptions.delete(this.subscriptionId);
		await this.socket.call("sessions.unsubscribe", { subscriptionId: this.subscriptionId }).catch(() => undefined);
	}
}

const archives = new Map<string, Promise<{ version: string; data: Buffer }>>();

/**
 * This Piopio's server bundle as a tar.gz, and its version (`bundleVersion`): what your server installs on Update and
 * the Worker's build machine runs (K7). From the bundle beside the engine (a release), or `PIOPIO_SERVER_BUNDLE`.
 */
function serverArchive(dir: string): Promise<{ version: string; data: Buffer }> {
	// Per folder and its server's last change (a bundle doesn't change under a running app; a test's does).
	const key = `${dir}:${statSync(join(dir, "server.js")).mtimeMs}`;
	let made = archives.get(key);
	if (!made) {
		made = new Promise<Buffer>((resolve, reject) => {
			const tar = spawn("tar", ["-czf", "-", "-C", dir, ...bundleFiles(dir)], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, COPYFILE_DISABLE: "1" } });
			const chunks: Buffer[] = [];
			tar.stdout.on("data", (c: Buffer) => chunks.push(c));
			tar.on("error", reject);
			tar.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`tar failed (${code})`))));
		}).then((data) => ({ version: bundleVersion(dir), data }));
		made.catch(() => archives.delete(key));
		archives.set(key, made);
	}
	return made;
}

const unreachable = (error: unknown): never => {
	throw new EngineError("ENGINE_UNAVAILABLE", `Your server didn't answer (${(error as Error).message}).`);
};

/** A server's error answer, as it wrote it. */
async function errorOf(res: import("node:http").IncomingMessage): Promise<string> {
	let raw = "";
	for await (const chunk of res) raw += chunk;
	try {
		return (JSON.parse(raw) as { error?: string }).error ?? `${res.statusCode}`;
	} catch {
		return raw.slice(0, 300) || `${res.statusCode}`;
	}
}

/** Waits `ms`, or less when `signal` aborts (then throws its reason). */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const timer = setTimeout(() => (signal?.removeEventListener("abort", stop), resolve()), ms);
		const stop = () => (clearTimeout(timer), reject(signal!.reason));
		signal?.addEventListener("abort", stop, { once: true });
	});
}
