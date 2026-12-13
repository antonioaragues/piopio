import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AppUnavailable } from "@piopio/runtime";
import { AppServices } from "../src/app-services.js";
import { agentComputerCaller, codingComputerExtension, ComputerUse, computerCaller, type AgentComputerRequest, type ComputerAsk } from "../src/tools/computer-tools.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const store = (enabled = true) => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-computer-"));
	dirs.push(dir);
	const s = new ComputerUse(join(dir, "computer-use.json"));
	if (enabled) s.set({ enabled: true });
	return s;
};

type Call = { name: string; computer?: { apps: { id: string; level: string }[]; never: string[]; approved?: string } };

/** A fake Mac app: it needs `need` for `id` until the levels (or `approved`) it's sent allow it, then answers "done". */
function fakeApp(id: string, name: string, needFor: (c: Call) => "see" | "use" | "each" | "full" | "away" | undefined) {
	const calls: Call[] = [];
	const app = new AppServices();
	app.addToolServer(
		async (params) => {
			const c = params as unknown as Call;
			calls.push(c);
			const need = needFor(c);
			return need ? { ok: false, output: "", needsApp: { id, name, need } } : { ok: true, output: "done" };
		},
		{ computer: true },
	);
	return { app, calls };
}
const level = (c: Call, id: string) => c.computer?.apps.find((a) => a.id === id)?.level;
const RANK: Record<string, number> = { see: 0, ask: 1, use: 2, full: 3 };
/** What a real app would answer: the tool's need against the level it was sent. */
const realistic = (id: string, needs: "see" | "use") => (c: Call) => {
	const l = level(c, id);
	if (needs === "see") return l && l !== "blocked" ? undefined : "see";
	if (!l || l === "blocked" || RANK[l] < RANK.ask) return "use";
	if (l === "ask" && c.computer?.approved !== id) return "each";
	return undefined;
};

describe("computer use's grants (docs/spec/23 §4.4, 48)", () => {
	it("is off until you turn it on, and then nothing reaches the app", async () => {
		const s = store(false);
		expect(s.settings()).toMatchObject({ enabled: false, steps: 50, keepPictures: "conversation", browsersAct: false });
		const { app, calls } = fakeApp("com.bohemiancoding.sketch3", "Sketch", () => undefined);
		const r = await computerCaller(app, { kind: "thread", id: "t1" }, s)("computer_apps", {});
		expect(r).toMatchObject({ isError: true, text: expect.stringContaining("Settings › Tools › Computer use") });
		expect(calls).toHaveLength(0);
	});

	it("caps terminals at asking every time and browsers at looking; never-list apps refuse a level", () => {
		const s = store();
		s.setApp("com.apple.Terminal", "Terminal", "full");
		s.setApp("com.apple.Safari", "Safari", "use");
		s.setApp("com.bohemiancoding.sketch3", "Sketch", "use");
		expect(s.levelsFor("t1")).toEqual(expect.arrayContaining([{ id: "com.apple.Terminal", level: "ask" }, { id: "com.apple.Safari", level: "see" }, { id: "com.bohemiancoding.sketch3", level: "use" }]));
		expect(() => s.setApp("com.apple.keychainaccess", "Keychain Access", "see")).toThrow(/never/);
		expect(() => s.setApp("app.piopio", "Piopio", "use")).toThrow(/never/);
	});

	it("lets browsers act only when Settings says so", () => {
		const s = store();
		s.grant("t1", "com.google.Chrome", "use");
		expect(s.levelsFor("t1")).toEqual([{ id: "com.google.Chrome", level: "see" }]);
		s.set({ browsersAct: true });
		expect(s.levelsFor("t1")).toEqual([{ id: "com.google.Chrome", level: "use" }]);
	});

	it("keeps a conversation's grant to that conversation, and a block in Settings wins over it", () => {
		const s = store();
		s.grant("t1", "com.apple.iWork.Numbers", "use");
		expect(s.levelsFor("t1")).toEqual([{ id: "com.apple.iWork.Numbers", level: "use" }]);
		expect(s.levelsFor("t2")).toEqual([]);
		s.setApp("com.apple.iWork.Numbers", "Numbers", "blocked");
		expect(s.levelsFor("t1")).toEqual([{ id: "com.apple.iWork.Numbers", level: "blocked" }]);
		expect(s.blocked("com.apple.iWork.Numbers")).toBe(true);
	});
});

