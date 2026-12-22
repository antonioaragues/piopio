/**
 * Decisions (docs/spec/57 PP6, §4, §5.5): one shape for everything that waits for you, so Home's Waiting on you,
 * notifications and, later, the phone draw any of them without code of their own. A decision carries what's asked,
 * its exact content, the answers allowed, where it comes from, and a hash of all that: an answer is taken only for
 * the content it was given for (PP7), and the first answer counts.
 *
 * Sources register here. A factory's gates are the first (56 SF29); an approval, a question and a plan join when
 * the Mac app moves over from the older methods (`sessions.respond`, `sessions.decide`, `agents.decide`,
 * `sessions.side.answer`), which then go.
 */
import { createHash } from "node:crypto";
import type { ApprovalAsk, ContainerRef, Decision, DecisionAnswerResult, DecisionFieldEdit, DecisionProgress } from "@piopio/protocol";
import { BadEdit, CannotShow, checkedEdits, doingWords, type MadeEdit, revisedAsk } from "@piopio/runtime";
import { approvalText, plain } from "./approval-text.js";
import { EngineError } from "./models.js";
import { Revisions } from "./revisions.js";

export type { Decision };

/** Where decisions come from: a list of what waits now, and how an answer reaches it. */
export type DecisionSource = {
	/** The prefix of its decisions' ids ("factory", "conversation", "agent", "side"). */
	kind: string;
	/** What waits now. May take a moment: an agent's Inbox is read from its store, or from your cloud. */
	list(): Decision[] | Promise<Decision[]>;
	/**
	 * One decision as it is now, read from where its content lives (a draft in your mailbox, docs/spec/59 §4.3); its list
	 * gives the same from then on. Without it, the list is read again.
	 */
	read?(id: string): Promise<Decision | undefined>;
	/** The card's words for one that is a call, as its list last showed them: what a revision changes and its result says. */
	ask?(id: string): ApprovalAsk | undefined | Promise<ApprovalAsk | undefined>;
	/** Whether it tells how this one's call ended (`Decisions.ended`); an agent's in your cloud doesn't. */
	reports?(decision: Decision): boolean;
	/**
	 * Takes the answer for `decision` (already checked against its hash and answers), with what you edited for an
	 * answer that goes ahead; throws when it can't. A side offer's answer may open a conversation.
	 */
	answer(decision: Decision, answer: string, note: string | undefined, edits: AnswerEdits): Promise<void | { ref?: ContainerRef; askAlways?: boolean }>;
};

/** What you changed before going ahead: a plan's steps, an agent call's arguments. */
export type AnswerEdits = { plan?: { summary: string; steps: string[] }; args?: unknown; revised?: { edits: DecisionFieldEdit[]; ask: ApprovalAsk } };

export type Outcome = "done" | "failed" | "unknown";
/** How long a call may take before its line stops saying it's on its way (59 §4.4). */
const RESULT_WAIT = 120_000;
const UNKNOWN = "Allowed. Piopio can't tell yet whether it was done";

/** Another engine of yours whose decisions show here with these: your server's, for the conversations there (sessions/away-decisions.ts). */
export type DecisionRelay = {
	/** Whether this one is that engine's to answer. */
	holds(id: string): boolean;
	/** What waits there, as last read. */
	list(): Decision[];
	get(id: string): Promise<Decision | undefined>;
	answer(params: { decision: string; answer: string; hash: string; note?: string } & AnswerEdits): Promise<DecisionAnswerResult>;
	revise(params: { decision: string; hash: string; fields: DecisionFieldEdit[] | null }): Promise<DecisionAnswerResult>;
};
/** The relay's list in the cache, and its `refresh`. */
export const AWAY = "away";

type Changed = { count: number; added: Decision[]; gone: string[]; reminded?: { decisions: Decision[]; days: number } };

export class Decisions {
	private readonly sources = new Map<string, DecisionSource>();
	/** Each source's list as last read: `list()` answers from it at once. */
	private readonly cache = new Map<string, Decision[]>();
	/** The ids seen last time: what's new is announced once (a notification). */
	private seen = new Set<string>();
	/** Refreshes run one after another, so two can't announce the same decision. */
	private queue: Promise<void> = Promise.resolve();

