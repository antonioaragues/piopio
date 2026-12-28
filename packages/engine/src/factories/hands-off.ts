/**
 * Hands-off (docs/spec/56 SF15, SF51): the factory approves its own brief and asks you before the merge only. Code
 * decides when it asks earlier, never the model that wrote the brief: what must hold can't be proved by a command, or it
 * says it will change what a mistake makes expensive. What it doesn't say and changes anyway shows at Ship (SF44).
 */
import { listed, part, reproductionOf, type Brief } from "./brief.js";
import { delicate } from "./look.js";
import type { LookAt } from "./model.js";

/** What Specify is told besides, so code can tell what the job is about to change. */
export const SAYS_WHAT_IT_TOUCHES = `Nobody reads this brief before the work starts: a person sees it with the finished change. So write only what the item
asks for, and when you can't tell what's wanted, ask with "## Needs clarifying" instead of guessing. Every **critical**
requirement needs a command that proves it.

Add a last part to job.md:

## Touches
The files and folders the job will change, one per line, as paths from the repository's root (\`src/receipt.ts\`,
\`db/migrations/\`). Name every one you expect, tests too.`;

/** What Triage is told instead of "a person reads the brief". */
export const TRIAGE_ASKS = `Nobody reads the brief before the work starts this time. When you doubt between accept and ask, ask.`;

/** The paths its Touches part names: the first thing in backticks on each line, or its first word. */
export function touchesOf(brief: string): string[] {
	const said = part(brief, /^touches/i);
	if (!said) return [];
	return [...new Set(listed(said).flatMap((line) => {
		const quoted = [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
		const first = line.split(/\s+/)[0]!.replace(/[,;:]+$/, "");
		return quoted.length ? quoted : /[./]/.test(first) ? [first] : [];
	}).map((p) => p.replace(/^(\.?\/)+/, "")).filter(Boolean))];
}

/** Why you're asked about this brief after all, each in a sentence; none, and the factory approves it. */
export function asksAnyway(brief: Brief, look: LookAt, o: { reproduces: boolean }): string[] {
	const why: string[] = [];
	const unproved = brief.requirements.filter((r) => r.critical && !r.command).map((r) => r.n);
	if (!brief.requirements.length) why.push("It has no requirements to check the work against.");
	if (unproved.length) why.push(unproved.length === 1 ? `Requirement ${unproved[0]} is critical, and no command proves it.` : `Requirements ${unproved.slice(0, -1).join(", ")} and ${unproved.at(-1)} are critical, and no command proves them.`);
	if (o.reproduces && !reproductionOf(brief)) why.push("No test will show the bug before the fix.");
	const touches = touchesOf(brief.text);
	if (!touches.length) why.push("It doesn't say which files it will change.");
	for (const { what, paths } of delicate(touches, look)) {
		const names = paths.length > 3 ? `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more` : paths.join(", ");
		why.push({ ci: `It will change what CI runs: ${names}.`, agents: `It will change what agents are told: ${names}.`, data: `It will change stored data: ${names}.`, key: `It will change a file that may hold a key: ${names}.`, yours: `It will change one of your paths: ${names}.` }[what]);
	}
	return why;
}
