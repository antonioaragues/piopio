/**
 * Piopio's sandbox on Linux (docs/spec/56 SF18, FA-5): what sandbox.ts asks of macOS's Seatbelt, asked of bubblewrap
 * (`bwrap`), for a Piopio Server. sandbox.ts decides what may be written, what's hidden and what's protected; this
 * file only turns that into mounts. A "profile" here is bwrap's arguments, as JSON.
 *
 * - The whole file system is there, read-only; the roots are mounted writable; what's hidden is covered by an empty
 *   folder or file; a root inside a hidden folder is mounted again over the cover.
 * - Processes, System V IPC and /proc are the sandbox's own, so a command can't read the engine's environment. What it
 *   leaves running ends with it.
 * - /run is empty but for name lookups: the sockets there (systemd, D-Bus, containers) start programs for whoever asks.
 * - A filtered network is no network at all: a loopback of its own, with one way out, the filter's proxy, by a unix
 *   socket (`filterSocket`) that `FORWARDER` listens for on the same port. So unlike on a Mac, a filtered command
 *   doesn't reach a server another command started.
 *
 * What differs from the Mac's: a mount needs something to be mounted on. `.pi` and `.git/hooks`, which run code in a
 * later session on a server, are made (empty) when missing, so they can't be planted. The coding agents' files
 * (`.mcp.json`, `.claude/settings.json`…) are protected only when they exist: no coding agent runs on a server yet, and
 * making them would show in the repository. `.pi` is read-only whole.
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { piopioHome, under } from "./paths.js";

const BWRAP = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"];
export const bwrap = (): string | undefined => BWRAP.find((p) => existsSync(p));

const BASE = ["--die-with-parent", "--unshare-pid", "--unshare-ipc", "--cap-drop", "ALL", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc"];

/** Why bubblewrap can't confine anything here, or undefined when it can. The network's isolation is tried too. */
export function bwrapUnavailable(): string | undefined {
	const path = bwrap();
	if (!path) return "bubblewrap (bwrap) isn't installed";
	const r = spawnSync(path, [...BASE, "--unshare-net", "/bin/sh", "-c", ":"], { timeout: 5_000, encoding: "utf8" });
	return r.status === 0 ? undefined : `bubblewrap failed (${r.error?.message ?? (r.stderr?.trim() || `exit ${r.status}`)})`;
}

/** Where a filter listening on `port` also listens, for the commands with no network of their own. In Piopio's data, which they can't write. */
export function filterSocket(port: number): string {
	return join(piopioHome(), "net", `${port}.sock`);
}

/**
 * Inside a filtered sandbox: listens on the proxy's port, passes each connection to its socket, and only then runs the
 * command, whose exit it takes as its own. Arguments: the port, the socket, the program and its arguments.
 */
export const FORWARDER = `const net=require("net"),{spawn}=require("child_process");const [port,sock,cmd,...args]=process.argv.slice(1);
const s=net.createServer({allowHalfOpen:true},(c)=>{const u=net.connect({path:sock,allowHalfOpen:true});c.pipe(u);u.pipe(c);c.on("error",()=>u.destroy());u.on("error",()=>c.destroy());c.on("close",()=>u.destroy());});
const fail=(e)=>{console.error("Piopio's network filter: "+e.message);process.exit(126)};s.on("error",fail);
s.listen(Number(port),"127.0.0.1",()=>{const p=spawn(cmd,args,{stdio:"inherit"});p.on("error",fail);p.on("exit",(code,sig)=>process.exit(sig?128+(require("os").constants.signals[sig]||0):code));});`;

export type LinuxSandbox = {
	cwd: string;
	/** Folders it may write (physical). */
	roots: readonly string[];
	/** Paths it can't read. */
	hidden: readonly string[];
	/** Paths in the project it can't write. */
	protect: { subpaths: readonly string[]; literals: readonly string[] };
	/** Whose `.pi` and git hooks are made when missing: the project's folder and the repository's git folder. */
	hooks: readonly string[];
	filtered: boolean;
	/** Sockets a filtered command may not use (ssh-agent's). */
	agents: readonly string[];
};

