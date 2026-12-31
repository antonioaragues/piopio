/**
 * What's worth a closer look in a finished job (docs/spec/56 SF44): the paths of its diff that touch what a mistake
 * makes expensive, new dependencies, and a diff too long to read well. Code decides, with rules that are Piopio's and
 * yours, never the branch's, so a job can't change what's said of it. It only informs: nothing stops for it.
 */
import type { JobLook, LookAt, LookReason } from "./model.js";
import { EngineError } from "../models.js";

export const DEFAULT_LOOK: LookAt = { paths: [], lines: 400 };
const LINES = { min: 50, max: 10_000 };
const MAX_PATHS = 30;

/** A file of the diff. `from`: where it was, when it moved. A binary file counts no lines. */
export type Changed = { path: string; from?: string; added: number; removed: number; binary?: boolean };

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (path: string, folder: RegExp) => folder.test(path.slice(0, path.lastIndexOf("/") + 1));

const isCi = (path: string) => /^\.github\/(workflows|actions)\//i.test(path);
const isForAgents = (path: string) => /^(AGENTS|CLAUDE|REVIEW)\.md$/i.test(base(path)) || base(path) === ".mcp.json" || under(path, /(^|\/)\.(claude|pi)\//);
const isStoredData = (path: string) => under(path, /(^|\/)migrations\//i);
/** Its name says it may hold a key; an example of one (`.env.example`) doesn't. */
const isKey = (path: string) => (/^\.env(\..+)?$/i.test(base(path)) && !/\.(example|sample|template)$/i.test(path)) || /\.(pem|p8|p12|pfx|key)$/i.test(path);

const LOCKS = new Set(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package.resolved", "cargo.lock", "gemfile.lock", "podfile.lock", "poetry.lock", "uv.lock", "go.sum", "composer.lock"]);
/** Files nobody reads line by line: they don't count towards the size. Told by name only: `.gitattributes` is the branch's. */
const isUnread = (path: string) => LOCKS.has(base(path).toLowerCase()) || /\.generated\.|\.pb\.|\.min\.(js|css)$/i.test(base(path)) || under(path, /(^|\/)(__generated__|__snapshots__)\//);

/** `git diff --numstat -z`: `added TAB removed TAB path NUL`, or for a file that moved, an empty path, then both NUL-ended. */
export function parseNumstat(text: string): Changed[] {
	const out: Changed[] = [];
	const parts = text.split("\0");
	for (let i = 0; i < parts.length; i++) {
		const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]!);
		if (!m) continue;
		const counts = { added: Number(m[1]) || 0, removed: Number(m[2]) || 0, ...(m[1] === "-" ? { binary: true } : {}) };
		if (m[3]) out.push({ path: m[3], ...counts });
		else {
			const [from, path] = [parts[++i], parts[++i]];
			if (from && path) out.push({ path, from, ...counts });
		}
	}
	return out;
}

const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);

/** The dependencies a manifest names, by the file's name; undefined when it isn't a manifest this reads. */
export function dependencies(path: string, text: string): string[] | undefined {
	const name = base(path);
	if (name === "package.json") {
		try {
			const json = JSON.parse(text) as Record<string, unknown>;
			return ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((k) => (json[k] && typeof json[k] === "object" ? Object.keys(json[k]) : []));
		} catch {
			return [];
		}
	}
	if (name === "Package.swift") return all(text, /\burl:\s*"([^"]+)"/g).map((url) => base(url.replace(/\/$/, "")).replace(/\.git$/, ""));
	if (name === "go.mod") return all(text, /^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/\S+)\s+v\d(?!.*\/\/ indirect)/gm);
	if (name === "Gemfile") return all(text, /^\s*gem\s+["']([^"']+)["']/gm);
	// An entry may come indented, the way an edited file or a freeze writes it; a comment or a pip option (leading `#` or `-`) names none.
	if (/^requirements.*\.txt$/.test(name)) return all(text, /^[ \t]*([A-Za-z0-9][\w.-]*)/gm);
	if (name === "Cargo.toml") {
		const out: string[] = [];
		let section = "";
		for (const line of text.split("\n")) {
			const header = /^\s*\[([^\]]+)\]/.exec(line)?.[1];
			if (header !== undefined) {
				section = header.trim();
				const own = /(?:^|\.)(?:dev-|build-)?dependencies\.([\w-]+)$/.exec(section)?.[1];
				if (own) out.push(own);
			} else if (/(?:^|\.)(?:dev-|build-)?dependencies$/.test(section)) {
				const key = /^\s*([\w-]+)(?:\.\w+)?\s*=/.exec(line)?.[1];
				if (key) out.push(key);
			}
		}
		return out;
	}
	return undefined;
}

/** Whether a path of yours names this file: itself, or a folder it's in. */
const names = (yours: string, path: string) => path === yours.replace(/\/$/, "") || path.startsWith(yours.endsWith("/") ? yours : `${yours}/`);

