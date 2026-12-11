/** Reading around events Google withholds from AI tools (docs/spec/12 §3 C2, seen 2026-12-11). */
import { describe, expect, test } from "vitest";
import { readAround } from "../src/connectors/google-calendar.js";

const DLP = new Error("Google Calendar couldn't read events: Cannot complete request because one or more calendars are restricted by DLP or grounding policies.");
const from = "2026-12-11T00:00:00.000Z";
const to = "2026-12-18T00:00:00.000Z";
const at = (iso: string) => Date.parse(iso);
const event = (id: string, start: string, end: string) => ({ id, summary: id, start: { dateTime: start }, end: { dateTime: end } });

/** A calendar whose events Google returns by overlap with the range, refusing any range that touches `withheld`. */
function calendar(events: ReturnType<typeof event>[], withheld: string[]) {
	const reads: [string, string][] = [];
	const read = async (start: string, end: string) => {
		reads.push([start, end]);
		const overlaps = (e: ReturnType<typeof event>) => at(e.start.dateTime) < at(end) && at(e.end.dateTime) > at(start);
		if (events.some((e) => withheld.includes(e.id) && overlaps(e))) throw DLP;
		return events.filter(overlaps);
	};
	return { read, reads };
}

describe("readAround", () => {
	test("one withheld event costs a few hours of the week, not the week", async () => {
		const cal = calendar([event("dentist", "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z"), event("secret", "2026-12-15T14:00:00Z", "2026-12-15T15:00:00Z"), event("gym", "2026-12-15T18:00:00Z", "2026-12-15T19:00:00Z")], ["secret"]);
		const { events, withheld } = await readAround(cal.read, from, to);
		expect(events.map((e) => e.id).sort()).toEqual(["dentist", "gym"]);
		expect(withheld).toHaveLength(1);
		const w = withheld[0]!;
		expect(w.from).toBeLessThanOrEqual(at("2026-12-15T14:00:00Z"));
		expect(w.to).toBeGreaterThanOrEqual(at("2026-12-15T15:00:00Z"));
		expect(w.to - w.from).toBeLessThanOrEqual(6 * 3_600_000);
		expect(cal.reads.length).toBeLessThanOrEqual(36);
	});

	test("a calendar refused every day stops there", async () => {
		const read = async () => {
			throw DLP;
		};
		let reads = 0;
		const { events, withheld } = await readAround(async () => (reads++, read()), from, to);
		expect(events).toEqual([]);
		expect(withheld).toEqual([{ from: at(from), to: at(to) }]);
		// The week, then its days (8 parts when the week doesn't start at local midnight).
		expect(reads).toBeLessThanOrEqual(9);
	});

	test("an event across a split comes back once; any other error is the calendar's", async () => {
		const cal = calendar([event("long", "2026-12-14T08:00:00Z", "2026-12-14T16:00:00Z"), event("secret", "2026-12-11T01:00:00Z", "2026-12-11T02:00:00Z")], ["secret"]);
		const { events } = await readAround(cal.read, from, to);
		expect(events.map((e) => e.id)).toEqual(["long"]);
		await expect(readAround(async () => Promise.reject(new Error("Google Calendar couldn't read events: 500")), from, to)).rejects.toThrow("500");
	});
});
