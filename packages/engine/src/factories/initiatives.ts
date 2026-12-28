/**
 * Initiatives (docs/spec/56 SF26, SF50): an item too big for one job. Its Specify writes a plan instead of a brief: what
 * the whole must do, and the jobs that get there with what each waits for. The item's own job is the initiative: you
 * approve the plan at its gate, its parts are ordinary jobs (`item.part`), and once they're merged it checks the whole on
 * the base branch as GitHub has it. It ends only when that passes.
 *
 * A plan is a job.md with one part more:
 *
 *   ## Jobs
 *   1. Users and sessions in the database
 *      The tables and their migration.
 *   2. The sign-up API (after 1)
 *   3. Join the screens to it (after 1, 2) (tests 1, 2)
 *
 * `after`: the parts that have to be merged before it starts. `tests`: the requirements of the whole whose checks it writes.
 */
import { parseBrief, part as section, type Brief } from "./brief.js";
import { FINISHED, issueName, type InitiativePart, type Job } from "./model.js";

export const MOST_PARTS = 8;

/** What Specify is told about items too big for one job, whatever line it's in. */
export const PLAN = `If this is one thing, but too big for one job a person can review in one sitting, don't write a brief for all of it.
Write job.md as a plan: "## What changes", "## Done when" and "## Won't do" are about the whole, and a "## Jobs" part
splits it into 2 to ${MOST_PARTS} jobs. Each is a pull request of its own that leaves the project working. For example:

## Jobs
1. Users and sessions in the database
   The tables, their migration and the functions that read them.
2. The sign-up API (after 1)
3. Join the screens to the API (after 1, 2) (tests 1, 2)

"after" names the jobs that must be merged before it starts: name only the ones it really needs, since the others are
done at the same time. "tests" names the requirements of "Done when" whose checks that job writes. Those requirements
are checked on the integrated project once every job is merged, so they say what a person can do then. Every **critical**
one needs a command, and a job that writes it unless it's there today.

A "## Split" part is only for things that have nothing to do with each other. When it fits in one job, write the brief.`;

/** What Specify is told about a part: it's small enough already. */
export const IS_A_PART = `This item is one job of a bigger plan the person approved, given above. Write the brief for this job only, on the code as it is
now, with the jobs before it merged. Don't split it or plan more jobs. Where it writes the checks of the whole, make each
one a requirement, with the same command.`;

export type Plan = Brief & { parts: InitiativePart[] };

const numbers = (text: string) => [...new Set((text.match(/\d+/g) ?? []).map(Number))];

/** A plan's text as its parts, or nothing when it's a brief. */
export function parsePlan(text: string): Plan | undefined {
	const jobs = section(text, /^jobs/i);
	if (jobs === undefined) return undefined;
	const parts: InitiativePart[] = [];
	for (const line of jobs.split(/\r?\n/)) {
		const m = /^\s{0,2}(\d+)[.)]\s+(.*)$/.exec(line);
		if (!m) {
			const last = parts.at(-1);
			if (last && line.trim()) last.text = [last.text, line.trim()].filter(Boolean).join("\n");
			continue;
		}
		let after: number[] = [];
		let tests: number[] = [];
		const title = m[2]!
			.replace(/\(\s*after\b([^)]*\d[^)]*)\)/gi, (_, list: string) => ((after = [...after, ...numbers(list)]), ""))
			.replace(/\(\s*tests?\b([\s\d,and&]*\d\s*)\)/gi, (_, list: string) => ((tests = [...tests, ...numbers(list)]), ""))
			.replace(/\*\*/g, "")
			.replace(/\s+/g, " ")
			.trim();
		parts.push({ n: Number(m[1]), title, after, ...(tests.length ? { tests } : {}) });
	}
	return { ...parseBrief(text), parts };
}

