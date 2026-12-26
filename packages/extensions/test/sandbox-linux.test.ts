import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { confine, confinedFileOps, proxyEnv, sandboxProfile, sandboxUnavailable, signedOut } from "../src/sandbox.js";
import { filterSocket } from "../src/sandbox-linux.js";

// Piopio's sandbox on a server (docs/spec/56 FA-5), with the real bubblewrap; skipped where it can't run.
const made: string[] = [];
const piopio = process.env.PIOPIO_HOME;
afterEach(() => {
	for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
	if (piopio === undefined) delete process.env.PIOPIO_HOME;
	else process.env.PIOPIO_HOME = piopio;
});

function setup() {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-lx-")));
	made.push(base);
	const home = join(base, "home");
	const piopioHome = join(home, "piopio");
	const project = join(base, "shop");
	for (const d of [piopioHome, project]) mkdirSync(d, { recursive: true });
	process.env.PIOPIO_HOME = piopioHome;
	spawnSync("git", ["init", "-q", "-b", "main"], { cwd: project });
	const options = { home, piopioHome };
	const line = (command: string, o: { filtered?: boolean; signedOut?: boolean; port?: number; cwd?: string } = {}) =>
		confine(o.signedOut ? signedOut(command) : command, sandboxProfile(o.cwd ?? project, { ...options, ...o }), "/bin/sh", undefined, o.port ? proxyEnv(o.port) : {});
	const run = (command: string, o: Parameters<typeof line>[1] & { env?: Record<string, string> } = {}) =>
		spawnSync("/bin/sh", ["-c", line(command, o)], { cwd: o.cwd ?? project, encoding: "utf8", env: { ...process.env, ...o.env } });
	return { base, home, piopioHome, project, options, line, run };
}

