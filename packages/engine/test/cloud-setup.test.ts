/**
 * Connect your cloud with a Cloudflare API token (docs/spec/30 §3.3): Piopio deploys its Worker, makes the owner token
 * itself and gives the Worker the Mac's OpenRouter key. Against a fake Cloudflare API and a fake Worker; no network.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SECRET_OPENROUTER } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { ENGINE_VERSION } from "../src/version.js";
import { TestClient } from "./client.js";

const CF_TOKEN = "cf-token-123";

/** Cloudflare's API and the Worker it serves once deployed, as far as Piopio uses them. */
class FakeCloudflare {
	accounts = [{ id: "acc1", name: "Ana's account" }];
	subdomain: string | undefined = "acme";
	secrets: Record<string, string> = {};
	calls: string[] = [];
	/** Answers of the machines that don't have the new owner token yet: false refuses it, one per question. */
	spreading: boolean[] = [];
	/** The migration tag once the script was uploaded. */
	deployed?: string;
	/** What the Worker says it is: the version its last upload carried. */
	version?: string;
	/** Its OAuth (a sign-in in the browser): the PKCE challenge the consent page was opened with, and what came after. */
	challenge?: string;
	refreshes = 0;
	revoked: string[] = [];
	readonly fetch: typeof fetch = (async (input: string | URL, init?: RequestInit) => {
		const url = String(input);
		const method = init?.method ?? "GET";
		const auth = new Headers(init?.headers).get("Authorization");
		const ok = (result: unknown) => Response.json({ success: true, errors: [], result });
		if (url === "https://dash.cloudflare.com/oauth2/token") {
			const body = new URLSearchParams(String(init?.body));
			if (body.get("client_id") !== "piopio-test-client") return Response.json({ error: "invalid_client" }, { status: 401 });
			if (body.get("grant_type") === "authorization_code") {
				const verified = createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url") === this.challenge;
				if (body.get("code") !== "the-code" || !verified) return Response.json({ error: "invalid_grant", error_description: "The code or its verifier is wrong" }, { status: 400 });
				return Response.json({ access_token: CF_TOKEN, refresh_token: "cf-refresh-1", expires_in: 3600, token_type: "bearer" });
			}
			if (body.get("grant_type") === "refresh_token" && body.get("refresh_token") === "cf-refresh-1") {
				this.refreshes++;
				return Response.json({ access_token: CF_TOKEN, refresh_token: "cf-refresh-2", expires_in: 3600, token_type: "bearer" });
			}
			return Response.json({ error: "invalid_grant" }, { status: 400 });
		}
		if (url === "https://dash.cloudflare.com/oauth2/revoke") {
			this.revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? "");
			return new Response(null, { status: 200 });
		}
		if (url.startsWith("https://api.cloudflare.com/client/v4/")) {
			const path = url.slice("https://api.cloudflare.com/client/v4".length).replace(/^\/accounts\/acc\d/, "");
			this.calls.push(`${method} ${path}`);
			if (auth !== `Bearer ${CF_TOKEN}`) return Response.json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, { status: 403 });
			if (path.startsWith("/accounts?")) return ok(this.accounts);
			if (path === "/workers/services/piopio-cloud") return this.deployed ? ok({ default_environment: { script: { migration_tag: this.deployed } } }) : Response.json({ success: false, errors: [{ message: "not found" }] }, { status: 404 });
			if (path === "/workers/scripts/piopio-cloud" && method === "PUT") {
				this.deployed = "v2";
				const metadata = JSON.parse(await ((init?.body as FormData).get("metadata") as Blob).text()) as { bindings: { name: string; text?: string }[] };
				this.version = metadata.bindings.find((b) => b.name === "PIOPIO_VERSION")?.text;
				return ok({});
			}
			if (path === "/workers/scripts/piopio-cloud/secrets") {
				const body = JSON.parse(String(init?.body)) as { name: string; text: string };
				this.secrets[body.name] = body.text;
				return ok({});
			}
			if (path === "/workers/subdomain" && method === "GET") return this.subdomain ? ok({ subdomain: this.subdomain }) : Response.json({ success: false, errors: [{ message: "no subdomain" }] }, { status: 404 });
			if (path === "/workers/subdomain" && method === "PUT") {
				this.subdomain = (JSON.parse(String(init?.body)) as { subdomain: string }).subdomain;
				return ok({ subdomain: this.subdomain });
			}
			return ok({});
		}
		// The Worker itself, at its workers.dev address.
		if (this.subdomain && url.startsWith(`https://piopio-cloud.${this.subdomain}.workers.dev/`)) {
			if (url.endsWith("/v1/health")) return Response.json({ ok: true, version: this.version });
			if (url.endsWith("/v1/agents") && this.spreading.shift() === false) return Response.json({ error: "Bad owner token." }, { status: 401 });
			if (url.endsWith("/v1/agents")) return auth === `Bearer ${this.secrets.OWNER_TOKEN}` ? Response.json({ agents: [] }) : Response.json({ error: "Bad owner token." }, { status: 401 });
		}
		return new Response("Not found", { status: 404 });
	}) as typeof fetch;
}

