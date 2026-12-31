/**
 * What a factory writes on its issues in a tracker, when Setup says so (docs/spec/56 SF34): the state, at three moments
 * (the job starts, its pull request opens, it's merged), and one comment with where the job is, edited in place.
 *
 * - It compares where each job is with what was written last, so a write that failed, or that a quit cut short, is made
 *   at the next look, and a move the job went past isn't made late.
 * - The state is read before it's moved: never backwards, and never over what someone, or the tracker's own GitHub
 *   integration, did first (trackers.ts).
 * - Its record is a file of its own beside the job's (tracker.json): the runner saves the job while this one waits.
 * - A line you stopped writes nothing until you resume it. The factory never assigns, closes or edits an issue.
 * - A GitHub issue moves on a Projects board instead, when Setup names one: only one that's already on it, never to an
 *   earlier option of its field than the one it has.
 */
import { join } from "node:path";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import { FINISHED, issueName, type Board, type Factory, type Job, type Tracker, type TrackerSource } from "./model.js";
import type { Factories } from "./service.js";
import { STATUS_MARK, TRACKERS, type TrackerAdapter } from "./trackers.js";

type Phase = "started" | "review" | "done";
type Written = {
	/** The last moment written, and the state the issue was in then: from there Piopio may move it on. */
	phase?: Phase;
	from?: string;
	/** What each write did, oldest first. */
	did: { at: string; what: string }[];
	/** A comment was being posted: were its answer lost, it's looked for by its mark before another is. */
	posting?: true;
	comment?: string;
	/** The comment as written last. */
	body?: string;
	error?: string;
};

/** A write that keeps failing on a job that ended stops being tried. */
const TRY_DAYS = 3;
/** After one failed, the job's next try waits this long, however often the job changes. */
const RETRY_MS = 60_000;

export class FactoryWriteBack {
	private readonly written = new Map<string, Written>();
	private readonly looking = new Map<string, Promise<void>>();
	private readonly again = new Set<string>();
	private readonly failedAt = new Map<string, number>();

	constructor(
		private readonly factories: Factories,
		private readonly trackers: Record<Tracker, Pick<TrackerAdapter, "move" | "comment" | "commentWith" | "stateOf">>,
		private readonly host: { on(): boolean; log(line: string): void; now?: () => number },
		/** GitHub's Projects boards, for a factory's GitHub issues. */
		private readonly boards?: BoardHost,
	) {}

	lookAll(): void {
		for (const f of this.factories.list()) void this.look(f.id);
	}

	/** Brings a factory's issues up to date; once at a time, and once more when something changed meanwhile. */
	look(factoryId: string): Promise<void> {
		const running = this.looking.get(factoryId);
		if (running) {
			this.again.add(factoryId);
			return running;
		}
		if (!TRACKERS.some((t) => this.source(factoryId, t)) && !this.board(factoryId)) return Promise.resolve();
		const run = (async () => {
			do {
				this.again.delete(factoryId);
				for (const { id } of [...this.factories.jobs(factoryId)]) await this.job(id);
			} while (this.again.has(factoryId));
		})()
			.catch((error: unknown) => this.host.log(`Factory ${factoryId}: writing on its issues: ${(error as Error).message}`))
			.finally(() => this.looking.delete(factoryId));
		this.looking.set(factoryId, run);
		return run;
	}

	/** Why its last write couldn't be made, for the intake to say. */
	problem(factoryId: string): string | undefined {
		for (const job of [...this.factories.jobs(factoryId)].reverse()) {
			const issue = job.item.issue;
			const mine = issue && (issue.tracker ? this.source(factoryId, issue.tracker) : this.board(factoryId));
			const error = mine && this.due(job) ? this.of(job).error : undefined;
			if (error) return `${issueName(issue!)}: ${error}`;
		}
		return undefined;
	}

