/**
 * Work that must not overlap on one key, run in the order it came (roadmap PAR10): two Build sessions starting at once
 * on your server for the same repository must not both clone it, and git refuses a second `worktree add`, `fetch` or
 * `branch -D` in a repository while another holds its lock (the work board met it first, work/runner.ts). Keys are
 * `repo:<owner/name>` for a clone and `git:<project folder>` for git's own work in a project.
 */
const tails = new Map<string, Promise<unknown>>();

export function oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
	const before = tails.get(key) ?? Promise.resolve();
	const run = before.then(work, work);
	const tail = run.then(
		() => undefined,
		() => undefined,
	);
	tails.set(key, tail);
	void tail.then(() => {
		if (tails.get(key) === tail) tails.delete(key);
	});
	return run;
}

/** The key for git's work in a project's repository (its main folder; worktrees share its lock). */
export const gitKey = (project: string) => `git:${project}`;
