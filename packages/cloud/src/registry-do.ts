/**
 * RegistryDO (docs/spec/30 §8, K1): one object, named "registry", that knows which agents live in this Worker. An
 * AgentDO adds itself when the Mac deploys it and removes itself when it's retired; `GET /v1/agents` reads the list.
 * Durable Objects can't be enumerated, so without it a reinstalled Mac (or the phone, K3) couldn't find its agents.
 * Later phases keep routing, deploy history and the Mac Bridge's connection here too.
 */
import { DurableObject } from "cloudflare:workers";
import type { RemoteConnector } from "@piopio/runtime";
import { sameSecret } from "./auth.js";
import type { Env } from "./env.js";

export type RegisteredAgent = { id: string; name: string; avatar?: string; deployedAt: string };

export type RegisteredChat = { id: string; title: string; movedAt: string };

const PREFIX = "agent:";
const CHAT = "chat:";
const APP = "app:";
const APP_STATE = "appstate:";
const APPS_VERSION = "apps:version";
const WEBHOOK = "webhook:";

/** What a cloud agent asks of the owner's Mac through the bridge (K5): an Apple app's tool, as the Mac's own agents ask. */
export type BridgeCall = { name: string; args: unknown; agent: { id: string; name: string }; groups: string[]; shortcuts: string[] };
export type BridgeAnswer = { result?: { ok: boolean; output: string; card?: unknown; undo?: { name: string; args: unknown; title: string } }; unavailable?: string };

const BRIDGE_TAG = "bridge";
/** How long a call through the bridge may take (an Apple app can ask the owner first on the Mac). */
const BRIDGE_CALL_MS = 120_000;
export const MAC_AWAY = "The owner's Mac isn't reachable now (it's off or asleep, or Piopio is closed there), so this needs their Mac. Say you'll do it when their Mac is back, set a reminder to try again, or tell them.";

export class RegistryDO extends DurableObject<Env> {
	/** Calls sent to the Mac, waiting for its answer (in memory: a call keeps the object awake while it waits). */
	private readonly waiting = new Map<string, { resolve: (a: BridgeAnswer) => void; timer: ReturnType<typeof setTimeout> }>();

