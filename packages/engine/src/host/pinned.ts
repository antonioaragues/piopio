/**
 * The Mac's side of reaching a Piopio Server whose certificate nobody signed (docs/spec/33 §5): the certificate it
 * presented when you paired is the only one trusted for it from then on (`ca`), and its fingerprint is checked in
 * place of the host name (an IP address, a name that changes). A server with a certificate a public authority signed
 * (your domain) is reached as any https site, with no pin.
 */
/// <reference path="./ws.d.ts" />
import type { IncomingMessage } from "node:http";
import { request as plainRequest } from "node:http";
import { request } from "node:https";
import type { Readable } from "node:stream";
import { connect } from "node:tls";
import { WebSocket as WS } from "ws";
import { fingerprintOf, fingerprintOfDer } from "./tls.js";

/** What a server presented: its certificate (PEM), whether a public authority vouches for it, and its fingerprint. */
export async function presentedCertificate(origin: string, timeoutMs = 10_000): Promise<{ pem: string; authorized: boolean; fingerprint: string }> {
	const url = new URL(origin);
	const port = Number(url.port || 443);
	const host = url.hostname.replace(/^\[|\]$/g, "");
	return new Promise((resolve, reject) => {
		const socket = connect({ host, port, servername: /^[\d.]+$|:/.test(host) ? undefined : host, rejectUnauthorized: false, timeout: timeoutMs } as never, () => {
			const cert = socket.getPeerCertificate(true);
			if (!cert?.raw) {
				socket.destroy();
				reject(new Error("it didn't present a certificate"));
				return;
			}
			const pem = `-----BEGIN CERTIFICATE-----\n${cert.raw.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`;
			resolve({ pem, authorized: socket.authorized, fingerprint: fingerprintOfDer(cert.raw) });
			socket.end();
		});
		socket.on("timeout", () => (socket.destroy(), reject(new Error("it didn't answer in time"))));
		socket.on("error", reject);
	});
}

/** TLS options that trust exactly this certificate, whatever name or address the server is reached at. */
function pinnedTls(pem: string) {
	const pin = fingerprintOf(pem);
	return {
		ca: pem,
		checkServerIdentity: (_host: string, cert: { raw: Buffer }) => (fingerprintOfDer(cert.raw) === pin ? undefined : new Error(`The server's certificate changed (it isn't the one paired: ${pin}). Pair it again if you replaced it.`)),
	};
}

/** `fetch` to a server pinned to `pem` (what CloudLink calls: GET and POST with JSON, a timeout signal). */
export function pinnedFetch(pem: string): typeof fetch {
	const tls = pinnedTls(pem);
	return ((input: string | URL | Request, init?: RequestInit) =>
		new Promise<Response>((resolve, reject) => {
			const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
			const headers = Object.fromEntries(new Headers(init?.headers).entries());
			const req = request(url, { method: init?.method ?? "GET", headers, ...tls } as never, (res) => {
				const chunks: Buffer[] = [];
				res.on("data", (c: Buffer) => chunks.push(c));
				res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 0, headers: res.headers as Record<string, string> })));
				res.on("error", reject);
			});
			init?.signal?.addEventListener("abort", () => req.destroy(new Error("timed out")), { once: true });
			req.on("error", reject);
			if (init?.body !== undefined && init.body !== null) req.write(typeof init.body === "string" || init.body instanceof Uint8Array ? init.body : String(init.body));
			req.end();
		})) as typeof fetch;
}

/** A WebSocket to a server pinned to `pem`, with the owner's token at the upgrade (as Node's own takes `{ headers }`). */
export function pinnedWebSocket(pem: string): (url: string, token: string) => WebSocket {
	const tls = pinnedTls(pem);
	return (url, token) => new WS(url, { headers: { Authorization: `Bearer ${token}` }, ...tls, handshakeTimeout: 15_000, maxPayload: 64 * 1024 * 1024 }) as unknown as WebSocket;
}

/**
 * A request to your server that streams both ways (Update, Back up, Restore: tens of MB or more), pinned to `pem` when
 * the server has its own certificate; resolves with the response as it starts.
 */
export function serverRequest(url: string, o: { method: string; headers: Record<string, string>; body?: Readable | Uint8Array; pem?: string; timeoutMs: number }): Promise<IncomingMessage> {
	const target = new URL(url);
	return new Promise((resolve, reject) => {
		const make = target.protocol === "http:" ? plainRequest : request;
		const req = make(target, { method: o.method, headers: o.headers, ...(o.pem ? pinnedTls(o.pem) : {}) } as never, resolve);
		req.setTimeout(o.timeoutMs, () => req.destroy(new Error("timed out")));
		req.on("error", reject);
		if (o.body instanceof Uint8Array) req.end(o.body);
		else if (o.body) {
			o.body.on("error", (error) => req.destroy(error));
			o.body.pipe(req);
		} else req.end();
	});
}

