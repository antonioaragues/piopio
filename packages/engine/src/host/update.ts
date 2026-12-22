/**
 * A server's own updates (docs/spec/33 §6.3, as built §18): the Mac sends the server bundle of its own version (the one
 * in the app, as it sends the Worker's build machine), the server unpacks it into its data folder, and its supervisor
 * restarts it there. Nothing is downloaded or published, and it works the same on every path (rented, over SSH, started
 * by hand). A new image (a new Node or Chromium) is still the image's.
 *
 *   <home>/engine/current/   the update it runs (server.js and what it needs), with VERSION
 *   <home>/engine/previous/  the one before, put back if the new one fails to start
 *   <home>/engine/failed/    the last one that failed to start
 *
 * Only Node's own modules here: the supervisor imports this, and it stays small.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { ENGINE_VERSION } from "../version.js";

/** How the server asks its supervisor for a restart (on the new version, or after a restore). */
export const RESTART_CODE = 75;

/** An update's most: a bundle is tens of MB. */
const MAX_BYTES = 512 * 1024 * 1024;

/**
 * A bundle's version: the engine's, with its server's own hash, so two builds of one version (and every development
 * build, "dev") still tell apart. The Mac and the server compute it the same way.
 */
export function bundleVersion(dir: string): string {
	const server = join(dir, "server.js");
	if (!existsSync(server)) return ENGINE_VERSION;
	return `${ENGINE_VERSION}-${createHash("sha256").update(readFileSync(server)).digest("hex").slice(0, 12)}`;
}

const engineDir = (home: string) => join(home, "engine");

/** The update installed here, if any: where it is and its version. */
export function installedUpdate(home: string): { dir: string; version: string } | undefined {
	const dir = join(engineDir(home), "current");
	if (!existsSync(join(dir, "server.js"))) return undefined;
	const version = existsSync(join(dir, "VERSION")) ? readFileSync(join(dir, "VERSION"), "utf8").trim() : "unknown";
	return { dir, version };
}

/** Unpacks a bundle (tar.gz on `body`) as the current update; the one before is kept to go back to. */
export async function installUpdate(home: string, body: Readable, version: string): Promise<void> {
	if (!/^[\w.+-]{1,80}$/.test(version)) throw new Error("Bad version.");
	const base = engineDir(home);
	const next = join(base, "next");
	rmSync(next, { recursive: true, force: true });
	mkdirSync(next, { recursive: true, mode: 0o700 });
	await new Promise<void>((resolve, reject) => {
		const tar = spawn("tar", ["-xzf", "-", "-C", next], { stdio: ["pipe", "ignore", "pipe"] });
		let size = 0;
		let err = "";
		tar.stderr.on("data", (c: Buffer) => (err += c));
		body.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > MAX_BYTES) {
				body.destroy();
				tar.kill();
				reject(new Error("The update is too large."));
			}
		});
		body.on("error", reject);
		// tar stops reading at the first thing it can't: its exit, below, says what.
		tar.stdin.on("error", () => {});
		body.pipe(tar.stdin);
		tar.on("error", reject);
		tar.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`Unpacking the update failed: ${err.trim() || code}`))));
	}).catch((error: unknown) => {
		rmSync(next, { recursive: true, force: true });
		throw error;
	});
	if (!existsSync(join(next, "server.js"))) {
		rmSync(next, { recursive: true, force: true });
		throw new Error("That isn't a Piopio server bundle (no server.js).");
	}
	writeFileSync(join(next, "VERSION"), `${version}\n`);
	const current = join(base, "current");
	const previous = join(base, "previous");
	rmSync(previous, { recursive: true, force: true });
	if (existsSync(current)) renameSync(current, previous);
	renameSync(next, current);
}

/** The current update didn't start: kept aside as failed; the one before it (or the built-in server) runs again. */
export function failUpdate(home: string): void {
	const base = engineDir(home);
	rmSync(join(base, "failed"), { recursive: true, force: true });
	if (existsSync(join(base, "current"))) renameSync(join(base, "current"), join(base, "failed"));
	if (existsSync(join(base, "previous"))) renameSync(join(base, "previous"), join(base, "current"));
}

/** A start that ends this soon after an update counts as the update failing. */
const SETTLED_MS = 60_000;

/**
 * `piopio-server serve` (33 §18): runs the server as a child process, on the installed update when there is one (else
 * on itself), and starts it again when it asks to (`RESTART_CODE`: a new version, a restore). An update that ends
 * within its first minute is set aside and the one before runs again. Signals pass to the server; any other exit is
 * the supervisor's (the machine's own restart policy takes over).
 */
export async function supervise(o: { home: string; entry: string; log: (line: string) => void }): Promise<never> {
	let child: import("node:child_process").ChildProcess | undefined;
	let stopping = false;
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			stopping = true;
			child?.kill(signal);
		});
	}
	for (;;) {
		const update = installedUpdate(o.home);
		const entry = update ? join(update.dir, "server.js") : o.entry;
		const started = Date.now();
		child = spawn(process.execPath, [entry, "serve"], { stdio: "inherit", env: { ...process.env, PIOPIO_SERVER_CHILD: "1" } });
		const code = await new Promise<number>((resolve) => {
			child!.on("exit", (c, signal) => resolve(c ?? (signal ? 128 : 1)));
			child!.on("error", () => resolve(1));
		});
		if (stopping) process.exit(code);
		if (code === RESTART_CODE) {
			o.log(`piopio-server: restarting${installedUpdate(o.home) ? ` on ${installedUpdate(o.home)!.version}` : ""}`);
			continue;
		}
		if (update && Date.now() - started < SETTLED_MS) {
			o.log(`piopio-server: ${update.version} ended at its start (${code}); going back to the version before it`);
			failUpdate(o.home);
			continue;
		}
		process.exit(code);
	}
}
