/**
 * One conversation of an agent as a client sees it, for every host of an agent (the Mac's engine, the cloud's Durable
 * Object, a Piopio Server): the transcript from pi-durable, with what the agent adds around it. Messages it sent on
 * its own show as its own; approvals it asked for show as cards until answered (06 §9); what its tools changed shows
 * as result cards with Undo (06 §4.2); what it learned shows as memory cards (14 M2); runs show as lines in the
 * owner's conversation (21 D3); messages between agents show as such (06 §7 AA5). A turn's tool calls fold into one
 * steps line (06 §12 UI2).
 *
 * Until 2026-12-12 this lived in the engine (`runtimes/agent.ts`), and the cloud drew a plainer view of its own: a
 * cloud agent's approval never showed in its chat (30 §13). Both hosts use this one now; what a host adds (sending a
 * message, files, the Telegram token) stays in the host.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, ConversationWatch } from "@earendil-works/pi-durable";
import type { ApprovalItem, ContainerRef, ModelRef, ResultItem, SessionEvent, Snapshot, TimelineItem } from "@piopio/protocol";
import { DurableViewMapper, type DurableView, type Entry } from "../timeline/durable-view.js";
import { emptyUsage, TimelineBuilder, toUsage } from "../timeline/builder.js";
import type { PiUsage } from "../timeline/messages.js";
import { groupSteps, StepsView } from "../timeline/steps.js";
import type { AgentCore } from "./core.js";
import { LEARN_ENTRY } from "./core.js";
import type { AgentDefinition } from "./definition.js";
import { AGENT_ENTRY, type Envelope } from "./peers.js";
import { PROJECT_ENTRY } from "./projects.js";
import { NOTICE_ENTRY, OUT_ENTRY, type RunRecord } from "./proactive.js";
import { alwaysLabel, type Approval, type ResultCard, type UndoRecord } from "./safety.js";

const ctx = BACKGROUND_CONTEXT;
/** How much of a conversation a view loads: its newest entries (there is no loading earlier ones yet). */
export const MAX_HISTORY = 5_000;

type RawEntry = { id: string | number; kind: string; data?: unknown; model?: { timestamp?: number }[] };

/** Who the conversation is with: a person (`person:<id>`), a run (`run:<id>`, read-only) or another agent (`agent:<id>`). */
export type ConversationWho = { contactId: string } | { run: RunRecord } | { peer: { id: string; name: string } };

/** What a view needs from the agent it belongs to. */
export interface AgentViewHost {
	/** The agent's own ref (`{ kind: "agent", id }`); a view adds its conversation id. */
	readonly ref: ContainerRef;
	definition(): AgentDefinition;
	readonly core: AgentCore;
	/** The views attached, so approvals, undos and runs reach their conversation (`routeApproval` and the rest). */
	readonly live: Set<AgentConversationView>;
}

/**
 * The conversation's history, then a watch of its state (read in that order, so the watch is newer). The history is
 * pi-durable's raw entries, which a compaction never changes: reading the model's context (`Conversation.context()`)
 * dropped everything a compaction had summarized. The newest `MAX_HISTORY` entries, oldest first.
 */
export async function readConversation(conversation: Conversation): Promise<{ transcript: Entry[]; watch: ConversationWatch }> {
	const newest: Entry[] = [];
	let cursor: unknown;
	do {
		const page = await conversation.entries({ order: "descending" }, 500, cursor as never, ctx);
		newest.push(...(page.items as unknown as Entry[]));
		cursor = page.next;
	} while (cursor && newest.length < MAX_HISTORY);
	return { transcript: newest.slice(0, MAX_HISTORY).reverse(), watch: await conversation.watch(ctx) };
}

/** Approvals, undos and runs, sent to the views of the conversation they belong to (the core's `on…` callbacks). */
export const routeTo = {
	approval(host: Pick<AgentViewHost, "live">, approval: Approval): void {
		for (const view of host.live) if (view.conversationId === approval.conversationId) view.approval(approval);
	},
	undo(host: Pick<AgentViewHost, "live">, undo: UndoRecord): void {
		for (const view of host.live) if (view.conversationId === undo.conversationId) view.undone(undo);
	},
	run(host: Pick<AgentViewHost, "live">, run: RunRecord): void {
		// Its owner's conversation shows each run as a divider (docs/spec/21 D3), placed when it fired.
		for (const view of host.live) if (view.isOwner) view.runLine(run, true);
	},
};

