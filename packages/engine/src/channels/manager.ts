/**
 * Agents on their channels from the Mac or a Piopio Server (docs/spec/63 §4; 19 S4). For every agent here whose
 * definition has a channel, the engine listens to it while it runs (Telegram by long polling, Slack by a socket it
 * opens, so no public address). What
 * a message goes through, and what's sent back, is the shared layer's (runtime/src/channels/layer.ts, `core.channels`);
 * this is what depends on where the agent runs: its keys in the Keychain, and how far each bot was read and its pairing
 * code in a file (`channels/<channel>/<agent>.json`).
 */
import { readFile } from "node:fs/promises";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AgentChannels, type AgentDefinition, type Approval, type ChannelAdapter, type ChannelId, type ChannelSecrets, type ChannelsHost, type DecideResult, type Pairing, type ShownDecision, ChannelError, slackAdapter, telegramAdapter } from "@piopio/runtime";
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
	/** Something Setup shows about an agent's channels changed: paired, stopped working. */
	changed?(agentId: string): void;
	fetch?: typeof fetch;
	/** Tests: a fake Slack. */
	slack?: Parameters<typeof slackAdapter>[0];
	/** Tests: shorter waits. */
	pollSeconds?: number;
	retryMs?: number;
};

/** `offset`: Telegram's next update, as it was kept before there were other channels. `cursor`: how far another was read. `app`: whose. */
type State = { offset?: number; cursor?: string; app?: string; pairing?: Pairing; username?: string };
/** The keys each channel has, as its definition names them. */
const KEYS: Record<ChannelId, readonly string[]> = { telegram: ["bot"], slack: ["bot", "app"] };
type Live = { secrets: ChannelSecrets; abort: AbortController };

export class Channels {
	/** By `<channel>/<agent>`. */
	private readonly live = new Map<string, Live>();
	private readonly adapters: readonly ChannelAdapter[];
	private stopped = false;
	/** Agents on their way elsewhere: nothing listens for them here meanwhile (§5.2). */
	private readonly held = new Set<string>();

	constructor(private readonly host: ChannelHost) {
		this.adapters = [telegramAdapter(host.fetch ? { fetch: host.fetch } : {}), slackAdapter(host.slack)];
	}

	/** TELEGRAM_AGT_1, SLACK_BOT_AGT_1, SLACK_APP_AGT_1. */
	static secretName(channel: ChannelId, agentId: string, key = "bot"): string {
		return `${channel.toUpperCase()}_${KEYS[channel].length > 1 ? `${key.toUpperCase()}_` : ""}${agentId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`;
	}

