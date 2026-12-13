/**
 * K7, Build in your Cloudflare account (docs/spec/30 §18): a Build session moves from the Mac to the Worker's build
 * machine (BoxDO: a Piopio Server in a container), which installs the Mac's server bundle and git, clones the project
 * and takes the session in its own worktree; the Mac reads its git status there, and brings it back with the work done
 * there. Real: the Worker (Miniflare), the container (Miniflare on this Mac's Docker, Cloudflare's managed image), the
 * server bundle, the Mac's engine; "GitHub" is git's own daemon in a container beside it. Skipped without Docker.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { enginePaths } from "../../engine/src/paths.js";
import { Engine } from "../../engine/src/server.js";
import { TestClient } from "../../engine/test/client.js";

const TOKEN = "k7-test-owner-token-long-enough";
const EGRESS = "cloudflare/proxy-everything:3cb1195@sha256:0ef6716c52430096900b150d84a3302057d6cd2319dae7987128c85d0733e3c8";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };
const socket = [process.env.DOCKER_HOST?.replace(/^unix:\/\//, ""), join(homedir(), ".orbstack/run/docker.sock"), "/var/run/docker.sock"].find((p): p is string => Boolean(p) && existsSync(p!));
let mf: Miniflare | undefined;
let engine: Engine;
let client: TestClient;
let daemon: string | undefined;
let root: string;
let gitConfig: string;

const freePort = () => new Promise<number>((resolve) => {
	const s = createServer().listen(0, "127.0.0.1", () => {
		const port = (s.address() as { port: number }).port;
		s.close(() => resolve(port));
	});
});
/** Build-machine containers a run left (workerd names them by their object's id, so the next run would reuse one). */
const removeBoxes = () => {
	const ids = execFileSync("docker", ["ps", "-aq", "--filter", "name=workerd-piopio-cloud-BoxDO"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
	if (ids.length) execFileSync("docker", ["rm", "-f", ...ids], { stdio: "ignore" });
};
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: gitConfig } }).trim();

beforeAll(async () => {
	if (!socket) return;
	execFileSync("docker", ["pull", "-q", EGRESS], { stdio: "ignore" });
	removeBoxes();
	// The server bundle the Mac sends (a release has it beside the engine).
	const bundle = realpathSync(mkdtempSync(join(tmpdir(), "piopio-k7-bundle-")));
	execFileSync(process.execPath, [fileURLToPath(new URL("../../engine/scripts/bundle.mjs", import.meta.url)), bundle], { stdio: "ignore", env: { ...process.env, PIOPIO_BUNDLE_NO_WORKER: "1" } });
	process.env.PIOPIO_SERVER_BUNDLE = bundle;
	// "GitHub": bare repositories served by git's own daemon, pushes allowed.
	root = realpathSync(mkdtempSync(join(tmpdir(), "piopio-k7-gh-")));
	const port = await freePort();
	gitConfig = join(root, "gitconfig");
	writeFileSync(gitConfig, `[url "git://127.0.0.1:${port}/"]\n\tinsteadOf = https://github.com/\n[user]\n\tname = Test\n\temail = test@example.test\n[init]\n\tdefaultBranch = main\n`);
	process.env.GIT_CONFIG_GLOBAL = gitConfig;
	mkdirSync(join(root, "acme"), { recursive: true });
	sh(root, "init", "-q", "--bare", "acme/widgets.git");
	// In a container on Docker's bridge, where the build machine's container reaches it; the Mac by a published port.
	daemon = execFileSync("docker", ["run", "-d", "--rm", "-p", `127.0.0.1:${port}:9418`, "-v", `${root}:/git`, "alpine:3", "sh", "-c", "apk add --no-cache -q git-daemon && exec git -c safe.directory='*' daemon --verbose --informative-errors --reuseaddr --base-path=/git --export-all --enable=receive-pack --listen=0.0.0.0 /git"], { encoding: "utf8" }).trim();
	const bridgeIp = execFileSync("docker", ["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", daemon], { encoding: "utf8" }).trim();
	// OrbStack's published port takes connections before the daemon does: wait for its own word.
	for (let i = 0; i < 120 && !execFileSync("docker", ["logs", daemon], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).includes("Ready to rumble"); i++) await new Promise((r) => setTimeout(r, 500));
	const seed = join(root, "seed");
	sh(root, "clone", "-q", "https://github.com/acme/widgets.git", seed);
	writeFileSync(join(seed, "README.md"), "Widgets\n");
	sh(seed, "add", "-A");
	sh(seed, "commit", "-q", "-m", "First");
	sh(seed, "push", "-q", "origin", "main");

	const opts = convertV4MiniflareOptions({
		name: config.name,
		modules: true,
		scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
		compatibilityDate: config.compatibility_date,
		compatibilityFlags: config.compatibility_flags,
		durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true }, CHAT: { className: "ChatDO", useSQLite: true }, BOX: { className: "BoxDO", useSQLite: true, container: { images: [] } } },
		bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_TEST_BOX_FAUX: "1", PIOPIO_TEST_GITHUB_TOKEN: "github-test-not-a-real-token", PIOPIO_TEST_GIT_GITHUB: `git://${bridgeIp}:9418/` },
	});
	mf = new Miniflare({ ...opts, containerEngine: `unix://${socket}` } as never);
	const base = (await mf.ready).href.replace(/\/$/, "");
	const home = mkdtempSync(join(tmpdir(), "piopio-k7-"));
	const paths = enginePaths(home);
	engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, github: { token: "github-test-not-a-real-token", gh: false }, log: () => {} });
	await engine.listen();
	client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	await client.call("cloud.connect", { url: base, token: TOKEN });
}, 240_000);

