import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parseTests, ranNothing, testCounts } from "../src/factories/test-output.js";
import { setup } from "./factory-line.js";

// What a runner's output says of the tests it ran (docs/spec/56 SF9). The outputs are the runners' own, except where
// it's noted; node's are made here, by the node that runs these tests.

const dir = mkdtempSync(join(tmpdir(), "piopio-output-"));
writeFileSync(join(dir, "cart.test.mjs"), `import test, { describe } from "node:test";
import assert from "node:assert/strict";
test("charges below 50", () => {});
test.skip("free above 50", () => {});
describe("cart", () => { test("adds", () => {}); test("breaks", () => assert.equal(1, 2)); });
`);
const { NODE_TEST_CONTEXT: _c, ...env } = process.env;
const node = (reporter: string, pattern?: string) => {
	const args = ["--test", `--test-reporter=${reporter}`, ...(pattern ? ["--test-name-pattern", pattern] : []), "cart.test.mjs"];
	const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env });
	return { command: `node ${args.join(" ")}`, exit: r.status, output: `${r.stdout}${r.stderr}` };
};

test.each(["spec", "tap"])("node --test (%s) exits 0 with nothing run: a skip and a pattern that matches nothing prove nothing", (reporter) => {
	const skipped = node(reporter, "free above");
	expect(skipped.exit).toBe(0);
	expect(ranNothing(skipped.command, skipped.output)).toBe("it ran no test: 1 skipped");
	const none = node(reporter, "no such test");
	expect(none.exit).toBe(0);
	expect(ranNothing(none.command, none.output)).toBe("it found no test to run");
	const one = node(reporter, "charges below");
	expect(one.exit).toBe(0);
	expect(ranNothing(one.command, one.output)).toBeUndefined();
});

test.each(["spec", "tap"])("node --test (%s): its tests by name, the same on every run", (reporter) => {
	const tests = parseTests(node(reporter).output);
	expect(tests).toEqual(expect.arrayContaining([{ name: "charges below 50", result: "passed" }, { name: "free above 50", result: "skipped" }, { name: "adds", result: "passed" }, { name: "breaks", result: "failed" }]));
	expect(tests.filter((t) => /ms\)/.test(t.name))).toEqual([]);
});

test.each(["spec", "tap"])("node --test (%s) counts tests, not suites or files", (reporter) => {
	const all = node(reporter);
	expect(testCounts(all.command, all.output)).toEqual({ passed: 2, failed: 1, skipped: 1 });
	const none = node(reporter, "no such test");
	expect(testCounts(none.command, none.output)).toEqual({ passed: 0, failed: 0, skipped: 0 });
});

test("a plain script run by node --test counts by its exit, as it has no tests to name", () => {
	expect(ranNothing("node --test plain.test.mjs", "✔ plain.test.mjs (77.131125ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0")).toBeUndefined();
});

// cargo test, a failing run: what it says of each test, then what it repeats of the ones that failed.
const RUST = `running 3 tests
test math::sum ... ok
test math::divide ... FAILED
test math::slow ... ignored

failures:

---- math::divide stdout ----

failures:
    math::divide

test result: FAILED. 1 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s
`;

test("Rust: a test that passed, one that failed and one ignored", () => {
	expect(parseTests(RUST)).toEqual([
		{ name: "math::sum", result: "passed" },
		{ name: "math::divide", result: "failed" },
		{ name: "math::slow", result: "skipped" },
	]);
});

test("Rust: its summary and failure list aren't tests", () => {
	// The count line, the failures list, the captured output and the totals say nothing of a test of their own.
	expect(parseTests(RUST)).toHaveLength(3);
	expect(parseTests(RUST).map((t) => t.name)).toEqual(["math::sum", "math::divide", "math::slow"]);
});

const VITEST = (files: string, tests: string) => ` RUN  v5.0.5 /shop\n\n Test Files  ${files}\n      Tests  ${tests}\n   Start at  13:15:42\n   Duration  224ms`;
const SWIFT = `◇ Test run started.\n➜ Test two() skipped: "x"\n`;
const XCTEST = (n: string) => `Test Suite 'Selected tests' passed at 2026-12-28 13:16:00.137.\n\t Executed ${n} (0 unexpected) in 0.002 (0.003) seconds`;

