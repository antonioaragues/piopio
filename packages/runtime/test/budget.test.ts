import { expect, test } from "vitest";
import { budgetIntro, budgetNote } from "../src/context/budget.js";
import { Peers, type PeerLog } from "../src/agents/peers.js";

// Roadmap HL1: a run is told its budget when it starts and again as it runs down.
test("a run is told at half, 80% and 95% of its budget, each once, the highest passed first", () => {
	expect(budgetIntro(0.5)).toMatch(/^This run has a budget of \$0\.50, and Piopio stops it there\./);
	expect(budgetNote(0.5, 0.2, 0)).toBeUndefined();
	expect(budgetNote(0.5, 0.26, 0)).toEqual({ mark: 0.5, line: "[Budget] $0.26 of this run's $0.50 spent, $0.24 left." });
	expect(budgetNote(0.5, 0.3, 0.5)).toBeUndefined();
	expect(budgetNote(0.5, 0.41, 0.5)).toEqual({ mark: 0.8, line: "[Budget] $0.41 of this run's $0.50 spent, $0.09 left. Wrap up: finish the most useful part, then say what's done and what's left." });
	// Past two marks at once: only the latest is said.
	expect(budgetNote(1, 0.97, 0)?.mark).toBe(0.95);
	expect(budgetNote(1, 1.2, 0.8)?.line).toBe("[Budget] $1.20 of this run's $1.00 spent, $0.00 left. Stop calling tools soon: say what's done and what's left.");
	expect(budgetNote(0, 5, 0)).toBeUndefined();
});

// Roadmap HL8: what a run's messages to other agents cost them counts against the run's budget.
test("delegated cost: the exchanges a conversation started, each counted once, not other conversations'", async () => {
	const log = (id: string, traceId: string, conversation?: string, side: PeerLog["side"] = "out"): PeerLog => ({ id, traceId, hop: 1, mode: "ask", from: { id: "a", name: "A" }, to: { id: "b", name: "B" }, text: "", at: "", status: "replied", side, ...(conversation ? { conversation } : {}) });
	const costs: Record<string, number> = { t1: 0.2, t2: 0.15, t3: 9 };
	const peers = new Peers({
		read: async () => ({ peerLog: [log("m1", "t1", "run-1"), log("m2", "t1", "run-1"), log("m3", "t2", "run-1"), log("m4", "t3", "person-1"), log("m5", "t3", undefined, "in")] }),
		traceCost: async (t: string) => costs[t] ?? 0,
		definition: () => ({ id: "a", name: "A", contacts: [], tools: { builtin: [] } }),
	} as never);
	expect(await peers.delegatedCost("run-1")).toBeCloseTo(0.35);
	expect(await peers.delegatedCost("run-2")).toBe(0);
});
