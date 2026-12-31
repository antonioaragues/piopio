/**
 * Not run by default: the simulator tools against a real iOS Simulator and the Xcode installed (docs/spec/68 S0, S3).
 * It builds the sample app (fixtures/simulator-birds) inside Piopio's sandbox, boots a simulator, runs the app, taps its
 * button, types a name with a letter that's pasted, presses keys, opens a link, takes pictures and reads the log, as a
 * Build session would. The app prints a line for each tap and name, so the log shows whether the touches landed:
 * when an Xcode changes SimulatorKit's messages, it fails here.
 *
 *   PIOPIO_REAL_SIMULATOR=<a simulator's name or UDID>   runs it (otherwise it's skipped)
 *   PIOPIO_REAL_SIMULATOR_OUT=<folder>                   keeps the pictures
 *   PIOPIO_REAL_SIMULATOR_PROJECT=<folder>               builds another iOS project; then only the tools that need no map of the app run
 *   PIOPIO_SIM=<piopio-sim>                              the helper; else it's compiled from apps/mac/App/SimulatorInput and PiopioSimulator
 *   PIOPIO_REAL_TV=<an Apple TV simulator's name>        also the Apple TV case (68 S2): the tvOS sample app (fixtures/simulator-tv),
 *                                                        moved through with the remote; its log shows the focus and the presses
 *   PIOPIO_REAL_ANDROID=<an Android virtual device>       also the Android case (68 S5): the Android sample app (fixtures/simulator-android),
 *                                                        built with its ./gradlew in the sandbox, tapped and typed in through adb
 *
 * It's a heavy job (xcodebuild): run it through the shared lock (AGENTS.md). The tools act for one conversation that
 * holds the simulator (spec 68 PN6); letting go of it at the end shuts it down when simulator_boot started it (PN7).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { projectCommandLine } from "../src/project-commands.js";
import { SimulatorHolds } from "../src/tools/simulator-holds.js";
import { helperInput } from "../src/tools/simulator-input.js";
import { isIosProject, pngSize, shutDownSimulator, simulatorTools } from "../src/tools/simulator-tools.js";

const wanted = process.env.PIOPIO_REAL_SIMULATOR;
const out = process.env.PIOPIO_REAL_SIMULATOR_OUT;
const sample = resolve(import.meta.dirname, "fixtures/simulator-birds");
const cwd = resolve(process.env.PIOPIO_REAL_SIMULATOR_PROJECT ?? sample);
const isSample = cwd === sample;

type Result = Awaited<ReturnType<ReturnType<typeof simulatorTools>["simulator_devices"]>>;

/** piopio-sim: the one given, or compiled from the app's source as Xcode would. */
function helper(): string {
	if (process.env.PIOPIO_SIM) return process.env.PIOPIO_SIM;
	const path = join(mkdtempSync(join(tmpdir(), "piopio-sim-")), "piopio-sim");
	const mac = resolve(import.meta.dirname, "../../../apps/mac");
	const sources = [join(mac, "App/SimulatorInput/main.m"), join(mac, "Sources/PiopioSimulator/PiopioSimulator.m")];
	execFileSync("xcrun", ["clang", "-fobjc-arc", "-fmodules", "-I", join(mac, "Sources/PiopioSimulator/include"), "-framework", "Foundation", "-framework", "AppKit", "-framework", "IOSurface", "-o", path, ...sources], { stdio: "inherit" });
	return path;
}

