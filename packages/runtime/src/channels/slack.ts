/**
 * Slack (docs/spec/63 §5): the agent's own app in the owner's workspace, read by Socket Mode, so there's no public
 * address to open. Only `fetch` and `WebSocket`, so it runs in Node and in workerd.
 *
 * A message is known by its channel and its time (`D123-1700000000.000100`), the same by the socket and by the history
 * read on every connection, so what came while nobody listened is handled once, in order.
 */
import { type Address, type ChannelAccount, type ChannelAdapter, ChannelError, type ChannelMessage, type ChannelSecrets, type Inbound, type ListenOptions, type OnInbound } from "./adapter.js";

const BOT_KEY = /\bxoxb-[A-Za-z0-9-]{20,}/;
const APP_KEY = /\bxapp-[A-Za-z0-9-]{20,}/;
/** Keys of Slack's that aren't an agent's: caught too, so they don't reach the model. */
const OTHER_KEY = /\bxox[a-z](?:\.xox[a-z])?-[A-Za-z0-9-]{20,}/;

const DAY = 24 * 3600_000;
/** A connection is replaced this often: one that died without saying so leaves nobody listening no longer than this. */
const REFRESH_MS = 10 * 60_000;

/** To see what a channel it's in is called, not what's written there. An app made before 2026-12-27 doesn't have them. */
const PLACES = ["channels:read", "groups:read"];
/** What the app may do: write, read what's written to it in private, and hear when it's mentioned. */
const SCOPES = ["app_mentions:read", ...PLACES, "chat:write", "files:write", "im:history", "im:read", "im:write", "reactions:write", "users.profile:read"];

/** The app Slack makes for an agent (§5.1). */
export function slackManifest(agent: { name: string; description?: string }): Record<string, unknown> {
	const name = agent.name.trim().slice(0, 35) || "Agent";
	return {
		_metadata: { major_version: 2, minor_version: 1 },
		display_information: { name, ...(agent.description ? { description: agent.description.slice(0, 140) } : {}) },
		features: {
			app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
			bot_user: { display_name: name, always_online: false },
		},
		oauth_config: { scopes: { bot: SCOPES } },
		settings: {
			event_subscriptions: { bot_events: ["app_mention", "message.im"] },
			interactivity: { is_enabled: true },
			org_deploy_enabled: false,
			socket_mode_enabled: true,
			token_rotation_enabled: false,
		},
	};
}

/** Slack's page for making that app by hand, already filled in. */
export const slackManifestLink = (agent: { name: string; description?: string }): string => `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(agent)))}`;

type Reply = { ok: boolean; error?: string; scopes?: string } & Record<string, unknown>;
type SlackMessage = { type?: string; subtype?: string; channel?: string; channel_type?: string; user?: string; bot_id?: string; text?: string; ts?: string; thread_ts?: string; team?: string; files?: unknown[] };
type Socket = Pick<WebSocket, "send" | "close" | "addEventListener">;

/** The key doesn't work any more, whatever is tried. */
const DEAD: Record<string, string> = {
	account_inactive: "it was removed from the workspace",
	app_uninstalled: "it was removed from the workspace",
	invalid_auth: "its key doesn't work any more",
	not_authed: "its key doesn't work any more",
	token_expired: "its key expired",
	token_revoked: "its key was revoked",
	team_access_not_granted: "the workspace doesn't let it in",
	not_allowed_token_type: "that isn't the right kind of key",
};
const WORDS: Record<string, string> = { ...DEAD, missing_scope: "its app is missing a permission", channel_not_found: "the conversation isn't there any more", msg_too_long: "the message is too long" };
const LATER = new Set(["ratelimited", "rate_limited", "internal_error", "fatal_error", "service_unavailable", "request_timeout", "team_added_to_org"]);

