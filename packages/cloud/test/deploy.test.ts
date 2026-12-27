/** The token deploy script against a fake Cloudflare API (no network, no account). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { CloudflareApi, deploy, pendingMigrations, readBundle, scriptMetadata, type WranglerConfig } from "../scripts/deploy.ts";

const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as WranglerConfig;

describe("pendingMigrations", () => {
	const cfg = { ...config, migrations: [{ tag: "v1", new_sqlite_classes: ["AgentDO"] }, { tag: "v2", new_sqlite_classes: ["RegistryDO"] }] };
	test("first deploy applies everything", () => {
		expect(pendingMigrations(cfg, undefined)).toEqual({ new_tag: "v2", steps: [{ new_sqlite_classes: ["AgentDO"] }, { new_sqlite_classes: ["RegistryDO"] }] });
	});
	test("applies only what is newer than the deployed tag", () => {
		expect(pendingMigrations(cfg, "v1")).toEqual({ old_tag: "v1", new_tag: "v2", steps: [{ new_sqlite_classes: ["RegistryDO"] }] });
		expect(pendingMigrations(cfg, "v2")).toBeUndefined();
	});
});

type Call = { method: string; url: string; body?: unknown };

function fakeCloudflare(deployedTag?: string) {
	const calls: Call[] = [];
	const ok = (result: unknown) => Response.json({ success: true, errors: [], result });
	const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
		const url = String(input);
		const method = init?.method ?? "GET";
		let body: unknown = init?.body;
		if (body instanceof FormData) {
			const parts: Record<string, unknown> = {};
			for (const [k, v] of body.entries()) parts[k] = v instanceof Blob ? { type: v.type, size: v.size, text: k === "metadata" ? JSON.parse(await v.text()) : undefined } : v;
			body = parts;
		}
		else if (typeof body === "string") body = JSON.parse(body);
		calls.push({ method, url, body });
		if (url.endsWith("/workers/services/piopio-cloud")) return deployedTag ? ok({ default_environment: { script: { migration_tag: deployedTag } } }) : Response.json({ success: false, errors: [{ code: 10090, message: "not found" }] }, { status: 404 });
		if (url.endsWith("/workers/subdomain")) return ok({ subdomain: "acme" });
		if (url.endsWith("/v1/health")) return Response.json({ ok: true });
		return ok({});
	}) as typeof fetch;
	return { calls, fetchImpl };
}

const bundle = { main: "index.js", modules: [{ name: "index.js", contentType: "application/javascript+module", body: new TextEncoder().encode("export default {}") }] };

test("first deploy: upload with DO migration, secrets, workers.dev, health check", async () => {
	const { calls, fetchImpl } = fakeCloudflare();
	const url = await deploy({ api: new CloudflareApi("tok", "acc", fetchImpl), config, bundle, secrets: { OWNER_TOKEN: "o", OPENROUTER_API_KEY: "k" }, vars: {}, fetchImpl });
	expect(url).toBe("https://piopio-cloud.acme.workers.dev");
	expect(calls.map((c) => `${c.method} ${c.url.replace("https://api.cloudflare.com/client/v4/accounts/acc", "")}`)).toEqual([
		"GET /workers/services/piopio-cloud",
		"PUT /workers/scripts/piopio-cloud",
		"PUT /workers/scripts/piopio-cloud/secrets",
		"PUT /workers/scripts/piopio-cloud/secrets",
		"PUT /workers/scripts/piopio-cloud/schedules",
		"POST /workers/scripts/piopio-cloud/subdomain",
		"GET /workers/subdomain",
		"GET https://piopio-cloud.acme.workers.dev/v1/health",
	]);
	const upload = calls[1]!.body as Record<string, { type: string; text?: any }>;
	expect(upload["index.js"]!.type).toBe("application/javascript+module");
	expect(upload.metadata!.text).toEqual({
		main_module: "index.js",
		compatibility_date: config.compatibility_date,
		compatibility_flags: config.compatibility_flags,
		bindings: [
			{ type: "durable_object_namespace", name: "AGENT", class_name: "AgentDO" },
			{ type: "durable_object_namespace", name: "REGISTRY", class_name: "RegistryDO" },
			{ type: "durable_object_namespace", name: "CHAT", class_name: "ChatDO" },
			{ type: "durable_object_namespace", name: "BOX", class_name: "BoxDO" },
			{ type: "ratelimit", name: "REQUEST_LIMIT", namespace_id: "1001", simple: { limit: 300, period: 60 } },
			{ type: "browser", name: "BROWSER" },
		],
		keep_bindings: ["secret_text"],
		migrations: { new_tag: "v4", steps: [{ new_sqlite_classes: ["AgentDO"] }, { new_sqlite_classes: ["RegistryDO"] }, { new_sqlite_classes: ["ChatDO"] }, { new_sqlite_classes: ["BoxDO"] }] },
		observability: { enabled: true },
	});
	expect(calls[2]!.body).toEqual({ name: "OWNER_TOKEN", text: "o", type: "secret_text" });
	// The turns that listen to Slack (docs/spec/63 §8.1).
	expect(calls[4]!.body).toEqual([{ cron: "*/5 * * * *" }]);
});

