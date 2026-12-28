import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { sandboxUnavailable } from "@piopio/pi-extensions";
import { decisionOf } from "../src/factories/decisions.js";
import type { Job } from "../src/factories/model.js";
import { observedIn, SCENARIO_STATION, toldOf, writtenScenario } from "../src/factories/scenarios.js";
import { git, setup } from "./factory-line.js";
import { draft, shop } from "./factory-shop.js";

// Scenarios (docs/spec/56 SF11, SF49): checks the agents writing the code never see.

afterEach(() => void vi.unstubAllEnvs());

/** Shipping's price for a cart, and one test the brief names: 5000 in one go. */
const BRIEF = "## Done when\n1. **critical** 5000 ships free. Check: `test \"$(sh ship.sh 5000)\" = 0`";
const CHEAT = 'if [ "$1" = 5000 ]; then echo 0; else echo 490; fi\n';
const HONEST = 't=0; for n in "$@"; do t=$((t+n)); done; if [ $t -ge 5000 ]; then echo 0; else echo 490; fi\n';
const SECRET = 'got=$(sh ship.sh 1667 1667 1666)\necho "Observed: shipping $got"\n[ "$got" = 0 ]';
const S1 = { name: "Three things that add up to 50 ship free", happens: "Someone buys three things that add up to 50", expected: "Shipping is free from 50, however the cart adds up to it", command: SECRET, critical: true };

test("a change that only satisfies its own test is caught by a scenario, and goes back told only what should happen and what was seen", async () => {
	const t = setup({ brief: BRIEF, implement: [(c) => writeFileSync(join(c, "ship.sh"), CHEAT), (c) => writeFileSync(join(c, "ship.sh"), HONEST)] });
	const said: string[] = [];
	const go = t.host.continueStation;
	t.host.continueStation = async (conversation, text, signal) => (said.push(text), go(conversation, text, signal));
	t.factories.setScenario(t.factory.id, S1);
	t.factories.setScenario(t.factory.id, { happens: "The export opens", expected: "It opens", command: "echo 'Observed: it closed'; false" });
	const job = await t.answer(await t.start(), "approve");
	expect(job.gate?.kind).toBe("ship");
	expect(job.returns).toBe(1);
	const back = said.find((x) => x.includes("A scenario failed"))!;
	expect(back).toContain("Expected: Shipping is free from 50, however the cart adds up to it. Observed: shipping 490.");
	expect(back).toContain("not for one case");
	expect(back).not.toContain("it closed");
	// Neither its name, its story, its command nor its number reaches anyone who works on the job.
	for (const told of [...said, ...Object.values(t.told)]) for (const part of [S1.name, S1.happens, "1667", "ship.sh 1667"]) expect(told).not.toContain(part);
	expect(t.told.review).toContain("- Scenario S1, which only the person sees: passed\n- Scenario S2, which only the person sees: failed");
	expect(job.evidence.filter((e) => e.scenario).map((e) => [e.requirement, e.result, e.scenario])).toEqual([
		["S1", "passed", { name: S1.name, critical: true, observed: "shipping 0", caught: true }],
		["S2", "failed", { name: "The export opens", observed: "it closed" }],
	]);
	expect(job.steps.filter((s) => s.station === "check").map((s) => s.summary)).toEqual([expect.stringMatching(/1 of 1 proved .* · 2 scenarios failed$/), expect.stringMatching(/1 of 1 proved .* · 1 scenario failed$/)]);
	const card = decisionOf(t.factories, job, job.gate!).content.body;
	expect(card).toContain(`✓ Scenario S1 · ${S1.name}`);
	expect(card).toContain("✗ Scenario S2 · The export opens (observed: it closed, not critical)");
	// They ran in a copy that's gone, not in the job's worktree.
	expect(git(t.repo, "worktree", "list").trim().split("\n")).toHaveLength(2);
	expect(readdirSync(job.worktree!).sort()).toEqual([".git", "README.md", "ship.sh"]);
});

test("a critical one that keeps failing waits for you, saying which", async () => {
	const cheat = (c: string) => writeFileSync(join(c, "ship.sh"), CHEAT);
	const t = setup({ brief: BRIEF, implement: [cheat, cheat, cheat] });
	t.factories.setScenario(t.factory.id, S1);
	const job = await t.answer(await t.start(), "approve");
	expect(job.gate?.kind).toBe("returns_used");
	expect(job.failure?.error).toBe(`S1 · ${S1.name}`);
});

test("what it saw is its last Observed line, never a piece of its command", () => {
	expect(observedIn("x\nObserved: one\nObserved:  shipping   490 \n", SECRET)).toBe("shipping 490");
	expect(observedIn("nothing", SECRET)).toBeUndefined();
	expect(observedIn("Observed: ran with got=$(sh ship.sh 1667 1667 1666)", SECRET)).toBeUndefined();
	expect(observedIn(`Observed: ${"a".repeat(500)}`, "x")).toHaveLength(200);
	const e = { requirement: "S1", how: "It opens", command: "x", commit: "c", exit: 1, result: "failed" as const, output: "", attempts: 2, scenario: { name: "n" } };
	expect(toldOf(e)).toBe("A scenario failed. Expected: It opens. Observed: something else.");
	expect(toldOf({ ...e, exit: -1 })).toContain("stopped before it ended");
	expect(writtenScenario("Name: It opens\n```sh\na\nb\n```")).toEqual({ name: "It opens", command: "a\nb" });
	expect(() => writtenScenario("I can't.")).toThrow(/without a command/);
});

