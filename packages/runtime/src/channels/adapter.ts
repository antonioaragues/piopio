/**
 * What a channel (Telegram, and later Slack, Teams, Discord) has to do for an agent to be reached there
 * (docs/spec/63 §4.1). An adapter connects, reads, writes and formats, with the keys it's given each time, and keeps
 * nothing: who may write, what's owed, approvals and questions are the shared layer's (layer.ts). So the same adapter
 * runs on the Mac, on a server, in the agent's Durable Object, or in a plain Worker that only listens (63 §8.1).
 */
import type { ChannelId } from "../agents/definition.js";

/** A channel's keys, by name ("bot"). Never shown, logged or given to the model (CN12). */
export type ChannelSecrets = Readonly<Record<string, string>>;

/** What an adapter needs to write to someone: the layer keeps it and doesn't read it. */
export type Address = string;

/** A key works: whose app it is, where, and its public link. */
export type ChannelAccount = { account: string; place?: string; link?: string };

export type Inbound =
	| {
			kind: "message";
			/** The platform's own id for it: each is handled once. */
			eventId: string;
			/** Who wrote it, by the platform's id, never a name (CN7). */
			person: string;
			to: Address;
			/** Empty when it had none the agent can read (a photo, a voice note). */
			text: string;
			/** Their name there: information, never permission. */
			name?: string;
			/** Only the two of them read it. */
			private: boolean;
			/** They opened the chat with the agent rather than wrote: the pairing code of the link they came by, or "". */
			opened?: string;
	  }
	| { kind: "button"; eventId: string; person: string; to: Address; messageId: string; value: string };

export type ChannelMessage =
	/** Markdown, in the platform's own format. */
	| { kind: "text"; markdown: string }
	| { kind: "picture"; bytes: Uint8Array; mimeType: string; caption: string }
	/** A decision or a question. `text` goes out exactly as it is: formatting it could hide part of it (a link's address). */
	| { kind: "card"; text: string; buttons: readonly { label: string; value: string }[] };

/** Saves the event; it returns once it's safe, not once it's answered. Only then is it confirmed to the platform. */
export type OnInbound = (event: Inbound) => Promise<void>;

export type ListenOptions = {
	/** How far it had read, for platforms that are asked for what's new since. */
	cursor?: { load(): string | undefined; save(at: string): void };
	log?(line: string): void;
	/** Tests: shorter waits. */
	pollSeconds?: number;
	retryMs?: number;
};

export interface ChannelAdapter {
	readonly id: ChannelId;
	/** As people know it: "Telegram". */
	readonly name: string;
	/** What fits in one message, and how many buttons under it (0: none). */
	readonly limits: { text: number; buttons: number };
	/** The keys in what the owner pasted, if that's what it is. */
	secrets(text: string): ChannelSecrets | undefined;
	/** Whether the keys work. Throws, saying what to do, when they don't. */
	check(secrets: ChannelSecrets): Promise<ChannelAccount>;
	/** How the owner shows it's them, with this code: the link to open, and the words when there's no link. */
	pairing(account: ChannelAccount, code: string): { link?: string; byHand: string };
	/** Reads messages until `signal`: by polling, or a socket the adapter opens. */
	listen?(secrets: ChannelSecrets, on: OnInbound, signal: AbortSignal, options?: ListenOptions): Promise<void>;
	/** Reads a request the platform made to a public address; `events` is empty when it isn't really from there. */
	receive?(request: Request, secrets: ChannelSecrets): Promise<{ events: Inbound[]; response: Response }>;
	/** Sends one message that fits. Its id, when the platform gives one. */
	send(secrets: ChannelSecrets, to: Address, message: ChannelMessage): Promise<{ id?: string }>;
	/** Rewrites a message already sent. */
	update?(secrets: ChannelSecrets, to: Address, id: string, message: ChannelMessage): Promise<void>;
	/** "typing…", for a few seconds. */
	working?(secrets: ChannelSecrets, to: Address): Promise<void>;
	/** Where to write to a person who hasn't written since the layer started keeping addresses. */
	direct?(person: string): Address | undefined;
}

/**
 * The platform refused a message. `later`: it may take it if tried again (too many, a network failure), after
 * `retryAfterMs` when it says; otherwise trying again changes nothing (blocked by the person, a key that was revoked).
 */
export class ChannelError extends Error {
	constructor(
		message: string,
		readonly later: boolean,
		readonly retryAfterMs?: number,
	) {
		super(message);
	}
}

/** Text in parts of at most `max`: cut at a paragraph, then a line, then anywhere. */
export function splitMessage(text: string, max = 3800): string[] {
	const out: string[] = [];
	let rest = text.trim();
	while (rest.length > max) {
		let cut = rest.lastIndexOf("\n\n", max);
		if (cut < max / 2) cut = rest.lastIndexOf("\n", max);
		if (cut < max / 2) cut = max;
		out.push(rest.slice(0, cut).trimEnd());
		rest = rest.slice(cut).trimStart();
	}
	if (rest) out.push(rest);
	return out;
}
