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
 * Reading is code through the GitHub client, never a model's tool call.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Issue, LabeledIssue } from "../github.js";
import { EngineError } from "../models.js";
import { FINISHED, type Factory, type Intake, type IntakeEntry, type IssueRef, type Job, type Match, type Missing, type Preview } from "./model.js";
import type { Factories } from "./service.js";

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
			if (f.sources?.github && f.state === "active") await this.scan(f.id).catch((error: unknown) => this.host.log(`Factory ${f.id}: reading GitHub issues: ${(error as Error).message}`));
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
	 * issues GitHub couldn't give in full after that; they stay in the backlog, to pick later.
	 */
	async activate(factoryId: string, selected: number[] = []): Promise<{ factory: Factory; left: { number: number; why: string }[] }> {
		if (this.activating.has(factoryId)) throw new EngineError("INVALID", "It's being activated already.");
		this.activating.add(factoryId);
		try {
			const f = this.factories.get(factoryId);
			if (f.state !== "draft") throw new EngineError("INVALID", `${f.name} is on already.`);
			const missing = await this.missing(factoryId);
			if (missing.length) throw new EngineError("INVALID", missing.map((m) => m.text).join(" "));
			const label = f.sources?.github?.label;
			const wanted = [...new Set(selected)];
			if (!label) {
				if (wanted.length) throw new EngineError("INVALID", "This factory doesn't take GitHub issues.");
				return { factory: this.factories.activate(factoryId), left: [] };
			}
			const { repo, issues, prs } = await this.look(f, label);
			const matches = new Map(this.matches(f, label, issues, prs).map((m) => [m.number, m]));
			for (const n of wanted) {
				const m = matches.get(n);
				if (!m) throw new EngineError("INVALID", `#${n} isn't open with the label ${label} any more. Look at the matches again.`);
				if (m.status === "skipped") throw new EngineError("INVALID", `#${n} would be skipped now: ${m.why}. Look at the matches again.`);
			}
			// The draft may have been edited while GitHub answered: what you saw isn't what would be turned on.
			const asSeen = ({ baseCheck: _b, updatedAt: _u, ...rest }: Factory) => JSON.stringify(rest);
			if (asSeen(this.factories.get(factoryId)) !== asSeen(f)) throw new EngineError("INVALID", "The draft changed while it was being activated. Look at it again.");
			const at = this.iso();
			const factory = this.factories.activate(factoryId, issues.map((i) => backlogEntry(i, at)));
			const left: { number: number; why: string }[] = [];
			for (const n of wanted) {
				const issue = issues.find((i) => i.number === n)!;
				try {
					this.save(factoryId, this.intake(factoryId)!, [await this.take(factory, repo, issue)], {});
				} catch (error) {
					left.push({ number: n, why: (error as Error).message });
				}
			}
			if (wanted.length > left.length) this.host.kick(factoryId);
			return { factory: this.factories.get(factoryId), left };
		} finally {
			this.activating.delete(factoryId);
		}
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

	/** You pick an issue from the backlog, or one that was skipped: it's taken now, as a new one would be. */
	async pick(factoryId: string, number: number): Promise<IntakeEntry> {
		const f = this.factories.get(factoryId);
		const intake = this.intake(factoryId);
		const entry = intake?.entries.find((e) => e.number === number);
		if (!intake || !entry) throw new Error(`#${number} isn't in the intake.`);
		if (entry.state === "taken") throw new Error(`#${number} is taken already.`);
		const repo = await this.repo(f);
		const issue = (await this.host.issuesLabeled(repo, intake.label)).find((i) => i.number === number);
		if (!issue) throw new Error(`#${number} isn't open with the label ${intake.label} any more.`);
		const taken = await this.take(f, repo, issue);
		this.save(factoryId, intake, [taken], { keepPrimed: true });
		this.host.kick(factoryId);
		return taken;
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
				if (answered !== undefined) changed.push(answered ? await this.take(f, repo, issue, entry.seenAt) : { ...entry, updatedAt: issue.updatedAt });
				continue;
			}
			if (entry?.state === "taken") {
				this.noticeChange(factoryId, issue);
				// Still in the queue, not a job yet: it takes the new title and text.
				const stale = this.factories.queue(factoryId).find((i) => i.issue?.number === issue.number && issue.updatedAt > i.issue.updatedAt);
				if (stale) {
					this.factories.removeItem(factoryId, stale.id);
					changed.push(await this.take(f, repo, issue, entry.seenAt));
				}
				continue;
			}
			if (entry && entry.state !== "skipped") continue;
			const why = this.filter(factoryId, issue, prs);
			if (why) {
				if (entry?.why !== why) changed.push({ number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "skipped", why, seenAt: entry?.seenAt ?? at, updatedAt: at });
				continue;
			}
			changed.push(await this.take(f, repo, issue, entry?.seenAt));
		}
		this.save(factoryId, intake, changed, { lookedAt: at });
		if (changed.some((e) => e.state === "taken")) this.host.kick(factoryId);
	}

	private save(factoryId: string, intake: Intake, changed: IntakeEntry[], o: { lookedAt?: string; keepPrimed?: boolean }): void {
		const now = this.factories.store.intake(factoryId) ?? intake;
		const entries = new Map(now.entries.map((e) => [e.number, e]));
		for (const e of changed) entries.set(e.number, e);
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
	 * queue; from outside, it becomes a job that waits for your Accept.
	 */
	private async take(f: Factory, repo: string, issue: LabeledIssue, seenAt?: string): Promise<IntakeEntry> {
		const full = await this.host.issue(repo, issue.number);
		// An outsider's own comments on their issue come with it, since you read it all before a model does (Accept): that's
		// where their answer to a question is.
		const ours = full.thread.filter((c) => c.trusted || (!issue.trusted && c.author === issue.author));
		const comments = ours.length ? `\n\n## Comments\n\n${ours.map((c) => `**${c.author}** (${c.at.slice(0, 10)}):\n${c.body.trim()}`).join("\n\n")}` : "";
		const body = `${full.body.trim()}${comments}`.slice(0, MAX_TEXT);
		const ref: IssueRef = { repo, number: issue.number, url: issue.url, author: issue.author, trusted: issue.trusted, labels: issue.labels, updatedAt: issue.updatedAt, commentsLeftOut: full.thread.length - ours.length };
		const item = this.factories.addItem(f.id, { title: issue.title, body, source: "github", issue: ref });
		const at = this.iso();
		let job: Job | undefined;
		if (!issue.trusted) {
			// No model reads an outsider's text before you Accept it (SF5).
			job = this.factories.take(f.id, item.id);
			const first = job.config.playbook.stations[0]!;
			const title = `#${issue.number} from someone outside the repository (${issue.author})`;
			job = this.factories.saveJob({ ...job, status: "waiting_accept", gate: { id: `g-${randomUUID().slice(0, 8)}`, station: first.id, kind: "accept", title, hash: createHash("sha256").update(`accept\n${issue.number}\n${body}`).digest("hex").slice(0, 16), answers: ["accept", "decline"], at } });
		}
		return { number: issue.number, title: issue.title, url: issue.url, author: issue.author, trusted: issue.trusted, state: "taken", ...(job ? { job: job.id } : {}), seenAt: seenAt ?? at, updatedAt: at };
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

	private mark(factoryId: string, number: number, to: Pick<IntakeEntry, "state" | "why">): void {
		const intake = this.factories.store.intake(factoryId);
		const entry = intake?.entries.find((e) => e.number === number);
		if (!intake || !entry) return;
		this.save(factoryId, intake, [{ ...entry, ...to, updatedAt: this.iso() }], {});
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
