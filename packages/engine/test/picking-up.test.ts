/**
 * Picking up after a stop (docs/spec/58): a turn the engine's stop cut goes on by itself at the next start, once, with
 * a note on the tool that got no result and then the messages that were queued (PU-1). One that stays (cut again after
 * going on, or while a call that acts outside ran) is Interrupted: Continue goes on, Dismiss gives the queued messages
 * back (PU-0).
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ContainerRef, SessionEvent, SessionSummary, Snapshot } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { actsOutside, staysAfterStop, TurnMarks } from "../src/sessions/turn-marks.js";
import { TestClient } from "./client.js";

type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];
type Answer = ReturnType<typeof fauxAssistantMessage>;

/** An engine on `home`; `answers` are the scripted model's, set before it starts (a cut turn goes on as it starts). */
async function start(home: string, answers: Answer[] = [], log: (line: string) => void = () => {}): Promise<Ctx> {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log });
	engine.hub.faux!.setResponses(answers);
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	const ctx = { engine, client };
	open.push(ctx);
	return ctx;
}

async function stop(ctx: Ctx): Promise<void> {
	open.splice(open.indexOf(ctx), 1);
	ctx.client.close();
	await ctx.engine.stop();
}

afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
	for (let i = 0; i < 200; i++) {
		const v = await read();
		if (ok(v)) return v;
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error("it didn't happen");
}

const summaryOf = async (ctx: Ctx, id: string) => ((await ctx.client.call("sessions.list", {})) as { sessions: SessionSummary[] }).sessions.find((s) => s.ref.id === id);
const snapshot = (ctx: Ctx, ref: ContainerRef) => ctx.client.call("sessions.open", { ref }) as Promise<Snapshot>;
const lines = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "user" ? [`> ${i.text}`] : i.kind === "assistant" ? [i.parts.map((p) => p.text).join("")] : []));
const settledWith = (ctx: Ctx, ref: ContainerRef, line: string) => until(() => snapshot(ctx, ref), (s) => s.state.status === "idle" && lines(s).includes(line));
/** A turn waiting for its OK on `npm test`: in Ask, a command asks first. */
const askNpmTest = () => fauxAssistantMessage([fauxToolCall("bash", { command: "npm test\necho done" })], { stopReason: "toolUse" });

/**
 * A Build session whose turn waits on a command, with a message queued behind it; then the engine stops. `continue`:
 * After a restart is set to Continue (§16), so it goes on by itself; otherwise it asks.
 */
async function cutTurn(home: string, afterRestart: "ask" | "continue" = "continue") {
	const a = await start(home, [askNpmTest()]);
	if (afterRestart === "continue") await a.client.call("settings.set", { afterRestart: "continue" });
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-pickup-project-")));
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "ask" });
	await a.client.call("sessions.submit", { ref, input: { text: "Run the tests" } });
	await until(() => snapshot(a, ref), (s) => s.state.status === "waiting_approval");
	await a.client.call("sessions.submit", { ref, input: { text: "Then update the changelog" }, whenBusy: "followUp" });
	await until(() => snapshot(a, ref), (s) => s.state.queue.length === 1);
	await stop(a);
	return ref as ContainerRef;
}

/** The cut turn was running `git push` (its call ran, it didn't wait for an OK): it may have happened. */
function cutDuringPush(home: string, id: string): void {
	const file = join(home, "turns.json");
	const marks = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, unknown>>;
	marks[id] = { ...marks[id], tool: "`git push`", outside: true };
	writeFileSync(file, JSON.stringify(marks));
}

const noteOf = (s: Snapshot) => lines(s).find((l) => l.startsWith("> [Continue] "));

