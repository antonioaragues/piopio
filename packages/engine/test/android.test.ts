// Android emulators for the simulator tools (docs/spec/68 S5): the backend over a fake adb and emulator, and the tools
// choosing it by device.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Android, androidAppModule, androidSdk, elementAt, emulatorFailure, isAndroidFolder, typable, type Exec } from "../src/tools/android.js";
import { projectPlatforms, simulatorTools } from "../src/tools/simulator-tools.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-android-"));
	dirs.push(dir);
	return dir;
};

/** An SDK folder with an adb, an emulator and an aapt2 (never run: exec is fake). */
function sdk() {
	const root = folder();
	for (const tool of ["platform-tools/adb", "emulator/emulator", "build-tools/35.0.0/aapt2", "build-tools/34.0.0/aapt2"]) {
		mkdirSync(join(root, tool, ".."), { recursive: true });
		writeFileSync(join(root, tool), "");
		chmodSync(join(root, tool), 0o755);
	}
	return root;
}

/** One virtual device, Piopio_Pixel, running as emulator-5554 with a 1080 × 2400 screen. */
function device(root: string, running = true) {
	const calls: string[] = [];
	const exec: Exec = async (file, args) => {
		const line = [file.replace(root, "$SDK"), ...args].join(" ");
		calls.push(line);
		if (line === "$SDK/emulator/emulator -list-avds") return { code: 0, stdout: "INFO | Storing crashdata\nPiopio_Pixel\n", stderr: "" };
		if (line.endsWith("adb devices")) return { code: 0, stdout: `List of devices attached\n${running ? "emulator-5554\tdevice\n" : ""}`, stderr: "" };
		if (line.endsWith("emu avd name")) return { code: 0, stdout: "Piopio_Pixel\nOK\n", stderr: "" };
		if (line.endsWith("shell wm size")) return { code: 0, stdout: "Physical size: 1080x2400\n", stderr: "" };
		if (line.includes("aapt2 dump packagename")) return { code: 0, stdout: "dev.piopio.sample.birds\n", stderr: "" };
		if (line.includes("resolve-activity")) return { code: 0, stdout: "priority=0 preferredOrder=0\ndev.piopio.sample.birds/.MainActivity\n", stderr: "" };
		if (line.includes("shell pidof")) return { code: 0, stdout: "1946\n", stderr: "" };
		if (line.includes("logcat")) return { code: 0, stdout: "--------- beginning of main\n12-31 15:43:21.339 I/System.out( 1946): Birds started\n", stderr: "" };
		return { code: 0, stdout: "", stderr: "" };
	};
	return { exec, calls };
}

describe("the SDK and the project", () => {
	it("finds the SDK where Android Studio keeps it, with the newest build-tools", () => {
		const root = sdk();
		expect(androidSdk({ ANDROID_HOME: root })).toMatchObject({ root, adb: join(root, "platform-tools/adb"), aapt2: join(root, "build-tools/35.0.0/aapt2") });
		expect(androidSdk({}, folder())).toBeUndefined();
	});

	it("knows a Gradle build with an app module, here or in android/", () => {
		const app = folder();
		writeFileSync(join(app, "settings.gradle.kts"), 'include(":app")');
		mkdirSync(join(app, "app"));
		writeFileSync(join(app, "app", "build.gradle.kts"), 'plugins { id("com.android.application") }');
		expect(isAndroidFolder(app)).toBe(true);
		expect(androidAppModule(app)).toBe("app");
		const flutter = folder();
		mkdirSync(join(flutter, "android", "app"), { recursive: true });
		writeFileSync(join(flutter, "android", "settings.gradle"), "include ':app'");
		writeFileSync(join(flutter, "android", "app", "build.gradle"), "apply plugin: 'com.android.application'");
		expect([...projectPlatforms(flutter)]).toEqual(["Android"]);
		const library = folder();
		writeFileSync(join(library, "settings.gradle"), "");
		writeFileSync(join(library, "build.gradle"), "plugins { id 'java-library' }");
		expect(isAndroidFolder(library)).toBe(false);
	});

	it("types plain ASCII only", () => {
		expect(typable("Ana Nu 42 a@b.c")).toBe(true);
		expect(typable("ñ")).toBe(false);
		expect(typable("rm `x`")).toBe(false);
	});
});

