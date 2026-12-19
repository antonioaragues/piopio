/**
 * Limits that hold before spending (docs/spec/56 SF17): every model request a factory's station makes on API credits
 * is capped and reserved before it's sent, its input plus the capped output at the model's price, against what the
 * job, the line's day and Piopio's month have left; when it ends, the reservation is settled at the real cost.
 *
 * - A model whose price is known to be $0 (on this Mac, a free route) runs without a reservation; a model on credits
 *   with no known price doesn't run, and the job says which.
 * - A request on a plan reserves no dollars: the time and turn ceiling hold it (SF28).
 * - FA-0a keeps reservations in memory: one job works at a time, so after a restart nothing is open. Keeping them on
 *   disk, for two jobs at once, is FA-0b's.
 */
import { effectiveLimits, type Factory, type Job } from "./model.js";

/** What a request is paid with: a known price per million tokens, nothing, a plan, or nobody knows. */
export type Pricing = { kind: "priced"; input: number; output: number } | { kind: "free" } | { kind: "plan" } | { kind: "unknown"; model: string };

export type ReservationsHost = {
	job(id: string): Job;
	factory(id: string): Factory;
	/** What the factory's steps spent since local midnight. */
	spentToday(factory: string): number;
	/** What Piopio's month has left (34 OV3), or nothing when there's no limit or you allowed going past it. */
	monthLeft(): number | undefined;
};

type Open = { id: string; job: string; usd: number };

const usd = (n: number) => `$${n.toFixed(2)}`;

export class Reservations {
	private readonly open = new Map<string, Open>();
	/** Per job: what it had spent when this process first saw it, and what its requests settled since. */
	private readonly live = new Map<string, { base: number; settled: number }>();
	/** Why a job's last request was refused, until the runner reads it. */
	private readonly refused = new Map<string, string>();
	private seq = 0;

	constructor(private readonly host: ReservationsHost) {}

	/** What the job has spent: its record, or more when its requests settled since (a turn still going). */
	spent(jobId: string): number {
		const job = this.host.job(jobId);
		const l = this.live.get(jobId);
		return l ? Math.max(job.usd, l.base + l.settled) : job.usd;
	}

	private reserved(pred: (o: Open) => boolean): number {
		let n = 0;
		for (const o of this.open.values()) if (pred(o)) n += o.usd;
		return n;
	}

	/**
	 * Reserves a request before it's sent: `input` tokens and at most `cap` output tokens. Returns the reservation, or
	 * why it can't be sent (the job then waits at its limit, SF17).
	 */
	reserve(jobId: string, pricing: Pricing, input: number, cap: number): { id: string; usd: number } | { refuse: string } {
		const job = this.host.job(jobId);
		if (!this.live.has(jobId)) this.live.set(jobId, { base: job.usd, settled: 0 });
		if (pricing.kind === "unknown") return this.refuse(jobId, `${pricing.model} has no known price, so a factory can't hold it to a budget. Pick a priced model for this station in Setup.`);
		if (pricing.kind !== "priced") return { id: this.next(jobId, 0), usd: 0 };
		const cost = (input * pricing.input + cap * pricing.output) / 1_000_000;
		const factory = this.host.factory(job.factory);
		const limits = effectiveLimits(job, factory);
		const jobLeft = limits.perJobUsd - this.spent(jobId) - this.reserved((o) => o.job === jobId);
		if (cost > jobLeft) return this.refuse(jobId, `Its next request could cost up to ${usd(cost)}, and the job has ${usd(Math.max(0, jobLeft))} of its ${usd(limits.perJobUsd)} left.`);
		const live = Math.max(0, this.spent(jobId) - job.usd);
		const dayLeft = limits.perDayUsd - this.host.spentToday(job.factory) - live - this.reserved((o) => this.host.job(o.job).factory === job.factory);
		if (cost > dayLeft) return this.refuse(jobId, `Its next request could cost up to ${usd(cost)}, and the line has ${usd(Math.max(0, dayLeft))} of today's ${usd(limits.perDayUsd)} left.`);
		const month = this.host.monthLeft();
		if (month !== undefined && cost > month - this.reserved(() => true)) return this.refuse(jobId, `Its next request could cost up to ${usd(cost)}, past what's left of Piopio's budget this month.`);
		return { id: this.next(jobId, cost), usd: cost };
	}

	private next(job: string, cost: number): string {
		const id = `r${++this.seq}`;
		this.open.set(id, { id, job, usd: cost });
		return id;
	}

	private refuse(jobId: string, why: string): { refuse: string } {
		this.refused.set(jobId, why);
		return { refuse: why };
	}

	/** The request ended: its reservation goes, and what it really cost counts. */
	settle(id: string, actualUsd: number): void {
		const o = this.open.get(id);
		if (!o) return;
		this.open.delete(id);
		const l = this.live.get(o.job);
		if (l && actualUsd > 0) l.settled += actualUsd;
	}

	/** A request that never ended (stopped, failed before an answer): its reservation goes, nothing counts. */
	release(id: string): void {
		this.open.delete(id);
	}

	/** Why the job's last request was refused, once. */
	refusal(jobId: string): string | undefined {
		const why = this.refused.get(jobId);
		this.refused.delete(jobId);
		return why;
	}

	/** Open reservations, for tests and the Ship card's figures. */
	openUsd(jobId?: string): number {
		return this.reserved((o) => !jobId || o.job === jobId);
	}
}
