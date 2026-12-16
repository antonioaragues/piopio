/**
 * The Mac Bridge's calls (docs/spec/30 §5, K5; 33 §3): the owner's Mac keeps one outbound WebSocket to its cloud (the
 * Worker's registry, or your own server's front door), and an agent there reaches the Mac's Apple apps through it, as
 * the Mac's own agents do with `app.tool`. The Mac decides with its own grants; this side only sends the call and waits.
 *
 * The wire: a call is `{ jsonrpc, id, method, params }` (`app.tool`, or `app.consent` for an outside agent's sign-in,
 * docs/spec/41 MS3), its answer `{ id, result }` (or `error`); the Mac pings with "ping" and the cloud answers "pong". One copy for both clouds: the Worker's registry and the server.
 */
import type { ReverseParams, ReverseResult } from "@piopio/protocol";
import type { AppToolResult } from "./apple.js";

/** What an agent asks of the owner's Mac: an Apple app's tool, as the Mac's own agents ask. */
export type BridgeCall = { name: string; args: unknown; agent: { id: string; name: string }; groups: string[]; shortcuts: string[] };
/** The Mac's answer, or why there's none (`unavailable`, written for the model). */
export type BridgeAnswer = { result?: AppToolResult; unavailable?: string };

/** How long a call through the bridge may take (an Apple app can ask the owner first on the Mac). */
export const BRIDGE_CALL_MS = 120_000;
export const MAC_AWAY = "The owner's Mac isn't reachable now (it's off or asleep, or Piopio is closed there), so this needs their Mac. Say you'll do it when their Mac is back, set a reminder to try again, or tell them.";
export const MAC_SLOW = "The owner's Mac didn't answer in time. Say you'll try again later, or tell them.";
/** A consent sheet waits for you as long as a sign-in on the Mac does (engine/src/outside/server.ts), and a little more. */
export const BRIDGE_CONSENT_MS = 5 * 60_000 + 10_000;

/** A request's answer from the Mac: its result, its error, or why there's none (`unavailable`). */
export type BridgeReply = { result?: unknown; error?: string; unavailable?: string };

/**
 * Calls sent to the Mac, waiting for its answers. `app.tool` is an agent's Apple-app call; `app.consent` is an outside
 * agent asking to use the cloud's MCP server (docs/spec/41 MS3), answered on the Mac's sheet.
 */
export class BridgeCalls {
	private readonly waiting = new Map<string, { resolve: (a: BridgeReply) => void; timer: ReturnType<typeof setTimeout> }>();

	constructor(private readonly timeoutMs = BRIDGE_CALL_MS) {}

	/** Sends a call with `send` (none: the Mac isn't connected) and waits for its answer. */
	async call(send: ((text: string) => void) | undefined, call: BridgeCall): Promise<BridgeAnswer> {
		const reply = await this.request(send, "app.tool", call);
		if (reply.unavailable) return { unavailable: reply.unavailable };
		return reply.error !== undefined ? { result: { ok: false, output: reply.error || "The Mac couldn't do it." } } : { result: reply.result as AppToolResult };
	}

	/** Any request the Mac answers, with its own time limit (a consent sheet waits minutes for you). */
	request(send: ((text: string) => void) | undefined, method: string, params: unknown, timeoutMs = this.timeoutMs): Promise<BridgeReply> {
		if (!send) return Promise.resolve({ unavailable: MAC_AWAY });
		const id = crypto.randomUUID();
		return new Promise<BridgeReply>((resolve) => {
			const timer = setTimeout(() => {
				this.waiting.delete(id);
				resolve({ unavailable: MAC_SLOW });
			}, timeoutMs);
			this.waiting.set(id, { resolve, timer });
			try {
				send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
			} catch {
				this.settle(id, { unavailable: MAC_AWAY });
			}
		});
	}

	/**
	 * An outside agent's sign-in to the cloud's MCP server (docs/spec/41 MS3): the owner answers on their Mac's sheet,
	 * which says whose server it is (`where`). Throws, in words for the sign-in page, when the Mac isn't there or doesn't
	 * answer in time. Only "allow" carries a scope.
	 */
	async consent(send: ((text: string) => void) | undefined, request: ReverseParams<"app.consent">, where: "server" | "worker"): Promise<ReverseResult<"app.consent">> {
		const reply = await this.request(send, "app.consent", { ...request, where }, BRIDGE_CONSENT_MS);
		if (reply.unavailable) throw new Error(send ? "Your Mac didn't answer in time." : `Open Piopio on your Mac to approve: your ${where === "server" ? "server" : "cloud"} asks you there.`);
		if (reply.error !== undefined) throw new Error(reply.error || "Your Mac couldn't ask you.");
		const r = reply.result as ReverseResult<"app.consent"> | undefined;
		return r?.decision === "allow" && r.scope ? { decision: "allow", scope: r.scope } : { decision: "deny" };
	}

	/** A message from the Mac: the answer to one of the calls, if it is one. */
	answer(message: string): void {
		let m: { id?: string; result?: unknown; error?: { message?: string } };
		try {
			m = JSON.parse(message);
		} catch {
			return;
		}
		if (m.id) this.settle(m.id, m.error ? { error: m.error.message ?? "" } : { result: m.result });
	}

	/** The socket went: every call waiting on it hears the Mac is away. */
	dropAll(): void {
		for (const id of [...this.waiting.keys()]) this.settle(id, { unavailable: MAC_AWAY });
	}

	private settle(id: string, answer: BridgeReply): void {
		const w = this.waiting.get(id);
		if (!w) return;
		this.waiting.delete(id);
		clearTimeout(w.timer);
		w.resolve(answer);
	}
}
