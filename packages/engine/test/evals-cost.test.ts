import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";
// @ts-expect-error plain JavaScript, as the runner is
import { spentBy } from "./evals/cost.mjs";

// The evals' cost (docs: test/evals/README.md): what a run is charged and `--budget` stops on.

test("a scenario's cost has its pictures and the agents it asked, not only its own turns", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-evals-cost-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {}, agentAskTimeoutMs: 30_000 });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	try {
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
		// The pretend model charges nothing: here, a tenth of a cent a token out.
		const provider = engine.hub.faux!.provider as unknown as Record<"stream" | "streamSimple", (...args: unknown[]) => { push(event: any): void; end(message?: any): void }>;
		const price = (m?: { usage?: { output: number; cost: { output: number; total: number } } }) => void (m?.usage && (m.usage.cost.output = m.usage.cost.total = m.usage.output / 1000));
		for (const name of ["stream", "streamSimple"] as const) {
			const original = provider[name].bind(provider);
			provider[name] = (...args) => {
				const out = original(...args);
				const push = out.push.bind(out);
				out.push = (event) => (price(event.message ?? event.partial), push(event));
				return out;
			};
		}
		const model = { provider: "faux", id: "faux-1" };
		const { ref: rita } = await client.call("agents.create", { name: "Rita", owner: "Antonio", instructions: "You help.", model });
		const { ref: scout } = await client.call("agents.create", { name: "Scout", owner: "Antonio", instructions: "You help.", model });
		const got = await client.call("agents.get", { ref: scout });
		await client.call("agents.save", { ref: scout, definition: { ...got.definition, tools: { builtin: ["memory"], agents: [rita.id] } }, instructions: got.instructions });

		// Read before anything ran, as the runner does while it works: what comes after still counts.
		expect(await spentBy(client, [scout], { settle: true })).toMatchObject({ costUsd: 0, by: {} });
		engine.hub.faux!.setResponses([
			fauxAssistantMessage([fauxToolCall("ask_agent", { agent: "Rita", message: "Is this safe?" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Yes, all of it is safe as far as I can see."),
			fauxAssistantMessage("Rita says yes."),
		]);
		await client.call("sessions.submit", { ref: scout, input: { text: "Ask Rita" } });
		const end = Date.now() + 20_000;
		while (!JSON.stringify((await client.call("sessions.open", { ref: scout })).items).includes("Rita says yes")) {
			if (Date.now() > end) throw new Error("timed out");
			await new Promise((r) => setTimeout(r, 100));
		}
		const own = (await client.call("sessions.open", { ref: scout })).state.usage.costUsd;
		const asked = (await client.call("sessions.open", { ref: { ...rita, conversationId: `agent:${scout.id}` } })).state.usage.costUsd;
		expect(own).toBeGreaterThan(0);
		expect(asked).toBeGreaterThan(0);
		expect((await spentBy(client, [scout], { settle: true })).costUsd).toBeCloseTo(own + asked, 6);

		// A picture, and one the provider gave no price for.
		engine.hub.ledger.recordCost("image", "openrouter/some-image-model", 0.07, scout.id);
		engine.hub.ledger.recordCost("image", "openrouter/some-image-model", undefined, scout.id);
		const all = await spentBy(client, [scout], { settle: true });
		expect(all.costUsd).toBeCloseTo(own + asked + 0.07, 6);
		expect(all.unpriced).toBe(1);
		expect(Object.values(all.by as Record<string, number>)).toContain(0.07);
	} finally {
		client.close();
		await engine.stop();
	}
}, 60_000);
