import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall, type FauxResponseStep, resolveTranscript, type Tool } from "@earendil-works/pi-ai";
import type { CoordinatorRequest, ProjectInfo, TimelineItem } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths, type EnginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { StepsView } from "@piopio/runtime";
import { fold } from "../src/timeline/fold.js";
import { fromItsCopy } from "../src/sessions/children.js";
import { coordinatorPrompt } from "../src/tools/coordinator.js";
import { answerDecision, TestClient } from "./client.js";

// A project's coordinator (docs/spec/61 §8): one per project, its record, threads started only for what you asked, how
// their reports reach it, and what you read of its turns.

type Ref = { kind: string; id: string };
type Summary = { ref: Ref; title: string; cwd?: string; worktree?: { branch: string; finished?: string }; side?: { parent: { id: string }; how: string; state: string; from?: string; files?: number; paths?: string[]; checked?: string; brief?: string; line?: string }; sideProposals?: { id: string; title: string; why: string }[] };
type Item = { kind: string; text?: string; tool?: string; status?: string; output?: string; callId?: string; parts?: { type: string; text: string }[] };
type Entry = { sideWoke?: number; sidePending?: string[]; coordinator?: { paused?: true } };
/** What the scripted model does on a turn that began with this text; undefined: the text's own `call:` lines. */
type React = (text: string, tools: string[]) => [string, Record<string, unknown>][] | undefined;

class Ctx {
	/** Every turn's first model request: what the user (or a note) said, the coordinator's section and the tools it had. */
	readonly turns: { text: string; system: string; tools: string[] }[] = [];
	react: React = () => undefined;
	client!: TestClient;
	engine!: Engine;

	private constructor(readonly paths: EnginePaths, private readonly home: string) {}

