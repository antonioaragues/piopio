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
 * **Linear and Jira** (SF31–SF35) are more places issues come from, each with an intake file of its own (intake-linear.json) and the
 * same life here. What's different: it's looked at every five minutes; its filter is a team's, with a label, a state or a
 * person; an estimate over the source's is left out; and a job whose issue ends there before Ship is told so
 * (`itemEnded`), and the runner asks you.
 *
 * Reading is code through the GitHub client or the app's connector, never a model's tool call.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Issue, LabeledIssue } from "../github.js";
import { NeedsSignIn } from "../connectors/hub.js";
import { EngineError } from "../models.js";
import { managerOf } from "./gather.js";
import { FINISHED, issueId, issueName, type Factory, type FromTracker, type Intake, type IntakeEntry, type IssueId, type IssueRef, type Job, type TrackerSource, type Match, type Missing, type Preview, type QueueItem, type Tracker } from "./model.js";
import { rankOf, type Factories } from "./service.js";
import { isEnded, STATUS_MARK, TRACKER_HOME, TRACKER_NAME, TRACKERS, trackerFilter, type FullTrackerIssue, type TrackerAdapter, type TrackerIssue, type Trackers } from "./trackers.js";

export type IntakeHost = {
	/** owner/name of the project's GitHub repository. */
	repoOf(path: string): Promise<string>;
	issuesLabeled(repo: string, label: string): Promise<LabeledIssue[]>;
	issue(repo: string, number: number): Promise<Issue>;
	/** Linear and Jira, through the user's own sign-ins (SF32). */
	trackers?: Trackers;
	openPullRequests(repo: string): Promise<{ number: number; title: string; body: string; head: string }[]>;
	project(id: string): { name: string; path: string; trusted: boolean } | undefined;
	/** Whether you're signed in to GitHub: shipping needs it, whatever the sources. No request is made. */
	signedIn(): Promise<boolean>;
	/** The line may have room for what came in. */
	kick(factory: string): void;
	/** Cancel job: stops it if it's working, and keeps its evidence. */
	cancel(job: string, why: string): Promise<unknown>;
	/** Closes the draft pull request a job that ended left open (`FactoryRunner.closeLeftPr`). */
	closeLeftPr?(job: string): Promise<unknown>;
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

/** Where issues come from. */
type Where = "github" | Tracker;
const WHERE: readonly Where[] = ["github", ...TRACKERS];
const issuesOf = (w: Where): string => (w === "github" ? "GitHub issues" : `${TRACKER_NAME[w]}'s issues`);
const whereOf = (id: IssueId): Where => (typeof id === "number" ? "github" : (id.split(":")[0] as Tracker));
/** How an id reads: "#12", "ENG-123". */
const named = (id: IssueId): string => (typeof id === "number" ? `#${id}` : id.slice(id.indexOf(":") + 1));
/** An open issue as its place lists it. A tracker's comes without its text, read when it's taken. */
type Found = LabeledIssue & Partial<Pick<TrackerIssue, "tracker" | "key" | "priority" | "estimate">>;
const from = (i: FromTracker): FromTracker => (i.tracker ? { tracker: i.tracker, key: i.key! } : {});
/** A tracker is looked at this often (SF32); the timer that asks may be a little early. */
const TRACKER_EVERY_MS = 5 * 60_000 - 15_000;
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g;

const BACKLOG = "Matched when the source was turned on: it starts only when you pick it";
const backlogEntry = (i: Found, at: string): IntakeEntry => ({ ...from(i), number: i.number, title: i.title, url: i.url, author: i.author, trusted: i.trusted, state: "backlog", why: BACKLOG, seenAt: at, updatedAt: at });

const norm = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Whether an open pull request says it fixes issue `n` ("Fixes #12"), or is a factory's branch for it. */
export function fixedBy(n: number | string, prs: OpenPr[]): number | undefined {
	const says = new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s*:?\\s+${typeof n === "number" ? `#${n}` : n}\\b`, "i");
	return prs.find((p) => says.test(p.body) || says.test(p.title) || p.head.startsWith(`factory/${String(n).toLowerCase()}-`))?.number;
}

const TOO_LONG = "Too long for one job: split it into smaller issues";
const is = (item: Pick<QueueItem, "issue">, id: IssueId): boolean => Boolean(item.issue && issueId(item.issue) === id);

export class FactoryIntake {
	private readonly scanning = new Map<string, { due: boolean; run: Promise<void> }>();
	/** A tracker's issue as last compared with a job's copy: read again only when it changed since. */
	private readonly compared = new Map<string, string>();
	private readonly activating = new Set<string>();

	constructor(
		private readonly factories: Factories,
		private readonly host: IntakeHost,
	) {}

	private iso(): string {
		return new Date(this.host.now?.() ?? Date.now()).toISOString();
	}

	private sources(f: Factory): Where[] {
		return WHERE.filter((w) => f.sources?.[w]);
	}

	/** What a place is filtered by: GitHub's label, or a tracker's filter in words. */
	private filterOf(f: Factory, where: Where): string | undefined {
		if (where === "github") return f.sources?.github?.label;
		const source = f.sources?.[where];
		return source && trackerFilter(source);
	}

	/** Every active factory with a source. A stopped line takes no new work (SF16). */
	async scanAll(): Promise<void> {
		for (const f of this.factories.list()) {
			if (this.sources(f).length && f.state === "active" && this.factories.runsHere(f.id)) await this.scan(f.id, true).catch((error: unknown) => this.host.log(`Factory ${f.id}: reading its issues: ${(error as Error).message}`));
		}
	}

	/** One factory's issues, once at a time. `due`: only the places whose time has come. */
	scan(factoryId: string, due = false): Promise<void> {
		const running = this.scanning.get(factoryId);
		if (running && (due || !running.due)) return running.run;
		const before = running?.run.catch(() => undefined) ?? Promise.resolve();
		const scan = { due, run: before.then(() => this.read(factoryId, due)) };
		scan.run = scan.run.finally(() => {
			if (this.scanning.get(factoryId) === scan) this.scanning.delete(factoryId);
		});
		this.scanning.set(factoryId, scan);
		return scan.run;
	}

	/** Once nothing here reads or changes its intake: a move packs it then (SF42). */
	async settled(factoryId: string): Promise<void> {
		await this.scanning.get(factoryId)?.run.catch(() => undefined);
	}

	/** Whether it's being turned on now, which a move waits out. */
	activatingNow(factoryId: string): boolean {
		return this.activating.has(factoryId);
	}

	/** What the intake shows of one place: each issue it saw, and when it last looked. */
	intake(factoryId: string, where: Where = "github"): Intake | undefined {
		const intake = this.factories.store.intake(factoryId, where);
		return intake && intake.label === this.filterOf(this.factories.get(factoryId), where) ? intake : undefined;
	}

	/** The intakes of its trackers. */
	trackers(factoryId: string): Intake[] {
		return WHERE.flatMap((w) => (w === "github" ? [] : (this.intake(factoryId, w) ?? [])));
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
		if (this.lists(f)) {
			const which = managerOf(project.path);
			if ("why" in which) out.push({ what: "packages", text: which.why });
		}
		for (const what of TRACKERS) {
			const text = f.sources?.[what] && this.tracker(what).problem(f.sources[what]);
			if (text) out.push({ what, text });
		}
		return out;
	}

	/** Whether its line starts from the project's packages (Dependency keeper, SF47). */
	private lists(f: Factory): boolean {
		try {
			return this.factories.playbooks.get(f.playbook).stations.some((s) => s.gathers === "outdated");
		} catch {
			return false;
		}
	}

	/**
	 * Preview matches (SF20): every open issue the source would take, with this label or the factory's, each with what
	 * would happen to it. Costs nothing and keeps nothing; a place that can't be read is said in `error`. `label` or
	 * `typed`: only that place, with the filter you're typing.
	 */
	async preview(factoryId: string, label?: string, typed?: Partial<Record<Tracker, Omit<TrackerSource, "since">>>): Promise<Preview> {
		const f = this.factories.get(factoryId);
		const only = TRACKERS.find((t) => typed?.[t]);
		if (only || (!label?.trim() && TRACKERS.some((t) => f.sources?.[t]))) {
			const as: Factory = only ? { ...f, sources: { [only]: { ...typed![only]!, since: "" } } } : f;
			const out: Preview = { label: this.sources(as).map((w) => this.filterOf(as, w)).join("; "), matches: [], lookedAt: this.iso() };
			for (const w of this.sources(as)) {
				try {
					const { issues, prs } = await this.look(as, w);
					out.matches.push(...this.matches(as, w, issues, prs));
				} catch (error) {
					out.error = [out.error, (error as Error).message].filter(Boolean).join(" ");
				}
			}
			return out;
		}
		const wanted = label?.trim() || f.sources?.github?.label;
		if (!wanted) return { matches: [], lookedAt: this.iso() };
		try {
			const { issues, prs } = await this.look(f, "github", wanted);
			return { label: wanted, matches: this.matches(f, "github", issues, prs, wanted), lookedAt: this.iso() };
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
	async activate(factoryId: string, selected: IssueId[] = [], o: { trial?: boolean; allOpen?: boolean } = {}): Promise<{ factory: Factory; left: ({ number: number; why: string } & FromTracker)[]; carried?: Job }> {
		if (this.activating.has(factoryId)) throw new EngineError("INVALID", "It's being activated already.");
		this.activating.add(factoryId);
		try {
			const f = this.factories.get(factoryId);
			if (f.state !== "draft") throw new EngineError("INVALID", `${f.name} is on already.`);
			const missing = await this.missing(factoryId);
			if (missing.length) throw new EngineError("INVALID", missing.map((m) => m.text).join(" "));
			const places = this.sources(f);
			const trial = o.trial ? this.host.finishedTrial(factoryId) : undefined;
			const tried = trial?.item.issue;
			// Its issue goes with it, so it isn't started a second time.
			let wanted = [...new Set(selected)].filter((n) => !tried || n !== issueId(tried));
			// The issue as GitHub has it now, read before anything's turned on: whether it changed decides if it's checked again.
			const now = trial && tried ? { ...trial.item, ...this.itemOf(tried.repo, await this.full(tried)) } : undefined;
			if (trial) await this.host.changedSinceTrial(trial, now);
			const left: ({ number: number; why: string } & FromTracker)[] = [];
			// It's on by then: a trial that can't join stays a trial, and says why (number 0 when it had no issue).
			const join = async (): Promise<{ carried?: Job }> => {
				if (!trial) return {};
				try {
					return { carried: await this.host.carry(trial.id, now) };
				} catch (error) {
					left.push({ ...(tried ? from(tried) : {}), number: tried?.number ?? 0, why: (error as Error).message });
					return {};
				}
			};
			const strange = wanted.find((n) => !places.includes(whereOf(n)));
			if (strange !== undefined) throw new EngineError("INVALID", `This factory doesn't take ${issuesOf(whereOf(strange))}.`);
			if (!places.length) {
				const factory = this.factories.activate(factoryId);
				return { factory, left, ...(await join()) };
			}
			const looks = await Promise.all(places.map(async (w) => ({ w, ...(await this.look(f, w)) })));
			const matches = new Map(looks.flatMap(({ w, issues, prs }) => this.matches(f, w, issues, prs)).map((m) => [issueId(m), m]));
			if (o.allOpen) {
				wanted = [...matches.values()].filter((m) => m.status !== "skipped").map((m) => issueId(m)).filter((n) => !tried || n !== issueId(tried));
			}
			for (const n of [...wanted, ...(tried && places.includes(whereOf(issueId(tried))) ? [issueId(tried)] : [])]) {
				const m = matches.get(n);
				if (!m) throw new EngineError("INVALID", `${named(n)} ${this.gone(f, whereOf(n))} any more. Look at the matches again.`);
				if (m.status === "skipped") throw new EngineError("INVALID", `${named(n)} would be skipped now: ${m.why}. Look at the matches again.`);
			}
			// The draft may have been edited while they answered: what you saw isn't what would be turned on.
			const asSeen = ({ baseCheck: _b, updatedAt: _u, ...rest }: Factory) => JSON.stringify(rest);
			if (asSeen(this.factories.get(factoryId)) !== asSeen(f)) throw new EngineError("INVALID", "The draft changed while it was being activated. Look at it again.");
			const at = this.iso();
			const factory = this.factories.activate(factoryId, looks.map(({ w, issues }) => ({ ...(w === "github" ? {} : { tracker: w }), label: this.filterOf(f, w)!, entries: issues.map((i) => backlogEntry(i, at)) })));
			// Before the others, so it's in hand when they're taken.
			const { carried } = await join();
			if (carried && tried) this.mark(factoryId, issueId(tried), { state: "taken" }, carried.id);
			for (const n of wanted) {
				const { w, repo, issues } = looks.find((l) => l.w === whereOf(n))!;
				const issue = issues.find((i) => issueId(i) === n)!;
				try {
					this.save(factoryId, this.intake(factoryId, w)!, [await this.take(factory, repo, issue)], {});
				} catch (error) {
					left.push({ ...from(issue), number: issue.number, why: (error as Error).message });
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
	async trial(factoryId: string, what: { issue?: IssueId; text?: string }): Promise<Job> {
		const f = this.factories.get(factoryId);
		if (what.issue === undefined) {
			const [first = "", ...rest] = (what.text ?? "").trim().split("\n");
			return this.start(this.factories.takeTrial(factoryId, { title: first.replace(/^#+\s*/, ""), body: rest.join("\n") }));
		}
		const where = whereOf(what.issue);
		if (!this.filterOf(f, where)) throw new EngineError("INVALID", `This draft doesn't take ${issuesOf(where)}: paste one instead.`);
		const { repo, issues, prs } = await this.look(f, where);
		const match = this.matches(f, where, issues, prs).find((m) => issueId(m) === what.issue);
		if (!match) throw new EngineError("INVALID", `${named(what.issue)} ${this.gone(f, where)} any more. Look at the matches again.`);
		if (match.status === "skipped") throw new EngineError("INVALID", `${named(what.issue)} would be skipped: ${match.why}.`);
		const issue = issues.find((i) => issueId(i) === what.issue)!;
		const full = await this.fullOf(f, repo, issue);
		const job = this.factories.takeTrial(factoryId, this.itemOf(repo, { ...issue, body: full.body, thread: full.thread }, this.accountOf(f, issue)));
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
		const now = i && (await this.full(i).catch(() => undefined));
		return this.host.changedSinceTrial(trial, now && this.itemOf(i.repo, now));
	}

	/** Every open issue a place's filter matches (`label`: with this one instead) and every open pull request, now. */
	private async look(f: Factory, where: Where, label?: string): Promise<{ repo: string; issues: Found[]; prs: OpenPr[] }> {
		const repo = await this.repo(f);
		const [issues, prs] = await Promise.all([where === "github" ? this.host.issuesLabeled(repo, label ?? f.sources!.github!.label) : this.tracker(where).issues(f.sources![where]!), this.host.openPullRequests(repo)]);
		return { repo: where === "github" ? repo : where, issues, prs };
	}

	private tracker(which: Tracker): TrackerAdapter {
		if (!this.host.trackers) throw new EngineError("INVALID", `${TRACKER_NAME[which]} can't be read here.`);
		return this.host.trackers[which];
	}

	/** Where in its tracker an issue the factory's source found is, for the calls about it. */
	private accountOf(f: Factory, i: FromTracker): string | undefined {
		const source = i.tracker && f.sources?.[i.tracker];
		return source ? this.tracker(i.tracker!).accountOf(source) : undefined;
	}

	/** Why an issue isn't among a place's any more. */
	private gone(f: Factory, where: Where): string {
		return where === "github" ? `isn't open with the label ${this.filterOf(f, where)}` : `isn't open in ${this.filterOf(f, where)}`;
	}

	/** An issue with its text and comments, as its place has it now. */
	private async full(i: Pick<IssueRef, "repo" | "number" | "tracker" | "key" | "account">): Promise<Issue | FullTrackerIssue> {
		if (!i.tracker) return this.host.issue(i.repo, i.number);
		const got = await this.tracker(i.tracker).issue(i.key!, i.account);
		if (!got) throw new Error(`${i.key} can't be found in ${TRACKER_NAME[i.tracker]} any more.`);
		return got;
	}

	private fullOf(f: Factory, repo: string, issue: Found): Promise<Issue | FullTrackerIssue> {
		const account = this.accountOf(f, issue);
		return this.full({ repo, number: issue.number, ...from(issue), ...(account ? { account } : {}) });
	}

	/** What the source would do with each issue, in its place's order: of two with one title, the first is taken. */
	private matches(f: Factory, where: Where, issues: Found[], prs: OpenPr[], label = this.filterOf(f, where)): Match[] {
		const intake = this.factories.store.intake(f.id, where);
		const seen = new Map((intake?.label === label ? intake!.entries : []).map((e) => [issueId(e), e]));
		const earlier = new Map<string, string>();
		return issues.map((i): Match => {
			const entry = seen.get(issueId(i));
			const twin = earlier.get(norm(i.title));
			const why =
				entry?.state === "taken" ? "Taken already" : entry?.state === "declined" ? (entry.why ?? "Declined") : entry?.state === "asked" ? (entry.why ?? "Asked on the issue") : (this.filter(f.id, i, prs, f) ?? (twin ? `A duplicate of ${twin}` : undefined));
			if (!why) earlier.set(norm(i.title), issueName(i));
			return { ...from(i), number: i.number, title: i.title, url: i.url, author: i.author, status: why ? "skipped" : i.trusted ? "eligible" : "needs_acceptance", ...(why ? { why } : {}), updatedAt: i.updatedAt };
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
	async pick(factoryId: string, id: IssueId): Promise<IntakeEntry> {
		const f = this.factories.get(factoryId);
		const where = whereOf(id);
		const intake = this.intake(factoryId, where);
		const entry = intake?.entries.find((e) => issueId(e) === id);
		if (!intake || !entry) throw new EngineError("NOT_FOUND", `${named(id)} isn't in the intake.`);
		if (entry.state === "taken") throw new EngineError("INVALID", `${named(id)} is taken already.`);
		const repo = where === "github" ? await this.repo(f) : where;
		const issue = (where === "github" ? await this.host.issuesLabeled(repo, intake.label) : await this.tracker(where).issues(f.sources![where]!)).find((i) => issueId(i) === id);
		if (!issue) throw new EngineError("INVALID", `${named(id)} ${this.gone(f, where)} any more.`);
		const before = this.lastJob(factoryId, id);
		const taken = await this.take(f, repo, issue, { yours: true, seenAt: entry.seenAt, ...(before ? { requeueOf: before.id } : {}) });
		this.save(factoryId, intake, [taken], {});
		this.host.kick(factoryId);
		return taken;
	}

	/** Takes an item out of the queue. An issue is recorded as declined, so it isn't taken again and you can undo it. */
	remove(factoryId: string, itemId: string): void {
		const item = this.factories.queue(factoryId).find((i) => i.id === itemId);
		this.factories.removeItem(factoryId, itemId);
		if (item?.issue) this.declined(factoryId, issueId(item.issue), "You took it out of the queue");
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
			let full: Issue | FullTrackerIssue;
			try {
				full = await this.full(old);
			} catch (error) {
				throw new EngineError("INVALID", `${issueName(old)} couldn't be read ${old.tracker ? `in ${TRACKER_NAME[old.tracker]}` : "on GitHub"}, so nothing changed. ${(error as Error).message}`);
			}
			now = this.itemOf(old.repo, full, old.account);
			// After the wait, not before: another window may have queued it, or a scan taken it.
			if (this.inHand(job.factory, issueId(old), jobId)) throw new EngineError("INVALID", `${issueName(old)} is in the queue or has another job already.`);
		}
		if (live()) await this.host.cancel(jobId, "Re-queued by you.");
		const item = this.factories.requeue(jobId, now);
		// Cancel closed it if the job was live; one that had failed still has its own open.
		await this.host.closeLeftPr?.(jobId);
		let next: Job | undefined;
		// What an automation found and you never accepted waits for you again.
		if (job.item.automation && !job.steps.length) next = this.askAccept(job.factory, item);
		if (now?.issue) {
			// A job that got past Accept has steps; one declined there has none.
			const accepted = job.steps.length > 0 && now.title === job.item.title && now.body === job.item.body;
			if (!now.issue.trusted && !accepted) next = this.askAccept(job.factory, item);
			this.mark(job.factory, issueId(now.issue), { state: "taken" }, next?.id);
		}
		this.host.kick(job.factory);
		return item;
	}

	/** Whether an issue is in the queue or in a job that hasn't ended, `except` one. */
	private inHand(factoryId: string, id: IssueId, except?: string): boolean {
		return this.factories.queue(factoryId).some((i) => is(i, id)) || this.factories.jobs(factoryId).some((j) => j.id !== except && !FINISHED.has(j.status) && is(j.item, id));
	}

	private lastJob(factoryId: string, id: IssueId): Job | undefined {
		return this.factories.jobs(factoryId).filter((j) => is(j.item, id)).at(-1);
	}

	private async repo(f: Factory): Promise<string> {
		const project = this.host.project(f.project);
		if (!project) throw new Error("The factory's project is gone.");
		return this.host.repoOf(project.path);
	}

	private async read(factoryId: string, due: boolean): Promise<void> {
		// One place that can't be read doesn't keep the others from being.
		const failed: unknown[] = [];
		for (const where of this.sources(this.factories.get(factoryId))) await this.readPlace(factoryId, where, due).catch((error: unknown) => failed.push(error));
		if (failed.length) throw failed[0];
	}

	private async readPlace(factoryId: string, where: Where, due: boolean): Promise<void> {
		const f = this.factories.get(factoryId);
		const label = this.filterOf(f, where);
		if (!label) return;
		const { since } = f.sources![where]!;
		let intake = this.factories.store.intake(factoryId, where);
		if (due && where !== "github" && intake?.lookedAt && intake.label === label && Date.parse(this.iso()) - Date.parse(intake.lookedAt) < TRACKER_EVERY_MS) return;
		const blank: Intake = { ...(where === "github" ? {} : { tracker: where }), label, since, primed: false, entries: [] };
		if (!intake || intake.label !== label) intake = blank;
		let issues: Found[];
		let prs: OpenPr[];
		let repo: string;
		try {
			({ repo, issues, prs } = await this.look(f, where));
		} catch (error) {
			// A failed sign-in or a GitHub that doesn't answer is said plainly where the intake is shown.
			const { signIn: _s, ...had } = intake;
			this.factories.store.setIntake(factoryId, { ...had, error: (error as Error).message, ...(error instanceof NeedsSignIn ? { signIn: true as const } : {}), lookedAt: this.iso() });
			this.factories.announce(factoryId);
			throw error;
		}
		const at = this.iso();
		// The first look after turning it on: what matches is the backlog, and nothing starts (SF19).
		if (!intake.primed) {
			const entries = issues.map((i) => backlogEntry(i, at));
			this.factories.store.setIntake(factoryId, { ...blank, primed: true, lookedAt: at, entries });
			this.factories.announce(factoryId);
			return;
		}
		const changed: IntakeEntry[] = [];
		const byNumber = new Map(intake.entries.map((e) => [issueId(e), e]));
		const one = async (issue: Found): Promise<void> => {
			const entry = byNumber.get(issueId(issue));
			if (entry?.state === "asked") {
				// A question was posted on it (SF6): taken again once someone answers or the issue itself is edited.
				// Read only when GitHub says it changed since the last look, both in GitHub's own time.
				if (issue.updatedAt === entry.updatedAt) return;
				const answered = await this.answered(f, repo, issue);
				if (answered !== undefined) changed.push(answered ? await this.take(f, repo, issue, { seenAt: entry.seenAt }) : { ...entry, updatedAt: issue.updatedAt });
				return;
			}
			if (entry?.state === "taken") {
				await this.noticeChange(f, repo, issue);
				// Still in the queue, not a job yet: it takes the new title and text.
				const stale = this.factories.queue(factoryId).find((i) => is(i, issueId(issue)) && issue.updatedAt > i.issue!.updatedAt);
				if (stale) changed.push(await this.take(f, repo, issue, { seenAt: entry.seenAt, instead: stale.id }));
				return;
			}
			if (entry && entry.state !== "skipped") return;
			const why = this.filter(factoryId, issue, prs, f);
			if (why) {
				if (entry?.why !== why) changed.push({ ...from(issue), number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "skipped", why, seenAt: entry?.seenAt ?? at, updatedAt: at });
				return;
			}
			// Its text was too long at an earlier look, which only reading it says: not again until it changes.
			if (issue.tracker && entry?.why === TOO_LONG && issue.updatedAt <= entry.updatedAt) return;
			changed.push(await this.take(f, repo, issue, { ...(entry ? { seenAt: entry.seenAt } : {}) }));
		};
		for (const issue of issues) {
			try {
				await one(issue);
			} catch (error) {
				// A tracker's issues are read one by one: one that can't be read doesn't hold up the others, and is tried again.
				if (!issue.tracker || error instanceof NeedsSignIn) throw error;
				const entry = byNumber.get(issueId(issue));
				const why = `It couldn't be read: ${(error as Error).message}`;
				if ((!entry || entry.state === "skipped") && entry?.why !== why) changed.push({ ...from(issue), number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "skipped", why, seenAt: entry?.seenAt ?? at, updatedAt: at });
			}
		}
		if (where !== "github") changed.push(...(await this.ended(f, where, issues, byNumber)));
		// What you picked, or Triage declined, while it was being read stays as it is now.
		const states = new Map((this.factories.store.intake(factoryId, where)?.entries ?? []).map((e) => [issueId(e), e.state]));
		const mine = changed.filter((e) => states.get(issueId(e)) === byNumber.get(issueId(e))?.state);
		this.save(factoryId, intake, mine, { lookedAt: at, open: issues });
		if (changed.some((e) => e.state === "taken")) this.host.kick(factoryId);
	}

	private save(factoryId: string, intake: Intake, changed: IntakeEntry[], o: { lookedAt?: string; open?: Found[] }): void {
		const now = this.factories.store.intake(factoryId, intake.tracker ?? "github") ?? intake;
		const entries = new Map(now.entries.map((e) => [issueId(e), e]));
		for (const e of changed) entries.set(issueId(e), e);
		if (o.open) {
			// One that was closed, or lost its label, has nothing to take; one that's open shows the title it has now.
			const open = new Map(o.open.map((i) => [issueId(i), i]));
			for (const { closed: _c, ...e } of [...entries.values()]) entries.set(issueId(e), open.has(issueId(e)) ? { ...e, title: open.get(issueId(e))!.title } : { ...e, closed: true });
		}
		const { error: _e, signIn: _s, ...rest } = now;
		this.factories.store.setIntake(factoryId, { ...rest, ...(o.lookedAt ? { lookedAt: o.lookedAt } : {}), entries: [...entries.values()].sort((a, b) => a.number - b.number) });
		if (changed.length || o.lookedAt) this.factories.announce(factoryId);
	}

	/** Why the code filter leaves an issue out (SF6), or nothing. Costs no model. */
	private filter(factoryId: string, issue: Pick<Found, "number" | "title" | "body" | "tracker" | "key" | "estimate">, prs: OpenPr[], f?: Factory): string | undefined {
		const id = issueId(issue);
		const pr = fixedBy(issue.key ?? issue.number, prs);
		if (pr) return `An open pull request already fixes it: #${pr}`;
		if (issue.title.length > 300 || issue.body.length > MAX_TEXT) return TOO_LONG;
		const most = issue.tracker && f?.sources?.[issue.tracker]?.maxEstimate;
		if (most && issue.estimate !== undefined && issue.estimate > most) return `Its estimate is ${issue.estimate}, over your ${most}`;
		const title = norm(issue.title);
		const queued = this.factories.queue(factoryId).find((i) => norm(i.title) === title && !is(i, id));
		if (queued) return `A duplicate of “${queued.title}” in the queue`;
		const job = this.factories.jobs(factoryId).find((j) => !FINISHED.has(j.status) && norm(j.item.title) === title && !is(j.item, id));
		if (job) return `A duplicate of “${job.item.title}”, which a job works on`;
		return undefined;
	}

	/**
	 * Takes an issue (SF5): its body and the comments of the repository's people, fenced as outside text when the
	 * station reads it; outsiders' comments left out and counted. From one of the repository's people it goes into the
	 * queue; from outside, it becomes a job that waits for your Accept. `instead`: the queued item it replaces, whose
	 * place it keeps.
	 */
	private async take(f: Factory, repo: string, issue: Found, o: { seenAt?: string; requeueOf?: string; instead?: string; /** You asked for it, so no rule leaves it out. */ yours?: boolean } = {}): Promise<IntakeEntry> {
		const full = await this.fullOf(f, repo, issue);
		const at = this.iso();
		// A tracker's list has no text, so its length is known only now.
		if (issue.tracker && full.body.length > MAX_TEXT && !o.yours && !o.instead) return { ...from(issue), number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "skipped", why: TOO_LONG, seenAt: o.seenAt ?? at, updatedAt: at };
		const entry: IntakeEntry = { ...from(issue), number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "taken", seenAt: o.seenAt ?? at, updatedAt: at };
		const queue = this.factories.queue(f.id);
		const place = o.instead ? queue.findIndex((i) => i.id === o.instead) : -1;
		// While it was read, another look or your click may have taken it, or its queued item became a job.
		if (o.instead ? place < 0 : this.inHand(f.id, issueId(issue))) return entry;
		const old = queue[place];
		const again = o.requeueOf ?? old?.requeueOf;
		// Another priority since moves it; otherwise it keeps its place.
		const keeps = old && rankOf({ issue }) === rankOf(old);
		const item = this.factories.addItem(f.id, { ...this.itemOf(repo, { ...issue, body: full.body, thread: full.thread }, this.accountOf(f, issue)), source: issue.tracker ?? "github", ...(again ? { requeueOf: again } : {}), ...(keeps ? { at: place } : {}) });
		if (old) this.factories.removeItem(f.id, old.id);
		// No model reads an outsider's text before you Accept it (SF5).
		if (!issue.trusted) entry.job = this.askAccept(f.id, item).id;
		return entry;
	}

	/** An issue as an item: its text, and the comments that come with it. */
	private itemOf(repo: string, issue: Issue & Partial<Pick<TrackerIssue, "tracker" | "key" | "priority">>, account?: string): Pick<QueueItem, "title" | "body"> & { issue: IssueRef } {
		// An outsider's own comments on their issue come with it, since you read it all before a model does (Accept): that's
		// where their answer to a question is.
		const thread = issue.thread.filter((c) => !c.body.includes(STATUS_MARK));
		const ours = thread.filter((c) => c.trusted || (!issue.trusted && c.author === issue.author));
		const comments = ours.length ? `\n\n## Comments\n\n${ours.map((c) => `**${c.author}** (${c.at.slice(0, 10)}):\n${c.body.trim()}`).join("\n\n")}` : "";
		const text = `${issue.body.trim()}${comments}`;
		const images = issue.tracker ? (text.match(IMAGE)?.length ?? 0) : 0;
		const body = (images ? text.replace(IMAGE, "(an image, left out)") : text).slice(0, MAX_TEXT);
		const ref: IssueRef = { ...from(issue), ...(issue.tracker && account ? { account } : {}), ...(issue.priority ? { priority: issue.priority } : {}), ...(images ? { imagesLeftOut: images } : {}), repo, number: issue.number, url: issue.url, author: issue.author, trusted: issue.trusted, labels: issue.labels, updatedAt: issue.updatedAt, commentsLeftOut: thread.length - ours.length };
		return { title: issue.title.replace(/\s+/g, " ").trim(), body: body.trim(), issue: ref };
	}

	/** An outsider's issue, or what an automation found, as a job that waits for your Accept. */
	askAccept(factoryId: string, item: QueueItem): Job {
		return this.waitForAccept(this.factories.take(factoryId, item.id));
	}

	private waitForAccept(job: Job): Job {
		const item = job.item;
		const { issue, automation } = item;
		const first = job.config.playbook.stations[0]!;
		const title = !issue ? `${automation?.name ?? "An automation"} found something` : `${issueName(issue)} from someone outside ${issue.tracker ? TRACKER_HOME[issue.tracker] : "the repository"} (${issue.author})`;
		return this.factories.saveJob({ ...job, status: "waiting_accept", gate: { id: `g-${randomUUID().slice(0, 8)}`, station: first.id, kind: "accept", title, hash: createHash("sha256").update(`accept\n${issue ? (issue.key ?? issue.number) : `${automation?.run}\n${item.title}`}\n${item.body}`).digest("hex").slice(0, 16), answers: ["accept", "decline"], at: this.iso() } });
	}

	/** A job whose issue changed on GitHub keeps its copy and says so (SF5); Re-queue takes the new text. */
	private async noticeChange(f: Factory, repo: string, issue: Found): Promise<void> {
		for (const { id } of this.factories.jobs(f.id).filter((j) => is(j.item, issueId(issue)) && !FINISHED.has(j.status))) {
			let job = this.factories.job(id);
			if (issue.updatedAt <= job.item.issue!.updatedAt || job.itemChanged === issue.updatedAt) continue;
			if (issue.tracker) {
				// Moving it, or commenting on it, counts as a change in a tracker: only another text is one here.
				if (this.compared.get(id) === issue.updatedAt) continue;
				const now = this.itemOf(repo, { ...issue, ...(await this.fullOf(f, repo, issue)) });
				this.compared.set(id, issue.updatedAt);
				job = this.factories.job(id);
				if (FINISHED.has(job.status) || (now.title === job.item.title && now.body === job.item.body)) continue;
			}
			this.factories.saveJob({ ...job, itemChanged: issue.updatedAt });
		}
	}

	/**
	 * What's in hand and isn't in the tracker's list any more (SF35): one that ended there, lost its label or
	 * can't be found. A job before Ship is told so and the runner asks you; a queued item leaves the queue. Another state
	 * isn't a reason: a job's own start moves it.
	 */
	private async ended(f: Factory, where: Tracker, open: Found[], had: Map<IssueId, IntakeEntry>): Promise<IntakeEntry[]> {
		const source = f.sources![where]!;
		const there = new Set(open.map(issueId));
		const out: IntakeEntry[] = [];
		const mine = (i: QueueItem) => i.issue?.tracker === where && !there.has(issueId(i.issue));
		const why = async (i: IssueRef): Promise<string | undefined> => {
			const name = TRACKER_NAME[where];
			const now = await this.tracker(where).issue(i.key!, i.account);
			if (!now) return `can't be found in ${name} any more`;
			if (isEnded(now.stateType)) return `was ${now.stateType === "completed" ? "completed" : now.stateType === "duplicate" ? "closed as a duplicate" : "cancelled"} in ${name}`;
			// Only a label it had when it was taken: you may have picked another in Setup since.
			const has = (labels: string[]) => labels.some((l) => l.toLowerCase() === source.label!.toLowerCase());
			if (source.label && has(i.labels) && !has(now.labels)) return `no longer has the label ${source.label} in ${name}`;
			return undefined;
		};
		for (const item of this.factories.queue(f.id).filter(mine)) {
			const said = await why(item.issue!);
			if (!said || !this.factories.queue(f.id).some((i) => i.id === item.id)) continue;
			this.factories.removeItem(f.id, item.id);
			const entry = had.get(issueId(item.issue!));
			if (entry) out.push({ ...entry, state: "skipped", why: `It ${said}`, updatedAt: this.iso() });
		}
		for (const { id } of this.factories.jobs(f.id).filter((j) => mine(j.item) && !FINISHED.has(j.status) && !j.itemKept && j.station !== j.config.playbook.stations.at(-1)?.id)) {
			const said = await why(this.factories.job(id).item.issue!);
			const job = this.factories.job(id);
			if (said && !FINISHED.has(job.status) && job.itemEnded !== said) this.factories.saveJob({ ...job, itemEnded: said });
		}
		// One that's back is no longer over.
		for (const job of this.factories.jobs(f.id)) if (job.itemEnded && !job.gate && job.item.issue && there.has(issueId(job.item.issue))) this.factories.saveJob((({ itemEnded: _i, ...rest }) => rest)(job));
		return out;
	}

	/** You or Triage declined an issue: the intake says so with why, and it isn't taken again. */
	declined(factoryId: string, id: IssueId, why: string): void {
		this.mark(factoryId, id, { state: "declined", why });
	}

	/** A question was posted on the issue (SF6): it's taken again when someone answers. */
	asked(factoryId: string, id: IssueId): void {
		this.mark(factoryId, id, { state: "asked", why: "Asked on the issue: it comes back when someone answers" });
	}

	private mark(factoryId: string, id: IssueId, to: Pick<IntakeEntry, "state" | "why">, job?: string): void {
		const intake = this.factories.store.intake(factoryId, whereOf(id));
		const entry = intake?.entries.find((e) => issueId(e) === id);
		if (!intake || !entry) return;
		const { why: _w, ...rest } = entry;
		this.save(factoryId, intake, [{ ...rest, ...to, ...(job ? { job } : {}), updatedAt: this.iso() }], {});
	}

	/**
	 * Whether an asked issue has something new: a comment after the question, or another title or text than its last job had.
	 * Nothing when the question isn't among its comments (they couldn't be read, or it was deleted): looked at again.
	 */
	private async answered(f: Factory, repo: string, issue: Found): Promise<boolean | undefined> {
		const last = this.lastJob(f.id, issueId(issue));
		const full = issue.tracker ? await this.fullOf(f, repo, issue) : undefined;
		const text = full ? full.body.replace(IMAGE, "(an image, left out)") : issue.body;
		if (last && (last.item.title !== issue.title.replace(/\s+/g, " ").trim() || !last.item.body.startsWith(text.trim().slice(0, 10_000)))) return true;
		const thread = (full ?? (await this.fullOf(f, repo, issue))).thread.filter((c) => !c.body.includes(STATUS_MARK));
		const asked = thread.findLastIndex((c) => c.body.includes(issue.tracker ? "piopio:j-" : "<!-- piopio:"));
		return asked < 0 ? undefined : asked < thread.length - 1;
	}
}
