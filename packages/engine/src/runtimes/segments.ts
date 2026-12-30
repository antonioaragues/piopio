/**
 * A conversation that changed who runs it (docs/spec/31 CA7): Piopio's agent and the coding agents, in any order. Each runner keeps its own
 * history file, so the conversation is a list of segments: the earlier ones (`Segment`, kept in the catalog) and the
 * current one (the entry's own `sessionFile` or `agentFile`). The transcript shows every segment in order, with a line
 * where it switched; the new runner starts from a brief of where the work stands (handoff.ts), sent once as a text
 * attachment ("Conversation so far.md") with the first message after the switch.
 */
import { existsSync, readFileSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { AssistantItem, Attachment, ContainerRef, ModelRef, SessionEvent, Snapshot, TimelineItem } from "@piopio/protocol";
import { agentName, isCodingAgent } from "../coding-agents.js";
import { TimelineBuilder, toUsage, type PiMessage } from "@piopio/runtime";
import { sdkMessages, SdkEventMapper } from "../timeline/pi-sdk.js";
import type { Runtime, SubmitOptions } from "./runtime.js";

/** An earlier part of a conversation: who ran it, and its history file. */
export type Segment = { model: ModelRef; sessionFile?: string; agentFile?: string; at: string };

/** Who runs a model: Piopio's agent, or a coding agent by name. */
export const runnerName = (model: ModelRef): string => (isCodingAgent(model.provider) ? agentName(model.provider) : "Piopio's agent");

/** Whether two models are run by the same agent, so changing between them keeps its session. */
export const sameRunner = (a: ModelRef, b: ModelRef): boolean => (isCodingAgent(a.provider) || isCodingAgent(b.provider) ? a.provider === b.provider : true);

/** A history file's items as the transcript shows them (pi session or a coding agent's copy), without opening a runtime. */
export function fileItems(ref: ContainerRef, files: { sessionFile?: string; agentFile?: string }): TimelineItem[] {
	const builder = new TimelineBuilder(ref);
	if (files.agentFile && existsSync(files.agentFile)) {
		try {
			const stored = JSON.parse(readFileSync(files.agentFile, "utf8")) as { messages?: PiMessage[] };
			builder.reset(stored.messages ?? [], (i) => `m${i}`, false);
		} catch {
			return [];
		}
	} else if (files.sessionFile && existsSync(files.sessionFile)) {
		builder.reset(sdkMessages(SessionManager.open(files.sessionFile).buildSessionContext().messages as unknown as PiMessage[]), (i) => SdkEventMapper.idOf(i), false);
	} else return [];
	return builder.snapshot().items;
}

/**
 * Every request a stored conversation paid for: all branches, what a compaction summarized and the compaction's own
 * request, not only what it shows (the usage ledger's backfill, docs/spec/34 §8.1). Usage and model only; no content.
 */
export function fileAnswers(files: { sessionFile?: string; agentFile?: string }): AssistantItem[] {
	let messages: PiMessage[] = [];
	try {
		if (files.agentFile && existsSync(files.agentFile)) messages = (JSON.parse(readFileSync(files.agentFile, "utf8")) as { messages?: PiMessage[] }).messages ?? [];
		else if (files.sessionFile && existsSync(files.sessionFile)) {
			// A compaction's summary was a model request too: its usage, as an answer with no words, in its place.
			messages = SessionManager.open(files.sessionFile)
				.getEntries()
				.flatMap((e) =>
					e.type === "message"
						? [e.message as unknown as PiMessage]
						: e.type === "compaction" && e.usage
							? [{ role: "assistant", content: [], usage: e.usage, timestamp: Date.parse(e.timestamp) } as unknown as PiMessage]
							: [],
				);
		}
	} catch {
		return [];
	}
	return messages.flatMap((m, i) => {
		if (m.role !== "assistant") return [];
		const a = m as Extract<PiMessage, { role: "assistant" }>;
		const usage = toUsage(a.usage);
		if (!usage) return [];
		const at = new Date(typeof a.timestamp === "number" ? a.timestamp : Date.now()).toISOString();
		return [{ kind: "assistant" as const, id: `f${i}`, at, parts: [], status: "done" as const, usage, ...(a.model ? { model: a.provider ? `${a.provider}/${a.model}` : a.model } : {}) }];
	});
}

const said = (items: readonly TimelineItem[]) => items.filter((i) => i.kind === "user" || i.kind === "assistant").length;

/**
 * The earlier segments' items, each id prefixed with its segment ("s0:m3"), and after each one the line that says who
 * runs the conversation from there on.
 */
export function pastItems(ref: ContainerRef, segments: readonly Segment[], current: ModelRef): TimelineItem[] {
	const out: TimelineItem[] = [];
	segments.forEach((segment, i) => {
		const items = fileItems(ref, segment).map((item) => ({ ...item, id: `s${i}:${item.id}` }) as TimelineItem);
		out.push(...items);
		const next = segments[i + 1]?.model ?? current;
		const count = said(out);
		const into = isCodingAgent(next.provider) ? `Now running in ${runnerName(next)}` : "Now running on Piopio's agent";
		out.push({ kind: "system", id: `switch:${i}`, at: segments[i + 1]?.at ?? segment.at, level: "info", text: `${into} · it starts from a summary of the ${count} message${count === 1 ? "" : "s"} above`, runnerSwitch: true });
	});
	return out;
}

/** The handoff as the attachment the first message after a switch carries. */
export function handoffAttachment(summary: string): Attachment {
	return { kind: "text", name: "Conversation so far.md", mimeType: "text/markdown", text: summary };
}

/** A conversation with earlier segments: their items first, then the current runtime's; everything else is the runtime's. */
export class SegmentedRuntime implements Runtime {
	readonly ref: ContainerRef;
	edit?: Runtime["edit"];
	regenerate?: Runtime["regenerate"];
	switchBranch?: Runtime["switchBranch"];
	removeQueued?: Runtime["removeQueued"];
	steerQueued?: Runtime["steerQueued"];
	queueAfter?: Runtime["queueAfter"];

	constructor(
		readonly inner: Runtime,
		private readonly past: TimelineItem[],
		/** The summary for the first message after the switch, how to mark it sent, and who ran it before (Undo). */
		private handoff?: { summary: string; sent: () => void; from: ModelRef },
	) {
		this.ref = inner.ref;
		if (inner.edit) this.edit = (id, text) => inner.edit!(id, text);
		if (inner.regenerate) this.regenerate = (id) => inner.regenerate!(id);
		if (inner.switchBranch) this.switchBranch = (b) => inner.switchBranch!(b);
		if (inner.removeQueued) this.removeQueued = (id) => inner.removeQueued!(id);
		if (inner.steerQueued) this.steerQueued = (id) => inner.steerQueued!(id);
		if (inner.queueAfter) this.queueAfter = (messages) => inner.queueAfter!(messages);
	}

	snapshot(): Snapshot {
		const s = this.inner.snapshot();
		return { ...s, items: [...this.past, ...s.items], state: this.withHandoff(s.state) };
	}

	private withHandoff(state: Snapshot["state"]): Snapshot["state"] {
		return this.handoff ? { ...state, handoff: { from: this.handoff.from } } : state;
	}

	onEvents(listener: (events: SessionEvent[]) => void): () => void {
		return this.inner.onEvents((events) =>
			listener(
				events.map((e) =>
					e.type === "resnapshot" ? { ...e, snapshot: { ...e.snapshot, items: [...this.past, ...e.snapshot.items], state: this.withHandoff(e.snapshot.state) } } : e.type === "state" ? { ...e, state: this.withHandoff(e.state) } : e,
				),
			),
		);
	}

	/**
	 * The first message after the switch carries the summary. It's taken before the await, so a second message sent
	 * meanwhile doesn't carry it too, and put back if the message didn't go: it isn't lost with it.
	 */
	async submit(text: string, options: SubmitOptions) {
		const handoff = this.handoff;
		if (!handoff) return this.inner.submit(text, options);
		this.handoff = undefined;
		let result: Awaited<ReturnType<Runtime["submit"]>>;
		try {
			result = await this.inner.submit(text, { ...options, attachments: [handoffAttachment(handoff.summary), ...(options.attachments ?? [])] });
		} catch (error) {
			this.handoff ??= handoff;
			throw error;
		}
		handoff.sent();
		return result;
	}

	abort() {
		return this.inner.abort();
	}
	configure(change: Parameters<Runtime["configure"]>[0]) {
		return this.inner.configure(change);
	}
	close() {
		return this.inner.close();
	}
}

/** The runtime under a segmented one (for what only a Build session or Claude Code can do). */
export const innerOf = (runtime: Runtime): Runtime => (runtime instanceof SegmentedRuntime ? runtime.inner : runtime);