test("by default your conversation asks after a restart; Always Continue sets it to go on by itself from then on", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home, "ask");
	const logged: string[] = [];
	const b = await start(home, [fauxAssistantMessage("Should not run by itself.")], (line) => logged.push(line));
	type D = { id: string; hash: string; title: string; line: string; answers: { id: string; phone: boolean }[] };
	const asked = await until(async () => ((await b.client.call("decisions.list", {})) as { decisions: D[] }).decisions.find((d) => d.id === `interrupted:${ref.id}`), (d) => Boolean(d));
	expect(asked!.title).toBe("Continue where it left off?");
	expect(asked!.line).toBe("It stopped while running “npm test”, when Piopio quit. 1 queued message waits.");
	// Not Now gives the queued message back to the composer: not from a glance.
	expect(asked!.answers).toEqual([{ id: "not_now", label: "Not Now", role: "deny", phone: false }, { id: "always", label: "Always Continue", role: "other", phone: false }, { id: "continue", label: "Continue", role: "allow", phone: true }]);
	expect(lines(await snapshot(b, ref))).not.toContain("Should not run by itself.");
	b.engine.hub.faux!.setResponses([fauxAssistantMessage("Ran them."), fauxAssistantMessage("Changelog updated.")]);
	expect(await b.client.call("decisions.answer", { decision: asked!.id, answer: "always", hash: asked!.hash })).toMatchObject({ result: "taken" });
	await settledWith(b, ref, "Changelog updated.");
	expect(((await b.client.call("settings.get", {})) as { afterRestart?: string }).afterRestart).toBe("continue");
	await until(async () => ((await b.client.call("decisions.list", {})) as { decisions: D[] }).decisions.some((d) => d.id === asked!.id), (there) => !there);
	// The engine's log tells the story (§17).
	expect(logged.filter((l) => /After the stop|asks before|After a restart is now|continues/.test(l))).toEqual([
		"After the stop (Piopio quit): 1 conversation was cut. After a restart: Ask.",
		"“Run the tests” asks before continuing.",
		"After a restart is now Continue on their own (Always Continue).",
		"“Run the tests” continues (Continue), then 1 queued.",
	]);
}, 30_000);

test("a turn cut by a stop goes on by itself at the next start, with what was queued after it", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	const b = await start(home, [fauxAssistantMessage("Checked: the tests hadn't run, so I ran them."), fauxAssistantMessage("Changelog updated.")]);
	const s = await settledWith(b, ref, "Changelog updated.");
	const said = lines(s);
	const note = noteOf(s)!;
	expect(note).toContain("Piopio quit in the middle of your last turn");
	expect(note).toContain("`npm test` was running and got no result");
	// The continuation, then what was queued, in that order.
	expect(said.slice(said.indexOf(note))).toEqual([note, "Checked: the tests hadn't run, so I ran them.", "> Then update the changelog", "Changelog updated."]);
	expect((await summaryOf(b, ref.id))!.interrupted).toBeUndefined();
	// Settled: nothing is marked, so the next stop cuts nothing.
	await stop(b);
	const c = await start(home);
	expect((await summaryOf(c, ref.id))!.interrupted).toBeUndefined();
}, 30_000);

test("a helper of the board that was removed doesn't go on by itself after a stop (docs/spec/61 CO16)", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	// As an engine that still had the board saved it.
	const file = enginePaths(home).catalogIndex;
	const saved = readFileSync(file, "utf8");
	const mark = (x: unknown): void => {
		if (!x || typeof x !== "object") return;
		if ((x as { ref?: ContainerRef }).ref?.id === ref.id) (x as { helper?: unknown }).helper = { project: "prj_x", kind: "build", taskId: "T1" };
		for (const v of Object.values(x)) mark(v);
	};
	const catalog = JSON.parse(saved) as unknown;
	mark(catalog);
	writeFileSync(file, JSON.stringify(catalog));
	const b = await start(home, [fauxAssistantMessage("Should not run by itself.")]);
	await until(() => summaryOf(b, ref.id), (x) => Boolean(x?.helper) && !x!.interrupted);
	await new Promise((r) => setTimeout(r, 500));
	const said = lines(await snapshot(b, ref));
	expect(said).not.toContain("Should not run by itself.");
	expect(said.some((l) => l.startsWith("> [Continue] "))).toBe(false);
}, 30_000);

test("cut again after going on by itself, it waits for Continue (PU5's once)", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	// It goes on, and asks for the same command again: then the engine stops a second time.
	const b = await start(home, [askNpmTest()]);
	await until(() => snapshot(b, ref), (s) => s.state.status === "waiting_approval" && Boolean(noteOf(s)));
	await stop(b);
	const c = await start(home, [fauxAssistantMessage("Should not run by itself.")]);
	await new Promise((r) => setTimeout(r, 500));
	const cut = (await summaryOf(c, ref.id))!.interrupted!;
	expect(cut).toMatchObject({ reason: "quit", continued: 1, tool: "`npm test`", queued: 1 });
	expect(staysAfterStop(cut)).toMatch(/cut again/);
	expect(lines(await snapshot(c, ref))).not.toContain("Should not run by itself.");
	// Your Continue goes on; then what was queued.
	c.engine.hub.faux!.setResponses([fauxAssistantMessage("Ran them this time."), fauxAssistantMessage("Changelog updated.")]);
	await c.client.call("sessions.continue", { ref });
	await settledWith(c, ref, "Changelog updated.");
	expect((await summaryOf(c, ref.id))!.interrupted).toBeUndefined();
}, 40_000);

