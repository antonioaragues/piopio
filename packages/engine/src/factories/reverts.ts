/**
 * Merges that were undone (docs/spec/56 SF52): found on the base branch's log, by what GitHub's Revert button and
 * `git revert` write. One undone by hand leaves no such mark: you say so.
 */
import type { Job } from "./model.js";

export const REVERTED_WITHIN_MS = 7 * 86_400_000;
/** How far back a merge is still looked at: this Mac may have been asleep for days. */
const LOOKS_BACK_MS = 30 * 86_400_000;

export type BaseCommit = { sha: string; at: string; subject: string; body: string };

/** `git log` arguments for `parseLog`: the commits of `tip` since then, newest first. */
export const logArgs = (tip: string, since: string) => ["log", `--since=${since}`, "--max-count=2000", "--format=%x01%H%x02%cI%x02%s%x02%b", tip, "--"];

export function parseLog(out: string): BaseCommit[] {
	return out.split("\x01").slice(1).map((c) => {
		const [sha = "", at = "", subject = "", body = ""] = c.split("\x02");
		return { sha: sha.trim(), at, subject, body };
	});
}

/** The shipped jobs whose merge may still turn out undone. */
export function mayBeReverted(jobs: readonly Job[], now: number): Job[] {
	return jobs.filter((j) => j.status === "shipped" && j.pr && j.endedAt && !j.reverted && now - Date.parse(j.endedAt) < LOOKS_BACK_MS);
}

/** The commit that undid this job's merge within the week after it, and its pull request when it says it. */
export function revertOf(job: Pick<Job, "merged" | "pr" | "endedAt">, log: readonly BaseCommit[]): { at: string; sha: string; pr?: number } | undefined {
	const n = job.pr!.number;
	const merged = Date.parse(job.endedAt!);
	const reverts = (c: BaseCommit) => {
		// A revert of the revert puts it back: its subject names the first one inside another.
		if (/^Revert "(Revert|Reapply) "/.test(c.subject) || /^Reapply "/.test(c.subject)) return false;
		const shas = [...c.body.matchAll(/\bThis reverts commit ([0-9a-f]{7,40})\b/g)].map((m) => m[1]!);
		if (job.merged && shas.some((s) => job.merged!.sha.startsWith(s))) return true;
		// By number, and only where the revert says it's one: a body may mention a pull request for any reason.
		return new RegExp(`^Reverts (?:[\\w.-]+/[\\w.-]+)?#${n}\\b`, "m").test(c.body) || new RegExp(`^Revert ".*\\(#${n}\\)"`).test(c.subject) || new RegExp(`^Merge pull request #\\d+ from \\S+/revert-${n}-`).test(c.subject);
	};
	const found = log.filter((c) => Date.parse(c.at) >= merged - 60_000 && Date.parse(c.at) - merged <= REVERTED_WITHIN_MS && reverts(c));
	if (!found.length) return undefined;
	const pr = found.map((c) => /^Merge pull request #(\d+) from /.exec(c.subject)?.[1] ?? /\(#(\d+)\)$/.exec(c.subject)?.[1]).find((p) => p && Number(p) !== n);
	const first = found.at(-1)!;
	return { at: new Date(first.at).toISOString(), sha: first.sha, ...(pr ? { pr: Number(pr) } : {}) };
}
