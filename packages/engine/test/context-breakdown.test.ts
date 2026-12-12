import { expect, test } from "vitest";
import { estimate, scaleTo } from "../src/runtimes/context-breakdown.js";

test("the categories are scaled to pi's total and keep their shares", () => {
	const groups = [
		{ kind: "instructions" as const, tokens: 300, parts: [{ label: "Piopio guidelines", tokens: 300 }] },
		{ kind: "conversation" as const, tokens: 700, parts: [{ label: "Your messages", tokens: 500 }, { label: "Thinking", tokens: 200 }] },
	];
	const scaled = scaleTo(groups, 2_000);
	expect(scaled.map((g) => g.tokens)).toEqual([600, 1_400]);
	expect(scaled[1]!.parts).toEqual([{ label: "Your messages", tokens: 1_000 }, { label: "Thinking", tokens: 400 }]);
	expect(scaleTo(groups, 500).reduce((n, g) => n + g.tokens, 0)).toBe(500);
});

test("nothing to spread leaves the estimates as they are", () => {
	expect(scaleTo([], 1_000)).toEqual([]);
	const empty = [{ kind: "tools" as const, tokens: 0, parts: [] }];
	expect(scaleTo(empty, 1_000)).toBe(empty);
});

test("pi's prompt sections get their own labels, codemode's MCP servers (pi 1.9.0) and the model (pi 1.9.1) included", () => {
	const tagged = (name: string, text: string) => `<${name}>\n${text}\n</${name}>`;
	const sections = { preamble: "You are the agent in Piopio.", codemode: tagged("codemode", "github: GitHub's API. ".repeat(40)), model: tagged("model", "You are powered by the model X (provider: y)."), cwd: tagged("cwd", "/p") };
	const [instructions] = estimate([{ role: "system", content: "", sections, timestamp: 0 }] as never);
	const labels = Object.fromEntries(instructions!.parts.map((part) => [part.label, part.tokens]));
	expect(labels["MCP servers and script tools"]).toBe(Math.ceil(sections.codemode.length / 4));
	expect(labels["Model"]).toBe(Math.ceil(sections.model.length / 4));
	expect(labels["Other instructions"]).toBe(Math.ceil((sections.preamble.length + sections.cwd.length) / 4));
});
