/**
 * piopio-background: commands that keep running (docs/spec/05-build §9 TM4, roadmap PAR2). `bash` with
 * `background: true` (sandbox.ts) starts one here and returns at once; `process_output`, `process_stop` and
 * `process_list` read, stop and list them. Each runs in a process group of its own, so stopping it stops whatever it
 * started (`npm run dev` and the server under it). They never outlive the session.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export type BackgroundProcess = {
	id: string;
	command: string;
	/** The activity label the agent gave it. */
	description?: string;
	cwd: string;
	status: "running" | "exited" | "stopped";
	exitCode?: number | null;
	startedAt: string;
	endedAt?: string;
	/** Local addresses it printed (a dev server's), first seen first. */
	urls: string[];
	/** A project script the engine started, not the agent: Setup or Archive in a worktree (docs/spec/52 PJ1, PJ7). */
	script?: "setup" | "archive";
};

export const MAX_RUNNING = 8;
const KEEP_BYTES = 256 * 1024;
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9-]+\.localhost)(?::\d+)?(?:\/[^\s'"`<>)\]]*)?/gi;
// biome-ignore lint: ANSI escape sequences
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

/** Every running group, so they go when the engine exits, even without a clean shutdown (they're detached). */
const live = new Set<number>();
let exitHook = false;
function watchExit(): void {
	if (exitHook) return;
	exitHook = true;
	process.on("exit", () => {
		for (const pid of live) {
			try {
				process.kill(-pid, "SIGKILL");
			} catch {
				/* already gone */
			}
		}
	});
}

/** A command left running somewhere else (a server's workshop): `kill` reaches everything it started. */
export type Launched = { kill(signal: "SIGTERM" | "SIGKILL"): void };
/** Starts a command line there; `onEnd` comes once, with its exit code, or null when there's none. */
export type Launch = (commandLine: string, cwd: string, env: Record<string, string>, on: { output(data: Buffer): void; end(code: number | null): void }) => Launched;

type Entry = { info: BackgroundProcess; child?: ChildProcess; kill: (signal: NodeJS.Signals) => void; buffer: string; dropped: number; read: number; ended: Promise<void> };

/** The longest `wait` process_output takes, in seconds. */
export const MAX_WAIT_SECONDS = 300;
/** How long `until` waits when `wait` isn't given, in seconds. */
const DEFAULT_UNTIL_SECONDS = 30;

/** Why a wait for a background command ended. */
export type WaitEnd = "matched" | "ended" | "timeout" | "aborted";

/** A session's background processes: on this machine, or wherever `launch` starts them. */
export class ProcessManager {
	constructor(private readonly launch?: Launch) {}

	private readonly entries = new Map<string, Entry>();
	private next = 0;
	/**
	 * This manager's ids end in it (`p1-k3x`): the session gets a new manager each time it loads, and its count starts
	 * over, so a bare `p1` from an earlier load would name another command (and process_stop would stop it).
	 */
	private readonly tag = Math.random().toString(36).slice(2, 5).padEnd(3, "0");
	/** Called on every start, end or new address (the session state lists them). */
	onChange?: (processes: BackgroundProcess[]) => void;

	list(): BackgroundProcess[] {
		return [...this.entries.values()].map((e) => ({ ...e.info, urls: [...e.info.urls] }));
	}

	get(id: string): BackgroundProcess | undefined {
		const e = this.entries.get(id);
		return e ? { ...e.info, urls: [...e.info.urls] } : undefined;
	}

	/** Starts `commandLine` with `shell -c` in `cwd`; `command` is what the agent asked for (shown and listed). */
	start(command: string, commandLine: string, cwd: string, options: { shell: string; description?: string; env?: NodeJS.ProcessEnv; script?: BackgroundProcess["script"] } = { shell: "/bin/sh" }): BackgroundProcess {
		const running = [...this.entries.values()].filter((e) => e.info.status === "running").length;
		if (running >= MAX_RUNNING) throw new Error(`${MAX_RUNNING} background commands are already running. Stop one with process_stop first.`);
		const id = `p${++this.next}-${this.tag}`;
		const info: BackgroundProcess = { id, command, ...(options.description ? { description: options.description } : {}), cwd, status: "running", startedAt: new Date().toISOString(), urls: [], ...(options.script ? { script: options.script } : {}) };
		let resolveEnded!: () => void;
		const entry: Entry = { info, kill: () => {}, buffer: "", dropped: 0, read: 0, ended: new Promise((r) => (resolveEnded = r)) };
		this.entries.set(id, entry);
		const plain = { FORCE_COLOR: "0", NO_COLOR: "1" };
		const take = (data: Buffer) => this.append(entry, data.toString("utf8"));
		const close = (code: number | null) => {
			if (info.status === "running") info.status = "exited";
			info.exitCode = code;
			info.endedAt = new Date().toISOString();
			resolveEnded();
			this.changed();
		};
		if (this.launch) {
			// Nothing of this machine's environment goes along.
			const there = this.launch(commandLine, cwd, plain, { output: take, end: close });
			entry.kill = (signal) => there.kill(signal === "SIGKILL" ? "SIGKILL" : "SIGTERM");
			this.changed();
			return { ...info };
		}
		const child = spawn(options.shell, ["-c", commandLine], { cwd, env: { ...(options.env ?? process.env), ...plain }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
		entry.child = child;
		entry.kill = (signal) => {
			try {
				if (child.pid) process.kill(-child.pid, signal);
			} catch {
				child.kill(signal);
			}
		};
		if (child.pid) {
			live.add(child.pid);
			watchExit();
		}
		child.stdout?.on("data", take);
		child.stderr?.on("data", take);
		child.on("error", (error) => this.append(entry, `\n${error.message}\n`));
		child.on("close", (code) => {
			if (child.pid) live.delete(child.pid);
			close(code);
		});
		this.changed();
		return { ...info };
	}

	private append(entry: Entry, text: string): void {
		const clean = text.replace(ANSI, "").replace(/\r(?!\n)/g, "\n");
		entry.buffer += clean;
		if (entry.buffer.length > KEEP_BYTES) {
			const cut = entry.buffer.length - KEEP_BYTES;
			entry.buffer = entry.buffer.slice(cut);
			entry.dropped += cut;
		}
		let found = false;
		for (const m of clean.matchAll(LOCAL_URL)) {
			const url = m[0].replace(/[.,;:]+$/, "").replace("0.0.0.0", "localhost");
			if (!entry.info.urls.includes(url)) {
				entry.info.urls.push(url);
				found = true;
			}
		}
		if (found) this.changed();
	}

	/**
	 * Output from `since` (a position from an earlier read; the agent's own last read when omitted), or the last `tail`
	 * lines. `next` is where the following read starts.
	 */
	output(id: string, options: { since?: number; tail?: number; markRead?: boolean } = {}): { text: string; next: number; skipped: number; process: BackgroundProcess } {
		const e = this.entry(id);
		const end = e.dropped + e.buffer.length;
		let from = options.tail !== undefined ? end : (options.since ?? e.read);
		let text: string;
		if (options.tail !== undefined) {
			const lines = e.buffer.replace(/\n$/, "").split("\n");
			text = lines.slice(-Math.max(1, options.tail)).join("\n");
			from = end - text.length;
		} else text = e.buffer.slice(Math.max(0, from - e.dropped));
		const skipped = options.tail === undefined && from < e.dropped ? e.dropped - from : 0;
		if (options.markRead ?? options.since === undefined) e.read = end;
		return { text, next: end, skipped, process: { ...e.info, urls: [...e.info.urls] } };
	}

	/** Stops it and what it started: SIGTERM to its group, SIGKILL after `graceMs`. */
	async stop(id: string, graceMs = 3000): Promise<BackgroundProcess> {
		const e = this.entry(id);
		if (e.info.status === "running") {
			e.info.status = "stopped";
			e.kill("SIGTERM");
			const timer = setTimeout(() => e.kill("SIGKILL"), graceMs);
			await e.ended;
			clearTimeout(timer);
		}
		return { ...e.info, urls: [...e.info.urls] };
	}

	/** Waits until it prints a local address (a dev server is up), ends, or `ms` pass. */
	async settle(id: string, ms: number): Promise<void> {
		const e = this.entries.get(id);
		const until = Date.now() + ms;
		while (e && Date.now() < until && e.info.status === "running" && !e.info.urls.length) await new Promise((r) => setTimeout(r, 100));
	}

	/**
	 * Waits until what it printed since the agent's last read matches `until`, it ends, `ms` pass or `signal` aborts.
	 * Without `until` it waits for the end (or `ms`). Doesn't move the agent's read position.
	 */
	async wait(id: string, options: { until?: RegExp; ms: number; signal?: AbortSignal }): Promise<WaitEnd> {
		const e = this.entry(id);
		const deadline = Date.now() + options.ms;
		for (;;) {
			if (options.until && options.until.test(e.buffer.slice(Math.max(0, e.read - e.dropped)))) return "matched";
			if (e.info.status !== "running") return "ended";
			if (options.signal?.aborted) return "aborted";
			const left = deadline - Date.now();
			if (left <= 0) return "timeout";
			await Promise.race([e.ended, new Promise((r) => setTimeout(r, Math.min(100, left)))]);
		}
	}

	private entry(id: string): Entry {
		const e = this.entries.get(id);
		if (e) return e;
		const known = [...this.entries.keys()];
		const earlier = /^p\d+(-[a-z0-9]+)?$/.test(id) && !id.endsWith(`-${this.tag}`) ? " It may be from before this session last loaded: those were stopped then." : "";
		throw new Error(`There's no background command ${id}.${earlier} ${known.length ? `This session's are: ${known.join(", ")}.` : "This session has none now."}`);
	}

	/**
	 * Ports its running commands serve on this Mac: the local addresses they printed, and the ports their process groups
	 * listen on (`lsof`), for the project preview (docs/spec/22 §6).
	 */
	async ports(): Promise<number[]> {
		// Elsewhere, "localhost" isn't this machine's: nothing here to preview.
		if (this.launch) return [];
		const running = [...this.entries.values()].filter((e) => e.info.status === "running");
		const ports = new Set<number>();
		for (const e of running) for (const u of e.info.urls) {
			const port = Number(new URL(u).port || (u.startsWith("https") ? 443 : 80));
			if (port) ports.add(port);
		}
		const groups = running.flatMap((e) => (e.child?.pid ? [String(e.child.pid)] : []));
		if (groups.length) {
			const out = await new Promise<string>((resolve) => execFile("lsof", ["-a", "-nP", "-iTCP", "-sTCP:LISTEN", "-g", groups.join(",")], { timeout: 3000 }, (_e, stdout) => resolve(stdout ?? "")));
			for (const m of out.matchAll(/:(\d+) \(LISTEN\)/g)) ports.add(Number(m[1]));
		}
		return [...ports].sort((a, b) => a - b);
	}

	async stopAll(): Promise<void> {
		await Promise.all([...this.entries.values()].filter((e) => e.info.status === "running").map((e) => this.stop(e.info.id, 1000)));
	}

	private changed(): void {
		this.onChange?.(this.list());
	}
}

/** bash with `background: true`: started, with its first output, or why it didn't. */
export async function startInBackground(manager: ProcessManager, command: string, commandLine: string, cwd: string, options: { shell: string; description?: string }) {
	try {
		const started = manager.start(command, commandLine, cwd, options);
		await manager.settle(started.id, 2500);
		const first = manager.output(started.id);
		return { content: [{ type: "text" as const, text: startedText(first.process, first.text) }], details: { background: first.process } };
	} catch (error) {
		return { content: [{ type: "text" as const, text: (error as Error).message }], details: {}, isError: true };
	}
}

/** How a background command's start reads to the agent. */
export function startedText(p: BackgroundProcess, output: string): string {
	const lines = [`Started in the background as ${p.id}: ${shortCommand(p.command)}`];
	if (p.status !== "running") lines.push(`It already ended (exit ${p.exitCode ?? "?"}).`);
	if (p.urls.length) lines.push(`It's serving ${p.urls.join(", ")}`);
	lines.push(output.trim() ? `First output:\n${output.trimEnd()}` : "No output yet.");
	lines.push(`Read more with process_output {"id":"${p.id}"} (add "until" to wait for a line, like a server's ready message); stop it with process_stop when you're done with it.`);
	return lines.join("\n");
}

const SHORT_COMMAND = 80;

/** A command's first line, cut to fit one line: the agent wrote the rest and the heredocs in it would fill every read. */
export function shortCommand(command: string): string {
	const lines = command.trim().split("\n");
	const first = lines[0]!.trimEnd();
	return first.length > SHORT_COMMAND ? `${first.slice(0, SHORT_COMMAND - 1)}…` : lines.length > 1 ? `${first} …` : first;
}

/** One line per command: `p1-k3x · running · Starting the dev server · npm run dev · http://localhost:5173/`. */
export function describeProcess(p: BackgroundProcess): string {
	const state = p.status === "running" ? "running" : p.status === "stopped" ? "stopped" : `ended (exit ${p.exitCode ?? "?"})`;
	return [p.id, state, ...(p.description ? [p.description] : []), shortCommand(p.command), ...(p.urls.length ? [p.urls.join(", ")] : [])].join(" · ");
}

/** `until` as the agent wrote it, as a regular expression (case-insensitive, per line), or why it isn't one. */
function untilPattern(until: string): RegExp | string {
	try {
		return new RegExp(until, "im");
	} catch (error) {
		return `"until" isn't a valid regular expression: ${(error as Error).message}`;
	}
}

function waitNote(end: WaitEnd, until: string | undefined, seconds: number): string | undefined {
	if (end === "timeout") return until ? `(waited ${seconds} s: nothing matched /${until}/ yet)` : `(waited ${seconds} s: still running)`;
	if (end === "aborted") return "(stopped waiting: the turn was stopped)";
	if (end === "ended" && until) return `(it ended before anything matched /${until}/)`;
	return undefined;
}

/** process_output, process_stop and process_list, over the session's manager. */
export function backgroundExtension(processes: () => ProcessManager): ExtensionFactory {
	return (pi) => {
		pi.on("session_shutdown", () => {
			void processes().stopAll();
		});
		pi.registerTool({
			name: "process_output",
			label: "Read a background command",
			description:
				"What a command started with bash `background: true` printed since your last read (or its last lines with `tail`), and whether it's still running. To wait for it instead of sleeping in bash: `until` waits for a line (a server's ready message), `wait` alone waits for it to end.",
			promptSnippet: "process_output: read what a background command printed, or wait for a line from it",
			parameters: Type.Object({
				id: Type.String({ description: "Its id, as bash or process_list gave it (like p1-k3x)" }),
				tail: Type.Optional(Type.Number({ description: "Only its last N lines" })),
				until: Type.Optional(Type.String({ description: "First wait until its new output matches this regular expression (case-insensitive), like `ready|listening`, or until it ends" })),
				wait: Type.Optional(Type.Number({ description: `Seconds to wait at most, up to ${MAX_WAIT_SECONDS}: for \`until\` (default ${DEFAULT_UNTIL_SECONDS}), or alone, for it to end` })),
			}),
			async execute(_id: string, params: { id: string; tail?: number; until?: string; wait?: number }, signal?: AbortSignal) {
				try {
					const manager = processes();
					let note: string | undefined;
					if (params.until !== undefined || params.wait !== undefined) {
						const until = params.until !== undefined ? untilPattern(params.until) : undefined;
						if (typeof until === "string") return { content: [{ type: "text" as const, text: until }], details: {}, isError: true };
						const seconds = Math.min(MAX_WAIT_SECONDS, Math.max(0, params.wait ?? DEFAULT_UNTIL_SECONDS));
						const end = await manager.wait(params.id, { ...(until ? { until } : {}), ms: seconds * 1000, ...(signal ? { signal } : {}) });
						note = waitNote(end, params.until, seconds);
					}
					const r = manager.output(params.id, params.tail !== undefined ? { tail: params.tail, markRead: true } : {});
					const head = describeProcess(r.process);
					const body = r.text.trim() ? `${r.skipped ? `(${r.skipped} earlier characters dropped)\n` : ""}${r.text.trimEnd()}` : "(nothing new)";
					return { content: [{ type: "text" as const, text: [head, body, ...(note ? [note] : [])].join("\n") }], details: { process: r.process } };
				} catch (error) {
					return { content: [{ type: "text" as const, text: (error as Error).message }], details: {}, isError: true };
				}
			},
		} as never);
		pi.registerTool({
			name: "process_stop",
			label: "Stop a background command",
			description: "Stops a command started with bash `background: true`, and whatever it started.",
			promptSnippet: "process_stop: stop a background command",
			parameters: Type.Object({ id: Type.String({ description: "Its id, as bash or process_list gave it (like p1-k3x)" }) }),
			async execute(_id: string, params: { id: string }) {
				try {
					const p = await processes().stop(params.id);
					// The state says it: "stopped", or "ended (exit 1)" when it had already ended on its own.
					return { content: [{ type: "text" as const, text: describeProcess(p) }], details: { process: p } };
				} catch (error) {
					return { content: [{ type: "text" as const, text: (error as Error).message }], details: {}, isError: true };
				}
			},
		} as never);
		pi.registerTool({
			name: "process_list",
			label: "List background commands",
			description: "The commands started with bash `background: true` in this session: running, stopped or ended.",
			promptSnippet: "process_list: list background commands",
			parameters: Type.Object({}),
			async execute() {
				const list = processes().list();
				return { content: [{ type: "text" as const, text: list.length ? list.map(describeProcess).join("\n") : "No background commands." }], details: { processes: list } };
			},
		} as never);
	};
}
