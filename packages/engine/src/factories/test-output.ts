import { stripVTControlCharacters } from "node:util";

// What a test runner's output says (docs/spec/56 SF9): the tests by name, and whether any ran at all. Several runners
// exit 0 when a filter matches nothing or everything it matched is skipped, so the exit code alone isn't evidence.

export type TestResult = { name: string; result: "passed" | "failed" | "skipped" };

/** A runner's words for having found no test to run. */
const NO_TESTS = /no tests? (?:files? )?(?:found|ran|were run|matched|collected|to run)|no matching test cases were run|no test files|collected 0 items/i;

/** Whether the output says, in a runner's words, that it found no test. */
export const saysNoTests = (output: string): boolean => NO_TESTS.test(stripVTControlCharacters(output));

/** Test names and results from a runner's output, where it reports them (vitest, jest, node --test, XCTest, Swift Testing, pytest, go test, cargo test). */
export function parseTests(output: string): TestResult[] {
	const out: TestResult[] = [];
	// The ids pytest's -v printed whole: its short summary prints them again, and a test is named once.
	const verboseIds = new Set<string>();
	// In colour when the tool wants it: Vitest colours its output wherever `CI` is set, as it is here.
	for (const line of stripVTControlCharacters(output).split(/\r?\n/)) {
		// Swift Testing: "✘ Test parses() failed after 0.01 seconds with 1 issue." (the time isn't part of its name).
		const testing = /^\S*\s*Test (?:"(.+?)"|([^\s(]+\(.*?\)))(?: with \d+ test cases?)? (passed|failed|skipped)\b/.exec(line);
		if (testing) {
			out.push({ name: (testing[1] ?? testing[2])!, result: testing[3] as TestResult["result"] });
			continue;
		}
		// Its totals and its suites have a mark too, and aren't tests.
		if (/^\S+\s+(?:Test run with \d+ tests?|Suite .+? (?:passed|failed) after)\b/.test(line)) continue;
		// node --test: "✔ adds (0.33ms)", "✖ breaks (0.5ms)", "﹣ later (0.18ms) # SKIP". The time changes on every run,
		// and a test is known by its name.
		const node = /^\s*([✔✖﹣])\s+(.+?) \(\d+(?:\.\d+)?ms\)(?: # (SKIP|TODO)\b.*)?\s*$/.exec(line);
		if (node) {
			out.push({ name: node[2]!, result: node[3] || node[1] === "﹣" ? "skipped" : node[1] === "✔" ? "passed" : "failed" });
			continue;
		}
		// cargo test: "test math::sum ... ok", "test math::divide ... FAILED", "test math::slow ... ignored" (its word for
		// skipped). Its "test result: …" summary has no " ... " and so isn't a test.
		const rust = /^test (.+?) \.\.\. (ok|FAILED|ignored)\s*$/.exec(line);
		if (rust) {
			out.push({ name: rust[1]!, result: rust[2] === "ok" ? "passed" : rust[2] === "ignored" ? "skipped" : "failed" });
			continue;
		}
		// TAP, as node --test writes it when asked: "ok 1 - adds", "not ok 2 - breaks", "ok 3 - later # SKIP".
		const tap = /^\s*(not )?ok \d+ - (.+?)(?: # (?:(SKIP|TODO)\b.*|time=\S+))?\s*$/i.exec(line);
		if (tap) {
			out.push({ name: tap[2]!, result: tap[3] ? "skipped" : tap[1] ? "failed" : "passed" });
			continue;
		}
		// pytest -v, a line for each test: "tests/test_cart.py::test_empty PASSED [ 33%]", "… SKIPPED (no network) [ 50%]".
		// The name is the node id whole, a parametrized id's spaces and brackets with it; the progress, padded to line up,
		// and the reason aren't part of it. A test printed twice is printed by a run that reran it, so both results stay.
		const verbose = /^(\S+::.+?) (PASSED|FAILED|SKIPPED)(?:\s+\(.*\))?\s*(?:\[\s*\d+%\])?\s*$/.exec(line);
		if (verbose) {
			out.push({ name: verbose[1]!, result: verbose[2]!.toLowerCase() as TestResult["result"] });
			verboseIds.add(verbose[1]!);
			continue;
		}
		// pytest's summary: "FAILED tests/test_cart.py::test_empty - assert 1 == 0". Its name runs to the first space, so
		// an id with spaces or " - " in it is the one -v printed whole; one -v named isn't named again.
		const pytest = /^(PASSED|FAILED|SKIPPED)\s+(\S+::\S+)/.exec(line);
		if (pytest) {
			const rest = line.slice(pytest[1]!.length).trimStart();
			const whole = [...verboseIds]
				.filter((id) => id.length > pytest[2]!.length && rest.startsWith(id) && /^(?: - |$)/.test(rest.slice(id.length)))
				.sort((a, b) => b.length - a.length)[0];
			const name = whole ?? pytest[2]!;
			if (!verboseIds.has(name)) out.push({ name, result: pytest[1]!.toLowerCase() as TestResult["result"] });
			continue;
		}
		const vitest = /^\s*([✓✔×✗↓]|PASS|FAIL|SKIP)\s+(.+?)(?:\s+\d+ms)?\s*$/.exec(line);
		if (vitest) {
			const mark = vitest[1]!;
			out.push({ name: vitest[2]!.trim(), result: /[✓✔]|PASS/.test(mark) ? "passed" : /[↓]|SKIP/.test(mark) ? "skipped" : "failed" });
			continue;
		}
		const swift = /Test Case '-\[([^\]]+)\]' (passed|failed|skipped)/.exec(line);
		if (swift) {
			out.push({ name: swift[1]!, result: swift[2] as TestResult["result"] });
			continue;
		}
		const go = /^--- (PASS|FAIL|SKIP): (\S+)/.exec(line);
		if (go) out.push({ name: go[2]!, result: go[1] === "PASS" ? "passed" : go[1] === "SKIP" ? "skipped" : "failed" });
	}
	// The first 500 say what happened, but never at the cost of a test that failed or was skipped: those are the ones
	// Check looks for by name.
	let passes = Math.max(0, 500 - out.filter((t) => t.result !== "passed").length);
	return out.filter((t) => t.result !== "passed" || passes-- > 0);
}

/** How many tests ran, and how many were skipped, as the runner counts them. */
export type TestCounts = { passed: number; failed: number; skipped: number };

/**
 * The tests a command ran, by the totals each runner prints; nothing when none printed any. A command may run several
 * (a monorepo's packages, XCTest beside Swift Testing), so they add up.
 */
export function testCounts(command: string, output: string): TestCounts | undefined {
	const text = stripVTControlCharacters(output);
	let found = false;
	const sum: TestCounts = { passed: 0, failed: 0, skipped: 0 };
	const add = (passed: number, failed: number, skipped: number) => {
		found = true;
		sum.passed += Math.max(0, passed);
		sum.failed += failed;
		sum.skipped += skipped;
	};
	const count = (line: string, word: string) => Number(new RegExp(`(\\d+) ${word}\\b`).exec(line)?.[1] ?? 0);
	// node --test: "ℹ pass 1", or "# pass 1" in TAP.
	const node = (word: string) => [...text.matchAll(new RegExp(`^(?:ℹ|#) ${word} (\\d+)\\s*$`, "gm"))].reduce((n, m) => n + Number(m[1]), 0);
	if (/^(?:ℹ|#) pass \d+\s*$/m.test(text)) {
		// With a name pattern that matches nothing in a file, node counts the file itself as a test that passed.
		const files = /--test-(?:name-pattern|only)\b/.test(`${command}\n${text}`) ? parseTests(text).filter((t) => t.result === "passed" && /\.[cm]?[jt]sx?$/.test(t.name)).length : 0;
		add(node("pass") - files, node("fail"), node("skipped") + node("todo"));
	}
	for (const [line] of text.matchAll(/^\s*Tests:?\s+\d+ (?:passed|failed|skipped|todo|pending|total)\b.*$/gm)) {
		// vitest: "Tests  1 passed | 1 skipped (2)"; jest: "Tests:  1 skipped, 1 passed, 2 total".
		add(count(line, "passed"), count(line, "failed"), count(line, "skipped") + count(line, "todo"));
	}
	// XCTest says it for each suite, one inside another: the largest is the whole run.
	const xctest = [...text.matchAll(/Executed (\d+) tests?, with (?:(\d+) tests? skipped and )?/g)].map((m) => ({ all: Number(m[1]), skipped: Number(m[2] ?? 0) })).sort((a, b) => b.all - a.all)[0];
	if (xctest) {
		const failed = new Set([...text.matchAll(/Test Case '-\[([^\]]+)\]' failed/g)].map((m) => m[1])).size;
		add(xctest.all - xctest.skipped - failed, failed, xctest.skipped);
	}
	const testing = [...text.matchAll(/Test run with (\d+) tests?\b/g)];
	if (testing.length) {
		// Swift Testing gives one number for all of them, and a line for each that failed or was skipped.
		const lines = (result: string) => [...text.matchAll(new RegExp(`^\\S*\\s*Test (?:".+?"|[^\\s(]+\\(.*?\\))(?: with \\d+ test cases?)? ${result}\\b`, "gm"))].length;
		const [failed, skipped] = [lines("failed"), lines("skipped")];
		add(testing.reduce((n, m) => n + Number(m[1]), 0) - failed - skipped, failed, skipped);
	}
	for (const [line] of text.matchAll(/^test result: .*\d+ passed; \d+ failed;.*$/gm)) add(count(line, "passed"), count(line, "failed"), count(line, "ignored"));
	// pytest: "==== 1 skipped, 2 deselected in 0.01s ====".
	for (const [line] of text.matchAll(/^=*\s*\d+ (?:passed|failed|skipped|deselected|xfailed|xpassed|warnings?|errors?)\b.* in [\d.]+s\b.*$/gm)) add(count(line, "passed") + count(line, "xfailed") + count(line, "xpassed"), count(line, "failed"), count(line, "skipped"));
	// mocha: "1 passing (5ms)", then "1 pending" and "1 failing" on lines of their own. A monorepo's packages each
	// print a summary, so they add up, and a run that reported "0 passing" is a run all the same.
	const mocha = (word: string) => [...text.matchAll(new RegExp(`^\\s*(\\d+) ${word}\\b`, "gm"))].reduce((n, m) => n + Number(m[1]), 0);
	if (/^\s*\d+ passing \(/m.test(text)) add(mocha("passing"), mocha("failing"), mocha("pending"));
	// go test names its tests only with -v.
	const go = [...text.matchAll(/^--- (PASS|FAIL|SKIP): /gm)].map((m) => m[1]);
	if (go.length) add(go.filter((r) => r === "PASS").length, go.filter((r) => r === "FAIL").length, go.filter((r) => r === "SKIP").length);
	return found ? sum : undefined;
}

/**
 * Why a command that exited 0 proves nothing: it's a test runner that ran no test. Nothing when one ran, or when the
 * output isn't a test runner's: then its exit code is the answer.
 */
export function ranNothing(command: string, output: string): string | undefined {
	const text = stripVTControlCharacters(output);
	const counts = testCounts(command, text);
	const tests = counts ? [] : parseTests(text);
	// Without -v, go test says only which packages ran nothing: one that skipped everything looks like one that ran.
	const go = [...text.matchAll(/^ok\s+\S+\s+(?:\(cached\)|[\d.]+s)(.*)$/gm)];
	const ran = counts ? counts.passed + counts.failed > 0 : tests.some((t) => t.result !== "skipped") || go.some((m) => !m[1]!.includes("[no tests to run]"));
	if (ran) return undefined;
	const skipped = counts ? counts.skipped : tests.length;
	if (skipped) return `it ran no test: ${skipped} skipped`;
	return counts || NO_TESTS.test(text) ? "it found no test to run" : undefined;
}
