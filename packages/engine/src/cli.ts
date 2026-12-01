#!/usr/bin/env node
/**
 * piopio: Piopio from a script, a cron job or CI (roadmap PAR11), as `claude -p` and `codex exec` are. It's a client
 * of the engine that the app uses, over the same socket, so a run has the same settings, sandbox, approvals and
 * models, and shows up in the app afterwards like any other conversation. The first command of spec 41's CLI (MS4).
 *
 *   piopio ask "<prompt>" [--cwd <folder>] [--mode read-only|ask|auto-edit|full-auto] [--model <provider>/<id>] [--json]
 *   piopio mcp [--name "<client>"]
 *   piopio list [--project <name>] [--json]
 *   piopio read <id> [--last] [--json]
 *   piopio send <id> "<message>" [--wait] [--json]
 *   piopio wait <id> [--timeout <seconds>] [--json]
 *
 * `ask --project <name>` works in a project's folder. `list`, `read`, `send` and `wait` (spec 41 MS4) follow your
 * conversations from a script: `wait` (and `send --wait`) exits 0 when it's done, 1 failed or stopped, 4 when Piopio
 * waits for you (what for goes to stderr: you answer in the app), 5 when the time ran out. Unlike `ask`, these don't
 * answer Piopio's questions for you: the conversation is yours, in the app.
 *
 * `piopio mcp` is Piopio as an MCP server over stdio (spec 41 MS2), for clients that start a command (Claude Desktop,
 * some editors): it asks the engine for a token for its own grant, named after `--name` (you approve it on Piopio's
 * sheet the first time), and passes MCP between stdio and the engine's loopback server. It refuses to run under a
 * process Piopio started (PIOPIO_ENGINE_CHILD): those agents already have Piopio's tools.
 *
 * - A Build conversation in `--cwd` (the current folder by default), in `--mode` (else the folder's own), on `--model`
 *   (else the default). Its progress goes to stderr, its answer to stdout, and the exit code says how it ended:
 *   0 done, 1 failed or stopped, 2 usage, 3 no engine.
 * - Nobody is there to approve: a call that would ask is refused, with why on stderr, and the model hears that it was
 *   a headless run. A question is answered "decide yourself and say what you assumed"; a plan is approved, and the
 *   mode still decides what its steps may do.
 * - `--json`: each batch of the conversation's events as a line of JSON on stdout, then a `result` line.
 * - The engine runs as the app's background engine. When it isn't running, `piopio` starts the background engine if
 *   it's set up (Settings › General › Keep Piopio running after you quit), and otherwise says to open Piopio.
 * - Until spec 41's grants (MS0), it can do what any program you run can: talk to your engine.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server as McpServer } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Snapshot } from "@piopio/protocol";
import { enginePaths } from "./paths.js";
import { standing, transcriptMarkdown, workedLine } from "./outside/transcript.js";

type Ref = { kind: string; id: string };
type Prompt = { id: string; kind: string; title: string; detail?: string; reason?: string };
type Item = { kind: string; id?: string; tool?: string; status?: string; args?: Record<string, unknown>; parts?: { type: string; text?: string }[]; error?: string };
type Events = { subscriptionId: string; events: { type: string; item?: Item; state?: { status: string; prompts?: Prompt[] } }[] };

const USAGE = `Usage: piopio ask "<prompt>" [--cwd <folder> | --project <name>] [--mode read-only|ask|auto-edit|full-auto] [--model <provider>/<id>] [--json]
       piopio list [--project <name>] [--json]
       piopio read <id> [--last] [--json]
       piopio send <id> "<message>" [--wait] [--json]
       piopio wait <id> [--timeout <seconds>] [--json]
       piopio mcp [--name "<client>"]`;
const MODES: Record<string, string> = { "read-only": "read_only", ask: "ask", "auto-edit": "auto_edit", "full-auto": "full_auto" };

/** Nobody is there to approve: what the model hears when a call needs the user. */
export const HEADLESS_DENIAL = "Nobody is there to approve this: it's a headless run (piopio ask). Do without it, or say in your answer what the user should run or allow.";
export const HEADLESS_ANSWER = "Nobody is there to answer: it's a headless run (piopio ask). Decide yourself, and say in your answer what you assumed.";

export type AskOptions = { prompt: string; cwd: string; project?: string; mode?: string; model?: { provider: string; id: string }; json: boolean };

