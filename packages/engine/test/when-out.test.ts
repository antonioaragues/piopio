/**
 * Going on when a plan or credits run out (docs/spec/62): the list in Settings, asking before credits, waiting, and
 * going back. The words providers use first, then whole conversations with the pretend Codex and Claude Code, and the
 * scripted model standing in for one paid by credits.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { ModelInfo, SessionSummary, Snapshot } from "@piopio/protocol";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import type { Runtime } from "../src/runtimes/runtime.js";
import { Engine } from "../src/server.js";
import type { CatalogEntry } from "../src/sessions/catalog-entry.js";
import { WhenOut } from "../src/sessions/when-out.js";
import { fakeQueryOptions } from "../src/runtimes/claude-code-fake.js";
import { planOf, resetIn, saysRanOut, UsedUp } from "../src/used-up.js";
import { TestClient } from "./client.js";

describe("what the providers say", () => {
	const now = new Date(2026, 11, 25, 12, 0).getTime(); // A Friday.
	const at = (...d: [number, number, number, number, number]) => new Date(...d).getTime();

	test.each([
		["You've hit your usage limit. Try again at 1:58 PM.", at(2026, 11, 25, 13, 58)],
		["You've hit your usage limit. Try again at 9:10 AM.", at(2026, 11, 26, 9, 10)],
		["Try again at Dec 29th, 2026 1:58 PM.", at(2026, 11, 29, 13, 58)],
		["You have hit your ChatGPT usage limit (plus plan). Try again in ~125 min.", now + 125 * 60_000],
		["Please try again in 3 days 2 hours 5 minutes.", now + ((3 * 24 + 2) * 60 + 5) * 60_000],
		["You've hit your limit · resets 3pm (Europe/Madrid)", at(2026, 11, 25, 15, 0)],
		["You've hit your weekly limit · resets Jan 2, 9:30am", at(2027, 0, 2, 9, 30)],
		["You've hit your weekly limit · resets Mon 12:00am", at(2026, 11, 28, 0, 0)],
		["resets 14:05", at(2026, 11, 25, 14, 5)],
		["Your account is out of credits.", undefined],
		["The counter resets 3 times.", undefined],
	])("%s", (words, when) => {
		expect(resetIn(words, now)).toBe(when);
	});

	test("only a plan or credits running out counts, not other limits", () => {
		for (const text of ["You've hit your usage limit.", "You've hit your limit · resets 3pm", "You've reached your weekly limit", "Claude AI usage limit reached|1756234800", "Credit balance is too low", "You're out of extra usage"]) expect(saysRanOut(text), text).toBe(true);
		for (const text of ["Codex stopped: it reached its limit for one turn.", "Rate limit exceeded, slow down", "The context limit was exceeded", "Internal error"]) expect(saysRanOut(text), text).toBe(false);
	});

	test("two ways into one plan are used up together, a family only for its models, and a restart remembers", () => {
		const home = mkdtempSync(join(tmpdir(), "piopio-used-"));
		let clock = now;
		const used = new UsedUp(home, () => clock);
		const codex = { provider: "codex-cli", id: "sol", name: "Sol", billing: "ChatGPT Plus plan" };
		const chatgpt = { provider: "openai", id: "sol", name: "Sol", billing: "ChatGPT subscription" };
		const api = { provider: "openai-api", id: "sol", name: "Sol", billing: "OpenAI API billing" };
		const opus = { provider: "claude-code", id: "opus", name: "Opus 5.6", billing: "Claude Max plan" };
		const sonnet = { ...opus, id: "sonnet", name: "Sonnet 5.6" };
		expect(planOf(codex)).toBe(planOf(chatgpt));
		used.mark(codex, now + 3_600_000);
		used.mark(opus, now + 7_200_000, "opus");
		expect([codex, chatgpt, api, opus, sonnet].map((m) => used.is(m))).toEqual([true, true, false, true, false]);
		const again = new UsedUp(home, () => clock);
		expect(again.until(chatgpt)).toBe(now + 3_600_000);
		clock += 3_600_001;
		expect([again.is(codex), again.is(opus)]).toEqual([false, true]);
		again.works(opus);
		expect(again.is(opus)).toBe(false);
		// Nobody said when: it rests, but no time is shown.
		again.mark(api);
		expect([again.is(api), again.until(api)]).toEqual([true, undefined]);
		// clearGuess lifts a guessed credit rest (e.g. after topping up) while keeping known plan reset times.
		again.mark(codex, clock + 3_600_000);
		again.clearGuess(api);
		again.clearGuess(codex);
		expect([again.is(api), again.is(codex)]).toEqual([false, true]);
	});
});

test("starting a new conversation or picking a credit model clears its guessed rest so topped-up credits are tried", async () => {
	const ref = { kind: "build" as const, id: "b1" };
	const openrouter = { provider: "openrouter", id: "sonnet", name: "Sonnet", providerName: "OpenRouter", billing: "OpenRouter credits", pricing: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 } } as ModelInfo;
	const claude = { provider: "claude-code", id: "opus", name: "Opus", providerName: "Claude Code", billing: "Claude Max plan", pricing: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } as ModelInfo;
	const runtime = { ref, snapshot: () => ({ ref, items: [], state: { status: "idle" } }) } as unknown as Runtime;
	const entry = { ref, title: "Test", model: { provider: "openrouter", id: "sonnet" } } as CatalogEntry;
	const usedUp = new UsedUp(mkdtempSync(join(tmpdir(), "piopio-topup-")));
	const out = new WhenOut(
		{
			list: () => ({ next: [{ provider: "claude-code", id: "opus" }], ask: true }),
			models: async () => [openrouter, claude],
			defaultModel: () => ({ provider: "openrouter", id: "sonnet" }),
			entries: () => [entry],
			runtime: async () => runtime,
			apply: async (e, m) => void (e.model = m),
			automation: () => false,
			resumeQueued: async () => {},
			changed: () => {},
			ask: () => {},
			log: () => {},
		},
		usedUp,
	);
	usedUp.mark(openrouter);
	expect(usedUp.is(openrouter)).toBe(true);
	await out.created({ provider: "openrouter", id: "sonnet" });
	await out.beforeSending(entry);
	expect(entry.model).toEqual({ provider: "openrouter", id: "sonnet" });
	// Picking in the picker also clears even a timed rest so the explicit choice is tried.
	usedUp.mark(openrouter, Date.now() + 3_600_000);
	await out.picked(entry, { provider: "openrouter", id: "sonnet" });
	await out.beforeSending(entry);
	expect(entry.model).toEqual({ provider: "openrouter", id: "sonnet" });
	out.stop();
});

test("a command that acts outside and was cut asks before going on, and says so to the next one", async () => {
	const ref = { kind: "thread" as const, id: "t1" };
	const model = (provider: string, billing: string) => ({ provider, id: "m", name: provider, providerName: provider, billing, pricing: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } });
	const items = [
		{ kind: "user", id: "u", text: "ship it" },
		{ kind: "tool", id: "x", callId: "x", tool: "bash", args: { command: "git push" }, status: "interrupted" },
		{ kind: "assistant", id: "a", parts: [], status: "error", errorKind: "credits", errorDetail: "usage limit. Try again in 5 minutes" },
	];
	const sent: string[] = [];
	const runtime = { ref, snapshot: () => ({ ref, items, state: { status: "idle" } }), submit: async (text: string) => (sent.push(text), { disposition: "started" }) } as unknown as Runtime;
	const entry = { ref, title: "Ship", model: { provider: "a", id: "m" } } as CatalogEntry;
	const asked: string[] = [];
	const out = new WhenOut(
		{
			list: () => ({ next: [{ provider: "b", id: "m" }], ask: true }),
			models: async () => [model("a", "ChatGPT subscription"), model("b", "Claude subscription")] as ModelInfo[],
			defaultModel: () => entry.model!,
			entries: () => [entry],
			runtime: async () => runtime,
			apply: async (e, m) => void (e.model = m),
			automation: () => false,
			resumeQueued: async (e) => void delete e.interrupted,
			changed: () => {},
			ask: (e) => void asked.push(e.interrupted!.tool!),
			log: () => {},
		},
		new UsedUp(mkdtempSync(join(tmpdir(), "piopio-cut-"))),
	);
	// An old failure read again, with no turn of its own, isn't one.
	expect(out.ended(entry, runtime)).toBe(false);
	out.started(ref.id);
	expect(out.ended(entry, runtime)).toBe(true);
	while (out.busy(ref.id)) await new Promise((r) => setTimeout(r, 5));
	expect(entry.interrupted).toMatchObject({ reason: "limit", outside: true, tool: "`git push`", next: "b on Claude subscription" });
	expect([asked, sent]).toEqual([["`git push`"], []]);
	await out.look();
	expect(sent).toEqual([]);
	await out.continue(entry, true);
	expect(entry.model).toEqual({ provider: "b", id: "m" });
	expect(sent[0]).toMatch(/^\[Continue\] a ran out\. b goes on with b\.\n\n.*`git push` was running and got no result/);
	out.stop();
});

test("a coordinator never goes on in a coding agent: it runs only on Piopio's own", async () => {
	const ref = { kind: "build" as const, id: "c1" };
	const model = (provider: string) => ({ provider, id: "m", name: provider, providerName: provider, billing: "ChatGPT subscription", pricing: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
	const items = [
		{ kind: "user", id: "u", text: "plan it" },
		{ kind: "assistant", id: "a", parts: [], status: "error", errorKind: "credits", errorDetail: "usage limit. Try again in 5 minutes" },
	];
	const runtime = { ref, snapshot: () => ({ ref, items, state: { status: "idle" } }), submit: async () => ({ disposition: "started" }) } as unknown as Runtime;
	const entry = { ref, title: "Coordinator", model: { provider: "a", id: "m" }, coordinator: { project: "p" } } as CatalogEntry;
	const out = new WhenOut(
		{
			list: () => ({ next: [{ provider: "claude-code", id: "m" }, { provider: "b", id: "m" }], ask: true }),
			models: async () => [model("a"), model("claude-code"), { ...model("b"), billing: "Claude subscription" }] as ModelInfo[],
			defaultModel: () => entry.model!,
			entries: () => [entry],
			runtime: async () => runtime,
			apply: async (e, m) => void (e.model = m),
			automation: () => false,
			resumeQueued: async () => {},
			changed: () => {},
			ask: () => {},
			log: () => {},
		},
		new UsedUp(mkdtempSync(join(tmpdir(), "piopio-coordinator-"))),
	);
	out.started(ref.id);
	expect(out.ended(entry, runtime)).toBe(true);
	while (out.busy(ref.id)) await new Promise((r) => setTimeout(r, 5));
	expect(entry.model).toEqual({ provider: "b", id: "m" });
	out.stop();
});

describe("a conversation", () => {
	type Ctx = { home: string; engine: Engine; client: TestClient };
	const open: Ctx[] = [];
	const CODEX = { provider: "codex-cli", id: "gpt-6.2-sol" };
	const CLAUDE = { provider: "claude-code", id: "opus" };
	const PAID = { provider: "faux", id: "faux-1" };
	beforeAll(() => {
		process.env.PIOPIO_FAKE_ACP = "1";
		process.env.PIOPIO_FAKE_CLAUDE_CODE = "1";
	});
	const stop = async (ctx: Ctx) => {
		ctx.client.close();
		await ctx.engine.stop();
		open.splice(open.indexOf(ctx), 1);
	};
	afterEach(async () => {
		delete process.env.PIOPIO_FAKE_CLAUDE_LIMIT;
		delete process.env.PIOPIO_FAKE_CLAUDE_PLAN;
		for (const ctx of [...open]) await stop(ctx);
	});
	/** `billing`: who pays for the scripted model. */
	async function start(options: { home?: string; billing?: string; next?: object[]; ask?: boolean } = {}): Promise<Ctx> {
		const home = options.home ?? mkdtempSync(join(tmpdir(), "piopio-out-"));
		const paths = enginePaths(home);
		const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log: () => {} });
		const list = engine.hub.listModels.bind(engine.hub);
		engine.hub.listModels = async (refresh) =>
			(await list(refresh)).map((m) => (m.provider === "faux" ? { ...m, name: "Sonnet", billing: options.billing ?? "OpenRouter credits", pricing: { ...m.pricing, input: 3, output: 15 } } : m));
		await engine.listen();
		const client = await TestClient.connect(paths.socket);
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
		const ctx = { home, engine, client };
		open.push(ctx);
		if (options.next) await client.call("settings.set", { models: { next: options.next, ...(options.ask === undefined ? {} : { askBeforeCredits: options.ask }) } });
		return ctx;
	}
	const snapshot = (a: Ctx, ref: unknown): Promise<Snapshot> => a.client.call("sessions.open", { ref });
	const summary = async (a: Ctx, ref: { id: string }) => ((await a.client.call("sessions.list", {})) as { sessions: SessionSummary[] }).sessions.find((s) => s.ref.id === ref.id)!;
	const send = (a: Ctx, ref: unknown, text: string) => a.client.call("sessions.submit", { ref, input: { text } });
	async function until<T>(read: () => Promise<T>, ok: (v: T) => unknown): Promise<T> {
		let last: T | undefined;
		for (let i = 0; i < 150; i++) {
			last = await read();
			if (ok(last)) return last;
			await new Promise((r) => setTimeout(r, 60));
		}
		throw new Error(`It didn't happen: ${JSON.stringify(last).slice(-1500)}`);
	}
	const users = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));
	const continued = (s: Snapshot) => users(s).filter((t) => t.startsWith("[Continue] ")).map((t) => t.slice(11).split("\n")[0]);
	const answer = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "assistant" ? [i.parts.map((p) => p.text).join("")] : [])).at(-1) ?? "";
	const idle = (s: Snapshot) => s.state.status === "idle" || s.state.status === undefined;
	const wentOn = (a: Ctx, ref: unknown, times = 1) => until(() => snapshot(a, ref), (s) => idle(s) && continued(s).length === times && answer(s).includes("[Continue]"));
	const create = async (a: Ctx, model: object) => (await a.client.call("sessions.create", { kind: "thread", model })).ref;
	const pending = async (a: Ctx, ref: { id: string }) => ((await a.client.call("decisions.list", {})) as { decisions: { id: string; hash: string; title: string; answers: { id: string }[] }[] }).decisions.find((d) => d.id === `interrupted:${ref.id}`);

	test("with no list, a limit is what it was: the error, and nothing moves", { timeout: 30_000 }, async () => {
		const a = await start();
		const ref = await create(a, CODEX);
		await send(a, ref, "limit!");
		const s = await until(() => snapshot(a, ref), (x) => idle(x) && x.items.some((i) => i.kind === "system" && i.level === "error"));
		await new Promise((r) => setTimeout(r, 300));
		expect(s.state.model).toEqual(CODEX);
		expect((await summary(a, ref)).interrupted).toBeUndefined();
		expect(continued(await snapshot(a, ref))).toEqual([]);
	});

	test("Codex runs out and Claude Code goes on with the handoff; after the reset, the next message goes back", { timeout: 60_000 }, async () => {
		const a = await start({ next: [CODEX, CLAUDE, PAID] });
		const ref = await create(a, CODEX);
		await send(a, ref, "limit! add a CSV export");
		const s = await wentOn(a, ref);
		expect(s.state.model).toEqual(CLAUDE);
		expect(continued(s)).toEqual(["Codex ran out. Opus 5.5 goes on in Claude Code."]);
		expect(answer(s)).toContain("> limit! add a CSV export");
		expect((await summary(a, ref)).interrupted).toBeUndefined();
		// Nothing private reaches the app.
		expect(await summary(a, ref)).not.toHaveProperty("picked");
		// Still used up: your next message stays with Claude Code. Then its plan is back.
		await send(a, ref, "still there?");
		expect((await until(() => snapshot(a, ref), (x) => idle(x) && answer(x).includes("still there?"))).state.model).toEqual(CLAUDE);
		a.engine.sessions.whenOut.usedUp.works((await a.engine.hub.listModels()).find((m) => m.id === CODEX.id && m.provider === CODEX.provider)!);
		await send(a, ref, "and now?");
		const back = await until(() => snapshot(a, ref), (x) => idle(x) && answer(x).includes("and now?"));
		expect(back.state.model).toEqual(CODEX);
		// Another conversation doesn't try a plan known to be used up.
		await send(a, ref, "limit! again");
		await wentOn(a, ref, 2);
		const other = await create(a, CODEX);
		await send(a, other, "hello");
		const o = await until(() => snapshot(a, other), (x) => idle(x) && answer(x).includes("hello"));
		expect([o.state.model, continued(o)]).toEqual([CLAUDE, []]);
	});

	test("Claude Code says its plan is full: the message goes to the next of the list, and Claude Code gets no turn (docs/spec/67 QP7)", { timeout: 60_000 }, async () => {
		process.env.PIOPIO_FAKE_CLAUDE_PLAN = "session=100";
		const a = await start({ next: [CLAUDE, CODEX] });
		const ref = await create(a, CLAUDE);
		// Only a conversation's query is given canUseTool: the plan's query isn't one.
		const conversations = () => fakeQueryOptions.filter((o) => o.canUseTool).length;
		const before = conversations();
		await send(a, ref, "hello");
		const s = await until(() => snapshot(a, ref), (x) => idle(x) && answer(x).includes("hello"));
		expect(s.state.model).toEqual(CODEX);
		expect(conversations()).toBe(before);
		// It rests until the session starts again, as Claude Code said: two hours from now in the fake.
		const claude = (await a.engine.hub.listModels()).find((m) => m.provider === CLAUDE.provider && m.id === CLAUDE.id)!;
		expect(a.engine.sessions.whenOut.usedUp.until(claude)! - Date.now()).toBeGreaterThan(115 * 60_000);
		// With room again, the next message goes back to Claude Code.
		process.env.PIOPIO_FAKE_CLAUDE_PLAN = "session=40";
		a.engine.hub.claudeCode.noteRateLimit({ unifiedWindows: { five_hour: { utilization: 0.4, resetsAt: Math.round(Date.now() / 1000) + 7200 } } });
		a.engine.sessions.whenOut.usedUp.works(claude);
		await send(a, ref, "and now?");
		const back = await until(() => snapshot(a, ref), (x) => idle(x) && answer(x).includes("and now?"));
		expect(back.state.model).toEqual(CLAUDE);
		expect(conversations()).toBe(before + 1);
	});

	test("credits ask once; Go On holds for the conversation, and choosing a model yourself starts over", { timeout: 60_000 }, async () => {
		const a = await start({ next: [PAID] });
		const ref = await create(a, CODEX);
		await send(a, ref, "limit!");
		const cut = (await until(() => summary(a, ref), (x) => x.interrupted)).interrupted!;
		expect(cut).toMatchObject({ reason: "limit", out: "Codex", next: "Sonnet on OpenRouter credits", until: expect.any(String) });
		expect((await snapshot(a, ref)).state.model).toEqual(CODEX);
		expect(await pending(a, ref)).toMatchObject({ title: "Go on with Sonnet on OpenRouter credits?", answers: [{ id: "not_now" }, { id: "wait" }, { id: "continue" }] });
		await a.client.call("sessions.continue", { ref });
		const s = await wentOn(a, ref);
		expect(s.state.model).toEqual(PAID);
		expect(continued(s)).toEqual(["Codex ran out. Sonnet goes on with OpenRouter credits."]);
		expect((await summary(a, ref)).interrupted).toBeUndefined();
		expect(await pending(a, ref)).toBeUndefined();
		await send(a, ref, "more");
		expect((await until(() => snapshot(a, ref), (x) => idle(x) && answer(x).includes("more"))).state.model).toEqual(PAID);
		await a.client.call("sessions.configure", { ref, model: CODEX });
		await send(a, ref, "limit! once more");
		expect((await until(() => summary(a, ref), (x) => x.interrupted)).interrupted).toMatchObject({ next: "Sonnet on OpenRouter credits" });
	});

	test("with the switch off, it goes on to credits by itself", { timeout: 30_000 }, async () => {
		const a = await start({ next: [PAID], ask: false });
		const ref = await create(a, CODEX);
		await send(a, ref, "limit!");
		expect((await wentOn(a, ref)).state.model).toEqual(PAID);
	});

	test("Wait keeps it on its plan, also over a restart, and it goes on when the plan is back", { timeout: 60_000 }, async () => {
		const a = await start({ next: [PAID] });
		process.env.PIOPIO_FAKE_CLAUDE_LIMIT = String(Math.round(Date.now() / 1000) + 3600);
		const ref = await create(a, CLAUDE);
		await send(a, ref, "build it");
		await until(() => summary(a, ref), (x) => x.interrupted?.next);
		const d = (await pending(a, ref))!;
		await a.client.call("decisions.answer", { decision: d.id, answer: "wait", hash: d.hash });
		const cut = (await summary(a, ref)).interrupted!;
		expect(cut).toMatchObject({ reason: "limit", out: "Claude Code" });
		expect(cut.next).toBeUndefined();
		expect(Date.parse(cut.until!) / 1000).toBe(Number(process.env.PIOPIO_FAKE_CLAUDE_LIMIT));
		expect(await pending(a, ref)).toBeUndefined();
		await a.engine.sessions.whenOut.look();
		expect(continued(await snapshot(a, ref))).toEqual([]);
		await stop(a);
		delete process.env.PIOPIO_FAKE_CLAUDE_LIMIT;
		const b = await start({ home: a.home });
		await b.engine.sessions.continueCut(0);
		expect((await summary(b, ref)).interrupted).toMatchObject({ reason: "limit" });
		// An hour later.
		const real = Date.now;
		Date.now = () => real() + 3_700_000;
		try {
			(b.engine.sessions.whenOut as unknown as { now: () => number }).now = Date.now;
			(b.engine.sessions.whenOut.usedUp as unknown as { now: () => number }).now = Date.now;
			await b.engine.sessions.whenOut.look();
		} finally {
			Date.now = real;
		}
		const s = await wentOn(b, ref);
		expect([s.state.model, continued(s)]).toEqual([CLAUDE, ["Claude Code is back. Opus 5.5 goes on."]]);
		expect((await summary(b, ref)).interrupted).toBeUndefined();
	});

	test("everything used up waits for the first one back, and Cancel leaves it be", { timeout: 60_000 }, async () => {
		const a = await start({ next: [CLAUDE] });
		process.env.PIOPIO_FAKE_CLAUDE_LIMIT = String(Math.round(Date.now() / 1000) + 60 * 60 * 24 * 3);
		const ref = await create(a, CODEX);
		await send(a, ref, "limit!");
		const cut = (await until(() => summary(a, ref), (x) => x.interrupted)).interrupted!;
		// Codex said 1:58 PM, sooner than Claude Code's three days.
		expect(cut).toMatchObject({ reason: "limit", out: "Codex" });
		expect(cut.next).toBeUndefined();
		await expect(a.client.call("sessions.continue", { ref })).rejects.toThrow(/still used up/);
		await a.client.call("sessions.dismissInterruption", { ref });
		expect((await summary(a, ref)).interrupted).toBeUndefined();
	});

	test("a model of Piopio's own that runs out of credits moves too; a local one, or another error, never does", { timeout: 60_000 }, async () => {
		const empty = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "402 insufficient credits" });
		const a = await start({ next: [CLAUDE] });
		const ref = await create(a, PAID);
		a.engine.hub.faux!.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "404 model not found" })]);
		await send(a, ref, "hello");
		await until(() => snapshot(a, ref), (x) => idle(x) && x.items.some((i) => i.kind === "assistant" && i.status === "error"));
		await new Promise((r) => setTimeout(r, 300));
		expect(continued(await snapshot(a, ref))).toEqual([]);
		a.engine.hub.faux!.setResponses([empty()]);
		await send(a, ref, "and now");
		const s = await wentOn(a, ref);
		expect(s.state.model).toEqual(CLAUDE);
		expect(continued(s)).toEqual([expect.stringMatching(/ ran out\. Opus 5\.5 goes on in Claude Code\.$/)]);
		await stop(a);
		const b = await start({ next: [CLAUDE], billing: "On this Mac" });
		const local = await create(b, PAID);
		b.engine.hub.faux!.setResponses([empty()]);
		await send(b, local, "hello");
		await until(() => snapshot(b, local), (x) => idle(x) && x.items.some((i) => i.kind === "assistant" && i.status === "error"));
		await new Promise((r) => setTimeout(r, 300));
		expect((await snapshot(b, local)).state.model).toEqual(PAID);
	});

	test("an automation starts on its row, skips coding agents, and one that skips what needs your OK skips credits", { timeout: 60_000 }, async () => {
		const a = await start({ next: [CLAUDE, PAID] });
		await a.client.call("settings.set", { models: { automations: CODEX } });
		const run = async (approval?: string) => {
			const { automation } = await a.client.call("automations.add", { name: "Nightly", prompt: "limit! check the build", when: "0 3 * * *", runsAs: "piopio", ...(approval ? { approval } : {}) });
			await a.client.call("automations.run", { id: automation.id });
			return async () => ((await a.client.call("automations.runs", { id: automation.id })) as { runs: { status: string; summary?: string; conversation?: string }[] }).runs[0]!;
		};
		const asks = await until(await run(), (r) => r?.status === "waiting");
		const ref = { kind: "thread" as const, id: asks.conversation! };
		// Claude Code comes first in the list, and isn't used for automations yet.
		expect((await summary(a, ref)).interrupted).toMatchObject({ out: "Codex", next: "Sonnet on OpenRouter credits" });
		a.engine.sessions.whenOut.usedUp.works((await a.engine.hub.listModels()).find((m) => m.provider === CODEX.provider)!);
		expect(await until(await run("skip"), (r) => r?.status === "skipped")).toMatchObject({ summary: "Skipped: your plans are used up, and Sonnet on OpenRouter credits needed your OK" });
	});
});
