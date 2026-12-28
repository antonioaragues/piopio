/**
 * Side conversations (docs/spec/24): a conversation gives a different subject its own conversation, linked to this
 * one, which works beside it and reports back with a note. Started when you ask for separate work (or by hand with
 * /side); offered as a card when you bring up something unrelated (`side_offer`, SD3) and proposed as a card for a
 * follow-up Piopio notices (`side_propose`); followed with `side_send`, `side_read` and `side_stop`. Notes come back
 * as `[Side]` messages. A message about something else while a turn runs can move the work in progress to a side
 * conversation that carries it on (`side_handoff`, SD4).
 */
import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { CoordinatorRequest } from "@piopio/protocol";
import { Type } from "typebox";
import { promptSection, type PromptEvent } from "./prompt-sections.js";

/** Messages that are notes to the conversation (reports, the board, automations, pull requests), not the user's own words. */
export const NOTE_PREFIX = /^\[(Side|Task|Board|Routine|Automation|PR)\]/;

/** One of this conversation's side conversations, as its context lists it. */
export type SideLine = { id: string; title: string; state: string; branch?: string; line?: string };

/** How this conversation treats a new subject (Settings › Conversations, docs/spec/24 §6). */
export type SideSettings = { onUnrelated: "ask" | "start" | "off"; propose: boolean };

export interface SideBridge {
	/** Starts one, with the brief as its first message; why it can't, as an error. */
	start(input: { title: string; brief: string; workOn?: "worktree" | "here"; project?: string; context?: "fresh" | "copy" }, callId?: string): Promise<SideLine>;
	/**
	 * Moves the work in progress to a side conversation that goes on from a copy of this one (SD4); refused unless the
	 * user wrote during this turn (`steered`: their words reached the model mid-turn). `endTurn` when their message is
	 * still queued: this turn ends and it comes next.
	 */
	handoff(callId: string, input: { title: string; remaining: string }, steered: boolean): Promise<{ text: string; endTurn: boolean }>;
	/** What the user sent while this turn runs that the model hasn't read yet (queued for after it). */
	queued(): Promise<string[]>;
	/** Leaves the offer card (New conversation · Do it here) for this tool call. */
	offer(callId: string, input: { title: string; brief?: string; project?: string }): Promise<string>;
	/** Leaves a proposal card (Start · Dismiss) for this tool call. */
	propose(callId: string, input: { title: string; brief: string; why: string; project?: string }): Promise<string>;
	dismiss(id: string): Promise<string>;
	settings(): SideSettings;
	send(id: string, message: string): Promise<string>;
	read(id: string, from?: number): Promise<string>;
	stop(id: string): Promise<string>;
	/** This conversation's side conversations now, for each turn's context. */
	list(): SideLine[];
	/** Set in a project's coordinator (docs/spec/61): its record, and starting threads for what's in it. */
	coordinator?: CoordinatorBridge;
}

/** A coordinator's record as its tools and its context use it (tools/coordinator.ts). */
export interface CoordinatorBridge {
	/** False once you removed the coordinator while its conversation was open. */
	active(): boolean;
	askFirst(): boolean;
	/** Open requests and the last closed ones, oldest first. */
	requests(): readonly CoordinatorRequest[];
	add(words: string): Promise<CoordinatorRequest>;
	update(id: string, change: { state?: CoordinatorRequest["state"]; decision?: string }): Promise<CoordinatorRequest>;
	/** A finished thread's work, checked: Threads says so, and how, until the thread goes on. */
	checked(id: string, how: string): Promise<string>;
	/** Starts a thread for an open request, or leaves a card for it when you want to be asked first. */
	start(input: { title: string; brief: string; request: string; workOn?: "worktree" | "here" }, callId: string): Promise<{ started: SideLine } | { asked: true }>;
}

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], details: {}, ...(isError ? { isError: true } : {}) });