test("an account that can't have more schedules gets its cloud all the same", async () => {
	const { fetchImpl } = fakeCloudflare("v4");
	const lines: string[] = [];
	const full = (async (input: string | URL, init?: RequestInit) => (String(input).endsWith("/schedules") ? Response.json({ success: false, errors: [{ code: 10072, message: "too many schedules" }] }, { status: 400 }) : fetchImpl(input, init))) as typeof fetch;
	await expect(deploy({ api: new CloudflareApi("tok", "acc", full), config, bundle, secrets: {}, vars: {}, fetchImpl: full, log: (l) => void lines.push(l) })).resolves.toContain("workers.dev");
	expect(lines.join()).toContain("can't be reached on Slack");
});

test("a Worker from before the registry gets only the migrations it lacks (K1: v1 → v4)", async () => {
	const { calls, fetchImpl } = fakeCloudflare("v1");
	await deploy({ api: new CloudflareApi("tok", "acc", fetchImpl), config, bundle, secrets: {}, vars: {}, fetchImpl });
	expect((calls[1]!.body as Record<string, { text?: any }>).metadata!.text.migrations).toEqual({ old_tag: "v1", new_tag: "v4", steps: [{ new_sqlite_classes: ["RegistryDO"] }, { new_sqlite_classes: ["ChatDO"] }, { new_sqlite_classes: ["BoxDO"] }] });
});

test("a K1 Worker gets the chats' object and the build machine (K2, K7: v2 → v4)", async () => {
	const { calls, fetchImpl } = fakeCloudflare("v2");
	await deploy({ api: new CloudflareApi("tok", "acc", fetchImpl), config, bundle, secrets: {}, vars: {}, fetchImpl });
	expect((calls[1]!.body as Record<string, { text?: any }>).metadata!.text.migrations).toEqual({ old_tag: "v2", new_tag: "v4", steps: [{ new_sqlite_classes: ["ChatDO"] }, { new_sqlite_classes: ["BoxDO"] }] });
});

test("redeploy at the same migration tag sends no migrations", async () => {
	const { calls, fetchImpl } = fakeCloudflare("v4");
	await deploy({ api: new CloudflareApi("tok", "acc", fetchImpl), config, bundle, secrets: {}, vars: { PIOPIO_DEFAULT_MODEL: "openrouter/x" }, fetchImpl });
	const metadata = (calls[1]!.body as Record<string, { text?: any }>).metadata!.text;
	expect(metadata.migrations).toBeUndefined();
	expect(metadata.bindings).toContainEqual({ type: "plain_text", name: "PIOPIO_DEFAULT_MODEL", text: "openrouter/x" });
	expect(calls.some((c) => c.url.endsWith("/secrets"))).toBe(false);
});

test("a first deploy needs an owner token, and dev-only variables never go up", async () => {
	const { calls, fetchImpl } = fakeCloudflare();
	await expect(deploy({ api: new CloudflareApi("tok", "acc", fetchImpl), config, bundle, secrets: { OPENROUTER_API_KEY: "k" }, vars: {}, fetchImpl })).rejects.toThrow(/first deploy needs OWNER_TOKEN/);
	expect(calls.map((c) => c.method)).toEqual(["GET"]);
	expect(() => scriptMetadata(config, "index.js", undefined, { PIOPIO_TEST_HOOKS: "1" })).toThrow(/must never be deployed/);
	expect(() => scriptMetadata(config, "index.js", undefined, { PIOPIO_FAUX_MODEL: "1" })).toThrow(/must never be deployed/);
});

test("a deploy waits for its own version to answer, and one that only answers is up too", async () => {
	const answers = ["0.1.0", "0.1.0", "0.2.0"];
	let health = 0;
	const { fetchImpl } = fakeCloudflare();
	const spreading = (async (input: string | URL, init?: RequestInit) => {
		if (!String(input).endsWith("/v1/health")) return fetchImpl(input, init);
		return Response.json({ ok: true, version: answers[Math.min(health++, answers.length - 1)] });
	}) as typeof fetch;
	const go = (version: string) => deploy({ api: new CloudflareApi("tok", "acc", spreading), config, bundle, secrets: { OWNER_TOKEN: "o" }, vars: { PIOPIO_VERSION: version }, fetchImpl: spreading, retryMs: 1 });
	expect(await go("0.2.0")).toBe("https://piopio-cloud.acme.workers.dev");
	expect(health).toBe(3);
	expect(await go("0.3.0")).toBe("https://piopio-cloud.acme.workers.dev");
	expect(health).toBe(13);
});

test("API errors surface Cloudflare's messages", async () => {
	const fetchImpl = (async () => Response.json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, { status: 403 })) as unknown as typeof fetch;
	await expect(deploy({ api: new CloudflareApi("bad", "acc", fetchImpl), config, bundle, secrets: {}, vars: {}, fetchImpl })).rejects.toThrow(/403\): 10000: Authentication error/);
});

test("reads the wrangler bundle", () => {
	const b = readBundle(new URL("../dist", import.meta.url).pathname);
	expect(b.main).toBe("index.js");
	expect(b.modules.map((m) => m.name)).toContain("index.js");
});
