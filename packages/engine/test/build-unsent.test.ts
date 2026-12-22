/**
 * A Build conversation nobody has written in: pi names its file at once and makes it with the first message. The
 * catalog keeps that name, so a backup has to do without the file (BackupArchive), and it still works after a restart.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { Snapshot } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

let running: { engine: Engine; client: TestClient } | undefined;

async function start(home: string) {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "..", "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	return (running = { engine, client });
}

async function stop() {
	running?.client.close();
	await running?.engine.stop();
	running = undefined;
}

afterEach(stop);

test("an unsent Build conversation names a file that isn't there, and is written in its own folder after a restart", async () => {
	const home = join(mkdtempSync(join(tmpdir(), "piopio-unsent-")), "home");
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-unsent-project-")));
	const first = await start(home);
	const { ref } = await first.client.call("sessions.create", { kind: "build", cwd: folder });
	await first.client.call("sessions.open", { ref });
	await stop();

	const entry = (JSON.parse(readFileSync(join(home, "sessions.json"), "utf8")) as { ref: { id: string }; sessionFile?: string }[]).find((e) => e.ref.id === ref.id);
	expect(entry?.sessionFile).toBeTruthy();
	expect(existsSync(entry!.sessionFile!)).toBe(false);

	const second = await start(home);
	second.engine.hub.faux!.setResponses([fauxAssistantMessage("Hello.")]);
	await second.client.call("sessions.submit", { ref, input: { text: "Hi" } });
	await expect.poll(async () => ((await second.client.call("sessions.open", { ref })) as Snapshot).items.some((i) => i.kind === "assistant" && i.status === "done"), { timeout: 10_000 }).toBe(true);
	const header = JSON.parse(readFileSync(entry!.sessionFile!, "utf8").split("\n")[0]!) as { cwd: string };
	expect(header.cwd).toBe(folder);
});
