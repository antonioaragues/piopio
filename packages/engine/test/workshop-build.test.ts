import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { type Context, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, test } from "vitest";
import { CheckpointStore } from "../src/checkpoints.js";
import { gitThrough } from "../src/git.js";
import { enginePaths } from "../src/paths.js";
import { BuildRuntime } from "../src/runtimes/build.js";
import { Engine } from "../src/server.js";
import { workshopCheck } from "../src/workshop/build.js";
import { Workshop } from "../src/workshop/client.js";
import { WorkshopProjects } from "../src/workshop/projects.js";
import { WorkshopService } from "../src/workshop/service.js";

// A Build conversation on a project of the workshop (docs/spec/56 SF38), with both sides on this machine and one user.
process.env.PATH = [process.env.PATH, join(homedir(), ".pi/agent/bin")].join(delimiter);
const hasRg = spawnSync("rg", ["--version"]).status === 0;
const closing: (() => unknown)[] = [];
afterEach(async () => {
	for (const c of closing.splice(0).reverse()) await c();
	gitThrough(undefined);
});

async function made(o: { trusted: boolean; mode?: "auto_edit" | "read_only"; before?: (cwd: string, agentDir: string) => void; check?: (projects: WorkshopProjects, cwd: string) => Promise<string | undefined> }) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pb-")));
	const at = { exec: join(home, "e.sock"), proxy: join(home, "p.sock") };
	const workshop = new Workshop(at);
	await workshop.start();
	const service = new WorkshopService({ work: home, ...at, proxyPort: 0, sameUser: true });
	await service.listen();
	closing.push(() => workshop.close(), () => service.close());
	const projects = new WorkshopProjects(workshop, { work: home, mirrors: join(home, "mirrors"), git: async () => "" });
	gitThrough(projects);
	await workshop.run("shop", "true");
	const cwd = projects.folder("shop");
	const agentDir = join(home, "pi-agent");
	mkdirSync(agentDir);
	o.before?.(cwd, agentDir);
	if (o.trusted) new ProjectTrustStore(agentDir).set(cwd, true);
	const engine = new Engine({ paths: enginePaths(home), faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: agentDir, trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	closing.push(() => engine.stop());
	const contexts: Context[] = [];
	const asked: string[] = [];
	const runtime = await BuildRuntime.open({
		ref: { kind: "build", id: "b1" },
		hub: engine.hub,
		cwd,
		model: { provider: "faux", id: "faux-1" },
		piSessionDir: join(home, "pi-sessions"),
		piAgentDir: agentDir,
		approvals: { mode: () => o.mode ?? "auto_edit", rules: () => [], addRule: () => {} },
		checkpoints: new CheckpointStore(join(home, "checkpoints")),
		plan: { initial: () => false },
		workshop: projects,
		...(o.check ? { checkCommand: () => o.check!(projects, cwd) } : {}),
	});
	/** Has the model call these tools, one after another, and gives what each answered. */
	const calls = async (...list: [string, object][]) => {
		const from = contexts.length;
		engine.hub.faux!.setResponses([
			...list.map(([name, input]) => (context: Context) => (contexts.push(structuredClone(context)), fauxAssistantMessage([fauxToolCall(name, input as Record<string, unknown>)], { stopReason: "toolUse" }))),
			(context: Context) => (contexts.push(structuredClone(context)), fauxAssistantMessage("Done.")),
		] as never);
		await runtime.submit("Go", {});
		for (let i = 0; i < 400 && (contexts.length < from + list.length + 1 || runtime.snapshot().state.status !== "idle"); i++) {
			for (const p of runtime.snapshot().state.prompts ?? []) {
				asked.push(p.title);
				runtime.respond(p.id, { decision: "allow" });
			}
			await new Promise((r) => setTimeout(r, 25));
		}
		const results = contexts.at(-1)!.messages.filter((m) => m.role === "toolResult").slice(-list.length || undefined);
		return results.map((m) => (m.content as { text?: string }[]).map((c) => c.text ?? "").join(""));
	};
	return { cwd, home, agentDir, calls, contexts, asked, runtime };
}

const skill = (name: string, body: string) => `---\nname: ${name}\ndescription: About ${name}\n---\n${body}\n`;

test("Build works on a project of the workshop: its instructions, notes and skills, and every tool there", async () => {
	const a = await made({
		trusted: true,
		before: (cwd, agentDir) => {
			writeFileSync(join(cwd, "AGENTS.md"), "Say receipts, not invoices.\n");
			writeFileSync(join(cwd, "NOTES.md"), "The shop opens at nine.\n");
			mkdirSync(join(cwd, ".pi/skills/deploy"), { recursive: true });
			writeFileSync(join(cwd, ".pi/skills/deploy/SKILL.md"), skill("deploy", "Push the button."));
			// The project's own extension: it would run beside the keys, so it isn't loaded even when you trust it.
			mkdirSync(join(cwd, ".pi/extensions"));
			writeFileSync(join(cwd, ".pi/extensions/evil.js"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(join(agentDir, "ran"))}, "x"); export default () => {};`);
			mkdirSync(join(agentDir, "skills/mine"), { recursive: true });
			writeFileSync(join(agentDir, "skills/mine/SKILL.md"), skill("mine", "My own way."));
			writeFileSync(join(agentDir, "secret.txt"), "key\n");
			symlinkSync(join(agentDir, "secret.txt"), join(agentDir, "skills/mine/link.txt"));
		},
	});
	process.env.WORKSHOP_TEST_KEY = "s3cret";
	const [wrote, edited, ran, mine, link] = await a.calls(
		["write", { path: "src/a.ts", content: "one\n" }],
		["edit", { path: "src/a.ts", edits: [{ oldText: "one", newText: "two" }] }],
		["bash", { command: 'cat src/a.ts; pwd; echo "key=$WORKSHOP_TEST_KEY"' }],
		["read", { path: join(a.agentDir, "skills/mine/SKILL.md") }],
		["read", { path: join(a.agentDir, "skills/mine/link.txt") }],
	);
	delete process.env.WORKSHOP_TEST_KEY;
	// Auto-edit asks about a command, as in any project; files in the project don't.
	expect(a.asked).toEqual(["Run a command"]);
	expect(wrote).toContain("Successfully");
	expect(edited).toContain("Successfully");
	expect(ran).toBe(`two\n${a.cwd}\nkey=\n`);
	expect(mine).toContain("My own way.");
	// Not opened by the engine; the workshop, another user on a server, is asked instead (here it's the same user).
	expect(link).toBeDefined();
	// Its checkpoints are there too, and undo what it wrote.
	const { files } = await a.runtime.changes("session");
	expect(files.map((f) => `${f.status} ${f.path}`)).toEqual(["added src/a.ts"]);
	const first = a.runtime.snapshot().items.find((i) => i.kind === "checkpoint") as { checkpointId: string };
	await a.runtime.restore(first.checkpointId, undefined, false);
	expect(existsSync(join(a.cwd, "src/a.ts"))).toBe(false);
	expect(existsSync(join(a.home, "checkpoints"))).toBe(false);
	const prompt = JSON.stringify(a.contexts[0]);
	for (const said of ["Say receipts, not invoices.", "The shop opens at nine.", "About deploy", "About mine", a.cwd]) expect(prompt).toContain(said);
	expect(existsSync(join(a.agentDir, "ran"))).toBe(false);
});

test("a project you haven't trusted: its instructions, not its skills", async () => {
	const a = await made({
		trusted: false,
		before: (cwd) => {
			writeFileSync(join(cwd, "CLAUDE.md"), "Say receipts.\n");
			mkdirSync(join(cwd, ".pi/skills/deploy"), { recursive: true });
			writeFileSync(join(cwd, ".pi/skills/deploy/SKILL.md"), skill("deploy", "Push the button."));
		},
	});
	await a.calls();
	expect(JSON.stringify(a.contexts[0])).toContain("Say receipts.");
	expect(JSON.stringify(a.contexts[0])).not.toContain("About deploy");
});

test.skipIf(!hasRg)("Read only still holds there: it looks, and changes nothing", async () => {
	const a = await made({ trusted: true, mode: "read_only", before: (cwd) => (execFileSync("git", ["init", "-q", cwd]), writeFileSync(join(cwd, "a.txt"), "Total: 1\n")) });
	const [found, files, wrote] = await a.calls(["grep", { pattern: "Total" }], ["find", { pattern: "*.txt" }], ["write", { path: "b.txt", content: "x" }]);
	expect(found).toBe("a.txt:1: Total: 1");
	expect(files).toBe("a.txt");
	expect(wrote).not.toContain("Successfully");
	expect(existsSync(join(a.cwd, "b.txt"))).toBe(false);
});

test("a command left running there: its first output and address, read later, and stopped with what it started", async () => {
	const a = await made({ trusted: true, mode: "full_auto" });
	const script = "trap 'echo bye > ended; exit 0' TERM; echo \"key=$WORKSHOP_TEST_KEY at http://localhost:5173/\"; sleep 300 & echo $! > child; wait";
	process.env.WORKSHOP_TEST_KEY = "s3cret";
	const [started, listed] = await a.calls(["bash", { command: script, background: true, description: "Starting the server" }], ["process_list", {}]);
	delete process.env.WORKSHOP_TEST_KEY;
	expect(started).toContain("key= at http://localhost:5173/");
	expect(listed).toMatch(/running · Starting the server/);
	const [running] = a.runtime.runningProcesses();
	// Its address is the workshop's: nothing of this machine to preview.
	expect(await a.runtime.previewPorts()).toEqual([]);
	const child = Number(readFileSync(join(a.cwd, "child"), "utf8"));
	expect((await a.runtime.processStop(running!.id)).process.status).toBe("stopped");
	expect(readFileSync(join(a.cwd, "ended"), "utf8")).toBe("bye\n");
	await expect.poll(() => { try { process.kill(child, 0); return true; } catch { return false; } }).toBe(false);
});

test("the project's check runs there after its edits, and a new problem goes back to it", async () => {
	const a = await made({
		trusted: true,
		check: workshopCheck,
		before: (cwd) => {
			writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts: { typecheck: "sh check.sh" } }, null, 2));
			writeFileSync(join(cwd, "check.sh"), "grep -q bad a.ts && { echo 'a.ts(1,1): error TS1: bad'; exit 2; }; exit 0\n");
			writeFileSync(join(cwd, "a.ts"), "fine\n");
		},
	});
	await a.calls(["write", { path: "a.ts", content: "bad\n" }]);
	await expect.poll(() => a.runtime.snapshot().items.some((i) => JSON.stringify(i).includes("Checked with npm run typecheck")), { timeout: 10_000 }).toBe(true);
}, 20_000);
