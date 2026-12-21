/**
 * Decisions (docs/spec/57 PP6, §4, §5.5): one shape for everything that waits for you, read by Home's Waiting on you,
 * notifications and the phone alike. index.ts spreads the methods and the event in; the engine's side is
 * packages/engine/src/decisions.ts. A factory's gates are the first source (56 SF29).
 */
import { Type, type Static, type TSchema } from "typebox";
import { literals, named } from "./schema-kit.js";

export const DecisionAnswer = named("DecisionAnswer", Type.Object({
	id: Type.String(),
	label: Type.String(),
	/** `allow` goes ahead, `deny` stops or refuses, `other` neither (Edit, Send back). */
	role: literals("allow", "deny", "other"),
	/** Whether the answer carries your words: an edited brief, what should change. */
	note: Type.Optional(literals("optional", "required")),
	/** Safe to give from a glance (a notification, the phone, Home's row) without opening the decision. */
	phone: Type.Boolean(),
	/** What must have been opened before it's offered (a gate's evidence, 56 SF29). */
	needsOpen: Type.Optional(Type.Array(Type.String())),
}));
export type DecisionAnswer = Static<typeof DecisionAnswer>;

/** One field's value, by its kind: `text` for a line or a text, `people`, or `when`. */
export const DecisionFieldValue = named("DecisionFieldValue", Type.Object({
	text: Type.Optional(Type.String()),
	people: Type.Optional(Type.Array(Type.String())),
	when: Type.Optional(Type.Object({ start: Type.String(), end: Type.String(), allDay: Type.Optional(Type.Boolean()) })),
}));
export type DecisionFieldValue = Static<typeof DecisionFieldValue>;

/** A part of what a call would send or write (docs/spec/59 §4.1): an email's To, its subject, an event's time. */
export const DecisionField = named("DecisionField", Type.Object({
	/** "to", "subject", "body", "when". */
	id: Type.String(),
	/** "To". */
	label: Type.String(),
	kind: literals("line", "text", "people", "when"),
	value: DecisionFieldValue,
	/** What it is now, when the call changes it (an event moved). */
	was: Type.Optional(DecisionFieldValue),
}));
export type DecisionField = Static<typeof DecisionField>;

export const Decision = named("Decision", Type.Object({
	/** "<source kind>:…": the source the answer goes back to. */
	id: Type.String(),
	source: Type.Object({
		kind: literals("conversation", "agent", "factory"),
		/** What it's about: a conversation, an agent, a factory job's id. */
		ref: Type.String(),
		/** "Issue to PR in shop". */
		title: Type.String(),
		place: literals("mac", "cloud"),
	}),
	kind: literals("approval", "question", "plan", "confirm", "select", "input", "gate"),
	title: Type.String(),
	/** The short line a notification may show. */
	line: Type.String(),
	content: Type.Object({
		type: literals("command", "text", "steps", "choices", "evidence"),
		/** All of it, as plain text: what a screen that doesn't draw `fields` shows. */
		body: Type.String(),
		where: Type.Optional(Type.String()),
		/** An email, an event or a message, field by field, whole (docs/spec/59 WC1, WC2). */
		fields: Type.Optional(Type.Array(DecisionField)),
	}),
	/** Over the kind, the source, the content and the answers, as the Mac holds them: an answer is for exactly this. */
	hash: Type.String(),
	answers: Type.Array(DecisionAnswer),
	at: Type.String(),
	expiresAt: Type.Optional(Type.String()),
}));
export type Decision = Static<typeof Decision>;

export const DecisionAnswerResult = named("DecisionAnswerResult", Type.Object({
	/** `taken`; `already` answered (elsewhere, or it moved on); `changed`, with what waits now; `expired`. */
	result: literals("taken", "already", "changed", "expired"),
	decision: Type.Optional(Decision),
	/** A side offer's New conversation or a proposal's Start: the conversation it opened. */
	ref: Type.Optional(Type.Object({ kind: literals("build", "thread", "agent"), id: Type.String(), conversationId: Type.Optional(Type.String()) })),
	/** After the third New conversation in a row: offer "Always start a new one" (24 SCQ3). */
	askAlways: Type.Optional(Type.Boolean()),
}));
export type DecisionAnswerResult = Static<typeof DecisionAnswerResult>;

export const decisionMethods = {
	/** Everything that waits for you, oldest first. */
	"decisions.list": { params: Type.Object({}), result: Type.Object({ decisions: Type.Array(Decision) }) },
	/** One decision as it waits now, read afresh; nothing when it was answered or is gone. */
	"decisions.get": { params: Type.Object({ id: Type.String() }), result: Type.Object({ decision: Type.Optional(Decision) }) },
	/**
	 * Your answer: for the content you were shown (`hash`), with a note where the answer takes one. Two edits ride
	 * along with an answer that goes ahead: a plan's steps as you changed them (`plan`), and an agent's call with the
	 * arguments you changed (`args`).
	 */
	"decisions.answer": {
		params: Type.Object({
			decision: Type.String(),
			answer: Type.String(),
			hash: Type.String(),
			note: Type.Optional(Type.String()),
			plan: Type.Optional(Type.Object({ summary: Type.String(), steps: Type.Array(Type.String()) })),
			args: Type.Optional(Type.Unknown()),
		}),
		result: DecisionAnswerResult,
	},
} satisfies Record<string, { params: TSchema; result: TSchema }>;

export const decisionNotifications = {
	/** What waits for you changed: how many now, the new ones (notify once each), and the ones gone (withdraw theirs). */
	"decisions.changed": Type.Object({
		count: Type.Integer(),
		added: Type.Array(Decision),
		gone: Type.Array(Type.String()),
		/** Still waiting after `days` days: notify again (a factory job's reminder, 56 SF22). */
		reminded: Type.Optional(Type.Object({ decisions: Type.Array(Decision), days: Type.Integer() })),
	}),
} satisfies Record<string, TSchema>;
