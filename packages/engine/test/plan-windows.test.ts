/**
 * How much of Claude Code's plan is used (docs/spec/67 QP4, QP7), from the shapes the real CLI 2.1.358 sent on
 * 2026-12-30: the usage call's answer and a turn's `rate_limit_event`.
 */
import { describe, expect, test } from "vitest";
import { fullWindow, mergeWindows, windowsFromCodex, windowsFromRateLimit, windowsFromUsage } from "../src/plan-windows.js";

const now = Date.parse("2026-12-30T15:00:00Z");

describe("the usage call's answer", () => {
	test("its limits list: the session, the week and one model's week, with their names; the rest is ignored", () => {
		const answer = {
			subscription_type: "max",
			rate_limits_available: true,
			rate_limits: {
				five_hour: { utilization: 8, resets_at: "2026-12-30T18:00:00+00:00" },
				seven_day: { utilization: 2, resets_at: "2026-12-31T22:00:00+00:00" },
				seven_day_opus: null,
				cinder_cove: { anything: true },
				limits: [
					{ kind: "session", group: "session", percent: 8, percent_precise: 7.7, resets_at: "2026-12-30T18:00:00+00:00", severity: "normal", is_active: true, scope: null },
					{ kind: "weekly_all", group: "weekly", percent: 2, percent_precise: 1.1, resets_at: "2026-12-31T22:00:00+00:00", severity: "normal", is_active: false, scope: null },
					{ kind: "weekly_scoped", group: "weekly", percent: 0, percent_precise: 0, resets_at: "2026-12-31T22:00:00+00:00", scope: { model: { display_name: "Fable", id: null }, surface: null } },
					{ kind: "something_new", percent: 50 },
				],
			},
			behaviors: null,
		};
		expect(windowsFromUsage(answer)).toEqual([
			{ kind: "session", percent: 7.7, resetsAt: "2026-12-30T18:00:00.000Z" },
			{ kind: "weekly", percent: 1.1, resetsAt: "2026-12-31T22:00:00.000Z" },
			{ kind: "weekly_model", model: "Fable", percent: 0, resetsAt: "2026-12-31T22:00:00.000Z" },
		]);
	});

	test("without the list, the named windows; an API key has none; an answer it doesn't know says nothing", () => {
		expect(windowsFromUsage({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 40, resets_at: "2026-12-30T18:00:00Z" }, seven_day_opus: { utilization: 100, resets_at: null } } })).toEqual([
			{ kind: "session", percent: 40, resetsAt: "2026-12-30T18:00:00.000Z" },
			{ kind: "weekly_model", model: "Opus", percent: 100 },
		]);
		expect(windowsFromUsage({ rate_limits_available: false, rate_limits: null })).toEqual([]);
		for (const strange of [undefined, null, "no", {}, { rate_limits_available: true }]) expect(windowsFromUsage(strange)).toBeUndefined();
	});
});

test("a turn's rate_limit_event updates the session and the week, and keeps one model's week from the usage call", () => {
	const event = {
		status: "allowed",
		resetsAt: 1798653600,
		rateLimitType: "five_hour",
		unifiedWindows: { five_hour: { utilization: 0.12, resetsAt: 1798653600, status: "allowed" }, seven_day: { utilization: 0.02, resetsAt: 1798754400, status: "allowed" } },
	};
	const known = [
		{ kind: "session" as const, percent: 8 },
		{ kind: "weekly_model" as const, model: "Opus", percent: 30 },
	];
	expect(windowsFromRateLimit(event, known)).toEqual([
		{ kind: "session", percent: 12, resetsAt: new Date(1798653600_000).toISOString() },
		{ kind: "weekly", percent: 2, resetsAt: new Date(1798754400_000).toISOString() },
		{ kind: "weekly_model", model: "Opus", percent: 30 },
	]);
	// An older CLI's event, without the windows: nothing changes.
	expect(windowsFromRateLimit({ status: "rejected", rateLimitType: "five_hour" }, known)).toBeUndefined();
});