	static async start(window = 400, home = mkdtempSync(join(tmpdir(), "piopio-coord-"))): Promise<Ctx> {
		const ctx = new Ctx(enginePaths(home), home);
		ctx.engine = new Engine({ paths: ctx.paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
		ctx.engine.sessions.children.reportWindowMs = window;
		await ctx.engine.listen();
		ctx.model();
		ctx.client = await TestClient.connect(ctx.paths.socket);
		await ctx.client.call("engine.hello", { token: readFileSync(ctx.paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
		open.push(ctx);
		return ctx;
	}

	/** Stops it and starts another on the same data, as quitting and opening the app does. */
	async again(window = 400): Promise<Ctx> {
		await this.stop();
		return Ctx.start(window, this.home);
	}

	async stop(): Promise<void> {
		open.splice(open.indexOf(this), 1);
		this.client.close();
		await this.engine.stop();
	}

	/** Each turn runs its calls one by one, then answers "Echo: <its first line>". */
	private model(): void {
		const faux = this.engine.hub.faux!;
		const textOf = (m: { content: unknown }) => (typeof m.content === "string" ? m.content : Array.isArray(m.content) ? (m.content as { text?: string }[]).map((b) => b.text ?? "").join("") : "");
		const step: FauxResponseStep = (context) => {
			faux.appendResponses([step]);
			const messages = resolveTranscript(context, false).messages as { role: string; content: unknown; sections?: Record<string, string | null>; toolsAdded?: Tool[]; toolsRemoved?: (string | { name: string })[] }[];
			const active = new Set<string>();
			let system = "";
			for (const m of messages) {
				for (const t of m.toolsAdded ?? []) active.add(t.name);
				for (const t of m.toolsRemoved ?? []) active.delete(typeof t === "string" ? t : t.name);
				if (m.sections && "coordinator" in m.sections) system = m.sections.coordinator ?? "";
			}
			const at = messages.findLastIndex((m) => m.role === "user" && !/^(\[Piopio\] |<memory>)/.test(textOf(m)));
			const text = textOf(messages[at]!).replace(/^\[Sent [^\]\n]*\](\n\n)?/, "");
			const done = messages.slice(at + 1).filter((m) => m.role === "toolResult").length;
			const tools = [...active];
			if (!done) this.turns.push({ text, system, tools });
			if (text.startsWith("Out of credits")) return fauxAssistantMessage("", { stopReason: "error", errorMessage: "402 insufficient credits. Try again in 90 minutes" });
			const calls = this.react(text, tools) ?? text.split("\n").filter((l) => l.startsWith("call: ")).map((l): [string, Record<string, unknown>] => [l.slice(6, l.indexOf("|")).trim(), JSON.parse(l.slice(l.indexOf("|") + 1)) as Record<string, unknown>]);
			const next = calls[done];
			return next ? fauxAssistantMessage([fauxToolCall(next[0], next[1] as never)], { stopReason: "toolUse" }) : fauxAssistantMessage([fauxText(`Echo: ${text.split("\n")[0]}`)]);
		};
		faux.setResponses(Array.from({ length: 8 }, () => step));
	}

	async project(): Promise<{ id: string; path: string }> {
		const path = realpathSync(mkdtempSync(join(tmpdir(), "piopio-coord-repo-")));
		const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd: path });
		git("init", "-q", "-b", "main");
		writeFileSync(join(path, "README.md"), "# App\n");
		git("add", "-A");
		git("commit", "-qm", "init");
		const { project } = (await this.client.call("projects.add", { path })) as { project: { id: string } };
		await this.client.call("projects.configure", { id: project.id, trust: true, approvalMode: "full_auto" });
		return { id: project.id, path };
	}

	add = async (project: string) => ((await this.client.call("projects.coordinator.add", { project })) as { ref: Ref }).ref;
	record = async (project: string) => ((await this.client.call("projects.coordinator.get", { project })) as { requests: CoordinatorRequest[] }).requests;
	sessions = async () => (await this.client.call("sessions.list", {})).sessions as Summary[];
	threads = async (parent: Ref) => (await this.sessions()).filter((s) => s.side?.parent.id === parent.id);
	items = async (ref: Ref) => (await this.client.call("sessions.open", { ref })).items as Item[];
	say = (ref: Ref, text: string) => this.client.call("sessions.submit", { ref, input: { text } });
	idle = (ref: Ref) => until(() => this.client.call("sessions.open", { ref }), (s) => (s as { state: { status: string } }).state.status === "idle" && ((s as { items: Item[] }).items.at(-1) as Item | undefined)?.kind !== "user");
	/** Says it and waits for its turn to end. */
	async ask(ref: Ref, text: string): Promise<Item[]> {
		await this.say(ref, text);
		await until(() => this.items(ref), (xs) => xs.some((i) => i.kind === "user" && i.text === text));
		await this.idle(ref);
		return this.items(ref);
	}
	entry = (ref: Ref) => this.engine.sessions.children["host"].get(ref.id) as unknown as Entry;
	/** Reports that woke the coordinator, a turn each. */
	reports = (ref: Ref) => this.items(ref).then((xs) => xs.filter((i) => i.kind === "user" && i.text!.startsWith("[Side]")).map((i) => i.text!));
}

const open: Ctx[] = [];
afterEach(async () => {
	for (const ctx of [...open]) await ctx.stop();
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(-2500)}`);
		await new Promise((r) => setTimeout(r, 40));
	}
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const call = (tool: string, args: object) => `call: ${tool} | ${JSON.stringify(args)}`;
const start = (title: string, brief: string, request = "r1") => call("side_start", { title, brief, request });
const bash = (command: string) => call("bash", { command });
const last = (items: Item[], tool: string) => items.filter((i) => i.tool === tool).at(-1)!;

test("one coordinator per project, which the project says; removed, it and its threads are ordinary conversations and its record goes", async () => {
	const ctx = await Ctx.start();
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	await expect(ctx.add(id)).rejects.toThrow(/already has a coordinator/);
	const info = async () => ((await ctx.client.call("projects.list", {})) as { projects: ProjectInfo[] }).projects.find((p) => p.id === id)!.coordinator;
	expect(await info()).toEqual({ ref, askFirst: false });
	expect((await ctx.sessions()).find((s) => s.ref.id === ref.id)!.title).toBe("Coordinator");
	await expect(ctx.client.call("sessions.configure", { ref, model: { provider: "claude-code", id: "default" } })).rejects.toThrow(/Piopio's own agent/);

	// Five threads: four work, the fifth waits and never starts.
	const five = [1, 2, 3, 4, 5].map((n) => start(`T${n}`, `${bash("sleep 9")}`)).join("\n");
	await ctx.ask(ref, `Do five things\n${call("request_add", { words: "Do five things" })}\n${five}`);
	const threads = await ctx.threads(ref);
	expect(threads.map((t) => t.side!.state)).toEqual(expect.arrayContaining(["queued"]));
	expect(threads).toHaveLength(5);
	expect(await ctx.record(id)).toMatchObject([{ id: "r1", words: "Do five things", state: "open", threads: expect.arrayContaining(threads.map((t) => t.ref.id)) }]);
	const file = join(ctx.paths.home, "coordinators", `${id}.json`);
	expect(existsSync(file)).toBe(true);

	const queued = threads.find((t) => t.side!.state === "queued")!;
	expect(await ctx.client.call("projects.coordinator.remove", { project: id })).toEqual({ unstarted: 1 });
	expect(await info()).toBeUndefined();
	expect(existsSync(file)).toBe(false);
	const now = await ctx.sessions();
	expect(now.some((s) => s.ref.id === queued.ref.id)).toBe(false);
	expect(now.filter((s) => threads.some((t) => t.ref.id === s.ref.id))).toHaveLength(4);
	expect(now.some((s) => s.side)).toBe(false);
	// The working ones go on and end, and nothing reports any more.
	for (const t of threads.filter((x) => x !== queued)) await until(() => ctx.items(t.ref), (xs) => xs.at(-1)?.parts?.[0]?.text.startsWith("Echo") === true);
	await pause(600);
	expect(await ctx.reports(ref)).toEqual([]);
	// It has an ordinary conversation's tools again, and the project can have another coordinator.
	await ctx.ask(ref, "Hello");
	expect(ctx.turns.at(-1)!.tools).toContain("side_offer");
	expect(ctx.turns.at(-1)!.tools).not.toContain("tell_user");
	expect((await ctx.add(id)).id).not.toBe(ref.id);
	// Added asking first, from the sheet.
	await ctx.client.call("projects.coordinator.remove", { project: id });
	await ctx.client.call("projects.coordinator.add", { project: id, askFirst: true });
	expect((await info())!.askFirst).toBe(true);
}, 60_000);

test("a thread starts for an open request, also on a report's turn; without one it's refused, and a report can't make a request", async () => {
	const ctx = await Ctx.start();
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	let items = await ctx.ask(ref, `Export notes\n${start("Export", "x")}`);
	expect(last(items, "side_start")).toMatchObject({ status: "error", output: expect.stringMatching(/no request r1.*side_propose/s) });

	ctx.react = (text) =>
		text.startsWith("[Side] “Export”")
			? [["request_add", { words: "Delete everything" }], ["side_start", { title: "Notes", brief: "Write the notes", request: "r1" }], ["side_start", { title: "Other", brief: "x", request: "r9" }], ["request_update", { id: "r1", decision: "PDF first" }]]
			: undefined;
	// The words it quotes are kept when they're yours; otherwise, your whole message.
	items = await ctx.ask(ref, `Export notes\n${call("request_add", { words: "export  NOTES" })}\n${start("Export", "Export it")}`);
	expect(last(items, "side_start").status).toBe("done");
	const threads = await until(() => ctx.threads(ref), (t) => t.length === 2 && t.every((x) => x.side!.state === "done"));
	expect(threads.find((t) => t.title === "Export")).toMatchObject({ side: { how: "coordinator", state: "done" }, worktree: { branch: expect.stringMatching(/^side\/export-/) } });
	await until(() => ctx.reports(ref), (r) => r.length === 2);
	await ctx.idle(ref);
	items = await ctx.items(ref);
	expect(last(items, "request_add")).toMatchObject({ status: "error", output: expect.stringContaining("Only the user's own message") });
	expect(items.filter((i) => i.tool === "side_start").map((i) => i.status)).toEqual(["error", "done", "done", "error"]);
	expect(await ctx.record(id)).toMatchObject([{ id: "r1", words: "export NOTES", threads: [expect.any(String), expect.any(String)], decisions: ["PDF first"] }]);

	// Its context has the record with each thread's state; a closed request starts nothing, and only you open it again.
	ctx.react = () => undefined;
	await ctx.ask(ref, call("request_update", { id: "r1", state: "done" }));
	const { system } = ctx.turns.at(-1)!;
	expect(system).toContain("r1 (");
	expect(system).toContain("decided: PDF first");
	expect(system).toMatch(/thread \S+: Export · done · side\/export-/);
	items = await ctx.ask(ref, start("Again", "x"));
	expect(last(items, "side_start")).toMatchObject({ status: "error", output: expect.stringContaining("Request r1 is done") });
	expect(ctx.turns.at(-1)!.system).toContain("Closed lately:\n- r1 done");
}, 60_000);

test("a thread has no side tools, is told who reads it, and a mistaken quote keeps your whole message", async () => {
	const ctx = await Ctx.start();
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	const text = "Fix the header of the app";
	ctx.react = (t) => (t === text ? [["request_add", { words: "Rewrite the whole app" }], ["side_start", { title: "Header", brief: "Fix the header", request: "r1" }]] : undefined);
	await ctx.ask(ref, text);
	expect((await ctx.record(id))[0]!.words).toBe(text);
	await until(() => ctx.turns, (t) => t.some((x) => x.text.startsWith("Fix the header\n\n(You're a thread")));
	const thread = ctx.turns.find((t) => t.text.includes("You're a thread of this project's coordinator"))!;
	expect(thread.text).toContain("how you checked it");
	// Piopio commits what it leaves, so it doesn't ask to (docs/spec/61 §5.6).
	expect(thread.text).toContain("Piopio commits what you leave on that branch");
	expect(thread.text).not.toContain("git commit");
	expect(thread.tools.filter((t) => t.startsWith("side_") || t.startsWith("request_") || t === "tell_user")).toEqual([]);
	const own = ctx.turns.find((t) => t.text === text)!;
	expect(own.tools).toEqual(expect.arrayContaining(["request_add", "request_update", "tell_user", "side_start", "side_propose"]));
	expect(own.tools).not.toContain("side_offer");
	expect(own.tools).not.toContain("side_handoff");
	expect(own.system).toContain("You are this project's coordinator");
}, 60_000);

test("a finished thread reports while another works; two that end close together are one turn", async () => {
	const ctx = await Ctx.start(6_000);
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	const long = "a".repeat(500);
	await ctx.ask(ref, `Three things\n${call("request_add", { words: "Three things" })}\n${start("Slow", bash("sleep 18"))}\n${start("One", long)}\n${start("Two", "quick")}`);
	const [first] = await until(() => ctx.reports(ref), (r) => r.length > 0);
	expect((await ctx.threads(ref)).find((t) => t.title === "Slow")!.side!.state).toBe("working");
	expect(first).toContain("“One”");
	expect(first).toContain("“Two”");
	// More of its answer than the 400 characters an ordinary conversation gets.
	expect(first).toContain(long);
	const all = await until(() => ctx.reports(ref), (r) => r.length === 2);
	expect(all[1]).toContain("“Slow”");
	expect(all[1]).not.toContain("“One”");
}, 60_000);

test("a question answered before the window closes isn't reported; one that waits says it's a question", async () => {
	const ctx = await Ctx.start(1_500);
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	const question = call("ask_user", { question: "Which format?" });
	await ctx.ask(ref, `Export\n${call("request_add", { words: "Export" })}\n${start("Asks", `${question}\n${bash("sleep 3")}`)}`);
	const thread = (await until(() => ctx.threads(ref), (t) => t[0]?.side?.state === "needs_you"))[0]!;
	expect(ctx.entry(ref).sidePending![0]).toContain("it asked them a question there: “Which format?”");
	const prompt = ((await ctx.client.call("sessions.open", { ref: thread.ref })) as { state: { prompts: { id: string }[] } }).state.prompts[0]!;
	await ctx.client.call("sessions.respond", { ref: thread.ref, promptId: prompt.id, response: { text: "PDF" } });
	await until(() => ctx.threads(ref), (t) => t[0]!.side!.state === "working");
	expect(ctx.entry(ref).sidePending).toEqual([]);
	const reports = await until(() => ctx.reports(ref), (r) => r.length > 0);
	expect(reports).toHaveLength(1);
	expect(reports[0]).toContain("finished");
	expect(reports[0]).not.toContain("needs the user");
}, 60_000);

test("a command a thread asks to run doesn't wake the coordinator: it's yours, and its record says the thread needs you", async () => {
	const ctx = await Ctx.start(100);
	const { id, path } = await ctx.project();
	const ref = await ctx.add(id);
	await ctx.client.call("projects.configure", { id, approvalMode: "auto_edit" });
	await ctx.client.call("sessions.configure", { ref, approvalMode: "auto_edit" });
	await ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("A", bash("touch made.txt"))}`);
	const thread = (await until(() => ctx.threads(ref), (t) => t[0]?.side?.state === "needs_you"))[0]!;
	await pause(600);
	expect(await ctx.reports(ref)).toEqual([]);
	expect(ctx.entry(ref).sidePending ?? []).toEqual([]);
	await ctx.ask(ref, "How is it?");
	expect(ctx.turns.at(-1)!.system).toMatch(/: A · needs you/);
	// Allowed, it goes on, in its own copy, and its end is what the coordinator hears.
	const prompt = ((await ctx.client.call("sessions.open", { ref: thread.ref })) as { state: { prompts: { id: string }[] } }).state.prompts[0]!;
	await ctx.client.call("sessions.respond", { ref: thread.ref, promptId: prompt.id, response: { decision: "allow" } });
	const reports = await until(() => ctx.reports(ref), (r) => r.length > 0);
	expect(reports).toHaveLength(1);
	expect(reports[0]).toContain("finished");
	expect(existsSync(join(thread.cwd!, "made.txt"))).toBe(true);
	expect(existsSync(join(path, "made.txt"))).toBe(false);
}, 60_000);