/** What the model is told (docs/spec/24 §3, §5), with this conversation's side conversations. */
export function sidePrompt(lines: readonly SideLine[], settings: SideSettings = { onUnrelated: "off", propose: false }, canHandOff = true): string {
	const unrelated =
		settings.onUnrelated === "ask"
			? `\n- When the user's message is a new task (see below), your first action is side_offer with a short title and, as its brief, the part of their words that is the new task; then stop and wait. Don't read files or start the work first. They choose New conversation, or Do it here (then you do it here).`
			: settings.onUnrelated === "start"
				? `\n- When the user's message is a new task (see below), your first action is side_start with a title and a brief; tell them in a line that it started, and go on with anything else they asked.`
				: "";
	// Tuned on the replay set (docs/spec/24 SD3, test/replay/side-offers.json): the same project isn't the same subject.
	const newTask = settings.onUnrelated === "off" ? "" : `\n- Before you do anything else in a turn, decide whether the user's latest message is a new task. It is when it brings up a different subject from the one this conversation has been working on (another feature, screen, bug, document or idea, even in the same project or app) and asks you to do something about it: build or fix it, but also look into it, discuss it, rethink it, plan it or design options for it. A fresh conversation would do it just as well from their words alone, because it builds on nothing done, found or decided here. New tasks look like: in a conversation fixing the sidebar, "also, the export button does nothing"; after finishing the settings page, "let's build the onboarding now"; in the middle of a refactor, "I saw this article about caching, could we use it?"; after a commit, "the dark mode colors look washed out, can we rethink them?". Decide from their message and this conversation alone; don't open files or run anything to decide. Then ${settings.onUnrelated === "start" ? "side_start" : "side_offer"} is the very first thing in your answer, with no text before it.
- It stays when it carries on this conversation's subject: a correction, feedback on what was just built or shown, a question about what was just said or done, the next step or iteration of the same work, going ahead with what was just investigated or proposed ("ok, do it", "yes, build A"), or an answer to your question. So does anything that points at what happened here ("like this run", "the one you just made"). A question ("can I…?", "why…?", "what is…?") stays: answer it, and if the answer turns into work on another subject, offer then.
- When it's truly unclear, it stays: a wrong offer stops the user, a wrong stay only makes this conversation a little longer.`;
	// SD4: a message about something else while a turn runs.
	const handoff = settings.onUnrelated === "off" || !canHandOff ? "" : `\n- The user may write while you work. Their message comes to you in a tool result, quoted and queued for after this turn, or as their message right away when they steer. Decide by the same rule whether it's a new task. If it is, and what you're doing isn't finished, call side_handoff with a title for the work in progress and what's left of it: that work moves to a side conversation that goes on from a copy of this one, and you answer the user's new message here. If it isn't (a correction, a question about the work, more of the same), carry on: a queued message comes after this turn, a steered one you take in now.`;
	const propose = settings.propose
		? `\n- When you notice work outside what the user asked (a fix spotted in passing, the follow-up your own answer recommends), leave it as a card with side_propose: a title, a brief, and why in one line. At most three per turn, none twice, never for what you're about to do anyway. Work that only acts on what this conversation just found (the fix for what you just diagnosed) isn't proposed away: ask about it here instead. side_dismiss withdraws a proposal that went stale.`
		: "";
	const rules = `- A side conversation is a conversation of its own, linked to this one, for a task of its own. It works beside this one and reports back.
- Start one with side_start when the user asks for separate work in their message ("do that in its own conversation", "in the background", "in parallel", "separately"), or by /side. Give a short title and a brief: what to do, which files or area, and what done looks like, in your own words. The new conversation knows nothing of this one; don't write "as discussed". It can read this conversation with read_conversation if it needs the background.${unrelated}${newTask}${handoff}${propose}
- A piece of the task at hand is never a side conversation, however large: searching widely, the independent parts of one change, testing or reviewing what was just built. Do those here (a wide search can go to task, which only reads).${lines.length ? `
- Messages that start with [Side] are reports from your side conversations, not the user. A report isn't proof: before telling the user something is done, check it with side_read (or the diff on its branch). When a report unblocks a step of what the user asked you here, carry on with it and say so in a line; otherwise report in a line or two. Start nothing the user didn't ask for.
- side_send writes to one that has the context instead of starting another; side_stop stops its running turn. Its branch isn't in this checkout until the user merges it; merge only on their word.
Side conversations now:\n${lines.map((l) => `- ${l.id}: ${l.title} · ${l.state}${l.branch ? ` · ${l.branch}` : ""}${l.line ? ` · ${l.line}` : ""}`).join("\n")}` : ""}`;
	return rules;
}

/**
 * `handoff` off (a coding agent's, 31 CA12): no side_handoff, which needs the agent's own tool results to hear what
 * the user wrote while it works.
 */
/** The tools for side conversations that exist: declared once this conversation has one (or a proposal). */
export const MANAGE = ["side_send", "side_read", "side_stop", "side_dismiss", "side_checked"];

