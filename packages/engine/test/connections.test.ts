/**
 * Connections (docs/spec/58 PU-2): a model stream that stalls fails with words pi retries (PU9), and a turn whose
 * retries ran out on the network waits for it and goes on by itself when it's back (PU10).
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { ContainerRef, SessionSummary, Snapshot } from "@piopio/protocol";
import { describeModelError } from "@piopio/runtime";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { NetworkWait } from "../src/sessions/network-wait.js";
import { cutModelRequests, noNetworkError, stallGuard } from "../src/stall.js";
import { hasNetwork, NetworkSense } from "../src/network-sense.js";
import { TestClient } from "./client.js";

const encoder = new TextEncoder();

/** A response whose body sends `chunks`, then nothing more, ever (a dead socket), unless `end`. */
function stream(chunks: string[], end = false): Response {
	return new Response(
		new ReadableStream<Uint8Array>({
			start(c) {
				for (const chunk of chunks) c.enqueue(encoder.encode(chunk));
				if (end) c.close();
			},
		}),
		{ headers: { "content-type": "text/event-stream" } },
	);
}

const fast = { firstMs: 60, betweenMs: 40 };
const pending = () => new Promise<Response>(() => {});

test("a stream that stops in the middle fails with words pi retries, and Piopio calls it a network error", async () => {
	const guarded = stallGuard(async () => stream(["data: one\n\n"]), fast);
	const response = await guarded("https://example.com/v1/chat", {});
	const reader = response.body!.getReader();
	expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: one\n\n");
	const error = (await reader.read().catch((e: unknown) => e)) as Error;
	expect(error.message).toBe("No data from the model for 0 s in the middle of its answer: the request timed out.");
	expect(error.message).toMatch(/timed? out/); // pi-ai's RETRYABLE_PROVIDER_ERROR_PATTERN
	expect(describeModelError(error.message).kind).toBe("network");
});

test("no answer at all before the first wait fails too; a stream that keeps sending, or ends, doesn't", async () => {
	await expect(stallGuard(pending, fast)("https://example.com", {})).rejects.toThrow(/before it answered: the request timed out/);
	// Headers, then nothing: the first wait applies to the first byte as well.
	const silent = await stallGuard(async () => stream([]), fast)("https://example.com", {});
	await expect(silent.body!.getReader().read()).rejects.toThrow(/before it answered/);
	const whole = await stallGuard(async () => stream(["a", "b"], true), fast)("https://example.com", {});
	expect(await whole.text()).toBe("ab");
});

test("the caller's stop still stops the request", async () => {
	const stop = new AbortController();
	let seen: AbortSignal | undefined;
	const guarded = stallGuard(async (_input, init) => {
		seen = init?.signal ?? undefined;
		return pending();
	}, { firstMs: 10_000, betweenMs: 10_000 });
	void guarded("https://example.com", { signal: stop.signal }).catch(() => undefined);
	await new Promise((r) => setTimeout(r, 10));
	stop.abort(new Error("stopped"));
	expect(seen?.aborted).toBe(true);
});

test("no routable address on any interface is no network; link-local and loopback don't count", () => {
	const iface = (family: "IPv4" | "IPv6", address: string, internal = false) => ({ family, address, internal, netmask: "", mac: "", cidr: null }) as never;
	const off = { lo0: [iface("IPv4", "127.0.0.1", true), iface("IPv6", "::1", true)], utun0: [iface("IPv6", "fe80::d18")], awdl0: [iface("IPv6", "fe80::b8f")], en0: [iface("IPv4", "169.254.3.4")] };
	expect(hasNetwork(off)).toBe(false);
	expect(hasNetwork({ ...off, en0: [iface("IPv6", "fe80::10c"), iface("IPv4", "192.168.6.20")] })).toBe(true);
	// A VPN's or a ULA address counts: a false "no network" would cut live requests.
	expect(hasNetwork({ ...off, utun3: [iface("IPv6", "fdad:307f::1")] })).toBe(true);
});

