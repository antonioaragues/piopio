import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, test } from "vitest";
import { Workshop } from "../src/workshop/client.js";
import { WorkshopService } from "../src/workshop/service.js";
import { workshopTools } from "../src/workshop/tools.js";

// Build's tools through the workshop (docs/spec/56 SF38), with both sides on this machine and one user.
// ripgrep is in the server's image; here it's this machine's, or the one pi fetched.
process.env.PATH = [process.env.PATH, join(homedir(), ".pi/agent/bin")].join(delimiter);
const hasRg = spawnSync("rg", ["--version"]).status === 0;

const closing: { close(): void }[] = [];
afterEach(() => {
	for (const c of closing.splice(0)) c.close();
});

async function made() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "pw-")));
	const at = { exec: join(dir, "e.sock"), proxy: join(dir, "p.sock") };
	const workshop = new Workshop(at);
	await workshop.start();
	const service = new WorkshopService({ work: dir, ...at, proxyPort: 0, sameUser: true });
	await service.listen();
	closing.push(workshop, service);
	await workshop.run("shop", "true");
	const cwd = join(dir, "projects/shop/repo");
	const tools = new Map(workshopTools(workshop, "shop", cwd).map((t) => [t.name, t]));
	const use = async (name: string, input: object, signal?: AbortSignal) => {
		const r = await (tools.get(name) as ToolDefinition).execute("t", input as never, signal, undefined, { cwd, sessionManager: { getSessionId: () => "s", getSessionFile: () => undefined } } as never);
		return (r.content as { type: string; text?: string; mimeType?: string }[]).map((c) => c.text ?? c.mimeType).join("");
	};
	return { cwd, use, names: [...tools.keys()] };
}

test("files are written, read, edited and listed, with names a shell would trip on", async () => {
	const { cwd, use, names } = await made();
	expect(names).toEqual(["read", "write", "edit", "ls", "find", "grep", "bash"]);
	const odd = "it's $(touch pwned) \"é\".txt";
	const text = `uno\ndos 'x' $HOME\n${"línea\n".repeat(20_000)}`;
	await use("write", { path: `sub/${odd}`, content: text });
	expect(readFileSync(join(cwd, "sub", odd), "utf8")).toBe(text);
	expect(await use("read", { path: `sub/${odd}`, limit: 2 })).toContain("uno\ndos 'x' $HOME");
	await use("edit", { path: `sub/${odd}`, edits: [{ oldText: "dos 'x'", newText: "tres" }] });
	expect(readFileSync(join(cwd, "sub", odd), "utf8")).toBe(text.replace("dos 'x'", "tres"));
	mkdirSync(join(cwd, "sub/folder"));
	writeFileSync(join(cwd, "sub/.hidden"), "");
	symlinkSync("nowhere", join(cwd, "sub/broken"));
	const listed = (await use("ls", { path: "sub" })).split("\n");
	expect(listed).toEqual(expect.arrayContaining([".hidden", "folder/", odd]));
	expect(await use("bash", { command: "ls" })).not.toContain("pwned");
	await expect(use("read", { path: "gone.txt" })).rejects.toThrow(/gone\.txt/);
	await expect(use("ls", { path: "gone" })).rejects.toThrow(/not found/i);
	await expect(use("read", { path: "sub" })).rejects.toThrow(/directory/i);
});

test("an image is shown as one", async () => {
	const { cwd, use } = await made();
	writeFileSync(join(cwd, "dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
	expect(await use("read", { path: "dot.png" })).toContain("image/png");
});

test("a command is bash's, in the project, without the engine's environment; it ends at its time or when stopped", async () => {
	const { cwd, use } = await made();
	process.env.WORKSHOP_TEST_KEY = "s3cret";
	expect(await use("bash", { command: "[[ a == a ]] && pwd; echo \"key=$WORKSHOP_TEST_KEY\"; echo 'it'\\''s'" })).toBe(`${cwd}\nkey=\nit's\n`);
	delete process.env.WORKSHOP_TEST_KEY;
	expect(await use("bash", { command: "echo no; exit 3" })).toMatch(/no[\s\S]*code 3/);
	const began = Date.now();
	expect(await use("bash", { command: "sleep 30", timeout: 0.3 }).catch(String)).toMatch(/timed out/);
	const stop = new AbortController();
	setTimeout(() => stop.abort(), 200);
	expect(await use("bash", { command: "sleep 30" }, stop.signal).catch(String)).toMatch(/abort/i);
	expect(Date.now() - began).toBeLessThan(5_000);
});

test.skipIf(!hasRg)("search finds what .gitignore leaves, with pi's limits", async () => {
	const { cwd, use } = await made();
	execFileSync("git", ["init", "-q", cwd]);
	writeFileSync(join(cwd, ".gitignore"), "out/\n");
	for (const d of ["src/deep", "out", "node_modules/x"]) mkdirSync(join(cwd, d), { recursive: true });
	for (const f of ["src/a.ts", "src/deep/b.ts", "out/c.ts", "node_modules/x/d.ts"]) writeFileSync(join(cwd, f), "uno\nTotal: 1\ndos\nTotal: 2\nfin\n");
	expect((await use("find", { pattern: "*.ts" })).split("\n").sort()).toEqual(["src/a.ts", "src/deep/b.ts"]);
	expect(await use("find", { pattern: "src/*.ts" })).toBe("src/a.ts");
	expect(await use("find", { pattern: "*.py" })).toBe("No files found matching pattern");
	expect(await use("find", { pattern: "*.ts", limit: 1 })).toContain("1 results limit reached");
	expect((await use("grep", { pattern: "total: \\d", ignoreCase: true, path: "src" })).split("\n").sort()).toEqual(["a.ts:2: Total: 1", "a.ts:4: Total: 2", "deep/b.ts:2: Total: 1", "deep/b.ts:4: Total: 2"]);
	expect(await use("grep", { pattern: "Total: 1", path: "src/a.ts", context: 1 })).toBe("a.ts-1- uno\na.ts:2: Total: 1\na.ts-3- dos");
	expect(await use("grep", { pattern: "Total", path: "src/a.ts", limit: 1 })).toBe("a.ts:2: Total: 1\n\n[1 matches limit reached. Use limit=2 for more, or refine pattern]");
	expect(await use("grep", { pattern: "\\d", literal: true })).toBe("No matches found");
	await expect(use("grep", { pattern: "(" })).rejects.toThrow(/regex/);
	await expect(use("grep", { pattern: "x", path: "gone" })).rejects.toThrow("Path not found");
});
