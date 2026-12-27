/**
 * An agent's Slack app from the cloud (docs/spec/63 §8.1). An object that holds a socket never sleeps and is charged for
 * all of it, so a scheduled Worker holds the sockets, of every agent here, in turns of five minutes that overlap: a
 * Worker isn't charged for waiting. An agent's object wakes only when something was written to it.
 *
 * Which agents to listen for, their keys and how far each was read are in the registry, so a turn reads one object and
 * wakes no agent. Until the first turn comes, the agent that was just connected or moved here listens by itself.
 */
import { type ChannelAdapter, type ChannelSecrets, ChannelError, type Inbound, type Pairing, slackAdapter } from "@piopio/runtime";
import type { Env } from "./env.js";
import { REGISTRY_NAME } from "./registry-do.js";

const KEY = "piopio:slack";
/** A turn starts every five minutes (wrangler.json `triggers`) and stays this much after the next one is listening. */
const TURN_MS = 5 * 60_000;
const OVERLAP_MS = 30_000;
/** Cloudflare ends a scheduled Worker at 15 minutes: one whose next hasn't come goes on until a little before. */
const LONGEST_MS = 14 * 60_000;
/** The first turn is at most five minutes away. After this without one, Cloudflare isn't starting them. */
const ALONE_MS = 16 * 60_000;
const log = (line: string) => console.error(line);

/** An agent the turns listen for. `alone`: its own object listens until a turn does. `broken`: Slack no longer takes its key. */
export type SlackListener = { id: string; name: string; secrets: { bot: string; app: string; team: string }; cursor?: string; alone?: boolean; broken?: boolean };

export type State = { bot: string; app: string; team: string; pairing?: Pairing };

/** Tests: a pretend Slack, and shorter turns. */
const adapterFor = (env: Env): ChannelAdapter => slackAdapter(env.PIOPIO_TEST_SLACK_API ? { api: env.PIOPIO_TEST_SLACK_API } : {});
const short = (env: Env, ms: number) => (env.PIOPIO_TEST_SLACK_TURN_MS ? (ms * Number(env.PIOPIO_TEST_SLACK_TURN_MS)) / TURN_MS : ms);
const wait = (ms: number, signal?: AbortSignal) =>
	new Promise<void>((resolve) => {
		if (signal?.aborted) return resolve();
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
	});

/** One agent's socket until `signal`. `take` saves what comes; how far it was read goes to the registry. */
async function listen(env: Env, agent: SlackListener, take: (event: Inbound) => Promise<void>, signal: AbortSignal, connected: () => void): Promise<void> {
	const registry = env.REGISTRY.getByName(REGISTRY_NAME);
	let cursor = agent.cursor;
	let saving: Promise<unknown> = Promise.resolve();
	let kept = cursor;
	/** The registry hears of it once a message was read, and at the end: not at every step. */
	const keep = () => {
		saving = saving.then(async () => {
			if (cursor === undefined || cursor === kept) return;
			const at = cursor;
			await registry.slackRead(agent.id, at);
			kept = at;
		}).catch((error: unknown) => log(`Slack for ${agent.id}: ${(error as Error).message}`));
		return saving;
	};
	try {
		await adapterFor(env).listen!(agent.secrets, async (event) => { await take(event); }, signal, { cursor: { load: () => cursor, save: (at) => void ((cursor = at), keep()) }, connected, log: (line) => log(`${agent.id}: ${line}`) });
	} finally {
		await keep();
	}
}

/** A turn: listens for every agent here that has Slack, and hands over to the next one. */
export async function slackTurn(env: Env, due: number): Promise<void> {
	const registry = env.REGISTRY.getByName(REGISTRY_NAME);
	const agents = (await registry.slackListeners()) as unknown as SlackListener[];
	if (!agents.length) return;
	const turn = `${due}-${crypto.randomUUID()}`;
	const over = new AbortController();
	const began = Date.now();
	let waiting = agents.length;
	let ready!: () => void;
	const everyone = new Promise<void>((resolve) => (ready = resolve));

	const listening = agents.map(async (agent) => {
		// This one's alone: it was disconnected or moved, and the others go on.
		const stop = new AbortController();
		over.signal.addEventListener("abort", () => stop.abort(), { once: true });
		const object = env.AGENT.getByName(agent.id);
		let counted = false;
		const count = () => {
			if (counted) return;
			counted = true;
			if (--waiting === 0) ready();
		};
		try {
			await listen(env, agent, async (event) => {
				if (await object.slackReceive(event)) return;
				// It isn't here any more: left unconfirmed, Slack gives it to whoever listens for it now.
				stop.abort();
				throw new Error("it isn't here any more");
			}, stop.signal, () => {
				count();
				if (agent.alone || agent.broken) void object.slackHeard().catch((error: unknown) => log(`Slack for ${agent.id}: ${(error as Error).message}`));
				agent.alone = agent.broken = false;
			});
		} catch (error) {
			log(`Slack for ${agent.id}: ${(error as Error).message}`);
			if (error instanceof ChannelError && error.broken && !agent.broken) await object.slackStopped(error.message).catch(() => undefined);
		} finally {
			count();
		}
	});
	const done = Promise.all(listening);

	// The turn before can go once everyone is heard here, or a minute has gone by for one that can't be.
	await Promise.race([everyone, wait(short(env, 60_000))]);
	await registry.slackTurn(turn, due);
	const next = async () => {
		await wait(short(env, Math.max(0, due + TURN_MS + OVERLAP_MS - began)), over.signal);
		while (!over.signal.aborted && Date.now() - began < short(env, LONGEST_MS) && (await registry.slackTurnNow().catch(() => turn)) === turn) await wait(short(env, OVERLAP_MS), over.signal);
	};
	await Promise.race([next(), done]);
	over.abort();
	await done;
}

