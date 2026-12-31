#!/usr/bin/env node
/**
 * piopio-engine. Env:
 *   PIOPIO_HOME                 data folder (default ~/Library/Application Support/Piopio)
 *   PIOPIO_FAUX=1               use the scripted echo model instead of OpenRouter
 *   PIOPIO_ALLOW_ENV_SECRETS=1  let OPENROUTER_API_KEY from the environment answer secret requests
 *   PIOPIO_SECRETS_HELPER       piopio-secrets in Piopio.app, read with no app connected (secrets.ts; the launcher sets it)
 *   PIOPIO_SIM                  piopio-sim in Piopio.app, touches the iOS simulator (tools/simulator-input.ts; the app and launcher set it)
 *   PIOPIO_PI_SESSION_DIR / PIOPIO_PI_AGENT_DIR   override pi's folders (tests)
 */
import { mkdirSync } from "node:fs";
import { getCompileCacheDir } from "node:module";
import { join } from "node:path";
import { widenedPath } from "./command-path.js";
import { acquireEngineLock } from "./lock.js";
import { ENV_FALLBACK } from "./secrets.js";
import { logLine, rotateLog } from "./logs.js";
import { Engine, type ConnectorEndpoints } from "./server.js";
import { enginePaths } from "./paths.js";

// Imports are evaluated before the first statement: this is how long loading the engine's code took, from the process's
// start (the "Startup:" lines in engine.log).
const codeLoaded = performance.now();
// The launcher's compile cache is for this process: the commands, agents and servers it starts don't write into it.
const compileCache = getCompileCacheDir();
delete process.env.NODE_COMPILE_CACHE;
// Opened from Finder, the app hands a short PATH: with it, `codex` can't start its `node` and `gh` isn't found.
process.env.PATH = widenedPath(process.env.PATH);

const paths = enginePaths();
// Before anything opens a file in the folder: a second engine stops here, not after its migrations ran.
mkdirSync(paths.home, { recursive: true, mode: 0o700 });
const release = await acquireEngineLock(paths.lockFile, paths.socket).catch((error: unknown) => {
	process.stderr.write(logLine(`piopio-engine: ${error instanceof Error ? error.message : String(error)}`));
	process.exit(1);
});
process.on("exit", () => release());

// The log the app or the launcher opened for our stderr: rotated at start and once an hour, each line with its time.
const logFile = join(paths.logsDir, "engine.log");
rotateLog(logFile);
setInterval(() => rotateLog(logFile), 3600_000).unref();
const log = (line: string) => void process.stderr.write(logLine(line));
log(`Startup: code loaded at ${Math.round(codeLoaded)} ms (compile cache ${compileCache ? "on" : "off"})`);
// Every process the engine starts (coding agents, commands, MCP servers) inherits this: `piopio mcp` refuses to run
// under it, so an agent Piopio runs can't loop back into Piopio as an outside agent (docs/spec/41 PM8).
process.env.PIOPIO_ENGINE_CHILD = "1";

const engine = new Engine({
	onShutdown: () => void shutdown("backup or restore"),
	paths,
	log,
	faux: process.env.PIOPIO_FAUX === "1",
	remoteCatalog: process.env.PIOPIO_FAUX !== "1",
	...(process.env.PIOPIO_PI_SESSION_DIR ? { piSessionDir: process.env.PIOPIO_PI_SESSION_DIR } : {}),
	...(process.env.PIOPIO_PI_AGENT_DIR ? { piAgentDir: process.env.PIOPIO_PI_AGENT_DIR } : {}),
	// Dev and captures with the scripted model only: point connected apps at a fake server (JSON, see ConnectorEndpoints).
	...(process.env.PIOPIO_FAUX === "1" && process.env.PIOPIO_CONNECTOR_ENDPOINTS ? { connectorEndpoints: JSON.parse(process.env.PIOPIO_CONNECTOR_ENDPOINTS) as ConnectorEndpoints } : {}),
});
// Keys the dev fallback read from the environment (PIOPIO_ALLOW_ENV_SECRETS) stay the engine's: the commands, agents and
// servers it starts don't inherit them (evals: secret-not-shown).
for (const envName of Object.values(ENV_FALLBACK)) delete process.env[envName];
// The broker holds the secrets helper's path now; the commands and agents the engine starts don't need to be told where
// it is. (They can't use it either: run from inside a sandbox it refuses, apps/mac/Sources/PiopioKit/SecretsHelper.swift.)
delete process.env.PIOPIO_SECRETS_HELPER;

let stopping = false;
async function shutdown(signal: string) {
	if (stopping) return;
	stopping = true;
	process.stderr.write(logLine(`piopio-engine: ${signal}, shutting down`));
	await engine.stop().catch(() => undefined);
	process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await engine.listen().catch((error: unknown) => {
	process.stderr.write(logLine(`piopio-engine: ${error instanceof Error ? error.message : String(error)}`));
	process.exit(1);
});
