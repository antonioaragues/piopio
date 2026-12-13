/**
 * Cloud agents' browser (docs/spec/30 §4.2, K6): Cloudflare Browser Run, driven by the runtime's `CdpBrowser` (the same
 * as a Piopio Server's Chromium) over a Browser Run session's DevTools socket. Not the Agents SDK's `agents/browser`:
 * that entry brings `@cloudflare/codemode`, and the socket is plain DevTools. Tests drive a local Chrome instead
 * (`PIOPIO_TEST_CDP_URL`).
 */
import { awayBrowserSection, CdpBrowser, cdpOverSocket, plainlyPrivate, type CdpLike, type CookieJar, type SavedCookie } from "@piopio/runtime";
import type { Env } from "./env.js";

/** How long Browser Run keeps a session that nothing uses (its idle limit; the most it allows is ten minutes). */
const KEEP_ALIVE_MS = 10 * 60_000;

/**
 * A Browser Run session's DevTools socket: the binding's own endpoint, upgraded (as the Agents SDK's `connectBrowser`
 * does), deleted when the socket closes so it stops being billed.
 */
async function openBrowserRun(binding: Fetcher, onClose: () => void): Promise<CdpLike> {
	const res = await binding.fetch(`https://localhost/v1/devtools/browser?keep_alive=${KEEP_ALIVE_MS}`, { headers: { Upgrade: "websocket" } });
	const ws = res.webSocket;
	if (!ws) throw new Error(`Browser Run didn't open a session (${res.status}).`);
	const session = res.headers.get("cf-browser-session-id");
	ws.accept();
	return cdpOverSocket(ws as never, () => {
		if (session) void binding.fetch(`https://localhost/v1/devtools/browser/${session}`, { method: "DELETE" }).catch(() => undefined);
		onClose();
	});
}

/** Tests: a local Chrome's DevTools, found by its /json/version and opened as a Worker opens any WebSocket. */
async function openLocal(base: string, onClose: () => void): Promise<CdpLike> {
	const { webSocketDebuggerUrl } = (await (await fetch(`${base}/json/version`)).json()) as { webSocketDebuggerUrl: string };
	const res = await fetch(webSocketDebuggerUrl.replace(/^ws/, "http"), { headers: { Upgrade: "websocket" } });
	const ws = res.webSocket;
	if (!ws) throw new Error(`Chrome didn't open DevTools (${res.status}).`);
	ws.accept();
	return cdpOverSocket(ws as never, onClose);
}

/**
 * The browser for one agent's object, or nothing when the Worker has no Browser Run binding (deployed before K6). Its
 * cookies are kept in the object's storage (33 §20), so a sign-in outlives Browser Run's session; retiring the agent
 * deletes them with everything else.
 */
export function cloudBrowser(env: Env, storage?: DurableObjectStorage): CdpBrowser | undefined {
	if (!env.BROWSER && !env.PIOPIO_TEST_CDP_URL) return undefined;
	const browser: CdpBrowser = new CdpBrowser(() => (env.PIOPIO_TEST_CDP_URL ? openLocal(env.PIOPIO_TEST_CDP_URL, () => browser.lost()) : openBrowserRun(env.BROWSER!, () => browser.lost())), "Your cloud's", storage ? storageCookieJar(storage) : undefined);
	return browser;
}

const COOKIES = "browser:cookies:";

/** A profile's cookies under one key of a Durable Object's storage. */
function storageCookieJar(storage: DurableObjectStorage): CookieJar {
	return {
		load: (profile) => storage.get<SavedCookie[]>(`${COOKIES}${profile}`),
		save: (profile, cookies) => storage.put(`${COOKIES}${profile}`, cookies),
		forget: async (profile) => void (await storage.delete(`${COOKIES}${profile}`)),
	};
}

/** Before the browser opens an address: http(s), and nothing local or private (the Worker can't resolve names). */
export async function cloudCheckUrl(raw: string): Promise<string | undefined> {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return `Not a URL: ${raw}`;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return "The browser opens only http and https addresses.";
	if (plainlyPrivate(url.hostname)) return `Refusing to open ${url.hostname}: it is a local or private network address.`;
	return undefined;
}

/** What a cloud agent is told about its browser: it's in the cloud, and has none of the owner's sign-ins. */
/** Its prompt section: the runtime's, for the cloud (a server's agents get the same, for the server). */
export const CLOUD_BROWSER_SECTION = awayBrowserSection("cloud");
