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
import type { Decision, DecisionAnswerResult } from "@piopio/protocol";
import { EngineError } from "./models.js";

export type { Decision };

/** Where decisions come from: a list of what waits now, and how an answer reaches it. */
export type DecisionSource = {
	/** The prefix of its decisions' ids ("factory"). */
	kind: string;
	list(): Decision[];
	/** Takes the answer for `decision` (already checked against its hash and answers); throws when it can't. */
	answer(decision: Decision, answer: string, note: string | undefined): Promise<void>;
};

export class Decisions {
	private readonly sources = new Map<string, DecisionSource>();
	/** The ids seen last time: what's new is announced once (a notification). */
	private seen = new Set<string>();

	constructor(private readonly changed: (event: { count: number; added: Decision[]; gone: string[]; reminded?: { decisions: Decision[]; days: number } }) => void) {}

	/** Says again that these still wait, after `days` days (a factory's reminder, 56 SF22). */
	remind(decisions: Decision[], days: number): void {
		if (decisions.length) this.changed({ count: this.list().length, added: [], gone: [], reminded: { decisions, days } });
	}

	add(source: DecisionSource): void {
		this.sources.set(source.kind, source);
	}

	/** Everything that waits for you, oldest first. */
	list(): Decision[] {
		return [...this.sources.values()].flatMap((s) => s.list()).sort((a, b) => a.at.localeCompare(b.at));
	}

	/** What waits at start is known, not new: nothing is announced for it again after a restart. */
	prime(): void {
		this.seen = new Set(this.list().map((d) => d.id));
	}

	/** A source's decisions may have changed: tells the app, with the new ones and the ones answered or gone. */
	refresh(): void {
		const now = this.list();
		const ids = new Set(now.map((d) => d.id));
		const added = now.filter((d) => !this.seen.has(d.id));
		const gone = [...this.seen].filter((id) => !ids.has(id));
		this.seen = ids;
		if (added.length || gone.length) this.changed({ count: now.length, added, gone });
	}

	/**
	 * An answer (57 §4 `Answer`): taken only when the decision still waits, for the content it was shown with (`hash`),
	 * with one of its answers and, where the answer needs one, a note.
	 */
	async answer(o: { decision: string; answer: string; hash: string; note?: string }): Promise<DecisionAnswerResult> {
		const source = this.sources.get(o.decision.split(":")[0]!);
		const now = source?.list().find((d) => d.id === o.decision);
		if (!source || !now) return { result: "already" };
		if (now.hash !== o.hash) return { result: "changed", decision: now };
		if (now.expiresAt && Date.parse(now.expiresAt) < Date.now()) return { result: "expired" };
		const answer = now.answers.find((a) => a.id === o.answer);
		if (!answer) return { result: "changed", decision: now };
		const note = o.note?.trim();
		if (answer.note === "required" && !note) throw new EngineError("INVALID", `${answer.label} needs a note.`);
		await source.answer(now, answer.id, note);
		this.refresh();
		return { result: "taken" };
	}
}
