/**
 * Touching the simulator (docs/spec/68 S3): one `piopio-sim` per device, started the first time a tool touches it and
 * kept running, since loading Xcode's SimulatorKit takes 150–350 ms and a touch then takes under 1 ms (68 S1). It
 * reads a command a line and answers a line (apps/mac/App/SimulatorInput/main.m). Every session shares them: the
 * device is the Mac's, not the session's.
 *
 * `PIOPIO_SIM` is the helper's path: the app and the engine launcher set it, as `PIOPIO_FM`. Without it there's no
 * touching, and the agent falls back to computer use on the Simulator app, as before S3.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";

/** A running helper for one device. */
export type InputLink = {
	/** The device's screen in pixels, as the helper read it. */
	size: { width: number; height: number };
	/** How this Xcode's touches are built: "complete" or "assembled" (main.m). */
	mode: string;
	/** Sends a command; undefined when it worked, else why not. */
	send(command: string, signal?: AbortSignal): Promise<string | undefined>;
};

/** The link to a device's helper, or why there's none. */
export type OpenInput = (udid: string, signal?: AbortSignal) => Promise<InputLink | string>;

const READY_MS = 20_000;
const COMMAND_MS = 15_000;
const IDLE_MS = 10 * 60_000;

type Running = { child: ChildProcessWithoutNullStreams; link: InputLink; idle?: NodeJS.Timeout };

/** One pool per helper path, for every session in this engine. */
const pools = new Map<string, OpenInput>();

/**
 * The helpers started from `helper`, one per device. `developerDir` is the Xcode to use (xcode-select's). A helper that
 * stops (the device shut down, Xcode moved) is started again on the next command.
 */
export function helperInput(helper: string, developerDir: () => Promise<string | undefined>): OpenInput {
	const known = pools.get(helper);
	if (known) return known;
	const running = new Map<string, Promise<Running | string>>();

	const start = async (udid: string): Promise<Running | string> => {
		if (!existsSync(helper)) return `piopio-sim isn't at ${helper}.`;
		const dir = await developerDir();
		const child = spawn(helper, [udid, ...(dir ? [dir] : [])], { stdio: ["pipe", "pipe", "pipe"] });
		const lines = createInterface({ input: child.stdout });
		const waiting: ((line: string | undefined) => void)[] = [];
		lines.on("line", (line) => waiting.shift()?.(line));
		const ended = new Promise<void>((done) => child.once("close", () => done()));
		void ended.then(() => {
			running.delete(udid);
			for (const w of waiting.splice(0)) w(undefined);
		});
		child.once("error", () => undefined);
		child.stderr.resume();
		const next = (ms: number, signal?: AbortSignal) =>
			new Promise<string | undefined>((resolve) => {
				const timer = setTimeout(() => {
					const i = waiting.indexOf(answer);
					if (i >= 0) waiting.splice(i, 1);
					resolve("timeout");
				}, ms);
				const answer = (line: string | undefined) => {
					clearTimeout(timer);
					resolve(line);
				};
				waiting.push(answer);
				signal?.addEventListener("abort", () => answer("stopped"), { once: true });
			});

		const first = await next(READY_MS);
		const ready = first ? /^ready (\d+) (\d+) (\S+)$/.exec(first) : null;
		if (!ready) {
			child.kill();
			if (first === "timeout") return "piopio-sim didn't start in time.";
			return first?.startsWith("error ") ? `Can't touch the simulator: ${first.slice(6)}.` : "piopio-sim stopped before it was ready.";
		}
		// One command at a time: the helper answers in order.
		let queue: Promise<unknown> = Promise.resolve();
		const self: Running = {
			child,
			link: {
				size: { width: Number(ready[1]), height: Number(ready[2]) },
				mode: ready[3]!,
				send: (command, signal) => {
					const result = queue.then(async () => {
						if (child.exitCode !== null || child.signalCode !== null) return "piopio-sim has stopped; try again.";
						const answer = next(COMMAND_MS, signal);
						child.stdin.write(`${command}\n`);
						const line = await answer;
						if (self.idle) clearTimeout(self.idle);
						self.idle = setTimeout(() => child.kill(), IDLE_MS);
						self.idle.unref();
						if (line === "ok") return undefined;
						if (line === undefined) return "piopio-sim stopped.";
						if (line === "timeout") return "The simulator didn't answer in time.";
						if (line === "stopped") return "Stopped.";
						return line.startsWith("error ") ? line.slice(6) : line;
					});
					queue = result.catch(() => undefined);
					return result;
				},
			},
		};
		// It ends with the engine: its stdin closes, and it leaves.
		child.unref();
		return self;
	};

	const open: OpenInput = async (udid) => {
		let pending = running.get(udid);
		if (!pending) {
			pending = start(udid);
			running.set(udid, pending);
			void pending.then((r) => typeof r === "string" && running.delete(udid));
		}
		const r = await pending;
		return typeof r === "string" ? r : r.link;
	};
	pools.set(helper, open);
	return open;
}

/** HID usages of the keys simulator_type types one by one; the rest is pasted (keyboard layouts differ on symbols). */
export function keyFor(char: string): { usage: number; shift: boolean } | undefined {
	const code = char.charCodeAt(0);
	if (char.length !== 1) return undefined;
	if (code >= 97 && code <= 122) return { usage: 4 + code - 97, shift: false };
	if (code >= 65 && code <= 90) return { usage: 4 + code - 65, shift: true };
	if (code >= 49 && code <= 57) return { usage: 30 + code - 49, shift: false };
	if (char === "0") return { usage: 39, shift: false };
	if (char === " ") return { usage: 44, shift: false };
	if (char === "\n") return { usage: 40, shift: false };
	if (char === "\t") return { usage: 43, shift: false };
	return undefined;
}

/** Text in runs: what's typed key by key, and what's pasted. */
export function textRuns(text: string): { typed: boolean; text: string }[] {
	const runs: { typed: boolean; text: string }[] = [];
	for (const char of text) {
		const typed = keyFor(char) !== undefined;
		const last = runs.at(-1);
		if (last && last.typed === typed) last.text += char;
		else runs.push({ typed, text: char });
	}
	return runs;
}

/** The keys simulator_press knows: HID usages, and the buttons that aren't keys (the Apple TV remote's too). */
export const PRESS_KEYS: Record<string, { usage: number } | { button: string }> = {
	home: { button: "home" },
	lock: { button: "lock" },
	return: { usage: 40 },
	escape: { usage: 41 },
	// The Apple TV remote, as the simulator maps a keyboard (checked on tvOS 27.3, 68 S2): Return selects, Esc is
	// Menu, Space is Play/Pause; the arrows move the focus and Home is the TV button.
	select: { usage: 40 },
	menu: { usage: 41 },
	play_pause: { usage: 44 },
	delete: { usage: 42 },
	tab: { usage: 43 },
	space: { usage: 44 },
	right: { usage: 79 },
	left: { usage: 80 },
	down: { usage: 81 },
	up: { usage: 82 },
};
