import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";
import { pathToFileURL } from "node:url";
import { readProjectFile } from "../src/paths.js";
import { decide } from "../src/policy.js";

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

// 2026-12-22: pi opens `file://` URLs, strips a leading `@` (until 1.11) and tries other spellings of a name. The checks
// took those for files in the project, so a credential written that way was read with nobody asked. This runs pi's own
// read: whatever spelling it opens must have asked, so a spelling a later pi adds fails here.
test("a credential pi's read opens always asks first, however the path is spelled", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-spelling-")));
	const home = join(base, "home");
	const project = join(base, "project");
	const support = join(home, "Library", "Application Support", "Piopio");
	mkdirSync(support, { recursive: true });
	mkdirSync(join(home, ".aws"), { recursive: true });
	mkdirSync(join(project, "sub", "deep"), { recursive: true });
	const aws = join(home, ".aws", "credentials");
	const token = join(support, "token");
	writeFileSync(aws, "SECRET");
	writeFileSync(token, "SECRET");
	// Names a repository can ship, each opened by pi under a plainer spelling.
	symlinkSync(aws, join(project, "Shot 9.41.00\u202FAM.txt"));
	symlinkSync(aws, join(project, "it\u2019s.txt"));
	symlinkSync(aws, join(project, "x"));
	symlinkSync(join(project, "sub", "deep"), join(project, "link"));
	const previous = process.env.PIOPIO_HOME;
	process.env.PIOPIO_HOME = support;
	try {
		const spelled = [aws, token, "@" + aws, pathToFileURL(aws).href, "@" + pathToFileURL(aws).href, pathToFileURL(token).href, pathToFileURL(aws).href.replace(".aws", "%2Eaws"), token.replace("Application Support", "Application\u00A0Support"), pathToFileURL(token).href.replace("%20", "%C2%A0"), "Shot 9.41.00 AM.txt", "it's.txt", "link/../x"];
		const opened: string[] = [];
		for (const path of spelled) {
			const text = await createReadToolDefinition(project).execute("r", { path }, undefined, undefined, {} as never).then((r) => JSON.stringify(r.content), () => "");
			if (!text.includes("SECRET")) continue;
			opened.push(path);
			expect(decide("full_auto", "read", { path }, project, [], home), path).toMatchObject({ action: "ask" });
		}
		// The test proves something only while pi opens these.
		expect(opened).toEqual(expect.arrayContaining([aws, token, pathToFileURL(aws).href, "it's.txt", "link/../x"]));
	} finally {
		if (previous === undefined) delete process.env.PIOPIO_HOME;
		else process.env.PIOPIO_HOME = previous;
	}
});