export class AgentConversationView {
	private readonly listeners = new Set<(events: SessionEvent[]) => void>();
	protected readonly builder: TimelineBuilder;
	protected readonly mapper: DurableViewMapper<TimelineItem>;
	private readonly steps = new StepsView((items) => this.group(items), () => this.items());
	private watch?: ConversationWatch;
	/** Texts of submissions still queued (the host's submit adds them). */
	protected readonly queueTexts = new Map<string, string>();
	/** Messages the agent sent on its own (entry id → text and where from); shown as its, not the person's. */
	private readonly outbound = new Map<string, { text: string; from: string; suggestions?: string[] }>();
	/** This conversation's approvals, result cards (by tool call) and undo records. */
	private readonly approvals = new Map<string, Approval>();
	private readonly cards = new Map<string, { card: ResultCard; undo?: string }>();
	private readonly undos = new Map<string, UndoRecord>();
	/** What the agent learned after quiet moments (entry id → the changes and their undo), shown as memory cards. */
	private readonly learned = new Map<string, { changes: { action: string; text: string }[]; undo?: string; at: string }>();
	/** Tool call id → its arguments, from the assistant's messages (for calls blocked before they ran). */
	private readonly calls = new Map<string, unknown>();
	readonly contactId?: string;
	readonly run?: RunRecord;
	readonly peer?: { id: string; name: string };
	/** Messages from other agents in this conversation (entry id → the envelope). */
	private readonly agentMsgs = new Map<string, Envelope & { late?: boolean }>();
	/** ask_agent / tell_agent results (call id → details). */
	private readonly peerCalls = new Map<string, { to?: { id: string; name: string }; traceId?: string; status?: string; reply?: string }>();
	private readonly runLines = new Map<string, TimelineItem>();

	constructor(
		protected readonly host: AgentViewHost,
		who: ConversationWho,
		protected readonly conversation: Conversation,
		/** The model the conversation names, when the host knows it better than pi's settings (the cloud's default). */
		private readonly model?: () => ModelRef | undefined,
	) {
		if ("run" in who) this.run = who.run;
		else if ("peer" in who) this.peer = who.peer;
		else this.contactId = who.contactId;
		this.builder = new TimelineBuilder(this.ref);
		this.mapper = new DurableViewMapper<TimelineItem>(this.builder, (id) => this.queueTexts.get(id));
	}

	get ref(): ContainerRef {
		return { ...this.host.ref, conversationId: this.run ? `run:${this.run.id}` : this.peer ? `agent:${this.peer.id}` : `person:${this.contactId}` };
	}

	get conversationId(): string {
		return String(this.conversation.id);
	}

	/** The owner's conversation: where runs show as dividers. */
	get isOwner(): boolean {
		return !!this.contactId && this.contactId === ownerOf(this.host.definition());
	}

	/** Reads the history, the approvals, undos and runs, and starts following the conversation. Call once. */
	async start(): Promise<this> {
		const { transcript, watch } = await readConversation(this.conversation);
		this.watch = watch;
		this.load(transcript, watch.value as unknown as DurableView);
		const core = this.host.core;
		for (const undo of await core.safety.undos()) if (undo.conversationId === this.conversationId) this.undos.set(undo.id, undo);
		for (const approval of await core.safety.approvals(this.conversationId)) this.approval(approval, false);
		if (this.isOwner) for (const run of (await core.proactive.overview()).runs) this.runLine(run, false);
		this.steps.snapshot(this.items());
		this.host.live.add(this);
		await this.settings();
		this.builder.flush();
		watch.start(async (call) => {
			if (call.kind !== "value") return;
			const { appended } = this.mapper.apply(call.value as unknown as DurableView);
			for (const entry of appended) this.noteEntry(entry as RawEntry, true);
			this.syncUsage(call.value as unknown as DurableView);
			this.emit(this.builder.flush());
		});
		return this;
	}

	/** The transcript, with outbound messages and notices in place. */
	private load(transcript: Entry[], first: DurableView): void {
		const newer = this.mapper.load(transcript, first, false);
		for (const entry of [...transcript, ...newer]) this.noteEntry(entry as RawEntry, false);
		this.syncUsage(first);
	}

