/**
 * Agent-to-agent (docs/spec/06-agents §7 AA1–AA7). Agents in the same engine reach each other in-process: A's
 * message lands in B's conversation with A (`agent:<A>`), where B answers it like any input.
 *
 * - `ask_agent` waits for B's answer (10 minutes by default) parked: the tool call sleeps on a pi-durable signal with
 *   the timeout as its deadline, so no process waits and a restart keeps it waiting. A later answer comes back to A's
 *   conversation as a follow-up. `tell_agent` doesn't wait.
 * - A may write to B only if B is in A's `tools.agents` and B accepts A (`acceptFrom`, default: every agent).
 * - Every message carries `{traceId, hop}`: hop 5 is refused, a pair may exchange 30 messages an hour, and a trace
 *   may spend $0.50 across all its agents (AA4). Each side keeps a log of what it sent and answered, from which the
 *   engine draws the trace tree (AA5).
 * - Answers in progress survive a restart: B answers when it comes back, and A's parked call gets it; if that call
 *   is over (timed out, stopped, cut off), A gets it as a late reply.
 */
import type { Context } from "@earendil-works/chord/context";
import { Type } from "typebox";
import { defineSignal, defineTool, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import { describeModelError } from "../timeline/errors.js";
import type { AgentDefinition } from "./definition.js";
import type { Unanswered } from "./settled.js";

export const AGENT_ENTRY = "piopio.agent-msg";
/** The sender of what the owner's conversations ask an agent (`@Name`, ask_agent): Piopio, for the owner. */
export const PIOPIO_CONVERSATIONS = "piopio";
/**
 * Senders that are outside agents (docs/spec/41 MS3): an MCP client the owner allowed to ask this agent, as
 * `outside:<grant id>`, each in a conversation of its own. The owner picked the agents on the grant, so they're let in.
 */
export const OUTSIDE_PEER = "outside:";

export type AgentRef = { id: string; name: string };
export type Envelope = {
	id: string;
	mode: "ask" | "tell" | "reply";
	from: AgentRef;
	to: AgentRef;
	text: string;
	traceId: string;
	hop: number;
	/** The message that caused this one (the trace tree's parent). */
	parent?: string;
	/** An ask's id; a reply carries the ask's. */
	requestId?: string;
	at: string;
	/** A reply that says why there's no answer (`text` has the reason), not an answer. */
	failed?: true;
};

/** One message, as either side logged it (the trace view). */
export type PeerLog = {
	id: string;
	traceId: string;
	hop: number;
	parent?: string;
	mode: Envelope["mode"];
	from: AgentRef;
	to: AgentRef;
	text: string;
	at: string;
	status: "sent" | "waiting" | "replied" | "no_reply" | "failed";
	reply?: string;
	/** What answering it cost the receiver. */
	costUsd?: number;
	error?: string;
	/** Which side wrote this entry. */
	side: "out" | "in";
	/** The sender's conversation (out only): a run's budget counts what its messages cost the receivers (HL8). */
	conversation?: string;
};

/** Wakes an `ask_agent` call parked for an answer, under the ask's request id. The answer itself is in the peer log. */
export const AgentReplied = defineSignal({ name: "piopio.agent-replied", version: 1, schema: Type.Object({}) });

/** `taskId`: the tool task parked for the answer. An ask without one (stored before asks parked) only gets late replies. */
type Ask = { requestId: string; envelopeId: string; to: AgentRef; conversationId: string; question: string; status: "waiting" | "late" | "done"; taskId?: string };
/** What a parked `ask_agent` call resumes with. */
type AskCheckpoint = { requestId: string; envelopeId: string; traceId: string; to: AgentRef };
/** `watched`: a durable task reports when it's answered (`settled.ts`); absent on messages taken before that. */
type Serving = { envelopeId: string; from: AgentRef; conversationId: string; mode: "ask" | "tell"; requestId?: string; traceId: string; hop: number; done?: boolean; watched?: boolean };

export type PeerState = {
	/** peer agent id → the conversation with it. */
	agents?: Record<string, string>;
	/** Side conversations (conversation id → peer id): a message nested in a trace that conversation is still answering. */
	peerSide?: Record<string, string>;
	peerLog?: PeerLog[];
	/** conversation id → the message being answered there (trace context for what it sends next). */
	inbound?: Record<string, { traceId: string; hop: number; envelopeId: string }>;
	asks?: Ask[];
	serving?: Serving[];
	/** peer id → when messages went to it (rate limit). */
	peerSent?: Record<string, number[]>;
};

export type Directory = { id: string; slug: string; name: string; acceptFrom?: string[] }[];

export interface PeerHost {
	readonly harness: Harness;
	readonly context: Context;
	definition(): AgentDefinition;
	now(): number;
	read(): Promise<PeerState>;
	write(change: (state: PeerState) => void): Promise<void>;
	/** The other agents in this engine. */
	directory(): Promise<Directory>;
	/** Hands a message to another agent; throws with the reason when it's refused. */
	deliver(to: string, envelope: Envelope): Promise<void>;
	/** What a trace has cost so far, across agents. */
	traceCost(traceId: string): Promise<number>;
	/** The conversation with another agent, made on first contact; `side` makes a fresh one for nested messages. */
	conversation(peerId: string, side?: boolean): Promise<{ id: ConversationId; submit: (input: never, context: Context) => Promise<{ wait(c: Context): Promise<{ status: string }> }> }>;
	/** Submits `draft` there under a durable watcher that reports when it settles (`settled.ts`); `change` goes in the same commit. */
	submitWatched(conversationId: ConversationId, kind: "peer", ref: string, draft: object, change: (state: PeerState) => void): Promise<void>;
	/** Whether the agent may work now (pause, budget). */
	gate(): Promise<{ ok: true } | { ok: false; message: string }>;
	askTimeoutMs: number;
	/** Memory for answering: what's relevant to the message, into the conversation's notes. */
	recall?(conversationId: ConversationId, text: string): Promise<void>;
	onLog?(): void;
}

const MAX_HOPS = 4;
const MAX_LOG = 500;
const HOUR = 3600_000;

/** Why a message went unanswered, for a person. */
function whyUnanswered({ reason, detail }: Unanswered): string {
	if (reason === "no_model") return "Its model isn't available: its provider may not be connected.";
	if (reason === "aborted") return "It was stopped before it finished.";
	if (reason === "interrupted" || reason === "restart_limit") return "It was cut off before it finished.";
	return `It ended before it finished${detail ? `: ${detail.split("\n")[0]!.slice(0, 300)}` : ` (${reason})`}.`;
}

export class Peers {
	readonly tools;

	constructor(private readonly host: PeerHost) {
		this.tools = this.makeTools();
	}

	private get def(): AgentDefinition {
		return this.host.definition();
	}

	private get me(): AgentRef {
		return { id: this.def.id, name: this.def.name };
	}

	private id(prefix: string): string {
		return `${prefix}_${this.host.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
	}

	private async log(entry: PeerLog): Promise<void> {
		await this.host.write((s) => void (s.peerLog = [...(s.peerLog ?? []).filter((e) => !(e.id === entry.id && e.side === entry.side)), entry].slice(-MAX_LOG)));
		this.host.onLog?.();
	}

	private async patchLog(id: string, side: PeerLog["side"], change: Partial<PeerLog>): Promise<void> {
		await this.host.write((s) => {
			const e = s.peerLog?.find((x) => x.id === id && x.side === side);
			if (e) Object.assign(e, change);
		});
		this.host.onLog?.();
	}

	/** The peer agent a conversation is with, if it's one. */
	async peerOf(conversationId: ConversationId | string): Promise<string | undefined> {
		const state = await this.host.read();
		return Object.entries(state.agents ?? {}).find(([, c]) => c === String(conversationId))?.[0] ?? state.peerSide?.[String(conversationId)];
	}

	// ── Sending (A's side) ──

	/** Who `ref` is (id, slug or name), and whether this agent may write to them (AA1). */
	private async resolve(ref: string): Promise<{ id: string; slug: string; name: string; acceptFrom?: string[] }> {
		const dir = await this.host.directory();
		const target = dir.find((a) => a.id === ref || a.slug === ref || a.name.toLowerCase() === ref.toLowerCase());
		const allowed = this.def.tools.agents ?? [];
		const reachable = dir.filter((a) => allowed.includes(a.id) || allowed.includes(a.slug)).map((a) => a.name);
		if (!target || !(allowed.includes(target.id) || allowed.includes(target.slug))) {
			throw new Error(reachable.length ? `You can write to: ${reachable.join(", ")}.` : "You can't write to other agents (none are listed in your definition).");
		}
		if (target.acceptFrom && !target.acceptFrom.includes(this.def.id) && !target.acceptFrom.includes(this.def.slug)) throw new Error(`${target.name} doesn't accept messages from you.`);
		return target;
	}

	/**
	 * What the messages a conversation sent to other agents have cost them, across their exchanges (roadmap HL8): an
	 * automation's run counts it against its own budget, so asking another agent isn't a way past it. Each exchange
	 * is also capped on its own (`traceBudgetUsd`).
	 */
	async delegatedCost(conversationId: string): Promise<number> {
		const traces = new Set(((await this.host.read()).peerLog ?? []).filter((e) => e.side === "out" && e.conversation === conversationId).map((e) => e.traceId));
		let total = 0;
		for (const t of traces) total += await this.host.traceCost(t);
		return total;
	}

	/** Builds, checks (hops, rate, trace budget) and delivers a message. */
	private async send(mode: "ask" | "tell", ref: string, text: string, conversationId: string, taskId?: string): Promise<{ envelope: Envelope; to: AgentRef }> {
		const target = await this.resolve(ref);
		const state = await this.host.read();
		const context = state.inbound?.[conversationId];
		const traceId = context?.traceId ?? this.id("trc");
		const hop = (context?.hop ?? 0) + 1;
		if (hop > MAX_HOPS) throw new Error(`Too many hops between agents (${hop} > ${MAX_HOPS}): answer with what you have.`);
		const now = this.host.now();
		const perHour = this.def.policies?.agentMessagesPerHour ?? 30;
		const budget = this.def.policies?.traceBudgetUsd ?? 0.5;
		const spent = await this.host.traceCost(traceId);
		if (spent >= budget) throw new Error(`This exchange between agents has cost $${spent.toFixed(2)}, its limit is $${budget.toFixed(2)}.`);
		// Checked and counted in one write, so messages sent at once can't all pass the hour's limit (audit M-16).
		let over = 0;
		await this.host.write((s) => {
			const recent = (s.peerSent?.[target.id] ?? []).filter((t) => t > now - HOUR);
			if (recent.length >= perHour) over = recent.length;
			else s.peerSent = { ...(s.peerSent ?? {}), [target.id]: [...recent, now] };
		});
		if (over) throw new Error(`You've written to ${target.name} ${over} times in the last hour (limit ${perHour}).`);
		const to = { id: target.id, name: target.name };
		const envelope: Envelope = {
			id: this.id("amsg"),
			mode,
			from: this.me,
			to,
			text,
			traceId,
			hop,
			...(context ? { parent: context.envelopeId } : {}),
			...(mode === "ask" ? { requestId: this.id("ask") } : {}),
			at: new Date(now).toISOString(),
		};
		await this.log({ id: envelope.id, traceId, hop, ...(envelope.parent ? { parent: envelope.parent } : {}), mode, from: this.me, to, text, at: envelope.at, status: mode === "ask" ? "waiting" : "sent", side: "out", conversation: conversationId });
		if (mode === "ask") await this.host.write((s) => void (s.asks = [...(s.asks ?? []), { requestId: envelope.requestId!, envelopeId: envelope.id, to, conversationId, question: text, status: "waiting" as const, ...(taskId ? { taskId } : {}) }].slice(-MAX_LOG)));
		try {
			await this.host.deliver(target.id, envelope);
		} catch (error) {
			await this.patchLog(envelope.id, "out", { status: "failed", error: (error as Error).message });
			await this.host.write((s) => void (s.asks = (s.asks ?? []).filter((a) => a.requestId !== envelope.requestId)));
			throw error;
		}
		return { envelope, to };
	}

	/** B's answer arrived: to the parked tool call, or as a follow-up in A's conversation. */
	async receiveReply(envelope: Envelope): Promise<void> {
		const ask = (await this.host.read()).asks?.find((a) => a.requestId === envelope.requestId);
		if (!ask) return;
		// The answer is kept in the log, where the woken call reads it: a signal's value lives in the task record, so it
		// only carries the wake.
		await this.patchLog(ask.envelopeId, "out", envelope.failed ? { status: "failed", error: envelope.text } : { status: "replied", reply: envelope.text });
		await this.host.write((s) => void (s.asks = (s.asks ?? []).filter((a) => a.requestId !== ask.requestId)));
		if (ask.taskId) {
			// pi-durable keeps a signal that arrives before the call sleeps on it, and refuses one for a call that's over.
			const result = await this.host.harness.signal(Number(ask.taskId) as never, AgentReplied, ask.requestId, {}, this.host.context);
			if (result === "delivered" || result === "duplicate") return;
		}
		// Too late for the tool call (timed out, stopped, or cut off by a restart): it comes back as a new message.
		const conversation = await this.host.harness.conversation(Number(ask.conversationId) as never, this.host.context);
		if (!conversation) return;
		await conversation.submit(
			{
				type: "input",
				content: `(${envelope.from.name} ${envelope.failed ? "couldn't answer" : "answered"} your earlier question “${ask.question.slice(0, 200)}”:)\n${envelope.text}`,
				entry: { kind: AGENT_ENTRY, data: { ...envelope, late: true } },
				whenBusy: "followUp",
				requestId: `late:${envelope.id}`,
			} as never,
			this.host.context,
		);
	}

	// ── Receiving (B's side) ──

	/** A message from another agent: checked, then answered in the conversation with it. Throws when refused. */
	async receive(envelope: Envelope): Promise<void> {
		if (envelope.mode === "reply") return this.receiveReply(envelope);
		const accept = this.def.acceptFrom;
		const dir = await this.host.directory();
		const sender = dir.find((a) => a.id === envelope.from.id);
		// Piopio asks for the owner, from one of their conversations (docs/spec/21 D6), and outside agents the owner allowed
		// to ask this one: always let in.
		if (envelope.from.id !== PIOPIO_CONVERSATIONS && !envelope.from.id.startsWith(OUTSIDE_PEER) && accept && !accept.includes(envelope.from.id) && !(sender && accept.includes(sender.slug))) throw new Error(`${this.def.name} doesn't accept messages from ${envelope.from.name}.`);
		if (envelope.hop > MAX_HOPS) throw new Error("Too many hops.");
		const gate = await this.host.gate();
		if (!gate.ok) throw new Error(gate.message);
		// Answering in the usual conversation would wait behind a turn that is itself waiting on this trace (A asks B,
		// B asks A, A asks B again): such a message gets a side conversation.
		const main = (await this.host.read()).agents?.[envelope.from.id];
		const nested = main !== undefined && ((await this.host.read()).serving ?? []).some((s) => !s.done && s.conversationId === main && s.traceId === envelope.traceId);
		const conversation = await this.host.conversation(envelope.from.id, nested);
		const conversationId = String(conversation.id);
		await this.log({ id: envelope.id, traceId: envelope.traceId, hop: envelope.hop, ...(envelope.parent ? { parent: envelope.parent } : {}), mode: envelope.mode, from: envelope.from, to: envelope.to, text: envelope.text, at: envelope.at, status: envelope.mode === "ask" ? "waiting" : "sent", side: "in" });
		await this.host.recall?.(conversation.id, envelope.text).catch(() => undefined);
		// What's being answered and the task that submits it and reports its answer go in one commit. No process
		// waits meanwhile, and after a restart the answer still goes back.
		await this.host.submitWatched(conversation.id, "peer", envelope.id, { type: "input", content: envelope.text, entry: { kind: AGENT_ENTRY, data: envelope }, whenBusy: "followUp", requestId: `amsg:${envelope.id}` }, (s) => {
			s.inbound = { ...(s.inbound ?? {}), [conversationId]: { traceId: envelope.traceId, hop: envelope.hop, envelopeId: envelope.id } };
			s.serving = [...(s.serving ?? []), { envelopeId: envelope.id, watched: true, from: envelope.from, conversationId, mode: envelope.mode as "ask" | "tell", ...(envelope.requestId ? { requestId: envelope.requestId } : {}), traceId: envelope.traceId, hop: envelope.hop }].slice(-MAX_LOG);
		});
	}

	/**
	 * A message was answered (its watcher says so): the answer goes back (asks), and the cost is logged. May run again
	 * after a crash: the answer goes back before the message is marked done, and the asker takes a reply only once.
	 */
	async answered(envelopeId: string, unanswered?: Unanswered): Promise<void> {
		const serving = (await this.host.read()).serving?.find((s) => s.envelopeId === envelopeId);
		if (!serving || serving.done) return;
		const { answer, error, costUsd } = await this.answerOf(serving.conversationId, envelopeId);
		// The conversation's own error first (it names the provider); then why pi-durable says it went unanswered.
		const why = error ?? (unanswered ? whyUnanswered(unanswered) : answer ? undefined : "It finished without writing an answer.");
		const problem = why ? `${this.def.name} couldn't answer. ${why}${answer ? `\n\nWhat it wrote before that:\n${answer}` : ""}` : undefined;
		const done = () =>
			this.host.write((s) => {
				const x = s.serving?.find((y) => y.envelopeId === envelopeId);
				if (x) x.done = true;
				s.serving = (s.serving ?? []).filter((y) => !y.done);
			});
		// A notice needs no answer: only an error is worth keeping with it.
		const failed = serving.mode === "ask" ? problem : (error ?? (unanswered && problem));
		await this.patchLog(envelopeId, "in", { status: failed ? "failed" : serving.mode === "ask" ? "replied" : "sent", ...(answer ? { reply: answer } : {}), ...(failed ? { error: failed } : {}), costUsd });
		if (serving.mode !== "ask") return done();
		const reply: Envelope = {
			id: this.id("amsg"),
			mode: "reply",
			from: this.me,
			to: serving.from,
			text: problem ?? answer,
			...(problem ? { failed: true as const } : {}),
			traceId: serving.traceId,
			hop: serving.hop,
			parent: envelopeId,
			requestId: serving.requestId!,
			at: new Date(this.host.now()).toISOString(),
		};
		await this.host.deliver(serving.from.id, reply).catch(() => undefined);
		await done();
	}

	/** The last answer after a message in a conversation, what producing it cost, and the error it ended in, if any. */
	private async answerOf(conversationId: string, envelopeId: string): Promise<{ answer: string; error?: string; costUsd: number }> {
		const conversation = await this.host.harness.conversation(Number(conversationId) as never, this.host.context);
		if (!conversation) return { answer: "", costUsd: 0 };
		// The active transcript, as the model sees it.
		const entries = (await conversation.context(this.host.context)).entries as unknown as readonly { kind: string; data?: { id?: string }; model?: { role: string; content?: unknown; usage?: { cost?: { total?: number } }; stopReason?: string; errorMessage?: string; provider?: string }[] }[];
		const start = entries.findIndex((e) => e.kind === AGENT_ENTRY && e.data?.id === envelopeId);
		let answer = "";
		let error: string | undefined;
		let costUsd = 0;
		for (const e of entries.slice(start + 1)) {
			if (e.kind === AGENT_ENTRY || e.kind === "piopio.user") break;
			const m = e.model?.[0];
			if (m?.role !== "assistant") continue;
			costUsd += m.usage?.cost?.total ?? 0;
			// The last response decides: an attempt that failed and was tried again with success isn't an error.
			error = m.stopReason === "error" ? describeModelError(m.errorMessage, m.provider).message : undefined;
			const text = Array.isArray(m.content) ? (m.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("") : "";
			if (text.trim()) answer = text.trim();
		}
		return { answer, ...(error ? { error } : {}), costUsd };
	}

	/** Messages left being answered by an engine from before they had a watcher: followed in memory, as they were. */
	async resume(): Promise<void> {
		for (const s of (await this.host.read()).serving ?? []) {
			if (s.done || s.watched) continue;
			const conversation = await this.host.harness.conversation(Number(s.conversationId) as never, this.host.context);
			if (!conversation) continue;
			void conversation.waitForIdle(this.host.context).then(() => this.answered(s.envelopeId), () => undefined);
		}
		// Asks need nothing here: a parked call sleeps through the restart, and the answer to one that was cut off is
		// refused by its task and comes back as a follow-up (`receiveReply`).
	}

	async logs(): Promise<PeerLog[]> {
		return (await this.host.read()).peerLog ?? [];
	}

	// ── Tools ──

	private makeTools() {
		const self = this;
		const agentParam = Type.String({ description: "The agent's name or id" });
		const ask = defineTool({
			name: "ask_agent",
			description: "Ask another of the owner's agents something and wait for its answer (up to a few minutes; a later answer comes back here as a new message).",
			parameters: Type.Object({ agent: agentParam, message: Type.String() }),
			execute: async (args, api, context) => {
				const parked = api.checkpoint as AskCheckpoint | undefined;
				if (api.wake === undefined || !parked) {
					// A fresh call: send, then park until the answer's signal or the timeout. No process waits meanwhile.
					let sent: { envelope: Envelope; to: AgentRef };
					try {
						sent = await self.send("ask", args.agent, args.message, String(api.conversationId), String(api.taskId));
					} catch (error) {
						return { output: [{ type: "text", text: (error as Error).message }], isError: true };
					}
					const { envelope, to } = sent;
					const checkpoint: AskCheckpoint = { requestId: envelope.requestId!, envelopeId: envelope.id, traceId: envelope.traceId, to };
					return { kind: "sleep", signals: [AgentReplied.key(checkpoint.requestId)], until: api.now() + self.host.askTimeoutMs, checkpoint };
				}
				// Woken: by the answer (kept in the log), or by the timeout.
				const { to, envelopeId, traceId, requestId } = parked;
				const woke = await api.readSignal(AgentReplied, requestId, context);
				const logged = woke?.kind === "value" ? (await self.host.read()).peerLog?.find((e) => e.id === envelopeId && e.side === "out") : undefined;
				// It couldn't answer: the reason, as a failed call, so it isn't taken for the answer.
				if (logged?.status === "failed" && logged.error) return { output: [{ type: "text", text: logged.error }], details: { to, envelopeId, traceId, mode: "ask", status: "failed" } as never, isError: true };
				const reply = logged?.reply;
				const details = { to, envelopeId, traceId, mode: "ask", ...(reply !== undefined ? { reply, status: "replied" } : { status: "no_reply" }) };
				return { output: [{ type: "text", text: reply !== undefined ? reply : `No answer from ${to.name} yet. When it answers, it comes back to this conversation.` }], details: details as never };
			},
			// Stopped while it waited: the question is dropped, so a later answer doesn't start a turn nobody asked for.
			cancel: async (_args, api) => {
				const parked = api.checkpoint as AskCheckpoint | undefined;
				if (parked) await self.host.write((s) => void (s.asks = (s.asks ?? []).filter((a) => a.requestId !== parked.requestId)));
			},
		});
		const tell = defineTool({
			name: "tell_agent",
			description: "Tell another of the owner's agents something it should know (a notice: “the report is ready”, “the owner is away this week”), without waiting for an answer. Not for handing it work to do: work goes to the owner, or to a project conversation with Piopio.",
			parameters: Type.Object({ agent: agentParam, message: Type.String() }),
			execute: async (args, api) => {
				try {
					const { envelope, to } = await self.send("tell", args.agent, args.message, String(api.conversationId));
					return { output: [{ type: "text", text: `Told ${to.name}.` }], details: { to, envelopeId: envelope.id, traceId: envelope.traceId, mode: "tell", status: "sent" } as never };
				} catch (error) {
					return { output: [{ type: "text", text: (error as Error).message }], isError: true };
				}
			},
		});
		return { ask, tell };
	}
}
