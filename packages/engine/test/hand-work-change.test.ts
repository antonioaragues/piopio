/**
 * Having another agent build it (docs/spec/60, HW-1): a worktree that starts from your uncommitted files, more rounds
 * with task_send, and Merge or Discard. Against the pretend Claude Code and ACP agents, on real repositories.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContainerRef, SessionSummary, Snapshot } from "@piopio/protocol";
import { afterEach, beforeAll, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

type Ctx = { engine: Engine; client: TestClient; folder: string };
const open: Ctx[] = [];
beforeAll(() => {
	process.env.PIOPIO_FAKE_CLAUDE_CODE = "1";
	process.env.PIOPIO_FAKE_ACP = "1";
});
afterEach(async () => {
	for (const c of open.splice(0)) {
		c.client.close();
		await c.engine.stop();
	}
});

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
async function start(o: { git?: boolean; setup?: string } = {}): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-hc-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-hc-project-")));
	writeFileSync(join(folder, "a.txt"), "a\n");
	if (o.git !== false) {
		sh(folder, "init", "-q", "-b", "main");
		sh(folder, "config", "user.email", "t@example.com");
		sh(folder, "config", "user.name", "T");
		sh(folder, "add", "-A");
		sh(folder, "commit", "-qm", "first");
		// Work in progress of yours.
		writeFileSync(join(folder, "a.txt"), "a\nmine\n");
		writeFileSync(join(folder, "draft.txt"), "draft\n");
	}
	const { project } = await client.call("projects.add", { path: folder });
	await client.call("projects.configure", { id: project.id, trust: true, network: "open", ...(o.setup ? { setup: o.setup } : {}) });
	const ctx = { engine, client, folder };
	open.push(ctx);
	return ctx;
}
async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 25_000): Promise<T> {
	for (const end = Date.now() + ms; ; ) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(-2500)}`);
		await new Promise((r) => setTimeout(r, 60));
	}
}

const CLAUDE = { provider: "claude-code", id: "opus" };
const CODEX = { provider: "codex-cli", id: "gpt-6.2-sol" };
const build = async (c: Ctx, model?: { provider: string; id: string }, approvalMode = "full_auto") => ((await c.client.call("sessions.create", { kind: "build", cwd: c.folder, approvalMode, ...(model ? { model } : {}) })) as { ref: ContainerRef }).ref;
const snap = (c: Ctx, ref: ContainerRef) => c.client.call("sessions.open", { ref }) as Promise<Snapshot>;
const say = (c: Ctx, ref: ContainerRef, text: string) => c.client.call("sessions.submit", { ref, input: { text } });
const call = (tool: string, args: Record<string, unknown>) => `call: ${tool} | ${JSON.stringify(args)}`;
const change = (agent: string, prompt: string) => call("task", { description: "Build the CSV export", prompt, agent, work: "change" });
const kid = async (c: Ctx, parent: ContainerRef) => ((await c.client.call("sessions.list", { kind: "build" })) as { sessions: SessionSummary[] }).sessions.find((s) => s.parent?.id === parent.id)!;
const reports = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "user" && i.text.startsWith("[Task]") ? [i.text] : []));
const settled = (c: Ctx, ref: ContainerRef, n = 1) => until(() => snap(c, ref), (s) => reports(s).length === n && s.state.status === "idle");
const output = (s: Snapshot, tool: string) => s.items.flatMap((i) => (i.kind === "tool" && i.tool === tool ? [`${i.status}: ${i.output ?? ""}`] : [])).at(-1);

test.each([
	["Claude Code", CLAUDE, "codex"],
	["Codex", CODEX, "claude"],
	["Piopio's agent", undefined, "antigravity"],
] as const)("from %s: built in a worktree from your uncommitted files, a second round, and merged on your word", async (_who, model, agent) => {
	const c = await start();
	const ref = await build(c, model);
	const before = [sh(c.folder, "status", "--porcelain"), sh(c.folder, "log", "--format=%H"), sh(c.folder, "branch", "--show-current")];
	await say(c, ref, change(agent, "write: export.txt | one"));
	const first = await settled(c, ref);
	const child = await kid(c, ref);
	expect(child).toMatchObject({ approvalMode: "full_auto", parent: { state: "done", files: 1 }, worktree: { branch: expect.stringMatching(/^task\/build-the-csv-export-[0-9a-f]{4}$/), base: "main" }, projectPath: c.folder });
	expect(child).not.toHaveProperty("taskWork");
	expect(readFileSync(join(child.cwd!, "a.txt"), "utf8")).toBe("a\nmine\n");
	expect(readFileSync(join(child.cwd!, "draft.txt"), "utf8")).toBe("draft\n");
	expect(reports(first)[0]).toContain(`It changed 1 file on its branch ${child.worktree!.branch}, not in this folder: export.txt.`);
	const diff = /git diff ([0-9a-f]+) ([0-9a-f]+)/.exec(reports(first)[0]!)!;
	expect(sh(c.folder, "diff", "--name-only", diff[1]!, diff[2]!)).toBe("export.txt\n");
	expect(existsSync(join(c.folder, "export.txt"))).toBe(false);
	expect([sh(c.folder, "status", "--porcelain"), sh(c.folder, "log", "--format=%H"), sh(c.folder, "branch", "--show-current")]).toEqual(before);

	await say(c, ref, call("task_send", { id: child.ref.id, message: "write: more.txt | two" }));
	expect(reports(await settled(c, ref, 2))[1]).toContain("2 files");
	expect((await kid(c, ref)).ref.id).toBe(child.ref.id);

	await say(c, ref, call("task_merge", { id: child.ref.id }));
	const merged = await until(() => snap(c, ref), (s) => !!output(s, "task_merge") && s.state.status === "idle");
	expect(output(merged, "task_merge")).toContain("done: Merged into this folder as one commit: 2 files (export.txt, more.txt).");
	expect(sh(c.folder, "log", "--format=%s")).toBe("Build the CSV export\nfirst\n");
	expect(sh(c.folder, "status", "--porcelain")).toBe(before[0]);
	expect(await kid(c, ref)).toMatchObject({ worktree: { finished: "merged" }, approvalMode: "read_only", cwd: c.folder });
	expect(existsSync(child.cwd!)).toBe(false);
	expect(sh(c.folder, "branch", "--format=%(refname:short)")).toBe("main\n");
	// It can't take another round without a worktree.
	await say(c, ref, call("task_send", { id: child.ref.id, message: "again" }));
	expect(output(await until(() => snap(c, ref), (s) => output(s, "task_send")!.includes("already merged") && s.state.status === "idle"), "task_send")).toContain("error");
}, 60_000);

test("your click: a conflict changes nothing, Discard removes it all, and the lead hears with your next message", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	await say(c, ref, change("codex", "write: a.txt | theirs"));
	await settled(c, ref);
	const child = await kid(c, ref);
	writeFileSync(join(c.folder, "a.txt"), "yours, since\n");
	await expect(c.client.call("sessions.finish", { ref: child.ref, action: "merge" })).rejects.toThrow(/conflicts.*a\.txt.*Nothing was changed/);
	expect(readFileSync(join(c.folder, "a.txt"), "utf8")).toBe("yours, since\n");
	expect(existsSync(child.cwd!)).toBe(true);
	await c.client.call("sessions.finish", { ref: child.ref, action: "discard" });
	expect(existsSync(child.cwd!)).toBe(false);
	expect(sh(c.folder, "branch", "--format=%(refname:short)")).toBe("main\n");
	expect(JSON.stringify((await snap(c, ref)).items)).toContain("Discarded Build the CSV export");
	expect((await snap(c, ref)).state.status).toBe("idle");
}, 40_000);

test("refused, with why: no git, Read only, Piopio's own agent; nothing is left behind", async () => {
	const c = await start();
	const refused = async (x: Ctx, ref: ContainerRef, text: string) => {
		await say(x, ref, text);
		const s = await until(() => snap(x, ref), (v) => !!output(v, "task") && v.state.status === "idle");
		expect(await kid(x, ref)).toBeUndefined();
		return output(s, "task");
	};
	expect(await refused(c, await build(c, CODEX, "read_only"), change("claude", "x"))).toContain("Read only");
	expect(await refused(c, await build(c), call("task", { description: "x", prompt: "x", work: "change" }))).toContain("Only another agent");
	expect(sh(c.folder, "worktree", "list").trim().split("\n")).toHaveLength(1);
	const plain = await start({ git: false });
	expect(await refused(plain, await build(plain, CLAUDE), change("codex", "x"))).toContain("isn't a git repository");
}, 40_000);

test("the project's Setup runs in its worktree before it starts; what Setup said reaches it; Stop during Setup stops it", async () => {
	const c = await start({ setup: "echo ready > .git-setup-ran; echo broken; exit 3" });
	const ref = await build(c, CLAUDE);
	await say(c, ref, change("codex", "hello"));
	await settled(c, ref);
	const child = await kid(c, ref);
	expect(readFileSync(join(child.cwd!, ".git-setup-ran"), "utf8")).toBe("ready\n");
	const brief = (await snap(c, child.ref)).items.find((i) => i.kind === "user") as { text: string };
	expect(brief.text).toContain("[Setup] Setup failed");
	expect(brief.text).toContain("Don't commit");

	const slow = await start({ setup: "sleep 30" });
	const lead = await build(slow, CLAUDE);
	await say(slow, lead, change("codex", "write: no.txt | no"));
	const waiting = await until(() => kid(slow, lead), (k) => k?.parent?.line === "Setting up its worktree");
	await expect(slow.client.call("sessions.finish", { ref: waiting.ref, action: "discard" })).rejects.toThrow(/still working/);
	await until(() => snap(slow, lead), (s) => s.state.status === "idle");
	await say(slow, lead, call("task_stop", { id: waiting.ref.id }));
	expect((await until(() => kid(slow, lead), (k) => k.parent?.state === "stopped")).parent?.files).toBe(0);
	expect(existsSync(join(waiting.cwd!, "no.txt"))).toBe(false);
}, 60_000);

test("in Ask, a coding agent's task_merge asks you first", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE);
	await say(c, ref, change("codex", "write: export.txt | one"));
	await settled(c, ref);
	const child = await kid(c, ref);
	await c.client.call("sessions.configure", { ref, approvalMode: "ask" });
	await say(c, ref, call("task_merge", { id: child.ref.id }));
	const s = await until(() => snap(c, ref), (v) => (v.state.prompts?.length ?? 0) > 0);
	expect(existsSync(join(c.folder, "export.txt"))).toBe(false);
	await c.client.call("sessions.respond", { ref, promptId: s.state.prompts![0]!.id, response: { decision: "deny" } });
	expect(output(await until(() => snap(c, ref), (v) => v.state.status === "idle" && !!output(v, "task_merge")), "task_merge")).toContain("didn't allow");
	expect(existsSync(join(c.folder, "export.txt"))).toBe(false);
}, 40_000);

test("a second message while it works: one report, at the end; its row says when it waits for you", async () => {
	const c = await start();
	const ref = await build(c, CLAUDE, "ask");
	await say(c, ref, change("codex", "write: one.txt | 1"));
	const waiting = await until(() => kid(c, ref), (k) => k?.parent?.alert === "needs your approval");
	await until(() => snap(c, ref), (s) => s.state.status === "idle");
	await say(c, ref, call("task_send", { id: waiting.ref.id, message: "write: two.txt | 2" }));
	await until(() => snap(c, ref), (s) => !!output(s, "task_send") && s.state.status === "idle");
	const allow = async (n: number) => {
		const s = await until(() => snap(c, waiting.ref), (v) => v.state.prompts?.length === 1 && v.items.filter((i) => i.kind === "user").length === n);
		await c.client.call("sessions.respond", { ref: waiting.ref, promptId: s.state.prompts![0]!.id, response: { decision: "allow" } });
	};
	await allow(1);
	await allow(2);
	const [report] = reports(await settled(c, ref));
	expect(report).toContain("It changed 2 files");
	expect((await kid(c, ref)).parent).not.toHaveProperty("alert");
	await new Promise((r) => setTimeout(r, 300));
	expect(reports(await snap(c, ref))).toHaveLength(1);
}, 40_000);

test("Piopio's own agent has task_send and task_merge once it has handed something over, not before", async () => {
	const c = await start();
	const ref = await build(c);
	const active = async () => {
		const { innerOf } = await import("../src/runtimes/segments.js");
		return (innerOf(await c.engine.sessions.runtime(ref)) as unknown as { session: { getActiveToolNames(): string[] } }).session.getActiveToolNames().filter((n) => n === "task_send" || n === "task_merge");
	};
	await say(c, ref, "hello");
	await until(() => snap(c, ref), (s) => s.items.length > 1 && s.state.status === "idle");
	expect(await active()).toEqual([]);
	await say(c, ref, change("codex", "write: export.txt | one"));
	await settled(c, ref);
	expect(await active()).toEqual(["task_send", "task_merge"]);
}, 40_000);
