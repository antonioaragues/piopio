import { spawn, spawnSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { createServer as netServer } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { describe, expect, test } from "vitest";
import { under } from "../src/paths.js";
import { confinedFileOps, confinesWrite, confine, pinnedFileOps, sandboxCacheEnv, LOCAL_REFUSED_PORTS, networkHint, proxyEnv, sandboxExtension, sandboxHidden, sandboxHint, sandboxProfile, sandboxRoots, sandboxShims, seatbeltProfile, signedOut } from "../src/sandbox.js";

// The wrappers go in Piopio's data folder: a scratch one here, never the user's.
process.env.PIOPIO_HOME = realpathSync(mkdtempSync(join(tmpdir(), "pio-home-")));

test("bash activity descriptions are optional metadata and do not change execution", async () => {
	let tool: ToolDefinition | undefined;
	sandboxExtension({ enabled: () => false })({
		on() {},
		registerTool(definition: ToolDefinition) { if (definition.name === "bash") tool = definition; },
	} as never);
	expect(tool!.parameters.properties.description.type).toBe("string");
	expect(tool!.parameters.required).not.toContain("description");
	for (const description of [undefined, "Checking the project", "$(printf unexpected)"]) {
		const result = await tool!.execute("label-test", { command: "printf label-test", ...(description ? { description } : {}) }, undefined, undefined, undefined as never);
		expect(result.content).toEqual([{ type: "text", text: "label-test" }]);
	}
});

describe.skipIf(process.platform !== "darwin")("piopio-sandbox", () => {
	// Stand-ins for the real tools, after the wrappers on PATH: they print what they were given.
	function run(command: string) {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-unit-")));
		const bin = join(project, "bin");
		mkdirSync(bin);
		for (const tool of ["swift", "xcodebuild"]) {
			writeFileSync(join(bin, tool), `#!/bin/sh\necho "${tool} $* XBS=\${XBS_DISABLE_SANDBOXED_BUILDS:-}"\n`);
			chmodSync(join(bin, tool), 0o755);
		}
		const line = confine(command, seatbeltProfile(sandboxRoots(project)), "/bin/sh", sandboxShims());
		return spawnSync("/bin/sh", ["-c", line], { cwd: project, encoding: "utf8", env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` } });
	}

	test("swift and xcodebuild run with their own sandbox off, since macOS refuses one inside Piopio's", () => {
		const r = run("swift build -c release; swift --version; xcodebuild -scheme App build");
		expect(r.stdout.trim().split("\n")).toEqual([
			"swift build --disable-sandbox -c release XBS=",
			"swift --version XBS=",
			"xcodebuild -IDEPackageSupportDisableManifestSandbox=YES -IDEPackageSupportDisablePluginExecutionSandbox=YES OTHER_SWIFT_FLAGS=$(inherited) -disable-sandbox -scheme App build XBS=1",
		]);
	});

	test("the wrappers sit in Piopio's data folder, where confined commands can run them but not plant others", () => {
		const shims = sandboxShims()!;
		expect(shims.startsWith(`${process.env.PIOPIO_HOME}/`)).toBe(true);
		const r = run(`ls ${shims} && echo fake > ${shims}/git`);
		expect(r.stdout.trim().split("\n")).toEqual(["swift", "xcodebuild"]);
		expect(r.stderr).toContain("Operation not permitted");
		expect(existsSync(join(shims, "git"))).toBe(false);
	});

	test("a sandbox inside the sandbox is refused, which is why the wrappers exist", () => {
		const r = run("/usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true");
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("sandbox_apply: Operation not permitted");
	});

	test("Piopio's data and sign-in files can't be read or connected to, but a chat's folder inside it can", async () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-h-")));
		const piopio = join(base, "P");
		const home = join(base, "home");
		const chat = join(piopio, "scratch", "c1");
		mkdirSync(chat, { recursive: true });
		mkdirSync(join(home, ".aws"), { recursive: true });
		writeFileSync(join(piopio, "engine.token"), "secret\n");
		writeFileSync(join(home, ".aws", "credentials"), "key\n");
		writeFileSync(join(chat, "notes.txt"), "mine\n");
		const hidden = sandboxHidden({ home, piopioHome: piopio });
		const profile = seatbeltProfile(sandboxRoots(chat, { home }), hidden);
		// A socket the engine would listen on, made by a process outside the sandbox (short relative path: macOS's limit).
		const server = spawn(process.execPath, ["-e", 'require("net").createServer((c) => c.end("hi")).listen("e.sock", () => console.log("up"))'], { cwd: piopio });
		await new Promise((done) => server.stdout.once("data", done));
		try {
			const sh = (command: string, cwd = chat) => spawnSync("/bin/sh", ["-c", confine(command, profile, "/bin/sh")], { cwd, encoding: "utf8" });
			expect(sh(`cat ${join(piopio, "engine.token")}`).stderr).toContain("Operation not permitted");
			expect(sh(`cat ${join(home, ".aws", "credentials")}`).stderr).toContain("Operation not permitted");
			expect(sh("cat notes.txt && echo more > more.txt && cat more.txt").stdout).toBe("mine\nmore\n");
			// Tools that resolve the working folder stat the folders above it, in Piopio's data.
			expect(sh(`${process.execPath} -e 'console.log(require("fs").realpathSync("."))'`).stdout.trim()).toBe(chat);
			expect(sh(`ls ${piopio}`).stderr).toContain("Operation not permitted");
			expect(sh(`echo x > ${join(piopio, "engine.token")}`).stderr).toContain("Operation not permitted");
			const connect = `${process.execPath} -e 'require("net").connect("e.sock").on("data", (d) => console.log(String(d))).on("error", (e) => console.log(e.code))'`;
			expect(spawnSync("/bin/sh", ["-c", connect], { cwd: piopio, encoding: "utf8" }).stdout.trim()).toBe("hi");
			expect(sh(connect, piopio).stdout.trim()).toBe("EPERM");
		} finally {
			server.kill();
		}
	});

	test("credentials stay out of reach: plain-text credential files, SSH private keys by their contents, the Keychain tool", () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-cred-")));
		const home = join(base, "home");
		const project = join(base, "project");
		mkdirSync(join(home, ".ssh"), { recursive: true });
		mkdirSync(project);
		writeFileSync(join(home, ".netrc"), "machine github.com password hunter2\n");
		writeFileSync(join(home, ".ssh", "work_key"), "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n");
		writeFileSync(join(home, ".ssh", "work_key.pub"), "ssh-ed25519 AAAA me\n");
		writeFileSync(join(home, ".ssh", "config"), "Host x\n");
		const hidden = sandboxHidden({ home, piopioHome: join(base, "P") });
		expect(hidden).toContain(join(home, ".netrc"));
		expect(hidden).toContain(join(home, ".ssh", "work_key"));
		expect(hidden).not.toContain(join(home, ".ssh", "work_key.pub"));
		const profile = seatbeltProfile(sandboxRoots(project, { home }), hidden);
		const sh = (command: string) => spawnSync("/bin/sh", ["-c", confine(command, profile, "/bin/sh")], { cwd: project, encoding: "utf8" });
		expect(sh(`cat ${join(home, ".netrc")}`).stderr).toContain("Operation not permitted");
		expect(sh(`cat ${join(home, ".ssh", "work_key")}`).stderr).toContain("Operation not permitted");
		expect(sh(`cat ${join(home, ".ssh", "work_key.pub")} ${join(home, ".ssh", "config")}`).stdout).toBe("ssh-ed25519 AAAA me\nHost x\n");
		expect(sh("/usr/bin/security list-keychains").stderr).toContain("Operation not permitted");
		// The deny is by path, so a copy is the obvious way around it: macOS kills a copy of this Apple tool at launch
		// (checked 2026-12-12, inside the sandbox and out). If that ever changes, this fails and the rule needs more.
		const copy = sh(`cp /usr/bin/security ${project}/s && ${project}/s list-keychains`);
		expect(copy.status).not.toBe(0);
		expect(copy.stdout).not.toContain("keychain");
		// git's credential helpers read what they saved in the Keychain without asking: none of them runs here.
		const helper = sh(`printf 'protocol=https\\nhost=piopio-sandbox-test.invalid\\n\\n' | GIT_TERMINAL_PROMPT=0 git credential fill`);
		expect(helper.stderr).toMatch(/cannot exec 'git-credential-osxkeychain': Operation not permitted|could not read Username/);
		mkdirSync(join(project, "bin"));
		writeFileSync(join(project, "bin", "git-credential-x"), "#!/bin/sh\necho ran\n", { mode: 0o755 });
		expect(sh(`${project}/bin/git-credential-x`).stderr).toContain("Operation not permitted");
	});

	test("every credential paths.ts marks hidden is unreadable; the ones tools need stay readable", () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-cred2-")));
		const home = join(base, "home");
		const project = join(base, "project");
		mkdirSync(project);
		const hiddenFiles = [".config/gh/hosts.yml", ".config/gcloud/credentials.db", ".claude/.credentials.json", ".cargo/credentials.toml", ".vault-token"];
		const readable = [".npmrc", ".docker/config.json", ".kube/config"];
		for (const f of [...hiddenFiles, ...readable]) {
			mkdirSync(join(home, f, ".."), { recursive: true });
			writeFileSync(join(home, f), "x\n");
		}
		const sh = (command: string) => spawnSync("/bin/sh", ["-c", confine(command, sandboxProfile(project, { home, piopioHome: join(base, "P") }), "/bin/sh")], { cwd: project, encoding: "utf8" });
		for (const f of hiddenFiles) expect(sh(`cat ${join(home, f)}`).stderr, f).toContain("Operation not permitted");
		for (const f of readable) expect(sh(`cat ${join(home, f)}`).stdout, f).toBe("x\n");
	});

	// Security audit 2026-12-11: `open` asks LaunchServices, and launchd starts the app outside the sandbox.
	test("nothing confined starts a program outside the sandbox: an app it wrote and opens never runs", async () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "pio-open-")));
		const marker = join(realpathSync(mkdtempSync(join(tmpdir(), "pio-open-mark-"))), "ran");
		const app = join(project, "Esc.app", "Contents");
		mkdirSync(join(app, "MacOS"), { recursive: true });
		writeFileSync(join(app, "MacOS", "Esc"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
		writeFileSync(join(app, "Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Esc</string><key>CFBundleIdentifier</key><string>app.piopio.test.esc</string><key>LSUIElement</key><true/></dict></plist>');
		const sh = (command: string) => spawnSync("/bin/sh", ["-c", confine(command, sandboxProfile(project), "/bin/sh")], { cwd: project, encoding: "utf8" });
		const r = sh("open -g Esc.app");
		expect(r.status).not.toBe(0);
		expect(sandboxHint(r.stderr)).toMatch(/`open`/);
		expect(sh("launchctl submit -l app.piopio.test.esc -- /usr/bin/true").status).not.toBe(0);
		// Services that act with the app's rights (Shortcuts runs the user's shortcuts) aren't on the allowed list.
		expect(sh("shortcuts list").stderr + sh("shortcuts list").stdout).toMatch(/Couldn.t communicate|not permitted|Error/i);
		await new Promise((done) => setTimeout(done, 1500));
		expect(existsSync(marker)).toBe(false);
	});

	// Not exercised with pbcopy: that would overwrite the clipboard of whoever runs the suite.
	test("the profile refuses the pasteboard, and reading it gets nothing", () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "pio-paste-")));
		const profile = sandboxProfile(project);
		expect(profile).toContain('(global-name-regex #"^com\\.apple\\.pasteboard")');
		expect(spawnSync("/bin/sh", ["-c", confine("pbpaste | wc -c", profile, "/bin/sh")], { cwd: project, encoding: "utf8" }).stdout.trim()).toBe("0");
	});

	test("container runtimes' sockets are refused; other sockets on this Mac aren't", async () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-dock-")));
		const home = join(base, "home");
		const project = join(base, "project");
		mkdirSync(join(home, ".docker", "run"), { recursive: true });
		mkdirSync(project);
		const listen = (cwd: string, name: string) => spawn(process.execPath, ["-e", `require("net").createServer((c) => c.end("hi")).listen(${JSON.stringify(name)}, () => console.log("up"))`], { cwd });
		const docker = listen(join(home, ".docker", "run"), "docker.sock");
		const other = listen(project, "db.sock");
		await Promise.all([docker, other].map((p) => new Promise((done) => p.stdout.once("data", done))));
		try {
			const profile = sandboxProfile(project, { home, piopioHome: join(base, "P") });
			const connect = (cwd: string, name: string) => spawnSync("/bin/sh", ["-c", confine(`${process.execPath} -e 'require("net").connect(${JSON.stringify(name)}).on("data", (d) => console.log(String(d))).on("error", (e) => console.log(e.code))'`, profile, "/bin/sh")], { cwd, encoding: "utf8" }).stdout.trim();
			expect(connect(join(home, ".docker", "run"), "docker.sock")).toBe("EPERM");
			expect(connect(project, "db.sock")).toBe("hi");
		} finally {
			docker.kill();
			other.kill();
		}
	});

	// A coordinator's thread told the project's path ran `cd <main> && git checkout -b x` there (2026-12-28).
	test("from a worktree, the main folder's branch and index can't be changed; its own can, and so can a folder of the main one", () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-tree-")));
		const main = join(base, "main");
		const tree = join(base, "tree");
		const git = (...args: string[]) => spawnSync("git", args, { cwd: main, encoding: "utf8" }).stdout.trim();
		mkdirSync(join(main, "sub"), { recursive: true });
		git("init", "-q", "-b", "main");
		git("config", "user.name", "T");
		git("config", "user.email", "t@t");
		writeFileSync(join(main, "sub", "a.txt"), "14\n");
		git("add", "-A");
		git("commit", "-qm", "init");
		git("worktree", "add", "-q", "-b", "side/x", tree);
		const sh = (cwd: string, command: string) => spawnSync("/bin/sh", ["-c", confine(command, sandboxProfile(cwd), "/bin/sh")], { cwd, encoding: "utf8" });
		for (const command of [`cd ${main} && git checkout -q -b fix/x`, `git -C ${main} switch -q -c fix/y`, `git -C ${main} symbolic-ref HEAD refs/heads/side/x`, `cd ${main} && git rm -q --cached sub/a.txt`]) {
			const r = sh(tree, command);
			expect(r.status, command).not.toBe(0);
			expect(sandboxHint(r.stderr), `${command}: ${r.stderr}`).toContain("already on its own branch");
		}
		expect(git("branch", "--show-current")).toBe("main");
		expect(git("status", "--short")).toBe("");
		const own = sh(tree, "echo 30 > sub/a.txt && git add -A && git commit -qm change && git checkout -q -b side/z && git checkout -q side/x");
		expect(own.status, own.stderr).toBe(0);
		expect(git("show", "side/x:sub/a.txt")).toBe("30");
		// The main folder's own conversations, also in a folder of it, switch branches as before.
		expect(sh(join(main, "sub"), "git checkout -q -b mine").status).toBe(0);
		expect(git("branch", "--show-current")).toBe("mine");
	});

	// Re-audit 2026-11-25 (V3): a confined command could plant code that pi, Claude Code or git run later, unconfined.
	test("the project's agent setup can't be written, created, renamed away or replaced; the rest of the project can", () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "pio-control-")));
		spawnSync("git", ["init", "-q"], { cwd: project });
		mkdirSync(join(project, ".pi", "skills"), { recursive: true });
		mkdirSync(join(project, ".claude"));
		const sh = (command: string) => spawnSync("/bin/sh", ["-c", confine(command, sandboxProfile(project), "/bin/sh")], { cwd: project, encoding: "utf8" });
		for (const command of ["mkdir .pi/extensions", "echo x > .pi/settings.json", "echo x > .claude/settings.json", "echo x > .claude/settings.local.json", "echo x > .mcp.json", "echo x > .git/hooks/post-checkout", "mv .pi .pi-old", "rm -rf .claude", "ln -s /tmp .pi/extensions", "mkdir -p .codex && echo x > .codex/config.toml", "mkdir -p .agents && echo x > .agents/hooks.json", "ln -s /tmp .agents"]) {
			const r = sh(command);
			expect(r.status, command).not.toBe(0);
			expect(r.stderr, command).toContain("Operation not permitted");
		}
		expect(existsSync(join(project, ".pi", "extensions"))).toBe(false);
		expect(existsSync(join(project, ".pi", "skills"))).toBe(true);
		expect(sh("echo ok > .pi/skills/note.md && mkdir -p src && echo x > src/a.ts && git add -A && git -c user.email=a@b -c user.name=a commit -qm x && echo done").stdout.trim()).toBe("done");
	});
});

test("a confined command's failure says what stopped it: signed out of GitHub, a write outside, a nested sandbox", () => {
	expect(sandboxHint("To get started with GitHub CLI, please run:  gh auth login")).toMatch(/signed out.*outside_project: true/s);
	expect(sandboxHint("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toMatch(/signed out/);
	expect(sandboxHint("touch: /etc/x: Operation not permitted")).toMatch(/stopped a write outside the project/);
	expect(sandboxHint("sandbox_apply: Operation not permitted")).toMatch(/its own macOS sandbox/);
	expect(sandboxHint("Error: tests failed")).toBeUndefined();
});

describe.skipIf(process.platform !== "darwin")("a filtered network (docs/spec/39)", () => {
	const servers: Server[] = [];
	// Readiness review 2026-12-28: a copy of git's Keychain helper under another name read what it had saved.
	test("a filtered project's commands can't reach the Keychain under any name; Node is told not to ask it", () => {
		const helper = join(spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim(), "git-credential-osxkeychain");
		const project = realpathSync(mkdtempSync(join(tmpdir(), "pio-kc-")));
		const ask = (filtered: boolean) => {
			const command = `cp '${helper}' ./h && printf 'protocol=https\\nhost=piopio-test.invalid\\n\\n' | ./h get; echo exit=$?`;
			return spawnSync("/bin/sh", ["-c", confine(command, sandboxProfile(project, { filtered }), "/bin/sh")], { cwd: project, encoding: "utf8" });
		};
		if (existsSync(helper)) {
			// Nothing saved for this address: the Keychain answers "none" where it's reachable, and refuses here.
			expect(ask(false).stdout.trim()).toBe("exit=0");
			const refused = ask(true);
			expect(refused.stdout.trim()).not.toBe("exit=0");
			expect(refused.stderr).toContain("-50");
		}
		expect(seatbeltProfile(sandboxRoots(project), undefined, undefined, true)).toContain('(deny mach-lookup (global-name "com.apple.SecurityServer")');
		expect(seatbeltProfile(sandboxRoots(project))).not.toContain("SecurityServer\") (global-name \"com.apple.securityd.xpc\"))");
		const env = spawnSync("/bin/sh", ["-c", confine("echo $NODE_USE_SYSTEM_CA", sandboxProfile(project, { filtered: true }), "/bin/sh")], { cwd: project, encoding: "utf8", env: { ...process.env, NODE_USE_SYSTEM_CA: "1" } });
		expect(env.stdout.trim()).toBe("0");
		// The agent's note: only where the Keychain is out of reach.
		expect(sandboxHint("Apple Development: no identity found", true)).toMatch(/can't use the Keychain/);
		expect(sandboxHint("Apple Development: no identity found")).toBeUndefined();
	});

	test("Java gets the proxy after the user's own options", () => {
		const env = proxyEnv(4321, "-Xmx2g");
		expect(env.JAVA_TOOL_OPTIONS).toBe("-Xmx2g -Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=4321 -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=4321 -Dhttp.nonProxyHosts=localhost|127.0.0.1");
		expect(proxyEnv(4321, undefined).JAVA_TOOL_OPTIONS.startsWith("-Dhttp.proxyHost")).toBe(true);
	});

	test("nothing outside this Mac answers, a server on it does, and tools are pointed at the proxy", async () => {
		const server = createServer((_req, res) => res.end("local"));
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
		const port = (server.address() as { port: number }).port;
		try {
			const project = realpathSync(mkdtempSync(join(tmpdir(), "pio-net-")));
			const profile = seatbeltProfile(sandboxRoots(project), undefined, undefined, true);
			const sh = (command: string) =>
				new Promise<string>((resolve) => {
					const child = spawn("/bin/sh", ["-c", confine(command, profile, "/bin/sh", undefined, proxyEnv(4321))], { cwd: project });
					let out = "";
					child.stdout.on("data", (d) => (out += d));
					child.stderr.on("data", (d) => (out += d));
					child.on("close", () => resolve(out.trim()));
				});
			expect(await sh(`curl -s --noproxy '*' http://127.0.0.1:${port}/`)).toBe("local");
			expect(await sh("curl -sS --noproxy '*' --max-time 5 -o /dev/null http://1.1.1.1/; echo exit=$?")).toMatch(/exit=7/);
			expect(await sh("echo $HTTPS_PROXY $NO_PROXY $NODE_USE_ENV_PROXY")).toBe("http://127.0.0.1:4321 localhost,127.0.0.1,::1 1");
			// Java reads no proxy variable: Gradle and Maven get it as system properties (68 §4.14).
			expect(await sh("echo $JAVA_TOOL_OPTIONS")).toContain("-Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=4321");
			// No name lookups (re-audit V5: DNS carried data past the filter), but "localhost" still resolves.
			const lookup = (name: string) => sh(`${process.execPath} -e 'require("dns").lookup("${name}", (e, a) => console.log(e ? e.code : "ok"))'`);
			expect(await lookup("example.com")).toBe("ENOTFOUND");
			expect(await lookup("localhost")).toBe("ok");
			expect(await sh(`curl -s --noproxy '*' http://localhost:${port}/`)).toBe("local");
			// Not filtered: the profile has no network rule.
			expect(seatbeltProfile(sandboxRoots(project))).not.toContain("network-outbound (remote ip");
		} finally {
			server.close();
		}
	});

	// Security audit 2026-12-11, M-14: a local proxy or a code-running server on this Mac would take a filtered command
	// past the filter, and ssh-agent would sign in with the user's keys.
	test("of this Mac, the ports of local proxies and debuggers and the ssh-agent are refused", async () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "pio-relay-")));
		const relayPort = await new Promise<number | undefined>((resolve) => {
			const tries = [...LOCAL_REFUSED_PORTS];
			const next = () => {
				const port = tries.shift();
				if (port === undefined) return resolve(undefined);
				const s = createServer((_req, res) => res.end("relay"));
				s.once("error", next);
				s.listen(port, "127.0.0.1", () => {
					servers.push(s);
					resolve(port);
				});
			};
			next();
		});
		const dev = createServer((_req, res) => res.end("dev"));
		await new Promise<void>((r) => dev.listen(0, "127.0.0.1", () => r()));
		servers.push(dev);
		const agentSock = join(base, "agent.sock");
		const agent = netServer((c) => c.end("agent")).listen(agentSock);
		await new Promise((r) => agent.once("listening", r));
		const saved = process.env.SSH_AUTH_SOCK;
		process.env.SSH_AUTH_SOCK = agentSock;
		try {
			// Not spawnSync: the servers answer from this process.
			const run = (command: string, filtered: boolean) =>
				new Promise<string>((resolve) => {
					const child = spawn("/bin/sh", ["-c", confine(command, seatbeltProfile(sandboxRoots(base), undefined, undefined, filtered), "/bin/sh")], { cwd: base });
					let out = "";
					child.stdout.on("data", (d) => (out += d));
					child.on("close", () => resolve(out.trim()));
				});
			const curl = (port: number) => `curl -s --noproxy '*' --max-time 5 http://127.0.0.1:${port}/ || echo refused`;
			const sock = `${process.execPath} -e 'require("net").connect(process.env.SSH_AUTH_SOCK).on("data", (d) => console.log(String(d))).on("error", (e) => console.log(e.code))'`;
			expect(relayPort).toBeDefined();
			expect(await run(curl((dev.address() as { port: number }).port), true)).toBe("dev");
			if (relayPort) expect(await run(curl(relayPort), true)).toBe("refused");
			expect(await run(sock, true)).toBe("EPERM");
			// An open network keeps both: git over SSH and the user's local tools work in a trusted project.
			if (relayPort) expect(await run(curl(relayPort), false)).toBe("relay");
			expect(await run(sock, false)).toBe("agent");
		} finally {
			if (saved === undefined) delete process.env.SSH_AUTH_SOCK;
			else process.env.SSH_AUTH_SOCK = saved;
			agent.close();
			for (const s of servers.splice(0)) s.close();
		}
	});

	test("the note after a refused site names it and says not to look for another way", () => {
		expect(networkHint(["evil.example", "x.example:22"])).toMatch(/kept this command from reaching evil\.example, x\.example:22\..*Don't look for another way/s);
	});

	test("with the network off, the note says the user turned it off and to work offline", () => {
		const note = networkHint(["registry.npmjs.org"], true);
		expect(note).toMatch(/couldn't reach registry\.npmjs\.org: the user turned this project's network off.*work offline/s);
		expect(note).not.toContain("isn't trusted");
	});
});

