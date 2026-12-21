/**
 * K6, the cloud browser (docs/spec/30 §4.2): a cloud agent opens a page, clicks and reads it, through the runtime's
 * browser driven over the Agents SDK's DevTools connection, as it drives Browser Run in the account. Here the Worker
 * (Miniflare) drives a real local Chrome instead (`PIOPIO_TEST_CDP_URL`), whose host rule sends a made-up public name
 * to a local page, so the Worker's private-address check passes as it would for a real site. Live View streams that
 * browser to the owner, who can act in it. Skipped without Chrome.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { newDefinition } from "@piopio/runtime";
import { findChromium } from "../../engine/src/host/browser.js";
import { WsClient } from "./client.js";

const TOKEN = "k6-test-owner-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };
const chromium = findChromium();
let mf: Miniflare | undefined;
let chrome: ChildProcess | undefined;
let page: Server;
let base: URL;
let cdpPort: string;

beforeAll(async () => {
	if (!chromium) return;
	page = createServer((req, res) => {
		// A sign-in by cookie: /login?u=… sets it, /me says who's signed in.
		const url = new URL(req.url ?? "/", "http://shop.example.test");
		if (url.pathname === "/login") return (res.writeHead(200, { "content-type": "text/html", "set-cookie": `session=${url.searchParams.get("u")}; Path=/; Max-Age=3600` }), res.end("<title>Signed in</title>"));
		if (url.pathname === "/me") return (res.writeHead(200, { "content-type": "text/html" }), res.end(`<title>${/session=(\w+)/.exec(req.headers.cookie ?? "")?.[1] ? `Hello, ${/session=(\w+)/.exec(req.headers.cookie ?? "")![1]}` : "Nobody"}</title>`));
		res.writeHead(200, { "content-type": "text/html" });
		res.end(`<!doctype html><title>Shop</title><main><h1>Widgets</h1><button onclick="document.getElementById('out').textContent='Clicked in the cloud'">Go</button><p id="out"></p></main>`);
	});
	await new Promise<void>((r) => page.listen(0, "127.0.0.1", () => r()));
	const pagePort = (page.address() as { port: number }).port;
	const profile = mkdtempSync(join(tmpdir(), "piopio-k6-chrome-"));
	chrome = spawn(chromium, ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--host-resolver-rules=MAP shop.example.test 127.0.0.1:${pagePort}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
	let said = "";
	chrome.stderr!.on("data", (b: Buffer) => (said = (said + b.toString()).slice(-2_000)));
	const portFile = join(profile, "DevToolsActivePort");
	// Its first start is slow on a busy CI machine: up to 40 s, or until it stops.
	for (let i = 0; i < 400 && !existsSync(portFile) && chrome.exitCode === null && chrome.signalCode === null; i++) await new Promise((r) => setTimeout(r, 100));
	if (!existsSync(portFile)) throw new Error(`${chromium} didn't open its DevTools port (exit ${chrome.exitCode ?? chrome.signalCode ?? "none, still running"}): ${said || "it said nothing"}`);
	cdpPort = readFileSync(portFile, "utf8").split("\n")[0]!.trim();
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true }, CHAT: { className: "ChatDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "400", PIOPIO_TEST_CDP_URL: `http://127.0.0.1:${cdpPort}`, PIOPIO_TEST_HOOKS: "1" },
		}),
	);
	base = await mf.ready;
}, 60_000);

afterAll(async () => {
	await mf?.dispose();
	chrome?.kill("SIGTERM");
	page?.close();
});

test.skipIf(!chromium)("a cloud agent opens a page, clicks and reads it in its cloud browser", async () => {
	const c = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=agt_browser1`, TOKEN);
	expect((await c.call<{ capabilities: { tools?: string[] } }>("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" })).capabilities.tools).toContain("browser");
	const ref = { kind: "agent" as const, id: "agt_browser1" };
	const made = newDefinition({ id: "agt_browser1", slug: "agtbrowser1", name: "Shopper", owner: "Ana", model: "faux:echo", template: "personal-assistant" });
	made.definition.tools.browser = { use: "allowed", sites: ["shop.example.test"] };
	await c.call("agents.deploy", { ref, definition: made.definition, instructions: made.instructions });
	const sub = await c.call<{ subscriptionId: string }>("sessions.subscribe", { ref });
	const outputs: Record<string, string[]> = {};
	const output = async (tool: string, n: number) => {
		const end = Date.now() + 30_000;
		for (;;) {
			for (const e of c.events.splice(0).flatMap((x) => (x.subscriptionId === sub.subscriptionId ? x.events : []))) {
				const items = e.type === "resnapshot" ? e.snapshot.items : e.type === "item.added" || e.type === "item.updated" ? [e.item] : [];
				for (const i of items.flatMap((x) => (x.kind === "steps" ? (x as unknown as { tools: typeof items }).tools : [x]))) {
					const t = i as { kind: string; tool?: string; status?: string; output?: string; id: string };
					if (t.kind !== "tool" || !t.tool || (t.status !== "done" && t.status !== "error")) continue;
					const list = (outputs[`${t.tool}:ids`] ??= []);
					if (list.includes(t.id)) continue;
					list.push(t.id);
					(outputs[t.tool] ??= []).push(String(t.output ?? ""));
				}
			}
			if ((outputs[tool]?.length ?? 0) >= n) return outputs[tool]![n - 1]!;
			if (Date.now() > end) throw new Error(`no ${tool} #${n}: ${JSON.stringify(outputs).slice(0, 800)}`);
			await new Promise((r) => setTimeout(r, 100));
		}
	};

	await c.call("sessions.submit", { ref, input: { text: '/call browser_open {"url":"http://shop.example.test/"}' } });
	const opened = await output("browser_open", 1);
	expect(opened).toMatch(/Shop — http:\/\/shop\.example\.test\//);
	const go = /\[(e\d+)\] button "Go"/.exec(opened)?.[1];
	expect(go).toBeDefined();
	await c.call("sessions.submit", { ref, input: { text: `/call browser_click {"ref":"${go}"}` }, whenBusy: "followUp" });
	expect(await output("browser_click", 1)).toMatch(/^Clicked\./);
	await c.call("sessions.submit", { ref, input: { text: "/call browser_read {}" }, whenBusy: "followUp" });
	expect(await output("browser_read", 1)).toContain("Clicked in the cloud");
	// A local address is refused before the browser opens it.
	await c.call("sessions.submit", { ref, input: { text: '/call browser_open {"url":"http://127.0.0.1:9/"}' }, whenBusy: "followUp" });
	expect(await output("browser_open", 2)).toContain("Refusing to open 127.0.0.1");
	c.close();
}, 120_000);

test.skipIf(!chromium)("Live View: the owner watches a cloud agent's browser and acts in it", async () => {
	const c = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=agt_browser2`, TOKEN);
	await c.call("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" });
	const ref = { kind: "agent" as const, id: "agt_browser2" };
	const made = newDefinition({ id: "agt_browser2", slug: "agtbrowser2", name: "Watcher", owner: "Ana", model: "faux:echo", template: "personal-assistant" });
	made.definition.tools.browser = { use: "allowed", sites: ["shop.example.test"] };
	await c.call("agents.deploy", { ref, definition: made.definition, instructions: made.instructions });

	const { liveId } = await c.call<{ liveId: string }>("browser.liveStart", { ref });
	const input = (event: Record<string, unknown>) => c.call<{ problem?: string }>("browser.liveInput", { liveId, event });
	const frames = () => c.notifications.filter((n) => n.method === "browser.liveFrame" && n.params.liveId === liveId).map((n) => n.params as { data: string; width: number; height: number; url?: string });
	const until = async <T,>(get: () => T, ok: (v: T) => boolean) => {
		const end = Date.now() + 20_000;
		for (;;) {
			const v = get();
			if (ok(v)) return v;
			if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 300)}`);
			await new Promise((r) => setTimeout(r, 100));
		}
	};
	// The cloud's checks hold for what the owner opens too.
	expect((await input({ kind: "open", url: "http://127.0.0.1:9/" })).problem).toMatch(/Refusing to open 127.0.0.1/);
	expect(await input({ kind: "open", url: "http://shop.example.test/" })).toEqual({});
	const shown = await until(frames, (f) => f.some((x) => x.url === "http://shop.example.test/"));
	expect(Buffer.from(shown.at(-1)!.data, "base64").subarray(0, 3).toString("hex")).toBe("ffd8ff");
	// The owner presses the page's button with the keyboard (Tab to it, Enter); the agent reads what that did.
	await input({ kind: "key", key: "Tab" });
	await input({ kind: "key", key: "Enter" });
	const sub = await c.call<{ subscriptionId: string }>("sessions.subscribe", { ref });
	await c.call("sessions.submit", { ref, input: { text: "/call browser_read {}" } });
	const read = await c.waitFor((e) => e.subscriptionId === sub.subscriptionId && JSON.stringify(e.events).includes("Clicked in the cloud"), 30_000).catch(() => undefined);
	expect(read).toBeDefined();
	await c.call("browser.liveStop", { liveId });
	await expect(input({ kind: "key", key: "Enter" })).rejects.toThrow(/ended/);
	c.close();
}, 120_000);

test.skipIf(!chromium)("a sign-in made in Live View outlives the browser session: its cookies come back in the next one", async () => {
	const c = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=agt_browser3`, TOKEN);
	await c.call("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" });
	const ref = { kind: "agent" as const, id: "agt_browser3" };
	const made = newDefinition({ id: "agt_browser3", slug: "agtbrowser3", name: "Keeper", owner: "Ana", model: "faux:echo", template: "personal-assistant" });
	made.definition.tools.browser = { use: "allowed", sites: ["shop.example.test"] };
	await c.call("agents.deploy", { ref, definition: made.definition, instructions: made.instructions });
	// The owner signs it in by hand.
	const { liveId } = await c.call<{ liveId: string }>("browser.liveStart", { ref });
	await c.call("browser.liveInput", { liveId, event: { kind: "open", url: "http://shop.example.test/login?u=ana" } });
	const end = Date.now() + 20_000;
	while (!c.notifications.some((n) => n.method === "browser.liveFrame" && n.params.liveId === liveId && String(n.params.url).includes("/login")) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
	await c.call("browser.liveStop", { liveId });
	// Browser Run ends the session; the next one starts with nothing but what was kept.
	const lost = await fetch(`${base.href}__test/browser/lost?agent=agt_browser3`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } });
	expect(lost.status).toBe(200);
	// This test's Chrome outlives the session (Browser Run's doesn't): its cookies go, so only what was kept comes back.
	const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json()) as { webSocketDebuggerUrl: string };
	const ws = new WebSocket(webSocketDebuggerUrl);
	await new Promise((r) => ws.addEventListener("open", r, { once: true }));
	const cleared = new Promise((r) => ws.addEventListener("message", r, { once: true }));
	ws.send(JSON.stringify({ id: 1, method: "Storage.clearCookies", params: {} }));
	await cleared;
	ws.close();
	const sub = await c.call<{ subscriptionId: string }>("sessions.subscribe", { ref });
	await c.call("sessions.submit", { ref, input: { text: '/call browser_open {"url":"http://shop.example.test/me"}' } });
	const opened = await c.waitFor((e) => e.subscriptionId === sub.subscriptionId && /Hello, ana|Nobody/.test(JSON.stringify(e.events)), 30_000);
	expect(JSON.stringify(opened.events)).toContain("Hello, ana");
	c.close();
}, 120_000);

