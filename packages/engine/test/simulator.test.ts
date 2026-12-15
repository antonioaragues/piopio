import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decide } from "@piopio/pi-extensions";
import { findBuildable, isIosProject, parseDevices, pickDevice, simulatorExtension, simulatorTools, type Exec, type ExecResult, type RunLine } from "../src/tools/simulator-tools.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-sim-test-"));
	dirs.push(dir);
	return dir;
};

const LIST = JSON.stringify({
	devices: {
		"com.apple.CoreSimulator.SimRuntime.iOS-26-4": [{ udid: "OLD-1", name: "iPhone 17", state: "Shutdown", isAvailable: true }],
		"com.apple.CoreSimulator.SimRuntime.iOS-27-2": [
			{ udid: "IPAD-1", name: "iPad Pro 13-inch (M6)", state: "Shutdown", isAvailable: true },
			{ udid: "NEW-1", name: "iPhone 18 Pro", state: "Shutdown", isAvailable: true },
		],
		"com.apple.CoreSimulator.SimRuntime.watchOS-27-0": [{ udid: "W-1", name: "Apple Watch Ultra 4", state: "Shutdown", isAvailable: true }],
		"com.apple.CoreSimulator.SimRuntime.tvOS-27-2": [{ udid: "TV-GONE", name: "Apple TV", state: "Shutdown", isAvailable: false }],
	},
});

/** A fake xcrun, sips, plutil and open: records calls, answers from `answer`. */
function fakeExec(answer: (file: string, args: readonly string[]) => Partial<ExecResult> | undefined) {
	const calls: string[] = [];
	const exec: Exec = async (file, args) => {
		calls.push([file, ...args].join(" "));
		const a = answer(file, args) ?? {};
		return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
	};
	return { exec, calls };
}

/** Booted device list, screenshots written where asked, bundle ids from plutil. */
function simulator(booted: string | undefined, extra: (file: string, args: readonly string[]) => Partial<ExecResult> | undefined = () => undefined) {
	const list = JSON.parse(LIST) as { devices: Record<string, { udid: string; state: string }[]> };
	for (const runtime of Object.values(list.devices)) for (const d of runtime) if (d.udid === booted) d.state = "Booted";
	return fakeExec((file, args) => {
		const own = extra(file, args);
		if (own) return own;
		if (file === "xcrun" && args[1] === "list") return { stdout: JSON.stringify(list) };
		if (file === "xcrun" && args[1] === "io") {
			writeFileSync(args[args.length - 1]!, Buffer.from("PNGDATA"));
			return {};
		}
		if (file === "plutil" && args[1] === "CFBundleIdentifier") return { stdout: "com.example.Birds\n" };
		if (file === "plutil" && args[1] === "CFBundleExecutable") return { stdout: "Birds\n" };
		return undefined;
	});
}

const iosProject = () => {
	const dir = folder();
	mkdirSync(join(dir, "Birds.xcodeproj"));
	writeFileSync(join(dir, "Birds.xcodeproj", "project.pbxproj"), "buildSettings = {\n\t\t\t\tSDKROOT = iphoneos;\n}");
	return dir;
};

describe("which projects get the simulator", () => {
	it("an Xcode project for iOS, here or one folder down", () => {
		expect(isIosProject(iosProject())).toBe(true);
		const nested = folder();
		mkdirSync(join(nested, "App", "Birds.xcodeproj"), { recursive: true });
		writeFileSync(join(nested, "App", "Birds.xcodeproj", "project.pbxproj"), "SDKROOT = iphoneos;");
		expect(isIosProject(nested)).toBe(true);
	});

	it("a package or an XcodeGen spec that names iOS", () => {
		const pkg = folder();
		writeFileSync(join(pkg, "Package.swift"), 'let package = Package(name: "Birds", platforms: [.iOS(.v18)])');
		expect(isIosProject(pkg)).toBe(true);
		const gen = folder();
		writeFileSync(join(gen, "project.yml"), "targets:\n  Birds:\n    platform: iOS\n");
		expect(isIosProject(gen)).toBe(true);
	});

	it("not a Mac app, a Mac-only package or a web project", () => {
		const mac = folder();
		mkdirSync(join(mac, "Piopio.xcodeproj"));
		writeFileSync(join(mac, "Piopio.xcodeproj", "project.pbxproj"), "SDKROOT = macosx;");
		writeFileSync(join(mac, "Package.swift"), 'platforms: [.macOS(.v15)]');
		expect(isIosProject(mac)).toBe(false);
		const web = folder();
		writeFileSync(join(web, "package.json"), "{}");
		expect(isIosProject(web)).toBe(false);
	});

	it("builds a workspace before its project", () => {
		const dir = iosProject();
		mkdirSync(join(dir, "Birds.xcworkspace"));
		expect(findBuildable(dir)).toEqual({ kind: "workspace", path: join(dir, "Birds.xcworkspace") });
	});
});

