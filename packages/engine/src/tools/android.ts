/**
 * Android emulators for the simulator tools (docs/spec/68 S5, AN1–AN7): the same `simulator_*` tools, with the device
 * deciding what runs underneath (PL1). This is that underneath for Android: the user's own SDK (never downloaded by
 * Piopio, AN1), `emulator` for the virtual devices, `adb` for everything on them, and `./gradlew` for the build, which
 * runs confined like the session's commands (simulator-tools.ts). `adb` and `emulator` are the SDK's tools on the SDK's
 * devices and go straight from the engine, as `simctl` does (AN7).
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (file: string, args: readonly string[], options?: { signal?: AbortSignal; timeoutMs?: number; env?: Record<string, string>; input?: string }) => Promise<ExecResult>;
/** Starts a program that keeps running on its own (the emulator). Replaceable in tests. */
export type Launch = (file: string, args: readonly string[]) => Launched | void;
/** A launched program: its last output once it has ended, undefined while it runs. */
export type Launched = { ended: () => string | undefined };

/** The default launch: detached, so it outlives the engine, with its output in a file to read if it ends early. */
function launchLogged(file: string, args: readonly string[]): Launched {
	const log = join(tmpdir(), `piopio-emulator-${process.pid}-${Date.now()}.log`);
	const fd = openSync(log, "w");
	const child = spawn(file, [...args], { detached: true, stdio: ["ignore", fd, fd] });
	closeSync(fd);
	let ended = false;
	child.on("exit", () => (ended = true));
	child.on("error", () => (ended = true));
	child.unref();
	return {
		ended: () => {
			if (!ended) return undefined;
			try {
				return readFileSync(log, "utf8").slice(-8_000);
			} catch {
				return "";
			}
		},
	};
}

/**
 * Why the emulator stopped while starting, from its output: its FATAL / ERROR lines (else its last lines), and what to
 * do when the disk is full, its most common cause (68 §4.11).
 */
export function emulatorFailure(output: string): string {
	const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	const bad = lines
		.filter((l) => /\b(FATAL|ERROR|PANIC)\b/.test(l))
		.map((l) => l.replace(/^(?:emulator:\s*)?(?:FATAL|ERROR|PANIC)\s*[|:]\s*/, ""));
	const said = (bad.length ? bad : lines).slice(-3).join(" ").slice(0, 600);
	const disk = /not enough (?:disk )?space|no space left|disk (?:is )?full|ENOSPC|insufficient (?:disk )?space/i.test(output);
	return [said || "it gave no reason.", disk ? "The disk is nearly full: free some space, then try again." : ""].filter(Boolean).join(" ");
}

/** The SDK's tools, or undefined when there's no SDK with platform-tools. */
export type AndroidSdk = { root: string; adb: string; emulator: string; aapt2?: string };

/** ANDROID_HOME, else ANDROID_SDK_ROOT, else ~/Library/Android/sdk (Android Studio's place), if it has adb. */
export function androidSdk(env: NodeJS.ProcessEnv = process.env, home = homedir()): AndroidSdk | undefined {
	for (const root of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(home, "Library", "Android", "sdk")]) {
		if (!root || !existsSync(join(root, "platform-tools", "adb"))) continue;
		const tools = join(root, "build-tools");
		const versions = existsSync(tools) ? readdirSync(tools).filter((v) => existsSync(join(tools, v, "aapt2"))).sort(compareVersionNames) : [];
		const newest = versions.at(-1);
		return { root, adb: join(root, "platform-tools", "adb"), emulator: join(root, "emulator", "emulator"), ...(newest ? { aapt2: join(tools, newest, "aapt2") } : {}) };
	}
	return undefined;
}

function compareVersionNames(a: string, b: string): number {
	const pa = a.split(/[.-]/).map(Number), pb = b.split(/[.-]/).map(Number);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
	return 0;
}

/** The prefix of an Android device's id among the simulators: its virtual device's name follows. */
export const ANDROID_PREFIX = "android:";

export type AndroidDevice = { avd: string; name: string; api?: number; serial?: string };