	/**
	 * The conversation's total follows pi-durable's usage document: every response, summary and tool result that
	 * reported usage, also failed attempts and what a compaction summarized away. The timeline only sums the entries in
	 * the model's context, so it can't say.
	 */
	private syncUsage(view: DurableView): void {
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

	/** ask_agent / tell_agent as a message to the other agent, with its answer once it comes (AA5). */
	private agentCall(item: Extract<TimelineItem, { kind: "tool" }>): TimelineItem {
		const args = (item.args ?? {}) as { agent?: string; message?: string };
		const d = this.peerCalls.get(item.callId);
		const me = { id: this.host.ref.id, name: this.host.definition().name };
		const failed = item.status === "error" || item.status === "interrupted";
		const status = item.status === "running" || item.status === "pending_approval" ? "waiting" : failed ? "failed" : ((d?.status as "replied" | "no_reply" | "sent") ?? "sent");
		const reply = failed ? item.output : d?.reply;
		return {
			kind: "agent_msg",
			id: item.id,
			at: item.at,
			fromAgent: me,
			toAgent: d?.to ?? { id: args.agent ?? "", name: args.agent ?? "agent" },
			text: args.message ?? "",
			direction: "out",
			mode: item.tool === "ask_agent" ? "ask" : "tell",
			status,
			...(reply ? { reply } : {}),
			...(d?.traceId ? { traceId: d.traceId } : {}),
		};
	}

	/**
	 * A run as a line in the owner's conversation (docs/spec/21 D3, design 2a): "Automatic run · nothing new, didn't
	 * write · $0.0004"; a run that wrote shows its message after it. Placed when it fired; updated when it ends.
	 */
	runLine(run: RunRecord, live: boolean): void {
		// An automation's run says which one (docs/spec/27 §4): "From Daily price check · …".
		const how = run.source === "trial" ? "Trial run" : run.kind === "manual" ? "Run now" : run.kind === "automation" ? `From ${run.label ?? "an automation"}` : "Automatic run";
		const short = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 120);
		const what =
			run.status === "running"
				? "working…"
				: run.status === "skipped"
					? "skipped: paused or over its budget"
					: run.status === "failed"
						? `failed${run.summary ? `: ${short(run.summary)}` : ""}`
						: run.sent === 0
							? "nothing new, didn't write"
							: run.sent === 1
								? "wrote to you"
								: `wrote to you ${run.sent} times`;
		const cost = run.costUsd ? ` · $${run.costUsd < 0.01 ? run.costUsd.toFixed(4) : run.costUsd.toFixed(2)}` : "";
		const item: TimelineItem = {
			kind: "system",
			id: `run:${run.id}`,
			at: run.firedAt,
			level: run.status === "failed" ? "warn" : "info",
			text: `${how} · ${what}${cost}`,
			run: { id: run.id, status: run.status, sent: run.sent, ...(run.summary ? { summary: run.summary } : {}), ...(run.costUsd !== undefined ? { costUsd: run.costUsd } : {}), ...(run.kind === "automation" ? { automation: { id: run.source, name: run.label ?? "Automation" } } : {}) },
		};
		const had = this.runLines.has(item.id);
		this.runLines.set(item.id, item);
		if (had) {
			if (live) this.emit([{ type: "item.updated", item }]);
			return;
		}
		this.builder.insert(item, this.builder.firstAfter(run.firedAt), live);
		if (live) this.emit(this.builder.flush());
	}

	/** An approval asked here, or its answer: one item, placed when it was asked. */
	approval(approval: Approval, live = true): void {
		const had = this.approvals.has(approval.id);
		this.approvals.set(approval.id, approval);
		if (!had) this.builder.insert(this.approvalItem(approval), live ? undefined : this.builder.firstAfter(approval.requestedAt), live);
		if (live) this.emit(had ? [{ type: "item.updated", item: this.approvalItem(approval) }] : this.builder.flush());
	}

	undone(undo: UndoRecord): void {
		this.undos.set(undo.id, undo);
		const callId = [...this.cards].find(([, c]) => c.undo === undo.id)?.[0];
		if (callId) this.emit([{ type: "item.updated", item: { kind: "system", id: "touch", at: undo.at, level: "info", text: "" } }]);
		const learnedId = [...this.learned].find(([, l]) => l.undo === undo.id)?.[0];
		if (learnedId) this.emit([{ type: "item.updated", item: this.learnedItem(learnedId) }]);
	}

