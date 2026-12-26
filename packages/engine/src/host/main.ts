#!/usr/bin/env node
/**
 * piopio-server (docs/spec/33): the engine on a machine you rent or have, hosting agents for your Mac, behind the
 * Worker's routes. The image runs it; so can any machine with Node.
 *
 *   piopio-server          serves (prints a pairing code while it has no owner)
 *   piopio-server pair     a new pairing code (pairing again replaces the Mac that paired before)
 *   piopio-server version
 *   piopio-server workshop runs the projects' commands in the server's second container (docs/spec/56 SF37)
 *
 * Serving, this process is a small supervisor (update.ts): the server runs as its child (serve.ts), on the update the
 * Mac installed when there is one, and starts again when it asks to (after an update or a restore).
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
import { fileURLToPath } from "node:url";
import { logLine } from "../logs.js";
import { ENGINE_VERSION } from "../version.js";
import { serverHome } from "./home.js";
import { ServerState, showPairingCode } from "./server-state.js";
import { serverTls } from "./tls.js";
import { supervise } from "./update.js";

const say = (line: string) => void process.stdout.write(`${line}\n`);
const command = process.argv[2];
if (command === "version") {
	say(ENGINE_VERSION);
	process.exit(0);
}
if (command === "pair") {
	const home = serverHome();
	const plain = process.env.PIOPIO_SERVER_HTTP === "1";
	const tls = plain ? undefined : serverTls(home, { ...(process.env.PIOPIO_TLS_CERT ? { cert: process.env.PIOPIO_TLS_CERT } : {}), ...(process.env.PIOPIO_TLS_KEY ? { key: process.env.PIOPIO_TLS_KEY } : {}), ...(process.env.PIOPIO_PUBLIC_HOST ? { host: process.env.PIOPIO_PUBLIC_HOST } : {}) });
	showPairingCode(new ServerState(home), tls?.fingerprint);
	process.exit(0);
}
if (command === "workshop") {
	const { WorkshopService } = await import("../workshop/service.js");
	await new WorkshopService({ work: "/work" }).listen();
	process.stderr.write(logLine(`piopio-server ${ENGINE_VERSION}: the workshop is ready`));
	await new Promise(() => {});
}
if (command && command !== "serve") {
	process.stderr.write(`piopio-server: unknown command “${command}”. Use serve, pair, version or workshop.\n`);
	process.exit(2);
}
if (process.env.PIOPIO_SERVER_CHILD === "1") await import("./serve.js");
else await supervise({ home: serverHome(), entry: fileURLToPath(import.meta.url), log: (line) => void process.stderr.write(logLine(line)) });
