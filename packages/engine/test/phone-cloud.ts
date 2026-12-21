/** Your own server and a Mac paired with it, both real but for the model: what a phone is tried against (docs/spec/57). */
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FrontDoor } from "../src/host/front-door.js";
import { PhoneHost } from "../src/host/phones.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import { ServerState } from "../src/host/server-state.js";
import { serverTls } from "../src/host/tls.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";
import { until } from "./phone-journey.js";

const engineFor = (home: string, host?: ConstructorParameters<typeof Engine>[0]["host"]) =>
	new Engine({ paths: enginePaths(home), faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, ...(host ? { host } : {}) });

export type PhoneCloud = { mac: Engine; app: TestClient; macHome: string; cert: string; server: Engine; close(): Promise<void> };

/** `address`: where the server listens, for a phone that isn't on this machine. */
export async function phoneCloud(address = "127.0.0.1"): Promise<PhoneCloud> {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-phones-server-")));
	const state = new ServerState(home);
	const server = engineFor(home, { secrets: new FileSecretStore(home), ownerToken: () => state.ownerToken() });
	await server.listen();
	const tls = serverTls(home, { host: address });
	const door = new FrontDoor({
		engine: { acceptStream: (s) => server.acceptStream(s), hostedAgents: () => server.hosted.list(), acceptBridge: (s) => server.acceptBridge(s), phones: new PhoneHost(home, server.serverBridge!) },
		version: "test",
		ownerToken: () => state.ownerToken(),
		pair: (code) => state.pair(code),
		tls,
		// The journey tries many bad codes from one address.
		limits: { failures: 100, windowMs: 60_000, lockMs: 60_000 },
	});
	const url = `https://${address}:${await door.listen(0, address)}`;
	const macHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-phones-mac-")));
	const mac = engineFor(macHome);
	await mac.listen();
	const app = await TestClient.connect(enginePaths(macHome).socket);
	app.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	await app.call("engine.hello", { token: readFileSync(enginePaths(macHome).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	await app.call("cloud.pair", { url, code: state.newCode().code });
	await until(() => mac.bridge.status, (s) => s === "connected");
	return { mac, app, macHome, cert: tls.cert, server, close: async () => { app.close(); await mac.stop(); await door.close(); await server.stop(); } };
}