	private approvalItem(a: Approval): ApprovalItem {
		return {
			kind: "approval",
			id: `approval:${a.id}`,
			at: a.requestedAt,
			approvalId: a.id,
			tool: a.tool,
			title: a.title,
			args: a.args,
			...(a.ask ? { ask: a.ask } : {}),
			status: a.status,
			...(a.editedArgs ? { editedArgs: a.editedArgs } : {}),
			...(a.reason ? { reason: a.reason } : {}),
			expiresAt: new Date(a.expiresAt).toISOString(),
			always: alwaysLabel(a.key, this.host.definition()),
		};
	}

	/** Steps lines, each followed by the cards of what its tools changed (UI2: result cards stay visible). */
	private group(items: readonly TimelineItem[]): TimelineItem[] {
		const out: TimelineItem[] = [];
		// A question to the owner stays on its own: the app shows it with answers to tap (docs/spec/21 D4).
		// Files it handed over (06 §14) are cards of their own too.
		for (const item of groupSteps(items, (tool) => tool.tool === "ask_owner" || tool.tool === "offer_channel" || tool.tool === "present_files")) {
			out.push(item);
			if (item.kind !== "steps") continue;
			for (const tool of item.tools) {
				const card = this.cards.get(tool.callId);
				if (card && tool.status === "done") out.push(this.resultItem(tool.callId, tool.at, card));
			}
		}
		return out;
	}

	private resultItem(callId: string, at: string, { card, undo }: { card: ResultCard; undo?: string }): ResultItem {
		const record = undo ? this.undos.get(undo) : undefined;
		const until = record ? record.until : Date.parse(at) + 24 * 3600_000;
		const status = record?.status === "undone" || record?.status === "failed" ? record.status : until < Date.now() ? ("expired" as const) : ("available" as const);
		return { kind: "result", id: `result:${callId}`, at, callId, card, ...(undo ? { undo: { id: undo, status, until: new Date(until).toISOString() } } : {}) };
	}

	private noteEntry(entry: RawEntry, live: boolean): void {
		const id = String(entry.id);
		if (entry.kind === AGENT_ENTRY) this.agentMsgs.set(id, entry.data as Envelope);
		type Message = { role?: string; toolCallId?: string; toolName?: string; isError?: boolean; content?: unknown; details?: { card?: ResultCard; undo?: string; to?: { id: string; name: string }; traceId?: string; status?: string; reply?: string } };
		for (const m of (entry.model ?? []) as Message[]) {
			if (m.role === "assistant" && Array.isArray(m.content)) {
				for (const b of m.content as { type: string; id?: string; arguments?: unknown }[]) if (b.type === "toolCall" && b.id) this.calls.set(b.id, b.arguments);
			}
			if (m.role !== "toolResult" || !m.toolCallId) continue;
			if (m.details?.card) this.cards.set(m.toolCallId, { card: m.details.card, ...(m.details.undo ? { undo: m.details.undo } : {}) });
			if (m.toolName === "ask_agent" || m.toolName === "tell_agent") this.peerCalls.set(m.toolCallId, m.details ?? {});
			// A call that was blocked before it ran (denied, paused, not allowed) has no tool item: show it failed.
			if (m.isError && !this.builder.currentItems.some((i) => i.id === `tool:${m.toolCallId}`)) {
				const text = Array.isArray(m.content) ? (m.content as { text?: string }[]).map((b) => b.text ?? "").join("") : String(m.content ?? "");
				this.builder.toolStart(m.toolCallId, m.toolName ?? "tool", this.calls.get(m.toolCallId) ?? {});
				this.builder.toolEnd(m.toolCallId, text, true);
				if (!live) this.builder.flush();
			}
		}
		if (entry.kind === OUT_ENTRY) {
			const data = entry.data as { text: string; from: string; suggestions?: string[] };
			this.outbound.set(id, data);
			// The model reads it as a note; it arrives as a user message, or (as a write) only as an entry.
			this.builder.user(id, data.text, entry.model?.[0]?.timestamp);
		} else if (entry.kind === LEARN_ENTRY) {
			const data = entry.data as { changes: { action: string; text: string }[]; undo?: string; at: string };
			this.learned.set(id, data);
			this.builder.insert(this.learnedItem(id), live ? undefined : this.builder.firstAfter(data.at), live);
		} else if (entry.kind === PROJECT_ENTRY) {
			// A project's report (docs/spec/65 PA10): one grey line; the agent's answer to it follows.
			const data = entry.data as { line: string; at: string };
			this.builder.insert({ kind: "system", id: `project:${id}`, at: data.at, level: "info", text: data.line }, live ? undefined : this.builder.firstAfter(data.at), live);
		} else if (entry.kind === NOTICE_ENTRY) {
			const data = entry.data as { text: string; at: string };
			const item: TimelineItem = { kind: "system", id: `notice:${id}`, at: data.at, level: "info", text: data.text };
			this.builder.insert(item, live ? undefined : this.builder.firstAfter(data.at), live);
		}
	}

