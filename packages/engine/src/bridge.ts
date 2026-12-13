/**
 * The Mac Bridge (docs/spec/30 §5, K5): while your Cloudflare cloud is connected, this engine keeps one outbound
 * WebSocket to the Worker (`/v1/bridge`, the owner's token; no port opens on the Mac), so cloud agents reach what only
 * the Mac has: its Apple apps (Calendar, Reminders, Notes, Mail, Shortcuts), through the same `app.tool` calls the
 * Mac's own agents make.
 *
 * The grants are the Mac's: a call is answered only for one of this Mac's own cloud agents, with the Apple apps that
 * agent has on in the Mac's copy of its definition, whatever the call says. While the bridge is down (the Mac asleep,
 * Piopio closed), a cloud agent's call comes back at once with "needs your Mac" (the Worker says so).
 */
import type { AppToolResult } from "@piopio/runtime";
import { AppUnavailable } from "@piopio/runtime";

type Socket = WebSocket;
export type BridgeState = "off" | "connecting" | "connected";
type Call = { name: string; args: unknown; agent: { id: string; name: string } };

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000];
const PING_MS = 30_000;
const PONG_MS = 10_000;

export class MacBridge {
	private socket?: Socket;
	private state: BridgeState = "off";
	private attempt = 0;
	private retry?: ReturnType<typeof setTimeout>;
	private ping?: ReturnType<typeof setInterval>;
	private pong?: ReturnType<typeof setTimeout>;
	private stopped = true;

	constructor(
		private readonly o: {
			/** Where the bridge goes, and with what: the Worker's address and owner token, or nothing (no Worker connected). */
			target: () => Promise<{ url: string; token: string } | undefined>;
			open: (url: string, token: string) => Socket;
			/** Answers a cloud agent's call (the agent's grants decided here). */
			answer: (call: Call) => Promise<AppToolResult>;
			onChange?: (state: BridgeState) => void;
			log?: (line: string) => void;
		},
	) {}

	get status(): BridgeState {
		return this.state;
	}

	private set(state: BridgeState): void {
		if (this.state === state) return;
		this.state = state;
		this.o.onChange?.(state);
	}

	/** Starts (or restarts, after the cloud changed) keeping the bridge open. */
	start(): void {
		this.stopped = false;
		this.close();
		void this.connect();
	}

	stop(): void {
		this.stopped = true;
		this.close();
		this.set("off");
	}

	private close(): void {
		clearTimeout(this.retry);
		clearInterval(this.ping);
		clearTimeout(this.pong);
		this.retry = undefined;
		const old = this.socket;
		this.socket = undefined;
		try {
			old?.close();
		} catch {
			// Already closed.
		}
	}

	private async connect(): Promise<void> {
		const target = await this.o.target().catch(() => undefined);
		if (this.stopped) return;
		if (!target) {
			this.set("off");
			return;
		}
		this.set("connecting");
		let ws: Socket;
		try {
			ws = this.o.open(`${target.url.replace(/^http/, "ws")}/v1/bridge`, target.token);
		} catch (error) {
			this.o.log?.(`Mac Bridge: ${(error as Error).message}`);
			this.again();
			return;
		}
		this.socket = ws;
		ws.addEventListener("open", () => {
			if (this.socket !== ws) return;
			this.attempt = 0;
			this.set("connected");
			// Pings the Worker answers without waking its object; no pong in time means the socket is dead.
			this.ping = setInterval(() => {
				try {
					ws.send("ping");
				} catch {
					return;
				}
				this.pong = setTimeout(() => ws.close(), PONG_MS);
			}, PING_MS);
			this.ping.unref?.();
		});
		ws.addEventListener("message", (event) => {
			const data = String((event as MessageEvent).data);
			if (data === "pong") {
				clearTimeout(this.pong);
				return;
			}
			void this.onRequest(ws, data);
		});
		ws.addEventListener("close", () => {
			if (this.socket !== ws) return;
			this.socket = undefined;
			clearInterval(this.ping);
			clearTimeout(this.pong);
			this.again();
		});
		ws.addEventListener("error", () => undefined);
	}

	private again(): void {
		if (this.stopped) return;
		this.set("connecting");
		const delay = RETRY_MS[Math.min(this.attempt++, RETRY_MS.length - 1)]!;
		this.retry = setTimeout(() => void this.connect(), delay);
		this.retry.unref?.();
	}

	private async onRequest(ws: Socket, raw: string): Promise<void> {
		let m: { id?: string; method?: string; params?: Call };
		try {
			m = JSON.parse(raw);
		} catch {
			return;
		}
		if (m.id === undefined || m.method !== "app.tool" || !m.params) return;
		let result: AppToolResult;
		try {
			result = await this.o.answer(m.params);
		} catch (error) {
			result = { ok: false, output: error instanceof AppUnavailable ? "Piopio's window is closed on the owner's Mac, so its apps can't be reached now. Say you'll do it later, or tell the owner." : `The Mac couldn't do it: ${(error as Error).message}` };
		}
		try {
			ws.send(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
		} catch {
			// The socket went; the Worker's call times out and says so.
		}
	}
}
