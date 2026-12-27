/**
 * Files for @-mentions (docs/spec/05-build BR5): the project's files (git's view when it's a repository,
 * so .gitignore applies; otherwise a bounded walk), matched fuzzily on the path.
 */
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { git, workshopOf } from "./git.js";
import { EngineError } from "./models.js";
import { under, within } from "@piopio/pi-extensions";
import type { WorkshopProjects } from "./workshop/projects.js";
import { quote } from "./workshop/tools.js";

const SKIP = new Set([".git", "node_modules", ".build", "DerivedData", "dist", "build", ".next", ".venv", "venv", "__pycache__", ".turbo", ".cache"]);
const MAX_FILES = 50_000;
const cache = new Map<string, { at: number; files: string[] }>();

export type FileMatch = { path: string; kind: "file" | "folder" };

export async function searchFiles(cwd: string, query: string, limit = 30): Promise<FileMatch[]> {
	const files = await listFiles(cwd);
	const folders = new Set<string>();
	for (const f of files) for (let i = f.indexOf("/"); i !== -1; i = f.indexOf("/", i + 1)) folders.add(f.slice(0, i));
	const candidates: FileMatch[] = [...[...folders].map((path) => ({ path, kind: "folder" as const })), ...files.map((path) => ({ path, kind: "file" as const }))];
	const q = query.trim().toLowerCase();
	if (!q) return candidates.filter((c) => !c.path.includes("/")).sort((a, b) => a.path.localeCompare(b.path)).slice(0, limit);
	const scored: { match: FileMatch; score: number }[] = [];
	for (const match of candidates) {
		const score = fuzzyScore(match.path, q);
		if (score !== undefined) scored.push({ match, score });
	}
	scored.sort((a, b) => b.score - a.score || a.match.path.length - b.match.path.length);
	return scored.slice(0, limit).map((s) => s.match);
}

/** Subsequence match: higher for consecutive runs, matches in the file name, and word starts. */
export function fuzzyScore(path: string, query: string): number | undefined {
	const lower = path.toLowerCase();
	const nameStart = lower.lastIndexOf("/") + 1;
	if (lower.slice(nameStart).startsWith(query)) return 1000 - path.length;
	if (lower.includes(query)) return 600 + (lower.indexOf(query) >= nameStart ? 200 : 0) - path.length;
	let score = 0;
	let at = 0;
	let run = 0;
	for (const ch of query) {
		const found = lower.indexOf(ch, at);
		if (found === -1) return undefined;
		run = found === at ? run + 1 : 0;
		score += 1 + run * 3 + (found >= nameStart ? 2 : 0) + (found === 0 || "/_-.".includes(lower[found - 1]!) ? 4 : 0);
		at = found + 1;
	}
	return score - path.length / 10;
}

async function listFiles(cwd: string): Promise<string[]> {
	const cached = cache.get(cwd);
	if (cached && Date.now() - cached.at < 10_000) return cached.files;
	let files: string[];
	try {
		files = (await git(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])).split("\0").filter(Boolean).slice(0, MAX_FILES);
	} catch {
		files = walk(cwd);
	}
	cache.set(cwd, { at: Date.now(), files });
	return files;
}

function walk(root: string): string[] {
	const out: string[] = [];
	const visit = (dir: string, prefix: string) => {
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			if (out.length >= MAX_FILES) return;
			if (SKIP.has(e.name) || (e.name.startsWith(".") && e.name !== ".github")) continue;
			const path = prefix ? `${prefix}/${e.name}` : e.name;
			if (e.isDirectory()) visit(join(dir, e.name), path);
			else if (e.isFile()) out.push(path);
		}
	};
	visit(root, "");
	return out;
}

const MAX_READ = 2 * 1024 * 1024;

/**
 * A file of the folder for the viewer: text only, cut at 2 MB. Where the file really is must be inside `cwd`: a
 * repository can ship `notes.md -> ~/.npmrc`, and the viewer would show it.
 */
