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
import type { ContainerRef, Decision, DecisionAnswerResult } from "@piopio/protocol";
import { EngineError } from "./models.js";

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
	/**
	 * Takes the answer for `decision` (already checked against its hash and answers), with what you edited for an
	 * answer that goes ahead; throws when it can't. A side offer's answer may open a conversation.
	 */
	answer(decision: Decision, answer: string, note: string | undefined, edits: AnswerEdits): Promise<void | { ref?: ContainerRef; askAlways?: boolean }>;
};

/** What you changed before going ahead: a plan's steps, an agent call's arguments. */
export type AnswerEdits = { plan?: { summary: string; steps: string[] }; args?: unknown };

type Changed = { count: number; added: Decision[]; gone: string[]; reminded?: { decisions: Decision[]; days: number } };

export class Decisions {
	private readonly sources = new Map<string, DecisionSource>();
	/** Each source's list as last read: `list()` answers from it at once. */
	private readonly cache = new Map<string, Decision[]>();
	/** The ids seen last time: what's new is announced once (a notification). */
	private seen = new Set<string>();
	/** Refreshes run one after another, so two can't announce the same decision. */
	private queue: Promise<void> = Promise.resolve();

	constructor(private readonly changed: (event: Changed) => void) {}

	add(source: DecisionSource): void {
		this.sources.set(source.kind, source);
	}

	/** Everything that waits for you as last read, oldest first. */
	list(): Decision[] {
		return [...this.cache.values()].flat().sort((a, b) => a.at.localeCompare(b.at));
	}

	/** Reads every source (or one) again; a source that fails keeps what it had. */
	private async load(kind?: string): Promise<void> {
		const sources = kind ? [this.sources.get(kind)].filter((x): x is DecisionSource => Boolean(x)) : [...this.sources.values()];
		await Promise.all(
			sources.map(async (source) => {
				try {
					this.cache.set(source.kind, await source.list());
				} catch {
					// Unreadable now (an agent in your cloud out of reach): what it had stays.
				}
			}),
		);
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
		const source = this.sources.get(id.split(":")[0]!);
		return source ? this.fresh(source, id) : undefined;
	}

	private async fresh(source: DecisionSource, id: string): Promise<Decision | undefined> {
		return source.read ? source.read(id) : (await source.list()).find((d) => d.id === id);
	}

	/**
	 * An answer (57 §4 `Answer`): taken only when the decision still waits, for the content it was shown with (`hash`),
	 * with one of its answers and, where the answer needs one, a note. The source is read afresh first: the first answer
	 * counts, wherever it came from.
	 */
	async answer(o: { decision: string; answer: string; hash: string; note?: string } & AnswerEdits): Promise<DecisionAnswerResult> {
		const kind = o.decision.split(":")[0]!;
		const source = this.sources.get(kind);
		// A no is for whatever it says by now; anything else, for exactly what you saw.
		const refusing = source ? (await source.list()).find((d) => d.id === o.decision && d.hash === o.hash)?.answers.some((a) => a.id === o.answer && a.role === "deny") : false;
		const now = source ? (refusing ? (await source.list()).find((d) => d.id === o.decision) : await this.fresh(source, o.decision)) : undefined;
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
		const opened = await source.answer(now, answer.id, note, edits);
		void this.refresh(kind);
		return { result: "taken", ...(opened?.ref ? { ref: opened.ref } : {}), ...(opened?.askAlways ? { askAlways: true } : {}) };
	}
}
