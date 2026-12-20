import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { sidePrompt } from "../src/tools/side.js";
import { answerDecision, TestClient } from "./client.js";

// Side conversations, SD1–SD2 (docs/spec/24): started when you ask for separate work or with /side; each one works
// beside its parent, in a worktree in a git project, and reports back with a note that may wake the parent.

type Ref = { kind: string; id: string };
type Summary = { ref: Ref; title: string; cwd?: string; worktree?: { branch: string }; side?: { parent: { id: string; title: string }; how: string; state: string; line?: string } };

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

async function start() {
	const home = mkdtempSync(join(tmpdir(), "piopio-side-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	return client;
}

function repo(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-side-repo-")));
	const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" } });
	git("init", "-q", "-b", "main");
	writeFileSync(join(dir, "README.md"), "# App\n");
	git("add", "-A");
	git("commit", "-qm", "init");
	return dir;
}

async function conversation(client: TestClient, cwd: string): Promise<Ref> {
	// Trusted, as your own projects are: Full access needs it (docs/spec/39).
	const { project: added } = (await client.call("projects.add", { path: cwd })) as { project: { id: string } };
	await client.call("projects.configure", { id: added.id, trust: true });
	return ((await client.call("sessions.create", { kind: "build", cwd, approvalMode: "full_auto" })) as { ref: Ref }).ref;
}

const sessions = async (client: TestClient) => (await client.call("sessions.list", { kind: "build" })).sessions as Summary[];
const items = async (client: TestClient, ref: Ref) => (await client.call("sessions.open", { ref })).items as { kind: string; text?: string; level?: string; tool?: string; status?: string; output?: string }[];
const sideStart = (args: object) => `call: side_start | ${JSON.stringify(args)}`;

test("asked in words: a side conversation in its own worktree does its task and its note wakes the parent (SD1, SD2)", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	await client.call("sessions.submit", { ref: parent, input: { text: `Also, do the about page in its own conversation.\n${sideStart({ title: "About page", brief: "write: about.html | <p>About</p>" })}` } });
	const child = await until(() => sessions(client), (s) => s.some((x) => x.side?.state === "done")).then((s) => s.find((x) => x.side)!);
	expect(child).toMatchObject({ title: "About page", side: { parent: { id: parent.id }, how: "asked", state: "done", from: expect.any(String) }, worktree: { branch: expect.stringMatching(/^side\/about-page-/) } });
	// It worked in its worktree; the parent's folder didn't change.
	expect(readFileSync(join(child.cwd!, "about.html"), "utf8")).toContain("About");
	expect(existsSync(join(dir, "about.html"))).toBe(false);
	// Its note woke the parent: a [Side] message, then the parent's answer.
	const said = await until(() => items(client, parent), (xs) => xs.some((i) => i.kind === "user" && i.text?.startsWith("[Side] “About page”")) && xs.at(-1)?.kind === "assistant");
	const note = said.find((i) => i.kind === "user" && i.text?.startsWith("[Side]"))!.text!;
	expect(note).toContain(`(${child.ref.id}) finished. Its work is on ${child.worktree!.branch}, not in this checkout until the user merges it.`);
	// side_read: its state, branch and what it changed.
	await until(async () => ((await client.call("sessions.open", { ref: parent })) as { state: { status: string } }).state.status, (s) => s === "idle");
	await client.call("sessions.submit", { ref: parent, input: { text: `call: side_read | ${JSON.stringify({ id: child.ref.id })}` } });
	const read = await until(() => items(client, parent), (xs) => xs.some((i) => i.tool === "side_read" && i.status === "done"));
	const out = read.find((i) => i.tool === "side_read")!.output!;
	expect(out).toContain(`About page (${child.ref.id}) · done · branch ${child.worktree!.branch}`);
	expect(out).toContain("about.html");
}, 60_000);

test("only on your words: a turn a board update started can't start one, and a stranger's id can't be read", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	// side_read waits until there's a side conversation; tool_search can still load it, so the id check matters.
	await client.call("sessions.submit", { ref: parent, input: { text: `[Board] T1 is done.\n${sideStart({ title: "Nope", brief: "x" })}\ncall: tool_search | {"query":"side_read"}\ncall: side_read | ${JSON.stringify({ id: "ses_nope" })}` } });
	const xs = await until(() => items(client, parent), (x) => x.filter((i) => i.kind === "tool" && i.status !== "running").length === 3);
	expect(xs.find((i) => i.tool === "side_start")).toMatchObject({ status: "error", output: expect.stringContaining("only when the user asks for separate work") });
	expect(xs.find((i) => i.tool === "side_read")).toMatchObject({ status: "error", output: expect.stringContaining("isn't one of this conversation's side conversations") });
	expect((await sessions(client)).filter((s) => s.side)).toEqual([]);
}, 30_000);