test("home caches are writable, the program folders beside them aren't", () => {
	// A home folder outside the temporary folders, which are writable roots themselves (it needn't exist).
	const home = "/Users/piopio-test-home";
	const roots = sandboxRoots("/Users/piopio-test-home/project", { home, tmp: "/private/tmp" });
	const writable = (rel: string) => roots.some((r) => under(join(home, rel), r));
	for (const ok of ["Library/pnpm/store/v10/x", ".bun/install/cache/x", ".cache/uv/x", ".swiftpm/cache/x", "Library/Caches/pip/x"]) expect(writable(ok), ok).toBe(true);
	// npm's and Corepack's caches hold programs: confined commands get their own, under a root (sandboxCacheEnv).
	for (const no of [".npm/_npx/x", ".npm/_cacache/x", ".cache/node/corepack/v1/pnpm/x"]) expect(writable(no), no).toBe(false);
	for (const own of Object.values(sandboxCacheEnv(home)).filter((v) => v.startsWith("/"))) expect(roots.some((r) => under(join(own, "x"), r)), own).toBe(true);
	// ~/Library/Caches folder by folder: apps keep what they run there too.
	for (const no of ["Library/Caches/x", "Library/Caches/app.piopio/compile-cache/x", "Library/Caches/com.microsoft.VSCode.ShipIt/x", "Library/Caches/com.apple.python/x", "Library/Caches/Homebrew/x", "Library/Caches/Piopio/browser/x"]) expect(writable(no), no).toBe(false);
	for (const no of ["Library/pnpm/tsc", "Library/pnpm/.tools/pnpm/10/bin/pnpm", ".bun/bin/x", ".deno/bin/x", ".yarn/bin/x", ".cache/claude/x", ".cache/pre-commit/x", ".swiftpm/configuration/mirrors.json", "Library/org.swift.swiftpm/configuration/x", ".npm/bin/x", ".local/share/pnpm/x", ".cargo/bin/x", "go/bin/x"]) expect(writable(no), no).toBe(false);
});

