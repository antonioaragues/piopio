/**
 * Where things really are, for every check that decides on a path: approvals (policy.ts), the sandbox (sandbox.ts),
 * apps' data files, the file viewer, hooks and skills (engine). One list of credentials and one containment check, so
 * a location added here is protected everywhere at once.
 *
 * Rules for code that decides on a path (keep them, they are why this file exists):
 * - Decide on the physical location: `within(path, dir)`, never `resolve(path).startsWith(dir)`. A repository can ship
 *   a symlink (`notes.md -> ~/.zshrc`, `.pi/extensions -> ~/.pi/agent/extensions`), and a lexical check follows it.
 * - Ask about credentials with `credentialAt` (the path is one) and `credentialBelow` (the path holds one: a recursive
 *   read of it reaches them). Don't keep a list of your own: add the location to `CREDENTIALS`.
 * - Files in a project that make code run in a later session are `PROJECT_CONTROL`: the agent's writes to them ask, and
 *   sandboxed commands can't write them.
 * - A tool call's path is what the model wrote, not a place: pi opens `file://` URLs and other spellings of a name. Take
 *   the places from `openedPaths` and hold every one to the rule, never `resolve(cwd, path)`.
 * - Read a project's own file that Piopio puts in front of a model by itself (NOTES.md, a playbook) with
 *   `readProjectFile`: a repository can ship `NOTES.md -> ~/.aws/credentials`, and a plain read sends that file to
 *   the model provider with nobody asked (security audit 2026-12-11, H-4).
 */
