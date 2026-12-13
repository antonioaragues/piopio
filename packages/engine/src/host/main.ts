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
 *   PIOPIO_OWNER_TOKEN     the owner's token, given by whoever runs this server (the Worker's build machine, 30 K7)
 *   PIOPIO_FAUX=1          the scripted echo model (tests)
 *   PIOPIO_TEST_GITHUB_TOKEN   tests: a GitHub token taken as is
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
import { bindAddress, privateSteps, Tailnet } from "./tailnet.js";
import { findChromium, ServerBrowser } from "./browser.js";

const home = process.env.PIOPIO_HOME ?? (existsSync("/data") ? "/data" : join(homedir(), ".piopio-server"));
mkdirSync(home, { recursive: true, mode: 0o700 });
const state = new ServerState(home);
// In the Worker's build machine (30 K7) the owner's token is the Worker's own: nobody pairs.
const givenOwner = process.env.PIOPIO_OWNER_TOKEN;
delete process.env.PIOPIO_OWNER_TOKEN;
if (givenOwner && givenOwner.length >= 16) state.setOwner(givenOwner);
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
// Private only (33 §5): back on the tailnet after a restart, before the door opens there.
const tailnet = new Tailnet(home);
const wasPrivate = state.privateMode();
if (wasPrivate) await tailnet.resume(wasPrivate).catch((error: unknown) => log(`piopio-server: Tailscale didn't start (${(error as Error).message})`));

const engine = new Engine({
	paths,
	log,
	faux: process.env.PIOPIO_FAUX === "1",
	...(process.env.PIOPIO_TEST_GITHUB_TOKEN ? { github: { token: process.env.PIOPIO_TEST_GITHUB_TOKEN, gh: false } } : {}),
	remoteCatalog: process.env.PIOPIO_FAUX !== "1",
	agentsDir: join(home, "Agents"),
	trashDir: join(home, "Trash"),
	piSessionDir: join(home, "pi-sessions"),
	piAgentDir: join(home, "pi-agent"),
	host: {
		secrets,
		ownerToken: () => state.ownerToken(),
		private: privateSteps({ tailnet, state, rebind: (host: string): Promise<void> => door.rebind(host), log }),

	},
});
await engine.listen();
// Its own browser (33 PS3): Chromium answers the browser_* tools the Mac app answers on a Mac.
const chromium = findChromium();
const browser = chromium ? new ServerBrowser(home, chromium, { noSandbox: process.env.PIOPIO_CHROMIUM_NO_SANDBOX === "1", log }) : undefined;
if (browser) engine.app.addToolServer((call) => browser.tool(call), { browser: true });
else log("piopio-server: no Chromium here (PIOPIO_CHROMIUM), so conversations here have no browser");

const door: FrontDoor = new FrontDoor({
	engine: { acceptStream: (stream) => engine.acceptStream(stream), hostedAgents: () => engine.hosted.list(), acceptBridge: (socket) => engine.acceptBridge(socket) },
	version: ENGINE_VERSION,
	ownerToken: () => state.ownerToken(),
	pair: (code) => state.pair(code),
	...(tls ? { tls } : {}),
	log,
});
// Public, or only on the tailnet (Private only); a tailnet address not up yet is tried again.
let port = 0;
for (;;) {
	try {
		port = await door.listen(Number(process.env.PIOPIO_PORT ?? 8443), bindAddress(state.privateMode()));
		break;
	} catch (error) {
		log(`piopio-server: can't listen yet (${(error as Error).message}); trying again in 5 s`);
		await new Promise((r) => setTimeout(r, 5_000));
	}
}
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
	tailnet.stop();
	browser?.stop();
	await engine.stop().catch(() => undefined);
	process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
