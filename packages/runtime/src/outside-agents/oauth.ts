/**
 * The OAuth 2.1 pieces both outside-agent servers share (docs/spec/41 §6): the engine's (engine/src/outside/server.ts,
 * on the Mac and at a server's front door) and the Cloudflare Worker's (cloud/src/outside/, MS3). Pure: what a redirect
 * may be, the two metadata documents, and the sign-in page, which only says to approve in Piopio and waits.
 */
import { escapeHtml } from "../tools/escape.js";

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/;

/** Loopback http (any port at sign-in, RFC 8252 §7.3), https, or an app's own scheme; never script or data. */
export function redirectAllowed(uri: string): boolean {
	let u: URL;
	try {
		u = new URL(uri);
	} catch {
		return false;
	}
	if (u.hash) return false;
	if (u.protocol === "https:") return true;
	if (u.protocol === "http:") return LOOPBACK.test(uri);
	return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !["javascript:", "data:", "file:", "vbscript:", "blob:", "about:"].includes(u.protocol);
}

/** Registered and given redirects match; a loopback one with any port. */
export function sameRedirect(registered: string, given: string): boolean {
	if (registered === given) return true;
	if (!LOOPBACK.test(registered) || !LOOPBACK.test(given)) return false;
	const a = new URL(registered);
	const b = new URL(given);
	return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

/** Where the sign-in goes back to, for the sheet: a host, or an app's scheme. */
export function redirectLabel(uri: string): string {
	const u = new URL(uri);
	return u.protocol === "http:" || u.protocol === "https:" ? u.host : `${u.protocol}//`;
}

export function withParams(uri: string, params: Record<string, string>): string {
	const u = new URL(uri);
	for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
	return u.toString();
}

/** Protected resource metadata (RFC 9728) for the MCP endpoint at `${base}/mcp`. */
export function resourceMetadata(base: string) {
	return { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"], scopes_supported: ["piopio"], resource_name: "Piopio" };
}

/** Authorization server metadata (RFC 8414): code with PKCE S256, refresh tokens, public clients only. */
export function serverMetadata(base: string) {
	return {
		issuer: base,
		authorization_endpoint: `${base}/authorize`,
		token_endpoint: `${base}/token`,
		registration_endpoint: `${base}/register`,
		response_types_supported: ["code"],
		grant_types_supported: ["authorization_code", "refresh_token"],
		code_challenge_methods_supported: ["S256"],
		token_endpoint_auth_methods_supported: ["none"],
		scopes_supported: ["piopio"],
		client_id_metadata_document_supported: true,
	};
}

/** The paths an outside-agent server answers, for a front door (or the Worker) to hand over. */
export function outsideOwns(path: string): boolean {
	return path === "/mcp" || path === "/register" || path === "/authorize" || path === "/authorize/wait" || path === "/token" || path.startsWith("/.well-known/oauth-") || path.startsWith("/.well-known/openid-configuration");
}

/** CORS for the metadata and OAuth routes: a browser-based client reads them from its own page. */
export function outsideCors(): Record<string, string> {
	return { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "authorization, content-type, mcp-protocol-version" };
}

/**
 * The authorize page: a line, and, while it waits, a script that goes on once you answered in the app. `line` is HTML
 * (callers escape what they put in it). Its headers keep it out of frames and caches, and let only its own script run.
 */
export function authorizePage(title: string, line: string, waitId?: string): { html: string; headers: Record<string, string> } {
	const script = waitId
		? `<script>(async function poll(){try{const r=await fetch("/authorize/wait?id=${encodeURIComponent(waitId)}");const s=await r.json();if(s.state==="done"){document.getElementById("line").textContent="Done. You can close this page.";location.href=s.location;return}if(s.state==="gone"){document.getElementById("line").textContent="This sign-in timed out. Connect again from the app.";return}}catch(e){}setTimeout(poll,1000)})()</script>`
		: "";
	return {
		headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; style-src 'unsafe-inline'" },
		html: `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)} · Piopio</title><style>body{font:15px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:90vh;color:#222}main{max-width:420px;text-align:center}h1{font-size:20px;font-weight:600}p{color:#666;line-height:1.45}</style></head><body><main><h1>${escapeHtml(title)}</h1><p id="line">${line}</p></main>${script}</body></html>`,
	};
}
