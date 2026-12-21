/**
 * The Mac Bridge (docs/spec/30 §5, K5; 33 §3): while your cloud is connected (your Cloudflare Worker or your own
 * server), this engine keeps one outbound WebSocket to it (`/v1/bridge`, the owner's token; no port opens on the Mac),
 * so agents there reach what only the Mac has: its Apple apps (Calendar, Reminders, Notes, Mail, Shortcuts), through
 * the same `app.tool` calls the Mac's own agents make. `MacBridge` is the Mac's end; `ServerBridge` a server's.
 *
 * The grants are the Mac's: a call is answered only for one of this Mac's own cloud agents, with the Apple apps that
 * agent has on in the Mac's copy of its definition, whatever the call says. While the bridge is down (the Mac asleep,
 * Piopio closed), a cloud agent's call comes back at once with "needs your Mac" (the Worker says so).
 */
import type { ReverseParams, ReverseResult } from "@piopio/protocol";
import type { AppToolResult } from "@piopio/runtime";
import { AppUnavailable, BridgeCalls, MAC_AWAY, phoneNotify, type MacEnd } from "@piopio/runtime";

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
			/**
			 * An outside agent wants to use your cloud's MCP server (docs/spec/41 MS3): the app's sheet answers, on this Mac.
			 * Throws when the app isn't open to ask.
			 */
			consent?: (request: ReverseParams<"app.consent">) => Promise<ReverseResult<"app.consent">>;
			/** A paired phone's requests, relayed by your cloud (docs/spec/57 PP3): `phones.ts` checks each one. */
			phones?: { request: (method: string, params: unknown) => Promise<unknown>; closed: (conn: string) => void };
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

	/** Something for your cloud that isn't an answer (a phone's notification); dropped while the bridge is down. */
	send(text: string): void {
		try {
			if (this.state === "connected") this.socket?.send(text);
		} catch {
			// The socket went: the phone subscribes again when it's back.
		}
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
		if (m.method === "phone.closed" && m.id === undefined) return this.o.phones?.closed(String((m.params as { conn?: unknown } | undefined)?.conn ?? ""));
		if (m.id === undefined || !m.params) return;
		if (m.method?.startsWith("phone.") && this.o.phones) return this.onPhone(ws, m.id, m.method, m.params);
		if (m.method === "app.consent") return this.onConsent(ws, m.id, m.params as unknown as ReverseParams<"app.consent">);
		if (m.method !== "app.tool") return;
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

	private async onPhone(ws: Socket, id: string, method: string, params: unknown): Promise<void> {
		const reply = await this.o.phones!.request(method, params).then(
			(result) => ({ result }),
			(error: unknown) => ({ error: { code: -32000, message: (error as Error).message } }),
		);
		try {
			ws.send(JSON.stringify({ jsonrpc: "2.0", id, ...reply }));
		} catch {
			// The socket went; the phone hears the Mac is away.
		}
	}

	/** The sheet's answer, or why it couldn't ask (the cloud's sign-in page says so). Only "allow" carries a scope. */
	private async onConsent(ws: Socket, id: string, request: ReverseParams<"app.consent">): Promise<void> {
		let reply: { result: ReverseResult<"app.consent"> } | { error: { code: number; message: string } };
		try {
			if (!this.o.consent) throw new Error("This Mac doesn't answer sign-ins for your cloud.");
			const answer = await this.o.consent({ ...request, where: request.where ?? "server" });
			reply = { result: answer.decision === "allow" && answer.scope ? { decision: "allow", scope: answer.scope } : { decision: "deny" } };
		} catch (error) {
			reply = { error: { code: -32000, message: (error as Error).message } };
		}
		try {
			ws.send(JSON.stringify({ jsonrpc: "2.0", id, ...reply }));
		} catch {
			// The socket went; the cloud's sign-in times out and says so.
		}
	}
}

/** The Mac's socket as a server's front door hands it over (host/front-door.ts). */
export interface BridgeSocket {
	send(text: string): void;
	close(): void;
	onMessage(listener: (text: string) => void): void;
	onClose(listener: () => void): void;
}

/**
 * A server's end of the Mac Bridge (33 §3): it keeps the owner's Mac's socket (a newer one replaces the older: one Mac)
 * and answers its hosted agents' Apple-app calls through it. The Mac decides with its own grants; while it's away, a call
 * says so at once, in words for the model.
 */
export class ServerBridge {
	private socket?: BridgeSocket;
	private readonly calls: BridgeCalls;

	constructor(options: { callMs?: number } = {}) {
		this.calls = new BridgeCalls(options.callMs);
	}

	/** The phones' gateway (host/phones.ts), told when the Mac comes or goes and given what it sends its phones. */
	phones?: { macChanged(): void; deliver(conn: string, message: string): void };

	/** The Mac, for the phones' requests; none while it's away. */
	macEnd(): MacEnd | undefined {
		const socket = this.socket;
		return socket && { request: (method, params, timeoutMs) => this.calls.request((text) => socket.send(text), method, params, timeoutMs) };
	}

	/** Tells the Mac something that needs no answer. */
	tell(method: string, params: unknown): void {
		this.socket?.send(JSON.stringify({ jsonrpc: "2.0", method, params }));
	}

	get connected(): boolean {
		return Boolean(this.socket);
	}

	accept(socket: BridgeSocket): void {
		const old = this.socket;
		this.socket = socket;
		if (old) {
			this.calls.dropAll();
			old.close();
		}
		socket.onMessage((text) => {
			if (text === "ping") return socket.send("pong");
			const forPhone = phoneNotify(text);
			if (forPhone) this.phones?.deliver(forPhone.conn, forPhone.message);
			else this.calls.answer(text);
		});
		socket.onClose(() => {
			if (this.socket !== socket) return;
			this.socket = undefined;
			this.calls.dropAll();
			this.phones?.macChanged();
		});
		this.phones?.macChanged();
	}

	/**
	 * An outside agent's sign-in to this server's MCP (docs/spec/41 MS3): the owner answers on their Mac's sheet, through
	 * the bridge. Throws, in words for the sign-in page, when the Mac isn't there or doesn't answer in time.
	 */
	async consent(request: ReverseParams<"app.consent">): Promise<ReverseResult<"app.consent">> {
		const socket = this.socket;
		return this.calls.consent(socket ? (text) => socket.send(text) : undefined, request, "server");
	}

	/** A hosted agent's Apple-app call (`AppServices`' tool server for them). */
	async tool(p: ReverseParams<"app.tool">): Promise<ReverseResult<"app.tool">> {
		if (!p.agent) throw new AppUnavailable("Only agents reach the owner's Mac from a server.");
		const socket = this.socket;
		const answer = await this.calls.call(socket ? (text) => socket.send(text) : undefined, { name: p.name, args: p.args, agent: p.agent, groups: p.groups, shortcuts: p.shortcuts });
		if (answer.unavailable || !answer.result) throw new AppUnavailable(answer.unavailable ?? MAC_AWAY, true);
		// What the Mac app answered, as it answers its own engine.
		return answer.result as ReverseResult<"app.tool">;
	}

	close(): void {
		this.socket?.close();
		this.socket = undefined;
		this.calls.dropAll();
	}
}