	private readonly revisions: Revisions;
	/** Calls you allowed, until their result: the words for it, and it once it's known. */
	private readonly running = new Map<string, { ask: ApprovalAsk; progress?: DecisionProgress; timer?: NodeJS.Timeout }>();

	constructor(
		private readonly changed: (event: Changed) => void,
		private readonly options: { revisionsFile?: string; finished?: (event: { id: string; progress: DecisionProgress }) => void; resultWait?: number } = {},
	) {
		this.revisions = new Revisions(options.revisionsFile);
	}

	/** Your server's decisions, when conversations of this Mac live there. */
	relay?: DecisionRelay;

	add(source: DecisionSource): void {
		this.sources.set(source.kind, source);
	}

	/** Everything that waits for you as last read, oldest first. */
	list(): Decision[] {
		return [...this.cache.values()].flat().sort((a, b) => a.at.localeCompare(b.at));
	}

	/** Reads every source (or one) again; a source that fails keeps what it had. */
	private async load(kind?: string): Promise<void> {
		if (this.relay && (!kind || kind === AWAY)) this.cache.set(AWAY, this.relay.list());
		const sources = kind ? [this.sources.get(kind)].filter((x): x is DecisionSource => Boolean(x)) : [...this.sources.values()];
		await Promise.all(
			sources.map(async (source) => {
				try {
					this.cache.set(source.kind, await this.listed(source));
				} catch {
					// Unreadable now (an agent in your cloud out of reach): what it had stays.
				}
			}),
		);
	}

	private async listed(source: DecisionSource): Promise<Decision[]> {
		return Promise.all((await source.list()).map((d) => this.revised(source, d)));
	}

	/** What waits with what was changed in it over what its source says (59 WC6). */
	private async revised(source: DecisionSource, d: Decision): Promise<Decision> {
		const r = this.revisions.get(d.id);
		// Not readable now: only a no can be given, and the change waits for it to be readable again.
		if (!r || !d.content.fields) return d;
		const ask = r.base === d.hash ? await source.ask?.(d.id) : undefined;
		if (!ask) {
			// What was asked changed in the app meanwhile: the change was to something else.
			this.revisions.set(d.id, undefined);
			return d;
		}
		const t = approvalText({ title: d.title, args: undefined, ask: revisedAsk(ask, r.edits, r.by) });
		const hash = createHash("sha256").update(JSON.stringify([d.hash, r.by, t.content])).digest("hex").slice(0, 24);
		return { ...d, title: t.title, line: t.line, content: { ...t.content, revision: { by: r.by, at: r.at, ...(r.conversation ? { conversation: r.conversation } : {}) } }, hash };
	}

	/**
	 * Changes what waits, or takes it back to what was asked (`fields: null`): 59 §4.2. Nothing is answered. One after
	 * another, so yours and Piopio's (`conversation`: where it was asked to) can't undo each other.
	 */
	revise(o: { decision: string; hash: string; fields: DecisionFieldEdit[] | null }, by: "you" | "piopio" = "you", conversation?: string): Promise<DecisionAnswerResult> {
		if (this.relay?.holds(o.decision)) return this.relay.revise(o);
		const work = this.revising.then(() => this.reviseNow(o, by, conversation));
		this.revising = work.catch(() => undefined);
		return work;
	}
	private revising: Promise<unknown> = Promise.resolve();

