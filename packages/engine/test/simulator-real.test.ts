/**
 * Not run by default: the simulator tools against a real iOS Simulator (docs/spec/68 S0). It builds apps/ios inside
 * Piopio's sandbox, boots a simulator, runs the app, opens a link, takes a picture and reads the log, as a Build
 * session would. Runs only with PIOPIO_REAL_SIMULATOR=<a simulator's name or UDID>; pictures go to
 * PIOPIO_REAL_SIMULATOR_OUT when set, and PIOPIO_REAL_SIMULATOR_PROJECT builds another iOS project instead of apps/ios.
 * PIOPIO_REAL_SIMULATOR_PRINTS is a line the app prints when it starts, to check that simulator_logs shows it.
 * It's a heavy job (xcodebuild): run it through the shared lock (AGENTS.md).
 * The simulator is shut down at the end if it wasn't running before.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { projectCommandLine } from "../src/project-commands.js";
import { isIosProject, simulatorTools } from "../src/tools/simulator-tools.js";

const wanted = process.env.PIOPIO_REAL_SIMULATOR;
const out = process.env.PIOPIO_REAL_SIMULATOR_OUT;
const cwd = resolve(process.env.PIOPIO_REAL_SIMULATOR_PROJECT ?? resolve(import.meta.dirname, "../../../apps/ios"));

type Result = Awaited<ReturnType<ReturnType<typeof simulatorTools>["simulator_devices"]>>;

test.skipIf(!wanted)("the simulator tools on a real simulator", { timeout: 30 * 60_000 }, async () => {
	const shell = process.env.SHELL ?? "/bin/sh";
	const tools = simulatorTools({ cwd, shell: () => shell, wrap: (command, dir) => projectCommandLine(command, dir, { sandbox: true, mode: "auto_edit", network: "open", shell }) });
	const said = (r: Result) => r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
	let shots = 0;
	const keep = (name: string, r: Result) => {
		console.log(`── ${name}${r.isError ? " (error)" : ""}\n${said(r)}`);
		for (const c of r.content) {
			if (c.type !== "image") continue;
			shots++;
			if (out) {
				mkdirSync(out, { recursive: true });
				writeFileSync(join(out, `${String(shots).padStart(2, "0")}-${name}.png`), Buffer.from(c.data, "base64"));
			}
		}
		return r;
	};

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
		expect(keep("open_url", await tools.simulator_open_url({ url: "https://example.com", device: wanted })).isError).toBeFalsy();
		const logs = keep("logs", await tools.simulator_logs({ bundle_id: bundle, minutes: 5, device: wanted }));
		expect(logs.isError).toBeFalsy();
		// The sample app (PIOPIO_REAL_SIMULATOR_PRINTS) prints a line when it starts: it must reach simulator_logs.
		if (process.env.PIOPIO_REAL_SIMULATOR_PRINTS) expect(said(logs)).toContain(process.env.PIOPIO_REAL_SIMULATOR_PRINTS);
		expect(shots).toBeGreaterThanOrEqual(4);
	} finally {
		if (!wasRunning) execFileSync("xcrun", ["simctl", "shutdown", wanted!], { stdio: "ignore" });
	}
});
