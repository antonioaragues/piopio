/**
 * A factory's GitHub issues (docs/spec/56 SF4 a, SF5, SF6, SF19, SF33): with the line's tick, every open issue with the
 * factory's label is read, every page, and each one is handled once, recorded in factories/<id>/intake.json.
 *
 * - **What matched when the source was turned on** is the backlog: it starts only when you pick it (SF19). Turning a
 *   source on never starts a backlog.
 * - **The code filter** costs nothing (SF6): an issue that an open pull request already fixes, a duplicate of an item
 *   or job, or one too long for one job is skipped, with why. Skipped issues are looked at again on the next tick.
 * - **An issue from one of the repository's people** (OWNER, MEMBER or COLLABORATOR) goes into the queue. **One from
 *   outside** becomes a job that waits for your Accept before any model reads it (SF5); declining it ends it.
 * - Comments from the repository's people come with the issue; outsiders' are left out and counted. The item is
 *   frozen when its job is made: a later edit marks the job "changed since it started", and Re-queue takes the new text.
 *
 * **Preview matches** (SF20) runs the same reading and the same filter and keeps nothing; **Activate** (SF19) reads once
 * more, makes that the backlog, and takes only the issues you selected.
 *
 * **Try one issue** (SF21) takes one eligible issue, or a text you paste, for a trial: the issue isn't used up, so the
 * intake doesn't hear of it until you activate with that trial.
 *
 * What you do from the Intake screen is here too: **pick** (Undo, for what was skipped or declined), **remove**, which
 * records a queued issue as declined so it can be undone, and **requeue**, which takes an issue's current text (SF22).
 *
 * Reading is code through the GitHub client, never a model's tool call.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Issue, LabeledIssue } from "../github.js";
import { EngineError } from "../models.js";
import { FINISHED, type Factory, type Intake, type IntakeEntry, type IssueRef, type Job, type Match, type Missing, type Preview, type QueueItem } from "./model.js";
import { isPriority, type Factories } from "./service.js";

export type IntakeHost = {
	/** owner/name of the project's GitHub repository. */
	repoOf(path: string): Promise<string>;
	issuesLabeled(repo: string, label: string): Promise<LabeledIssue[]>;
	issue(repo: string, number: number): Promise<Issue>;
	openPullRequests(repo: string): Promise<{ number: number; title: string; body: string; head: string }[]>;
	project(id: string): { name: string; path: string; trusted: boolean } | undefined;
	/** Whether you're signed in to GitHub: shipping needs it, whatever the sources. No request is made. */
	signedIn(): Promise<boolean>;
	/** The line may have room for what came in. */
	kick(factory: string): void;
	/** Cancel job: stops it if it's working, and keeps its evidence. */
	cancel(job: string, why: string): Promise<unknown>;
	/** Its finished trial, and what changed since; and the trial made one of the line's jobs (the runner's, SF21). */
	finishedTrial(factory: string): Job;
	changedSinceTrial(job: Job, item?: Pick<QueueItem, "title" | "body">): Promise<string[]>;
	carry(job: string, item?: QueueItem): Promise<Job>;
	log(line: string): void;
	now?: () => number;
};

/** An item's text may be this long (the queue's own limit). */
const MAX_TEXT = 20_000;

type OpenPr = { number: number; title: string; body: string; head: string };

const BACKLOG = "Matched when the source was turned on: it starts only when you pick it";
const backlogEntry = (i: LabeledIssue, at: string): IntakeEntry => ({ number: i.number, title: i.title, url: i.url, author: i.author, trusted: i.trusted, state: "backlog", why: BACKLOG, seenAt: at, updatedAt: at });

const norm = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Whether an open pull request says it fixes issue `n` ("Fixes #12"), or is a factory's branch for it. */
export function fixedBy(n: number, prs: OpenPr[]): number | undefined {
	const says = new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s*:?\\s+#${n}\\b`, "i");
	return prs.find((p) => says.test(p.body) || says.test(p.title) || p.head.startsWith(`factory/${n}-`))?.number;
}

