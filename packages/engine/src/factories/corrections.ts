/**
 * What you put right in a job (docs/spec/56 SF51): the brief as you changed it, and what you said when you sent it back.
 * The factory looks back at these (SF24), so they're kept from the day this shipped on.
 */
import type { Correction, Job } from "./model.js";

const MAX_TEXT = 4_000;
const MAX = 20;

/** Your edit, as the lines you took out and the ones you put in. Empty when only spaces changed. */
export function edited(before: string, after: string): string {
	const lines = (t: string) => t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	const [was, is] = [lines(before), lines(after)];
	const [had, has] = [new Set(was), new Set(is)];
	return [...was.filter((l) => !has.has(l)).map((l) => `- ${l}`), ...is.filter((l) => !had.has(l)).map((l) => `+ ${l}`)].join("\n");
}

/** The job with one more correction of yours; the same job when there's nothing in it. */
export function corrected(job: Job, what: Correction["what"], text: string, at: string): Job {
	const said = text.trim();
	return said ? { ...job, corrections: [...(job.corrections ?? []), { what, at, text: said.slice(0, MAX_TEXT) }].slice(-MAX) } : job;
}
