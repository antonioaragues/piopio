/**
 * Earlier in this conversation (roadmap HL6) for Build sessions and chats: `search_this_conversation` and
 * `read_this_conversation` over the session's branch, the turns a compaction summarized away included. The search and
 * the text are the runtime's (`context/earlier.ts`), shared with agents; this is the pi side.
 *
 * - Offered only once the branch has a compaction (before, everything is in context), with one line in the prompt that
 *   says to search before answering about earlier work. A compaction mid-turn turns them on at once.
 * - Read-only, this conversation's own branch, nothing else: `search_conversations` is for the others (14 M4).
 */
import { buildContextEntries, defineTool, type ExtensionFactory, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { EARLIER_SECTION, EARLIER_TOOLS, earlierFrom, formatRead, formatSearch, READ_EARLIER, SEARCH_EARLIER, type EarlierMessage } from "@piopio/runtime";
import { promptSection, type PromptEvent } from "./prompt-sections.js";

export { EARLIER_SECTION, EARLIER_TOOLS, formatRead, formatSearch, searchEarlier, type EarlierMessage } from "@piopio/runtime";

/** Whether the conversation on this branch has been compacted. */
export function compacted(branch: readonly SessionEntry[]): boolean {
	return branch.some((e) => e.type === "compaction");
}

/** The branch's messages, each marked when a compaction summarized it away. */
export function earlierMessages(branch: SessionEntry[]): EarlierMessage[] {
	const inContext = new Set(buildContextEntries(branch).map((e) => e.id));
	return earlierFrom(branch.flatMap((e) => (e.type === "message" ? [{ id: e.id, at: e.timestamp, message: e.message as never, summarized: !inContext.has(e.id) }] : [])));
}

type Ctx = { sessionManager: { getBranch(): SessionEntry[] } };

export function earlierExtension(): ExtensionFactory {
	return (pi) => {
		const offer = (on: boolean) => {
			const active = new Set(pi.getActiveTools());
			for (const name of EARLIER_TOOLS) {
				if (on) active.add(name);
				else active.delete(name);
			}
			pi.setActiveTools([...active]);
		};
		pi.on("session_start", (_event, ctx) => {
			offer(compacted((ctx as Ctx).sessionManager.getBranch()));
			return undefined;
		});
		pi.on("before_agent_start", (event, ctx) => {
			const on = compacted((ctx as Ctx).sessionManager.getBranch());
			offer(on);
			promptSection(event as unknown as PromptEvent, "earlier", on ? EARLIER_SECTION : undefined);
			return undefined;
		});
		// A compaction in the middle of a turn: the turn's next request can look back already.
		pi.on("session_compact", () => {
			offer(true);
			return undefined;
		});
		pi.registerTool(
			defineTool({
				...SEARCH_EARLIER,
				promptSnippet: "search_this_conversation: search this conversation's earlier messages, also the summarized ones",
				async execute(_id, params, _signal, _onUpdate, ctx) {
					const messages = earlierMessages((ctx as unknown as Ctx).sessionManager.getBranch());
					return { content: [{ type: "text", text: formatSearch(params.query, messages) }], details: {} };
				},
			}),
		);
		pi.registerTool(
			defineTool({
				...READ_EARLIER,
				promptSnippet: "read_this_conversation: read earlier messages of this conversation by number",
				async execute(_id, params, _signal, _onUpdate, ctx) {
					const messages = earlierMessages((ctx as unknown as Ctx).sessionManager.getBranch());
					return { content: [{ type: "text", text: formatRead(messages, params.from, params.to) }], details: {} };
				},
			}),
		);
	};
}
