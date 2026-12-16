/**
 * Compact progress (docs/spec/06-agents §12 UI2, docs/design/activity): a turn's tool calls and thinking, shown as one
 * `steps` item ("Thought for 3s, edited RESUMEN.md +13") that expands to them. A run of tool items, with nothing but
 * answers that only thought or called tools between them, becomes one steps item named after what started it. An
 * answer's thought is in the line from its first word ("Thinking…"), so it never shows on its own and then moves.
 */
import type { SessionEvent, TimelineItem, ToolItem } from "@piopio/protocol";

type AssistantItem = Extract<TimelineItem, { kind: "assistant" }>;

type Steps = Extract<TimelineItem, { kind: "steps" }>;

/** An item as the view last sent it: `json` where items change in place, `phase` for answers (see `phase`). */
type Shown = { item: TimelineItem; json?: string; phase?: string };

export function groupSteps(items: readonly TimelineItem[], standalone: (tool: ToolItem) => boolean = () => false): TimelineItem[] {
	const out: TimelineItem[] = [];
	let current: Steps | undefined;
	// A finished answer that only called tools: it joins the steps line that follows, if any.
	let pending: AssistantItem | undefined;
	const flush = () => {
		if (pending) out.push(pending);
		pending = undefined;
	};
	/** A new line at this point of the turn, named after what started it; an answer waiting to join it does. */
	const start = (id: string, at: string): Steps => {
		current = { kind: "steps", id: `steps:${id}`, at, tools: [] };
		if (pending) absorb(current, pending);
		pending = undefined;
		out.push(current);
		return current;
	};
	for (const item of items) {
		if (item.kind === "tool" && !standalone(item as ToolItem)) {
			(current ?? start(item.id, item.at)).tools.push(item as ToolItem);
			continue;
		}
		// Checkpoints are saved silently (docs/design chat v3): they don't break a turn's line.
		if (item.kind === "checkpoint") {
			out.push(item);
			continue;
		}
		// Already grouped (an agent's conversation folds before the engine folds it again): its thought is in the line
		// before it, so it doesn't start another one under the same id.
		if (item.kind === "assistant" && item.thoughtInLine) {
			flush();
			current = undefined;
			out.push(item);
			continue;
		}
		if (item.kind === "assistant" && item.status !== "error") {
			const said = item.parts.some((p) => p.type === "text" && p.text.trim());
			const streaming = item.status === "streaming";
			// A thought always shows in the turn's line, from its first word: "Thinking…", then "Thought for 3s"
			// (docs/design/activity). One that starts a turn starts its line.
			if (thoughtOf(item)) {
				const line = current ?? start(item.id, item.at);
				// Still thinking: the line says so, and the app streams the thought into it (it isn't final yet).
				if (streaming && !said) line.thinkingLive = item.id;
				else absorb(line, item);
				if (said) current = undefined;
				// A finished answer that only thought (and called tools) is all in the line.
				if (!said && !streaming) continue;
				out.push({ ...item, thoughtInLine: true });
				continue;
			}
			if (!said && !streaming) {
				// Only tool calls: the line they're in, or the one they start.
				if (current) absorb(current, item);
				else {
					flush();
					pending = item;
				}
				continue;
			}
			flush();
			// An answer still streaming with no text yet doesn't break the run either.
			if (said) current = undefined;
			out.push(item);
			continue;
		}
		flush();
		current = undefined;
		out.push(item);
	}
	flush();
	return out;
}

/** What an answer thought, as the line shows it. */
function thoughtOf(answer: AssistantItem): string {
	return answer.parts.filter((p) => p.type === "thinking").map((p) => p.text).join("").trim();
}

/** Folds an answer's thinking (and its time) into a steps line. */
function absorb(steps: Steps, answer: AssistantItem): void {
	const thinking = thoughtOf(answer);
	if (thinking) steps.thinking = steps.thinking ? `${steps.thinking}\n\n${thinking}` : thinking;
	if (answer.thinkingMs !== undefined) steps.thinkingMs = (steps.thinkingMs ?? 0) + answer.thinkingMs;
}

