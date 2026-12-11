/**
 * The page a browser shows when a sign-in comes back to Piopio (an app's OAuth redirect to loopback). Every such page
 * is made here: its words are escaped, whoever wrote them, and it may run nothing and load nothing.
 */
import { escapeHtml } from "../tools/html.js";

/** No scripts, frames, forms or loads: the page is its own inline style and text. */
export const CALLBACK_CSP = "default-src 'none'; style-src 'unsafe-inline'";

/** Headers for a callback page's response. */
export const CALLBACK_HEADERS = { "content-type": "text/html; charset=utf-8", "content-security-policy": CALLBACK_CSP, "cache-control": "no-store" } as const;

/**
 * The page, with the policy in it too: some pages are served by a library that sets its own headers
 * (`listenForLoopbackSignIn`).
 */
export function callbackPage(title: string, text: string): string {
	const t = escapeHtml(title);
	return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CALLBACK_CSP}"><title>${t}</title><body style="font:15px -apple-system;margin:80px auto;max-width:420px;text-align:center"><h2>${t}</h2><p>${escapeHtml(text)}</p></body>`;
}