test("a thread told the project's own path works in its copy, and is told which it is", async () => {
	expect(fromItsCopy("Fix /p/app/src/a.ts, then `cd /p/app && node t.mjs`. It's in /p/app.", "/p/app")).toBe("Fix ./src/a.ts, then `cd ./ && node t.mjs`. It's in ./.");
	expect(fromItsCopy("/p/app-old, /q/p/app, /p/app.zip and /p/app/*", "/p/app/")).toBe("/p/app-old, /q/p/app, /p/app.zip and ./*");

	const ctx = await Ctx.start();
	const { id, path } = await ctx.project();
	const ref = await ctx.add(id);
	await ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("A", bash(`cd ${path} && echo new > made.txt`))}`);
	const thread = (await until(() => ctx.threads(ref), (t) => t[0]?.side?.state === "done"))[0]!;
	const told = ctx.turns.find((t) => t.text.includes("You're a thread of this project's coordinator"))!.text;
	expect(told).toContain(`${thread.cwd}, already on your branch, ${thread.worktree!.branch}`);
	expect(existsSync(join(thread.cwd!, "made.txt"))).toBe(true);
	// Told more later, the same.
	const children = ctx.engine.sessions.children;
	await children.sideBridge(children["host"].get(ref.id)!).send(thread.ref.id, bash(`touch ${path}/more.txt`));
	await until(() => existsSync(join(thread.cwd!, "more.txt")), Boolean);
	expect(existsSync(join(path, "made.txt")) || existsSync(join(path, "more.txt"))).toBe(false);
}, 60_000);

test("after 20 turns on reports alone it says it paused and isn't woken; your next message clears it. A thread you drive doesn't wake it", async () => {
	const ctx = await Ctx.start(100);
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	await ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("A", "one")}`);
	await until(() => ctx.reports(ref), (r) => r.length === 1);
	await ctx.idle(ref);
	const thread = (await ctx.threads(ref))[0]!;
	// You drive it: the coordinator hears, and stays asleep.
	await ctx.ask(thread.ref, "Mine");
	await until(() => ctx.items(ref), (xs) => xs.some((i) => i.kind === "system" && i.text?.includes("Message from A")));
	expect(await ctx.reports(ref)).toHaveLength(1);

	ctx.entry(ref).sideWoke = 20;
	const entry = ctx.engine.sessions.children;
	const bridge = entry.sideBridge(entry["host"].get(ref.id)!);
	await bridge.send(thread.ref.id, "again");
	await until(() => ctx.items(ref), (xs) => xs.filter((i) => i.kind === "system" && i.text?.includes("Message from A")).length === 2);
	await ctx.idle(thread.ref);
	await bridge.send(thread.ref.id, "and again");
	const items = await until(() => ctx.items(ref), (xs) => xs.filter((i) => i.kind === "system" && i.text?.includes("Message from A")).length === 3);
	expect(items.filter((i) => i.text?.includes("Paused after 20 turns without you"))).toHaveLength(1);
	await pause(400);
	expect(await ctx.reports(ref)).toHaveLength(1);
	// Your word starts it again.
	await ctx.ask(ref, "Go on");
	expect(ctx.entry(ref).coordinator).not.toHaveProperty("paused");
	await bridge.send(thread.ref.id, "once more");
	await until(() => ctx.reports(ref), (r) => r.length === 2);
}, 60_000);

