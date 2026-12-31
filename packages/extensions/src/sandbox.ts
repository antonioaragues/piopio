/**
 * piopio-sandbox: Build's shell commands run inside macOS's sandbox (Seatbelt, through `sandbox-exec`), so a command
 * the user approved, or one a rule allows, can only write inside the project (docs/research/deepseek-harness.md §1.1).
 *
 * - Reading Piopio's own data folder (the engine's token and socket among it) and AI and cloud sign-in files is refused
 *   too, so a confined command can't talk to the engine or take keys (`sandboxHidden`, from paths.ts `credentials`).
 * - The project's agent setup (paths.ts `PROJECT_CONTROL`: pi's extensions and settings, Claude Code's hooks, git's
 *   hooks) can't be written: it runs code in later sessions, outside the sandbox (`sandboxProtected`).
 * - Nothing confined starts a program outside the sandbox, or touches the clipboard: only the system services on a
 *   short list answer it (`ALLOWED_SERVICES`); LaunchServices (`open`), Apple Events and the pasteboard never do
 *   (what LaunchServices and Apple Events start is launchd's child, not the command's), and container runtimes'
 *   sockets are refused (`docker run -v /:/host`).
 *   Programs the command starts itself inherit the sandbox (Piopio's secrets helper refuses to answer inside one).
 * - Everything else works as before: reading, the network, running tools. Writes are allowed in the project folder
 *   (the worktree for a worktree session, plus the repository's git folder), temporary folders and the usual package
 *   and build caches, so installs and builds keep working.
 * - A command that has to write somewhere else (a global install, a config file in the home folder) is run again with
 *   `outside_project: true`. That call always asks the user first, whatever the mode (Full access aside).
 * - When the sandbox can't start, nothing runs: the command fails with that reason, never silently unconfined.
 * - `edit` and `write` (roadmap PAR12) write through the same profile, so the kernel holds their writes to the same
 *   folders: a path that leads elsewhere by the time it's written (a symlink swapped in after the approval's check)
 *   is refused, not followed. A path outside those folders, or one the profile keeps from commands (credentials, the
 *   project's agent setup), was asked about first (policy.ts), so once the user said yes it's written as before.
 *   Which of the two a write is gets decided once, when the approval looks at it (`tool_call`), never again from the
 *   file system when it runs: a file swapped for a symlink in between would otherwise turn a confined write into an
 *   unconfined one (security audit 2026-12-11, H-6). An approved unconfined write still lands only where it was
 *   approved to: if the path leads elsewhere by then, nothing is written.
 * - Full access, and the setting turned off, run commands as before.
 * - On Linux (a Piopio Server) the same rules are kept by bubblewrap, where it can run (sandbox-linux.ts).
 * - Tools that start their own macOS sandbox can't inside this one (macOS refuses a sandbox within a sandbox), so
 *   confined commands find `swift` and `xcodebuild` through small wrappers that turn theirs off (`SHIMS`). Their
 *   writes stay inside the project all the same.
 */
import { spawn, spawnSync } from "node:child_process";
import { access, constants, mkdir, open as fsOpen, readFile } from "node:fs/promises";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createBashToolDefinition, createEditToolDefinition, createWriteToolDefinition, getShellConfig, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { startInBackground, type ProcessManager } from "./background.js";
import { gitMissing } from "./developer-tools.js";
import { bwrapUnavailable, linuxArgv, linuxProfile, makeRoots } from "./sandbox-linux.js";
import { credentials, expandToolPath, physical, piopioHome, PROJECT_CONTROL, PROJECT_CONTROL_DIRS, under, underIgnoringCase } from "./paths.js";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
export const OUTSIDE_PROJECT = "outside_project";

export interface SandboxBridge {
	/** Confine this call? (the setting is on and the mode isn't Full access); read on every command. */
	enabled(): boolean;
	/** More folders commands may write to. */
	extraRoots?(): string[];
	/**
	 * The project's network is filtered (docs/spec/39): commands reach the internet only through this proxy, which lets
	 * through the hosts allowed and asks about others. Undefined: the network is open. Read on every command.
	 */
	network?(): Promise<FilteredNetwork | undefined>;
	/**
	 * Its commands have none of your sign-ins (a factory's trial, docs/spec/56 SF21): `signedOutRules` and
	 * `signedOut`'s environment, for every command. Undefined: as usual.
	 */
	signedOut?: boolean;
	/**
	 * Its commands neither read nor write files that hold secrets (`secretRules`): a conversation started for someone
	 * else (docs/spec/65 PA16). Only where Seatbelt can say so by name (macOS); elsewhere nothing runs.
	 */
	secrets?: boolean;
}

/**
 * A filtered network: the proxy's port (none when it couldn't start: then nothing outside this Mac is reachable), and
 * the hosts it refused since a moment, to tell the agent what stopped a command. `off`: the user turned the project's
 * network off, so the proxy refuses every site. `trial`: it's filtered because this is a factory's trial, though the
 * project is trusted.
 */
export type FilteredNetwork = { port?: number; refusedSince(at: number): string[]; off?: boolean; trial?: boolean };

/**
 * The variables tools read their proxy from; Node's fetch reads them only with NODE_USE_ENV_PROXY. Java reads none of
 * them, so every JVM (Gradle and its wrapper, Maven) gets the proxy as system properties in JAVA_TOOL_OPTIONS, after
 * the user's own; without them it looks names up itself and fails ("UnknownHostException: services.gradle.org", 68 §4.14).
 */
export function proxyEnv(port: number, javaOptions = process.env.JAVA_TOOL_OPTIONS): Record<string, string> {
	const url = `http://127.0.0.1:${port}`;
	const java = ["http", "https"].flatMap((p) => [`-D${p}.proxyHost=127.0.0.1`, `-D${p}.proxyPort=${port}`]).concat("-Dhttp.nonProxyHosts=localhost|127.0.0.1");
	return {
		HTTP_PROXY: url,
		HTTPS_PROXY: url,
		http_proxy: url,
		https_proxy: url,
		ALL_PROXY: url,
		all_proxy: url,
		NO_PROXY: "localhost,127.0.0.1,::1",
		no_proxy: "localhost,127.0.0.1,::1",
		NODE_USE_ENV_PROXY: "1",
		JAVA_TOOL_OPTIONS: [javaOptions?.trim(), ...java].filter(Boolean).join(" "),
	};
}

/**
 * Caches and build folders under the home folder that installs and builds write to. Only folders of downloaded data:
 * never a folder of programs something runs later outside the sandbox (a global `bin` on PATH, pnpm's own versions,
 * another AI tool's runtime in ~/.cache, SwiftPM's mirrors in its configuration). A command writing one of those could
 * plant code the user runs next. A tool whose cache isn't here gets "Operation not permitted" and the agent asks to run
 * it outside the sandbox (security audit 2026-12-11, H-7).
 * ~/Library/Caches is named folder by folder, never whole (readiness review 2026-12-28): apps keep what they run there
 * too, such as the engine's own compiled code (`app.piopio/compile-cache`, which Node runs as it finds it), apps'
 * updates waiting to be installed (`*.ShipIt`), Apple's Python's compiled files (`com.apple.python`) and Homebrew's
 * downloads.
 */
