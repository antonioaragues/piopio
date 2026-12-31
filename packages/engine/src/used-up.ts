/**
 * Which plans and accounts are used up, and until when (docs/spec/62 §7). Shared by every conversation and kept in
 * `<home>/used-up.json`, so a restart doesn't ask an empty plan again. Two ways into one plan count as one: Codex and a
 * ChatGPT sign-in empty the same one.
 */
import { join } from "node:path";
import type { ModelInfo } from "@piopio/protocol";
import { readJsonFile, writeFileAtomic } from "./atomic.js";

/** How long one rests when the provider didn't say: then it's tried again. */
export const UNKNOWN_REST_MS = 60 * 60_000;
/** Never less than this, so a reset time that's just past can't make it go round in circles. */
const LEAST_REST_MS = 60_000;

type Rest = { until: number; /** The provider said when; otherwise it's a guess, never shown. */ said: boolean };
type Paid = Pick<ModelInfo, "provider" | "id" | "name" | "billing">;

/** What's emptied when a model runs out: the plan, or the provider's account. */
export function planOf(m: Pick<ModelInfo, "provider" | "billing">): string {
	const billing = m.billing ?? "";
	if (/subscription|plan/i.test(billing)) {
		if (/chatgpt/i.test(billing)) return "chatgpt";
		if (/claude/i.test(billing)) return "claude";
	}
	return m.provider;
}

export class UsedUp {
	private readonly file: string;
	private rests: Record<string, Rest>;

	constructor(
		home: string,
		private readonly now: () => number = Date.now,
	) {
		this.file = join(home, "used-up.json");
		this.rests = readJsonFile<Record<string, Rest>>(this.file, () => ({}));
	}

	/** `m` ran out until `until` (ms), when the provider said. `family`: only Claude's models of that name ("opus"). */
	mark(m: Paid, until?: number, family?: string): void {
		const now = this.now();
		this.rests = Object.fromEntries(Object.entries(this.rests).filter(([, r]) => r.until > now));
		this.rests[family ? `${planOf(m)}:${family}` : planOf(m)] = { until: Math.max(until ?? now + UNKNOWN_REST_MS, now + LEAST_REST_MS), said: until !== undefined };
		this.save();
	}

	/** It answered, so it isn't used up, whatever was noted. */
	works(m: Paid): void {
		const keys = this.keysOf(m).filter((k) => k in this.rests);
		if (!keys.length) return;
		for (const k of keys) delete this.rests[k];
		this.save();
	}

	/** Clears a guessed rest (when the provider gave no reset time, e.g. credits the user may have topped up). */
	clearGuess(m: Paid): void {
		const keys = this.keysOf(m).filter((k) => k in this.rests && !this.rests[k]!.said);
		if (!keys.length) return;
		for (const k of keys) delete this.rests[k];
		this.save();
	}

	/** Whether anything is used up now. */
	any(): boolean {
		return Object.values(this.rests).some((r) => r.until > this.now());
	}

	is(m: Paid): boolean {
		return this.keysOf(m).some((k) => (this.rests[k]?.until ?? 0) > this.now());
	}

	/** When it's back, if the provider said (all of what holds it). */
	until(m: Paid): number | undefined {
		const held = this.keysOf(m).flatMap((k) => (this.rests[k] && this.rests[k].until > this.now() ? [this.rests[k]] : []));
		return held.length && held.every((r) => r.said) ? Math.max(...held.map((r) => r.until)) : undefined;
	}

	private keysOf(m: Paid): string[] {
		const plan = planOf(m);
		const families = Object.keys(this.rests).filter((k) => k.startsWith(`${plan}:`) && `${m.id} ${m.name}`.toLowerCase().includes(k.slice(plan.length + 1)));
		return [plan, ...families];
	}

	private save(): void {
		writeFileAtomic(this.file, JSON.stringify(this.rests));
	}
}

/** Whether an agent's words for why it stopped mean its plan or credits ran out, not another kind of limit. */
export function saysRanOut(text: string): boolean {
	return /usage limit|(hit|reached) your [\w\s-]{0,30}limit|\blimit reached\b|out of (extra |your )?(usage|credits)|insufficient (credits|quota)|credit balance is too low|exceeded your current quota/i.test(text);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * When it's back, from the provider's words, in this Mac's time: "Try again at 1:58 PM", "try again in 2 hours 5
 * minutes", "Try again in ~125 min", "resets 3pm (Europe/Madrid)", "resets Dec 29, 3pm", "resets Mon 9:00am".
 */
export function resetIn(text: string, now = Date.now()): number | undefined {
	const span = /\b(?:in|after)\s+~?((?:\d+\s*(?:days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m)\b[\s,and]*)+)/i.exec(text);
	if (span) {
		let ms = 0;
		for (const [, n, unit] of span[1]!.matchAll(/(\d+)\s*([a-z]+)/gi)) ms += Number(n) * (/^d/i.test(unit!) ? 86_400_000 : /^h/i.test(unit!) ? 3_600_000 : 60_000);
		return now + ms;
	}
	const at = /\b(?:again|resets?|back)\s+(?:at|on)?\s*(?:(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+(?:at\s+)?)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(?:(\d{4}),?\s*)?(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
	if (!at) return undefined;
	const [, day, month, date, year, h, m, half] = at;
	// A bare number isn't a time ("resets 3 times").
	if (!m && !half) return undefined;
	const hours = half ? (Number(h) % 12) + (half.toLowerCase() === "pm" ? 12 : 0) : Number(h);
	if (hours > 23 || Number(m ?? 0) > 59) return undefined;
	const when = new Date(now);
	when.setHours(hours, Number(m ?? 0), 0, 0);
	if (month) {
		when.setFullYear(year ? Number(year) : when.getFullYear(), MONTHS.indexOf(month.toLowerCase()), Number(date));
		if (!year && when.getTime() <= now) when.setFullYear(when.getFullYear() + 1);
	} else if (day) {
		when.setDate(when.getDate() + ((DAYS.indexOf(day.toLowerCase()) - when.getDay() + 7) % 7));
		if (when.getTime() <= now) when.setDate(when.getDate() + 7);
	} else if (when.getTime() <= now) when.setDate(when.getDate() + 1);
	return when.getTime();
}