	/** A tracker's settings, when there's something to write and this side may write it. */
	private source(factoryId: string, tracker: Tracker): TrackerSource | undefined {
		const f: Factory | undefined = this.factories.list().find((x) => x.id === factoryId);
		const s = f?.sources?.[tracker];
		// A line that stopped by itself still says where its jobs are; one you stopped does nothing outside (SF16).
		if (!f || !s || !(s.move || s.comment) || !this.host.on() || !this.factories.runsHere(f.id) || f.state === "draft" || (f.state === "stopped" && !f.failures)) return undefined;
		return s;
	}

	/** The board a factory's GitHub issues move on, when this side may write. */
	private board(factoryId: string): Board | undefined {
		const f: Factory | undefined = this.factories.list().find((x) => x.id === factoryId);
		const b = f?.sources?.github?.board;
		if (!f || !b || !this.boards || !this.host.on() || !this.factories.runsHere(f.id) || f.state === "draft" || (f.state === "stopped" && !f.failures)) return undefined;
		return b;
	}

	private now(): number {
		return (this.host.now ?? Date.now)();
	}

	private file(job: Job): string {
		return join(this.factories.store.jobDir(job), "tracker.json");
	}

	private of(job: Job): Written {
		let w = this.written.get(job.id);
		if (!w) this.written.set(job.id, (w = readJsonFile<Written>(this.file(job), () => ({ did: [] }))));
		return w;
	}

	private save(job: Job, w: Written): void {
		this.written.set(job.id, w);
		writeFileAtomic(this.file(job), JSON.stringify(w, null, "\t"));
	}

	/** Whether there may be anything to write: a job that ended before this was turned on is left as it is. */
	private due(job: Job): boolean {
		if (!FINISHED.has(job.status)) return true;
		const w = this.of(job);
		return Boolean(w.phase || w.comment || w.posting) && this.now() - Date.parse(job.endedAt ?? job.updatedAt) < TRY_DAYS * 86_400_000;
	}

	private async job(id: string): Promise<void> {
		const source = () => {
			const job = this.factories.job(id);
			return { job, s: job.item.issue?.tracker && this.source(job.factory, job.item.issue.tracker) };
		};
		let { job, s } = source();
		const issue = job.item.issue;
		if (issue && !issue.tracker) return this.onBoard(id);
		if (!s || !issue?.tracker || job.trial || !this.due(job)) return;
		if (this.now() - (this.failedAt.get(id) ?? -Infinity) < RETRY_MS) return;
		this.failedAt.delete(id);
		const tracker = this.trackers[issue.tracker];
		const account = issue.account ? { account: issue.account } : {};
		try {
			const phase = phaseOf(job);
			if (phase && this.of(job).phase !== phase) {
				const { from } = this.of(job);
				const to = s.move?.[phase];
				const { said, at } = to ? await tracker.move(issue.key!, to, { ...(from ? { from } : {}), ...account }) : { said: undefined, at: await tracker.stateOf(issue.key!, issue.account) };
				const { from: _f, error: _e, ...w } = this.of(job);
				this.save(job, { ...w, phase, ...(at ? { from: at } : {}), did: said ? [...w.did, { at: new Date(this.now()).toISOString(), what: said }] : w.did });
			}
			({ job, s } = source());
			if (!s?.comment || !job.steps.length) return this.clear(job);
			const body = commentOf(job);
			let w = this.of(job);
			if (w.body === body && w.comment) return this.clear(job);
			let comment = w.comment;
			if (!comment && w.posting) comment = await tracker.commentWith(issue.key!, STATUS_MARK + job.id, issue.account);
			if (!comment) this.save(job, (w = { ...w, posting: true }));
			comment = await tracker.comment(issue.key!, body, { ...(comment ? { id: comment } : {}), ...account });
			comment ??= await tracker.commentWith(issue.key!, STATUS_MARK + job.id, issue.account);
			const { posting: _p, error: _e, ...rest } = this.of(job);
			this.save(job, { ...rest, ...(comment ? { comment } : { posting: true }), body });
		} catch (error) {
			const text = (error as Error).message;
			this.failedAt.set(id, this.now());
			const w = this.of(job);
			if (w.error === text) return;
			this.save(job, { ...w, error: text });
			this.host.log(`Factory job ${job.id}: writing on ${issue.key}: ${text}`);
		}
	}