/** What's wrong with a plan, in words you or Specify can act on. An empty list: it can be approved. */
export function planIssues({ parts, requirements }: Plan): string[] {
	const out: string[] = [];
	if (parts.length < 2 || parts.length > MOST_PARTS) out.push(`A plan has 2 to ${MOST_PARTS} jobs, and this one has ${parts.length}.`);
	if (parts.some((p, i) => p.n !== i + 1)) out.push("Number the jobs 1, 2, 3 and so on.");
	for (const p of parts) {
		if (!p.title) out.push(`Job ${p.n} needs a title.`);
		else if (p.title.length > 300) out.push(`Job ${p.n}'s title is too long: put the details in the lines under it.`);
		const gone = p.after.filter((n) => !parts.some((o) => o.n === n));
		if (gone.length) out.push(`Job ${p.n} waits for job ${gone.join(" and ")}, which isn't in the plan.`);
		const none = (p.tests ?? []).filter((n) => !requirements.some((r) => r.n === n));
		if (none.length) out.push(`Job ${p.n} tests requirement ${none.join(" and ")}, which isn't in Done when.`);
	}
	// Whatever is left once the jobs that can start are taken out, again and again, waits for itself.
	let left = parts;
	for (let before = -1; before !== left.length; ) {
		before = left.length;
		left = left.filter((p) => p.after.some((n) => left.some((o) => o.n === n)));
	}
	if (left.length) out.push(`${left.length === 1 ? `Job ${left[0]!.n} waits for itself` : `Jobs ${left.map((p) => p.n).join(", ")} wait for each other`}, so none could start.`);
	const critical = requirements.filter((r) => r.critical);
	if (!critical.length) out.push("Done when needs a requirement marked critical: it's what says the whole works.");
	for (const r of critical) {
		if (!r.command) out.push(`Requirement ${r.n} is critical and has no command that checks it.`);
		else if (!r.keepsWorking && !parts.some((p) => p.tests?.includes(r.n))) out.push(`No job writes the check of requirement ${r.n}: add “(tests ${r.n})” to the one that does.`);
	}
	return out;
}

/** Where a part is. `ended`: its job finished without merging, and nothing will do it again unless you say so. */
export type PartState = "waiting" | "ready" | "queued" | "under_way" | "merged" | "ended" | "dropped";

export type PartsOf = { job(id: string): Job | undefined; requeued(job: string): boolean };

export function partState(parts: readonly InitiativePart[], p: InitiativePart, of: PartsOf): PartState {
	if (p.dropped) return "dropped";
	const job = p.job ? of.job(p.job) : undefined;
	if (job) {
		if (job.status === "shipped") return "merged";
		if (!FINISHED.has(job.status)) return "under_way";
		return of.requeued(job.id) ? "queued" : "ended";
	}
	const over = (n: number) => {
		const o = parts.find((x) => x.n === n);
		return !o || ["merged", "dropped"].includes(partState(parts, o, of));
	};
	return p.after.every(over) ? "ready" : "waiting";
}

/** A part as its stations read it: its own words, and the plan it belongs to. */
export function partText(parent: Job, p: InitiativePart, plan: string, of: PartsOf): string {
	const parts = parent.initiative!.parts;
	const said: Record<PartState, string> = { waiting: "not started", ready: "not started", queued: "not started", under_way: "being done now", merged: "merged", ended: "not done", dropped: "left out" };
	const others = parts.filter((o) => o.n !== p.n).map((o) => `- ${o.n}. ${o.title}: ${said[partState(parts, o, of)]}`);
	const { requirements } = parseBrief(plan);
	const tests = requirements.filter((r) => p.tests?.includes(r.n));
	return [
		p.text ?? "",
		`This is job ${p.n} of ${parts.length} of “${parent.item.title}”, a plan the person approved. The others are jobs of their own: don't do their work.\n${others.join("\n")}`,
		...(tests.length ? [`This job also writes the checks of the whole. Each has to run with exactly this command:\n${tests.map((r) => `- ${r.text}`).join("\n")}`] : []),
		`What the whole must do, checked once every job is merged:\n${requirements.map((r) => `${r.n}. ${r.text}`).join("\n")}`,
	]
		.filter(Boolean)
		.join("\n\n");
}

/** The first lines of a part's pull request. An issue is named, never closed: it's done when the whole works. */
export function partOfWhat(parent: Job | undefined, n: number): string {
	if (!parent?.initiative) return "";
	const { issue } = parent.item;
	return `Part ${n} of ${parent.initiative.parts.length} of “${parent.item.title}”${issue ? ` (${issueName(issue)}${issue.tracker ? `, ${issue.url}` : ""})` : ""}.\n\n`;
}