const HOME_CACHES = [
	"Library/Caches/Piopio/sandbox",
	"Library/Caches/pip",
	"Library/Caches/pypoetry",
	"Library/Caches/pnpm",
	"Library/Caches/Yarn",
	"Library/Caches/node-gyp",
	"Library/Caches/typescript",
	"Library/Caches/deno",
	"Library/Caches/go-build",
	"Library/Caches/ms-playwright",
	"Library/Caches/CocoaPods",
	"Library/Caches/org.swift.swiftpm",
	"Library/Caches/com.apple.dt.xcodebuild",
	"Library/Developer/Xcode/DerivedData",
	"Library/org.swift.swiftpm/security",
	"Library/pnpm/store",
	".local/share/pnpm/store",
	".pnpm-store",
	".yarn/berry/cache",
	".bun/install/cache",
	".cache/uv",
	".cache/pip",
	".cache/node-gyp",
	".cache/puppeteer",
	".cache/ms-playwright",
	".cache/prisma",
	".cache/huggingface",
	".cache/bazel",
	".cache/typescript",
	".cache/go-build",
	".cargo/registry",
	".cargo/git",
	"go/pkg",
	".gradle/caches",
	".gradle/wrapper",
	".m2/repository",
	".swiftpm/cache",
	".swiftpm/security",
	".nuget/packages",
	".pub-cache/hosted",
	".pub-cache/git",
	".cocoapods/repos",
];

/** Where Linux keeps the caches below. */
const LINUX_CACHE = ".cache/piopio-sandbox";

/**
 * Caches of programs, kept apart for confined commands: npm's (with the packages `npx` runs) and Corepack's (the package
 * managers themselves). In the shared ones a confined command could leave a changed program that you, or Piopio, run
 * later outside the sandbox; in these, what it leaves runs only in the sandbox again. In ~/Library/Caches/Piopio/
 * sandbox (a root), where nothing outside the sandbox looks. The first install in the sandbox downloads them again.
 */
export function sandboxCacheEnv(home = homedir()): Record<string, string> {
	const base = process.platform === "darwin" ? join(home, "Library", "Caches", "Piopio", "sandbox") : join(home, LINUX_CACHE);
	const store = pnpmStore(home);
	return { npm_config_cache: join(base, "npm"), COREPACK_HOME: join(base, "corepack"), COREPACK_ENABLE_DOWNLOAD_PROMPT: "0", ...(store ? { pnpm_config_store_dir: store } : {}) };
}

/**
 * pnpm's own store, told to confined commands. Without it, pnpm checks it can hard-link from its home store by making a
 * folder in its home (~/Library/pnpm, which holds its global commands, so it stays read-only here); that fails, so it
 * makes a new store at the top of the volume and won't replace a `node_modules` linked from the old one without a
 * terminal (`ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`, found 2026-12-19 with a worktree's Setup, docs/spec/52 PJ5).
 * Only where it exists, and never over a store the user set in the environment.
 */
function pnpmStore(home: string): string | undefined {
	if (process.env.pnpm_config_store_dir || process.env.PNPM_CONFIG_STORE_DIR || process.env.npm_config_store_dir || process.env.NPM_CONFIG_STORE_DIR) return undefined;
	return ["Library/pnpm/store", ".local/share/pnpm/store"].map((p) => join(home, p)).find((p) => existsSync(p));
}

/**
 * Sockets of container runtimes. A command that reaches one runs a container with the host's folders mounted
 * (`docker run -v /:/host`): everything the sandbox refuses, at once. Docker Desktop, OrbStack, Colima, Rancher
 * Desktop, Lima, Podman. Relative to the home folder, except the absolute ones.
 */
const CONTAINER_SOCKETS = ["/private/var/run/docker.sock", "/var/run/docker.sock", ".docker/run", ".orbstack/run", ".colima", ".rd", ".lima", ".local/share/containers", "Library/Containers/com.docker.docker"];

/** The container runtimes' sockets for this home folder. */
export function containerSockets(home = homedir()): string[] {
	return CONTAINER_SOCKETS.map((p) => (p.startsWith("/") ? p : join(home, p)));
}

/**
 * Mach services that start programs for whoever asks: LaunchServices (`open`, `open -a`, opening a document with its
 * app) and Apple Events (`osascript -e 'tell application "Terminal" to do script …'`). What they start is launched by
 * launchd, not by the command, so it runs outside the sandbox. launchd's own job submission (`launchctl submit`,
 * `bootstrap`) already refuses sandboxed callers (checked 2026-12-11).
 */
const LAUNCHING_SERVICES = '(global-name-regex #"^com\\.apple\\.(lsd|coreservices|CoreServices)\\.")';

/**
 * The system services a confined command may ask for; every other one is refused. A service acts with its own rights,
 * or with Piopio's (the microphone, the screen and Shortcuts answer to the app that started the command), so a list of
 * the ones to refuse would never be complete. These are what developer tools were seen to need (2026-12-12: node, npm,
 * pnpm, curl, python3, pip, git over HTTPS, swift build, xcodebuild, simctl): users and groups, logging, preferences,
 * certificates and TLS, DNS and network settings, file events, disk arbitration, Xcode's and the simulators' own.
 * A tool that needs another fails with "Operation not permitted" or a connection error; the agent then asks to run it
 * outside the sandbox. Add a service here when a common tool needs it and it starts nothing on its own.
 */
const ALLOWED_SERVICES = [
	'(global-name "com.apple.bsd.dirhelper")',
	'(global-name-regex #"^com\\.apple\\.system\\.opendirectoryd\\.")',
	'(global-name "com.apple.system.notification_center")',
	'(global-name-regex #"^com\\.apple\\.distributed_notifications")',
	'(global-name "com.apple.logd")',
	'(global-name "com.apple.system.logger")',
	'(global-name "com.apple.diagnosticd")',
	'(global-name "com.apple.analyticsd")',
	'(global-name-regex #"^com\\.apple\\.cfprefsd\\.")',
	'(global-name "com.apple.SecurityServer")',
	'(global-name "com.apple.securityd.xpc")',
	'(global-name-regex #"^com\\.apple\\.trustd")',
	'(global-name "com.apple.TrustEvaluationAgent")',
	'(global-name "com.apple.ocspd")',
	'(global-name-regex #"^com\\.apple\\.security\\.syspolicy")',
	'(global-name-regex #"^com\\.apple\\.SystemConfiguration\\.")',
	'(global-name-regex #"^com\\.apple\\.dnssd\\.")',
	'(global-name "com.apple.networkd")',
	'(global-name "com.apple.FSEvents")',
	'(global-name "com.apple.DiskArbitration.diskarbitrationd")',
	'(global-name "com.apple.PowerManagement.control")',
	'(global-name "com.apple.fonts")',
	'(global-name "com.apple.cvmsServ")',
	'(global-name "com.apple.containermanagerd")',
	'(global-name "com.apple.mobileassetd.v2")',
	'(global-name "com.apple.xpc.launchd.domain.system")',
	'(global-name-regex #"^com\\.apple\\.dt\\.")',
	'(global-name-regex #"^com\\.apple\\.CoreSimulator\\.")',
].join(" ");

/**
 * The pasteboard: a confined command could otherwise put text on the clipboard (a command the user then pastes into a
 * terminal). Reading it is already refused with LaunchServices. Checked 2026-12-12: curl, Node's fetch, npm, swift
 * build and xcodebuild don't use it.
 */
const PASTEBOARD = '(global-name-regex #"^com\\.apple\\.pasteboard")';

