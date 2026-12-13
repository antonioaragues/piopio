/**
 * The OAuth redirect back to Piopio (RFC 8252's loopback): a one-shot server on this Mac that takes the browser's
 * return once, checks its state, and shows a page that runs nothing. Apps' sign-ins and Cloudflare's use it.
 */
import { createServer, type Server } from "node:http";
import { CALLBACK_HEADERS, callbackPage } from "./callback-page.js";

/**
 * Listens on `host` (any free port, or `port` when the app's registration names one) for `/callback`; resolves with
 * the code once the browser comes back with the right state.
 */
export async function loopback(host: string, state: string, signal: AbortSignal, port = 0): Promise<{ server: Server; port: number; code: Promise<string> }> {
	let resolve!: (code: string) => void;
	let reject!: (error: Error) => void;
	const code = new Promise<string>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://localhost");
		if (url.pathname !== "/callback") return void res.writeHead(404).end();
		if (url.searchParams.get("state") !== state) {
			res.writeHead(400, CALLBACK_HEADERS).end(callbackPage("Something went wrong", "This sign-in link is out of date. Start again from Piopio."));
			return;
		}
		const error = url.searchParams.get("error");
		const got = url.searchParams.get("code");
		if (error || !got) {
			res.writeHead(400, CALLBACK_HEADERS).end(callbackPage("Not connected", "The sign-in was cancelled or refused. You can close this tab."));
			reject(new Error(error === "access_denied" ? "The sign-in was cancelled." : `The sign-in failed: ${error ?? "no code"}.`));
			return;
		}
		res.writeHead(200, CALLBACK_HEADERS).end(callbackPage("Connected", "You can close this tab and go back to Piopio."));
		resolve(got);
	});
	signal.addEventListener("abort", () => reject(new Error("Cancelled.")), { once: true });
	await new Promise<void>((res, rej) => {
		server.once("error", rej);
		server.listen(port, host === "localhost" ? "127.0.0.1" : host, () => res());
	});
	return { server, port: (server.address() as { port: number }).port, code };
}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const t = setTimeout(() => reject(new Error(message)), ms);
		promise.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)));
	});
}