test("network sense: down once after the grace, up once when it's back", () => {
	let now = 0;
	let up = true;
	const said: string[] = [];
	const sense = new NetworkSense({ down: () => said.push("down"), up: () => said.push("up") }, () => up, () => now, 2000, 5000);
	sense.check();
	up = false;
	sense.check();
	now = 4000;
	sense.check();
	expect(said).toEqual([]);
	now = 5000;
	sense.check();
	now = 9000;
	sense.check();
	expect(said).toEqual(["down"]);
	up = true;
	sense.check();
	sense.check();
	expect(said).toEqual(["down", "up"]);
	// A blip shorter than the grace says nothing.
	up = false;
	now = 10_000;
	sense.check();
	up = true;
	now = 12_000;
	sense.check();
	expect(said).toEqual(["down", "up"]);
});

test("cutting the open model requests fails them at once, with words pi retries; finished ones aren't touched", async () => {
	const slow = { firstMs: 10_000, betweenMs: 10_000 };
	const waiting = stallGuard(pending, slow)("https://example.com/a", {}).catch((e: unknown) => e as Error);
	const streaming = await stallGuard(async () => stream(["data: one\n\n"]), slow)("https://example.com/b", {});
	const done = await stallGuard(async () => stream(["all"], true), slow)("https://example.com/c", {});
	expect(await done.text()).toBe("all");
	const reader = streaming.body!.getReader();
	await reader.read();
	expect(cutModelRequests()).toBe(2);
	expect((await waiting).message).toBe("The network went away on this Mac: the request timed out.");
	await expect(reader.read()).rejects.toThrow(/network went away/);
	expect(cutModelRequests()).toBe(0);
	expect(noNetworkError().message).toMatch(/timed? out/);
	expect(describeModelError(noNetworkError().message).kind).toBe("network");
});

test("network wait: checks until the provider answers, then goes on; gives up after its hour; a wake checks now", async () => {
	let now = 0;
	let since: number | undefined = 0;
	const went: string[] = [];
	let up = false;
	const wait = new NetworkWait({ offlineSince: () => since, address: async () => "https://openrouter.ai/api/v1", continue: async (id) => void went.push(id), name: (id) => `“${id}”`, log: () => {} }, async () => up, () => now);
	wait.steps = [20];
	wait.wait("c1");
	await new Promise((r) => setTimeout(r, 60));
	expect(went).toEqual([]);
	up = true;
	wait.woke();
	await new Promise((r) => setTimeout(r, 10));
	expect(went).toEqual(["c1"]);
	// Past the hour, it stops checking: Continue is yours.
	up = false;
	wait.wait("c2");
	now = wait.giveUpMs + 1;
	up = true;
	await wait.check("c2");
	expect(went).toEqual(["c1"]);
	// Dismissed meanwhile: nothing.
	since = undefined;
	now = 0;
	wait.wait("c3");
	await wait.check("c3");
	expect(went).toEqual(["c1"]);
	wait.stop();
});

type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];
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

/** An engine whose pi retries once, quickly; on `home` when given (a restart). */
async function start(home = mkdtempSync(join(tmpdir(), "piopio-offline-")), log: (line: string) => void = () => {}, maxRetries = 1, before?: (engine: Engine) => void): Promise<Ctx> {
	const paths = enginePaths(home);
	const piAgentDir = join(home, "pi-agent");
	mkdirSync(piAgentDir, { recursive: true });
	writeFileSync(join(piAgentDir, "settings.json"), JSON.stringify({ retry: { enabled: true, maxRetries, baseDelayMs: 10 } }));
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir, trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log });
	before?.(engine);
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	const ctx = { engine, client };
	open.push(ctx);
	return ctx;
}

const summaryOf = async (ctx: Ctx, id: string) => ((await ctx.client.call("sessions.list", {})) as { sessions: SessionSummary[] }).sessions.find((s) => s.ref.id === id);
const lines = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "user" ? [`> ${i.text}`] : i.kind === "assistant" && i.status !== "error" ? [i.parts.map((p) => p.text).join("")] : []));
const dropped = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "fetch failed" });