	/** A learning step as a memory card: one fact, or "Learned 3 facts" with each on its own line; Undo takes all back. */
	private learnedItem(id: string): ResultItem {
		const l = this.learned.get(id)!;
		const replaced = l.changes.some((c) => c.action !== "added");
		const title = l.changes.length === 1 ? (replaced ? "Updated memory" : "Learned") : `Learned ${l.changes.length} facts`;
		const card: ResultCard = { kind: "memory", title, detail: l.changes.map((c) => c.text).join("\n") };
		return this.resultItem(`learned:${id}`, l.at, { card, ...(l.undo ? { undo: l.undo } : {}) });
	}

	/** The builder's items as the client sees them: outbound notes become the agent's messages. */
	private items(): TimelineItem[] {
		return this.builder.snapshot().items.map((item) => {
			const out = item.kind === "user" ? this.outbound.get(item.id) : undefined;
			if (out) return { kind: "assistant", id: item.id, at: item.at, parts: [{ type: "text", text: out.text }], status: "done", outbound: { from: out.from, ...(out.suggestions ? { suggestions: out.suggestions } : {}) } };
			const msg = item.kind === "user" ? this.agentMsgs.get(item.id) : undefined;
			if (msg) return { kind: "agent_msg", id: item.id, at: item.at, fromAgent: msg.from, toAgent: msg.to, text: msg.text, direction: "in", mode: msg.late ? "reply" : msg.mode, traceId: msg.traceId };
			if (item.kind === "tool" && (item.tool === "ask_agent" || item.tool === "tell_agent")) return this.agentCall(item);
			if (item.kind === "result" && item.callId.startsWith("learned:")) return this.learnedItem(item.callId.slice("learned:".length));
			const approval = item.kind === "approval" ? this.approvals.get(item.approvalId) : undefined;
			if (item.kind === "system" && this.runLines.has(item.id)) return this.runLines.get(item.id)!;
			return approval ? this.approvalItem(approval) : item;
		});
	}

	protected emit(events: SessionEvent[]): void {
		const shown = events.map((e) => (e.type === "resnapshot" ? { ...e, snapshot: { ...e.snapshot, items: this.items() } } : e));
		const out = this.steps.events(shown);
		if (out.length === 0) return;
		for (const listener of this.listeners) listener(out);
	}

	private async settings(): Promise<void> {
		const own = this.model?.();
		if (own) {
			this.builder.setState({ model: own, thinking: "default", tools: { web: true } } as never);
			return;
		}
		const agent = (await this.conversation.agent(ctx)) as { model?: { provider: string; id?: string; modelId?: string }; thinkingLevel?: string };
		const id = agent.model?.id ?? agent.model?.modelId;
		this.builder.setState({ ...(agent.model && id ? { model: { provider: agent.model.provider, id } as ModelRef } : {}), thinking: agent.thinkingLevel ?? "default", tools: { web: true } } as never);
	}

	/** The definition changed: the model and tools it names. */
	async reloadSettings(): Promise<void> {
		await this.settings();
		this.emit(this.builder.flush());
	}

	/** A message was queued behind the turn running now: its text shows in the queue. */
	queued(submissionId: string, text: string): void {
		this.queueTexts.set(submissionId, text);
		this.mapper.refreshQueue();
		this.emit(this.builder.flush());
	}

	/** Whether a turn is running in this conversation, as the timeline has it. */
	get running(): boolean {
		return this.builder.status === "running";
	}

	snapshot(): Snapshot {
		return { ...this.builder.snapshot(), items: this.group(this.items()) };
	}

	onEvents(listener: (events: SessionEvent[]) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Stops following the conversation; the host drops it. */
	async stop(): Promise<void> {
		this.host.live.delete(this);
		this.listeners.clear();
		await this.watch?.stop();
	}
}

export function ownerOf(definition: AgentDefinition): string {
	return definition.contacts.find((c) => c.role === "owner")?.id ?? "owner";
}