export class FactoryIntake {
	private readonly scanning = new Map<string, Promise<void>>();
	private readonly activating = new Set<string>();

	constructor(
		private readonly factories: Factories,
		private readonly host: IntakeHost,
	) {}

	private iso(): string {
		return new Date(this.host.now?.() ?? Date.now()).toISOString();
	}

	/** Every active factory with a GitHub source. A stopped line takes no new work (SF16). */
	async scanAll(): Promise<void> {
		for (const f of this.factories.list()) {
			if (f.sources?.github && f.state === "active" && this.factories.runsHere(f.id)) await this.scan(f.id).catch((error: unknown) => this.host.log(`Factory ${f.id}: reading GitHub issues: ${(error as Error).message}`));
		}
	}

	/** One factory's issues, once at a time. */
	scan(factoryId: string): Promise<void> {
		const running = this.scanning.get(factoryId);
		if (running) return running;
		const run = this.read(factoryId).finally(() => this.scanning.delete(factoryId));
		this.scanning.set(factoryId, run);
		return run;
	}

	/** Once nothing here reads or changes its intake: a move packs it then (SF42). */
	async settled(factoryId: string): Promise<void> {
		await this.scanning.get(factoryId)?.catch(() => undefined);
	}

	/** Whether it's being turned on now, which a move waits out. */
	activatingNow(factoryId: string): boolean {
		return this.activating.has(factoryId);
	}

	/** What the intake shows: each issue it saw, and when it last looked. */
	intake(factoryId: string): Intake | undefined {
		const f = this.factories.get(factoryId);
		const intake = this.factories.store.intake(factoryId);
		return intake && intake.label === f.sources?.github?.label ? intake : undefined;
	}

	/** What a draft still needs before it can be activated (SF19, SF36, 56 §7). Reads nothing from GitHub. */
	async missing(factoryId: string): Promise<Missing[]> {
		const f = this.factories.get(factoryId);
		const project = this.host.project(f.project);
		if (!project) return [{ what: "project", text: "Its project is gone from Piopio. Add the folder again, or discard the draft." }];
		const out: Missing[] = [];
		if (!project.trusted) out.push({ what: "trust", text: `${project.name} isn't trusted: a factory runs its scripts and checks with nobody asked. Trust it in the project's settings.` });
		try {
			this.factories.playbooks.get(f.playbook);
		} catch {
			out.push({ what: "playbook", text: "Its playbook isn't in your skills library any more." });
		}
		try {
			await this.host.repoOf(project.path);
		} catch (error) {
			out.push({ what: "origin", text: `${(error as Error).message} A factory ships through pull requests, and works with GitHub for now.` });
		}
		if (!(await this.host.signedIn())) out.push({ what: "github", text: "You aren't signed in to GitHub: a factory opens its pull requests there. Sign in from Settings." });
		return out;
	}

	/**
	 * Preview matches (SF20): every open issue the source would take, with this label or the factory's, each with what
	 * would happen to it. Costs nothing and keeps nothing; a GitHub that can't be read is said in `error`.
	 */
	async preview(factoryId: string, label?: string): Promise<Preview> {
		const f = this.factories.get(factoryId);
		const wanted = label?.trim() || f.sources?.github?.label;
		if (!wanted) return { matches: [], lookedAt: this.iso() };
		try {
			const { issues, prs } = await this.look(f, wanted);
			return { label: wanted, matches: this.matches(f, wanted, issues, prs), lookedAt: this.iso() };
		} catch (error) {
			return { label: wanted, matches: [], lookedAt: this.iso(), error: (error as Error).message };
		}
	}

