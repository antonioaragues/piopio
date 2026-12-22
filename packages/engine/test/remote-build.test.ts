/** What a Build session pushes when it moves to your cloud (sessions/remote-build.ts), and what it keeps back. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { committedSecrets, copyKept, filesUnder, looksSecret, snapshotCommit } from "../src/sessions/remote-build.js";
import { packSession, unpackSession } from "../src/sessions/remote.js";
import type { CatalogEntry } from "../src/sessions/catalog-entry.js";

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "piopio-rb-")));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();
function repo() {
	const root = temp();
	const [origin, cwd] = [join(root, "origin.git"), join(root, "work")];
	sh(root, "init", "-q", "--bare", "-b", "main", origin);
	sh(root, "clone", "-q", origin, cwd);
	sh(cwd, "checkout", "-q", "-B", "main");
	writeFileSync(join(cwd, "a.txt"), "one\n");
	writeFileSync(join(cwd, "old.pem"), "old\n");
	sh(cwd, "add", "-A");
	sh(cwd, "commit", "-q", "-m", "First");
	sh(cwd, "push", "-q", "origin", "main");
	return { cwd, home: temp() };
}

test("names that hold secrets, and examples that don't", () => {
	for (const f of [".env", "api/.env.local", ".env.production", "prod.env", "certs/server.pem", "id_ed25519", "deploy.key", "infra/prod.tfvars", ".netrc", "client_secret.json", "service-account-prod.json", ".ENV", ".env.from-cloud"]) expect(looksSecret(f), f).toBe(true);
	for (const f of [".env.example", ".env.sample", "prod.tfvars.example", "environment.ts", "src/secrets.ts", "keys.md", "id_rsa.pub", "tokenizer.json"]) expect(looksSecret(f), f).toBe(false);
});

test("the work goes, secrets stay, and the folder doesn't change", async () => {
	const { cwd, home } = repo();
	writeFileSync(join(cwd, "a.txt"), "two\n");
	writeFileSync(join(cwd, "new file.txt"), "new\n");
	writeFileSync(join(cwd, "old.pem"), "changed\n");
	mkdirSync(join(cwd, "api [1]"));
	writeFileSync(join(cwd, "api [1]/.env"), "TOKEN=x\n");
	writeFileSync(join(cwd, "talk.key"), "PK\u0003\u0004 a Keynote document");
	const before = sh(cwd, "status", "--porcelain");
	// From a folder inside it too: the whole repository goes, as git does.
	for (const from of [cwd, join(cwd, "api [1]")]) {
		const { commit, files, kept } = await snapshotCommit(from, "WIP", home);
		expect(files.sort()).toEqual(["a.txt", "new file.txt", "talk.key"]);
		expect(kept.sort()).toEqual(["api [1]/.env", "old.pem"]);
		expect(sh(cwd, "ls-tree", "-r", "--name-only", commit).split("\n").sort()).toEqual(["a.txt", "new file.txt", "old.pem", "talk.key"]);
		expect(sh(cwd, "show", `${commit}:old.pem`)).toBe("old");
	}
	expect(sh(cwd, "status", "--porcelain")).toBe(before);
});

test("only a secret changed: nothing new to push", async () => {
	const { cwd, home } = repo();
	writeFileSync(join(cwd, ".env"), "TOKEN=x\n");
	expect(await snapshotCommit(cwd, "WIP", home)).toEqual({ commit: sh(cwd, "rev-parse", "HEAD"), files: [], kept: [".env"] });
	// Deleting one that's committed goes: there's nothing left to keep.
	rmSync(join(cwd, "old.pem"));
	expect(await snapshotCommit(cwd, "WIP", home)).toMatchObject({ files: ["old.pem"], kept: [".env"] });
});

test("secrets in commits origin doesn't have, even one a later commit deleted", async () => {
	const { cwd } = repo();
	expect(await committedSecrets(cwd)).toEqual([]);
	writeFileSync(join(cwd, ".env"), "TOKEN=x\n");
	writeFileSync(join(cwd, "b.txt"), "b\n");
	sh(cwd, "add", "-A");
	sh(cwd, "commit", "-q", "-m", "Oops");
	sh(cwd, "rm", "-q", ".env");
	sh(cwd, "commit", "-q", "-m", "Gone");
	expect(await committedSecrets(cwd)).toEqual([".env"]);
	sh(cwd, "push", "-q", "origin", "main");
	expect(await committedSecrets(cwd)).toEqual([]);
});

test("kept files come back in the pack, never through a link and never over one that's there", () => {
	const [from, to, home, outside] = [temp(), temp(), temp(), temp()];
	const entry = { ref: { kind: "build", id: "ses_1" }, title: "T", createdAt: "", updatedAt: "" } as CatalogEntry;
	mkdirSync(join(from, "api"));
	mkdirSync(join(from, "link"));
	for (const f of [".env", "api/.env", "link/.env"]) writeFileSync(join(from, f), `from ${f}`);
	writeFileSync(join(outside, "secret"), "outside");
	symlinkSync(join(outside, "secret"), join(from, "x.pem"));
	const pack = packSession(entry, { home, kept: { from, files: [".env", "api/.env", "link/.env", "x.pem"] } });
	expect(pack.files.map((f) => f.name)).toEqual([".env", "api/.env", "link/.env"]);
	writeFileSync(join(to, ".env"), "mine");
	symlinkSync(outside, join(to, "link"));
	unpackSession(pack, { sessionsDir: join(home, "s"), folder: to, home });
	expect(readFileSync(join(to, ".env"), "utf8")).toBe("mine");
	expect(readFileSync(join(to, "api/.env"), "utf8")).toBe("from api/.env");
	expect(existsSync(join(outside, ".env"))).toBe(false);
});

test("copying kept files aside and back", () => {
	const [from, aside, back] = [temp(), join(temp(), "kept"), temp()];
	mkdirSync(join(from, "api"));
	writeFileSync(join(from, "api/.env"), "A");
	copyKept(from, ["api/.env", "gone.pem"], aside);
	expect(filesUnder(aside)).toEqual(["api/.env"]);
	copyKept(aside, filesUnder(aside), back);
	expect(readFileSync(join(back, "api/.env"), "utf8")).toBe("A");
});