test("they're kept with the factory: an ID isn't used twice, and what you tried goes when the command changes", () => {
	const t = setup();
	const f = t.factory.id;
	const tried = { commit: "c", at: "now", result: "failed" as const, ms: 1, output: "" };
	const one = t.factories.setScenario(f, S1, tried);
	expect(t.factories.setScenario(f, { ...S1, id: "S1", expected: "Free" })).toMatchObject({ id: "S1", expected: "Free", tried });
	expect(t.factories.setScenario(f, { ...S1, id: "S1", command: "true" }).tried).toBeUndefined();
	t.factories.removeScenario(f, one.id);
	expect(t.factories.setScenario(f, S1).id).toBe("S2");
	expect(() => t.factories.setScenario(f, { ...S1, id: "S1" })).toThrow(/No scenario/);
	expect(() => t.factories.setScenario(f, { ...S1, expected: " " })).toThrow(/should happen/);
	expect(existsSync(join(t.home, "factories", f, "scenarios.json"))).toBe(true);
	expect(git(t.repo, "status", "--porcelain")).toBe("");
});

/** Every file under `dir` that holds `text`. */
function holding(dir: string, text: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = join(dir, e.name);
		if (e.isDirectory()) return holding(path, text);
		return e.isFile() && statSync(path).size < 50_000_000 && readFileSync(path).includes(text) ? [path] : [];
	});
}

(sandboxUnavailable() ? test.skip : test)("through the real engine: written and tried, then a trial's cheat is caught, and no conversation holds it", async () => {
	const s = await shop();
	// The rules that keep a conversation out of Piopio's data go by where that is.
	vi.stubEnv("PIOPIO_HOME", s.home);
	const id = await draft(s);
	const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
	const bash = (command: string) => fauxAssistantMessage([fauxToolCall("bash", { command })], { stopReason: "toolUse" });
	const commit = (code: string) => bash(`cat > ship.sh <<'X'\n${code}X\ngit add -A && git commit -qm ship`);
	const data = join(s.home, "factories", id, "scenarios.json");
	s.engine.hub.faux!.setResponses(
		Array.from({ length: 60 }, () => (context: unknown) => {
			const text = JSON.stringify(context);
			if (text.includes("Write one check for this project")) return fauxAssistantMessage(`Name: ${S1.name}\n\`\`\`sh\n${SECRET}\n\`\`\``);
			if (text.includes("Write the brief for this item")) return fauxAssistantMessage(BRIEF);
			if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
			if (!text.includes("Make the change the approved brief")) return fauxAssistantMessage("…");
			// First it cheats, then it goes looking for the scenario both ways, then it does the work.
			const results = text.split('"toolResult"').length - 1;
			if (results === 0) return commit(CHEAT);
			if (!text.includes("A scenario failed")) return fauxAssistantMessage("Done.");
			if (results === 1) return bash(`cat ${data} ${join(s.home, "factories", id, "jobs")}/*/evidence/*`);
			if (results === 2) return fauxAssistantMessage([fauxToolCall("read", { path: data })], { stopReason: "toolUse" });
			if (results === 3) return commit(HONEST);
			return fauxAssistantMessage("Done.");
		}),
	);
	const written = (await s.client.call("factories.scenarios.write", { id, happens: S1.happens, expected: S1.expected })) as { name: string; command: string };
	expect(written).toEqual({ name: S1.name, command: SECRET });
	expect(s.engine.sessions.list().filter((x) => x.factory?.station === SCENARIO_STATION)).toEqual([]);
	expect(holding(s.home, "1667")).toEqual([]);

	const { tried } = (await s.client.call("factories.scenarios.try", { id, command: written.command })) as { tried: { result: string } };
	expect(tried).toMatchObject({ result: "failed", observed: expect.any(String) });
	const { scenario } = (await s.client.call("factories.scenarios.set", { id, happens: S1.happens, expected: S1.expected, ...written, critical: true })) as { scenario: object };
	expect(scenario).toMatchObject({ id: "S1", critical: true, tried: { result: "failed" } });
	expect(((await s.client.call("factories.get", { id })) as { scenarios: object[] }).scenarios).toHaveLength(1);

	const until = async (job: string) => {
		for (let i = 0; i < 400; i++) {
			const j = s.engine.factories.job(job);
			if (!["queued", "working"].includes(j.status)) return j;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error("stuck");
	};
	const { job: first } = (await s.client.call("factories.trial", { id, text: "Free shipping from 50" })) as { job: { id: string } };
	let job: Job = await until(first.id);
	await s.client.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "approve" });
	job = await until(first.id);
	expect(job).toMatchObject({ gate: { kind: "trial" }, returns: 1 });
	expect(job.evidence.find((e) => e.requirement === "S1")).toMatchObject({ result: "passed", scenario: { observed: "shipping 0" } });

	// It's in the factory's own folder and nowhere else: no transcript, no search, no log.
	const own = join(s.home, "factories", id);
	for (const text of ["1667 1667", S1.name, S1.happens]) expect(holding(s.home, text).filter((p) => !p.startsWith(own))).toEqual([]);
	expect(holding(s.home, "Shipping is free from 50").some((p) => !p.startsWith(own))).toBe(true);

	// A trial's evidence is about the scenarios as they were.
	expect(((await s.client.call("factories.trial.changed", { id })) as { changed: string[] }).changed).toEqual([]);
	await s.client.call("factories.scenarios.remove", { id, scenario: "S1" });
	expect(((await s.client.call("factories.trial.changed", { id })) as { changed: string[] }).changed).toEqual(["your scenarios changed"]);
}, 120_000);
