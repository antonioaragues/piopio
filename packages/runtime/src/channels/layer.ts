/**
 * An agent on its channels (docs/spec/63 §4): pairing, who may write, answering, approvals and questions, written once
 * for the Mac, a Piopio Server and Cloudflare. A platform's own part is its adapter (adapter.ts); where the keys live and
 * how a public address is set is the host's.
 *
 * What came in and what's owed live in the agent's own store, beside its conversations. A message is saved together with
 * the task that will answer it, in one commit, and only then confirmed to the platform (CN9). That task submits the
 * message, sleeps until its turn settles, and sends the answer, by the turn itself and never by its text; it holds no
 * process while it waits, and a restart leaves it where it was. A send that a stop cut in half is sent again: a
 * repeated part is better than a missing one.
 */
import type { Context } from "@earendil-works/chord/context";
import { defineDoc, defineTask, SubmissionSettled, type ConversationId, type Harness, type JsonObject } from "@earendil-works/pi-durable";
import type { ApprovalAsk, TimelineItem } from "@piopio/protocol";
import { approvalText } from "../agents/approval-text.js";
import { type AgentDefinition, type ChannelId, type Contact, isPlace, type Place, placeKey, placeOf } from "../agents/definition.js";
import type { Approval } from "../agents/safety.js";
import { USER_ENTRY } from "../timeline/input.js";
import { replacedVisuals, SHOW_VISUAL } from "../timeline/visuals.js";
import { type Address, type ChannelAccount, type ChannelAdapter, ChannelError, type ChannelSecrets, type Inbound, type ChannelMessage, splitMessage } from "./adapter.js";

/** The code of a pairing link: whoever writes with it, while it lasts, is the owner. Used once. */
export type Pairing = { code: string; until: number };

/** A decision as it would be shown: every word of it, and the hash of what it covers (57 PP7). */
export type ShownDecision = { text: string; verb: string; hash: string };
export type DecideResult = "taken" | "already" | "changed" | "expired";

/** What the place an agent runs in gives its channels. */
export interface ChannelsHost {
	readonly adapters: readonly ChannelAdapter[];
	/** A connected channel's keys; undefined when there are none, or they can't be read yet. */
	secrets(channel: ChannelId): Promise<ChannelSecrets | undefined>;
	/**
	 * Keeps a new channel's keys and its pairing, and gets ready to listen (a webhook). What goes in the definition for it.
	 * Throws, in words for the owner, when it can't.
	 */
	keep(channel: ChannelId, secrets: ChannelSecrets, account: ChannelAccount, pairing: Pairing): Promise<NonNullable<NonNullable<AgentDefinition["channels"]>[ChannelId]>>;
	/** The definition has the channel now, or no longer has it: start or stop listening. */
	connected?(channel: ChannelId): Promise<void>;
	/** Disconnected: its keys, and what's kept for it, go. */
	drop?(channel: ChannelId): Promise<void>;
	pairing(channel: ChannelId): Promise<Pairing | undefined>;
	/** The code was used. */
	paired(channel: ChannelId): Promise<void>;
	/** Saves a changed definition (validated, the agent reconfigured). */
	save(change: (def: AgentDefinition) => void, message: string): Promise<void>;
	/** A visual as a picture, where something can draw it. */
	picture?(visual: { title: string; html: string }): Promise<Uint8Array | undefined>;
	/** A picture the agent made. */
	file?(path: string): Promise<Uint8Array | undefined>;
	/** What an approval would do, whole; undefined when it can't be shown so. Without these, read from the approval itself. */
	decision?(approval: Approval): Promise<ShownDecision | undefined>;
	decide?(approval: Approval, allow: boolean, hash: string): Promise<DecideResult>;
	/** Before a turn: the model's key is at hand. */
	ready?(): Promise<void>;
	/** A person's message is in line for its turn. */
	queued?(contactId: string, submissionId: string, text: string): void;
	log?(line: string): void;
	/** Tests: shorter waits before trying a send again, and how long it's tried for. */
	retryMs?: number;
	giveUpMs?: number;
}

/** What the layer uses of the agent it belongs to. */
export interface ChannelsAgent {
	readonly harness: Harness;
	readonly context: Context;
	readonly place: "mac" | "server" | "cloud";
	tz(): string;
	definition(): AgentDefinition;
	conversation(contactId: string): Promise<{ id: ConversationId }>;
	/** Handles what doesn't start a turn (/pause, over budget…); true when it did. */
	intercept(contactId: string, text: string, from: ChannelId): Promise<boolean>;
	/** Asks the owner about something no call waits on (someone who wants to talk). The one still waiting under `key`, if there is. */
	request(asked: { key: string; tool: string; args: JsonObject; title: string; ask: ApprovalAsk }): Promise<Approval>;
	/** Something the owner has to put right: in their Inbox. */
	problem(title: string, body: string): Promise<void>;
	beforeTurn(contactId: string, conversationId: ConversationId, text: string): Promise<void>;
	/** A turn by its entries: its items and its answer. */
	turn(conversationId: string, first: number, last: number): Promise<{ items: TimelineItem[]; answer: string } | undefined>;
	/** How many things its shared memory holds: what it can use with everyone. Undefined when that memory can't say. */
	shared(): Promise<number | undefined>;
	/** A line in the owner's chat. `forModel`: the agent knows it too. */
	notice(text: string, forModel?: string): Promise<void>;
	approval(id: string): Promise<Approval | undefined>;
	decide(id: string, approve: boolean): Promise<Approval>;
}

/** A message with buttons: a decision, or a question of the agent's. */
type Card = {
	id: string;
	channel: ChannelId;
	to: Address;
	contactId: string;
	text: string;
	/** Its buttons, in order. */
	buttons: string[];
	/** A decision's: what it's about, the hash of what was shown, and where it was answered when that was here. */
	approvalId?: string;
	hash?: string;
	pressed?: boolean;
	messageId?: string;
	/** Answered, or no longer waiting: how, in words. Its buttons go. */
	closed?: string;
};

/** Someone the owner's workspace let in wants to talk with the agent, and the owner is asked (CN6). */
type Newcomer = {
	channel: ChannelId;
	person: string;
	name: string;
	to: Address;
	approvalId: string;
	/** What they wrote meanwhile, to answer when the owner says yes. */
	waiting: { eventId: string; text: string; to: Address }[];
	/** The owner said no: they get no answer. */
	refused?: boolean;
};

/** A channel someone mentioned the agent in, and the owner is asked whether it answers there (CN15). */
type NewPlace = {
	channel: ChannelId;
	place: Omit<Place, "since">;
	/** Unset: it was allowed before, and the owner took it back. */
	approvalId?: string;
	waiting: { eventId: string; text: string; to: Address; person: string }[];
	refused?: boolean;
};

/** Who wrote a message in a channel, kept with it. `contactId`: someone the agent talks with in private too. */
export type Asked = { by: string; contactId?: string; event: string };

const mended = (doc: ChannelState, channel: ChannelId): void => {
	if (doc.broken?.[channel]) doc.broken = Object.fromEntries(Object.entries(doc.broken).filter(([k]) => k !== channel));
};