describe("the backend", () => {
	it("lists the virtual devices with the serial of the running one", async () => {
		const root = sdk();
		const { exec } = device(root);
		const devices = await new Android(androidSdk({ ANDROID_HOME: root })!, exec, () => undefined, folder()).devices();
		expect(devices).toEqual([{ avd: "Piopio_Pixel", name: "Piopio Pixel", serial: "emulator-5554" }]);
	});

	it("starts an emulator that's off and waits for Android to boot", async () => {
		const root = sdk();
		let started = false;
		const launched: string[] = [];
		const base = device(root, false);
		const exec: Exec = async (file, args, options) => {
			const line = args.join(" ");
			if (line === "devices") return { code: 0, stdout: `List of devices attached\n${started ? "emulator-5554\tdevice\n" : ""}`, stderr: "" };
			if (line.endsWith("getprop sys.boot_completed")) return { code: 0, stdout: "1\n", stderr: "" };
			return base.exec(file, args, options);
		};
		const android = new Android(androidSdk({ ANDROID_HOME: root })!, exec, (file, args) => {
			launched.push([file.replace(root, "$SDK"), ...args].join(" "));
			started = true;
		}, folder());
		expect(await android.boot("Piopio_Pixel")).toBe("emulator-5554");
		expect(launched).toEqual(["$SDK/emulator/emulator -avd Piopio_Pixel -no-snapshot-save -no-boot-anim"]);
	});

	it("says at once why an emulator that stopped while starting didn't start (68 §4.11)", async () => {
		const root = sdk();
		const base = device(root, false);
		const exec: Exec = async (file, args, options) => {
			if (args.join(" ") === "devices") return { code: 0, stdout: "List of devices attached\n", stderr: "" };
			return base.exec(file, args, options);
		};
		const output = "INFO         | Android emulator version 36.1.9\nFATAL        | Not enough space to create userdata partition. Available: 512.00 MB at /Users/me/.android/avd, need 7372.80 MB.\n";
		const android = new Android(androidSdk({ ANDROID_HOME: root })!, exec, () => ({ ended: () => output }), folder());
		const started = Date.now();
		expect(await android.boot("Piopio_Pixel", undefined, 60_000)).toEqual({
			error: "Piopio_Pixel stopped while starting: Not enough space to create userdata partition. Available: 512.00 MB at /Users/me/.android/avd, need 7372.80 MB. The disk is nearly full: free some space, then try again.",
		});
		expect(Date.now() - started).toBeLessThan(2_000);
	});

	it("reads the real emulator's output when it ends early", async () => {
		const root = sdk();
		writeFileSync(join(root, "emulator/emulator"), "#!/bin/sh\necho 'FATAL        | Not enough disk space to run AVD.' >&2\nexit 1\n");
		const base = device(root, false);
		const exec: Exec = async (file, args, options) => {
			if (args.join(" ") === "devices") return { code: 0, stdout: "List of devices attached\n", stderr: "" };
			return base.exec(file, args, options);
		};
		const android = new Android(androidSdk({ ANDROID_HOME: root })!, exec, undefined, folder());
		expect(await android.boot("Piopio_Pixel", undefined, 20_000)).toEqual({
			error: "Piopio_Pixel stopped while starting: Not enough disk space to run AVD. The disk is nearly full: free some space, then try again.",
		});
	});

	it("tells an emulator's reason from its output", () => {
		expect(emulatorFailure("emulator: ERROR: Unknown AVD name [Nope], use -list-avds to see valid list.\n")).toBe("Unknown AVD name [Nope], use -list-avds to see valid list.");
		expect(emulatorFailure("qemu: could not write: No space left on device\n")).toBe("qemu: could not write: No space left on device The disk is nearly full: free some space, then try again.");
		expect(emulatorFailure("")).toBe("it gave no reason.");
	});

	it("installs, launches, taps in pixels, types and reads the app's log", async () => {
		const root = sdk();
		const { exec, calls } = device(root);
		const android = new Android(androidSdk({ ANDROID_HOME: root })!, exec, () => undefined, folder());
		await android.devices();
		expect(await android.install("emulator-5554", "/a/app-debug.apk")).toBeUndefined();
		expect(await android.launchApp("emulator-5554", "dev.piopio.sample.birds")).toBeUndefined();
		expect(await android.tap("emulator-5554", 0.5, 0.25)).toBeUndefined();
		expect(await android.type("emulator-5554", "Ana Nu\nok")).toBeUndefined();
		const logs = await android.logs("emulator-5554", "dev.piopio.sample.birds", 5);
		expect(calls).toEqual(
			expect.arrayContaining([
				"$SDK/platform-tools/adb -s emulator-5554 install -r /a/app-debug.apk",
				"$SDK/platform-tools/adb -s emulator-5554 shell am force-stop dev.piopio.sample.birds",
				"$SDK/platform-tools/adb -s emulator-5554 shell am start -W -n dev.piopio.sample.birds/.MainActivity",
				"$SDK/platform-tools/adb -s emulator-5554 shell input tap 540 600",
				"$SDK/platform-tools/adb -s emulator-5554 shell input text 'Ana%sNu'",
				"$SDK/platform-tools/adb -s emulator-5554 shell input keyevent 66",
				"$SDK/platform-tools/adb -s emulator-5554 shell input text 'ok'",
			]),
		);
		expect(calls.some((c) => c.includes("logcat -d -v time -T") && c.endsWith("--pid=1946"))).toBe(true);
		expect(logs).toEqual(["12-31 15:43:21.339 I/System.out( 1946): Birds started"]);
	});
});

