import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Factory, Job } from "../src/factories/model.js";
import { DEFAULT_LIMITS } from "../src/factories/model.js";
import { capOutput, inputTokens } from "../src/factories/request-guard.js";
import { Reservations } from "../src/factories/reservations.js";

// Limits that hold before spending (docs/spec/56 SF17): each model request of a factory's station is capped and
// reserved, input plus the capped output at the model's price, against the job, the day and the month.

function setup(o: { jobUsd?: number; today?: number; month?: number } = {}) {
	const factory = { id: "f1", limits: { ...DEFAULT_LIMITS } } as unknown as Factory;
	const job = { id: "j1", factory: "f1", usd: o.jobUsd ?? 0, config: { factory: { limits: { ...DEFAULT_LIMITS } } } } as unknown as Job;
	const r = new Reservations({ job: () => job, factory: () => factory, spentToday: () => o.today ?? 0, monthLeft: () => o.month });
	return { r, job };
}

// $3 in and $15 out per million tokens.
const priced = { kind: "priced" as const, input: 3, output: 15 };

test("a request is reserved at its input plus the capped output, and settled at what it cost", () => {
	const { r } = setup();
	const res = r.reserve("j1", priced, 100_000, 16_000);
	expect(res).toMatchObject({ usd: 0.3 + 0.24 });
	expect(r.openUsd("j1")).toBeCloseTo(0.54);
	r.settle((res as { id: string }).id, 0.12);
	expect(r.openUsd("j1")).toBe(0);
	expect(r.spent("j1")).toBeCloseTo(0.12);
});

test("a request that could cost more than the job, the day or the month has left isn't sent", () => {
	expect(setup({ jobUsd: 2.7 }).r.reserve("j1", priced, 100_000, 16_000)).toEqual({ refuse: "Its next request could cost up to $0.54, and the job has $0.30 of its $3.00 left." });
	expect(setup({ today: 14.8 }).r.reserve("j1", priced, 100_000, 16_000)).toEqual({ refuse: "Its next request could cost up to $0.54, and the line has $0.20 of today's $15.00 left." });
	expect("refuse" in setup({ month: 0.5 }).r.reserve("j1", priced, 100_000, 16_000)).toBe(true);
	// Open reservations count: two requests at once can't both take what's left.
	const { r } = setup({ jobUsd: 2 });
	expect("id" in r.reserve("j1", priced, 100_000, 16_000)).toBe(true);
	expect("refuse" in r.reserve("j1", priced, 100_000, 16_000)).toBe(true);
	// The runner reads why, once.
	expect(r.refusal("j1")?.why).toMatch(/could cost up to/);
	expect(r.refusal("j1")).toBeUndefined();
});

test("free and plan routes reserve nothing; a model with no known price doesn't run", () => {
	const { r } = setup({ jobUsd: 3 });
	expect(r.reserve("j1", { kind: "free" }, 1_000_000, 16_000)).toMatchObject({ usd: 0 });
	expect(r.reserve("j1", { kind: "plan" }, 1_000_000, 16_000)).toMatchObject({ usd: 0 });
	expect(r.reserve("j1", { kind: "unknown", model: "acme/mystery" }, 10, 10)).toEqual({ refuse: "acme/mystery has no known price, so a factory can't hold it to a budget. Pick a priced model for this station in Setup." });
});

test("with two jobs at once, the day's room counts what the other job settled and reserved", () => {
	const factory = { id: "f1", limits: { ...DEFAULT_LIMITS, perDayUsd: 1 } } as unknown as Factory;
	const jobs = new Map(["j1", "j2"].map((id) => [id, { id, factory: "f1", usd: 0, config: { factory: { limits: { ...DEFAULT_LIMITS, perDayUsd: 1 } } } } as unknown as Job]));
	const r = new Reservations({ job: (id) => jobs.get(id)!, factory: () => factory, spentToday: () => 0, monthLeft: () => undefined });
	// j1 settles $0.40 in a turn still going, and has $0.30 open.
	const a = r.reserve("j1", priced, 10_000, 10_000) as { id: string };
	r.settle(a.id, 0.4);
	r.reserve("j1", priced, 50_000, 10_000);
	// j2's request of $0.54 doesn't fit in the $0.30 the line has left today.
	expect(r.reserve("j2", priced, 100_000, 16_000)).toEqual({ refuse: "Its next request could cost up to $0.54, and the line has $0.30 of today's $1.00 left." });
});

test("kept on disk: after a quit, what a job settled in an unfinished turn and its open requests are its leftover, once", () => {
	const file = join(mkdtempSync(join(tmpdir(), "piopio-reservations-")), "factories", "reservations.json");
	const factory = { id: "f1", limits: { ...DEFAULT_LIMITS } } as unknown as Factory;
	const job = { id: "j1", factory: "f1", usd: 0.1, config: { factory: { limits: { ...DEFAULT_LIMITS } } } } as unknown as Job;
	const host = { job: () => job, factory: () => factory, spentToday: () => 0, monthLeft: () => undefined };
	const before = new Reservations(host, file);
	const a = before.reserve("j1", priced, 100_000, 16_000) as { id: string };
	before.settle(a.id, 0.12);
	before.reserve("j1", priced, 100_000, 16_000);
	// Piopio quits here: the turn never ended, so the job's record still says $0.10.
	const after = new Reservations(host, file);
	expect(after.leftoverJobs()).toEqual(["j1"]);
	expect(after.openUsd()).toBe(0);
	const l = after.takeLeftover("j1")!;
	expect(l.settledUsd).toBeCloseTo(0.12);
	expect(l.openUsd).toBeCloseTo(0.54);
	expect(l.open).toBe(1);
	expect(after.takeLeftover("j1")).toBeUndefined();
	// Taken is taken, across another quit too.
	expect(new Reservations(host, file).leftoverJobs()).toEqual([]);
	// A turn that ended and was recorded leaves nothing over.
	const done = new Reservations(host, file);
	const b = done.reserve("j1", priced, 1_000, 1_000) as { id: string };
	done.settle(b.id, 0.05);
	job.usd += 0.05;
	expect(new Reservations(host, file).leftoverJobs()).toEqual([]);
});

test("the output cap is written in each provider's own field", () => {
	const anthropic = { max_tokens: 64_000, thinking: { type: "enabled", budget_tokens: 32_000 } };
	expect(capOutput(anthropic, "anthropic-messages", 16_000)).toBe(true);
	expect(anthropic).toEqual({ max_tokens: 16_000, thinking: { type: "enabled", budget_tokens: 14_976 } });
	const lower = { max_tokens: 4_000 };
	capOutput(lower, "openai-completions", 16_000);
	expect(lower.max_tokens).toBe(4_000);
	const responses: Record<string, unknown> = {};
	capOutput(responses, "openai-responses", 16_000);
	expect(responses).toEqual({ max_output_tokens: 16_000 });
	const google = { generationConfig: { temperature: 1 } };
	capOutput(google, "google-generative-ai", 16_000);
	expect(google.generationConfig).toEqual({ temperature: 1, maxOutputTokens: 16_000 });
	expect(capOutput({}, "something-else", 16_000)).toBe(false);
	expect(inputTokens({ messages: ["x".repeat(400)] })).toBeGreaterThan(100);
});
