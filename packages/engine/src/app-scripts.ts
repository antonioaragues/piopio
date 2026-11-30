/**
 * Reading an app's `tool` and `script` sources (docs/spec/35 §3.2, L4): a connected app's read tool with fixed
 * arguments, or a small script that calls such tools and returns JSON. Neither runs a model.
 *
 * - **Read tools only.** A tool must say it only reads (12's `access: "read"`, MCP's `readOnlyHint`) for the arguments
 *   it gets, every time, and Settings › Connectors must let it run on its own: an app reads only what runs without
 *   asking (as calendars, §16). A tool set to ask first, or off, fails the source and says where to change it.
 * - **Scripts run in pi's codemode sandbox** (QuickJS in a worker, the runner pi gives the model's code mode), with
 *   only the tools their manifest lists: no `fetch`, no files, no timers. At most MAX_SCRIPT_CALLS calls and
 *   SCRIPT_TIMEOUT_MS in all. What the script returns is the source's data.
 * - **What the page gets** from a tool: `{ text, json? }`, its answer as text, and parsed when it's JSON.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import { MAX_SCRIPT_CALLS, SCRIPT_TIMEOUT_MS } from "./app-manifest.js";

/** One of a connected app's tools, as Apps may call it. */
export type AppTool = {
	/** What it does, in a few words ("Search and read mail"). */
	label: string;
	access(args: Record<string, unknown>): string;
	/** Runs it. Throws when Settings › Connectors doesn't let it run on its own. */
	run(args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }>;
};

/** How Apps reach connected apps' tools: the engine's connectors, or a fake in tests. */
export type ToolAccess = { find(name: string): AppTool | undefined };

/**
 * The sandbox's worker. In the app the engine is one bundled file, and pi-codemode's worker sits next to it as
 * `codemode-worker.js` (scripts/bundle.mjs); from the repository, pi-codemode finds its own.
 */
function workerUrl(): URL | undefined {
	const bundled = new URL("./codemode-worker.js", import.meta.url);
	return bundled.protocol === "file:" && existsSync(fileURLToPath(bundled)) ? bundled : undefined;
}

/** A tool's read, per call: 10 s, as every source (§3.2). */
const TOOL_TIMEOUT_MS = 10_000;

/** The read tool `name`, or why an app can't read it. */
export function readTool(access: ToolAccess | undefined, name: string, args: Record<string, unknown> = {}): AppTool | { error: string } {
	const tool = access?.find(name);
	if (!tool) return { error: `${name} isn't a tool of a connected app (Settings › Connectors).` };
	if (tool.access(args) !== "read") return { error: `${name} changes things, and an app only reads: its sources can use read tools only.` };
	return tool;
}

/** A tool's answer as the page gets it: the text, and its JSON when it is JSON. */
export function toolData(text: string): { text: string; json?: unknown } {
	const trimmed = text.trim();
	if (/^[[{]/.test(trimmed)) {
		try {
			return { text, json: JSON.parse(trimmed) };
		} catch {
			// Not JSON after all: the text alone.
		}
	}
	return { text };
}

async function call(tool: AppTool, name: string, args: Record<string, unknown>): Promise<string> {
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${name} didn't answer in ${TOOL_TIMEOUT_MS / 1000} s.`)), TOOL_TIMEOUT_MS);
		timer.unref?.();
	});
	try {
		const r = await Promise.race([tool.run(args), timeout]);
		if (r.isError) throw new Error(`${name}: ${r.text.trim().split("\n")[0] || "it failed."}`);
		return r.text;
	} finally {
		clearTimeout(timer);
	}
}

/** A `tool` source read now. */
export async function readToolSource(access: ToolAccess | undefined, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; json?: unknown }> {
	const tool = readTool(access, name, args);
	if ("error" in tool) throw new Error(tool.error);
	return toolData(await call(tool, name, args));
}

/**
 * A `script` source read now: the script runs with only `tools` (each a read tool, checked again per call with its
 * arguments), and what it returns is the data. Throws with what went wrong.
 */
export async function runScript(access: ToolAccess | undefined, code: string, tools: readonly string[]): Promise<unknown> {
	for (const name of tools) {
		const t = readTool(access, name);
		if ("error" in t) throw new Error(t.error);
	}
	let calls = 0;
	const worker = workerUrl();
	const sandbox = new CodemodeSandbox({
		...(worker ? { workerUrl: worker } : {}),
		timeoutMs: SCRIPT_TIMEOUT_MS,
		tools: tools.map((name) => ({
			name,
			description: access?.find(name)?.label,
			async execute(raw: unknown) {
				if (++calls > MAX_SCRIPT_CALLS) throw new Error(`A script source makes at most ${MAX_SCRIPT_CALLS} tool calls.`);
				const args = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
				const t = readTool(access, name, args);
				if ("error" in t) throw new Error(t.error);
				// The script gets the answer as JSON when it is JSON, else its text.
				const data = toolData(await call(t, name, args));
				return data.json ?? data.text;
			},
		})),
	});
	try {
		const result = await sandbox.execute(code);
		if (!result.ok) throw new Error(result.error.kind === "timeout" ? `The script took over ${SCRIPT_TIMEOUT_MS / 1000} s.` : `The script failed: ${result.error.message}`);
		if (result.value === undefined) throw new Error("The script returned nothing: it ends with `return` and the data.");
		return result.value;
	} finally {
		await sandbox.close();
	}
}