test.each([
	["vitest, all skipped", VITEST("1 skipped (1)", "2 skipped (2)"), "it ran no test: 2 skipped"],
	["vitest, one ran", VITEST("1 passed (1)", "1 passed | 1 skipped (2)"), undefined],
	["vitest, no file", "No test files found, exiting with code 0", "it found no test to run"],
	["vitest in two packages, one ran", `${VITEST("1 skipped (1)", "2 skipped (2)")}\n${VITEST("1 passed (1)", "3 passed (3)")}`, undefined],
	["Swift, no match", "Build complete! (5,26 s)\nwarning: No matching test cases were run", "it found no test to run"],
	["Swift Testing, only skipped", `${SWIFT}✔ Test run with 1 test in 0 suites passed after 0.001 seconds.`, "it ran no test: 1 skipped"],
	["Swift Testing, one ran, beside an empty XCTest", `${XCTEST("0 tests, with 0 failures")}\n${SWIFT}✔ Test one() passed after 0.001 seconds.\n✔ Test run with 2 tests in 0 suites passed after 0.001 seconds.`, undefined],
	["XCTest, only skipped", `Test Case '-[ATests.X testS]' skipped (0.002 seconds).\n${XCTEST("1 test, with 1 test skipped and 0 failures")}`, "it ran no test: 1 skipped"],
	["XCTest, one ran", XCTEST("2 tests, with 1 test skipped and 0 failures"), undefined],
	["go, no match", "ok  \tx\t0.217s [no tests to run]", "it found no test to run"],
	["go, one package ran", "ok  \tx\t0.217s [no tests to run]\nok  \ty\t(cached)", undefined],
	["go -v, only skipped", "=== RUN   TestS\n    a_test.go:4: no\n--- SKIP: TestS (0.00s)\nPASS\nok  \tx\t0.102s", "it ran no test: 1 skipped"],
	// Written from these runners' formats, not captured.
	["pytest, only skipped", "============ 1 skipped, 2 deselected in 0.01s ============", "it ran no test: 1 skipped"],
	["pytest, one ran", "============ 1 passed, 1 skipped in 0.01s ============", undefined],
	["cargo, no match", "test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 9 filtered out; finished in 0.00s", "it found no test to run"],
	["jest, all skipped", "Tests:       9 skipped, 9 total", "it ran no test: 9 skipped"],
	["mocha, no match", "\n  0 passing (2ms)\n", "it found no test to run"],
	["not a test", "On branch main\nnothing to commit", undefined],
	["no output", "", undefined],
])("%s", (_name, output, why) => {
	expect(ranNothing("the check", output)).toBe(why);
});

test("the counts are the runner's own, and nothing where it gives none", () => {
	expect(testCounts("x", VITEST("1 passed (1)", "3 passed | 1 skipped (4)"))).toEqual({ passed: 3, failed: 0, skipped: 1 });
	expect(testCounts("x", `${SWIFT}✘ Test one() failed after 0.001 seconds with 1 issue.\n✘ Test run with 3 tests in 0 suites failed after 0.001 seconds with 1 issue.`)).toEqual({ passed: 1, failed: 1, skipped: 1 });
	expect(testCounts("x", `Test Case '-[A.X testA]' failed (0.1 seconds).\n${XCTEST("3 tests, with 1 test skipped and 1 failure")}`)).toEqual({ passed: 1, failed: 1, skipped: 1 });
	expect(testCounts("x", "ok  \tx\t0.2s")).toBeUndefined();
	expect(testCounts("x", "nothing to commit")).toBeUndefined();
});

// Written from mocha's format, not captured: a monorepo's packages each print a summary of their own.
const MOCHA = (passing: number, failing = 0, pending = 0) => `\n  ${passing} passing (5ms)\n${pending ? `  ${pending} pending\n` : ""}${failing ? `  ${failing} failing\n` : ""}`;

test("mocha: several runs add up", () => {
	expect(testCounts("the check", `${MOCHA(2)}${MOCHA(3)}`)).toEqual({ passed: 5, failed: 0, skipped: 0 });
	expect(testCounts("the check", MOCHA(2))).toEqual({ passed: 2, failed: 0, skipped: 0 });
});

test("mocha: failing, pending and none passing add up", () => {
	expect(testCounts("the check", `${MOCHA(0, 1)}${MOCHA(2, 0, 1)}`)).toEqual({ passed: 2, failed: 1, skipped: 1 });
	// A run that reported 0 passing counts as a run, not one whose numbers were dropped.
	expect(ranNothing("the check", `${MOCHA(0, 1)}${MOCHA(2)}`)).toBeUndefined();
});

test("Swift Testing's totals and suites aren't tests", () => {
	expect(parseTests(`${SWIFT}✔ Suite "Cart" passed after 0.001 seconds.\n✔ Test adds(x:) with 3 test cases passed after 0.001 seconds.\n✔ Test run with 2 tests in 1 suite passed after 0.001 seconds.`)).toEqual([
		{ name: "two()", result: "skipped" },
		{ name: "adds(x:)", result: "passed" },
	]);
});

