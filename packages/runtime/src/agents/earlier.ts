/**
 * Earlier in this conversation (roadmap HL6) for agents: the same two tools as Build's (`context/earlier.ts`), over a
 * pi-durable conversation's raw entries, which a compaction never changes (it adds a `pi.compaction` entry whose `head`
 * is the first entry it kept as it was). An agent's conversation with a person lasts months, so it's where compactions
 * happen most.
 *
 * - The tools are offered to a conversation only once it has a compaction (`core.configure`, checked again after each
 *   run), and the line that says to use them rides on the compaction's own summary message in each request, so it's
 *   there exactly when a summary is.
 * - Read-only, this conversation only: a person's conversation never reads another person's.
 */
import type { Context } from "@earendil-works/chord/context";
import { defineTool, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import { EARLIER_SECTION, earlierFrom, formatRead, formatSearch, READ_EARLIER, SEARCH_EARLIER, type EarlierMessage } from "../context/earlier.js";
import { messagesFromEntries, type Entry } from "../timeline/durable-view.js";

/** How many entries the tools read, newest first (as a view does: `MAX_HISTORY`). */
const MAX_ENTRIES = 5_000;

/** The start of the message pi-durable puts in place of what a compaction summarized (harness/compaction.js). */
const SUMMARY_START = "The conversation history before this point was compacted";

type Host = { harness: Harness; context: Context };

async function entriesOf(host: Host, conversationId: ConversationId | string): Promise<Entry[]> {
	const conversation = await host.harness.conversation(Number(conversationId) as never, host.context);
	if (!conversation) return [];
	const newest: Entry[] = [];
	let cursor: unknown;
	do {
		const page = await conversation.entries({ order: "descending" }, 500, cursor as never, host.context);
		newest.push(...(page.items as unknown as Entry[]));
		cursor = page.next;
	} while (cursor && newest.length < MAX_ENTRIES);
	return newest.slice(0, MAX_ENTRIES).reverse();
}

/** The conversation's messages, those older than its latest compaction's `head` marked as summarized away. */
export async function earlierOf(host: Host, conversationId: ConversationId | string): Promise<EarlierMessage[]> {
	const entries = await entriesOf(host, conversationId);
	const head = Number(entries.findLast((e) => e.kind === "pi.compaction")?.head);
	const { messages, ids } = messagesFromEntries(entries);
	return earlierFrom(
		messages.map((m, i) => {
			const entryId = Number(String(ids[i]).split(":")[0]);
			const at = typeof (m as { timestamp?: unknown }).timestamp === "number" ? new Date((m as { timestamp: number }).timestamp).toISOString() : "";
			return { id: String(ids[i]), at, message: m as never, summarized: Number.isFinite(head) && entryId < head };
		}),
	);
}

/** Whether the model's context starts with a compaction's summary (cheaper than reading every entry). */
export async function isCompacted(host: Host, conversationId: ConversationId | string): Promise<boolean> {
	const conversation = await host.harness.conversation(Number(conversationId) as never, host.context);
	if (!conversation) return false;
	const { entries } = (await conversation.context(host.context)) as unknown as { entries: { kind: string }[] };
	return entries.some((e) => e.kind === "pi.compaction");
}

/** A request's messages with the line that says to search, on the compaction's summary; the same messages when there's none. */
export function withEarlierLine<M>(messages: readonly M[]): readonly M[] {
	const at = messages.findIndex((m) => {
		const x = m as { role?: string; content?: unknown };
		return x.role === "user" && Array.isArray(x.content) && (x.content as { type: string; text?: string }[]).some((b) => b.type === "text" && b.text?.includes(SUMMARY_START));
	});
	if (at < 0) return messages;
	const m = messages[at] as { content: { type: string; text?: string }[] };
	const next = [...messages];
	next[at] = { ...m, content: [...m.content, { type: "text", text: `\n\n${EARLIER_SECTION}` }] } as M;
	return next;
}

export function earlierTools(host: Host) {
	const search = defineTool({
		...SEARCH_EARLIER,
		execute: async (args, api) => ({ output: [{ type: "text", text: formatSearch(args.query, await earlierOf(host, api.conversationId)) }] }),
	});
	const read = defineTool({
		...READ_EARLIER,
		execute: async (args, api) => ({ output: [{ type: "text", text: formatRead(await earlierOf(host, api.conversationId), args.from, args.to) }] }),
	});
	return { search, read };
}
