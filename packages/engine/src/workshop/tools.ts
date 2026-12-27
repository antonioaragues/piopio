/**
 * Build's own tools on a server (docs/spec/56 SF38): read, write, edit, ls, find, grep and bash, each doing its work as
 * a command in the workshop, as the project's user. The engine opens no file of a project: a symlink or a setting left
 * there leads only to what that user can reach.
 *
 * They're pi's tools, with pi's words and limits, over other hands. `cwd` is the project's folder as the workshop sees it.
 */
import { isAbsolute, resolve } from "node:path";
import {
	createBashToolDefinition,
	createEditToolDefinition,
	createFindToolDefinition,
	createGrepToolDefinition,
	createLsToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	DEFAULT_MAX_BYTES,
	formatSize,
	type ToolDefinition,
	truncateHead,
	truncateLine,
} from "@earendil-works/pi-coding-agent";
import type { NetworkFilter } from "../network-filter.js";
import type { Workshop, WorkshopRun, WorkshopRunOptions } from "./client.js";

/** A shell word. */
export const quote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`;

/** What a script exits with when the path isn't there, so it's told apart from any other failure. */
const MISSING = 44;
const GREP_LIMIT = 100;

export function workshopTools(workshop: Workshop, project: string, cwd: string, network?: NetworkFilter): ToolDefinition[] {
	const files = workshopFiles(workshop, project);
	const grep = createGrepToolDefinition(cwd);
	const tools = [
		createReadToolDefinition(cwd, { operations: files }),
		createWriteToolDefinition(cwd, { operations: files }),
		createEditToolDefinition(cwd, { operations: files }),
		createLsToolDefinition(cwd, { operations: files }),
		createFindToolDefinition(cwd, { operations: files }),
		// pi's runs ripgrep beside itself, whatever its operations say.
		{ ...grep, execute: (_id: string, input: GrepInput, signal?: AbortSignal) => searchText(workshop, project, cwd, input, signal) },
		createBashToolDefinition(cwd, {
			operations: {
				// Its environment is the workshop's: the engine's (`env`) has the keys.
				exec: async (command, at, { onData, signal, timeout }) => {
					const r = await workshop.run(project, `exec bash -c ${quote(command)}`, { cwd: at, ...(network ? { network } : {}), onOutput: onData, ...(signal ? { signal } : {}), ...(timeout ? { timeoutMs: timeout * 1000 } : {}) });
					// The words pi's bash tool reads.
					if (signal?.aborted) throw new Error("aborted");
					if (r.timedOut) throw new Error(`timeout:${timeout}`);
					return { exitCode: r.exit };
				},
			},
		}),
	];
	return tools as unknown as ToolDefinition[];
}

/** pi's file operations, each a command in the workshop. */
export function workshopFiles(workshop: Workshop, project: string) {
	/** Whether each entry of the last folder listed is a folder: `ls` asks one by one. */
	const kinds = new Map<string, boolean>();
	const run = async (path: string, script: string, o: WorkshopRunOptions = {}): Promise<Buffer> => {
		const r = await workshop.run(project, `p=${quote(path)}\n${script}`, o);
		if (r.exit === 0) return r.out;
		if (r.exit === MISSING) throw Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), { code: "ENOENT" });
		throw new Error(said(r));
	};
	const there = `[ -e "$p" ] || exit ${MISSING}\n`;
	const isDirectory = async (path: string) => kinds.get(path) ?? (await run(path, `${there}[ -d "$p" ] && echo d || true`)).length > 0;
	return {
		access: async (path: string) => void (await run(path, `${there}[ -r "$p" ] || { echo "Permission denied: $p" >&2; exit 1; }`)),
		exists: (path: string) => run(path, there).then(() => true, (e: { code?: string }) => (e.code === "ENOENT" ? false : Promise.reject(e))),
		readFile: (path: string) => run(path, `${there}exec cat -- "$p"`),
		detectImageMimeType: async (path: string) => imageType(await run(path, `${there}[ -d "$p" ] || exec head -c 16 -- "$p"`)),
		writeFile: async (path: string, content: string) => void (await run(path, `cat > "$p"`, { input: content })),
		mkdir: async (path: string) => void (await run(path, `exec mkdir -p -- "$p"`)),
		isDirectory,
		stat: async (path: string) => {
			const dir = await isDirectory(path);
			return { isDirectory: () => dir };
		},
		readdir: async (path: string) => {
			// The shell's own words only, so a big folder is one process.
			const out = await run(path, `${there}cd -- "$p" || exit 1\nfor f in * .*; do\n[ "$f" = . ] || [ "$f" = .. ] && continue\nif [ -d "$f" ]; then printf 'd%s\\0' "$f"; elif [ -e "$f" ] || [ -L "$f" ]; then printf 'f%s\\0' "$f"; fi\ndone`);
			kinds.clear();
			return out.toString().split("\0").filter(Boolean).map((e) => {
				kinds.set(resolve(path, e.slice(1)), e.startsWith("d"));
				return e.slice(1);
			});
		},
		/** The files that match and that .gitignore leaves: a glob given to ripgrep brings ignored files back, so it's asked for both. */
		glob: async (pattern: string, path: string, o: { limit: number }) => {
			const list = `rg --no-config --files --hidden -0 --sort path`;
			const never = `-g '!node_modules' -g '!.git'`;
			const out = await run(path, `cd -- "$p" || exit 1\n${list} ${never}; [ $? -le 1 ] || exit 2\nprintf '\\0'\n${list} -g ${quote(pattern.replace(/^(?:\.\/)+/, ""))} ${never}; [ $? -le 1 ] || exit 2`);
			const text = out.toString();
			const cut = text.startsWith("\0") ? 0 : text.indexOf("\0\0") + 1;
			const kept = new Set(text.slice(0, cut).split("\0"));
			return text.slice(cut + 1).split("\0").filter((f) => f && kept.has(f)).slice(0, o.limit).map((f) => resolve(path, f));
		},
	};
}

type GrepInput = { pattern: string; path?: string; glob?: string; ignoreCase?: boolean; literal?: boolean; context?: number; limit?: number };

/** pi's grep, with ripgrep in the workshop: the same lines, limits and notices. */
async function searchText(workshop: Workshop, project: string, cwd: string, input: GrepInput, signal?: AbortSignal) {
	const at = resolve(cwd, input.path || ".");
	const limit = Math.max(1, Math.floor(input.limit ?? GREP_LIMIT));
	const context = input.context && input.context > 0 ? Math.min(Math.floor(input.context), 1_000) : 0;
	const flags = ["--no-config", "--json", "--hidden", ...(input.ignoreCase ? ["--ignore-case"] : []), ...(input.literal ? ["--fixed-strings"] : []), ...(input.glob ? ["--glob", input.glob.replace(/^(!?)(?:\.\/)+/, "$1")] : []), ...(context ? ["--context", String(context)] : [])];
	const words = flags.map(quote).join(" ");
	const enough = new AbortController();
	const lines: string[] = [];
	let matches = 0;
	let bytes = 0;
	let cutLines = false;
	let more = false;
	let rest = Buffer.alloc(0);
	let errors = "";
	const event = (line: string) => {
		if (!line || more) return;
		const e = JSON.parse(line) as { type: string; data: { path?: RgText; lines?: RgText; line_number?: number } };
		if (e.type !== "match" && e.type !== "context") return;
		if (e.type === "match" && matches >= limit) {
			more = true;
			return enough.abort();
		}
		// After the last match allowed, only its own context.
		if (e.type === "context" && matches >= limit && !(e.data.line_number! <= last.line + context && rgText(e.data.path) === last.path)) return;
		const path = rgText(e.data.path);
		if (e.type === "match") {
			matches++;
			last = { path, line: e.data.line_number! };
		}
		const { text, wasTruncated } = truncateLine(rgText(e.data.lines).replace(/\r?\n?$/, ""));
		cutLines ||= wasTruncated;
		const name = (isAbsolute(path) ? path.split("/").at(-1)! : path).replace(/^\.\//, "");
		const shown = e.type === "match" ? `${name}:${e.data.line_number}: ${text}` : `${name}-${e.data.line_number}- ${text}`;
		// One line past the limit is enough for it to say so.
		if (bytes <= DEFAULT_MAX_BYTES) lines.push(shown);
		bytes += Buffer.byteLength(shown) + 1;
	};
	let last = { path: "", line: 0 };
	const r = await workshop.run(project, `p=${quote(at)}\n[ -e "$p" ] || exit ${MISSING}\nif [ -d "$p" ]; then cd -- "$p" && exec rg ${words} -- ${quote(input.pattern)} .; fi\nexec rg ${words} -- ${quote(input.pattern)} "$p"`, {
		signal: signal ? AbortSignal.any([signal, enough.signal]) : enough.signal,
		onOutput: (chunk, from) => {
			if (from === "err") return void (errors += chunk.toString());
			rest = Buffer.concat([rest, chunk]);
			for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
				event(rest.subarray(0, end).toString());
				rest = rest.subarray(end + 1);
			}
		},
	});
	if (signal?.aborted) throw new Error("Operation aborted");
	if (r.exit === MISSING) throw new Error(`Path not found: ${at}`);
	if (!more && r.exit !== 0 && r.exit !== 1) throw new Error(errors.trim() || `ripgrep exited with code ${r.exit}`);
	if (!matches) return { content: [{ type: "text" as const, text: "No matches found" }], details: undefined };
	const cut = truncateHead(lines.join("\n"), { maxLines: Number.MAX_SAFE_INTEGER });
	const notices = [
		...(more ? [`${limit} matches limit reached. Use limit=${limit * 2} for more, or refine pattern`] : []),
		...(cut.truncated ? [`${formatSize(DEFAULT_MAX_BYTES)} limit reached`] : []),
		...(cutLines ? ["Some lines are cut. Use the read tool to see them whole"] : []),
	];
	const details = { ...(more ? { matchLimitReached: limit } : {}), ...(cut.truncated ? { truncation: cut } : {}), ...(cutLines ? { linesTruncated: true } : {}) };
	return { content: [{ type: "text" as const, text: cut.content + (notices.length ? `\n\n[${notices.join(". ")}]` : "") }], details: notices.length ? details : undefined };
}

/** ripgrep's text: base64 where it isn't UTF-8. */
type RgText = { text?: string; bytes?: string };
const rgText = (t?: RgText): string => t?.text ?? (t?.bytes ? Buffer.from(t.bytes, "base64").toString() : "");

const said = (r: WorkshopRun): string => r.err.toString().trim() || (r.signal ? `It was stopped (${r.signal}).` : `It exited ${r.exit}.`);

/** The images a model can be shown, by their first bytes. */
function imageType(head: Buffer): string | null {
	const hex = head.toString("hex");
	if (hex.startsWith("89504e470d0a1a0a")) return "image/png";
	if (hex.startsWith("ffd8ff")) return "image/jpeg";
	if (hex.startsWith("474946383")) return "image/gif";
	return head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null;
}