export function sideExtension(bridge: SideBridge, options: { handoff?: boolean } = {}): ExtensionFactory {
	const handoff = options.handoff ?? true;
	return (pi) => {
		pi.on("before_agent_start", (event) => {
			promptSection(event as unknown as PromptEvent, "side-conversations", sidePrompt(bridge.list(), bridge.settings(), handoff));
			return undefined;
		});
		// The user's words during this run (SD4): a second user message is one they steered in; a queued one is quoted
		// once, on the next tool result, so the model can hand the work in progress off for it.
		let users = 0;
		const quoted = new Set<string>();
		pi.on("agent_start", () => {
			users = 0;
			quoted.clear();
			return undefined;
		});
		pi.on("message_start", (event) => {
			const m = (event as { message?: { role?: string; content?: unknown } }).message;
			const words = typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? (m.content as { type?: string; text?: string }[]).filter((c) => c.type === "text").map((c) => c.text ?? "").join("") : "";
			if (m?.role === "user" && !NOTE_PREFIX.test(words)) users++;
			return undefined;
		});
		pi.on("tool_result", async (event) => {
			if (!handoff || bridge.settings().onUnrelated === "off" || event.toolName === "side_handoff") return undefined;
			const fresh = (await bridge.queued().catch(() => [])).filter((t) => !quoted.has(t));
			if (!fresh.length) return undefined;
			for (const t of fresh) quoted.add(t);
			const quote = fresh.map((t) => `“${t.length > 600 ? `${t.slice(0, 599)}…` : t}”`).join("\n");
			const note = `[The user wrote while you work. It's queued and comes to you after this turn:\n${quote}\nIf it's a new task and what you're doing isn't finished, call side_handoff now. Otherwise carry on, and don't mention this note.]`;
			return { content: [...event.content, { type: "text" as const, text: note }] };
		});
		const thenBring = bringing(pi, bridge);
		pi.registerTool(
			defineTool({
				name: "side_start",
				label: "Side conversation",
				description: "Start a side conversation: a conversation of its own, linked to this one, for a task of its own the user asked to be done separately. It starts at once and reports back here when it's done or needs the user. Returns its id.",
				promptSnippet: "side_start: give a separate task its own linked conversation",
				parameters: Type.Object({
					title: Type.String({ description: "A few words: what it's for" }),
					brief: Type.String({ description: "What to do, where, and what done looks like; it knows nothing of this conversation" }),
					workOn: Type.Optional(Type.Union([Type.Literal("worktree"), Type.Literal("here")], { description: "In a git project: its own worktree (default when it will change files) or this folder" })),
					project: Type.Optional(Type.String({ description: "Another of the user's projects, by name, when the task is plainly about it" })),
				}),
				async execute(callId, params) {
					return run(async () => {
						const s = await thenBring(bridge.start(params, callId));
						return `Started ${s.id} “${s.title}”${s.state === "queued" ? " (queued: others are running)" : ""}${s.branch ? ` on ${s.branch}` : ""}. Tell the user in a line; its report comes back here.`;
					});
				},
			}),
		);
		if (handoff) pi.registerTool(
			defineTool({
				name: "side_handoff",
				label: "Hand off to a side conversation",
				description: "The user wrote about something else while you work: move the work in progress to a side conversation that goes on from a copy of this conversation, with what's left of it, and answer their new message here. Only for a message they sent during this turn.",
				promptSnippet: "side_handoff: move the work in progress to a side conversation",
				parameters: Type.Object({
					title: Type.String({ description: "A few words: the work in progress" }),
					remaining: Type.String({ description: "What's left of it: the steps still to do and what done looks like" }),
				}),
				async execute(callId, params) {
					try {
						const done = await thenBring(bridge.handoff(callId, params, users > 1));
						return { ...text(done.text), ...(done.endTurn ? { terminate: true } : {}) };
					} catch (error) {
						return text((error as Error).message, true);
					}
				},
			}),
		);
		pi.registerTool(
			defineTool({
				name: "side_offer",
				label: "Offer a side conversation",
				description: "Offer to give a new task its own conversation: shows a card where the user chooses New conversation or Do it here. Call it first, before any work; then end your turn. The card asks: don't restate its choices or add questions of your own.",
				promptSnippet: "side_offer: offer a new task its own conversation",
				parameters: Type.Object({
					title: Type.String({ description: "A few words: the new task" }),
					brief: Type.Optional(Type.String({ description: "The part of the user's words that is the new task; default their whole message" })),
					project: Type.Optional(Type.String({ description: "Another of the user's projects, by name, when the task is plainly about it" })),
				}),
				async execute(callId, params) {
					return run(() => bridge.offer(callId, params));
				},
			}),
		);
		followTools(pi, bridge, thenBring);
	};
}

