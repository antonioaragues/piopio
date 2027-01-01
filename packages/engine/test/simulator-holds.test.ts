// Which conversation holds which simulator (docs/spec/68 PN6, PN7): the holds themselves, and the tools over them.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SimulatorHolds } from "../src/tools/simulator-holds.js";
import { simulatorTools, type Exec } from "../src/tools/simulator-tools.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-sim-holds-"));
	dirs.push(dir);
	return dir;
};

/** Holds in a file of their own, on a clock the test moves, recording what they shut down. */
function holdsAt(start = 1_000_000) {
	let now = start;
	const shut: string[] = [];
	const holds = new SimulatorHolds({ file: join(folder(), "holds.json"), shutDown: async (udid) => void shut.push(udid), now: () => now });
	return { holds, shut, later: (ms: number) => (now += ms) };
}

describe("the holds", () => {
	it("one conversation holds a device; another is told who has it", () => {
		const { holds } = holdsAt();
		expect(holds.take("A", "iPhone 18 Pro", "chat-1")).toBeUndefined();
		expect(holds.take("A", "iPhone 18 Pro", "chat-2")).toMatchObject({ owner: "chat-1" });
		expect(holds.holder("A")?.owner).toBe("chat-1");
		expect(holds.held("chat-1").map((h) => h.udid)).toEqual(["A"]);
		expect(holds.held("chat-2")).toEqual([]);
	});

	it("deleting the conversation frees its devices and shuts down only what Piopio started", async () => {
		const { holds, shut } = holdsAt();
		holds.take("A", "iPhone 18 Pro", "chat-1", true);
		holds.take("B", "iPhone 17", "chat-1");
		// Acting on it again later doesn't forget that Piopio started it.
		holds.take("A", "iPhone 18 Pro", "chat-1");
		await holds.release("chat-1");
		expect(shut).toEqual(["A"]);
		expect(holds.holder("A")).toBeUndefined();
		expect(holds.take("B", "iPhone 17", "chat-2")).toBeUndefined();
	});

	it("a hold unused for 30 minutes ends: another conversation may take it, and the sweep shuts it down", async () => {
		const { holds, shut, later } = holdsAt();
		holds.take("A", "iPhone 18 Pro", "chat-1", true);
		later(29 * 60_000);
		expect(holds.holder("A")?.owner).toBe("chat-1");
		later(2 * 60_000);
		expect(holds.holder("A")).toBeUndefined();
		await holds.sweep();
		expect(shut).toEqual(["A"]);
		expect(holds.take("A", "iPhone 18 Pro", "chat-2")).toBeUndefined();
	});

	it("outlives the engine in its file, and a broken file is no holds", () => {
		const { holds } = holdsAt();
		holds.take("A", "iPhone 18 Pro", "chat-1");
		const again = new SimulatorHolds({ file: holds.file, shutDown: async () => undefined, now: () => 1_000_000 });
		expect(again.holder("A")?.owner).toBe("chat-1");
		writeFileSync(holds.file, "{ not json");
		expect(again.holder("A")).toBeUndefined();
	});
});

/** Two iPhones, both running; records calls. */
function simulator() {
	const calls: string[] = [];
	const exec: Exec = async (file, args) => {
		calls.push([file, ...args].join(" "));
		if (file === "xcrun" && args[1] === "list") {
			return {
				code: 0,
				stderr: "",
				stdout: JSON.stringify({
					devices: {
						"com.apple.CoreSimulator.SimRuntime.iOS-27-3": [
							{ udid: "A", name: "iPhone 18 Pro", state: "Booted", isAvailable: true },
							{ udid: "B", name: "iPhone 17", state: "Booted", isAvailable: true },
						],
					},
				}),
			};
		}
		if (file === "xcrun" && args[1] === "io") writeFileSync(args[args.length - 1]!, "PNG");
		return { code: 0, stdout: "", stderr: "" };
	};
	return { exec, calls };
}

