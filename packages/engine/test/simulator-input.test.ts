// Touching the simulator (docs/spec/68 S3): the tools over a fake piopio-sim, and the helper's process over a script.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { helperInput, keyFor, textRuns, type InputLink, type OpenInput } from "../src/tools/simulator-input.js";
import { pngSize, simulatorExtension, simulatorTools, type Exec } from "../src/tools/simulator-tools.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-sim-input-"));
	dirs.push(dir);
	return dir;
};

/** The start of a PNG: enough for its size. */
const png = (width: number, height: number) => {
	const b = Buffer.alloc(33);
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b, 0);
	b.writeUInt32BE(13, 8);
	b.write("IHDR", 12, "latin1");
	b.writeUInt32BE(width, 16);
	b.writeUInt32BE(height, 20);
	return b;
};

/** iPhone 18 Pro running; pictures 600 × 1300; records every call, pbcopy's text too. */
function simulator() {
	const calls: string[] = [];
	const exec: Exec = async (file, args, options) => {
		calls.push([file, ...args].join(" ") + (options?.input !== undefined ? ` <<${options.input}` : "") + (options?.env?.LC_ALL ? ` LC_ALL=${options.env.LC_ALL}` : ""));
		if (file === "xcrun" && args[1] === "list") {
			return { code: 0, stderr: "", stdout: JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-27-3": [{ udid: "NEW-1", name: "iPhone 18 Pro", state: "Booted", isAvailable: true }] } }) };
		}
		if (file === "xcrun" && args[1] === "io") writeFileSync(args[args.length - 1]!, png(600, 1300));
		return { code: 0, stdout: "", stderr: "" };
	};
	return { exec, calls };
}

/** A piopio-sim that says ok to everything, or what `answer` says. */
function fakeInput(answer: (command: string) => string | undefined = () => undefined) {
	const sent: string[] = [];
	const link: InputLink = { size: { width: 1206, height: 2622 }, mode: "complete", send: async (command) => (sent.push(command), answer(command)) };
	const input: OpenInput = async () => link;
	return { input, sent };
}

describe("the input tools", () => {
	it("taps a point of the last picture, as fractions of the screen, then looks", async () => {
		const { exec } = simulator();
		const { input, sent } = fakeInput();
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, input });
		await tools.simulator_screenshot({});
		const r = await tools.simulator_tap({ x: 300, y: 650 });
		expect(sent).toEqual(["describe 0.50000 0.50000", "tap 0.50000 0.50000"]);
		expect(r.isError).toBeUndefined();
		expect(r.content[0]).toMatchObject({ text: "Tapped at 300, 650 on iPhone 18 Pro." });
		expect(r.content[1]).toMatchObject({ type: "image" });
	});

	it("says the words it touched, when the screen has some there (an older helper's refusal says none)", async () => {
		const { exec } = simulator();
		const { input } = fakeInput((c) => (c.startsWith("describe") ? "text Add a bird" : undefined));
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, input });
		await tools.simulator_screenshot({});
		expect((await tools.simulator_tap({ x: 300, y: 650 })).content[0]).toMatchObject({ text: "Tapped “Add a bird” at 300, 650 on iPhone 18 Pro." });
		const old = fakeInput((c) => (c.startsWith("describe") ? "unknown command: describe 0.5 0.5" : undefined));
		const before = simulatorTools({ cwd: folder(), exec, settleMs: 0, input: old.input });
		await before.simulator_screenshot({});
		expect((await before.simulator_tap({ x: 300, y: 650 })).content[0]).toMatchObject({ text: "Tapped at 300, 650 on iPhone 18 Pro." });
	});

	it("takes a picture first when it hasn't shown one, and refuses a point outside it", async () => {
		const { exec, calls } = simulator();
		const { input, sent } = fakeInput();
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, input });
		expect((await tools.simulator_tap({ x: 60, y: 130 })).isError).toBeUndefined();
		expect(calls.some((c) => c.includes(" io NEW-1 screenshot"))).toBe(true);
		expect(sent).toEqual(["describe 0.10000 0.10000", "tap 0.10000 0.10000"]);
		const outside = await tools.simulator_tap({ x: 900, y: 10 });
		expect(outside.isError).toBe(true);
		expect(outside.content[0]).toMatchObject({ text: "900, 10 is outside the last picture, which is 600 × 1300." });
	});

	it("swipes between two points in the time asked, within limits", async () => {
		const { exec } = simulator();
		const { input, sent } = fakeInput();
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, input });
		await tools.simulator_screenshot({});
		await tools.simulator_swipe({ from_x: 300, from_y: 1040, to_x: 300, to_y: 260 });
		await tools.simulator_swipe({ from_x: 0, from_y: 0, to_x: 600, to_y: 1300, duration_ms: 60_000 });
		expect(sent).toEqual(["swipe 0.50000 0.80000 0.50000 0.20000 300", "swipe 0.00000 0.00000 1.00000 1.00000 5000"]);
	});

	it("types letters, digits and spaces key by key, and pastes the rest", async () => {
		const { exec, calls } = simulator();
		const { input, sent } = fakeInput();
		const r = await simulatorTools({ cwd: folder(), exec, settleMs: 0, input }).simulator_type({ text: "Hi 2ñ!\n" });
		expect(sent).toEqual(["key 11 shift", "key 12", "key 44", "key 31", "key 25 command", "key 40"]);
		expect(calls).toContain("xcrun simctl pbcopy NEW-1 <<ñ! LC_ALL=en_US.UTF-8");
		expect(r.content[0]).toMatchObject({ text: "Typed 7 characters on iPhone 18 Pro." });
	});

	it("presses the keys and buttons it knows, and says which when it doesn't", async () => {
		const { exec } = simulator();
		const { input, sent } = fakeInput();
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, input });
		await tools.simulator_press({ key: "home" });
		await tools.simulator_press({ key: "Return" });
		const unknown = await tools.simulator_press({ key: "volume" });
		expect(sent).toEqual(["button home", "key 40"]);
		expect(unknown.isError).toBe(true);
		expect(unknown.content[0]).toMatchObject({ text: expect.stringContaining("home, lock, return") });
	});

	it("turns the device by name, as UIDeviceOrientation numbers it, and refuses a name it doesn't know", async () => {
		const { exec } = simulator();
		const { input, sent } = fakeInput();
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, input });
		const turned = await tools.simulator_rotate({ orientation: "landscape" });
		await tools.simulator_rotate({ orientation: "Landscape right" });
		await tools.simulator_rotate({ orientation: "portrait" });
		expect(sent).toEqual(["rotate 3", "rotate 4", "rotate 1"]);
		expect(turned.content[0]).toMatchObject({ text: "Turned iPhone 18 Pro to landscape (turned left)." });
		expect(turned.content[1]).toMatchObject({ type: "image" });
		const unknown = await tools.simulator_rotate({ orientation: "sideways" });
		expect(unknown.isError).toBe(true);
		expect(unknown.content[0]).toMatchObject({ text: expect.stringContaining("portrait, landscape") });
	});

	it("says why it can't touch, with computer use as the way round", async () => {
		const { exec } = simulator();
		const broken: OpenInput = async () => "Can't touch the simulator: no SimulatorKit in /Applications/Xcode-beta.app/Contents.";
		const r = await simulatorTools({ cwd: folder(), exec, settleMs: 0, input: broken }).simulator_press({ key: "home" });
		expect(r.isError).toBe(true);
		expect(r.content[0]).toMatchObject({ text: expect.stringContaining("no SimulatorKit") });
		expect(r.content[0]).toMatchObject({ text: expect.stringContaining("computer use") });
		const refused = await simulatorTools({ cwd: folder(), exec, settleMs: 0, input: fakeInput(() => "the simulator didn't answer").input }).simulator_tap({ x: 1, y: 1 });
		expect(refused.isError).toBe(true);
		expect(refused.content).toHaveLength(1);
	});

	it("are offered only when Piopio can touch the device, with a prompt that says so", () => {
		const names: string[] = [];
		const sections: string[] = [];
		const pi = {
			on: (_e: string, f: (event: unknown) => void) => {
				const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
				f(event);
				sections.push(event.systemPromptOptions.sections.simulator ?? "");
			},
			registerTool: (t: { name: string }) => names.push(t.name),
		};
		const saved = process.env.PIOPIO_SIM;
		delete process.env.PIOPIO_SIM;
		try {
			simulatorExtension({ cwd: folder() })(pi as never);
			expect(names).not.toContain("simulator_tap");
			expect(sections.at(-1)).toContain("computer use");
			names.length = 0;
			simulatorExtension({ cwd: folder(), input: fakeInput().input })(pi as never);
			expect(names).toEqual(expect.arrayContaining(["simulator_tap", "simulator_swipe", "simulator_type", "simulator_press"]));
			expect(sections.at(-1)).toContain("Points are pixels");
		} finally {
			if (saved !== undefined) process.env.PIOPIO_SIM = saved;
		}
	});
});