	/**
	 * The Mac Bridge (docs/spec/30 §5, K5): the owner's Mac keeps one outbound WebSocket here (no port open on the Mac),
	 * hibernatable, with pings answered without waking the object. A newer one replaces the older (one Mac).
	 */
	async fetch(request: Request): Promise<Response> {
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
		for (const old of this.ctx.getWebSockets(BRIDGE_TAG)) old.close(1000, "Another connection took over.");
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], [BRIDGE_TAG]);
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		if (typeof message !== "string") return;
		let m: { id?: string; result?: BridgeAnswer["result"]; error?: { message?: string } };
		try {
			m = JSON.parse(message);
		} catch {
			return;
		}
		const w = m.id ? this.waiting.get(m.id) : undefined;
		if (!w) return;
		this.waiting.delete(m.id!);
		clearTimeout(w.timer);
		w.resolve(m.error ? { result: { ok: false, output: m.error.message ?? "The Mac couldn't do it." } } : { result: m.result! });
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
		ws.close();
	}

	/** Whether the owner's Mac is reachable now. */
	async bridged(): Promise<boolean> {
		return this.ctx.getWebSockets(BRIDGE_TAG).length > 0;
	}

	/** A cloud agent's call to the owner's Mac; `unavailable` at once when the Mac isn't there. */
	async appTool(call: BridgeCall): Promise<BridgeAnswer> {
		const ws = this.ctx.getWebSockets(BRIDGE_TAG).at(-1);
		if (!ws) return { unavailable: MAC_AWAY };
		const id = crypto.randomUUID();
		return new Promise<BridgeAnswer>((resolve) => {
			const timer = setTimeout(() => {
				this.waiting.delete(id);
				resolve({ unavailable: "The owner's Mac didn't answer in time. Say you'll try again later, or tell them." });
			}, BRIDGE_CALL_MS);
			this.waiting.set(id, { resolve, timer });
			try {
				ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "app.tool", params: call }));
			} catch {
				clearTimeout(timer);
				this.waiting.delete(id);
				resolve({ unavailable: MAC_AWAY });
			}
		});
	}

	async put(agent: RegisteredAgent): Promise<void> {
		await this.ctx.storage.put(`${PREFIX}${agent.id}`, agent);
	}

	async remove(id: string): Promise<void> {
		await this.ctx.storage.delete(`${PREFIX}${id}`);
	}

	/**
	 * An agent's Telegram webhook secret (or none: no webhook), kept here so the Worker turns away a POST without it
	 * before any agent's object starts: starting one opens pi and its tasks, and any name makes a new object.
	 */
	async setWebhook(id: string, secret: string | undefined): Promise<void> {
		if (secret) await this.ctx.storage.put(`${WEBHOOK}${id}`, secret);
		else await this.ctx.storage.delete(`${WEBHOOK}${id}`);
	}

	async webhookAllowed(id: string, given: string): Promise<boolean> {
		const secret = await this.ctx.storage.get<string>(`${WEBHOOK}${id}`);
		return secret !== undefined && (await sameSecret(given, secret));
	}

	/** The chats moved here (docs/spec/30 K2): a reinstalled Mac, or the phone (K3), finds them by this list. */
	async putChat(chat: RegisteredChat): Promise<void> {
		await this.ctx.storage.put(`${CHAT}${chat.id}`, chat);
	}

	async removeChat(id: string): Promise<void> {
		await this.ctx.storage.delete(`${CHAT}${id}`);
	}

	async chats(): Promise<RegisteredChat[]> {
		const all = await this.ctx.storage.list<RegisteredChat>({ prefix: CHAT });
		return [...all.values()].sort((a, b) => b.movedAt.localeCompare(a.movedAt));
	}

	/**
	 * Connected apps for cloud agents (docs/spec/30 §4.1, K4): each signed in for the cloud on its own (the Mac ran the
	 * sign-in and sent the tokens here; its Keychain has nothing of it). The OAuth state (tokens, the client) is kept
	 * apart from the record agents read, and only the agents' objects read it, to call the app.
	 */
	async putApp(app: RemoteConnector, state: unknown): Promise<void> {
		await this.ctx.storage.put({ [`${APP}${app.id}`]: app, [`${APP_STATE}${app.id}`]: state, [APPS_VERSION]: ((await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0) + 1 });
	}

	async removeApp(id: string): Promise<boolean> {
		const had = (await this.ctx.storage.get(`${APP}${id}`)) !== undefined;
		await this.ctx.storage.delete([`${APP}${id}`, `${APP_STATE}${id}`]);
		await this.ctx.storage.put(APPS_VERSION, ((await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0) + 1);
		return had;
	}

	async apps(): Promise<{ version: number; apps: RemoteConnector[] }> {
		const all = await this.ctx.storage.list<RemoteConnector>({ prefix: APP });
		return { version: (await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0, apps: [...all.values()] };
	}

	async appsVersion(): Promise<number> {
		return (await this.ctx.storage.get<number>(APPS_VERSION)) ?? 0;
	}

	async appState(id: string): Promise<unknown> {
		return this.ctx.storage.get(`${APP_STATE}${id}`);
	}

	async saveAppState(id: string, state: unknown): Promise<void> {
		if ((await this.ctx.storage.get(`${APP}${id}`)) !== undefined) await this.ctx.storage.put(`${APP_STATE}${id}`, state);
	}

	async list(): Promise<RegisteredAgent[]> {
		const all = await this.ctx.storage.list<RegisteredAgent>({ prefix: PREFIX });
		return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
	}
}

export const REGISTRY_NAME = "registry";