describe.skipIf(process.platform !== "linux" || Boolean(sandboxUnavailable()))("the sandbox on Linux", () => {
	test("writes in the project, a temporary folder and the caches, not in the home folder or the system", () => {
		const { home, project, run } = setup();
		expect(run("echo a > in.txt; echo b > \"$(mktemp)\"; echo c > " + `${home}/.cache/pip/c`).status).toBe(0);
		expect(readFileSync(join(project, "in.txt"), "utf8")).toBe("a\n");
		expect(existsSync(join(home, ".cache/pip/c"))).toBe(true);
		const system = `/usr/local/piopio-${process.pid}`;
		const r = run(`touch ${system}; touch /etc/piopio-${process.pid}`);
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("Read-only file system");
		expect(existsSync(system)).toBe(false);
	});

	test("the command's own exit code and input come through", () => {
		const { line, project, run } = setup();
		expect(run("exit 7").status).toBe(7);
		expect(spawnSync("/bin/sh", ["-c", line("cat")], { cwd: project, input: "hello", encoding: "utf8" }).stdout).toBe("hello");
	});

	test("Piopio's data and sign-ins are out of reach, a worktree inside that data isn't", () => {
		const { home, piopioHome, run } = setup();
		writeFileSync(join(piopioHome, "token"), "s3cret");
		mkdirSync(join(home, ".aws"));
		writeFileSync(join(home, ".aws/credentials"), "s3cret");
		writeFileSync(join(home, ".netrc"), "s3cret");
		const tree = join(piopioHome, "worktrees", "one");
		mkdirSync(tree, { recursive: true });
		const r = run(`cat ${piopioHome}/token ${home}/.aws/credentials ${home}/.netrc; echo x > ${piopioHome}/planted; echo ok > here`, { cwd: tree });
		expect(r.stdout).not.toContain("s3cret");
		expect(readFileSync(join(tree, "here"), "utf8")).toBe("ok\n");
		expect(existsSync(join(piopioHome, "planted"))).toBe(false);
	});

	test("the engine's environment can't be read through /proc, and what a command leaves running ends with it", () => {
		const { project, run } = setup();
		expect(run(`cat /proc/${process.pid}/environ; ls /proc | grep -c '^[0-9]'`).stdout.trim().length).toBeLessThan(3);
		run("(sleep 1; echo late > late.txt) > /dev/null 2>&1 &");
		spawnSync("sleep", ["1.5"]);
		expect(existsSync(join(project, "late.txt"))).toBe(false);
	});

	test("what runs code in a later session can't be planted, changed or swapped", () => {
		const { project, run } = setup();
		rmSync(join(project, ".git/hooks"), { recursive: true });
		run("mkdir -p .pi/extensions; echo x > .pi/extensions/a.js; mv .pi old; echo x > .git/hooks/pre-commit; mv .git/hooks h; rm -rf .git/hooks .pi; mkdir -p .pi/extensions && echo x > .pi/extensions/b.js");
		expect(existsSync(join(project, ".pi/extensions"))).toBe(false);
		expect(existsSync(join(project, ".git/hooks/pre-commit"))).toBe(false);
		writeFileSync(join(project, ".mcp.json"), "{}");
		run("echo planted > .mcp.json; rm -f .mcp.json");
		expect(readFileSync(join(project, ".mcp.json"), "utf8")).toBe("{}");
		// The empty folders it made don't show in the repository.
		rmSync(join(project, ".mcp.json"));
		expect(spawnSync("git", ["status", "--porcelain"], { cwd: project, encoding: "utf8" }).stdout).toBe("");
	});

	test("a project whose .pi is a symlink runs nothing: it couldn't be protected", () => {
		const { base, project, options } = setup();
		symlinkSync(base, join(project, ".pi"));
		expect(() => sandboxProfile(project, options)).toThrow(/symlink/);
	});

	test("edit and write land inside the project, never through a symlink that leaves it", async () => {
		const { project, options } = setup();
		const ops = confinedFileOps(sandboxProfile(project, options));
		await ops.writeFile(join(project, "a.txt"), "hello");
		expect(readFileSync(join(project, "a.txt"), "utf8")).toBe("hello");
		// In the real home folder: the test's own is in the temporary folder, which commands may write.
		const outside = join(homedir(), `.piopio-lx-${process.pid}`);
		made.push(outside);
		writeFileSync(outside, "mine");
		symlinkSync(outside, join(project, "link"));
		await expect(ops.writeFile(join(project, "link"), "theirs")).rejects.toThrow(/sandbox stopped/);
		expect(readFileSync(outside, "utf8")).toBe("mine");
	});

	test("a filtered command reaches the filter's proxy and nothing else, not even this machine's servers", async () => {
		const { project, line } = setup();
		const answer = (text: string) => createServer((c) => c.end(text));
		const open = answer("server");
		const port = await new Promise<number>((done) => open.listen(0, "127.0.0.1", () => done((open.address() as { port: number }).port)));
		const proxyPort = 45_871;
		mkdirSync(dirname(filterSocket(proxyPort)), { recursive: true });
		const proxy = answer("proxy");
		await new Promise<void>((done) => proxy.listen(filterSocket(proxyPort), done));
		const connect = (to: number) => `${process.execPath} -e 'require("net").connect(${to},"127.0.0.1").on("data",(d)=>console.log(String(d))).on("error",(e)=>console.log(e.code))'`;
		const run = (command: string, o: Parameters<typeof line>[1]) =>
			new Promise<{ out: string; code: number | null }>((done) => {
				const child = spawn("/bin/sh", ["-c", line(command, o)], { cwd: project });
				let out = "";
				child.stdout.on("data", (d) => (out += d));
				child.on("close", (code) => done({ out: out.trim(), code }));
			});
		try {
			expect((await run(connect(port), {})).out).toBe("server");
			expect((await run(connect(port), { filtered: true, port: proxyPort })).out).toBe("ECONNREFUSED");
			expect(await run(`${connect(proxyPort)}; exit 5`, { filtered: true, port: proxyPort })).toEqual({ out: "proxy", code: 5 });
			// The proxy never started: no network at all.
			expect((await run(connect(port), { filtered: true })).out).toBe("ECONNREFUSED");
		} finally {
			open.close();
			proxy.close();
		}
	});

	test("a signed-out command has no tokens and can't push", () => {
		const { base, home, project, run } = setup();
		const origin = join(base, "origin.git");
		spawnSync("git", ["init", "-q", "--bare", origin]);
		const git = (...args: string[]) => spawnSync("git", args, { cwd: project });
		git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "first");
		git("remote", "add", "origin", origin);
		writeFileSync(join(home, ".npmrc"), "s3cret");
		const r = run(`cat ${home}/.npmrc; echo "t=$GITHUB_TOKEN"; git push origin main; git push ${origin} main`, { signedOut: true, env: { GITHUB_TOKEN: "s3cret" } });
		expect(r.stdout).toBe("t=\n");
		expect(r.stderr).toContain("no_push");
		const heads = () => spawnSync("git", ["-C", origin, "for-each-ref"], { encoding: "utf8" }).stdout;
		expect(heads()).toBe("");
		// A push address of the repository's own: git before 2.46 doesn't forget it for an empty one.
		git("config", "remote.origin.pushurl", origin);
		expect(run("git push origin main", { signedOut: true }).status).not.toBe(0);
		expect(heads()).toBe("");
		expect(run("git ls-remote origin", { signedOut: true }).status).toBe(0);
	});
});
