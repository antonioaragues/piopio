import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalAsk, ApprovalItem, DecisionProgress } from "@piopio/protocol";
import { editable, emailFields } from "@piopio/runtime";
import { expect, test } from "vitest";
import { agentDecisions } from "../src/agent-decisions.js";
import type { ConnectorHub } from "../src/connectors/hub.js";
import { isPlain, outlook } from "../src/connectors/outlook.js";
import { applyRevision } from "../src/connectors/revised.js";
import { type Confirm, connectorTools } from "../src/connectors/tools.js";
import { Decisions } from "../src/decisions.js";

// Fix it, and see it done (docs/spec/59 WC-1): changing what waits, Undo, and the line that follows the call's result.

const who = "ana@example.com";
const ask = (body = "Hi Anna"): ApprovalAsk => ({ question: `Save a draft to **${who}**?`, done: `Saved a draft to **${who}**`, notDone: `Didn't save the draft to **${who}**`, verb: "Save draft", heading: "Offer", text: body, context: "me@example.com", fields: editable(emailFields({ to: [who], subject: "Offer", body }), ["to", "subject", "body"]) });

function waiting(options: { file?: string; reports?: boolean; decide?: () => Promise<void>; resultWait?: number } = {}) {
	const approval: ApprovalItem = { kind: "approval", id: "approval:a1", at: "2026-12-22T10:00:00.000Z", approvalId: "a1", tool: "mail_draft", title: "Save a draft", args: { to: [who], subject: "Offer", body: "Hi Anna" }, ask: ask(), status: "pending", expiresAt: "2099-01-01T00:00:00.000Z" };
	const decided: Record<string, unknown>[] = [];
	const finished: { id: string; progress: DecisionProgress }[] = [];
	const items = [approval];
	const decisions = new Decisions(() => {}, { ...(options.file ? { revisionsFile: options.file } : {}), finished: (e) => finished.push(e), ...(options.resultWait ? { resultWait: options.resultWait } : {}) });
	decisions.add(
		agentDecisions({
			approvals: async () => items.map((a) => ({ agent: { kind: "agent", id: "agt_1" }, agentName: "Helper", approval: a })),
			apply: applyRevision(() => []),
			reports: () => options.reports ?? true,
			decide: async (_ref, _id, d) => {
				await options.decide?.();
				decided.push(d);
				items.length = 0;
			},
		}),
	);
	return { decisions, decided, finished, approval, items, one: async () => (await decisions.current())[0]! };
}
const body = (text: string) => [{ id: "body", value: { text } }];

test("a change replaces what waits: a new hash, the old one refused, and the call runs with it", async () => {
	const { decisions, decided, finished, one } = waiting();
	const asked = await one();
	const revised = await decisions.revise({ decision: asked.id, hash: asked.hash, fields: [...body("Hi Ana"), { id: "to", value: { people: ["eva@example.com"] } }] });
	expect(revised).toMatchObject({ result: "taken", decision: { title: "Save a draft to eva@example.com?", content: { revision: { by: "you" }, body: "To: eva@example.com\nSubject: Offer\n\nHi Ana" } } });
	const now = await one();
	expect(now).toEqual(revised.decision);
	expect(now.hash).not.toBe(asked.hash);
	// Whoever saw the first version (the phone, a notification) can't approve this one, nor change it.
	expect(await decisions.answer({ decision: asked.id, answer: "allow", hash: asked.hash })).toMatchObject({ result: "changed", decision: { hash: now.hash } });
	expect(await decisions.revise({ decision: asked.id, hash: asked.hash, fields: body("x") })).toMatchObject({ result: "changed" });
	expect(decided).toEqual([]);
	expect(await decisions.answer({ decision: now.id, answer: "allow", hash: now.hash })).toEqual({ result: "taken", progress: { state: "doing", line: "Saving a draft to eva@example.com…" } });
	expect(decided).toMatchObject([{ approve: true, args: { to: ["eva@example.com"], subject: "Offer", body: "Hi Ana" }, ask: { done: "Saved a draft to **eva@example.com**" } }]);
	decisions.ended(now.id, "done");
	expect(finished).toEqual([{ id: now.id, progress: { state: "done", line: "Saved a draft to eva@example.com" } }]);
});

