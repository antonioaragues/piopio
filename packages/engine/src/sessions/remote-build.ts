/**
 * Build sessions on your server (docs/spec/33 PS3, 30 §3.2 "Continue in cloud"): the work goes by git. Moving up, the
 * Mac pushes what the session has (commits and uncommitted changes) to its branch on GitHub, and the server fetches it
 * into a worktree of its own; coming back, the server pushes and the Mac fetches. The conversation moves as a chat's
 * does (sessions/remote.ts).
 *
 * The work in progress travels as one commit made beside the checkout (`snapshotCommit`): your folder, its index and
 * its branch stay exactly as they were.
 */
import { randomBytes } from "node:crypto";
import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, rmSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { quote } from "../workshop/tools.js";
import type { CatalogEntry } from "./catalog-entry.js";
import { git, validBranch, workshopOf } from "../git.js";

/** The branch a session's work travels on: its worktree's own, or one named after it. */
export function workBranch(entry: CatalogEntry): string {
	const branch = entry.worktree && !entry.worktree.finished ? entry.worktree.branch : `piopio/${entry.ref.id.toLowerCase()}`;
	validBranch(branch);
	return branch;
}

/** Names that usually hold a password, a key or a token. Examples and templates are meant to be shared. */
const SECRET_NAMES = [
	/^\.env(\..+)?$/,
	/^\.envrc$/,
	/\.env$/,
	/\.(pem|key|p8|p12|pfx|jks|keystore|kdbx|ppk)$/,
	/^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/,
	/^\.(netrc|pgpass|pypirc|htpasswd|git-credentials|dockercfg)$/,
	/\.tfvars(\.json)?$/,
	/\.tfstate(\.backup)?$/,
	/^(client_)?secrets?\.(json|ya?ml|toml)$/,
	/^credentials(\.(json|ya?ml|toml))?$/,
	/^service[-_]?account.*\.json$/,
	/^kubeconfig$/,
];
const SHARED_EXAMPLE = /[._-](example|sample|template|dist|defaults?)(\.|$)/;

/** Whether a file's name says it holds secrets (it never says what's inside one that doesn't). */
export function looksSecret(path: string): boolean {
	const name = basename(path).toLowerCase().replace(/\.from-cloud$/, "");
	return !SHARED_EXAMPLE.test(name) && SECRET_NAMES.some((r) => r.test(name));
}

/** A Keynote document is also `.key`: a zip, which no key file is. */
function isZip(path: string): boolean {
	try {
		if (!lstatSync(path).isFile()) return false;
		const fd = openSync(path, "r");
		try {
			const head = Buffer.alloc(2);
			return readSync(fd, head, 0, 2, 0) === 2 && head.toString("latin1") === "PK";
		} finally {
			closeSync(fd);
		}
	} catch {
		return false;
	}
}

const secretIn = (cwd: string) => (path: string) => looksSecret(path) && !(/\.key$/i.test(path) && isZip(join(cwd, path)));
const names = (out: string) => out.split("\0").filter(Boolean);

/** The work in progress as it would be pushed: the commit, the changed files in it, and the ones kept out of it. */
export type Snapshot = { commit: string; files: string[]; kept: string[] };

/**
 * What the folder holds now (tracked and untracked files, as `git add -A` sees them) as a commit on top of HEAD, made
 * in a separate index: nothing in the folder changes. HEAD itself when there's nothing uncommitted. Files that look
 * like secrets (`looksSecret`) stay out of it, since it goes to GitHub: nobody chose to commit them.
 */
export async function snapshotCommit(cwd: string, message: string, home: string): Promise<Snapshot> {
	const head = (await git(cwd, ["rev-parse", "HEAD"])).trim();
	// In the workshop the index is there too, in the repository's own folder: git there can't reach the engine's.
	const there = workshopOf(cwd);
	const dir = there ? `${(await git(cwd, ["rev-parse", "--absolute-git-dir"])).trim()}/piopio-snapshot-${randomBytes(6).toString("hex")}` : mkdtempSync(join(home, "snapshot-"));
	try {
		const env = { GIT_INDEX_FILE: there ? dir : join(dir, "index"), ...(await identity(cwd)) };
		// From the top: `add -A` takes the whole repository, and paths are read as relative to it.
		const top = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
		await git(top, ["read-tree", "HEAD"], { env });
		await git(top, ["add", "-A"], { env, timeoutMs: 120_000 });
		// diff-index, not diff: it reads the separate index, which diff's sandbox can't.
		const changed = async (...filter: string[]) => names(await git(top, ["diff-index", "--cached", "--name-only", "--no-renames", "-z", ...filter, "HEAD"], { env }));
		// One you deleted has nothing left to keep back.
		const kept = (await changed("--diff-filter=d")).filter(secretIn(top));
		if (kept.length) await git(top, ["reset", "-q", "HEAD", "--pathspec-from-file=-", "--pathspec-file-nul"], { env: { ...env, GIT_LITERAL_PATHSPECS: "1" }, stdin: kept.join("\0") });
		const files = await changed();
		if (!files.length) return { commit: head, files, kept };
		const tree = (await git(top, ["write-tree"], { env })).trim();
		return { commit: (await git(top, ["commit-tree", tree, "-p", head, "-m", message], { env })).trim(), files, kept };
	} finally {
		if (there) await there.workshop.run(there.projectAt(cwd)!, `rm -f -- ${quote(dir)} ${quote(`${dir}.lock`)}`, { cwd }).catch(() => undefined);
		else rmSync(dir, { recursive: true, force: true });
	}
}

/** Files that look like secrets in commits GitHub doesn't have yet: pushing the branch would publish them. */
export async function committedSecrets(cwd: string): Promise<string[]> {
	const out = await git(cwd, ["log", "--format=", "--name-only", "--no-renames", "--diff-filter=AM", "-m", "-z", "HEAD", "--not", "--remotes=origin"]);
	// A commit may start its list with a newline, even with -z.
	return [...new Set(names(out).map((f) => f.replace(/^\n+/, "")).filter(Boolean))].filter(looksSecret).sort();
}

/** Copies files kept out of a push from a worktree that's going away to `to`, or back (never over one that's there). */
export function copyKept(from: string, files: string[], to: string): void {
	for (const file of files) {
		const target = join(to, file);
		if (!existsSync(join(from, file)) || existsSync(target)) continue;
		mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
		cpSync(join(from, file), target, { verbatimSymlinks: true });
	}
}

/** Every file under `dir`, relative to it. */
export function filesUnder(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => !d.isDirectory()).map((d) => relative(dir, join(d.parentPath, d.name)));
}

/** Who the snapshot commit is by when git has no identity here (a fresh server). */
async function identity(cwd: string): Promise<Record<string, string>> {
	const email = (await git(cwd, ["config", "user.email"]).catch(() => "")).trim();
	if (email) return {};
	return { GIT_AUTHOR_NAME: "Piopio", GIT_AUTHOR_EMAIL: "piopio@users.noreply.github.com", GIT_COMMITTER_NAME: "Piopio", GIT_COMMITTER_EMAIL: "piopio@users.noreply.github.com" };
}