afterAll(async () => {
	client?.close();
	await engine?.stop();
	await mf?.dispose();
	if (daemon) execFileSync("docker", ["rm", "-f", daemon], { stdio: "ignore" });
	if (socket) removeBoxes();
});

test.skipIf(!socket)("a Build session continues on the Worker's build machine, and comes back with the work done there", async () => {
	const project = join(root, "widgets");
	sh(root, "clone", "-q", "https://github.com/acme/widgets.git", project);
	await client.call("projects.add", { path: project });
	const { ref } = await client.call<{ ref: { kind: "build"; id: string } }>("sessions.create", { kind: "build", cwd: project, model: { provider: "faux", id: "faux-1" }, workOn: { kind: "worktree", branch: "feature/box" } });
	const entry = () => (engine.sessions as unknown as { entries: Map<string, { cwd?: string; worktree?: { branch: string } }> }).entries.get(ref.id)!;
	writeFileSync(join(entry().cwd!, "notes.md"), "Started on the Mac\n");

	// Up: the box installs Piopio and git in its container, clones the project, takes the session.
	const moved = await client.call<{ location?: string }>("sessions.moveToCloud", { ref });
	expect(moved.location).toBe("cloud");
	expect(sh(join(root, "acme/widgets.git"), "show", "feature/box:notes.md")).toBe("Started on the Mac");
	const boxCwd = entry().cwd!;
	expect(boxCwd.startsWith("/data/")).toBe(true);

	// Work there (written in the container), seen from the Mac: its git status comes from the box.
	const container = execFileSync("docker", ["ps", "--filter", "name=workerd-piopio-cloud-BoxDO", "--format", "{{.Names}}"], { encoding: "utf8" }).trim().split("\n").find((n) => !n.endsWith("-proxy"))!;
	execFileSync("docker", ["exec", container, "sh", "-c", `printf 'Done in the cloud\\n' > '${boxCwd}/cloud.md'`]);
	const status = await client.call<{ branch?: string; files: { path: string }[] }>("git.status", { cwd: boxCwd });
	expect(status.branch).toBe("feature/box");
	expect(status.files.map((f) => f.path)).toContain("cloud.md");

	// Back: the box pushes, the Mac fetches into a worktree.
	const back = await client.call<{ location?: string }>("sessions.moveToMac", { ref });
	expect(back.location).toBeUndefined();
	expect(readFileSync(join(entry().cwd!, "notes.md"), "utf8")).toBe("Started on the Mac\n");
	expect(readFileSync(join(entry().cwd!, "cloud.md"), "utf8")).toBe("Done in the cloud\n");
	expect(entry().worktree?.branch).toBe("feature/box");
}, 600_000);
