/**
 * An agent's Telegram bot from the cloud (docs/spec/63 §4; 13 §5.3): read by webhook, so it answers with the Mac off.
 * What a message goes through, and what's sent back, is the shared layer's (runtime/src/channels/layer.ts); this is
 * what depends on the place: the token and the webhook's secret in the object's storage, and setting the webhook to
 * this Worker, which checks the secret before it wakes the agent (index.ts).
 */
import { type AgentChannels, type AgentDefinition, type ChannelsHost, type Pairing, TELEGRAM_SECRET_HEADER, TelegramBot, telegramAdapter } from "@piopio/runtime";

/** The secret header Telegram sends with every update (`setWebhook`'s `secret_token`). */
export const SECRET_HEADER = TELEGRAM_SECRET_HEADER;

type State = {
	token: string;
	secret: string;
	username?: string;
	pairing?: Pairing;
	/** The webhook brings button presses too: set once there's someone to press them, or for a bot from before. */
	buttons?: boolean;
	/** From before the shared layer: updates already handled, and answers still owed when the object changed version. */
	seen?: number[];
	owed?: { operationId: string; session: string; chatId: number }[];
};

export type TelegramHost = {
	agentId: string;
	storage: DurableObjectStorage;
	definition(): AgentDefinition;
	/** The agent's channels, once it's open. */
	channels(): Promise<AgentChannels>;
	/** Saves a changed definition and reconfigures the agent's conversations. */
	save(change: (def: AgentDefinition) => void, message: string): Promise<void>;
	/** The Worker's public origin (https://piopio-cloud.<subdomain>.workers.dev), once a client has connected. */
	origin(): Promise<string | undefined>;
	/** Waits for an operation's answer (its text, if any): one owed from before the shared layer. */
	answer(owed: { operationId: string; session: string }): Promise<string | undefined>;
	/** Keeps the object alive for work that outlives the request. */
	waitUntil(work: Promise<unknown>): void;
	/** Tells the Worker the webhook's secret (or that there's none), which it checks before waking the agent. */
	webhook(secret: string | undefined): Promise<void>;
	/** Telegram's API base (tests point it at a fake). */
	api?: string;
};

const KEY = "piopio:telegram";
const log = (line: string) => console.error(line);

export class CloudTelegram {
	private readonly adapter;
	/** What the agent's channels need from here. */
	readonly channels: ChannelsHost;

	constructor(private readonly host: TelegramHost) {
		this.adapter = telegramAdapter(host.api ? { api: host.api } : {});
		this.channels = {
			adapters: [this.adapter],
			secrets: async () => {
				const s = await this.state();
				return s && { bot: s.token, hook: s.secret };
			},
			keep: async (_channel, secrets, account, pairing) => {
				const token = secrets.bot ?? "";
				const secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
				const url = await this.url();
				if (!url) throw new Error("I don't know this Worker's address yet. Connect to it once, then paste the token again.");
				const before = await this.state();
				// Moved here with its owner paired: they may press a button, or have written on the way.
				const buttons = Boolean(this.host.definition().contacts.find((c) => c.role === "owner")?.channels?.telegram);
				// The Worker knows the secret before Telegram sends anything with it.
				await this.host.webhook(secret);
				try {
					await this.bot(token).setWebhook(url, secret, buttons);
				} catch (error) {
					await this.host.webhook(before?.secret);
					throw new Error(`Telegram didn't take the webhook (${(error as Error).message}).`);
				}
				await this.host.storage.put(KEY, { token, secret, ...(account.account.startsWith("@") ? { username: account.account.slice(1) } : {}), pairing, ...(buttons ? { buttons } : {}) } satisfies State);
				return { bot: "secret:TELEGRAM_BOT" };
			},
			pairing: async () => (await this.state())?.pairing,
			paired: async () => {
				await this.update((s) => void delete s.pairing);
				this.host.waitUntil(this.askForButtons().catch((error: unknown) => log(`Telegram: ${(error as Error).message}`)));
			},
			save: (change, message) => this.host.save(change, message),
			log,
		};
	}

	private state(): Promise<State | undefined> {
		return this.host.storage.get<State>(KEY);
	}

	private async update(change: (s: State) => void): Promise<void> {
		const s = await this.state();
		if (!s) return;
		change(s);
		await this.host.storage.put(KEY, s);
	}

	private bot(token: string): TelegramBot {
		return new TelegramBot(token, undefined, this.host.api);
	}

	private async url(): Promise<string | undefined> {
		const origin = await this.host.origin();
		return origin && `${origin}/v1/channels/telegram/${this.host.agentId}`;
	}

	/** Sets the same webhook again so it brings presses too, without losing what's waiting. */
	private async askForButtons(): Promise<void> {
		const s = await this.state();
		const url = await this.url();
		if (!s || s.buttons || !url) return;
		await this.bot(s.token).setWebhook(url, s.secret, true);
		await this.update((now) => void (now.buttons = true));
	}

	/** The bot's token, when one is connected (moving the agent to the Mac takes it along). */
	async token(): Promise<string | undefined> {
		return (await this.state())?.token;
	}

	/** Stops the webhook (the agent moved to the Mac, which reads the bot by polling) and forgets the bot here. */
	async disconnect(): Promise<void> {
		const s = await this.state();
		if (!s) return;
		await this.bot(s.token).deleteWebhook().catch(() => undefined);
		await this.host.storage.delete(KEY);
		await this.host.webhook(undefined);
	}

	/** Telegram's POST. Checked by its secret header, saved, and only then answered 200; the turn goes on after (63 CN9). */
	async webhook(request: Request): Promise<Response> {
		const state = await this.state();
		if (!state) return new Response("Unauthorized", { status: 401 });
		const { events, response } = await this.adapter.receive!(request, { bot: state.token, hook: state.secret });
		try {
			for (const event of events) if (!state.seen?.includes(Number(event.eventId))) await (await this.host.channels()).receive("telegram", event);
		} catch (error) {
			// Not saved: Telegram sends it again.
			log(`Telegram: ${(error as Error).message}`);
			return new Response("Try again", { status: 500 });
		}
		return response;
	}

	/** After a wake: a bot connected by an earlier version is brought up to date, and what it owed goes out. */
	resume(): void {
		this.host.waitUntil(
			(async () => {
				const state = await this.state();
				if (!state) return;
				// Connected before the Worker checked secrets: it learns this one.
				await this.host.webhook(state.secret);
				if (!state.pairing) await this.askForButtons().catch((error: unknown) => log(`Telegram: ${(error as Error).message}`));
				for (const owed of state.owed ?? []) {
					const text = await this.host.answer(owed);
					if (text?.trim()) await this.bot(state.token).send(owed.chatId, text);
					await this.update((s) => void (s.owed = s.owed?.filter((o) => o.operationId !== owed.operationId)));
				}
			})().catch((error: unknown) => log(`Telegram: ${(error as Error).message}`)),
		);
	}
}
