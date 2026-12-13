/**
 * The Mac Bridge's calls (docs/spec/30 §5, K5; 33 §3): the owner's Mac keeps one outbound WebSocket to its cloud (the
 * Worker's registry, or your own server's front door), and an agent there reaches the Mac's Apple apps through it, as
 * the Mac's own agents do with `app.tool`. The Mac decides with its own grants; this side only sends the call and waits.
 *
 * The wire: a call is `{ jsonrpc, id, method: "app.tool", params }`, its answer `{ id, result }` (or `error`); the Mac
 * pings with "ping" and the cloud answers "pong". One copy for both clouds: the Worker's registry and the server.
 */
import type { AppToolResult } from "./apple.js";

/** What an agent asks of the owner's Mac: an Apple app's tool, as the Mac's own agents ask. */
export type BridgeCall = { name: string; args: unknown; agent: { id: string; name: string }; groups: string[]; shortcuts: string[] };
/** The Mac's answer, or why there's none (`unavailable`, written for the model). */
export type BridgeAnswer = { result?: AppToolResult; unavailable?: string };

/** How long a call through the bridge may take (an Apple app can ask the owner first on the Mac). */
export const BRIDGE_CALL_MS = 120_000;
export const MAC_AWAY = "The owner's Mac isn't reachable now (it's off or asleep, or Piopio is closed there), so this needs their Mac. Say you'll do it when their Mac is back, set a reminder to try again, or tell them.";
export const MAC_SLOW = "The owner's Mac didn't answer in time. Say you'll try again later, or tell them.";

/** Calls sent to the Mac, waiting for its answers. */
export class BridgeCalls {
	private readonly waiting = new Map<string, { resolve: (a: BridgeAnswer) => void; timer: ReturnType<typeof setTimeout> }>();

	constructor(private readonly timeoutMs = BRIDGE_CALL_MS) {}

	/** Sends a call with `send` (none: the Mac isn't connected) and waits for its answer. */
	call(send: ((text: string) => void) | undefined, call: BridgeCall): Promise<BridgeAnswer> {
		if (!send) return Promise.resolve({ unavailable: MAC_AWAY });
		const id = crypto.randomUUID();
		return new Promise<BridgeAnswer>((resolve) => {
			const timer = setTimeout(() => {
				this.waiting.delete(id);
				resolve({ unavailable: MAC_SLOW });
			}, this.timeoutMs);
			this.waiting.set(id, { resolve, timer });
			try {
				send(JSON.stringify({ jsonrpc: "2.0", id, method: "app.tool", params: call }));
			} catch {
				this.settle(id, { unavailable: MAC_AWAY });
			}
		});
	}

	/** A message from the Mac: the answer to one of the calls, if it is one. */
	answer(message: string): void {
		let m: { id?: string; result?: AppToolResult; error?: { message?: string } };
		try {
			m = JSON.parse(message);
		} catch {
			return;
		}
		if (m.id) this.settle(m.id, m.error ? { result: { ok: false, output: m.error.message ?? "The Mac couldn't do it." } } : { result: m.result! });
	}

	/** The socket went: every call waiting on it hears the Mac is away. */
	dropAll(): void {
		for (const id of [...this.waiting.keys()]) this.settle(id, { unavailable: MAC_AWAY });
	}

	private settle(id: string, answer: BridgeAnswer): void {
		const w = this.waiting.get(id);
		if (!w) return;
		this.waiting.delete(id);
		clearTimeout(w.timer);
		w.resolve(answer);
	}
}
