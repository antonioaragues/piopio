/**
 * What a Research reads before its model does (docs/spec/56 SF47): facts the engine gathers with commands and git, at no
 * cost. When they show there's nothing to do, a scheduled job ends there, with no model asked.
 *
 * - `outdated`: the packages that are behind, from the project's own package manager (npm, pnpm or Yarn 1). A newer
 *   version with the same major is one to update; a new major is only named, since it may break things.
 * - `untested`: commits that changed code and no test since the last time.
 * - `merged`: commits that changed code since the last time.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Station } from "./model.js";

export type Gathers = NonNullable<Station["gathers"]>;
/** `text`: what Research is told. `diff`: the changes it's about, for it to read. `nothing`: there's nothing to do, with why. */
export type Gathered = { text: string; diff?: string; nothing?: string };

export type GatherHost = {
	git(cwd: string, args: string[]): Promise<string>;
	/** The project's command, as Check runs it. */
	run(command: string): Promise<{ exit: number | null; output: string; timedOut: boolean }>;
};

export const TEST_FILE = /(^|\/)(tests?|__tests__|__snapshots__|spec|Tests)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|Tests?\.swift$/;
export const DOC_FILE = /\.(md|mdx|markdown|rst|adoc)$|(^|\/)docs?\//i;
const CODE_FILE = /\.([cm]?[jt]sx?|swift|py|go|rs|rb|java|kt|php|cs|c|cc|cpp|h|hpp|m|mm|vue|svelte|scala|ex|exs|dart)$/i;
/** How far back the first look goes. */
const FIRST_DAYS = 7;
const MAX_COMMITS = 100;
const MAX_DIFF = 300_000;

export type Manager = "npm" | "pnpm" | "yarn";

/** The project's package manager, or why its packages can't be listed. */
export function managerOf(repo: string): { manager: Manager } | { why: string } {
	const has = (f: string) => existsSync(join(repo, f));
	if (has("pnpm-lock.yaml")) return { manager: "pnpm" };
	if (has("yarn.lock")) return has(".yarnrc.yml") ? { why: "It uses Yarn 2 or later, which has no command that lists what's behind." } : { manager: "yarn" };
	if (has("package-lock.json") || has("npm-shrinkwrap.json")) return { manager: "npm" };
	return { why: has("package.json") ? "It has no lock file, so nothing says which versions it uses." : "Dependency keeper works with npm, pnpm and Yarn 1 for now, and this project uses none of them." };
}

/** pnpm and yarn may be there only through corepack. */
const tool = (name: string, args: string) => `if command -v ${name} >/dev/null 2>&1; then ${name} ${args}; else corepack ${name} ${args}; fi`;
const LIST: Record<Manager, string> = { npm: "npm outdated --json", pnpm: tool("pnpm", "outdated -r --format json"), yarn: tool("yarn", "outdated --json") };

type Behind = { name: string; current: string; to: string; major?: string };

/** What the package manager's list says is behind, or nothing when it isn't a list. */
export function parseOutdated(manager: Manager, output: string): Behind[] | undefined {
	const rows: { name: string; current?: string; wanted?: string; latest?: string }[] = [];
	if (manager === "yarn") {
		// Yarn 1 answers in JSON lines, and with nothing at all when all is up to date.
		for (const line of output.split("\n").filter((l) => l.startsWith("{"))) {
			const m = parse(line) as { type?: string; data?: { head?: string[]; body?: string[][] } } | undefined;
			if (m?.type === "error") return undefined;
			if (m?.type !== "table" || !m.data?.body) continue;
			for (const [name, current, wanted, latest] of m.data.body) rows.push({ name: name!, ...(current ? { current } : {}), ...(wanted ? { wanted } : {}), ...(latest ? { latest } : {}) });
		}
	} else {
		const from = output.search(/^\{/m);
		const all = from < 0 ? undefined : (parse(output.slice(from, output.lastIndexOf("}") + 1)) as Record<string, unknown> | undefined);
		if (!all || "error" in all && typeof (all.error as { code?: unknown })?.code === "string") return undefined;
		// npm gives a list when several packages of a workspace use it.
		for (const [name, v] of Object.entries(all)) for (const r of Array.isArray(v) ? v : [v]) if (r && typeof r === "object") rows.push({ name, ...(r as object) });
	}
	const out = new Map<string, Behind>();
	for (const { name, current, wanted, latest } of rows) {
		// Not installed here: what the lock file wants is what it uses.
		const now = version(current) ? current! : wanted;
		const [a, w, l] = [version(now), version(wanted), version(latest)];
		if (!a || !l) continue;
		const to = same(a, l) ? latest! : w && same(a, w) ? wanted! : now!;
		const behind = { name, current: now!, to: newer(version(to)!, a) ? to : now!, ...(!same(a, l) && newer(l, a) ? { major: latest! } : {}) };
		if (behind.to !== behind.current || behind.major) out.set(`${name}@${now}`, behind);
	}
	return [...out.values()].sort((x, y) => x.name.localeCompare(y.name));
}

const parse = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};
/** Major, minor and patch; a prerelease or something else has none, so it's left alone. */
const version = (v: string | undefined) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? "")?.slice(1).map(Number) as [number, number, number] | undefined;
type Version = NonNullable<ReturnType<typeof version>>;
/** Whether one may replace the other without breaking what uses it: before 1.0, a new minor may. */
const same = (a: Version, b: Version) => a[0] === b[0] && (a[0] > 0 || a[1] === b[1]);
const newer = (a: Version, b: Version) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;

