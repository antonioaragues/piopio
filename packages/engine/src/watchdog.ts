/**
 * The Watchdog (docs/spec/17 §4, DP1): a part of the engine outside every conversation that notices when one is
 * stuck, and says so. It never stops or steers a conversation itself. Rules, no model:
 *
 * - **W1 Silent:** a running turn with nothing new (no item, no tool output) for `silentMs` (10 min).
 * - **W2 Looping:** the same tool call with the same arguments 3 times in a row, or the same command failing 3 times in
 *   a row. Keys and scrolling don't count. Its note goes when the turn ends.
 * - **W3 Waiting on you:** an approval or question unanswered for `waitingMs` (30 min): one reminder, not repeated.
 *
 * Where a note goes is the host's call (sessions.ts): a side conversation's or a subagent's to its parent,
 * yours to Needs you, with a notification. W4 (parked or faulted)
 * and W5 (over budget) are already the agents' Inbox and budgets.
 *
 * Besides its own rules it keeps what a conversation reported itself (`report_problem`, roadmap HL2): something wrong
 * with the task or its setup, from a run nobody was watching. Those notes are the run's word, not the Watchdog's
 * guess, so they don't move on with the conversation: they stay in Needs you until you dismiss them, or until the
 * factory job the conversation worked for is over.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ContainerRef } from "@piopio/protocol";
import type { Runtime } from "./runtimes/runtime.js";
import { readJsonFile, writeFileAtomic } from "./atomic.js";

export type WatchdogRule = "silent" | "looping" | "waiting" | "reported";

/** A note about one of your conversations, in Needs you until you dismiss it or it moves on (a reported one only when dismissed). */
export type WatchdogNote = { id: string; ref: ContainerRef; title: string; rule: WatchdogRule; text: string; at: string };

export type WatchdogOptions = {
	/** W1: how long a running turn may go without anything new (default 10 min). */
	silentMs?: number;
	/** W3: how long an approval or question may wait before the reminder (default 30 min). */
	waitingMs?: number;
	/** How often the clock rules are checked (default 1 min). */
	tickMs?: number;
	now?: () => number;
};

export interface WatchdogHost {
	/** Sends the note where it belongs (a parent); "you" when it's one of your own. */
	deliver(ref: ContainerRef, rule: WatchdogRule, text: string): "elsewhere" | "you";
	title(ref: ContainerRef): string;
	/** A notification on the Mac. */
	notify(ref: ContainerRef, title: string, message: string): void;
	/** Needs you's notes changed. */
	changed(): void;
}

type Watched = {
	ref: ContainerRef;
	running: boolean;
	lastAt: number;
	/** What's running now, for the silent note ("while running npm test"). */
	tool?: string;
	/** The last tool call and how many times it came in a row; anything else in between starts again. */
	call?: { sig: string; n: number };
	/** The last command that failed, the same way: its arguments may differ (a time limit). */
	failing?: { command: string; n: number };
	looped: Set<string>;
	silent: boolean;
	waitingSince?: number;
	waitingFor?: string;
	reminded: boolean;
};

const minutes = (ms: number) => {
	const m = Math.round(ms / 60_000);
	return m >= 1 ? `${m} minute${m === 1 ? "" : "s"}` : `${Math.round(ms / 1000)} seconds`;
};
const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text);
/** Pressing Tab, or scrolling down a page, again and again is how they're used: never a loop. */
const REPEATS = new Set(["browser_key", "browser_scroll", "computer_key", "computer_scroll"]);
/** Reported notes kept per conversation: a run that reports in a loop doesn't fill Needs you. */
const MAX_REPORTED = 3;

export class Watchdog {
	private readonly watched = new Map<string, Watched>();
	private readonly seen = new WeakSet<Runtime>();
	private notes: WatchdogNote[] = [];
	private timer?: NodeJS.Timeout;
	private readonly silentMs: number;
	private readonly waitingMs: number;
	private readonly now: () => number;