/** `<https://a.b|label>` and `&lt;`, as Slack writes them, back to what the person typed. */
export function fromSlack(text: string): string {
	return text
		.replace(/<([^<>|]+)(?:\|([^<>]*))?>/g, (_all, target: string, label?: string) => {
			if (/^[@#!]/.test(target)) return label ? `${target[0] === "#" ? "#" : "@"}${label.replace(/^@/, "")}` : target.replace(/^!/, "@");
			const url = target.replace(/^mailto:/, "");
			return label && label !== url && label !== target ? `${label} (${url})` : url;
		})
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&amp;", "&");
}

const toSlack = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** `D123`, or `D123/1700000000.000100` in a thread. */
const place = (to: Address): { channel: string; thread?: string } => {
	const [channel, thread] = to.split("/");
	return { channel: channel!, ...(thread ? { thread } : {}) };
};

/** A card as it's written: its text as plain text, so nothing in it is read as formatting, then its buttons. */
function blocks(message: Extract<ChannelMessage, { kind: "card" }>): unknown[] {
	const parts: string[] = [];
	for (let rest = message.text; rest; ) {
		const cut = rest.length <= 3000 ? rest.length : Math.max(rest.lastIndexOf("\n", 3000), 1500);
		parts.push(rest.slice(0, cut));
		rest = rest.slice(cut);
	}
	return [
		...parts.map((text) => ({ type: "section", text: { type: "plain_text", text, emoji: false } })),
		...(message.buttons.length ? [{ type: "actions", elements: message.buttons.map((b, i) => ({ type: "button", action_id: `piopio-${i}`, text: { type: "plain_text", text: b.label, emoji: false }, value: b.value })) }] : []),
	];
}

/** A message as the layer takes it; undefined for the agent's own, other apps', edits, deletions and other workspaces'. */
function inbound(m: SlackMessage, team: string, mention: boolean): Extract<Inbound, { kind: "message" }> | undefined {
	if (!m.user || !m.ts || !m.channel || m.bot_id || (m.subtype && m.subtype !== "file_share" && m.subtype !== "thread_broadcast")) return undefined;
	if (m.team && m.team !== team) return undefined;
	const thread = m.thread_ts && m.thread_ts !== m.ts ? m.thread_ts : mention ? m.ts : undefined;
	return { kind: "message", eventId: `${m.channel}-${m.ts}`, person: `${team}/${m.user}`, to: thread ? `${m.channel}/${thread}` : m.channel, text: fromSlack(m.text ?? "").trim(), private: !mention, at: Number(m.ts) * 1000 };
}

/** What the socket brought, for the layer. */
export function slackInbound(envelope: { type?: string; payload?: unknown }): Inbound | undefined {
	if (envelope.type === "events_api") {
		const p = envelope.payload as { team_id?: string; event?: SlackMessage; is_ext_shared_channel?: boolean; authorizations?: { user_id?: string; is_bot?: boolean }[] } | undefined;
		if (!p?.team_id || !p.event) return undefined;
		if (p.event.type === "app_mention") {
			// Its own name isn't part of what they ask.
			const me = p.authorizations?.find((a) => a.is_bot)?.user_id;
			const text = me ? (p.event.text ?? "").replace(new RegExp(`^\\s*<@${me}(\\|[^<>]*)?>[\\s,:]*`), "").replace(new RegExp(`<@${me}(\\|[^<>]*)?>`, "g"), "@you") : p.event.text;
			const event = inbound({ ...p.event, ...(text === undefined ? {} : { text }) }, p.team_id, true);
			return event && p.is_ext_shared_channel ? { ...event, shared: true } : event;
		}
		return p.event.type === "message" && p.event.channel_type === "im" ? inbound(p.event, p.team_id, false) : undefined;
	}
	if (envelope.type === "interactive") {
		const p = envelope.payload as { type?: string; team?: { id?: string }; user?: { id?: string; team_id?: string }; channel?: { id?: string }; message?: { ts?: string; thread_ts?: string }; actions?: { value?: string; action_ts?: string }[] } | undefined;
		const action = p?.actions?.[0];
		if (p?.type !== "block_actions" || !p.team?.id || !p.user?.id || !p.channel?.id || !p.message?.ts || !action?.value) return undefined;
		if (p.user.team_id && p.user.team_id !== p.team.id) return undefined;
		return { kind: "button", eventId: `${p.channel.id}-${p.message.ts}-${action.action_ts ?? action.value}`, person: `${p.team.id}/${p.user.id}`, to: p.channel.id, messageId: p.message.ts, value: action.value };
	}
	return undefined;
}

export function slackAdapter(options: { fetch?: typeof fetch; api?: string; socket?: (url: string) => Socket; refreshMs?: number } = {}): ChannelAdapter {
	// Through a wrapper: workerd refuses `fetch` invoked as another object's method.
	const fetcher: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
	const api = options.api ?? "https://slack.com/api";
	const open = options.socket ?? ((url: string) => new WebSocket(url));

	const call = async (key: string | undefined, method: string, body: Record<string, unknown> = {}, form = false): Promise<Reply> => {
		if (!key) throw new ChannelError("one of its keys is missing", false, undefined, true);
		let response: Response;
		let reply: Reply;
		try {
			response = await fetcher(`${api}/${method}`, {
				method: "POST",
				headers: { authorization: `Bearer ${key}`, "content-type": form ? "application/x-www-form-urlencoded" : "application/json; charset=utf-8" },
				body: form ? new URLSearchParams(Object.entries(body).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]))).toString() : JSON.stringify(body),
				signal: AbortSignal.timeout(30_000),
			});
			if (response.status === 429) throw new ChannelError("too many messages at once", true, Math.max(1, Number(response.headers.get("retry-after")) || 1) * 1000);
			if (response.status >= 500) throw new ChannelError(`Slack answered ${response.status}`, true);
			reply = (await response.json()) as Reply;
		} catch (error) {
			throw error instanceof ChannelError ? error : new ChannelError("Slack can't be reached", true);
		}
		if (reply.ok) return { ...reply, scopes: response.headers.get("x-oauth-scopes") ?? "" };
		const error = reply.error ?? "unknown error";
		throw new ChannelError(WORDS[error] ?? error.replaceAll("_", " "), LATER.has(error), undefined, error in DEAD);
	};

	const send = async (secrets: ChannelSecrets, to: Address, message: ChannelMessage): Promise<{ id?: string }> => {
		const { channel, thread } = place(to);
		const at = { channel, ...(thread ? { thread_ts: thread } : {}) };
		if (message.kind === "picture") {
			const ext = message.mimeType === "image/png" ? "png" : message.mimeType === "image/webp" ? "webp" : "jpg";
			const up = (await call(secrets.bot, "files.getUploadURLExternal", { filename: `picture.${ext}`, length: message.bytes.byteLength, ...(message.caption ? { alt_txt: message.caption.slice(0, 1000) } : {}) }, true)) as Reply & { upload_url: string; file_id: string };
			let sent: Response;
			try {
				sent = await fetcher(up.upload_url, { method: "POST", headers: { "content-type": message.mimeType }, body: message.bytes as never, signal: AbortSignal.timeout(60_000) });
			} catch {
				throw new ChannelError("Slack can't be reached", true);
			}
			if (!sent.ok) throw new ChannelError(`Slack didn't take a picture (${sent.status})`, sent.status === 429 || sent.status >= 500);
			await call(secrets.bot, "files.completeUploadExternal", { files: [{ id: up.file_id, title: message.caption || "Picture" }], channel_id: channel, ...(thread ? { thread_ts: thread } : {}), ...(message.caption ? { initial_comment: toSlack(message.caption) } : {}) });
			return {};
		}
		const quiet = { unfurl_links: false, unfurl_media: false };
		const reply = await call(secrets.bot, "chat.postMessage", message.kind === "text" ? { ...at, ...quiet, markdown_text: message.markdown } : { ...at, ...quiet, text: toSlack(message.text), blocks: blocks(message) });
		return typeof reply.ts === "string" ? { id: reply.ts } : {};
	};

	/** What people wrote to it in private since `cursor`, oldest first. */
	const missed = async (secrets: ChannelSecrets, since: string, signal: AbortSignal): Promise<Inbound[]> => {
		const team = secrets.team!;
		const chats: { id: string; user: string }[] = [];
		for (let next = ""; ; ) {
			const page = (await call(secrets.bot, "conversations.list", { types: "im", limit: 200, ...(next ? { cursor: next } : {}) }, true)) as Reply & { channels?: { id: string; user?: string }[]; response_metadata?: { next_cursor?: string } };
			for (const c of page.channels ?? []) if (c.user && c.user !== "USLACKBOT") chats.push({ id: c.id, user: c.user });
			next = page.response_metadata?.next_cursor ?? "";
			if (!next || signal.aborted) break;
		}
		const events: Inbound[] = [];
		const old = Date.now() - DAY;
		for (const chat of chats) {
			const found: Extract<Inbound, { kind: "message" }>[] = [];
			for (let next = ""; ; ) {
				if (signal.aborted) return [];
				const page = (await call(secrets.bot, "conversations.history", { channel: chat.id, oldest: since, limit: 200, ...(next ? { cursor: next } : {}) }, true)) as Reply & { messages?: SlackMessage[]; response_metadata?: { next_cursor?: string } };
				for (const m of page.messages ?? []) {
					const event = m.user === chat.user ? inbound({ ...m, channel: chat.id }, team, false) : undefined;
					if (event) found.push(event);
				}
				next = page.response_metadata?.next_cursor ?? "";
				if (!next) break;
			}
			found.sort((a, b) => a.at! - b.at!);
			const late = found.filter((e) => e.at! < old);
			const last = late.at(-1);
			if (last) events.push({ kind: "late", eventId: `${last.eventId}-late`, person: last.person, to: last.to, at: last.at!, messages: late.map((e) => ({ eventId: e.eventId, text: e.text, at: e.at! })) });
			events.push(...found.filter((e) => e.at! >= old));
		}
		return events.sort((a, b) => ("at" in a ? a.at! : 0) - ("at" in b ? b.at! : 0));
	};

	return {
		id: "slack",
		name: "Slack",
		limits: { text: 3800, buttons: 10, label: 75 },
		vouches: true,
		secrets: (text) => {
			const bot = BOT_KEY.exec(text)?.[0];
			const app = APP_KEY.exec(text)?.[0];
			if (bot || app) return { ...(bot ? { bot } : {}), ...(app ? { app } : {}) };
			return OTHER_KEY.test(text) ? {} : undefined;
		},
		check: async (secrets) => {
			if (!secrets.bot || !secrets.app) {
				throw new Error(!secrets.bot && !secrets.app ? "That isn't one of the agent's keys. Slack gives it two: one starts with xoxb- and the other with xapp-." : `That's only one of its two keys. Paste it together with the one that starts with ${secrets.bot ? "xapp-" : "xoxb-"}, or connect Slack in Setup.`);
			}
			let who: Reply;
			try {
				who = await call(secrets.bot, "auth.test");
			} catch (error) {
				throw new Error(`Slack didn't accept the key that starts with xoxb-: ${(error as Error).message}.`);
			}
			if (typeof who.bot_id !== "string") throw new Error("The key that starts with xoxb- should be the app's Bot User OAuth Token.");
			try {
				await call(secrets.app, "apps.connections.open", {}, true);
			} catch (error) {
				throw new Error(`Slack didn't accept the key that starts with xapp-: ${(error as Error).message}. It needs connections:write.`);
			}
			return { account: String(who.user ?? "The app"), place: String(who.team ?? "Slack"), team: String(who.team_id), ...(typeof who.user_id === "string" ? { id: who.user_id } : {}), places: PLACES.every((s) => who.scopes!.split(/[,\s]+/).includes(s)) };
		},
		pairing: (_account: ChannelAccount, code) => ({ byHand: `Now send me ${code} in Slack, from your account, so I know it's you. It works once, for an hour.` }),
		send,
		update: async (secrets, to, id, message) => {
			if (message.kind === "picture") return;
			await call(secrets.bot, "chat.update", { channel: place(to).channel, ts: id, ...(message.kind === "text" ? { markdown_text: message.markdown } : { text: toSlack(message.text), blocks: blocks(message) }) });
		},
		// Seen, until it answers. Slack's own "is working" would open a thread, and answers here aren't in one.
		working: async (secrets, to, eventId) => {
			const ts = /-(\d+\.\d+)$/.exec(eventId ?? "")?.[1];
			if (ts) await call(secrets.bot, "reactions.add", { channel: place(to).channel, name: "eyes", timestamp: ts });
		},
		home: (to) => place(to).channel,
		open: async (secrets, person) => {
			const reply = (await call(secrets.bot, "conversations.open", { users: person.split("/")[1] })) as Reply & { channel?: { id?: string } };
			if (!reply.channel?.id) throw new ChannelError("Slack didn't open the conversation", true);
			return reply.channel.id;
		},
		place: async (secrets, to) => {
			const { channel: c } = (await call(secrets.bot, "conversations.info", { channel: place(to).channel }, true)) as Reply & { channel?: { name?: string; is_private?: boolean; is_mpim?: boolean; is_ext_shared?: boolean; is_pending_ext_shared?: boolean } };
			return c && { name: c.is_mpim ? "" : (c.name ?? ""), ...(c.is_private || c.is_mpim ? { private: true } : {}), ...(c.is_ext_shared || c.is_pending_ext_shared ? { shared: true } : {}) };
		},
		who: async (secrets, person) => {
			const { profile } = (await call(secrets.bot, "users.profile.get", { user: person.split("/")[1] }, true)) as Reply & { profile?: { display_name?: string; real_name?: string; title?: string } };
			const name = profile?.real_name?.trim() || profile?.display_name?.trim();
			return name ? { name, ...(profile?.display_name?.trim() ? { handle: profile.display_name.trim() } : {}), ...(profile?.title?.trim() ? { title: profile.title.trim() } : {}) } : undefined;
		},
		listen: (secrets, on, signal, listening = {}) => listenSlack({ url: async () => String((await call(secrets.app, "apps.connections.open", {}, true)).url), open, missed: (since) => missed(secrets, since, signal), refreshMs: options.refreshMs ?? REFRESH_MS }, on, signal, listening),
	};
}

