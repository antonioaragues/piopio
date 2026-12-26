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
	/** That call was running (not waiting for approval) and acts outside the Mac: it may have happened (PU5). */
	outside?: boolean;
	queued: QueuedMessage[];
	/** How many times in a row this turn was continued by itself after a stop (PU5: at most once). */
	continued?: number;
};

/** What a cut left: the conversation's `interrupted`, and the messages that were waiting. */
export type Cut = { interrupted: Interruption; queued: QueuedMessage[] };

const MARKS = "turns.json";
const EXIT = "engine-exit.json";

export class TurnMarks {
	private readonly marks = new Map<string, TurnMark>();
	private written = "{}";
	private frozen = false;
	/** The next turn of these conversations is a continuation by itself: its mark carries the count (PU5). */
	private readonly nextContinued = new Map<string, number>();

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
					...(mark.tool && mark.outside ? { outside: true } : {}),
					...(queued.length ? { queued: queued.length } : {}),
					...(mark.continued ? { continued: mark.continued } : {}),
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
				const outside = running && mark?.outside;
				let continued = mark?.continued;
				if (!mark && this.nextContinued.has(id)) {
					continued = this.nextContinued.get(id);
					this.nextContinued.delete(id);
				}
				mark = { startedAt: mark?.startedAt ?? at, at, running, queued, ...(tool ? { tool } : {}), ...(outside ? { outside } : {}), ...(continued ? { continued } : {}) };
			} else if ((e.type === "item.added" || e.type === "item.updated") && e.item.kind === "tool" && mark?.running) {
				const tool = describeTool(e.item);
				const at = this.now().toISOString();
				if (e.item.status === "running" || e.item.status === "pending_approval") {
					// Only a call that ran may have happened: one still waiting for approval asks again.
					mark = { ...mark, at, tool };
					if (e.item.status === "running" && actsOutside(e.item.tool, e.item.args)) mark.outside = true;
					else delete mark.outside;
				} else if (mark.tool === tool) {
					mark = { ...mark, at };
					delete mark.tool;
					delete mark.outside;
				}
			}
		}
		if (mark) this.marks.set(id, mark);
		else this.marks.delete(id);
		if ((mark ? JSON.stringify(mark) : undefined) !== before) this.write();
	}

	/** The turn about to start goes on by itself after a stop (`count` in a row), or by your Continue (0). */
	continuing(id: string, count: number): void {
		if (count > 0) this.nextContinued.set(id, count);
		else this.nextContinued.delete(id);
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

/**
 * Tools that only read, or only change this Mac's files and Piopio's own state: one cut while it ran can run again
 * (after a look). Anything else acts outside (sends, posts, publishes, pays, drives other apps) or is unknown, and a
 * turn cut during it waits for a person (docs/spec/58 PU5).
 */
const INSIDE_TOOLS = new Set([
	// Files and the project.
	"read", "write", "edit", "grep", "find", "ls", "delete_file", "list_files", "read_file", "note_file", "present_files", "image", "show_visual",
	// Reading the web, mail, the calendar and Apple's apps.
	"web_search", "web_fetch", "mail_read", "mail_search", "mail_draft", "calendar_events", "calendar_free_time",
	"apple_calendar_calendars", "apple_calendar_events", "apple_contacts_find", "apple_notes_read", "apple_notes_search", "apple_reminders_list", "apple_reminders_lists", "apple_music_now",
	"browser_read", "browser_find", "browser_map", "browser_screenshot", "browser_console", "browser_requests", "browser_tabs", "browser_scroll", "browser_wait",
	"computer_apps", "computer_find", "computer_see", "computer_wait",
	// Piopio's own: plans, memory, conversations, helpers, processes, the simulator.
	"todo", "update_goal", "propose_plan", "propose_learnings", "learn", "remember", "recall", "recall_memory", "forget", "read_skill",
	"ask_user", "notify_user", "report_problem", "report_findings", "verdict", "revise_waiting", "request_add", "request_update", "tell_user",
	"read_conversation", "read_this_conversation", "search_conversations", "search_this_conversation", "list_conversations", "list_projects", "list_agents", "list_tasks", "list_automations",
	"task", "task_wait", "task_stop", "task_send", "side_start", "side_read", "side_send", "side_stop", "side_offer", "side_propose", "side_dismiss", "side_handoff",
	"process_list", "process_output", "process_stop",
	"simulator_devices", "simulator_boot", "simulator_build", "simulator_run", "simulator_logs", "simulator_screenshot", "simulator_open_url",
]);

/** Commands that act outside the Mac: pushes, pull requests and issues, publishes, deploys, requests that write, mail. */
const OUTSIDE_COMMANDS: RegExp[] = [
	/\bgit\s+push\b/,
	/\bgh\s+(pr|issue|release|repo|gist|workflow|run)\s+(create|merge|close|reopen|comment|review|edit|delete|ready|run|cancel|rerun|fork)\b/,
	/\bgh\s+api\b[^\n]*(-X|--method)\s*(POST|PUT|PATCH|DELETE)\b/i,
	/\b(npm|pnpm|yarn|bun)\s+publish\b/, /\bcargo\s+publish\b/, /\btwine\s+upload\b/, /\bgem\s+push\b/, /\bpod\s+trunk\s+push\b/,
	/\b(wrangler|vercel|netlify|fly|flyctl|firebase|railway|heroku)\b[^\n]*\b(deploy|publish|release)\b/, /\bterraform\s+(apply|destroy)\b/, /\bkubectl\s+(apply|delete|create|rollout)\b/,
	/\b(curl|wget|http|xh)\b[^\n]*(-X\s*(POST|PUT|PATCH|DELETE)|--request\s*(POST|PUT|PATCH|DELETE)|\s(-d|--data[a-z-]*|-F|--form|--post-data)\b)/i,
	/\b(sendmail|mail|mutt|osascript)\b/,
];

/** Whether a tool call acts outside the Mac (docs/spec/58 PU5): a cut one may have happened, so a person decides. */
export function actsOutside(tool: string, args: unknown): boolean {
	if (tool === "bash") {
		const command = args && typeof args === "object" ? (args as { command?: unknown }).command : undefined;
		return typeof command !== "string" || OUTSIDE_COMMANDS.some((re) => re.test(command));
	}
	return !INSIDE_TOOLS.has(tool);
}

/**
 * Why a cut turn waits for a person instead of going on by itself at the next start (docs/spec/58 PU5), or undefined
 * when it may go on: it already went on once and was cut again (a turn that crashes the engine mustn't loop), or the
 * call it was running acts outside the Mac and may have happened.
 */
export function staysAfterStop(cut: Interruption): string | undefined {
	if ((cut.continued ?? 0) >= 1) return "it was cut again after going on by itself once";
	if (cut.outside) return `${cut.tool ?? "a call that acts outside the Mac"} was running and may already have happened`;
	return undefined;
}

/** What Continue tells the model (docs/spec/58 PU3), after the `[Continue] ` the app draws as a line. */
export function continuationNote(cut: Interruption): string {
	if (cut.reason === "limit") return `${cut.out ?? "The model"} ran out in the middle of your last turn. Go on with what you were doing, from where it stopped.`;
	if (cut.reason === "offline") return "The model couldn't be reached during your last turn, and the retries ran out. It answers again now: go on with what you were doing, from where it stopped.";
	const how = cut.reason === "quit" ? "Piopio quit" : "Piopio stopped unexpectedly (a crash, or the Mac lost power)";
	const what = cut.tool
		? `${cut.tool} was running and got no result: it may or may not have finished, so check before doing it again.`
		: "Your last answer may have been cut off.";
	return `${how} in the middle of your last turn. ${what} Go on with what you were doing, from where it stopped.`;
}

export const CONTINUE_PREFIX = "[Continue] ";