function real(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
}

const gitDirs = new Map<string, { common?: string; worktree: boolean }>();

/** The repository's shared git folder, and whether `cwd` is in a worktree, which has a git folder of its own too. */
function gitFolders(cwd: string): { common?: string; worktree: boolean } {
	let found = gitDirs.get(cwd);
	// Without git (no Command Line Tools), asking would bring up macOS's dialog to install them on every command.
	if (!found && gitMissing()) return { worktree: false };
	if (!found) {
		const r = spawnSync("git", ["rev-parse", "--git-common-dir", "--git-dir"], { cwd, encoding: "utf8", timeout: 5_000 });
		const [common, own] = (r.status === 0 ? r.stdout.trim().split("\n") : []).map((out) => real(isAbsolute(out) ? out : join(cwd, out)));
		found = common ? { common, worktree: own !== common } : { worktree: false };
		gitDirs.set(cwd, found);
	}
	return found;
}

/** The repository's shared git folder when it lies outside `cwd` (a worktree's commits are written there). */
const gitCommonDir = (cwd: string) => gitFolders(cwd).common;

const homeCaches = () => (process.platform === "darwin" ? HOME_CACHES : [...HOME_CACHES, LINUX_CACHE]);

/** Where a sandboxed command in `cwd` may write. */
export function sandboxRoots(cwd: string, options: { home?: string; tmp?: string; extra?: readonly string[] } = {}): string[] {
	const home = real(options.home ?? homedir());
	const roots = [real(cwd), gitCommonDir(cwd), real(options.tmp ?? tmpdir()), "/private/tmp", "/private/var/folders", ...homeCaches().map((p) => join(home, p)), ...(options.extra ?? []).map(real)];
	const unique: string[] = [];
	for (const r of roots) if (r && !unique.includes(r)) unique.push(r);
	return unique;
}

/**
 * Wrappers for tools that start their own sandbox (found on real installs and builds, 2026-11-08):
 * - `swift build/test/run/package` sandbox the manifest and plugins: `--disable-sandbox`.
 * - `xcodebuild` resolving packages does the same, and Run Script phases with user script sandboxing are run sandboxed:
 *   two Xcode settings and `XBS_DISABLE_SANDBOXED_BUILDS`. The compiler also sandboxes the macro plugin server, so
 *   `@Observable` and other macros fail ("swift-plugin-server produced malformed response", found on a real iOS build,
 *   docs/spec/68 S0): `-disable-sandbox` in `OTHER_SWIFT_FLAGS`, after the targets' own, before your arguments so a
 *   setting of yours still wins.
 * Each one runs the real tool, the next one on PATH after the wrappers' folder.
 */
export const SHIMS: Record<string, string> = {
	swift: 'case "$1" in build|test|run|package) sub="$1"; shift; set -- "$sub" --disable-sandbox "$@";; esac',
	xcodebuild: `XBS_DISABLE_SANDBOXED_BUILDS=1; export XBS_DISABLE_SANDBOXED_BUILDS\nset -- -IDEPackageSupportDisableManifestSandbox=YES -IDEPackageSupportDisablePluginExecutionSandbox=YES 'OTHER_SWIFT_FLAGS=$(inherited) -disable-sandbox' "$@"`,
};

function shimScript(tool: string, args: string): string {
	return `#!/bin/sh
# Piopio's sandbox: ${tool} can't start its own sandbox inside it, so it's turned off here. Piopio's still applies.
${args}
dir=$(cd "$(dirname "$0")" && pwd -P)
PATH=$(printf '%s' "$PATH" | tr ':' '\\n' | grep -vxF "$dir" | paste -sd: -)
export PATH
exec ${tool} "$@"
`;
}

let shims: string | undefined | null = null;

/**
 * Where the wrappers live: in Piopio's data folder, which confined commands can't write to (they come first on PATH, so
 * a folder they could write, like the temporary one, would let one command plant a fake `git` for every later one).
 * The profile lets commands read this one folder.
 */
export function sandboxShimsDir(): string {
	return join(piopioHome(), "sandbox-bin");
}

/** The wrappers' folder (written once per process), or undefined when it can't be written. */
export function sandboxShims(dir = sandboxShimsDir()): string | undefined {
	// Both tools' own sandbox is macOS's.
	if (process.platform !== "darwin") return undefined;
	if (shims !== null) return shims;
	try {
		mkdirSync(dir, { recursive: true });
		for (const [tool, args] of Object.entries(SHIMS)) {
			const path = join(dir, tool);
			const script = shimScript(tool, args);
			let current = "";
			try {
				current = readFileSync(path, "utf8");
			} catch {
				/* not there yet */
			}
			if (current !== script) writeFileSync(path, script, { mode: 0o755 });
		}
		shims = real(dir);
	} catch {
		shims = undefined;
	}
	return shims;
}

