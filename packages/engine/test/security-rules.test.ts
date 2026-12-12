/**
 * Rules the code keeps for security, checked over the source so a change that breaks one fails CI with the reason,
 * instead of relying on whoever edits the file to know it (security audit 2026-12-11). Each rule names where the one
 * right way lives. If a new file legitimately needs an exception, add it to the rule's list with the reason.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function files(dir: string, ext: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(join(root, dir))) {
		if (name === "node_modules" || name === "dist" || name === "build" || name === ".build" || name.startsWith(".")) continue;
		const path = join(dir, name);
		if (statSync(join(root, path)).isDirectory()) out.push(...files(path, ext));
		else if (name.endsWith(ext)) out.push(path);
	}
	return out;
}

/** `file:line: text` for each line of `paths` that matches `pattern`, except in `allowed` files. */
function offenders(paths: string[], pattern: RegExp, allowed: Record<string, string> = {}, keep: (line: string) => boolean = () => true): string[] {
	const out: string[] = [];
	for (const path of paths) {
		if (path in allowed) continue;
		readFileSync(join(root, path), "utf8")
			.split("\n")
			.forEach((line, i) => {
				if (pattern.test(line) && keep(line)) out.push(`${path}:${i + 1}: ${line.trim().slice(0, 120)}`);
			});
	}
	return out;
}

const tsSources = ["packages/engine/src", "packages/runtime/src", "packages/extensions/src", "packages/cloud/src"].flatMap((d) => files(d, ".ts"));
const swiftSources = ["apps/mac/App", "apps/mac/Sources"].flatMap((d) => files(d, ".swift"));

test("the engine's git runs through git.ts, which keeps a repository's config from running programs", () => {
	const allowed = {
		"packages/engine/src/git.ts": "the one way: SAFE_GIT_CONFIG and safeGitArgs",
		"packages/engine/src/checkpoints.ts": "its own git folder, hooks and fsmonitor off",
		"packages/engine/src/storage.ts": "status with SAFE_GIT_CONFIG; worktree remove",
		"packages/extensions/src/sandbox.ts": "rev-parse --git-common-dir only",
	};
	expect(offenders(tsSources, /\b(spawn|spawnSync|execFile|execFileSync|run)\(\s*["']git["']/, allowed)).toEqual([]);
});

test("a project's NOTES.md is read through readProjectFile (never through a symlink out, nor a credential)", () => {
	expect(offenders(tsSources, /readFileSync\([^)]*NOTES_FILE/)).toEqual([]);
});

test("the app parses Markdown in one place, which keeps web and mail links only", () => {
	expect(offenders(swiftSources, /AttributedString\(markdown:/, { "apps/mac/Sources/PiopioTranscript/Styling.swift": "Inline.attributed, filtered by ContentLink" })).toEqual([]);
});

test("a URL made from text is opened only after ContentLink.allows says it's a web or mail address", () => {
	const fromText = /NSWorkspace\.shared\.open\(/;
	const keep = (line: string) => (/URL\(string: [^"]/.test(line) || /URL\.init\(string:\)/.test(line)) && !line.includes("ContentLink.allows");
	expect(offenders(swiftSources, fromText, {}, keep)).toEqual([]);
});

test("the test hooks are compiled only into Debug and local test builds", () => {
	const automation = readFileSync(join(root, "apps/mac/App/Piopio/DebugAutomation.swift"), "utf8");
	expect(automation).toMatch(/static var enabled: Bool \{\s*#if DEBUG \|\| PIOPIO_AUTOMATION\s*return true\s*#else\s*return false/);
	expect(automation).toMatch(/static func run\(engine: EngineController\) \{\s*guard enabled else \{ return \}/);
	const release = readFileSync(join(root, "scripts/release.sh"), "utf8");
	expect(release).toMatch(/\[\[ "\$identity" == "-" \]\] && overrides\+=\('SWIFT_ACTIVE_COMPILATION_CONDITIONS=\$\(inherited\) PIOPIO_AUTOMATION'\)/);
});
