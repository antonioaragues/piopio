/**
 * A cloud agent's conversation draws what the Mac's does (30 §13's first gap, closed 2026-12-12): the approval it asks
 * for shows as a card in its chat until answered, what its tools changed shows as a result card whose Undo works, and
 * its runs show as lines in the owner's conversation. Both hosts draw with `@piopio/runtime`'s view.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TimelineItem } from "@piopio/protocol";
import { newDefinition } from "@piopio/runtime";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { WsClient } from "./client.js";

const TOKEN = "conversation-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };

let mf: Miniflare;
let base: URL;
const clients: WsClient[] = [];

beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "200", PIOPIO_TEST_HOOKS: "1" },
		}),
	);
	base = await mf.ready;
});

afterAll(async () => {
	for (const c of clients) c.close();
	await mf?.dispose();
});

async function connect(agent: string): Promise<WsClient> {
	const client = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=${agent}`, TOKEN);
	clients.push(client);
	await client.call("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" });
	return client;
}

/** The conversation's items as a client following its events has them. */
function follow(c: WsClient, subscriptionId: string, snapshot: { items: TimelineItem[] }) {
	const items = new Map(snapshot.items.map((i) => [i.id, i]));
	let seen = 0;
	const read = () => {
		for (const n of c.events.slice(seen)) {
			seen++;
			if (n.subscriptionId !== subscriptionId) continue;
			for (const e of n.events) {
				if (e.type === "resnapshot") {
					items.clear();
					for (const i of e.snapshot.items) items.set(i.id, i);
				} else if (e.type === "item.added" || e.type === "item.updated") items.set(e.item.id, e.item);
				else if (e.type === "item.removed") items.delete(e.itemId);
			}
		}
		return [...items.values()];
	};
	return async <T extends TimelineItem>(predicate: (item: TimelineItem) => boolean, what: string): Promise<T> => {
		for (let i = 0; i < 200; i++) {
			const found = read().find(predicate);
			if (found) return found as T;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error(`no ${what} in ${JSON.stringify(read().map((i) => i.kind))}`);
	};
}

describe("a cloud agent's conversation", () => {
	test("an approval shows in its chat; approved, the change shows as a card whose Undo works", async () => {
		const id = "agt_convtest";
		const made = newDefinition({ id, slug: "helper", name: "Helper", owner: "Ana", model: "faux:echo", template: "personal-assistant" });
		const definition = { ...made.definition, policies: { ...made.definition.policies, requireApproval: ["remember"] } };
		const c = await connect(id);
		const ref = { kind: "agent" as const, id };
		await c.call("agents.deploy", { ref, definition, instructions: made.instructions });

		const sub = await c.call<{ subscriptionId: string; snapshot: { items: TimelineItem[] } }>("sessions.subscribe", { ref });
		const find = follow(c, sub.subscriptionId, sub.snapshot);
		await c.call("sessions.submit", { ref, input: { text: '/call remember {"fact":"Ana likes green tea"}' } });

		const asked = await find<Extract<TimelineItem, { kind: "approval" }>>((i) => i.kind === "approval" && i.status === "pending", "pending approval");
		expect(asked).toMatchObject({ tool: "remember", args: { fact: "Ana likes green tea" } });
		// The snapshot a reconnecting Mac reads has it too.
		const again = await c.call<{ snapshot: { items: TimelineItem[] } }>("sessions.subscribe", { ref });
		expect(again.snapshot.items.some((i) => i.kind === "approval" && i.approvalId === asked.approvalId)).toBe(true);

		await c.call("agents.decide", { ref, approvalId: asked.approvalId, approve: true });
		await find((i) => i.kind === "approval" && i.approvalId === asked.approvalId && i.status === "approved", "approved approval");
		const card = await find<Extract<TimelineItem, { kind: "result" }>>((i) => i.kind === "result" && i.card.kind === "memory", "memory card");
		expect(card.card.detail).toBe("Ana likes green tea");
		expect(card.undo?.status).toBe("available");
		await find((i) => i.kind === "assistant" && JSON.stringify(i.parts).includes("Done: Remembered"), "the answer after the tool");

		await c.call("agents.undo", { ref, undoId: card.undo!.id });
		await find((i) => i.kind === "result" && i.id === card.id && i.undo?.status === "undone", "undone card");
	});

	test("its memory views read and change the memory kept up here, and only its own", async () => {
		const id = "agt_memview";
		const made = newDefinition({ id, slug: "keeper", name: "Keeper", owner: "Ana", model: "faux:echo", template: "personal-assistant" });
		const c = await connect(id);
		const ref = { kind: "agent" as const, id };
		await c.call("agents.deploy", { ref, definition: made.definition, instructions: made.instructions, memory: [{ partition: "owner", text: "Ana lives in Bilbao", kind: "fact", createdBy: "user", at: "2026-11-01T10:00:00.000Z" }] });
		const bank = `${id}/owner`;
		const list = async () => (await c.call<{ records: { id: string; text: string; pinned?: boolean }[]; limited: boolean }>("memory.list", { provider: "cloud", bank })).records;
		expect((await list()).map((r) => r.text)).toEqual(["Ana lives in Bilbao"]);

		await c.call("memory.add", { provider: "cloud", bank, text: "Ana drinks green tea" });
		const added = (await list()).find((r) => r.text === "Ana drinks green tea")!;
		await c.call("memory.update", { provider: "cloud", bank, id: added.id, pinned: true });
		expect((await list()).find((r) => r.id === added.id)?.pinned).toBe(true);
		const found = await c.call<{ records: { text: string }[] }>("memory.list", { provider: "cloud", bank, query: "tea" });
		expect(found.records.map((r) => r.text)).toContain("Ana drinks green tea");
		await c.call("memory.forget", { provider: "cloud", bank, id: added.id });
		expect((await list()).map((r) => r.text)).toEqual(["Ana lives in Bilbao"]);
		const history = await c.call<{ events: { action: string }[] }>("memory.history", { provider: "cloud", bank });
		expect(history.events.length).toBeGreaterThan(0);

		// Another agent's bank isn't this socket's to read.
		await expect(c.call("memory.list", { provider: "cloud", bank: "agt_other/owner" })).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
	});

	test("a message takes attachments: the model reads them, the chat shows their names", async () => {
		const id = "agt_attach";
		const made = newDefinition({ id, slug: "reader", name: "Reader", owner: "Ana", model: "faux:echo", template: "personal-assistant" });
		const c = await connect(id);
		const ref = { kind: "agent" as const, id };
		await c.call("agents.deploy", { ref, definition: made.definition, instructions: made.instructions });
		const sub = await c.call<{ subscriptionId: string; snapshot: { items: TimelineItem[] } }>("sessions.subscribe", { ref });
		const find = follow(c, sub.subscriptionId, sub.snapshot);
		const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		await c.call("sessions.submit", { ref, input: { text: "What's on the list?", attachments: [{ kind: "text", name: "list.txt", text: "Milk, eggs" }, { kind: "image", name: "dot.png", mimeType: "image/png", data: pixel }] } });
		const said = await find<Extract<TimelineItem, { kind: "user" }>>((i) => i.kind === "user" && i.text === "What's on the list?", "the message");
		expect(said.attachments?.map((a) => a.name)).toEqual(["list.txt", "dot.png"]);
		await find((i) => i.kind === "assistant" && JSON.stringify(i.parts).includes("Milk, eggs"), "an answer that read the file");
		// Too many images is refused before anything is sent.
		const many = Array.from({ length: 11 }, (_, n) => ({ kind: "image", name: `${n}.png`, mimeType: "image/png", data: pixel }));
		await expect(c.call("sessions.submit", { ref, input: { text: "So many", attachments: many } })).rejects.toMatchObject({ data: { code: "INVALID" } });
	});

	test("a run shows as a line in the owner's conversation", async () => {
		const id = "agt_runline";
		const made = newDefinition({ id, slug: "runner", name: "Runner", owner: "Ana", model: "faux:echo", template: "personal-assistant" });
		const c = await connect(id);
		const ref = { kind: "agent" as const, id };
		await c.call("agents.deploy", { ref, definition: made.definition, instructions: made.instructions });
		const sub = await c.call<{ subscriptionId: string; snapshot: { items: TimelineItem[] } }>("sessions.subscribe", { ref });
		const find = follow(c, sub.subscriptionId, sub.snapshot);
		const { runId } = await c.call<{ runId: string }>("agents.runNow", { ref, prompt: "Check the plants" });
		const line = await find<Extract<TimelineItem, { kind: "system" }>>((i) => i.kind === "system" && i.id === `run:${runId}` && i.run?.status === "done", "finished run line");
		expect(line.text).toMatch(/^Run now · /);
	});
});
