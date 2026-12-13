/**
 * The server's own browser (docs/spec/33 PS3): real Chromium (or Chrome, where this runs), driven over DevTools, on a
 * local page. It answers browser_* calls as the Mac app does: the map with refs, reading, typing read back, the
 * per-site rule for acting, secret fields left out, screenshots, tabs. Skipped where there's no Chromium.
 */
import { createServer, type Server } from "node:http";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ReverseParams } from "@piopio/protocol";
import { findChromium, ServerBrowser } from "../src/host/browser.js";

const chromium = findChromium();
let http: Server;
let base: string;
let browser: ServerBrowser;

const PAGE = `<!doctype html><title>Shop</title><main>
<h1>Widgets</h1><p>Three kinds, all blue.</p>
<label>Search <input name="q"></label>
<label>Password <input type="password" name="pw"></label>
<select name="size"><option value="s">Small</option><option value="l">Large</option></select>
<button onclick="document.getElementById('out').textContent = 'Clicked ' + document.querySelector('[name=q]').value">Go</button>
<p id="out"></p></main>`;

beforeAll(async () => {
	http = createServer((_req, res) => (res.writeHead(200, { "content-type": "text/html" }), res.end(PAGE)));
	await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
	base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
	if (chromium) browser = new ServerBrowser(realpathSync(mkdtempSync(join(tmpdir(), "piopio-browser-"))), chromium);
});

afterAll(() => {
	browser?.stop();
	http?.close();
});

const call = (name: string, args: Record<string, unknown> = {}, extra: Partial<ReverseParams<"app.tool">> = {}) => browser.tool({ name, args, ref: { kind: "thread", id: "thr_browser" }, groups: ["browser"], shortcuts: [], ...extra });
const refOf = (map: string, label: string) => new RegExp(`\\[(e\\d+)\\] \\w+ "${label}`).exec(map)?.[1];

test.skipIf(!chromium)("the server's browser opens, maps, reads, types, asks per site, and leaves secrets alone", async () => {
	const opened = await call("browser_open", { url: base });
	expect(opened.ok).toBe(true);
	expect(opened.output).toMatch(/Shop — http:\/\/127\.0\.0\.1/);
	expect(opened.output).toMatch(/\[e\d+\] button "Go" @\(\d+,\d+\)/);
	// The password field isn't in the map, nor findable.
	expect(opened.output).not.toMatch(/Password/);
	expect((await call("browser_find", { text: "password" })).output).toMatch(/Nothing named/);

	expect((await call("browser_read")).output).toMatch(/# Widgets[\s\S]*Three kinds, all blue\./);

	// Acting on a site nobody allowed: nothing happens, and the engine is told which site to ask about.
	const search = refOf(opened.output, "Search")!;
	expect(await call("browser_type", { ref: search, text: "blue" })).toMatchObject({ ok: false, needsSite: "127.0.0.1" });

	const allowed = { sites: ["127.0.0.1"] };
	expect((await call("browser_type", { ref: search, text: "blue widgets" }, allowed)).output).toBe('The field now reads: "blue widgets"');
	const clicked = await call("browser_click", { ref: refOf(opened.output, "Go")! }, allowed);
	expect(clicked.output).toMatch(/^Clicked\./);
	expect((await call("browser_read")).output).toContain("Clicked blue widgets");
	expect((await call("browser_type", { ref: "e999", text: "x" }, allowed)).output).toMatch(/password, a code or a card, or isn't there/);

	const select = (await call("browser_map", { filter: "all" })).output.split("\n").find((l) => l.includes(" select "))!;
	expect((await call("browser_select", { ref: /\[(e\d+)\]/.exec(select)![1], value: "Large" }, allowed)).ok).toBe(true);
	expect((await call("browser_map", { filter: "all" })).output).toMatch(/ select .* value="l"/);

	const shot = await call("browser_screenshot");
	expect(shot.images?.[0]?.mimeType).toBe("image/png");
	expect(Buffer.from(shot.images![0]!.data, "base64").subarray(1, 4).toString()).toBe("PNG");

	await call("browser_open", { url: `${base}/two`, newTab: true });
	expect((await call("browser_tabs", { op: "list" })).output.split("\n")).toHaveLength(2);
	// Another conversation has its own tabs.
	expect((await browser.tool({ name: "browser_tabs", args: { op: "list" }, ref: { kind: "thread", id: "thr_other" }, groups: ["browser"], shortcuts: [] })).output).toBe("No tabs yet.");
	// Anything but the browser isn't served here.
	await expect(browser.tool({ name: "calendar_events", args: {}, groups: ["apple"], shortcuts: [] })).rejects.toThrow(/Only the browser is served here/);
}, 90_000);
