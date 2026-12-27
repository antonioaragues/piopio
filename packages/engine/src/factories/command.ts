/** Runs a job's command (Check's, the base's): its output's end, its exit and whether its time ran out. */
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { NetworkFilter } from "../network-filter.js";
import { awakeTimer } from "../wake.js";
import type { WorkshopProjects } from "../workshop/projects.js";
import { quote } from "../workshop/tools.js";
import type { CommandRun } from "./runner.js";

const MAX_OUTPUT = 1_000_000;
/** From asking a command to end to ending it. */
const GRACE_MS = 5_000;

/**
 * Its time, or a stop, ends everything it started: ending only the shell left a hung test runner going, and the job
 * waited for it for as long as it held the output open. Its time counts only while the Mac is awake.
 */
export function runCommand(shell: string, line: string, cwd: string, o: { timeoutMs: number; signal: AbortSignal; graceMs?: number }): Promise<CommandRun> {
	return new Promise((resolve) => {
		const child = spawn(shell, ["-c", line], { cwd, env: { ...process.env, CI: "1" }, detached: true });
		let output = "";
		let timedOut = false;
		let forced: NodeJS.Timeout | undefined;
		// Each stream decodes its own bytes, so a character cut between two writes comes out whole.
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		const add = (chunk: string) => {
			output += chunk;
			if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT);
		};
		child.stdout.on("data", add);
		child.stderr.on("data", add);
		const signal = (name: NodeJS.Signals) => {
			try {
				if (child.pid) process.kill(-child.pid, name);
			} catch {
				// Nothing of it is left.
			}
		};
		const end = () => {
			if (forced) return;
			signal("SIGTERM");
			forced = setTimeout(() => {
				signal("SIGKILL");
				// One that moved to a group of its own still holds the output; the job doesn't wait for it.
				child.stdout.destroy();
				child.stderr.destroy();
			}, o.graceMs ?? GRACE_MS);
		};
		const time = awakeTimer({
			limitMs: o.timeoutMs,
			onLimit: () => {
				timedOut = true;
				end();
			},
		});
		const done = (exit: number | null, more = "") => {
			time.stop();
			clearTimeout(forced);
			o.signal.removeEventListener("abort", end);
			resolve({ exit, output: output + more, ms: time.ms(), timedOut });
		};
		o.signal.addEventListener("abort", end, { once: true });
		if (o.signal.aborted) end();
		child.on("close", (code) => done(code));
		child.on("error", (error) => done(null, `\n${error.message}`));
	});
}

/**
 * The same in a server's workshop (docs/spec/56 SF38). A workshop that goes away says nothing about the command, so it
 * throws: that's never evidence.
 */
export async function runWorkshopCommand(projects: WorkshopProjects, network: NetworkFilter, command: string, cwd: string, o: { timeoutMs: number; signal: AbortSignal; graceMs?: number }): Promise<CommandRun> {
	let output = "";
	let timedOut = false;
	let forced: NodeJS.Timeout | undefined;
	const [term, kill] = [new AbortController(), new AbortController()];
	const decoders = { out: new StringDecoder("utf8"), err: new StringDecoder("utf8") };
	const add = (chunk: string) => void (output = (output + chunk).slice(-MAX_OUTPUT));
	const end = () => {
		if (forced) return;
		term.abort();
		forced = setTimeout(() => kill.abort(), o.graceMs ?? GRACE_MS);
	};
	const time = awakeTimer({
		limitMs: o.timeoutMs,
		onLimit: () => {
			timedOut = true;
			end();
		},
	});
	o.signal.addEventListener("abort", end, { once: true });
	try {
		if (o.signal.aborted) return { exit: null, output, ms: 0, timedOut };
		const r = await projects.workshop.run(projects.projectAt(cwd)!, `exec bash -c ${quote(command)}`, { cwd, env: { CI: "1" }, network, terminate: term.signal, signal: kill.signal, onOutput: (d, from) => add(decoders[from].write(d)) });
		add(decoders.out.end() + decoders.err.end());
		return { exit: r.exit, output, ms: time.ms(), timedOut };
	} finally {
		time.stop();
		clearTimeout(forced);
		o.signal.removeEventListener("abort", end);
	}
}