type Connection = { ended: Promise<string>; close(): void };

/** Keeps a socket open until `signal`, opening the next one before the last is closed. Throws when the app can't be reached any more. */
async function listenSlack(
	slack: { url(): Promise<string>; open(url: string): Socket; missed(since: string): Promise<Inbound[]>; refreshMs: number },
	on: OnInbound,
	signal: AbortSignal,
	options: ListenOptions,
): Promise<void> {
	const first = options.retryMs ?? 1000;
	/** Waits, or until it's told to stop. */
	const pause = (ms: number) =>
		new Promise<void>((resolve) => {
			if (signal.aborted) return resolve();
			const done = () => (clearTimeout(timer), signal.removeEventListener("abort", done), resolve());
			const timer = setTimeout(done, ms);
			signal.addEventListener("abort", done, { once: true });
		});
	// Read this far. Left where it is while something before may be missing.
	let read = options.cursor?.load();
	let behind = true;
	const save = (at: number | undefined) => {
		if (behind || at === undefined) return;
		const ts = (at / 1000).toFixed(6);
		if (read !== undefined && Number(ts) <= Number(read)) return;
		read = ts;
		options.cursor?.save(ts);
	};
	const handle = async (event: Inbound) => {
		await on(event);
		if (event.kind === "message" && event.private) save(event.at);
	};
	const catchUp = async (): Promise<void> => {
		const from = Date.now();
		if (read === undefined) {
			behind = false;
			return save(from);
		}
		for (let tries = 0; !signal.aborted; tries++) {
			try {
				for (const event of await slack.missed(read)) await on(event);
				behind = false;
				// A little back: Slack's clock and this one's needn't agree, and what's read twice is handled once.
				return save(from - 60_000);
			} catch (error) {
				if (error instanceof ChannelError && error.broken) throw error;
				options.log?.(`Slack: couldn't read what came before: ${(error as Error).message}`);
				if (tries === 4) return;
				await pause((error instanceof ChannelError ? error.retryAfterMs : undefined) ?? first * 2 ** tries);
			}
		}
	};

	const connect = async (): Promise<Connection> => {
		const socket = slack.open(await slack.url());
		let caught: Promise<void> | undefined;
		let end!: (why: string) => void;
		const ended = new Promise<string>((resolve) => (end = resolve));
		const close = () => {
			try {
				socket.close();
			} catch {
				// Closed already.
			}
		};
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => (close(), reject(new ChannelError("Slack didn't answer", true))), 20_000);
			socket.addEventListener("message", (event) => {
				let envelope: { type?: string; reason?: string; envelope_id?: string; payload?: unknown };
				try {
					envelope = JSON.parse(String((event as MessageEvent).data));
				} catch {
					return;
				}
				if (envelope.type === "hello") {
					clearTimeout(timer);
					return resolve();
				}
				if (envelope.type === "disconnect") return end(envelope.reason ?? "refresh_requested");
				if (!envelope.envelope_id) return;
				const inbound = slackInbound(envelope);
				// Confirmed once it's saved; one that couldn't be, Slack sends again.
				void (async () => {
					await caught;
					if (signal.aborted) return;
					if (inbound) await handle(inbound);
					socket.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
				})().catch((error: unknown) => options.log?.(`Slack: couldn't take a message: ${(error as Error).message}`));
			});
			const lost = () => (clearTimeout(timer), end("closed"), reject(new ChannelError("the connection to Slack closed", true)));
			socket.addEventListener("close", lost);
			socket.addEventListener("error", lost);
		});
		behind = true;
		caught = catchUp();
		try {
			await caught;
		} catch (error) {
			close();
			throw error;
		}
		return { ended, close };
	};

	let current: Connection | undefined;
	try {
		for (let tries = 0; !signal.aborted; ) {
			let next: Connection;
			try {
				next = await connect();
			} catch (error) {
				if (error instanceof ChannelError && error.broken) throw error;
				if (signal.aborted) return;
				if (tries++ === 0) options.log?.(`Slack: ${(error as Error).message}. Trying again.`);
				await pause((error instanceof ChannelError ? error.retryAfterMs : undefined) ?? Math.min(60_000, first * 2 ** Math.min(tries, 6)));
				continue;
			}
			tries = 0;
			options.connected?.();
			const last = current;
			// What it was still confirming has a moment to go.
			if (last) setTimeout(() => last.close(), Math.min(5000, first));
			current = next;
			const why = await Promise.race([next.ended, pause(slack.refreshMs).then(() => "refresh")]);
			if (why === "link_disabled") throw new ChannelError("its connection was turned off in Slack (Socket Mode)", false, undefined, true);
		}
	} finally {
		current?.close();
	}
}
