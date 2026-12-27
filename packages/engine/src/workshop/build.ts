/**
 * What a Build conversation needs of a project that lives in the workshop (docs/spec/56 SF38): its tools, and what pi
 * would read of its folder. Its own extensions, settings and MCP servers aren't loaded: they'd run beside the keys.
 */
import { realpathSync } from "node:fs";
import { basename, dirname, sep } from "node:path";
import { createReadToolDefinition, createSyntheticSourceInfo, type ExtensionFactory, parseFrontmatter, type Skill } from "@earendil-works/pi-coding-agent";
import type { NetworkFilter } from "../network-filter.js";
import type { WorkshopProjects } from "./projects.js";
import { quote, workshopTools } from "./tools.js";

const CONTEXT_FILES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];
const SKILL_FOLDERS = [".pi/skills", ".agents/skills"];
/** Read into a prompt: a file of a project can be any size. */
const MAX_FILE = 256 * 1024;

export type WorkshopFolder = { instructions: { path: string; content: string }[]; skills: Skill[] };

/** The instructions in `cwd`, and its skills if you trust the project, as pi reads them from a folder of its own. */
export async function readWorkshopFolder(projects: WorkshopProjects, cwd: string, trusted: boolean): Promise<WorkshopFolder> {
	const list = [
		`for f in ${CONTEXT_FILES.map(quote).join(" ")}; do [ -f "$f" ] && { show "$f"; break; }; done`,
		...(trusted ? [`for f in ${SKILL_FOLDERS.map((d) => `${d}/*/SKILL.md`).join(" ")}; do [ -f "$f" ] && show "$f"; done`] : []),
	].join("\n");
	// Each file as its path, its size and its bytes, so nothing in one can pass for another.
	const r = await projects.workshop.run(projects.projectAt(cwd)!, `show() { n=$(head -c ${MAX_FILE} -- "$1" | wc -c); printf '%s\\0%s\\0' "$1" "$((n))"; head -c ${MAX_FILE} -- "$1"; }\n${list}\ntrue`, { cwd, timeoutMs: 20_000 });
	if (r.exit !== 0) throw new Error(`The project couldn't be read in the workshop: ${r.err.toString().trim()}`);
	const files: { path: string; content: string }[] = [];
	for (let at = 0; at < r.out.length; ) {
		const name = r.out.indexOf(0, at);
		const size = r.out.indexOf(0, name + 1);
		if (name < 0 || size < 0) break;
		const end = size + 1 + Number(r.out.subarray(name + 1, size).toString());
		files.push({ path: `${cwd}/${r.out.subarray(at, name).toString()}`, content: r.out.subarray(size + 1, end).toString() });
		at = end;
	}
	const isSkill = (f: { path: string }) => basename(f.path) === "SKILL.md";
	return { instructions: files.filter((f) => !isSkill(f)), skills: files.filter(isSkill).flatMap(skillOf) };
}

/** The project's shared notes, or nothing without them. */
export async function readWorkshopNotes(projects: WorkshopProjects, cwd: string, file: string): Promise<string | undefined> {
	const r = await projects.workshop.run(projects.projectAt(cwd)!, `[ -f ${quote(file)} ] && head -c 65536 -- ${quote(file)}`, { cwd, timeoutMs: 20_000 });
	return r.exit === 0 ? r.out.toString() : undefined;
}

function skillOf(file: { path: string; content: string }): Skill[] {
	try {
		const { frontmatter: f } = parseFrontmatter<{ name?: unknown; description?: unknown; "disable-model-invocation"?: unknown }>(file.content);
		if (typeof f.description !== "string" || !f.description.trim()) return [];
		const baseDir = dirname(file.path);
		const name = typeof f.name === "string" && f.name ? f.name : basename(baseDir);
		return [{ name, description: f.description, filePath: file.path, baseDir, sourceInfo: createSyntheticSourceInfo(file.path, { source: "workshop", scope: "project", baseDir }), disableModelInvocation: f["disable-model-invocation"] === true }];
	} catch {
		return [];
	}
}

/**
 * Its tools, in place of pi's. `ownFolders`: the engine's folders `read` may open too (your skills', which are on its
 * side); by their real path, so a link in one leads nowhere else. `network`: what its commands may reach.
 */
export function workshopToolsExtension(projects: WorkshopProjects, cwd: string, o: { ownFolders: () => readonly string[]; network: NetworkFilter }): ExtensionFactory {
	const project = projects.projectAt(cwd)!;
	return (pi) => {
		const mine = createReadToolDefinition(cwd);
		const own = (path: string) => {
			try {
				const real = realpathSync(path);
				return o.ownFolders().some((d) => real.startsWith(realpathSync(d) + sep));
			} catch {
				return false;
			}
		};
		for (const tool of workshopTools(projects.workshop, project, cwd)) {
			pi.registerTool({
				...tool,
				execute: (id, input, signal, onUpdate, ctx) => {
					const path = (input as { path?: string }).path ?? "";
					if (tool.name === "read" && path.startsWith("/") && !projects.projectAt(path) && own(path)) return mine.execute(id, input as never, signal, onUpdate as never, ctx) as never;
					// The project's way out is this conversation's while its command runs, so a site is asked about here.
					projects.workshop.allow(project, o.network);
					return tool.execute(id, input, signal, onUpdate, ctx);
				},
			});
		}
	};
}
