import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import type { Runtime } from "../src/runtimes/runtime.js";
import { Engine } from "../src/server.js";
import { Watchdog, type WatchdogNote } from "../src/watchdog.js";
import { TestClient } from "./client.js";

// The Watchdog (docs/spec/17 §4, DP1), with thresholds in seconds: a silent turn and one repeating itself become a
// note in Needs you (yours) or a report to the parent (a side conversation's); an approval left waiting, a reminder.

type Ref = { kind: string; id: string };
type Note = { id: string; ref: Ref; rule: string; text: string };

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

async function start(mode = "full_auto", git = false, seed?: (home: string) => void) {
	const home = mkdtempSync(join(tmpdir(), "piopio-wd-"));
	seed?.(home);
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, watchdog: { silentMs: 1500, waitingMs: 1500, tickMs: 200 }, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-wd-dir-")));
	if (git) {
		const sh = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" } });
		sh("init", "-q", "-b", "main");
		writeFileSync(join(dir, "README.md"), "#\n");
		sh("add", "-A");
		sh("commit", "-qm", "init");
	}
	// Trusted, as your own projects are: Full access needs it (docs/spec/39).
	const { project: added } = (await client.call("projects.add", { path: dir })) as { project: { id: string } };
	await client.call("projects.configure", { id: added.id, trust: true });
	const { ref } = (await client.call("sessions.create", { kind: "build", cwd: dir, approvalMode: mode })) as { ref: Ref };
	return { engine, client, ref, dir, project: added.id };
}

const notes = async (client: TestClient) => ((await client.call("watchdog.list", {})) as { notes: Note[] }).notes;
const attention = (client: TestClient) => client.notifications.filter((n) => n.method === "session.attention").map((n) => n.params as { ref: Ref; kind: string; message: string });

test("W1: a turn with nothing new is a note in Needs you, with what's running; it goes when the turn moves on", async () => {
	const { client, ref } = await start();
	await client.call("sessions.submit", { ref, input: { text: "$ sleep 4" } });
	const [note] = await until(() => notes(client), (n) => n.length === 1);
	expect(note).toMatchObject({ ref: { id: ref.id }, rule: "silent", text: expect.stringMatching(/^It looks stuck: nothing new for \d+ seconds while running `sleep 4`\.$/) });
	expect(attention(client).some((a) => a.ref.id === ref.id && a.kind === "notify" && a.message.startsWith("It looks stuck"))).toBe(true);
	await until(() => notes(client), (n) => n.length === 0, 15_000);
}, 30_000);

test("W2: the same command three times in a row is a note, in words, that goes when the turn ends", async () => {
	const { client, ref } = await start();
	await client.call("sessions.submit", { ref, input: { text: "$ ls /nope-not-here\n$ ls /nope-not-here\n$ ls /nope-not-here\n$ sleep 1" } });
	const [note] = await until(() => notes(client), (n) => n.some((x) => x.rule === "looping"));
	expect(note!.text).toBe("It may be repeating itself: it ran `ls /nope-not-here` 3 times in a row.");
	await until(async () => ((await client.call("sessions.open", { ref })) as { state: { status: string } }).state.status, (s) => s === "idle");
	expect(await notes(client)).toEqual([]);
}, 30_000);

/** The Watchdog alone, with a conversation whose events you send. */
function alone() {
	const listeners: ((events: unknown[]) => void)[] = [];
	const delivered: string[] = [];
	const file = join(mkdtempSync(join(tmpdir(), "piopio-wd-alone-")), "watchdog.json");
	const dog = new Watchdog({ deliver: (_r, _rule, text) => (delivered.push(text), "you"), title: () => "Compare", notify: () => {}, changed: () => {} }, file, { tickMs: 60_000 });
	const runtime = { snapshot: () => ({ state: { status: "running" } }), onEvents: (l: (events: unknown[]) => void) => (listeners.push(l), () => {}) } as unknown as Runtime;
	const ref = { kind: "build", id: "ses_1" } as const;
	dog.watch(ref, runtime);
	const send = (e: unknown) => { for (const l of listeners) l([e]); };
	const call = (tool: string, args: unknown, status = "done") => {
		send({ type: "item.added", item: { kind: "tool", tool, args, status: "running" } });
		send({ type: "item.updated", item: { kind: "tool", tool, args, status } });
	};
	return { dog, ref, call, delivered };
}

