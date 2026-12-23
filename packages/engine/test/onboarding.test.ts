/**
 * Onboarding's look around the Mac and the test message (docs/spec/54 OB-0): `scanMac` and `suggestModel` on their
 * own, then `onboarding.scan` and `models.ping` through the engine, with the pretend Claude Code and ACP agents.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderInfo } from "@piopio/protocol";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { scanMac, suggestModel, type ScanFound } from "../src/onboarding.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

const provider = (id: string, extra: Partial<ProviderInfo> = {}): ProviderInfo => ({ id, name: id, methods: [], status: "connected", featured: false, models: 1, ...extra });

describe("scanMac", () => {
	test("reports each source as it answers, and a slow or failing one as a problem", async () => {
		const found: ScanFound[] = [];
		const { parts, problems } = await scanMac(
			{
				agents: async () => [provider("claude-code", { kind: "agent" })],
				providers: () => new Promise(() => {}),
				local: async () => {
					throw new Error("port busy");
				},
				github: async () => ({ connected: true, via: "gh", login: "octo" }),
			},
			(part) => found.push(part),
			{ agents: 1000, providers: 50, local: 1000, github: 1000 },
		);
		expect(parts.agents.map((a) => a.id)).toEqual(["claude-code"]);
		expect(parts.github).toEqual({ connected: true, via: "gh", login: "octo" });
		expect(parts.providers).toEqual([]);
		expect(parts.local).toEqual([]);
		expect(problems).toEqual(expect.arrayContaining([{ source: "providers", message: "It took too long to answer." }, { source: "local", message: "port busy" }]));
		expect(found.map((f) => f.source).sort()).toEqual(["agents", "github", "local", "providers"]);
		expect(found.find((f) => f.source === "agents")?.agents?.[0]?.id).toBe("claude-code");
		expect(found.find((f) => f.source === "local")?.problem).toBe("port busy");
	});
});

describe("suggestModel (54 OB3)", () => {
	const models = [
		{ provider: "claude-code", id: "sonnet" },
		{ provider: "claude-code", id: "opus" },
		{ provider: "codex-cli", id: "gpt-6.2-sol" },
		{ provider: "openai", id: "gpt-6" },
		{ provider: "openrouter", id: "z/first" },
		{ provider: "openrouter", id: "anthropic/claude-sonnet-5.5" },
		{ provider: "ollama", id: "qwen3-coder" },
	];
	const providers = [
		provider("openrouter", { connectedWith: "api_key" }),
		provider("openai", { connectedWith: "oauth" }),
		provider("ollama", { endpoint: { baseUrl: "http://localhost:11434/v1", local: true, keyless: true } }),
	];
	const preferred = { openrouter: "anthropic/claude-sonnet-5.5" };

	test("a coding agent on a plan first, Claude Code's Opus before Codex", () => {
		expect(suggestModel(models, providers, preferred)).toEqual({ provider: "claude-code", id: "opus" });
		expect(suggestModel(models.filter((m) => m.provider !== "claude-code"), providers, preferred)).toEqual({ provider: "codex-cli", id: "gpt-6.2-sol" });
	});
	test("then a sign-in, then a key with its preferred model, then a local server", () => {
		const noAgents = models.filter((m) => m.provider !== "claude-code" && m.provider !== "codex-cli");
		expect(suggestModel(noAgents, providers, preferred)).toEqual({ provider: "openai", id: "gpt-6" });
		expect(suggestModel(noAgents.filter((m) => m.provider !== "openai"), providers, preferred)).toEqual({ provider: "openrouter", id: "anthropic/claude-sonnet-5.5" });
		expect(suggestModel([{ provider: "ollama", id: "qwen3-coder" }], providers, preferred)).toEqual({ provider: "ollama", id: "qwen3-coder" });
	});
	test("a provider that needs attention, or nothing at all, suggests nothing", () => {
		expect(suggestModel([{ provider: "openai", id: "gpt-6" }], [provider("openai", { connectedWith: "oauth", status: "needs_attention" })])).toBeUndefined();
		expect(suggestModel([], [])).toBeUndefined();
	});
});

describe("through the engine", () => {
	type Ctx = { engine: Engine; client: TestClient };
	const open: Ctx[] = [];

	beforeAll(() => {
		process.env.PIOPIO_FAKE_ACP = "1";
		process.env.PIOPIO_FAKE_CLAUDE_CODE = "1";
	});

	afterEach(async () => {
		for (const ctx of open.splice(0)) {
			ctx.client.close();
			await ctx.engine.stop();
		}
	});

	async function start(): Promise<Ctx> {
		const home = mkdtempSync(join(tmpdir(), "piopio-onboarding-"));
		const paths = enginePaths(home);
		const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, github: { gh: false }, log: () => {} });
		await engine.listen();
		const client = await TestClient.connect(paths.socket);
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
		const ctx = { engine, client };
		open.push(ctx);
		return ctx;
	}

	test("onboarding.scan finds the agents, says each source as it comes, and suggests Claude Code", async () => {
		const { client } = await start();
		const result = await client.call("onboarding.scan", { scanId: "s1" });
		const agents = Object.fromEntries(result.agents.map((a) => [a.id, a]));
		expect(agents["claude-code"]?.status).toBe("connected");
		expect(agents["codex-cli"]?.agent?.signedIn).toBe(true);
		expect(agents["antigravity-cli"]?.billing).toBe("Google AI Pro plan");
		expect(result.providers.every((p) => p.kind !== "agent" && p.status !== "not_connected")).toBe(true);
		expect(result.github.connected).toBe(false);
		expect(result.suggested?.provider).toBe("claude-code");
		const found = client.notifications.filter((n) => n.method === "onboarding.found");
		expect(found.map((n) => n.params.source).sort()).toEqual(["agents", "github", "local", "providers"]);
		expect(found.every((n) => n.params.scanId === "s1")).toBe(true);
	}, 30_000);

	test("models.ping: a coding agent answers, the pretend model answers, an unknown provider says why", async () => {
		const { client } = await start();
		const codex = await client.call("models.ping", { model: { provider: "codex-cli", id: "gpt-6.2-sol" } });
		expect(codex).toMatchObject({ ok: true });
		expect(codex.ms).toBeGreaterThanOrEqual(0);
		expect(await client.call("models.ping", { model: { provider: "antigravity-cli", id: "no-such-model" } })).toMatchObject({ ok: true });
		expect(await client.call("models.ping", { model: { provider: "claude-code", id: "opus" } })).toMatchObject({ ok: true });
		const { defaultModel } = await client.call("models.list", {});
		expect(await client.call("models.ping", { model: defaultModel })).toMatchObject({ ok: true });
		const nope = await client.call("models.ping", { model: { provider: "nope", id: "x" } });
		expect(nope.ok).toBe(false);
		expect(nope.error).toMatch(/isn't connected/);
	}, 30_000);

	test("aboutMe.change adds and takes back what onboarding kept, and says what did change", async () => {
		const { client } = await start();
		const { facts } = await client.call("onboarding.facts", { text: "- Likes short answers\n- Uses pnpm", model: { provider: "claude-code", id: "opus" } });
		expect(facts).toEqual(["Likes short answers", "Uses pnpm"]);
		expect(await client.call("aboutMe.change", { add: facts, remove: [] })).toEqual({ added: facts, removed: [] });
		expect((await client.call("aboutMe.change", { add: ["uses pnpm"], remove: ["Likes short answers"] }))).toEqual({ added: [], removed: ["Likes short answers"] });
		expect((await client.call("aboutMe.get", {})).text).toBe("## Notes\n- Uses pnpm");
	}, 30_000);
});
