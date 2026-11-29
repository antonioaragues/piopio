import { expect, test } from "vitest";
import { reviewPrompt } from "../src/code-review.js";

// Evals E2 (2026-11-29): a reviewer runs in Read only, which refuses every command (05 AP3b). An ACP agent's refusal
// carries no reason, so Antigravity tried `git status`, got an empty failure and stopped without reporting. The prompt
// says it first: no commands, the diff is attached, read the files.
test("the reviewer is told commands are refused, and to read files with the diff it already has", () => {
	const prompt = reviewPrompt("branch simplify-total against main");
	expect(prompt).toContain("commands (git included) are refused, so read the files with your file tools");
	expect(prompt).toContain("The diff is attached as changes.diff");
	expect(prompt).toContain("call report_findings once");
});