describe("the tools with holds", () => {
	it("a conversation gets a free device, keeps it, and is refused another's", async () => {
		const { holds } = holdsAt(Date.now());
		const { exec, calls } = simulator();
		const first = simulatorTools({ cwd: folder(), exec, settleMs: 0, owner: "chat-1", holds });
		const second = simulatorTools({ cwd: folder(), exec, settleMs: 0, owner: "chat-2", holds });
		expect((await first.simulator_open_url({ url: "birds://a" })).isError).toBeUndefined();
		expect(holds.holder("A")?.owner).toBe("chat-1");
		// The second conversation, naming nothing, gets the other iPhone.
		expect((await second.simulator_open_url({ url: "birds://b" })).isError).toBeUndefined();
		expect(calls).toContain("xcrun simctl openurl B birds://b");
		expect(holds.holder("B")?.owner).toBe("chat-2");
		// Naming the first one's: refused, with what to do.
		const refused = await second.simulator_open_url({ url: "birds://c", device: "iPhone 18 Pro" });
		expect(refused.isError).toBe(true);
		expect(refused.content[0]).toMatchObject({ text: "iPhone 18 Pro is in use by another conversation. Use another one (simulator_devices lists them), or ask the user." });
		// Looking is fine.
		expect((await second.simulator_screenshot({ device: "iPhone 18 Pro" })).isError).toBeUndefined();
		// And the first keeps going to its own.
		await first.simulator_open_url({ url: "birds://d" });
		expect(calls).toContain("xcrun simctl openurl A birds://d");
	});

	it("when every iPhone is held elsewhere, it says to ask", async () => {
		const { holds } = holdsAt(Date.now());
		holds.take("A", "iPhone 18 Pro", "chat-1");
		holds.take("B", "iPhone 17", "chat-2");
		const r = await simulatorTools({ cwd: folder(), exec: simulator().exec, settleMs: 0, owner: "chat-3", holds }).simulator_open_url({ url: "birds://a" });
		expect(r.isError).toBe(true);
		expect(r.content[0]).toMatchObject({ text: expect.stringContaining("Every iPhone simulator is in use by another conversation") });
	});

	it("lists whose each device is", async () => {
		const { holds } = holdsAt(Date.now());
		holds.take("A", "iPhone 18 Pro", "chat-1");
		holds.take("B", "iPhone 17", "chat-2");
		const r = await simulatorTools({ cwd: folder(), exec: simulator().exec, owner: "chat-1", holds }).simulator_devices({});
		const said = (r.content[0] as { text: string }).text;
		expect(said).toContain("iPhone 18 Pro · iOS 27.3 · A (running) · yours");
		expect(said).toContain("iPhone 17 · iOS 27.3 · B (running) · in use by another conversation");
	});

	it.each(["simulator_boot", "simulator_run"] as const)("marks what %s started, so the hold's end shuts it down", async (tool) => {
		const { holds, shut } = holdsAt(Date.now());
		const calls: string[] = [];
		const exec: Exec = async (file, args) => {
			calls.push([file, ...args].join(" "));
			if (file === "xcrun" && args[1] === "list") {
				return { code: 0, stderr: "", stdout: JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-27-3": [{ udid: "A", name: "iPhone 18 Pro", state: "Shutdown", isAvailable: true }] } }) };
			}
			if (file === "xcrun" && args[1] === "io") writeFileSync(args[args.length - 1]!, "PNG");
			return { code: 0, stdout: "", stderr: "" };
		};
		const tools = simulatorTools({ cwd: folder(), exec, settleMs: 0, owner: "chat-1", holds, outputDir: folder() });
		const r = tool === "simulator_boot" ? await tools.simulator_boot({}) : await tools.simulator_run({ bundle_id: "com.example.Birds" });
		expect(r.isError).toBeUndefined();
		expect(calls).toContain("xcrun simctl bootstatus A -b");
		expect(holds.holder("A")).toMatchObject({ owner: "chat-1", started: true });
		await holds.release("chat-1");
		expect(shut).toEqual(["A"]);
	});
});