test("a turn whose retries ran out on the network waits for it, and goes on by itself when it's back", async () => {
	const logged: string[] = [];
	const a = await start(undefined, (line) => logged.push(line));
	let up = false;
	let checks = 0;
	a.engine.sessions.networkWait.probe = async () => (checks++, up);
	a.engine.sessions.networkWait.steps = [40];
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-offline-project-")));
	const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: ContainerRef };
	a.engine.hub.faux!.setResponses([dropped(), dropped()]);
	await a.client.call("sessions.submit", { ref, input: { text: "Summarize the README" } });
	const cut = (await until(() => summaryOf(a, ref.id), (s) => Boolean(s?.interrupted)))!.interrupted!;
	expect(cut).toMatchObject({ reason: "offline", running: true });
	await until(async () => checks, (n) => n >= 2);
	expect((await summaryOf(a, ref.id))!.interrupted?.reason).toBe("offline");
	// The network is back: it goes on, with the note, and answers.
	a.engine.hub.faux!.setResponses([fauxAssistantMessage("The README says hello.")]);
	up = true;
	const s = await until(() => a.client.call("sessions.open", { ref }) as Promise<Snapshot>, (x) => x.state.status === "idle" && lines(x).includes("The README says hello."));
	expect(lines(s).find((l) => l.startsWith("> [Continue] "))).toMatch(/model couldn't be reached during your last turn, and the retries ran out/);
	expect((await summaryOf(a, ref.id))!.interrupted).toBeUndefined();
	// The engine's log tells the story (§17).
	const story = logged.filter((l) => l.startsWith("“Summarize the README”"));
	expect(story[0]).toBe("“Summarize the README”: Retrying (1 of 1): Can't reach Faux. Check your internet connection.");
	expect(story[1]).toBe("“Summarize the README” couldn't reach the model after the retries (network: fetch failed); it waits for it.");
	expect(story).toContain("“Summarize the README”: checking the model again in 0 s.");
	expect(story.at(-1)).toBe("“Summarize the README” continues: the model answers again.");
}, 30_000);

const rateLimited = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: '429: {"message":"Provider returned error","code":429,"metadata":{"raw":"some-model is temporarily rate-limited upstream. Please retry shortly."}}' });

test("an attempt pi retries leaves the transcript, and its line goes once the answer comes; the same items after a restart", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-offline-"));
	const a = await start(home);
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-offline-project-")));
	const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: ContainerRef };
	a.engine.hub.faux!.setResponses([rateLimited(), fauxAssistantMessage("It's a Mac app.")]);
	await a.client.call("sessions.submit", { ref, input: { text: "What is this project?" } });
	const s = await until(() => a.client.call("sessions.open", { ref }) as Promise<Snapshot>, (x) => x.state.status === "idle" && lines(x).includes("It's a Mac app."));
	expect(s.items.some((i) => i.kind === "assistant" && i.status === "error")).toBe(false);
	// The retry line counted on while it retried (§19); with the answer here, it's gone.
	expect(s.items.flatMap((i) => (i.kind === "system" ? [i.text] : []))).toEqual([]);
	expect((await summaryOf(a, ref.id))!.interrupted).toBeUndefined();
	// The answer's id is its place among the conversation's messages, as a reload numbers them.
	const ids = (x: Snapshot) => x.items.filter((i) => i.kind === "user" || i.kind === "assistant").map((i) => i.id);
	const live = ids(s);
	a.client.close();
	await a.engine.stop();
	open.splice(open.indexOf(a), 1);
	const b = await start(home);
	expect(ids((await b.client.call("sessions.open", { ref })) as Snapshot)).toEqual(live);
}, 30_000);

