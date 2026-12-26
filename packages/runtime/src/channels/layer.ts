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
import type { TimelineItem } from "@piopio/protocol";
import { approvalText } from "../agents/approval-text.js";
import type { AgentDefinition, ChannelId, Contact } from "../agents/definition.js";
import type { Approval } from "../agents/safety.js";
import { buildInput } from "../timeline/input.js";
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
	/** The definition has the channel now: start listening. */
	connected?(channel: ChannelId): Promise<void>;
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
	beforeTurn(contactId: string, conversationId: ConversationId, text: string): Promise<void>;
	/** A turn by its entries: its items and its answer. */
	turn(conversationId: string, first: number, last: number): Promise<{ items: TimelineItem[]; answer: string } | undefined>;
	notice(text: string): Promise<void>;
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
};

const ChannelDoc = defineDoc<ChannelState>({ kind: "piopio.channels", version: 1, scope: "session", initial: () => ({}), checkpointWhen: () => false });

/** What a task sends, and where. */
type SendInput = { channel: ChannelId; to: Address; contactId: string } & ({ what: "answer"; text: string; event: string } | { what: "text"; text: string } | { what: "card"; card: string } | { what: "close"; card: string });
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
					if (!conversation) return runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
					await self.host?.ready?.().catch(() => undefined);
					await self.agent.beforeTurn(input.contactId, runtime.conversationId, input.text).catch(() => undefined);
					const built = buildInput(input.text);
					let submission: unknown;
					// The admission and the sleep are one commit, as in settled.ts.
					await runtime.commit(async (tx) => {
						submission = await conversation.admit(tx, { type: "input", content: built.content, whenBusy: "followUp", notify: { taskId: runtime.taskId, key: KEY } } as never);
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
					if (!adapter || !self.def.channels?.[input.channel]) return done();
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
		if (!event.private) return this.elsewhere(adapter, event, id);
		const contact = this.def.contacts.find((c) => c.channels?.[channel] === event.person);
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
			doc.addresses = { ...doc.addresses, [`${channel}:${event.person}`]: event.to };
		});
	}

	/** Saves the event with the task that will answer it, then shows it's working. */
	private async turn(adapter: ChannelAdapter, contact: Contact, to: Address, text: string, id: string, change: (doc: ChannelState) => void = () => {}): Promise<void> {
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
				await tx.createTask(this.task, { what: "answer", channel: adapter.id, to, contactId: contact.id, text, event: id }, { ownership: { kind: "conversation" }, conversationId: conversation.id, background: true });
			}, this.agent.context);
		} catch (error) {
			entered();
			throw error;
		}
		void this.host!.secrets(adapter.id).then((secrets) => (secrets ? adapter.working?.(secrets, to) : undefined)).catch(() => undefined);
	}

	/** Somewhere others read: one fixed line a day (CN5). */
	private async elsewhere(adapter: ChannelAdapter, event: Extract<Inbound, { kind: "message" }>, id: string): Promise<void> {
		const place = `${adapter.id}:${event.to}`;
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
		const code = event.opened || (CODE.test(event.text) ? event.text : undefined);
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
				doc.addresses = { ...doc.addresses, [`${channel}:${event.person}`]: event.to };
			});
			const name = def.contacts.find((c) => c.role === "owner")?.name;
			await this.tell(adapter, event.to, `Hi${name && name !== "owner" ? ` ${name}` : ""}! I'm ${def.name}${this.agent.place === "cloud" ? ", running in the cloud" : ""}. Write to me here whenever you like; I'll also send you what I do on my own.`);
			await this.agent.notice(`${adapter.name} is paired: you can write to me there, and what I send on my own goes there.`);
			return;
		}
		await this.saw(id);
		const mode = def.policies?.unknownSenders ?? "ignore";
		if (mode === "reply_canned" || event.opened !== undefined) {
			await this.tell(adapter, event.to, `I'm ${def.name}, a personal agent. I only talk with the people my owner adds.${waiting && event.opened !== undefined ? " If you're my owner, send me the code from your pairing link (the part after start=)." : ""}`);
		}
		if (mode === "ask_owner") {
			await this.agent.notice(`${event.name ?? "Someone"} wrote to me on ${adapter.name} (chat ${event.person}): “${event.text.slice(0, 200)}”. Add them as a contact with that chat id if I should talk with them.`);
		}
	}

	// ── Connecting ──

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
		const pairing: Pairing = { code: randomHex(6), until: Date.now() + HOUR };
		let account: ChannelAccount;
		let entry: Awaited<ReturnType<ChannelsHost["keep"]>>;
		try {
			account = await adapter.check(secrets);
			entry = await this.host!.keep(channel, secrets, account, pairing);
		} catch (error) {
			return (error as Error).message;
		}
		// Another bot numbers its events its own way.
		await this.change((doc) => void (doc.seen = (doc.seen ?? []).filter((s) => !s.startsWith(`${channel}:`))));
		const approve = moved && this.def.channels?.[channel]?.approve;
		await this.host!.save((def) => void (def.channels = { ...def.channels, [channel]: { ...entry, ...(approve ? { approve } : {}) } }), `Connect ${adapter.name}`);
		await this.host!.connected?.(channel);
		const { link, byHand } = adapter.pairing(account, pairing.code);
		const cloud = this.agent.place === "cloud";
		return link
			? `Connected to ${account.account}${cloud ? ", from the cloud" : ""}. Open ${link} on your phone and tap Start: from then on I'll answer you there${cloud ? ", even with your Mac off" : " too"}. If the chat opens without pairing, send me ${pairing.code} there. The link works for an hour.`
			: `Connected${cloud ? ", from the cloud" : ""}. ${byHand}`;
	}

	/** `/approve telegram on` from the owner, in Piopio's own chat (CN10): what to say, or undefined when it's not that. */
	async command(contactId: string, text: string, from?: ChannelId): Promise<string | undefined> {
		const words = /^\/approve(?:\s+(.*))?$/i.exec(text.trim());
		if (!words || this.contact(contactId)?.role !== "owner") return undefined;
		// Whoever controls the account there could otherwise turn it on.
		if (from) return "Only from my chat in Piopio.";
		const [name, state] = (words[1] ?? "").trim().toLowerCase().split(/\s+/);
		const adapter = this.host?.adapters.find((a) => a.id === name);
		if (!adapter || (state !== "on" && state !== "off")) return "Write /approve telegram on to allow and deny what I ask from Telegram, or /approve telegram off to stop.";
		if (!this.def.channels?.[adapter.id]) return `${adapter.name} isn't connected.`;
		await this.host!.save((def) => {
			const entry = def.channels?.[adapter.id];
			if (!entry) return;
			if (state === "on") entry.approve = true;
			else delete entry.approve;
		}, `${state === "on" ? "Approve" : "Don't approve"} from ${adapter.name}`);
		return state === "on"
			? `You can allow and deny from ${adapter.name} now. I'll show you there all of what I'd do, with its buttons, when it fits in a message. Anyone who can use your ${adapter.name} account could press them. /approve ${adapter.id} off turns it off.`
			: `Approving from ${adapter.name} is off. I'll still tell you there when I need your OK, and you answer in Piopio.`;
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
		const text = shown && `I need your OK before I go on.\n\n${shown.text}`;
		if (!shown || !text || text.length > adapter.limits.text || adapter.limits.buttons < 2) {
			return this.enqueue({ what: "text", text: `I need your OK before I go on: ${approval.title}. Open Piopio to answer.`, ...at });
		}
		await this.offer({ id: randomHex(8), ...at, text, buttons: [shown.verb, "Deny"], approvalId: approval.id, hash: shown.hash });
		// Answered while it was being written.
		const now = await this.agent.approval(approval.id);
		if (now && now.status !== "pending") await this.settled(now);
	}

	/** An approval was answered, wherever it was: its buttons give way to how and when. */
	async settled(approval: Approval): Promise<void> {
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
		const parts = text(turn.answer);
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
				if (adapter.limits.buttons < question.options.length) return { kind: "text", markdown: `${question.text}\n\n${question.options.map((o, i) => `${i + 1}. ${o}`).join("\n")}` };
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
		return `${what}${who && who.role !== "owner" ? ` to ${who.name}` : ""} didn't reach ${adapter.name} (${why}). It's only here in Piopio.`;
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
		const to = (await this.state()).addresses?.[`${adapter.id}:${person}`] ?? adapter.direct?.(person);
		return to === undefined ? undefined : { adapter, to };
	}

	private get def(): AgentDefinition {
		return this.agent.definition();
	}

	private contact(id: string): Contact | undefined {
		return this.def.contacts.find((c) => c.id === id);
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