describe("asking for an app (23 §4.4, Options.html ①)", () => {
	const ref = { kind: "thread" as const, id: "t1" };

	it("asks the first time, then remembers it for this conversation only", async () => {
		const s = store();
		const { app, calls } = fakeApp("com.bohemiancoding.sketch3", "Sketch", realistic("com.bohemiancoding.sketch3", "see"));
		const asked: string[] = [];
		const ask: ComputerAsk = async (r) => (asked.push(r.title), { approved: true });
		const call = computerCaller(app, ref, s);
		expect(await call("computer_see", { app: "Sketch" }, ask)).toMatchObject({ text: "done" });
		expect(await call("computer_see", { app: "Sketch" }, ask)).toMatchObject({ text: "done" });
		expect(asked).toEqual(["Let Piopio see Sketch?"]);
		expect(calls).toHaveLength(3);
		expect(calls[0].computer?.never).toContain("com.apple.keychainaccess");
		expect(s.settings().apps).toEqual([]);
	});

	it("keeps Always in Settings", async () => {
		const s = store();
		const { app } = fakeApp("com.bohemiancoding.sketch3", "Sketch", realistic("com.bohemiancoding.sketch3", "use"));
		await computerCaller(app, ref, s)("computer_press", { app: "Sketch", ref: "b4" }, async () => ({ approved: true, always: true }));
		expect(s.settings().apps).toEqual([{ id: "com.bohemiancoding.sketch3", name: "Sketch", level: "use" }]);
	});

	it("does nothing when the user says no, and says not to try another way", async () => {
		const s = store();
		const { app, calls } = fakeApp("com.bohemiancoding.sketch3", "Sketch", realistic("com.bohemiancoding.sketch3", "use"));
		const r = await computerCaller(app, ref, s)("computer_press", { app: "Sketch", ref: "b4" }, async () => ({ approved: false }));
		expect(r).toMatchObject({ isError: true, text: expect.stringContaining("Don't try another way") });
		expect(calls).toHaveLength(1);
	});

	it("a terminal asks for the app, then for the action itself, which is approved for that call only", async () => {
		const s = store();
		const { app, calls } = fakeApp("com.apple.Terminal", "Terminal", realistic("com.apple.Terminal", "use"));
		const asked: { title: string; canAlways: boolean }[] = [];
		const ask: ComputerAsk = async (r) => (asked.push({ title: r.title, canAlways: r.canAlways }), { approved: true, always: true });
		expect(await computerCaller(app, ref, s)("computer_type", { app: "Terminal", text: "ls" }, ask)).toMatchObject({ text: "done" });
		expect(asked).toEqual([
			{ title: "Let Piopio use Terminal?", canAlways: true },
			{ title: "Terminal: type?", canAlways: false },
		]);
		expect(calls.at(-1)?.computer?.approved).toBe("com.apple.Terminal");
		// "Always" was kept, but capped: a terminal stays at asking every time.
		expect(s.settings().apps).toEqual([{ id: "com.apple.Terminal", name: "Terminal", level: "ask" }]);
	});

	it("asks about a risky press in the app's own words, for that call only", async () => {
		const s = store();
		s.grant("t1", "com.apple.Notes", "use");
		const calls: Call[] = [];
		const app = new AppServices();
		app.addToolServer(async (params) => {
			const c = params as unknown as Call;
			calls.push(c);
			return c.computer?.approved === "com.apple.Notes" ? { ok: true, output: "Pressed “Delete”" } : { ok: false, output: "", needsApp: { id: "com.apple.Notes", name: "Notas", need: "each" as const, detail: "press “Delete” in “Delete note?”" } };
		}, { computer: true });
		const asked: string[] = [];
		const r = await computerCaller(app, ref, s)("computer_press", { app: "Notes", ref: "b9" }, async (q) => (asked.push(q.title), { approved: true, always: true }));
		expect(r).toMatchObject({ text: "Pressed “Delete”" });
		expect(asked).toEqual(["Notas: press “Delete” in “Delete note?”?"]);
		// Approving one risky press doesn't change the app's level.
		expect(s.settings().apps).toEqual([]);
		expect(s.levelsFor("t1")).toEqual([{ id: "com.apple.Notes", level: "use" }]);
	});

	it("asks once per app where the conversation can act: using it covers seeing it", async () => {
		const s = store();
		const { app } = fakeApp("com.apple.Notes", "Notas", (c) => {
			const l = level(c, "com.apple.Notes");
			return l ? (l === "see" ? "use" : undefined) : "see";
		});
		const asked: string[] = [];
		const call = computerCaller(app, ref, s, { acting: () => true });
		const ask: ComputerAsk = async (r) => (asked.push(r.title), { approved: true });
		expect(await call("computer_see", { app: "Notes" }, ask)).toMatchObject({ text: "done" });
		expect(await call("computer_press", { app: "Notes", ref: "b4" }, ask)).toMatchObject({ text: "done" });
		expect(asked).toEqual(["Let Piopio use Notas?"]);
		// A browser is still only asked to be seen.
		const { app: safari } = fakeApp("com.apple.Safari", "Safari", (c) => (level(c, "com.apple.Safari") ? undefined : "see"));
		const titles: string[] = [];
		await computerCaller(safari, ref, s, { acting: () => true })("computer_see", { app: "Safari" }, async (r) => (titles.push(r.title), { approved: true }));
		expect(titles).toEqual(["Let Piopio see Safari?"]);
	});

	it("refuses acting in a browser without asking, and points to Piopio's own browser", async () => {
		const s = store();
		const { app } = fakeApp("com.apple.Safari", "Safari", () => "use");
		let asked = false;
		const r = await computerCaller(app, ref, s)("computer_press", { app: "Safari", ref: "b1" }, async () => ((asked = true), { approved: true }));
		expect(r).toMatchObject({ isError: true, text: expect.stringContaining("browser_open") });
		expect(asked).toBe(false);
	});

	it("says so when the app isn't there to run it", async () => {
		const s = store();
		const app = new AppServices();
		app.addToolServer(async () => {
			throw new AppUnavailable("closed");
		}, { computer: true });
		expect(await computerCaller(app, ref, s)("computer_apps", {})).toMatchObject({ isError: true, text: expect.stringContaining("isn't open") });
		// A client that didn't say `computer` isn't asked at all.
		const other = new AppServices();
		other.addToolServer(async () => ({ ok: true, output: "browser" }), { browser: true });
		expect(await computerCaller(other, ref, s)("computer_apps", {})).toMatchObject({ isError: true });
	});
});

