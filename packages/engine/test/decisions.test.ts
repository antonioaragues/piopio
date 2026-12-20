import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalItem, ContainerRef, Decision, PendingPrompt, PromptResponse } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { agentDecisions } from "../src/agent-decisions.js";
import { conversationDecisions, responseFor } from "../src/conversation-decisions.js";
import { Decisions } from "../src/decisions.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { WaitingOnYou } from "../src/sessions/waiting.js";
import { sideDecisions } from "../src/side-decisions.js";
import { TestClient } from "./client.js";

// Approvals and questions as decisions (docs/spec/57 PP6): what a conversation, an agent or a side offer waits on you
// for, in one list, each answered through the same code as its own card.

const ref: ContainerRef = { kind: "build", id: "ses_1" };
const at = "2026-12-19T10:00:00.000Z";
const prompt = (p: Partial<PendingPrompt>): PendingPrompt => ({ id: "prm_1", kind: "approval", title: "Run a command", at, ...p });

function conversation(prompts: PendingPrompt[], approvals: ApprovalItem[] = []) {
	const sent: { ref: ContainerRef; id: string; response?: PromptResponse; decision?: unknown }[] = [];
	const waiting = new WaitingOnYou(() => true, () => {});
	waiting.seed({ ref, title: "Fix the login" }, { items: approvals, state: { status: "waiting_approval", queue: [], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }, prompts } } as never);
	const decisions = new Decisions(() => {});
	decisions.add(conversationDecisions({ waiting: () => waiting.list(), respond: async (r, id, response) => void sent.push({ ref: r, id, response }), decide: async (r, id, decision) => void sent.push({ ref: r, id, decision }) }));
	return { waiting, decisions, sent };
}

test("a command to approve: its exact command, Allow, Deny with a reason, and Always allow on the Mac only", async () => {
	const { decisions, sent } = conversation([prompt({ tool: "bash", detail: "rm -rf build", rule: { kind: "command", pattern: "rm" } })]);
	const [d] = await decisions.current();
	expect(d).toMatchObject({ id: "conversation:ses_1:p:prm_1", kind: "approval", title: "Run a command", line: "rm -rf build", source: { kind: "conversation", ref: "ses_1", title: "Fix the login" }, content: { type: "command", body: "rm -rf build" } });
	expect(d!.answers.map((a) => [a.id, a.role, a.phone])).toEqual([
		["deny", "deny", true],
		["allow", "allow", true],
		["always", "allow", false],
	]);
	expect(d!.answers[2]!.label).toBe("Always allow rm");
	expect(await decisions.answer({ decision: d!.id, answer: "deny", hash: d!.hash, note: "not now" })).toEqual({ result: "taken" });
	expect(sent).toEqual([{ ref, id: "prm_1", response: { decision: "deny", text: "not now" } }]);
});

test("every kind of prompt answers as its own card would", () => {
	const q = prompt({ kind: "question", title: "Which branch?", options: ["main", "release"] });
	expect(responseFor(q, "option:1", undefined)).toEqual({ choice: "release" });
	expect(responseFor(q, "reply", "the hotfix one")).toEqual({ text: "the hotfix one" });
	expect(responseFor(prompt({ kind: "plan" }), "allow", undefined)).toEqual({ decision: "allow" });
	expect(responseFor(prompt({ kind: "plan" }), "deny", "split step 2")).toEqual({ decision: "deny", text: "split step 2" });
	expect(responseFor(prompt({ kind: "confirm" }), "cancel", undefined)).toEqual({ confirmed: false });
	expect(responseFor(prompt({ kind: "approval" }), "always", undefined)).toEqual({ decision: "always" });
});

