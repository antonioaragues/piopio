import { expect, test } from "vitest";
import { parseBrief, parseClarify } from "../src/factories/brief.js";
import { edited } from "../src/factories/corrections.js";
import { decisionOf } from "../src/factories/decisions.js";
import { asksAnyway, touchesOf } from "../src/factories/hands-off.js";
import { DEFAULT_LOOK } from "../src/factories/look.js";
import type { Preset } from "../src/factories/model.js";
import { BRIEF, setup, type Script } from "./factory-line.js";

/** Hands-off (docs/spec/56 SF51): the factory approves its own brief, and asks before the merge. */

const TOUCHES = "\n\n## Touches\n- `feature.txt`\n- `test/feature.test.ts`: its test";

function line(script: Script = {}, preset: Preset = "hands_off") {
	const s = setup({ brief: `${BRIEF}${TOUCHES}`, preset, ...script });
	return { ...s, f: s.factory, add: async () => s.settled((await s.start()).id) };
}

test("it goes from the item to Ship without asking, and says there that you haven't read its brief", async () => {
	const s = line();
	const job = await s.add();
	expect(job.gate?.kind).toBe("ship");
	expect(job.brief).toMatchObject({ byItself: true, approvedAt: expect.any(String), requirements: 2 });
	expect(job.steps[0]!.summary ?? "").toContain("approved by the factory");
	expect(s.told.specify).toContain("## Touches");
	expect(s.told.specify).not.toContain("asks the person to approve");
	expect(decisionOf(s.factories, job, job.gate!)!.content.body).toMatch(/^You haven't read its brief[^\n]*\nA feature file appears\./);
});

test("Supervised asks for the brief, and a job keeps the way it started with", async () => {
	const s = line({}, "supervised");
	const job = await s.add();
	expect(job.gate).toMatchObject({ kind: "brief" });
	expect(job.gate!.because).toBeUndefined();
	expect(s.told.specify).not.toContain("## Touches");
	s.factories.update(s.f.id, { preset: "hands_off" });
	expect(s.factories.job(job.id).config.factory.preset).toBe("supervised");
	expect(() => s.factories.update(s.f.id, { preset: "lights_out" })).toThrow("turned on by itself");
});

test("it asks about a brief that it can't vouch for, with why, and approving it yourself counts as reading it", async () => {
	const s = line({ brief: `${BRIEF.replace("Check: `test -f feature.txt`", "Check: look at the page")}\n\n## Touches\n.github/workflows/ci.yml\nsrc/a.ts` });
	const job = await s.add();
	expect(job.gate).toMatchObject({ kind: "brief", because: ["Requirement 1 is critical, and no command proves it.", "It will change what CI runs: .github/workflows/ci.yml."] });
	expect(job.brief!.approvedAt).toBeUndefined();
	const text = `${BRIEF}${TOUCHES}`;
	const after = await s.answer(job, "edit", { text });
	expect(after.gate?.kind).toBe("ship");
	expect(after.brief!.byItself).toBeUndefined();
	expect(after.corrections).toEqual([{ what: "brief", at: expect.any(String), text: expect.stringContaining("- 1. **critical** The feature file exists. Check: look at the page\n") }]);
	expect(after.corrections![0]!.text).toContain("+ 1. **critical** The feature file exists. Check: `test -f feature.txt`");
});

test("what makes it ask", () => {
	const why = (text: string, o: { paths?: string[]; reproduces?: boolean } = {}) => asksAnyway(parseBrief(text), { ...DEFAULT_LOOK, paths: o.paths ?? [] }, { reproduces: o.reproduces ?? false });
	const touching = (...paths: string[]) => `${BRIEF}\n\n## Touches\n${paths.map((p) => `- ${p}`).join("\n")}`;
	expect(why(`${BRIEF}${TOUCHES}`)).toEqual([]);
	expect(why(`${BRIEF}${TOUCHES}`, { reproduces: true })).toEqual([]);
	expect(why(BRIEF)).toEqual(["It doesn't say which files it will change."]);
	expect(why("## What changes\nThings.\n\n## Touches\nsrc/a.ts")).toEqual(["It has no requirements to check the work against."]);
	for (const [path, says] of [["db/migrations/", "stored data"], ["`AGENTS.md`", "agents are told"], [".github", "what CI runs"], [".github/workflows/**", "what CI runs"], ["`.env`", "may hold a key"]] as const) expect(why(touching(path)).join(" "), path).toContain(says);
	// A folder of yours, a file in it, and a folder it's in.
	for (const path of ["src/billing/", "src/billing/total.ts", "src/", "src/billing"]) expect(why(touching(path), { paths: ["src/billing/"] }), path).toHaveLength(1);
	for (const path of ["src/billing-old/a.ts", "docs/"]) expect(why(touching(path), { paths: ["src/billing/"] }), path).toEqual([]);
	expect(touchesOf(touching("`src/a.ts`: the total", "test/a.test.ts, its test", "nothing else"))).toEqual(["src/a.ts", "test/a.test.ts"]);
});

test("what you send back is kept in your words", async () => {
	const s = line();
	const job = await s.add();
	const after = await s.answer(job, "send_back", { text: "Use the money helper" });
	expect(after.corrections).toEqual([{ what: "send_back", at: expect.any(String), text: "Use the money helper" }]);
	expect(after.brief!.byItself).toBe(true);
	expect(edited("a\n b\nc", "a\nb\nd")).toBe("- c\n+ d");
});

test("Review reports non-blocking remarks in Hands-off too, and None records an empty list", async () => {
	const clean = line({ review: ["Looks good.\n\n## For the person\nNone\n\nVerdict: ship"] });
	const cleanJob = await clean.add();
	expect(clean.told.review).toContain('"## For the person"');
	expect(cleanJob.remarks).toEqual({ review: [] });

	const noted = line({ review: ["Fine.\n\n## For the person\n- Double-check the cache timeout.\n\nVerdict: ship"] });
	const notedJob = await noted.add();
	expect(notedJob.remarks).toEqual({ review: ["Double-check the cache timeout."] });
});

test("Specify asks for a plain one-sentence summary and plain requirements, and make_factory describes Hands-off", async () => {
	const { BUG_FIXER, DEPENDENCY_KEEPER, DOCS_KEEPER, ISSUE_TO_PR, TEST_WRITER } = await import("../src/factories/playbooks.js");
	for (const p of [ISSUE_TO_PR, BUG_FIXER, DEPENDENCY_KEEPER, TEST_WRITER, DOCS_KEEPER]) {
		const spec = p.stations.find((s) => s.kind === "specify")!.instructions;
		expect(spec, p.ref).toContain("Start with one plain sentence in the user's words, with no file paths or code");
		expect(spec, p.ref).toContain("Write each requirement as a plain sentence, with no file paths or test names");
	}
	const { factoriesExtension } = await import("../src/factories/tools.js");
	let description = "";
	factoriesExtension({} as never)({ registerTool: (t: { description: string }) => { description = t.description; } } as never);
	expect(description).toContain("asks the user before merging, and before coding only when something is unclear or sensitive");
});

test("Needs clarifying extracts proposed options onto the clarify gate and answering with one continues", async () => {
	const clarifying = "## Needs clarifying\nAfter how many days should logs be archived?\n- Compress after 30 days, delete after 90\n- Only compress after 30 days";
	let calls = 0;
	const s = setup({ brief: clarifying, preset: "hands_off" });
	const origStart = s.host.startStation;
	s.host.startStation = async (o) => {
		if (o.station.kind === "specify" && ++calls > 1) return { conversation: "c-specify-2", text: `${BRIEF}${TOUCHES}`, usd: 0.1, turns: 1, ms: 500, cwd: o.cwd };
		return origStart(o);
	};
	const job = await s.settled((await s.start()).id);
	expect(job.gate).toMatchObject({
		kind: "clarify",
		question: "After how many days should logs be archived?",
		options: ["Compress after 30 days, delete after 90", "Only compress after 30 days"],
	});
	const after = await s.answer(job, "answer", { text: job.gate!.options![0]! });
	expect(after.gate?.kind).toBe("ship");
	expect(after.answers).toEqual([{ question: "After how many days should logs be archived?", answer: "Compress after 30 days, delete after 90" }]);
});

test("prose after the proposed answers stays part of the question", () => {
	expect(parseClarify("How long should logs be kept?\n- 30 days\n- 90 days\nIf neither, say how long.")).toEqual({
		question: "How long should logs be kept?\nIf neither, say how long.",
		options: ["30 days", "90 days"],
	});
});