/** A name someone gave themself, fit for a question and for the agent's instructions: one short line, no formatting. */
const plainName = (name: string | undefined) => (name ?? "").replace(/[^\p{L}\p{N}\p{M} .,'’()-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Someone";

/** The tool name an approval about someone new carries: no call waits on it. */
export const LET_IN = "let_in";
/** The same, about a channel. */
export const ANSWER_IN = "answer_in";

type ChannelState = {
	/** Events handled, newest last (`telegram:123`). */
	seen?: string[];
	/** Where each person was last written to (`telegram:4242` → the address). */
	addresses?: Record<string, Address>;
	/** The day a place that isn't private was last told to write directly. */
	told?: Record<string, string>;
	/** Turns whose answer already has a task sending it there: two messages answered together get one answer. */
	answering?: string[];
	cards?: Card[];
	newcomers?: Newcomer[];
	newPlaces?: NewPlace[];
	/** Channels that stopped working, since when and why, until they're connected again. */
	broken?: Partial<Record<ChannelId, { at: string; why: string }>>;
};

/** How a channel is, for Setup. */
export type ChannelStatus = { id: ChannelId; name: string; broken?: { at: string; why: string }; refused: { person: string; name: string }[]; places?: Place[]; refusedPlaces: { id: string; name: string }[] };

const ChannelDoc = defineDoc<ChannelState>({ kind: "piopio.channels", version: 1, scope: "session", initial: () => ({}), checkpointWhen: () => false });

/** What a task sends, and where. `asked`: written in a channel, by whom. `from`: asked in that channel, and answered in private. */
/** `note`: not a person's message but a note that wakes the conversation (a project's report, docs/spec/65 PA10), with its entry. */
type SendInput = { channel: ChannelId; to: Address; contactId: string } & ({ what: "answer"; text: string; event: string; asked?: Asked; from?: string; note?: { kind: string; data: object } } | { what: "text"; text: string } | { what: "card"; card: string } | { what: "close"; card: string });
type Range = { conversationId: string; first: number; answer: number };
type SendState = { phase: "start" } | { phase: "settled" } | ({ phase: "send"; sent: number; tries: number; since?: number } & Partial<Range>);
/** One message to send: made when its moment comes. */
type Part = () => Promise<ChannelMessage | { card: string } | undefined>;

const KEY = "settled";
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const CODE = /^[0-9a-f]{12}$/i;

const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
const keep = <T>(list: readonly T[] | undefined, item: T, max: number): T[] => [...(list ?? []), item].slice(-max);

/** An approval as words that hold all of it, or undefined when part of it would be missing. */
export async function shownApproval(approval: Approval): Promise<ShownDecision | undefined> {
	// A card with no fields only quotes the start of its text (59 WC1).
	if (approval.ask && !approval.ask.fields) return undefined;
	const t = approvalText(approval);
	const text = [t.title, t.content.body, t.content.where].filter(Boolean).join("\n\n");
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([approval.id, approval.tool, approval.editedArgs ?? approval.args, text])));
	return { text, verb: t.verb, hash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

export class AgentChannels {
	readonly task;
	/** Events are handled one at a time, in the order they came. */
	private line: Promise<unknown> = Promise.resolve();
	/** The last message saved, until it's in line for its turn: the next one waits for it, so they're answered in order. */
	private readonly entering = new Map<string, () => void>();
	private entered: Promise<void> = Promise.resolve();
	/** What people who write in channels are called, by their id. */
	private readonly names = new Map<string, string>();

	constructor(
		private readonly agent: ChannelsAgent,
		private readonly host: ChannelsHost | undefined,
	) {
		const self = this;
		this.task = defineTask<SendInput, SendState, null>({
			name: "piopio.channel-send",
			version: 1,
			initial: () => ({ phase: "start" }),
			phases: {
				start: async (task, runtime, context) => {
					const input = task.input;
					if (input.what !== "answer") return runtime.commit(() => ({ status: "running", checkpoint: { phase: "send", sent: 0, tries: 0 } }), context);
					const conversation = await runtime.conversation(runtime.conversationId, context);
					// Taken back while it waited its turn: nothing is answered there any more.
					const place = isPlace(input.contactId) ? placeOf(self.def, input.contactId) : undefined;
					if (!conversation || (isPlace(input.contactId) && !place)) {
						self.entering.get(input.event)?.();
						return runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
					}
					await self.host?.ready?.().catch(() => undefined);
					// A note isn't someone writing: it answers no question that waits for them, and recalls nothing of theirs.
					if (!input.note) await self.agent.beforeTurn(input.contactId, runtime.conversationId, input.text).catch(() => undefined);
					// The chat in Piopio says which channel it came by. `reply`: where it came from, for an answer owed later (65 PA11).
					const name = self.adapter(input.channel)?.name ?? input.channel;
					const entry = input.note ?? { kind: USER_ENTRY, data: { text: input.text, via: input.asked?.by ?? (input.from ? `${name}, in ${input.from}` : name), ...(input.asked ? { asked: input.asked } : {}), ...(input.from ? {} : { reply: { channel: input.channel, to: input.to } }) } };
					const content = input.note ? input.text : place ? `${input.asked?.by ?? "Someone"} wrote in ${place.name}:\n${input.text}` : input.from ? `(Asked in ${input.from} on ${name}, where others read. You answer here, in private.)\n${input.text}` : input.text;
					let submission: unknown;
					// The admission and the sleep are one commit, as in settled.ts.
					await runtime.commit(async (tx) => {
						submission = await conversation.admit(tx, { type: "input", content, entry, whenBusy: "followUp", notify: { taskId: runtime.taskId, key: KEY } } as never);
						return { status: "sleeping", signals: [SubmissionSettled.key(KEY)], checkpoint: { phase: "settled" } };
					}, context);
					self.host?.queued?.(input.contactId, String(submission), input.text);
					self.entering.get(input.event)?.();
				},
				settled: async (task, runtime, context) => {
					const state = await runtime.readSignal(SubmissionSettled, KEY, context);
					const record = state?.kind === "value" ? state.value : undefined;
					// Stopped, or the model failed: the chat in Piopio says so, and there's nothing to send.
					if (record?.status !== "done" || record.type !== "input") return runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
					const range: Range = { conversationId: String(runtime.conversationId), first: Number(record.entry), answer: Number(record.answer) };
					const key = `${range.answer}@${task.input.channel}:${task.input.to}`;
					await runtime.commit(async (tx) => {
						const doc = await tx.doc(ChannelDoc);
						if (doc.answering?.includes(key)) return { status: "terminal", outcome: { status: "completed", result: null } };
						doc.answering = keep(doc.answering, key, 200);
						return { status: "running", checkpoint: { phase: "send", sent: 0, tries: 0, ...range } };
					}, context);
				},
				send: async (task, runtime, context) => {
					const input = task.input;
					const at = task.state.checkpoint;
					const done = () => runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
					const adapter = self.adapter(input.channel);
					// Disconnected since: there's nowhere to send it.
					if (!adapter || !self.def.channels?.[input.channel] || (isPlace(input.contactId) && !placeOf(self.def, input.contactId))) return done();
					const now = runtime.now();
					const secrets = await self.host!.secrets(input.channel).catch(() => undefined);
					if (!secrets) {
						// Its key can't be read yet (the app that keeps it isn't open): it waits, a day at most.
						if (at.since !== undefined && now - at.since > DAY) return done();
						return runtime.sleepUntil(now + Math.min(30_000, (self.host!.retryMs ?? 1000) * 2 ** Math.min(at.tries, 5)), { ...at, tries: at.tries + 1, since: at.since ?? now }, context);
					}
					try {
						const parts = await self.parts(input, at);
						if (at.sent >= parts.length) return done();
						await self.deliver(adapter, secrets, input, parts[at.sent]!);
						if (at.sent + 1 >= parts.length) return done();
						const { since: _since, ...rest } = at;
						return await runtime.commit(() => ({ status: "running", checkpoint: { ...rest, sent: at.sent + 1, tries: 0 } }), context);
					} catch (error) {
						const why = (error as Error).message;
						const since = at.since ?? now;
						const refused = error instanceof ChannelError ? error : new ChannelError(why, true);
						const wait = refused.retryAfterMs ?? Math.min(5 * 60_000, (self.host!.retryMs ?? 5000) * 2 ** at.tries);
						if (refused.later && now + wait - since <= (self.host!.giveUpMs ?? HOUR)) {
							return runtime.sleepUntil(now + wait, { ...at, tries: at.tries + 1, since }, context);
						}
						self.host!.log?.(`${adapter.name}: couldn't send: ${why}`);
						if (refused.broken) await self.stopped(input.channel, why).catch(() => undefined);
						if (input.what !== "close") await self.agent.notice(self.lost(adapter, input, why)).catch(() => undefined);
						return done();
					}
				},
			},
			abort: async (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
		});
	}

	// ── In ──

	/** An event from a platform. Returns once it's saved: only then may it be confirmed (§4.2). */
	receive(channel: ChannelId, event: Inbound): Promise<void> {
		const handled = this.line.then(() => this.handle(channel, event));
		this.line = handled.catch(() => undefined);
		return handled;
	}

	private async handle(channel: ChannelId, event: Inbound): Promise<void> {
		const adapter = this.adapter(channel);
		if (!adapter || !this.def.channels?.[channel]) return;
		const id = `${channel}:${event.eventId}`;
		if ((await this.state()).seen?.includes(id)) return;
		if (event.kind === "button") return this.press(adapter, event, id);
		const contact = this.def.contacts.find((c) => c.channels?.[channel] === event.person);
		if (event.kind === "late") return this.late(adapter, event, id, contact);
		if (!event.private) return this.mentioned(adapter, event, id, contact);
		if (!contact) return this.stranger(adapter, event, id);
		// The link opened again.
		if (event.opened !== undefined) return this.saw(id);
		if (!event.text) {
			await this.saw(id);
			return this.tell(adapter, event.to, "I can only read text here for now.");
		}
		const pasted = await this.pasted(contact.id, event.text);
		if (pasted) {
			await this.agent.notice(pasted);
			return this.saw(id);
		}
		const refused = await this.command(contact.id, event.text, channel);
		if (refused) {
			await this.saw(id);
			return this.tell(adapter, event.to, refused);
		}
		if (await this.agent.intercept(contact.id, event.text, channel)) return this.saw(id);
		await this.turn(adapter, contact, event.to, event.text, id, (doc) => {
			doc.addresses = { ...doc.addresses, [`${channel}:${event.person}`]: adapter.home?.(event.to) ?? event.to };
		});
	}

	/** Written more than a day ago: one note in the owner's chat instead of late answers (§5.2). */
	private async late(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "late" }>, id: string, contact: Contact | undefined): Promise<void> {
		const seen = new Set((await this.state()).seen ?? []);
		const messages = event.messages.filter((m) => m.text && !seen.has(`${adapter.id}:${m.eventId}`));
		const last = messages.at(-1);
		if (!last) return this.saw(id);
		if (!contact) return this.stranger(adapter, { kind: "message", eventId: event.eventId, person: event.person, to: event.to, text: last.text, private: true, at: last.at }, id);
		const quoted = messages.slice(-10).map((m) => `“${m.text.length > 300 ? `${m.text.slice(0, 299)}…` : m.text}”`).join("\n");
		const who = contact.role === "owner" ? "You" : contact.name;
		const text = `${who} wrote ${messages.length === 1 ? "a message" : `${messages.length} messages`} on ${adapter.name} more than a day ago, while I wasn't listening. I haven't answered:\n${quoted}`;
		// The agent knows what its owner wrote. Another person's words stay out of the owner's conversation.
		await this.agent.notice(text, contact.role === "owner" ? `(${text})` : undefined);
		await this.saw(id);
	}

	/** Saves the event with the task that will answer it, then shows it's working. */
	private async turn(adapter: ChannelAdapter, contact: Contact, to: Address, text: string, id: string, change: (doc: ChannelState) => void = () => {}, more: { asked?: Asked; from?: string; note?: { kind: string; data: object } } = {}): Promise<void> {
		// The message before this one is in line for its turn first. A stop loses this wait, not the message.
		await this.entered;
		const conversation = await this.agent.conversation(contact.id);
		let entered!: () => void;
		this.entered = new Promise((resolve) => {
			const timer = setTimeout(() => entered(), 30_000);
			(timer as { unref?: () => void }).unref?.();
			entered = () => (clearTimeout(timer), this.entering.delete(id), resolve());
		});
		this.entering.set(id, entered);
		try {
			await this.agent.harness.commit(async (tx) => {
				const doc = await tx.doc(ChannelDoc);
				doc.seen = keep(doc.seen, id, 500);
				change(doc);
				await tx.createTask(this.task, { what: "answer", channel: adapter.id, to, contactId: contact.id, text, event: id, ...more }, { ownership: { kind: "conversation" }, conversationId: conversation.id, background: true });
			}, this.agent.context);
		} catch (error) {
			entered();
			throw error;
		}
		void this.host!.secrets(adapter.id).then((secrets) => (secrets ? adapter.working?.(secrets, to, id.slice(adapter.id.length + 1)) : undefined)).catch(() => undefined);
	}

	// ── In a channel (CN15) ──

	/** Mentioned where others read: it answers in the channels the owner allowed, and asks about the others. */
	private async mentioned(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "message" }>, id: string, contact: Contact | undefined): Promise<void> {
		const def = this.def;
		const allowed = def.channels?.slack?.places;
		// Its app can't see which channel it is, or nobody has shown yet that the agent is theirs.
		if (adapter.id !== "slack" || !adapter.place || !allowed || !def.contacts.some((c) => c.role === "owner" && c.channels?.slack)) return event.shared ? this.saw(id) : this.elsewhere(adapter, event, id);
		const where = adapter.home?.(event.to) ?? event.to;
		if (event.shared) return this.shared(adapter, event.to, where, id);
		const place = placeOf(def, placeKey(adapter.id, where));
		if (!place) return this.newPlace(adapter, event, id, where, contact);
		if (!event.text) {
			await this.saw(id);
			return this.tell(adapter, event.to, "What do you need? Write it in the message that mentions me: I don't see the others.");
		}
		// A key never reaches the model, and here everyone has read it.
		if (adapter.secrets(event.text)) {
			await this.saw(id);
			return this.tell(adapter, event.to, "That looks like a key, and everyone here can read it. Turn it off where it came from: I haven't kept it.");
		}
		if (await this.agent.intercept(place.id, event.text, adapter.id)) return this.saw(id);
		await this.turn(adapter, place, event.to, event.text, id, undefined, { asked: await this.askedBy(adapter, event.person, id) });
	}

	private async askedBy(adapter: ChannelAdapter, person: string, event: string): Promise<Asked> {
		const contact = this.def.contacts.find((c) => c.channels?.[adapter.id] === person);
		if (contact && contact.name !== "owner") return { by: contact.name, contactId: contact.id, event };
		let name = this.names.get(person);
		if (!name) {
			const secrets = await this.host!.secrets(adapter.id);
			const who = secrets && (await adapter.who?.(secrets, person).catch(() => undefined));
			if (who) this.names.set(person, (name = plainName(who.name)));
		}
		return { by: name ?? "Someone", ...(contact ? { contactId: contact.id } : {}), event };
	}

	/** People from another company read it: no answer, and the owner is told once. */
	private async shared(adapter: ChannelAdapter, to: Address, where: string, id: string, name?: string): Promise<void> {
		const key = `shared:${adapter.id}:${where}`;
		const told = (await this.state()).told?.[key];
		await this.change((doc) => {
			doc.seen = keep(doc.seen, id, 500);
			doc.told = { ...doc.told, [key]: new Date().toISOString().slice(0, 10) };
		});
		if (told) return;
		const known = name ?? (await this.lookUp(adapter, to).catch(() => undefined))?.name ?? "a channel";
		await this.agent.notice(`Someone mentioned me in ${known} on ${adapter.name}, which is shared with another company. I don't answer in those.`);
	}

	/** What a channel is called, and who reads it. Throws when it may be known later. */
	private async lookUp(adapter: ChannelAdapter, to: Address): Promise<{ name: string; private?: boolean; shared?: boolean }> {
		const secrets = await this.host!.secrets(adapter.id);
		try {
			const found = secrets && (await adapter.place?.(secrets, to));
			const name = found?.name.replace(/[^\p{L}\p{N}\p{M}_.-]+/gu, "").slice(0, 80);
			return { ...found, name: name ? `#${name}` : "a group conversation" };
		} catch (error) {
			if (error instanceof ChannelError && error.later) throw error;
			return { name: "a group conversation", private: true };
		}
	}

	/** The first mention in a channel asks the owner; until they say yes it doesn't answer there. */
	private async newPlace(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "message" }>, id: string, where: string, contact: Contact | undefined): Promise<void> {
		const mine = (p: NewPlace) => p.channel === adapter.id && p.place.id === where;
		const known = (await this.state()).newPlaces?.find(mine);
		const mode = this.def.policies?.unknownSenders ?? "ask_owner";
		if (known?.refused || (mode !== "ask_owner" && contact?.role !== "owner")) return this.saw(id);
		const wrote = { eventId: id, text: event.text, to: event.to, person: event.person };
		const asked = known?.approvalId ? await this.agent.approval(known.approvalId) : undefined;
		if (known && asked?.status === "pending") {
			return this.change((doc) => {
				doc.seen = keep(doc.seen, id, 500);
				const p = doc.newPlaces?.find(mine);
				if (p && event.text) p.waiting = keep(p.waiting, wrote, 20);
			});
		}
		const found = await this.lookUp(adapter, event.to);
		if (found.shared) return this.shared(adapter, event.to, where, id, found.name);
		const { by } = await this.askedBy(adapter, event.person, id);
		const name = this.def.name;
		const workspace = this.def.channels?.slack?.place;
		const things = await this.agent.shared().catch(() => undefined);
		const reads = `Everyone in ${found.name}${found.private && found.name.startsWith("#") ? ", a private channel" : ""}, guests included. What they ask counts in ${name}'s budget.`;
		const hears = `What's in ${name}'s shared memory${things === undefined ? "" : things === 0 ? ", empty now" : `, ${things} thing${things === 1 ? "" : "s"} now`}, and what it remembers from there.`;
		const cant = "Your apps, your files or your other agents, even if you ask it there.";
		const text = event.text || "(Only the mention)";
		const place = { id: where, name: found.name, ...(found.private ? { private: true } : {}) };
		const approval = await this.agent.request({
			key: `${ANSWER_IN}:${adapter.id}:${where}`,
			tool: ANSWER_IN,
			args: { channel: adapter.id, place: where, name: found.name },
			title: `Answer in ${found.name}?`,
			ask: {
				question: `Answer in **${found.name}**?`,
				done: `**${name}** answers in **${found.name}** when someone mentions it`,
				notDone: `**${name}** won't answer in **${found.name}**`,
				verb: found.name.startsWith("#") && found.name.length <= 24 ? `Allow in ${found.name}` : "Allow There",
				text: text.length > 600 ? `${text.slice(0, 599)}…` : text,
				rows: [{ label: "Who reads it", value: reads }, { label: "Can hear", value: hears }, { label: "Can't use", value: cant }],
				context: `Asked by ${contact?.role === "owner" ? "you" : by}${workspace ? `, in ${workspace}` : ""}`,
				fields: [
					{ id: "wrote", label: "Wrote", kind: "text", value: { text } },
					{ id: "reads", label: "Who reads it", kind: "line", value: { text: reads } },
					{ id: "hears", label: "Can hear", kind: "line", value: { text: hears } },
					{ id: "cant", label: "Can't use", kind: "line", value: { text: cant } },
				],
				locked: "It's what they wrote.",
			},
		});
		await this.change((doc) => {
			doc.seen = keep(doc.seen, id, 500);
			doc.newPlaces = keep((doc.newPlaces ?? []).filter((p) => !mine(p)), { channel: adapter.id, place, approvalId: approval.id, waiting: [...(known?.waiting ?? []), ...(event.text ? [wrote] : [])].slice(-20) }, 200);
		});
	}

	/** The owner answered about a channel: what was asked there meanwhile gets its answer, or it stays quiet. */
	private async settledIn({ channel, place }: NewPlace, yes: boolean): Promise<void> {
		const mine = (p: NewPlace) => p.channel === channel && p.place.id === place.id;
		if (!yes) {
			return this.change((doc) => {
				const p = doc.newPlaces?.find(mine);
				if (p) (p.refused = true), (p.waiting = []);
			});
		}
		const adapter = this.adapter(channel);
		// Disconnected, or connected to another workspace, since.
		if (!adapter || !this.def.channels?.slack?.places) return;
		if (!this.def.channels.slack.places.some((p) => p.id === place.id)) {
			await this.host!.save((def) => {
				const places = def.channels?.slack?.places;
				if (places && !places.some((p) => p.id === place.id)) places.push({ ...place, since: new Date().toISOString() });
			}, `Answer in ${place.name}`);
		}
		const there = placeOf(this.def, placeKey(channel, place.id));
		if (!there) return;
		for (let next = (await this.state()).newPlaces?.find(mine)?.waiting[0]; next; next = (await this.state()).newPlaces?.find(mine)?.waiting[0]) {
			const { eventId, text, to, person } = next;
			const taken = (doc: ChannelState) => {
				const p = doc.newPlaces?.find(mine);
				if (p) p.waiting = p.waiting.filter((w) => w.eventId !== eventId);
			};
			if (adapter.secrets(text) || (await this.agent.intercept(there.id, text, channel))) await this.change(taken);
			else await this.turn(adapter, there, to, text, eventId, taken, { asked: await this.askedBy(adapter, person, eventId) });
		}
		await this.change((doc) => void (doc.newPlaces = (doc.newPlaces ?? []).filter((p) => !mine(p))));
	}

	/** From Setup: it stops answering in a channel, or answers in one the owner had said no to. */
	async answerIn(channel: ChannelId, id: string, on: boolean): Promise<void> {
		return this.queue(async () => {
			const mine = (p: NewPlace) => p.channel === channel && p.place.id === id;
			if (on) {
				const known = (await this.state()).newPlaces?.find((p) => mine(p) && p.refused);
				if (known) await this.settledIn(known, true);
				return;
			}
			const place = this.def.channels?.slack?.places?.find((p) => p.id === id);
			if (!place) return;
			await this.change((doc) => {
				const { since: _since, ...rest } = place;
				doc.newPlaces = keep((doc.newPlaces ?? []).filter((p) => !mine(p)), { channel, place: rest, waiting: [], refused: true }, 200);
			});
			await this.host!.save((def) => {
				const slack = def.channels?.slack;
				if (slack?.places) slack.places = slack.places.filter((p) => p.id !== id);
			}, `Stop answering in ${place.name}`);
		});
	}

	/**
	 * What someone asked in a channel, answered in their own conversation and with their own rights there. Only their
	 * words go, as the platform brought them. False when they don't talk with the agent in private.
	 */
	async inPrivate(placeId: string, { text, asked }: { text: string; asked: Asked }): Promise<boolean> {
		const place = placeOf(this.def, placeId);
		const contact = asked.contactId ? this.def.contacts.find((c) => c.id === asked.contactId) : undefined;
		const where = place && contact && (await this.reach(contact.id, place.channel));
		if (!where) return false;
		const id = `${asked.event}-private`;
		await this.queue(async () => {
			// The call may run again after a stop.
			if ((await this.state()).seen?.includes(id)) return;
			await this.turn(where.adapter, contact, where.to, text, id, undefined, { from: place.name });
		});
		return true;
	}

	/**
	 * A note that wakes the conversation with `contactId` and whose answer goes to `reply`, the place a request came from
	 * (a project's report, docs/spec/65 PA10, PA11): an answer owed like a message's, kept on disk and sent once. False
	 * when that channel or that person or place isn't there any more.
	 */
	async report(contactId: string, reply: { channel: ChannelId; to: Address }, text: string, note: { kind: string; data: object }, id: string): Promise<boolean> {
		const adapter = this.adapter(reply.channel);
		const contact = this.contact(contactId);
		if (!adapter || !this.def.channels?.[reply.channel] || !contact) return false;
		const event = `report:${id}`;
		if ((await this.state()).seen?.includes(event)) return true;
		await this.turn(adapter, contact, reply.to, text, event, undefined, { note });
		return true;
	}

	/** Somewhere others read, and it can't answer: one fixed line a day (CN5). */
	private async elsewhere(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "message" }>, id: string): Promise<void> {
		const place = `${adapter.id}:${adapter.home?.(event.to) ?? event.to}`;
		const today = new Date().toISOString().slice(0, 10);
		const told = (await this.state()).told?.[place] === today;
		await this.change((doc) => {
			doc.seen = keep(doc.seen, id, 500);
			doc.told = { ...doc.told, [place]: today };
		});
		if (!told) await this.tell(adapter, event.to, "Write to me directly: I only answer in private.");
	}

	/** Someone the agent doesn't know: the owner, with the link's code, or a stranger (06 `unknownSenders`). */
	private async stranger(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "message" }>, id: string): Promise<void> {
		const channel = adapter.id;
		const def = this.def;
		const pairing = await this.host!.pairing(channel);
		const waiting = pairing && Date.now() < pairing.until ? pairing : undefined;
		// A chat that was already open doesn't pass the link's code on: the owner sends it by itself.
		const typed = event.text.replaceAll(" ", "");
		const code = event.opened || (CODE.test(typed) ? typed : undefined);
		if (code && waiting && code.toLowerCase() === waiting.code) {
			await this.host!.save((d) => {
				const owner = d.contacts.find((c) => c.role === "owner");
				if (!owner) return;
				owner.channels = { ...owner.channels, [channel]: event.person };
				// Another channel they already chose stays theirs (CN8).
				if (!owner.preferred || owner.preferred === "inapp") owner.preferred = channel;
			}, `Pair the owner's ${adapter.name}`);
			await this.host!.paired(channel);
			await this.change((doc) => {
				doc.seen = keep(doc.seen, id, 500);
				doc.addresses = { ...doc.addresses, [`${channel}:${event.person}`]: adapter.home?.(event.to) ?? event.to };
			});
			await this.tell(adapter, event.to, this.hello());
			await this.agent.notice(this.paired(adapter));
			return;
		}
		if (adapter.vouches && !this.def.contacts.some((c) => c.role === "owner" && c.channels?.[channel])) {
			// Connected by hand, and nobody has shown yet that it's theirs.
			await this.saw(id);
			return this.tell(adapter, event.to, `I'm ${def.name}. If I'm yours, send me the code Piopio shows, so I know it's you.`);
		}
		if (adapter.vouches && (def.policies?.unknownSenders ?? "ask_owner") === "ask_owner") return this.newcomer(adapter, event, id);
		await this.saw(id);
		const mode = def.policies?.unknownSenders ?? "ignore";
		if (mode === "reply_canned" || event.opened !== undefined) {
			await this.tell(adapter, event.to, `I'm ${def.name}, a personal agent. I only talk with the people my owner adds.${waiting && event.opened !== undefined ? " If you're my owner, send me the code from your pairing link (the part after start=)." : ""}`);
		}
		if (mode === "ask_owner") {
			await this.agent.notice(`${event.name ?? "Someone"} wrote to me on ${adapter.name} (chat ${event.person}): “${event.text.slice(0, 200)}”. Add them as a contact with that chat id if I should talk with them.`);
		}
	}

	/** Someone the owner's workspace let in: told once that the owner is asked, then nothing until they answer (CN6). */
	private async newcomer(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "message" }>, id: string): Promise<void> {
		const mine = (n: Newcomer) => n.channel === adapter.id && n.person === event.person;
		const known = (await this.state()).newcomers?.find(mine);
		const asked = known && !known.refused ? await this.agent.approval(known.approvalId) : undefined;
		if (known?.refused) return this.saw(id);
		const wrote = { eventId: id, text: event.text, to: event.to };
		if (known && asked?.status === "pending") {
			return this.change((doc) => {
				doc.seen = keep(doc.seen, id, 500);
				const n = doc.newcomers?.find(mine);
				if (n && event.text) n.waiting = keep(n.waiting, wrote, 20);
			});
		}
		const secrets = await this.host!.secrets(adapter.id);
		const who = secrets && (await adapter.who?.(secrets, event.person).catch(() => undefined));
		const name = plainName(who?.name ?? known?.name ?? event.name);
		const owner = this.def.contacts.find((c) => c.role === "owner")!;
		const place = this.def.channels?.slack?.place;
		const where = `${who?.handle && who.handle !== name ? `@${who.handle} wrote` : "Wrote"} to it on ${adapter.name}${place ? `, from ${place}` : ""}${who?.title ? ` · ${who.title}` : ""}`;
		const gets = "A conversation of their own that you can read, without your apps, your files or your other agents. It counts in its budget.";
		const things = await this.agent.shared().catch(() => undefined);
		const hears = `What's in ${this.def.name}'s shared memory${things === undefined ? "" : things === 0 ? ", empty now" : `, ${things} thing${things === 1 ? "" : "s"} now`}.`;
		const text = event.text || "(Something that isn't text)";
		const approval = await this.agent.request({
			key: `${LET_IN}:${adapter.id}:${event.person}`,
			tool: LET_IN,
			args: { channel: adapter.id, person: event.person, name },
			title: `Let ${name} talk to ${this.def.name}?`,
			ask: {
				question: `Let **${name}** talk to **${this.def.name}**?`,
				done: `**${name}** can talk to **${this.def.name}** on ${adapter.name}`,
				notDone: `**${this.def.name}** won't talk to **${name}**`,
				verb: `Let ${name.split(/\s+/)[0]} In`,
				text: text.length > 600 ? `${text.slice(0, 599)}…` : text,
				rows: [{ label: "They get", value: gets }, { label: "Can hear", value: hears }],
				context: where,
				fields: [
					{ id: "wrote", label: "Wrote", kind: "text", value: { text } },
					{ id: "gets", label: "They get", kind: "line", value: { text: gets } },
					{ id: "hears", label: "Can hear", kind: "line", value: { text: hears } },
				],
				locked: "It's what they wrote.",
			},
		});
		await this.change((doc) => {
			doc.seen = keep(doc.seen, id, 500);
			doc.newcomers = keep((doc.newcomers ?? []).filter((n) => !mine(n)), { channel: adapter.id, person: event.person, name, to: event.to, approvalId: approval.id, waiting: [...(known?.waiting ?? []), ...(event.text ? [wrote] : [])].slice(-20) }, 200);
		});
		const theirs = owner.name === "owner" ? "my owner" : owner.name;
		await this.tell(adapter, event.to, `Hi ${name.split(/\s+/)[0]}! I'm ${this.def.name}, ${owner.name === "owner" ? "somebody's" : `${owner.name}'s`} agent. I've asked ${theirs} whether we can talk, and I'll answer as soon as I know.`);
	}

	/** The owner answered about someone new: in, with what they wrote waiting its turn, or not. Again after a stop, from where it was. */
	private async welcomed(newcomer: Newcomer, yes: boolean): Promise<void> {
		const { channel, person, name } = newcomer;
		const mine = (n: Newcomer) => n.channel === channel && n.person === person;
		if (!yes) {
			return this.change((doc) => {
				const n = doc.newcomers?.find(mine);
				if (n) (n.refused = true), (n.waiting = []);
			});
		}
		const adapter = this.adapter(channel);
		if (!adapter) return;
		if (!this.def.contacts.some((c) => c.channels?.[channel] === person)) {
			await this.host!.save((def) => {
				if (def.contacts.some((c) => c.channels?.[channel] === person)) return;
				const base = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "person";
				let id = base;
				for (let n = 2; def.contacts.some((c) => c.id === id); n++) id = `${base}_${n}`;
				def.contacts.push({ id, name, role: "contact", channels: { [channel]: person }, preferred: channel });
			}, `Let ${name} talk on ${adapter.name}`);
			const contact = this.def.contacts.find((c) => c.channels?.[channel] === person);
			const owner = this.def.contacts.find((c) => c.role === "owner");
			const who = owner && owner.name !== "owner" ? owner.name : "My owner";
			if (contact) {
				await this.enqueue({ what: "text", text: `${who} says yes. ${who} can read what we write here.`, contactId: contact.id, channel, to: newcomer.to }, (doc) => {
					doc.addresses = { ...doc.addresses, [`${channel}:${person}`]: adapter.home?.(newcomer.to) ?? newcomer.to };
				});
			}
		}
		const contact = this.def.contacts.find((c) => c.channels?.[channel] === person);
		if (!contact) return;
		for (let next = (await this.state()).newcomers?.find(mine)?.waiting[0]; next; next = (await this.state()).newcomers?.find(mine)?.waiting[0]) {
			const { eventId, text, to } = next;
			const taken = (doc: ChannelState) => {
				const n = doc.newcomers?.find(mine);
				if (n) n.waiting = n.waiting.filter((w) => w.eventId !== eventId);
			};
			if (await this.agent.intercept(contact.id, text, channel)) await this.change(taken);
			else await this.turn(adapter, contact, to, text, eventId, taken);
		}
		await this.change((doc) => void (doc.newcomers = (doc.newcomers ?? []).filter((n) => !mine(n))));
	}

	/** Someone the owner had said no to: they can talk after all. */
	async letIn(channel: ChannelId, person: string): Promise<void> {
		const newcomer = (await this.state()).newcomers?.find((n) => n.channel === channel && n.person === person && n.refused);
		if (newcomer) await this.queue(() => this.welcomed(newcomer, true));
	}

	/** In line with the events: what they change isn't changed twice at once. */
	private queue<T>(work: () => Promise<T>): Promise<T> {
		const done = this.line.then(work);
		this.line = done.catch(() => undefined);
		return done;
	}

	// ── Connecting ──

	private hello(): string {
		const name = this.def.contacts.find((c) => c.role === "owner")?.name;
		return `Hi${name && name !== "owner" ? ` ${name}` : ""}! I'm ${this.def.name}${this.agent.place === "cloud" ? ", running in the cloud" : ""}. Write to me here whenever you like; I'll also send you what I do on my own.`;
	}

	private paired(adapter: ChannelAdapter): string {
		const first = this.def.contacts.find((c) => c.role === "owner")?.preferred === adapter.id;
		return `${adapter.name} is paired: you can write to me there${first ? ", and what I send on my own goes there" : ""}.`;
	}

	/** What a person wrote, if it's a channel's key from the owner: it connects instead of reaching the model or the transcript (CN12). What to say. */
	async pasted(contactId: string, text: string): Promise<string | undefined> {
		if (this.contact(contactId)?.role !== "owner") return undefined;
		for (const adapter of this.host?.adapters ?? []) {
			const secrets = adapter.secrets(text);
			if (secrets) return this.connect(adapter.id, secrets);
		}
		return undefined;
	}

	/** Connects a channel with its keys: what to tell the owner. `moved`: it was connected where the agent was before. */
	async connect(channel: ChannelId, secrets: ChannelSecrets, moved = false): Promise<string> {
		const adapter = this.adapter(channel);
		if (!adapter) return "That channel isn't available here.";
		let attached: { account: ChannelAccount; pairing: Pairing };
		try {
			attached = await this.attach(channel, secrets, { moved });
		} catch (error) {
			return (error as Error).message;
		}
		const { link, byHand } = adapter.pairing(attached.account, attached.pairing.code);
		const cloud = this.agent.place === "cloud";
		return link
			? `Connected to ${attached.account.account}${cloud ? ", from the cloud" : ""}. Open ${link} on your phone and tap Start: from then on I'll answer you there${cloud ? ", even with your Mac off" : " too"}. If the chat opens without pairing, send me ${attached.pairing.code} there. The link works for an hour.`
			: `Connected${cloud ? ", from the cloud" : ""}. ${byHand}`;
	}

	/**
	 * Connects a channel with its keys. Throws, in words for the owner, when they don't work. `owner`: who they are there,
	 * when signing in said so (CN6): paired at once, and the agent writes first. Otherwise the code pairs them.
	 */
	async attach(channel: ChannelId, secrets: ChannelSecrets, options: { moved?: boolean; owner?: string } = {}): Promise<{ account: ChannelAccount; pairing: Pairing }> {
		const adapter = this.adapter(channel);
		if (!adapter) throw new Error("That channel isn't available here.");
		const { moved, owner: person } = options;
		const pairing: Pairing = { code: randomHex(6), until: Date.now() + HOUR };
		const account = await adapter.check(secrets);
		const broken = (await this.state()).broken?.[channel];
		const entry = await this.host!.keep(channel, secrets, account, pairing);
		// Another bot numbers its events its own way.
		await this.change((doc) => {
			doc.seen = (doc.seen ?? []).filter((s) => !s.startsWith(`${channel}:`));
			// Another app has its own conversations with each person.
			if (adapter.open) doc.addresses = Object.fromEntries(Object.entries(doc.addresses ?? {}).filter(([k]) => !k.startsWith(`${channel}:`)));
			mended(doc, channel);
		});
		const before = this.def.channels?.[channel];
		// Its app updated, for the same person in the same workspace: what they had chosen stays.
		const same = Boolean(person && channel === "slack" && this.def.channels?.slack?.team === account.team && this.def.contacts.some((c) => c.role === "owner" && c.channels?.slack === person));
		const greeted = same && !broken;
		const approve = (moved || same) && before?.approve;
		const places = channel === "slack" && account.places ? { places: this.def.channels?.slack?.team === account.team ? (this.def.channels?.slack?.places ?? []) : [] } : {};
		await this.host!.save((def) => {
			def.channels = { ...def.channels, [channel]: { ...entry, ...places, ...(approve ? { approve } : {}) } };
			const owner = def.contacts.find((c) => c.role === "owner");
			if (!owner || moved) return;
			if (person) {
				owner.channels = { ...owner.channels, [channel]: person };
				if (!owner.preferred || owner.preferred === "inapp") owner.preferred = channel;
			} else if (adapter.vouches && owner.channels?.[channel]) {
				// Whoever pasted the keys shows again who they are there: it may be another workspace.
				const { [channel]: _before, ...rest } = owner.channels;
				owner.channels = rest;
			}
		}, `Connect ${adapter.name}`);
		await this.host!.connected?.(channel);
		if (person && adapter.open) {
			await this.host!.paired(channel);
			// It was talking with them there already.
			if (greeted) return { account, pairing };
			const to = await adapter.open(secrets, person);
			const owner = this.def.contacts.find((c) => c.role === "owner")!;
			await this.enqueue({ what: "text", text: this.hello(), contactId: owner.id, channel, to }, (doc) => {
				doc.addresses = { ...doc.addresses, [`${channel}:${person}`]: to };
			});
			await this.agent.notice(this.paired(adapter));
		}
		return { account, pairing };
	}

	/** A new code to show whose account it is, with the keys it already has: the last one ran out, or was lost. */
	async again(channel: ChannelId): Promise<{ account: ChannelAccount; pairing: Pairing }> {
		const secrets = this.def.channels?.[channel] && (await this.host!.secrets(channel));
		if (!secrets) throw new Error("It isn't connected there.");
		return this.attach(channel, secrets);
	}

	/** Stops being reached there, and forgets the keys. */
	async disconnect(channel: ChannelId): Promise<void> {
		const adapter = this.host?.adapters.find((a) => a.id === channel);
		await this.host!.save((def) => {
			const { [channel]: _gone, ...rest } = def.channels ?? {};
			def.channels = rest;
			for (const c of def.contacts) if (c.preferred === channel) c.preferred = (this.host?.adapters ?? []).find((a) => (rest as typeof def.channels)?.[a.id] && c.channels?.[a.id])?.id ?? "inapp";
		}, `Disconnect ${adapter?.name ?? channel}`);
		await this.change((doc) => mended(doc, channel));
		await this.host!.connected?.(channel);
		await this.host!.drop?.(channel);
	}

	/** Its key stopped working (revoked, the app removed): said once, in the chat and the Inbox (§4.4). */
	async stopped(channel: ChannelId, why: string): Promise<void> {
		const adapter = this.adapter(channel);
		if (!adapter || !this.def.channels?.[channel] || (await this.state()).broken?.[channel]) return;
		await this.change((doc) => void (doc.broken = { ...doc.broken, [channel]: { at: new Date().toISOString(), why } }));
		await this.agent.notice(`${adapter.name} stopped working: ${why}. Until you connect it again in Setup, I write to you here.`);
		await this.agent.problem(`${adapter.name} stopped working`, `${this.def.name} can't be reached there: ${why}.`);
	}

	/** It's listening again. */
	async works(channel: ChannelId): Promise<void> {
		if ((await this.state()).broken?.[channel]) await this.change((doc) => mended(doc, channel));
	}

	async status(): Promise<ChannelStatus[]> {
		const state = await this.state();
		return (this.host?.adapters ?? [])
			.filter((a) => this.def.channels?.[a.id])
			.map((a) => {
				const broken = state.broken?.[a.id];
				return { id: a.id, name: a.name, ...(broken ? { broken } : {}), refused: (state.newcomers ?? []).filter((n) => n.channel === a.id && n.refused).map((n) => ({ person: n.person, name: n.name })),
					...(a.id === "slack" && this.def.channels?.slack?.places ? { places: this.def.channels.slack.places } : {}),
					refusedPlaces: (state.newPlaces ?? []).filter((p) => p.channel === a.id && p.refused).map(({ place }) => ({ id: place.id, name: place.name })),
				};
			});
	}

	/** `/approve telegram on` from the owner, in Piopio's own chat (CN10): what to say, or undefined when it's not that. */
	async command(contactId: string, text: string, from?: ChannelId): Promise<string | undefined> {
		const words = /^\/approve(?:\s+(.*))?$/i.exec(text.trim());
		if (!words || this.contact(contactId)?.role !== "owner") return undefined;
		// Whoever controls the account there could otherwise turn it on.
		if (from) return "Only from my chat in Piopio.";
		const [name, state] = (words[1] ?? "").trim().toLowerCase().split(/\s+/);
		const adapter = this.host?.adapters.find((a) => a.id === name);
		if (!adapter || (state !== "on" && state !== "off")) {
			const one = this.host?.adapters.find((a) => this.def.channels?.[a.id]) ?? this.host?.adapters[0];
			return `Write /approve ${one?.id ?? "telegram"} on to allow and deny what I ask from ${one?.name ?? "Telegram"}, or /approve ${one?.id ?? "telegram"} off to stop.`;
		}
		if (!this.def.channels?.[adapter.id]) return `${adapter.name} isn't connected.`;
		await this.approveFrom(adapter.id, state === "on");
		return state === "on"
			? `You can allow and deny from ${adapter.name} now. I'll show you there all of what I'd do, with its buttons, when it fits in a message. Anyone who can use your ${adapter.name} account could press them. /approve ${adapter.id} off turns it off.`
			: `Approving from ${adapter.name} is off. I'll still tell you there when I need your OK, and you answer in Piopio.`;
	}

	/** The owner may allow and deny from there, or no longer (CN10): from Setup, or `/approve`. */
	async approveFrom(channel: ChannelId, on: boolean): Promise<void> {
		const name = this.adapter(channel)?.name ?? channel;
		await this.host!.save((def) => {
			const entry = def.channels?.[channel];
			if (!entry) return;
			if (on) entry.approve = true;
			else delete entry.approve;
		}, `${on ? "Approve" : "Don't approve"} from ${name}`);
	}

	// ── Out ──

	/**
	 * The agent sent a message on its own: to the person's channel, when that's where they talk. `channel`: there even
	 * when it isn't (an automation whose result goes to it, 27 AU7).
	 */
	async outbound(contactId: string, text: string, channel?: ChannelId): Promise<void> {
		const where = await this.reach(contactId, channel);
		if (where) await this.enqueue({ what: "text", text, contactId, channel: where.adapter.id, to: where.to });
	}

	/** An approval waits for the owner: all of it with Allow and Deny when they turned that on and it fits (CN10), else that it waits. */
	async approval(approval: Approval): Promise<void> {
		const owner = this.def.contacts.find((c) => c.role === "owner");
		const where = owner && (await this.reach(owner.id));
		if (!owner || !where) return;
		const { adapter, to } = where;
		const at = { channel: adapter.id, to, contactId: owner.id };
		const shown = this.def.channels?.[adapter.id]?.approve ? await this.shown(approval) : undefined;
		// Nothing of the agent's waits on letting someone in.
		const why = approval.tool === LET_IN ? "Someone new wrote to me" : approval.tool === ANSWER_IN ? "Someone mentioned me in a channel" : "I need your OK before I go on";
		const text = shown && `${why}.\n\n${shown.text}`;
		if (!shown || !text || text.length > adapter.limits.text || adapter.limits.buttons < 2 || shown.verb.length > (adapter.limits.label ?? Infinity)) {
			return this.enqueue({ what: "text", text: `${why}: ${approval.title}${/[?!.…]$/.test(approval.title) ? "" : "."} Open Piopio to answer.`, ...at });
		}
		await this.offer({ id: randomHex(8), ...at, text, buttons: [shown.verb, "Deny"], approvalId: approval.id, hash: shown.hash });
		// Answered while it was being written.
		const now = await this.agent.approval(approval.id);
		if (now && now.status !== "pending") await this.settled(now);
	}

	/** An approval was answered, wherever it was: its buttons give way to how and when. */
	async settled(approval: Approval): Promise<void> {
		if (approval.tool === LET_IN && approval.status !== "pending") {
			const newcomer = (await this.state()).newcomers?.find((n) => n.approvalId === approval.id && !n.refused);
			if (newcomer && (approval.status === "approved" || approval.status === "denied")) {
				// Not waited for: a button pressed there is handled in this same line.
				void this.queue(() => this.welcomed(newcomer, approval.status === "approved")).catch((error: unknown) => this.host?.log?.(`Letting ${newcomer.name} in: ${(error as Error).message}`));
			}
		}
		if (approval.tool === ANSWER_IN && (approval.status === "approved" || approval.status === "denied")) {
			const place = (await this.state()).newPlaces?.find((p) => p.approvalId === approval.id && !p.refused);
			if (place) void this.queue(() => this.settledIn(place, approval.status === "approved")).catch((error: unknown) => this.host?.log?.(`Answering in ${place.place.name}: ${(error as Error).message}`));
		}
		const cards = ((await this.state()).cards ?? []).filter((c) => c.approvalId === approval.id && c.closed === undefined);
		if (!cards.length) return;
		const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: this.agent.tz() }).format(approval.decidedAt ? new Date(approval.decidedAt) : new Date());
		for (const card of cards) {
			const by = card.pressed ? `on ${this.adapter(card.channel)?.name ?? card.channel}` : "in Piopio";
			await this.close(card, approval.status === "approved" ? `Allowed by you ${by}, ${time}.` : approval.status === "denied" ? `Denied by you ${by}, ${time}.` : approval.status === "expired" ? "Nobody answered in time, so it wasn't done." : "It's no longer waiting.");
		}
	}

	/** After a start: cards whose approval was answered while this was stopped. */
	async resume(): Promise<void> {
		const { newcomers = [], newPlaces = [] } = await this.state();
		for (const { approvalId, refused } of [...newcomers, ...newPlaces]) {
			const approval = refused || !approvalId ? undefined : await this.agent.approval(approvalId);
			if (approval && approval.status !== "pending") await this.settled(approval);
		}
		for (const card of (await this.state()).cards ?? []) {
			if (!card.approvalId || card.closed !== undefined) continue;
			const approval = await this.agent.approval(card.approvalId);
			if (!approval) await this.close(card, "It's no longer waiting.");
			else if (approval.status !== "pending") await this.settled(approval);
		}
	}

	/** The person wrote, here or in Piopio: that answers the question that waited for them (CN11: the first one counts). */
	async wrote(contactId: string): Promise<void> {
		for (const card of (await this.state()).cards ?? []) if (card.contactId === contactId && !card.approvalId && card.closed === undefined) await this.close(card, "");
	}

	/** A button: from the person it was sent to, on something that still waits. */
	private async press(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "button" }>, id: string): Promise<void> {
		const [cardId, index] = event.value.split(".");
		const card = (await this.state()).cards?.find((c) => c.id === cardId && c.channel === adapter.id);
		const contact = this.def.contacts.find((c) => c.channels?.[adapter.id] === event.person);
		const label = card?.buttons[Number(index)];
		if (!card || card.closed !== undefined || !contact || contact.id !== card.contactId || label === undefined) return this.saw(id);
		if (!card.approvalId) {
			// Its answer, as if they had written it. Closed first: a second press finds it answered.
			const closed: SendInput = { what: "close", card: card.id, channel: card.channel, to: card.to, contactId: card.contactId };
			if (await this.agent.intercept(contact.id, label, adapter.id)) {
				await this.saw(id);
				return this.close(card, `You answered: ${label}`);
			}
			await this.turn(adapter, contact, card.to, label, id, (doc) => {
				const c = doc.cards?.find((x) => x.id === card.id);
				if (c) c.closed = `You answered: ${label}`;
			});
			return this.enqueue(closed);
		}
		if (contact.role === "owner") await this.decided(adapter, card, Number(index) === 0);
		await this.saw(id);
	}

	private async decided(adapter: ChannelAdapter, card: Card, allow: boolean): Promise<void> {
		if (!this.def.channels?.[adapter.id]?.approve) return this.close(card, `Approving from ${adapter.name} is off. Open Piopio to answer.`);
		const approval = await this.agent.approval(card.approvalId!);
		if (!approval) return this.close(card, "It's no longer waiting.");
		if (approval.status !== "pending") return this.settled(approval);
		await this.change((doc) => {
			const c = doc.cards?.find((x) => x.id === card.id);
			if (c) c.pressed = true;
		});
		let result: DecideResult;
		try {
			result = await (this.host!.decide ? this.host!.decide(approval, allow, card.hash!) : this.decide(approval, allow, card.hash!));
		} catch (error) {
			this.host!.log?.(`${adapter.name}: couldn't answer an approval: ${(error as Error).message}`);
			return this.close(card, "That didn't go through. Open Piopio to answer.");
		}
		if (result === "changed") {
			// What they saw isn't what it would do now: nothing was done, and they see the new one.
			await this.close(card, "It changed since, so nothing was done.");
			return this.approval(approval);
		}
		const now = await this.agent.approval(approval.id);
		if (now && now.status !== "pending") return this.settled(now);
		await this.close(card, result === "expired" ? "Nobody answered in time, so it wasn't done." : result === "already" ? "It's already answered." : allow ? "Allowed." : "Denied.");
	}

	private async decide(approval: Approval, allow: boolean, hash: string): Promise<DecideResult> {
		// A no is for whatever it says by now; a yes, for exactly what was shown.
		if (allow && (await shownApproval(approval))?.hash !== hash) return "changed";
		try {
			await this.agent.decide(approval.id, allow);
			return "taken";
		} catch {
			return "already";
		}
	}

	private shown(approval: Approval): Promise<ShownDecision | undefined> {
		return (this.host!.decision ? this.host!.decision(approval) : shownApproval(approval)).catch(() => undefined);
	}

	// ── Sending ──

	/** The messages a task sends, in order. Made again after a stop, the same. */
	private async parts(input: SendInput, at: Partial<Range>): Promise<Part[]> {
		const adapter = this.adapter(input.channel)!;
		const text = (markdown: string): Part[] => splitMessage(markdown, adapter.limits.text).map((part) => async () => ({ kind: "text", markdown: part }));
		if (input.what === "text") return text(input.text);
		if (input.what !== "answer") return [async () => ({ card: input.card })];
		const turn = await this.agent.turn(at.conversationId!, at.first!, at.answer!);
		if (!turn) return [];
		// Asked in a channel, answered here: it says to what.
		const asked = input.from ? `You asked in ${input.from}: “${input.text.length > 300 ? `${input.text.slice(0, 299)}…` : input.text}”\n\n` : "";
		const parts = text(turn.answer && `${asked}${turn.answer}`);
		// A visual another took the place of isn't sent (25 §3.4).
		const replaced = replacedVisuals(turn.items);
		for (const item of turn.items) {
			if (item.kind !== "tool") continue;
			if (item.tool === SHOW_VISUAL && item.status !== "error" && !replaced.has(item.id)) {
				const a = (item.args ?? {}) as { title?: unknown; html?: unknown };
				if (typeof a.html !== "string" || !a.html.trim()) continue;
				const visual = { title: typeof a.title === "string" && a.title.trim() ? a.title.trim() : "Visual", html: a.html };
				parts.push(async () => {
					const bytes = await this.host!.picture?.(visual).catch(() => undefined);
					return bytes ? { kind: "picture", bytes, mimeType: "image/jpeg", caption: visual.title } : { kind: "text", markdown: `Visual: ${visual.title} (open Piopio on the Mac to see it).` };
				});
			}
			if (item.tool === "make_image" && item.status === "done" && item.details?.type === "files") {
				const prompt = (item.args as { prompt?: unknown } | undefined)?.prompt;
				for (const file of item.details.files.filter((f) => !f.missing)) {
					parts.push(async () => {
						const bytes = await this.host!.file?.(file.path).catch(() => undefined);
						const ext = file.path.toLowerCase().split(".").pop();
						return bytes && { kind: "picture", bytes, mimeType: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg", caption: typeof prompt === "string" ? prompt.slice(0, 200) : "" };
					});
				}
			}
		}
		const question = questionIn(turn.items);
		if (question) {
			parts.push(async () => {
				// Anyone may answer in a channel, in words: a button is one person's.
				if (isPlace(input.contactId) || adapter.limits.buttons < question.options.length || question.options.some((o) => o.length > (adapter.limits.label ?? Infinity))) return { kind: "text", markdown: `${question.text}\n\n${question.options.map((o, i) => `${i + 1}. ${o}`).join("\n")}` };
				const id = `q${at.answer}-${input.channel}`;
				await this.change((doc) => {
					if (doc.cards?.some((c) => c.id === id)) return;
					doc.cards = keep(doc.cards, { id, channel: input.channel, to: input.to, contactId: input.contactId, text: question.text, buttons: question.options }, 200);
				});
				return { card: id };
			});
		}
		return parts;
	}

	private async deliver(adapter: ChannelAdapter, secrets: ChannelSecrets, input: SendInput, part: Part): Promise<void> {
		const message = await part();
		if (!message) return;
		if (!("card" in message)) {
			try {
				await adapter.send(secrets, input.to, message);
			} catch (error) {
				// A picture it won't take: its title instead, so the rest still goes.
				if (message.kind !== "picture" || (error instanceof ChannelError && error.later)) throw error;
				this.host!.log?.(`${adapter.name}: couldn't send a picture: ${(error as Error).message}`);
				await adapter.send(secrets, input.to, { kind: "text", markdown: `${message.caption || "A picture"} (open Piopio to see it).` });
			}
			return;
		}
		const card = (await this.state()).cards?.find((c) => c.id === message.card);
		if (!card) return;
		if (input.what === "close") {
			if (card.messageId) await adapter.update?.(secrets, card.to, card.messageId, { kind: "card", text: ending(card), buttons: [] });
			return;
		}
		// Answered before it went out, or sent already.
		if (card.closed !== undefined || card.messageId) return;
		const sent = await adapter.send(secrets, card.to, { kind: "card", text: card.text, buttons: card.buttons.map((label, i) => ({ label, value: `${card.id}.${i}` })) });
		let closed = false;
		await this.change((doc) => {
			const c = doc.cards?.find((x) => x.id === card.id);
			if (!c) return;
			if (sent.id) c.messageId = sent.id;
			closed = c.closed !== undefined;
		});
		if (closed && sent.id) await this.enqueue({ what: "close", card: card.id, channel: card.channel, to: card.to, contactId: card.contactId });
	}

	/** Why something didn't arrive, for the agent's chat. */
	private lost(adapter: ChannelAdapter, input: SendInput, why: string): string {
		const what = input.what === "answer" ? "My answer" : input.what === "card" ? "A request for your OK" : "A message of mine";
		const who = this.contact(input.contactId);
		return `${what}${who && who.role !== "owner" ? ` ${isPlace(who.id) ? "in" : "to"} ${who.name}` : ""} didn't reach ${adapter.name} (${why}). It's only here in Piopio.`;
	}

	private async offer(card: Card): Promise<void> {
		await this.enqueue({ what: "card", card: card.id, channel: card.channel, to: card.to, contactId: card.contactId }, (doc) => void (doc.cards = keep(doc.cards, card, 200)));
	}

	private async close(card: Card, closed: string): Promise<void> {
		await this.enqueue({ what: "close", card: card.id, channel: card.channel, to: card.to, contactId: card.contactId }, (doc) => {
			const c = doc.cards?.find((x) => x.id === card.id);
			if (c) c.closed = closed;
		});
	}

	/** Leaves a message to be sent, with what it changes in the same commit. */
	private async enqueue(input: SendInput, change: (doc: ChannelState) => void = () => {}): Promise<void> {
		const conversation = await this.agent.conversation(input.contactId);
		await this.agent.harness.commit(async (tx) => {
			change(await tx.doc(ChannelDoc));
			await tx.createTask(this.task, input as SendInput & JsonObject, { ownership: { kind: "conversation" }, conversationId: conversation.id, background: true });
		}, this.agent.context);
	}

	/** A line that isn't owed (to a stranger, a greeting): sent once, or not. */
	private async tell(adapter: ChannelAdapter, to: Address, markdown: string): Promise<void> {
		try {
			const secrets = await this.host!.secrets(adapter.id);
			if (secrets) await adapter.send(secrets, to, { kind: "text", markdown });
		} catch (error) {
			this.host!.log?.(`${adapter.name}: couldn't send: ${(error as Error).message}`);
		}
	}

	/** Where to write to someone: on `channel`, or on the one they prefer. */
	private async reach(contactId: string, channel?: ChannelId): Promise<{ adapter: ChannelAdapter; to: Address } | undefined> {
		const contact = this.contact(contactId);
		const adapter = this.adapter(channel ?? contact?.preferred);
		const person = adapter && contact?.channels?.[adapter.id];
		if (!adapter || !person || !this.def.channels?.[adapter.id]) return undefined;
		// It stopped working: they read it in Piopio, where it always is.
		if ((await this.state()).broken?.[adapter.id]) return undefined;
		const known = (await this.state()).addresses?.[`${adapter.id}:${person}`] ?? adapter.direct?.(person);
		if (known !== undefined || !adapter.open) return known === undefined ? undefined : { adapter, to: known };
		// They haven't written yet: the agent opens the conversation.
		try {
			const secrets = await this.host!.secrets(adapter.id);
			if (!secrets) return undefined;
			const to = await adapter.open(secrets, person);
			await this.change((doc) => void (doc.addresses = { ...doc.addresses, [`${adapter.id}:${person}`]: to }));
			return { adapter, to };
		} catch (error) {
			this.host!.log?.(`${adapter.name}: couldn't open a conversation: ${(error as Error).message}`);
			return undefined;
		}
	}

	private get def(): AgentDefinition {
		return this.agent.definition();
	}

	private contact(id: string): Contact | undefined {
		return this.def.contacts.find((c) => c.id === id) ?? placeOf(this.def, id);
	}

	private adapter(channel: string | undefined): ChannelAdapter | undefined {
		return this.host?.adapters.find((a) => a.id === channel);
	}

	private async state(): Promise<ChannelState> {
		return (await this.agent.harness.snapshot(ChannelDoc, this.agent.context)) ?? {};
	}

	private async change(change: (doc: ChannelState) => void): Promise<void> {
		await this.agent.harness.commit(async (tx) => change(await tx.doc(ChannelDoc)), this.agent.context);
	}

	private saw(id: string): Promise<void> {
		return this.change((doc) => void (doc.seen = keep(doc.seen, id, 500)));
	}
}

const ending = (card: Card): string => (card.closed ? `${card.text}\n\n${card.closed}` : card.text);

/** The question the turn ended on (`ask_owner`), with its answers. */
function questionIn(items: readonly TimelineItem[]): { text: string; options: string[] } | undefined {
	const last = items.filter((i) => i.kind === "tool" && i.tool === "ask_owner" && i.status !== "error").at(-1);
	const a = (last?.kind === "tool" ? last.args : undefined) as { question?: unknown; options?: unknown } | undefined;
	if (typeof a?.question !== "string" || !Array.isArray(a.options)) return undefined;
	const options = a.options.filter((o): o is string => typeof o === "string" && Boolean(o.trim()));
	return options.length ? { text: a.question, options } : undefined;
}
