/** A server's update arrives as a tar.gz over the network (docs/spec/33): one that isn't is refused, and nothing else. */
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { expect, test } from "vitest";
import { installUpdate } from "../src/host/update.js";

test("a bundle tar can't read is an error of that update alone, though most of it was never read", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-update-"));
	// More than a pipe holds; an uncaught EPIPE fails the run.
	const junk = Readable.from(Array.from({ length: 64 }, () => Buffer.alloc(65_536, 7)));
	await expect(installUpdate(home, junk, "1.0.0")).rejects.toThrow(/Unpacking the update failed/);
	expect(existsSync(join(home, "engine", "current"))).toBe(false);
});
