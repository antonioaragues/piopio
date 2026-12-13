import { expect, test } from "vitest";
import type { AgentDefinition } from "@piopio/runtime";
import { describeAgentChange } from "../src/agent-change.js";

const def = (more: Partial<AgentDefinition> = {}): AgentDefinition =>
	({ version: 1, id: "agt_x", slug: "rita", name: "Rita", models: { default: "faux:faux-1" }, tools: { builtin: ["memory"] }, contacts: [{ id: "owner", name: "Ana", role: "owner" }], ...more }) as AgentDefinition;
const was = { definition: def(), instructions: "# Rita\nWatch prices." };

test("an agent's History line says what a Setup save changed", () => {
	expect(describeAgentChange(was, { definition: def({ policies: { quietHours: "22:30-07:30", budgetUsdPerMonth: 25 } }), instructions: was.instructions })).toBe("Changed quiet hours and monthly budget");
	expect(describeAgentChange(was, { definition: def(), instructions: "# Rita\nWatch prices.\nWeekly, a summary.\nIn Spanish." })).toBe("Changed its instructions (+2 −0 lines)");
	expect(describeAgentChange(was, { definition: def({ models: { default: "anthropic/claude-haiku-5.5" } }), instructions: was.instructions })).toBe("Changed its model to claude-haiku-5.5");
	expect(describeAgentChange(was, { definition: def({ name: "Rita Prices" }), instructions: was.instructions })).toBe("Renamed to “Rita Prices”");
	expect(describeAgentChange(was, { definition: def({ name: "R", timezone: "Europe/Madrid", policies: { quietHours: "22:00-07:00" }, thinking: "low" }), instructions: was.instructions })).toBe("Changed its name, thinking and 2 more");
	expect(describeAgentChange(was, was)).toBe("Saved without changes");
	expect(describeAgentChange(undefined, was)).toBe("Edit the definition");
});
