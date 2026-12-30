/**
 * How much of Claude Code's plan is used (docs/spec/67 QP1–QP4), read from what Claude Code itself says: the Agent SDK's
 * usage call (`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`) and the `rate_limit_event` of each turn.
 * Never its credentials. The shapes were read from the real CLI on 2026-12-30 (docs/research/claude-code-p0-2026-12-30.md);
 * the usage call is experimental, so anything unexpected reads as "it couldn't say" rather than failing.
 */
import type { PlanWindow } from "@piopio/protocol";

export type { PlanWindow };

const percent = (n: unknown, scale = 1): number | undefined => (typeof n === "number" && Number.isFinite(n) ? Math.min(100, Math.max(0, n * scale)) : undefined);
const iso = (v: unknown): string | undefined => {
	if (typeof v === "number" && Number.isFinite(v) && v > 0) return new Date(v * 1000).toISOString();
	if (typeof v === "string" && !Number.isNaN(Date.parse(v))) return new Date(v).toISOString();
	return undefined;
};
const record = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/**
 * The windows in the usage call's answer. Its `limits` list first (the session, the week, and the week per model, with
 * their names); without it, `five_hour`, `seven_day` and the per-model weeks. `[]` when plan limits don't apply (an API
 * key, Bedrock, Vertex); undefined when the answer isn't one Piopio knows.
 */
export function windowsFromUsage(response: unknown): PlanWindow[] | undefined {
	const r = record(response);
	if (!r || typeof r.rate_limits_available !== "boolean") return undefined;
	if (!r.rate_limits_available) return [];
	const limits = record(r.rate_limits);
	if (!limits) return undefined;
	if (Array.isArray(limits.limits)) {
		const out: PlanWindow[] = [];
		for (const entry of limits.limits) {
			const l = record(entry);
			const used = percent(l?.percent_precise) ?? percent(l?.percent);
			if (!l || used === undefined) continue;
			const resetsAt = iso(l.resets_at);
			const model = record(record(l.scope)?.model)?.display_name;
			const kind = l.kind === "session" ? "session" : l.kind === "weekly_all" ? "weekly" : l.kind === "weekly_scoped" && typeof model === "string" ? "weekly_model" : undefined;
			if (kind) out.push({ kind, ...(kind === "weekly_model" ? { model: model as string } : {}), percent: used, ...(resetsAt ? { resetsAt } : {}) });
		}
		if (out.length) return out;
	}
	const out: PlanWindow[] = [];
	const add = (key: string, kind: PlanWindow["kind"], model?: string) => {
		const w = record(limits[key]);
		const used = percent(w?.utilization);
		if (!w || used === undefined) return;
		const resetsAt = iso(w.resets_at);
		out.push({ kind, ...(model ? { model } : {}), percent: used, ...(resetsAt ? { resetsAt } : {}) });
	};
	add("five_hour", "session");
	add("seven_day", "weekly");
	add("seven_day_opus", "weekly_model", "Opus");
	add("seven_day_sonnet", "weekly_model", "Sonnet");
	return out;
}

/**
 * The session and the week as a turn's `rate_limit_event` says them (`unifiedWindows`, used 0–1, reset in seconds), over
 * what was known: the per-model weeks only come from the usage call, so they stay. Undefined when it says neither.
 */
export function windowsFromRateLimit(info: unknown, known: readonly PlanWindow[] = []): PlanWindow[] | undefined {
	const unified = record(record(info)?.unifiedWindows);
	if (!unified) return undefined;
	const fresh: PlanWindow[] = [];
	for (const [key, kind] of [["five_hour", "session"], ["seven_day", "weekly"]] as const) {
		const w = record(unified[key]);
		const used = percent(w?.utilization, 100);
		if (!w || used === undefined) continue;
		const resetsAt = iso(w.resetsAt);
		fresh.push({ kind, percent: used, ...(resetsAt ? { resetsAt } : {}) });
	}
	if (!fresh.length) return undefined;
	return [...fresh, ...known.filter((w) => !fresh.some((f) => f.kind === w.kind))];
}