test.skipIf(!wanted)("the simulator tools on a real simulator", { timeout: 30 * 60_000 }, async () => {
	const shell = process.env.SHELL ?? "/bin/sh";
	const developer = execFileSync("xcode-select", ["-p"], { encoding: "utf8" }).trim();
	const holds = new SimulatorHolds({ file: join(mkdtempSync(join(tmpdir(), "piopio-holds-")), "holds.json"), shutDown: shutDownSimulator });
	const tools = simulatorTools({
		owner: "real-test",
		holds,
		cwd,
		shell: () => shell,
		wrap: (command, dir) => projectCommandLine(command, dir, { sandbox: true, mode: "auto_edit", network: "open", shell }),
		input: helperInput(helper(), async () => developer),
	});
	const said = (r: Result) => r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
	let shots = 0;
	let picture = { width: 0, height: 0 };
	const keep = (name: string, r: Result) => {
		console.log(`── ${name}${r.isError ? " (error)" : ""}\n${said(r)}`);
		for (const c of r.content) {
			if (c.type !== "image") continue;
			shots++;
			const png = Buffer.from(c.data, "base64");
			picture = pngSize(png) ?? picture;
			if (out) {
				mkdirSync(out, { recursive: true });
				writeFileSync(join(out, `${String(shots).padStart(2, "0")}-${name}.png`), png);
			}
		}
		return r;
	};
	/** A point of the last picture, from fractions of the screen. */
	const at = (x: number, y: number) => ({ x: Math.round(picture.width * x), y: Math.round(picture.height * y) });

	expect(isIosProject(cwd)).toBe(true);
	const listed = keep("devices", await tools.simulator_devices({}));
	expect(listed.isError).toBeFalsy();
	const wasRunning = new RegExp(`● ${wanted}\\b|${wanted} \\(running\\)`).test(said(listed));
	try {
		expect(keep("boot", await tools.simulator_boot({ device: wanted })).isError).toBeFalsy();
		const built = keep("build", await tools.simulator_build({ device: wanted }));
		expect(built.isError).toBeFalsy();
		const app = String(built.details.app);
		const bundle = String(built.details.bundleId);
		expect(keep("run", await tools.simulator_run({ app, device: wanted })).isError).toBeFalsy();
		expect(keep("screenshot", await tools.simulator_screenshot({ device: wanted })).isError).toBeFalsy();
		expect(picture.width).toBeGreaterThan(0);

		if (isSample) {
			// The top half is the button; the text field starts the bottom half (fixtures/simulator-birds).
			for (let i = 0; i < 3; i++) expect(keep(`tap-${i + 1}`, await tools.simulator_tap({ ...at(0.5, 0.25), device: wanted })).isError).toBeFalsy();
			expect(keep("tap-field", await tools.simulator_tap({ ...at(0.5, 0.56), device: wanted })).isError).toBeFalsy();
			expect(keep("type", await tools.simulator_type({ text: "Ana Ñu", device: wanted })).isError).toBeFalsy();
			expect(keep("return", await tools.simulator_press({ key: "return", device: wanted })).isError).toBeFalsy();
			expect(keep("swipe", await tools.simulator_swipe({ from_x: at(0.5, 0.9).x, from_y: at(0.5, 0.9).y, to_x: at(0.5, 0.6).x, to_y: at(0.5, 0.6).y, device: wanted })).isError).toBeFalsy();
		}

		expect(keep("open_url", await tools.simulator_open_url({ url: "https://example.com", device: wanted })).isError).toBeFalsy();
		const logs = keep("logs", await tools.simulator_logs({ bundle_id: bundle, minutes: 10, device: wanted }));
		expect(logs.isError).toBeFalsy();
		if (isSample) {
			// What the app printed: it started, counted three taps, and got the name, Ñ pasted and the rest typed.
			expect(said(logs)).toContain("Birds started");
			expect(said(logs)).toContain("birds: 3");
			expect(said(logs)).not.toContain("birds: 4");
			expect(said(logs)).toContain("name: Ana Ñu");
		}
		expect(keep("home", await tools.simulator_press({ key: "home", device: wanted })).isError).toBeFalsy();
		expect(shots).toBeGreaterThanOrEqual(isSample ? 12 : 4);
		// The conversation holds the device, marked as started by Piopio when simulator_boot turned it on.
		expect(holds.held("real-test")[0]?.started).toBe(!wasRunning);
	} finally {
		// The conversation lets go: what simulator_boot started shuts down, what was already on stays (PN7).
		await holds.release("real-test");
		const state = execFileSync("xcrun", ["simctl", "list", "devices"], { encoding: "utf8" }).split("\n").find((l) => l.includes(wanted!) || l.includes(`(${wanted})`));
		console.log(`── after letting go\n${state?.trim()}`);
		if (!wasRunning) expect(state).toContain("(Shutdown)");
	}
});