test("Undo gives back what was asked; a change survives a restart, and leaves with its decision", async () => {
	const file = join(mkdtempSync(join(tmpdir(), "piopio-revisions-")), "decision-revisions.json");
	const a = waiting({ file });
	const asked = await a.one();
	await a.decisions.revise({ decision: asked.id, hash: asked.hash, fields: body("Hi Ana") });
	const again = waiting({ file });
	const kept = await again.one();
	expect(kept.content.fields!.find((f) => f.id === "body")).toMatchObject({ value: { text: "Hi Ana" }, asked: { text: "Hi Anna" }, changedBy: "you" });
	expect((await again.decisions.revise({ decision: kept.id, hash: kept.hash, fields: null })).decision).toEqual(asked);
	expect(existsSync(file)).toBe(false);
	// Written back by hand to what it said: no change either.
	const edited = (await again.decisions.revise({ decision: asked.id, hash: asked.hash, fields: body("Hi Ana") })).decision!;
	expect(readFileSync(file, "utf8")).toContain("Hi Ana");
	expect((await again.decisions.revise({ decision: asked.id, hash: edited.hash, fields: body("Hi Anna") })).decision).toEqual(asked);
	const last = (await again.decisions.revise({ decision: asked.id, hash: asked.hash, fields: body("Hi Ana") })).decision!;
	expect(await again.decisions.answer({ decision: last.id, answer: "deny", hash: last.hash })).toEqual({ result: "taken", progress: { state: "declined", line: `Didn't save the draft to ${who}` } });
	expect(existsSync(file)).toBe(false);
	expect(again.decided).toEqual([{ approve: false }]);
});

test("bad values are refused, and what was asked changing in the app drops the change", async () => {
	const { decisions, approval, one } = waiting();
	const asked = await one();
	await expect(decisions.revise({ decision: asked.id, hash: asked.hash, fields: [{ id: "to", value: { people: ["Ana"] } }] })).rejects.toThrow("“Ana” isn't an email address.");
	expect(await one()).toEqual(asked);
	const mine = (await decisions.revise({ decision: asked.id, hash: asked.hash, fields: body("Hi Ana") })).decision!;
	approval.ask = ask("Another text");
	const r = await decisions.answer({ decision: mine.id, answer: "allow", hash: mine.hash });
	expect(r.result).toBe("changed");
	expect(r.decision!.content.body).toContain("Another text");
	expect(r.decision!.content.revision).toBeUndefined();
});

test("the line follows the result: early, failed, late or never known", async () => {
	// Its result comes before the answer returns.
	const fast = waiting({ decide: async () => fast.decisions.ended("agent:agt_1:a1", "done") });
	const f = await fast.one();
	expect((await fast.decisions.answer({ decision: f.id, answer: "allow", hash: f.hash })).progress).toEqual({ state: "done", line: `Saved a draft to ${who}` });
	expect(fast.finished).toEqual([]);

	const slow = waiting({ resultWait: 20 });
	const s = await slow.one();
	await slow.decisions.answer({ decision: s.id, answer: "allow", hash: s.hash });
	await expect.poll(() => slow.finished.map((e) => e.progress.state)).toEqual(["unknown"]);
	slow.decisions.ended(s.id, "failed", "Outlook asks you to sign in again.\nmore");
	expect(slow.finished[1]!.progress).toEqual({ state: "failed", line: `Didn't save the draft to ${who}: Outlook asks you to sign in again.` });

	const cloud = waiting({ reports: false });
	const c = await cloud.one();
	expect((await cloud.decisions.answer({ decision: c.id, answer: "allow", hash: c.hash })).progress?.state).toBe("unknown");

	// It couldn't be given: it still waits, with the change.
	const broken = waiting({ decide: async () => { throw new Error("Outlook couldn't change the draft (401)."); } });
	const b = await broken.one();
	const mine = (await broken.decisions.revise({ decision: b.id, hash: b.hash, fields: body("Hi Ana") })).decision!;
	await expect(broken.decisions.answer({ decision: mine.id, answer: "allow", hash: mine.hash })).rejects.toThrow("(401)");
	expect(await broken.one()).toEqual(mine);
});

test("changed from another window as you press Send: it isn't sent", async () => {
	const { decisions, decided, one } = waiting();
	const asked = await one();
	const yes = decisions.answer({ decision: asked.id, answer: "allow", hash: asked.hash });
	const theirs = decisions.revise({ decision: asked.id, hash: asked.hash, fields: body("Theirs") });
	const [answered, revised] = await Promise.all([yes, theirs]);
	// Whichever came first, what ran is what the yes was for.
	if (answered.result === "changed") expect(decided).toEqual([]);
	else expect(decided).toEqual([{ approve: true }]);
	expect(["taken", "already", "changed"]).toContain(revised.result);
});

/** One Outlook mailbox and calendar, with a draft it keeps. */
function apps() {
	const draft = { id: "d1", subject: "Offer", to: ["Ana Ruiz <ana@example.com>"], from: "", received: "", preview: "", body: "Hi Anna", isDraft: true, plain: true };
	const sent: unknown[] = [];
	const created: unknown[] = [];
	const account = { id: "outlook:1", connector: "outlook", label: "me@example.com" };
	const mailbox = { read: async () => structuredClone(draft), update: async (_id: string, change: object) => void Object.assign(draft, change), send: async () => void sent.push(structuredClone(draft)) };
	const calendar = { create: async (e: { title: string; start: string; end: string }) => (created.push(e), { id: "e1", allDay: false, ...e }) };
	const hub = { definition: () => ({ name: "Outlook" }), permission: () => "ask", calendars: () => [{ account, calendar, name: "Outlook" }], mailboxes: () => [{ account, mailbox, name: "Outlook" }], mcpUses: () => [], groupFor: () => undefined, allow: async () => {} } as unknown as ConnectorHub;
	const tools = connectorTools(hub, "chat");
	return { tool: (name: string) => tools.find((t) => t.name === name)!, tools, draft, sent, created, mailbox };
}
/** Answers a card as Home does after a change. */
const changing = (tools: ReturnType<typeof connectorTools>, edits: { id: string; value: object }[], asked: string[] = []): Confirm => async (request) => {
	asked.push(request.ask!.question);
	if (asked.length > 1) return { approved: false };
	const { revisedAsk } = await import("@piopio/runtime");
	return { approved: true, revised: await applyRevision(() => tools)(request.tool, request.args, { edits: edits as never, ask: revisedAsk(request.ask!, edits as never, "you") }) };
};

