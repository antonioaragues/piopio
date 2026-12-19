/**
 * Picking up after a stop (docs/spec/58 PU1): while a conversation's turn runs, or messages wait to be sent, it has a
 * mark in `turns.json`. A clean stop writes `engine-exit.json`. At the next start a mark that's still there is a turn the
 * stop cut: the conversation is Interrupted until you Continue or Dismiss it (PU2), and its queued messages are kept
 * (PU6). Without the exit file the stop was a crash or a power loss.
 *
 * Agents aren't marked: pi-durable picks their runs up by itself (06 PR6). Nor are conversations that run on your
 * server (33 PS3): a stop here doesn't cut them.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Interruption, SessionEvent, SessionState, TimelineItem } from "@piopio/protocol";
import { readJsonFile, writeFileAtomic } from "../atomic.js";

export type QueuedMessage = { text: string; mode: "steer" | "followUp" };

export type TurnMark = {
	/** When the turn started, and when the mark last changed. */
	startedAt: string;
	at: string;
	/** A turn was running (not only messages waiting, for Setup or a compaction). */
	running: boolean;
	/** The tool call running now, in a few words (`npm test`, "edit src/app.ts"). */
	tool?: string;
	queued: QueuedMessage[];
};

/** What a cut left: the conversation's `interrupted`, and the messages that were waiting. */
export type Cut = { interrupted: Interruption; queued: QueuedMessage[] };

const MARKS = "turns.json";
const EXIT = "engine-exit.json";

export class TurnMarks {
	private readonly marks = new Map<string, TurnMark>();
	private written = "{}";
	private frozen = false;

	constructor(
		private readonly home: string,
		private readonly now: () => Date = () => new Date(),
	) {}

	/**
	 * At startup, before anything runs: the turns the last stop cut, by conversation id. Both files are read and
	 * removed, so a cut is reported once.
	 */
	recover(): Map<string, Cut> {
		const marksFile = join(this.home, MARKS);
		const exitFile = join(this.home, EXIT);
		const marks = readJsonFile<Record<string, TurnMark>>(marksFile, () => ({}));
		const exit = readJsonFile<{ at?: string } | undefined>(exitFile, () => undefined);
		for (const file of [marksFile, exitFile]) if (existsSync(file)) rmSync(file, { force: true });
		const cuts = new Map<string, Cut>();
		for (const [id, mark] of Object.entries(marks)) {
			if (!mark || typeof mark.startedAt !== "string") continue;
			const queued = (mark.queued ?? []).filter((q) => typeof q.text === "string" && q.text.trim());
			if (!mark.running && queued.length === 0) continue;
			cuts.set(id, {
				interrupted: {
					at: exit?.at ?? mark.at ?? mark.startedAt,
					reason: exit ? "quit" : "crash",
					startedAt: mark.startedAt,
					running: mark.running,
					...(mark.tool ? { tool: mark.tool } : {}),
					...(queued.length ? { queued: queued.length } : {}),
				},
				queued,
			});
		}
		return cuts;
	}

	/** A conversation's events: its mark follows its state (running, waiting on you, queued) and the tool running now. */
	observe(id: string, events: readonly SessionEvent[]): void {
		if (this.frozen) return;
		let mark = this.marks.get(id);
		const before = mark ? JSON.stringify(mark) : undefined;
		for (const e of events) {
			if (e.type === "state" || e.type === "resnapshot") {
				const state: SessionState = e.type === "state" ? e.state : e.snapshot.state;
				const running = state.status === "running" || state.status === "waiting_approval";
				const queued = state.queue.flatMap((q) => (q.text?.trim() ? [{ text: q.text, mode: q.mode }] : []));
				if (!running && queued.length === 0) {
					mark = undefined;
					continue;
				}
				const at = this.now().toISOString();
				const tool = running ? mark?.tool : undefined;
				mark = { startedAt: mark?.startedAt ?? at, at, running, queued, ...(tool ? { tool } : {}) };
			} else if ((e.type === "item.added" || e.type === "item.updated") && e.item.kind === "tool" && mark?.running) {
				const tool = describeTool(e.item);
				const at = this.now().toISOString();
				if (e.item.status === "running" || e.item.status === "pending_approval") mark = { ...mark, at, tool };
				else if (mark.tool === tool) {
					mark = { ...mark, at };
					delete mark.tool;
				}
			}
		}
		if (mark) this.marks.set(id, mark);
		else this.marks.delete(id);
		if ((mark ? JSON.stringify(mark) : undefined) !== before) this.write();
	}

	/** A conversation that's gone (deleted, moved to your server) has no mark. */
	forget(id: string): void {
		if (this.frozen || !this.marks.delete(id)) return;
		this.write();
	}

	/**
	 * A clean stop, before anything is closed: the marks stay as they are (closing a conversation stops its turn, and
	 * that isn't the turn ending), and the exit file says the stop was clean.
	 */
	stopping(): void {
		if (this.frozen) return;
		this.frozen = true;
		writeFileAtomic(join(this.home, EXIT), JSON.stringify({ at: this.now().toISOString() }));
	}

	private write(): void {
		const text = JSON.stringify(Object.fromEntries(this.marks));
		if (text === this.written) return;
		this.written = text;
		writeFileAtomic(join(this.home, MARKS), text);
	}
}

/** A tool call in a few words: a command as written (its first line), a file with what was done to it, else the tool. */
export function describeTool(item: Extract<TimelineItem, { kind: "tool" }>): string {
	const args = (item.args && typeof item.args === "object" ? item.args : {}) as Record<string, unknown>;
	if (typeof args.command === "string" && args.command.trim()) {
		const line = args.command.trim().split("\n")[0]!;
		return `\`${line.length > 80 ? `${line.slice(0, 79)}…` : line}\``;
	}
	const path = [args.path, args.file_path, args.file].find((p): p is string => typeof p === "string" && p.length > 0);
	return path ? `${item.tool} ${path}` : item.tool;
}

/** What Continue tells the model (docs/spec/58 PU3), after the `[Continue] ` the app draws as a line. */
export function continuationNote(cut: Interruption): string {
	const how = cut.reason === "quit" ? "Piopio quit" : "Piopio stopped unexpectedly (a crash, or the Mac lost power)";
	const what = cut.tool
		? `${cut.tool} was running and got no result: it may or may not have finished, so check before doing it again.`
		: "Your last answer may have been cut off.";
	return `${how} in the middle of your last turn. ${what} Go on with what you were doing, from where it stopped.`;
}

export const CONTINUE_PREFIX = "[Continue] ";