import { closeSync, fstatSync, lstatSync, openSync, readlinkSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The physical location of `path`: symlinks resolved, including a dangling last link (writing through it creates
 * its target) and paths that don't exist yet (their missing part kept as written).
 * Resolved one name at a time from the left, as the kernel does: `link/../.npmrc` is `.npmrc` beside where `link`
 * really points, not the project's own `.npmrc`. Normalizing `..` first (`path.resolve`) made a read of `~/.npmrc` look
 * like one inside the project (security audit 2026-12-11, H-9). So pass the path as written (`unresolved`), never
 * `resolve()`d.
 */
export function physical(path: string): string {
	const pending = (isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`).split(sep).filter(Boolean);
	let dir: string = sep;
	for (let hops = 0; pending.length; ) {
		const name = pending.shift()!;
		if (name === ".") continue;
		if (name === "..") {
			dir = dirname(dir);
			continue;
		}
		const next = join(dir, name);
		let link: string | undefined;
		try {
			if (lstatSync(next).isSymbolicLink()) link = readlinkSync(next);
		} catch {
			// doesn't exist (yet): kept as written
		}
		if (link === undefined) {
			dir = next;
			continue;
		}
		if (++hops > 64) return resolve(path); // a loop: the kernel gives up too
		pending.unshift(...link.split(sep).filter(Boolean));
		if (isAbsolute(link)) dir = sep;
	}
	return dir;
}

/** `path` from `base` as written: `..` kept for `physical` to resolve where it really leads. */
export function unresolved(base: string, path: string): string {
	return isAbsolute(path) ? path : `${base}${sep}${path}`;
}

/** A tool's `path` as pi reads it: `~` and `file://` URLs expanded, otherwise as written (`..` kept). */
export function expandToolPath(path: string, home = homedir()): string {
	if (path === "~" || path.startsWith("~/")) return `${home}${path.slice(1)}`;
	if (!path.startsWith("file://")) return path;
	try {
		return fileURLToPath(path);
	} catch {
		return path; // pi refuses it too
	}
}

/** The spellings pi's file tools try for a name, in order: as written, then the ones macOS gives names a model types. */
function spellings(path: string): string[] {
	const decomposed = path.normalize("NFD");
	return [path, path.replace(/ (AM|PM)\./gi, "\u202F$1."), decomposed, path.replace(/'/g, "\u2019"), decomposed.replace(/'/g, "\u2019")];
}

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

/** Something is at `path` (a dangling link too). One that can't be looked at counts: better asked about than missed. */
function mayExist(path: string): boolean {
	try {
		return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
	} catch {
		return true;
	}
}

/**
 * Every place pi's file tools may open for a tool call's `path`, absolute: what a check must hold to its rule, each one.
 * The path as written, with and without a leading `@` (pi stripped it until 1.11), and the first other spelling that
 * names something, also with plain spaces for Unicode ones (which pi 1.10 opens even when the name as written is there).
 * Only the first, as pi does: macOS finds a file by either form of an accent, and both would never match one rule. Each both with its `..` kept, for `physical`, and resolved by name first, as pi does.
 * paths.test.ts runs pi's own `read` against this.
 */
export function openedPaths(path: string, cwd: string, home = homedir()): string[] {
	const places = new Set<string>();
	for (const written of path.startsWith("@") ? [path, path.slice(1)] : [path]) {
		const expanded = expandToolPath(written, home);
		const add = (spelling: string) => {
			const raw = unresolved(cwd, spelling);
			places.add(raw).add(resolve(raw));
		};
		add(expanded);
		for (const name of new Set([expanded, expanded.replace(UNICODE_SPACES, " ")])) {
			const found = spellings(name).find((s) => mayExist(resolve(unresolved(cwd, s))));
			if (found !== undefined) add(found);
		}
	}
	return [...places];
}

/**
 * `path` is `dir` or inside it, comparing the strings only. Both must already be physical (`physical()`), or this is
 * the lexical check the rules above warn about: use `within` unless you resolved them yourself.
 */
export function under(path: string, dir: string): boolean {
	const p = resolve(path);
	const d = resolve(dir);
	return p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
}

/**
 * `under`, ignoring case: macOS's file systems are case-insensitive by default, so `.MCP.JSON` is `.mcp.json` and
 * `.PI/settings.json` is `.pi/settings.json` there. For checks that protect a path (the kernel's sandbox matches the
 * same way, checked 2026-12-11); on a case-sensitive volume it only protects a little more.
 */
export function underIgnoringCase(path: string, dir: string): boolean {
	return under(path.toLowerCase(), dir.toLowerCase());
}

/** Where `path` really is lies in `dir` (or is it): symlinks in either resolved. */
export function within(path: string, dir: string): boolean {
	return under(physical(path), physical(dir));
}

/** Piopio's data folder, as the engine has it (`PIOPIO_HOME`, set by the app). */
export function piopioHome(home = homedir()): string {
	return process.env.PIOPIO_HOME ?? join(home, "Library", "Application Support", "Piopio");
}

/**
 * A place that holds keys or sign-ins. `commands` says what sandboxed commands may do with it:
 * - "hidden": they can't read it (nothing a build or test needs is there).
 * - "readable": they can, because tools need it to work (git over SSH, signed commits and code signing, private package
 *   registries); the agent's own reads of it, and commands that name it, still ask.
 * Either way the agent's reading tools ask before reading it, and a read-only command that names it isn't automatic.
 */
export type Credential = { path: string; label: string; commands: "hidden" | "readable" };

/** Relative to the home folder; `piopio` is Piopio's own data folder (the engine's token, hooks.key, every chat). */
const CREDENTIALS: readonly { at: string; commands: Credential["commands"] }[] = [
	{ at: "piopio", commands: "hidden" },
	// AI tools' and cloud CLIs' sign-ins.
	{ at: ".pi/agent/auth.json", commands: "hidden" },
	{ at: ".codex/auth.json", commands: "hidden" },
	{ at: ".claude/.credentials.json", commands: "hidden" },
	{ at: ".aws", commands: "hidden" },
	{ at: ".config/gcloud", commands: "hidden" },
	{ at: ".azure", commands: "hidden" },
	// gh keeps its token here when it isn't in the Keychain; inside the sandbox gh is signed out either way (sandbox.ts).
	{ at: ".config/gh/hosts.yml", commands: "hidden" },
	// Plain-text passwords and registry tokens that builds and tests don't read (publishing does, outside the sandbox).
	{ at: ".netrc", commands: "hidden" },
	{ at: ".git-credentials", commands: "hidden" },
	// git's credential cache: the socket of the process that keeps your passwords in memory (`credential.helper cache`).
	{ at: ".cache/git/credential", commands: "hidden" },
	{ at: ".git-credential-cache", commands: "hidden" },
	{ at: ".pypirc", commands: "hidden" },
	{ at: ".gem/credentials", commands: "hidden" },
	{ at: ".cargo/credentials", commands: "hidden" },
	{ at: ".cargo/credentials.toml", commands: "hidden" },
	{ at: ".terraform.d/credentials.tfrc.json", commands: "hidden" },
	{ at: ".vault-token", commands: "hidden" },
	{ at: ".password-store", commands: "hidden" },
	// Needed by tools at work: SSH config and agent, signing, code signing, private registries, clusters, images.
	// SSH private keys inside ~/.ssh are hidden from commands one by one (sandbox.ts `sshPrivateKeys`).
	{ at: ".ssh", commands: "readable" },
	{ at: ".gnupg", commands: "readable" },
	{ at: "Library/Keychains", commands: "readable" },
	{ at: ".npmrc", commands: "readable" },
	{ at: ".yarnrc.yml", commands: "readable" },
	{ at: ".docker/config.json", commands: "readable" },
	{ at: ".kube", commands: "readable" },
];

/** Every credential location for this home folder (physical paths). */
export function credentials(options: { home?: string; piopioHome?: string } = {}): Credential[] {
	const home = options.home ?? homedir();
	const piopio = options.piopioHome ?? piopioHome(home);
	return CREDENTIALS.map(({ at, commands }) => {
		const path = at === "piopio" ? piopio : join(home, at);
		const label = at === "piopio" ? "Piopio's own data" : `~/${at}`;
		return { path: physical(path), label, commands };
	});
}

export type PathContext = { home?: string; piopioHome?: string; cwd?: string };

/**
 * The credential `path` is or lies in (logically or through a symlink), or undefined. A session whose folder is inside
 * a credential location (a chat's scratch folder or a worktree in Piopio's data) reads its own folder freely.
 */
export function credentialAt(path: string, context: PathContext = {}): Credential | undefined {
	const logical = resolve(path);
	const real = physical(path);
	const cwd = context.cwd && physical(context.cwd);
	return credentials(context).find((c) => {
		if (cwd && under(cwd, c.path) && under(real, cwd)) return false;
		return under(real, c.path) || under(logical, c.path) || under(logical, unphysical(c.path, context.home));
	});
}

/** A credential location inside `path` (a recursive read of `path` reaches it), or undefined. */
export function credentialBelow(path: string, context: PathContext = {}): Credential | undefined {
	const real = physical(path);
	return credentials(context).find((c) => c.path !== real && under(c.path, real));
}

/** A credential's path as written under a home folder reached through a symlink (the logical spelling). */
function unphysical(path: string, home = homedir()): string {
	const realHome = physical(home);
	return under(path, realHome) ? join(home, relative(realHome, path)) : path;
}

/**
 * `rel` in `project`, when where it really is lies in the project; undefined when a symlink takes it elsewhere (a
 * repository can ship `.pi/extensions -> ~/.pi/agent/extensions`, and a hook written "in the project" would then run
 * in every project). Use it for any folder of a project Piopio writes into: hooks, skills.
 */
export function projectPath(project: string, rel: string): string | undefined {
	const path = join(project, rel);
	return within(path, project) ? path : undefined;
}

/**
 * Each coding agent's project files that run code or start servers as soon as the agent starts in the folder (hooks,
 * MCP servers, plugins), by the agent's provider id (docs/spec/31). Instructions alone (CLAUDE.md, AGENTS.md) aren't
 * here. The engine starts an agent in a project only when its trust allows these (engine project-trust.ts), and the
 * sandbox protects them (`PROJECT_CONTROL`). Codex and Antigravity CLI can't be told to leave them out, so the gate
 * can't be left to the agent.
 */
export const CODING_AGENT_SETUP = {
	"claude-code": [".claude/settings.json", ".claude/settings.local.json", ".mcp.json"],
	"codex-cli": [".codex/config.toml", ".codex/hooks.json"],
	"antigravity-cli": [".agents/hooks.json", ".agents/mcp_config.json", ".agents/plugins.json", ".agents/plugins"],
} as const satisfies Record<string, readonly string[]>;
export type CodingAgentId = keyof typeof CODING_AGENT_SETUP;

/**
 * Files in a project that make code run, or change what the agent is told, in a later session: pi's project setup
 * (the resources pi asks trust for, `hasTrustRequiringProjectResources`), the coding agents' hooks, settings and MCP
 * servers (`CODING_AGENT_SETUP`) and Claude Code's hook scripts, and git's hooks, which Piopio's own git calls run
 * outside the sandbox. Relative to the project folder; a folder covers everything in it.
 * Not here: `.git/config` (it can run code too, `core.fsmonitor`, but installs write it: husky sets core.hooksPath).
 */
export const PROJECT_CONTROL = [
	".pi/settings.json",
	".pi/mcp.json",
	".pi/extensions",
	".pi/SYSTEM.md",
	".pi/APPEND_SYSTEM.md",
	...Object.values(CODING_AGENT_SETUP).flat(),
	".claude/hooks",
	".git/hooks",
] as const;

/** The setup folders whose entries are in `PROJECT_CONTROL`: replacing one whole (a rename, a symlink) replaces them. */
export const PROJECT_CONTROL_DIRS = [".pi", ".claude", ".codex", ".agents"] as const;

/** The project control file `path` is or lies in, relative to the project (".pi/extensions"), or undefined. */
export function projectControlAt(path: string, project: string): string | undefined {
	const root = physical(project);
	const real = physical(path);
	const logical = resolve(path);
	const rootLogical = resolve(project);
	return PROJECT_CONTROL.find((entry) => underIgnoringCase(real, join(root, entry)) || underIgnoringCase(logical, join(rootLogical, entry)));
}

/**
 * The text of `rel` in `project`, read for Piopio's own use (put in a prompt, parsed as a playbook): undefined when it
 * doesn't exist, isn't a regular file, leads outside the project, or is a credential. At most `maxBytes` are read.
 */
export function readProjectFile(project: string, rel: string, maxBytes = 256 * 1024, context: PathContext = {}): string | undefined {
	const path = join(project, rel);
	if (!within(path, project) || credentialAt(path, context)) return undefined;
	let fd: number;
	try {
		fd = openSync(physical(path), "r");
	} catch {
		return undefined;
	}
	try {
		if (!fstatSync(fd).isFile()) return undefined;
		const buffer = Buffer.alloc(maxBytes);
		const read = readSync(fd, buffer, 0, maxBytes, 0);
		return buffer.subarray(0, read).toString("utf8");
	} catch {
		return undefined;
	} finally {
		closeSync(fd);
	}
}
