/**
 * Agents on their channels from the Mac or a Piopio Server (docs/spec/63 §4; 19 S4). For every agent here whose
 * definition has a channel, the engine listens to it while it runs (Telegram: long polling, so no public address). What
 * a message goes through, and what's sent back, is the shared layer's (runtime/src/channels/layer.ts, `core.channels`);
 * this is what depends on where the agent runs: its keys in the Keychain, and how far each bot was read and its pairing
 * code in a file (`channels/<channel>/<agent>.json`).
 */
import { readFile } from "node:fs/promises";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AgentChannels, type AgentDefinition, type Approval, type ChannelAdapter, type ChannelId, type ChannelSecrets, type ChannelsHost, type DecideResult, type Pairing, type ShownDecision, telegramAdapter } from "@piopio/runtime";
import { readJsonFile, writeFileAtomic } from "../atomic.js";

export type ChannelHost = {
	/** Local agents and their definitions. */
	agents(): { id: string; name: string; definition: AgentDefinition }[];
	/** An agent's channels, opening it if it isn't. */
	channels(agentId: string): Promise<AgentChannels>;
	/** Saves a changed definition (validated, committed, the agent reconfigured). */
	save(agentId: string, change: (def: AgentDefinition) => void, message: string): Promise<void>;
	secrets: { get(name: string, purpose: string): Promise<string | null>; set(name: string, value: string): Promise<void>; delete?(name: string): Promise<void> };
	/** `<home>/channels`. */
	stateDir: string;
	log(line: string): void;
	/** A picture of a visual the agent showed (docs/spec/25 §8), drawn by the Mac app; undefined when it can't be. */
	picture?: ChannelsHost["picture"];
	/** An approval as Home shows it, what the owner changed in it included, and answering it as there (57 PP7). */
	decision?(agentId: string, approval: Approval): Promise<ShownDecision | undefined>;
	decide?(agentId: string, approval: Approval, allow: boolean, hash: string): Promise<DecideResult>;
	fetch?: typeof fetch;
	/** Tests: shorter waits. */
	pollSeconds?: number;
	retryMs?: number;
};

/** `offset`: Telegram's next update, as it was kept before there were other channels. */
type State = { offset?: number; pairing?: Pairing; username?: string };
type Live = { secrets: ChannelSecrets; abort: AbortController };

export class Channels {
	/** By `<channel>/<agent>`. */
	private readonly live = new Map<string, Live>();
	private readonly adapters: readonly ChannelAdapter[];
	private stopped = false;

	constructor(private readonly host: ChannelHost) {
		this.adapters = [telegramAdapter(host.fetch ? { fetch: host.fetch } : {})];
	}

	static secretName(channel: ChannelId, agentId: string): string {
		return `${channel.toUpperCase()}_${agentId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`;
	}

	/** What an agent's channels need from here; the agent's own runtime adds the rest. */
	for(agentId: string): Pick<ChannelsHost, "adapters" | "secrets" | "keep" | "pairing" | "paired" | "save" | "picture" | "file" | "decision" | "decide" | "log" | "retryMs"> {
		const { picture, decision, decide } = this.host;
		return {
			adapters: this.adapters,
			secrets: async (channel) => this.live.get(`${channel}/${agentId}`)?.secrets ?? (await this.secrets(channel, agentId)),
			keep: async (channel, secrets, account, pairing) => {
				const name = Channels.secretName(channel, agentId);
				const bot = secrets.bot ?? "";
				const same = (await this.host.secrets.get(name, `${channel} for this agent`).catch(() => null)) === bot;
				await this.host.secrets.set(name, bot);
				// Another bot numbers its updates its own way: it's read from its start.
				const { offset } = this.readState(channel, agentId);
				this.writeState(channel, agentId, { ...(same && offset !== undefined ? { offset } : {}), pairing, ...(account.account.startsWith("@") ? { username: account.account.slice(1) } : {}) });
				return { bot: `secret:${name}` };
			},
			pairing: async (channel) => this.readState(channel, agentId).pairing,
			paired: async (channel) => {
				const { pairing: _used, ...rest } = this.readState(channel, agentId);
				this.writeState(channel, agentId, rest);
			},
			save: (change, message) => this.host.save(agentId, change, message),
			...(picture ? { picture } : {}),
			file: (path) => readFile(path),
			...(decision ? { decision: (approval: Approval) => decision(agentId, approval) } : {}),
			...(decide ? { decide: (approval: Approval, allow: boolean, hash: string) => decide(agentId, approval, allow, hash) } : {}),
			log: this.host.log,
			...(this.host.retryMs !== undefined ? { retryMs: this.host.retryMs } : {}),
		};
	}

