/**
 * The phones' gateway on a Piopio Server (docs/spec/57 PP2): what the Worker's RegistryDO does there, here with a file
 * and Node's sockets. The rules are the runtime's (`PhoneGateway`), one copy for both.
 */
/// <reference path="./ws.d.ts" />
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { PHONE_MESSAGE_BYTES, PhoneGateway, type GatewayPhone } from "@piopio/runtime";
import type { WebSocket } from "ws";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import type { ServerBridge } from "../bridge.js";

const CLOUD = "Your server";

export class PhoneHost {
	readonly gateway: PhoneGateway;
	private readonly sockets = new Map<string, { phone: string; ws: WebSocket }>();

	constructor(
		home: string,
		private readonly bridge: ServerBridge,
	) {
		const file = join(home, "phone-gateway.json");
		let phones = readJsonFile<{ phones: GatewayPhone[] }>(file, () => ({ phones: [] })).phones;
		const save = (next: GatewayPhone[]) => {
			phones = next;
			writeFileAtomic(file, `${JSON.stringify({ phones }, null, "\t")}\n`, { mode: 0o600 });
		};
		// In memory: a server that restarts while a code is on screen asks for a new one.
		let code: { hash: string; until: number } | undefined;
		this.gateway = new PhoneGateway({
			cloud: CLOUD,
			store: {
				phones: async () => phones,
				phone: async (id) => phones.find((p) => p.id === id),
				put: async (phone) => save([...phones.filter((p) => p.id !== phone.id), phone]),
				remove: async (id) => save(phones.filter((p) => p.id !== id)),
				setCode: async (next) => void (code = next),
				takeCode: async (hash) => {
					if (code?.hash !== hash) return undefined;
					const taken = code;
					code = undefined;
					return taken;
				},
			},
			mac: () => bridge.macEnd(),
			drop: (phone) => {
				for (const s of this.sockets.values()) if (s.phone === phone) s.ws.close(4401, "This phone was removed.");
			},
		});
		bridge.phones = {
			macChanged: () => void this.tell([...this.sockets.values()].map((s) => s.ws)),
			deliver: (conn, message) => {
				const s = this.sockets.get(conn);
				if (s) send(s.ws, message);
			},
		};
	}

	private async tell(sockets: WebSocket[]): Promise<void> {
		if (!sockets.length) return;
		const text = JSON.stringify({ method: "gateway.mac", params: await this.gateway.macState() });
		for (const ws of sockets) send(ws, text);
	}

	/** A phone's socket; its token was checked at the upgrade. */
	accept(ws: WebSocket, phone: string): void {
		const conn = randomUUID();
		this.sockets.set(conn, { phone, ws });
		ws.on("error", () => ws.terminate());
		ws.on("close", () => {
			this.sockets.delete(conn);
			this.bridge.tell("phone.closed", { conn });
		});
		ws.on("message", (data, binary) => {
			if (binary) return void ws.close(1003, "Binary frames are not supported.");
			const text = String(data);
			if (text.length > PHONE_MESSAGE_BYTES) return void ws.close(1009, "Too large.");
			if (text === "ping") return send(ws, "pong");
			void this.gateway.message(phone, conn, text).then((answer) => answer !== undefined && send(ws, answer));
		});
		void this.tell([ws]);
	}

	/** One request by HTTPS (PP2): an app woken by a notification has seconds, and no socket. */
	async once(phone: string, body: string): Promise<string | undefined> {
		const conn = randomUUID();
		const answer = await this.gateway.message(phone, conn, body);
		this.bridge.tell("phone.closed", { conn });
		return answer;
	}
}

function send(ws: WebSocket, text: string): void {
	if (ws.readyState === ws.OPEN) ws.send(text);
}
