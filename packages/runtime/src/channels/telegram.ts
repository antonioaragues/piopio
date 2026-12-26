/**
 * Telegram: its Bot API client, its text formatting, and the adapter the shared layer uses (docs/spec/63 §4.1). The Mac
 * and a server read a bot by long polling (`getUpdates`, docs/spec/19 S4), the cloud by webhook (`setWebhook`,
 * docs/spec/13 §5.3). Only `fetch`, so it runs in Node and in workerd.
 */
import { ChannelError, splitMessage, type ChannelAdapter, type ChannelSecrets, type Inbound, type ListenOptions, type OnInbound, type ChannelMessage } from "./adapter.js";


export type TelegramUser = { id: number; first_name?: string; last_name?: string; username?: string };
export type TelegramMessage = { message_id: number; chat: { id: number; type: string }; from?: TelegramUser; text?: string; caption?: string };
/** A button pressed under one of the bot's messages. */
export type TelegramPress = { id: string; from: TelegramUser; message?: { message_id: number; chat: { id: number; type: string } }; data?: string };
export type TelegramUpdate = { update_id: number; message?: TelegramMessage; callback_query?: TelegramPress };

/** What a bot token looks like: "123456789:AA…" (the id, a colon, 35 or so characters). */
export const BOT_TOKEN = /\b(\d{6,12}:[A-Za-z0-9_-]{30,})\b/;

export class TelegramError extends Error {
	constructor(
		message: string,
		readonly status?: number,
		/** How long Telegram asks to wait (429). */
		readonly retryAfterMs?: number,
	) {
		super(message);
	}
}

type Keyboard = { inline_keyboard: { text: string; callback_data: string }[][] };
/** What a webhook asks for: messages, and with `buttons` the presses under them. */
const UPDATES = { messages: ["message"], buttons: ["message", "callback_query"] };

export class TelegramBot {
	constructor(
		private readonly token: string,
		// Called through a wrapper: workerd refuses `fetch` invoked as another object's method ("Illegal invocation").
		private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
		private readonly base = "https://api.telegram.org",
	) {}

	/**
	 * One request, given up on after `timeoutMs`: without a deadline, a connection that died half-open (across a sleep, a
	 * network change) left the long poll waiting forever, and the bot silent.
	 */
	private async call<T>(method: string, body: Record<string, unknown> | FormData, signal?: AbortSignal, timeoutMs = 30_000): Promise<T> {
		const form = body instanceof FormData;
		const deadline = new AbortController();
		const timer = setTimeout(() => deadline.abort(new TelegramError(`Telegram didn't answer ${method} in ${Math.round(timeoutMs / 1000)} s`, 0)), timeoutMs);
		const stop = () => deadline.abort(signal?.reason);
		signal?.addEventListener("abort", stop, { once: true });
		try {
			const response = await this.fetcher(`${this.base}/bot${this.token}/${method}`, {
				method: "POST",
				...(form ? {} : { headers: { "content-type": "application/json" } }),
				body: form ? body : JSON.stringify(body),
				signal: deadline.signal,
			});
			const json = (await response.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };
			const after = json.parameters?.retry_after;
			if (!json.ok) throw new TelegramError(json.description ?? `Telegram answered ${response.status}`, response.status, after === undefined ? undefined : after * 1000);
			return json.result as T;
		} catch (error) {
			if (deadline.signal.aborted && !signal?.aborted && deadline.signal.reason instanceof TelegramError) throw deadline.signal.reason;
			throw error;
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
		}
	}

	getMe(): Promise<TelegramUser> {
		return this.call("getMe", {});
	}

	/**
	 * Telegram POSTs each update to `url`, with `secret` in the `X-Telegram-Bot-Api-Secret-Token` header. While a
	 * webhook is set, `getUpdates` doesn't work: a bot is read one way or the other. `buttons` asks for presses too, and
	 * keeps what's waiting: it's the same webhook, set again.
	 */
	setWebhook(url: string, secret: string, buttons = false): Promise<boolean> {
		return this.call("setWebhook", { url, secret_token: secret, allowed_updates: buttons ? UPDATES.buttons : UPDATES.messages, drop_pending_updates: !buttons });
	}

	deleteWebhook(): Promise<boolean> {
		return this.call("deleteWebhook", { drop_pending_updates: false });
	}

	/** Waits up to `timeout` seconds for messages after `offset` (long polling). */
	getUpdates(offset: number, timeout: number, signal?: AbortSignal): Promise<TelegramUpdate[]> {
		// Telegram holds the request up to `timeout` seconds: the deadline is that, and some.
		return this.call("getUpdates", { offset, timeout, allowed_updates: UPDATES.buttons }, signal, (timeout + 15) * 1000);
	}

