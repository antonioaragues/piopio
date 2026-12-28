/**
 * Three jobs in a row that fail at the same step with the same error stop their line (docs/spec/56 SF16): what they
 * share is the project or the setup, not their work, so a fourth would end the same way. This file reads the error out
 * of a command's output and says when three match.
 */
import { stripVTControlCharacters } from "node:util";
import type { Failures, Job } from "./model.js";

/** How many in a row stop the line. */
export const IN_A_ROW = 3;

/** CI's failures count apart from Ship's own. */
export const CI_STATION = "ci";

const SAYS_WHY = /\b(error|cannot|can't|couldn't|unable|not found|no such|denied|fatal|panic|exception|refused|undefined|unresolved|missing)\b|Error\b/i;
/** Lines that say only that something failed: any two failures share them. */
const SAYS_NOTHING = /elifecycle|command failed|exit(ed)? (code|status|with)|exit code|tests? failed|failed tests?|\b0 errors?\b|recursive_run_first_fail|^npm (err!|error)( code)?\s*\w*$/i;

/** The line of `output` that says why it failed; the last one that says anything when none does. */
export function errorIn(output: string): { text: string; clear: boolean } {
	const lines = stripVTControlCharacters(output).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
	const why = lines.find((l) => !l.startsWith("$ ") && SAYS_WHY.test(l) && !SAYS_NOTHING.test(l));
	return { text: short((why ?? lines.at(-1) ?? "").replace(/^error:\s+/i, "")), clear: Boolean(why) };
}

const short = (s: string) => (s.length > 200 ? `${s.slice(0, 199)}…` : s);

/** What makes two errors the same: their words, without the folders, commits, times and numbers that change from job to job. */
const keyOf = (error: string) =>
	error
		.toLowerCase()
		.replace(/(?:\/[\w.@+-]+){2,}\/?/g, (path) => path.split("/").filter(Boolean).at(-1) ?? "")
		.replace(/\b[0-9a-f]{7,40}\b/g, "#")
		.replace(/\d+(\.\d+)?/g, "#")
		.trim();

type Failed = NonNullable<Job["failure"]>;

/** What a job shows of a step: that it failed there for good, or got past it, and when. Nothing while it's still trying. */
function outcome(job: Job, station: string): { at: string; failed?: Failed } | undefined {
	const failed = job.failure?.station === station ? job.failure : undefined;
	const passed = station === CI_STATION ? (job.ci?.summary === "passing" ? job.ci.at : undefined) : job.steps.findLast((s) => s.station === station && s.status === "done" && s.endedAt)?.endedAt;
	if (failed && !(passed && passed > failed.at)) return { at: failed.at, failed };
	return passed ? { at: passed } : undefined;
}

/** The three jobs that stop the line, when the last three that ended `station` failed there with one error; nothing otherwise. */
export function threeInARow(jobs: readonly Job[], station: string, since?: string): Failures | undefined {
	const last = jobs
		.flatMap((job) => {
			const o = outcome(job, station);
			return o && (!since || o.at > since) ? [{ job, ...o }] : [];
		})
		.sort((a, b) => a.at.localeCompare(b.at))
		.slice(-IN_A_ROW);
	const failed = last.flatMap((o) => (o.failed ? [o.failed] : []));
	if (failed.length < IN_A_ROW || new Set(failed.map((f) => keyOf(f.error))).size !== 1 || !keyOf(failed[0]!.error)) return undefined;
	const { name, error } = failed.at(-1)!;
	return { station, name, error, jobs: last.map(({ job }) => ({ id: job.id, title: job.item.title, ...(job.item.issue ? { issue: job.item.issue.number } : {}) })) };
}