/** A brief names folders too, and may write one without its slash, or as `db/**`: what's in it is what it touches. */
const inside = (path: string) => {
	const plain = path.replace(/\/?\*.*$/, "/").replace(/^\/$/, "");
	return plain.endsWith("/") ? [`${plain}x`] : base(plain).includes(".", 1) ? [plain] : [plain, `${plain}/x`];
};

/** Of the paths a job says it will change, what a mistake makes expensive (SF51): `closerLook`'s rules that need no diff. */
export function delicate(paths: readonly string[], at: LookAt): { what: "ci" | "agents" | "data" | "key" | "yours"; paths: string[] }[] {
	const either = (test: (path: string) => boolean) => paths.filter((p) => inside(p).some(test));
	const holds = (p: string, what: string) => names(p.replace(/\/?\*.*$/, ""), what);
	return [
		{ what: "ci" as const, paths: paths.filter((p) => inside(p).some(isCi) || holds(p, ".github/workflows")) },
		{ what: "agents" as const, paths: either(isForAgents) },
		{ what: "data" as const, paths: either(isStoredData) },
		{ what: "key" as const, paths: either(isKey) },
		{ what: "yours" as const, paths: paths.filter((p) => at.paths.some((y) => inside(p).some((i) => names(y, i)) || holds(p, y.replace(/\/$/, "")))) },
	].filter((r) => r.paths.length);
}

/**
 * What's worth a closer look in these files. `read`: a file's text on the base and on the job's commit, empty where it
 * isn't there; asked only for manifests.
 */
export async function closerLook(files: Changed[], at: LookAt, read: (path: string, side: "base" | "head") => Promise<string>): Promise<JobLook> {
	const reasons: LookReason[] = [];
	// A file that moved is named where the rule found it: out of `.github/workflows/`, that's its old path.
	const either = (test: (path: string) => boolean) => files.flatMap((f) => (test(f.path) ? [f.path] : f.from !== undefined && test(f.from) ? [f.from] : []));
	const add = (what: LookReason["what"], paths: string[]) => void (paths.length && reasons.push({ what, paths }));
	add("ci", either(isCi));
	add("agents", either(isForAgents));
	add("data", either(isStoredData));
	// One that's only taken away holds nothing now.
	add("key", files.filter((f) => isKey(f.path) && (f.added > 0 || f.binary || f.from !== undefined)).map((f) => f.path));

	const manifests: string[] = [];
	const added = new Set<string>();
	for (const f of files) {
		if (dependencies(f.path, "") === undefined) continue;
		const had = new Set(dependencies(f.from ?? f.path, await read(f.from ?? f.path, "base")));
		const fresh = (dependencies(f.path, await read(f.path, "head")) ?? []).filter((d) => !had.has(d));
		if (fresh.length) manifests.push(f.path);
		for (const d of fresh) added.add(d);
	}
	if (added.size) reasons.push({ what: "dependency", paths: manifests, names: [...added] });

	add("yours", either((path) => at.paths.some((p) => names(p, path))));
	const lines = files.filter((f) => !isUnread(f.path)).reduce((n, f) => n + f.added + f.removed, 0);
	if (lines > at.lines) reasons.push({ what: "size", paths: [] });
	return { lines, reasons };
}

/** What you set in Setup, checked: folders and files inside the project, and a size within reason. */
export function lookAt(change: LookAt): LookAt {
	const paths = [...new Set(change.paths.map((p) => p.trim().replace(/^(\.?\/)+/, "")).filter(Boolean))];
	if (paths.length > MAX_PATHS) throw new EngineError("INVALID", `Name ${MAX_PATHS} paths at most.`);
	for (const p of paths) if (p.length > 200 || /[\n\0*?]/.test(p) || p.split("/").includes("..")) throw new EngineError("INVALID", `“${p.slice(0, 60)}” isn't a folder or file of the project. Write it as src/billing/.`);
	if (!Number.isFinite(change.lines) || change.lines < LINES.min || change.lines > LINES.max) throw new EngineError("INVALID", `A lot to read is between ${LINES.min} and ${LINES.max} lines.`);
	return { paths, lines: Math.round(change.lines) };
}

const WORDS: Record<LookReason["what"], string> = {
	ci: "changes what CI runs",
	agents: "changes what agents are told",
	data: "changes stored data",
	key: "may hold a key",
	dependency: "adds a dependency",
	yours: "touches one of your paths",
	size: "a lot to read at once",
};

/** The same in a line of text, for the phone and notifications: "adds a dependency (left-pad)". */
export function lookLine(look: JobLook): string {
	const short = (all: string[]) => (all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.join(", "));
	return look.reasons.map((r) => `${WORDS[r.what]} (${r.what === "size" ? `${look.lines} lines` : short(r.names ?? r.paths)})`).join("; ");
}
