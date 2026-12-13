import { expect, test } from "vitest";
import { continuation, goalExtension, goalPrompt, MAX_COST_USD, type GoalBridge } from "../src/goal.js";

/** A stand-in for pi's API: the handlers and the command, the notes the goal writes, and a branch whose cost we set. */
function harness(bridge?: GoalBridge) {
	const handlers: Record<string, ((event: object, ctx: object) => unknown)[]> = {};
	const commands: Record<string, { handler: (args: string, ctx: object) => Promise<void> }> = {};
	const notes: string[] = [];
	const sent: string[] = [];
	const branch: object[] = [];
	const ctx = { sessionManager: { getBranch: () => branch }, ui: { notify: () => {} } };
	goalExtension(bridge)({
		on: (name: string, fn: (event: object, ctx: object) => unknown) => (handlers[name] ??= []).push(fn),
		registerCommand: (name: string, c: { handler: (args: string, ctx: object) => Promise<void> }) => (commands[name] = c),
		registerTool: () => {},
		appendEntry: (customType: string, data: unknown) => branch.push({ type: "custom", customType, data }),
		sendMessage: (m: { content: string }, o: { triggerTurn: boolean }) => (o.triggerTurn ? sent : notes).push(m.content),
		sendUserMessage: (text: string) => sent.push(text),
	} as never);
	const spend = (usd: number) => branch.push({ type: "message", message: { role: "assistant", usage: { cost: { total: usd } } } });
	const settle = () => {
		for (const fn of handlers.agent_before_settle ?? []) fn({ outcome: "completed" }, ctx);
		for (const fn of handlers.agent_settled ?? []) fn({ aborted: false }, ctx);
	};
	return { goal: (args: string) => commands.goal!.handler(args, ctx), spend, settle, notes, sent };
}

test("a goal stops at its budget of this session's model spend, counted from when it was set; continue gives it more", async () => {
	const h = harness();
	h.spend(10); // spent before the goal: not counted
	await h.goal("make the tests pass");
	expect(h.notes[0]).toContain(`up to 25 rounds or $${MAX_COST_USD.toFixed(2)}`);
	h.spend(3);
	h.settle();
	expect(h.sent.at(-1)).toContain("Round 2 of 25");
	h.spend(3);
	h.settle();
	expect(h.notes.at(-1)).toBe("Goal stopped at its budget: $6.00 spent, of $5.00, without being done. /goal continue gives it another $5.00.");
	const rounds = h.sent.length;
	h.settle(); // stopped: no more rounds
	expect(h.sent.length).toBe(rounds);
	await h.goal("continue");
	h.spend(1);
	h.settle();
	expect(h.sent.at(-1)).toContain("Keep going toward the goal");
	expect(h.notes.at(-1)).not.toContain("Goal stopped");
});

// Roadmap HL1: the model sees its limits, so it can plan to fit instead of being cut off.
test("the prompt names the goal's rounds and dollars, and each round says what's spent and for how long", async () => {
	const h = harness();
	await h.goal("make the tests pass");
	h.spend(1.2);
	h.settle();
	expect(h.sent.at(-1)).toMatch(/^Keep going toward the goal: make the tests pass\n\(Round 2 of 25 · \$1\.20 of \$5\.00 spent · 0 min so far\. /);
	const goal = { objective: "x", status: "active" as const, rounds: 3, maxRounds: 25, maxCostUsd: 5, startedAt: 0 };
	expect(goalPrompt(goal)).toContain("You have up to 25 rounds and $5.00 of this session's model for it, and Piopio stops it at either");
	expect(continuation(goal, 2.5, 125 * 60_000)).toContain("(Round 3 of 25 · $2.50 of $5.00 spent · 2 h 5 min so far.");
	// A goal set before these existed says what it knows.
	expect(continuation({ objective: "x", status: "active", rounds: 2, maxRounds: 25 })).toContain("(Round 2 of 25. When");
});

// Roadmap HL8: one cap for the goal and the work it starts.
test("its subagents' spending since the goal was set counts toward the cap", async () => {
	let delegated = 0;
	const asked: number[] = [];
	const h = harness({ delegatedUsd: (since) => (asked.push(since), delegated) });
	await h.goal("make the tests pass");
	h.spend(1);
	delegated = 2;
	h.settle();
	expect(h.sent.at(-1)).toContain("$3.00 of $5.00 spent");
	delegated = 4.5;
	h.settle();
	expect(h.notes.at(-1)).toBe("Goal stopped at its budget: $5.50 spent, of $5.00, without being done. /goal continue gives it another $5.00.");
	expect(asked.every((t) => t > 0 && t <= Date.now())).toBe(true);
});
