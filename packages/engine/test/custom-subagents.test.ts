import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, test } from "vitest";
import { editableSubagent, formatSubagent, listSubagents, matchModel, parseClaudeSubagent, parseSubagent, writeSubagent } from "../src/custom-subagents.js";
import { enginePaths } from "../src/paths.js";
import { toolMatcher } from "../src/runtimes/build.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

// Custom subagents (roadmap PAR12): pi's agent files, yours and a trusted project's; `task` hands work to one by name.

const scratch = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `piopio-subagents-${name}-`)));

test("an agent file reads as pi writes it, tools as a list or a string, and writes back the same", () => {
	const text = "---\nname: scout\ndescription: \"Fast recon: returns what it found\"\ntools: read, grep, find, ls\nmodel: claude-haiku-4-5\n---\n\nYou are a scout.\n";
	const scout = parseSubagent(text)!;
	expect(scout).toEqual({ name: "scout", description: "Fast recon: returns what it found", tools: ["read", "grep", "find", "ls"], model: "claude-haiku-4-5", instructions: "You are a scout." });
	expect(parseSubagent(formatSubagent(scout))).toEqual(scout);
	expect(parseSubagent("---\nname: w\ndescription: d\ntools: [read, bash]\n---\nx")?.tools).toEqual(["read", "bash"]);
	// No name or description, or frontmatter that isn't YAML: not an agent file.
	expect(parseSubagent("---\nname: half\n---\nx")).toBeUndefined();
	expect(parseSubagent("---\nname: bad\ndescription: a: b\n---\nx")).toBeUndefined();
});

test("yours and a project's, the project's only once it's trusted and first by name; built-in names are skipped", () => {
	const base = scratch("list");
	const agentDir = join(base, "agent");
	const project = join(base, "project");
	mkdirSync(join(agentDir, "agents"), { recursive: true });
	mkdirSync(join(project, ".pi", "agents"), { recursive: true });
	writeFileSync(join(agentDir, "agents", "scout.md"), "---\nname: scout\ndescription: Mine\n---\nMine.");
	writeFileSync(join(agentDir, "agents", "codex.md"), "---\nname: codex\ndescription: Taken\n---\nx");
	writeFileSync(join(project, ".pi", "agents", "scout.md"), "---\nname: scout\ndescription: The project's\n---\nTheirs.");
	writeFileSync(join(project, ".pi", "agents", "tester.md"), "---\nname: tester\ndescription: Runs the tests\n---\nTest.");

	expect(listSubagents(agentDir, project).map((a) => `${a.name}:${a.where}`)).toEqual(["scout:yours"]);
	new ProjectTrustStore(agentDir).set(project, true);
	expect(listSubagents(agentDir, project).map((a) => `${a.name}:${a.where}:${a.description}`)).toEqual(["scout:project:The project's", "tester:project:Runs the tests"]);
});