describe("the tools the model gets (23 §3)", () => {
	type Tool = { name: string; execute: (id: string, params: unknown, signal?: AbortSignal) => Promise<{ content: { text?: string }[]; isError?: boolean }> };
	const load = (acting: boolean, steps = 50) => {
		const tools: Tool[] = [];
		const on: Record<string, (e: unknown) => unknown> = {};
		const pi = { on: (name: string, fn: (e: unknown) => unknown) => void (on[name] = fn), registerTool: (t: Tool) => void tools.push(t) };
		const s = store();
		s.grant("t1", "com.bohemiancoding.sketch3", "use");
		const { app } = fakeApp("com.bohemiancoding.sketch3", "Sketch", () => undefined);
		codingComputerExtension(computerCaller(app, { kind: "thread", id: "t1" }, s), undefined, { acting, steps: () => steps })(pi as never);
		return { tools, on };
	};

	it("before answering, shows the model the app it changed and asks it to check, twice at most", async () => {
		const { tools, on } = load(true);
		const press = tools.find((t) => t.name === "computer_press")!;
		const settle = on.agent_before_settle as (e: unknown) => Promise<{ entries: { type: string; content: { type: string; text?: string }[] }[]; continue: boolean } | undefined>;
		on.before_agent_start?.({ systemPromptOptions: { sections: {} } });
		// Nothing done in an app: nothing to check.
		expect(await settle({ entries: [] })).toBeUndefined();
		await press.execute("c1", { app: "Sketch", ref: "b1" });
		const first = await settle({ entries: [] });
		expect(first?.continue).toBe(true);
		const check = first!.entries[0];
		expect(check.type).toBe("custom_message");
		expect(check.content[0].text).toContain("check your work");
		expect(check.content[1].text).toContain("Sketch as it is now");
		// Checked, and nothing done since: it answers.
		expect(await settle({ entries: [] })).toBeUndefined();
		// A fix, then one more check, then no more.
		await press.execute("c2", { app: "Sketch", ref: "b1" });
		expect((await settle({ entries: [] }))?.continue).toBe(true);
		await press.execute("c3", { app: "Sketch", ref: "b1" });
		expect(await settle({ entries: [] })).toBeUndefined();
	});

	it("doesn't check what the model already looked at after its last action", async () => {
		const { tools, on } = load(true);
		const press = tools.find((t) => t.name === "computer_press")!;
		const see = tools.find((t) => t.name === "computer_see")!;
		const settle = on.agent_before_settle as (e: unknown) => Promise<unknown>;
		on.before_agent_start?.({ systemPromptOptions: { sections: {} } });
		await press.execute("c1", { app: "Sketch", ref: "b1" });
		await see.execute("c2", { app: "Sketch", image: true });
		expect(await settle({ entries: [] })).toBeUndefined();
		// A look without a picture doesn't count.
		await press.execute("c3", { app: "Sketch", ref: "b1" });
		await see.execute("c4", { app: "Sketch" });
		expect(await settle({ entries: [] })).toBeDefined();
	});

	it("off in Settings, it offers no tools, only where to turn it on", () => {
		const tools: { name: string }[] = [];
		const on: Record<string, (e: unknown) => unknown> = {};
		const pi = { on: (name: string, fn: (e: unknown) => unknown) => void (on[name] = fn), registerTool: (t: { name: string }) => void tools.push(t) };
		const s = store(false);
		codingComputerExtension(computerCaller(new AppServices(), { kind: "thread", id: "t1" }, s), undefined, { acting: true, steps: () => 50, enabled: () => s.enabled })(pi as never);
		expect(tools).toEqual([]);
		const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
		on.before_agent_start?.(event);
		expect(event.systemPromptOptions.sections.computer).toContain("Settings › Tools › Computer use");
	});

	it("only looks until the app can act (U2)", () => {
		expect(load(false).tools.map((t) => t.name)).toEqual(["computer_apps", "computer_see", "computer_find", "computer_wait"]);
		expect(load(true).tools.map((t) => t.name)).toContain("computer_press");
	});

	it("stops after the step budget, and starts counting again next turn", async () => {
		const { tools, on } = load(true, 2);
		const press = tools.find((t) => t.name === "computer_press")!;
		const see = tools.find((t) => t.name === "computer_see")!;
		on.before_agent_start?.({ systemPromptOptions: { sections: {} } });
		expect((await press.execute("c1", { app: "Sketch", ref: "b1" })).isError).toBeFalsy();
		expect((await see.execute("c2", { app: "Sketch" })).isError).toBeFalsy();
		expect((await press.execute("c3", { app: "Sketch", ref: "b1" })).isError).toBeFalsy();
		const over = await press.execute("c4", { app: "Sketch", ref: "b1" });
		expect(over).toMatchObject({ isError: true });
		expect(over.content[0].text).toContain("2 actions");
		on.before_agent_start?.({ systemPromptOptions: { sections: {} } });
		expect((await press.execute("c5", { app: "Sketch", ref: "b1" })).isError).toBeFalsy();
	});
});