/**
 * Turns a batch of the builder's events into events over the grouped items: the items the batch touched are
 * compared with what was sent before and re-sent as added, updated or removed.
 *
 * Without an `items` source, the view keeps its own list of the conversation's items, from the snapshot and the
 * events (what any subscriber sees), and never changes an item it holds: an event's item replaces it, and a delta
 * makes a new one. So an item that is the same object as the one sent is unchanged, and only the items that are new
 * objects are compared, instead of copying and serializing the whole conversation on every update (a long Build turn
 * paid 10 to 20% of a core for it: docs/research/memory-and-cpu.md).
 */
export class StepsView {
	/** What was sent last, by id; `json` only where the item could change in place (an `items` source). */
	private shown = new Map<string, Shown>();
	private order: string[] = [];
	/** The conversation's items, when the view follows the events itself. */
	private mirror: TimelineItem[] = [];

	/**
	 * `group`: how items are folded (agents add result cards after each steps line). `items`: where the current items
	 * come from instead, read when a batch touched one; they may change in place, so they're compared by their JSON.
	 */
	constructor(
		private readonly group: (items: readonly TimelineItem[]) => TimelineItem[] = groupSteps,
		private readonly items?: () => readonly TimelineItem[],
	) {}

	/** The grouped items to send in a snapshot; remembers them as sent. */
	snapshot(items: readonly TimelineItem[]): TimelineItem[] {
		this.mirror = [...items];
		const grouped = this.group(items);
		this.remember(grouped);
		return grouped;
	}

	events(events: readonly SessionEvent[]): SessionEvent[] {
		const items = this.items;
		const out: SessionEvent[] = [];
		let touched = false;
		for (const e of events) {
			if (e.type === "resnapshot") {
				out.push({ ...e, snapshot: { ...e.snapshot, items: this.snapshot(e.snapshot.items) } });
				touched = false;
				continue;
			}
			if (e.type === "item.added" || e.type === "item.updated" || e.type === "item.replaced" || e.type === "item.removed") {
				if (!items) this.apply(e);
				touched = true;
				continue;
			}
			if (e.type === "item.delta") {
				const sent = this.shown.get(e.itemId);
				if (!items) this.applyDelta(e);
				// An answer that starts to think, or to say something after thinking, moves its thought into the
				// turn's line: the batch's regrouping sends it, with this text in it. Only those deltas can.
				const could = e.partType === "thinking" ? sent?.phase?.startsWith("false/") : sent?.phase === "true/false";
				const now = could ? (items ? items().findLast((i) => i.id === e.itemId) : this.mirror[this.at(e.itemId)]) : undefined;
				if (sent?.phase !== undefined && now?.kind === "assistant" && thoughtOf(now) && sent.phase !== phase(now)) {
					this.shown.set(e.itemId, sent); // as sent before this delta, so the regrouping sends it again
					touched = true;
					continue;
				}
				// An answer not sent yet goes out whole at the end of this batch, with this text in it.
				if (!items && !sent) continue;
			}
			out.push(e);
		}
		if (!touched) return out;
		const next = this.group(items ? items() : this.mirror);
		const swaps = this.swaps(next);
		const ids = new Set(next.map((i) => i.id));
		const swapped = new Set(swaps.values());
		for (const id of this.order) if (!ids.has(id) && !swapped.has(id)) out.push({ type: "item.removed", itemId: id });
		next.forEach((item, i) => {
			const before = this.shown.get(item.id);
			const oldId = swaps.get(item.id);
			if (oldId !== undefined) {
				out.push({ type: "item.replaced", oldId, item });
			} else if (before === undefined) {
				// Placed before the next item the app has: by its old id if that one is swapped later in the batch.
				const following = next.slice(i + 1).find((n) => this.shown.has(n.id) || swaps.has(n.id));
				const at = following && (swaps.get(following.id) ?? following.id);
				out.push({ type: "item.added", item, ...(at ? { before: at } : {}) });
			} else if (items ? before.json !== JSON.stringify(item) : !same(before.item, item)) {
				out.push({ type: "item.updated", item });
			}
		});
		this.remember(next);
		return out;
	}

