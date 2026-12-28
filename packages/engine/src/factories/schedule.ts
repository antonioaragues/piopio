/**
 * Work on a schedule (docs/spec/56 SF46): a factory puts the same item in its queue every day, weekday, week or month.
 * It's looked at with the line's tick, so an item comes up to two minutes after its time; one missed while the Mac
 * slept, or Piopio was closed, comes once when it's back. If the last one is still under way, that time is skipped.
 */
import { nextFire } from "@piopio/runtime";
import { systemZone, whenLabel } from "../automations/model.js";
import { EngineError } from "../models.js";
import type { Schedule } from "./model.js";

export type ScheduleDraft = Pick<Schedule, "every" | "day" | "at" | "what"> & { tz?: string };

const cronOf = (s: Pick<Schedule, "every" | "day" | "at">): string => {
	const [h, m] = s.at.split(":").map(Number);
	return `${m} ${h} ${s.every === "month" ? s.day : "*"} * ${s.every === "week" ? s.day : s.every === "weekday" ? "1-5" : "*"}`;
};

/** A schedule as it's kept, checked, or why it can't be one. */
export function scheduleOf(d: ScheduleDraft, since: string): Schedule {
	const what = d.what.replace(/\s+/g, " ").trim();
	if (!what || what.length > 300) throw new EngineError("INVALID", "Say what to do each time, in 300 characters at most.");
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.at)) throw new EngineError("INVALID", "The time is like 09:00.");
	const [min, max] = d.every === "week" ? [0, 6] : [1, 28];
	const dated = d.every === "week" || d.every === "month";
	if (dated && (!Number.isInteger(d.day) || d.day! < min || d.day! > max)) throw new EngineError("INVALID", d.every === "week" ? "Pick a day of the week." : "Pick a day of the month from 1 to 28: not every month has the others.");
	const tz = d.tz ?? systemZone();
	const kept = { every: d.every, ...(dated ? { day: d.day! } : {}), at: d.at, tz, what };
	try {
		return { ...kept, since, next: nextOf(kept, Date.parse(since)) };
	} catch {
		throw new EngineError("INVALID", `${tz} isn't a time zone.`);
	}
}

/** When it comes next after `after`, epoch ms. */
export const nextOf = (s: Pick<Schedule, "every" | "day" | "at" | "tz">, after: number): number => nextFire(cronOf(s), s.tz, after);

/** "every Monday at 09:00". */
export function scheduleWords(s: Pick<Schedule, "every" | "day" | "at" | "tz">): string {
	const words = whenLabel({ on: "time", cron: cronOf(s), tz: s.tz });
	return words[0]!.toLowerCase() + words.slice(1);
}