// pnpm can't make its check folder in ~/Library/pnpm (read only here), so it's told where its store is (docs/spec/52 PJ5).
test("confined commands are told pnpm's store when there is one, and it's writable", () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-pnpm-home-")));
	expect(sandboxCacheEnv(home).pnpm_config_store_dir).toBeUndefined();
	mkdirSync(join(home, "Library", "pnpm", "store"), { recursive: true });
	const store = sandboxCacheEnv(home).pnpm_config_store_dir!;
	expect(store).toBe(join(home, "Library", "pnpm", "store"));
	expect(sandboxRoots(join(home, "project"), { home, tmp: "/private/tmp" }).some((r) => under(join(store, "v11", "x"), r))).toBe(true);
});

// edit and write under the sandbox's confinement (roadmap PAR12).
test("edit and write go through the profile where commands may write, and not where an approval decides", () => {
	const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-files-")));
	expect(confinesWrite("src/a.ts", project)).toBe(true);
	expect(confinesWrite(join(project, "README.md"), project)).toBe(true);
	// Outside every root: the approval asked first, and the user's yes writes it as before.
	expect(confinesWrite("/etc/hosts", project)).toBe(false);
	expect(confinesWrite("file:///etc/hosts", project)).toBe(false);
	expect(confinesWrite(`file://${project}/a.ts`, project)).toBe(true);
	// The project's agent setup: asked about, never written by a command.
	expect(confinesWrite(".pi/settings.json", project)).toBe(false);
	expect(confinesWrite(".claude/settings.json", project)).toBe(false);
});

