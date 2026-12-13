/**
 * K4's web tools in the Worker (docs/spec/30 §4): a cloud agent searches through OpenRouter's web plugin and reads
 * pages with the Worker's own fetch; a private address is refused. Miniflare answers the Worker's outgoing requests
 * here (a page at a made-up public name, OpenRouter's search); the model is the faux one, which calls a tool on `/call`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { TimelineItem } from "@piopio/protocol";
import { WsClient } from "./client.js";

const TOKEN = "k4-test-owner-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };
let mf: Miniflare;
let base: URL;
const asked: string[] = [];

beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true }, CHAT: { className: "ChatDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "400", OPENROUTER_API_KEY: "sk-or-test-not-a-real-key" },
			outboundService: async (request: Request) => {
			const url = new URL(request.url);
			asked.push(url.href);
			if (url.hostname === "openrouter.ai") {
				const body = (await request.json()) as { plugins?: { id: string }[] };
				if (request.headers.get("authorization") !== "Bearer sk-or-test-not-a-real-key" || body.plugins?.[0]?.id !== "web") return new Response("no", { status: 401 });
				return Response.json({ choices: [{ message: { content: "Widgets come in blue.", annotations: [{ type: "url_citation", url_citation: { url: "https://shop.example.test/widgets", title: "Blue widgets", content: "All blue." } }] } }], usage: { cost: 0.002 } });
			}
			if (url.hostname === "shop.example.test") return new Response("<html><head><title>Shop</title></head><body><main><h1>Widgets</h1><p>Three kinds, all blue.</p></main></body></html>", { headers: { "content-type": "text/html" } });
			return new Response("not here", { status: 404 });
		},
		} as never),
	);
	base = await mf.ready;
});

afterAll(async () => {
	await mf?.dispose();
});

test("a cloud agent searches the web and reads a page, and a private address is refused", async () => {
	const c = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=webagent`, TOKEN);
	await c.call("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" });
	const ref = { kind: "agent" as const, id: "webagent" };
	const sub = await c.call<{ subscriptionId: string; snapshot: { items: TimelineItem[] } }>("sessions.subscribe", { ref });
	const items = new Map(sub.snapshot.items.map((i) => [i.id, i]));
	const output = async (tool: string, n: number) => {
		const end = Date.now() + 15_000;
		for (;;) {
			for (const e of c.events.splice(0).flatMap((x) => (x.subscriptionId === sub.subscriptionId ? x.events : []))) {
				if (e.type === "item.added" || e.type === "item.updated") items.set(e.item.id, e.item);
				if (e.type === "resnapshot") for (const i of e.snapshot.items) items.set(i.id, i);
			}
			const done = [...items.values()].flatMap((i) => (i.kind === "steps" ? (i as unknown as { tools: TimelineItem[] }).tools : [i])).filter((i) => i.kind === "tool" && i.tool === tool && (i.status === "done" || i.status === "error"));
			if (done.length >= n) return String((done[n - 1] as { output?: string }).output ?? "");
			if (Date.now() > end) throw new Error(`no ${tool} result: ${JSON.stringify([...items.values()]).slice(0, 800)}`);
			await new Promise((r) => setTimeout(r, 100));
		}
	};

	await c.call("sessions.submit", { ref, input: { text: '/call web_search {"query":"blue widgets"}' } });
	const found = await output("web_search", 1);
	expect(found).toContain("Widgets come in blue.");
	expect(found).toContain("https://shop.example.test/widgets");

	await c.call("sessions.submit", { ref, input: { text: '/call web_fetch {"url":"https://shop.example.test/widgets"}' }, whenBusy: "followUp" });
	const page = await output("web_fetch", 1);
	expect(page).toMatch(/# Shop[\s\S]*Source: https:\/\/shop\.example\.test\/widgets[\s\S]*Three kinds, all blue\./);

	await c.call("sessions.submit", { ref, input: { text: '/call web_fetch {"url":"http://192.168.1.10/admin"}' }, whenBusy: "followUp" });
	expect(await output("web_fetch", 2)).toContain("Refusing to read 192.168.1.10");
	expect(asked.some((u) => u.includes("192.168.1.10"))).toBe(false);
	c.close();
}, 60_000);