test.skipIf(!process.env.PIOPIO_REAL_TV)("the simulator tools on a real Apple TV", { timeout: 30 * 60_000 }, async () => {
	const tv = process.env.PIOPIO_REAL_TV!;
	const shell = process.env.SHELL ?? "/bin/sh";
	const developer = execFileSync("xcode-select", ["-p"], { encoding: "utf8" }).trim();
	const project = resolve(import.meta.dirname, "fixtures/simulator-tv");
	const holds = new SimulatorHolds({ file: join(mkdtempSync(join(tmpdir(), "piopio-holds-")), "holds.json"), shutDown: shutDownSimulator });
	const tools = simulatorTools({
		owner: "real-tv-test",
		holds,
		cwd: project,
		shell: () => shell,
		wrap: (command, dir) => projectCommandLine(command, dir, { sandbox: true, mode: "auto_edit", network: "open", shell }),
		input: helperInput(helper(), async () => developer),
	});
	const said = (r: Result) => r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
	const step = (name: string, r: Result) => {
		console.log(`── tv ${name}${r.isError ? " (error)" : ""}\n${said(r)}`);
		if (out) for (const c of r.content) if (c.type === "image") writeFileSync(join(out, `tv-${name}.png`), Buffer.from(c.data, "base64"));
		expect(r.isError).toBeFalsy();
		return r;
	};
	if (out) mkdirSync(out, { recursive: true });
	const wasRunning = said(await tools.simulator_devices({})).includes(`● ${tv}`);
	try {
		// The project builds only for tvOS: the build is for the Apple TV simulator, and the app goes to the Apple TV.
		step("boot", await tools.simulator_boot({ platform: "tvOS", device: tv }));
		const built = step("build", await tools.simulator_build({}));
		step("run", await tools.simulator_run({ app: String(built.details.app) }));
		for (const key of ["right", "right", "left", "select", "play_pause"]) step(key, await tools.simulator_press({ key }));
		expect((await tools.simulator_tap({ x: 10, y: 10 })).isError).toBe(true);
		step("menu", await tools.simulator_press({ key: "menu" }));
		const logs = step("logs", await tools.simulator_logs({ bundle_id: String(built.details.bundleId), minutes: 10 }));
		for (const line of ["Remote started", "focus: Two", "focus: Three", "pressed: Two", "play/pause", "phase: background"]) expect(said(logs)).toContain(line);
	} finally {
		await holds.release("real-tv-test");
		const state = execFileSync("xcrun", ["simctl", "list", "devices"], { encoding: "utf8" }).split("\n").find((l) => l.includes(`${tv} (`));
		console.log(`── tv after letting go\n${state?.trim()}`);
		if (!wasRunning) expect(state).toContain("(Shutdown)");
	}
});

