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
	/** The user may change it before allowing it (59 WC4). */
	editable: Type.Optional(Type.Boolean()),
	/** Who changed it since it was asked, and `asked`: what it said then (59 WC6, WC7). */
	changedBy: Type.Optional(literals("you", "piopio")),
	asked: Type.Optional(DecisionFieldValue),
}));
export type DecisionField = Static<typeof DecisionField>;

/** A field's new value (59 §4.2). */
export const DecisionFieldEdit = named("DecisionFieldEdit", Type.Object({ id: Type.String(), value: DecisionFieldValue }));
export type DecisionFieldEdit = Static<typeof DecisionFieldEdit>;

/** Something that waits, asked about in a message (59 §4.5): a decision by its id, or anything else as its text. */
export const AboutWaiting = named("AboutWaiting", Type.Object({ id: Type.String(), title: Type.String(), text: Type.Optional(Type.String()) }));
export type AboutWaiting = Static<typeof AboutWaiting>;

/** What became of an answered call (59 WC14): `doing` until its result, `unknown` when the engine can't know it. */
export const DecisionProgress = named("DecisionProgress", Type.Object({
	state: literals("doing", "done", "failed", "unknown", "declined"),
	/** "Sending an email to ana@example.com…", "Sent an email to …", "Didn't send the email to …: why". */
	line: Type.String(),
}));
export type DecisionProgress = Static<typeof DecisionProgress>;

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
		/** Why part of it can't be changed here, and where it can: "Its text has formatting: change it in Outlook." */
		locked: Type.Optional(Type.String()),
		/** Changed since it was asked: `fields` say what (59 WC6). */
		revision: Type.Optional(Type.Object({ by: literals("you", "piopio"), at: Type.String(), /** The conversation Piopio changed it in. */ conversation: Type.Optional(Type.String()) })),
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
	/** For a call: what's happening with it now; its end comes in `decisions.finished` (59 WC14). */
	progress: Type.Optional(DecisionProgress),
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
	/**
	 * Changes what waits before it's answered (59 §4.2): only the fields given, or back to what was asked (`null`). For the
	 * content you were shown (`hash`); `taken` comes with the decision as it waits now, and its new hash.
	 */
	"decisions.revise": {
		params: Type.Object({ decision: Type.String(), hash: Type.String(), fields: Type.Union([Type.Array(DecisionFieldEdit), Type.Null()]) }),
		result: DecisionAnswerResult,
	},
} satisfies Record<string, { params: TSchema; result: TSchema }>;

export const decisionNotifications = {
	/** A call you allowed ended, or its end can't be known. */
	"decisions.finished": Type.Object({ id: Type.String(), progress: DecisionProgress }),
	/** What waits for you changed: how many now, the new ones (notify once each), and the ones gone (withdraw theirs). */
	"decisions.changed": Type.Object({
		count: Type.Integer(),
		added: Type.Array(Decision),
		gone: Type.Array(Type.String()),
		/** Still waiting after `days` days: notify again (a factory job's reminder, 56 SF22). */
		reminded: Type.Optional(Type.Object({ decisions: Type.Array(Decision), days: Type.Integer() })),
	}),
} satisfies Record<string, TSchema>;