const open: { engine: Engine; client: TestClient }[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
});

async function start(fake: FakeCloudflare, cloud: Record<string, unknown> = {}) {
	const home = mkdtempSync(join(tmpdir(), "piopio-cloud-setup-"));
	// A stand-in for Piopio's built Worker: what the deploy uploads.
	const worker = mkdtempSync(join(tmpdir(), "piopio-worker-"));
	writeFileSync(join(worker, "index.js"), "export default {}");
	writeFileSync(join(worker, "wrangler.json"), readFileSync(new URL("../../cloud/wrangler.json", import.meta.url)));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {}, cloud: { fetch: fake.fetch, workerDir: worker, healthRetryMs: 1, ...cloud } });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	return client;
}

test("one Cloudflare token: Piopio deploys its Worker, makes the owner token, and gives it the Mac's model key", async () => {
	const fake = new FakeCloudflare();
	fake.accounts.push({ id: "acc2", name: "Work" });
	const client = await start(fake);

	// Cloud agents need a model: without the Mac's OpenRouter key, it says what to do first.
	await expect(client.call("cloud.setup", { apiToken: CF_TOKEN, accountId: "acc1" })).rejects.toThrow(/Add your OpenRouter key in Settings › Models/);
	client.secrets[SECRET_OPENROUTER] = "sk-or-mac";
	await expect(client.call("cloud.setup", { apiToken: "wrong" })).rejects.toThrow(/Cloudflare refused that token/);

	// Two accounts: pick one.
	expect(await client.call("cloud.setup", { apiToken: CF_TOKEN })).toEqual({ accounts: [{ id: "acc1", name: "Ana's account" }, { id: "acc2", name: "Work" }] });
	const { status } = await client.call("cloud.setup", { apiToken: CF_TOKEN, accountId: "acc1" });
	// Its steps, each done, kept for Settings until dismissed (docs/spec/30 §3.3).
	const { operation } = await client.call<{ operation?: { state: string; steps: { id: string; state: string }[] } }>("cloud.operation");
	expect(operation).toMatchObject({ state: "done" });
	expect(operation!.steps.map((s) => `${s.id}:${s.state}`)).toEqual(["send:done", "start:done", "connect:done"]);
	await client.call("cloud.dismiss");
	expect(status).toMatchObject({ connected: true, reachable: true, managed: true, url: "https://piopio-cloud.acme.workers.dev", agents: [] });
	expect(fake.secrets.OPENROUTER_API_KEY).toBe("sk-or-mac");
	expect(fake.secrets.OWNER_TOKEN).toMatch(/^[0-9a-f]{64}$/);
	// The owner token went to the Keychain only; the Cloudflare token too, to update later.
	expect(client.secrets.CLOUD_OWNER_TOKEN).toBe(fake.secrets.OWNER_TOKEN);
	expect(client.secrets.CLOUD_CLOUDFLARE_TOKEN).toBe(CF_TOKEN);

	// It runs this Piopio's version. One from before says another, and Update is there for it.
	expect(await client.call("cloud.status")).toMatchObject({ version: ENGINE_VERSION, updateAvailable: false });
	fake.version = "0.0.0";
	expect(await client.call("cloud.status")).toMatchObject({ version: "0.0.0", updateAvailable: true });

	// Update: the Worker again with the key the Mac has now; the owner token stays.
	const owner = fake.secrets.OWNER_TOKEN;
	client.secrets[SECRET_OPENROUTER] = "sk-or-new";
	fake.calls = [];
	expect(await client.call("cloud.update")).toMatchObject({ connected: true, reachable: true, managed: true, version: ENGINE_VERSION, updateAvailable: false });
	expect(fake.secrets).toEqual({ OWNER_TOKEN: owner, OPENROUTER_API_KEY: "sk-or-new" });
	expect(fake.calls.filter((c) => c.endsWith("/secrets"))).toHaveLength(1);

	// The Keychain lost the owner token (the Worker keeps a write-only copy): Update makes a new one, on both sides.
	delete client.secrets.CLOUD_OWNER_TOKEN;
	expect(await client.call("cloud.update")).toMatchObject({ connected: true, reachable: true, managed: true });
	expect(fake.secrets.OWNER_TOKEN).toMatch(/^[0-9a-f]{64}$/);
	expect(fake.secrets.OWNER_TOKEN).not.toBe(owner);
	expect(client.secrets.CLOUD_OWNER_TOKEN).toBe(fake.secrets.OWNER_TOKEN);

	// Disconnecting forgets both tokens.
	await client.call("cloud.disconnect");
	expect(client.secrets.CLOUD_OWNER_TOKEN).toBeUndefined();
	expect(client.secrets.CLOUD_CLOUDFLARE_TOKEN).toBeUndefined();
}, 30_000);