	/** Sends Markdown as Telegram's HTML, split to fit; falls back to plain text if Telegram can't parse it. The last part's id. */
	async send(chatId: number | string, markdown: string): Promise<number | undefined> {
		let id: number | undefined;
		for (const part of splitMessage(markdown)) {
			try {
				id = (await this.call<{ message_id?: number } | null>("sendMessage", { chat_id: chatId, text: toTelegramHtml(part), parse_mode: "HTML", link_preview_options: { is_disabled: true } }))?.message_id;
			} catch (error) {
				if (!(error instanceof TelegramError) || error.status !== 400) throw error;
				id = await this.sendPlain(chatId, part);
			}
		}
		return id;
	}

	/** Sends text exactly as it is, with buttons under it if any. */
	async sendPlain(chatId: number | string, text: string, keyboard?: Keyboard): Promise<number | undefined> {
		const sent = await this.call<{ message_id?: number } | null>("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...(keyboard ? { reply_markup: keyboard } : {}) });
		return sent?.message_id;
	}

	/** Rewrites a message; without `keyboard` its buttons go. */
	async edit(chatId: number | string, messageId: number, text: string, keyboard?: Keyboard): Promise<void> {
		await this.call("editMessageText", { chat_id: chatId, message_id: messageId, text, link_preview_options: { is_disabled: true }, reply_markup: keyboard ?? { inline_keyboard: [] } });
	}

	/** Stops the spinner on a pressed button. */
	async pressed(id: string): Promise<void> {
		await this.call("answerCallbackQuery", { callback_query_id: id });
	}

	/** A picture (a visual, docs/spec/25 §8; a made image, 44 IG2), uploaded, with a caption. JPEG unless `mimeType` says. */
	async sendPhoto(chatId: number | string, jpeg: Uint8Array, caption?: string, mimeType = "image/jpeg"): Promise<void> {
		const form = new FormData();
		form.append("chat_id", String(chatId));
		const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
		form.append("photo", new Blob([new Uint8Array(jpeg)], { type: mimeType }), `picture.${ext}`);
		if (caption) form.append("caption", caption.slice(0, 1000));
		await this.call("sendPhoto", form);
	}

	/** "typing…" for about five seconds. */
	typing(chatId: number | string): Promise<void> {
		return this.call<unknown>("sendChatAction", { chat_id: chatId, action: "typing" }).then(() => undefined);
	}
}

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * The Markdown models write, as the small HTML Telegram reads: code blocks, inline code, bold, italics, links and
 * headings (as bold). Anything else stays as text.
 */
export function toTelegramHtml(markdown: string): string {
	const blocks: string[] = [];
	// Code blocks first, so nothing inside them is touched.
	let text = markdown.replace(/```[a-zA-Z0-9_+-]*\n?([\s\S]*?)```/g, (_m, code: string) => {
		blocks.push(`<pre>${escape(code.replace(/\n$/, ""))}</pre>`);
		return `\u0000${blocks.length - 1}\u0000`;
	});
	const inline: string[] = [];
	text = text.replace(/`([^`\n]+)`/g, (_m, code: string) => {
		inline.push(`<code>${escape(code)}</code>`);
		return `\u0001${inline.length - 1}\u0001`;
	});
	text = escape(text)
		.replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>")
		.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
		.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1<i>$2</i>")
		.replace(/(^|[^\w])_(?!\s)([^_\n]+?)_(?!\w)/g, "$1<i>$2</i>")
		.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) => `<a href="${url.replaceAll('"', "&quot;")}">${label}</a>`);
	return text.replace(/\u0001(\d+)\u0001/g, (_m, i: string) => inline[Number(i)]!).replace(/\u0000(\d+)\u0000/g, (_m, i: string) => blocks[Number(i)]!);
}

/** The secret header Telegram sends with every update (`setWebhook`'s `secret_token`). */
export const TELEGRAM_SECRET_HEADER = "X-Telegram-Bot-Api-Secret-Token";

/** Telegram allows 4,096 characters in a message. */
const MAX_TEXT = 3800;

/** What an update says to the agent; undefined for what it doesn't read (groups, a press on a message too old to name). */
export function telegramInbound(update: TelegramUpdate): Inbound | undefined {
	const eventId = String(update.update_id);
	const press = update.callback_query;
	if (press) {
		if (!press.message || press.message.chat.type !== "private" || !press.data) return undefined;
		return { kind: "button", eventId, person: String(press.from.id), to: String(press.message.chat.id), messageId: String(press.message.message_id), value: press.data };
	}
	const message = update.message;
	if (!message || message.chat.type !== "private") return undefined;
	// A private chat's id is the person's own.
	const chat = String(message.chat.id);
	const name = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(" ") || message.from?.username;
	const text = (message.text ?? "").trim();
	const start = /^\/start(?:\s+(\S+))?$/.exec(text);
	return { kind: "message", eventId, person: chat, to: chat, text, private: true, ...(name ? { name } : {}), ...(start ? { opened: start[1] ?? "" } : {}) };
}

const keyboardOf = (message: Extract<ChannelMessage, { kind: "card" }>): Keyboard | undefined => (message.buttons.length ? { inline_keyboard: message.buttons.map((b) => [{ text: b.label, callback_data: b.value }]) } : undefined);

