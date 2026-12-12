/**
 * The parts of `ws` (8.x, which ships no types) the server's front door and the Mac's pinned connection use. Kept to
 * what's called, so a `ws` upgrade that changes them shows here.
 */
declare module "ws" {
	import type { EventEmitter } from "node:events";
	import type { IncomingMessage } from "node:http";
	import type { Duplex } from "node:stream";
	import type { PeerCertificate } from "node:tls";

	export class WebSocket extends EventEmitter {
		static readonly CONNECTING: 0;
		static readonly OPEN: 1;
		static readonly CLOSING: 2;
		static readonly CLOSED: 3;
		readonly CONNECTING: 0;
		readonly OPEN: 1;
		readonly CLOSING: 2;
		readonly CLOSED: 3;
		readonly readyState: 0 | 1 | 2 | 3;
		constructor(
			url: string,
			options?: {
				headers?: Record<string, string>;
				rejectUnauthorized?: boolean;
				ca?: string;
				checkServerIdentity?: (host: string, cert: PeerCertificate) => Error | undefined;
				handshakeTimeout?: number;
				maxPayload?: number;
			},
		);
		send(data: string): void;
		close(code?: number, reason?: string): void;
		terminate(): void;
		on(event: "message", listener: (data: Buffer, isBinary: boolean) => void): this;
		on(event: "close", listener: (code: number, reason: Buffer) => void): this;
		on(event: "error", listener: (error: Error) => void): this;
		on(event: "open", listener: () => void): this;
		on(event: "unexpected-response", listener: (request: unknown, response: IncomingMessage) => void): this;
		addEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown; code?: number; reason?: string; message?: string }) => void, options?: { once?: boolean }): void;
	}

	export class WebSocketServer extends EventEmitter {
		constructor(options: { noServer: true; maxPayload?: number });
		readonly clients: Set<WebSocket>;
		handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, done: (ws: WebSocket) => void): void;
	}

	export default WebSocket;
}