test("/side by hand; two at once report in one woken turn, once the slower one is done", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	await client.call("sessions.side.start", { ref: parent, brief: "$ sleep 2\nwrite: slow.txt | slow" });
	await client.call("sessions.side.start", { ref: parent, brief: "write: fast.txt | fast", title: "Fast one" });
	const kids = await until(() => sessions(client), (s) => s.filter((x) => x.side?.state === "done").length === 2).then((s) => s.filter((x) => x.side).sort((a, b) => a.title.localeCompare(b.title)));
	expect(kids.map((k) => [k.title, k.side!.how])).toEqual([["$ sleep 2", "manual"], ["Fast one", "manual"]]);
	const xs = await until(() => items(client, parent), (x) => x.some((i) => i.kind === "user") && x.at(-1)?.kind === "assistant");
	const woke = xs.filter((i) => i.kind === "user");
	expect(woke).toHaveLength(1);
	expect(woke[0]!.text).toContain("“Fast one”");
	expect(woke[0]!.text).toContain("“$ sleep 2”");
}, 60_000);

test("a side conversation you drive yourself reports quietly: a line in the parent, no new turn", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	const { ref: child } = (await client.call("sessions.side.start", { ref: parent, brief: "write: a.txt | a" })) as { ref: Ref };
	await until(() => items(client, parent), (x) => x.at(-1)?.kind === "assistant");
	await until(async () => ((await client.call("sessions.open", { ref: parent })) as { state: { status: string } }).state.status, (s) => s === "idle");
	const before = (await items(client, parent)).length;
	// You write in the side conversation yourself.
	await client.call("sessions.submit", { ref: child, input: { text: "write: b.txt | b" } });
	const xs = await until(() => items(client, parent), (x) => x.length > before && x.some((i) => i.kind === "system" && i.text?.includes("Message from")));
	expect(xs.slice(before).map((i) => i.kind)).toEqual(["system"]);
	expect(xs.at(-1)).toMatchObject({ kind: "system", text: `Message from ${"write: a.txt | a"} · done` });
}, 60_000);

/** A side card's answer, as the app gives it: through its decision (docs/spec/57 PP6). */
const answer = (client: TestClient, ref: Ref, id: string, choice: string) => answerDecision(client, `side:${ref.id}:${id}`, choice) as Promise<{ ref?: Ref; askAlways?: boolean }>;
const idle = (client: TestClient, ref: Ref) => until(async () => ((await client.call("sessions.open", { ref })) as { state: { status: string } }).state.status, (s) => s === "idle");
/** The call id of the latest call to this tool in a conversation. */
const callOf = async (client: TestClient, ref: Ref, tool: string, count = 1) => {
	const xs = await until(() => items(client, ref), (x) => x.filter((i) => i.tool === tool && i.status === "done").length >= count);
	return ((xs.filter((i) => i.tool === tool).at(-1)) as unknown as { callId: string }).callId;
};

test("offered (SD3): New conversation starts one from your words; Do it here sends it back; each card answers once; three in a row ask to always start", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	for (let n = 1; n <= 3; n++) {
		await client.call("sessions.submit", { ref: parent, input: { text: `Also write page ${n}.\ncall: side_offer | ${JSON.stringify({ title: `Page ${n}`, brief: `write: p${n}.html | page ${n}` })}` } });
		const id = await callOf(client, parent, "side_offer", n);
		await idle(client, parent);
		const { ref, askAlways } = await answer(client, parent, id, "new");
		expect(ref).toBeDefined();
		expect(askAlways).toBe(n === 3 ? true : undefined);
		await expect(answer(client, parent, id, "here")).rejects.toThrow(/Nothing waits/) // answered once: the first answer counts (57 PP7);
		await until(() => sessions(client), (s) => s.find((x) => x.ref.id === ref!.id)?.side?.state === "done");
		await idle(client, parent);
	}
	const kids = (await sessions(client)).filter((s) => s.side);
	expect(kids.map((k) => [k.title, k.side!.how]).sort()).toEqual([["Page 1", "offered"], ["Page 2", "offered"], ["Page 3", "offered"]]);
	// Do it here: the conversation hears it from you, and goes on.
	await client.call("sessions.submit", { ref: parent, input: { text: `Also fix the footer.\ncall: side_offer | ${JSON.stringify({ title: "Footer" })}` } });
	const id = await callOf(client, parent, "side_offer", 4);
	await idle(client, parent);
	expect(await answer(client, parent, id, "here")).toEqual({ result: "taken" });
	await until(() => items(client, parent), (x) => x.some((i) => i.kind === "user" && i.text === "Do it here.") && x.at(-1)?.kind === "assistant");
	expect((await sessions(client)).filter((s) => s.side)).toHaveLength(3);
}, 90_000);

