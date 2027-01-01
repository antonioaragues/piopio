/**
 * The server itself (docs/spec/33), run by `piopio-server serve`'s supervisor (main.ts) as its child: the engine hosting
 * agents behind the front door. It asks the supervisor for a restart (`RESTART_CODE`) after an update or a restore.
 */
import { FactoryEvents } from "../factories/events.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "../git.js";
import { acquireEngineLock } from "../lock.js";
import { logLine } from "../logs.js";
import { enginePaths } from "../paths.js";
import { Engine, ENGINE_VERSION } from "../server.js";
import { FrontDoor } from "./front-door.js";
import { FileSecretStore } from "./secret-store.js";
import { PhoneHost } from "./phones.js";
import { ServerState, showPairingCode } from "./server-state.js";
import { serverTls } from "./tls.js";
import { bindAddress, privateSteps, Tailnet } from "./tailnet.js";
import { findChromium, ServerBrowser } from "./browser.js";
import { serverHome } from "./home.js";
import { backupStream, receiveRestore, restoreReceived } from "./server-data.js";
import { startWorkshop } from "./workshop.js";
import { packWorkshop, unpackWorkshop } from "./workshop-files.js";
import { Workshop } from "../workshop/client.js";
import { WorkshopProjects } from "../workshop/projects.js";
import { bundleVersion, installUpdate, RESTART_CODE } from "./update.js";


const home = serverHome();
const state = new ServerState(home);
// In the Worker's build machine (30 K7) the owner's token is the Worker's own: nobody pairs.
const givenOwner = process.env.PIOPIO_OWNER_TOKEN;
delete process.env.PIOPIO_OWNER_TOKEN;
if (givenOwner && givenOwner.length >= 16) state.setOwner(givenOwner);
/** This server's version, its bundle's own (update.ts): what the Mac compares with its own before an Update. */
const version = bundleVersion(dirname(fileURLToPath(import.meta.url)));


const plain = process.env.PIOPIO_SERVER_HTTP === "1";
const tls = plain ? undefined : serverTls(home, { ...(process.env.PIOPIO_TLS_CERT ? { cert: process.env.PIOPIO_TLS_CERT } : {}), ...(process.env.PIOPIO_TLS_KEY ? { key: process.env.PIOPIO_TLS_KEY } : {}), ...(process.env.PIOPIO_PUBLIC_HOST ? { host: process.env.PIOPIO_PUBLIC_HOST } : {}) });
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

// Where projects and their commands are, apart from the keys (docs/spec/56 SF37). Without it they're here, beside them,
// as before; with a hole in it, no factory runs. Ready before the engine opens any session.
const workshop = process.env.PIOPIO_WORKSHOP === "1" ? await startWorkshop(home, log) : undefined;
if (workshop?.usable) await unpackWorkshop(home, workshop.workshop, log);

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
const inWorkshop = new WorkshopProjects(workshop?.workshop ?? new Workshop(), { mirrors: join(home, "workshop-mirrors"), git: (cwd, args, timeoutMs) => engine.github.git(cwd, args, timeoutMs) });
// Also when it doesn't answer and there are projects in it: what they ask fails there, and never runs here instead.
if (workshop?.usable || engine.projects.list().some((p) => inWorkshop.projectAt(p.path))) engine.useWorkshop(inWorkshop, workshop?.problems ?? ["This server's workshop doesn't answer."]);
await engine.listen();
// Its own browser (33 PS3): Chromium answers the browser_* tools the Mac app answers on a Mac.
const chromium = findChromium();
const browser = chromium ? new ServerBrowser(home, chromium, { noSandbox: process.env.PIOPIO_CHROMIUM_NO_SANDBOX === "1", log }) : undefined;
if (browser) {
	engine.app.addToolServer((call) => browser.tool(call), { browser: true });
	// Live View (33 §19): the owner's Mac watches and takes over this browser.
	engine.liveBrowser = browser;
}
else log("piopio-server: no Chromium here (PIOPIO_CHROMIUM), so conversations here have no browser");

const door: FrontDoor = new FrontDoor({
	engine: { acceptStream: (stream) => engine.acceptStream(stream), hostedAgents: () => engine.hosted.list(), acceptBridge: (socket) => engine.acceptBridge(socket), outside: engine.outside, events: { owns: (path) => FactoryEvents.owns(path), receive: (tracker, factory, headers, body) => engine.factoryEvents.receive(tracker, factory, headers, body) }, ...(engine.serverBridge ? { phones: new PhoneHost(home, engine.serverBridge) } : {}) },
	version,
	ownerToken: () => state.ownerToken(),
	// Update, Back up and Restore from the Mac (33 §18): each ends with the supervisor starting this server again.
	maintenance: {
		update: (body, v) => installUpdate(home, body, v),
		backup: async () => {
			await pause("a backup");
			await packWorkshop(home, inWorkshop.workshop, engine.projects.list().flatMap((p) => inWorkshop.projectAt(p.path) ?? []));
			return backupStream(home, version);
		},
		receiveRestore: (body) => receiveRestore(home, body),
		restore: async () => {
			await pause("a restore");
			log(`piopio-server: restored a backup; what was here is in ${await restoreReceived(home)}`);
		},
		restart: () => void shutdown("restart", RESTART_CODE),
	},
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
log(`piopio-server ${version} on port ${port} (${tls ? "https" : "http"})${engine.options.faux ? ", faux models" : ""}`);
// Rented from the app (33 §4.1): the Mac made the code and pairs by itself as soon as this answers.
const given = process.env.PIOPIO_PAIRING_CODE;
delete process.env.PIOPIO_PAIRING_CODE;
if (given && state.useGivenCode(given)) log("piopio-server: waiting for the Mac that made this server to pair");
else if (!state.ownerToken()) showPairingCode(state, tls?.fingerprint);

/** The engine stopped, the door still open (a backup streams through it); a restart follows. */
let paused: Promise<void> | undefined;
function pause(why?: string): Promise<void> {
	if (why && !paused) log(`piopio-server: pausing for ${why}`);
	paused ??= (async () => {
		browser?.stop();
		workshop?.workshop.close();
		await engine.stop().catch(() => undefined);
	})();
	return paused;
}

let stopping = false;
async function shutdown(signal: string, code = 0) {
	if (stopping) return;
	stopping = true;
	log(`piopio-server: ${signal}, shutting down`);
	await door.close().catch(() => undefined);
	if (code !== RESTART_CODE) tailnet.stop();
	await pause();
	process.exit(code);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
