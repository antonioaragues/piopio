/** Reading a file the user sent by its stored name (tools/attachment-read.ts). */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { attachmentCopy } from "../src/tools/attachment-read.js";

function place() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "piopio-attachment-read-")));
	const cwd = join(root, "scratch", "thr_1");
	const attachments = join(root, "attachments", "thr_1");
	mkdirSync(cwd, { recursive: true });
	mkdirSync(join(attachments, "a1b2c3"), { recursive: true });
	writeFileSync(join(attachments, "a1b2c3", "notes one.txt"), "kept");
	writeFileSync(join(root, "attachments", "secret.txt"), "not this chat's");
	return { root, cwd, attachments };
}

test("a stored name, plain or under the working folder, is the kept copy", () => {
	const { cwd, attachments } = place();
	const copy = join(attachments, "a1b2c3", "notes one.txt");
	expect(attachmentCopy(cwd, attachments, "a1b2c3/notes one.txt")).toBe(copy);
	expect(attachmentCopy(cwd, attachments, "./a1b2c3/notes one.txt")).toBe(copy);
	expect(attachmentCopy(cwd, attachments, join(cwd, "a1b2c3", "notes one.txt"))).toBe(copy);
});

test("the working folder's own file wins, and nothing outside the attachments folder is reached", () => {
	const { cwd, attachments } = place();
	mkdirSync(join(cwd, "a1b2c3"));
	writeFileSync(join(cwd, "a1b2c3", "notes one.txt"), "made here");
	expect(attachmentCopy(cwd, attachments, "a1b2c3/notes one.txt")).toBeUndefined();
	expect(attachmentCopy(cwd, attachments, "../secret.txt")).toBeUndefined();
	expect(attachmentCopy(cwd, attachments, "../../attachments/secret.txt")).toBeUndefined();
	expect(attachmentCopy(cwd, attachments, "/etc/hosts")).toBeUndefined();
	expect(attachmentCopy(cwd, attachments, "~/notes.txt")).toBeUndefined();
	expect(attachmentCopy(cwd, attachments, "a1b2c3")).toBeUndefined();
	expect(attachmentCopy(cwd, attachments, "missing.txt")).toBeUndefined();
	expect(attachmentCopy(cwd, attachments, "")).toBeUndefined();
});
