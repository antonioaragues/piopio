/**
 * Lights out (docs/spec/56 SF15, SF56): the factory merges its own pull requests. Code decides, for each job, from what
 * Piopio ran and what GitHub says, never a model; anything that isn't plainly fine is a reason to ask you, as Hands-off
 * does. It's yours to turn on once the line has merged enough without a revert, and a revert turns it off.
 */
import { listed, part, type Brief } from "./brief.js";
import type { Evidence, Job, LookReason } from "./model.js";

/** How many merges in a row, with none reverted, before you can turn it on. */
export const MERGES_FIRST = 10;

/** What GitHub asks for before a merge: the checks its base branch requires, and whether a person has to review it first. */
export type BeforeMerge = { required: string[]; review?: true };

/** Its last merges with none reverted, newest first, up to the ones it needs. `since`: when a revert turned it off, those before don't count. */
export function mergesInARow(jobs: readonly Job[], since?: string): number {
	const merged = jobs.filter((j) => j.status === "shipped" && !j.trial && !j.initiative && j.pr && j.endedAt && (!since || j.endedAt > since)).sort((a, b) => b.endedAt!.localeCompare(a.endedAt!));
	const undone = merged.findIndex((j) => j.reverted);
	return Math.min(MERGES_FIRST, undone < 0 ? merged.length : undone);
}

/** What Review is told besides: what it finds and doesn't send back for would reach nobody. */
export const SAYS_WHAT_TO_SEE = `Nobody reads this change before it's merged, unless you say there's something to see. Before the verdict, write a
"## For the person" part: one line for each thing they should know before the merge, blocking or not, or only "None".`;

/** What its "For the person" part says; nothing when it has none, which isn't the same as an empty one. */
export function forThePerson(answer: string): string[] | undefined {
	const said = part(answer, /^for the person/i);
	if (said === undefined) return undefined;
	const lines = listed(said.replace(/^\W*verdict:.*$/gim, ""));
	if (!lines.length) return undefined;
	return lines.length === 1 && /^\W*none\W*$/i.test(lines[0]!) ? [] : lines;
}

const some = (all: readonly string[]) => (all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.join(", "));

const LOOKS: Record<LookReason["what"], (r: LookReason, lines: number) => string> = {
	ci: (r) => `It changes what CI runs: ${some(r.paths)}.`,
	agents: (r) => `It changes what agents are told: ${some(r.paths)}.`,
	data: (r) => `It changes stored data: ${some(r.paths)}.`,
	key: (r) => `It changes a file that may hold a key: ${some(r.paths)}.`,
	dependency: (r) => `It adds a dependency: ${some(r.names ?? r.paths)}.`,
	yours: (r) => `It changes one of your paths: ${some(r.paths)}.`,
	size: (_, lines) => `It's a lot to read at once: ${lines} lines.`,
};

const nameOf = (e: Evidence) => (e.scenario ? `Scenario ${e.requirement} · ${e.scenario.name}` : `Requirement ${e.requirement}`);

/** Why you're asked before this merge after all, each in a sentence; none, and the factory merges it. */
export function asksBeforeMerge(job: Job, o: { brief: Brief; head: string; github: BeforeMerge; trusted: boolean; budgetSpent: boolean; mainFails: boolean }): string[] {
	const why: string[] = [];
	const { stations } = job.config.playbook;
	if (!o.trusted) why.push("You don't trust the project any more.");
	if (o.mainFails) why.push(`${job.base?.branch ?? "The base branch"} is failing on GitHub.`);

	// What Piopio ran, on this very commit.
	const of = (n: string) => job.evidence.find((e) => e.requirement === n);
	const critical = o.brief.requirements.filter((r) => r.critical);
	if (!o.brief.requirements.length) why.push("It has no requirements to check the work against.");
	else if (!critical.length) why.push("Nothing in its brief is critical, so nothing had to be proved.");
	for (const r of critical) if (of(String(r.n))?.result !== "passed") why.push(`Requirement ${r.n} is critical, and it isn't proved.`);
	for (const e of job.evidence) {
		if (e.requirement === "project") {
			if (e.result !== "passed") why.push("The project's check didn't pass.");
		} else if (e.requirement === "reproduction") {
			if (e.result !== "passed") why.push("No test showed the bug before the fix.");
		} else if (e.scenario ? e.result !== "passed" : e.result === "failed") why.push(`${nameOf(e)} ${e.result === "failed" ? "failed" : "isn't proved"}.`);
	}
	if (stations.some((s) => s.reproduces) && !of("reproduction")) why.push("No test showed the bug before the fix.");
	if (job.evidence.some((e) => e.requirement !== "reproduction" && e.commit !== o.head)) why.push("What was proved isn't on the commit that would be merged.");
	if (job.testsChanged.length) why.push(`It changed tests that were there already: ${some(job.testsChanged)}.`);

	// What GitHub says of it.
	const checks = job.ci?.head === o.head ? job.ci.checks : [];
	if (!o.github.required.length) why.push(`GitHub requires no check on ${job.base?.branch ?? "the base branch"} any more.`);
	for (const name of o.github.required) if (!checks.some((c) => c.name === name && c.conclusion === "success")) why.push(`${name}, which GitHub requires, didn't pass.`);
	if (o.github.required.length && job.ci?.summary !== "passing") why.push("CI didn't pass.");
	if (o.github.review) why.push("GitHub wants someone to review it first.");

	// What Review said, and your rules.
	const reviews = stations.filter((s) => s.kind === "review");
	if (!reviews.length) why.push("Its line has no Review.");
	for (const s of reviews) {
		const said = job.remarks?.[s.id];
		if (!said) why.push(`${s.name} didn't say whether there's something for you to see.`);
		else for (const line of said) why.push(`${s.name}: ${line}`);
	}
	for (const r of job.rules ?? []) if (r.result !== "holds") why.push(`${r.file ? "A rule of REVIEW.md" : "Your rule"} “${r.text}” ${r.result === "broken" ? "is broken" : "wasn't checked"}.`);

	// What it touches, and who has spoken.
	if (!job.look) why.push("What it changes wasn't looked at.");
	else for (const r of job.look.reasons) why.push(LOOKS[r.what](r, job.look.lines));
	const issue = job.item.issue;
	if ((issue && !issue.trusted) || job.item.automation?.outside) why.push(`Someone outside ${issue?.tracker ? "your workspace" : issue ? "the repository" : "Piopio"} wrote what it was asked.`);
	if (job.itemChanged || job.itemEnded) why.push("Its issue changed since the job started.");
	if (job.corrections?.some((c) => c.what === "send_back")) why.push("You sent it back, so you see it first.");
	const people = [...new Set((job.prComments ?? []).map((c) => c.author))];
	if (people.length) why.push(`${some(people)} commented on its pull request.`);
	if (o.budgetSpent) why.push("The day's budget is spent.");
	return [...new Set(why)];
}