	constructor(
		private readonly host: WatchdogHost,
		private readonly file: string,
		options: WatchdogOptions = {},
	) {
		this.silentMs = options.silentMs ?? 10 * 60_000;
		this.waitingMs = options.waitingMs ?? 30 * 60_000;
		this.now = options.now ?? Date.now;
		// What a turn was doing went with the engine that ran it; only what a conversation reported itself is still so.
		this.notes = readJsonFile<WatchdogNote[]>(file, () => []).filter((n) => n.rule === "reported");
		this.timer = setInterval(() => this.tick(), options.tickMs ?? 60_000);
		this.timer.unref?.();
	}

	/** The Mac slept for `ms`: that time doesn't count as a conversation being silent, or as you keeping it waiting. */
	slept(ms: number): void {
		for (const w of this.watched.values()) {
			w.lastAt += ms;
			if (w.waitingSince !== undefined) w.waitingSince += ms;
		}
	}

	stop(): void {
		clearInterval(this.timer);
	}

	list(): WatchdogNote[] {
		return this.notes;
	}

	dismiss(id: string): void {
		this.drop((n) => n.id === id);
	}

	/** A conversation was deleted: its notes go with it (nothing could make them move on any more). */
	forget(ids: readonly string[]): void {
		const gone = new Set(ids);
		for (const id of gone) this.watched.delete(id);
		this.drop((n) => gone.has(n.ref.id));
	}

	/** The factory job these conversations worked for is over: what they said was wrong with it asks nothing of you now. */
	settled(ids: readonly string[]): void {
		const over = new Set(ids);
		this.drop((n) => over.has(n.ref.id));
	}

	/** On start: notes left over from conversations deleted before forget existed (or while the engine was down). */
	prune(exists: (id: string) => boolean): void {
		this.drop((n) => !exists(n.ref.id));
	}

