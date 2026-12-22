/**
 * Signing in to Cloudflare in the browser (docs/spec/30 §3.3, 2026-12-13): OAuth's authorization code with PKCE, as a
 * public client (no secret in the app), the browser coming back to this Mac on a loopback address. What the deploy
 * then does is the same as with a pasted API token: the access token goes where the API token went.
 *
 * Cloudflare's self-managed OAuth clients (2026-06-03): its endpoints are documented
 * (https://developers.cloudflare.com/fundamentals/oauth/integrate-with-cloudflare/), its scope IDs come from its API
 * (below). Whether a loopback redirect works in the end and whether refresh tokens come aren't documented: the private
 * trial says (docs/setup.md §14). Until Piopio's client ID is set, the app offers only the token.
 */
import { createHash, randomBytes } from "node:crypto";
import type { ProviderAuthEvent } from "@piopio/protocol";
import { loopback, withTimeout } from "./connectors/loopback.js";
import { EngineError } from "./models.js";

/**
 * Piopio's client at Cloudflare (registered 2026-12-13, private until it's tried; docs/setup.md §14): public (PKCE),
 * so its id is no secret.
 */
export const CLOUDFLARE_CLIENT_ID: string | undefined = "818a7b36b29bb5459e6c74ba4e315d56";

/**
 * What the deploy needs (docs/spec/30 §13), as Cloudflare's `GET /client/v4/oauth/scopes` names them (read
 * 2026-12-13): the accounts you belong to and the one chosen (`memberships.read`, `account-settings.read`, as the "Edit
 * Cloudflare Workers" token template has them); the Worker itself, with its Durable Objects migrations, secrets,
 * workers.dev address and the account's subdomain (`workers-scripts.edit`, "Workers Editor": the dashboard's form
 * offers Admin, Edit, Content Read and Metadata Read for Workers, not the list's `workers-scripts.write`); its browser binding
 * (`browser-rendering.write`). No `offline_access`: Cloudflare doesn't list it for clients, and asking for a scope the
 * client doesn't have could refuse the sign-in. A refresh token that comes anyway is used.
 */
export const CLOUDFLARE_SCOPES = ["account-settings.read", "memberships.read", "workers-scripts.edit", "browser-rendering.write"];

/** The redirect port registered with the client (an exact redirect URL is the safe assumption). */
export const CLOUDFLARE_REDIRECT_PORT = 8977;

/** Where Cloudflare's OAuth lives, and the client: Piopio's own, or one from the environment, or a test's. */
export type CloudflareClient = { id: string; scopes: string[]; port: number; authorize: string; token: string; revoke: string };

export type CloudflareTokens = { access: string; refresh?: string; expiresAt?: number };

const LOGIN_TIMEOUT_MS = 10 * 60_000;

/** The client to sign in with, or none (the app then offers the token only). The environment overrides each part. */
export function cloudflareClient(overrides: Partial<CloudflareClient> = {}, env: NodeJS.ProcessEnv = process.env): CloudflareClient | undefined {
	const id = overrides.id ?? env.PIOPIO_CLOUDFLARE_CLIENT_ID ?? CLOUDFLARE_CLIENT_ID;
	if (!id) return undefined;
	const scopes = overrides.scopes ?? env.PIOPIO_CLOUDFLARE_SCOPES?.split(/[\s,]+/).filter(Boolean) ?? CLOUDFLARE_SCOPES;
	const port = overrides.port ?? (env.PIOPIO_CLOUDFLARE_REDIRECT_PORT ? Number(env.PIOPIO_CLOUDFLARE_REDIRECT_PORT) : CLOUDFLARE_REDIRECT_PORT);
	return {
		id,
		scopes,
		port,
		authorize: overrides.authorize ?? "https://dash.cloudflare.com/oauth2/auth",
		token: overrides.token ?? "https://dash.cloudflare.com/oauth2/token",
		revoke: overrides.revoke ?? "https://dash.cloudflare.com/oauth2/revoke",
	};
}

/**
 * The sign-in: the browser opens Cloudflare's consent page (`emit` gives the app its address), you pick the account
 * and allow it, and Cloudflare sends the browser back here with a code, which buys the tokens.
 */
