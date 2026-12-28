import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { GIT_MISSING, gitMissing } from "../src/developer-tools.js";
import { sandboxHint } from "../src/sandbox.js";

/** A Mac in a folder: /usr/bin's stand-in git, maybe a real one elsewhere, and the developer folders. */
function mac() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pio-devtools-")));
	const tool = (path: string) => {
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
		return path;
	};
	const standIn = tool(join(root, "usr/bin/git"));
	const xcode = join(root, "Applications/Xcode.app/Contents/Developer");
	const clt = join(root, "Library/Developer/CommandLineTools");
	const look = (extra: Partial<Parameters<typeof gitMissing>[0]> = {}) =>
		gitMissing({ platform: "darwin", path: join(root, "usr/bin"), standIn, selected: join(root, "xcode_select_link"), defaults: [xcode, clt], developerDir: "", ...extra });
	return { root, tool, xcode, clt, look };
}

test("a clean Mac: only the stand-in git, no developer folder, so Piopio says what to install", () => {
	const m = mac();
	expect(m.look()).toBe(GIT_MISSING);
	expect(GIT_MISSING).toContain("xcode-select --install");
});

test("the stand-in is git once the Command Line Tools or Xcode are there, or the one chosen with xcode-select", () => {
	const m = mac();
	m.tool(join(m.clt, "usr/bin/git"));
	expect(m.look()).toBeUndefined();
	const chosen = mac();
	mkdirSync(chosen.clt, { recursive: true });
	expect(chosen.look()).toBe(GIT_MISSING);
	const other = chosen.tool(join(chosen.root, "Xcode-beta.app/Contents/Developer/usr/bin/git"));
	symlinkSync(join(other, "../../.."), join(chosen.root, "xcode_select_link"));
	expect(chosen.look()).toBeUndefined();
	// A chosen folder that's gone is what the stand-in uses: missing, whatever else is installed.
	const gone = mac();
	gone.tool(join(gone.clt, "usr/bin/git"));
	symlinkSync(join(gone.root, "Removed.app/Contents/Developer"), join(gone.root, "xcode_select_link"));
	expect(gone.look()).toBe(GIT_MISSING);
	expect(gone.look({ developerDir: gone.clt })).toBeUndefined();
});

test("another git first on PATH (Homebrew's) is git itself; no git at all is missing; other systems aren't asked", () => {
	const m = mac();
	const brew = join(m.root, "opt/homebrew/bin");
	m.tool(join(brew, "git"));
	expect(m.look({ path: `${brew}:${join(m.root, "usr/bin")}` })).toBeUndefined();
	expect(m.look({ path: join(m.root, "nowhere") })).toBe(GIT_MISSING);
	expect(m.look({ platform: "linux" })).toBeUndefined();
});

test("a command that met the stand-in tells the agent to ask the user, not to install the tools itself", () => {
	const out = "xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun";
	expect(sandboxHint(out)).toMatch(/xcode-select --install.*Don't|Don't.*xcode-select --install/s);
});
