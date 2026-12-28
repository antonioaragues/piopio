/**
 * Whether git can run on this Mac. On a Mac without Apple's Command Line Tools (or Xcode), `/usr/bin/git` is only a
 * stand-in: each run brings up macOS's "install the command line developer tools" dialog and fails with an `xcrun`
 * error (readiness review 2026-12-28). Piopio runs git by itself (status, checkpoints, the sandbox's look at the
 * repository), so it checks first, without running anything, and says what to install.
 */
import { accessSync, constants, existsSync, readlinkSync, realpathSync } from "node:fs";
import { delimiter, join } from "node:path";

export const GIT_MISSING = "git isn't installed on this Mac. It comes with Apple's Command Line Tools: run `xcode-select --install` in Terminal (or install Xcode), then try again.";

/** Where macOS's own tools look, with no Xcode chosen: the one `xcode-select --switch` chose, else these in order. */
const SELECTED = "/var/db/xcode_select_link";
const DEFAULTS = ["/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"];
const STAND_IN = "/usr/bin/git";

export type GitLookup = { platform?: NodeJS.Platform; path?: string; developerDir?: string; selected?: string; defaults?: readonly string[]; standIn?: string };

/** Why git can't run here (`GIT_MISSING`), or undefined when it can. Only looks at files, so it never brings up the dialog. */
export function gitMissing(options: GitLookup = {}): string | undefined {
	if ((options.platform ?? process.platform) !== "darwin") return undefined;
	const git = onPath("git", options.path ?? process.env.PATH ?? "");
	if (!git) return GIT_MISSING;
	// Homebrew's git, or one installed any other way, is git itself.
	if (real(git) !== real(options.standIn ?? STAND_IN)) return undefined;
	const dir = developerDir(options);
	return dir && existsSync(join(dir, "usr", "bin", "git")) ? undefined : GIT_MISSING;
}

/** The developer folder the stand-in hands git to: DEVELOPER_DIR, else the chosen one, else the first that exists. */
function developerDir(options: GitLookup): string | undefined {
	const set = options.developerDir ?? process.env.DEVELOPER_DIR;
	if (set) return set;
	try {
		return readlinkSync(options.selected ?? SELECTED);
	} catch {
		return (options.defaults ?? DEFAULTS).find((d) => existsSync(d));
	}
}

function onPath(name: string, path: string): string | undefined {
	for (const dir of path.split(delimiter)) {
		if (!dir) continue;
		const candidate = join(dir, name);
		try {
			accessSync(candidate, constants.X_OK);
			return candidate;
		} catch {
			// not here
		}
	}
	return undefined;
}

function real(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}