test("the new owner token takes a while to reach all of Cloudflare: setup waits until it's taken every time", async () => {
	const fake = new FakeCloudflare();
	const client = await start(fake);
	client.secrets[SECRET_OPENROUTER] = "sk-or-mac";
	// Refused, taken once, and refused again by another machine: seen on a real account.
	fake.spreading = [false, false, true, false, true, true];
	const { status } = await client.call("cloud.setup", { apiToken: CF_TOKEN });
	expect(status).toMatchObject({ connected: true, reachable: true, managed: true });
	expect(fake.spreading).toEqual([]);

	// A token you paste yourself is refused at once: nothing is on its way.
	fake.spreading = [];
	await expect(client.call("cloud.connect", { url: "https://piopio-cloud.acme.workers.dev", token: "wrong" })).rejects.toThrow(/refused that owner token/);

	// One that never arrives says what to do, and the cloud connected before stays.
	fake.spreading = Array.from({ length: 40 }, () => false);
	await expect(client.call("cloud.setup", { apiToken: CF_TOKEN })).rejects.toThrow(/Wait a minute and try again/);
	expect(await client.call("cloud.status")).toMatchObject({ connected: true });
}, 30_000);

test("signing in again renews the same cloud, and refuses another account", async () => {
	const fake = new FakeCloudflare();
	fake.accounts.push({ id: "acc2", name: "Work" });
	const client = await start(fake);
	client.secrets[SECRET_OPENROUTER] = "sk-or-mac";
	await client.call("cloud.setup", { apiToken: CF_TOKEN, accountId: "acc1" });
	const owner = fake.secrets.OWNER_TOKEN;
	await expect(client.call("cloud.setup", { apiToken: CF_TOKEN, accountId: "acc2" })).rejects.toThrow(/another Cloudflare account/);
	expect(fake.secrets.OWNER_TOKEN).toBe(owner);
	expect((await client.call("cloud.setup", { apiToken: CF_TOKEN, accountId: "acc1" })).status).toMatchObject({ connected: true, managed: true });
}, 30_000);

test("a new account without a workers.dev name gets one", async () => {
	const fake = new FakeCloudflare();
	fake.subdomain = undefined;
	const client = await start(fake);
	client.secrets[SECRET_OPENROUTER] = "sk-or-mac";
	const { status } = await client.call("cloud.setup", { apiToken: CF_TOKEN });
	expect(fake.subdomain).toMatch(/^piopio-[0-9a-f]{6}$/);
	expect(status.url).toBe(`https://piopio-cloud.${fake.subdomain}.workers.dev`);
}, 30_000);

test("a cloud connected by address and owner token can't be updated from here", async () => {
	const fake = new FakeCloudflare();
	const client = await start(fake);
	client.secrets[SECRET_OPENROUTER] = "sk-or-mac";
	fake.secrets.OWNER_TOKEN = "by-hand";
	await client.call("cloud.connect", { url: "https://piopio-cloud.acme.workers.dev", token: "by-hand" });
	await expect(client.call("cloud.update")).rejects.toThrow(/Set it up again with Cloudflare/);
}, 30_000);

