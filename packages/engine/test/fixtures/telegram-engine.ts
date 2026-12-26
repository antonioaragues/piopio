/** An engine in a process of its own, for telegram-restart.test.ts to kill: its Telegram is the test's (TELEGRAM_API). */
import { join } from "node:path";
import { enginePaths } from "../../src/paths.js";
import { Engine } from "../../src/server.js";

const home = process.env.PIOPIO_HOME!;
const api = process.env.TELEGRAM_API!;
const engine = new Engine({
	paths: enginePaths(home),
	faux: true,
	piSessionDir: join(home, "pi-sessions"),
	piAgentDir: join(home, "pi-agent"),
	trashDir: join(home, "trash"),
	agentsDir: join(home, "Agents"),
	hooksPort: 0,
	log: (line) => console.error(line),
	telegram: { fetch: ((url: string, init?: RequestInit) => fetch(url.replace("https://api.telegram.org", api), init)) as typeof fetch, pollSeconds: 0, retryMs: 50 },
});
await engine.listen();
console.log("listening");
