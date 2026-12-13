import { expect, test } from "vitest";
import { runBudgetExtension } from "../src/tools/run-budget.js";

// Roadmap HL1: an automation's run on pi hears where it stands against its budget, on a tool's result, once per mark.
test("the note goes on the tool result that passes a mark, keeps the result's structured part, and only while it's a run", async () => {
	let budget: { limitUsd: number; spentUsd: number } | undefined = { limitUsd: 0.5, spentUsd: 0.1 };
	let onResult: ((event: object) => Promise<unknown>) | undefined;
	runBudgetExtension({ budget: async () => budget })({ on: (_name: string, fn: (event: object) => Promise<unknown>) => (onResult = fn) } as never);
	const result = (text: string) => onResult!({ type: "tool_result", toolCallId: "c", input: {}, content: [{ type: "text", text }], structuredContent: { ok: true }, isError: false }) as Promise<{ content: { text: string }[]; structuredContent?: unknown } | undefined>;
	expect(await result("a")).toBeUndefined();
	budget = { limitUsd: 0.5, spentUsd: 0.3 };
	expect(await result("b")).toEqual({ content: [{ type: "text", text: "b" }, { type: "text", text: "\n\n[Budget] $0.30 of this run's $0.50 spent, $0.20 left." }], structuredContent: { ok: true } });
	expect(await result("c")).toBeUndefined();
	budget = { limitUsd: 0.5, spentUsd: 0.45 };
	expect((await result("d"))?.content[1]?.text).toContain("Wrap up");
	budget = undefined;
	expect(await result("e")).toBeUndefined();
});
