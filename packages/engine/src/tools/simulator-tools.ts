/**
 * The iOS Simulator from a Build session (roadmap PAR9, docs/spec/52 SM7): build an iOS app, boot a simulator, install
 * and launch the app, open a link in it, look at its screen and read its log, over `xcrun simctl` and `xcodebuild`.
 * Taps and typing go through computer use (docs/spec/23) on the Simulator app, when it's on: there is no tap in simctl.
 *
 * Only for a Build session in a project that builds for iOS (`isIosProject`), on a Mac. `xcodebuild` runs the
 * project's own code (build phases, package plugins), so it runs confined like the session's commands (`wrap`, the
 * same `projectCommandLine` as the check after edits); the simctl calls run Apple's tools on Apple's simulators and go
 * straight from the engine (the sandbox would refuse LaunchServices, which `open -a Simulator` needs).
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { runCheck } from "@piopio/pi-extensions";
import { Type, type TSchema } from "typebox";
import { promptSection, type PromptEvent } from "./prompt-sections.js";
import { Android, ANDROID_KEYS, ANDROID_PREFIX, androidAppModule, androidSdk, isAndroidFolder, typable } from "./android.js";
import { simulatorHolds, type SimulatorHolds } from "./simulator-holds.js";
import { helperInput, keyFor, PRESS_KEYS, textRuns, type InputLink, type OpenInput } from "./simulator-input.js";

export type ExecResult = { code: number; stdout: string; stderr: string };
/** Runs a program with arguments, no shell; `env` adds to this process's environment, `input` is its stdin. Replaceable in tests. */
export type Exec = (file: string, args: readonly string[], options?: { signal?: AbortSignal; timeoutMs?: number; env?: Record<string, string>; input?: string }) => Promise<ExecResult>;
/** Runs a command line with a shell in a folder (xcodebuild). Replaceable in tests. */
export type RunLine = (commandLine: string, cwd: string, signal?: AbortSignal) => Promise<{ code: number | null; output: string; timedOut: boolean }>;

export type SimulatorOptions = {
	/** The project's folder. Passed here, not read from pi's context: coding agents' tool hosts have none. */
	cwd: string;
	/**
	 * The command line that runs `xcodebuild` confined like the session's commands. Without it there is no
	 * simulator_build: a coding agent builds with its own commands and hands the .app to simulator_run.
	 */
	wrap?: (command: string, cwd: string) => string;
	shell?: () => string;
	exec?: Exec;
	run?: RunLine;
	/**
	 * Pause after a launch or a link before the first picture; then pictures every 500 ms (or this, if shorter) until
	 * three in a row are the same, 10 s at most. A real first launch was still a blank screen after 1.5 s (68 S0).
	 */
	settleMs?: number;
	/**
	 * Where launched apps' stdout and stderr go. Under your home folder: the simulator doesn't create files in /tmp or
	 * /var/folders, which it maps to its own (68 S0).
	 */
	outputDir?: string;
	/**
	 * Touching the device (68 S3): a link to its `piopio-sim`. Default: the helper at `PIOPIO_SIM`. Without either, the
	 * tap, swipe, type and press tools aren't there and the agent uses computer use on the Simulator app.
	 */
	input?: OpenInput;
	/**
	 * The conversation (its ref id) the tools act for (68 PN6): it holds the simulator it starts or acts on, and
	 * another conversation's is refused. Without it nothing is held (tests, a host with one conversation).
	 */
	owner?: string;
	/** The holds to use; default the engine's (simulator-holds.ts). */
	holds?: SimulatorHolds;
	/** Android's emulators (68 S5). Default: the user's SDK, when there is one and `exec` isn't replaced; null: none. */
	android?: Android | null;
};

/** A JDK for Gradle: JAVA_HOME, else macOS's java_home, else Android Studio's or Homebrew's (68 AN3). */
async function javaHome(exec: Exec): Promise<string | undefined> {
	if (process.env.JAVA_HOME && existsSync(process.env.JAVA_HOME)) return process.env.JAVA_HOME;
	const r = await exec("/usr/libexec/java_home", [], { timeoutMs: 10_000 });
	if (r.code === 0 && r.stdout.trim()) return r.stdout.trim();
	const candidates = ["/Applications/Android Studio.app/Contents/jbr/Contents/Home", ...["openjdk@21", "openjdk@17", "openjdk"].map((k) => `/opt/homebrew/opt/${k}/libexec/openjdk.jdk/Contents/Home`)];
	return candidates.find((c) => existsSync(join(c, "bin", "java")));
}

/** The Xcode to touch the simulator with: DEVELOPER_DIR, else xcode-select's, else /Applications/Xcode.app (as build-app.sh). */
async function developerDir(exec: Exec): Promise<string | undefined> {
	if (process.env.DEVELOPER_DIR) return process.env.DEVELOPER_DIR;
	const r = await exec("xcode-select", ["-p"], { timeoutMs: 10_000 });
	const dir = r.code === 0 ? r.stdout.trim() : "";
	if (dir && !dir.startsWith("/Library/Developer/CommandLineTools")) return dir;
	return existsSync("/Applications/Xcode.app/Contents/Developer") ? "/Applications/Xcode.app/Contents/Developer" : dir || undefined;
}

/** The input a session gets: the one given, or the helper at PIOPIO_SIM. */
export function simulatorInput(options: SimulatorOptions): OpenInput | undefined {
	if (options.input) return options.input;
	const helper = process.env.PIOPIO_SIM;
	return helper ? helperInput(helper, () => developerDir(options.exec ?? defaultExec)) : undefined;
}

