import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { readProjectFile } from "../src/paths.js";

// Security audit 2026-12-11 (H-4): a repository's NOTES.md -> ~/.aws/credentials went into every prompt.
test("a project's own file is read; one a symlink takes outside the project, or a credential, isn't", () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-projfile-")));
	const home = join(base, "home");
	const project = join(base, "project");
	mkdirSync(join(home, ".aws"), { recursive: true });
	mkdirSync(join(project, "docs"), { recursive: true });
	writeFileSync(join(home, ".aws", "credentials"), "aws_secret_access_key = x\n");
	writeFileSync(join(base, "elsewhere.md"), "not the project's\n");
	writeFileSync(join(project, "NOTES.md"), "- ship on Friday\n");
	writeFileSync(join(project, "docs", "real.md"), "inside\n");
	symlinkSync(join(home, ".aws", "credentials"), join(project, "CREDS.md"));
	symlinkSync(join(base, "elsewhere.md"), join(project, "OUT.md"));
	symlinkSync(join(project, "docs", "real.md"), join(project, "IN.md"));
	const context = { home, piopioHome: join(base, "P") };
	expect(readProjectFile(project, "NOTES.md", undefined, context)).toBe("- ship on Friday\n");
	expect(readProjectFile(project, "IN.md", undefined, context)).toBe("inside\n");
	expect(readProjectFile(project, "CREDS.md", undefined, context)).toBeUndefined();
	expect(readProjectFile(project, "OUT.md", undefined, context)).toBeUndefined();
	expect(readProjectFile(project, "../elsewhere.md", undefined, context)).toBeUndefined();
	expect(readProjectFile(project, "docs", undefined, context)).toBeUndefined();
	expect(readProjectFile(project, "missing.md", undefined, context)).toBeUndefined();
	expect(readProjectFile(project, "NOTES.md", 6, context)).toBe("- ship");
});
