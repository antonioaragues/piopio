/**
 * What each open conversation waits on you for (docs/spec/57 PP6): the prompts its harness asked (an approval, a
 * question, a plan, a confirm, a choice, an input) and a chat's connector approval cards still pending. Kept from the
 * conversation's own events, so it's known at once and without opening anything; decisions read it
 * (conversation-decisions.ts).
 *
 * A conversation that closes takes its prompts with it: `list` keeps only the open ones (`isOpen`).
 */
import type { ApprovalItem, ContainerRef, PendingPrompt, SessionEvent, Snapshot } from "@piopio/protocol";

export type Waiting = { ref: ContainerRef; title: string; prompts: PendingPrompt[]; approvals: ApprovalItem[] };

export class WaitingOnYou {
	private readonly by = new Map<string, Waiting>();

	constructor(
		private readonly isOpen: (id: string) => boolean,
		private readonly changed: () => void,
	) {}

	/** What a conversation waits on as it opens. */
	seed(entry: { ref: ContainerRef; title: string }, snapshot: Snapshot): void {
		const approvals = snapshot.items.filter((i): i is ApprovalItem => i.kind === "approval" && i.source === "connector" && i.status === "pending");
		this.put(entry, snapshot.state.prompts ?? [], approvals);
	}

	/** A conversation's events: its prompts as they are now, and its connector cards as they're added and answered. */
	observe(entry: { ref: ContainerRef; title: string }, events: readonly SessionEvent[]): void {
		const before = this.by.get(entry.ref.id);
		let prompts = before?.prompts ?? [];
		const approvals = new Map((before?.approvals ?? []).map((a) => [a.approvalId, a]));
		let touched = false;
		for (const e of events) {
			if (e.type === "state") {
				prompts = e.state.prompts ?? [];
				touched = true;
			} else if ((e.type === "item.added" || e.type === "item.updated") && e.item.kind === "approval" && e.item.source === "connector") {
				if (e.item.status === "pending") approvals.set(e.item.approvalId, e.item);
				else approvals.delete(e.item.approvalId);
				touched = true;
			} else if (e.type === "resnapshot") {
				prompts = e.snapshot.state.prompts ?? [];
				approvals.clear();
				for (const i of e.snapshot.items) if (i.kind === "approval" && i.source === "connector" && i.status === "pending") approvals.set(i.approvalId, i);
				touched = true;
			}
		}
		if (touched) this.put(entry, prompts, [...approvals.values()]);
	}

	private put(entry: { ref: ContainerRef; title: string }, prompts: PendingPrompt[], approvals: ApprovalItem[]): void {
		const before = this.by.get(entry.ref.id);
		const key = (w?: { prompts: PendingPrompt[]; approvals: ApprovalItem[] }) => JSON.stringify([w?.prompts.map((p) => p.id) ?? [], w?.approvals.map((a) => a.approvalId) ?? []]);
		const same = key(before) === key({ prompts, approvals });
		if (!prompts.length && !approvals.length) this.by.delete(entry.ref.id);
		else this.by.set(entry.ref.id, { ref: entry.ref, title: entry.title, prompts, approvals });
		if (!same) this.changed();
	}

	/** Every open conversation that waits on you, and for what. */
	list(): Waiting[] {
		return [...this.by.values()].filter((w) => this.isOpen(w.ref.id));
	}
}