	/** Starts listening for agents that have a channel and stops for those that no longer do. One at a time: two at once could read a bot twice. */
	sync(): Promise<void> {
		const work = this.syncing.then(() => this.syncNow());
		this.syncing = work.catch(() => undefined);
		return work;
	}
	private syncing: Promise<unknown> = Promise.resolve();
	/** A key couldn't be read last time: the engine started before anything could open the Keychain. */
	private missing = false;

	/** An app connected, and with it the Keychain: what couldn't start for want of its key does. */
	async keysReadable(): Promise<void> {
		if (this.missing) await this.sync();
	}

	private async syncNow(): Promise<void> {
		if (this.stopped) return;
		this.missing = false;
		const wanted = new Set<string>();
		for (const agent of this.host.agents()) {
			for (const adapter of this.adapters) {
				if (!adapter.listen || !agent.definition.channels?.[adapter.id]) continue;
				const key = `${adapter.id}/${agent.id}`;
				wanted.add(key);
				const secrets = await this.secrets(adapter.id, agent.id);
				const current = this.live.get(key);
				if (current && secrets && JSON.stringify(current.secrets) === JSON.stringify(secrets)) continue;
				current?.abort.abort();
				this.live.delete(key);
				if (!secrets) {
					this.missing = true;
					this.host.log(`${adapter.name} for ${agent.name}: its key isn't in the Keychain yet.`);
					continue;
				}
				if (this.stopped) return;
				const live: Live = { secrets, abort: new AbortController() };
				this.live.set(key, live);
				void this.listen(adapter, agent, live);
			}
		}
		for (const [key, live] of this.live) if (!wanted.has(key)) (live.abort.abort(), this.live.delete(key));
	}

	/** After the Mac slept: each starts again, rather than wait on a request that may have died with the network. */
	async woke(): Promise<void> {
		this.silence();
		await this.sync();
	}

	/** An agent that was deleted: its channels stop, and what's kept here for them goes, keys included. */
	async forget(agentId: string): Promise<void> {
		for (const { id } of this.adapters) {
			this.live.get(`${id}/${agentId}`)?.abort.abort();
			this.live.delete(`${id}/${agentId}`);
			rmSync(this.file(id, agentId), { force: true });
			await this.host.secrets.delete?.(Channels.secretName(id, agentId)).catch(() => undefined);
		}
	}

	stop(): void {
		this.stopped = true;
		this.silence();
	}

	private silence(): void {
		for (const live of this.live.values()) live.abort.abort();
		this.live.clear();
	}

	private async listen(adapter: ChannelAdapter, agent: { id: string; name: string }, live: Live): Promise<void> {
		await adapter.listen!(live.secrets, async (event) => {
			// Stopped meanwhile: it stays unconfirmed, for whoever reads it next.
			if (live.abort.signal.aborted) throw new Error("stopped");
			await (await this.host.channels(agent.id)).receive(adapter.id, event);
		}, live.abort.signal, {
			cursor: {
				load: () => this.readState(adapter.id, agent.id).offset?.toString(),
				save: (at) => {
					// One told to stop doesn't move what the next one reads from.
					if (!live.abort.signal.aborted) this.writeState(adapter.id, agent.id, { ...this.readState(adapter.id, agent.id), offset: Number(at) });
				},
			},
			log: (line) => this.host.log(`${agent.name}: ${line}`),
			...(this.host.pollSeconds !== undefined ? { pollSeconds: this.host.pollSeconds } : {}),
			...(this.host.retryMs !== undefined ? { retryMs: this.host.retryMs } : {}),
		}).catch((error: unknown) => this.host.log(`${adapter.name} for ${agent.name}: ${(error as Error).message}`));
	}

	/** The keys an agent's definition names, from the Keychain. */
	private async secrets(channel: ChannelId, agentId: string): Promise<ChannelSecrets | undefined> {
		const agent = this.host.agents().find((a) => a.id === agentId);
		const ref = agent?.definition.channels?.[channel]?.bot;
		if (!agent || !ref) return undefined;
		const bot = await this.host.secrets.get(ref.slice("secret:".length), `${this.adapters.find((a) => a.id === channel)?.name ?? channel} for ${agent.name}`).catch(() => null);
		return bot ? { bot } : undefined;
	}

	private file(channel: ChannelId, agentId: string): string {
		return join(this.host.stateDir, channel, `${agentId}.json`);
	}

	private readState(channel: ChannelId, agentId: string): State {
		return readJsonFile<State>(this.file(channel, agentId), () => ({}));
	}

	private writeState(channel: ChannelId, agentId: string, state: State): void {
		const file = this.file(channel, agentId);
		mkdirSync(dirname(file), { recursive: true });
		writeFileAtomic(file, JSON.stringify(state), { mode: 0o600 });
	}
}