/** A Seatbelt string literal. */
function sbpl(value: string): string {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * What sandboxed commands may not read or connect to: the credentials paths.ts marks hidden (Piopio's own data folder,
 * with the engine's token and socket and every chat, agent and secret it keeps; AI tools' and cloud CLIs' sign-ins;
 * plain-text passwords and registry tokens) and SSH private keys. Without this a confined command could read the token,
 * talk to the engine and change its own permissions, or take the user's keys and send them anywhere.
 * The credentials marked readable stay readable (the rest of ~/.ssh, ~/.gnupg, the keychains, ~/.npmrc): tools need
 * them at work. Add a location to paths.ts `CREDENTIALS`, not here.
 */
export function sandboxHidden(options: { home?: string; piopioHome?: string } = {}): string[] {
	const home = options.home ?? homedir();
	return [...credentials(options).filter((c) => c.commands === "hidden").map((c) => c.path), ...sshPrivateKeys(home).map(real)];
}

/**
 * What in the project sandboxed commands may not write, though it's inside a root: its agent setup (paths.ts
 * `PROJECT_CONTROL`, in the project folder and in the repository's git folder for `.git/hooks`), and the setup folders
 * themselves (`.pi`, `.claude`), so one can't be renamed away and replaced whole. From a worktree, the main folder's
 * branch and index too: they're in the shared git folder, so `cd <main> && git checkout -b x` would switch the user's
 * project to another branch (2026-12-28). The worktree's own are in `worktrees/<name>` there.
 */
export function sandboxProtected(cwd: string): { subpaths: string[]; literals: string[] } {
	const root = real(cwd);
	const git = gitCommonDir(cwd);
	const subpaths = PROJECT_CONTROL.map((entry) => join(root, entry));
	if (git && git !== join(root, ".git")) subpaths.push(join(git, "hooks"));
	const literals = PROJECT_CONTROL_DIRS.map((dir) => join(root, dir));
	// Subpaths, which Linux binds read-only too: a file there is only itself.
	if (git && gitFolders(cwd).worktree) subpaths.push(...["HEAD", "HEAD.lock", "index", "index.lock"].map((name) => join(git, name)));
	return { subpaths, literals };
}

/**
 * The profile for a command run in `cwd`: the roots it may write, what it can't read, what in the project it can't
 * change. `signedOut`: none of your sign-ins either, not even those tools need at work (`signedOutRules`).
 */
export function sandboxProfile(cwd: string, options: { extra?: readonly string[]; filtered?: boolean; signedOut?: boolean; secrets?: boolean; home?: string; piopioHome?: string; tmp?: string } = {}): string {
	if (process.platform !== "darwin") {
		const root = real(cwd);
		const git = gitCommonDir(cwd);
		makeRoots(homeCaches().filter((p) => !p.startsWith("Library/")).map((p) => join(real(options.home ?? homedir()), p)));
		return linuxProfile({
			cwd: root,
			roots: sandboxRoots(cwd, options),
			hidden: [...sandboxHidden(options), ...(options.signedOut ? signedOutPaths(options) : []), ...containerSockets(options.home)],
			protect: sandboxProtected(cwd),
			hooks: [root, ...(git ? [git] : [])],
			filtered: options.filtered ?? false,
			agents: sshAgentSockets(),
		});
	}
	// The confined caches' folder, made here: a command can't make ~/Library/Caches/Piopio, which holds it.
	makeRoots([join(real(options.home ?? homedir()), "Library/Caches/Piopio/sandbox")]);
	const profile = seatbeltProfile(sandboxRoots(cwd, options), sandboxHidden(options), undefined, options.filtered ?? false, sandboxProtected(cwd), containerSockets(options.home));
	return [profile, ...(options.signedOut ? [signedOutRules(options)] : []), ...(options.secrets ? [secretRules()] : [])].join("\n");
}

/**
 * Files whose name says they hold a secret, as Seatbelt regexes on the whole path: the same names as the engine's
 * `looksSecret` (sessions/remote-build.ts), `.env` files, keys, credentials and the like.
 */
export const SECRET_FILES: readonly string[] = [
	"/\\.env(\\.[^/]+)?$",
	"/\\.envrc$",
	"[^/]\\.env$",
	"\\.(pem|key|p8|p12|pfx|jks|keystore|kdbx|ppk)$",
	"/id_(rsa|dsa|ecdsa|ed25519)(_sk)?$",
	"/\\.(netrc|pgpass|pypirc|htpasswd|git-credentials|dockercfg)$",
	"\\.tfvars(\\.json)?$",
	"\\.tfstate(\\.backup)?$",
	"/(client_)?secrets?\\.(json|ya?ml|toml)$",
	"/credentials(\\.(json|ya?ml|toml))?$",
	"/service[-_]?account[^/]*\\.json$",
	"/kubeconfig$",
];
/** Examples and templates are meant to be shared: `.env.example`, `secrets.sample.json`. */
const SHARED_EXAMPLE_FILE = "[._-](example|sample|template|dist|defaults?)(\\.[^/]*)?$";

/** A conversation for someone else (docs/spec/65 PA16): its commands don't read or write files that hold secrets. */
export function secretRules(): string {
	return `(deny file-read-data file-write* (require-all (require-any ${SECRET_FILES.map((r) => `(regex #"${r}")`).join(" ")}) (require-not (regex #"${SHARED_EXAMPLE_FILE}"))))`;
}

/**
 * The credentials every other command may read because tools need them at work (paths.ts `CREDENTIALS`, "readable"),
 * and a signed-out one may not: ~/.npmrc's token publishes a package, and the registry is a site a filtered network
 * reaches. ~/.ssh stays readable (its configuration; its private keys are hidden from every command, and ssh-agent from
 * a filtered one), and so does ~/.gnupg, which signs commits and sends nothing.
 */
const READABLE_SIGNED_OUT = [".ssh", ".gnupg"];

/**
 * What a signed-out command can't do besides what every confined one can't (a factory's trial, docs/spec/56 SF21):
 * read those credentials, or ask macOS for a password or a key (the Keychain's services: git's own credential helper
 * reads GitHub's token through them, not through `security`). Certificates still verify: that's trustd's work.
 */
function signedOutRules(options: { home?: string; piopioHome?: string }): string {
	return [`(deny file-read-data ${signedOutPaths(options).map((p) => `(subpath ${sbpl(p)})`).join(" ")})`, `(deny mach-lookup ${KEYCHAIN_SERVICES})`].join("\n");
}

/**
 * The Keychain's services: what reads a saved password or signs with a certificate's key asks them. Refused to
 * signed-out commands and to a filtered project's (docs/spec/39): there no program, however named, reads the Keychain
 * or brings up macOS's dialog asking to (readiness review 2026-12-28). Certificates still verify (trustd's work).
 */
const KEYCHAIN_SERVICES = '(global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc")';

/**
 * What a command is given where the Keychain is out of reach (`confine` adds it to such a profile's): Node that reads
 * the system's certificates (NODE_USE_SYSTEM_CA=1, a company's proxy) asks the Keychain for them and crashes when it's
 * refused, even for a name lookup (checked 2026-12-28, Node 24). Without them it uses its own, and a certificate file in
 * NODE_EXTRA_CA_CERTS still works.
 */
const KEYCHAIN_OFF_ENV: Readonly<Record<string, string>> = { NODE_USE_SYSTEM_CA: "0" };

function signedOutPaths(options: { home?: string; piopioHome?: string }): string[] {
	const keep = READABLE_SIGNED_OUT.map((at) => physical(join(options.home ?? homedir(), at)));
	return credentials(options).filter((c) => c.commands === "readable" && !keep.includes(c.path)).map((c) => c.path);
}

/** Where a signed-out command's `git push` goes: nowhere. */
export const NO_PUSH = "no_push";

/**
 * `command` with no sign-ins in its environment, for the inside of a signed-out sandbox: the variables that carry a
 * token, a password or a key are unset (those your shell's startup set too, since it ran first), and git, by its own
 * environment (`GIT_CONFIG_*`), has no push address, no credential helper and nobody to ask. Nothing is written to the
 * repository: its worktrees share one configuration, so a push address put there would be your checkout's too. The
 * address is emptied first, so one the repository sets isn't pushed to as well. Commits aren't signed: the key that
 * signs is one of your sign-ins. Node doesn't look for certificates in the Keychain, where it'd crash on the refusal
 * (seen 2026-12-22 with NODE_USE_SYSTEM_CA=1).
 */
export function signedOut(command: string): string {
	const git: [string, string][] = [
		["remote.origin.pushurl", ""],
		["remote.origin.pushurl", NO_PUSH],
		// Before git 2.46 an empty address doesn't empty the list: one the repository sets has nothing to receive it.
		// git runs this with a shell, the address after it, and shows what it says.
		["remote.origin.receivepack", `echo ${NO_PUSH} >&2; false`],
		// And any address given in full, or of another remote.
		[`url.${NO_PUSH}/.pushInsteadOf`, ""],
		["credential.helper", ""],
		["commit.gpgsign", "false"],
		["tag.gpgsign", "false"],
	];
	const config = git.map(([k, v], i) => `GIT_CONFIG_KEY_${i}=${shellQuote(k)}; GIT_CONFIG_VALUE_${i}=${shellQuote(v)}; export GIT_CONFIG_KEY_${i} GIT_CONFIG_VALUE_${i}`).join("\n");
	return `for v in $(env | sed -n 's/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p' | grep -iE '${SECRET_NAME.source}'); do unset "$v"; done
${config}
GIT_CONFIG_COUNT=${git.length}; GIT_TERMINAL_PROMPT=0; GIT_ASKPASS=/usr/bin/false; SSH_ASKPASS=/usr/bin/false; npm_config_userconfig=/dev/null; NODE_USE_SYSTEM_CA=0; export GIT_CONFIG_COUNT GIT_TERMINAL_PROMPT GIT_ASKPASS SSH_ASKPASS npm_config_userconfig NODE_USE_SYSTEM_CA
${command}`;
}

/** The names of variables that carry a sign-in: GITHUB_TOKEN, NPM_TOKEN, AWS_SECRET_ACCESS_KEY, SSH_AUTH_SOCK… */
export const SECRET_NAME = /token|secret|passw|credential|api_?key|access_?key|private_?key|_auth$|^ssh_auth_sock$/i;

/** The private keys in ~/.ssh, whatever they're named: the files that start like one. */
function sshPrivateKeys(home: string): string[] {
	const dir = join(home, ".ssh");
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const keys: string[] = [];
	for (const name of names) {
		const path = join(dir, name);
		try {
			if (!statSync(path).isFile()) continue;
			const fd = openSync(path, "r");
			const head = Buffer.alloc(64);
			try {
				readSync(fd, head, 0, 64, 0);
			} finally {
				closeSync(fd);
			}
			if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(head.toString("latin1"))) keys.push(path);
		} catch {
			// unreadable: nothing to hide
		}
	}
	return keys;
}

/**
 * The Keychain's command-line tool. gh keeps its GitHub token in the Keychain and reads it with this, so did git (gh is
 * its credential helper), and a sandboxed `gh auth token` printed it. Code signing reads the Keychain through the
 * framework, not this, so builds still sign. Inside the sandbox gh and git over HTTPS act signed out; a push or a call
 * that needs the account runs again outside it, which asks the user.
 */
export const KEYCHAIN_TOOL = "/usr/bin/security";

/**
 * git's credential helpers, wherever they're installed (`git-credential-osxkeychain` in Xcode's and the Command Line
 * Tools' git, `git-credential-manager`…). The Keychain lets the helper that saved a password read it again without
 * asking, so a sandboxed `git credential fill` printed a password git had saved (readiness review 2026-12-28). With
 * none of them, git over HTTPS is signed out in the sandbox, as gh is, and a push runs again outside it, which asks.
 * The rule is by name: it stops git and whatever runs a helper by its name, but a copy under another name still reads
 * the Keychain (checked 2026-12-28). Only refusing the Keychain's services (`KEYCHAIN_SERVICES`) closes that, which a
 * filtered project's commands get; elsewhere it would stop signing with a certificate.
 */
export const CREDENTIAL_HELPERS = '(regex #"/git-credential-[^/]+$")';

/**
 * The profile: everything allowed except writing outside `roots` (and devices such as /dev/null), and reading, writing
 * or connecting to sockets in `hidden`, wherever it lies (a dev copy of Piopio's data can sit in a temporary folder).
 * A root inside a hidden folder (a chat's scratch folder, a worktree in Piopio's data) stays readable and writable; the
 * `readable` folders there (the wrappers) stay readable only.
 * Reading in `hidden` is refused for contents (`file-read-data`: files and folder listings), not metadata: tools that
 * resolve their working folder (`realpath`, `git`) stat each folder above it. Later rules win in Seatbelt, but only over
 * a rule for the same operation, so each allow names the operation its deny does; `protect` comes last, over the roots.
 * Use `sandboxProfile(cwd)`, which fills these in; this is the part that writes the rules.
 */
export function seatbeltProfile(roots: readonly string[], hidden: readonly string[] = sandboxHidden(), readable: readonly string[] = [real(sandboxShimsDir())], filtered = false, protect: { subpaths: readonly string[]; literals: readonly string[] } = { subpaths: [], literals: [] }, sockets: readonly string[] = containerSockets()): string {
	const subpaths = (paths: readonly string[]) => paths.map((p) => `(subpath ${sbpl(p)})`).join(" ");
	const lines = ["(version 1)", "(allow default)", "(deny file-write*)", '(allow file-write* (subpath "/dev"))', `(allow file-write* ${subpaths(roots)})`, `(deny process-exec (literal ${sbpl(KEYCHAIN_TOOL)}) ${CREDENTIAL_HELPERS})`, "(deny mach-lookup)", `(allow mach-lookup ${ALLOWED_SERVICES})`, `(deny mach-lookup ${LAUNCHING_SERVICES} ${PASTEBOARD})`];
	if (sockets.length) lines.push(`(deny network-outbound ${sockets.map((p) => `(remote unix-socket (subpath ${sbpl(p)}))`).join(" ")})`);
	if (hidden.length) {
		lines.push(`(deny file-read-data file-write* ${subpaths(hidden)})`, `(deny network-outbound ${hidden.map((p) => `(remote unix-socket (subpath ${sbpl(p)}))`).join(" ")})`);
		const within = (paths: readonly string[]) => paths.filter((r) => hidden.some((h) => r.startsWith(`${h}/`)));
		const rootsInside = within(roots);
		const readInside = within([...roots, ...readable]);
		if (readInside.length) lines.push(`(allow file-read-data ${subpaths(readInside)})`);
		if (rootsInside.length) lines.push(`(allow file-write* ${subpaths(rootsInside)})`);
	}
	// A filtered network (docs/spec/39): no address but this Mac's, where dev servers, tests and the filter's proxy are.
	// And no name lookups: a query for <data>.attacker.example reaches the attacker's DNS server through macOS's resolver,
	// past the filter (re-audit 2026-11-25 V5). Names resolve in the proxy, which asks first; "localhost" still resolves
	// (checked 2026-11-25: Node, curl). Of this Mac, not the ports of local proxies and code-running servers, nor ssh-agent
	// (`LOCAL_REFUSED_PORTS`, `sshAgentSockets`); other unix sockets aren't addresses, and the hidden ones stay refused.
	if (filtered) {
		lines.push('(deny network-outbound (remote ip "*:*"))', '(allow network-outbound (remote ip "localhost:*"))', `(deny network-outbound (remote unix-socket (subpath ${sbpl(MDNS_RESPONDER)})))`);
		lines.push(`(deny network-outbound ${LOCAL_REFUSED_PORTS.map((port) => `(remote ip "localhost:${port}")`).join(" ")})`);
		lines.push(`(deny network-outbound ${LAUNCHD_SSH_AGENT}${sshAgentSockets().map((p) => ` (remote unix-socket (path ${sbpl(p)}))`).join("")})`);
		lines.push(`(deny mach-lookup ${KEYCHAIN_SERVICES})`);
	}
	const protectedPaths = [...protect.subpaths.map((p) => `(subpath ${sbpl(p)})`), ...protect.literals.map((p) => `(literal ${sbpl(p)})`)];
	if (protectedPaths.length) lines.push(`(deny file-write* ${protectedPaths.join(" ")})`);
	return lines.join("\n");
}

/**
 * Whether an `edit` or `write` to `path` goes through the profile (roadmap PAR12): it lands in one of the folders commands
 * may write to, and not where the profile keeps them out (credentials and Piopio's data, the project's agent setup).
 * Anywhere else the approval asked first (policy.ts), so the user's yes is what lets it through, as before.
 */
export function confinesWrite(path: string, cwd: string, options: { extra?: readonly string[]; home?: string; piopioHome?: string; tmp?: string } = {}): boolean {
	const target = writeTarget(path, cwd, options.home);
	const roots = sandboxRoots(cwd, options);
	if (!roots.some((r) => under(target, r))) return false;
	const hidden = sandboxHidden(options);
	// A root inside a hidden folder (a chat's scratch folder in Piopio's data) stays writable, as the profile says.
	if (hidden.some((h) => under(target, h)) && !roots.some((r) => hidden.some((h) => r.startsWith(`${h}/`)) && under(target, r))) return false;
	const { subpaths, literals } = sandboxProtected(cwd);
	return !subpaths.some((p) => underIgnoringCase(target, p)) && !literals.some((l) => l.toLowerCase() === target.toLowerCase());
}

/** Where a write to `path` from `cwd` really lands: `~` and `file://` expanded, symlinks resolved. */
export function writeTarget(path: string, cwd: string, home = homedir()): string {
	return physical(resolve(cwd, expandToolPath(path, home)));
}

/** How a refusal by the sandbox reads: Seatbelt's, and a read-only mount's. */
const REFUSED = /Operation not permitted|Read-only file system/;

/** The program and arguments that run `argv` under `profile` (`sandboxProfile`'s), with no shell. */
export function sandboxArgv(profile: string, argv: readonly string[]): string[] {
	return process.platform === "darwin" ? [SANDBOX_EXEC, "-p", profile, ...argv] : linuxArgv(profile, argv);
}

/**
 * Runs `args` under `profile`, with `input` on stdin; a refusal by the sandbox is an error that says so. A command that
 * ends before reading it all (a refused write of a big file) breaks the pipe: that's this write's failure, never an
 * uncaught error, which would end the engine.
 */
function inProfile(profile: string, args: readonly string[], input: string | undefined, path: string): Promise<void> {
	return new Promise((done, fail) => {
		const [command, ...argv] = sandboxArgv(profile, args);
		const child = spawn(command!, argv, { stdio: ["pipe", "ignore", "pipe"] });
		let stderr = "";
		let unread = false;
		child.stdin.on("error", () => (unread = Boolean(input)));
		child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
		child.on("error", fail);
		child.on("close", (code) => {
			if (code === 0 && !unread) return done();
			if (REFUSED.test(stderr)) return fail(new Error(`Piopio's sandbox stopped writing ${path}: it leads outside the folders this session may write to (through a symlink, or a folder that changed). Write inside the project, or tell the user what you need.`));
			fail(new Error(stderr.trim() || `Couldn't write ${path} (${unread ? "it stopped before the end" : `exit ${code}`}).`));
		});
		child.stdin.end(input ?? "");
	});
}

/**
 * `write`'s and `edit`'s file operations for a write the user approved outside the sandbox: on `target`, the file the
 * approval resolved, never through a symlink at the last name (`O_NOFOLLOW`). The path the tool was given may have
 * changed since; this writes where the user said yes or nowhere.
 */
export function pinnedFileOps(target: string) {
	const open = async (flags: number) => fsOpen(target, flags | constants.O_NOFOLLOW, 0o644);
	return {
		writeFile: async (_absolutePath: string, content: string) => {
			const file = await open(constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC);
			try {
				await file.writeFile(content);
			} finally {
				await file.close();
			}
		},
		mkdir: async (_dir: string) => void (await mkdir(dirname(target), { recursive: true })),
		readFile: async (_absolutePath: string) => {
			const file = await open(constants.O_RDONLY);
			try {
				return await file.readFile();
			} finally {
				await file.close();
			}
		},
		access: (_absolutePath: string) => access(target, constants.R_OK | constants.W_OK),
	};
}

/** `write`'s and `edit`'s file operations inside the profile for `cwd`: the kernel checks where each write lands. */
export function confinedFileOps(profile: string) {
	return {
		writeFile: (absolutePath: string, content: string) => inProfile(profile, ["/bin/sh", "-c", 'cat > "$1"', "sh", absolutePath], content, absolutePath),
		mkdir: (dir: string) => inProfile(profile, ["/bin/mkdir", "-p", dir], undefined, dir),
		readFile: (absolutePath: string) => readFile(absolutePath),
		access: (absolutePath: string) => access(absolutePath, constants.R_OK | constants.W_OK),
	};
}

/** macOS's resolver: every name lookup (getaddrinfo) is a message on this socket. */
const MDNS_RESPONDER = "/private/var/run/mDNSResponder";

/**
 * Ports on this Mac a filtered command may not reach (security audit 2026-12-11, M-14): the usual local proxies and
 * tunnels, which would carry it past the filter (SOCKS 1080, Squid 3128, Privoxy 8118, Charles 8888, Tor 9050/9150,
 * Clash 7890/7891, ShadowsocksX 1086/1087, v2ray 10808/10809), and servers that run code outside the sandbox for
 * whoever connects (Jupyter 8888, Chrome's DevTools 9222, Node's inspector 9229, Docker's API 2375/2376, kubectl
 * proxy 8001). Seatbelt matches one port or every port, no ranges, so the rest of `localhost` stays open for dev
 * servers and the tests that start one; a proxy on another port isn't covered (docs/spec/39 §6).
 */
export const LOCAL_REFUSED_PORTS = [1080, 1086, 1087, 2375, 2376, 3128, 7890, 7891, 8001, 8118, 8888, 9050, 9150, 9222, 9229, 10808, 10809] as const;

/**
 * The ssh-agent sockets a filtered command may not use: `SSH_AUTH_SOCK` (as given and as it really is) and launchd's
 * agent, wherever it is this session. Git over SSH can't leave a filtered project anyway (port 22 has no proxy,
 * docs/spec/39), so what's left of the agent there is signing in with your keys to something on this Mac.
 */
export function sshAgentSockets(env: NodeJS.ProcessEnv = process.env): string[] {
	const sock = env.SSH_AUTH_SOCK;
	if (!sock) return [];
	let realSock = sock;
	try {
		realSock = realpathSync(sock);
	} catch {}
	return [...new Set([sock, realSock])];
}

/** launchd's ssh-agent socket (/private/tmp/com.apple.launchd.<random>/Listeners), as Seatbelt sees its path. */
const LAUNCHD_SSH_AGENT = '(remote unix-socket (regex #"^/private/tmp/com\\.apple\\.launchd\\.[^/]+/Listeners$"))';

/** A POSIX shell word. */
export function shellQuote(value: string): string {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * The command line that runs `command` with `shell` inside the profile, with the wrappers in `shimDir` first on PATH and
 * `env` set (a filtered network's proxy).
 */
export function confine(command: string, profile: string, shell: string, shimDir?: string, given: Record<string, string> = {}): string {
	const env = profile.includes(KEYCHAIN_SERVICES) ? { ...KEYCHAIN_OFF_ENV, ...given } : given;
	const exports = Object.entries(env).map(([k, v]) => `${k}=${shellQuote(v)}; export ${k}\n`).join("");
	const inner = exports + (shimDir ? `PATH=${shellQuote(shimDir)}:"$PATH"; export PATH\n${command}` : command);
	if (process.platform !== "darwin") {
		// The proxy's port, when there is one: the sandbox has no network but the way to it.
		const port = Number(/:(\d+)$/.exec(env.HTTP_PROXY ?? "")?.[1]) || undefined;
		return `exec ${linuxArgv(profile, [shell, "-c", inner], port).map(shellQuote).join(" ")}`;
	}
	return `exec ${SANDBOX_EXEC} -p ${shellQuote(profile)} ${shellQuote(shell)} -c ${shellQuote(inner)}`;
}

let probed: string | undefined | null = null;

/** Why the sandbox can't run here, or undefined when it can. Checked once per process. */
export function sandboxUnavailable(): string | undefined {
	if (probed !== null) return probed;
	if (process.platform === "linux") probed = bwrapUnavailable();
	else if (process.platform !== "darwin" || !existsSync(SANDBOX_EXEC)) probed = "macOS's sandbox-exec isn't available";
	else {
		const r = spawnSync(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"], { timeout: 5_000 });
		probed = r.status === 0 ? undefined : `sandbox-exec failed (${r.error?.message ?? (r.stderr?.toString().trim() || `exit ${r.status}`)})`;
	}
	return probed;
}

export const SANDBOX_GUIDELINE = `Commands run in a sandbox: they can't open apps, files or URLs with \`open\`, script other apps (osascript), or use Docker; they can read almost anything (not Piopio's own data, sign-ins and credentials: gh and git over HTTPS are signed out there) and use the network (in a project that isn't trusted yet, only package registries, GitHub and the sites the user allows: Piopio asks them about others; in a project whose network the user turned off, only this Mac), but write only inside the project folder, temporary folders and package/build caches. If a command must write elsewhere (a global install, a file in the home folder), run it again with ${OUTSIDE_PROJECT}: true; the user is asked first.`;

const NESTED_HINT = `\n\n[A tool tried to start its own macOS sandbox, which can't run inside Piopio's ("sandbox_apply: Operation not permitted"). Piopio already turns it off for swift and xcodebuild. For another tool, look for its flag that disables its own sandbox and run it again; Piopio's sandbox still keeps writes inside the project.]`;

const OPEN_HINT = `\n\n[Inside Piopio's sandbox \`open\`, scripting other apps and Docker are refused: what they start would run outside the sandbox. To show the user a page or file, give them its address or path. If this really needs it, run it again with ${OUTSIDE_PROJECT}: true and the user will be asked.]`;

const DENIED_HINT = `\n\n[Piopio's sandbox stopped a write outside the project, or a read of Piopio's own data or a sign-in file ("Operation not permitted"). If this command really has to do that, run it again with ${OUTSIDE_PROJECT}: true and the user will be asked. Otherwise write inside the project or a temporary folder.]`;

const MAIN_CHECKOUT_HINT = `\n\n[This conversation works in a git worktree, already on its own branch. The command tried to change the branch or the index of the project's main folder, which is the user's, so Piopio stopped it. Run git in the worktree (your working folder, no \`cd\`), on the branch it's on.]`;

const KEYCHAIN_HINT = `\n\n[In a project that isn't trusted yet, or whose network the user turned off, commands can't use the Keychain: no certificate to sign with, no saved password. Don't look for another way to reach it. If this needs one (signing for a device or for release, a private registry), run it again with ${OUTSIDE_PROJECT}: true and the user will be asked, or tell them to trust the project.]`;

const DEVELOPER_TOOLS_HINT = `\n\n[This Mac doesn't have Apple's Command Line Tools, which git, make, clang and the Swift compiler come with. Don't try to install them yourself: macOS asks the user in a window of its own. Tell the user to run \`xcode-select --install\` in Terminal (or install Xcode), and go on without these tools until they say it's done.]`;

const SIGNED_OUT_HINT = `\n\n[Inside Piopio's sandbox gh and git over HTTPS are signed out: the Keychain, where their GitHub sign-in is, is out of reach. Don't ask the user to sign in. If this needs their account (a push, a pull request, a private repository), run it again with ${OUTSIDE_PROJECT}: true and the user will be asked.]`;

/** What to add to a confined command's failure, so the agent knows what stopped it and what to do. */
export function sandboxHint(output: string, filtered = false): string | undefined {
	if (/sandbox_apply/.test(output)) return NESTED_HINT;
	if (/xcrun: error: invalid active developer path|missing xcrun at|No developer tools were found/i.test(output)) return DEVELOPER_TOOLS_HINT;
	if (/kLS[A-Za-z]+Err|LSOpen|No application knows how to open|Cannot connect to the Docker daemon|docker\.sock/i.test(output)) return OPEN_HINT;
	if (/no oauth token found|gh auth login|could not read Username|Authentication failed|terminal prompts disabled|Bad credentials|HTTP 401/i.test(output)) return SIGNED_OUT_HINT;
	// What signing and credential helpers say when the Keychain doesn't answer (codesign, xcodebuild, docker, Security).
	if (filtered && /no identity found|No signing certificate|errSec|SecItemCopyMatching|SecKeychain|error getting credentials|keychain/i.test(output)) return KEYCHAIN_HINT;
	// A worktree's own are in .git/worktrees/<name>, which this doesn't match.
	if (/\.git\/(HEAD|index)(\.lock)?'?: (Operation not permitted|Read-only file system)/.test(output)) return MAIN_CHECKOUT_HINT;
	if (REFUSED.test(output)) return DENIED_HINT;
	return undefined;
}

/** What stopped a command in a filtered project, or one whose network is off: the hosts the filter didn't let through. */
export function networkHint(hosts: readonly string[], off = false, trial = false): string {
	if (off) return `\n\n[This command couldn't reach ${hosts.join(", ")}: the user turned this project's network off, so its commands reach only this Mac (localhost). Don't look for another way to reach the internet: work offline, or tell the user if the work needs the network (they can turn it on in Settings › Approvals).]`;
	if (trial) return `\n\n[This command couldn't reach ${hosts.join(", ")}: this conversation is confined (a factory's trial, or one started for someone else), so its commands reach only package registries, GitHub and the sites the project already allows. Don't look for another way to reach them: say in your final answer what needed them.]`;
	return `\n\n[Piopio's network filter kept this command from reaching ${hosts.join(", ")}. This project isn't trusted yet, so its commands reach only package registries, GitHub and the sites the user allowed; the user was asked about these and said no, or the run stopped. Don't look for another way to reach them: tell the user if the work needs them (they can allow the site, or trust the project in Settings › Approvals).]`;
}

type Content = { type: string; text?: string }[];

/** bash's parameters that are Piopio's, wherever it runs (also in a server's workshop). */
export const ACTIVITY_LABEL = Type.Optional(Type.String({ description: "A short activity label in the user's language, 3–8 words, e.g. 'Checking the project tests'. Describe the task, not the shell syntax." }));
export const IN_BACKGROUND = Type.Optional(Type.Boolean({ description: "Keep it running and return at once (a dev server, a watcher, a long test run): you get its id and first output; read more or wait for a line with process_output, stop it with process_stop. Use this, not `&`, `nohup` or `sleep` in a plain command: those aren't tracked, and stopping them with `pkill -f` can hit the user's own processes." }));
export const LABEL_GUIDELINE = "Include a short description of the task in each bash call, in the user's language. Piopio uses it as the activity label.";

export function sandboxExtension(bridge: SandboxBridge, options: { shellPath?: () => string | undefined; processes?: () => ProcessManager } = {}): ExtensionFactory {
	return (pi) => {
		let cwd = process.cwd();
		const shell = () => getShellConfig(options.shellPath?.()).shell;
		const plain = createBashToolDefinition(cwd);
		// The network as the next command gets it, read just before it starts (the spawn hook can't wait).
		let network: FilteredNetwork | undefined;
		const line = (command: string, at: string) => {
			const profile = sandboxProfile(at, { extra: bridge.extraRoots?.() ?? [], filtered: network !== undefined, ...(bridge.signedOut ? { signedOut: true } : {}), ...(bridge.secrets ? { secrets: true } : {}) });
			return confine(bridge.signedOut ? signedOut(command) : command, profile, shell(), sandboxShims(), { ...sandboxCacheEnv(), ...(network?.port ? proxyEnv(network.port) : {}) });
		};
		// A proxy that can't start still filters: nothing outside this Mac, rather than everything.
		const readNetwork = async () => (network = bridge.network ? await bridge.network().catch((): FilteredNetwork => ({ refusedSince: () => [] })) : undefined);
		const confined = createBashToolDefinition(cwd, {
			spawnHook: (context) => ({ ...context, command: line(context.command, context.cwd) }),
		});
		const parameters = Type.Object({
			...(plain.parameters as unknown as { properties: Record<string, never> }).properties,
			description: ACTIVITY_LABEL,
			[OUTSIDE_PROJECT]: Type.Optional(Type.Boolean({ description: "Run without the sandbox, to write outside the project. The user is asked first. Only when a sandboxed run failed for that reason." })),
			...(options.processes
				? { background: IN_BACKGROUND }
				: {}),
		});
		pi.on("session_start", (_event, ctx) => {
			cwd = ctx.cwd;
		});
		pi.registerTool({
			...plain,
			parameters: parameters as never,
			promptGuidelines: [...(plain.promptGuidelines ?? []), SANDBOX_GUIDELINE, LABEL_GUIDELINE],
			async execute(toolCallId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: never, ctx: never) {
				const { [OUTSIDE_PROJECT]: outside, description, background, ...input } = params as { command: string; timeout?: number; outside_project?: boolean; description?: string; background?: boolean };
				// Secrets are kept out by name only where Seatbelt can (macOS): elsewhere such a conversation runs no command.
				if (bridge.secrets && process.platform !== "darwin") return { content: [{ type: "text", text: "Nothing ran: this conversation was started for someone else, and on this system Piopio can't keep files that hold secrets out of its commands. Work with the file tools, and say in your final answer what needed a command." }], details: {}, isError: true } as never;
				// Signed out means confined, always: not outside the project on anyone's yes, not where there's no sandbox.
				if (bridge.signedOut && (outside || sandboxUnavailable())) return { content: [{ type: "text", text: outside ? "Nothing ran: this conversation is confined (a factory's trial, or one started for someone else), so its commands stay in the sandbox. Work inside the project, and say in your final answer what needed more." : `Nothing ran: Piopio's sandbox can't start here (${sandboxUnavailable()}), and a confined conversation runs only in it.` }], details: {}, isError: true } as never;
				// A command that keeps running (05-build §9 TM4): the same confinement, started and left running.
				if (background && options.processes) {
					const confineIt = !outside && bridge.enabled() && !(process.platform !== "darwin" && sandboxUnavailable());
					if (confineIt && sandboxUnavailable()) return { content: [{ type: "text", text: `Nothing ran: Piopio's sandbox can't start on this Mac (${sandboxUnavailable()}).` }], details: {}, isError: true } as never;
					if (confineIt) await readNetwork();
					const commandLine = confineIt ? line(input.command, cwd) : input.command;
					return (await startInBackground(options.processes(), input.command, commandLine, cwd, { shell: shell(), ...(description ? { description } : {}) })) as never;
				}
				if (outside || !bridge.enabled()) return plain.execute(toolCallId, input as never, signal, onUpdate, ctx);
				const unavailable = sandboxUnavailable();
				if (unavailable) {
					// Elsewhere there may be none (a server's container without bubblewrap, the suites on Linux CI), and
					// refusing every command would only make the engine unusable there. On a Mac whose sandbox is broken, keep
					// stopping: running unsandboxed is not what the setting promised.
					if (process.platform !== "darwin") return plain.execute(toolCallId, input as never, signal, onUpdate, ctx);
					return { content: [{ type: "text", text: `Nothing ran: Piopio's sandbox can't start on this Mac (${unavailable}). Tell the user; they can turn the sandbox off in Settings › Approvals, or you can ask to run this with ${OUTSIDE_PROJECT}: true.` }], details: {}, isError: true } as never;
				}
				const net = await readNetwork();
				const startedAt = Date.now();
				const result = await confined.execute(toolCallId, input as never, signal, onUpdate, ctx);
				const content = (result as { content?: Content }).content;
				const text = content?.map((c) => c.text ?? "").join("") ?? "";
				const refused = net?.refusedSince(startedAt) ?? [];
				const hint = refused.length ? networkHint(refused, net?.off, net?.trial) : (result as { isError?: boolean }).isError ? sandboxHint(text, net !== undefined) : undefined;
				if (hint) return { ...result, content: [...(content ?? []), { type: "text", text: hint }] } as never;
				return result;
			},
		} as never);
		// What each write and edit was approved as, by call: decided in tool_call (this extension's hook runs before the
		// approvals extension's, both before the call runs), read once when it runs. No entry: confined.
		const planned = new Map<string, { confined: boolean; target: string }>();
		pi.on("tool_call", (event) => {
			if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
			const path = String((event.input as { path?: unknown }).path ?? "");
			const extra = bridge.extraRoots?.() ?? [];
			planned.set(event.toolCallId, { confined: confinesWrite(path, cwd, { extra }), target: writeTarget(path, cwd) });
			return undefined;
		});
		// edit and write (roadmap PAR12): their writes through the same profile, built for the folder they run in.
		const fileTool = (make: (at: string, ops?: ReturnType<typeof confinedFileOps>) => { execute: (...args: never[]) => unknown }) => ({
			...make(cwd),
			async execute(toolCallId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: never, ctx: never) {
				const path = String((params as { path?: unknown }).path ?? "");
				const extra = bridge.extraRoots?.() ?? [];
				const plan = planned.get(toolCallId);
				planned.delete(toolCallId);
				// Off, Full access, or no sandbox to have off macOS (the suites on Linux CI): as before, as bash does.
				if (!bridge.enabled() || (process.platform !== "darwin" && sandboxUnavailable())) return make(cwd).execute(toolCallId as never, params as never, signal as never, onUpdate, ctx);
				if (plan && !plan.confined) {
					if (writeTarget(path, cwd) !== plan.target) return { content: [{ type: "text", text: `Nothing was written: ${path} leads somewhere else than when it was approved (a symlink changed). Check the path and try again.` }], details: undefined, isError: true };
					return make(cwd, pinnedFileOps(plan.target)).execute(toolCallId as never, params as never, signal as never, onUpdate, ctx);
				}
				const unavailable = sandboxUnavailable();
				if (unavailable) return { content: [{ type: "text", text: `Nothing was written: Piopio's sandbox can't start on this Mac (${unavailable}). Tell the user; they can turn the sandbox off in Settings › Approvals.` }], details: undefined, isError: true };
				return make(cwd, confinedFileOps(sandboxProfile(cwd, { extra }))).execute(toolCallId as never, params as never, signal as never, onUpdate, ctx);
			},
		});
		pi.registerTool(fileTool((at, ops) => createWriteToolDefinition(at, ops ? { operations: ops } : {}) as never) as never);
		pi.registerTool(fileTool((at, ops) => createEditToolDefinition(at, ops ? { operations: ops } : {}) as never) as never);
	};
}
