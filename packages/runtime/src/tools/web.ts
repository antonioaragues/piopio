/**
 * The web tools' portable part (docs/spec/30 K4): `web_search` through OpenRouter's web plugin and `web_fetch` with
 * every redirect checked, as plain `fetch`, so they run on the Mac and in the Cloudflare Worker alike. The Mac wraps
 * fetching with its own DNS check and a connection pinned to the checked address (engine/src/tools/web.ts); in the
 * Worker, names that are local by themselves and private addresses written as such are refused, and Cloudflare's
 * network can't reach a private one anyway.
 */
import { Type } from "typebox";
import { defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import { htmlToMarkdown } from "./html.js";

export const WEB_EXTENSION = "piopio-web";
export const DEFAULT_SEARCH_MODEL = "deepseek/deepseek-v4.1-flash";
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 25_000;

export type WebResult = { text: string; isError?: boolean; details?: Record<string, unknown> };
export type SearchSource = { title: string; url: string; snippet: string };

/**
 * System prompt note for the web tools. No date here: the system prompt changed with it every day (docs/spec/38 TC6);
 * the clock's [Sent …] line on the day's first message has it.
 */
export const webSection = () =>
	"You can search the web with web_search and read pages with web_fetch. Use them when the answer depends on current or specific information, and link the sources you used. Today's date is on the latest [Sent …] line.";

/** web_search: OpenRouter's web plugin with this key, whatever model the conversation uses (docs/spec/10 §10.7). */
export async function searchWeb(args: { query: string; max_results?: number }, o: { key?: string; model?: string; fetchImpl?: typeof fetch }): Promise<WebResult & { cost?: number; model: string }> {
	const model = o.model ?? DEFAULT_SEARCH_MODEL;
	if (!o.key) return { text: "Web search needs OpenRouter connected (Settings › Models). Tell the user, and answer from what you know.", isError: true, model };
	const response = await (o.fetchImpl ?? fetch)("https://openrouter.ai/api/v1/chat/completions", {
		method: "POST",
		headers: { authorization: `Bearer ${o.key}`, "content-type": "application/json", "x-title": "Piopio" },
		body: JSON.stringify({
			model,
			plugins: [{ id: "web", max_results: Math.round(args.max_results ?? 5) }],
			messages: [{ role: "user", content: `Search the web and summarize what you find, briefly and factually, citing sources.\n\nQuery: ${args.query}` }],
		}),
		signal: AbortSignal.timeout(60_000),
	});
	const body = await response.text();
	if (!response.ok) return { text: `Web search failed (${response.status}): ${body.slice(0, 300)}`, isError: true, model };
	const json = JSON.parse(body) as { usage?: { cost?: number } };
	const { summary, sources } = parseSearchResponse(json);
	return { text: formatSearch(args.query, summary, sources), details: { type: "web", results: sources }, ...(json.usage?.cost !== undefined ? { cost: json.usage.cost } : {}), model };
}

/** OpenRouter returns the plugin's results as `url_citation` annotations on the message. */
export function parseSearchResponse(json: unknown): { summary: string; sources: SearchSource[] } {
	const message = (json as { choices?: { message?: { content?: string; annotations?: unknown[] } }[] }).choices?.[0]?.message;
	const sources: SearchSource[] = [];
	const seen = new Set<string>();
	for (const a of message?.annotations ?? []) {
		const c = (a as { type?: string; url_citation?: { url?: string; title?: string; content?: string } }).url_citation;
		if ((a as { type?: string }).type !== "url_citation" || !c?.url || seen.has(c.url)) continue;
		seen.add(c.url);
		sources.push({ title: c.title?.trim() || c.url, url: c.url, snippet: (c.content ?? "").replace(/\s+/g, " ").trim().slice(0, 400) });
	}
	return { summary: (message?.content ?? "").trim(), sources };
}

function formatSearch(query: string, summary: string, sources: SearchSource[]): string {
	const list = sources.map((s, i) => `${i + 1}. ${s.title}\n   ${s.url}${s.snippet ? `\n   ${s.snippet}` : ""}`).join("\n");
	return `Results for "${query}"\n\n${summary}\n\nSources:\n${list || "(none returned)"}`;
}

/** Names that are this machine or its network whatever DNS says (`localhost.` is `localhost`). */
export function localName(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/\.$/, "");
	return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal");
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** An address that isn't a public one (IPv4 or IPv6, as written). */
export function isPrivateAddress(address: string): boolean {
	if (IPV4.test(address)) {
		const [a, b, c] = address.split(".").map(Number) as [number, number, number];
		return a >= 224 || (a === 192 && (b === 0 || b === 2)) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113) || a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
	}
	if (!address.includes(":")) return true;
	// URL canonicalization turns dotted IPv4 mappings into hexadecimal IPv6 groups.
	const normalized = new URL(`http://[${address}]/`).hostname.slice(1, -1);
	if (normalized.startsWith("::ffff:")) {
		const tail = normalized.slice(7).split(":");
		const value = parseInt(tail[0]!, 16) * 65536 + parseInt(tail[1]!, 16);
		return isPrivateAddress([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join("."));
	}
	// Accept global unicast only. This also excludes unspecified, link-local, multicast,
	// unique-local, IPv4-compatible and transition ranges.
	return !/^[23][0-9a-f]{3}:/.test(normalized) || normalized.startsWith("2001:db8:") || normalized.startsWith("2002:") || normalized.startsWith("2001::") || normalized.startsWith("2001:0:");
}

/** Without DNS (the Worker): a local name, or a private address written as one. */
export function plainlyPrivate(hostname: string): boolean {
	const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
	return localName(host) || ((IPV4.test(host) || host.includes(":")) && isPrivateAddress(host));
}

/**
 * A page as markdown, following up to five redirects and checking each hop with `isPrivate` (the Mac resolves the
 * name; the Worker can't). `fetchImpl` gets each hop with `redirect: "manual"`.
 */
export async function fetchPage(rawUrl: string, o: { fetchImpl: typeof fetch; isPrivate: (hostname: string) => boolean | Promise<boolean> }): Promise<{ url: string; title: string; markdown: string } | { error: string }> {
	let url: URL;
	try {
		url = new URL(rawUrl);
	} catch {
		return { error: `Not a valid URL: ${rawUrl}` };
	}
	for (let hop = 0; hop <= 5; hop++) {
		if (url.protocol !== "http:" && url.protocol !== "https:") return { error: "Only http and https pages can be read." };
		if (await o.isPrivate(url.hostname)) return { error: `Refusing to read ${url.hostname}: it is a local or private network address.` };
		// Called on its own, not as `o.fetchImpl(…)`: workerd refuses a `fetch` called with another `this`.
		const fetchImpl = o.fetchImpl;
		const response = await fetchImpl(url, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (Macintosh) Piopio/0.1", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout(30_000) });
		if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
			url = new URL(response.headers.get("location")!, url);
			continue;
		}
		if (!response.ok) return { error: `The page returned HTTP ${response.status}.` };
		const type = response.headers.get("content-type") ?? "";
		const body = await readCapped(response, MAX_PAGE_BYTES);
		if (/html/i.test(type) || /^\s*</.test(body)) {
			const { title, markdown } = htmlToMarkdown(body, url.toString());
			return { url: url.toString(), title, markdown };
		}
		if (/^text\/|json|xml|javascript/i.test(type)) return { url: url.toString(), title: "", markdown: body };
		return { error: `Can't read this kind of content (${type || "unknown type"}).` };
	}
	return { error: "Too many redirects." };
}

/** A fetched page as the tool answers it: a heading, its source, and the markdown (cut at 25 000 characters). */
export function pageResult(page: { url: string; title: string; markdown: string } | { error: string }): WebResult {
	if ("error" in page) return { text: page.error, isError: true };
	let text = page.markdown;
	if (text.length > MAX_OUTPUT_CHARS) text = `${text.slice(0, MAX_OUTPUT_CHARS)}\n\n[… truncated: the page has ${page.markdown.length} characters]`;
	return { text: `# ${page.title || page.url}\nSource: ${page.url}\n\n${text}`, details: { type: "page", url: page.url, title: page.title } };
}

/** The body's first `max` bytes as text; the rest is never read. */
export async function readCapped(response: Response, max: number): Promise<string> {
	const { bytes } = await readBytes(response, max);
	return new TextDecoder().decode(bytes);
}

/** The whole body as text, or undefined when it's over `max` bytes (reading stops there). */
export async function readWithin(response: Response, max: number): Promise<string | undefined> {
	const { bytes, over } = await readBytes(response, max);
	return over ? undefined : new TextDecoder().decode(bytes);
}

async function readBytes(response: Response, max: number): Promise<{ bytes: Uint8Array; over: boolean }> {
	if (!response.body) return { bytes: new Uint8Array(0), over: false };
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	let over = false;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		total += value.byteLength;
		if (total > max) {
			over = true;
			break;
		}
	}
	await reader.cancel().catch(() => undefined);
	const all = new Uint8Array(Math.min(total, max));
	let at = 0;
	for (const c of chunks) {
		const take = Math.min(c.byteLength, all.length - at);
		all.set(c.subarray(0, take), at);
		at += take;
		if (at >= all.length) break;
	}
	return { bytes: all, over };
}

