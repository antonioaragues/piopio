/**
 * RegistryDO (docs/spec/30 §8, K1): one object, named "registry", that knows which agents live in this Worker. An
 * AgentDO adds itself when the Mac deploys it and removes itself when it's retired; `GET /v1/agents` reads the list.
 * Durable Objects can't be enumerated, so without it a reinstalled Mac (or the phone, K3) couldn't find its agents.
 * Later phases keep routing, deploy history and the Mac Bridge's connection here too. It also serves outside agents
 * (docs/spec/41 MS3): the MCP server and its sign-in, its grants and tokens in this object's SQLite.
 */
import { DurableObject } from "cloudflare:workers";
import { BridgeCalls, type BridgeAnswer, type BridgeCall, type RemoteConnector } from "@piopio/runtime";
import { outsideOwns } from "@piopio/runtime/outside-agents";
import { CLOUD_VERSION } from "./agent-do.js";
import { sameSecret } from "./auth.js";
import type { Env } from "./env.js";
import { WorkerOutside } from "./outside/server.js";
import { OutsideStore } from "./outside/store.js";

/** `description`: what it does (its definition's line), for outside agents' list_agents; absent on agents deployed before. */
export type RegisteredAgent = { id: string; name: string; avatar?: string; description?: string; deployedAt: string };

export type RegisteredChat = { id: string; title: string; movedAt: string };

const PREFIX = "agent:";
const CHAT = "chat:";
const APP = "app:";
const APP_STATE = "appstate:";
const APPS_VERSION = "apps:version";
const WEBHOOK = "webhook:";

const BRIDGE_TAG = "bridge";

export class RegistryDO extends DurableObject<Env> {
	/** Calls sent to the Mac, waiting for its answer (in memory: a call keeps the object awake while it waits). */
	private readonly calls = new BridgeCalls();

	/** Outside agents' MCP server (docs/spec/41 MS3): off until the owner turns it on from their Mac. */
	private readonly outside = new WorkerOutside(new OutsideStore(this.ctx.storage.sql), {
		version: CLOUD_VERSION,
		agents: () => this.list(),
		consent: () => {
			const ws = this.ctx.getWebSockets(BRIDGE_TAG).at(-1);
			return ws ? (request) => this.calls.consent((text) => ws.send(text), request, "worker") : undefined;
		},
		macConnected: () => this.ctx.getWebSockets(BRIDGE_TAG).length > 0,
		// Durable Object RPC types refuse the timeline's `unknown` details: it's JSON, as sent.
		ask: (agentId, input) => this.env.AGENT.getByName(agentId).askOutside(input) as never,
		conversation: async (agentId, input) => (await this.env.AGENT.getByName(agentId).outsideConversation(input)) as never,
		...(this.env.PIOPIO_TEST_ASK_WAIT_MS ? { askWaitMs: Number(this.env.PIOPIO_TEST_ASK_WAIT_MS) } : {}),
	});

	/**
	 * The Mac Bridge (docs/spec/30 §5, K5): the owner's Mac keeps one outbound WebSocket here (no port open on the Mac),
	 * hibernatable, with pings answered without waking the object. A newer one replaces the older (one Mac).
	 *
	 * Also outside agents' routes (41 MS3): the owner's `/v1/outside/…` (the Worker checked the owner's token) and the
	 * MCP server's public paths (404 while it's off).
	 */
	async fetch(request: Request): Promise<Response> {
		const path = new URL(request.url).pathname;
		if (path.startsWith("/v1/outside/")) return this.outside.owner(request);
		if (outsideOwns(path)) return this.outside.handle(request);
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
		for (const old of this.ctx.getWebSockets(BRIDGE_TAG)) old.close(1000, "Another connection took over.");
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], [BRIDGE_TAG]);
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		if (typeof message === "string") this.calls.answer(message);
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
		return this.calls.call(ws ? (text) => ws.send(text) : undefined, call);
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