export type SlackHost = {
	readonly agentId: string;
	readonly env: Env;
	storage: DurableObjectStorage;
	name(): string;
	receive(event: Inbound): Promise<void>;
	/** Its connection stopped working. */
	stopped(why: string): Promise<void>;
	waitUntil(work: Promise<unknown>): void;
};

/** One agent's Slack: its keys, and listening until the turns do. */
export class CloudSlack {
	readonly adapter: ChannelAdapter;
	private alone?: AbortController;
	/** Where it was read to before it moved here: what was written on the way is read. */
	private from?: string;

	constructor(private readonly host: SlackHost) {
		this.adapter = adapterFor(host.env);
	}

	private get registry() {
		return this.host.env.REGISTRY.getByName(REGISTRY_NAME);
	}

	state(): Promise<State | undefined> {
		return this.host.storage.get<State>(KEY);
	}

	async secrets(): Promise<ChannelSecrets | undefined> {
		const s = await this.state();
		return s && { bot: s.bot, app: s.app, team: s.team };
	}

	startFrom(cursor: string | undefined): void {
		this.from = cursor;
	}

	async keep(secrets: ChannelSecrets, account: { team?: string; place?: string }, pairing: Pairing) {
		await this.host.storage.put(KEY, { bot: secrets.bot!, app: secrets.app!, team: account.team ?? "", pairing } satisfies State);
		return { bot: "secret:SLACK_BOT", app: "secret:SLACK_APP", team: account.team ?? "", ...(account.place ? { place: account.place } : {}) };
	}

	async paired(): Promise<void> {
		const s = await this.state();
		if (!s) return;
		const { pairing: _used, ...rest } = s;
		await this.host.storage.put(KEY, rest satisfies State);
	}

	/** The turns listen for it from the next one; until then, this object does. */
	async start(): Promise<void> {
		const s = await this.state();
		if (!s) return;
		const agent: SlackListener = { id: this.host.agentId, name: this.host.name(), secrets: { bot: s.bot, app: s.app, team: s.team }, ...(this.from ? { cursor: this.from } : {}), alone: true };
		this.from = undefined;
		const cursor = await this.registry.slackListen(agent);
		this.alone?.abort();
		const alone = (this.alone = new AbortController());
		this.host.waitUntil(
			(async () => {
				const late = wait(short(this.host.env, ALONE_MS), alone.signal).then(async () => {
					if (alone.signal.aborted) return;
					alone.abort();
					await this.host.stopped("Cloudflare isn't listening for it. Update your cloud in Settings › Cloud, then connect it again");
				});
				await listen(this.host.env, { ...agent, ...(cursor ? { cursor } : {}) }, (event) => this.host.receive(event), alone.signal, () => {}).catch(async (error: unknown) => {
					alone.abort();
					log(`Slack for ${agent.id}: ${(error as Error).message}`);
					if (error instanceof ChannelError && error.broken) {
						await this.registry.slackBroken(agent.id, true);
						await this.host.stopped(error.message);
					}
				});
				await late;
			})().catch((error: unknown) => log(`Slack for ${agent.id}: ${(error as Error).message}`)),
		);
	}

	/** A turn listens for it now. */
	async heard(): Promise<void> {
		this.alone?.abort();
		this.alone = undefined;
		await this.registry.slackBroken(this.host.agentId, false);
	}

	/** Its keys and how far it was read, to go with it to the Mac. */
	async pack(): Promise<{ bot: string; app: string; cursor?: string } | undefined> {
		const s = await this.state();
		if (!s) return undefined;
		const cursor = await this.registry.slackCursor(this.host.agentId);
		return { bot: s.bot, app: s.app, ...(cursor ? { cursor } : {}) };
	}

	/** Nobody listens for it here any more, and its keys go. */
	async disconnect(): Promise<void> {
		this.alone?.abort();
		this.alone = undefined;
		await this.registry.slackForget(this.host.agentId);
		await this.host.storage.delete(KEY);
	}
}