describe("a full window holds the plan until it starts again", () => {
	const opus = { id: "opus", name: "Opus 5.5" };
	const sonnet = { id: "sonnet", name: "Sonnet 5.5" };
	const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

	test("the session or the week holds every model; one model's week holds only that one", () => {
		expect(fullWindow([{ kind: "session", percent: 100, resetsAt: at(2) }], sonnet, now)).toEqual({ until: now + 2 * 3_600_000 });
		const opusWeek = [{ kind: "weekly_model" as const, model: "Opus", percent: 100, resetsAt: at(30) }];
		expect(fullWindow(opusWeek, opus, now)).toEqual({ until: now + 30 * 3_600_000, family: "opus" });
		expect(fullWindow(opusWeek, sonnet, now)).toBeUndefined();
		// Both: the whole plan, and the latest of its resets.
		expect(fullWindow([{ kind: "session", percent: 100, resetsAt: at(2) }, { kind: "weekly", percent: 100, resetsAt: at(40) }, ...opusWeek], opus, now)).toEqual({ until: now + 40 * 3_600_000 });
	});

	test("not full, already reset, or with no reset time: the turn itself says", () => {
		expect(fullWindow([{ kind: "session", percent: 99.9, resetsAt: at(2) }], opus, now)).toBeUndefined();
		expect(fullWindow([{ kind: "session", percent: 100, resetsAt: at(-1) }], opus, now)).toBeUndefined();
		expect(fullWindow([{ kind: "session", percent: 100 }], opus, now)).toBeUndefined();
	});
});

describe("Codex's windows (docs/spec/70 CX8), as the real Codex 0.170 sent them", () => {
	const bucket = (over: Record<string, unknown> = {}) => ({ limitId: "codex", limitName: null, normalModelSlug: null, primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: 1798680434 }, secondary: { usedPercent: 16, windowDurationMins: 10080, resetsAt: 1799223440 }, credits: { hasCredits: false, unlimited: false, balance: "0" }, planType: "plus", rateLimitReachedType: null, ...over });

	test("a turn's account/rateLimits/updated: the session and the week", () => {
		expect(windowsFromCodex({ rateLimits: bucket() })).toEqual([
			{ kind: "session", percent: 4, resetsAt: new Date(1798680434_000).toISOString() },
			{ kind: "weekly", percent: 16, resetsAt: new Date(1799223440_000).toISOString() },
		]);
	});

	test("account/rateLimits/read: every bucket, one model's with its name; Free's main window is a month", () => {
		const read = { rateLimits: bucket(), rateLimitsByLimitId: { codex: bucket(), spark: bucket({ limitId: "spark", limitName: "GPT-6-Spark", primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: null }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1799223440 } }) } };
		expect(windowsFromCodex(read)?.map((w) => [w.kind, w.model, w.percent])).toEqual([
			["session", undefined, 4],
			["weekly", undefined, 16],
			["weekly_model", "GPT-6-Spark", 100],
		]);
		expect(windowsFromCodex({ rateLimits: bucket({ planType: "free", primary: { usedPercent: 50, windowDurationMins: null, resetsAt: null }, secondary: null }) })).toEqual([{ kind: "monthly", percent: 50 }]);
		expect(windowsFromCodex({ rateLimits: bucket({ primary: null, secondary: null }) })).toEqual([]);
		for (const strange of [undefined, null, 3, {}]) expect(windowsFromCodex(strange)).toBeUndefined();
	});

	test("an update replaces the windows it names and keeps the others", () => {
		const known = [{ kind: "session" as const, percent: 4 }, { kind: "weekly_model" as const, model: "GPT-6-Spark", percent: 100 }];
		expect(mergeWindows([{ kind: "session", percent: 9 }], known)).toEqual([{ kind: "session", percent: 9 }, { kind: "weekly_model", model: "GPT-6-Spark", percent: 100 }]);
	});
});

