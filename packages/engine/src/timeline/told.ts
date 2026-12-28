/**
 * What a coordinator says to you (docs/spec/61 §5.5): `tell_user` reads as an ordinary message, and the rest of its turn
 * folds into the turn's grey line. A turn that told you nothing shows its last text, one a report began too, so what it
 * found is never hidden; except when the report only said a thread needs you, which its card and Threads say already.
 * What it thinks or says after its last message, with nothing done since, isn't shown: it would leave a "Thought" under
 * the message that never changes.
 */
import type { TimelineItem, ToolItem } from "@piopio/protocol";
import { NOTE_PREFIX } from "../tools/side.js";

export const TELL_USER = "tell_user";

type Answer = Extract<TimelineItem, { kind: "assistant" }>;

/** The same copy for the same item, so a view that compares objects doesn't send it again. */
const messages = new WeakMap<ToolItem, Answer>();
const quieted = new WeakMap<Answer, Answer>();

/** A `tell_user` call as the message it is; undefined for anything else, one still empty, or one that didn't go through. */
export function toldMessage(item: TimelineItem): Answer | undefined {
	if (item.kind !== "tool" || item.tool !== TELL_USER || (item.status !== "done" && item.status !== "running")) return undefined;
	const args = item.args as { message?: unknown } | undefined;
	const text = typeof args?.message === "string" ? args.message.trim() : "";
	if (!text) return undefined;
	const kept = messages.get(item);
	if (kept?.parts[0]?.text === text) return kept;
	const message: Answer = { kind: "assistant", id: item.id, at: item.at, parts: [{ type: "text", text }], status: "done" };
	messages.set(item, message);
	return message;
}

const says = (item: TimelineItem): item is Answer => item.kind === "assistant" && item.parts.some((p) => p.type === "text" && p.text.trim() !== "");

/** An answer whose text goes to the turn's line with its thinking; undefined when nothing of it shows yet. */
function quiet(item: Answer): Answer | undefined {
	const kept = quieted.get(item);
	if (kept) return kept;
	const parts = (item.status === "streaming" ? item.parts.filter((p) => p.type === "thinking") : item.parts.map((p) => ({ ...p, type: "thinking" as const }))).filter((p) => p.text.trim());
	if (!parts.length) return undefined;
	const copy = { ...item, parts };
	quieted.set(item, copy);
	return copy;
}

/** A report where every thread only waits for you: none finished, failed or stopped. */
function onlyNeedsYou(item: TimelineItem): boolean {
	if (item.kind !== "user" || !item.text.startsWith("[Side] ")) return false;
	return item.text.split(/(?:^|\n\n)\[Side\] /).filter(Boolean).every((note) => /^“[^\n]*” \([^)\n]*\) needs the user: /.test(note));
}

/** `coordinator`: the conversation is one now. One that stopped being it still shows what it told you as messages. */
export function told(items: readonly TimelineItem[], coordinator: boolean): readonly TimelineItem[] {
	if (!coordinator && !items.some((i) => i.kind === "tool" && i.tool === TELL_USER)) return items;
	const out: TimelineItem[] = [];
	for (let from = 0; from < items.length; ) {
		let to = from + 1;
		while (to < items.length && items[to]!.kind !== "user") to++;
		const turn = items.slice(from, to);
		from = to;
		const first = turn[0]!;
		const toldHere = turn.some((i) => toldMessage(i));
		const byYou = first.kind === "user" && !NOTE_PREFIX.test(first.text);
		const last = toldHere || (coordinator && onlyNeedsYou(first)) ? undefined : turn.findLast(says);
		const lastTool = turn.findLastIndex((i) => i.kind === "tool");
		const closing = lastTool >= 0 && toldMessage(turn[lastTool]!) ? lastTool : turn.length;
		for (const [i, item] of turn.entries()) {
			const message = toldMessage(item);
			if (i > closing && item.kind === "assistant" && item.status !== "error" && item.status !== "aborted") continue;
			if (message) out.push(message);
			else if (item.kind !== "assistant" || item.status === "error" || item.status === "aborted" || item === last) out.push(item);
			else if (toldHere || (coordinator && (!byYou || says(item)))) {
				const copy = quiet(item);
				if (copy) out.push(copy);
			} else out.push(item);
		}
	}
	return out;
}
