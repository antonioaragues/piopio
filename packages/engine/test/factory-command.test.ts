import { tmpdir } from "node:os";
import { expect, test } from "vitest";
import { runCommand } from "../src/factories/command.js";

const never = new AbortController().signal;

test("a job's command gives its output, its exit and CI", async () => {
	expect(await runCommand("/bin/sh", "echo $CI; echo no >&2; exit 4", tmpdir(), { timeoutMs: 5_000, signal: never })).toMatchObject({ exit: 4, output: expect.stringMatching(/1[\s\S]*no/), timedOut: false });
});

test("its time ends what it started too, even what ignores being asked", async () => {
	const began = Date.now();
	// A shell waiting for a hung test runner: ending the shell alone left the job waiting 30 s here, forever in a real one.
	expect(await runCommand("/bin/sh", "sleep 30; echo after", tmpdir(), { timeoutMs: 200, signal: never })).toMatchObject({ timedOut: true, output: "" });
	expect(await runCommand("/bin/sh", "trap '' TERM; sleep 30 & wait; sleep 30", tmpdir(), { timeoutMs: 200, graceMs: 300, signal: never })).toMatchObject({ timedOut: true });
	expect(Date.now() - began).toBeLessThan(5_000);
});

test("a stopped job stops its command, also one stopped before it began", async () => {
	const stop = new AbortController();
	setTimeout(() => stop.abort(), 200);
	const began = Date.now();
	expect(await runCommand("/bin/sh", "sleep 30; true", tmpdir(), { timeoutMs: 60_000, signal: stop.signal })).toMatchObject({ timedOut: false });
	await runCommand("/bin/sh", "sleep 30; true", tmpdir(), { timeoutMs: 60_000, signal: stop.signal });
	expect(Date.now() - began).toBeLessThan(5_000);
});
