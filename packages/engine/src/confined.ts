/**
 * A conversation for someone other than you (docs/spec/65 PA16): an agent asked Piopio on behalf of a contact or a
 * channel, so whoever wrote could have written anything. It's confined like a factory's trial (56 SF21), whatever the
 * project's trust, approval mode or Settings say:
 *
 * - **Tools.** `QUESTION_TOOLS` only, an allowlist: reading and searching the project's files, the todo list and
 *   `web_search`. No commands in this first version (PA-0), so neither the network nor your sign-ins are reachable from
 *   one; no connected apps, MCP servers, browser, computer use, subagents, memory or `web_fetch` (it reads any site, so
 *   it could carry the code out in a URL).
 * - **Where it reads.** Inside the project's folder only, by the file's real place (a link out of it is refused), so
 *   nothing of yours elsewhere on the Mac (your keys, your sign-ins' files) is read.
 * - **Secrets.** Files whose name says they hold one (`looksSecret`: `.env`, keys, credentials) aren't read, and what
 *   `grep` finds in them is left out (pi's grep searches hidden files).
 * - **Models.** Piopio's own runtime, never a coding agent, whose own tools and sign-ins this can't hold (PA17).
 */
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { homedir } from "node:os";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { looksSecret } from "./sessions/remote-build.js";

/** The only tools a conversation for someone else has (PA-0: questions). */
export const QUESTION_TOOLS = ["read", "grep", "find", "ls", "todo", "web_search"] as const;

/** Tools that take a path: read's file, and the folder or file grep, find and ls look in. */
const PATH_TOOLS = new Set(["read", "grep", "find", "ls"]);

/** Where `raw` really is (its links followed as far as they exist), from `cwd`. */
function realPlace(cwd: string, raw: string): string {
	const path = resolve(cwd, raw.startsWith("~/") ? `${homedir()}${raw.slice(1)}` : raw);
	// A file that doesn't exist yet: its closest folder that does decides where it is.
	for (let at = path, rest = ""; ; ) {
		try {
			return resolve(realpathSync(at), rest);
		} catch {
			const up = dirname(at);
			if (up === at) return path;
			rest = rest ? `${at.slice(up.length + 1)}/${rest}` : at.slice(up.length + 1);
			at = up;
		}
	}
}

/** Why a confined conversation can't use `raw`, or undefined when it may. */
export function confinedPathRefusal(root: string, cwd: string, tool: string, raw: unknown): string | undefined {
	if (!PATH_TOOLS.has(tool)) return undefined;
	const given = typeof raw === "string" && raw.trim() ? raw.trim() : ".";
	let base: string;
	try {
		base = realpathSync(root);
	} catch {
		base = resolve(root);
	}
	const place = realPlace(cwd, given);
	const rest = relative(base, place);
	if (rest.startsWith("..") || isAbsolute(rest)) return `“${given}” is outside the project. This conversation was started for someone else, so it reads only the project's own files.`;
	if (tool === "read" && looksSecret(place)) return `“${given}” holds secrets (its name says so). This conversation was started for someone else, so it doesn't read them: say that it's left out.`;
	return undefined;
}

/** grep's lines without those from files that hold secrets: `path:12: text`, and context lines `path-12- text`. */
export function withoutSecretLines(text: string): string {
	const lines = text.split("\n");
	const kept = lines.filter((line) => {
		const m = /^(.+?)(?::|-)(\d+)(?::|-) /.exec(line);
		return !m || !looksSecret(m[1]!);
	});
	return kept.length === lines.length ? text : `${kept.join("\n")}\n(Lines from files that hold secrets were left out.)`;
}

/** The guard a confined conversation runs with: before any other tool check, so nothing reads past it. */
export function confinedExtension(root: string, cwd: string): ExtensionFactory {
	return (pi) => {
		pi.on("tool_call", (event) => {
			const reason = confinedPathRefusal(root, cwd, event.toolName, (event.input as { path?: unknown }).path);
			return reason ? { block: true, reason } : undefined;
		});
		pi.on("tool_result", (event) => {
			if (event.toolName !== "grep") return undefined;
			let changed = false;
			const content = event.content.map((c) => {
				if (c.type !== "text") return c;
				const text = withoutSecretLines(c.text);
				if (text === c.text) return c;
				changed = true;
				return { ...c, text };
			});
			return changed ? { content } : undefined;
		});
	};
}
