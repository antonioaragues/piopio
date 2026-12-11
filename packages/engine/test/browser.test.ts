import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Engine } from "../src/server.js";
import { enginePaths } from "../src/paths.js";
import { browserCaller, checkUrl, localTarget } from "../src/tools/browser-tools.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the browser's URL check (docs/spec/22 §4.1)", () => {
	it("opens only http(s), and no local or private address", async () => {
		expect(await checkUrl("file:///etc/passwd")).toContain("only http and https");
		expect(await checkUrl("javascript:alert(1)")).toContain("only http and https");
		expect(await checkUrl("http://127.0.0.1:3000/")).toContain("local or private");
		expect(await checkUrl("http://192.168.1.10/")).toContain("local or private");
		expect(await checkUrl("http://localhost/")).toContain("local or private");
		expect(await checkUrl("http://127.0.0.1:3000/", true)).toBeUndefined();
		expect(await checkUrl("not a url")).toContain("Not a URL");
	});

	it("a project preview's local addresses are http(s) ones; any other scheme goes through the check and is refused", async () => {
		expect(localTarget("http://localhost:5173/")).toBe("localhost:5173");
		expect(localTarget("https://127.0.0.1/")).toBe("127.0.0.1:443");
		expect(localTarget("javascript://localhost:5173/%0aalert(1)")).toBeUndefined();
		expect(localTarget("file://localhost/etc/passwd")).toBeUndefined();
		const calls: string[] = [];
		const app = { tool: async (p: { args: { url?: string } }) => (calls.push(String(p.args.url)), { ok: true, output: "opened" }) } as never;
		const call = browserCaller(app, { kind: "build", id: "b1" }, { preview: { profile: "preview:p1", ports: async () => [5173] } });
		expect(await call("browser_open", { url: "javascript://localhost:5173/%0aalert(1)" })).toMatchObject({ isError: true, text: expect.stringContaining("only http and https") });
		expect(await call("browser_open", { url: "http://localhost:5173/" })).toMatchObject({ text: "opened" });
		expect(calls).toEqual(["http://localhost:5173/"]);
	});
});