/** A tool's work as its result: why it couldn't, as an error the model reads. */
export const run = async (work: () => Promise<string>) => {
	try {
		return text(await work());
	} catch (error) {
		return text((error as Error).message, true);
	}
};

/**
 * The tools for side conversations that exist (MANAGE) wait until this one has one, or a proposal: from then on they're
 * declared, for the next model call (performance plan 2026-12). Returns what a tool that may make the first one wraps
 * its work in.
 */
export function bringing(pi: Parameters<ExtensionFactory>[0], bridge: SideBridge): <T>(work: Promise<T>) => Promise<T> {
	const bring = () => {
		if (!bridge.list().length) return;
		const active = pi.getActiveTools();
		const known = new Set(pi.getAllTools().map((t) => t.name));
		const missing = MANAGE.filter((name) => known.has(name) && !active.includes(name));
		if (missing.length) pi.setActiveTools([...active, ...missing]);
	};
	pi.on("before_agent_start", () => {
		bring();
		return undefined;
	});
	return async (work) => {
		const out = await work;
		bring();
		return out;
	};
}

/** Proposing a side conversation, and following the ones that exist: a coordinator's threads too (tools/coordinator.ts). */
export function followTools(pi: Parameters<ExtensionFactory>[0], bridge: SideBridge, thenBring: <T>(work: Promise<T>) => Promise<T>): void {
	pi.registerTool(
		defineTool({
			name: "side_propose",
			label: "Propose a side conversation",
			description: "Leave a card proposing a follow-up you noticed, outside what the user asked: they may start it, as its own conversation, or dismiss it. It expires in a week. Returns at once.",
			promptSnippet: "side_propose: propose a follow-up as a card",
			parameters: Type.Object({
				title: Type.String({ description: "A few words" }),
				brief: Type.String({ description: "What to do, where, and what done looks like; it knows nothing of this conversation" }),
				why: Type.String({ description: "One line: why it's worth doing" }),
				project: Type.Optional(Type.String({ description: "Another of the user's projects, by name, when it's plainly about it" })),
			}),
			async execute(callId, params) {
				return run(() => thenBring(bridge.propose(callId, params)));
			},
		}),
	);
	pi.registerTool(
		defineTool({
			name: "side_dismiss",
			exposure: "deferred",
			label: "Withdraw a proposal",
			description: "Withdraw a proposal you made with side_propose that went stale (done here after all, or replaced by a better one), by its id.",
			promptSnippet: "side_dismiss: withdraw a stale proposal",
			parameters: Type.Object({ id: Type.String() }),
			async execute(_id, params) {
				return run(() => bridge.dismiss(params.id));
			},
		}),
	);
	pi.registerTool(
		defineTool({
			name: "side_send",
			exposure: "deferred",
			label: "Message a side conversation",
			description: "Write to one of this conversation's side conversations: a follow-up, a correction, more context. Queued if it's busy.",
			promptSnippet: "side_send: write to a side conversation",
			parameters: Type.Object({ id: Type.String(), message: Type.String() }),
			async execute(_id, params) {
				return run(() => bridge.send(params.id, params.message));
			},
		}),
	);
	pi.registerTool(
		defineTool({
			name: "side_read",
			exposure: "deferred",
			label: "Read a side conversation",
			description: "One of this conversation's side conversations: its state, branch, changed files and last answer, as text. Long answers are cut; `from` reads on.",
			promptSnippet: "side_read: read a side conversation",
			parameters: Type.Object({ id: Type.String(), from: Type.Optional(Type.Number({ description: "A character offset in its last answer" })) }),
			async execute(_id, params) {
				return run(() => bridge.read(params.id, params.from));
			},
		}),
	);
	pi.registerTool(
		defineTool({
			name: "side_stop",
			exposure: "deferred",
			label: "Stop a side conversation",
			description: "Stop the running turn of one of this conversation's side conversations.",
			promptSnippet: "side_stop: stop a side conversation's turn",
			parameters: Type.Object({ id: Type.String() }),
			async execute(_id, params) {
				return run(() => bridge.stop(params.id));
			},
		}),
	);
}
