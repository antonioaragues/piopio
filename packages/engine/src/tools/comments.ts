/**
 * `comments_reply` (docs/spec/71 RS1): the model answers each comment the user put on a visual or a file, by its id,
 * with a status (done, question, not_done) and a sentence. The answer shows on the comment's pin; only the user
 * resolves it. One extension for chats and Build sessions (pi-coding-agent), which coding agents load too through
 * Piopio's tools (claude-code-tools.ts).
 *
 * Few conversations get comments, so the tool waits (pi's `deferred` exposure) and stays out of every request until the
 * conversation has some: from that turn on it's there for good, and the cached prefix changes once.
 */
import { Type } from "typebox";
import { defineTool as defineCodingTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { REPLY_STATUSES, type ReplyStatus } from "../comments.js";

export const COMMENTS_REPLY = "comments_reply";

/** The conversation's comments, as the tool reaches them. */
export type CommentsBridge = {
	reply(id: string, status: ReplyStatus, text: string): { n: number };
	/** Whether the conversation has any comment: the tool is on from then. */
	any(): boolean;
};

const DESCRIPTION =
	"Answer one comment the user put on a visual or an HTML file (a message that starts \"N comments on …\", each comment with an id like [c3]). Call it once per comment, after you've made the change: status done (and what you did, in a sentence), question (what you need to know to do it) or not_done (why not). The answer shows on that comment's pin, beside the visual; the user resolves it. Not for anything else.";

const PARAMETERS = Type.Object({
	id: Type.String({ description: "The comment's id, as in the message: c3" }),
	status: Type.Union(REPLY_STATUSES.map((s) => Type.Literal(s))),
	text: Type.String({ description: "One sentence: what you did, what you need to know, or why not." }),
});

/** What the tool answers. */
export function commentsReply(bridge: CommentsBridge, params: { id?: unknown; status?: unknown; text?: unknown }): { text: string; isError?: boolean } {
	const id = typeof params.id === "string" ? params.id.trim().replace(/^\[|\]$/g, "") : "";
	const status = typeof params.status === "string" ? (params.status as ReplyStatus) : undefined;
	const text = typeof params.text === "string" ? params.text : "";
	if (!id) return { text: "Which comment? Give its id, as in the message: c3.", isError: true };
	if (!status || !REPLY_STATUSES.includes(status)) return { text: "status is done, question or not_done.", isError: true };
	try {
		const c = bridge.reply(id, status, text);
		return { text: `Answered ${id} (pin ${c.n}) as ${status.replace("_", " ")}.` };
	} catch (error) {
		return { text: (error as Error).message, isError: true };
	}
}

export function commentsExtension(bridge: CommentsBridge): ExtensionFactory {
	return (pi) => {
		pi.on("before_agent_start", () => {
			if (bridge.any() && !pi.getActiveTools().includes(COMMENTS_REPLY)) pi.setActiveTools([...pi.getActiveTools(), COMMENTS_REPLY]);
			return undefined;
		});
		pi.registerTool(
			defineCodingTool({
				name: COMMENTS_REPLY,
				label: "Answer a comment",
				description: DESCRIPTION,
				promptSnippet: `${COMMENTS_REPLY}: answer each comment the user put on a visual or a file`,
				parameters: PARAMETERS,
				exposure: "deferred",
				async execute(_callId, params) {
					const r = commentsReply(bridge, params);
					return { content: [{ type: "text", text: r.text }], details: {}, ...(r.isError ? { isError: true } : {}) } as never;
				},
			}),
		);
	};
}