/** A refusal as the layer reads it: worth trying again, or not. */
function refusal(error: unknown): unknown {
	if (!(error instanceof TelegramError)) return new ChannelError((error as Error).message, true);
	const later = !error.status || error.status === 429 || error.status >= 500;
	return new ChannelError(error.message, later, error.retryAfterMs);
}

/** Compares in the same time whatever they hold. */
function same(a: string, b: string): boolean {
	let differs = a.length ^ b.length;
	for (let i = 0; i < a.length; i++) differs |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
	return differs === 0;
}

const pause = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		if (signal.aborted) return resolve();
		const done = () => (clearTimeout(timer), signal.removeEventListener("abort", done), resolve());
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done, { once: true });
	});

/** An event that can't be saved this many times in a row is skipped, so it doesn't hold back the ones after it. */
const TRIES = 5;

/** Telegram for the shared layer. Its keys: `bot`, @BotFather's token; `hook`, the webhook's secret, where it's read by one. */
export function telegramAdapter(options: { fetch?: typeof fetch; api?: string } = {}): ChannelAdapter {
	const botOf = (secrets: ChannelSecrets) => new TelegramBot(secrets.bot ?? "", options.fetch, options.api);
	return {
		id: "telegram",
		name: "Telegram",
		limits: { text: MAX_TEXT, buttons: 8 },
		secrets: (text) => {
			const bot = BOT_TOKEN.exec(text)?.[1];
			return bot ? { bot } : undefined;
		},
		check: async (secrets) => {
			try {
				const me = await botOf(secrets).getMe();
				return { account: me.username ? `@${me.username}` : (me.first_name ?? "your bot"), ...(me.username ? { link: `https://t.me/${me.username}` } : {}) };
			} catch (error) {
				throw new Error(`That doesn't look like a working Telegram bot token (${(error as Error).message}). Make a bot with @BotFather and paste the token it gives you.`);
			}
		},
		pairing: (account, code) => ({ ...(account.link ? { link: `${account.link}?start=${code}` } : {}), byHand: `Send /start ${code} to the bot on Telegram within an hour.` }),
		listen: async (secrets, on: OnInbound, signal, { cursor, log, pollSeconds = 25, retryMs = 15_000 }: ListenOptions = {}) => {
			const bot = botOf(secrets);
			let offset = Number(cursor?.load() ?? 0) || 0;
			let failed = 0;
			while (!signal.aborted) {
				try {
					for (const update of await bot.getUpdates(offset, pollSeconds, signal)) {
						const event = telegramInbound(update);
						try {
							if (event) await on(event);
							failed = 0;
						} catch (error) {
							// Not saved, so not confirmed: it's read again, unless it never can be.
							if (signal.aborted || ++failed < TRIES) throw error;
							failed = 0;
							log?.(`Telegram: skipped a message that couldn't be read: ${(error as Error).message}`);
						}
						// Asking for what comes after it confirms it to Telegram.
						offset = update.update_id + 1;
						cursor?.save(String(offset));
						if (update.callback_query) void bot.pressed(update.callback_query.id).catch(() => undefined);
						if (signal.aborted) return;
					}
				} catch (error) {
					if (signal.aborted) return;
					log?.(`Telegram: ${(error as Error).message}`);
					await pause(retryMs, signal);
				}
			}
		},
		receive: async (request, secrets) => {
			const given = request.headers.get(TELEGRAM_SECRET_HEADER);
			if (!given || !secrets.hook || !same(given, secrets.hook)) return { events: [], response: new Response("Unauthorized", { status: 401 }) };
			let update: TelegramUpdate;
			try {
				update = (await request.json()) as TelegramUpdate;
			} catch {
				return { events: [], response: new Response("Bad update", { status: 400 }) };
			}
			if (update.callback_query) void botOf(secrets).pressed(update.callback_query.id).catch(() => undefined);
			const event = telegramInbound(update);
			return { events: event ? [event] : [], response: new Response("ok") };
		},
		send: async (secrets, to, message) => {
			const bot = botOf(secrets);
			const chat = Number(to);
			try {
				if (message.kind === "picture") {
					await bot.sendPhoto(chat, message.bytes, message.caption, message.mimeType);
					return {};
				}
				const id = message.kind === "text" ? await bot.send(chat, message.markdown) : await bot.sendPlain(chat, message.text, keyboardOf(message));
				return id === undefined ? {} : { id: String(id) };
			} catch (error) {
				throw refusal(error);
			}
		},
		update: async (secrets, to, id, message) => {
			if (message.kind === "picture") return;
			try {
				await botOf(secrets).edit(Number(to), Number(id), message.kind === "text" ? message.markdown : message.text, message.kind === "card" ? keyboardOf(message) : undefined);
			} catch (error) {
				// Rewritten already (tried again after a stop).
				if (error instanceof TelegramError && /not modified/i.test(error.message)) return;
				throw refusal(error);
			}
		},
		working: (secrets, to) => botOf(secrets).typing(Number(to)),
		direct: (person) => person,
	};
}
