/**
 * A server's data, backed up to the Mac and restored from it (docs/spec/33 §6.4, as built §18). The server stops its
 * engine first, so what's copied is consistent, and its supervisor starts it again afterwards.
 *
 * What a backup holds: the data folder (agents, conversations, memory, Build worktrees, automations; the workshop's projects, `workshop-files.ts`), as a tar.gz with
 * a manifest. Not the server's identity (its owner token, pairing, certificate) or its secrets: restoring keeps the
 * server it lands on as it is, so the Mac stays paired, and the Mac gives it its keys again. The Mac encrypts the
 * backup with a password the owner chose (`sealed.ts`); it never reaches the server.
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { PACKED, RESTORED } from "./workshop-files.js";

/** The server's own: never in a backup, never replaced by a restore. */
const IDENTITY = ["server.json", "tls-cert.pem", "tls-key.pem", "secrets.enc", "secrets.key"];
/** The running engine's and the supervisor's own (sockets, locks, updates, set-aside data). */
const RUNTIME = ["engine.sock", "engine.lock", "engine.token", "engine"];
const MANIFEST = "piopio-server-backup.json";
const ASIDE = ".before-restore-";
const INCOMING = ".restore-incoming.tgz";

const left = (name: string) => IDENTITY.includes(name) || RUNTIME.includes(name) || name.startsWith(ASIDE) || name === INCOMING;

/** The data folder as a tar.gz stream, with a manifest first; the engine must be stopped. */
export function backupStream(home: string, version: string): Readable {
	writeFileSync(join(home, MANIFEST), `${JSON.stringify({ format: 1, version, createdAt: new Date().toISOString() })}\n`, { mode: 0o600 });
	const names = readdirSync(home).filter((n) => !left(n) && n !== MANIFEST);
	const tar = spawn("tar", ["-czf", "-", "-C", home, MANIFEST, ...names], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, COPYFILE_DISABLE: "1" } });
	tar.on("close", () => {
		rmSync(join(home, MANIFEST), { force: true });
		rmSync(join(home, PACKED), { recursive: true, force: true });
	});
	tar.stderr.resume();
	return tar.stdout;
}

const run = (args: string[]) =>
	new Promise<string>((resolve, reject) => {
		const tar = spawn("tar", args, { stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		let err = "";
		tar.stdout.on("data", (c: Buffer) => (out += c));
		tar.stderr.on("data", (c: Buffer) => (err += c));
		tar.on("error", reject);
		tar.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim() || `tar failed (${code})`))));
	});

/**
 * Takes a backup (tar.gz on `body`) and checks it's one: kept beside the data until `restore` puts it in place. Done
 * while the engine still runs, so a bad file changes nothing.
 */
export async function receiveRestore(home: string, body: Readable): Promise<void> {
	const file = join(home, INCOMING);
	try {
		await pipeline(body, createWriteStream(file, { mode: 0o600 }));
		const names = (await run(["-tzf", file])).split("\n").map((n) => n.replace(/^\.\//, "")).filter(Boolean);
		if (!names.includes(MANIFEST)) throw new Error("That isn't a backup of a Piopio server.");
		if (names.some((n) => n.startsWith("/") || n.split("/").includes(".."))) throw new Error("That backup has paths outside its folder.");
	} catch (error) {
		rmSync(file, { force: true });
		throw error;
	}
}

/**
 * Puts the received backup in place, the engine stopped: what was here is set aside in `.before-restore-<time>/`
 * (deleted by nobody: the owner can go back to it), the server's identity and secrets stay.
 */
export async function restoreReceived(home: string): Promise<string> {
	const file = join(home, INCOMING);
	if (!existsSync(file)) throw new Error("No backup was received.");
	// Unpacked beside the data first; then only what a backup may hold moves in (never the server's identity).
	const staging = join(home, `${ASIDE}staging`);
	rmSync(staging, { recursive: true, force: true });
	mkdirSync(staging, { mode: 0o700 });
	try {
		await run(["-xzf", file, "-C", staging]);
	} catch (error) {
		rmSync(staging, { recursive: true, force: true });
		throw error;
	}
	const aside = join(home, `${ASIDE}${new Date().toISOString().replace(/[:.]/g, "-")}`);
	mkdirSync(aside, { mode: 0o700 });
	for (const name of readdirSync(home)) if (!left(name)) renameSync(join(home, name), join(aside, name));
	for (const name of readdirSync(staging)) if (!left(name) && name !== MANIFEST) renameSync(join(staging, name), join(home, name === PACKED ? RESTORED : name));
	rmSync(staging, { recursive: true, force: true });
	rmSync(file, { force: true });
	return aside;
}