	private async reviseNow(o: { decision: string; hash: string; fields: DecisionFieldEdit[] | null }, by: "you" | "piopio", conversation?: string): Promise<DecisionAnswerResult> {
		const source = this.sources.get(o.decision.split(":")[0]!);
		const raw = (await source?.list())?.find((d) => d.id === o.decision);
		if (!source || !raw) return { result: "already" };
		const shown = await this.revised(source, raw);
		if (shown.hash !== o.hash) return { result: "changed", decision: shown };
		if (raw.expiresAt && Date.parse(raw.expiresAt) < Date.now()) return { result: "expired" };
		let edits: MadeEdit[] = [];
		if (o.fields) {
			const kept = this.revisions.get(raw.id)?.edits ?? [];
			const merged = [...kept.filter((k) => !o.fields!.some((f) => f.id === k.id)), ...o.fields.map(({ id, value }) => ({ id, value, by }))];
			try {
				edits = checkedEdits(raw.content.fields ?? [], merged);
				const ask = await source.ask?.(raw.id);
				if (ask && edits.length) revisedAsk(ask, edits, by);
			} catch (error) {
				if (error instanceof BadEdit || error instanceof CannotShow) throw new EngineError("INVALID", error.message);
				throw error;
			}
		}
		// Piopio's change stays traceable to its conversation while any of it is kept, even after one of yours.
		const from = conversation ?? (edits.some((e) => e.by === "piopio") ? this.revisions.get(raw.id)?.conversation : undefined);
		this.revisions.set(raw.id, edits.length ? { base: raw.hash, by, at: new Date().toISOString(), ...(from ? { conversation: from } : {}), edits } : undefined);
		const decision = await this.revised(source, raw);
		await this.load(source.kind);
		this.changed({ count: this.list().length, added: [], gone: [] });
		return { result: "taken", decision };
	}

	/** A call you allowed ended (59 WC14). `reason`: why it failed, for its line. */
	ended(id: string, outcome: Outcome, reason?: string): void {
		const r = this.running.get(id);
		if (!r) return;
		const why = reason?.split("\n").find((l) => l.trim())?.trim() ?? "";
		const line = outcome === "done" ? plain(r.ask.done) : outcome === "failed" ? `${plain(r.ask.notDone)}${why ? `: ${why.length > 200 ? `${why.slice(0, 199)}…` : why}` : ""}` : UNKNOWN;
		r.progress = { state: outcome, line };
		// Its answer hasn't returned yet: it carries this.
		if (!r.timer) return;
		clearTimeout(r.timer);
		// One that only took long can still say how it ended.
		if (outcome !== "unknown") this.running.delete(id);
		this.options.finished?.({ id, progress: r.progress });
	}

	/** Everything that waits for you now, read afresh. */
	async current(): Promise<Decision[]> {
		await this.load();
		return this.list();
	}

	/** What waits at start is known, not new: nothing is announced for it again after a restart. */
	prime(): Promise<void> {
		this.queue = this.queue.then(async () => {
			await this.load();
			this.seen = new Set(this.list().map((d) => d.id));
			// Changes to what stopped waiting while the engine was off. Only after a day, which is as long as a call waits:
			// before that, it may be an agent that can't be reached right now.
			for (const id of this.revisions.ids()) if (!this.seen.has(id) && Date.parse(this.revisions.get(id)!.at) < Date.now() - 86_400_000) this.revisions.set(id, undefined);
		});
		return this.queue;
	}

	/**
	 * A source's decisions may have changed (`kind`, or any): tells the app, with the new ones and the ones answered or
	 * gone. Returns when it's done (tests wait on it; the engine doesn't).
	 */
	refresh(kind?: string): Promise<void> {
		this.queue = this.queue.then(async () => {
			await this.load(kind);
			const now = this.list();
			const ids = new Set(now.map((d) => d.id));
			const added = now.filter((d) => !this.seen.has(d.id));
			const gone = [...this.seen].filter((id) => !ids.has(id));
			this.seen = ids;
			for (const id of gone) this.revisions.set(id, undefined);
			if (added.length || gone.length) this.changed({ count: now.length, added, gone });
		});
		return this.queue;
	}

	/** Says again that these still wait, after `days` days (a factory's reminder, 56 SF22). */
	remind(decisions: Decision[], days: number): void {
		if (decisions.length) this.changed({ count: this.list().length, added: [], gone: [], reminded: { decisions, days } });
	}

	/** One decision as it waits now, read afresh from its source. */
	async get(id: string): Promise<Decision | undefined> {
		if (this.relay?.holds(id)) return this.relay.get(id);
		const source = this.sources.get(id.split(":")[0]!);
		return source ? this.fresh(source, id) : undefined;
	}

