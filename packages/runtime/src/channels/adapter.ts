/**
 * What a channel (Telegram, Slack, and later Teams, Discord) has to do for an agent to be reached there
 * (docs/spec/63 §4.1). An adapter connects, reads, writes and formats, with the keys it's given each time, and keeps
 * nothing: who may write, what's owed, approvals and questions are the shared layer's (layer.ts). So the same adapter
 * runs on the Mac, on a server, in the agent's Durable Object, or in a plain Worker that only listens (63 §8.1).
 */
import type { ChannelId } from "../agents/definition.js";

/** A channel's keys, by name ("bot"). Never shown, logged or given to the model (CN12). */
export type ChannelSecrets = Readonly<Record<string, string>>;

/** What an adapter needs to write to someone: the layer keeps it and doesn't read it. */
export type Address = string;

/** A key works: whose app it is, where (a workspace, and its id), and its public link. `id`: its own id there. `places`: it can see what channels are called. */
export type ChannelAccount = { account: string; place?: string; team?: string; link?: string; id?: string; places?: boolean };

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
			/** People from another organization read it too. */
			shared?: boolean;
			/** They opened the chat with the agent rather than wrote: the pairing code of the link they came by, or "". */
			opened?: string;
			/** When it was written (ms), where the platform says. */
			at?: number;
	  }
	/** What someone wrote so long ago that answering now would be odd: one note in the agent's chat (§5.2). */
	| { kind: "late"; eventId: string; person: string; to: Address; at: number; messages: { eventId: string; text: string; at: number }[] }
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
	/** It's listening: it works. */
	connected?(): void;
	/** Tests: shorter waits. */
	pollSeconds?: number;
	retryMs?: number;
};

export interface ChannelAdapter {
	readonly id: ChannelId;
	/** As people know it: "Telegram". */
	readonly name: string;
	/** What fits in one message, how many buttons under it (0: none), and in a button. */
	readonly limits: { text: number; buttons: number; label?: number };
	/** Only people the owner's workspace or organization let in can write: someone new may ask to talk (CN6). */
	readonly vouches?: boolean;
	/** The keys in what the owner pasted, if that's what it is. */
	secrets(text: string): ChannelSecrets | undefined;
	/** Whether the keys work. Throws, saying what to do, when they don't. */
	check(secrets: ChannelSecrets): Promise<ChannelAccount>;
	/** How the owner shows it's them, with this code: the link to open, and the words when there's no link. */
	pairing(account: ChannelAccount, code: string): { link?: string; byHand: string };
	/** Reads messages until `signal`: by polling, or a socket the adapter opens. Throws when its key stopped working (`broken`). */
	listen?(secrets: ChannelSecrets, on: OnInbound, signal: AbortSignal, options?: ListenOptions): Promise<void>;
	/** Reads a request the platform made to a public address; `events` is empty when it isn't really from there. */
	receive?(request: Request, secrets: ChannelSecrets): Promise<{ events: Inbound[]; response: Response }>;
	/** Sends one message that fits. Its id, when the platform gives one. */
	send(secrets: ChannelSecrets, to: Address, message: ChannelMessage): Promise<{ id?: string }>;
	/** Rewrites a message already sent. */
	update?(secrets: ChannelSecrets, to: Address, id: string, message: ChannelMessage): Promise<void>;
	/** "typing…", for a few seconds, or a mark on the message it's answering. */
	working?(secrets: ChannelSecrets, to: Address, eventId?: string): Promise<void>;
	/** Where to write to a person who hasn't written since the layer started keeping addresses. */
	direct?(person: string): Address | undefined;
	/** The place an address is in, without its thread: where to write to them first. */
	home?(to: Address): Address;
	/** Opens a private conversation with someone who hasn't written yet. */
	open?(secrets: ChannelSecrets, person: string): Promise<Address>;
	/** What a place others read is called, and whether people from outside do. */
	place?(secrets: ChannelSecrets, to: Address): Promise<{ name: string; private?: boolean; shared?: boolean } | undefined>;
	/** What they're called there: information, never permission (CN7). */
	who?(secrets: ChannelSecrets, person: string): Promise<{ name: string; handle?: string; title?: string } | undefined>;
}

/**
 * The platform refused a message. `later`: it may take it if tried again (too many, a network failure), after
 * `retryAfterMs` when it says; otherwise trying again changes nothing (blocked by the person). `broken`: nothing will
 * work until the owner connects it again (a key that was revoked, an app that was removed).
 */
export class ChannelError extends Error {
	constructor(
		message: string,
		readonly later: boolean,
		readonly retryAfterMs?: number,
		readonly broken = false,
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