const kind = (path: string): "dir" | "file" | "link" | undefined => {
	try {
		const s = lstatSync(path);
		return s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : "file";
	} catch {
		return undefined;
	}
};

function physicalDir(path: string): string | undefined {
	try {
		const real = realpathSync(path);
		return statSync(real).isDirectory() ? real : undefined;
	} catch {
		return undefined;
	}
}

/** Makes the caches a command may write, as it would on a Mac: a mount needs them there. */
export function makeRoots(paths: readonly string[]): void {
	for (const p of paths) {
		try {
			mkdirSync(p, { recursive: true });
		} catch {
			// not writable here: the command won't have it
		}
	}
}

/** Covers `path` with nothing: an empty folder, or an empty file for anything else (a socket too). */
function cover(path: string): string[] {
	const real = (() => {
		try {
			return realpathSync(path);
		} catch {
			return undefined;
		}
	})();
	if (!real) return [];
	return statSync(real).isDirectory() ? ["--tmpfs", real] : ["--ro-bind", "/dev/null", real];
}

/** bwrap's arguments for a command in this sandbox, as JSON. Throws when something it must protect can't be. */
export function linuxProfile(o: LinuxSandbox): string {
	const roots = [...new Set(o.roots.map(physicalDir).filter((r): r is string => r !== undefined))].sort((a, b) => a.length - b.length);
	const hidden = [...o.hidden].sort((a, b) => a.length - b.length);
	const inside = (r: string) => hidden.some((h) => r !== h && under(r, h));
	const args = [...BASE, "--tmpfs", "/run", "--ro-bind-try", "/run/systemd/resolve", "/run/systemd/resolve"];
	if (o.filtered) args.push("--unshare-net");
	const bind = (r: string) => args.push("--bind", r, r);
	roots.filter((r) => !inside(r)).forEach(bind);
	// Terminals and screens of this user, in the shared temporary folder: they'd run what a command types in them.
	for (const p of [`/tmp/tmux-${process.getuid?.() ?? 0}`, "/tmp/.X11-unix", ...(o.filtered ? o.agents : [])]) args.push(...cover(p));
	const covered = hidden.filter((h) => existsSync(h));
	for (const h of covered) args.push(...cover(h));
	roots.filter(inside).forEach(bind);
	// What code runs from in a later session: made when missing, so it can't be planted; never through a symlink, which
	// the command could swap for a folder of its own.
	const seal = (path: string) => {
		const is = kind(path);
		if (is === "link") throw new Error(`${path} is a symlink, and Piopio's sandbox can't protect it here. Make it a folder.`);
		if (is === undefined) {
			makeRoots([path]);
			// A folder nobody here may write: the command can't make it either.
			if (kind(path) === undefined) return;
		}
		args.push("--ro-bind", path, path);
	};
	for (const dir of o.hooks) {
		if (kind(dir) === "dir") seal(join(dir, dir === o.cwd ? ".pi" : "hooks"));
	}
	for (const p of o.protect.subpaths) {
		const is = kind(p);
		if ((is === "dir" || is === "file") && kind(dirname(p)) === "dir") args.push("--ro-bind", p, p);
	}
	// The covers were writable (in memory) so the folders above could be mounted in them; now they aren't.
	for (const h of covered) if (physicalDir(h)) args.push("--remount-ro", realpathSync(h));
	args.push("--chdir", o.cwd);
	return JSON.stringify(args);
}

/** The program and arguments that start `argv` under `profile`; with `port`, the filter's proxy reachable on it. */
export function linuxArgv(profile: string, argv: readonly string[], port?: number): string[] {
	const args = JSON.parse(profile) as string[];
	const start = [bwrap() ?? BWRAP[0]!, ...args];
	const socket = port === undefined ? undefined : filterSocket(port);
	if (!socket || !args.includes("--unshare-net") || !existsSync(socket)) return [...start, "--", ...argv];
	return [...start, "--ro-bind", socket, "/run/piopio-net.sock", "--", process.execPath, "-e", FORWARDER, String(port), "/run/piopio-net.sock", ...argv];
}
