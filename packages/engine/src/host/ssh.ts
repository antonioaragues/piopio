/**
 * Over SSH (docs/spec/33 §4 path B, PS2): a Piopio Server on a machine you already have. The Mac runs the system's
 * `ssh` with your own keys (`~/.ssh`, its config and the agent) and never a password (`BatchMode`); a host seen for the
 * first time is remembered in `known_hosts` as `ssh` does after "yes", and a changed host key is refused as `ssh`
 * refuses it.
 *
 * - **Linux:** the image under Docker (the same `docker run` as Rent one's first boot, `dockerRuns`). Docker missing is
 *   installed only when you said yes in the app.
 * - **macOS:** the engine itself, natively, as a launch agent of the user you sign in as: this Piopio's own server
 *   bundle and Node are copied over, so the two always match. Its shell runs as that user (33 §6.2).
 *
 * Everything put into a script is checked against a strict pattern first (`parseAddress`, the image, the port), so
 * nothing typed in the app can change what a script does.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { DOCKER_CONTAINERS, DOCKER_VOLUMES, dockerRuns } from "./rent.js";

export type SshTarget = { host: string; user?: string; port?: number };
export type SshResult = { code: number; stdout: string; stderr: string };

/** How the Mac reaches the machine: the system's `ssh` (`SystemSsh`); tests run the scripts locally. */
export interface SshRunner {
	/** What `ssh` will connect to once its config is applied (`ssh -G`): an alias becomes its real host name. */
	resolve(target: SshTarget): Promise<{ hostname: string; user: string; port: number }>;
	/** Runs a POSIX `sh` script there, with `stdin` piped to it. */
	run(target: SshTarget, script: string, stdin?: Readable, timeoutMs?: number): Promise<SshResult>;
}

export class SshError extends Error {
	constructor(
		readonly kind: "invalid" | "unreachable" | "failed",
		message: string,
	) {
		super(message);
	}
}

const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$|^\d{1,3}(?:\.\d{1,3}){3}$|^\[[0-9A-Fa-f:.]+\]$/;
const USER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
const IMAGE = /^[a-z0-9][a-z0-9./_-]*(?::[A-Za-z0-9._-]+)?$/;

/** `user@host`, `host` (an alias in `~/.ssh/config` is fine) or `user@host:2222`; IPv6 in brackets. */
export function parseAddress(raw: string): SshTarget {
	const m = /^(?:([^@\s]+)@)?(\[[^\]\s]+\]|[^:@\s]+)(?::(\d{1,5}))?$/.exec(raw.trim());
	const user = m?.[1];
	const host = m?.[2];
	const port = m?.[3] ? Number(m[3]) : undefined;
	if (!m || !host || !HOST.test(host) || (user !== undefined && !USER.test(user)) || (port !== undefined && (port < 1 || port > 65535))) {
		throw new SshError("invalid", "Type the machine as you'd reach it with ssh: user@host, or an alias from your SSH config.");
	}
	return { host, ...(user ? { user } : {}), ...(port ? { port } : {}) };
}

/** A whole script as one argument for the remote login shell (the scripts have no `'` of their own). */
function quoted(script: string): string {
	return `'${script.replace(/'/g, `'\\''`)}'`;
}

/** The system's OpenSSH, as you use it in Terminal: your config, keys and agent; never a password prompt. */
export class SystemSsh implements SshRunner {
	constructor(private readonly ssh = "/usr/bin/ssh") {}

	private args(t: SshTarget): string[] {
		return ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", ...(t.port ? ["-p", String(t.port)] : []), ...(t.user ? ["-l", t.user] : []), t.host.replace(/^\[|\]$/g, "")];
	}

	async resolve(target: SshTarget): Promise<{ hostname: string; user: string; port: number }> {
		const { code, stdout, stderr } = await this.spawn(["-G", ...this.args(target)], undefined, 10_000);
		if (code !== 0) throw new SshError("invalid", `ssh can't read that address (${lastLine(stderr)}).`);
		const field = (name: string) => new RegExp(`^${name} (.+)$`, "m").exec(stdout)?.[1]?.trim();
		return { hostname: field("hostname") ?? target.host, user: field("user") ?? target.user ?? "", port: Number(field("port") ?? 22) };
	}

	run(target: SshTarget, script: string, stdin?: Readable, timeoutMs?: number): Promise<SshResult> {
		return this.spawn([...this.args(target), `sh -c ${quoted(script)}`], stdin, timeoutMs);
	}

	private spawn(args: string[], stdin?: Readable, timeoutMs = 10 * 60_000): Promise<SshResult> {
		return new Promise((resolve, reject) => {
			const child = spawn(this.ssh, args, { stdio: ["pipe", "pipe", "pipe"] });
			let stdout = "";
			let stderr = "";
			const cap = (s: string, more: Buffer) => (s.length > 1_000_000 ? s : s + more.toString("utf8"));
			child.stdout.on("data", (b: Buffer) => (stdout = cap(stdout, b)));
			child.stderr.on("data", (b: Buffer) => (stderr = cap(stderr, b)));
			const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
			child.on("error", (error) => (clearTimeout(timer), reject(new SshError("unreachable", `Piopio can't run ssh (${error.message}).`))));
			child.on("close", (code) => (clearTimeout(timer), resolve({ code: code ?? 1, stdout, stderr })));
			child.stdin.on("error", () => undefined);
			if (stdin) stdin.pipe(child.stdin);
			else child.stdin.end();
		});
	}
}

