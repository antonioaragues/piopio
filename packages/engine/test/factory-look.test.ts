import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { decisionOf } from "../src/factories/decisions.js";
import { closerLook, DEFAULT_LOOK, delicate, dependencies, lookLine, parseNumstat, type Changed } from "../src/factories/look.js";
import { git, setup } from "./factory-line.js";

/** What's worth a closer look in a finished job (docs/spec/56 SF44). */

const file = (path: string, added = 1, removed = 0): Changed => ({ path, added, removed });
const none = async () => "";
const look = (files: Changed[], at = DEFAULT_LOOK) => closerLook(files, at, none);
const what = async (files: Changed[], at = DEFAULT_LOOK) => (await look(files, at)).reasons.map((r) => r.what);

test("a path says what it touches; the rest of the diff says nothing", async () => {
	expect((await look([file(".github/workflows/test.yml"), file("src/a.ts"), file("packages/x/AGENTS.md"), file("db/migrations/0042_discounts.sql"), file("config/.env.production")])).reasons).toEqual([
		{ what: "ci", paths: [".github/workflows/test.yml"] },
		{ what: "agents", paths: ["packages/x/AGENTS.md"] },
		{ what: "data", paths: ["db/migrations/0042_discounts.sql"] },
		{ what: "key", paths: ["config/.env.production"] },
	]);
	for (const path of [".claude/settings.json", "REVIEW.md", ".pi/prompts/x.md"]) expect(await what([file(path)]), path).toEqual(["agents"]);
	for (const path of ["src/ci.ts", "docs/agents.html", "src/migrations.ts", ".env.example", "src/keyboard.key.ts", ".github/CODEOWNERS"]) expect(await what([file(path)]), path).toEqual([]);
	// A key taken away holds nothing now; a binary one counts though git counts no lines.
	expect(await what([file("certs/old.pem", 0, 12)])).toEqual([]);
	expect(await what([{ ...file("certs/new.p12", 0), binary: true }])).toEqual(["key"]);
});

test("a .pfx file may hold a key, capitalised or not; an example or a copy of one doesn't", async () => {
	// Planned: what a job says it will change.
	expect(delicate(["certs/partner.pfx"], DEFAULT_LOOK)).toEqual([{ what: "key", paths: ["certs/partner.pfx"] }]);
	for (const path of ["certs/partner.PFX", "Certs/Partner.Pfx"]) expect(delicate([path], DEFAULT_LOOK), path).toEqual([{ what: "key", paths: [path] }]);
	// Finished: a `.pfx` of the diff, and a binary certificate git counts no lines for.
	expect(await what([file("certs/partner.pfx"), file("src/a.ts")])).toEqual(["key"]);
	expect(await what([{ ...file("certs/partner.pfx", 0), binary: true }])).toEqual(["key"]);
	for (const path of ["certs/partner.PFX", "Certs/Partner.Pfx"]) expect(await what([file(path)]), path).toEqual(["key"]);
	// An example or a copy of one holds no key, any more than `.env.example` does.
	for (const path of ["config/partner.pfx.example", "certs/partner.pfx.bak", ".env.example"]) expect(await what([file(path)]), path).toEqual([]);
});

test("your paths are whole folders and files, and a file that moved counts where it was", async () => {
	const yours = { paths: ["billing/", "src/auth", "package.json"], lines: 400 };
	expect((await look([file("billing/total.ts"), file("billing-old/a.ts"), file("src/auth/login.ts"), file("src/authors.ts"), file("package.json")], yours)).reasons).toEqual([{ what: "yours", paths: ["billing/total.ts", "src/auth/login.ts", "package.json"] }]);
	expect((await look([{ ...file("docs/test.yml", 0), from: ".github/workflows/test.yml" }])).reasons).toEqual([{ what: "ci", paths: [".github/workflows/test.yml"] }]);
});

test("size counts what someone reads: not lock files, generated code or snapshots", async () => {
	expect(await look([file("src/a.ts", 300, 100), file("pnpm-lock.yaml", 5000), file("Sources/Protocol.generated.swift", 900), file("test/__snapshots__/a.snap", 900)])).toEqual({ lines: 400, reasons: [] });
	const large = await look([file("src/a.ts", 301, 100)]);
	expect(large).toEqual({ lines: 401, reasons: [{ what: "size", paths: [] }] });
	expect(lookLine(large)).toBe("a lot to read at once (401 lines)");
});

test("a new dependency counts, not a new version of one it had", async () => {
	const texts = {
		base: { "package.json": '{"dependencies":{"react":"18"},"devDependencies":{"vite":"5"}}' } as Record<string, string>,
		head: { "package.json": '{"dependencies":{"react":"19","vite":"6"},"devDependencies":{"start-server-and-test":"2"}}' } as Record<string, string>,
	};
	const read = async (path: string, side: "base" | "head") => texts[side][path] ?? "";
	const found = await closerLook([file("package.json"), file("src/a.ts")], DEFAULT_LOOK, read);
	expect(found.reasons).toEqual([{ what: "dependency", paths: ["package.json"], names: ["start-server-and-test"] }]);
	expect(lookLine(found)).toBe("adds a dependency (start-server-and-test)");
	texts.head["package.json"] = '{"dependencies":{"react":"19"}}';
	expect((await closerLook([file("package.json")], DEFAULT_LOOK, read)).reasons).toEqual([]);
});

