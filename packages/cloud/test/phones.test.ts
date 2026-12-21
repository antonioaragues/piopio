/** A phone through your Cloudflare Worker (docs/spec/57 PP-1): the same journey as through a server, in Miniflare. */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, test } from "vitest";
import { enginePaths } from "../../engine/src/paths.js";
import { Engine } from "../../engine/src/server.js";
import { TestClient } from "../../engine/test/client.js";
import { pairing, removedAway, until, using } from "../../engine/test/phone-journey.js";

const TOKEN = "pp1-test-owner-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };
let mf: Miniflare;
let mac: Engine;
let app: TestClient;

beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true }, CHAT: { className: "ChatDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "400" },
		}),
	);
	const base = (await mf.ready).href.replace(/\/$/, "");
	const home = mkdtempSync(join(tmpdir(), "piopio-pp1-"));
	const paths = enginePaths(home);
	mac = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await mac.listen();
	app = await TestClient.connect(paths.socket);
	await app.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	await app.call("cloud.connect", { url: base, token: TOKEN });
	await until(() => mac.bridge.status, (s) => s === "connected");
}, 60_000);

afterAll(async () => {
	app?.close();
	await mac?.stop();
	await mf?.dispose();
});

test("a phone pairs, uses the Mac through your Worker, and is removed", { timeout: 60_000 }, async () => {
	const setup = { mac, app, cloud: "Cloudflare" };
	await using(setup, await pairing(setup));
	await removedAway(setup);
});