/** The project builds an Android app: a Gradle settings file with a module applying com.android.application (AN2). */
export function isAndroidFolder(dir: string): boolean {
	const has = (name: string) => existsSync(join(dir, name));
	if (!has("settings.gradle") && !has("settings.gradle.kts")) return false;
	const read = (path: string) => {
		try {
			return statSync(path).size < 400_000 ? readFileSync(path, "utf8") : "";
		} catch {
			return "";
		}
	};
	const files = ["build.gradle", "build.gradle.kts"].map((f) => join(dir, f));
	for (const sub of safeList(dir)) for (const f of ["build.gradle", "build.gradle.kts"]) files.push(join(dir, sub, f));
	return files.some((f) => /com\.android\.application|id\s*\(?\s*["']com\.android\.application/.test(read(f)));
}

/** The module that applies com.android.application, with its folder: app, usually. */
export function androidAppModule(dir: string): string | undefined {
	for (const sub of safeList(dir)) {
		for (const f of ["build.gradle", "build.gradle.kts"]) {
			const path = join(dir, sub, f);
			try {
				if (statSync(path).size < 400_000 && /com\.android\.application/.test(readFileSync(path, "utf8"))) return sub;
			} catch {
				/* the next */
			}
		}
	}
	return undefined;
}

function safeList(dir: string): string[] {
	try {
		return readdirSync(dir).filter((n) => !n.startsWith(".") && n !== "build" && n !== "node_modules");
	} catch {
		return [];
	}
}

/** Text for a remote shell (adb shell runs one): single quotes. */
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Android's key codes for what simulator_press knows (KeyEvent.KEYCODE_*). */
export const ANDROID_KEYS: Record<string, number> = {
	home: 3,
	back: 4,
	escape: 111,
	return: 66,
	delete: 67,
	tab: 61,
	space: 62,
	up: 19,
	down: 20,
	left: 21,
	right: 22,
	select: 23,
	menu: 82,
	play_pause: 85,
	lock: 26,
};

/** What `input text` can type: ASCII letters, digits, space and a few safe signs (AN5). */
export function typable(text: string): boolean {
	return /^[A-Za-z0-9 .,@_+\-:/?=!]*$/.test(text);
}

export class Android {
	private serials = new Map<string, string>();
	private sizes = new Map<string, { width: number; height: number }>();
	/** How each device is turned (0…3, Surface.ROTATION_*), once read or set. */
	private turns = new Map<string, number>();

	constructor(
		readonly sdk: AndroidSdk,
		private readonly exec: Exec,
		private readonly launch: Launch = launchLogged,
		private readonly home = homedir(),
	) {}

	private adb(serial: string | undefined, args: string[], signal?: AbortSignal, timeoutMs?: number) {
		return this.exec(this.sdk.adb, [...(serial ? ["-s", serial] : []), ...args], { ...(signal ? { signal } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
	}

	/** The virtual devices, with the serial of those running (`adb emu avd name` says which is which). */
	async devices(signal?: AbortSignal): Promise<AndroidDevice[]> {
		const listed = existsSync(this.sdk.emulator) ? await this.exec(this.sdk.emulator, ["-list-avds"], { ...(signal ? { signal } : {}), timeoutMs: 30_000 }) : undefined;
		const avds = (listed?.stdout ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("INFO") && !/\s/.test(l));
		const running = await this.adb(undefined, ["devices"], signal, 15_000);
		const serials = running.stdout.split("\n").map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 2 && p[1] === "device" && p[0]!.startsWith("emulator-")).map((p) => p[0]!);
		this.serials.clear();
		for (const serial of serials) {
			const named = await this.adb(serial, ["emu", "avd", "name"], signal, 10_000);
			const avd = named.stdout.split("\n")[0]?.trim();
			if (avd) this.serials.set(avd, serial);
		}
		return avds.map((avd) => {
			const api = this.api(avd);
			return { avd, name: avd.replace(/_/g, " "), ...(api ? { api } : {}), ...(this.serials.has(avd) ? { serial: this.serials.get(avd)! } : {}) };
		});
	}

	/** The API level the virtual device's image is for, from its config.ini. */
	private api(avd: string): number | undefined {
		try {
			const config = readFileSync(join(this.home, ".android", "avd", `${avd}.avd`, "config.ini"), "utf8");
			const m = /image\.sysdir\.1\s*=\s*system-images[/\\]android-(\d+)/.exec(config);
			return m ? Number(m[1]) : undefined;
		} catch {
			return undefined;
		}
	}

	serial(avd: string): string | undefined {
		return this.serials.get(avd);
	}

	/** Starts the virtual device and waits until Android has booted: its serial, or why not. */
	async boot(avd: string, signal?: AbortSignal, timeoutMs = 240_000): Promise<string | { error: string }> {
		await this.devices(signal);
		const known = this.serials.get(avd);
		let launched: Launched | void = undefined;
		if (!known) {
			if (!existsSync(this.sdk.emulator)) return { error: "The SDK has no emulator: add it in Android Studio › SDK Manager › SDK Tools." };
			launched = this.launch(this.sdk.emulator, ["-avd", avd, "-no-snapshot-save", "-no-boot-anim"]);
		}
		const until = Date.now() + timeoutMs;
		while (Date.now() < until && !signal?.aborted) {
			// It ended before showing up in adb: it failed (no disk, a broken AVD…), and says why. Not a wait to the end.
			const output = launched ? launched.ended() : undefined;
			if (output !== undefined) {
				await this.devices(signal);
				if (!this.serials.get(avd)) return { error: `${avd} stopped while starting: ${emulatorFailure(output)}` };
				launched = undefined;
			}
			if (!this.serials.get(avd)) await this.devices(signal);
			const serial = this.serials.get(avd);
			if (serial) {
				const done = await this.adb(serial, ["shell", "getprop", "sys.boot_completed"], signal, 10_000);
				if (done.stdout.trim() === "1") return serial;
			}
			await new Promise((r) => setTimeout(r, 2_000));
		}
		return { error: `${avd} didn't finish starting in ${Math.round(timeoutMs / 1000)} s.` };
	}

	/** Shuts the virtual device down. */
	async shutDown(avd: string): Promise<void> {
		if (!this.serials.get(avd)) await this.devices();
		const serial = this.serials.get(avd);
		if (serial) await this.adb(serial, ["emu", "kill"], undefined, 30_000);
	}

	/** The screen in pixels (`wm size`), kept per device. */
	async size(serial: string, signal?: AbortSignal): Promise<{ width: number; height: number } | undefined> {
		const known = this.sizes.get(serial);
		if (known) return known;
		const r = await this.adb(serial, ["shell", "wm", "size"], signal, 15_000);
		const m = /(?:Override|Physical) size:\s*(\d+)x(\d+)/.exec(r.stdout.split("\n").reverse().join("\n"));
		if (!m) return undefined;
		const size = { width: Number(m[1]), height: Number(m[2]) };
		this.sizes.set(serial, size);
		return size;
	}

	/** A picture of the screen, pulled to `file`. */
	async screenshot(serial: string, file: string, signal?: AbortSignal): Promise<string | undefined> {
		const remote = "/data/local/tmp/piopio-screen.png";
		const taken = await this.adb(serial, ["shell", "screencap", "-p", remote], signal, 30_000);
		if (taken.code !== 0) return taken.stderr.trim() || `screencap exited ${taken.code}`;
		const pulled = await this.adb(serial, ["pull", remote, file], signal, 30_000);
		return pulled.code === 0 ? undefined : pulled.stderr.trim() || `adb pull exited ${pulled.code}`;
	}

	/** The package an APK installs (aapt2 from the SDK's build-tools). */
	async packageOf(apk: string, signal?: AbortSignal): Promise<string | undefined> {
		if (!this.sdk.aapt2) return undefined;
		const r = await this.exec(this.sdk.aapt2, ["dump", "packagename", apk], { ...(signal ? { signal } : {}), timeoutMs: 30_000 });
		return r.code === 0 ? r.stdout.trim().split("\n")[0]?.trim() || undefined : undefined;
	}

	async install(serial: string, apk: string, signal?: AbortSignal): Promise<string | undefined> {
		const r = await this.adb(serial, ["install", "-r", apk], signal, 180_000);
		return r.code === 0 && !/Failure/.test(r.stdout) ? undefined : (r.stdout + r.stderr).trim().split("\n").slice(-3).join("\n");
	}

	/** Quits the app and starts its launcher activity again. */
	async launchApp(serial: string, pkg: string, signal?: AbortSignal): Promise<string | undefined> {
		await this.adb(serial, ["shell", "am", "force-stop", pkg], signal, 15_000);
		const resolved = await this.adb(serial, ["shell", "cmd", "package", "resolve-activity", "--brief", pkg], signal, 15_000);
		const activity = resolved.stdout.split("\n").map((l) => l.trim()).filter((l) => l.includes("/")).at(-1);
		if (!activity) return `${pkg} has no activity to launch (is it installed?).`;
		const started = await this.adb(serial, ["shell", "am", "start", "-W", "-n", activity], signal, 60_000);
		return started.code === 0 && !/Error/.test(started.stdout) ? undefined : (started.stdout + started.stderr).trim().split("\n").slice(-3).join("\n");
	}

	async openUrl(serial: string, url: string, signal?: AbortSignal): Promise<string | undefined> {
		const r = await this.adb(serial, ["shell", `am start -W -a android.intent.action.VIEW -d ${q(url)}`], signal, 60_000);
		return r.code === 0 && !/Error/.test(r.stdout) ? undefined : (r.stdout + r.stderr).trim().split("\n").slice(-3).join("\n");
	}

	/**
	 * What a touch at a point (fractions of the screen) would hit, in its own words: the text or description of the
	 * smallest element there that has some, from the screen's layout (uiautomator). Undefined when it can't tell.
	 */
	async describe(serial: string, x: number, y: number, signal?: AbortSignal): Promise<string | undefined> {
		const size = await this.shown(serial, signal);
		if (!size) return undefined;
		const r = await this.adb(serial, ["exec-out", "uiautomator", "dump", "/dev/tty"], signal, 10_000);
		if (r.code !== 0) return undefined;
		return elementAt(r.stdout, x * size.width, y * size.height);
	}

	/** How the device is turned: 0 upright, 1 a quarter counterclockwise, 2 upside down, 3 a quarter clockwise. */
	async turn(serial: string, signal?: AbortSignal): Promise<number> {
		const known = this.turns.get(serial);
		if (known !== undefined) return known;
		const auto = await this.adb(serial, ["shell", "settings", "get", "system", "accelerometer_rotation"], signal, 10_000);
		const user = await this.adb(serial, ["shell", "settings", "get", "system", "user_rotation"], signal, 10_000);
		const turn = auto.stdout.trim() === "0" ? Number(user.stdout.trim()) || 0 : 0;
		this.turns.set(serial, turn);
		return turn;
	}

	/** Turns the device (0…3, as `turn`), with the sensor's own turning off so it stays. */
	async rotate(serial: string, turn: number, signal?: AbortSignal): Promise<string | undefined> {
		const r = await this.adb(serial, ["shell", `settings put system accelerometer_rotation 0 && settings put system user_rotation ${turn}`], signal, 15_000);
		if (r.code !== 0) return r.stderr.trim() || `settings exited ${r.code}`;
		this.turns.set(serial, turn);
		return undefined;
	}

	/** The screen as it's seen, turned: `input` takes its points that way. */
	private async shown(serial: string, signal?: AbortSignal): Promise<{ width: number; height: number } | undefined> {
		const size = await this.size(serial, signal);
		if (!size) return undefined;
		return (await this.turn(serial, signal)) % 2 === 1 ? { width: size.height, height: size.width } : size;
	}

	/** A touch at a point given as fractions of the screen. */
	async tap(serial: string, x: number, y: number, signal?: AbortSignal): Promise<string | undefined> {
		const size = await this.shown(serial, signal);
		if (!size) return "Couldn't tell the screen's size.";
		const r = await this.adb(serial, ["shell", "input", "tap", String(Math.round(x * size.width)), String(Math.round(y * size.height))], signal, 15_000);
		return r.code === 0 ? undefined : r.stderr.trim() || `input exited ${r.code}`;
	}

	async swipe(serial: string, x1: number, y1: number, x2: number, y2: number, ms: number, signal?: AbortSignal): Promise<string | undefined> {
		const size = await this.shown(serial, signal);
		if (!size) return "Couldn't tell the screen's size.";
		const px = (f: number, side: number) => String(Math.round(f * side));
		const r = await this.adb(serial, ["shell", "input", "swipe", px(x1, size.width), px(y1, size.height), px(x2, size.width), px(y2, size.height), String(ms)], signal, 30_000);
		return r.code === 0 ? undefined : r.stderr.trim() || `input exited ${r.code}`;
	}

	/** Types ASCII text (`input text`, spaces as %s) and line breaks as Enter. */
	async type(serial: string, text: string, signal?: AbortSignal): Promise<string | undefined> {
		for (const [i, line] of text.split("\n").entries()) {
			if (i > 0) {
				const failed = await this.key(serial, ANDROID_KEYS.return!, signal);
				if (failed) return failed;
			}
			if (!line) continue;
			const r = await this.adb(serial, ["shell", `input text ${q(line.replace(/ /g, "%s"))}`], signal, 30_000);
			if (r.code !== 0) return r.stderr.trim() || `input exited ${r.code}`;
		}
		return undefined;
	}

	async key(serial: string, code: number, signal?: AbortSignal): Promise<string | undefined> {
		const r = await this.adb(serial, ["shell", "input", "keyevent", String(code)], signal, 15_000);
		return r.code === 0 ? undefined : r.stderr.trim() || `input exited ${r.code}`;
	}

	/** The app's own lines from the log for the last minutes: its process's, while it runs (println is System.out). */
	async logs(serial: string, pkg: string | undefined, minutes: number, signal?: AbortSignal): Promise<string[] | string> {
		let pid: string | undefined;
		if (pkg) {
			const r = await this.adb(serial, ["shell", "pidof", pkg], signal, 10_000);
			pid = r.stdout.trim().split(/\s+/)[0] || undefined;
		}
		const since = new Date(Date.now() - minutes * 60_000);
		const pad = (n: number) => String(n).padStart(2, "0");
		const stamp = `${pad(since.getMonth() + 1)}-${pad(since.getDate())} ${pad(since.getHours())}:${pad(since.getMinutes())}:${pad(since.getSeconds())}.000`;
		const r = await this.adb(serial, ["logcat", "-d", "-v", "time", "-T", stamp, ...(pid ? [`--pid=${pid}`] : [])], signal, 60_000);
		if (r.code !== 0) return r.stderr.trim() || `logcat exited ${r.code}`;
		if (pkg && !pid) return `${pkg} isn't running, so its log can't be told apart. Run it again with simulator_run.`;
		return r.stdout.split("\n").filter((l) => l.trim() && !l.startsWith("---------"));
	}
}

/**
 * The words of what's at a point in a uiautomator dump: the smallest element there with a text or a description, or
 * failing that the words inside the smallest clickable element there (a button whose label is a child).
 */
export function elementAt(xml: string, x: number, y: number): string | undefined {
	const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
	type Node = { words: string; clickable: boolean; box: [number, number, number, number] };
	const nodes: Node[] = [];
	for (const m of xml.matchAll(/<node\b([^>]*)>?/g)) {
		const attr = (name: string) => m[1]!.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? "";
		const box = attr("bounds").match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
		if (!box) continue;
		nodes.push({ words: unescape(attr("text") || attr("content-desc")).trim(), clickable: attr("clickable") === "true", box: [Number(box[1]), Number(box[2]), Number(box[3]), Number(box[4])] });
	}
	const inside = (n: Node, px: number, py: number) => px >= n.box[0] && px <= n.box[2] && py >= n.box[1] && py <= n.box[3];
	const area = (n: Node) => (n.box[2] - n.box[0]) * (n.box[3] - n.box[1]);
	const smallest = (list: Node[]) => list.sort((a, b) => area(a) - area(b))[0];
	const worded = smallest(nodes.filter((n) => n.words && inside(n, x, y)));
	const button = smallest(nodes.filter((n) => n.clickable && inside(n, x, y)));
	// A label inside the button that's pressed says more than the button's own box, which may be the whole row.
	if (button && (!worded || area(worded) > area(button))) {
		const words = nodes.filter((n) => n.words && n !== button && n.box[0] >= button.box[0] && n.box[2] <= button.box[2] && n.box[1] >= button.box[1] && n.box[3] <= button.box[3]).map((n) => n.words);
		if (words.length) return words.slice(0, 3).join(" ");
	}
	return worded?.words;
}