const lastLine = (s: string) =>
	s
		.trim()
		.split("\n")
		.filter((l) => l.trim() && !/^Warning: Permanently added/.test(l))
		.pop()
		?.trim() ?? "no details";

/** What `ssh` failing to connect at all looks like (its own exit code), as one sentence with what to check. */
function unreachable(target: SshTarget, r: SshResult): SshError {
	const who = `${target.user ? `${target.user}@` : ""}${target.host}`;
	return new SshError("unreachable", `Piopio couldn't sign in to ${who} over SSH (${lastLine(r.stderr)}). It uses your SSH keys and never a password: check that \`ssh ${who}\` works in Terminal without asking for one.`);
}

export type Probe = {
	system: "linux" | "mac" | "other";
	arch: string;
	root: boolean;
	sudo: boolean;
	docker: boolean;
	/** Docker answers this user without sudo (the `docker` group). */
	dockerAsUser: boolean;
	/** The machine's own Node, when it has one (`v22.11.0`). */
	node?: string;
	apt: boolean;
};

const PROBE = [
	`echo "os=$(uname -s)"`,
	`echo "arch=$(uname -m)"`,
	`echo "uid=$(id -u)"`,
	`if sudo -n true >/dev/null 2>&1; then echo sudo=yes; fi`,
	`if command -v docker >/dev/null 2>&1; then echo docker=yes; if docker info >/dev/null 2>&1; then echo dockeruser=yes; fi; fi`,
	`N=$(command -v node || ls /opt/homebrew/bin/node /usr/local/bin/node 2>/dev/null | head -n 1)`,
	`if [ -n "$N" ]; then echo "node=$("$N" -v)"; fi`,
	`if command -v apt-get >/dev/null 2>&1; then echo apt=yes; fi`,
].join("\n");

export async function probe(runner: SshRunner, target: SshTarget): Promise<Probe> {
	const r = await runner.run(target, PROBE, undefined, 60_000);
	if (r.code === 255) throw unreachable(target, r);
	if (r.code !== 0) throw new SshError("failed", `Piopio couldn't look at the machine (${lastLine(r.stderr)}).`);
	const v = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(r.stdout)?.[1]?.trim();
	const os = v("os");
	return {
		system: os === "Linux" ? "linux" : os === "Darwin" ? "mac" : "other",
		arch: v("arch") ?? "",
		root: v("uid") === "0",
		sudo: v("sudo") === "yes",
		docker: v("docker") === "yes",
		dockerAsUser: v("dockeruser") === "yes",
		...(v("node") ? { node: v("node")! } : {}),
		apt: v("apt") === "yes",
	};
}

/** This Piopio's server bundle and Node, copied to a Mac (macOS installs run them natively). */
export type ServerBundle = { dir: string; node?: string };

/**
 * The server bundle next to the running engine (a release: Contents/Resources/engine) and the app's own Node
 * (Contents/Helpers/node). `PIOPIO_SERVER_BUNDLE` / `PIOPIO_SERVER_NODE` point elsewhere (development).
 */
export function localServerBundle(): ServerBundle | undefined {
	const here = dirname(fileURLToPath(import.meta.url));
	const dir = process.env.PIOPIO_SERVER_BUNDLE ?? here;
	if (!existsSync(join(dir, "server.js"))) return undefined;
	const node = process.env.PIOPIO_SERVER_NODE ?? (process.execPath.includes("/Contents/Helpers/") ? process.execPath : undefined);
	return { dir, ...(node && basename(node) === "node" ? { node } : {}) };
}