test("proposed (SD3): a card you start or dismiss, withdrawn by Piopio, refused when proposals are off; offers refused when they're off", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	const propose = (title: string) => `call: side_propose | ${JSON.stringify({ title, brief: `write: ${title.toLowerCase()}.txt | ${title}`, why: "Spotted in passing" })}`;
	await client.call("sessions.submit", { ref: parent, input: { text: `${propose("Alpha")}\n${propose("Beta")}\n${propose("Gamma")}\n${propose("Alpha")}` } });
	let xs = await until(() => items(client, parent), (x) => x.filter((i) => i.tool === "side_propose" && i.status !== "running").length === 4);
	expect(xs.filter((i) => i.tool === "side_propose").map((i) => i.status)).toEqual(["done", "done", "done", "error"]);
	type P = { id: string; title: string; why: string; expiresAt: string };
	const proposals = async () => ((await sessions(client)).find((s) => s.ref.id === parent.id) as Summary & { sideProposals?: P[] }).sideProposals ?? [];
	const [alpha, beta, gamma] = await proposals();
	expect(alpha).toMatchObject({ title: "Alpha", why: "Spotted in passing" });
	expect(Date.parse(alpha!.expiresAt) - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
	// Start one, dismiss one, Piopio withdraws the last.
	await idle(client, parent);
	const { ref } = await answer(client, parent, alpha!.id, "start");
	await until(() => sessions(client), (s) => s.find((x) => x.ref.id === ref!.id)?.side?.state === "done");
	expect((await sessions(client)).find((x) => x.ref.id === ref!.id)).toMatchObject({ title: "Alpha", side: { how: "proposed", from: alpha!.id } });
	await answer(client, parent, beta!.id, "dismiss");
	await expect(answer(client, parent, beta!.id, "start")).rejects.toThrow(/Nothing waits/);
	await idle(client, parent);
	await client.call("sessions.submit", { ref: parent, input: { text: `call: side_dismiss | ${JSON.stringify({ id: gamma!.id })}` } });
	await until(proposals, (p) => p.length === 0);
	// Settings › Chat: proposals off, offers off.
	await idle(client, parent);
	await client.call("settings.set", { chat: { sidePropose: false, sideOnUnrelated: "off" } });
	await client.call("sessions.submit", { ref: parent, input: { text: `${propose("Delta")}\ncall: side_offer | ${JSON.stringify({ title: "Other" })}` } });
	xs = await until(() => items(client, parent), (x) => x.filter((i) => (i.tool === "side_propose" || i.tool === "side_offer") && i.status !== "running").length === 6);
	expect(xs.filter((i) => i.tool === "side_propose").at(-1)).toMatchObject({ status: "error", output: expect.stringContaining("turned proposals off") });
	expect(xs.filter((i) => i.tool === "side_offer").at(-1)).toMatchObject({ status: "error", output: expect.stringContaining("turned these offers off") });
}, 90_000);

test("a task about another of your projects goes there (SCQ5, 26 CL11)", async () => {
	const client = await start();
	const parent = await conversation(client, repo());
	const dir = repo();
	// Trusted, as your own projects are: Full access needs it (docs/spec/39).
	const { project: added } = (await client.call("projects.add", { path: dir })) as { project: { id: string } };
	await client.call("projects.configure", { id: added.id, trust: true });
	const name = dir.split("/").pop()!;
	await client.call("sessions.submit", { ref: parent, input: { text: `In that project, add a changelog, separately.\n${sideStart({ title: "Changelog", brief: "write: CHANGELOG.md | # Changes", project: name })}` } });
	const child = await until(() => sessions(client), (s) => s.some((x) => x.side?.state === "done")).then((s) => s.find((x) => x.side)!);
	expect(child).toMatchObject({ title: "Changelog", side: { parent: { id: parent.id }, how: "asked" }, worktree: { branch: expect.stringMatching(/^side\/changelog-/) } });
	expect(readFileSync(join(child.cwd!, "CHANGELOG.md"), "utf8")).toContain("# Changes");
	// The note came back to the parent.
	await until(() => items(client, parent), (x) => x.some((i) => i.kind === "user" && i.text?.startsWith("[Side] “Changelog”")));
	// An unknown project is refused.
	await idle(client, parent);
	await client.call("sessions.submit", { ref: parent, input: { text: `Separately, please.\n${sideStart({ title: "X", brief: "x", project: "Nowhere" })}` } });
	await until(() => items(client, parent), (x) => x.some((i) => i.tool === "side_start" && i.status === "error" && i.output?.includes("No project called “Nowhere”")));
}, 60_000);