/** The command line, or why it's wrong. */
export function parseArgs(argv: readonly string[], cwd = process.cwd()): AskOptions | { error: string } {
	const [command, ...rest] = argv;
	if (command !== "ask") return { error: command ? `Unknown command “${command}”.\n${USAGE}` : USAGE };
	let prompt: string | undefined;
	const options: Omit<AskOptions, "prompt"> = { cwd, json: false };
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		const value = () => {
			const v = rest[++i];
			if (v === undefined) throw new Error(`${arg} needs a value.`);
			return v;
		};
		try {
			if (arg === "--json") options.json = true;
			else if (arg === "--cwd") options.cwd = value();
			else if (arg === "--project") options.project = value();
			else if (arg === "--wait") continue; // ask always waits
			else if (arg === "--mode") {
				const m = value();
				if (!MODES[m]) return { error: `--mode is read-only, ask, auto-edit or full-auto, not “${m}”.` };
				options.mode = MODES[m];
			} else if (arg === "--model") {
				const m = value();
				const at = m.indexOf("/");
				if (at <= 0 || at === m.length - 1) return { error: `--model is <provider>/<id>, like openrouter/anthropic/claude-sonnet-5.5.` };
				options.model = { provider: m.slice(0, at), id: m.slice(at + 1) };
			} else if (arg.startsWith("--")) return { error: `Unknown option ${arg}.\n${USAGE}` };
			else if (prompt === undefined) prompt = arg;
			else return { error: `One prompt, in quotes.\n${USAGE}` };
		} catch (error) {
			return { error: (error as Error).message };
		}
	}
	if (!prompt?.trim()) return { error: USAGE };
	return { prompt, ...options };
}

class Client {
	private buf = "";
	private id = 1;
	private readonly waiters = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
	onEvents?: (n: Events) => void;

