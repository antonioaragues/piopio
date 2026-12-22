/**
 * Where commands are on this Mac. An app opened from Finder, the Dock or at login gets a short PATH (`/usr/bin:/bin:
 * /usr/sbin:/sbin`), without the folders people's tools install into. Finding a command there isn't enough: `codex` is a
 * script that starts `node` by its name, and `gh` is run by its own, so the engine's PATH itself gets these folders.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** The folders tools usually install into, Homebrew's and the ones in your home. */
export const installFolders = (home = homedir()): string[] => [
	join(home, ".local/bin"),
	join(home, ".claude/local"),
	"/opt/homebrew/bin",
	"/usr/local/bin",
	join(home, ".npm-global/bin"),
	join(home, ".bun/bin"),
	join(home, ".volta/bin"),
];

/** `path` with the install folders that exist and it lacks, after its own: what it already found stays first. */
export function widenedPath(path: string | undefined, home = homedir(), exists: (dir: string) => boolean = existsSync): string {
	const dirs = (path ?? "").split(delimiter).filter(Boolean);
	return [...dirs, ...installFolders(home).filter((d) => !dirs.includes(d) && exists(d))].join(delimiter);
}
