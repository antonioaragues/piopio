/**
 * Limits that hold before spending (docs/spec/56 SF17): every model request a factory's station makes on API credits
 * is capped and reserved before it's sent, its input plus the capped output at the model's price, against what the
 * job, the line's day and Piopio's month have left; when it ends, the reservation is settled at the real cost.
 *
 * - A model whose price is known to be $0 (on this Mac, a free route) runs without a reservation; a model on credits
 *   with no known price doesn't run, and the job says which.
 * - A request on a plan reserves no dollars: the time and turn ceiling hold it (SF28).
 * - With two jobs at once (FA-0b), the day's room counts what every job of the line settled and reserved, not only
 *   the job asking.
 * - Kept on disk (`file`), so a quit doesn't forget what was spent. A job's step records its cost only when its turn
 *   ends, so what its requests settled during a turn that never ended, and the requests still open when Piopio quit,
 *   are kept as the job's **leftover**. The runner adds it to the job when it starts again (`takeLeftover`): what was
 *   settled at its real cost, and an open request at what it reserved, the most it could have cost, since nobody can
 *   say whether the provider charged for it.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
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
/** What a job spent that its record doesn't show yet, from a run of Piopio that ended: settled, and open when it quit. */
export type Leftover = { job: string; settledUsd: number; openUsd: number; open: number };
/** The file: this run's live spend and open reservations, and the leftovers of runs that ended. */
type Saved = { live?: { job: string; base: number; settled: number }[]; open?: Open[]; leftover?: Leftover[] };

const usd = (n: number) => `$${n.toFixed(2)}`;

/** `day`: only the line's day is short, so the job goes on tomorrow or with a higher limit (SF16). */
export type Refusal = { why: string; day?: true };

export class Reservations {
	private readonly open = new Map<string, Open>();
	/** Per job: what it had spent when this process first saw it, and what its requests settled since. */
	private readonly live = new Map<string, { base: number; settled: number }>();
	/** Why a job's last request was refused, until the runner reads it. */
	private readonly refused = new Map<string, Refusal>();
	private readonly leftovers = new Map<string, Leftover>();

	/**
	 * `file`: where they're kept. What it holds from a run that ended becomes leftovers: per job, what its requests
	 * settled past what its record shows, and what its open requests reserved.
	 */
	constructor(
		private readonly host: ReservationsHost,
		private readonly file?: string,
	) {
		if (!file) return;
		const saved = readJsonFile<Saved>(file, () => ({}));
		for (const l of saved.leftover ?? []) this.addLeftover(l);
		for (const l of saved.live ?? []) {
			let recorded = 0;
			try {
				recorded = host.job(l.job).usd;
			} catch {
				continue;
			}
			const unrecorded = l.base + l.settled - recorded;
			// A cent's hundredth is rounding between the two sums, not money.
			if (unrecorded > 0.0001) this.addLeftover({ job: l.job, settledUsd: unrecorded, openUsd: 0, open: 0 });
		}
		for (const o of saved.open ?? []) if (o.usd > 0) this.addLeftover({ job: o.job, settledUsd: 0, openUsd: o.usd, open: 1 });
		this.save();
	}

	private addLeftover(l: Leftover): void {
		const had = this.leftovers.get(l.job);
		this.leftovers.set(l.job, had ? { job: l.job, settledUsd: had.settledUsd + l.settledUsd, openUsd: had.openUsd + l.openUsd, open: had.open + l.open } : { ...l });
	}

	/** Writes what's live, what's open and what's left over, so a quit loses none of it. */
	private save(): void {
		if (!this.file) return;
		const saved: Saved = {
			live: [...this.live.entries()].filter(([, l]) => l.settled > 0).map(([job, l]) => ({ job, ...l })),
			open: [...this.open.values()],
			leftover: [...this.leftovers.values()],
		};
		mkdirSync(dirname(this.file), { recursive: true });
		writeFileAtomic(this.file, `${JSON.stringify(saved, null, "\t")}\n`);
	}

	/**
	 * What a job spent in a run of Piopio that ended and its record doesn't show, once: the runner adds it to the job
	 * (and its step) when it starts again. Nothing when there's none.
	 */
	takeLeftover(jobId: string): Leftover | undefined {
		const l = this.leftovers.get(jobId);
		if (!l) return undefined;
		this.leftovers.delete(jobId);
		this.save();
		return l;
	}

	/** The jobs with a leftover, for the runner's recovery. */
	leftoverJobs(): string[] {
		return [...this.leftovers.keys()];
	}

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
		// What every job of the line settled that its record doesn't show yet (a turn still going), and what they reserved.
		const unrecorded = this.unrecorded((j) => j.factory === job.factory);
		const dayLeft = limits.perDayUsd - this.host.spentToday(job.factory) - unrecorded - this.reserved((o) => this.jobOf(o.job)?.factory === job.factory);
		if (cost > dayLeft) return this.refuse(jobId, `Its next request could cost up to ${usd(cost)}, and the line has ${usd(Math.max(0, dayLeft))} of today's ${usd(limits.perDayUsd)} left.`, cost <= limits.perDayUsd);
		const month = this.host.monthLeft();
		if (month !== undefined && cost > month - this.reserved(() => true)) return this.refuse(jobId, `Its next request could cost up to ${usd(cost)}, past what's left of Piopio's budget this month.`);
		return { id: this.next(jobId, cost), usd: cost };
	}

	private jobOf(id: string): Job | undefined {
		try {
			return this.host.job(id);
		} catch {
			return undefined;
		}
	}

	/** Settled this run past what the jobs' records show, for the jobs `pred` picks. */
	private unrecorded(pred: (job: Job) => boolean): number {
		let n = 0;
		for (const [id, l] of this.live) {
			const job = this.jobOf(id);
			if (job && pred(job)) n += Math.max(0, l.base + l.settled - job.usd);
		}
		return n;
	}

	private next(job: string, cost: number): string {
		const id = `r-${randomUUID().slice(0, 8)}`;
		this.open.set(id, { id, job, usd: cost });
		if (cost > 0) this.save();
		return id;
	}

	private refuse(jobId: string, why: string, day = false): { refuse: string } {
		this.refused.set(jobId, { why, ...(day ? { day: true as const } : {}) });
		return { refuse: why };
	}

	/** The request ended: its reservation goes, and what it really cost counts. */
	settle(id: string, actualUsd: number): void {
		const o = this.open.get(id);
		if (!o) return;
		this.open.delete(id);
		const l = this.live.get(o.job);
		if (l && actualUsd > 0) l.settled += actualUsd;
		if (o.usd > 0 || actualUsd > 0) this.save();
	}

	/** A request that never ended (stopped, failed before an answer): its reservation goes, nothing counts. */
	release(id: string): void {
		const o = this.open.get(id);
		if (!o) return;
		this.open.delete(id);
		if (o.usd > 0) this.save();
	}

	/** Why the job's last request was refused, once. */
	refusal(jobId: string): Refusal | undefined {
		const why = this.refused.get(jobId);
		this.refused.delete(jobId);
		return why;
	}

	/** Open reservations, for tests and the Ship card's figures. */
	openUsd(jobId?: string): number {
		return this.reserved((o) => !jobId || o.job === jobId);
	}
}
