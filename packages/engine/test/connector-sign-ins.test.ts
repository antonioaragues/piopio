/**
 * Whether a connected app's sign-in still works, looked at before something needs it (docs/spec/12): Google lists its
 * tools to anyone, so an ended sign-in looked connected until its first use (2026-12-22).
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ConnectorHub } from "../src/connectors/hub.js";
import { SecretBroker } from "../src/secrets.js";

type Token = "renews" | "refused" | "offline";
const account = (connector: string) => ({ id: `${connector}:me`, connector, label: "me@example.com", addedAt: "2026-12-01T00:00:00.000Z" });

/** A hub with Gmail (its MCP server) and Outlook (its API) connected; `token` is how their token endpoints answer. */
async function hub(options: { token: Token; expired?: boolean; stored?: boolean }) {
	const home = mkdtempSync(join(tmpdir(), "piopio-signins-"));
	writeFileSync(join(home, "connectors.json"), JSON.stringify({ accounts: [account("gmail"), account("outlook")], settings: { gmail: { clientId: "c" } } }));
	const answer = { token: options.token };
	const renewals: string[] = [];
	const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
	const fetchImpl = (async (input: string | URL) => {
		const url = String(input);
		if (url.includes("openid-configuration")) return json(200, { issuer: "https://accounts.google.com", authorization_endpoint: "https://accounts.google.com/authorize", token_endpoint: "https://oauth2.googleapis.com/token", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
		if (!url.includes("/token")) return json(404, {});
		renewals.push(url);
		if (answer.token === "offline") throw new TypeError("fetch failed");
		if (answer.token === "refused") return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
		return json(200, { access_token: "new", refresh_token: "r2", token_type: "Bearer", expires_in: 3600 });
	}) as unknown as typeof fetch;
	const secrets = new SecretBroker({});
	secrets.addRequester(async () => null);
	const made = new ConnectorHub(secrets, { home, fetchImpl });
	const at = options.expired === false ? Date.now() + 3600_000 : Date.now() - 1000;
	if (options.stored !== false) {
		const gmailUrl = (made.definition("gmail") as { mcp: { url: string } }).mcp.url;
		await secrets.set("connector.gmail.me", JSON.stringify({ serverUrl: gmailUrl, tokens: { access_token: "old", refresh_token: "r1", token_type: "Bearer" }, tokensExpireAt: at }));
		await secrets.set("connector.outlook.me", JSON.stringify({ access: "old", refresh: "r1", expires: at }));
	}
	await secrets.set("connector.gmail.clientSecret", "not-a-secret");
	let changes = 0;
	made.onChange = () => void changes++;
	return { hub: made, answer, renewals, changes: () => changes, problems: () => [made.problem("gmail:me"), made.problem("outlook:me")] };
}

/** pi-mcp renews through the global fetch: the same fake answers both. */
async function withFetch<T>(h: { hub: ConnectorHub }, run: () => Promise<T>): Promise<T> {
	const real = globalThis.fetch;
	globalThis.fetch = (h.hub as unknown as { options: { fetchImpl: typeof fetch } }).options.fetchImpl;
	try {
		return await run();
	} finally {
		globalThis.fetch = real;
	}
}

test("an ended sign-in shows before anything uses it, and goes once it works", async () => {
	const h = await hub({ token: "refused" });
	await withFetch(h, () => h.hub.checkSignIns());
	expect(h.problems()).toEqual([expect.stringMatching(/^Gmail \(me@example\.com\) needs you to sign in again/), expect.stringMatching(/^Outlook \(me@example\.com\) needs you to sign in again/)]);
	expect(h.changes()).toBe(2);
	// Asked again soon after (each time Settings lists them): not looked at again.
	const asked = h.renewals.length;
	await withFetch(h, () => h.hub.checkSignIns());
	expect(h.renewals).toHaveLength(asked);
});

test("a sign-in that renews stays connected", async () => {
	const h = await hub({ token: "renews" });
	await withFetch(h, () => h.hub.checkSignIns());
	expect(h.problems()).toEqual([undefined, undefined]);
	expect(h.renewals).toHaveLength(2);
	expect(h.changes()).toBe(0);
});

test("no network, tokens still good or tokens nobody could read say nothing about the sign-in", async () => {
	const offline = await hub({ token: "offline" });
	await withFetch(offline, () => offline.hub.checkSignIns());
	expect(offline.problems()).toEqual([undefined, undefined]);
	expect(offline.renewals.length).toBeGreaterThanOrEqual(2);
	// Back online after a wake: looked at at once.
	offline.answer.token = "refused";
	await withFetch(offline, () => offline.hub.checkSignIns(true));
	expect(offline.problems().every(Boolean)).toBe(true);

	const good = await hub({ token: "refused", expired: false });
	await withFetch(good, () => good.hub.checkSignIns());
	expect(good.renewals).toEqual([]);
	expect(good.problems()).toEqual([undefined, undefined]);

	const unread = await hub({ token: "refused", stored: false });
	await withFetch(unread, () => unread.hub.checkSignIns());
	expect(unread.problems()).toEqual([undefined, undefined]);
});
