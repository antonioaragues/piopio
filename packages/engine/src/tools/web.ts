/**
 * Web tools for chat: `web_search` (OpenRouter's web plugin, with the user's key) and `web_fetch`
 * (download a page as markdown). Fetching refuses private and local addresses, re-checking every
 * redirect, so a page or prompt can't make the agent probe the user's network.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpRequest, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { Type } from "typebox";
import { defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import { DEFAULT_SEARCH_MODEL, fetchPage as runtimeFetchPage, isPrivateAddress, localName, pageResult, searchWeb, webSection, type WebResult } from "@piopio/runtime";
import type { ModelHub } from "../models.js";

export { WEB_EXTENSION, webSection } from "@piopio/runtime";
import { WEB_EXTENSION } from "@piopio/runtime";

export type WebOptions = {
	/** Allow fetching localhost/private addresses (tests only). */
	allowPrivate?: boolean;
	/** Model that runs OpenRouter's web plugin (cheap and fast is fine: the results are what matter). */
	searchModel?: string;
	fetchImpl?: typeof fetch;
	/** Root container whose search requests are billed. */
	scope?: string;
};

export function createWebExtension(hub: ModelHub, options: WebOptions = {}) {
	const fetchImpl = options.fetchImpl ?? fetch;

	const webSearch = defineTool({
		name: "web_search",
		description: "Search the web for current information. Returns a short summary and the sources (title, URL, snippet). Use it for recent events, facts you are unsure about, or anything that may have changed.",
		parameters: Type.Object({ query: Type.String({ description: "What to search for" }), max_results: Type.Optional(Type.Number({ minimum: 1, maximum: 10 })) }),
		execute: async (args) => {
			const r = await runWebSearch(hub, args, { ...options, fetchImpl });
			return { output: [{ type: "text", text: r.text }], ...(r.isError ? { isError: true } : {}), ...(r.details ? { details: r.details as never } : {}) };
		},
	});

	const webFetch = defineTool({
		name: "web_fetch",
		description: "Read a web page (http/https) and return its main content as markdown. Use it to read sources found with web_search or links the user shares.",
		parameters: Type.Object({ url: Type.String({ description: "The page URL" }) }),
		execute: async (args) => {
			const r = await runWebFetch(args.url, { ...options, fetchImpl });
			return { output: [{ type: "text", text: r.text }], ...(r.isError ? { isError: true } : {}), ...(r.details ? { details: r.details as never } : {}) };
		},
	});

	return defineExtension({
		name: WEB_EXTENSION,
		tools: [webSearch, webFetch],
		sections: [section("web", webSection)],
	});
}


export type { WebResult } from "@piopio/runtime";

/** web_search, shared by the pi-durable (threads) and pi SDK (Chat-lens projects) tools: the runtime's, with this Mac's key and ledger. */
export async function runWebSearch(hub: ModelHub, args: { query: string; max_results?: number }, options: WebOptions = {}): Promise<WebResult> {
	const credential = await hub.credentials.read("openrouter").catch(() => undefined);
	const key = credential?.type === "api_key" ? credential.key : undefined;
	const r = await searchWeb(args, { ...(key ? { key } : {}), model: options.searchModel ?? process.env.PIOPIO_SEARCH_MODEL ?? DEFAULT_SEARCH_MODEL, fetchImpl: options.fetchImpl ?? fetch });
	if (!r.isError) hub.ledger.recordCost("web_search", r.model, r.cost, options.scope);
	return { text: r.text, ...(r.isError ? { isError: true } : {}), ...(r.details ? { details: r.details } : {}) };
}

/** web_fetch, shared like runWebSearch. */
export async function runWebFetch(url: string, options: WebOptions = {}): Promise<WebResult> {
	return pageResult(await fetchPage(url, { allowPrivate: options.allowPrivate ?? false, fetchImpl: options.fetchImpl ?? fetch }));
}

export { parseSearchResponse, readCapped, readWithin, isPrivateAddress } from "@piopio/runtime";

/** The runtime's page fetch with this Mac's checks: every name resolved, every connection pinned to the checked address. */
export async function fetchPage(rawUrl: string, options: { allowPrivate: boolean; fetchImpl: typeof fetch }): Promise<{ url: string; title: string; markdown: string } | { error: string }> {
	const fetchImpl = !options.allowPrivate && options.fetchImpl === fetch ? publicFetch : options.fetchImpl;
	return runtimeFetchPage(rawUrl, { fetchImpl, isPrivate: (host) => !options.allowPrivate && isPrivateHost(host) });
}


export async function isPrivateHost(hostname: string): Promise<boolean> {
	const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
	if (localName(host)) return true;
	const addresses = isIP(host) ? [host] : await lookup(host, { all: true }).then((r) => r.map((a) => a.address)).catch(() => []);
	return addresses.length === 0 || addresses.some(isPrivateAddress);
}



/**
 * A request to a public address only: the name must not be a local one, and every address it resolves to must be
 * public. Resolves once and pins the checked address to the actual connection, retaining hostname/TLS checks.
 * Redirects are not followed: a caller that follows them (fetchPage) checks each hop the same way. No connection pool
 * can reuse an unchecked DNS result. Every engine fetch of an address a model, a page or a client chose goes through
 * this; tests can inject their own fetch instead.
 */
export const publicFetch: typeof fetch = async (input, init) => {
	const url = new URL(String(input));
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https addresses.");
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (localName(host)) throw new Error("Refusing a local or private network address.");
	const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
	if (!addresses.length || addresses.some(a => isPrivateAddress(a.address))) throw new Error("Refusing a local or private network address.");
	const address = addresses[0]!;
	return new Promise<Response>((resolve, reject) => {
		const requestOptions: RequestOptions & { autoSelectFamily: boolean } = {
			method: "GET", agent: false, autoSelectFamily: false,
			headers: Object.fromEntries(new Headers(init?.headers)),
			...(init?.signal ? { signal: init.signal } : {}),
			lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
		};
		const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, requestOptions, response => {
			const headers = new Headers();
			for (const [key, value] of Object.entries(response.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
			const status = response.statusCode ?? 502;
			resolve(new Response([101, 204, 205, 304].includes(status) ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, headers }));
		});
		request.on("error", reject);
		request.end();
	});
};