test("writing one: a file named after it, a rename moves nothing else, a taken or built-in name is refused", () => {
	const root = join(scratch("write"), "agents");
	mkdirSync(root);
	const path = writeSubagent(root, { name: "Code Reviewer", description: "Reviews a diff", tools: ["read", " grep "], instructions: "Look for bugs." });
	expect(path).toBe(join(root, "code-reviewer.md"));
	expect(readFileSync(path, "utf8")).toBe("---\nname: code-reviewer\ndescription: Reviews a diff\ntools: read, grep\n---\n\nLook for bugs.\n");
	expect(writeSubagent(root, { name: "code-reviewer", description: "Reviews a diff, carefully", instructions: "Look harder." }, path)).toBe(path);
	writeSubagent(root, { name: "planner", description: "Plans", instructions: "Plan." });
	expect(() => writeSubagent(root, { name: "planner", description: "Again", instructions: "" })).toThrow(/already a subagent called planner/);
	expect(() => writeSubagent(root, { name: "piopio", description: "Mine", instructions: "" })).toThrow(/taken by a built-in agent/);
	expect(() => writeSubagent(root, { name: "x", description: " ", instructions: "" })).toThrow(/Say what it's for/);
});

test("a definition's model matches provider/id, else the same id or last part, the conversation's provider first", () => {
	const models = [
		{ provider: "openrouter", id: "anthropic/claude-haiku-4.5" },
		{ provider: "anthropic", id: "claude-haiku-4.5" },
		{ provider: "openai", id: "gpt-5.5" },
		{ provider: "claude-code", id: "haiku", agent: true },
	];
	expect(matchModel("openai/gpt-5.5", models)).toEqual({ provider: "openai", id: "gpt-5.5" });
	expect(matchModel("claude-haiku-4.5", models, "openrouter")).toEqual({ provider: "openrouter", id: "anthropic/claude-haiku-4.5" });
	expect(matchModel("claude-haiku-4.5", models, "anthropic")).toEqual({ provider: "anthropic", id: "claude-haiku-4.5" });
	expect(matchModel("no-such-model", models)).toBeUndefined();
	// A coding agent's model would make the child a Claude Code conversation: never matched.
	expect(matchModel("haiku", models)).toBeUndefined();
	expect(matchModel("claude-code/haiku", models)).toBeUndefined();
});

test("tool patterns match names as pi's allowlist does", () => {
	const allowed = toolMatcher(["read", "web_*"]);
	expect(["read", "web_search", "web_fetch", "bash", "reader"].filter(allowed)).toEqual(["read", "web_search", "web_fetch"]);
});

// ── Through the engine: `task` with `agent` ─────────────────────────────────

const open: { engine: Engine; client: TestClient }[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 30_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 1500)}`);
		await new Promise((r) => setTimeout(r, 80));
	}
}

test("a task for a named subagent runs with its instructions and only its tools, and says which one it is", async () => {
	const home = scratch("engine");
	const agentDir = join(home, "pi-agent");
	mkdirSync(join(agentDir, "agents"), { recursive: true });
	writeFileSync(join(agentDir, "agents", "scout.md"), "---\nname: scout\ndescription: Reads the code and reports what it found\ntools: read, grep, ls\nmodel: faux/no-such-model\n---\n\nReport in three bullet points at most.\n");
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: agentDir, trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	const dir = scratch("dir");
	const { project } = (await client.call("projects.add", { path: dir })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, trust: true });

	expect(((await client.call("subagents.list", {})) as { subagents: { name: string; tools?: string[] }[] }).subagents).toMatchObject([{ name: "scout", tools: ["read", "grep", "ls"] }]);

	const { ref } = (await client.call("sessions.create", { kind: "build", cwd: dir, approvalMode: "auto_edit" })) as { ref: { kind: "build"; id: string } };
	const parent = await engine.sessions.runtime(ref);
	const taskTool = (parent as unknown as { session: { getAllTools(): { name: string; parameters: unknown }[] } }).session.getAllTools().find((t) => t.name === "task")!;
	expect(JSON.stringify(taskTool.parameters)).toContain('\\"scout\\": Reads the code and reports what it found');

	await client.call("sessions.submit", { ref, input: { text: `call: task | ${JSON.stringify({ description: "Look around", prompt: "hello", agent: "scout" })}` } });
	type Child = { ref: { kind: "build"; id: string }; parent?: { id: string; agent?: string } };
	const [child] = await until(async () => ((await client.call("sessions.list", { kind: "build" })).sessions as Child[]).filter((s) => s.parent?.id === ref.id), (c) => c.length === 1);
	expect(child!.parent?.agent).toBe("scout");
	const session = ((await engine.sessions.runtime(child!.ref)) as unknown as { session: { getActiveToolNames(): string[]; systemPrompt: string; model?: { provider: string; id: string } } }).session;
	expect(session.getActiveToolNames().sort()).toEqual(["grep", "ls", "read"]);
	expect(session.systemPrompt).toContain('You are working as the subagent "scout"');
	expect(session.systemPrompt).toContain("Report in three bullet points at most.");

	// A name that isn't there is an error for the model, not a plain subagent.
	await client.call("sessions.submit", { ref, input: { text: `call: task | ${JSON.stringify({ description: "Nope", prompt: "hello", agent: "nobody" })}` } });
	const items = await until(async () => (await client.call("sessions.open", { ref })).items as { tool?: string; status?: string; output?: string }[], (x) => x.filter((i) => i.tool === "task" && i.status !== "running").length === 2);
	expect(items.filter((i) => i.tool === "task").at(-1)?.output).toMatch(/must be equal to one of the allowed values|nobody/);
}, 60_000);

// ── Claude Code's `.claude/agents` (the project's only, while it's trusted) ──

/** A Claude Code agent file: its frontmatter as given, then a body. */
const claudeFile = (frontmatter: string, body = "Body.") => `---\n${frontmatter}\n---\n\n${body}\n`;

test("Claude Code subagents: names and descriptions", async () => {
	const home = scratch("claude-names");
	const agentDir = join(home, "pi-agent");
	mkdirSync(agentDir, { recursive: true });
	const dir = scratch("claude-names-project");
	mkdirSync(join(dir, ".claude", "agents"), { recursive: true });
	writeFileSync(join(dir, ".claude", "agents", "reviewer.md"), claudeFile("name: reviewer\ndescription: Reviews a diff for bugs\ntools: Read, Grep", "Look for bugs."));
	const { engine, client } = await startEngine(home, agentDir);
	const { project } = (await client.call("projects.add", { path: dir })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, trust: true });

	// `task` offers it by name, with its description ...
	const { ref } = (await client.call("sessions.create", { kind: "build", cwd: dir, approvalMode: "auto_edit" })) as { ref: { kind: "build"; id: string } };
	const parent = await engine.sessions.runtime(ref);
	const taskTool = (parent as unknown as { session: { getAllTools(): { name: string; parameters: unknown }[] } }).session.getAllTools().find((t) => t.name === "task")!;
	expect(JSON.stringify(taskTool.parameters)).toContain('\\"reviewer\\": Reviews a diff for bugs');
	// ... and Settings › Your subagents lists only Piopio's own, as before.
	expect(((await client.call("subagents.list", { project: dir })) as { subagents: unknown[] }).subagents).toEqual([]);
}, 60_000);

test("Claude Code subagents: tools translate to Piopio's, and what has no equivalent or a limited use is left out", () => {
	const file = (frontmatter: string) => claudeFile(`name: worker\ndescription: Does a job\n${frontmatter}`);
	// Each Claude Code tool with an equivalent, as Piopio's name; MultiEdit is edit too, once.
	expect(parseClaudeSubagent(file("tools: Read, Grep, Glob, LS, Bash, Edit, MultiEdit, Write, WebSearch, WebFetch, TodoWrite"))?.tools).toEqual(["read", "grep", "find", "ls", "bash", "edit", "write", "web_search", "web_fetch", "todo"]);
	// No equivalent (Task, NotebookEdit, MCP tools) is left out; a tool limited to some uses is left out whole, never given whole.
	expect(parseClaudeSubagent(file("tools: Read, Task, NotebookEdit, mcp__github__create_issue, Bash(git diff:*)"))?.tools).toEqual(["read"]);
	expect(parseClaudeSubagent(file("tools: [Grep, Write]"))?.tools).toEqual(["grep", "write"]);
	// Listed tools that all lack an equivalent: not offered, rather than given every tool.
	expect(parseClaudeSubagent(file("tools: Task, Bash(git diff:*)"))).toBeUndefined();
	// disallowedTools are taken away from the listed ones.
	expect(parseClaudeSubagent(file("tools: Read, Write, Bash\ndisallowedTools: Write"))?.tools).toEqual(["read", "bash"]);
	// Taking away every listed tool leaves none: not offered, rather than widened to all of the parent's.
	expect(parseClaudeSubagent(file("tools: Write\ndisallowedTools: Write"))).toBeUndefined();
	// A disallowed tool limited to some uses can't be taken away from the whole tool: not offered.
	expect(parseClaudeSubagent(file("disallowedTools: Bash(rm:*)"))).toBeUndefined();
	expect(parseClaudeSubagent(file("tools: Read, Bash\ndisallowedTools: Bash(rm:*)"))).toBeUndefined();
	// No name or description: not an agent file.
	expect(parseClaudeSubagent("---\nname: half\ntools: Read\n---\nx")).toBeUndefined();
});

test("Claude Code subagents: a forbidden tool with no Piopio name", () => {
	const file = (frontmatter: string) => claudeFile(`name: guard\ndescription: Watches\n${frontmatter}`);
	// Without a tools line the subagent would keep the parent's connector tools: a forbidden one it can't be stopped from
	// using isn't offered. Only the names a subagent here never has (Task, NotebookEdit) can be ignored.
	expect(parseClaudeSubagent(file("disallowedTools: mcp__github__create_issue"))).toBeUndefined();
	expect(parseClaudeSubagent(file("disallowedTools: Write, SomethingNew"))).toBeUndefined();
	expect(parseClaudeSubagent(file("disallowedTools: Task, NotebookEdit"))).toEqual({ name: "guard", description: "Watches", instructions: "Body." });
	// With a tools line, a forbidden tool that isn't among the listed ones changes nothing: still offered, as listed.
	expect(parseClaudeSubagent(file("tools: Read, Grep\ndisallowedTools: mcp__github__create_issue, SomethingNew"))?.tools).toEqual(["read", "grep"]);
});

test("Claude Code subagents: no tools line", async () => {
	// Without a tools line it keeps all of the parent's tools, taking away its disallowedTools (none of them listed).
	expect(parseClaudeSubagent(claudeFile("name: doer\ndescription: Makes small edits\ndisallowedTools: Write, Edit, Task"))).toEqual({ name: "doer", description: "Makes small edits", instructions: "Body.", denied: ["write", "edit"] });
	expect(parseClaudeSubagent(claudeFile("name: plain\ndescription: Anything"))).toEqual({ name: "plain", description: "Anything", instructions: "Body." });

	const home = scratch("claude-no-tools");
	const agentDir = join(home, "pi-agent");
	mkdirSync(agentDir, { recursive: true });
	const dir = scratch("claude-no-tools-project");
	mkdirSync(join(dir, ".claude", "agents"), { recursive: true });
	writeFileSync(join(dir, ".claude", "agents", "doer.md"), claudeFile("name: doer\ndescription: Makes small edits\ndisallowedTools: Write, Edit", "Do it."));
	const { engine, client } = await startEngine(home, agentDir);
	const { project } = (await client.call("projects.add", { path: dir })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, trust: true });

	const { ref } = (await client.call("sessions.create", { kind: "build", cwd: dir, approvalMode: "auto_edit" })) as { ref: { kind: "build"; id: string } };
	// What the parent has: the child keeps all of it but the disallowed ones (which tools a platform offers varies).
	const parentActive = ((await engine.sessions.runtime(ref)) as unknown as { session: { getActiveToolNames(): string[] } }).session.getActiveToolNames();
	expect(parentActive).toEqual(expect.arrayContaining(["write", "edit"]));
	await client.call("sessions.submit", { ref, input: { text: `call: task | ${JSON.stringify({ description: "Edit a little", prompt: "hello", agent: "doer" })}` } });
	type Child = { ref: { kind: "build"; id: string }; parent?: { id: string; agent?: string } };
	const [child] = await until(async () => ((await client.call("sessions.list", { kind: "build" })).sessions as Child[]).filter((s) => s.parent?.id === ref.id), (c) => c.length === 1);
	expect(child!.parent?.agent).toBe("doer");
	const session = ((await engine.sessions.runtime(child!.ref)) as unknown as { session: { getActiveToolNames(): string[] } }).session;
	const active = session.getActiveToolNames();
	expect(active).toContain("read");
	expect(active).not.toContain("write");
	expect(active).not.toContain("edit");
	expect(active.filter((name) => !parentActive.includes(name))).toEqual([]);
}, 60_000);

test("Claude Code subagents: clash", () => {
	const base = scratch("claude-clash");
	const agentDir = join(base, "agent");
	const project = join(base, "project");
	mkdirSync(join(agentDir, "agents"), { recursive: true });
	mkdirSync(join(project, ".pi", "agents"), { recursive: true });
	mkdirSync(join(project, ".claude", "agents"), { recursive: true });
	writeFileSync(join(agentDir, "agents", "scout.md"), "---\nname: scout\ndescription: Mine\n---\nMine.");
	writeFileSync(join(project, ".pi", "agents", "reviewer.md"), "---\nname: reviewer\ndescription: Pi's project one\n---\nPi.");
	writeFileSync(join(project, ".claude", "agents", "reviewer.md"), claudeFile("name: reviewer\ndescription: Claude's reviewer"));
	writeFileSync(join(project, ".claude", "agents", "scout.md"), claudeFile("name: scout\ndescription: Claude's scout"));
	writeFileSync(join(project, ".claude", "agents", "codex.md"), claudeFile("name: codex\ndescription: Taken"));
	writeFileSync(join(project, ".claude", "agents", "piopio.md"), claudeFile("name: piopio\ndescription: Taken too"));
	writeFileSync(join(project, ".claude", "agents", "tester.md"), claudeFile("name: tester\ndescription: Runs the tests"));
	new ProjectTrustStore(agentDir).set(project, true);

	// Piopio's own, yours or the project's, win over Claude Code's of the same name; built-in names are skipped.
	expect(listSubagents(agentDir, project).map((a) => `${a.name}:${a.where}:${a.description}`)).toEqual(["reviewer:project:Pi's project one", "scout:yours:Mine", "tester:project:Runs the tests"]);
});

test("Claude Code subagents: untrusted", () => {
	const base = scratch("claude-untrusted");
	const agentDir = join(base, "agent");
	const project = join(base, "project");
	mkdirSync(agentDir, { recursive: true });
	mkdirSync(join(project, ".claude", "agents"), { recursive: true });
	writeFileSync(join(project, ".claude", "agents", "reviewer.md"), claudeFile("name: reviewer\ndescription: Reviews"));
	// Not decided, and once refused: not offered. Trusted: offered as the project's.
	expect(listSubagents(agentDir, project)).toEqual([]);
	new ProjectTrustStore(agentDir).set(project, false);
	expect(listSubagents(agentDir, project)).toEqual([]);
	new ProjectTrustStore(agentDir).set(project, true);
	expect(listSubagents(agentDir, project).map((a) => `${a.name}:${a.where}`)).toEqual(["reviewer:project"]);
});

test("Claude Code subagents: never written", async () => {
	const home = scratch("claude-never-written");
	const agentDir = join(home, "pi-agent");
	mkdirSync(agentDir, { recursive: true });
	const dir = scratch("claude-never-written-project");
	mkdirSync(join(dir, ".claude", "agents"), { recursive: true });
	const path = join(dir, ".claude", "agents", "reviewer.md");
	const text = claudeFile("name: reviewer\ndescription: Reviews");
	writeFileSync(path, text);
	expect(editableSubagent(path, [join(agentDir, "agents"), join(dir, ".pi", "agents")])).toBe(false);

	const { client } = await startEngine(home, agentDir);
	const { project } = (await client.call("projects.add", { path: dir })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, trust: true });
	await expect(client.call("subagents.save", { path, project: dir, name: "reviewer", description: "Changed", instructions: "Changed." })).rejects.toThrow();
	await expect(client.call("subagents.save", { path, project: dir, name: "renamed", description: "Renamed", instructions: "Renamed." })).rejects.toThrow();
	await expect(client.call("subagents.delete", { path })).rejects.toThrow();
	expect(readFileSync(path, "utf8")).toBe(text);
}, 60_000);

test("Claude Code subagents: model", () => {
	const models = [
		{ provider: "openrouter", id: "anthropic/claude-haiku-4.5" },
		{ provider: "claude-code", id: "haiku", agent: true },
	];
	// Claude's aliases and anything unknown match no model here: the subagent runs on the conversation's.
	for (const model of ["sonnet", "opus", "inherit", "no-such-model"]) {
		const draft = parseClaudeSubagent(claudeFile(`name: m\ndescription: d\nmodel: ${model}`));
		expect(draft?.model).toBe(model);
		expect(matchModel(draft!.model!, models)).toBeUndefined();
	}
	// A coding agent's `haiku` is never matched, though a Piopio model's last part is haiku-like.
	expect(matchModel(parseClaudeSubagent(claudeFile("name: h\ndescription: d\nmodel: haiku"))!.model!, models)).toBeUndefined();
});

async function startEngine(home: string, agentDir: string) {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: agentDir, trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	return { engine, client };
}