/**
 * Codex's windows (docs/spec/70 CX8), from `account/rateLimits/read` (its `rateLimitsByLimitId`, or `rateLimits`) or an
 * `account/rateLimits/updated` (one snapshot), in the shapes the real Codex 0.170 sent (docs/research/
 * codex-app-server-p0-2026-12-31.md): `primary` and `secondary`, used 0–100, reset in seconds, and how long each lasts.
 * The `codex` bucket (or one with no id) is the whole plan: 300 minutes is the session, a week the week, a month the
 * month (Free and Go). Another bucket is one model's: its longest window, with the model's name. Undefined when it isn't
 * a shape Piopio knows; `[]` when it says no window.
 */
export function windowsFromCodex(value: unknown): PlanWindow[] | undefined {
	const r = record(value);
	if (!r) return undefined;
	const byId = record(r.rateLimitsByLimitId);
	const snapshots = byId ? Object.values(byId).flatMap((v) => (record(v) ? [record(v)!] : [])) : record(r.rateLimits) ? [record(r.rateLimits)!] : "primary" in r || "secondary" in r ? [r] : [];
	if (!snapshots.length) return byId || record(r.rateLimits) ? [] : undefined;
	const out: PlanWindow[] = [];
	for (const s of snapshots) {
		const monthly = s.planType === "free" || s.planType === "go";
		const windows = (["primary", "secondary"] as const).flatMap((at) => {
			const w = record(s[at]);
			const used = percent(w?.usedPercent);
			if (!w || used === undefined) return [];
			const mins = typeof w.windowDurationMins === "number" ? w.windowDurationMins : at === "secondary" ? 10_080 : monthly ? 43_200 : 300;
			const resetsAt = iso(w.resetsAt);
			return [{ mins, used, ...(resetsAt ? { resetsAt } : {}) }];
		});
		if (!s.limitId || s.limitId === "codex") {
			for (const w of windows) out.push({ kind: w.mins >= 43_200 ? "monthly" : w.mins >= 10_080 ? "weekly" : "session", percent: w.used, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) });
			continue;
		}
		const name = typeof s.limitName === "string" ? s.limitName : typeof s.normalModelSlug === "string" ? s.normalModelSlug : undefined;
		const longest = windows.sort((a, b) => b.mins - a.mins)[0];
		if (name && longest) out.push({ kind: "weekly_model", model: name, percent: longest.used, ...(longest.resetsAt ? { resetsAt: longest.resetsAt } : {}) });
	}
	return out;
}

/** What one update says, over what was known: the windows it names replace theirs, the others stay. */
export function mergeWindows(fresh: readonly PlanWindow[], known: readonly PlanWindow[] = []): PlanWindow[] {
	const key = (w: PlanWindow) => `${w.kind}:${w.model ?? ""}`;
	return [...fresh, ...known.filter((w) => !fresh.some((f) => key(f) === key(w)))];
}

/**
 * Whether `model` can't be used now because a window is full and hasn't started again (QP7): until when, and for a
 * per-model week, the family it holds ("opus"), as `UsedUp.mark` takes it. A full window with no reset time is left to
 * the turn itself, which says when.
 */
export function fullWindow(windows: readonly PlanWindow[], model: { id: string; name: string }, now = Date.now()): { until: number; family?: string } | undefined {
	const named = `${model.id} ${model.name}`.toLowerCase();
	const full = windows.flatMap((w): { until: number; family?: string }[] => {
		const until = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
		if (w.percent < 100 || !(until > now)) return [];
		if (w.kind !== "weekly_model") return [{ until }];
		const family = w.model?.toLowerCase().split(/\s+/)[0];
		return family && named.includes(family) ? [{ until, family }] : [];
	});
	if (!full.length) return undefined;
	// The whole plan before one model's week; the latest reset holds it longest.
	const plan = full.filter((f) => !f.family);
	const pick = (plan.length ? plan : full).reduce((a, b) => (b.until > a.until ? b : a));
	return pick;
}