describe("the tools on an Android device", () => {
	it("lists it among the simulators and acts on it through adb", async () => {
		const root = sdk();
		const { exec: droid, calls } = device(root);
		const exec: Exec = async (file, args, options) => {
			if (file === "xcrun" && args[1] === "list") return { code: 1, stdout: "", stderr: "no Xcode" };
			if (args.includes("screencap")) return { code: 0, stdout: "", stderr: "" };
			if (args.includes("uiautomator")) return { code: 0, stdout: '<hierarchy><node text="" clickable="true" bounds="[400,500][700,700]"><node text="Add a bird" clickable="false" bounds="[450,560][650,640]" /></node></hierarchy>', stderr: "" };
			if (args[0] === "-s" && args[2] === "pull") {
				const png = Buffer.alloc(33);
				Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png, 0);
				png.write("IHDR", 12, "latin1");
				png.writeUInt32BE(540, 16);
				png.writeUInt32BE(1200, 20);
				writeFileSync(args[4]!, png);
				return { code: 0, stdout: "", stderr: "" };
			}
			return droid(file, args, options);
		};
		const android = new Android(androidSdk({ ANDROID_HOME: root })!, exec, () => undefined, folder());
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, android });
		const listed = await tools.simulator_devices({});
		expect(listed.content[0]).toMatchObject({ text: expect.stringContaining("● Piopio Pixel · Android · android:Piopio_Pixel (running)") });
		await tools.simulator_screenshot({ device: "Piopio Pixel" });
		const tapped = await tools.simulator_tap({ x: 270, y: 300, device: "Piopio Pixel" });
		expect(tapped.content[0]).toMatchObject({ text: "Tapped “Add a bird” at 270, 300 on Piopio Pixel." });
		expect(calls).toContain("$SDK/platform-tools/adb -s emulator-5554 shell input tap 540 600");
		// Turned, the screen's sides swap: the same fractions of the turned picture land on the turned screen.
		const turned = await tools.simulator_rotate({ orientation: "landscape", device: "Piopio Pixel" });
		expect(turned.content[0]).toMatchObject({ text: "Turned Piopio Pixel to landscape (turned left)." });
		expect(calls).toContain("$SDK/platform-tools/adb -s emulator-5554 shell settings put system accelerometer_rotation 0 && settings put system user_rotation 1");
		await tools.simulator_tap({ x: 270, y: 300, device: "Piopio Pixel" });
		expect(calls).toContain("$SDK/platform-tools/adb -s emulator-5554 shell input tap 1200 270");
		await tools.simulator_rotate({ orientation: "portrait", device: "Piopio Pixel" });
		await tools.simulator_press({ key: "back", device: "Piopio Pixel" });
		expect(calls).toContain("$SDK/platform-tools/adb -s emulator-5554 shell input keyevent 4");
		const refused = await tools.simulator_type({ text: "ñu", device: "Piopio Pixel" });
		expect(refused.isError).toBe(true);
		expect(refused.content[0]).toMatchObject({ text: expect.stringContaining("only ASCII") });
	});
});