describe.skipIf(process.platform !== "darwin")("edit and write in the sandbox (PAR12)", () => {
	test("a write lands where the kernel allows: through a symlink that leads out, it's refused, not followed", async () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-files-")));
		const outside = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-elsewhere-")));
		symlinkSync(outside, join(project, "out"));
		// Only the project as a root here, so the other temporary folder is outside it.
		const ops = confinedFileOps(seatbeltProfile([project], []));
		await ops.writeFile(join(project, "a.txt"), "line one\nline two\n");
		expect(readFileSync(join(project, "a.txt"), "utf8")).toBe("line one\nline two\n");
		await ops.mkdir(join(project, "d", "e"));
		expect(existsSync(join(project, "d", "e"))).toBe(true);
		await expect(ops.writeFile(join(project, "out", "b.txt"), "x")).rejects.toThrow(/Piopio's sandbox stopped writing/);
		expect(existsSync(join(outside, "b.txt"))).toBe(false);
	});

	test("a refused write of a big file is an error of that write alone: what the shell never read doesn't end the engine", async () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-files-")));
		const outside = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-elsewhere-")));
		symlinkSync(outside, join(project, "out"));
		const ops = confinedFileOps(seatbeltProfile([project], []));
		// More than a pipe holds: the shell stops at the refusal with most of it unread. An uncaught EPIPE fails the run.
		const big = "x".repeat(4_000_000);
		await expect(ops.writeFile(join(project, "out", "big.txt"), big)).rejects.toThrow(/Piopio's sandbox stopped writing/);
		expect(existsSync(join(outside, "big.txt"))).toBe(false);
		await ops.writeFile(join(project, "big.txt"), big);
		expect(readFileSync(join(project, "big.txt"), "utf8").length).toBe(big.length);
	});

	test("the write and edit tools write inside the project through the sandbox, with pi's own results", async () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-files-")));
		const tools = new Map<string, ToolDefinition>();
		const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
		sandboxExtension({ enabled: () => true })({
			on(name: string, handler: (event: unknown, ctx: unknown) => unknown) { handlers.set(name, handler); },
			registerTool(definition: ToolDefinition) { tools.set(definition.name, definition); },
		} as never);
		handlers.get("session_start")!({}, { cwd: project });
		const write = await tools.get("write")!.execute("w1", { path: "notes/todo.md", content: "- one\n" }, undefined, undefined, undefined as never);
		expect((write as { isError?: boolean }).isError).toBeFalsy();
		expect(readFileSync(join(project, "notes", "todo.md"), "utf8")).toBe("- one\n");
		const edit = await tools.get("edit")!.execute("e1", { path: "notes/todo.md", edits: [{ oldText: "- one", newText: "- one\n- two" }] }, undefined, undefined, undefined as never);
		expect((edit as { isError?: boolean }).isError).toBeFalsy();
		expect(readFileSync(join(project, "notes", "todo.md"), "utf8")).toBe("- one\n- two\n");
	});

	test("a write approved outside the project lands on the approved file, and never through a symlink put in its place", async () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-pinned-")));
		const outside = realpathSync(mkdtempSync(join(homedir(), ".piopio-pinned-test-")));
		try {
			const target = join(outside, "rc");
			writeFileSync(target, "old\n");
			const tools = new Map<string, ToolDefinition>();
			const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
			sandboxExtension({ enabled: () => true })({
				on(name: string, handler: (event: unknown, ctx: unknown) => unknown) { handlers.set(name, handler); },
				registerTool(definition: ToolDefinition) { tools.set(definition.name, definition); },
			} as never);
			handlers.get("session_start")!({}, { cwd: project });
			handlers.get("tool_call")!({ toolName: "write", toolCallId: "w1", input: { path: target, content: "approved\n" } }, {});
			const result = await tools.get("write")!.execute("w1", { path: target, content: "approved\n" }, undefined, undefined, undefined as never);
			expect((result as { isError?: boolean }).isError).toBeFalsy();
			expect(readFileSync(target, "utf8")).toBe("approved\n");
			// The last name swapped for a symlink between the check and the open: O_NOFOLLOW refuses it.
			const other = join(outside, "other");
			writeFileSync(other, "theirs\n");
			rmSync(target);
			symlinkSync(other, target);
			await expect(pinnedFileOps(target).writeFile(target, "x")).rejects.toThrow(/ELOOP|symbolic link/);
			expect(readFileSync(other, "utf8")).toBe("theirs\n");
		} finally {
			rmSync(outside, { recursive: true, force: true });
		}
	});

	// Security audit 2026-12-11 (H-6): approved as a write in the project, then the file became a symlink out of it.
	test("a write approved inside the project stays confined when the file becomes a symlink before it runs", async () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-sandbox-swap-")));
		const outside = join(realpathSync(mkdtempSync(join(homedir(), ".piopio-swap-test-"))), "rc");
		writeFileSync(outside, "mine\n");
		writeFileSync(join(project, "notes.md"), "old\n");
		const tools = new Map<string, ToolDefinition>();
		const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
		sandboxExtension({ enabled: () => true })({
			on(name: string, handler: (event: unknown, ctx: unknown) => unknown) { handlers.set(name, handler); },
			registerTool(definition: ToolDefinition) { tools.set(definition.name, definition); },
		} as never);
		handlers.get("session_start")!({}, { cwd: project });
		try {
			handlers.get("tool_call")!({ toolName: "write", toolCallId: "w1", input: { path: "notes.md", content: "planted\n" } }, {});
			rmSync(join(project, "notes.md"));
			symlinkSync(outside, join(project, "notes.md"));
			await expect(tools.get("write")!.execute("w1", { path: "notes.md", content: "planted\n" }, undefined, undefined, undefined as never)).rejects.toThrow(/Piopio's sandbox stopped writing/);
			expect(readFileSync(outside, "utf8")).toBe("mine\n");
			// Approved as a write outside (asked about), then pointed elsewhere: nothing is written either.
			const other = join(outside, "..", "other");
			writeFileSync(other, "theirs\n");
			handlers.get("tool_call")!({ toolName: "write", toolCallId: "w2", input: { path: outside, content: "approved\n" } }, {});
			rmSync(outside);
			symlinkSync(other, outside);
			const approved = await tools.get("write")!.execute("w2", { path: outside, content: "approved\n" }, undefined, undefined, undefined as never);
			expect((approved as { isError?: boolean }).isError).toBe(true);
			expect(readFileSync(other, "utf8")).toBe("theirs\n");
		} finally {
			rmSync(join(outside, ".."), { recursive: true, force: true });
		}
	});
});