test("cut while a push ran (a crash), it waits; Dismiss gives the queued message back unsent", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	cutDuringPush(home, ref.id);
	rmSync(join(home, "engine-exit.json"));
	const b = await start(home, [fauxAssistantMessage("Should not run by itself.")]);
	await new Promise((r) => setTimeout(r, 500));
	const cut = (await summaryOf(b, ref.id))!.interrupted!;
	expect(cut).toMatchObject({ reason: "crash", tool: "`git push`", outside: true });
	expect(staysAfterStop(cut)).toMatch(/may already have happened/);
	expect(await b.client.call("sessions.dismissInterruption", { ref })).toEqual({ queued: ["Then update the changelog"] });
	expect((await summaryOf(b, ref.id))!.interrupted).toBeUndefined();
	expect(lines(await snapshot(b, ref))).not.toContain("> Then update the changelog");
	await expect(b.client.call("sessions.continue", { ref })).rejects.toThrow(/wasn't interrupted/);
}, 30_000);

test("a message of yours on an Interrupted conversation ends the interruption, and what was queued follows it", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	cutDuringPush(home, ref.id);
	const b = await start(home);
	await until(() => summaryOf(b, ref.id), (s) => Boolean(s?.interrupted));
	b.engine.hub.faux!.setResponses([fauxAssistantMessage("Checked: the push went through."), fauxAssistantMessage("Changelog updated.")]);
	await b.client.call("sessions.submit", { ref, input: { text: "Did the push go through?" } });
	const s = await settledWith(b, ref, "Changelog updated.");
	expect(lines(s).slice(-4)).toEqual(["> Did the push go through?", "Checked: the push went through.", "> Then update the changelog", "Changelog updated."]);
	expect((await summaryOf(b, ref.id))!.interrupted).toBeUndefined();
}, 30_000);

test("a side conversation that won't go on by itself tells its parent, and needs you", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const a = await start(home, [askNpmTest()]);
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-pickup-project-")));
	const { ref: parent } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "ask" });
	const { ref: side } = (await a.client.call("sessions.side.start", { ref: parent, brief: "Run the tests", title: "Tests" })) as { ref: ContainerRef };
	await until(() => snapshot(a, side), (s) => s.state.status === "waiting_approval");
	await stop(a);
	cutDuringPush(home, side.id);
	const b = await start(home, [fauxAssistantMessage("I'll tell the user the push may have gone out.")]);
	const kid = await until(() => summaryOf(b, side.id), (s) => s?.side?.state === "needs_you");
	expect(kid!.interrupted).toMatchObject({ tool: "`git push`", outside: true });
	const said = lines(await settledWith(b, parent, "I'll tell the user the push may have gone out."));
	expect(said).toContainEqual(expect.stringMatching(/^> \[Side\] “Tests” \(ses_\w+\) stopped in the middle when Piopio stopped, and won't go on by itself: `git push` was running and may already have happened/));
}, 30_000);

test("a side conversation still queued at the stop starts after the restart, once its parent has room", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	// Four answers long enough to still be streaming (the scripted model writes 40 tokens a second).
	const long = () => fauxAssistantMessage("Reading the tests one by one. ".repeat(400));
	const a = await start(home, [long(), long(), long(), long()]);
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-pickup-project-")));
	const { ref: parent } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "ask" });
	const working: ContainerRef[] = [];
	for (const n of [1, 2, 3, 4]) working.push(((await a.client.call("sessions.side.start", { ref: parent, brief: `Run the tests ${n}`, title: `Tests ${n}` })) as { ref: ContainerRef }).ref);
	for (const ref of working) await until(() => summaryOf(a, ref.id), (s) => s?.side?.state === "working");
	// A fifth waits for room (four at once).
	const { ref: queued } = (await a.client.call("sessions.side.start", { ref: parent, brief: "Write the changelog", title: "Changelog" })) as { ref: ContainerRef };
	expect((await summaryOf(a, queued.id))!.side!.state).toBe("queued");
	await stop(a);
	// The four were cut during a push: they wait for the user, and the fifth has room.
	for (const ref of working) cutDuringPush(home, ref.id);
	const b = await start(home, Array.from({ length: 8 }, () => fauxAssistantMessage("Done.")));
	const kid = await until(() => summaryOf(b, queued.id), (s) => s?.side?.state === "done");
	expect(kid!.interrupted).toBeUndefined();
	expect(lines(await snapshot(b, queued))[0]).toMatch(/^> Write the changelog\n/);
	for (const ref of working) expect((await summaryOf(b, ref.id))!.side!.state).toBe("needs_you");
}, 40_000);