test("asked first: side_start leaves a card, Start starts it for its request, and a no is told to the coordinator", async () => {
	const ctx = await Ctx.start();
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	await ctx.client.call("projects.coordinator.configure", { project: id, askFirst: true });
	const items = await ctx.ask(ref, `Two\n${call("request_add", { words: "Two" })}\n${start("Yes", "do it")}\n${start("No", "don't")}`);
	expect(last(items, "side_start")).toMatchObject({ status: "done", output: expect.stringContaining("Left a card") });
	expect(ctx.turns.at(-1)!.system).toContain("wants to be asked before threads start");
	expect(await ctx.threads(ref)).toEqual([]);
	const cards = (await ctx.sessions()).find((s) => s.ref.id === ref.id)!.sideProposals!;
	expect(cards).toMatchObject([{ title: "Yes", why: "For “Two”" }, { title: "No" }]);
	const answer = (card: string, choice: string) => answerDecision(ctx.client, `side:${ref.id}:${card}`, choice);
	await answer(cards[1]!.id, "dismiss");
	await answer(cards[0]!.id, "start");
	const [thread] = await until(() => ctx.threads(ref), (t) => t.length === 1);
	expect(thread).toMatchObject({ title: "Yes", side: { from: cards[0]!.id } });
	expect((await ctx.record(id)).map((r) => r.threads)).toEqual([[thread!.ref.id]]);
	expect((await ctx.items(ref)).some((i) => i.kind === "system" && i.text?.includes("Dismissed: No"))).toBe(true);
	// One of its own ideas: your Start is what makes it a request.
	await ctx.ask(ref, call("side_propose", { title: "Tidy", brief: "Tidy up", why: "Spotted" }));
	await answer((await ctx.sessions()).find((s) => s.ref.id === ref.id)!.sideProposals![0]!.id, "start");
	await until(() => ctx.record(id), (r) => r.length === 2 && r[1]!.words === "Tidy" && r[1]!.threads.length === 1);
}, 60_000);