export async function signInCloudflare(client: CloudflareClient, o: { signal: AbortSignal; emit: (event: ProviderAuthEvent) => void; fetchImpl: typeof fetch }): Promise<CloudflareTokens> {
	const verifier = randomBytes(32).toString("base64url");
	const challenge = createHash("sha256").update(verifier).digest("base64url");
	const state = randomBytes(16).toString("base64url");
	const { server, port, code } = await loopback("localhost", state, o.signal, client.port).catch((error: unknown) => {
		throw new EngineError("ENGINE_UNAVAILABLE", `Piopio couldn't wait for Cloudflare's answer on port ${client.port} of this Mac (${(error as Error).message}). Another app may be using it: close it and try again.`);
	});
	try {
		const redirectUri = `http://localhost:${port}/callback`;
		const params = new URLSearchParams({ client_id: client.id, response_type: "code", redirect_uri: redirectUri, scope: client.scopes.join(" "), state, code_challenge: challenge, code_challenge_method: "S256" });
		o.emit({ type: "auth_url", url: `${client.authorize}?${params}`, instructions: "Sign in to Cloudflare in your browser and allow Piopio. This continues when you're done." });
		const authCode = await withTimeout(code, LOGIN_TIMEOUT_MS, "The sign-in timed out. Try again.").catch((error: unknown) => {
			throw new EngineError("AUTH", (error as Error).message);
		});
		o.emit({ type: "progress", message: "Finishing the sign-in…" });
		return await tokenRequest(client, { grant_type: "authorization_code", code: authCode, redirect_uri: redirectUri, code_verifier: verifier, client_id: client.id }, o.fetchImpl);
	} finally {
		server.close();
	}
}

/** What to do about a sign-in that ended, by its name in the app (CloudSettings.swift). */
const SIGN_IN_AGAIN = "In Settings › Cloud, open the ⋯ menu beside Update and choose Sign In to Cloudflare Again.";

/** A fresh access token from the refresh token; Cloudflare may send a new refresh token too (rotation). */
export async function refreshCloudflare(client: CloudflareClient, tokens: CloudflareTokens, fetchImpl: typeof fetch): Promise<CloudflareTokens> {
	if (!tokens.refresh) throw new EngineError("AUTH", `Your Cloudflare sign-in expired. ${SIGN_IN_AGAIN}`);
	const next = await tokenRequest(client, { grant_type: "refresh_token", refresh_token: tokens.refresh, client_id: client.id }, fetchImpl).catch((error: unknown) => {
		throw new EngineError("AUTH", `Your Cloudflare sign-in can't be renewed (${(error as Error).message}). ${SIGN_IN_AGAIN}`);
	});
	return { ...next, ...(next.refresh ? {} : { refresh: tokens.refresh }) };
}

/** Ends the sign-in at Cloudflare too (RFC 7009), when you disconnect; a refusal changes nothing here. */
export async function revokeCloudflare(client: CloudflareClient, tokens: CloudflareTokens, fetchImpl: typeof fetch): Promise<void> {
	const token = tokens.refresh ?? tokens.access;
	await fetchImpl(client.revoke, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, client_id: client.id }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
}

/** Whether the access token is still good for a while (a deploy takes a minute or two). */
export function fresh(tokens: CloudflareTokens, now = Date.now()): boolean {
	return tokens.expiresAt === undefined || tokens.expiresAt - now > 5 * 60_000;
}

async function tokenRequest(client: CloudflareClient, body: Record<string, string>, fetchImpl: typeof fetch): Promise<CloudflareTokens> {
	let res: Response;
	try {
		res = await fetchImpl(client.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(20_000) });
	} catch (error) {
		throw new EngineError("ENGINE_UNAVAILABLE", `Cloudflare didn't answer (${(error as Error).message}).`);
	}
	const json = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
	if (!res.ok || !json.access_token) throw new EngineError("AUTH", `Cloudflare refused the sign-in: ${json.error_description ?? json.error ?? res.statusText}.`);
	return { access: json.access_token, ...(json.refresh_token ? { refresh: json.refresh_token } : {}), ...(json.expires_in !== undefined ? { expiresAt: Date.now() + json.expires_in * 1000 } : {}) };
}
