/**
 * Security audit 2026-12-11, M-18: Cloudflare's rate limit (wrangler.json `ratelimits`) is checked before any object
 * wakes, and a webhook secret Piopio could never have set is turned away without asking the registry.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";

const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[]; ratelimits: { name: string; namespace_id: string; simple: { limit: number; period: 10 | 60 } }[] };
let mf: Miniflare;

beforeAll(async () => {
	const [limit] = config.ratelimits;
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: "owner-token", PIOPIO_FAUX_MODEL: "1" },
			// The deployed binding, with a limit a test can reach.
			ratelimits: { [limit!.name]: { namespace_id: limit!.namespace_id, simple: { limit: 5, period: 60 } } },
		}),
	);
	await mf.ready;
});

afterAll(async () => {
	await mf?.dispose();
});

test("an address over the limit is refused before anything wakes; health always answers", async () => {
	const from = (ip: string, path = "v1/agents") => mf.dispatchFetch(`http://localhost/${path}`, { headers: { "cf-connecting-ip": ip } });
	const statuses: number[] = [];
	for (let i = 0; i < 7; i++) statuses.push((await from("203.0.113.7")).status);
	expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
	expect(statuses.slice(5)).toEqual([429, 429]);
	expect((await from("203.0.113.7", "v1/health")).status).toBe(200);
	// Another address has its own count.
	expect((await from("198.51.100.4")).status).toBe(401);
});

test("a webhook secret that isn't 64 hex characters never reaches the registry", async () => {
	const hook = (secret: string) => mf.dispatchFetch("http://localhost/v1/channels/telegram/agent1", { method: "POST", headers: { "cf-connecting-ip": "192.0.2.9", "X-Telegram-Bot-Api-Secret-Token": secret }, body: "{}" });
	expect((await hook("x".repeat(64))).status).toBe(401);
	expect((await hook("a".repeat(64))).status).toBe(401);
});