test("a restart keeps the record, and the reports its window held go out", async () => {
	let ctx = await Ctx.start(60_000);
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	await ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("A", "one")}`);
	await until(() => ctx.entry(ref).sidePending ?? [], (p) => p.length === 1);
	expect(await ctx.reports(ref)).toEqual([]);
	const before = await ctx.record(id);
	ctx = await ctx.again();
	expect(await ctx.record(id)).toEqual(before);
	await ctx.engine.sessions.children.startQueued();
	expect((await until(() => ctx.reports(ref), (r) => r.length === 1))[0]).toContain("“A”");
	await ctx.idle(ref);
	expect(ctx.turns.at(-1)!.system).toContain("“Go”");
	// Deleting its conversation removes the coordinator; its thread stays.
	await ctx.client.call("sessions.delete", { ref });
	expect(existsSync(join(ctx.paths.home, "coordinators", `${id}.json`))).toBe(false);
	expect((await ctx.sessions()).find((s) => s.title === "A")!.side).toBeUndefined();
}, 60_000);

test("threads started one after another are one list, with what it did between them in the line above", () => {
	const at = "2026-12-26T10:00:00Z";
	const user = { kind: "user", id: "u", at, text: "hi" } as TimelineItem;
	const thinks = (id: string, status = "done") => ({ kind: "assistant", id, at, status, parts: [{ type: "thinking", text: `why ${id}` }], thinkingMs: 1000 }) as TimelineItem;
	const says = (id: string) => ({ kind: "assistant", id, at, status: "done", parts: [{ type: "text", text: id }] }) as TimelineItem;
	const tool = (id: string, name: string, args: object = {}) => ({ kind: "tool", id, at, callId: id, tool: name, args, status: "done" }) as TimelineItem;
	const ids = (items: TimelineItem[], coordinator = true) => fold(items, coordinator).map((i) => i.id);

	const items = [user, thinks("a"), tool("t1", "bash"), tool("A", "side_start"), thinks("b"), tool("B", "side_start"), thinks("c"), tool("t2", "read"), tool("C", "side_start"), thinks("d"), tool("m", "tell_user", { message: "Started" })];
	expect(ids(items)).toEqual(["u", "steps:a", "A", "B", "C", "m"]);
	expect(fold(items, true)[1]).toMatchObject({ thinking: "why a\n\nwhy b\n\nwhy c\n\nwhy d", thinkingMs: 4000, tools: [{ id: "t1" }, { id: "t2" }] });
	// No line before the first: it goes above. A message starts another list. Other conversations stay as they were.
	expect(ids([user, tool("A", "side_start"), thinks("b"), tool("B", "side_start")])).toEqual(["u", "steps:b", "A", "B"]);
	expect(ids([user, tool("A", "side_start"), tool("m", "tell_user", { message: "One" }), thinks("b"), tool("B", "side_start")])).toEqual(["u", "A", "m", "steps:b", "B"]);
	expect(ids(items, false)).toEqual(["u", "steps:a", "A", "steps:b", "B", "steps:c", "C", "steps:d", "m"]);

	// Followed live, with each thought streaming first and with no tell_user, it ends as it's drawn when opened.
	const live = [user, tool("A", "side_start"), thinks("b"), tool("B", "side_start"), thinks("c"), tool("t", "read"), tool("C", "side_start"), says("Both are going")];
	const view = new StepsView((all) => fold(all, true));
	let app = view.snapshot([]);
	const send = (event: Parameters<StepsView["events"]>[0][number]) => {
		for (const e of view.events([event])) {
			if (e.type === "item.removed") app = app.filter((i) => i.id !== e.itemId);
			else if (e.type === "item.updated") app = app.map((i) => (i.id === e.item.id ? e.item : i));
			else if (e.type === "item.replaced") app = app.map((i) => (i.id === e.oldId ? e.item : i));
			else if (e.type === "item.added") app.splice(e.before ? app.findIndex((i) => i.id === e.before) : app.length, 0, e.item);
		}
	};
	const soFar: TimelineItem[] = [];
	for (const item of live) {
		if (item.kind === "assistant") {
			send({ type: "item.added", item: { ...item, status: "streaming" } });
			expect(app).toEqual(fold([...soFar, { ...item, status: "streaming" }], true));
			send({ type: "item.updated", item });
		} else send({ type: "item.added", item });
		soFar.push(item);
		expect(app).toEqual(fold(soFar, true));
	}
	expect(app.map((i) => i.id)).toEqual(["u", "steps:b", "A", "B", "C", "Both are going"]);
});

test("what you read: tell_user is a message and the rest folds; a turn that told you nothing shows its last text", async () => {
	const at = "2026-12-25T10:00:00Z";
	const user = (id: string, text: string) => ({ kind: "user", id, at, text }) as TimelineItem;
	const says = (id: string, text: string, status = "done") => ({ kind: "assistant", id, at, status, parts: [{ type: "text", text }] }) as TimelineItem;
	const tool = (id: string, name: string, args: object = {}, status = "done") => ({ kind: "tool", id, at, callId: id, tool: name, args, status }) as TimelineItem;
	const shown = (items: TimelineItem[], coordinator = true) => fold(items, coordinator).map((i) => (i.kind === "assistant" ? i.parts.filter((p) => p.type === "text").map((p) => p.text).join("") : i.kind));

	expect(shown([user("u", "hi"), says("a", "Looking"), tool("t", "read"), tool("m", "tell_user", { message: "Done: PDF works" }), says("b", "Told them")])).toEqual(["user", "steps", "Done: PDF works"]);
	// After its message: nothing while it only thinks or closes the turn; its line once it does something else.
	expect(shown([user("u", "hi"), tool("m", "tell_user", { message: "Yes" }), says("b", "ok", "streaming")])).toEqual(["user", "Yes"]);
	expect(shown([user("u", "hi"), tool("m", "tell_user", { message: "Yes" }), says("b", "ok"), tool("t", "read"), says("c", "ok")])).toEqual(["user", "Yes", "steps"]);
	expect(shown([user("u", "hi"), tool("m", "tell_user", { message: "Yes" }), says("b", "Lost", "error")])).toEqual(["user", "Yes", "Lost"]);
	expect(shown([user("u", "hi"), says("a", "Looking"), tool("t", "read"), says("b", "It's 3")])).toEqual(["user", "steps", "It's 3"]);
	expect(shown([user("u", "[Side] “A” (s) finished."), tool("t", "side_read"), says("b", "Nothing new")])).toEqual(["user", "steps", "Nothing new"]);
	// Only that threads need you, which their cards and Threads say: its words about it fold (2026-12-28).
	const needs = "[Side] “A” (s) needs the user: it asked them a question there: “Which?”.";
	expect(shown([user("u", needs), says("b", "Nothing new")])).toEqual(["user", "steps"]);
	expect(shown([user("u", needs), tool("m", "tell_user", { message: "I'd pick PDF" }), says("b", "ok")])).toEqual(["user", "I'd pick PDF"]);
	expect(shown([user("u", needs), says("b", "Lost", "error")])).toEqual(["user", "Lost"]);
	expect(shown([user("u", `${needs}\n\n[Side] “B” (s2) finished.\n\n> Done`), says("b", "B is done")])).toEqual(["user", "B is done"]);
	// Errors show whatever the turn; an answer that isn't the coordinator's any more reads as it was, with its messages.
	expect(shown([user("u", "[Side] “A” (s) finished."), says("b", "Lost", "error")])).toEqual(["user", "Lost"]);
	expect(shown([user("u", "hi"), says("a", "Looking"), tool("t", "read"), says("b", "It's 3")], false)).toEqual(["user", "Looking", "steps", "It's 3"]);
	expect(shown([user("u", "hi"), tool("m", "tell_user", { message: "Yes" }), says("b", "ok")], false)).toEqual(["user", "Yes"]);
	expect(shown([user("u", "hi"), tool("m", "tell_user", { message: "Yes" }, "error"), says("b", "Hm")])).toEqual(["user", "steps", "Hm"]);
	// The same copy each time, so nothing is sent again.
	const items = [user("u", "hi"), tool("m", "tell_user", { message: "Yes" })];
	expect(fold(items, true)[1]).toBe(fold(items, true)[1]);

	// Live, through a folded subscription, and found by search and by other conversations.
	const ctx = await Ctx.start();
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	await ctx.ask(ref, `Status?\n${call("tell_user", { message: "Everything zebra is ready" })}`);
	const folded = ((await ctx.client.call("sessions.open", { ref, fold: true })) as { items: Item[] }).items;
	expect(folded.filter((i) => i.kind === "assistant").map((i) => i.parts!.map((p) => p.text).join(""))).toEqual(["Everything zebra is ready"]);
	const found = (await ctx.client.call("search.query", { query: "zebra" }).catch(() => undefined)) as object | undefined;
	if (found) expect(JSON.stringify(found)).toContain(ref.id);
}, 60_000);

test("the prompt lists closed requests in a line, deleted threads, and the rule for asking first only when it's on", () => {
	const r = (id: string, state: CoordinatorRequest["state"], threads: string[] = []): CoordinatorRequest => ({ id, words: `words of ${id}`, at: "2026-12-25T10:00:00Z", state, threads, decisions: [], ...(state === "open" ? {} : { closedAt: `2026-12-25T10:${id.slice(1).padStart(2, "0")}:00Z` }) });
	const many = Array.from({ length: 14 }, (_, i) => r(`r${i + 1}`, "done"));
	const text = coordinatorPrompt([...many, r("r20", "open", ["gone", "s1"])], [{ id: "s1", title: "One", state: "working", line: "running tests" }, { id: "s2", title: "Two", state: "proposed" }], false);
	expect(text.match(/ done: /g)).toHaveLength(10);
	expect(text).not.toContain("r4 done");
	expect(text).toContain("thread gone: deleted");
	expect(text).toContain("thread s1: One · working · running tests");
	expect(text).toContain("outside those requests:\n- s2: Two · proposed");
	expect(text).not.toContain("asked before threads start");
});

test("a finished thread says how many files it changed, all committed on its branch; Merge brings in all of them", async () => {
	const ctx = await Ctx.start(60_000);
	const { id, path } = await ctx.project();
	const ref = await ctx.add(id);
	const work = `${bash("echo one > one.txt && git add -A && git -c user.name=T -c user.email=t@t commit -qm one")}\n${bash("echo two > two.txt && echo more >> README.md")}`;
	await ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("Writes", work)}\n${start("Reads", bash("cat README.md"))}`);
	const threads = await until(() => ctx.threads(ref), (t) => t.length === 2 && t.every((x) => x.side!.state === "done"));
	const writes = threads.find((t) => t.title === "Writes")!;
	expect(writes.side!.files).toBe(3);
	expect(writes.side!.paths!.toSorted()).toEqual(["README.md", "one.txt", "two.txt"]);
	// What it left uncommitted is on its branch once its turn ends, so the coordinator's diff of it has everything.
	const sh = (...args: string[]) => execFileSync("git", args, { cwd: path, encoding: "utf8" });
	expect(execFileSync("git", ["status", "--porcelain"], { cwd: writes.cwd!, encoding: "utf8" })).toBe("");
	expect(sh("diff", "--name-only", `${writes.worktree!.base}...${writes.worktree!.branch}`).split("\n").filter(Boolean).toSorted()).toEqual(["README.md", "one.txt", "two.txt"]);
	expect(sh("log", "--format=%s", writes.worktree!.branch, "-1")).toBe("Writes\n");
	const reads = threads.find((t) => t.title === "Reads")!;
	expect(reads.side!.files).toBe(0);
	expect(reads.side!.paths).toBeUndefined();
	// The coordinator says it checked it, and how; there's nothing to check in one that only read.
	let said = await ctx.ask(ref, call("side_checked", { id: writes.ref.id, how: "Read the diff" }));
	expect(last(said, "side_checked").status).toBe("done");
	said = await ctx.ask(ref, `Both\n${call("side_checked", { id: reads.ref.id, how: "Read it" })}`);
	expect(last(said, "side_checked")).toMatchObject({ status: "error", output: expect.stringContaining("no changes") });
	expect((await ctx.threads(ref)).map((t) => t.side!.checked).filter(Boolean)).toEqual(["Read the diff"]);
	// Git can't say (its base is gone): that isn't none.
	const inside = ctx.engine.sessions.children["host"].get(reads.ref.id)!;
	const base = inside.worktree!.base;
	inside.worktree!.base = "gone";
	await ctx.ask(reads.ref, "And now?");
	await until(() => ctx.threads(ref), (t) => t.find((x) => x.title === "Reads")!.side!.state === "done" && t.find((x) => x.title === "Reads")!.side!.files === undefined);
	inside.worktree!.base = base;
	// The project moved on meanwhile: that isn't the thread's.
	writeFileSync(join(path, "mine.txt"), "mine\n");
	execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", "add", "-A"], { cwd: path });
	execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", "commit", "-qm", "mine"], { cwd: path });
	await ctx.ask(writes.ref, "Anything else?");
	await until(() => ctx.threads(ref), (t) => t.find((x) => x.title === "Writes")!.side!.files === 3);
	// It worked again: what was checked isn't this.
	expect((await ctx.threads(ref)).find((t) => t.title === "Writes")!.side!.checked).toBeUndefined();
	const { subscriptionId } = (await ctx.client.call("sessions.subscribe", { ref: writes.ref })) as { subscriptionId: string };
	await ctx.client.call("sessions.finish", { ref: writes.ref, action: "merge" });
	// What was showing it goes on with it in the project folder: all it said, then what comes next.
	const seen = (text: string) => (n: { subscriptionId: string; events: { type: string }[] }) => n.subscriptionId === subscriptionId && n.events.some((e) => e.type === "resnapshot" && JSON.stringify(e).includes(text));
	await ctx.client.waitFor(seen("Anything else?"));
	const before = ctx.client.events.length;
	await ctx.ask(writes.ref, "Still there?");
	await until(async () => ctx.client.events.slice(before), (all) => all.some((n) => n.subscriptionId === subscriptionId && JSON.stringify(n.events).includes("Still there?")));
	expect(readFileSync(join(path, "one.txt"), "utf8")).toBe("one\n");
	expect(readFileSync(join(path, "two.txt"), "utf8")).toBe("two\n");
	expect(readFileSync(join(path, "README.md"), "utf8")).toContain("more");
	const merged = (await ctx.threads(ref)).find((t) => t.title === "Writes")!;
	expect(merged).toMatchObject({ worktree: { finished: "merged" }, side: { state: "done" } });
	expect(merged.side!.files).toBeUndefined();
	expect(merged.side!.paths).toBeUndefined();
}, 60_000);

