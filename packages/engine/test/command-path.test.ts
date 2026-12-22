/** An app opened from Finder has a short PATH: the engine adds the folders people's tools install into. */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { findCommand } from "../src/acp.js";
import { widenedPath } from "../src/command-path.js";

const FINDER = "/usr/bin:/bin:/usr/sbin:/sbin";

test("the short PATH gets the install folders that exist, after its own, once", () => {
	const there = new Set(["/opt/homebrew/bin", "/Users/ana/.local/bin"]);
	const wide = widenedPath(FINDER, "/Users/ana", (d) => there.has(d));
	expect(wide).toBe(`${FINDER}:/Users/ana/.local/bin:/opt/homebrew/bin`);
	expect(widenedPath(wide, "/Users/ana", (d) => there.has(d))).toBe(wide);
	expect(widenedPath(undefined, "/Users/ana", (d) => there.has(d))).toBe("/Users/ana/.local/bin:/opt/homebrew/bin");
});

test("a script that starts another tool by its name works from Finder's PATH, as Codex starts node", () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-path-"));
	const bin = join(home, ".local/bin");
	mkdirSync(bin, { recursive: true });
	const put = (name: string, body: string) => (writeFileSync(join(bin, name), body), chmodSync(join(bin, name), 0o755));
	put("piopio-test-node", "#!/bin/sh\necho ran $1\n");
	put("piopio-test-codex", "#!/usr/bin/env piopio-test-node\n");
	const codex = findCommand("piopio-test-codex", { PATH: FINDER }, home)!;
	// Found either way; only the wider PATH lets it start.
	expect(() => execFileSync(codex, { env: { PATH: FINDER }, stdio: "pipe" })).toThrow();
	expect(execFileSync(codex, { env: { PATH: widenedPath(FINDER, home) }, encoding: "utf8" })).toContain("ran ");
});
