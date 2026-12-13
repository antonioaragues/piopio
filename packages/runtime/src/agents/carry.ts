/**
 * An agent's conversations go with it when it comes back to the Mac (docs/spec/30 §3.2): what each person said to it
 * elsewhere joins their conversation here, between two notes ("…moved to your cloud" and "…is back on this Mac"), so
 * the chat reads as one and the agent reads what it said up there. Shared by every place that exports an agent (the
 * cloud's Durable Object, your server) and the Mac that takes it in.
 */
import type { CarriedConversation, CarriedEntry } from "@piopio/protocol";
import { RECALL_ENTRY } from "./entries.js";
import { NOTICE_ENTRY, OUT_ENTRY } from "./proactive.js";

/** pi's own entries are written again under this kind: a write can't use `pi.*`, and it still reads as said. */
export const CARRIED_ENTRY = "piopio.imported";

/** What carries over as it is: the person's words, the agent's own messages and notes, other agents' messages. */
const KEPT = new Set(["piopio.user", OUT_ENTRY, NOTICE_ENTRY, "piopio.agent-msg", CARRIED_ENTRY]);
/** pi's entries that are what was said (its system prompts, resets and compactions are remade where it lands). */
const SAID = new Set(["pi.user", "pi.assistant", "pi.tool-result"]);
/** Never: what memory recalled (it recalls again here), what it learned (its Undo was up there). */
const LEFT = new Set([RECALL_ENTRY, "piopio.learned"]);

type Raw = { kind: string; data?: unknown; model?: unknown[] };
type Block = { type?: string; [key: string]: unknown };
type Message = { role?: string; content?: unknown; usage?: unknown; details?: unknown; [key: string]: unknown };

/** An entry as it travels: pi's under `CARRIED_ENTRY`, pictures as a line, no spend (counted where it ran), no Undo. */
export function carriedEntry(entry: Raw): CarriedEntry | undefined {
	if (LEFT.has(entry.kind) || (!SAID.has(entry.kind) && !KEPT.has(entry.kind))) return undefined;
	const model = entry.model?.map((m) => carriedMessage(m as Message));
	const data = SAID.has(entry.kind) ? { ...(isObject(entry.data) ? entry.data : {}), carried: entry.kind } : entry.data;
	return { kind: SAID.has(entry.kind) ? CARRIED_ENTRY : entry.kind, ...(data !== undefined ? { data } : {}), ...(model ? { model } : {}) };
}

function carriedMessage(m: Message): Message {
	const out: Message = { ...m };
	if (Array.isArray(m.content)) out.content = (m.content as Block[]).map((b) => (b.type === "image" ? { type: "text", text: "[A picture]" } : b));
	if (m.usage !== undefined) out.usage = zeroed(m.usage);
	if (isObject(m.details) && "undo" in m.details) {
		const { undo: _, ...details } = m.details;
		out.details = details;
	}
	return out;
}

/** The same shape with every number 0: the spend was counted where it ran. */
function zeroed(value: unknown): unknown {
	if (typeof value === "number") return 0;
	if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, zeroed(v)]));
	return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What reads a conversation's entries, oldest first (pi-durable's `Conversation.entries`). */
export type EntryReader = (cursor: unknown) => Promise<{ items: Raw[]; next?: unknown }>;

/** One person's conversation, ready to travel: nothing when nothing in it carries over. */
export async function carryConversation(contactId: string, read: EntryReader): Promise<CarriedConversation | undefined> {
	const entries: CarriedEntry[] = [];
	let cursor: unknown;
	do {
		const page = await read(cursor);
		for (const raw of page.items) {
			const entry = carriedEntry(raw);
			if (entry) entries.push(entry);
		}
		cursor = page.next;
	} while (cursor);
	return entries.some((e) => e.model?.length) ? { contactId, entries } : undefined;
}

/** The two notes around what happened elsewhere. */
export function carriedNotes(name: string, place: "cloud" | "server"): { away: string; back: string } {
	const where = place === "server" ? "your server" : "your cloud";
	return { away: `${name} moved to ${where}. What follows happened there.`, back: `${name} is back on this Mac.` };
}

/** A note in the conversation (display only: the model reads the messages themselves). */
export function noteEntry(text: string, at: string): CarriedEntry {
	return { kind: NOTICE_ENTRY, data: { text, at } };
}