test("new indented entry", async () => {
	const texts = {
		base: { "requirements.txt": "flask==3\n" } as Record<string, string>,
		head: { "requirements.txt": "flask==3\n\n  requests==2.32\n" } as Record<string, string>,
	};
	const read = async (path: string, side: "base" | "head") => texts[side][path] ?? "";
	const found = await closerLook([file("requirements.txt"), file("src/a.ts")], DEFAULT_LOOK, read);
	expect(found.reasons).toEqual([{ what: "dependency", paths: ["requirements.txt"], names: ["requests"] }]);
	expect(lookLine(found)).toBe("adds a dependency (requests)");
	// One it already had, indented too, is no news.
	texts.base["requirements.txt"] = "flask==3\n\trequests==2.31\n";
	expect((await closerLook([file("requirements.txt")], DEFAULT_LOOK, read)).reasons).toEqual([]);
});

test("the manifests it reads", () => {
	expect(dependencies("Package.swift", '.package(url: "https://github.com/apple/swift-nio.git", from: "2.0.0"),')).toEqual(["swift-nio"]);
	expect(dependencies("Cargo.toml", '[package]\nname = "x"\n[dependencies]\nserde = "1"\ntokio = { version = "1" }\n[dev-dependencies.insta]\nversion = "1"\n[features]\na = []')).toEqual(["serde", "tokio", "insta"]);
	expect(dependencies("go.mod", "module github.com/me/x\n\ngo 1.22\n\nrequire (\n\tgithub.com/a/b v1.2.0\n\tgolang.org/x/net v0.1.0 // indirect\n)\nrequire github.com/c/d v0.3.0\n")).toEqual(["github.com/a/b", "github.com/c/d"]);
	expect(dependencies("requirements-dev.txt", "# tools\nrequests==2.0\n-r base.txt\npytest>=8")).toEqual(["requests", "pytest"]);
	expect(dependencies("Gemfile", 'source "https://rubygems.org"\ngem "rails", "~> 7"')).toEqual(["rails"]);
	// Not JSON while someone's editing it: nothing, instead of stopping the job.
	expect(dependencies("package.json", "{ not json")).toEqual([]);
	expect(dependencies("src/package.ts", "")).toBeUndefined();
});

test("indented entries", () => {
	// What `pip freeze` writes and hand edits add: a space or a tab before the name.
	expect(dependencies("requirements.txt", "  requests==2.32\n\tnumpy>=2\n")).toEqual(["requests", "numpy"]);
	expect(dependencies("requirements.txt", " \t \n\n  requests==2.32\n\n\n")).toEqual(["requests"]);
	expect(dependencies("services/api/requirements-prod.txt", "    flask==3\n")).toEqual(["flask"]);
});

test("comments and pip options", () => {
	expect(dependencies("requirements.txt", "# pinned\n  # pinned\n\t# notes\n-r base.txt\n  -r base.txt\n--index-url https://pypi.org/simple\n  --index-url https://pypi.org/simple\n-e .\n  -e .\n \t\n\n")).toEqual([]);
});

test("numstat with odd names, a file that moved and a binary one", () => {
	expect(parseNumstat("3\t1\tsrc/a b.ts\0" + "2\t0\t\0old/x.ts\0new/ñ.ts\0" + "-\t-\tlogo.png\0")).toEqual([
		{ path: "src/a b.ts", added: 3, removed: 1 },
		{ path: "new/ñ.ts", from: "old/x.ts", added: 2, removed: 0 },
		{ path: "logo.png", added: 0, removed: 0, binary: true },
	]);
});

test("Check records what's worth a closer look, with your paths, and the job still reaches Ship", async () => {
	const put = (cwd: string, path: string, text: string) => {
		mkdirSync(dirname(join(cwd, path)), { recursive: true });
		writeFileSync(join(cwd, path), text);
	};
	const s = setup({
		implement: [
			(cwd) => {
				put(cwd, "feature.txt", "on\n");
				put(cwd, ".github/workflows/test.yml", "on: push\n");
				put(cwd, "billing/total.ts", "export {};\n");
				put(cwd, "package.json", '{"dependencies":{"left-pad":"1"}}\n');
			},
		],
	});
	const [factory] = s.factories.list();
	expect(s.factories.update(factory!.id, { look: { paths: [" ./billing/ ", "billing/"], lines: 200 } }).look).toEqual({ paths: ["billing/"], lines: 200 });
	const job = await s.answer(await s.start(), "approve");
	expect(job).toMatchObject({ status: "waiting_you", station: "ship", gate: { kind: "ship", answers: ["merge", "send_back", "close_pr"] } });
	expect(job.look).toEqual({
		lines: 4,
		reasons: [
			{ what: "ci", paths: [".github/workflows/test.yml"] },
			{ what: "dependency", paths: ["package.json"], names: ["left-pad"] },
			{ what: "yours", paths: ["billing/total.ts"] },
		],
	});
	// The phone and the notifications read the same, in a line.
	expect(decisionOf(s.factories, job, job.gate!).content.body).toContain("Worth a closer look: changes what CI runs (.github/workflows/test.yml); adds a dependency (left-pad); touches one of your paths (billing/total.ts)");
	expect(git(job.worktree!, "status", "--porcelain")).toBe("");
});

test("an ordinary job has nothing to look at closely", async () => {
	const s = setup();
	const job = await s.answer(await s.start(), "approve");
	expect(job.look).toEqual({ lines: 1, reasons: [] });
	expect(decisionOf(s.factories, job, job.gate!).content.body).not.toContain("Worth a closer look");
});

test("paths outside the project and sizes out of range are refused", () => {
	const s = setup();
	const { id } = s.factories.list()[0]!;
	for (const path of ["../other", "src/../../x", "src/*.ts"]) expect(() => s.factories.update(id, { look: { paths: [path], lines: 400 } }), path).toThrow(/isn't a folder or file of the project/);
	expect(() => s.factories.update(id, { look: { paths: [], lines: 5 } })).toThrow(/between 50 and 10000 lines/);
});