test.skipIf(!process.env.PIOPIO_REAL_ANDROID)("the simulator tools on a real Android emulator", { timeout: 30 * 60_000 }, async () => {
	const avd = process.env.PIOPIO_REAL_ANDROID!;
	const shell = process.env.SHELL ?? "/bin/sh";
	const project = resolve(import.meta.dirname, "fixtures/simulator-android");
	const holds = new SimulatorHolds({ file: join(mkdtempSync(join(tmpdir(), "piopio-holds-")), "holds.json"), shutDown: shutDownSimulator });
	const tools = simulatorTools({
		owner: "real-android-test",
		holds,
		cwd: project,
		shell: () => shell,
		// The project's network is filtered in a real session; open here, so the first build can fetch Gradle and the plugin.
		wrap: (command, dir) => projectCommandLine(command, dir, { sandbox: true, mode: "auto_edit", network: "open", shell }),
	});
	const said = (r: Result) => r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
	let picture = { width: 0, height: 0 };
	const step = (name: string, r: Result, ok = true) => {
		console.log(`── android ${name}${r.isError ? " (error)" : ""}\n${said(r)}`);
		for (const c of r.content) {
			if (c.type !== "image") continue;
			const png = Buffer.from(c.data, "base64");
			picture = pngSize(png) ?? picture;
			if (out) writeFileSync(join(out, `android-${name}.png`), png);
		}
		if (ok) expect(r.isError).toBeFalsy();
		return r;
	};
	const at = (x: number, y: number) => ({ x: Math.round(picture.width * x), y: Math.round(picture.height * y) });
	if (out) mkdirSync(out, { recursive: true });
	const listed = said(await tools.simulator_devices({}));
	expect(listed).toContain(avd.replace(/_/g, " "));
	const wasRunning = listed.includes(`● ${avd.replace(/_/g, " ")}`);
	try {
		step("boot", await tools.simulator_boot({ platform: "Android" }));
		const built = step("build", await tools.simulator_build({ platform: "Android" }));
		const pkg = String(built.details.bundleId);
		expect(pkg).toBe("dev.piopio.sample.birds");
		step("run", await tools.simulator_run({ app: String(built.details.app) }));
		// The top half is the button; the text field starts the bottom half (fixtures/simulator-android).
		// Each tap names what it touched, from the screen's layout (uiautomator), as it's shown: a button in capitals.
		for (let i = 0; i < 3; i++) expect(said(step(`tap-${i + 1}`, await tools.simulator_tap({ ...at(0.5, 0.25) })))).toMatch(/“Add a bird”/i);
		step("tap-field", await tools.simulator_tap({ ...at(0.5, 0.56) }));
		step("type", await tools.simulator_type({ text: "Ana Nu" }));
		step("return", await tools.simulator_press({ key: "return" }));
		// adb's input types ASCII only: anything else is refused, with why.
		expect((await tools.simulator_type({ text: "ñ" })).content[0]).toMatchObject({ text: expect.stringContaining("only ASCII") });
		// Turned (spec 68 §4.9): the picture is wider than tall, and a point of it lands on the turned screen. Turning
		// makes the activity again, so its count starts over: the fourth tap prints "birds: 1".
		step("rotate", await tools.simulator_rotate({ orientation: "landscape" }));
		expect(picture.width).toBeGreaterThan(picture.height);
		expect(said(step("tap-turned", await tools.simulator_tap({ ...at(0.5, 0.25) })))).toMatch(/“Add a bird”/i);
		step("rotate-back", await tools.simulator_rotate({ orientation: "portrait" }));
		expect(picture.height).toBeGreaterThan(picture.width);
		step("open_url", await tools.simulator_open_url({ url: "birds://nest" }));
		const logs = step("logs", await tools.simulator_logs({ bundle_id: pkg, minutes: 10 }));
		for (const line of ["Birds started", "birds: 3", "name: Ana Nu", "link: birds://nest"]) expect(said(logs)).toContain(line);
		expect(said(logs).match(/birds: \d/g)).toHaveLength(4);
		step("back", await tools.simulator_press({ key: "back" }));
	} finally {
		// The conversation lets go: the emulator simulator_boot started shuts down (PN7).
		await holds.release("real-android-test");
		await new Promise((r) => setTimeout(r, 5_000));
		const running = execFileSync(join(process.env.HOME!, "Library/Android/sdk/platform-tools/adb"), ["devices"], { encoding: "utf8" });
		console.log(`── android after letting go\n${running.trim()}`);
		if (!wasRunning) expect(running).not.toMatch(/emulator-\d+\s+device/);
	}
});
