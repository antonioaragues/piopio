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

export class RegistryDO extends DurableObject<Env> {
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