test("a chat's call runs with the change, asks once, and its result says so", async () => {
	const { tool, tools, created } = apps();
	const asked: string[] = [];
	const when = { start: "2026-12-25T10:00:00Z", end: "2026-12-25T11:00:00Z", allDay: false };
	const r = await tool("calendar_create_event").run({ title: "Sync", start: "2026-12-24T10:00:00Z", end: "2026-12-24T11:00:00Z", attendees: ["ana@example.com"] }, changing(tools, [{ id: "when", value: { when } }], asked));
	expect(asked).toHaveLength(1);
	expect(created).toMatchObject([{ title: "Sync", start: when.start, end: when.end, attendees: ["ana@example.com"] }]);
	expect(r.text).toContain("Created: ");
	expect(r.text).toContain("[The user changed “When” before allowing this");
});

test("a chat's draft is changed in the mailbox, then sent; one the mailbox rewrites, or that changes after, isn't", async () => {
	const good = apps();
	const edits = [{ id: "body", value: { text: "Hi Ana" } }];
	const r = await good.tool("mail_send").run({ draft_id: "outlook:1#d1" }, changing(good.tools, edits));
	expect(good.sent).toMatchObject([{ body: "Hi Ana", to: ["Ana Ruiz <ana@example.com>"] }]);
	expect(r.text).toMatch(/^Sent “Offer”[^]*The user changed “Text”/);

	const bad = apps();
	bad.mailbox.update = async () => void (bad.draft.body = "Something else");
	await expect(bad.tool("mail_send").run({ draft_id: "outlook:1#d1" }, changing(bad.tools, edits))).rejects.toThrow("didn't keep your changes");
	expect(bad.sent).toEqual([]);

	// Changed by someone between your yes and the sending: it asks again with what it says now.
	const moved = apps();
	const asked: string[] = [];
	const yes = changing(moved.tools, edits, asked);
	const out = await moved.tool("mail_send").run({ draft_id: "outlook:1#d1" }, async (request) => {
		const answer = await yes(request);
		if (asked.length === 1) moved.draft.to = ["other@example.com"];
		return answer;
	});
	expect(asked).toEqual(["Send this email to **Ana Ruiz <ana@example.com>**?", "Send this email to **other@example.com**?"]);
	expect(out.text).toContain("The user declined");
	expect(moved.sent).toEqual([]);
});

test("Outlook: only what changed is written, and a draft with formatting keeps its text locked", async () => {
	expect(isPlain({ contentType: "text", content: "Hi" })).toBe(true);
	expect(isPlain({ contentType: "html", content: '<html><head><meta charset="utf-8"></head><body><div class="PlainText">Hi<br>there</div></body></html>' })).toBe(true);
	expect(isPlain({ contentType: "html", content: "<html><body><p>Hi <b>Ana</b></p></body></html>" })).toBe(false);
	const calls: { path: string; method?: string; body?: unknown }[] = [];
	const box = outlook.mailbox!(async (path, init) => {
		calls.push({ path, ...(init?.method ? { method: init.method, body: JSON.parse(String(init.body)) } : {}) });
		return Response.json({ id: "d1", subject: "Offer", isDraft: true, body: { contentType: "html", content: "<p>Hi <i>Ana</i></p>" } });
	});
	await box.update("d1", { to: ["Ana Ruiz <ana@example.com>", "luis@example.com"], body: "Hi" });
	expect(calls).toEqual([{ path: "/v1.0/me/messages/d1", method: "PATCH", body: { toRecipients: [{ emailAddress: { address: "ana@example.com", name: "Ana Ruiz" } }, { emailAddress: { address: "luis@example.com" } }], body: { contentType: "text", content: "Hi" } } }]);
	expect((await box.read("d1")).plain).toBeUndefined();
	const formatted = apps();
	formatted.draft.plain = false;
	const { ask: words } = (await formatted.tool("mail_send").words!({ draft_id: "outlook:1#d1" }))!;
	expect(words.fields!.filter((f) => f.editable).map((f) => f.id)).toEqual(["to", "subject"]);
	expect(words.locked).toBe("Its text has formatting: change it in Outlook.");
});