describe("simulator_run on an emulator that's off (68 §4.17)", () => {
	it("starts it, then installs and launches the app", async () => {
		const root = sdk();
		let started = false;
		const launched: string[] = [];
		const base = device(root, false);
		const exec: Exec = async (file, args, options) => {
			if (file === "xcrun" && args[1] === "list") return { code: 1, stdout: "", stderr: "no Xcode" };
			const line = args.join(" ");
			if (line === "devices") return { code: 0, stdout: `List of devices attached\n${started ? "emulator-5554\tdevice\n" : ""}`, stderr: "" };
			if (line.endsWith("getprop sys.boot_completed")) return { code: 0, stdout: "1\n", stderr: "" };
			if (args.includes("screencap") || args.includes("pull")) return { code: 1, stdout: "", stderr: "no picture here" };
			return base.exec(file, args, options);
		};
		const android = new Android(androidSdk({ ANDROID_HOME: root })!, exec, (file, args) => {
			launched.push([file.replace(root, "$SDK"), ...args].join(" "));
			started = true;
		}, folder());
		const dir = folder();
		writeFileSync(join(dir, "app-debug.apk"), "");
		const r = await simulatorTools({ cwd: dir, exec, settleMs: 0, android }).simulator_run({ app: "app-debug.apk" });
		expect(launched).toEqual(["$SDK/emulator/emulator -avd Piopio_Pixel -no-snapshot-save -no-boot-anim"]);
		expect(base.calls).toContain(`$SDK/platform-tools/adb -s emulator-5554 install -r ${join(dir, "app-debug.apk")}`);
		expect(r.content[0]).toMatchObject({ text: expect.stringContaining("Started Piopio Pixel. dev.piopio.sample.birds is running on Piopio Pixel.") });
	});
});

describe("what a tap on Android hits", () => {
	const xml = `<?xml version='1.0' ?><hierarchy rotation="0">
<node text="" content-desc="" clickable="false" bounds="[0,0][1080,2400]">
<node text="Birds" content-desc="" clickable="false" bounds="[40,100][400,200]" />
<node text="" content-desc="" clickable="true" bounds="[0,300][1080,500]"><node text="Robin &amp; co" clickable="false" bounds="[40,340][500,420]" /><node text="2 seen" clickable="false" bounds="[40,420][300,480]" /></node>
<node text="" content-desc="Add" clickable="true" bounds="[900,2200][1040,2340]" />
</node></hierarchy>`;
	it("names the label under the point, the words in a pressed row, or an icon's description", () => {
		expect(elementAt(xml, 100, 150)).toBe("Birds");
		expect(elementAt(xml, 800, 450)).toBe("Robin & co 2 seen");
		expect(elementAt(xml, 950, 2250)).toBe("Add");
		expect(elementAt(xml, 500, 1500)).toBeUndefined();
	});
});
