/**
 * Jobs that change the same files (docs/spec/56 SF23): it only informs, on Home and on both jobs' pages. Whichever
 * merges second has to be updated and checked again, which Update and merge does (SF13).
 */
import { FINISHED, issueName, type Job } from "./model.js";

export type SameFiles = { job: Job; files: string[] };

/** The files a job changes: as last looked at in its worktree, or as Check saw them. */
const filesOf = (job: Job): readonly string[] => job.touches ?? job.diff?.map((d) => d.path) ?? [];

/** The jobs of `others` that aren't finished and change files `job` changes too, the ones that share most first. */
export function sameFiles(job: Job, others: readonly Job[]): SameFiles[] {
	if (FINISHED.has(job.status) || job.trial) return [];
	const mine = new Set(filesOf(job));
	if (!mine.size) return [];
	return others
		.filter((o) => o.id !== job.id && !o.trial && !FINISHED.has(o.status))
		.map((o) => ({ job: o, files: filesOf(o).filter((f) => mine.has(f)) }))
		.filter((o) => o.files.length)
		.sort((a, b) => b.files.length - a.files.length || a.job.createdAt.localeCompare(b.job.createdAt));
}

/** What a list or a notification says of it: “also changed by #415”. */
export const sameFilesLine = (same: readonly SameFiles[]): string | undefined => {
	if (!same.length) return undefined;
	const { item } = same[0]!.job;
	return `also changed by ${item.issue ? issueName(item.issue) : `“${item.title}”`}${same.length > 1 ? ` and ${same.length - 1} more` : ""}`;
};