	/**
	 * A problem a conversation reported itself (`report_problem`): into Needs you with a notification, whoever's it is
	 * (a subagent's too: it's about Piopio's setup, which only you can fix). The same text again only moves it up.
	 */
	report(ref: ContainerRef, text: string): void {
		const line = text.trim();
		if (!line) return;
		const title = this.host.title(ref);
		const others = this.notes.filter((n) => !(n.ref.id === ref.id && n.rule === "reported" && n.text === line));
		const theirs = others.filter((n) => n.ref.id === ref.id && n.rule === "reported");
		const dropped = new Set(theirs.slice(0, Math.max(0, theirs.length - (MAX_REPORTED - 1))).map((n) => n.id));
		this.notes = [...others.filter((n) => !dropped.has(n.id)), { id: `wd_${this.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ref, title, rule: "reported", text: line, at: new Date(this.now()).toISOString() }];
		this.save();
		this.host.notify(ref, title, `Reported a problem: ${short(line)}`);
	}

	/** Follows a conversation (a Build session or a chat) while it's open. */
	watch(ref: ContainerRef, runtime: Runtime): void {
		if (this.seen.has(runtime)) return;
		this.seen.add(runtime);
		const w: Watched = { ref, running: runtime.snapshot().state.status === "running", lastAt: this.now(), looped: new Set(), silent: false, reminded: false };
		this.watched.set(ref.id, w);
		runtime.onEvents((events) => {
			for (const e of events) this.event(w, e);
		});
	}

	private event(w: Watched, e: Parameters<Parameters<Runtime["onEvents"]>[0]>[0][number]): void {
		w.lastAt = this.now();
		if (e.type === "state") {
			if (e.state.status === "running" && !w.running) {
				// A new turn: what the last one did no longer counts, and its notes have moved on (not what it reported).
				w.running = true;
				w.call = undefined;
				w.failing = undefined;
				w.looped.clear();
				w.silent = false;
				this.drop((n) => n.ref.id === w.ref.id && n.rule !== "reported");
			}
			if (e.state.status === "waiting_approval") {
				if (w.waitingSince === undefined) {
					w.waitingSince = this.now();
					w.waitingFor = e.state.prompts?.[0]?.title;
					w.reminded = false;
				}
			} else w.waitingSince = undefined;
			if (e.state.status === "idle" || e.state.status === "error") {
				w.running = false;
				w.tool = undefined;
				// The turn is over: whatever it was doing, it isn't any more.
				this.drop((n) => n.ref.id === w.ref.id && n.rule !== "reported");
			}
			return;
		}
		if ((e.type === "item.added" || e.type === "item.updated") && e.item.kind === "tool") {
			// Anything new from it means it isn't silent any more.
			if (w.silent) {
				w.silent = false;
				this.drop((n) => n.ref.id === w.ref.id && n.rule === "silent");
			}
			const item = e.item;
			if (item.status === "running") w.tool = item.tool === "bash" ? `\`${short(String((item.args as { command?: string } | undefined)?.command ?? "bash"))}\`` : item.tool;
			const sig = `${item.tool} ${JSON.stringify(item.args ?? {})}`;
			if (e.type === "item.added") {
				const n = w.call?.sig === sig ? w.call.n + 1 : 1;
				w.call = { sig, n };
				const command = item.tool === "bash" ? String((item.args as { command?: string } | undefined)?.command ?? "") : undefined;
				if (command === undefined || command !== w.failing?.command) w.failing = undefined;
				if (n >= 3 && !w.looped.has(sig) && !REPEATS.has(item.tool)) {
					w.looped.add(sig);
					// Its arguments are for a parent, which can act on them; you see what it did, not JSON.
					if (command) this.fire(w, "looping", `may be repeating itself: it ran \`${short(command)}\` ${n} times in a row.`);
					else this.fire(w, "looping", `may be repeating itself: it called ${item.tool} ${n} times in a row.`, `The same arguments each time: ${short(JSON.stringify(item.args ?? {}))}`);
				}
			}
			if (item.status === "error" && item.tool === "bash") {
				const command = String((item.args as { command?: string } | undefined)?.command ?? "");
				const n = w.failing?.command === command ? w.failing.n + 1 : 1;
				w.failing = { command, n };
				const failSig = `failing ${command}`;
				// The same call repeated has already said so: one cause, one note.
				if (n >= 3 && !w.looped.has(failSig) && !w.looped.has(sig)) {
					w.looped.add(failSig);
					this.fire(w, "looping", `may be repeating itself: \`${short(command)}\` failed ${n} times in a row.`);
				}
			}
			if (item.status !== "running") w.tool = undefined;
		}
	}

	/** The clock rules: W1 and W3. */
	tick(): void {
		const now = this.now();
		for (const w of this.watched.values()) {
			if (w.running && w.waitingSince === undefined && !w.silent && now - w.lastAt >= this.silentMs) {
				w.silent = true;
				this.fire(w, "silent", `looks stuck: nothing new for ${minutes(now - w.lastAt)}${w.tool ? ` while running ${w.tool}` : ""}.`);
			}
			if (w.waitingSince !== undefined && !w.reminded && now - w.waitingSince >= this.waitingMs) {
				w.reminded = true;
				this.host.notify(w.ref, this.host.title(w.ref), `Still waiting for you after ${minutes(now - w.waitingSince)}${w.waitingFor ? `: ${w.waitingFor}` : ""}`);
			}
		}
	}

	/** `detail` goes only to a parent. */
	private fire(w: Watched, rule: WatchdogRule, text: string, detail?: string): void {
		if (this.host.deliver(w.ref, rule, detail ? `${text} ${detail}` : text) === "elsewhere") return;
		const title = this.host.title(w.ref);
		this.notes = [...this.notes.filter((n) => !(n.ref.id === w.ref.id && n.rule === rule)), { id: `wd_${this.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ref: w.ref, title, rule, text: `It ${text}`, at: new Date(this.now()).toISOString() }];
		this.save();
		this.host.notify(w.ref, title, `It ${text}`);
	}

	private drop(which: (n: WatchdogNote) => boolean): void {
		const kept = this.notes.filter((n) => !which(n));
		if (kept.length === this.notes.length) return;
		this.notes = kept;
		this.save();
	}

	private save(): void {
		mkdirSync(dirname(this.file), { recursive: true });
		writeFileAtomic(this.file, JSON.stringify(this.notes, null, "\t"));
		this.host.changed();
	}
}
