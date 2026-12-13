/**
 * A chat's conversation as the app draws it, on pi-durable (docs/spec/30 K2: a chat in the Cloudflare Worker): its
 * history, then its live state, as timeline items and events. The generic part of `AgentConversationView`, with no
 * agent around it (no approvals, contacts, runs or memory cards).
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, ConversationWatch } from "@earendil-works/pi-durable";
import type { ContainerRef, ModelRef, SessionEvent, Snapshot } from "@piopio/protocol";
import { readConversation } from "../agents/conversation-view.js";
import { DurableViewMapper, type DurableView } from "./durable-view.js";
import { emptyUsage, TimelineBuilder, toUsage } from "./builder.js";
import type { PiUsage } from "./messages.js";
import { groupSteps, StepsView } from "./steps.js";

export class ChatView {
	private readonly builder: TimelineBuilder;
	private readonly mapper: DurableViewMapper;
	private readonly steps = new StepsView(groupSteps);
	private readonly listeners = new Set<(events: SessionEvent[]) => void>();
	private readonly queueTexts = new Map<string, string>();
	private watch?: ConversationWatch;

	constructor(
		readonly ref: ContainerRef,
		private readonly conversation: Conversation,
		private readonly model: () => ModelRef,
	) {
		this.builder = new TimelineBuilder(ref);
		this.mapper = new DurableViewMapper(this.builder, (id) => this.queueTexts.get(id));
	}

	/** Reads the history and starts following the conversation. Call once. */
	async start(): Promise<this> {
		const { transcript, watch } = await readConversation(this.conversation);
		this.watch = watch;
		this.mapper.load(transcript, watch.value as unknown as DurableView, false);
		this.usage(watch.value as unknown as DurableView);
		this.builder.setState({ model: this.model(), thinking: "default", tools: { web: false } } as never);
		this.steps.snapshot(this.builder.snapshot().items);
		this.builder.flush();
		watch.start(async (call) => {
			if (call.kind !== "value") return;
			this.mapper.apply(call.value as unknown as DurableView);
			this.usage(call.value as unknown as DurableView);
			this.emit(this.builder.flush());
		});
		return this;
	}

	/** Its total, from pi-durable's usage document (as the agent view does). */
	private usage(view: DurableView): void {
		const doc = view.docs["pi.usage"] as { models?: Record<string, PiUsage>; tools?: Record<string, PiUsage> } | undefined;
		if (!doc) return;
		const usage = emptyUsage();
		for (const u of [...Object.values(doc.models ?? {}), ...Object.values(doc.tools ?? {})]) {
			const add = toUsage(u);
			if (!add) continue;
			usage.inputTokens += add.inputTokens;
			usage.outputTokens += add.outputTokens;
			usage.cacheReadTokens += add.cacheReadTokens;
			usage.cacheWriteTokens += add.cacheWriteTokens;
			usage.costUsd += add.costUsd;
		}
		if (JSON.stringify(usage) !== JSON.stringify(this.builder.usage)) this.builder.setState({ usage });
	}

	private emit(events: SessionEvent[]): void {
		const out = this.steps.events(events);
		if (out.length) for (const listener of this.listeners) listener(out);
	}

	/** A message was queued behind the turn running now: its text shows in the queue. */
	queued(submissionId: string, text: string): void {
		this.queueTexts.set(submissionId, text);
		this.mapper.refreshQueue();
		this.emit(this.builder.flush());
	}

	get running(): boolean {
		return this.builder.status === "running";
	}

	snapshot(): Snapshot {
		const snap = this.builder.snapshot();
		return { ...snap, items: groupSteps(snap.items) };
	}

	onEvents(listener: (events: SessionEvent[]) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async stop(): Promise<void> {
		this.listeners.clear();
		await this.watch?.stop();
	}
}

/** Every entry of a conversation, oldest first: what a chat takes with it when it leaves (all of it, compacted or not). */
export async function conversationEntries(conversation: Conversation): Promise<{ kind: string; model?: readonly unknown[] }[]> {
	const all: { kind: string; model?: readonly unknown[] }[] = [];
	let cursor: unknown;
	do {
		const page = await conversation.entries({ order: "ascending" }, 500, cursor as never, BACKGROUND_CONTEXT);
		all.push(...(page.items as unknown as { kind: string; model?: readonly unknown[] }[]));
		cursor = page.next;
	} while (cursor);
	return all;
}