test("a question's options are answers, with a written answer beside them; a plan is approved on the Mac", async () => {
	const { decisions } = conversation([prompt({ id: "q", kind: "question", title: "Which branch?", options: ["main", "release"] }), prompt({ id: "p", kind: "plan", title: "Rename the store", steps: ["Move it", "Fix imports"] })]);
	const [question, plan] = await decisions.current();
	expect(question!.answers.map((a) => [a.id, a.label, a.note ?? ""])).toEqual([
		["option:0", "main", ""],
		["option:1", "release", ""],
		["reply", "Something Else", "required"],
	]);
	await expect(decisions.answer({ decision: question!.id, answer: "reply", hash: question!.hash })).rejects.toThrow(/needs a note/);
	expect(plan).toMatchObject({ kind: "plan", content: { type: "steps", body: "1. Move it\n2. Fix imports" } });
	expect(plan!.answers.find((a) => a.id === "allow")?.phone).toBe(false);
});

test("a chat's connector card: its words as text, its verb, and decide's code", async () => {
	const card: ApprovalItem = { kind: "approval", id: "approval:c1", at, approvalId: "c1", tool: "mail_draft", title: "Save a draft", args: {}, status: "pending", expiresAt: "2099-01-01T00:00:00.000Z", always: "", source: "connector", ask: { question: "Save a draft to **ana@example.com** in **Outlook**?", done: "", notDone: "", verb: "Save draft", heading: "Re: Q4" } };
	const { decisions, sent } = conversation([], [card]);
	const [d] = await decisions.current();
	expect(d).toMatchObject({ id: "conversation:ses_1:a:c1", title: "Save a draft to ana@example.com in Outlook?", content: { body: "Save a draft to ana@example.com in Outlook?\nRe: Q4" } });
	expect(d!.answers.map((a) => a.label)).toEqual(["Deny", "Save draft"]);
	await decisions.answer({ decision: d!.id, answer: "allow", hash: d!.hash });
	expect(sent).toEqual([{ ref, id: "c1", decision: { approve: true } }]);
});

test("the registry follows a conversation's events, and forgets one that closed", () => {
	let open = true;
	let changes = 0;
	const w = new WaitingOnYou(() => open, () => changes++);
	const state = (prompts: PendingPrompt[]) => ({ type: "state" as const, state: { status: "waiting_approval" as const, queue: [], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }, prompts } });
	w.observe({ ref, title: "T" }, [state([prompt({})])]);
	expect(w.list().map((x) => x.prompts.length)).toEqual([1]);
	w.observe({ ref, title: "T" }, [state([prompt({})])]);
	expect(changes).toBe(1);
	open = false;
	expect(w.list()).toEqual([]);
	open = true;
	w.observe({ ref, title: "T" }, [state([])]);
	expect(w.list()).toEqual([]);
	expect(changes).toBe(2);
});

test("an agent's approval and a side offer are decisions too, answered through their own code", async () => {
	const decided: unknown[] = [];
	const decisions = new Decisions(() => {});
	const approval: ApprovalItem = { kind: "approval", id: "approval:a1", at, approvalId: "a1", tool: "send_message", title: "Send to María: “See you at 6”", args: { to: "María" }, status: "pending", expiresAt: "2099-01-01T00:00:00.000Z", always: "send messages to María" };
	decisions.add(agentDecisions({ approvals: async () => [{ agent: { kind: "agent", id: "agt_1" }, agentName: "Family helper", approval }, { agent: { kind: "agent", id: "agt_1" }, agentName: "Family helper", approval: { ...approval, approvalId: "a2", status: "approved" } }], decide: async (r, id, d) => void decided.push([r.id, id, d]) }));
	const side = { ref: { kind: "thread" as const, id: "thr_9" }, title: "Plans", at, offers: [{ id: "o1", title: "Book the trip" }], proposals: [] };
	decisions.add(sideDecisions({ pending: () => [side], answer: async (r, id, choice) => void decided.push([r.kind, id, choice]) }));
	const list = (await decisions.current()).sort((a, b) => a.id.localeCompare(b.id));
	expect(list.map((d) => [d.id, d.source.kind, d.title])).toEqual([
		["agent:agt_1:a1", "agent", "Send to María: “See you at 6”"],
		["side:thr_9:o1", "conversation", "Its own conversation? Book the trip"],
	]);
	const [agent, offer] = list as [Decision, Decision];
	expect(agent.answers.find((a) => a.id === "always")).toMatchObject({ label: "Always: send messages to María", phone: false });
	await decisions.answer({ decision: agent.id, answer: "always", hash: agent.hash });
	await decisions.answer({ decision: offer.id, answer: "new", hash: offer.hash });
	expect(decided).toEqual([
		["agt_1", "a1", { approve: true, always: true }],
		["thread", "o1", "new"],
	]);
});