// docs/spec/56 SF21: a factory's trial publishes nothing. Each of these gets through in the ordinary sandbox.
describe.skipIf(process.platform !== "darwin")("a signed-out command", () => {
	const made = () => {
		const home = realpathSync(mkdtempSync(join(tmpdir(), "pio-out-")));
		const project = join(home, "shop");
		const origin = join(home, "origin.git");
		const git = (...args: string[]) => spawnSync("git", args, { cwd: project, encoding: "utf8" });
		spawnSync("git", ["init", "-q", "--bare", origin]);
		mkdirSync(project);
		git("init", "-q", "-b", "main");
		git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "first");
		git("remote", "add", "origin", origin);
		const run = (command: string, out: boolean, env: Record<string, string> = {}) =>
			spawnSync("/bin/sh", ["-c", confine(out ? signedOut(command) : command, sandboxProfile(project, { home, signedOut: out }), "/bin/sh")], { cwd: project, encoding: "utf8", env: { ...process.env, ...env } });
		return { home, project, origin, git, run };
	};
	const heads = (origin: string) => spawnSync("git", ["-C", origin, "for-each-ref"], { encoding: "utf8" }).stdout;

	test("can't push to origin, even where the repository sets a push address of its own; nothing is written to its configuration", () => {
		const { origin, git, run } = made();
		const before = git("config", "--local", "--list").stdout;
		const r = run("git push origin main", true);
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("no_push");
		expect(heads(origin)).toBe("");
		expect(git("config", "--local", "--list").stdout).toBe(before);
		git("config", "remote.origin.pushurl", origin);
		expect(run("git push origin main", true).status).not.toBe(0);
		expect(heads(origin)).toBe("");
		// Fetching still works, and so does an ordinary command's push.
		expect(run("git ls-remote origin", true).status).toBe(0);
		expect(run("git push -q origin main", false).status).toBe(0);
		expect(heads(origin)).toContain("refs/heads/main");
	});

	test("can't read a registry's token, and has no token, key or agent in its environment; the rest of it stays", () => {
		const { home, run } = made();
		writeFileSync(join(home, ".npmrc"), "//registry.npmjs.org/:_authToken=abc\n");
		const env = { GITHUB_TOKEN: "abc", NPM_TOKEN: "abc", AWS_SECRET_ACCESS_KEY: "abc", SOME_API_KEY: "abc", SSH_AUTH_SOCK: "/tmp/none", KEPT: "yes" };
		const show = `cat ${home}/.npmrc; env | grep -c abc; echo "sock=$SSH_AUTH_SOCK kept=$KEPT"`;
		expect(run(show, false, env).stdout).toContain("_authToken=abc");
		const r = run(show, true, env);
		expect(r.stdout.trim().split("\n")).toEqual(["0", "sock= kept=yes"]);
		expect(r.stderr).toContain("Operation not permitted");
	});

	test("commits without signing, and asks nobody for a password", () => {
		const { git, run } = made();
		git("config", "commit.gpgsign", "true");
		git("config", "gpg.program", "/usr/bin/false");
		expect(run("git -c user.name=t -c user.email=t@t commit -q --allow-empty -m second", true).status).toBe(0);
		expect(run("git config credential.helper; echo helper=$?", true).stdout).toMatch(/helper=[01]/);
		expect(sandboxProfile("/tmp", { signedOut: true })).toContain('(deny mach-lookup (global-name "com.apple.SecurityServer")');
	});
});

