import { stripVTControlCharacters } from "node:util";

// What a test runner's output says (docs/spec/56 SF9): the tests by name, and whether any ran at all. Several runners
// exit 0 when a filter matches nothing or everything it matched is skipped, so the exit code alone isn't evidence.

export type TestResult = { name: string; result: "passed" | "failed" | "skipped" };

/** A runner's words for having found no test to run. */
const NO_TESTS = /no tests? (?:files? )?(?:found|ran|were run|matched|collected|to run)|no matching test cases were run|no test files|collected 0 items/i;

/** Whether the output says, in a runner's words, that it found no test. */
export const saysNoTests = (output: string): boolean => NO_TESTS.test(stripVTControlCharacters(output));

/** Test names and results from a runner's output, where it reports them (vitest, jest, node --test, XCTest, Swift Testing, pytest, go test). */
export function parseTests(output: string): TestResult[] {
	const out: TestResult[] = [];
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
		// TAP, as node --test writes it when asked: "ok 1 - adds", "not ok 2 - breaks", "ok 3 - later # SKIP".
		const tap = /^\s*(not )?ok \d+ - (.+?)(?: # (?:(SKIP|TODO)\b.*|time=\S+))?\s*$/i.exec(line);
		if (tap) {
			out.push({ name: tap[2]!, result: tap[3] ? "skipped" : tap[1] ? "failed" : "passed" });
			continue;
		}
		// pytest's summary: "FAILED tests/test_cart.py::test_empty - assert 1 == 0".
		const pytest = /^(PASSED|FAILED|SKIPPED)\s+(\S+::\S+)/.exec(line);
		if (pytest) {
			out.push({ name: pytest[2]!, result: pytest[1]!.toLowerCase() as TestResult["result"] });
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
	return out.slice(0, 500);
}

/**
 * How many tests ran and how many were skipped, by the totals each runner prints; nothing when none printed any. A
 * command may run several (a monorepo's packages, XCTest beside Swift Testing), so they add up.
 */
function totals(command: string, text: string): { ran: number; skipped: number } | undefined {
	let found = false;
	let ran = 0;
	let skipped = 0;
	const add = (r: number, s = 0) => {
		found = true;
		ran += Math.max(0, r);
		skipped += s;
	};
	const count = (line: string, word: string) => Number(new RegExp(`(\\d+) ${word}\\b`).exec(line)?.[1] ?? 0);
	// node --test: "ℹ pass 1", or "# pass 1" in TAP.
	const node = (word: string) => [...text.matchAll(new RegExp(`^(?:ℹ|#) ${word} (\\d+)\\s*$`, "gm"))].reduce((n, m) => n + Number(m[1]), 0);
	if (/^(?:ℹ|#) pass \d+\s*$/m.test(text)) {
		// With a name pattern that matches nothing in a file, node counts the file itself as a test that passed.
		const files = /--test-(?:name-pattern|only)\b/.test(`${command}\n${text}`) ? parseTests(text).filter((t) => t.result === "passed" && /\.[cm]?[jt]sx?$/.test(t.name)).length : 0;
		add(node("pass") + node("fail") - files, node("skipped") + node("todo"));
	}
	for (const [line] of text.matchAll(/^\s*Tests:?\s+\d+ (?:passed|failed|skipped|todo|pending|total)\b.*$/gm)) {
		// vitest: "Tests  1 passed | 1 skipped (2)"; jest: "Tests:  1 skipped, 1 passed, 2 total".
		add(count(line, "passed") + count(line, "failed"), count(line, "skipped") + count(line, "todo"));
	}
	// XCTest says it for each suite, one inside another: the largest is the whole run.
	const xctest = [...text.matchAll(/Executed (\d+) tests?, with (?:(\d+) tests? skipped and )?/g)].map((m) => ({ all: Number(m[1]), skipped: Number(m[2] ?? 0) })).sort((a, b) => b.all - a.all)[0];
	if (xctest) add(xctest.all - xctest.skipped, xctest.skipped);
	const testing = [...text.matchAll(/Test run with (\d+) tests?\b/g)];
	if (testing.length) {
		// Swift Testing counts the ones it skipped.
		const left = [...text.matchAll(/^\S*\s*Test (?:".+?"|[^\s(]+\(.*?\)) skipped\b/gm)].length;
		add(testing.reduce((n, m) => n + Number(m[1]), 0) - left, left);
	}
	for (const [line] of text.matchAll(/^test result: .*\d+ passed; \d+ failed;.*$/gm)) add(count(line, "passed") + count(line, "failed"), count(line, "ignored"));
	// pytest: "==== 1 skipped, 2 deselected in 0.01s ====".
	for (const [line] of text.matchAll(/^=*\s*\d+ (?:passed|failed|skipped|deselected|xfailed|xpassed|warnings?|errors?)\b.* in [\d.]+s\b.*$/gm)) add(count(line, "passed") + count(line, "failed") + count(line, "xfailed") + count(line, "xpassed"), count(line, "skipped"));
	// mocha: "1 passing (5ms)", then "1 pending" and "1 failing" on lines of their own.
	const mocha = (word: string) => Number(new RegExp(`^\\s*(\\d+) ${word}\\b`, "m").exec(text)?.[1] ?? 0);
	if (/^\s*\d+ passing \(/m.test(text)) add(mocha("passing") + mocha("failing"), mocha("pending"));
	// go test: a package that ran nothing says so. One that skipped everything doesn't, without -v.
	const packages = [...text.matchAll(/^ok\s+\S+\s+(?:\(cached\)|[\d.]+s)(.*)$/gm)];
	if (packages.length) {
		const named = [...text.matchAll(/^--- (PASS|FAIL|SKIP): /gm)];
		const skips = named.filter((m) => m[1] === "SKIP").length;
		add(named.length ? named.length - skips : packages.filter((m) => !m[1]!.includes("[no tests to run]")).length, skips);
	}
	return found ? { ran, skipped } : undefined;
}

/**
 * Why a command that exited 0 proves nothing: it's a test runner that ran no test. Nothing when one ran, or when the
 * output isn't a test runner's: then its exit code is the answer.
 */
export function ranNothing(command: string, output: string): string | undefined {
	const text = stripVTControlCharacters(output);
	const t = totals(command, text);
	const tests = t ? [] : parseTests(text);
	const ran = t ? t.ran > 0 : tests.some((x) => x.result !== "skipped");
	if (ran) return undefined;
	const skipped = t ? t.skipped : tests.length;
	if (skipped) return `it ran no test: ${skipped} skipped`;
	return t || NO_TESTS.test(text) ? "it found no test to run" : undefined;
}
