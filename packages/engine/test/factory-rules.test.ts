import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { decisionOf } from "../src/factories/decisions.js";
import { caughtBy, ruled, rulesFrom, rulesInFile, rulesPrompt, withRule, type Rules } from "../src/factories/rules.js";
import { git, setup } from "./factory-line.js";

/** Your rules for Review (docs/spec/56 SF54). */

const none: Rules = { next: 1, list: [] };
const diff = new Set(["src/receipt.js"]);

test("Review says of each rule whether it holds, and only a place in the diff counts as one", () => {
	const own = [{ id: "R1", text: "Prices use money()", sends: true as const, at: "" }, { id: "R2", text: "No new globals", at: "" }, { id: "R3", text: "Names in English", at: "" }];
	const file = [{ id: "F1", text: "Keep functions short" }];
	const said = ruled("Fine.\n\n## Rules\n- R1: broken at src/receipt.js:42 because it writes “€12.00”\n- **R2**: holds\n- F1 (tells): broken at docs/other.md:3 it's long\n\nVerdict: send back", own, file, diff);
	expect(said).toEqual([
		{ id: "R1", text: "Prices use money()", sends: true, result: "broken", path: "src/receipt.js", line: 42, what: "it writes “€12.00”" },
		{ id: "R2", text: "No new globals", result: "holds" },
		{ id: "R3", text: "Names in English", result: "unsaid" },
		{ id: "F1", text: "Keep functions short", file: true, result: "broken", what: "it's long" },
	]);
	// What was sent back for, and holds now, says so; one still broken doesn't yet.
	expect(ruled("## Rules\n- R1: holds", own, [], diff, said)[0]).toMatchObject({ result: "holds", caught: true });
	expect(ruled("## Rules\n- R1: broken at src/receipt.js:9", own, [], diff, said)[0]).not.toHaveProperty("caught");
	expect(ruled("No part.\nR1: broken at src/receipt.js:1", own, [], diff)[0]!.result).toBe("unsaid");
	expect(caughtBy([{ rules: said }, { rules: ruled("## Rules\n- R1: holds", own, [], diff, said) }, {}])).toEqual(new Map([["R1", 2]]));
});

test("a rule is one line, said once, and keeps its number", () => {
	const one = withRule(none, { text: " Prices use\n money() ", sends: true }, "t1");
	expect(one.rule).toEqual({ id: "R1", text: "Prices use money()", sends: true, at: "t1" });
	expect(() => withRule(one.rules, { text: "prices use MONEY()" }, "t2")).toThrow("already");
	expect(() => withRule(one.rules, { text: " " }, "t2")).toThrow("Write the rule");
	expect(() => withRule(one.rules, { text: "x".repeat(301) }, "t2")).toThrow("one line");
	const told = withRule(one.rules, { id: "R1", text: "Prices use money()" }, "t2");
	expect(told.rule).toEqual({ id: "R1", text: "Prices use money()", at: "t1" });
	expect(withRule({ ...told.rules, list: [] }, { text: "Another", from: 3 }, "t3").rule).toMatchObject({ id: "R2", from: 3 });
	expect(rulesFrom(told.rules)).toEqual(told.rules);
	for (const bad of [undefined, { next: 1, list: [{ id: "../x", text: "a", at: "" }] }, { next: 1, list: [{ id: "R1", at: "" }] }]) expect(() => rulesFrom(bad)).toThrow();
	expect(rulesInFile("# Review\n\nHow we review.\n\n## Send back\n- Prices use money()\n* No globals\n\n1. Names in English")).toEqual([{ id: "F1", text: "Prices use money()" }, { id: "F2", text: "No globals" }, { id: "F3", text: "Names in English" }]);
	expect(rulesPrompt([], [])).toBe("");
});

test("a rule of yours that's broken sends the job back whatever the verdict; the repository's only tells", async () => {
	const s = setup({ review: ["Looks good.\n\n## Rules\n- R1: broken at feature.txt:1 because it says on\n- R2: holds\n- F1: broken at feature.txt:1 because it's short\n\nVerdict: ship", "Now fine.\n\n## Rules\n- R1: holds\n- R2: broken at feature.txt:1 because it's loud\n- F1: broken at feature.txt:1 because it's short\n\nVerdict: ship"], implement: [(c) => writeFileSync(join(c, "feature.txt"), "on\n"), (c) => writeFileSync(join(c, "feature.txt"), "ON\n")] });
	// The job's own branch can't change what it's held to: the base's file is read.
	writeFileSync(join(s.repo, "REVIEW.md"), "## Send back\n- Files are long\n");
	git(s.repo, "add", "-A");
	git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "review");
	const { id } = s.factory;
	s.factories.setRule(id, { text: "Features say ON", sends: true });
	s.factories.setRule(id, { text: "Nothing is loud" });
	const said: string[] = [];
	const go = s.host.continueStation;
	s.host.continueStation = async (conversation, text, signal) => (said.push(text), go(conversation, text, signal));
	const job = await s.answer(await s.settled((await s.start()).id), "approve");
	expect(s.told.review).toContain("- R1 (sends back): Features say ON\n- R2 (tells): Nothing is loud\n- F1 (tells): Files are long");
	expect(said.find((x) => x.includes("Review sent it back"))).toContain("- The change breaks a rule of this project: “Features say ON” feature.txt:1, it says on.");
	expect(job).toMatchObject({ returns: 1, gate: { kind: "ship" } });
	expect(job.steps.filter((x) => x.station === "review").map((x) => [x.status, x.summary])).toEqual([["sent_back", "Broke a rule of yours"], ["done", "Nothing blocking"]]);
	expect(job.rules).toEqual([
		{ id: "R1", text: "Features say ON", sends: true, result: "holds", caught: true },
		{ id: "R2", text: "Nothing is loud", result: "broken", path: "feature.txt", line: 1, what: "it's loud" },
		{ id: "F1", text: "Files are long", file: true, result: "broken", path: "feature.txt", line: 1, what: "it's short" },
	]);
	expect(decisionOf(s.factories, job, job.gate!).content.body).toContain("Your rule “Nothing is loud”: feature.txt:1, it's loud");
	expect(await s.factories.rules(id)).toMatchObject([{ id: "R1", caught: 1 }, { id: "R2", caught: 1 }]);
	expect(existsSync(join(s.factories.store.dir("rules"), `${s.factory.project}.json`))).toBe(true);
	s.factories.removeRule(id, "R2");
	expect(s.factories.rules(id).map((r) => r.id)).toEqual(["R1"]);
});