	/** A GitHub issue's job, on its factory's board: the option for where the job is, once. */
	private async onBoard(id: string): Promise<void> {
		const job = this.factories.job(id);
		const issue = job.item.issue!;
		const board = this.board(job.factory);
		if (!board || !this.boards || job.trial || !this.due(job)) return;
		if (this.now() - (this.failedAt.get(id) ?? -Infinity) < RETRY_MS) return;
		this.failedAt.delete(id);
		const phase = phaseOf(job);
		if (!phase || this.of(job).phase === phase) return this.clear(job);
		try {
			const to = board.move[phase];
			let said: string | undefined;
			if (to) {
				const at = await this.boards.item(issue.repo, issue.number, board.project.id, board.field.name);
				const rank = (option?: string) => (option && at ? at.options.indexOf(option) : -1);
				// One that isn't on the board, or that someone took as far or further, is left as it is.
				if (at && rank(to.id) >= 0 && rank(at.option) < rank(to.id)) {
					await this.boards.set(board.project.id, at.item, board.field.id, to.id);
					said = `${board.field.name} → ${to.name} on ${board.project.name}`;
				}
			}
			const { error: _e, ...w } = this.of(job);
			this.save(job, { ...w, phase, did: said ? [...w.did, { at: new Date(this.now()).toISOString(), what: said }] : w.did });
		} catch (error) {
			const text = (error as Error).message;
			this.failedAt.set(id, this.now());
			const w = this.of(job);
			if (w.error === text) return;
			this.save(job, { ...w, error: text });
			this.host.log(`Factory job ${job.id}: moving #${issue.number} on ${board.project.name}: ${text}`);
		}
	}

	private clear(job: Job): void {
		const { error, ...w } = this.of(job);
		if (error) this.save(job, w);
	}
}

/** The moment a job is at; one that ended without being merged moves nothing more. */
function phaseOf(job: Job): Phase | undefined {
	if (job.status === "shipped") return "done";
	if (FINISHED.has(job.status) || (job.itemEnded && !job.itemKept)) return undefined;
	if (job.pr) return "review";
	return job.steps.length ? "started" : undefined;
}

/** The comment (SF34): where the job is and its pull request, and nothing of what it found or was told. */
export function commentOf(job: Job): string {
	const stations = job.config.playbook.stations;
	const at = stations.findIndex((s) => s.id === job.station);
	const where = `${stations[at]?.name ?? job.station}${at >= 0 ? ` (${at + 1} of ${stations.length})` : ""}`;
	const says: Partial<Record<Job["status"], string>> = {
		shipped: job.initiative ? "Done: every job of its plan is merged, and the whole works." : "Merged.",
		declined: "Declined: no change was made.",
		cancelled: "The job was cancelled.",
		failed: `The job stopped at ${where}.`,
		waiting_jobs: "Its plan is approved, and its jobs are being done.",
		waiting_ci: "Its pull request is open and waits for CI.",
		waiting_you: `At ${where}, waiting for an answer from the person who runs it.`,
		unverified: `At ${where}, waiting for an answer from the person who runs it.`,
	};
	return [`**${FINISHED.has(job.status) ? "Piopio:" : "Piopio is on it."}** ${says[job.status] ?? `At ${where}.`}`, ...(job.pr ? [`Pull request: ${job.pr.url}`] : []), `${STATUS_MARK}${job.id}`].join("\n\n");
}

/** What moving a GitHub issue on a Projects board needs (`GitHub.projectItem`, `GitHub.setProjectOption`). */
export type BoardHost = {
	item(repo: string, number: number, project: string, field: string): Promise<{ item: string; option?: string; options: string[] } | undefined>;
	set(project: string, item: string, field: string, option: string): Promise<void>;
};
