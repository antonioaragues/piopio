/**
 * Build sessions on your server (docs/spec/33 PS3, 30 §3.2 "Continue in cloud"): the work goes by git. Moving up, the
 * Mac pushes what the session has (commits and uncommitted changes) to its branch on GitHub, and the server fetches it
 * into a worktree of its own; coming back, the server pushes and the Mac fetches. The conversation moves as a chat's
 * does (sessions/remote.ts).
 *
 * The work in progress travels as one commit made beside the checkout (`snapshotCommit`): your folder, its index and
 * its branch stay exactly as they were.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CatalogEntry } from "./catalog-entry.js";
import { git, validBranch } from "../git.js";

/** The branch a session's work travels on: its worktree's own, or one named after it. */
export function workBranch(entry: CatalogEntry): string {
	const branch = entry.worktree && !entry.worktree.finished ? entry.worktree.branch : `piopio/${entry.ref.id.toLowerCase()}`;
	validBranch(branch);
	return branch;
}

/**
 * What the folder holds now (tracked and untracked files, as `git add -A` sees them) as a commit on top of HEAD, made
 * in a separate index: nothing in the folder changes. HEAD itself when there's nothing uncommitted.
 */
export async function snapshotCommit(cwd: string, message: string, home: string): Promise<string> {
	const head = (await git(cwd, ["rev-parse", "HEAD"])).trim();
	const dir = mkdtempSync(join(home, "snapshot-"));
	try {
		const env = { GIT_INDEX_FILE: join(dir, "index"), ...(await identity(cwd)) };
		await git(cwd, ["read-tree", "HEAD"], { env });
		await git(cwd, ["add", "-A"], { env, timeoutMs: 120_000 });
		const tree = (await git(cwd, ["write-tree"], { env })).trim();
		if (tree === (await git(cwd, ["rev-parse", "HEAD^{tree}"])).trim()) return head;
		return (await git(cwd, ["commit-tree", tree, "-p", head, "-m", message], { env })).trim();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Who the snapshot commit is by when git has no identity here (a fresh server). */
async function identity(cwd: string): Promise<Record<string, string>> {
	const email = (await git(cwd, ["config", "user.email"]).catch(() => "")).trim();
	if (email) return {};
	return { GIT_AUTHOR_NAME: "Piopio", GIT_AUTHOR_EMAIL: "piopio@users.noreply.github.com", GIT_COMMITTER_NAME: "Piopio", GIT_COMMITTER_EMAIL: "piopio@users.noreply.github.com" };
}