test("a signed-out session runs nothing outside its sandbox, whoever says yes", async () => {
	let tool: ToolDefinition | undefined;
	sandboxExtension({ enabled: () => true, signedOut: true })({ on() {}, registerTool(d: ToolDefinition) { if (d.name === "bash") tool = d; } } as never);
	const r = (await tool!.execute("x", { command: "echo ran", outside_project: true }, undefined, undefined, undefined as never)) as { isError?: boolean; content: { text: string }[] };
	expect(r.isError).toBe(true);
	expect(r.content[0]!.text).toContain("trial");
});

// A conversation started for someone else (docs/spec/65 PA16): its commands neither read nor write files that hold secrets.
(process.platform === "darwin" ? test : test.skip)("secrets: a command can't read or write .env or a key; examples and other files are as before", () => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-secrets-")));
	writeFileSync(join(dir, ".env"), "KEY=1");
	writeFileSync(join(dir, ".env.example"), "KEY=");
	writeFileSync(join(dir, "a.ts"), "ok");
	mkdirSync(join(dir, "conf"));
	writeFileSync(join(dir, "conf", "server.key"), "s");
	writeFileSync(join(dir, "conf", "secrets.sample.json"), "{}");
	const profile = sandboxProfile(dir, { secrets: true });
	const sh = (command: string) => spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", command], { cwd: dir, encoding: "utf8" });
	for (const refused of ["cat .env", "cat conf/server.key", "echo x > .env", "cp a.ts conf/new.pem"]) expect(sh(refused).status, refused).not.toBe(0);
	for (const fine of ["cat .env.example", "cat a.ts", "cat conf/secrets.sample.json", "echo y > b.ts && cat b.ts"]) expect(sh(fine).status, fine).toBe(0);
	// Without it, as before.
	expect(spawnSync("/usr/bin/sandbox-exec", ["-p", sandboxProfile(dir), "/bin/cat", ".env"], { cwd: dir, encoding: "utf8" }).stdout).toBe("KEY=1");
});