test("acts outside: pushes, pull requests, publishes, deploys, posts and unknown tools; not reading or editing", () => {
	const bash = (command: string) => actsOutside("bash", { command });
	for (const c of ["git push origin main", "npm test && git push", "gh pr create --fill", "gh pr merge 12", "pnpm publish", "wrangler deploy", "curl -X POST https://example.com/hook", "curl -d 'a=1' https://example.com", "osascript -e 'tell app \"Mail\" to send'"]) expect(bash(c), c).toBe(true);
	for (const c of ["npm test", "git status", "git commit -m 'x'", "gh pr view 12", "curl https://example.com", "ls -la"]) expect(bash(c), c).toBe(false);
	expect(actsOutside("mail_send", {})).toBe(true);
	expect(actsOutside("browser_click", {})).toBe(true);
	expect(actsOutside("linear_create_issue", {})).toBe(true);
	for (const t of ["read", "edit", "write", "grep", "web_fetch", "task", "side_start", "mail_draft"]) expect(actsOutside(t, {}), t).toBe(false);
});

test("marks: a turn is marked from its start to its end, with the tool running, whether it acts outside, and the queue", () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-marks-"));
	let now = Date.parse("2026-12-19T10:00:00Z");
	const marks = new TurnMarks(home, () => new Date(now));
	const state = (status: "running" | "idle" | "waiting_approval", queue: { id: string; mode: "followUp" | "steer"; text?: string }[] = []): SessionEvent =>
		({ type: "state", state: { status, queue, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 } } }) as unknown as SessionEvent;
	const tool = (status: string, command: string): SessionEvent => ({ type: "item.added", item: { kind: "tool", id: "t", at: "", callId: "c", tool: "bash", args: { command }, status } }) as unknown as SessionEvent;

	marks.observe("a", [state("running")]);
	now += 60_000;
	marks.observe("a", [tool("running", "sleep 1")]);
	marks.observe("b", [state("running")]);
	marks.observe("b", [state("idle")]);
	marks.observe("c", [state("idle", [{ id: "w", mode: "followUp", text: "after Setup" }])]);
	marks.observe("d", [state("running")]);
	marks.forget("d");
	// A push waiting for its OK hasn't happened; one that ran may have.
	marks.observe("p", [state("waiting_approval"), tool("pending_approval", "git push")]);
	marks.observe("q", [state("running"), tool("running", "git push")]);
	// The next turn of "r" goes on by itself: its mark counts it.
	marks.continuing("r", 1);
	marks.observe("r", [state("running")]);
	const cuts = new TurnMarks(home).recover();
	expect([...cuts.keys()].sort()).toEqual(["a", "c", "p", "q", "r"]);
	expect(cuts.get("a")!.interrupted).toEqual({ at: "2026-12-19T10:01:00.000Z", reason: "crash", startedAt: "2026-12-19T10:00:00.000Z", running: true, tool: "`sleep 1`" });
	expect(cuts.get("c")).toEqual({ interrupted: expect.objectContaining({ running: false, queued: 1 }), queued: [{ text: "after Setup", mode: "followUp" }] });
	expect(cuts.get("p")!.interrupted.outside).toBeUndefined();
	expect(cuts.get("q")!.interrupted.outside).toBe(true);
	expect(cuts.get("r")!.interrupted.continued).toBe(1);
	expect(staysAfterStop(cuts.get("a")!.interrupted)).toBeUndefined();
	// Read once.
	expect(new TurnMarks(home).recover().size).toBe(0);

	// A clean stop freezes the marks: closing the conversation afterwards isn't the turn ending.
	const again = new TurnMarks(home, () => new Date(now));
	again.observe("e", [state("running"), tool("running", "make")]);
	again.stopping();
	again.observe("e", [tool("interrupted", "make"), state("idle")]);
	expect(new TurnMarks(home).recover().get("e")!.interrupted).toMatchObject({ reason: "quit", tool: "`make`" });
});