	constructor(private readonly socket: Socket) {
		socket.setEncoding("utf8");
		socket.on("data", (d: string) => {
			this.buf += d;
			for (let i = this.buf.indexOf("\n"); i !== -1; i = this.buf.indexOf("\n")) {
				const line = this.buf.slice(0, i);
				this.buf = this.buf.slice(i + 1);
				if (line) this.message(JSON.parse(line) as { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message: string } });
			}
		});
		socket.on("close", () => {
			for (const w of this.waiters.values()) w.reject(new Error("The engine closed the connection."));
		});
	}

	static connect(path: string): Promise<Client> {
		return new Promise((resolve, reject) => {
			const s = createConnection(path, () => resolve(new Client(s)));
			s.once("error", reject);
		});
	}

	call<T>(method: string, params: unknown): Promise<T> {
		const id = this.id++;
		this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		return new Promise((resolve, reject) => this.waiters.set(id, { resolve: resolve as (v: unknown) => void, reject }));
	}

	close(): void {
		this.socket.end();
	}

	private message(m: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message: string } }): void {
		if (m.method === "session.events") this.onEvents?.(m.params as Events);
		else if (m.method && m.id !== undefined) {
			// The engine asks the app for things (secrets, the browser): this client has none of them.
			this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "piopio ask doesn't serve this" } })}\n`);
		} else if (m.id !== undefined) {
			const w = this.waiters.get(m.id);
			this.waiters.delete(m.id);
			if (m.error) w?.reject(new Error(m.error.message));
			else w?.resolve(m.result);
		}
	}
}

/** The engine, started by its background agent when it's set up and not running. */
async function engine(paths: ReturnType<typeof enginePaths>, say: (line: string) => void, start: boolean): Promise<Client> {
	const hello = async () => {
		const client = await Client.connect(paths.socket);
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "piopio-cli", protocolVersion: "1.0", services: [] });
		return client;
	};
	try {
		return await hello();
	} catch {
		// Only the app's own engine has a background agent to start: not another data folder's.
		if (!start || process.platform !== "darwin" || process.env.PIOPIO_HOME) throw new Error("Piopio's engine isn't running.");
		try {
			execFileSync("/bin/launchctl", ["kickstart", `gui/${process.getuid?.() ?? 501}/app.piopio.engine`], { stdio: "ignore", timeout: 10_000 });
		} catch {
			throw new Error("Piopio's engine isn't running. Open Piopio, or turn on Keep Piopio running after you quit (Settings › General) so piopio can start it.");
		}
		say("Starting Piopio's engine…");
		for (const end = Date.now() + 30_000; Date.now() < end; ) {
			await new Promise((r) => setTimeout(r, 300));
			try {
				return await hello();
			} catch {
				// not up yet
			}
		}
		throw new Error("Piopio's engine didn't start. Open Piopio to see why.");
	}
}

/** One run: the exit code. */
export async function ask(options: AskOptions, io: { out: (s: string) => void; err: (s: string) => void; home?: string } = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }): Promise<number> {
	const say = (line: string) => io.err(`${line}\n`);
	let client: Client;
	try {
		client = await engine(enginePaths(io.home), say, io.home === undefined);
	} catch (error) {
		say((error as Error).message);
		return 3;
	}
	try {
		let cwd = realpathSync(options.cwd);
		if (options.project) {
			const { projects } = await client.call<{ projects: { id: string; name: string; path: string }[] }>("projects.list", {});
			const p = projects.find((x) => x.id === options.project || x.name.toLowerCase() === options.project!.toLowerCase());
			if (!p) {
				say(`No project “${options.project}”. Your projects: ${projects.map((x) => x.name).join(", ") || "none"}.`);
				return 2;
			}
			cwd = p.path;
		}
		const first = options.prompt.trim().split("\n")[0]!;
		const { ref } = await client.call<{ ref: Ref }>("sessions.create", { kind: "build", cwd, title: first.length > 60 ? `${first.slice(0, 59)}…` : first, ...(options.mode ? { approvalMode: options.mode } : {}), ...(options.model ? { model: options.model } : {}) });
		say(`Piopio · ${ref.id} in ${cwd}`);
		const answered = new Set<string>();
		const shown = new Set<string>();
		let ran = false;
		const done = new Promise<number>((resolve) => {
			client.onEvents = (n) => {
				if (options.json) io.out(`${JSON.stringify({ type: "events", events: n.events })}\n`);
				for (const e of n.events) {
					const item = e.item;
					if (!options.json && item?.kind === "tool" && item.status === "running" && item.id && !shown.has(item.id)) {
						shown.add(item.id);
						const detail = String(item.args?.description ?? item.args?.command ?? item.args?.path ?? item.args?.query ?? "").split("\n")[0]!.slice(0, 100);
						say(`· ${item.tool}${detail ? ` ${detail}` : ""}`);
					}
					if (e.type !== "state" || !e.state) continue;
					if (e.state.status === "running") ran = true;
					for (const p of e.state.prompts ?? []) {
						if (answered.has(p.id)) continue;
						answered.add(p.id);
						const response = p.kind === "approval" ? { decision: "deny", text: HEADLESS_DENIAL } : p.kind === "plan" ? { decision: "allow" } : p.kind === "confirm" ? { confirmed: false } : { text: HEADLESS_ANSWER };
						if (p.kind === "approval") say(`Refused (needs your OK): ${p.title}${p.detail ? `: ${p.detail.split("\n")[0]}` : ""}${p.reason ? ` (${p.reason})` : ""}`);
						void client.call("sessions.respond", { ref, promptId: p.id, response }).catch(() => undefined);
					}
					if (e.state.status === "idle" && ran) resolve(0);
				}
			};
		});
		await client.call("sessions.subscribe", { ref });
		const stop = () => void client.call("sessions.abort", { ref }).catch(() => undefined);
		process.once("SIGINT", stop);
		await client.call("sessions.submit", { ref, input: { text: options.prompt } });
		await done;
		process.off("SIGINT", stop);
		const { items } = await client.call<{ items: Item[] }>("sessions.open", { ref });
		const last = [...items].reverse().find((i) => i.kind === "assistant");
		const text = last?.parts?.filter((p) => p.type === "text").map((p) => p.text ?? "").join("").trim() ?? "";
		const status = last?.status === "error" ? "failed" : last?.status === "aborted" ? "stopped" : "done";
		if (options.json) io.out(`${JSON.stringify({ type: "result", status, ref, text, ...(last?.error ? { error: last.error } : {}) })}\n`);
		else {
			if (text) io.out(`${text}\n`);
			if (status !== "done") say(`It ${status}${last?.error ? `: ${last.error}` : "."}`);
		}
		return status === "done" ? 0 : 1;
	} catch (error) {
		say((error as Error).message);
		return 1;
	} finally {
		client.close();
	}
}

// ── list, read, send, wait (spec 41 MS4) ────────────────────────────────────

export type FollowCommand =
	| { command: "list"; project?: string; json: boolean }
	| { command: "read"; id: string; last: boolean; json: boolean }
	| { command: "send"; id: string; text: string; wait: boolean; timeout: number; json: boolean }
	| { command: "wait"; id: string; timeout: number; json: boolean };

/** `list`, `read`, `send` and `wait`'s command lines, or why they're wrong; undefined for another command. */
export function parseFollow(argv: readonly string[]): FollowCommand | { error: string } | undefined {
	const [command, ...rest] = argv;
	if (command !== "list" && command !== "read" && command !== "send" && command !== "wait") return undefined;
	const words: string[] = [];
	const flags = { json: false, last: false, wait: false, timeout: 600, project: undefined as string | undefined };
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if (arg === "--json") flags.json = true;
		else if (arg === "--last") flags.last = true;
		else if (arg === "--wait") flags.wait = true;
		else if (arg === "--project" || arg === "--timeout") {
			const v = rest[++i];
			if (v === undefined) return { error: `${arg} needs a value.` };
			if (arg === "--project") flags.project = v;
			else if (!(Number(v) > 0)) return { error: "--timeout is a number of seconds." };
			else flags.timeout = Number(v);
		} else if (arg.startsWith("--")) return { error: `Unknown option ${arg}.\n${USAGE}` };
		else words.push(arg);
	}
	const json = flags.json;
	if (command === "list") return words.length ? { error: USAGE } : { command, json, ...(flags.project ? { project: flags.project } : {}) };
	if (!words[0]) return { error: `Which conversation? Its id is in piopio list.\n${USAGE}` };
	if (command === "read") return words.length === 1 ? { command, id: words[0], last: flags.last, json } : { error: USAGE };
	if (command === "wait") return words.length === 1 ? { command, id: words[0], timeout: flags.timeout, json } : { error: USAGE };
	return words.length === 2 && words[1]!.trim() ? { command, id: words[0], text: words[1]!, wait: flags.wait, timeout: flags.timeout, json } : { error: `One message, in quotes.\n${USAGE}` };
}

type Summary = { ref: Ref; title: string; updatedAt: string; cwd?: string; projectPath?: string; temporary?: unknown; parent?: unknown; helper?: unknown; startedBy?: { client: string } };

/** list, read, send, wait: the exit code. */
export async function follow(cmd: FollowCommand, io: { out: (s: string) => void; err: (s: string) => void; home?: string } = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }): Promise<number> {
	const say = (line: string) => io.err(`${line}\n`);
	let client: Client;
	try {
		client = await engine(enginePaths(io.home), say, io.home === undefined);
	} catch (error) {
		say((error as Error).message);
		return 3;
	}
	try {
		const { sessions } = await client.call<{ sessions: Summary[] }>("sessions.list", {});
		const { projects } = await client.call<{ projects: { id: string; name: string; path: string }[] }>("projects.list", {});
		const mine = sessions.filter((s) => (s.ref.kind === "build" || s.ref.kind === "thread") && !s.temporary && !s.parent && !s.helper);
		const projectOf = (s: Summary) => projects.find((p) => p.path === (s.projectPath ?? (s.ref.kind === "build" ? s.cwd : undefined)));
		if (cmd.command === "list") {
			const project = cmd.project ? projects.find((p) => p.id === cmd.project || p.name.toLowerCase() === cmd.project!.toLowerCase()) : undefined;
			if (cmd.project && !project) {
				say(`No project “${cmd.project}”.`);
				return 2;
			}
			const shown = mine.filter((s) => !project || projectOf(s)?.id === project.id).slice(0, 50);
			if (cmd.json) io.out(`${JSON.stringify(shown.map((s) => ({ id: s.ref.id, title: s.title, project: projectOf(s)?.name ?? null, updatedAt: s.updatedAt, ...(s.startedBy ? { from: s.startedBy.client } : {}) })))}\n`);
			else for (const s of shown) io.out(`${s.ref.id}  ${s.updatedAt.slice(0, 16).replace("T", " ")}  ${projectOf(s)?.name ?? "-"}  ${s.title}\n`);
			return 0;
		}
		const found = mine.find((s) => s.ref.id === cmd.id);
		if (!found) {
			say(`No conversation ${cmd.id}. piopio list shows them.`);
			return 2;
		}
		const ref = found.ref;
		const open = () => client.call<Snapshot>("sessions.open", { ref });
		if (cmd.command === "read") {
			const snap = await open();
			if (cmd.json) io.out(`${JSON.stringify({ id: ref.id, title: found.title, items: snap.items })}\n`);
			else io.out(`${transcriptMarkdown(found.title, snap.items, cmd.last ? { lastAnswerOnly: true } : {})}\n`);
			return 0;
		}
		let since = "";
		if (cmd.command === "send") {
			since = new Date().toISOString();
			await client.call("sessions.submit", { ref, input: { text: cmd.text }, whenBusy: "followUp" });
			if (!cmd.wait) {
				if (cmd.json) io.out(`${JSON.stringify({ id: ref.id, sent: true })}\n`);
				return 0;
			}
		}
		const end = Date.now() + cmd.timeout * 1000;
		let line = "";
		for (;;) {
			const snap = await open();
			const where = standing(snap, since);
			if (where.status !== "working" || Date.now() >= end) {
				const status = where.status === "working" ? "timeout" : where.status;
				if (cmd.json) io.out(`${JSON.stringify({ id: ref.id, status, ...(where.answer !== undefined ? { text: where.answer } : {}), ...(where.waiting_on ? { waitingOn: where.waiting_on } : {}) })}\n`);
				else {
					if (where.answer) io.out(`${where.answer}\n`);
					if (status === "needs_you") say(`Needs you in Piopio: ${where.waiting_on}`);
					else if (status === "timeout") say(`Still working after ${cmd.timeout}s. piopio wait ${ref.id} goes on waiting.`);
					else if (status !== "done") say(`It ${status}.`);
				}
				return { done: 0, failed: 1, stopped: 1, needs_you: 4, timeout: 5 }[status];
			}
			const now = workedLine(snap, since, Date.now()).replace(/^Worked [^·]+· /, "");
			if (!cmd.json && now !== line) say(`· ${now}`);
			line = now;
			await new Promise((r) => setTimeout(r, 500));
		}
	} catch (error) {
		say((error as Error).message);
		return 1;
	} finally {
		client.close();
	}
}

/** `piopio mcp`: the exit code once stdin closes. `transport` is stdio but in tests. */
export async function mcp(name: string, io: { err: (s: string) => void; home?: string; transport?: Transport } = { err: (s) => process.stderr.write(s) }): Promise<number> {
	const say = (line: string) => io.err(`${line}\n`);
	if (process.env.PIOPIO_ENGINE_CHILD) {
		say("piopio mcp: this runs inside Piopio, whose agents already have Piopio's tools.");
		return 2;
	}
	const token = async () => {
		const client = await engine(enginePaths(io.home), say, io.home === undefined);
		try {
			return await client.call<{ url: string; token: string }>("outside.local", { client: name });
		} finally {
			client.close();
		}
	};
	const connect = async () => {
		const { url, token: bearer } = await token();
		const remote = new McpClient({ name: `piopio mcp (${name})`, version: "1.0.0" });
		await remote.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }));
		return remote;
	};
	let remote: McpClient;
	try {
		remote = await connect();
	} catch (error) {
		say(`piopio mcp: ${(error as Error).message}`);
		return 3;
	}
	/** A token lasts an hour, and the engine may restart: one more try with a fresh one. */
	const forward = async <T>(call: (c: McpClient) => Promise<T>): Promise<T> => {
		try {
			return await call(remote);
		} catch {
			await remote.close().catch(() => undefined);
			remote = await connect();
			return call(remote);
		}
	};
	const server = new McpServer({ name: "piopio", version: "1.0.0" }, { capabilities: { tools: {}, prompts: {} }, ...(remote.getInstructions() ? { instructions: remote.getInstructions()! } : {}) });
	server.setRequestHandler(ListToolsRequestSchema, () => forward((c) => c.listTools()));
	server.setRequestHandler(CallToolRequestSchema, (request) => forward((c) => c.callTool(request.params)) as never);
	server.setRequestHandler(ListPromptsRequestSchema, () => forward((c) => c.listPrompts()));
	server.setRequestHandler(GetPromptRequestSchema, (request) => forward((c) => c.getPrompt(request.params)));
	const transport = io.transport ?? new StdioServerTransport();
	const closed = new Promise<number>((resolve) => {
		server.onclose = () => resolve(0);
	});
	await server.connect(transport);
	const code = await closed;
	await remote.close().catch(() => undefined);
	return code;
}

if (process.argv[1] && import.meta.url === new URL(`file://${realpathSync(process.argv[1])}`).href) {
	if (process.argv[2] === "mcp") {
		const at = process.argv.indexOf("--name");
		process.exit(await mcp(at > 0 ? (process.argv[at + 1] ?? "") : "A local MCP client"));
	}
	const followed = parseFollow(process.argv.slice(2));
	if (followed && "error" in followed) {
		process.stderr.write(`${followed.error}\n`);
		process.exit(2);
	}
	if (followed) process.exit(await follow(followed));
	const parsed = parseArgs(process.argv.slice(2));
	if ("error" in parsed) {
		process.stderr.write(`${parsed.error}\n`);
		process.exit(2);
	}
	process.exit(await ask(parsed));
}
