/**
 * What your automations find, as work for a factory (docs/spec/56 SF48). A run of an automation the factory takes from is
 * told so (`ASKED`), and answers with what has to change or that there's nothing to report. Each run that found something
 * becomes one item, once. It waits for your Accept, unless its automation starts at a time and you let it start by itself:
 * one that an email, a file or a URL starts reads what others send, so it always waits.
 */
import type { Automation, AutomationRun } from "../automations/model.js";
import type { FactoryIntake } from "./intake.js";
import { FINISHED, type AutomationSource, type Factory, type QueueItem } from "./model.js";
import type { Factories } from "./service.js";

/** Told at the end of a run whose result goes to a factory. */
export const ASKED = (factories: string[]) => `What you find also goes to ${factories.map((n) => `“${n}”`).join(" and ")}, a factory that turns it into a change to the code. End with an answer that stands on its own: its first line is a short title of what has to change, and under it what you found, with the names, files and errors someone needs to work on it. If there's nothing that needs a change, answer only "Nothing to report".`;

const MAX_TITLE = 160;
const ENDED = new Set<AutomationRun["status"]>(["done", "quiet", "failed", "skipped"]);

/** A run's answer as an item, or nothing when it found nothing. */
export function resultOf(answer: string): { title: string; body: string } | undefined {
	const lines = answer.trim().split(/\r?\n/);
	if (lines.some((l) => /^\W*nothing to report\W*$/i.test(l))) return undefined;
	const at = lines.findIndex((l) => /[\p{L}\p{N}]/u.test(l) && !/^\s*```/.test(l));
	if (at < 0) return undefined;
	const title = lines[at]!.replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*)/, "").replace(/\*\*|`/g, "").replace(/^title:\s*/i, "").replace(/\s+/g, " ").trim();
	const rest = lines.slice(at + 1).join("\n").trim();
	// A first line too long to be a title is the start of the text too.
	return title.length > MAX_TITLE ? { title: `${title.slice(0, MAX_TITLE - 1).trimEnd()}…`, body: answer.trim() } : { title, body: rest };
}

export type ResultsHost = {
	automation(id: string): Pick<Automation, "name" | "on"> | undefined;
	/** Its name, also once it's gone. */
	nameOf(id: string): string | undefined;
	/** Its runs, with their state as it is now. */
	runs(id: string): Promise<AutomationRun[]>;
	/** What a run answered at its end. */
	answer(run: AutomationRun): Promise<string>;
	kick(factory: string): void;
	log(line: string): void;
};

export class FactoryResults {
	private looking?: Promise<void>;

	constructor(
		private readonly factories: Factories,
		private readonly intake: Pick<FactoryIntake, "askAccept">,
		private readonly host: ResultsHost,
	) {}

	/** The factories that take what this automation finds, by name. */
	takers(automation: string): string[] {
		return this.factories.list().filter((f) => f.state !== "draft" && f.sources?.automations?.some((a) => a.id === automation)).map((f) => f.name);
	}

	/** Takes what the runs that ended have found, for every line that's on. One look at a time. */
	look(): Promise<void> {
		this.looking ??= this.lookAll().finally(() => (this.looking = undefined));
		return this.looking;
	}

	private async lookAll(): Promise<void> {
		for (const { id, sources } of this.factories.list()) {
			for (const a of sources?.automations ?? []) {
				await this.take(id, a).catch((error: unknown) => this.host.log(`Factory ${id}, automation ${a.id}: ${(error as Error).message}`));
			}
		}
	}

	private async take(id: string, source: AutomationSource): Promise<void> {
		if (!this.takes(id, source.id)) return;
		const all = await this.host.runs(source.id);
		for (const run of all.filter((r) => r.firedAt >= source.since && ENDED.has(r.status) && !source.seen?.includes(r.id)).reverse()) {
			const found = run.status === "done" || run.status === "quiet" ? resultOf(await this.host.answer(run)) : undefined;
			// It may have been stopped, or this source changed, while the answer was read.
			const now = this.takes(id, source.id);
			if (!now || now.seen?.includes(run.id)) return;
			const kept = new Set(all.map((r) => r.id));
			// Written first: were Piopio to quit in between, one is missed rather than taken twice.
			this.factories.sawRun(id, source.id, [...(now.seen ?? []).filter((r) => kept.has(r)), run.id]);
			if (!found || this.open(id, source.id, found.title)) continue;
			const from = this.host.automation(source.id);
			const outside = from !== undefined && from.on !== "time";
			const item = this.factories.addItem(id, { ...found, source: "automation", automation: { id: source.id, name: from?.name ?? this.host.nameOf(source.id) ?? "An automation", run: run.id, ...(run.conversation ? { conversation: run.conversation } : {}), ...(run.agent ? { agent: run.agent } : {}), outside } });
			if (outside || !now.auto) this.intake.askAccept(id, item);
			else this.host.kick(id);
		}
	}

	/** The source as it is now, when its line takes work. */
	private takes(id: string, automation: string): AutomationSource | undefined {
		const f: Factory | undefined = this.factories.list().find((x) => x.id === id);
		return f && f.state === "active" && !f.move && f.place === "mac" ? f.sources?.automations?.find((a) => a.id === automation) : undefined;
	}

	/** The same automation found the same thing before, and it's still to do. */
	private open(id: string, automation: string, title: string): boolean {
		const is = (i: QueueItem) => i.automation?.id === automation && i.title === title;
		return this.factories.queue(id).some(is) || this.factories.jobs(id).some((j) => !FINISHED.has(j.status) && is(j.item));
	}
}
