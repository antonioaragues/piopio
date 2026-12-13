#!/usr/bin/env node
/**
 * piopio-server (docs/spec/33): the engine on a machine you rent or have, hosting agents for your Mac, behind the
 * Worker's routes. The image runs it; so can any machine with Node.
 *
 *   piopio-server          serves (prints a pairing code while it has no owner)
 *   piopio-server pair     a new pairing code (pairing again replaces the Mac that paired before)
 *   piopio-server version
 *
 * Env:
 *   PIOPIO_HOME            data folder (default /data in the image, else ~/.piopio-server)
 *   PIOPIO_PORT            the front door's port (default 8443)
 *   PIOPIO_PUBLIC_HOST     the address the Mac reaches it at (an IP or a name), written in its own certificate
 *   PIOPIO_TLS_CERT / PIOPIO_TLS_KEY   your own certificate instead of its own (a domain, 33 PS4)
 *   PIOPIO_SERVER_HTTP=1   plain HTTP, behind a proxy or a private network that does TLS itself
 *   PIOPIO_PAIRING_CODE    a code the Mac made, at a rented server's first boot (taken once, while unpaired)
 *   PIOPIO_FAUX=1          the scripted echo model (tests)
 */
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { git } from "../git.js";
import { acquireEngineLock } from "../lock.js";
import { logLine } from "../logs.js";
import { enginePaths } from "../paths.js";
import { Engine, ENGINE_VERSION } from "../server.js";
import { FrontDoor } from "./front-door.js";
import { FileSecretStore } from "./secret-store.js";
import { ServerState } from "./server-state.js";
import { serverTls } from "./tls.js";

const home = process.env.PIOPIO_HOME ?? (existsSync("/data") ? "/data" : join(homedir(), ".piopio-server"));
mkdirSync(home, { recursive: true, mode: 0o700 });
const state = new ServerState(home);
const say = (line: string) => void process.stdout.write(`${line}\n`);

/** The pairing code, and what to check it against: shown at the first start and by `pair`. */
function showCode(fingerprint?: string): void {
	const { code, until } = state.newCode();
	say("");
	say(`  Pairing code: ${code}   (works once, until ${new Date(until).toLocaleTimeString()})`);
	if (fingerprint) say(`  Certificate:  ${fingerprint}`);
	say("  On your Mac: Settings › This Mac & cloud › Cloud › Your own server, with this server's address and the code.");
	say("");
}

const command = process.argv[2];
if (command === "version") {
	say(ENGINE_VERSION);
	process.exit(0);
}
const plain = process.env.PIOPIO_SERVER_HTTP === "1";
const tls = plain ? undefined : serverTls(home, { ...(process.env.PIOPIO_TLS_CERT ? { cert: process.env.PIOPIO_TLS_CERT } : {}), ...(process.env.PIOPIO_TLS_KEY ? { key: process.env.PIOPIO_TLS_KEY } : {}), ...(process.env.PIOPIO_PUBLIC_HOST ? { host: process.env.PIOPIO_PUBLIC_HOST } : {}) });
if (command === "pair") {
	showCode(tls?.fingerprint);
	process.exit(0);
}
if (command && command !== "serve") {
	process.stderr.write(`piopio-server: unknown command “${command}”. Use serve, pair or version.\n`);
	process.exit(2);
}

// Build sessions commit here (33 PS3): a fresh server has no git identity, so its commits say they're Piopio's.
if (!(await git(home, ["config", "--global", "user.email"]).catch(() => "")).trim()) {
	for (const who of ["AUTHOR", "COMMITTER"]) {
		process.env[`GIT_${who}_NAME`] ??= "Piopio";
		process.env[`GIT_${who}_EMAIL`] ??= "piopio@users.noreply.github.com";
	}
}

const paths = enginePaths(home);
const release = await acquireEngineLock(paths.lockFile, paths.socket).catch((error: unknown) => {
	process.stderr.write(logLine(`piopio-server: ${error instanceof Error ? error.message : String(error)}`));
	process.exit(1);
});
process.on("exit", () => release());
const log = (line: string) => void process.stderr.write(logLine(line));
process.env.PIOPIO_ENGINE_CHILD = "1";

const secrets = new FileSecretStore(home);
const engine = new Engine({
	paths,
	log,
	faux: process.env.PIOPIO_FAUX === "1",
	remoteCatalog: process.env.PIOPIO_FAUX !== "1",
	agentsDir: join(home, "Agents"),
	trashDir: join(home, "Trash"),
	piSessionDir: join(home, "pi-sessions"),
	piAgentDir: join(home, "pi-agent"),
	host: { secrets, ownerToken: () => state.ownerToken() },
});
await engine.listen();

const door = new FrontDoor({
	engine: { acceptStream: (stream) => engine.acceptStream(stream), hostedAgents: () => engine.hosted.list() },
	version: ENGINE_VERSION,
	ownerToken: () => state.ownerToken(),
	pair: (code) => state.pair(code),
	...(tls ? { tls } : {}),
	log,
});
const port = await door.listen(Number(process.env.PIOPIO_PORT ?? 8443));
log(`piopio-server ${ENGINE_VERSION} on port ${port} (${tls ? "https" : "http"})${engine.options.faux ? ", faux models" : ""}`);
// Rented from the app (33 §4.1): the Mac made the code and pairs by itself as soon as this answers.
const given = process.env.PIOPIO_PAIRING_CODE;
delete process.env.PIOPIO_PAIRING_CODE;
if (given && state.useGivenCode(given)) log("piopio-server: waiting for the Mac that made this server to pair");
else if (!state.ownerToken()) showCode(tls?.fingerprint);

let stopping = false;
async function shutdown(signal: string) {
	if (stopping) return;
	stopping = true;
	log(`piopio-server: ${signal}, shutting down`);
	await door.close().catch(() => undefined);
	await engine.stop().catch(() => undefined);
	process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
