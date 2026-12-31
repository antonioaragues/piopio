/**
 * `comments_reply` (docs/spec/71 RS1): the model answers each comment the user put on a visual or a file, by its id,
 * with a status (done, question, not_done) and a sentence. The answer shows on the comment's pin; only the user
 * resolves it. One extension for chats and Build sessions (pi-coding-agent), which coding agents load too through
 * Piopio's tools (claude-code-tools.ts).
 *
 * `comments_ask` (71 RS4): the model asks the user something on a pin of what they have open, a question they answer in
 * the pin. Only while they have something open; it never opens anything itself.
 *
 * Few conversations get comments, so both tools wait (pi's `deferred` exposure) and stay out of every request until the
 * conversation has some, or something open to comment on: from that turn on they're there for good, and the cached
 * prefix changes once.
 */
import { Type } from "typebox";
import { defineTool as defineCodingTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { CommentSurface } from "@piopio/protocol";
import { REPLY_STATUSES, type ReplyStatus } from "../comments.js";

export const COMMENTS_REPLY = "comments_reply";
export const COMMENTS_ASK = "comments_ask";

/** The conversation's comments, as the tool reaches them. */
export type CommentsBridge = {
	reply(id: string, status: ReplyStatus, text: string): { n: number };
	/** Whether the conversation has any comment, or something open to comment on: the tools are on from then. */
	any(): boolean;
	/** What the user has open to comment on now. */
	opened(): CommentSurface | undefined;
	/** Piopio's question on a pin of what's open; throws with a sentence when it can't. */
	ask(selector: string, question: string): { id: string; n: number; surface: CommentSurface };
};

const DESCRIPTION =
	"Answer one comment the user put on a visual or an HTML file (a message that starts \"N comments on …\", each comment with an id like [c3]). Call it once per comment, after you've made the change: status done (and what you did, in a sentence), question (what you need to know to do it) or not_done (why not). The answer shows on that comment's pin, beside the visual; the user resolves it. Not for anything else.";

const PARAMETERS = Type.Object({
	id: Type.String({ description: "The comment's id, as in the message: c3" }),
	status: Type.Union(REPLY_STATUSES.map((s) => Type.Literal(s))),
	text: Type.String({ description: "One sentence: what you did, what you need to know, or why not." }),
});

const ASK_DESCRIPTION =
	"Ask the user something about one part of what they have open in Piopio to comment on (a visual or HTML page in the View tab, or their app in the Browser's preview), as a pin on it they answer there: \"Primary or secondary?\" on a button. Give a CSS selector of the element, from the HTML you wrote or read. Only for a choice that's about that spot and that you can't settle yourself; the answer comes with their next comments. If nothing is open, it says so: ask in your answer then.";

const ASK_PARAMETERS = Type.Object({
	selector: Type.String({ description: "A CSS selector of the element, as in the page: footer > button.save" }),
	question: Type.String({ description: "One short question about that spot." }),
});

/** What comments_ask answers. */
export function commentsAsk(bridge: CommentsBridge, params: { selector?: unknown; question?: unknown }): { text: string; isError?: boolean } {
	const selector = typeof params.selector === "string" ? params.selector : "";
	const question = typeof params.question === "string" ? params.question : "";
	try {
		const c = bridge.ask(selector, question);
		return { text: `Asked on ${selector.trim()} in «${c.surface.title}» as pin ${c.n} (${c.id}). Their answer comes with their next comments; if that element isn't on the page, the pin shows in their list as unplaced.` };
	} catch (error) {
		return { text: (error as Error).message, isError: true };
	}
}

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
			const active = pi.getActiveTools();
			if (bridge.any() && !(active.includes(COMMENTS_REPLY) && active.includes(COMMENTS_ASK))) pi.setActiveTools([...new Set([...active, COMMENTS_REPLY, COMMENTS_ASK])]);
			return undefined;
		});
		pi.registerTool(
			defineCodingTool({
				name: COMMENTS_ASK,
				label: "Ask on a pin",
				description: ASK_DESCRIPTION,
				promptSnippet: `${COMMENTS_ASK}: ask the user something on a pin of what they have open`,
				parameters: ASK_PARAMETERS,
				exposure: "deferred",
				async execute(_callId, params) {
					const r = commentsAsk(bridge, params);
					return { content: [{ type: "text", text: r.text }], details: {}, ...(r.isError ? { isError: true } : {}) } as never;
				},
			}),
		);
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
