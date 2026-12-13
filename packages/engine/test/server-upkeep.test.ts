/**
 * Your own server's upkeep from the Mac (docs/spec/33 §18): Update sends the Mac's server bundle when the server runs
 * another version, and the server restarts on it (or goes back when it can't start it); Back up streams its data to an
 * encrypted file on the Mac; Restore puts it back, keeping the server's identity, so the Mac stays paired. Both engines
 * are real, the server behind its TLS front door; its supervisor's restart happens in this process (the supervisor
 * itself, and the backup's encryption, are tested on their own below).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { FrontDoor } from "../src/host/front-door.js";
import { openStream, sealStream } from "../src/host/sealed.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import { backupStream, receiveRestore, restoreReceived } from "../src/host/server-data.js";
import { ServerState } from "../src/host/server-state.js";
import { serverTls } from "../src/host/tls.js";
import { bundleVersion, failUpdate, installedUpdate, installUpdate } from "../src/host/update.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

let serverHome: string;
let server: Engine;
let door: FrontDoor;
let state: ServerState;
let mac: Engine;
let client: TestClient;
let url: string;
let bundleDir: string;
/** What this "process" runs: the built-in version until it restarts on an update. */
let running = "0.9.0-builtin";
/** When this "process" started: a restart changes it, as a new process would. */
let startedAt = new Date().toISOString();
/** Whether a restart on a new update starts (the supervisor sets a failing one aside). */
let updateStarts = true;
const restarts: string[] = [];

const engineFor = (home: string, host?: ConstructorParameters<typeof Engine>[0]["host"], cloud?: ConstructorParameters<typeof Engine>[0]["cloud"]) =>
	new Engine({ paths: enginePaths(home), faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, ...(host ? { host } : {}), ...(cloud ? { cloud } : {}) });

const startServer = async () => {
	server = engineFor(serverHome, { secrets: new FileSecretStore(serverHome), ownerToken: () => state.ownerToken() });
	await server.listen();
};

/** As the supervisor does: the server process ends, and starts again on the installed update (or sets it aside). */
async function restart(why: string): Promise<void> {
	restarts.push(why);
	await server.stop().catch(() => undefined);
	await new Promise((r) => setTimeout(r, 5));
	startedAt = new Date().toISOString();
	const update = installedUpdate(serverHome);
	if (update && update.version !== running) {
		if (updateStarts) running = update.version;
		else failUpdate(serverHome);
	}
	await startServer();
}