test("the rule names the tool its setting asks for: side_offer on Ask, side_start on Always start, neither when off", () => {
	const first = (onUnrelated: "ask" | "start" | "off") => sidePrompt([], { onUnrelated, propose: false }).match(/Then (\w+) is the very first thing/)?.[1];
	expect(first("ask")).toBe("side_offer");
	expect(first("start")).toBe("side_start");
	expect(sidePrompt([], { onUnrelated: "start", propose: false })).not.toContain("side_offer");
	expect(first("off")).toBeUndefined();
});

// SD4 (docs/spec/24): you write about something else while a turn runs; the work in progress moves to a side
// conversation that goes on from a copy of this one, and this one answers you.
const handoff = (args: object) => `call: side_handoff | ${JSON.stringify(args)}`;
type Item = { kind: string; text?: string; tool?: string; status?: string; output?: string; callId?: string };
const all = async (client: TestClient, ref: Ref) => (await client.call("sessions.open", { ref })).items as Item[];

test("hand-off (SD4): a message you queue mid-turn is quoted to the model; the work moves to a copy in the same folder and this conversation answers you", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	await client.call("sessions.submit", { ref: parent, input: { text: `Build feature A.\nwrite: a.txt | half of A\n$ sleep 2\n${handoff({ title: "Feature A", remaining: "Finish a.txt" })}` } });
	await until(() => all(client, parent), (xs) => xs.some((i) => i.tool === "bash" && i.status === "running"));
	await client.call("sessions.submit", { ref: parent, input: { text: "Now look at the logo." } });
	const child = await until(() => sessions(client), (s) => s.some((x) => x.side?.state === "done")).then((s) => s.find((x) => x.side)!);
	expect(child).toMatchObject({ title: "Feature A", side: { parent: { id: parent.id }, how: "handoff", from: expect.any(String) } });
	// No worktree for the parent, so it works where the unfinished edits are.
	expect(child.cwd).toBe(dir);
	expect(child.worktree).toBeUndefined();
	// The model saw your queued message on the next tool result.
	const xs = await until(() => all(client, parent), (x) => {
		const at = x.findIndex((i) => i.kind === "user" && i.text === "Now look at the logo.");
		return at >= 0 && (x[at + 1] as { status?: string } | undefined)?.status === "done";
	});
	expect(xs.find((i) => i.tool === "bash")!.output).toContain("[The user wrote while you work. It's queued and comes to you after this turn:\n“Now look at the logo.”");
	expect(xs.find((i) => i.tool === "side_handoff")).toMatchObject({ status: "done", output: expect.stringContaining(`Handed off to ${child.ref.id} “Feature A” in this folder`) });
	// The answer right after your message is to it (the side conversation's report wakes it again later).
	const asked = xs.findIndex((i) => i.kind === "user" && i.text === "Now look at the logo.");
	expect((xs[asked + 1] as { parts?: { text?: string }[] }).parts?.[0]?.text).toBe("Echo: Now look at the logo.");
	// The side conversation has this one so far, cut before the hand-off, then what's left.
	const kid = await all(client, child.ref);
	expect(kid.find((i) => i.kind === "user")!.text).toContain("Build feature A.");
	expect(kid.some((i) => i.tool === "write" && i.status === "done")).toBe(true);
	expect(kid.some((i) => i.tool === "side_handoff")).toBe(false);
	expect(kid.filter((i) => i.kind === "user").at(-1)!.text).toContain("Carry on with “Feature A”");
	expect(kid.filter((i) => i.kind === "user").at(-1)!.text).toContain("What's left:\nFinish a.txt");
}, 60_000);