/** What a Mac's server needs of the bundle: not the app's engine, its command line or the Cloudflare Worker. */
export function bundleFiles(dir: string): string[] {
	return readdirSync(dir).filter((f) => !/^(main|cli)\.js/.test(f) && f !== "cloud-worker" && !f.startsWith("."));
}

const NODE_ARCH: Record<string, string> = { arm64: "arm64", x64: "x86_64" };

/** Major version of `v22.11.0`. */
const major = (v?: string) => Number(/^v(\d+)/.exec(v ?? "")?.[1] ?? 0);

export type Plan = { ok: true; needsDocker: boolean; shipsNode: boolean; notes: string[] } | { ok: false; problem: string };

/** What installing on this machine would take, or why it can't. */
export function plan(p: Probe, who: string, bundle?: ServerBundle): Plan {
	if (p.system === "linux") {
		const admin = p.root || p.sudo;
		if (p.docker && (p.dockerAsUser || admin)) return { ok: true, needsDocker: false, shipsNode: false, notes: [`It runs in Docker on ${who}, with its data in the volume “piopio”.`] };
		if (!admin) return { ok: false, problem: p.docker ? `${who} can't use Docker without a password. Add that user to the “docker” group, or use root or a user with passwordless sudo.` : `Docker isn't installed on ${who}, and Piopio needs root or passwordless sudo to install it.` };
		return { ok: true, needsDocker: !p.docker, shipsNode: false, notes: [`It runs in Docker on ${who}, with its data in the volume “piopio”.`] };
	}
	if (p.system === "mac") {
		if (!bundle) return { ok: false, problem: "This copy of Piopio has no server bundle to install on a Mac (a release has one)." };
		const shipsNode = Boolean(bundle.node) && NODE_ARCH[process.arch] === p.arch;
		if (!shipsNode && major(p.node) < 22) return { ok: false, problem: bundle.node ? `${who} is an Intel Mac (${p.arch}): Piopio's own Node is for Apple silicon. Install Node 22 or later there (nodejs.org or Homebrew), then try again.` : `${who} needs Node 22 or later (nodejs.org or Homebrew).` };
		const [user, host] = who.split("@");
		return { ok: true, needsDocker: false, shipsNode, notes: [`It runs natively on ${host} as ${user}, with that user's files and permissions.`, "It starts when that user is signed in on the Mac: turn on automatic login there to keep it running after a restart."] };
	}
	return { ok: false, problem: `${who} isn't Linux or macOS (\`uname\` says something else).` };
}

/** Root or passwordless sudo, as `$S`; Docker as this user when it answers, else with `$S`. */
const SUDO = `S=""; if [ "$(id -u)" != 0 ]; then S="sudo -n"; fi`;

/** Linux: Docker (when allowed), then the image as Rent one runs it, replacing the container of an earlier install. */
export function linuxInstall(o: { image: string; version: string; host: string; port: number; code?: string; installDocker: boolean }): string {
	checkScriptValues(o.image, o.version, o.host, o.port, o.code);
	return [
		"set -e",
		SUDO,
		`if ! command -v docker >/dev/null 2>&1; then`,
		o.installDocker
			? `  if command -v apt-get >/dev/null 2>&1; then $S env DEBIAN_FRONTEND=noninteractive apt-get update -q >/dev/null && $S env DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker.io >/dev/null; else curl -fsSL https://get.docker.com | $S sh >/dev/null; fi\n  $S systemctl enable --now docker >/dev/null 2>&1 || true`
			: `  echo "Docker is not installed." >&2; exit 3`,
		`fi`,
		`D="docker"; if ! docker info >/dev/null 2>&1; then D="$S docker"; fi`,
		`$D pull -q ${o.image}:${o.version} >/dev/null`,
		`$D rm -f ${DOCKER_CONTAINERS} >/dev/null 2>&1 || true`,
		...dockerRuns({ image: o.image, version: o.version, host: o.host, publish: o.port, ...(o.code ? { code: o.code } : {}) }).map((run) => `$D ${run} >/dev/null`),
		`echo installed=docker`,
	].join("\n");
}

/** Linux, Remove: the container and its data volume. */
export const LINUX_REMOVE = [SUDO, `D="docker"; if ! docker info >/dev/null 2>&1; then D="$S docker"; fi`, `$D rm -f ${DOCKER_CONTAINERS} >/dev/null 2>&1 || true`, `for v in ${DOCKER_VOLUMES}; do $D volume rm $v >/dev/null 2>&1 || true; done`, "echo removed=yes"].join("\n");

/**
 * The bundle in ~/Library/Application Support/Piopio Server/app; the data in ~/.piopio-server (piopio-server's own
 * default), short enough for the engine's socket (macOS allows 103 bytes for its path).
 */