describe("which simulator", () => {
	const devices = parseDevices(LIST);

	it("lists the available ones, newest runtime first", () => {
		expect(devices.map((d) => d.udid)).toEqual(["IPAD-1", "NEW-1", "W-1", "OLD-1"]);
		expect(devices[0]!.runtime).toBe("iOS 27.2");
	});

	it("picks the running one, else the newest iPhone; a name or UDID when asked", () => {
		expect(pickDevice(devices)?.udid).toBe("NEW-1");
		expect(pickDevice(devices.map((d) => (d.udid === "OLD-1" ? { ...d, state: "Booted" } : d)))?.udid).toBe("OLD-1");
		expect(pickDevice(devices, "ipad pro 13-inch (m6)")?.udid).toBe("IPAD-1");
		expect(pickDevice(devices, "W-1")?.udid).toBe("W-1");
		expect(pickDevice(devices, "watch")?.udid).toBe("W-1");
		expect(pickDevice(devices, "Galaxy")).toBeUndefined();
	});
});

describe("the tools", () => {
	it("says how to get a simulator when there is none", async () => {
		const { exec } = fakeExec(() => ({ stdout: JSON.stringify({ devices: {} }) }));
		const r = await simulatorTools({ cwd: folder(), exec }).simulator_devices({});
		expect(r.isError).toBe(true);
		expect(r.content[0]).toMatchObject({ text: expect.stringContaining("Xcode › Settings › Components") });
	});

	it("starts a simulator, opens its window and shows its screen", async () => {
		const { exec, calls } = simulator(undefined);
		const r = await simulatorTools({ cwd: folder(), exec, settleMs: 0 }).simulator_boot({});
		expect(r.isError).toBeUndefined();
		expect(calls).toContain("xcrun simctl bootstatus NEW-1 -b");
		expect(calls).toContain("open -a Simulator --args -CurrentDeviceUDID NEW-1");
		expect(r.content[1]).toEqual({ type: "image", data: Buffer.from("PNGDATA").toString("base64"), mimeType: "image/png" });
	});

	it("asks to start one before a picture, a launch or a link", async () => {
		const { exec } = simulator(undefined);
		const tools = simulatorTools({ cwd: folder(), exec });
		for (const r of [await tools.simulator_screenshot({}), await tools.simulator_run({ bundle_id: "com.example.Birds" }), await tools.simulator_open_url({ url: "birds://x" })]) {
			expect(r.isError).toBe(true);
			expect(r.content[0]).toMatchObject({ text: "iPhone 18 Pro isn't running. Start it with simulator_boot first." });
		}
	});

	it("installs and launches the built app, quitting the old copy, then looks", async () => {
		const dir = folder();
		const app = join(dir, "Birds.app");
		mkdirSync(app);
		writeFileSync(join(app, "Info.plist"), "<plist/>");
		const { exec, calls } = simulator("NEW-1");
		const r = await simulatorTools({ cwd: dir, exec, settleMs: 0 }).simulator_run({ app: "Birds.app" });
		expect(r.isError).toBeUndefined();
		expect(calls).toContain(`xcrun simctl install NEW-1 ${app}`);
		expect(calls).toContain("xcrun simctl launch --terminate-running-process NEW-1 com.example.Birds");
		expect(r.content[0]).toMatchObject({ text: "com.example.Birds is running on iPhone 18 Pro." });
		expect(r.content[1]).toMatchObject({ type: "image" });
	});

	it("reads only the app's log when given its bundle id", async () => {
		const { exec, calls } = simulator("NEW-1", (file, args) => {
			if (args[1] === "get_app_container") return { stdout: "/sim/Birds.app\n" };
			if (args[1] === "spawn") return { stdout: "Timestamp               Ty Process[PID:TID]\n2026-12-16 10:00:01 E  Birds[12:34] Fatal error: Index out of range\n" };
			return undefined;
		});
		const r = await simulatorTools({ cwd: folder(), exec }).simulator_logs({ bundle_id: "com.example.Birds" });
		expect(calls).toContain('xcrun simctl spawn NEW-1 log show --last 2m --style compact --predicate process == "Birds"');
		expect(r.content[0]).toMatchObject({ text: expect.stringContaining("Fatal error: Index out of range") });
		expect(r.content[0]).toMatchObject({ text: expect.not.stringContaining("Timestamp") });
	});

	describe("building", () => {
		const builder = (dir: string, result: { code: number; output: string }, schemes = ["Birds", "BirdsTests"]) => {
			const lines: string[] = [];
			const run: RunLine = async (line) => {
				lines.push(line);
				if (line.includes("'-list'")) return { code: 0, output: `Command line invocation...\n${JSON.stringify({ project: { schemes } })}`, timedOut: false };
				if (result.code === 0) {
					const products = /-derivedDataPath' '([^']+)'/.exec(line)![1]!;
					const app = join(products, "Build", "Products", "Debug-iphonesimulator", "Birds.app");
					mkdirSync(app, { recursive: true });
					writeFileSync(join(app, "Info.plist"), "<plist/>");
					dirs.push(products);
				}
				return { ...result, timedOut: false };
			};
			return { run, lines };
		};

		it("picks the scheme named like the project, runs xcodebuild confined, and says where the app is", async () => {
			const dir = iosProject();
			const { exec } = simulator(undefined);
			const { run, lines } = builder(dir, { code: 0, output: "** BUILD SUCCEEDED **" });
			const wrapped: string[] = [];
			const r = await simulatorTools({ cwd: dir, exec, run, wrap: (command) => (wrapped.push(command), `confined ${command}`) }).simulator_build({});
			expect(r.isError).toBeUndefined();
			expect(lines.every((l) => l.startsWith("confined "))).toBe(true);
			expect(lines[1]).toContain("'-scheme' 'Birds'");
			expect(lines[1]).toContain("'-destination' 'generic/platform=iOS Simulator'");
			expect(r.details).toMatchObject({ scheme: "Birds", bundleId: "com.example.Birds" });
			expect(r.content[0]).toMatchObject({ text: expect.stringContaining("Run it with simulator_run") });
		});

		it("asks which scheme when it can't tell", async () => {
			const dir = iosProject();
			const { exec } = simulator(undefined);
			const { run } = builder(dir, { code: 0, output: "" }, ["Alpha", "Beta"]);
			const r = await simulatorTools({ cwd: dir, exec, run, wrap: (c) => c }).simulator_build({});
			expect(r.isError).toBe(true);
			expect(r.content[0]).toMatchObject({ text: "Pick a scheme: Alpha, Beta." });
		});

		it("returns xcodebuild's error lines when it fails", async () => {
			const dir = iosProject();
			const { exec } = simulator(undefined);
			const output = ["CompileSwift normal arm64", "/p/Birds/ContentView.swift:12:5: error: cannot find 'Birdz' in scope", "** BUILD FAILED **"].join("\n");
			const { run } = builder(dir, { code: 65, output });
			const r = await simulatorTools({ cwd: dir, exec, run, wrap: (c) => c }).simulator_build({ scheme: "Birds" });
			expect(r.isError).toBe(true);
			expect(r.content[0]).toMatchObject({ text: expect.stringContaining("ContentView.swift:12:5: error: cannot find 'Birdz' in scope") });
			expect(r.content[0]).toMatchObject({ text: expect.not.stringContaining("CompileSwift") });
		});

		it("for a coding agent, there's no simulator_build: it builds with its own commands", () => {
			const names: string[] = [];
			const pi = { on: () => {}, registerTool: (t: { name: string }) => void names.push(t.name) };
			simulatorExtension({ cwd: folder() })(pi as never);
			expect(names).not.toContain("simulator_build");
			expect(names).toContain("simulator_run");
			names.length = 0;
			simulatorExtension({ cwd: folder(), wrap: (c) => c })(pi as never);
			expect(names).toContain("simulator_build");
		});
	});
});

describe("approvals", () => {
	it("looking and reading the log are reads; starting, building and running ask in Ask and Read only", () => {
		for (const tool of ["simulator_devices", "simulator_screenshot", "simulator_logs"]) expect(decide("read_only", tool, {}, "/p", []).action).toBe("allow");
		for (const tool of ["simulator_build", "simulator_run", "simulator_boot", "simulator_open_url"]) {
			expect(decide("ask", tool, {}, "/p", []).action).toBe("ask");
			expect(decide("auto_edit", tool, {}, "/p", []).action).toBe("allow");
		}
	});
});
