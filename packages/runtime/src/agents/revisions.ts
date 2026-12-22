/**
 * Changing what waits for the user before it's allowed (docs/spec/59 WC4, WC6–WC8): which values are good, how a change
 * reads in the card's words, how it goes back into the call's arguments, and how the asker is told. Pure functions, for
 * the engine, the agents and the cloud alike.
 */
import type { ApprovalAsk, DecisionField, DecisionFieldEdit, DecisionFieldValue } from "@piopio/protocol";
import { everyone, excerpt, valueText, whenText, whole } from "./call-words.js";

export type ChangedBy = NonNullable<DecisionField["changedBy"]>;

/** An edit with who made it, when what waits has both yours and Piopio's (59 WC11). */
export type MadeEdit = DecisionFieldEdit & { by?: ChangedBy };

/** A value the field can't take; its message is for the user. */
export class BadEdit extends Error {}

/** Marks the fields the user may change. */
export function editable(fields: DecisionField[], ids: readonly string[]): DecisionField[] {
	return fields.map((f) => (ids.includes(f.id) ? { ...f, editable: true } : f));
}

const REQUIRED = new Set(["to", "attendees", "title", "text"]);
/** "ana@example.com" or "Ana Ruiz <ana@example.com>". */
export const addressOf = (person: string): string => (/<([^<>]+)>\s*$/.exec(person)?.[1] ?? person).trim();
const isAddress = (person: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(addressOf(person));

const sameValue = (a: DecisionFieldValue, b: DecisionFieldValue) => valueKey(a) === valueKey(b);
const valueKey = (v: DecisionFieldValue) => JSON.stringify(v.when ? [v.when.start, v.when.end, Boolean(v.when.allDay)] : v.people ? v.people : (v.text ?? ""));

/** Whether both show the same content; a field with nothing in it counts as no field. */
export function sameValues(a: readonly DecisionField[] = [], b: readonly DecisionField[] = []): boolean {
	const filled = (fields: readonly DecisionField[]) =>
		fields.filter((f) => f.value.when || f.value.people?.length || f.value.text).map((f) => `${f.id}=${valueKey(f.value)}`).sort().join("\n");
	return filled(a) === filled(b);
}

/** The edits that change something in `fields`, cleaned; throws `BadEdit` for one that can't be. */
export function checkedEdits(fields: readonly DecisionField[], edits: readonly MadeEdit[]): MadeEdit[] {
	const out: MadeEdit[] = [];
	for (const { id, value, by } of edits) {
		const f = fields.find((x) => x.id === id);
		if (!f?.editable) throw new BadEdit(`${f?.label ?? "That"} can't be changed here.`);
		let clean: DecisionFieldValue;
		if (f.kind === "when") {
			const w = value.when;
			const start = Date.parse(w?.start ?? "");
			const end = Date.parse(w?.end ?? "");
			if (!w || Number.isNaN(start) || Number.isNaN(end)) throw new BadEdit(`${f.label} needs a start and an end.`);
			if (Boolean(w.allDay) !== Boolean(f.value.when?.allDay)) throw new BadEdit("Whether it lasts all day can't be changed here.");
			if (end <= start) throw new BadEdit("The end has to be after the start.");
			clean = { when: { start: w.start, end: w.end, ...(f.value.when?.allDay !== undefined ? { allDay: f.value.when.allDay } : {}) } };
		} else if (f.kind === "people") {
			const people = [...new Set((value.people ?? []).map((p) => p.trim()).filter(Boolean))];
			const bad = people.find((p) => !isAddress(p) && !f.value.people?.includes(p));
			if (bad) throw new BadEdit(`“${bad}” isn't an email address.`);
			if (!people.length && REQUIRED.has(id)) throw new BadEdit(`${f.label} needs at least one person.`);
			clean = { people };
		} else {
			const text = f.kind === "line" ? (value.text ?? "").replace(/\s+/g, " ").trim() : (value.text ?? "");
			if (!text.trim() && REQUIRED.has(id)) throw new BadEdit(`${f.label} can't be empty.`);
			clean = { text };
		}
		if (!sameValue(clean, f.value)) out.push({ id, value: clean, ...(by ? { by } : {}) });
	}
	return out;
}

/** The card with these edits: its fields, and its sentence, which names who and what (WC7: each keeps what was asked). */
export function revisedAsk(ask: ApprovalAsk, edits: readonly MadeEdit[], by: ChangedBy): ApprovalAsk {
	const before = ask.fields ?? [];
	// An event's change shows what the event is now (`was`); one that starts changing gets it too.
	const change = before.some((f) => f.was);
	const fields = whole(
		before.map((f) => {
			const edit = edits.find((e) => e.id === f.id);
			if (!edit) return f;
			return { ...f, value: edit.value, asked: f.value, changedBy: edit.by ?? by, ...(change && !f.was ? { was: f.value } : {}) };
		}),
	);
	const people = (all: readonly DecisionField[], id: string) => all.find((f) => f.id === id)?.value.people ?? [];
	const reach = (all: readonly DecisionField[]) => everyone({ to: people(all, "to"), cc: people(all, "cc"), bcc: people(all, "bcc") });
	const swaps: [string, string][] = [
		[reach(before), reach(fields)],
		[people(before, "to").join(", "), people(fields, "to").join(", ")],
	];
	const out: ApprovalAsk = { ...ask, fields };
	for (const f of before) {
		const now = fields.find((x) => x.id === f.id)!;
		if (now === f) continue;
		const [old, next] = [valueText(f.value), valueText(now.value)];
		// A field the event's change didn't touch isn't what its sentence says is changing.
		if (!(change && !f.was) && f.id !== "to" && f.id !== "cc" && f.id !== "bcc" && f.kind !== "text") swaps.push([old, next]);
		if (f.id === "subject" || f.id === "title") {
			if (out.heading === old) out.heading = next;
		} else if (f.kind === "text") {
			if (out.text === excerpt(old)) out.text = excerpt(next);
		} else if (old && out.text) out.text = out.text.replace(old, () => next);
	}
	const reworded = (s: string) => {
		for (const [old, next] of swaps) if (old && old !== next && s.includes(`**${old}**`)) s = s.replace(`**${old}**`, () => `**${next}**`);
		return s;
	};
	return { ...out, question: reworded(out.question), done: reworded(out.done), notDone: reworded(out.notDone) };
}

/** The call with these edits. Every tool names its arguments as its fields, but an event's time and a forward's text. */
export function changedArgs(tool: string, args: Record<string, unknown>, edits: readonly DecisionFieldEdit[]): Record<string, unknown> {
	const out = { ...args };
	for (const { id, value } of edits) {
		if (value.when) {
			out.start = value.when.start;
			out.end = value.when.end;
		} else if (value.people) {
			// No copies is no argument; an address goes without its name.
			if (value.people.length) out[id] = value.people.map(addressOf);
			else delete out[id];
		} else out[id === "body" && /(^|_)forward$/.test(tool) ? "forwardText" : id] = value.text ?? "";
	}
	return out;
}

/** What the asker is told with the call's result (WC8), so it doesn't go on with its own version. */
export function changesNote(ask: ApprovalAsk): string | undefined {
	const changed = (ask.fields ?? []).filter((f) => f.changedBy);
	if (!changed.length) return undefined;
	const names = changed.map((f) => (f.id === "attendees" ? "who is invited" : `“${f.label}”`));
	const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
	return `[The user changed ${list} before allowing this, and it was done their way:\n${changed.map((f) => `${f.label}: ${valueText(f.value) || "(empty)"}`).join("\n")}]`;
}

/** While it runs (WC14): "Sent an email to **Ana**" → "Sending an email to **Ana**…". */
export function doingWords(done: string): string {
	const verbs: Record<string, string> = { Sent: "Sending", Saved: "Saving", Added: "Adding", Moved: "Moving", Renamed: "Renaming", Changed: "Changing", Deleted: "Deleting", Replied: "Replying", Forwarded: "Forwarding", Made: "Making" };
	const [first = "", ...rest] = done.split(" ");
	return verbs[first] ? `${[verbs[first], ...rest].join(" ")}…` : "Allowed, working on it…";
}