describe("typing", () => {
	it("knows the keys that are the same on every keyboard layout", () => {
		expect(keyFor("a")).toEqual({ usage: 4, shift: false });
		expect(keyFor("Z")).toEqual({ usage: 29, shift: true });
		expect(keyFor("0")).toEqual({ usage: 39, shift: false });
		expect(keyFor("@")).toBeUndefined();
		expect(textRuns("ok, go")).toEqual([
			{ typed: true, text: "ok" },
			{ typed: false, text: "," },
			{ typed: true, text: " go" },
		]);
	});

	it("reads a picture's size from its header", () => {
		expect(pngSize(png(644, 1400))).toEqual({ width: 644, height: 1400 });
		expect(pngSize(Buffer.from("PNGDATA"))).toBeUndefined();
	});
});

describe("piopio-sim's process", () => {
	/** A stand-in for the helper: ready, then ok to every line but "fail". */
	const script = (first = "ready 1206 2622 complete") => {
		const path = join(folder(), "piopio-sim");
		writeFileSync(path, `#!/bin/sh\necho "$1 $2" > "$(dirname "$0")/args"\necho "${first}"\nwhile read line; do case "$line" in fail*) echo "error it broke";; *) echo ok;; esac; done\n`);
		chmodSync(path, 0o755);
		return path;
	};

	it("starts once per device, reads the screen's size, and answers each command", async () => {
		const helper = script();
		const open = helperInput(helper, async () => "/Applications/Xcode.app/Contents/Developer");
		const link = await open("NEW-1");
		expect(typeof link).not.toBe("string");
		const l = link as InputLink;
		expect(l.size).toEqual({ width: 1206, height: 2622 });
		expect(l.mode).toBe("complete");
		expect(await l.send("tap 0.5 0.5")).toBeUndefined();
		expect(await l.send("fail now")).toBe("it broke");
		expect(await open("NEW-1")).toBe(link);
		expect(helperInput(helper, async () => undefined)).toBe(open);
	});

	it("says why when the helper refuses the device or isn't there", async () => {
		const refusing = helperInput(script("error no simulator called NOPE"), async () => undefined);
		expect(await refusing("NOPE")).toBe("Can't touch the simulator: no simulator called NOPE.");
		expect(await helperInput(join(folder(), "missing"), async () => undefined)("NEW-1")).toMatch(/^piopio-sim isn't at /);
	});
});

// 68 S2: an Apple TV's remote, checked on tvOS 27.3.
describe("an Apple TV", () => {
	function appleTV() {
		const calls: string[] = [];
		const exec: Exec = async (file, args) => {
			calls.push([file, ...args].join(" "));
			if (file === "xcrun" && args[1] === "list") {
				return { code: 0, stderr: "", stdout: JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.tvOS-27-3": [{ udid: "TV-1", name: "Apple TV 4K (4th generation)", state: "Booted", isAvailable: true }] } }) };
			}
			if (file === "xcrun" && args[1] === "io") writeFileSync(args[args.length - 1]!, png(1920, 1080));
			return { code: 0, stdout: "", stderr: "" };
		};
		return { exec, calls };
	}

	it("takes the remote's keys and isn't touched", async () => {
		const { input, sent } = fakeInput();
		const tools = simulatorTools({ cwd: folder(), exec: appleTV().exec, settleMs: 0, input });
		for (const key of ["right", "select", "menu", "play_pause", "home"]) await tools.simulator_press({ key, device: "Apple TV 4K (4th generation)" });
		expect(sent).toEqual(["key 79", "key 40", "key 41", "key 44", "button home"]);
		const tap = await tools.simulator_tap({ x: 10, y: 10, device: "Apple TV 4K (4th generation)" });
		expect(tap.isError).toBe(true);
		expect(tap.content[0]).toMatchObject({ text: expect.stringContaining("An Apple TV isn't touched") });
		expect((await tools.simulator_rotate({ orientation: "landscape", device: "Apple TV 4K (4th generation)" })).content[0]).toMatchObject({ text: "An Apple TV doesn't turn." });
		expect(sent).toHaveLength(5);
	});
});