const MAC_BASE = `B="$HOME/Library/Application Support/Piopio Server"; DATA="$HOME/.piopio-server"; P="$HOME/Library/LaunchAgents/app.piopio.server.plist"; U=$(id -u)`;
const MAC_STOP = `launchctl bootout gui/$U/app.piopio.server >/dev/null 2>&1 || launchctl bootout user/$U/app.piopio.server >/dev/null 2>&1 || true`;

/**
 * macOS: the bundle (a tar.gz on stdin) into ~/Library/Application Support/Piopio Server/app, its data in
 * ~/.piopio-server, and a launch agent that keeps it running. The user's GUI session when there is one, else the user's own launchd domain.
 */
export function macInstall(o: { host: string; port: number; code?: string }): string {
	checkScriptValues(undefined, undefined, o.host, o.port, o.code);
	const env: [string, string][] = [
		["PIOPIO_HOME", "$DATA"],
		["PIOPIO_PORT", String(o.port)],
		["PIOPIO_PUBLIC_HOST", o.host.replace(/^\[|\]$/g, "")],
		["PATH", "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"],
		...(o.code ? ([["PIOPIO_PAIRING_CODE", o.code]] as [string, string][]) : []),
	];
	const plist = [
		`<?xml version="1.0" encoding="UTF-8"?>`,
		`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
		`<plist version="1.0"><dict>`,
		`<key>Label</key><string>app.piopio.server</string>`,
		`<key>ProgramArguments</key><array><string>$NODE</string><string>$B/app/server.js</string><string>serve</string></array>`,
		`<key>EnvironmentVariables</key><dict>${env.map(([k, v]) => `<key>${k}</key><string>${v}</string>`).join("")}</dict>`,
		`<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>`,
		`<key>StandardOutPath</key><string>$HOME/Library/Logs/Piopio Server.log</string>`,
		`<key>StandardErrorPath</key><string>$HOME/Library/Logs/Piopio Server.log</string>`,
		`</dict></plist>`,
	].join("\n");
	return [
		"set -e",
		MAC_BASE,
		`mkdir -p "$B" "$DATA" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"`,
		`chmod 700 "$B" "$DATA"`,
		`rm -rf "$B/app.new"; mkdir -p "$B/app.new"`,
		`tar -xzf - -C "$B/app.new"`,
		MAC_STOP,
		`rm -rf "$B/app"; mv "$B/app.new" "$B/app"`,
		`NODE="$B/app/node"`,
		`if [ ! -x "$NODE" ]; then NODE=$(command -v node || ls /opt/homebrew/bin/node /usr/local/bin/node 2>/dev/null | head -n 1); fi`,
		`cat > "$P" <<EOF\n${plist}\nEOF`,
		`chmod 600 "$P"`,
		// bootout finishes in the background: a bootstrap right after it can fail once or twice.
		`for i in 1 2 3 4 5; do if launchctl bootstrap gui/$U "$P" 2>/dev/null; then echo installed=gui; exit 0; fi; sleep 1; done`,
		`for i in 1 2 3; do if launchctl bootstrap user/$U "$P" 2>/dev/null; then echo installed=user; exit 0; fi; sleep 1; done`,
		`echo "launchctl would not start the server." >&2; exit 4`,
	].join("\n");
}

/** macOS, Remove: the launch agent, then the bundle and its data. */
export const MAC_REMOVE = [MAC_BASE, MAC_STOP, `rm -f "$P"`, `rm -rf "$B" "$DATA"`, "echo removed=yes"].join("\n");

function checkScriptValues(image?: string, version?: string, host?: string, port?: number, code?: string): void {
	if (image !== undefined && !IMAGE.test(image)) throw new SshError("invalid", `“${image}” isn't an image name.`);
	if (version !== undefined && !/^[A-Za-z0-9._-]+$/.test(version)) throw new SshError("invalid", `“${version}” isn't a version.`);
	if (host !== undefined && !HOST.test(host)) throw new SshError("invalid", `“${host}” isn't a host name.`);
	if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new SshError("invalid", "The port must be a number from 1 to 65535.");
	if (code !== undefined && !/^[A-Z0-9-]{4,20}$/.test(code)) throw new SshError("invalid", "That isn't a pairing code.");
}

/** A script's failure as one sentence (its last line of stderr), unless ssh itself didn't connect. */
export function scriptError(target: SshTarget, r: SshResult, what: string): SshError {
	if (r.code === 255) return unreachable(target, r);
	return new SshError("failed", `${what} failed on the machine (${lastLine(r.stderr)}).`);
}
