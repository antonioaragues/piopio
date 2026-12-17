/** A conversation whose model left the catalog (retired on OpenRouter, 2026-12-17): it can still change model and go on. */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Snapshot } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];

async function start(): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-gone-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	const ctx = { engine, client };
	open.push(ctx);
	return ctx;
}

afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

test("a thread on a model that's gone: opening it fails, and it changes model and answers", async () => {
	const a = await start();
	const { ref } = await a.client.call("sessions.create", { kind: "thread", model: { provider: "faux", id: "gone-1" } });
	await expect(a.client.call("sessions.subscribe", { ref })).rejects.toMatchObject({ message: "Unknown model faux/gone-1" });
	await a.client.call("sessions.configure", { ref, model: { provider: "faux", id: "faux-1" } });
	await a.client.call("sessions.submit", { ref, input: { text: "hello" } });
	let s: Snapshot | undefined;
	for (let i = 0; i < 100 && !s?.items.some((x) => x.kind === "assistant"); i++) {
		await new Promise((r) => setTimeout(r, 50));
		s = await a.client.call("sessions.open", { ref });
	}
	expect(s?.items.map((x) => x.kind)).toEqual(["user", "assistant"]);
	expect(s?.state.model).toEqual({ provider: "faux", id: "faux-1" });
});