/** A PNG's width and height, from its header. */
export function pngSize(png: Buffer): { width: number; height: number } | undefined {
	if (png.length < 24 || png.toString("latin1", 12, 16) !== "IHDR") return undefined;
	return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

const BUILD_MS = 20 * 60_000;
const SIMCTL_MS = 3 * 60_000;
const LOG_LINES = 150;
const BUILD_LINES = 60;

const SECTION = `This project builds an app for the simulator, and you have it:
- simulator_build builds it for the simulator and says where the .app is; simulator_run starts the simulator if it's
  off, installs and launches it and shows its screen. Build, run, then look before you say a change works.
- simulator_screenshot shows the screen as it is now; simulator_logs with the bundle id reads what the app printed and
  logged (crashes too).
- simulator_open_url opens a link or a deep link in the simulator.
- Taps, swipes and typing aren't simctl's: with computer use on, act in the "Simulator" app (computer_see with
  image:true, then computer_press on a ref or computer_click on a point of that picture). Without it, say what to tap.`;

/** For a project that builds for tvOS (68 S2). */
const SECTION_TV = `
- It also builds for Apple TV: simulator_build and simulator_boot take platform "tvOS", and simulator_run puts a tvOS
  app on an Apple TV. An Apple TV isn't touched: simulator_press up, down, left and right move the focus, select
  presses what has it, menu goes back, play_pause and home are the remote's.`;
const SECTION_TV_NO_INPUT = `
- It also builds for Apple TV: simulator_build and simulator_boot take platform "tvOS", and simulator_run puts a tvOS
  app on an Apple TV. Its remote is the Simulator app's arrow keys, Return (select) and Esc (menu).`;

/** For a project that builds for Android (68 S5). */
const SECTION_ANDROID = `
- It builds for Android too: simulator_build with platform "Android" runs the project's ./gradlew and gives the APK;
  simulator_boot with platform "Android" starts an emulator (simulator_devices lists the virtual devices), and
  simulator_run installs and launches the APK. simulator_press also has back; simulator_type types plain ASCII only.`;

/** The section when Piopio can touch the device itself (68 S3). */
const SECTION_INPUT = `This project builds an app for the simulator, and you have it:
- simulator_build builds it for the simulator and says where the .app is; simulator_run starts the simulator if it's
  off, installs and launches it and shows its screen. Build, run, then look before you say a change works.
- simulator_tap, simulator_swipe, simulator_type and simulator_press use the app as a person would. Points are pixels
  of the last picture of that simulator you were shown; each comes back with a new picture. Tap a text field before
  you type in it. simulator_rotate turns the device, to check a layout in landscape.
- simulator_screenshot shows the screen as it is now; simulator_logs with the bundle id reads what the app printed and
  logged (crashes too).
- simulator_open_url opens a link or a deep link in the simulator.`;

/** A project that builds for a simulator (iOS or tvOS): an Xcode project, XcodeGen spec or package naming one, here or one folder down. */
export function isIosProject(cwd: string): boolean {
	return projectPlatforms(cwd).size > 0;
}

/** A simulator platform the tools build for and run on (68 PL1, PL2). */
export type Platform = "iOS" | "tvOS" | "Android";

/**
 * The simulator platforms a project builds for: iOS and tvOS, from an Xcode project's SDKROOT, an XcodeGen spec or a
 * package naming them, and Android, from a Gradle build with an app module, here or one folder down (68 PL2).
 */
export function projectPlatforms(cwd: string): Set<Platform> {
	const found = new Set<Platform>();
	for (const dir of [cwd, ...subfolders(cwd)]) {
		// A Gradle build with an app module: the app's own folder, or android/ in Flutter and React Native (68 PL2).
		if (isAndroidFolder(dir)) found.add("Android");
		for (const name of safeList(dir)) {
			const path = join(dir, name);
			const text = name.endsWith(".xcodeproj") ? readSmall(join(path, "project.pbxproj"), 4_000_000) : name === "project.yml" || name === "project.yaml" || name === "Package.swift" ? readSmall(path, 200_000) : "";
			if (!text) continue;
			if (name.endsWith(".xcodeproj")) {
				if (text.includes("SDKROOT = iphoneos")) found.add("iOS");
				if (text.includes("SDKROOT = appletvos")) found.add("tvOS");
			} else if (name === "Package.swift") {
				if (/\.iOS\s*\(/.test(text)) found.add("iOS");
				if (/\.tvOS\s*\(/.test(text)) found.add("tvOS");
			} else {
				if (/\biOS\b/.test(text)) found.add("iOS");
				if (/\btvOS\b/.test(text)) found.add("tvOS");
			}
		}
	}
	return found;
}

/** What xcodebuild builds: a workspace, a project or a package, here or one folder down (workspace first). */
export function findBuildable(cwd: string): { kind: "workspace" | "project" | "package"; path: string } | undefined {
	const found: { kind: "workspace" | "project" | "package"; path: string }[] = [];
	for (const dir of [cwd, ...subfolders(cwd)]) {
		for (const name of safeList(dir)) {
			if (name.endsWith(".xcworkspace")) found.push({ kind: "workspace", path: join(dir, name) });
			else if (name.endsWith(".xcodeproj")) found.push({ kind: "project", path: join(dir, name) });
			else if (name === "Package.swift") found.push({ kind: "package", path: dir });
		}
		if (found.length) break;
	}
	const order = { workspace: 0, project: 1, package: 2 } as const;
	return found.sort((a, b) => order[a.kind] - order[b.kind])[0];
}

/**
 * The schemes in `xcodebuild -list -json`'s output. Its warnings come first on the same output, and one names a thread
 * as `{number = 1, name = main}`: the JSON is the block from a line that is only `{` to the last line that is only `}`
 * (found on a real build, docs/spec/68 S0).
 */
export function listedSchemes(output: string): string[] {
	const lines = output.split("\n");
	const start = lines.findIndex((l) => l.trim() === "{");
	const end = lines.findLastIndex((l) => l.trim() === "}");
	const candidates = start >= 0 && end > start ? [lines.slice(start, end + 1).join("\n")] : [];
	// A single line of JSON (as tests and older Xcodes print it).
	candidates.push(...lines.filter((l) => l.trim().startsWith("{") && l.trim().endsWith("}")));
	for (const text of candidates) {
		try {
			const json = JSON.parse(text) as { workspace?: { schemes?: string[] }; project?: { schemes?: string[] } };
			const schemes = json.workspace?.schemes ?? json.project?.schemes;
			if (schemes) return schemes;
		} catch {
			/* the next one */
		}
	}
	return [];
}

/**
 * Whether two screenshots show the same screen, leaving out the status bar (its top 6 %): the signal dots move now
 * and then, and a picture waiting for a still screen waited 10 s for nothing (68 S0). PNG rows compared after
 * inflating; anything unreadable is compared byte for byte.
 */
export function sameScreen(a: Buffer, b: Buffer): boolean {
	if (a.equals(b)) return true;
	const read = (png: Buffer) => {
		let at = 8;
		let height = 0;
		const data: Buffer[] = [];
		while (at + 8 <= png.length) {
			const size = png.readUInt32BE(at);
			const type = png.toString("latin1", at + 4, at + 8);
			if (type === "IHDR") height = png.readUInt32BE(at + 12);
			if (type === "IDAT") data.push(png.subarray(at + 8, at + 8 + size));
			at += 12 + size;
		}
		const raw = inflateSync(Buffer.concat(data));
		return { height, raw, stride: height ? raw.length / height : 0 };
	};
	try {
		const x = read(a);
		const y = read(b);
		if (!x.height || x.height !== y.height || x.stride !== y.stride || !Number.isInteger(x.stride)) return false;
		const from = Math.ceil(x.height * 0.06) * x.stride;
		return x.raw.subarray(from).equals(y.raw.subarray(from));
	} catch {
		return false;
	}
}

export type Device = { udid: string; name: string; state: string; runtime: string; platform: string; version: number[] };

/** `simctl list -j devices available`, as a flat list, newest runtime first. */
export function parseDevices(json: string): Device[] {
	const data = JSON.parse(json) as { devices?: Record<string, { udid: string; name: string; state: string; isAvailable?: boolean }[]> };
	const out: Device[] = [];
	for (const [key, list] of Object.entries(data.devices ?? {})) {
		const m = /SimRuntime\.([A-Za-z]+)-([\d-]+)$/.exec(key);
		if (!m) continue;
		const version = m[2]!.split("-").map(Number);
		const platform = m[1]!;
		for (const d of list) if (d.isAvailable !== false) out.push({ udid: d.udid, name: d.name, state: d.state, platform, version, runtime: `${platform} ${version.join(".")}` });
	}
	return out.sort((a, b) => compareVersions(b.version, a.version));
}

/** The device asked for (a UDID or a name), or the booted one of the platform, or the newest (an iPhone on iOS). */
export function pickDevice(devices: readonly Device[], wanted?: string, platform: Platform = "iOS"): Device | undefined {
	const booted = (d: Device) => d.state === "Booted";
	if (wanted?.trim()) {
		const w = wanted.trim().toLowerCase();
		const matches = devices.filter((d) => d.udid.toLowerCase() === w || d.name.toLowerCase() === w);
		const loose = matches.length ? matches : devices.filter((d) => d.name.toLowerCase().includes(w));
		return loose.find(booted) ?? loose[0];
	}
	const same = devices.filter((d) => d.platform === platform);
	// An iPhone over an iPad; on tvOS, any Apple TV.
	return same.find(booted) ?? same.find((d) => platform !== "iOS" || d.name.startsWith("iPhone")) ?? same[0];
}

/** An Apple TV has no touch screen (68 TV3). */
/** simulator_rotate's words, as quarter turns counterclockwise (Android's Surface.ROTATION_*). */
const ROTATIONS: Record<string, number> = { portrait: 0, landscape: 1, landscape_left: 1, upside_down: 2, landscape_right: 3 };
const ORIENTATION_WORDS = ["portrait", "landscape (turned left)", "upside down", "landscape (turned right)"];

const NO_TOUCH = "An Apple TV isn't touched: move the focus with simulator_press up, down, left or right, and select with select.";

/** A platform the model named: "tvOS", "tvos", "Apple TV"… */
function asPlatform(value: string | undefined): Platform | undefined {
	if (!value?.trim()) return undefined;
	return /android/i.test(value) ? "Android" : /tv/i.test(value) ? "tvOS" : /ios|iphone|ipad/i.test(value) ? "iOS" : undefined;
}

/** Single quotes for a shell. */
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function compareVersions(a: readonly number[], b: readonly number[]): number {
	for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
	return 0;
}

function safeList(dir: string): string[] {
	try {
		return readdirSync(dir);
	} catch {
		return [];
	}
}

function subfolders(cwd: string): string[] {
	return safeList(cwd)
		.filter((n) => !n.startsWith(".") && n !== "node_modules" && n !== "build" && n !== "DerivedData" && !n.includes("."))
		.map((n) => join(cwd, n))
		.filter((p) => {
			try {
				return statSync(p).isDirectory();
			} catch {
				return false;
			}
		});
}

function readSmall(path: string, max: number): string {
	try {
		if (statSync(path).size > max) return "";
		return readFileSync(path, "utf8");
	} catch {
		return "";
	}
}

const defaultExec: Exec = (file, args, options = {}) =>
	new Promise((done) => {
		const child = execFile(file, [...args], { maxBuffer: 32 * 1024 * 1024, timeout: options.timeoutMs ?? SIMCTL_MS, ...(options.signal ? { signal: options.signal } : {}), ...(options.env ? { env: { ...process.env, ...options.env } } : {}) }, (error, stdout, stderr) => {
			const code = error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1) : 0;
			done({ code, stdout: String(stdout), stderr: String(stderr) || (error && code !== 0 && !stderr ? error.message : "") });
		});
		if (options.input !== undefined) child.stdin?.end(options.input);
	});

/** Shuts a simulator or an Android emulator down, for a hold that ends (68 PN7). */
export const shutDownSimulator = async (udid: string): Promise<void> => {
	if (udid.startsWith(ANDROID_PREFIX)) {
		const sdk = androidSdk();
		if (sdk) await new Android(sdk, defaultExec).shutDown(udid.slice(ANDROID_PREFIX.length));
		return;
	}
	await defaultExec("xcrun", ["simctl", "shutdown", udid]);
};

const lastLines = (text: string, n: number) => text.split("\n").filter((l) => l.trim()).slice(-n).join("\n");

type Content = ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
type Result = { content: Content; details: Record<string, unknown>; isError?: boolean };
const text = (t: string, details: Record<string, unknown> = {}): Result => ({ content: [{ type: "text", text: t }], details });
const fail = (t: string, details: Record<string, unknown> = {}): Result => ({ ...text(t, details), isError: true });

/** The tools, over `exec` and `run`; the extension below registers them. Exported for tests. */
export function simulatorTools(options: SimulatorOptions) {
	const exec = options.exec ?? defaultExec;
	const run: RunLine = options.run ?? ((line, cwd, signal) => runCheck(line, cwd, options.shell?.() ?? process.env.SHELL ?? "/bin/sh", signal, BUILD_MS));
	const settle = options.settleMs ?? 1_500;
	const simctl = (args: string[], signal?: AbortSignal, timeoutMs?: number) => exec("xcrun", ["simctl", ...args], { ...(signal ? { signal } : {}), ...(timeoutMs ? { timeoutMs } : {}) });

	const android = options.android === undefined ? (options.exec ? undefined : (() => {
		const sdk = androidSdk();
		return sdk ? new Android(sdk, exec) : undefined;
	})()) : options.android ?? undefined;

	/** Xcode's simulators and Android's virtual devices, in one list (68 PL1). */
	const devices = async (signal?: AbortSignal): Promise<Device[] | string> => {
		const r = await simctl(["list", "-j", "devices", "available"], signal);
		let apple: Device[] | string;
		if (r.code !== 0) apple = `Couldn't list the simulators (${lastLines(r.stderr || r.stdout, 5) || `exit ${r.code}`}). Is Xcode installed, with an iOS simulator runtime (Xcode › Settings › Components)?`;
		else {
			try {
				apple = parseDevices(r.stdout);
			} catch {
				apple = "simctl's list of simulators couldn't be read.";
			}
		}
		const droids: Device[] = android
			? (await android.devices(signal).catch(() => [])).map((a) => ({ udid: ANDROID_PREFIX + a.avd, name: a.name, state: a.serial ? "Booted" : "Shutdown", runtime: `Android${a.api ? ` ${a.api}` : ""}`, platform: "Android", version: [a.api ?? 0] }))
			: [];
		if (typeof apple === "string") return droids.length ? droids : apple;
		return [...apple, ...droids];
	};
	const avd = (d: Device) => d.udid.slice(ANDROID_PREFIX.length);
	/** A running Android device's serial (emulator-5554), or why there's none. */
	const serial = (d: Device): string => android?.serial(avd(d)) ?? "";

	const owner = options.owner;
	const holds = owner ? (options.holds ?? simulatorHolds(async (udid) => (udid.startsWith(ANDROID_PREFIX) ? android?.shutDown(udid.slice(ANDROID_PREFIX.length)) : void (await simctl(["shutdown", udid]))))) : undefined;
	/** Another conversation holds it (68 PN6). */
	const heldElsewhere = (udid: string) => {
		const h = holds?.holder(udid);
		return h !== undefined && h.owner !== owner;
	};

	/** The platform when nothing says which: iOS if the project builds for it, else tvOS (68 TV2). */
	let platforms: Set<Platform> | undefined;
	const defaultPlatform = (): Platform => {
		platforms ??= projectPlatforms(options.cwd);
		return platforms.has("iOS") || platforms.size === 0 ? "iOS" : platforms.has("tvOS") ? "tvOS" : "Android";
	};
	const kind = (platform: Platform) => (platform === "tvOS" ? "Apple TV" : platform === "Android" ? "Android" : "iPhone");

	/**
	 * The device for a call, or why there's none. Unnamed: the one this conversation holds (of `platform`, when the call
	 * needs one), else a free one of `platform` or the project's. A device another conversation holds is refused for
	 * acting (`acts`), and can still be looked at.
	 */
	const device = async (wanted: string | undefined, signal?: AbortSignal, acts = false, platform?: Platform): Promise<Device | string> => {
		const list = await devices(signal);
		if (typeof list === "string") return list;
		if (list.length === 0) return "There are no simulators on this Mac. Install an iOS simulator runtime in Xcode › Settings › Components, then try again.";
		const want = platform ?? defaultPlatform();
		if (holds && owner && !wanted?.trim()) {
			const mine = holds.held(owner).flatMap((h) => list.filter((d) => d.udid === h.udid && (!platform || d.platform === platform)));
			const pick = mine.find((d) => d.state === "Booted") ?? mine[0] ?? pickDevice(list.filter((d) => !heldElsewhere(d.udid)), undefined, want);
			if (pick) return pick;
			if (acts && list.some((d) => d.platform === want)) return `Every ${kind(want)} simulator is in use by another conversation. Ask the user which one to use, or add another in Xcode › Settings › Components.`;
		}
		const d = pickDevice(list, wanted, want);
		if (!d && !wanted?.trim()) {
			if (want === "Android") return android ? "There's no Android virtual device yet. Create one in Android Studio › Device Manager, then try again." : "There's no Android SDK on this Mac. Install Android Studio, then create a virtual device in its Device Manager.";
			return `There's no ${kind(want)} simulator on this Mac. Add a ${want} simulator runtime in Xcode › Settings › Components.`;
		}
		if (!d) return `No simulator called "${wanted}". simulator_devices lists them.`;
		if (acts && heldElsewhere(d.udid)) return `${d.name} is in use by another conversation. Use another one (simulator_devices lists them), or ask the user.`;
		return d;
	};

	const booted = async (wanted: string | undefined, signal?: AbortSignal, acts = false, platform?: Platform): Promise<Device | string> => {
		const d = await device(wanted, signal, acts, platform);
		if (typeof d === "string") return d;
		return d.state === "Booted" ? d : `${d.name} isn't running. Start it with simulator_boot first.`;
	};

	/**
	 * Starts a device that's off and waits until it runs apps: the emulator, or simctl's bootstatus and Simulator's window,
	 * so you can watch and computer use can act in it. Why it didn't start, or nothing.
	 */
	const start = async (d: Device, signal?: AbortSignal): Promise<string | undefined> => {
		if (d.platform === "Android") {
			if (!android) return "There's no Android SDK on this Mac.";
			const booted = await android.boot(avd(d), signal);
			return typeof booted === "string" ? undefined : booted.error;
		}
		// bootstatus -b boots it if it's off and waits until it can run apps.
		const r = await simctl(["bootstatus", d.udid, "-b"], signal, SIMCTL_MS);
		if (r.code !== 0) return `${d.name} didn't start: ${lastLines(r.stderr || r.stdout, 8) || `exit ${r.code}`}`;
		await exec("open", ["-a", "Simulator", "--args", "-CurrentDeviceUDID", d.udid], { ...(signal ? { signal } : {}), timeoutMs: 30_000 });
		return undefined;
	};

	/**
	 * The device to run an app or open a link on, started first when it's off (68 §4.17): an agent that ran before it
	 * booted got a failed step for nothing. `started`: Piopio started it, so the conversation's hold shuts it down after.
	 */
	const running = async (d: Device, signal?: AbortSignal): Promise<{ d: Device; started: boolean } | string> => {
		if (d.state === "Booted") return { d, started: false };
		const failed = await start(d, signal);
		return failed ?? { d, started: true };
	};

	/** This conversation holds the device now; `started`: Piopio started it for it, so it shuts it down after (PN7). */
	const hold = (d: Device, started = false) => {
		if (holds && owner) holds.take(d.udid, d.name, owner, started);
	};

	/** The screen as it is, at full size. */
	const capture = async (d: Device, signal?: AbortSignal): Promise<Buffer | string> => {
		const dir = mkdtempSync(join(tmpdir(), "piopio-sim-"));
		const file = join(dir, "screen.png");
		try {
			if (d.platform === "Android") {
				const failed = android ? await android.screenshot(serial(d), file, signal) : "no Android SDK";
				if (failed || !existsSync(file)) return `Couldn't take a picture of ${d.name}: ${failed ?? "no picture"}`;
				return readFileSync(file);
			}
			const r = await simctl(["io", d.udid, "screenshot", "--type=png", file], signal);
			if (r.code !== 0 || !existsSync(file)) return `Couldn't take a picture of ${d.name}: ${lastLines(r.stderr || r.stdout, 5) || `exit ${r.code}`}`;
			return readFileSync(file);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};

	/** A phone's screen is about 1200 × 2600: smaller is as readable to a model and costs a third. */
	/**
	 * The size of the last picture of each device the model was shown, in its own pixels: simulator_tap's points are
	 * in it. Kept for the engine's life.
	 */
	const pictures = new Map<string, { width: number; height: number }>();

	const shrink = async (d: Device, png: Buffer, signal?: AbortSignal): Promise<{ data: string; mimeType: string }> => {
		const dir = mkdtempSync(join(tmpdir(), "piopio-sim-"));
		const file = join(dir, "screen.png");
		try {
			writeFileSync(file, png);
			await exec("sips", ["-Z", "1400", file], { ...(signal ? { signal } : {}), timeoutMs: 30_000 });
			const small = readFileSync(file);
			const size = pngSize(small);
			if (size) pictures.set(d.udid, size);
			return { data: small.toString("base64"), mimeType: "image/png" };
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};

	const screenshot = async (d: Device, signal?: AbortSignal): Promise<{ data: string; mimeType: string } | string> => {
		const png = await capture(d, signal);
		return typeof png === "string" ? png : shrink(d, png, signal);
	};

	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

	/** After a launch, a link or a boot: the picture once the screen has stopped changing. */
	const withPicture = async (d: Device, message: string, signal?: AbortSignal, first = settle): Promise<Result> => {
		await sleep(first);
		const every = Math.min(500, settle);
		const until = Date.now() + 8_500;
		let last = await capture(d, signal);
		let same = 0;
		while (typeof last !== "string" && same < 2 && Date.now() < until && !signal?.aborted) {
			await sleep(every);
			const next = await capture(d, signal);
			if (typeof next === "string") {
				last = next;
				break;
			}
			same = sameScreen(next, last) ? same + 1 : 0;
			last = next;
		}
		if (typeof last === "string") return text(`${message}\n(${last})`, { device: d.name });
		const shot = await shrink(d, last, signal);
		const moving = same < 2 ? "\n(The screen was still changing when this picture was taken; look again with simulator_screenshot.)" : "";
		return { content: [{ type: "text", text: message + moving }, { type: "image", data: shot.data, mimeType: shot.mimeType }], details: { device: d.name } };
	};

	/** Where a launched app's stdout and stderr go, so simulator_logs can show its prints. */
	const output = (d: Device, bundle: string) => {
		const dir = options.outputDir ?? join(homedir(), "Library", "Caches", "Piopio", "simulator-output");
		const name = `${d.udid}-${bundle.replace(/[^\w.-]/g, "_")}`;
		return { dir, out: join(dir, `${name}.out.txt`), err: join(dir, `${name}.err.txt`) };
	};

	const plist = async (path: string, key: string, signal?: AbortSignal): Promise<string | undefined> => {
		const r = await exec("plutil", ["-extract", key, "raw", "-o", "-", path], { ...(signal ? { signal } : {}), timeoutMs: 10_000 });
		return r.code === 0 ? r.stdout.trim() || undefined : undefined;
	};

	const derivedData = (buildable: string) => join(tmpdir(), "piopio-simulator", createHash("sha1").update(buildable).digest("hex").slice(0, 12));

	const input = simulatorInput(options);

	/** "Tapped “Add a bird” at 322, 350 on iPhone 18 Pro." — the words under the point, when there were any. */
	const tapped = (p: { x: number; y: number }, d: Device, hit: string | undefined): string => {
		const words = hit?.replace(/\s+/g, " ").trim();
		const named = words ? `“${words.length > 40 ? `${words.slice(0, 39)}…` : words}” at ` : "at ";
		return `Tapped ${named}${Math.round(p.x)}, ${Math.round(p.y)} on ${d.name}.`;
	};

	/**
	 * A touch or a key on a running device, then the picture once the screen settles. `at` turns a point of the last
	 * picture the model saw into fractions of the screen; with no picture yet, it takes one to learn the size.
	 */
	const act = async (
		wanted: string | undefined,
		signal: AbortSignal | undefined,
		does: (d: Device, link: InputLink, at: (x: number, y: number) => Promise<{ x: string; y: string } | string>) => Promise<string>,
		firstMs = 300,
		droid?: (d: Device, serial: string, at: (x: number, y: number) => Promise<{ x: string; y: string } | string>) => Promise<string>,
	): Promise<Result> => {
		const d = await booted(wanted, signal, true);
		if (typeof d === "string") return fail(d);
		// Android touches through adb's input, with no helper (68 AN5).
		const link: InputLink | string = d.platform === "Android" ? { size: { width: 0, height: 0 }, mode: "adb", send: async () => "not used" } : !input ? "Piopio can't touch the simulator here: piopio-sim, which comes with Piopio.app, isn't available." : await input(d.udid, signal);
		if (typeof link === "string") return fail(`${link} With computer use on, act in the Simulator app instead.`);
		const at = async (x: number, y: number): Promise<{ x: string; y: string } | string> => {
			if (!Number.isFinite(x) || !Number.isFinite(y)) return "Give the point as numbers: pixels of the last picture.";
			let size = pictures.get(d.udid);
			if (!size) {
				const shot = await screenshot(d, signal);
				if (typeof shot === "string") return shot;
				size = pictures.get(d.udid);
			}
			if (!size) return "Couldn't tell the size of the picture; look with simulator_screenshot first.";
			if (x < 0 || y < 0 || x > size.width || y > size.height) return `${Math.round(x)}, ${Math.round(y)} is outside the last picture, which is ${size.width} × ${size.height}.`;
			return { x: (x / size.width).toFixed(5), y: (y / size.height).toFixed(5) };
		};
		const said = d.platform === "Android" ? (droid ? await droid(d, serial(d), at) : "That isn't something an Android emulator can do here.") : await does(d, link, at);
		// A refusal or a failure comes back as it is; what was done comes back with the screen after it.
		if (!/^(Tapped|Swiped|Typed|Pressed|Turned) /.test(said)) return fail(said, { device: d.name });
		hold(d);
		return withPicture(d, said, signal, firstMs);
	};

	/** The Gradle build of the app module, confined like the session's commands (68 AN3): the APK and its package. */
	const buildAndroid = async (configuration: string | undefined, signal?: AbortSignal): Promise<Result> => {
		if (!android) return fail("There's no Android SDK on this Mac. Install Android Studio, or set ANDROID_HOME.");
		const dir = [options.cwd, ...subfolders(options.cwd)].find(isAndroidFolder);
		if (!dir) return fail("No Gradle build with an Android app module here or one folder down.");
		if (!existsSync(join(dir, "gradlew"))) return fail(`${dir} has no Gradle wrapper (gradlew). Add one (gradle wrapper) so the build uses the project's own Gradle.`);
		const module = androidAppModule(dir);
		if (!module) return fail("No module applies com.android.application.");
		const jdk = await javaHome(exec);
		if (!jdk) return fail("Gradle needs a JDK, and there's none on this Mac. Android Studio brings one, or set JAVA_HOME.");
		const variant = /release/i.test(configuration ?? "") ? "Release" : "Debug";
		const started = Date.now();
		// Gradle's and Android's own homes in the sandbox's cache, not ~/.gradle and ~/.android: Gradle keeps native
		// libraries there that any later Gradle loads unconfined, so the sandbox doesn't let a command write them (sandbox.ts
		// HOME_CACHES, audit H-7). Confined builds share this one; your own Gradle keeps yours (68 S5).
		const homes = join(homedir(), "Library", "Caches", "Piopio", "sandbox");
		const built = await run(projectLine(["env", `JAVA_HOME=${jdk}`, `ANDROID_HOME=${android.sdk.root}`, `GRADLE_USER_HOME=${join(homes, "gradle")}`, `ANDROID_USER_HOME=${join(homes, "android")}`, "./gradlew", "--no-daemon", "--console=plain", `:${module}:assemble${variant}`]), dir, signal);
		const seconds = Math.round((Date.now() - started) / 1000);
		if (built.timedOut) return fail(`The build ran over ${BUILD_MS / 60_000} minutes and was stopped.\n${lastLines(built.output, BUILD_LINES)}`);
		if (built.code !== 0) {
			// Gradle's own explanation (between "What went wrong" and "Try"), and the compiler's errors.
			const lines = built.output.split("\n");
			const from = lines.findIndex((l) => l.includes("What went wrong"));
			const to = lines.findIndex((l, i) => i > from && l.startsWith("* Try"));
			const wrong = from >= 0 ? lines.slice(from, to > from ? to : from + 20).filter((l) => l.trim()) : [];
			const errors = [...lines.filter((l) => /^e: |error:/.test(l)).slice(0, 20), ...wrong].slice(0, 40);
			return fail(`The build failed (${seconds} s, :${module}:assemble${variant}).\n${errors.length ? errors.join("\n") : lastLines(built.output, BUILD_LINES)}`);
		}
		const out = join(dir, module, "build", "outputs", "apk", variant.toLowerCase());
		const apk = safeList(out).filter((n) => n.endsWith(".apk")).map((n) => join(out, n)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
		if (!apk) return text(`Built :${module} in ${seconds} s, but found no APK in ${out}.`);
		const pkg = await android.packageOf(apk, signal);
		return text(`Built :${module} in ${seconds} s.\nApp: ${apk}${pkg ? `\nPackage: ${pkg}` : ""}\nRun it with simulator_run.`, { app: apk, ...(pkg ? { bundleId: pkg } : {}) });
	};

	/** Installs an APK (when given) on the running Android device and launches it (68 AN5). */
	const runAndroid = async (p: { app?: string; bundle_id?: string; device?: string }, signal?: AbortSignal): Promise<Result> => {
		if (!android) return fail("There's no Android SDK on this Mac.");
		const picked = await device(p.device, signal, true, "Android");
		if (typeof picked === "string") return fail(picked);
		const on = await running(picked, signal);
		if (typeof on === "string") return fail(on);
		const { d, started } = on;
		let pkg = p.bundle_id?.trim();
		if (p.app) {
			const apk = isAbsolute(p.app) ? p.app : resolve(options.cwd, p.app);
			if (!existsSync(apk)) return fail(`${apk} isn't there.`);
			const failed = await android.install(serial(d), apk, signal);
			if (failed) return fail(`Couldn't install it on ${d.name}: ${failed}`);
			pkg ??= await android.packageOf(apk, signal);
			if (!pkg) return fail("Installed, but its package couldn't be read; launch it with bundle_id.");
		}
		const failed = await android.launchApp(serial(d), pkg!, signal);
		if (failed) return fail(`${pkg} didn't launch on ${d.name}: ${failed}`);
		hold(d, started);
		return withPicture(d, `${started ? `Started ${d.name}. ` : ""}${pkg} is running on ${d.name}.`, signal);
	};

	const tools = {
		async simulator_devices(_p: Record<string, never>, signal?: AbortSignal): Promise<Result> {
			const list = await devices(signal);
			if (typeof list === "string") return fail(list);
			if (list.length === 0) return fail("There are no simulators on this Mac. Install an iOS simulator runtime in Xcode › Settings › Components.");
			const whose = (d: Device) => {
				const h = holds?.holder(d.udid);
				return !h ? "" : h.owner === owner ? " · yours" : " · in use by another conversation";
			};
			const lines = list.slice(0, 40).map((d) => `${d.state === "Booted" ? "● " : "  "}${d.name} · ${d.runtime} · ${d.udid}${d.state === "Booted" ? " (running)" : ""}${whose(d)}`);
			return text(`${lines.join("\n")}${list.length > 40 ? `\n… and ${list.length - 40} more` : ""}`, { count: list.length });
		},

		async simulator_boot(p: { device?: string; platform?: string }, signal?: AbortSignal): Promise<Result> {
			const d = await device(p.device, signal, true, asPlatform(p.platform));
			if (typeof d === "string") return fail(d);
			const failed = await start(d, signal);
			if (failed) return fail(failed, { device: d.name });
			// Off before: Piopio started it for this conversation, and shuts it down when the conversation lets go.
			hold(d, d.state !== "Booted");
			return withPicture(d, `${d.name} (${d.runtime}) is running.`, signal);
		},

		async simulator_build(p: { scheme?: string; configuration?: string; device?: string; platform?: string }, signal?: AbortSignal): Promise<Result> {
			if (!options.wrap) return fail("Build with your own commands here, then pass the .app or .apk to simulator_run.");
			const asked = asPlatform(p.platform) ?? (p.device?.trim() ? await device(p.device, signal).then((d) => (typeof d === "string" ? undefined : (d.platform as Platform))) : undefined);
			if ((asked ?? defaultPlatform()) === "Android") return buildAndroid(p.configuration, signal);
			const buildable = findBuildable(options.cwd);
			if (!buildable) return fail("No Xcode project, workspace or Package.swift here or one folder down.");
			const dir = buildable.kind === "package" ? buildable.path : dirname(buildable.path);
			const container = buildable.kind === "workspace" ? ["-workspace", buildable.path] : buildable.kind === "project" ? ["-project", buildable.path] : [];
			let scheme = p.scheme?.trim();
			if (!scheme) {
				const listed = await run(projectLine(["xcodebuild", "-list", "-json", ...container]), dir, signal);
				const schemes = listedSchemes(listed.output);
				const name = basename(buildable.path).replace(/\.(xcworkspace|xcodeproj)$/, "");
				scheme = schemes.length === 1 ? schemes[0] : schemes.find((s) => s === name);
				if (!scheme) return fail(schemes.length ? `Pick a scheme: ${schemes.join(", ")}.` : `xcodebuild couldn't list the schemes: ${lastLines(listed.output, 10)}`);
			}
			const configuration = p.configuration?.trim() || "Debug";
			const target = p.device ? await device(p.device, signal) : undefined;
			if (typeof target === "string") return fail(target);
			// tvOS when asked, when the device is an Apple TV, or when the project builds for nothing else (68 TV1).
			const platform: Platform = asPlatform(p.platform) ?? (target?.platform === "tvOS" ? "tvOS" : target ? "iOS" : defaultPlatform());
			const destination = target ? `platform=${platform} Simulator,id=${target.udid}` : `generic/platform=${platform} Simulator`;
			const data = derivedData(buildable.path);
			const args = ["xcodebuild", ...container, "-scheme", scheme, "-configuration", configuration, "-destination", destination, "-derivedDataPath", data, "build"];
			const started = Date.now();
			const built = await run(projectLine(args), dir, signal);
			const seconds = Math.round((Date.now() - started) / 1000);
			if (built.timedOut) return fail(`The build ran over ${BUILD_MS / 60_000} minutes and was stopped.\n${lastLines(built.output, BUILD_LINES)}`);
			if (built.code !== 0) {
				const errors = built.output.split("\n").filter((l) => /\berror:/.test(l)).slice(0, 30);
				return fail(`The build failed (${seconds} s, scheme ${scheme}).\n${errors.length ? errors.join("\n") : lastLines(built.output, BUILD_LINES)}`, { scheme });
			}
			const products = join(data, "Build", "Products", `${configuration}-${platform === "tvOS" ? "appletvsimulator" : "iphonesimulator"}`);
			const apps = safeList(products)
				.filter((n) => n.endsWith(".app"))
				.map((n) => join(products, n))
				.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
			const app = apps.find((a) => basename(a, ".app") === scheme) ?? apps[0];
			if (!app) return text(`Built ${scheme} in ${seconds} s, but it made no .app (a library or a test target?).`, { scheme });
			const bundle = await plist(join(app, "Info.plist"), "CFBundleIdentifier", signal);
			return text(`Built ${scheme} in ${seconds} s.\nApp: ${app}${bundle ? `\nBundle id: ${bundle}` : ""}\nRun it with simulator_run.`, { scheme, app, ...(bundle ? { bundleId: bundle } : {}) });
		},

		async simulator_run(p: { app?: string; bundle_id?: string; device?: string }, signal?: AbortSignal): Promise<Result> {
			if (!p.app && !p.bundle_id) return fail("Give the .app or .apk to install (from simulator_build) or the bundle id or package of an app already installed.");
			if (p.app?.endsWith(".apk") || (!p.app && p.device && /android|pixel|emulator/i.test(p.device))) return runAndroid(p, signal);
			// An Apple TV for a tvOS app, an iPhone for an iOS one (its Info.plist's DTPlatformName, 68 TV2).
			const given = p.app ? (isAbsolute(p.app) ? p.app : resolve(options.cwd, p.app)) : undefined;
			const built = given && existsSync(join(given, "Info.plist")) ? await plist(join(given, "Info.plist"), "DTPlatformName", signal) : undefined;
			const picked = await device(p.device, signal, true, built ? (/appletv/i.test(built) ? "tvOS" : "iOS") : undefined);
			if (typeof picked === "string") return fail(picked);
			if (picked.platform === "Android") return runAndroid(p, signal);
			const on = await running(picked, signal);
			if (typeof on === "string") return fail(on);
			const { d, started } = on;
			let bundle = p.bundle_id?.trim();
			if (p.app) {
				const app = isAbsolute(p.app) ? p.app : resolve(options.cwd, p.app);
				if (!existsSync(join(app, "Info.plist"))) return fail(`${app} isn't an app (no Info.plist).`);
				const installed = await simctl(["install", d.udid, app], signal);
				if (installed.code !== 0) return fail(`Couldn't install it on ${d.name}: ${lastLines(installed.stderr || installed.stdout, 8)}`);
				bundle ??= await plist(join(app, "Info.plist"), "CFBundleIdentifier", signal);
				if (!bundle) return fail("Installed, but its bundle id couldn't be read; launch it with bundle_id.");
			}
			// Its stdout and stderr to files simulator_logs reads; unbuffered, so a print shows before the app quits.
			const files = output(d, bundle!);
			mkdirSync(files.dir, { recursive: true });
			// simctl adds to the files: this launch's output only.
			for (const file of [files.out, files.err]) rmSync(file, { force: true });
			const launched = await exec("xcrun", ["simctl", "launch", "--terminate-running-process", `--stdout=${files.out}`, `--stderr=${files.err}`, d.udid, bundle!], {
				...(signal ? { signal } : {}),
				env: { SIMCTL_CHILD_NSUnbufferedIO: "YES" },
			});
			if (launched.code !== 0) return fail(`${bundle} didn't launch on ${d.name}: ${lastLines(launched.stderr || launched.stdout, 8)}`);
			hold(d, started);
			return withPicture(d, `${started ? `Started ${d.name}. ` : ""}${bundle} is running on ${d.name}.`, signal);
		},

		async simulator_open_url(p: { url: string; device?: string }, signal?: AbortSignal): Promise<Result> {
			const d = await booted(p.device, signal, true);
			if (typeof d === "string") return fail(d);
			if (d.platform === "Android") {
				const failed = await android!.openUrl(serial(d), p.url, signal);
				if (failed) return fail(`Couldn't open it on ${d.name}: ${failed}`);
				hold(d);
				return withPicture(d, `Opened ${p.url} on ${d.name}.`, signal);
			}
			const r = await simctl(["openurl", d.udid, p.url], signal);
			if (r.code !== 0) return fail(`Couldn't open it on ${d.name}: ${lastLines(r.stderr || r.stdout, 8)}`);
			hold(d);
			return withPicture(d, `Opened ${p.url} on ${d.name}.`, signal);
		},

		async simulator_tap(p: { x: number; y: number; device?: string }, signal?: AbortSignal): Promise<Result> {
			return act(p.device, signal, async (d, link, at) => {
				if (d.platform === "tvOS") return NO_TOUCH;
				const point = await at(p.x, p.y);
				if (typeof point === "string") return point;
				// What's there before the touch changes it: the words a person would see under their finger.
				const said = await link.send(`describe ${point.x} ${point.y}`, signal);
				const hit = said?.startsWith("text ") ? said.slice(5) : undefined;
				return (await link.send(`tap ${point.x} ${point.y}`, signal)) ?? tapped(p, d, hit);
			}, 300, async (d, serial, at) => {
				const point = await at(p.x, p.y);
				if (typeof point === "string") return point;
				const hit = await android!.describe(serial, Number(point.x), Number(point.y), signal).catch(() => undefined);
				return (await android!.tap(serial, Number(point.x), Number(point.y), signal)) ?? tapped(p, d, hit);
			});
		},

		async simulator_swipe(p: { from_x: number; from_y: number; to_x: number; to_y: number; duration_ms?: number; device?: string }, signal?: AbortSignal): Promise<Result> {
			return act(p.device, signal, async (d, link, at) => {
				if (d.platform === "tvOS") return NO_TOUCH;
				const from = await at(p.from_x, p.from_y);
				if (typeof from === "string") return from;
				const to = await at(p.to_x, p.to_y);
				if (typeof to === "string") return to;
				const ms = Math.min(5_000, Math.max(100, Math.round(p.duration_ms ?? 300)));
				return (await link.send(`swipe ${from.x} ${from.y} ${to.x} ${to.y} ${ms}`, signal)) ?? `Swiped on ${d.name}.`;
			}, 300, async (d, serial, at) => {
				const from = await at(p.from_x, p.from_y);
				if (typeof from === "string") return from;
				const to = await at(p.to_x, p.to_y);
				if (typeof to === "string") return to;
				const ms = Math.min(5_000, Math.max(100, Math.round(p.duration_ms ?? 300)));
				return (await android!.swipe(serial, Number(from.x), Number(from.y), Number(to.x), Number(to.y), ms, signal)) ?? `Swiped on ${d.name}.`;
			});
		},

		async simulator_type(p: { text: string; device?: string }, signal?: AbortSignal): Promise<Result> {
			if (!p.text) return fail("Nothing to type.");
			if (p.text.length > 2_000) return fail("That's more than 2,000 characters; type it in parts.");
			return act(p.device, signal, async (d, link) => {
				for (const run of textRuns(p.text)) {
					if (run.typed) {
						for (const char of run.text) {
							const k = keyFor(char)!;
							const failed = await link.send(`key ${k.usage}${k.shift ? " shift" : ""}`, signal);
							if (failed) return failed;
						}
						continue;
					}
					// Symbols and letters keyboards place differently, emoji, accents: pasted, with ⌘V. simctl reads its stdin in
					// the locale's encoding, MacRoman without one (an engine the app starts has none): UTF-8 said out loud (68 S3).
					const copied = await exec("xcrun", ["simctl", "pbcopy", d.udid], { ...(signal ? { signal } : {}), input: run.text, env: { LC_ALL: "en_US.UTF-8" }, timeoutMs: 15_000 });
					if (copied.code !== 0) return `Couldn't put the text on the simulator's clipboard: ${lastLines(copied.stderr || copied.stdout, 3)}`;
					const failed = await link.send("key 25 command", signal);
					if (failed) return failed;
					// iOS pastes a moment later: keys typed straight after would land before the pasted text.
					await sleep(400);
				}
				return `Typed ${p.text.length} character${p.text.length === 1 ? "" : "s"} on ${d.name}.`;
			}, 500, async (d, serial) => {
				// adb's input types plain ASCII only (68 AN5): anything else is said, not mangled.
				if (!p.text.split("\n").every(typable)) return "Android's input can type only ASCII letters, digits, spaces and . , @ _ + - : / ? = !. Type the rest some other way, or ask the user.";
				return (await android!.type(serial, p.text, signal)) ?? `Typed ${p.text.length} character${p.text.length === 1 ? "" : "s"} on ${d.name}.`;
			});
		},

		async simulator_press(p: { key: string; device?: string }, signal?: AbortSignal): Promise<Result> {
			const name = p.key?.trim().toLowerCase() ?? "";
			const key = PRESS_KEYS[name];
			if (!key && ANDROID_KEYS[name] === undefined) return fail(`No key called "${p.key}". simulator_press knows ${[...new Set([...Object.keys(PRESS_KEYS), ...Object.keys(ANDROID_KEYS)])].join(", ")}.`);
			return act(p.device, signal, async (d, link) => {
				if (!key) return `No key called "${p.key}" on ${d.name}. It knows ${Object.keys(PRESS_KEYS).join(", ")}.`;
				const failed = await link.send("button" in key ? `button ${key.button}` : `key ${key.usage}`, signal);
				return failed ?? `Pressed ${p.key} on ${d.name}.`;
			}, 300, async (d, serial) => {
				const code = ANDROID_KEYS[name];
				if (code === undefined) return `No key called "${p.key}" on ${d.name}. It knows ${Object.keys(ANDROID_KEYS).join(", ")}.`;
				return (await android!.key(serial, code, signal)) ?? `Pressed ${p.key} on ${d.name}.`;
			});
		},

		async simulator_rotate(p: { orientation: string; device?: string }, signal?: AbortSignal): Promise<Result> {
			const wanted = p.orientation?.trim().toLowerCase().replace(/[\s-]+/g, "_") ?? "";
			const turn = ROTATIONS[wanted];
			if (turn === undefined) return fail(`No orientation called "${p.orientation}". simulator_rotate knows ${Object.keys(ROTATIONS).join(", ")}.`);
			return act(p.device, signal, async (d, link) => {
				if (d.platform === "tvOS") return "An Apple TV doesn't turn.";
				// UIDeviceOrientation: 1 portrait, 2 upside down, 3 landscape left, 4 landscape right.
				const failed = await link.send(`rotate ${[1, 3, 2, 4][turn]}`, signal);
				return failed ?? `Turned ${d.name} to ${ORIENTATION_WORDS[turn]}.`;
			}, 900, async (d, serial) => (await android!.rotate(serial, turn, signal)) ?? `Turned ${d.name} to ${ORIENTATION_WORDS[turn]}.`);
		},

		async simulator_screenshot(p: { device?: string }, signal?: AbortSignal): Promise<Result> {
			const d = await booted(p.device, signal);
			if (typeof d === "string") return fail(d);
			const shot = await screenshot(d, signal);
			if (typeof shot === "string") return fail(shot);
			return { content: [{ type: "text", text: `${d.name}'s screen.` }, { type: "image", data: shot.data, mimeType: shot.mimeType }], details: { device: d.name } };
		},

		async simulator_logs(p: { bundle_id?: string; minutes?: number; device?: string }, signal?: AbortSignal): Promise<Result> {
			const d = await booted(p.device, signal);
			if (typeof d === "string") return fail(d);
			const minutes = Math.min(30, Math.max(1, Math.round(p.minutes ?? 2)));
			if (d.platform === "Android") {
				const lines = await android!.logs(serial(d), p.bundle_id?.trim() || undefined, minutes, signal);
				if (typeof lines === "string") return fail(lines);
				if (!lines.length) return text(`Nothing in the last ${minutes} minutes${p.bundle_id ? ` from ${p.bundle_id}` : ""}.`);
				return text(`${p.bundle_id ? "Its log" : "The log"} for the last ${minutes} minutes${lines.length > LOG_LINES ? `, the last ${LOG_LINES} of ${lines.length} lines` : ""}:\n${lines.slice(-LOG_LINES).join("\n")}`, { lines: lines.length });
			}
			let predicate: string | undefined;
			const parts: string[] = [];
			if (p.bundle_id) {
				const container = await simctl(["get_app_container", d.udid, p.bundle_id, "app"], signal);
				if (container.code !== 0) return fail(`${p.bundle_id} isn't installed on ${d.name}.`);
				const app = container.stdout.trim();
				const executable = await plist(join(app, "Info.plist"), "CFBundleExecutable", signal);
				// Only what the app's own code logs, and faults (crashes): Apple's frameworks say hundreds of lines in its process,
				// and the simulator's libdispatch a "BUG" fault at every launch (68 S0).
				if (executable) predicate = `process == "${executable.replace(/"/g, "")}" AND (senderImagePath CONTAINS "/${basename(app).replace(/"/g, "")}/" OR messageType == fault) AND NOT eventMessage BEGINSWITH "BUG in libdispatch"`;
				// What it printed since simulator_run launched it.
				const files = output(d, p.bundle_id);
				for (const [label, file] of [["Its output (stdout)", files.out], ["Its errors (stderr)", files.err]] as const) {
					// Without the runtime's own "Class … is implemented in both" warnings, printed at every launch.
					const said = readSmall(file, 4_000_000).split("\n").filter((l) => l.trim() && !/^objc\[\d+\]: Class \S+ is implemented in both /.test(l));
					if (said.length) parts.push(`${label} since simulator_run launched it${said.length > LOG_LINES ? `, the last ${LOG_LINES} of ${said.length} lines` : ""}:\n${said.slice(-LOG_LINES).join("\n")}`);
				}
			}
			const r = await simctl(["spawn", d.udid, "log", "show", "--last", `${minutes}m`, "--style", "compact", ...(predicate ? ["--predicate", predicate] : [])], signal);
			if (r.code !== 0) return fail(`Couldn't read the log: ${lastLines(r.stderr || r.stdout, 5)}`);
			const lines = r.stdout.split("\n").filter((l) => l.trim() && !l.startsWith("Timestamp") && !l.startsWith("Filtering"));
			if (lines.length) parts.push(`${p.bundle_id ? "Its log" : "The log"} for the last ${minutes} minutes${lines.length > LOG_LINES ? `, the last ${LOG_LINES} of ${lines.length} lines` : ""}:\n${lines.slice(-LOG_LINES).join("\n")}`);
			if (parts.length === 0) return text(`Nothing in the last ${minutes} minutes${p.bundle_id ? ` from ${p.bundle_id}` : ""}.`);
			return text(parts.join("\n\n"), { lines: lines.length });
		},
	};

	const projectLine = (args: string[]) => {
		const line = args.map(q).join(" ");
		return options.wrap ? options.wrap(line, options.cwd) : line;
	};

	return tools;
}

type Def = { name: keyof ReturnType<typeof simulatorTools>; label: string; description: string; parameters: TSchema };

const device = Type.Optional(Type.String({ description: "A simulator's name or UDID (simulator_devices). Default: the one running, else the newest iPhone." }));

export const SIMULATOR_TOOLS: Def[] = [
	{ name: "simulator_devices", label: "List simulators", description: "The iOS and tvOS simulators on this Mac: name, version, UDID, which are running, and which this conversation holds.", parameters: Type.Object({}) },
	{
		name: "simulator_boot",
		label: "Start a simulator",
		description: "Starts a simulator and opens its window, then shows its screen.",
		parameters: Type.Object({ device, platform: Type.Optional(Type.String({ description: "iOS, tvOS or Android, when no device is named. Default: the project's (iOS first)." })) }),
	},
	{
		name: "simulator_build",
		label: "Build for the simulator",
		description: "Builds the project's iOS app for the simulator with xcodebuild, confined like your commands, and says where the .app is. Errors come back as xcodebuild's error lines.",
		parameters: Type.Object({
			scheme: Type.Optional(Type.String({ description: "The scheme. Default: the only one, or the one named like the project." })),
			configuration: Type.Optional(Type.String({ description: "Debug (default) or Release." })),
			platform: Type.Optional(Type.String({ description: "iOS, tvOS or Android. Default: the device's, else the project's (iOS first)." })),
			device,
		}),
	},
	{
		name: "simulator_run",
		label: "Run in the simulator",
		description: "Installs an .app on the simulator (when given) and launches it, quitting the copy already running; then shows the screen. Starts the simulator first if it's off.",
		parameters: Type.Object({
			app: Type.Optional(Type.String({ description: "The .app to install, as simulator_build gave it." })),
			bundle_id: Type.Optional(Type.String({ description: "The app's bundle id, to launch one already installed." })),
			device,
		}),
	},
	{ name: "simulator_open_url", label: "Open a link in the simulator", description: "Opens a URL or a deep link (myapp://…) on the running simulator, then shows the screen.", parameters: Type.Object({ url: Type.String(), device }) },
	{
		name: "simulator_tap",
		label: "Tap in the simulator",
		description: "Taps a point of the running simulator's screen, given in pixels of the last picture of it you were shown; then shows the screen.",
		parameters: Type.Object({ x: Type.Number({ description: "From the left, in pixels of the last picture." }), y: Type.Number({ description: "From the top, in pixels of the last picture." }), device }),
	},
	{
		name: "simulator_swipe",
		label: "Swipe in the simulator",
		description: "Drags a finger from one point to another (to scroll, swipe or pull down), in pixels of the last picture; then shows the screen.",
		parameters: Type.Object({
			from_x: Type.Number(),
			from_y: Type.Number(),
			to_x: Type.Number(),
			to_y: Type.Number(),
			duration_ms: Type.Optional(Type.Number({ description: "How long the drag takes, 100 to 5000. Default 300; slower scrolls less far." })),
			device,
		}),
	},
	{
		name: "simulator_type",
		label: "Type in the simulator",
		description: "Types text into what has the focus on the running simulator (tap a field first); then shows the screen. A line break presses Return.",
		parameters: Type.Object({ text: Type.String(), device }),
	},
	{
		name: "simulator_press",
		label: "Press a key in the simulator",
		description: "Presses a key or button on the running simulator: home, lock, return, escape, delete, tab, space, up, down, left or right; on an Apple TV the remote's up, down, left, right, select, menu, play_pause and home. Then shows the screen.",
		parameters: Type.Object({ key: Type.String(), device }),
	},
	{
		name: "simulator_rotate",
		label: "Turn the simulator",
		description: "Turns the running iPhone, iPad or Android device: portrait, landscape (turned left, its top on the left), landscape_right or upside_down; then shows the screen, turned. Points of later touches are pixels of that turned picture. An app that only supports portrait stays as it is.",
		parameters: Type.Object({ orientation: Type.String(), device }),
	},
	{ name: "simulator_screenshot", label: "Look at the simulator", description: "A picture of the running simulator's screen as it is now.", parameters: Type.Object({ device }) },
	{
		name: "simulator_logs",
		label: "Read the simulator's log",
		description: "With bundle_id: what the app printed (stdout, stderr) since simulator_run launched it, and its own os_log / Logger lines and crashes for the last minutes. Without: the simulator's whole log.",
		parameters: Type.Object({
			bundle_id: Type.Optional(Type.String()),
			minutes: Type.Optional(Type.Number({ description: "How far back, 1 to 30. Default 2." })),
			device,
		}),
	},
];

/** The tools that touch the device: only with piopio-sim (68 S3). */
export const INPUT_TOOLS = new Set(["simulator_tap", "simulator_swipe", "simulator_type", "simulator_press", "simulator_rotate"]);

/** The tools as a pi extension (Build sessions and, through claude-code-tools, coding agents). */
export function simulatorExtension(options: SimulatorOptions): ExtensionFactory {
	return (pi) => {
		const tools = simulatorTools(options);
		const touches = Boolean(simulatorInput(options));
		const platforms = projectPlatforms(options.cwd);
		const tv = platforms.has("tvOS");
		const droid = platforms.has("Android");
		pi.on("before_agent_start", (event) => {
			promptSection(event as unknown as PromptEvent, "simulator", (touches || droid ? SECTION_INPUT : SECTION) + (tv ? (touches ? SECTION_TV : SECTION_TV_NO_INPUT) : "") + (droid ? SECTION_ANDROID : ""));
			return undefined;
		});
		for (const def of SIMULATOR_TOOLS) {
			if (def.name === "simulator_build" && !options.wrap) continue;
			if (INPUT_TOOLS.has(def.name) && !touches && !droid) continue;
			pi.registerTool(
				defineTool({
					name: def.name,
					label: def.label,
					description: def.description,
					promptSnippet: `${def.name}: ${def.label.toLowerCase()}`,
					parameters: def.parameters as never,
					// One simulator: a build, a launch and a picture in that order, never side by side.
					executionMode: "sequential",
					async execute(_callId, params, signal) {
						return (await (tools[def.name] as (p: unknown, s?: AbortSignal) => Promise<Result>)(params, signal)) as never;
					},
				}),
			);
		}
	};
}
