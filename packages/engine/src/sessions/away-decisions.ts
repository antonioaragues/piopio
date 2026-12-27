/**
 * What the conversations and factories on your server wait on you for (docs/spec/33 PS3, 56 SF42, 57 PP6). The server's engine asks and keeps
 * its decisions, with the same ids they'd have here; this Mac shows them with its own (Home, the conversation's card,
 * the phone) and hands each answer to the server, which checks it as it would one given there.
 *
 * The list is the server's as last read: again whenever the server says it changed and after each reconnection, so
 * reading it here never waits for the network. Getting or answering one does ask the server.
 */
import type { Decision, DecisionAnswerResult, DecisionProgress } from "@piopio/protocol";
import type { DecisionRelay } from "../decisions.js";

export type AwayHost = {
	/** Whether a conversation lives on the server now. */
	isThere(id: string): boolean;
	/** Whether a job is of a factory on the server (docs/spec/56 SF42). */
	isJobThere(job: string): boolean;
	/** Still waiting after `days` days: say it again here. */
	reminded(decisions: Decision[], days: number): void;
	call<T>(method: string, params: unknown): Promise<T>;
	/** The list changed. */
	changed(): void;
	/** A call you allowed there ended. */
	finished(event: { id: string; progress: DecisionProgress }): void;
	log(line: string): void;
};

/** As this Mac shows it: the hash stays the server's, since the answer goes back to it. */
const there = (d: Decision): Decision => ({ ...d, source: { ...d.source, place: "cloud" } });
const answered = (r: DecisionAnswerResult): DecisionAnswerResult => (r.decision ? { ...r, decision: there(r.decision) } : r);

export class AwayDecisions implements DecisionRelay {
	private last: Decision[] = [];
	/** Reads run one after another, so an older list never lands on a newer one. */
	private reading: Promise<void> = Promise.resolve();

	constructor(private readonly host: AwayHost) {}

	/** A conversation's own, and the gates of the factories there: an agent up there says what it asks through its Inbox (agent-decisions.ts). */
	holds(id: string): boolean {
		const [kind, ref] = id.split(":");
		if (ref === undefined) return false;
		return kind === "factory" ? this.host.isJobThere(ref) : kind === "conversation" && this.host.isThere(ref);
	}

	list(): Decision[] {
		return this.last.filter((d) => this.holds(d.id));
	}

	/** The server's list, read now. Out of reach, what it had stays. */
	read(): Promise<void> {
		this.reading = this.reading.then(async () => {
			try {
				const { decisions } = await this.host.call<{ decisions: Decision[] }>("decisions.list", {});
				this.last = decisions.filter((d) => this.holds(d.id)).map(there);
			} catch (error) {
				this.host.log(`Server chats: couldn't read what waits for you there (${(error as Error).message})`);
				return;
			}
			this.host.changed();
		});
		return this.reading;
	}

	/** A notification of the server's. */
	heard(method: string, params: unknown): void {
		if (method === "decisions.changed") {
			void this.read();
			const { reminded } = params as { reminded?: { decisions: Decision[]; days: number } };
			const mine = reminded?.decisions.filter((d) => this.holds(d.id)).map(there) ?? [];
			if (mine.length) this.host.reminded(mine, reminded!.days);
		}
		if (method !== "decisions.finished") return;
		const event = params as { id: string; progress: DecisionProgress };
		if (this.holds(event.id)) this.host.finished(event);
	}

	async get(id: string): Promise<Decision | undefined> {
		const { decision } = await this.host.call<{ decision?: Decision }>("decisions.get", { id });
		return decision && there(decision);
	}

	async answer(params: { decision: string }): Promise<DecisionAnswerResult> {
		const result = answered(await this.host.call<DecisionAnswerResult>("decisions.answer", params));
		// Gone from here at once: the server's own word may take a moment.
		if (result.result === "taken" || result.result === "already") this.last = this.last.filter((d) => d.id !== params.decision);
		this.host.changed();
		return result;
	}

	async revise(params: { decision: string }): Promise<DecisionAnswerResult> {
		const result = answered(await this.host.call<DecisionAnswerResult>("decisions.revise", params));
		await this.read();
		return result;
	}
}