	/** What would happen to a text you paste (SF20, for a source that matches nothing yet): the code filter's answer. */
	sample(factoryId: string, text: string): Pick<Match, "title" | "status" | "why"> {
		const [first = "", ...rest] = text.trim().split("\n");
		const title = first.replace(/^#+\s*/, "").trim();
		if (!title) throw new EngineError("INVALID", "Paste an issue: its title on the first line, then its text.");
		const why = this.filter(factoryId, { number: 0, title, body: rest.join("\n").trim() }, []);
		return { title, status: why ? "skipped" : "eligible", ...(why ? { why } : {}) };
	}

	/**
	 * Activate (SF19): checks what the line needs, reads the source once more, and turns the factory on. Everything that
	 * matches at that moment is the backlog; only the issues you selected start. If one of them changed its answer since
	 * you saw it (closed, or a pull request fixes it now), nothing is turned on and you look again. `left`: selected
	 * issues GitHub couldn't give in full after that; they stay in the backlog, to pick later. `trial`: its finished trial
	 * joins the line too (SF21), and its issue is taken with it; it's held to the same: still open, still eligible.
	 */
	async activate(factoryId: string, selected: number[] = [], o: { trial?: boolean } = {}): Promise<{ factory: Factory; left: { number: number; why: string }[]; carried?: Job }> {
		if (this.activating.has(factoryId)) throw new EngineError("INVALID", "It's being activated already.");
		this.activating.add(factoryId);
		try {
			const f = this.factories.get(factoryId);
			if (f.state !== "draft") throw new EngineError("INVALID", `${f.name} is on already.`);
			const missing = await this.missing(factoryId);
			if (missing.length) throw new EngineError("INVALID", missing.map((m) => m.text).join(" "));
			const label = f.sources?.github?.label;
			const trial = o.trial ? this.host.finishedTrial(factoryId) : undefined;
			const tried = trial?.item.issue;
			// Its issue goes with it, so it isn't started a second time.
			const wanted = [...new Set(selected)].filter((n) => n !== tried?.number);
			// The issue as GitHub has it now, read before anything's turned on: whether it changed decides if it's checked again.
			const now = trial && tried ? { ...trial.item, ...this.itemOf(tried.repo, await this.host.issue(tried.repo, tried.number)) } : undefined;
			if (trial) await this.host.changedSinceTrial(trial, now);
			const left: { number: number; why: string }[] = [];
			// It's on by then: a trial that can't join stays a trial, and says why (number 0 when it had no issue).
			const join = async (): Promise<{ carried?: Job }> => {
				if (!trial) return {};
				try {
					return { carried: await this.host.carry(trial.id, now) };
				} catch (error) {
					left.push({ number: tried?.number ?? 0, why: (error as Error).message });
					return {};
				}
			};
			if (!label) {
				if (wanted.length) throw new EngineError("INVALID", "This factory doesn't take GitHub issues.");
				const factory = this.factories.activate(factoryId);
				return { factory, left, ...(await join()) };
			}
			const { repo, issues, prs } = await this.look(f, label);
			const matches = new Map(this.matches(f, label, issues, prs).map((m) => [m.number, m]));
			for (const n of [...wanted, ...(tried ? [tried.number] : [])]) {
				const m = matches.get(n);
				if (!m) throw new EngineError("INVALID", `#${n} isn't open with the label ${label} any more. Look at the matches again.`);
				if (m.status === "skipped") throw new EngineError("INVALID", `#${n} would be skipped now: ${m.why}. Look at the matches again.`);
			}
			// The draft may have been edited while GitHub answered: what you saw isn't what would be turned on.
			const asSeen = ({ baseCheck: _b, updatedAt: _u, ...rest }: Factory) => JSON.stringify(rest);
			if (asSeen(this.factories.get(factoryId)) !== asSeen(f)) throw new EngineError("INVALID", "The draft changed while it was being activated. Look at it again.");
			const at = this.iso();
			const factory = this.factories.activate(factoryId, issues.map((i) => backlogEntry(i, at)));
			// Before the others, so it's in hand when they're taken.
			const { carried } = await join();
			if (carried && tried) this.mark(factoryId, tried.number, { state: "taken" }, carried.id);
			for (const n of wanted) {
				const issue = issues.find((i) => i.number === n)!;
				try {
					this.save(factoryId, this.intake(factoryId)!, [await this.take(factory, repo, issue)], {});
				} catch (error) {
					left.push({ number: n, why: (error as Error).message });
				}
			}
			if (wanted.length > left.length) this.host.kick(factoryId);
			return { factory: this.factories.get(factoryId), left, ...(carried ? { carried } : {}) };
		} finally {
			this.activating.delete(factoryId);
		}
	}

	/**
	 * Try one issue (SF21): a trial of `issue`, open with the draft's label and eligible as Preview says, or of a text you
	 * paste. Nothing is taken: no queue, no intake. An outsider's issue waits for your Accept, as in the line (SF5).
	 */
	async trial(factoryId: string, what: { issue?: number; text?: string }): Promise<Job> {
		const f = this.factories.get(factoryId);
		if (what.issue === undefined) {
			const [first = "", ...rest] = (what.text ?? "").trim().split("\n");
			return this.start(this.factories.takeTrial(factoryId, { title: first.replace(/^#+\s*/, ""), body: rest.join("\n") }));
		}
		const label = f.sources?.github?.label;
		if (!label) throw new EngineError("INVALID", "This draft doesn't take GitHub issues: paste one instead.");
		const { repo, issues, prs } = await this.look(f, label);
		const match = this.matches(f, label, issues, prs).find((m) => m.number === what.issue);
		if (!match) throw new EngineError("INVALID", `#${what.issue} isn't open with the label ${label} any more. Look at the matches again.`);
		if (match.status === "skipped") throw new EngineError("INVALID", `#${what.issue} would be skipped: ${match.why}.`);
		const issue = issues.find((i) => i.number === what.issue)!;
		const full = await this.host.issue(repo, issue.number);
		const job = this.factories.takeTrial(factoryId, this.itemOf(repo, { ...issue, body: full.body, thread: full.thread }));
		return this.start(issue.trusted ? job : this.waitForAccept(job));
	}

	private start(job: Job): Job {
		this.host.kick(job.factory);
		return this.factories.job(job.id);
	}

	/** What changed since the finished trial (SF21), its issue read again if GitHub answers: what Activate says before you do. */
	async changed(factoryId: string): Promise<string[]> {
		const trial = this.host.finishedTrial(factoryId);
		const i = trial.item.issue;
		const now = i && (await this.host.issue(i.repo, i.number).catch(() => undefined));
		return this.host.changedSinceTrial(trial, now && this.itemOf(i.repo, now));
	}

	/** Every open issue with the label and every open pull request, now. */
	private async look(f: Factory, label: string): Promise<{ repo: string; issues: LabeledIssue[]; prs: OpenPr[] }> {
		const repo = await this.repo(f);
		const [issues, prs] = await Promise.all([this.host.issuesLabeled(repo, label), this.host.openPullRequests(repo)]);
		return { repo, issues, prs };
	}

	/** What the source would do with each issue, in GitHub's order: of two with one title, the first is taken. */
	private matches(f: Factory, label: string, issues: LabeledIssue[], prs: OpenPr[]): Match[] {
		const seen = new Map((this.intake(f.id)?.label === label ? this.intake(f.id)!.entries : []).map((e) => [e.number, e]));
		const earlier = new Map<string, number>();
		return issues.map((i): Match => {
			const entry = seen.get(i.number);
			const twin = earlier.get(norm(i.title));
			const why =
				entry?.state === "taken" ? "Taken already" : entry?.state === "declined" ? (entry.why ?? "Declined") : entry?.state === "asked" ? (entry.why ?? "Asked on the issue") : (this.filter(f.id, i, prs) ?? (twin ? `A duplicate of #${twin}` : undefined));
			if (!why) earlier.set(norm(i.title), i.number);
			return { number: i.number, title: i.title, url: i.url, author: i.author, status: why ? "skipped" : i.trusted ? "eligible" : "needs_acceptance", ...(why ? { why } : {}), updatedAt: i.updatedAt };
		});
	}

	/** Reads the source now, for Look Again. A look that fails is kept in `error`. A stopped line isn't read (SF16). */
	async lookNow(factoryId: string): Promise<Intake | undefined> {
		if (this.factories.get(factoryId).state === "active" && this.factories.runsHere(factoryId)) await this.scan(factoryId).catch(() => undefined);
		return this.intake(factoryId);
	}

	/**
	 * You pick an issue from the backlog, or undo one that was skipped, declined or asked about: it's taken now, as a new
	 * one would be. One that had a job is linked to it, so Triage doesn't decline what you just took back.
	 */
	async pick(factoryId: string, number: number): Promise<IntakeEntry> {
		const f = this.factories.get(factoryId);
		const intake = this.intake(factoryId);
		const entry = intake?.entries.find((e) => e.number === number);
		if (!intake || !entry) throw new EngineError("NOT_FOUND", `#${number} isn't in the intake.`);
		if (entry.state === "taken") throw new EngineError("INVALID", `#${number} is taken already.`);
		const repo = await this.repo(f);
		const issue = (await this.host.issuesLabeled(repo, intake.label)).find((i) => i.number === number);
		if (!issue) throw new EngineError("INVALID", `#${number} isn't open with the label ${intake.label} any more.`);
		const before = this.lastJob(factoryId, number);
		const taken = await this.take(f, repo, issue, { seenAt: entry.seenAt, ...(before ? { requeueOf: before.id } : {}) });
		this.save(factoryId, intake, [taken], {});
		this.host.kick(factoryId);
		return taken;
	}

	/** Takes an item out of the queue. An issue is recorded as declined, so it isn't taken again and you can undo it. */
	remove(factoryId: string, itemId: string): void {
		const item = this.factories.queue(factoryId).find((i) => i.id === itemId);
		this.factories.removeItem(factoryId, itemId);
		if (item?.issue) this.declined(factoryId, item.issue.number, "You took it out of the queue");
	}

	/**
	 * Re-queue (SF22): a fresh job from the item, first in the queue. An issue is read again, so the job gets its current
	 * text; if GitHub can't be read, nothing changes. `cancel`: a job that's still going is cancelled first, once the
	 * issue was read. An outsider's issue goes back to your Accept unless it's word for word what you accepted (SF5).
	 */
	async requeue(jobId: string, o: { cancel?: boolean } = {}): Promise<QueueItem> {
		const job = this.factories.job(jobId);
		const live = () => {
			const { status } = this.factories.job(jobId);
			return !FINISHED.has(status) && status !== "unverified";
		};
		if (live() && !o.cancel) throw new EngineError("INVALID", "Cancel the job first, or wait until it ends.");
		const old = job.item.issue;
		let now: Pick<QueueItem, "title" | "body" | "issue"> | undefined;
		if (old) {
			let full: Issue;
			try {
				full = await this.host.issue(old.repo, old.number);
			} catch (error) {
				throw new EngineError("INVALID", `#${old.number} couldn't be read on GitHub, so nothing changed. ${(error as Error).message}`);
			}
			now = this.itemOf(old.repo, full);
			// After the wait, not before: another window may have queued it, or a scan taken it.
			if (this.inHand(job.factory, old.number, jobId)) throw new EngineError("INVALID", `#${old.number} is in the queue or has another job already.`);
		}
		if (live()) await this.host.cancel(jobId, "Re-queued by you.");
		const item = this.factories.requeue(jobId, now);
		let next: Job | undefined;
		if (now?.issue) {
			// A job that got past Accept has steps; one declined there has none.
			const accepted = job.steps.length > 0 && now.title === job.item.title && now.body === job.item.body;
			if (!now.issue.trusted && !accepted) next = this.askAccept(job.factory, item);
			this.mark(job.factory, now.issue.number, { state: "taken" }, next?.id);
		}
		this.host.kick(job.factory);
		return item;
	}

	/** Whether an issue is in the queue or in a job that hasn't ended, `except` one. */
	private inHand(factoryId: string, number: number, except?: string): boolean {
		return this.factories.queue(factoryId).some((i) => i.issue?.number === number) || this.factories.jobs(factoryId).some((j) => j.id !== except && !FINISHED.has(j.status) && j.item.issue?.number === number);
	}

	private lastJob(factoryId: string, number: number): Job | undefined {
		return this.factories.jobs(factoryId).filter((j) => j.item.issue?.number === number).at(-1);
	}

	private async repo(f: Factory): Promise<string> {
		const project = this.host.project(f.project);
		if (!project) throw new Error("The factory's project is gone.");
		return this.host.repoOf(project.path);
	}

	private async read(factoryId: string): Promise<void> {
		const f = this.factories.get(factoryId);
		const source = f.sources?.github;
		if (!source) return;
		let intake = this.factories.store.intake(factoryId);
		if (!intake || intake.label !== source.label) intake = { label: source.label, since: source.since, primed: false, entries: [] };
		let issues: LabeledIssue[];
		let prs: OpenPr[];
		let repo: string;
		try {
			({ repo, issues, prs } = await this.look(f, source.label));
		} catch (error) {
			// A failed sign-in or a GitHub that doesn't answer is said plainly where the intake is shown.
			this.factories.store.setIntake(factoryId, { ...intake, error: (error as Error).message, lookedAt: this.iso() });
			this.factories.announce(factoryId);
			throw error;
		}
		const at = this.iso();
		// The first look after turning it on: what matches is the backlog, and nothing starts (SF19).
		if (!intake.primed) {
			const entries = issues.map((i) => backlogEntry(i, at));
			this.factories.store.setIntake(factoryId, { label: source.label, since: source.since, primed: true, lookedAt: at, entries });
			this.factories.announce(factoryId);
			return;
		}
		const changed: IntakeEntry[] = [];
		const byNumber = new Map(intake.entries.map((e) => [e.number, e]));
		for (const issue of issues) {
			const entry = byNumber.get(issue.number);
			if (entry?.state === "asked") {
				// A question was posted on it (SF6): taken again once someone answers or the issue itself is edited.
				// Read only when GitHub says it changed since the last look, both in GitHub's own time.
				if (issue.updatedAt === entry.updatedAt) continue;
				const answered = await this.answered(factoryId, repo, issue);
				if (answered !== undefined) changed.push(answered ? await this.take(f, repo, issue, { seenAt: entry.seenAt }) : { ...entry, updatedAt: issue.updatedAt });
				continue;
			}
			if (entry?.state === "taken") {
				this.noticeChange(factoryId, issue);
				// Still in the queue, not a job yet: it takes the new title and text.
				const stale = this.factories.queue(factoryId).find((i) => i.issue?.number === issue.number && issue.updatedAt > i.issue.updatedAt);
				if (stale) changed.push(await this.take(f, repo, issue, { seenAt: entry.seenAt, instead: stale.id }));
				continue;
			}
			if (entry && entry.state !== "skipped") continue;
			const why = this.filter(factoryId, issue, prs);
			if (why) {
				if (entry?.why !== why) changed.push({ number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "skipped", why, seenAt: entry?.seenAt ?? at, updatedAt: at });
				continue;
			}
			changed.push(await this.take(f, repo, issue, { ...(entry ? { seenAt: entry.seenAt } : {}) }));
		}
		// What you picked, or Triage declined, while GitHub was being read stays as it is now.
		const since = new Map((this.factories.store.intake(factoryId)?.entries ?? []).map((e) => [e.number, e.state]));
		const mine = changed.filter((e) => since.get(e.number) === byNumber.get(e.number)?.state);
		this.save(factoryId, intake, mine, { lookedAt: at, open: issues });
		if (changed.some((e) => e.state === "taken")) this.host.kick(factoryId);
	}

	private save(factoryId: string, intake: Intake, changed: IntakeEntry[], o: { lookedAt?: string; open?: LabeledIssue[] }): void {
		const now = this.factories.store.intake(factoryId) ?? intake;
		const entries = new Map(now.entries.map((e) => [e.number, e]));
		for (const e of changed) entries.set(e.number, e);
		if (o.open) {
			// One that was closed, or lost its label, has nothing to take; one that's open shows the title it has now.
			const open = new Map(o.open.map((i) => [i.number, i]));
			for (const { closed: _c, ...e } of [...entries.values()]) entries.set(e.number, open.has(e.number) ? { ...e, title: open.get(e.number)!.title } : { ...e, closed: true });
		}
		const { error: _e, ...rest } = now;
		this.factories.store.setIntake(factoryId, { ...rest, ...(o.lookedAt ? { lookedAt: o.lookedAt } : {}), entries: [...entries.values()].sort((a, b) => a.number - b.number) });
		if (changed.length || o.lookedAt) this.factories.announce(factoryId);
	}

	/** Why the code filter leaves an issue out (SF6), or nothing. Costs no model. */
	private filter(factoryId: string, issue: Pick<LabeledIssue, "number" | "title" | "body">, prs: OpenPr[]): string | undefined {
		const pr = fixedBy(issue.number, prs);
		if (pr) return `An open pull request already fixes it: #${pr}`;
		if (issue.title.length > 300 || issue.body.length > MAX_TEXT) return "Too long for one job: split it into smaller issues";
		const title = norm(issue.title);
		const queued = this.factories.queue(factoryId).find((i) => norm(i.title) === title && i.issue?.number !== issue.number);
		if (queued) return `A duplicate of “${queued.title}” in the queue`;
		const job = this.factories.jobs(factoryId).find((j) => !FINISHED.has(j.status) && norm(j.item.title) === title && j.item.issue?.number !== issue.number);
		if (job) return `A duplicate of “${job.item.title}”, which a job works on`;
		return undefined;
	}

	/**
	 * Takes an issue (SF5): its body and the comments of the repository's people, fenced as outside text when the
	 * station reads it; outsiders' comments left out and counted. From one of the repository's people it goes into the
	 * queue; from outside, it becomes a job that waits for your Accept. `instead`: the queued item it replaces, whose
	 * place it keeps.
	 */
	private async take(f: Factory, repo: string, issue: LabeledIssue, o: { seenAt?: string; requeueOf?: string; instead?: string } = {}): Promise<IntakeEntry> {
		const full = await this.host.issue(repo, issue.number);
		const at = this.iso();
		const entry: IntakeEntry = { number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "taken", seenAt: o.seenAt ?? at, updatedAt: at };
		const queue = this.factories.queue(f.id);
		const place = o.instead ? queue.findIndex((i) => i.id === o.instead) : -1;
		// While GitHub answered, another look or your click may have taken it, or its queued item became a job.
		if (o.instead ? place < 0 : this.inHand(f.id, issue.number)) return entry;
		const old = queue[place];
		const again = o.requeueOf ?? old?.requeueOf;
		// A priority label put on it since moves it up; otherwise it keeps its place.
		const keeps = old && isPriority({ issue }) === isPriority(old);
		const item = this.factories.addItem(f.id, { ...this.itemOf(repo, { ...issue, body: full.body, thread: full.thread }), source: "github", ...(again ? { requeueOf: again } : {}), ...(keeps ? { at: place } : {}) });
		if (old) this.factories.removeItem(f.id, old.id);
		// No model reads an outsider's text before you Accept it (SF5).
		if (!issue.trusted) entry.job = this.askAccept(f.id, item).id;
		return entry;
	}

	/** An issue as an item: its text, and the comments that come with it. */
	private itemOf(repo: string, issue: Issue): Pick<QueueItem, "title" | "body"> & { issue: IssueRef } {
		// An outsider's own comments on their issue come with it, since you read it all before a model does (Accept): that's
		// where their answer to a question is.
		const ours = issue.thread.filter((c) => c.trusted || (!issue.trusted && c.author === issue.author));
		const comments = ours.length ? `\n\n## Comments\n\n${ours.map((c) => `**${c.author}** (${c.at.slice(0, 10)}):\n${c.body.trim()}`).join("\n\n")}` : "";
		const body = `${issue.body.trim()}${comments}`.slice(0, MAX_TEXT);
		const ref: IssueRef = { repo, number: issue.number, url: issue.url, author: issue.author, trusted: issue.trusted, labels: issue.labels, updatedAt: issue.updatedAt, commentsLeftOut: issue.thread.length - ours.length };
		return { title: issue.title.replace(/\s+/g, " ").trim(), body: body.trim(), issue: ref };
	}

	/** An outsider's item as a job that waits for your Accept. */
	private askAccept(factoryId: string, item: QueueItem): Job {
		return this.waitForAccept(this.factories.take(factoryId, item.id));
	}

	private waitForAccept(job: Job): Job {
		const item = job.item;
		const issue = item.issue!;
		const first = job.config.playbook.stations[0]!;
		const title = `#${issue.number} from someone outside the repository (${issue.author})`;
		return this.factories.saveJob({ ...job, status: "waiting_accept", gate: { id: `g-${randomUUID().slice(0, 8)}`, station: first.id, kind: "accept", title, hash: createHash("sha256").update(`accept\n${issue.number}\n${item.body}`).digest("hex").slice(0, 16), answers: ["accept", "decline"], at: this.iso() } });
	}

	/** A job whose issue changed on GitHub keeps its copy and says so (SF5); Re-queue takes the new text. */
	private noticeChange(factoryId: string, issue: LabeledIssue): void {
		for (const job of this.factories.jobs(factoryId)) {
			if (job.item.issue?.number !== issue.number || FINISHED.has(job.status)) continue;
			if (issue.updatedAt > job.item.issue.updatedAt && job.itemChanged !== issue.updatedAt) this.factories.saveJob({ ...job, itemChanged: issue.updatedAt });
		}
	}

	/** You or Triage declined an issue: the intake says so with why, and it isn't taken again. */
	declined(factoryId: string, number: number, why: string): void {
		this.mark(factoryId, number, { state: "declined", why });
	}

	/** A question was posted on the issue (SF6): it's taken again when someone answers. */
	asked(factoryId: string, number: number): void {
		this.mark(factoryId, number, { state: "asked", why: "Asked on the issue: it comes back when someone answers" });
	}

	private mark(factoryId: string, number: number, to: Pick<IntakeEntry, "state" | "why">, job?: string): void {
		const intake = this.factories.store.intake(factoryId);
		const entry = intake?.entries.find((e) => e.number === number);
		if (!intake || !entry) return;
		const { why: _w, ...rest } = entry;
		this.save(factoryId, intake, [{ ...rest, ...to, ...(job ? { job } : {}), updatedAt: this.iso() }], {});
	}

	/**
	 * Whether an asked issue has something new: a comment after the question, or another title or text than its last job had.
	 * Nothing when the question isn't among its comments (they couldn't be read, or it was deleted): looked at again.
	 */
	private async answered(factoryId: string, repo: string, issue: LabeledIssue): Promise<boolean | undefined> {
		const last = this.factories.jobs(factoryId).filter((j) => j.item.issue?.number === issue.number).at(-1);
		if (last && (last.item.title !== issue.title.replace(/\s+/g, " ").trim() || !last.item.body.startsWith(issue.body.trim().slice(0, 10_000)))) return true;
		const thread = (await this.host.issue(repo, issue.number)).thread;
		const asked = thread.findLastIndex((c) => c.body.includes("<!-- piopio:"));
		return asked < 0 ? undefined : asked < thread.length - 1;
	}
}