beforeAll(async () => {
	serverHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-upkeep-server-")));
	state = new ServerState(serverHome);
	await startServer();
	let paused = false;
	door = new FrontDoor({
		engine: { acceptStream: (s) => server.acceptStream(s), hostedAgents: () => server.hosted.list() },
		version: () => running,
		startedAt: () => startedAt,
		ownerToken: () => state.ownerToken(),
		pair: (code) => state.pair(code),
		tls: serverTls(serverHome, { host: "127.0.0.1" }),
		// As serve.ts wires it, with this test's restart.
		maintenance: {
			update: (body, v) => installUpdate(serverHome, body, v),
			backup: async () => {
				paused = true;
				await server.stop();
				return backupStream(serverHome, running);
			},
			receiveRestore: (body) => receiveRestore(serverHome, body),
			restore: async () => {
				paused = true;
				await server.stop();
				await restoreReceived(serverHome);
			},
			restart: () => {
				void restart(paused ? "after a backup or restore" : "on an update");
				paused = false;
			},
		},
	});
	url = `https://127.0.0.1:${await door.listen(0, "127.0.0.1")}`;

	// The server bundle in this "app": what Update sends.
	bundleDir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-upkeep-bundle-")));
	for (const [file, body] of [["server.js", "// the server, version two"], ["package.json", '{"type":"module"}'], ["node_modules/x.wasm", "wasm"], ["main.js", "// the app's engine"]]) {
		mkdirSync(join(bundleDir, file, ".."), { recursive: true });
		writeFileSync(join(bundleDir, file), body);
	}
	const macHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-upkeep-mac-")));
	mac = engineFor(macHome, undefined, { serverBundle: { dir: bundleDir }, rent: { retryMs: 50, waitMs: 5_000 } } as never);
	await mac.listen();
	client = await TestClient.connect(enginePaths(macHome).socket);
	client.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	await client.call("engine.hello", { token: readFileSync(enginePaths(macHome).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	await client.call("cloud.pair", { url, code: state.newCode().code });
}, 60_000);

afterAll(async () => {
	client?.close();
	await mac?.stop();
	await door?.close();
	await server?.stop();
});

test("Update sends the Mac's server bundle when the server runs another version, and it restarts on it", async () => {
	const version = bundleVersion(bundleDir);
	expect(version).toMatch(/^dev-[0-9a-f]{12}$/);
	await client.call("cloud.update");
	// Installed in the server's data folder: the server, not the app's engine.
	const update = installedUpdate(serverHome)!;
	expect(update.version).toBe(version);
	expect(["server.js", "node_modules/x.wasm"].map((f) => existsSync(join(update.dir, f)))).toEqual([true, true]);
	expect(existsSync(join(update.dir, "main.js"))).toBe(false);
	expect(restarts).toEqual(["on an update"]);
	expect(await client.call("cloud.status")).toMatchObject({ connected: true, kind: "server", version, reachable: true });

	// Already on it: nothing is sent, and nothing restarts.
	await client.call("cloud.update");
	expect(restarts).toHaveLength(1);
});

test("an update that can't start: the server goes back to the version before, and Update says so", async () => {
	writeFileSync(join(bundleDir, "server.js"), "// the server, version three (broken)");
	const broken = bundleVersion(bundleDir);
	updateStarts = false;
	const before = running;
	await expect(client.call("cloud.update")).rejects.toThrow(new RegExp(`couldn't start Piopio ${broken}, so it went back to ${before}`));
	// Set aside; the one before is current again.
	expect(installedUpdate(serverHome)!.version).toBe(before);
	expect(readFileSync(join(serverHome, "engine/failed/VERSION"), "utf8").trim()).toBe(broken);
	updateStarts = true;
});

test("Back up and Restore: encrypted on the Mac, put back on the server, which stays paired with its keys", async () => {
	// Something on the server worth keeping: an agent moved up, and a file of its own.
	const { ref } = await client.call<{ ref: { kind: "agent"; id: string } }>("agents.create", { name: "Keeper", owner: "Ana", model: { provider: "faux", id: "faux-1" } });
	await client.call("agents.move", { ref, to: "cloud" });
	writeFileSync(join(serverHome, "notes.txt"), "Kept on the server: Bilbao\n");
	const ownerBefore = state.ownerToken();
	const certBefore = readFileSync(join(serverHome, "tls-cert.pem"), "utf8");

	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-upkeep-backups-")));
	const file = join(dir, "server.piopioserver");
	await expect(client.call("cloud.backup", { path: file, password: "short" })).rejects.toThrow(/at least 8 characters/);
	const made = await client.call<{ path: string; bytes: number }>("cloud.backup", { path: file, password: "correct horse battery" });
	expect(made).toMatchObject({ path: file });
	expect(made.bytes).toBeGreaterThan(100);
	// Nothing readable in it.
	const raw = readFileSync(file);
	expect(raw.subarray(0, 21).toString()).toBe("PIOPIO-SERVER-BACKUP\n");
	expect(raw.includes(Buffer.from("Bilbao"))).toBe(false);
	expect(restarts.at(-1)).toBe("after a backup or restore");
	await expect(client.call("cloud.status")).resolves.toMatchObject({ connected: true, reachable: true });

	// The server changes; a wrong password touches nothing there.
	writeFileSync(join(serverHome, "notes.txt"), "Changed later\n");
	const restartsBefore = restarts.length;
	await expect(client.call("cloud.restore", { path: file, password: "wrong password!" })).rejects.toThrow(/password is wrong/);
	expect(readFileSync(join(serverHome, "notes.txt"), "utf8")).toBe("Changed later\n");
	expect(restarts).toHaveLength(restartsBefore);

	const status = await client.call<{ connected: boolean; agents: { id: string }[] }>("cloud.restore", { path: file, password: "correct horse battery" });
	expect(readFileSync(join(serverHome, "notes.txt"), "utf8")).toBe("Kept on the server: Bilbao\n");
	// What it had is kept aside; its identity is its own still, so the Mac is still paired, and it has its key.
	const aside = readdirSync(serverHome).find((n) => n.startsWith(".before-restore-"))!;
	expect(readFileSync(join(serverHome, aside, "notes.txt"), "utf8")).toBe("Changed later\n");
	expect(state.ownerToken()).toBe(ownerBefore);
	expect(readFileSync(join(serverHome, "tls-cert.pem"), "utf8")).toBe(certBefore);
	expect(status).toMatchObject({ connected: true, agents: [expect.objectContaining({ id: ref.id })] });
	expect(server.hosted.list().map((a) => a.id)).toEqual([ref.id]);
	expect(await new FileSecretStore(serverHome).get("provider.openrouter.apiKey")).toBe("sk-or-test-not-a-real-key");
}, 60_000);

test("a backup holds the data, never the server's identity or secrets", async () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-upkeep-data-")));
	for (const f of ["server.json", "tls-key.pem", "secrets.enc", "secrets.key", "engine.sock", "catalog.json"]) writeFileSync(join(home, f), f);
	mkdirSync(join(home, "engine/current"), { recursive: true });
	mkdirSync(join(home, "Agents/engine"), { recursive: true });
	writeFileSync(join(home, "Agents/engine/server.json"), "an agent's own file, named like the server's");
	const chunks: Buffer[] = [];
	await pipeline(backupStream(home, "test"), new Writable({ write: (c, _e, done) => (chunks.push(c), done()) }));
	const tgz = join(home, "..", `${home.split("/").pop()}.tgz`);
	writeFileSync(tgz, Buffer.concat(chunks));
	const names = spawnSync("tar", ["-tzf", tgz], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).map((n) => n.replace(/\/$/, ""));
	expect(names).toEqual(expect.arrayContaining(["piopio-server-backup.json", "catalog.json", "Agents/engine/server.json"]));
	expect(names.filter((n) => ["server.json", "tls-key.pem", "secrets.enc", "secrets.key", "engine.sock", "engine", "engine/current"].includes(n))).toEqual([]);
	// And a restore never puts one back, whatever the archive holds.
	const other = realpathSync(mkdtempSync(join(tmpdir(), "piopio-upkeep-other-")));
	writeFileSync(join(other, "server.json"), "mine");
	const forged = join(other, "..", `${other.split("/").pop()}-forged.tgz`);
	writeFileSync(join(home, "piopio-server-backup.json"), "{}");
	spawnSync("tar", ["-czf", forged, "-C", home, "piopio-server-backup.json", "server.json", "catalog.json"]);
	await receiveRestore(other, Readable.from(readFileSync(forged)));
	await restoreReceived(other);
	expect(readFileSync(join(other, "server.json"), "utf8")).toBe("mine");
	expect(readFileSync(join(other, "catalog.json"), "utf8")).toBe("catalog.json");
	// Not a backup: refused before anything moves.
	const plain = join(other, "..", `${other.split("/").pop()}-plain.tgz`);
	spawnSync("tar", ["-czf", plain, "-C", home, "catalog.json"]);
	await expect(receiveRestore(other, Readable.from(readFileSync(plain)))).rejects.toThrow(/isn't a backup of a Piopio server/);
});

test("the backup's encryption: round trip, a wrong password, and a file cut short", async () => {
	const data = Buffer.alloc(3 * 1024 * 1024 + 123, 7);
	const sealedChunks: Buffer[] = [];
	await pipeline(Readable.from([data]), await sealStream("a good password"), new Writable({ write: (c, _e, done) => (sealedChunks.push(c), done()) }));
	const sealed = Buffer.concat(sealedChunks);
	const open = async (bytes: Buffer, password: string) => {
		const out: Buffer[] = [];
		await pipeline(Readable.from([bytes]), openStream(password), new Writable({ write: (c, _e, done) => (out.push(c), done()) }));
		return Buffer.concat(out);
	};
	expect((await open(sealed, "a good password")).equals(data)).toBe(true);
	await expect(open(sealed, "not the password")).rejects.toThrow(/password is wrong/);
	await expect(open(sealed.subarray(0, sealed.length - 100), "a good password")).rejects.toThrow(/cut off or damaged/);
	const flipped = Buffer.from(sealed);
	flipped[sealed.length - 40]! ^= 1;
	await expect(open(flipped, "a good password")).rejects.toThrow(/damaged/);
});

test("the supervisor restarts the server when it asks, and sets aside an update that can't start", () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-upkeep-supervisor-")));
	const log = join(home, "log");
	// The built-in server: runs, then stops for good.
	const builtin = join(home, "builtin.mjs");
	writeFileSync(builtin, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(log)}, "builtin\\n"); process.exit(0);`);
	// The update: asks for a restart once, then fails at its start.
	mkdirSync(join(home, "engine/current"), { recursive: true });
	writeFileSync(join(home, "engine/current/VERSION"), "2.0.0-test\n");
	writeFileSync(join(home, "engine/current/server.js"), `import { appendFileSync, existsSync, writeFileSync } from "node:fs"; appendFileSync(${JSON.stringify(log)}, "update\\n"); const again = ${JSON.stringify(join(home, "again"))}; if (!existsSync(again)) { writeFileSync(again, ""); process.exit(75); } process.exit(3);`);
	const update = fileURLToPath(new URL("../dist/host/update.js", import.meta.url));
	const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import { supervise } from ${JSON.stringify(update)}; await supervise({ home: ${JSON.stringify(home)}, entry: ${JSON.stringify(builtin)}, log: () => {} });`], { encoding: "utf8", timeout: 30_000 });
	expect(r.status).toBe(0);
	expect(readFileSync(log, "utf8")).toBe("update\nupdate\nbuiltin\n");
	expect(existsSync(join(home, "engine/current"))).toBe(false);
	expect(readFileSync(join(home, "engine/failed/VERSION"), "utf8").trim()).toBe("2.0.0-test");
});