	/**
	 * Items that took another's place under a new id (an answer pi-durable renamed when it was written, and the
	 * line named after it), new id → old id: sent as `item.replaced`, so the app keeps what it shows there (what you
	 * opened, the streamed text) instead of removing it and drawing it again.
	 */
	private swaps(next: readonly TimelineItem[]): Map<string, string> {
		const ids = new Set(next.map((i) => i.id));
		// The items the app has that are gone, by the item that stays before them.
		const gone = new Map<string, string[]>();
		let kept = "";
		for (const id of this.order) {
			if (ids.has(id)) kept = id;
			else gone.set(kept, [...(gone.get(kept) ?? []), id]);
		}
		const out = new Map<string, string>();
		kept = "";
		for (const item of next) {
			if (this.shown.has(item.id)) {
				kept = item.id;
				continue;
			}
			const slot = gone.get(kept);
			const k = slot?.findIndex((id) => this.shown.get(id)?.item.kind === item.kind) ?? -1;
			if (slot && k >= 0) out.set(item.id, slot.splice(k, 1)[0]!);
		}
		return out;
	}

	private remember(grouped: readonly TimelineItem[]): void {
		this.shown = new Map(grouped.map((i) => [i.id, { item: i, ...(this.items ? { json: JSON.stringify(i) } : {}), ...(i.kind === "assistant" ? { phase: phase(i) } : {}) }]));
		this.order = grouped.map((i) => i.id);
	}

	/** Where an item is in the view's list: looked for from the end, where a turn's changes are. */
	private at(id: string): number {
		for (let i = this.mirror.length - 1; i >= 0; i--) if (this.mirror[i]!.id === id) return i;
		return -1;
	}

	private apply(e: Extract<SessionEvent, { type: "item.added" | "item.updated" | "item.replaced" | "item.removed" }>): void {
		if (e.type === "item.removed") {
			const i = this.at(e.itemId);
			if (i >= 0) this.mirror.splice(i, 1);
			return;
		}
		const i = this.at(e.type === "item.replaced" ? e.oldId : e.item.id);
		if (e.type !== "item.added" && i >= 0) {
			this.mirror[i] = e.item;
			return;
		}
		if (i >= 0) this.mirror.splice(i, 1);
		const before = e.type === "item.added" && e.before ? this.at(e.before) : -1;
		if (before >= 0) this.mirror.splice(before, 0, e.item);
		else this.mirror.push(e.item);
	}

	/** Streamed text, as the client adds it: a new item (the one sent stays as it was), which counts as sent. */
	private applyDelta(e: Extract<SessionEvent, { type: "item.delta" }>): void {
		const i = this.at(e.itemId);
		const old = this.mirror[i];
		if (!old || old.kind !== "assistant") return;
		const parts = [...old.parts];
		const part = parts[e.partIndex];
		if (part) parts[e.partIndex] = { ...part, text: part.text + e.textDelta };
		else parts[e.partIndex] = { type: e.partType, text: e.textDelta };
		const item = { ...old, parts };
		this.mirror[i] = item;
		// What was sent: this answer, or the copy the grouping made of it (its thought in the line).
		const sent = this.shown.get(item.id);
		if (sent?.item === old) this.shown.set(item.id, { ...sent, item });
		else if (sent && Object.entries(old).every(([k, v]) => (sent.item as Record<string, unknown>)[k] === v)) this.shown.set(item.id, { ...sent, item: { ...sent.item, parts } as TimelineItem });
	}
}

/** Where an answer is: whether it has thought, and whether it has said something (which moves its thought). */
function phase(answer: AssistantItem): string {
	return `${thoughtOf(answer) !== ""}/${answer.parts.some((p) => p.type === "text" && p.text.trim())}`;
}

/**
 * Whether a grouped item is what was sent: the same object, or one the grouping made again of the same objects (each
 * regrouping makes new steps lines, and new copies of answers whose thought is in a line). Anything else that is a
 * new object counts as changed.
 */
function same(a: TimelineItem, b: TimelineItem): boolean {
	if (a === b) return true;
	if (a.kind !== b.kind || (a.kind !== "steps" && a.kind !== "assistant")) return false;
	const ka = Object.keys(a);
	if (ka.length !== Object.keys(b).length) return false;
	return ka.every((k) => {
		const x = (a as Record<string, unknown>)[k];
		const y = (b as Record<string, unknown>)[k];
		return x === y || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => v === y[i]));
	});
}