test("pytest -v: a line per test", () => {
	// Written from pytest's format, not captured: a line for each test it ran, in the order it printed them, the
	// progress column and a skip's reason left out of the name.
	const output = ["tests/test_cart.py::test_empty PASSED [ 33%]", "tests/test_cart.py::test_skip SKIPPED (no network) [ 66%]", "tests/test_cart.py::test_later FAILED [100%]"].join("\n");
	expect(parseTests(output)).toEqual([
		{ name: "tests/test_cart.py::test_empty", result: "passed" },
		{ name: "tests/test_cart.py::test_skip", result: "skipped" },
		{ name: "tests/test_cart.py::test_later", result: "failed" },
	]);
	// pytest pads the progress column to line up, and a skip may give a reason.
	expect(parseTests("tests/test_x.py::test_a PASSED                          [ 50%]")).toEqual([{ name: "tests/test_x.py::test_a", result: "passed" }]);
	expect(parseTests("tests/test_x.py::test_s SKIPPED (no network)                    [ 50%]")).toEqual([{ name: "tests/test_x.py::test_s", result: "skipped" }]);
	// A suite longer than the cap, failing at its end: the failure is the one Check looks for by name, so the cap
	// makes room for it.
	const passes = Array.from({ length: 500 }, (_, i) => `tests/test_cart.py::test_${i} PASSED [ ${i % 100}%]`);
	const tests = parseTests([...passes, "tests/test_cart.py::test_last FAILED [100%]"].join("\n"));
	expect(tests).toContainEqual({ name: "tests/test_cart.py::test_last", result: "failed" });
	expect(tests).toHaveLength(500);
});

test("pytest -v: a parametrized name keeps its spaces", () => {
	expect(parseTests("tests/test_cart.py::test_add[1 + 2 = 3] PASSED [ 50%]")).toEqual([{ name: "tests/test_cart.py::test_add[1 + 2 = 3]", result: "passed" }]);
	expect(parseTests("tests/test_cart.py::test_add[two items] FAILED [ 66%]")).toEqual([{ name: "tests/test_cart.py::test_add[two items]", result: "failed" }]);
});

test("pytest -v: a failed test in the short summary counts once", () => {
	// The summary prints again the ids -v printed whole, spaces and " - " with them: they're named once, beside the
	// tests only -v names.
	const output = [
		"tests/test_cart.py::test_empty FAILED [ 33%]",
		"tests/test_cart.py::test_add[1 + 2 = 3] FAILED [ 66%]",
		"tests/test_cart.py::test_ok PASSED [100%]",
		"",
		"FAILED tests/test_cart.py::test_empty - assert 1 == 0",
		"FAILED tests/test_cart.py::test_add[1 + 2 = 3] - assert 3 == 4",
		"============ 2 failed, 1 passed in 0.01s ============",
	].join("\n");
	expect(parseTests(output)).toEqual([
		{ name: "tests/test_cart.py::test_empty", result: "failed" },
		{ name: "tests/test_cart.py::test_add[1 + 2 = 3]", result: "failed" },
		{ name: "tests/test_cart.py::test_ok", result: "passed" },
	]);
	// Without a session header to say a run began, a test -v prints twice is still two results: only the summary is
	// deduplicated against the verbose lines.
	expect(parseTests("tests/test_cart.py::test_empty PASSED [ 50%]\ntests/test_cart.py::test_empty FAILED [100%]")).toEqual([
		{ name: "tests/test_cart.py::test_empty", result: "passed" },
		{ name: "tests/test_cart.py::test_empty", result: "failed" },
	]);
});

test("pytest's short summary alone still names its tests", () => {
	expect(parseTests("FAILED tests/test_cart.py::test_empty - assert 1 == 0\nPASSED tests/test_cart.py::test_ok\nSKIPPED tests/test_cart.py::test_s")).toEqual([
		{ name: "tests/test_cart.py::test_empty", result: "failed" },
		{ name: "tests/test_cart.py::test_ok", result: "passed" },
		{ name: "tests/test_cart.py::test_s", result: "skipped" },
	]);
});

test("Check doesn't count a requirement whose command ran no test, and says why", async () => {
	const skip = "printf '﹣ later (0.8ms) # SKIP\\nℹ pass 0\\nℹ fail 0\\nℹ skipped 1\\n'";
	const s = setup({ brief: `## Done when\n1. **critical** The feature. Check: \`test -f feature.txt\`\n2. It stays (**keeps working**). Check: \`${skip}\`` });
	const job = await s.answer(await s.start(), "approve");
	expect(job.evidence.find((e) => e.requirement === "2")).toMatchObject({ result: "unverified", why: "it ran no test: 1 skipped", exit: 0, counts: { passed: 0, failed: 0, skipped: 1 } });
	expect(job.evidence.find((e) => e.requirement === "1")?.counts).toBeUndefined();
	expect(job.steps.findLast((x) => x.station === "check")?.summary).toMatch(/^1 of 2 proved on /);
	expect(job.gate?.kind).toBe("ship");
});

test("a test node names as failing on the base is excused by name, though its time changes", async () => {
	const s = setup({ check: "printf '✖ export (0.%sms)\\n' $$; exit 1" });
	await s.runner.checkBase(s.factory.id);
	expect(s.factories.get(s.factory.id).baseCheck).toMatchObject({ result: "failed", notCovered: [{ test: "export", why: "base" }] });
	const job = await s.answer(await s.start(), "approve");
	expect(job.evidence.find((e) => e.requirement === "project")).toMatchObject({ result: "passed", excused: ["export"] });
});
