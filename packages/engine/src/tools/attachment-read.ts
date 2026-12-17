/**
 * Reading a file the user sent by the name its tag gives (`<attachment … stored="<id>/<name>">`, input.ts). The engine
 * keeps that copy in the conversation's attachments folder (attachment-files.ts), not in the folder the tools work in,
 * so the model, taking the name for a path, read it in its own folder and found nothing (2026-12-17). A `read` of that
 * name, plain or under the working folder, opens the kept copy when the working folder has no such file. Read only: a
 * changed file goes in the working folder (the chat prompt says so), and the copy stays as it was sent.
 */
import { existsSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

/** The kept copy a `read` of `raw` means, when the working folder has no such file; undefined otherwise. */
export function attachmentCopy(cwd: string, attachments: string, raw: string): string | undefined {
	if (!raw || raw.startsWith("~")) return undefined;
	const path = resolve(cwd, raw);
	const rest = relative(resolve(cwd), path);
	if (!rest || rest.startsWith("..") || isAbsolute(rest) || existsSync(path)) return undefined;
	const root = resolve(attachments);
	const copy = resolve(root, rest);
	if (!copy.startsWith(`${root}/`)) return undefined;
	try {
		return statSync(copy).isFile() ? copy : undefined;
	} catch {
		return undefined;
	}
}

/** Before any other `read` check, so the chat's read limits see the copy's real place (pi passes the changed input on). */
export function attachmentReadExtension(cwd: string, attachments: string): ExtensionFactory {
	return (pi) => {
		pi.on("tool_call", (event) => {
			if (event.toolName !== "read") return undefined;
			const input = event.input as { path?: unknown };
			const copy = typeof input.path === "string" ? attachmentCopy(cwd, attachments, input.path) : undefined;
			if (copy) input.path = copy;
			return undefined;
		});
	};
}