export async function readProjectFile(cwd: string, path: string): Promise<{ content: string; size: number; truncated: boolean; binary: boolean }> {
	const full = inside(cwd, path);
	const there = workshopOf(cwd);
	if (there) {
		const out = await thereIn(there, cwd, path, `[ -e "$r" ] || exit 44; [ -f "$r" ] || exit 46; wc -c < "$r" && head -c ${MAX_READ} -- "$r"`);
		const at = out.indexOf(10);
		const [size, buffer] = [Number(out.subarray(0, at).toString()), out.subarray(at + 1)];
		if (buffer.subarray(0, 8000).includes(0)) return { content: "", size, truncated: false, binary: true };
		return { content: buffer.toString("utf8"), size, truncated: size > MAX_READ, binary: false };
	}
	if (!within(full, cwd)) throw new EngineError("INVALID", "That file is a link to somewhere outside the project; open it there.");
	const { readFile, stat } = await import("node:fs/promises");
	const info = await stat(full).catch(() => {
		throw new EngineError("NOT_FOUND", `No file ${path}`);
	});
	if (!info.isFile()) throw new EngineError("INVALID", `${path} isn't a file.`);
	const buffer = await readFile(full);
	const head = buffer.subarray(0, Math.min(buffer.length, 8000));
	if (head.includes(0)) return { content: "", size: info.size, truncated: false, binary: true };
	const truncated = buffer.length > MAX_READ;
	return { content: buffer.subarray(0, MAX_READ).toString("utf8"), size: info.size, truncated, binary: false };
}

/**
 * Saves a quick edit from the viewer (BR4). Where the file really is counts: a repository can ship `notes.md` as a
 * symlink to ~/.zshrc, and the edit would land there.
 */
export async function writeProjectFile(cwd: string, path: string, content: string): Promise<void> {
	const full = inside(cwd, path);
	const there = workshopOf(cwd);
	if (there) return void (await thereIn(there, cwd, path, `cat > "$r"`, content));
	if (!within(full, cwd)) throw new EngineError("INVALID", "That file is a link to somewhere outside the project; edit it there.");
	const { writeFile } = await import("node:fs/promises");
	await writeFile(full, content);
}

/** Runs `script` on a file of a project of the workshop, `$r` where it really is, which has to be in its folder. */
async function thereIn(there: WorkshopProjects, cwd: string, path: string, script: string, input = ""): Promise<Buffer> {
	const r = await there.workshop.run(there.projectAt(cwd)!, `p=${quote(`./${path}`)}; root=$(realpath .); if [ -e "$p" ] || [ -L "$p" ]; then r=$(realpath -- "$p") || exit 44; else d=$(realpath -- "$(dirname -- "$p")") || exit 44; r="$d/$(basename -- "$p")"; fi\ncase "$r" in "$root"/*) ;; *) exit 45;; esac\n${script}`, { cwd, input, timeoutMs: 60_000 });
	if (r.exit === 0) return r.out;
	if (r.exit === 45) throw new EngineError("INVALID", "That file is a link to somewhere outside the project; open it there.");
	if (r.exit === 44) throw new EngineError("NOT_FOUND", `No file ${path}`);
	if (r.exit === 46) throw new EngineError("INVALID", `${path} isn't a file.`);
	throw new EngineError("INVALID", r.err.toString().trim() || `${path} couldn't be opened in the workshop.`);
}

/** `path` resolved in `cwd`, refused when it's spelled outside it ("../x", "/etc"); callers that open it check `within` too. */
function inside(cwd: string, path: string): string {
	const full = resolve(cwd, path);
	if (!under(full, resolve(cwd))) throw new EngineError("INVALID", "That path is outside the project.");
	return full;
}

/** The entries of `dir` (relative to `cwd`, "" for the top): folders first, then files, by name. */
export async function listDir(cwd: string, dir: string): Promise<{ name: string; path: string; kind: "file" | "folder" }[]> {
	inside(cwd, dir || ".");
	const prefix = dir ? `${dir.replace(/\/+$/, "")}/` : "";
	const folders = new Set<string>();
	const files: string[] = [];
	for (const f of await listFiles(cwd)) {
		if (!f.startsWith(prefix)) continue;
		const rest = f.slice(prefix.length);
		const slash = rest.indexOf("/");
		if (slash === -1) files.push(rest);
		else folders.add(rest.slice(0, slash));
	}
	const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
	return [
		...[...folders].sort(byName).map((name) => ({ name, path: prefix + name, kind: "folder" as const })),
		...files.sort(byName).map((name) => ({ name, path: prefix + name, kind: "file" as const })),
	];
}
