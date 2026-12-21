/**
 * A model stream that stalls is an error pi retries (docs/spec/58 PU9). A request that stays open with nothing arriving
 * never fails by itself, so pi's auto-retry never starts; the common case is a socket left dead by a sleep. The guard
 * goes in through pi-ai's own `fetch` option, on the one ModelRuntime every conversation shares (models.ts), and fails
 * such a request with an error whose words pi-ai already retries ("timed out").
 *
 * Node's timers don't count time asleep, so after a wake the clock starts again: a dead socket fails a few minutes after
 * the Mac wakes, not at once, and a long sleep never fails a live request by itself.
 *
 * Upstream would be better: an idle timeout in pi-ai's streaming, beside `timeoutMs`. This is the fallback until then.
 */
import type { Api, Model, ModelsSimpleStreamOptions } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

/** Before the first byte of the answer (reasoning models may think a long time first), and between bytes after it. */
export const STALL_FIRST_MS = 5 * 60_000;
export const STALL_BETWEEN_MS = 3 * 60_000;

/** pi-ai's adapters that send their requests through `options.fetch`. Bedrock refuses a custom one. */
const FETCH_APIS = new Set<string>([
	"anthropic-messages", "openai-completions", "openai-responses", "azure-openai-responses", "openai-codex-responses",
	"google-generative-ai", "google-vertex", "google-interactions", "mistral-conversations", "pi-messages",
]);

/** The error a stalled request fails with: "timed out" is in pi-ai's retryable words and the network kind (errors.ts). */
export function stalledError(ms: number, before: boolean): Error {
	return new Error(`No data from the model for ${Math.round(ms / 1000)} s ${before ? "before it answered" : "in the middle of its answer"}: the request timed out.`);
}

/** The model requests open now, each with how to cut it (docs/spec/58 §18). */
const open = new Set<(error: Error) => void>();

/** The error a request cut for a lost network fails with: "network" and "timed out" (network kind, retryable). */
export function noNetworkError(): Error {
	return new Error("The network went away on this Mac: the request timed out.");
}

/** Cuts every open model request with `error`, so pi's retries start now; returns how many there were. */
export function cutModelRequests(error: Error = noNetworkError()): number {
	const cuts = [...open];
	for (const cut of cuts) cut(error);
	return cuts.length;
}

/**
 * `inner`, failing a request with `stalledError` once nothing arrives for `firstMs` before the first byte or `betweenMs`
 * after; `cutModelRequests` fails it at once.
 */
export function stallGuard(inner: typeof fetch, o: { firstMs?: number; betweenMs?: number } = {}): typeof fetch {
	const firstMs = o.firstMs ?? STALL_FIRST_MS;
	const betweenMs = o.betweenMs ?? STALL_BETWEEN_MS;
	return async (input, init) => {
		// Our own signal, so a stall or a cut stops the request; the caller's still stops it too.
		const controller = new AbortController();
		const outer = init?.signal;
		let failed: Error | undefined;
		let failHeaders: ((error: Error) => void) | undefined;
		let out: ReadableStreamDefaultController<Uint8Array> | undefined;
		let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
		const fail = (error: Error) => {
			if (failed) return;
			failed = error;
			open.delete(fail);
			controller.abort(error);
			failHeaders?.(error);
			if (out) {
				try {
					out.error(error);
				} catch {
					// Already closed.
				}
			}
			void reader?.cancel(error).catch(() => undefined);
		};
		open.add(fail);
		// The caller's stop ends it too, and it's no longer open.
		const stopped = () => fail(outer?.reason instanceof Error ? outer.reason : new Error("The request was stopped."));
		if (outer?.aborted) stopped();
		else outer?.addEventListener("abort", stopped, { once: true });
		let timer: ReturnType<typeof setTimeout> | undefined;
		const headers = new Promise<never>((_, reject) => {
			failHeaders = reject;
			timer = setTimeout(() => fail(stalledError(firstMs, true)), firstMs);
		});
		let response: Response;
		try {
			response = await Promise.race([inner(input, { ...init, signal: controller.signal }), headers]);
		} catch (error) {
			open.delete(fail);
			throw failed ?? error;
		} finally {
			clearTimeout(timer);
			failHeaders = undefined;
		}
		if (!response.body) {
			open.delete(fail);
			return response;
		}
		reader = response.body.getReader();
		let got = false;
		const body = new ReadableStream<Uint8Array>({
			start(controllerOut) {
				out = controllerOut;
			},
			async pull(c) {
				const ms = got ? betweenMs : firstMs;
				let wait: ReturnType<typeof setTimeout> | undefined;
				const stalled = new Promise<"stalled">((resolve) => (wait = setTimeout(() => resolve("stalled"), ms)));
				try {
					const next = await Promise.race([reader!.read(), stalled]);
					if (failed) return;
					if (next === "stalled") return fail(stalledError(ms, !got));
					if (next.done) {
						open.delete(fail);
						c.close();
					} else {
						got = true;
						c.enqueue(next.value);
					}
				} catch (error) {
					if (failed) return;
					open.delete(fail);
					c.error(error);
				} finally {
					clearTimeout(wait);
				}
			},
			cancel(reason) {
				open.delete(fail);
				return reader!.cancel(reason);
			},
		});
		return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
	};
}

/**
 * Every model stream of `rt` goes through the guard, when its adapter takes a `fetch` and the caller didn't give its
 * own. `fetchImpl` is read at each request (tests and request capture replace `globalThis.fetch`).
 */
export function guardStreams(rt: ModelRuntime, o: { firstMs?: number; betweenMs?: number } = {}): void {
	const streamSimple = rt.streamSimple.bind(rt);
	const guarded = stallGuard((input, init) => globalThis.fetch(input, init), o);
	rt.streamSimple = (model: Model<Api>, context, options?: ModelsSimpleStreamOptions) =>
		streamSimple(model, context, FETCH_APIS.has(model.api) && !options?.fetch ? { ...options, fetch: guarded } : options);
}