describe("agents use apps (docs/spec/23 U4)", () => {
	const ref = { kind: "agent" as const, id: "invoices" };
	const numbers = "com.apple.iWork.Numbers";

	it("runs its Setup's apps at their level without asking, and asks the owner for the rest", async () => {
		const s = store();
		const { app, calls } = fakeApp(numbers, "Numbers", (c) => (c.computer?.approved === numbers || level(c, numbers) === "use" ? undefined : "use"));
		const asked: AgentComputerRequest[] = [];
		const ask = async (r: AgentComputerRequest) => (asked.push(r), { approved: true });
		const allowed = agentComputerCaller(app, ref, s, () => ({ use: "allowed", apps: [{ id: numbers, name: "Numbers", level: "use" }] }));
		expect(await allowed("computer_press", { app: "Numbers", ref: "b1" }, ask)).toMatchObject({ text: "done" });
		expect(asked).toEqual([]);
		const asks = agentComputerCaller(app, ref, s, () => ({ use: "asks" }));
		expect(await asks("computer_press", { app: "Numbers", ref: "b1" }, ask)).toMatchObject({ text: "done" });
		expect(asked).toEqual([{ id: numbers, name: "Numbers", need: "use" }]);
		expect(calls.at(-1)?.computer?.approved).toBe(numbers);
		// The owner's answer is the agent's: nothing goes in your conversations' grants or Settings.
		expect(s.levelsFor("invoices")).toEqual([]);
		expect(s.settings().apps).toEqual([]);
	});

	it("asks once per app, and the owner's Allow covers the task for an hour (Pinpin asked 86 times)", async () => {
		const s = store();
		let t = 0;
		const { app } = fakeApp(numbers, "Numbers", (c) => (c.computer?.approved === numbers || level(c, numbers) === "use" ? undefined : level(c, numbers) ? undefined : "see"));
		const asked: AgentComputerRequest[] = [];
		const call = agentComputerCaller(app, ref, s, () => ({ use: "asks" }), () => t);
		const ask = async (r: AgentComputerRequest) => (asked.push(r), { approved: true });
		await call("computer_see", { app: "Numbers" }, ask);
		await call("computer_press", { app: "Numbers", ref: "b1" }, ask);
		await call("computer_set", { app: "Numbers", ref: "t1", value: "x" }, ask);
		expect(asked).toEqual([{ id: numbers, name: "Numbers", need: "use" }]);
		t = 61 * 60_000;
		await call("computer_press", { app: "Numbers", ref: "b1" }, ask);
		expect(asked).toHaveLength(2);
	});

	it("is off unless its Setup turns it on, and a block in Settings wins over its Setup", async () => {
		const s = store();
		const { app } = fakeApp(numbers, "Numbers", (c) => (level(c, numbers) === "blocked" ? "use" : undefined));
		expect(await agentComputerCaller(app, ref, s, () => undefined)("computer_apps", {})).toMatchObject({ isError: true, text: expect.stringContaining("Setup") });
		s.setApp(numbers, "Numbers", "blocked");
		const r = await agentComputerCaller(app, ref, s, () => ({ use: "allowed", apps: [{ id: numbers, name: "Numbers", level: "use" }] }))("computer_press", { app: "Numbers", ref: "b1" }, async () => ({ approved: true }));
		expect(r).toMatchObject({ isError: true, text: expect.stringContaining("isn't available") });
	});

	it("waits for the owner when the Mac is locked or Piopio is closed, instead of failing (CU1)", async () => {
		const s = store();
		let locked = true;
		const { app } = fakeApp(numbers, "Numbers", () => (locked ? "away" : undefined));
		const asked: string[] = [];
		const call = agentComputerCaller(app, ref, s, () => ({ use: "allowed", apps: [{ id: numbers, name: "Numbers", level: "use" }] }));
		expect(await call("computer_press", { app: "Numbers", ref: "b1" }, async (r) => (asked.push(r.need), (locked = false), { approved: true }))).toMatchObject({ text: "done" });
		expect(asked).toEqual(["away"]);
		const closed = new AppServices();
		closed.addToolServer(async () => {
			throw new AppUnavailable("closed");
		}, { computer: true });
		const waits: AgentComputerRequest[] = [];
		const r = await agentComputerCaller(closed, ref, s, () => ({ use: "asks" }))("computer_see", { app: "Numbers" }, async (q) => (waits.push(q), { approved: false, reason: "waiting for the owner" }));
		expect(waits).toEqual([{ id: "Numbers", name: "Numbers", need: "away" }]);
		expect(r).toMatchObject({ isError: true });
	});
});

describe("the Mac app connecting (agents' tools follow it)", () => {
	it("says when a client starts or stops serving app tools, and whether it runs computer use", () => {
		const app = new AppServices();
		let changes = 0;
		app.onChange(() => changes++);
		expect(app.computer).toBe(false);
		const off = app.addToolServer(async () => ({ ok: true, output: "" }), { computer: true });
		expect(changes).toBe(1);
		expect(app.computer).toBe(true);
		off();
		expect(changes).toBe(2);
		expect(app.computer).toBe(false);
	});
});
