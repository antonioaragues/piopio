/**
 * Picking up after a stop (docs/spec/58 PU-0): a turn the engine's stop cut is Interrupted at the next start, with the
 * tool that got no result and the messages that were queued; Continue goes on from the cut, then sends them; Dismiss
 * gives them back.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { SessionEvent, SessionSummary, Snapshot } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TurnMarks } from "../src/sessions/turn-marks.js";
import { TestClient } from "./client.js";

type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];

async function start(home: string): Promise<Ctx> {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log: () => {} });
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
const lines = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "user" ? [`> ${i.text}`] : i.kind === "assistant" ? [i.parts.map((p) => p.text).join("")] : []));

/** A Build session whose turn waits on a command, with a message queued behind it; then the engine stops. */
async function cutTurn(home: string) {
	const a = await start(home);
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-pickup-project-")));
	const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "ask" });
	a.engine.hub.faux!.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "npm test\necho done" })], { stopReason: "toolUse" })]);
	await a.client.call("sessions.submit", { ref, input: { text: "Run the tests" } });
	await until(() => a.client.call("sessions.open", { ref }) as Promise<Snapshot>, (s) => s.state.status === "waiting_approval");
	await a.client.call("sessions.submit", { ref, input: { text: "Then update the changelog" }, whenBusy: "followUp" });
	await until(() => a.client.call("sessions.open", { ref }) as Promise<Snapshot>, (s) => s.state.queue.length === 1);
	await stop(a);
	return ref;
}

test("a turn cut by a clean stop is Interrupted at the next start, and Continue goes on from it", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	const b = await start(home);
	const cut = (await summaryOf(b, ref.id))!.interrupted!;
	expect(cut).toMatchObject({ reason: "quit", running: true, tool: "`npm test`", queued: 1 });
	expect(existsSync(join(home, "turns.json"))).toBe(false);

	b.engine.hub.faux!.setResponses([fauxAssistantMessage("Checked: the tests hadn't run, so I ran them."), fauxAssistantMessage("Changelog updated.")]);
	await b.client.call("sessions.continue", { ref });
	const s = await until(() => b.client.call("sessions.open", { ref }) as Promise<Snapshot>, (s) => s.state.status === "idle" && lines(s).includes("Changelog updated."));
	const said = lines(s);
	const note = said.find((l) => l.startsWith("> [Continue] "))!;
	expect(note).toContain("Piopio quit in the middle of your last turn");
	expect(note).toContain("`npm test` was running and got no result");
	// The continuation, then what was queued, in that order.
	expect(said.slice(said.indexOf(note))).toEqual([note, "Checked: the tests hadn't run, so I ran them.", "> Then update the changelog", "Changelog updated."]);
	expect((await summaryOf(b, ref.id))!.interrupted).toBeUndefined();
	// Settled: nothing is marked, so a stop now cuts nothing.
	await stop(b);
	const c = await start(home);
	expect((await summaryOf(c, ref.id))!.interrupted).toBeUndefined();
}, 30_000);

test("without the exit file the stop was a crash; Dismiss gives the queued message back unsent", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	rmSync(join(home, "engine-exit.json"));
	const b = await start(home);
	expect((await summaryOf(b, ref.id))!.interrupted).toMatchObject({ reason: "crash", tool: "`npm test`" });
	expect(await b.client.call("sessions.dismissInterruption", { ref })).toEqual({ queued: ["Then update the changelog"] });
	expect((await summaryOf(b, ref.id))!.interrupted).toBeUndefined();
	const s = (await b.client.call("sessions.open", { ref })) as Snapshot;
	expect(lines(s)).not.toContain("> Then update the changelog");
	await expect(b.client.call("sessions.continue", { ref })).rejects.toThrow(/wasn't interrupted/);
}, 30_000);

test("a message of yours on an Interrupted conversation ends the interruption, and what was queued follows it", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-pickup-"));
	const ref = await cutTurn(home);
	const b = await start(home);
	b.engine.hub.faux!.setResponses([fauxAssistantMessage("Skipping the tests."), fauxAssistantMessage("Changelog updated.")]);
	await b.client.call("sessions.submit", { ref, input: { text: "Never mind the tests" } });
	const s = await until(() => b.client.call("sessions.open", { ref }) as Promise<Snapshot>, (s) => s.state.status === "idle" && lines(s).includes("Changelog updated."));
	expect(lines(s).slice(-4)).toEqual(["> Never mind the tests", "Skipping the tests.", "> Then update the changelog", "Changelog updated."]);
	expect((await summaryOf(b, ref.id))!.interrupted).toBeUndefined();
}, 30_000);

test("marks: a turn is marked from its start to its end, with the tool running and the queue", () => {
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
	const cuts = new TurnMarks(home).recover();
	expect([...cuts.keys()].sort()).toEqual(["a", "c"]);
	expect(cuts.get("a")!.interrupted).toEqual({ at: "2026-12-19T10:01:00.000Z", reason: "crash", startedAt: "2026-12-19T10:00:00.000Z", running: true, tool: "`sleep 1`" });
	expect(cuts.get("c")).toEqual({ interrupted: expect.objectContaining({ running: false, queued: 1 }), queued: [{ text: "after Setup", mode: "followUp" }] });
	// Read once.
	expect(new TurnMarks(home).recover().size).toBe(0);

	// A clean stop freezes the marks: closing the conversation afterwards isn't the turn ending.
	const again = new TurnMarks(home, () => new Date(now));
	again.observe("e", [state("running"), tool("running", "make")]);
	again.stopping();
	again.observe("e", [tool("interrupted", "make"), state("idle")]);
	expect(new TurnMarks(home).recover().get("e")!.interrupted).toMatchObject({ reason: "quit", tool: "`make`" });
});
