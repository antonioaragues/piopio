import { expect, test } from "vitest";
import { SaveTimes } from "../src/save-times.js";

test("catalog saves: one summary line every N saves, and what's left when flushed", () => {
	const lines: string[] = [];
	const times = new SaveTimes((line) => lines.push(line), 3);
	for (let i = 0; i < 4; i++) times.time(() => 30 * 1024);
	expect(lines).toEqual([expect.stringMatching(/^Catalog saves: 3, p50 [\d.]+ ms, p95 [\d.]+ ms, slowest [\d.]+ ms, 30 KB$/)]);
	times.flush();
	expect(lines[1]).toMatch(/^Catalog saves: 1, /);
	times.flush();
	expect(lines).toHaveLength(2);
	expect(() => times.time(() => { throw new Error("disk full"); })).toThrow("disk full");
	expect(times.summary()).toBeUndefined();
});