test("Continue with Cloudflare: sign in in the browser, set up with it, Update renews it, Disconnect ends it", async () => {
	const fake = new FakeCloudflare();
	// No client (an empty id here; Piopio's own is built in): the app offers the token only.
	expect(await (await start(fake, { cloudflareOAuth: { id: "" } })).call("cloud.signInOffered")).toEqual({ offered: false });
	const client = await start(fake, { cloudflareOAuth: { id: "piopio-test-client", port: 0 } });
	client.secrets[SECRET_OPENROUTER] = "sk-or-mac";
	expect(await client.call("cloud.signInOffered")).toEqual({ offered: true });

	// The consent page, as the app opens it: Piopio's client, PKCE, the scopes, and back to this Mac.
	const signingIn = client.call<{ accounts: { id: string; name: string }[] }>("cloud.signIn");
	const auth = await until(() => client.notifications.find((n) => n.method === "cloud.auth" && n.params.event.type === "auth_url"));
	const page = new URL(auth.params.event.url);
	expect(`${page.origin}${page.pathname}`).toBe("https://dash.cloudflare.com/oauth2/auth");
	expect(Object.fromEntries(page.searchParams)).toMatchObject({ client_id: "piopio-test-client", response_type: "code", code_challenge_method: "S256", scope: "account-settings.read memberships.read workers-scripts.edit browser-rendering.write" });
	const redirect = new URL(page.searchParams.get("redirect_uri")!);
	expect(redirect.hostname).toBe("localhost");
	fake.challenge = page.searchParams.get("code_challenge")!;
	// A browser coming back with another state is refused; the right one finishes it.
	expect((await fetch(`http://127.0.0.1:${redirect.port}/callback?code=the-code&state=wrong`)).status).toBe(400);
	expect((await fetch(`http://127.0.0.1:${redirect.port}/callback?code=the-code&state=${page.searchParams.get("state")}`)).status).toBe(200);
	expect((await signingIn).accounts).toEqual([{ id: "acc1", name: "Ana's account" }]);

	// Set up with the sign-in: nothing pasted, the tokens in the Keychain, no API token kept.
	const { status } = await client.call("cloud.setup", { accountId: "acc1" });
	expect(status).toMatchObject({ connected: true, managed: true });
	expect(client.secrets.CLOUD_CLOUDFLARE_TOKEN).toBeUndefined();
	expect(JSON.parse(client.secrets.CLOUD_CLOUDFLARE_OAUTH!)).toMatchObject({ access: CF_TOKEN, refresh: "cf-refresh-1" });

	// Its access token expired: Update renews it with the refresh token, and keeps the new one Cloudflare gave.
	client.secrets.CLOUD_CLOUDFLARE_OAUTH = JSON.stringify({ access: "cf-expired", refresh: "cf-refresh-1", expiresAt: Date.now() - 1000 });
	await client.call("cloud.update");
	expect(fake.refreshes).toBe(1);
	expect(JSON.parse(client.secrets.CLOUD_CLOUDFLARE_OAUTH!)).toMatchObject({ access: CF_TOKEN, refresh: "cf-refresh-2" });

	// A sign-in Cloudflare won't renew: Update says where to sign in again.
	const kept = client.secrets.CLOUD_CLOUDFLARE_OAUTH;
	client.secrets.CLOUD_CLOUDFLARE_OAUTH = JSON.stringify({ access: "cf-expired", refresh: "cf-ended", expiresAt: Date.now() - 1000 });
	await expect(client.call("cloud.update")).rejects.toThrow(/choose Sign In to Cloudflare Again/);
	client.secrets.CLOUD_CLOUDFLARE_OAUTH = kept!;
	await client.call("cloud.update");

	// Disconnect ends the sign-in at Cloudflare too, and forgets it here.
	await client.call("cloud.disconnect");
	expect(fake.revoked).toEqual(["cf-refresh-2"]);
	expect(client.secrets.CLOUD_CLOUDFLARE_OAUTH).toBeUndefined();
});

test("a sign-in that's cancelled, or that Cloudflare refuses, says so and keeps nothing", async () => {
	const fake = new FakeCloudflare();
	const client = await start(fake, { cloudflareOAuth: { id: "piopio-test-client", port: 0 } });
	const cancelled = client.call("cloud.signIn");
	await until(() => client.notifications.find((n) => n.method === "cloud.auth"));
	await client.call("cloud.cancelSignIn");
	await expect(cancelled).rejects.toThrow(/Cancelled/);

	client.notifications.length = 0;
	const refused = client.call("cloud.signIn");
	const auth = await until(() => client.notifications.find((n) => n.method === "cloud.auth" && n.params.event.type === "auth_url"));
	const page = new URL(auth.params.event.url);
	fake.challenge = "not-the-one";
	await fetch(`${page.searchParams.get("redirect_uri")!.replace("localhost", "127.0.0.1")}?code=the-code&state=${page.searchParams.get("state")}`);
	await expect(refused).rejects.toThrow(/Cloudflare refused the sign-in: The code or its verifier is wrong/);
	expect(client.secrets.CLOUD_CLOUDFLARE_OAUTH).toBeUndefined();
	await expect(client.call("cloud.setup", {})).rejects.toThrow(/Sign in to Cloudflare, or paste an API token/);
});

async function until<T>(get: () => T | undefined, ms = 10_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = get();
		if (v) return v;
		if (Date.now() > end) throw new Error("timed out");
		await new Promise((r) => setTimeout(r, 20));
	}
}
