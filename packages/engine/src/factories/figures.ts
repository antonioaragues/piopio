/**
 * How a factory did (docs/spec/56 SF53), over the last four weeks beside the four before: worked out from its jobs each
 * time, with how many they are, since a percentage of three jobs says nothing. An initiative's own time and money count
 * once it ships, but it isn't a job more: its jobs are.
 */
import { FINISHED, type Job } from "./model.js";

const WEEKS_MS = 28 * 86_400_000;

export type Period = {
	/** Jobs that ended, whatever way; without the ones that had nothing to do. */
	ended: number;
	shipped: number;
	/** Your time and the money of the shipped ones, all together. */
	youMs: number;
	usd: number;
	/** Shipped without anything being sent back: not by Check, Review or CI, nor by you. */
	firstTime: number;
	reverted: number;
};

export type Figures = {
	now: Period;
	before: Period;
	/** Why jobs went back in the last four weeks, the most frequent first. `you`: your Send Back. */
	returns: { who: string; you?: true; n: number }[];
	unshipped: { ended: { declined?: number; cancelled?: number; failed?: number }; n: number; usd: number };
};

/** Each time a job went back, by who sent it. */
function returnsOf(job: Job): { who: string; you?: true }[] {
	const { stations } = job.config.playbook;
	const auto = job.steps.filter((s) => s.status === "sent_back").map((s) => {
		const station = stations.find((x) => x.id === s.station);
		return { who: station?.kind === "ship" ? "CI" : (station?.name ?? s.station) };
	});
	return [...auto, ...(job.corrections ?? []).filter((c) => c.what === "send_back").map(() => ({ who: "You", you: true as const }))];
}

export function figures(jobs: readonly Job[], now: number): Figures {
	const at = (j: Job) => Date.parse(j.endedAt ?? j.updatedAt);
	const ended = jobs.filter((j) => FINISHED.has(j.status) && !j.trial && !j.nothing);
	const between = (from: number, to: number) => ended.filter((j) => at(j) > from && at(j) <= to);
	const period = (of: Job[]): Period => {
		const shipped = of.filter((j) => j.status === "shipped");
		const single = shipped.filter((j) => !j.initiative);
		return {
			ended: of.filter((j) => !j.initiative).length,
			shipped: single.length,
			youMs: shipped.reduce((n, j) => n + j.youMs, 0),
			usd: shipped.reduce((n, j) => n + j.usd, 0),
			firstTime: single.filter((j) => !j.returns && !returnsOf(j).length).length,
			reverted: single.filter((j) => j.reverted).length,
		};
	};
	const last = between(now - WEEKS_MS, now);
	const returns = new Map<string, Figures["returns"][number]>();
	for (const r of last.flatMap(returnsOf)) returns.set(r.who, { ...r, n: (returns.get(r.who)?.n ?? 0) + 1 });
	const not = last.filter((j) => j.status !== "shipped");
	const by: Figures["unshipped"]["ended"] = {};
	for (const { status } of not) if (status === "declined" || status === "cancelled" || status === "failed") by[status] = (by[status] ?? 0) + 1;
	return {
		now: period(last),
		before: period(between(now - 2 * WEEKS_MS, now - WEEKS_MS)),
		returns: [...returns.values()].sort((a, b) => b.n - a.n || a.who.localeCompare(b.who)),
		unshipped: { ended: by, n: not.length, usd: not.reduce((n, j) => n + j.usd, 0) },
	};
}
