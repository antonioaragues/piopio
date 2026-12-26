/**
 * Earlier in this conversation (roadmap HL6) for Build sessions and chats: `search_this_conversation` and
 * `read_this_conversation` over the session's branch, the turns a compaction summarized away included. The search and
 * the text are the runtime's (`context/earlier.ts`), shared with agents; this is the pi side.
 *
 * - Offered only once the branch has a compaction (before, everything is in context), with one line in the prompt that
 *   says to search before answering about earlier work. A compaction mid-turn turns them on at once.
 * - Offered too, from the start, when another agent ran the conversation before (docs/spec/62 §5): `past` is what was
 *   said and done then. A coding agent gets the same tools through MCP, for those parts only.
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

/** A coding agent's calls come without a session (claude-code-tools.ts): its own turns are in its context. */
type Ctx = { sessionManager?: { getBranch(): SessionEntry[] } } | undefined;
const branchOf = (ctx: unknown): SessionEntry[] => (ctx as Ctx)?.sessionManager?.getBranch() ?? [];

export const PARTS_SECTION =
	"Another assistant ran the first part of this conversation. Its messages and tool results are kept: search them with search_this_conversation and read around a match with read_this_conversation before redoing something, or asking the user what they already said.";

export function earlierExtension(past?: () => EarlierMessage[]): ExtensionFactory {
	return (pi) => {
		let read: EarlierMessage[] | undefined;
		const parts = () => (read ??= past?.() ?? []);
		const messages = (ctx: unknown) => {
			const before = parts();
			return [...before, ...earlierMessages(branchOf(ctx)).map((m) => ({ ...m, n: before.length + m.n }))];
		};
		const offer = (on: boolean) => {
			const active = new Set(pi.getActiveTools());
			for (const name of EARLIER_TOOLS) {
				if (on) active.add(name);
				else active.delete(name);
			}
			pi.setActiveTools([...active]);
		};
		pi.on("session_start", (_event, ctx) => {
			offer(parts().length > 0 || compacted(branchOf(ctx)));
			return undefined;
		});
		pi.on("before_agent_start", (event, ctx) => {
			const shorter = compacted(branchOf(ctx));
			const before = parts().length > 0;
			offer(shorter || before);
			promptSection(event as unknown as PromptEvent, "earlier", [...(before ? [PARTS_SECTION] : []), ...(shorter ? [EARLIER_SECTION] : [])].join("\n\n"));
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
					return { content: [{ type: "text", text: formatSearch(params.query, messages(ctx)) }], details: {} };
				},
			}),
		);
		pi.registerTool(
			defineTool({
				...READ_EARLIER,
				promptSnippet: "read_this_conversation: read earlier messages of this conversation by number",
				async execute(_id, params, _signal, _onUpdate, ctx) {
					return { content: [{ type: "text", text: formatRead(messages(ctx), params.from, params.to) }], details: {} };
				},
			}),
		);
	};
}