	/** What an agent's channels need from here; the agent's own runtime adds the rest. */
	for(agentId: string): Pick<ChannelsHost, "adapters" | "secrets" | "keep" | "pairing" | "paired" | "drop" | "save" | "picture" | "file" | "decision" | "decide" | "log" | "retryMs"> {
		const { picture, decision, decide } = this.host;
		return {
			adapters: this.adapters,
			secrets: async (channel) => this.live.get(`${channel}/${agentId}`)?.secrets ?? (await this.secrets(channel, agentId)),
			keep: async (channel, secrets, account, pairing) => {
				const before = await this.host.secrets.get(Channels.secretName(channel, agentId), `${channel} for this agent`).catch(() => null);
				const entry: Record<string, string> = {};
				for (const key of KEYS[channel]) {
					const name = Channels.secretName(channel, agentId, key);
					await this.host.secrets.set(name, secrets[key] ?? "");
					entry[key] = `secret:${name}`;
				}
				const { offset, cursor, app: known } = this.readState(channel, agentId);
				if (channel === "slack") {
					// Connected again, the same app's messages go on from where they were read.
					const app = `${account.team}/${account.id}`;
					this.writeState(channel, agentId, { ...(known === app && cursor !== undefined ? { cursor } : {}), app, pairing });
					return { ...entry, team: account.team ?? "", ...(account.place ? { place: account.place } : {}) } as never;
				}
				// Another bot numbers its updates its own way: it's read from its start.
				this.writeState(channel, agentId, { ...(before === secrets.bot && offset !== undefined ? { offset } : {}), pairing, ...(account.account.startsWith("@") ? { username: account.account.slice(1) } : {}) });
				return entry as never;
			},
			pairing: async (channel) => this.readState(channel, agentId).pairing,
			paired: async (channel) => {
				const { pairing: _used, ...rest } = this.readState(channel, agentId);
				this.writeState(channel, agentId, rest);
				this.host.changed?.(agentId);
			},
			drop: (channel) => this.drop(channel, agentId),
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
			if (this.held.has(agent.id)) continue;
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
		for (const { id } of this.adapters) await this.drop(id, agentId);
	}

	/** One channel of an agent: it stops, and its keys and what was kept for it go. */
	private async drop(channel: ChannelId, agentId: string): Promise<void> {
		this.live.get(`${channel}/${agentId}`)?.abort.abort();
		this.live.delete(`${channel}/${agentId}`);
		rmSync(this.file(channel, agentId), { force: true });
		for (const key of KEYS[channel]) await this.host.secrets.delete?.(Channels.secretName(channel, agentId, key)).catch(() => undefined);
	}

	/**
	 * Stops listening for an agent that's moving: Slack gives each message to one of those listening, so two places at
	 * once would each get part of them. `release` listens again, if it's still here.
	 */
	async hold(agentId: string): Promise<void> {
		this.held.add(agentId);
		await this.sync();
	}

	async release(agentId: string): Promise<void> {
		if (this.held.delete(agentId)) await this.sync();
	}

	/** How far its Slack was read, which goes with it when it moves: what's written on the way isn't lost. */
	slackCursor(agentId: string): string | undefined {
		return this.readState("slack", agentId).cursor;
	}

	/** It arrived with its Slack read this far. */
	slackFrom(agentId: string, cursor: string): void {
		const { pairing: _old, ...state } = this.readState("slack", agentId);
		this.writeState("slack", agentId, { ...state, cursor });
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
		const telegram = adapter.id === "telegram";
		await adapter.listen!(live.secrets, async (event) => {
			// Stopped meanwhile: it stays unconfirmed, for whoever reads it next.
			if (live.abort.signal.aborted) throw new Error("stopped");
			await (await this.host.channels(agent.id)).receive(adapter.id, event);
		}, live.abort.signal, {
			cursor: {
				load: () => (telegram ? this.readState(adapter.id, agent.id).offset?.toString() : this.readState(adapter.id, agent.id).cursor),
				save: (at) => {
					// One told to stop doesn't move what the next one reads from.
					if (!live.abort.signal.aborted) this.writeState(adapter.id, agent.id, { ...this.readState(adapter.id, agent.id), ...(telegram ? { offset: Number(at) } : { cursor: at }) });
				},
			},
			log: (line) => this.host.log(`${agent.name}: ${line}`),
			connected: () =>
				void this.host.channels(agent.id).then(async (channels) => {
					if (live.abort.signal.aborted || !(await channels.status()).some((c) => c.id === adapter.id && c.broken)) return;
					await channels.works(adapter.id);
					this.host.changed?.(agent.id);
				}).catch(() => undefined),
			...(this.host.pollSeconds !== undefined ? { pollSeconds: this.host.pollSeconds } : {}),
			...(this.host.retryMs !== undefined ? { retryMs: this.host.retryMs } : {}),
		}).catch(async (error: unknown) => {
			this.host.log(`${adapter.name} for ${agent.name}: ${(error as Error).message}`);
			if (live.abort.signal.aborted || !(error instanceof ChannelError) || !error.broken) return;
			await (await this.host.channels(agent.id)).stopped(adapter.id, error.message);
			this.host.changed?.(agent.id);
		}).catch((error: unknown) => this.host.log(`${adapter.name} for ${agent.name}: ${(error as Error).message}`));
	}

	/** The keys an agent's definition names, from the Keychain. */
	private async secrets(channel: ChannelId, agentId: string): Promise<ChannelSecrets | undefined> {
		const agent = this.host.agents().find((a) => a.id === agentId);
		const entry = agent?.definition.channels?.[channel] as Record<string, unknown> | undefined;
		if (!agent || !entry) return undefined;
		const secrets: Record<string, string> = typeof entry.team === "string" ? { team: entry.team } : {};
		for (const key of KEYS[channel]) {
			const ref = entry[key];
			const value = typeof ref === "string" ? await this.host.secrets.get(ref.slice("secret:".length), `${this.adapters.find((a) => a.id === channel)?.name ?? channel} for ${agent.name}`).catch(() => null) : null;
			if (!value) return undefined;
			secrets[key] = value;
		}
		return secrets;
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