// ── Through the real engine ──

const open: { engine: Engine; client: TestClient }[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
});

test("a Build session's approval is a decision: listed, announced, answered from it, and gone once answered", { timeout: 60_000 }, async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-decisions-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), teamsDir: join(home, "Teams"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	const folder = join(home, "shop");
	mkdirSync(folder);
	const { ref: session } = (await client.call("sessions.create", { kind: "build", cwd: folder })) as { ref: ContainerRef };
	await client.call("sessions.subscribe", { ref: session });
	await client.call("sessions.configure", { ref: session, approvalMode: "ask" });
	await client.call("sessions.submit", { ref: session, input: { text: "$ touch made.txt" } });
	const waitFor = async (ok: (list: Decision[]) => boolean) => {
		for (let i = 0; i < 200; i++) {
			const { decisions } = (await client.call("decisions.list", {})) as { decisions: Decision[] };
			if (ok(decisions)) return decisions;
			await new Promise((r) => setTimeout(r, 50));
		}
		throw new Error("no decision");
	};
	const [d] = await waitFor((l) => l.length > 0);
	expect(d).toMatchObject({ kind: "approval", source: { kind: "conversation", ref: session.id }, content: { type: "command", body: "touch made.txt" } });
	expect(client.notifications.some((n) => n.method === "decisions.changed" && n.params.added.some((a: Decision) => a.id === d!.id))).toBe(true);

	// An answer for other content isn't taken; the right one runs the command, and the decision goes.
	expect(await client.call("decisions.answer", { decision: d!.id, answer: "allow", hash: "stale" })).toMatchObject({ result: "changed" });
	expect(await client.call("decisions.answer", { decision: d!.id, answer: "allow", hash: d!.hash })).toEqual({ result: "taken" });
	await waitFor((l) => l.length === 0);
	for (let i = 0; i < 100 && !existsSync(join(folder, "made.txt")); i++) await new Promise((r) => setTimeout(r, 50));
	expect(existsSync(join(folder, "made.txt"))).toBe(true);
	// The same one answered again, from another window: already.
	expect(await client.call("decisions.answer", { decision: d!.id, answer: "allow", hash: d!.hash })).toEqual({ result: "already" });
});

test("edits ride along with an answer that goes ahead: a plan's changed steps, an agent call's changed arguments", async () => {
	const { decisions, sent } = conversation([prompt({ id: "p", kind: "plan", title: "Rename the store", steps: ["Move it", "Fix imports"] })]);
	const [plan] = await decisions.current();
	await decisions.answer({ decision: plan!.id, answer: "allow", hash: plan!.hash, plan: { summary: "Rename it", steps: ["Fix imports", "Move it"] } });
	expect(sent).toEqual([{ ref, id: "p", response: { decision: "allow", summary: "Rename it", steps: ["Fix imports", "Move it"] } }]);

	const decided: unknown[] = [];
	const agents = new Decisions(() => {});
	const approval: ApprovalItem = { kind: "approval", id: "approval:a1", at, approvalId: "a1", tool: "send_message", title: "Send", args: { text: "6" }, status: "pending", expiresAt: "2099-01-01T00:00:00.000Z", always: "" };
	agents.add(agentDecisions({ approvals: async () => [{ agent: { kind: "agent", id: "agt_1" }, agentName: "Helper", approval }], decide: async (_r, _id, d) => void decided.push(d) }));
	const [d] = await agents.current();
	// A deny carries no edits; an allow carries the arguments you changed.
	await agents.answer({ decision: d!.id, answer: "deny", hash: d!.hash, args: { text: "7" }, note: "not today" });
	await agents.answer({ decision: d!.id, answer: "allow", hash: d!.hash, args: { text: "7" } });
	expect(decided).toEqual([{ approve: false, reason: "not today" }, { approve: true, args: { text: "7" } }]);
});