test("hand-off (SD4): the background commands still running in this conversation are named in the brief, as staying here", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	const server = `call: bash | ${JSON.stringify({ command: "sleep 30", background: true, description: "The dev server" })}`;
	await client.call("sessions.submit", { ref: parent, input: { text: `Build feature B.\n${server}\n$ sleep 2\n${handoff({ title: "Feature B", remaining: "Finish b.txt" })}` } });
	await until(() => all(client, parent), (xs) => xs.some((i) => i.tool === "bash" && i.status === "running" && !i.output?.includes("background")));
	await client.call("sessions.submit", { ref: parent, input: { text: "Now look at the logo." } });
	const child = await until(() => sessions(client), (s) => s.some((x) => x.side?.state === "done")).then((s) => s.find((x) => x.side)!);
	const brief = (await all(client, child.ref)).filter((i) => i.kind === "user").at(-1)!.text!;
	expect(brief).toContain("What's left:\nFinish b.txt");
	expect(brief).toContain("Still running in “");
	expect(brief).toContain("- The dev server: `sleep 30`");
	await client.call("sessions.abort", { ref: parent }).catch(() => {});
}, 60_000);

test("hand-off (SD4) in a worktree: the work in progress is committed and the side conversation's worktree starts there, merging to the same base", async () => {
	const client = await start();
	const dir = repo();
	const { project: added } = (await client.call("projects.add", { path: dir })) as { project: { id: string } };
	await client.call("projects.configure", { id: added.id, trust: true });
	const parent = ((await client.call("sessions.create", { kind: "build", cwd: dir, approvalMode: "full_auto", workOn: { kind: "worktree", branch: "feature-a" } })) as { ref: Ref }).ref;
	await client.call("sessions.submit", { ref: parent, input: { text: `write: a.txt | half of A\n$ sleep 2\n${handoff({ title: "Feature A", remaining: "Finish a.txt" })}` } });
	await until(() => all(client, parent), (xs) => xs.some((i) => i.tool === "bash" && i.status === "running"));
	await client.call("sessions.submit", { ref: parent, input: { text: "Now look at the logo." } });
	const list = await until(() => sessions(client), (s) => s.some((x) => x.side?.state === "done"));
	const child = list.find((x) => x.side)! as Summary & { worktree: { branch: string; base: string } };
	const mine = list.find((x) => x.ref.id === parent.id)! as Summary & { cwd: string };
	expect(child.worktree).toMatchObject({ branch: expect.stringMatching(/^side\/feature-a-/), base: "main" });
	expect(readFileSync(join(child.cwd!, "a.txt"), "utf8")).toBe("half of A");
	const log = (cwd: string) => execFileSync("git", ["log", "--format=%s", "-1"], { cwd, encoding: "utf8" }).trim();
	expect(log(mine.cwd)).toBe("Work in progress on “Feature A”, handed off to a side conversation");
	expect(log(child.cwd!)).toBe(log(mine.cwd));
	expect(execFileSync("git", ["status", "--porcelain"], { cwd: mine.cwd, encoding: "utf8" }).trim()).toBe("");
}, 60_000);

test("hand-off (SD4) is only for words you sent during the turn; side_start's copy carries the conversation", async () => {
	const client = await start();
	const dir = repo();
	const parent = await conversation(client, dir);
	await client.call("sessions.submit", { ref: parent, input: { text: handoff({ title: "Nope", remaining: "x" }) } });
	await until(() => all(client, parent), (x) => x.some((i) => i.tool === "side_handoff" && i.status === "error" && i.output?.includes("Hand off only for a message the user sent while you work")));
	expect((await sessions(client)).filter((s) => s.side)).toEqual([]);
	await idle(client, parent);
	await client.call("sessions.submit", { ref: parent, input: { text: `Do the docs separately, with what we said.\n${sideStart({ title: "Docs", brief: "Write the docs", context: "copy", workOn: "here" })}` } });
	const child = await until(() => sessions(client), (s) => s.some((x) => x.side?.state === "done")).then((s) => s.find((x) => x.side)!);
	const kid = await all(client, child.ref);
	expect(kid.filter((i) => i.kind === "user").map((i) => i.text?.split("\n")[0])).toEqual([expect.stringContaining("call: side_handoff"), "Do the docs separately, with what we said.", "Write the docs"]);
	expect(kid.filter((i) => i.kind === "user").at(-1)!.text).toContain("goes on from a copy of");
}, 60_000);

test("the hand-off rule is there when new tasks are noticed, and not when they're off", () => {
	expect(sidePrompt([], { onUnrelated: "ask", propose: false })).toContain("call side_handoff with a title for the work in progress");
	expect(sidePrompt([], { onUnrelated: "off", propose: false })).not.toContain("side_handoff");
});