export async function gather(what: Gathers, o: { host: GatherHost; repo: string; head: string; since?: string }): Promise<Gathered> {
	if (what === "outdated") return outdated(o.host, o.repo);
	return changes(what, o.host, o.repo, o.head, o.since);
}

async function outdated(host: GatherHost, repo: string): Promise<Gathered> {
	const which = managerOf(repo);
	if ("why" in which) throw new Error(`Its packages can't be listed. ${which.why}`);
	const ran = await host.run(LIST[which.manager]);
	// They exit 1 when something is behind, so the exit alone says nothing.
	const behind = parseOutdated(which.manager, ran.output);
	if (!behind || (ran.exit !== 0 && !behind.length)) throw new Error(`${which.manager} couldn't list what's behind${ran.timedOut ? ": it ran out of time" : ""}. ${ran.output.trim().split("\n").at(-1)?.slice(0, 300) ?? ""}`.trim());
	const update = behind.filter((b) => b.to !== b.current);
	const majors = behind.filter((b) => b.major);
	const named = majors.map((b) => `- ${b.name}: ${b.current} → ${b.major}`).join("\n");
	const text = `What ${which.manager} says is behind, gathered by Piopio just now.\n\nTo update (${update.length}):\n${update.map((b) => `- ${b.name}: ${b.current} → ${b.to}`).join("\n") || "- nothing"}\n\nNew major versions, to name and not to update (${majors.length}):\n${named || "- none"}`;
	if (update.length) return { text };
	const some = majors.slice(0, 3).map((b) => `${b.name} ${b.major}`).join(", ");
	return { text, nothing: majors.length ? `only new major versions are left: ${some}${majors.length > 3 ? ` and ${majors.length - 3} more` : ""}` : "everything is up to date" };
}

type Commit = { sha: string; title: string; files: string[] };

async function changes(what: "untested" | "merged", host: GatherHost, repo: string, head: string, since: string | undefined): Promise<Gathered> {
	// Another base branch, or one rewritten since: the last look says nothing about this one.
	const known = since && (await host.git(repo, ["merge-base", "--is-ancestor", since, head]).then(() => true, () => false));
	const range = known ? [`${since}..${head}`] : [`--since=${FIRST_DAYS}.days`, head];
	const log = await host.git(repo, ["-c", "core.quotePath=false", "log", "--no-merges", `--max-count=${MAX_COMMITS}`, "--format=%x01%h%x02%s", "--name-only", ...range]);
	const commits = log.split("\u0001").slice(1).map((c): Commit => {
		const [first, ...files] = c.split("\n");
		const [sha, title] = first!.split("\u0002");
		return { sha: sha!, title: title ?? "", files: files.map((f) => f.trim()).filter(Boolean) };
	});
	const code = (c: Commit) => c.files.filter((f) => CODE_FILE.test(f) && !TEST_FILE.test(f) && !DOC_FILE.test(f));
	const wanted = commits.filter((c) => code(c).length && (what === "merged" || !c.files.some((f) => TEST_FILE.test(f))));
	const when = known ? "since the last time" : "in the last week";
	if (!wanted.length) return { text: `No commit ${what === "merged" ? "changed code" : "changed code without a test"} ${when}.`, nothing: what === "merged" ? `no code changed ${when}` : `every change to code came with a test ${when}` };
	// A station that only reads has no git: it's given what each commit changed in the code.
	let diff = "";
	let left = 0;
	for (const c of wanted) {
		const one = diff.length < MAX_DIFF ? await host.git(repo, ["show", "--format=commit %h %s", c.sha, "--", ...code(c)]) : "";
		if (one && diff.length + one.length <= MAX_DIFF) diff += `${one}\n`;
		else left++;
	}
	const list = wanted.map((c) => `- ${c.sha} ${c.title.slice(0, 200)}\n${code(c).slice(0, 20).map((f) => `  ${f}`).join("\n")}`).join("\n");
	return { text: `Commits that changed ${what === "merged" ? "code" : "code and no test"} ${when}, newest first, gathered by Piopio just now${commits.length === MAX_COMMITS ? ` (the last ${MAX_COMMITS} were looked at)` : ""}${left ? `. The diffs of ${left} aren't in what's attached: read their files` : ""}:\n\n${list}`, diff };
}