/**
 * The pi-durable extension with both tools: agents (Mac and cloud) and cloud chats. `key` is the OpenRouter key now;
 * `onCost` hears what each search cost (the budget, the usage ledger).
 */
export function webExtension(o: { key: () => string | undefined | Promise<string | undefined>; fetchImpl?: typeof fetch; isPrivate?: (hostname: string) => boolean | Promise<boolean>; searchModel?: string; onCost?: (model: string, cost: number | undefined) => void }) {
	const fetchImpl: typeof fetch = o.fetchImpl ?? ((input, init) => fetch(input, init));
	const out = (r: WebResult) => ({ output: [{ type: "text" as const, text: r.text }], ...(r.isError ? { isError: true } : {}), ...(r.details ? { details: r.details as never } : {}) });
	return defineExtension({
		name: WEB_EXTENSION,
		tools: [
			defineTool({
				name: "web_search",
				description: "Search the web for current information. Returns a short summary and the sources (title, URL, snippet). Use it for recent events, facts you are unsure about, or anything that may have changed.",
				parameters: Type.Object({ query: Type.String({ description: "What to search for" }), max_results: Type.Optional(Type.Number({ minimum: 1, maximum: 10 })) }),
				execute: async (args) => {
					const r = await searchWeb(args, { key: await o.key(), fetchImpl, ...(o.searchModel ? { model: o.searchModel } : {}) });
					if (!r.isError) o.onCost?.(r.model, r.cost);
					return out(r);
				},
			}),
			defineTool({
				name: "web_fetch",
				description: "Read a web page (http/https) and return its main content as markdown. Use it to read sources found with web_search or links the user shares.",
				parameters: Type.Object({ url: Type.String({ description: "The page URL" }) }),
				execute: async (args) => out(pageResult(await fetchPage(args.url, { fetchImpl, isPrivate: o.isPrivate ?? plainlyPrivate }))),
			}),
		],
		sections: [section("web", webSection)],
	});
}
