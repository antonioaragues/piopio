/**
 * piopio-todos: a checklist the agent keeps for multi-step work (docs/spec/05-build §4). The list lives in the
 * tool call's arguments, so it follows the session's branches; Piopio shows the latest one in the inspector.
 *
 * Models forget to send it again (2026-12-15: DeepSeek Flash wrote 5 steps, did them all over 60 requests and never
 * updated it, so the inspector said "0 of 5" to the end). Two hidden notes remind it, and cost nothing to a model
 * that keeps its list:
 * - during a long turn, after `REMIND_AFTER` requests without the list while steps are open (once per such stretch);
 * - before it finishes, when steps are still open and it hasn't sent the list in its last requests (once per message).
 */
import { defineTool, type ExtensionContext, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export type TodoStatus = "pending" | "in_progress" | "waiting" | "done";
export type Todo = { text: string; detail?: string; status: TodoStatus };

/** Requests without the list, while steps are open, before a reminder in the middle of a turn. */
export const REMIND_AFTER = 8;
/** Before finishing, a list sent in the last this-many requests is taken as current. */
const FRESH = 2;
export const TODO_REMINDER = "piopio.todo-reminder";

const open = (list: readonly Todo[] | undefined) => (list ?? []).filter((t) => t.status !== "done");
const listed = (list: readonly Todo[]) => list.map((t) => `- [${t.status}] ${t.text}`).join("\n");

/** The note in the middle of a turn. */
export function midTurnReminder(list: readonly Todo[], requests: number): string {
	return `[Piopio] Your checklist hasn't changed in your last ${requests} steps and still shows ${open(list).length} of ${list.length} not done:\n${listed(list)}\nWhen you finish a step or start another, call todo with the whole list so the user sees where you are. Don't mention this note.`;
}

/** The note before finishing. */
export function finishReminder(list: readonly Todo[]): string {
	return `[Piopio] Before you finish: your checklist still shows ${open(list).length} of ${list.length} not done:\n${listed(list)}\nCall todo once with the whole list as it stands now: mark what you did "done", drop steps you decided against, and leave pending only what is really still to do. Then end your turn as you were going to. Don't mention this note.`;
}

/** The last list the agent sent in a branch's entries, if any. */
export function todosFrom(entries: readonly { type: string; message?: { role?: string; content?: unknown } }[]): Todo[] | undefined {
	for (let i = entries.length - 1; i >= 0; i--) {
		const list = sentIn(entries[i]!.message);
		if (list) return list;
	}
	return undefined;
}

/** The list a model message sent with todo, if it did (the last call, if more than one). */
function sentIn(message: { role?: string; content?: unknown } | undefined): Todo[] | undefined {
	if (message?.role !== "assistant" || !Array.isArray(message.content)) return undefined;
	const calls = (message.content as { type: string; name?: string; arguments?: { items?: unknown } }[]).filter((b) => b.type === "toolCall" && b.name === "todo");
	const items = calls.at(-1)?.arguments?.items;
	return Array.isArray(items) ? (items as Todo[]) : undefined;
}

export function todosExtension(): ExtensionFactory {
	return (pi) => {
		let list: Todo[] | undefined;
		/** Requests since the agent last sent the list, and since the last reminder in the middle of a turn. */
		let since = 0;
		let sinceReminder = 0;
		/** The note before finishing went out in this run (one per message, so it can't loop). */
		let checked = false;
		const restore = (ctx: ExtensionContext) => {
			list = todosFrom(ctx.sessionManager.getBranch() as never);
			since = 0;
			sinceReminder = 0;
		};
		pi.on("session_start", (_e, ctx) => restore(ctx));
		pi.on("session_tree", (_e, ctx) => restore(ctx));
		pi.on("before_agent_start", () => {
			checked = false;
			return undefined;
		});
		const note = (event: { entries?: unknown[] }, text: string) => ({ entries: [...(event.entries ?? []), { type: "custom_message", customType: TODO_REMINDER, content: text, display: false }] });

		pi.on("turn_end", (event) => {
			const sent = sentIn(event.message as never);
			if (sent) {
				list = sent;
				since = sinceReminder = 0;
				return undefined;
			}
			since++;
			sinceReminder++;
			// Only while the turn goes on (it called tools): a turn that ends gets the note before finishing instead.
			if (event.toolResults.length === 0 || open(list).length === 0 || sinceReminder < REMIND_AFTER) return undefined;
			sinceReminder = 0;
			return note(event, midTurnReminder(list!, since)) as never;
		});

		pi.on("agent_before_settle", (event) => {
			if (checked || event.outcome !== "completed" || open(list).length === 0 || since < FRESH) return undefined;
			checked = true;
			return { ...note(event, finishReminder(list!)), continue: true } as never;
		});

		pi.registerTool(
			defineTool({
				name: "todo",
				label: "Todo list",
				description:
					"Keep a short checklist for work with several steps. Send the whole list every time (it replaces the previous one): when you start, and whenever an item starts, waits on a background task, or is done. Keep at most one item in_progress (or waiting when paused on a background build/task). Each item is a short title plus, optionally, one sentence of detail on what it covers. Optionally include a short present-participle focus phrase for what you are doing right now. Skip it for one-step tasks.",
				promptSnippet: "todo: keep a checklist for multi-step work",
				parameters: Type.Object({
					focus: Type.Optional(Type.String({ description: "Optional short present-participle phrase describing what you are working on right now (3–8 words)." })),
					items: Type.Array(
						Type.Object({
							text: Type.String({ description: "The step's title: what to do, in a few words." }),
							detail: Type.Optional(Type.String({ description: "One sentence on what the step covers or produces." })),
							status: Type.Union([Type.Literal("pending"), Type.Literal("in_progress"), Type.Literal("waiting"), Type.Literal("done")]),
						}),
					),
				}),
				async execute(_toolCallId, params) {
					const done = params.items.filter((t) => t.status === "done").length;
					const current = params.items.find((t) => t.status === "in_progress") ?? params.items.find((t) => t.status === "waiting");
					const state = current?.status === "waiting" ? "Waiting" : "In progress";
					const text = `${done} of ${params.items.length} done${current ? `. ${state}: ${current.text}` : ""}.`;
					return { content: [{ type: "text", text }], details: { todos: params.items, ...(params.focus ? { focus: params.focus } : {}) } };
				},
			}),
		);
	};
}
