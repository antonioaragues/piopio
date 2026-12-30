import { expect, test } from "vitest";
import { REMIND_AFTER, TODO_REMINDER, todosExtension, type Todo } from "../src/todos.js";

/** A stand-in for pi's API: the handlers, and a run of requests as the model makes them. */
function harness(branch: object[] = []) {
	const handlers: Record<string, ((event: object, ctx: object) => unknown)[]> = {};
	todosExtension()({
		on: (name: string, fn: (event: object, ctx: object) => unknown) => (handlers[name] ??= []).push(fn),
		registerTool: () => {},
	} as never);
	const ctx = { sessionManager: { getBranch: () => branch } };
	const fire = (name: string, event: object) => (handlers[name] ?? []).map((fn) => fn({ entries: [], ...event }, ctx)).find(Boolean) as { entries?: { customType: string; content: string; display: boolean }[]; continue?: boolean } | undefined;
	fire("session_start", {});
	const message = (todos?: Todo[]) => ({ role: "assistant", content: [{ type: "text", text: "…" }, ...(todos ? [{ type: "toolCall", id: "t", name: "todo", arguments: { items: todos } }] : [])] });
	return {
		/** A message from you: a new run. */
		ask: () => fire("before_agent_start", {}),
		/** One request that called tools (sending the list, or not); what the turn's end added. */
		step: (todos?: Todo[]) => fire("turn_end", { message: message(todos), toolResults: [{ role: "toolResult" }] }),
		/** The last request, with no tool calls, then the run settling. */
		finish: () => {
			fire("turn_end", { message: message(), toolResults: [] });
			return fire("agent_before_settle", { outcome: "completed" });
		},
	};
}

const plan = (...statuses: Todo["status"][]): Todo[] => statuses.map((status, i) => ({ text: `Step ${i + 1}`, status }));

test("a list sent once and never again gets a note in a long turn and one before finishing (the 2026-12-15 run)", () => {
	const h = harness();
	h.ask();
	h.step(plan("in_progress", "pending", "pending"));
	const notes = Array.from({ length: 2 * REMIND_AFTER }, () => h.step()).filter(Boolean);
	expect(notes).toHaveLength(2);
	expect(notes[0]!.entries).toEqual([{ type: "custom_message", customType: TODO_REMINDER, content: expect.stringContaining(`last ${REMIND_AFTER} steps`), display: false }]);
	expect(notes[0]!.entries![0]!.content).toContain("- [pending] Step 2");
	expect(notes[0]!.continue).toBeUndefined(); // the turn goes on by itself
	const end = h.finish();
	expect(end?.continue).toBe(true);
	expect(end?.entries?.[0]?.content).toContain("Before you finish: your checklist still shows 3 of 3 not done");
	// Once per message: it can't loop.
	expect(h.finish()).toBeUndefined();
	// A new message may get it again.
	h.ask();
	h.step();
	h.step();
	expect(h.finish()?.continue).toBe(true);
});

test("a model that keeps its list gets no note", () => {
	const h = harness();
	h.ask();
	for (let i = 0; i < 3 * REMIND_AFTER; i++) expect(h.step(i % 3 === 0 ? plan("in_progress", "pending") : undefined)).toBeUndefined();
	h.step(plan("done", "done"));
	expect(h.finish()).toBeUndefined();
});

test("a list it just sent is current at the end, even with steps still to do (it may be waiting for you)", () => {
	const h = harness();
	h.ask();
	h.step(plan("done", "pending"));
	expect(h.finish()).toBeUndefined();
});

test("the list comes back from the session, so a reopened session still checks it", () => {
	const branch = [{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", name: "todo", arguments: { items: plan("done", "in_progress") } }] } }];
	const h = harness(branch);
	h.ask();
	h.step();
	h.step();
	expect(h.finish()?.entries?.[0]?.content).toContain("1 of 2 not done");
});

test("waiting steps count as open until done", () => {
	const h = harness();
	h.ask();
	h.step(plan("done", "waiting", "pending"));
	h.step();
	h.step();
	expect(h.finish()?.entries?.[0]?.content).toContain("2 of 3 not done");
});