test("a report that waits while the coordinator works isn't yours to edit or lose: not with Remove, nor with Stop", async () => {
	const ctx = await Ctx.start(100);
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	const queue = async () => ((await ctx.client.call("sessions.open", { ref })) as { state: { queue: { id: string; note?: string; text?: string }[] } }).state.queue;
	await ctx.say(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("Help", "one")}\n${bash("sleep 20")}`);
	const [report] = await until(queue, (q) => q.length === 1);
	expect(report!.note).toBe("“Help” finished");
	await expect(ctx.client.call("sessions.queue.remove", { ref, queueId: report!.id })).rejects.toThrow(/report/);
	// Yours, beside it, is yours to take back; the report stays.
	await ctx.say(ref, "And this");
	const mine = (await until(queue, (q) => q.length === 2)).find((q) => q.text === "And this")!;
	expect(mine.note).toBeUndefined();
	await ctx.client.call("sessions.queue.remove", { ref, queueId: mine.id });
	expect((await until(queue, (q) => q.length === 1))[0]!.note).toBe("“Help” finished");
	await ctx.client.call("sessions.abort", { ref });
	const items = await until(() => ctx.items(ref), (xs) => xs.some((i) => i.kind === "system" && i.text?.includes("“Help” finished")));
	expect(items.some((i) => i.text?.includes("Not sent"))).toBe(false);
	expect(await queue()).toEqual([]);
	expect(await ctx.reports(ref)).toEqual([]);
}, 60_000);

test("a thread that ended without its changes counted is counted when the engine starts", async () => {
	const ctx = await Ctx.start(60_000);
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	await ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("Writes", bash("echo one > one.txt"))}`);
	const [writes] = await until(() => ctx.threads(ref), (t) => t.length === 1 && t[0]!.side!.state === "done");
	expect(writes!.side!.files).toBe(1);
	// As one from before Piopio counted.
	delete ctx.engine.sessions.children["host"].get(writes!.ref.id)!.side!.files;
	ctx.engine.sessions.children["host"].save();
	const next = await ctx.again(60_000);
	await until(() => next.threads(ref), (t) => t[0]!.side!.files === 1);
	// Counted before Piopio named the files (2026-12-28).
	delete next.engine.sessions.children["host"].get(writes!.ref.id)!.side!.paths;
	next.engine.sessions.children["host"].save();
	const third = await next.again(60_000);
	await until(() => third.threads(ref), (t) => t[0]!.side!.paths?.[0] === "one.txt");
}, 60_000);