test("W2: pressing Tab again and again isn't a loop, nor is coming back to a call after doing something else", () => {
	const { dog, call, delivered } = alone();
	for (let i = 0; i < 5; i++) call("browser_key", { keys: "Tab" });
	for (let i = 0; i < 4; i++) {
		call("bash", { command: "npm test" }, "error");
		call("edit", { path: "a.ts", n: i });
	}
	expect(dog.list()).toEqual([]);
	for (let i = 0; i < 3; i++) call("browser_click", { ref: "e4" });
	expect(dog.list().map((n) => n.text)).toEqual(["It may be repeating itself: it called browser_click 3 times in a row."]);
	// A parent can act on the arguments, so it gets them.
	expect(delivered).toEqual(['may be repeating itself: it called browser_click 3 times in a row. The same arguments each time: {"ref":"e4"}']);
	dog.stop();
});

test("W2: the same command failing in a row counts even when its other arguments change", () => {
	const { dog, call } = alone();
	for (const timeout of [10, 20, 30]) call("bash", { command: "npm test", timeout }, "error");
	expect(dog.list().map((n) => n.text)).toEqual(["It may be repeating itself: `npm test` failed 3 times in a row."]);
	dog.stop();
});

test("on start, a note about a turn is dropped: the turn went with the engine; a reported problem stays", async () => {
	const at = "2026-12-22T22:27:29.869Z";
	const file = join(mkdtempSync(join(tmpdir(), "piopio-wd-alone-")), "watchdog.json");
	const note = (rule: WatchdogNote["rule"]): WatchdogNote => ({ id: `wd_${rule}`, ref: { kind: "build", id: "ses_1" }, title: "T", rule, text: "…", at });
	writeFileSync(file, JSON.stringify([note("looping"), note("silent"), note("reported")]));
	const dog = new Watchdog({ deliver: () => "you", title: () => "T", notify: () => {}, changed: () => {} }, file);
	expect(dog.list().map((n) => n.rule)).toEqual(["reported"]);
	dog.stop();
});

test("a problem reported in a factory's job goes when the job is over, and stays when the job failed", async () => {
	const { engine, client, project, dir } = await start("full_auto", true);
	const factory = engine.factories.create({ project });
	engine.factories.activate(factory.id);
	const jobWith = async (title: string) => {
		const item = engine.factories.addItem(factory.id, { title });
		const job = engine.factories.queue(factory.id).some((i) => i.id === item.id) ? engine.factories.take(factory.id, item.id) : engine.factories.jobs(factory.id).find((j) => j.item.title === title)!;
		const ref = await engine.sessions.create({ kind: "build", cwd: dir, title: `Implement · ${title}`, factory: { factory: factory.id, job: job.id, station: "implement", kind: "implement" } });
		engine.watchdog.report(ref, `${title}: its check can't pass.`);
		return job.id;
	};
	const shipped = await jobWith("One");
	const failed = await jobWith("Two");
	expect(await notes(client)).toHaveLength(2);
	engine.factories.saveJob({ ...engine.factories.job(shipped), status: "shipped" });
	engine.factories.saveJob({ ...engine.factories.job(failed), status: "failed" });
	expect((await notes(client)).map((n) => n.text)).toEqual(["Two: its check can't pass."]);
}, 30_000);