test("three retries are one line that counts on, not three", async () => {
	const logged: string[] = [];
	const a = await start(undefined, (line) => logged.push(line), 3);
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-offline-project-")));
	const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: ContainerRef };
	a.engine.hub.faux!.setResponses([dropped(), dropped(), dropped(), fauxAssistantMessage("Here it is.")]);
	await a.client.call("sessions.submit", { ref, input: { text: "Hello" } });
	await until(() => a.client.call("sessions.open", { ref }) as Promise<Snapshot>, (x) => x.state.status === "idle" && lines(x).includes("Here it is."));
	// The engine logged each count of the same line; the transcript keeps none of it once the answer came.
	expect(logged.filter((l) => l.includes("Retrying (")).map((l) => l.replace(/^“Hello”: /, "").slice(0, 16))).toEqual(["Retrying (1 of 3", "Retrying (2 of 3", "Retrying (3 of 3"]);
	expect(((await a.client.call("sessions.open", { ref })) as Snapshot).items.filter((i) => i.kind === "system")).toEqual([]);
}, 30_000);

test("a rate limit that outlasts the retries waits too, like a lost connection", async () => {
	const a = await start();
	a.engine.sessions.networkWait.probe = async () => false;
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-offline-project-")));
	const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: ContainerRef };
	a.engine.hub.faux!.setResponses([rateLimited(), rateLimited()]);
	await a.client.call("sessions.submit", { ref, input: { text: "Hello" } });
	expect((await until(() => summaryOf(a, ref.id), (x) => Boolean(x?.interrupted)))!.interrupted!.reason).toBe("offline");
	const s = (await a.client.call("sessions.open", { ref })) as Snapshot;
	// The last attempt's failure says it alone, with how often it was tried; no retry line, no second line.
	expect(s.items.filter((i) => i.kind === "system")).toEqual([]);
	const failed = s.items.filter((i) => i.kind === "assistant" && i.status === "error");
	expect(failed).toHaveLength(1);
	expect(failed[0]!.kind === "assistant" && failed[0]!.error).toBe("The provider is rate limiting requests. Try again in a moment. Retried once.");
}, 30_000);

test("waiting for the model when Piopio restarts, it keeps waiting, and goes on when the model answers", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-offline-"));
	const a = await start(home);
	a.engine.sessions.networkWait.probe = async () => false;
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-offline-project-")));
	const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: ContainerRef };
	a.engine.hub.faux!.setResponses([dropped(), dropped()]);
	await a.client.call("sessions.submit", { ref, input: { text: "Summarize the README" } });
	await until(() => summaryOf(a, ref.id), (s) => s?.interrupted?.reason === "offline");
	a.client.close();
	await a.engine.stop();
	open.splice(open.indexOf(a), 1);
	const logged: string[] = [];
	const b = await start(home, (line) => logged.push(line), 1, (engine) => {
		engine.sessions.networkWait.steps = [30];
		engine.sessions.networkWait.probe = async () => true;
		engine.hub.faux!.setResponses([fauxAssistantMessage("The README says hello.")]);
	});
	await until(() => b.client.call("sessions.open", { ref }) as Promise<Snapshot>, (x) => x.state.status === "idle" && lines(x).includes("The README says hello."));
	expect(logged).toContain("“Summarize the README” keeps waiting for the model.");
	expect(logged).toContain("“Summarize the README” continues: the model answers again.");
	expect((await summaryOf(b, ref.id))!.interrupted).toBeUndefined();
}, 30_000);

test("a failure the network can't fix (a rejected key) isn't Offline", async () => {
	const a = await start();
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-offline-project-")));
	const { ref } = (await a.client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: ContainerRef };
	a.engine.hub.faux!.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid api key" })]);
	await a.client.call("sessions.submit", { ref, input: { text: "Hello" } });
	await until(() => a.client.call("sessions.open", { ref }) as Promise<Snapshot>, (x) => x.state.status === "idle" && x.items.some((i) => i.kind === "assistant" && i.status === "error"));
	await new Promise((r) => setTimeout(r, 100));
	expect((await summaryOf(a, ref.id))!.interrupted).toBeUndefined();
}, 30_000);