	private async fresh(source: DecisionSource, id: string): Promise<Decision | undefined> {
		const d = source.read ? await source.read(id) : (await source.list()).find((x) => x.id === id);
		return d && this.revised(source, d);
	}

	/**
	 * An answer (57 §4 `Answer`): taken only when the decision still waits, for the content it was shown with (`hash`),
	 * with one of its answers and, where the answer needs one, a note. The source is read afresh first: the first answer
	 * counts, wherever it came from.
	 */
	async answer(o: { decision: string; answer: string; hash: string; note?: string } & AnswerEdits): Promise<DecisionAnswerResult> {
		if (this.relay?.holds(o.decision)) return this.relay.answer(o);
		const kind = o.decision.split(":")[0]!;
		const source = this.sources.get(kind);
		// A no is for whatever it says by now; anything else, for exactly what you saw.
		const refusing = source ? (await this.listed(source)).find((d) => d.id === o.decision && d.hash === o.hash)?.answers.some((a) => a.id === o.answer && a.role === "deny") : false;
		const now = source ? (refusing ? (await this.listed(source)).find((d) => d.id === o.decision) : await this.fresh(source, o.decision)) : undefined;
		if (!source || !now) return { result: "already" };
		if (now.hash !== o.hash) {
			await this.load(kind);
			return { result: "changed", decision: now };
		}
		if (now.expiresAt && Date.parse(now.expiresAt) < Date.now()) return { result: "expired" };
		const answer = now.answers.find((a) => a.id === o.answer);
		if (!answer) return { result: "changed", decision: now };
		const note = o.note?.trim();
		if (answer.note === "required" && !note) throw new EngineError("INVALID", `${answer.label} needs a note.`);
		// Edits ride only on an answer that goes ahead.
		const edits: AnswerEdits = answer.role === "allow" ? { ...(o.plan ? { plan: o.plan } : {}), ...(o.args !== undefined ? { args: o.args } : {}) } : {};
		let ask = await source.ask?.(now.id);
		const revision = this.revisions.get(now.id);
		// Changed from another window while this was being read: not what the yes was for.
		if (answer.role === "allow" && revision?.at !== now.content.revision?.at) return { result: "changed", decision: (await this.fresh(source, now.id)) ?? now };
		if (answer.role === "allow" && ask && revision && now.content.revision) {
			ask = revisedAsk(ask, revision.edits, revision.by);
			edits.revised = { edits: revision.edits, ask };
			delete edits.args;
		}
		const follows = ask && answer.role === "allow" && source.reports?.(now);
		// Before it goes: its result may come before this returns.
		if (ask && follows) this.running.set(now.id, { ask });
		let opened: Awaited<ReturnType<DecisionSource["answer"]>>;
		try {
			opened = await source.answer(now, answer.id, note, edits);
		} catch (error) {
			this.running.delete(now.id);
			throw error;
		}
		this.revisions.set(now.id, undefined);
		void this.refresh(kind);
		const progress = ask && answer.role !== "other" ? this.progressOf(now.id, ask, answer.role === "allow", Boolean(follows)) : undefined;
		return { result: "taken", ...(progress ? { progress } : {}), ...(opened?.ref ? { ref: opened.ref } : {}), ...(opened?.askAlways ? { askAlways: true } : {}) };
	}
	private progressOf(id: string, ask: ApprovalAsk, allowed: boolean, follows: boolean): DecisionProgress {
		if (!allowed) return { state: "declined", line: plain(ask.notDone) };
		if (!follows) return { state: "unknown", line: UNKNOWN };
		const r = this.running.get(id);
		if (r?.progress) {
			this.running.delete(id);
			return r.progress;
		}
		if (r) {
			r.timer = setTimeout(() => this.ended(id, "unknown"), this.options.resultWait ?? RESULT_WAIT);
			r.timer.unref();
		}
		return { state: "doing", line: plain(doingWords(ask.done)) };
	}
}