test("deleting a conversation takes its notes with it", async () => {
	const { client, ref } = await start();
	await client.call("sessions.submit", { ref, input: { text: 'call: report_problem | {"problem":"The token is expired."}' } });
	await until(() => notes(client), (n) => n.length === 1);
	await until(async () => ((await client.call("sessions.open", { ref })) as { state: { status: string } }).state.status, (s) => s === "idle");
	await client.call("sessions.delete", { ref });
	expect(await notes(client)).toEqual([]);
}, 30_000);

test("on start, notes about conversations that no longer exist are dropped", async () => {
	const orphan = { id: "wd_old", ref: { kind: "thread", id: "thr_gone" }, title: "Gone", rule: "reported", text: "The token is expired.", at: "2026-11-17T23:11:54.132Z" };
	const { client } = await start("full_auto", false, (home) => writeFileSync(join(home, "watchdog.json"), JSON.stringify([orphan])));
	expect(await notes(client)).toEqual([]);
}, 30_000);

test("W3: an approval left waiting gets one reminder, and no note", async () => {
	const { client, ref } = await start("ask");
	await client.call("sessions.submit", { ref, input: { text: "$ printf hello" } });
	await until(() => attention(client), (a) => a.some((x) => x.message.startsWith("Still waiting for you after")));
	await new Promise((r) => setTimeout(r, 800));
	expect(attention(client).filter((x) => x.message.startsWith("Still waiting for you"))).toHaveLength(1);
	expect(await notes(client)).toEqual([]);
}, 30_000);

test("a side conversation that looks stuck is reported to its parent, not to you", async () => {
	const { client, ref } = await start("full_auto", true);
	await client.call("sessions.side.start", { ref, brief: "$ sleep 4", title: "Slow side" });
	const items = async () => (await client.call("sessions.open", { ref })).items as { kind: string; text?: string }[];
	await until(items, (x) => x.some((i) => i.kind === "user" && /^\[Side\] “Slow side” \(ses_\w+\) looks stuck: nothing new for/.test(i.text ?? "")));
	expect(await notes(client)).toEqual([]);
}, 30_000);

// report_problem (roadmap HL2): a run says what's wrong with its task or setup. The note is its word, not a guess, so it
// doesn't move on with the conversation: it stays in Needs you until you dismiss it.
test("a reported problem is a note in Needs you that outlasts the turn and the next one, until you dismiss it", async () => {
	const { client, ref } = await start();
	const report = 'call: report_problem | {"problem":"The task reads ~/reports/weekly.csv, which isn\'t there."}';
	await client.call("sessions.submit", { ref, input: { text: report } });
	const [note] = await until(() => notes(client), (n) => n.length === 1);
	expect(note).toMatchObject({ ref: { id: ref.id }, rule: "reported", text: "The task reads ~/reports/weekly.csv, which isn't there." });
	expect(attention(client).some((a) => a.ref.id === ref.id && a.message.startsWith("Reported a problem: The task reads"))).toBe(true);
	const idle = async () => ((await client.call("sessions.open", { ref })) as { state: { status: string } }).state.status;
	await until(idle, (s) => s === "idle");
	// The same report again moves it up, it doesn't add one; a new turn doesn't clear it.
	await client.call("sessions.submit", { ref, input: { text: report } });
	await until(idle, (s) => s === "idle");
	await new Promise((r) => setTimeout(r, 300));
	const after = await notes(client);
	expect(after).toHaveLength(1);
	expect(after[0]!.rule).toBe("reported");
	await client.call("watchdog.dismiss", { id: after[0]!.id });
	expect(await notes(client)).toEqual([]);
}, 30_000);

test("a subagent's reported problem comes to you, on the conversation that started it", async () => {
	const { client, ref } = await start("full_auto", true);
	await client.call("sessions.submit", { ref, input: { text: 'task: Check the setup | call: report_problem | {"problem":"The GITHUB_TOKEN it was given is expired."}' } });
	const [note] = await until(() => notes(client), (n) => n.length === 1);
	expect(note).toMatchObject({ ref: { id: ref.id }, rule: "reported", text: "Its task “Check the setup”: The GITHUB_TOKEN it was given is expired." });
}, 30_000);