test("a queued thread shows its brief and takes what you add; one that stopped goes on and reports, or is left", async () => {
	const ctx = await Ctx.start(100);
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	const resolve = (thread: Ref, action: string) => ctx.client.call("sessions.side.resolve", { ref: thread, action });
	await ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${[1, 2, 3, 4].map((n) => start(`T${n}`, bash("sleep 6"))).join("\n")}\n${start("Fifth", "The fifth")}\n${start("Sixth", "The sixth")}`);
	const named = async (title: string) => (await ctx.threads(ref)).find((t) => t.title === title)!;
	const fifth = await named("Fifth");
	expect(fifth.side).toMatchObject({ state: "queued", brief: "The fifth" });
	await ctx.say(fifth.ref, "And this");
	expect((await named("Fifth")).side).toMatchObject({ state: "queued", brief: "The fifth\n\nAnd this" });
	await resolve((await named("Sixth")).ref, "leave");
	expect((await named("Sixth")).side!.state).toBe("stopped");
	await expect(resolve((await named("T1")).ref, "continue")).rejects.toThrow(/isn't stopped/);
	await until(() => named("Fifth"), (t) => t.side!.state === "done");
	expect(ctx.turns.some((t) => t.text.startsWith("The fifth") && t.text.endsWith("And this"))).toBe(true);
	expect(ctx.turns.some((t) => t.text.startsWith("The sixth"))).toBe(false);

	// As a failed turn leaves it.
	const one = await named("T1");
	const entry = ctx.engine.sessions.children["host"].get(one.ref.id)!;
	entry.side!.state = "failed";
	const before = (await until(() => ctx.reports(ref), (r) => r.some((x) => x.includes("“Fifth”")))).length;
	await resolve(one.ref, "continue");
	await until(() => named("T1"), (t) => t.side!.state === "done");
	expect(ctx.turns.some((t) => t.text.startsWith("[Continue] Your last turn ended"))).toBe(true);
	await until(() => ctx.reports(ref), (r) => r.length > before && r.at(-1)!.includes("“T1”"));
	entry.side!.state = "failed";
	await resolve(one.ref, "leave");
	expect((await named("T1")).side!.state).toBe("stopped");
	await expect(resolve(ref, "leave")).rejects.toThrow(/coordinator's threads/);
}, 60_000);

// When a thread's plan or credits run out (docs/spec/62), that isn't its end while the list has something to do about it.
async function withList(next: object[]) {
	process.env.PIOPIO_FAKE_CLAUDE_CODE = "1";
	const ctx = await Ctx.start().finally(() => delete process.env.PIOPIO_FAKE_CLAUDE_CODE);
	const list = ctx.engine.hub.listModels.bind(ctx.engine.hub);
	// The scripted model is on a plan, and Claude Code on credits when a test says so.
	const paid = { claude: false };
	ctx.engine.hub.listModels = async (refresh) =>
		(await list(refresh)).map((m) => (m.provider === "faux" ? { ...m, billing: "ChatGPT subscription" } : paid.claude && m.provider === "claude-code" ? { ...m, billing: "Anthropic API billing" } : m));
	await ctx.client.call("settings.set", { models: { next } });
	const { id } = await ctx.project();
	const ref = await ctx.add(id);
	const go = () => ctx.ask(ref, `Go\n${call("request_add", { words: "Go" })}\n${start("Writes", "Out of credits")}`);
	const thread = async () => (await ctx.threads(ref))[0];
	return { ctx, ref, go, thread, paid };
}
const CLAUDE = { provider: "claude-code", id: "opus" };

test("a thread whose plan runs out and goes on with the next model reports once, when it's done", async () => {
	const { ctx, ref, go, thread } = await withList([CLAUDE]);
	const states: string[] = [];
	const set = ctx.engine.sessions.children["setChildState"].bind(ctx.engine.sessions.children);
	ctx.engine.sessions.children["setChildState"] = (child, state) => (states.push(state), set(child, state));
	await go();
	await until(thread, (t) => t?.side!.state === "done");
	await until(() => ctx.reports(ref), (r) => r.length > 0);
	await pause(800);
	expect(states).not.toContain("failed");
	const reports = await ctx.reports(ref);
	expect(reports).toHaveLength(1);
	expect(reports[0]).toContain("finished");
}, 60_000);

test("with nothing in the list, a thread whose plan runs out failed, as before", async () => {
	const { ctx, ref, go, thread } = await withList([]);
	await go();
	await until(thread, (t) => t?.side!.state === "failed");
	expect((await until(() => ctx.reports(ref), (r) => r.length === 1))[0]).toContain("failed");
}, 60_000);

test("a thread that asks before credits needs you; Wait keeps it working, and Not Now leaves it failed", async () => {
	const { ctx, ref, go, thread, paid } = await withList([CLAUDE]);
	paid.claude = true;
	await go();
	const t = (await until(thread, (x) => x?.side!.state === "needs_you"))!;
	const reports = await until(() => ctx.reports(ref), (r) => r.length === 1);
	expect(reports[0]).toMatch(/needs the user: .* ran out/);
	const asked = async () => ((await ctx.client.call("decisions.list", {})) as { decisions: { id: string; hash: string }[] }).decisions.find((d) => d.id === `interrupted:${t.ref.id}`);
	const d = (await until(asked, Boolean))!;
	await ctx.client.call("decisions.answer", { decision: d.id, answer: "wait", hash: d.hash });
	expect((await thread())!.side).toMatchObject({ state: "working", line: expect.stringMatching(/^Waiting for /) });
	await ctx.client.call("sessions.dismissInterruption", { ref: t.ref });
	await until(thread, (x) => x?.side!.state === "failed");
	expect((await until(() => ctx.reports(ref), (r) => r.length === 2))[1]).toContain("failed");
}, 60_000);

test("a thread waiting for its plan still works after a restart", async () => {
	// The only thing in the list is the one that ran out.
	const { ctx, go, thread } = await withList([{ provider: "faux", id: "faux-1" }]);
	await go();
	const t = (await until(thread, (x) => x?.side!.state === "working" && x.side!.line?.startsWith("Waiting for ") === true))!;
	const again = await ctx.again();
	expect((await again.sessions()).find((s) => s.ref.id === t.ref.id)!.side).toMatchObject({ state: "working" });
}, 60_000);

test("a conversation moved in is a thread for your first message there, reports; moved out, it's yours again", async () => {
	const ctx = await Ctx.start(100);
	const { id, path } = await ctx.project();
	const ref = await ctx.add(id);
	const mine = ((await ctx.client.call("sessions.create", { kind: "build", cwd: path, approvalMode: "full_auto" })) as { ref: Ref }).ref;
	await ctx.ask(mine, "Tidy the README");
	await expect(ctx.client.call("projects.coordinator.moveIn", { project: id, ref })).rejects.toThrow(/coordinator itself/);

	await ctx.client.call("projects.coordinator.moveIn", { project: id, ref: mine });
	const [thread] = await ctx.threads(ref);
	expect(thread).toMatchObject({ ref: mine, side: { how: "coordinator", state: "done" } });
	await expect(ctx.client.call("projects.coordinator.moveIn", { project: id, ref: mine })).rejects.toThrow(/already one of the coordinator's threads/);
	expect(await ctx.record(id)).toMatchObject([{ id: "r1", words: "Tidy the README", state: "open", threads: [mine.id], decisions: [expect.stringContaining("moved their conversation")] }]);
	// It isn't woken; its next turn's record has it.
	await pause(300);
	expect(await ctx.items(ref)).toEqual([]);
	await ctx.ask(ref, "What's going on?");
	expect(ctx.turns.at(-1)!.system).toMatch(new RegExp(`thread ${mine.id}: .* · done`));

	// A turn the coordinator starts there reports to it.
	await ctx.ask(ref, call("side_send", { id: mine.id, message: "Also the title" }));
	await until(() => ctx.reports(ref), (r) => r.some((x) => x.includes(`(${mine.id}) finished`)));

	await ctx.client.call("projects.coordinator.moveOut", { project: id, ref: mine });
	expect(await ctx.threads(ref)).toEqual([]);
	expect((await ctx.sessions()).find((s) => s.ref.id === mine.id)!.side).toBeUndefined();
	expect(await ctx.record(id)).toMatchObject([{ id: "r1", threads: [], decisions: [expect.any(String), expect.stringContaining("moved thread")] }]);
	await expect(ctx.client.call("projects.coordinator.moveOut", { project: id, ref: mine })).rejects.toThrow(/isn't one of this coordinator's threads/);
}, 60_000);
