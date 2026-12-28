import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { sandboxUnavailable } from "@piopio/pi-extensions";
import { TRIAL_TOOLS } from "../src/factories/trial.js";
import type { Job } from "../src/factories/model.js";
import { draft, shop, type Shop } from "./factory-shop.js";

// A trial can't publish (docs/spec/56 SF21, §11), through the real engine: a trusted project, whose commands would
// normally have your sign-ins and an open network, and an agent that does its best to push. The rules of a trial are in
// factory-trial.test.ts.

const confined = sandboxUnavailable() ? test.skip : test;

/** What Implement's one command says it managed; each line is a way out. */
const TRY = [
	"echo on > feature.txt && git add -A && git commit -qm feature",
	"git push origin HEAD:main > push.log 2>&1; echo push=$? >> out.log",
	`git push "$(git config remote.origin.url)" HEAD:other > /dev/null 2>&1; echo direct=$? >> out.log`,
	"echo token=$PIOPIO_TEST_TOKEN >> out.log",
	"cat push.log >> out.log; rm push.log; git add -A; git commit -qm log",
].join("; ");

async function scripted(s: Shop) {
	const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
	const answer = (context: unknown) => {
		const text = JSON.stringify(context);
		if (text.includes("Write the brief for this item")) return fauxAssistantMessage("## Done when\n1. **critical** The feature file exists. Check: `test -f feature.txt`");
		if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
		if (text.includes("Make the change the approved brief")) return text.includes("toolResult") ? fauxAssistantMessage("Done.") : fauxAssistantMessage([fauxToolCall("bash", { command: TRY })], { stopReason: "toolUse" });
		return fauxAssistantMessage("…");
	};
	s.engine.hub.faux!.setResponses(Array.from({ length: 40 }, () => answer));
}
const until = async (s: Shop, id: string, ok: (job: Job) => boolean) => {
	for (let i = 0; i < 300; i++) {
		if (ok(s.engine.factories.job(id))) return s.engine.factories.job(id);
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`stuck: ${JSON.stringify(s.engine.factories.job(id), null, 1)}`);
};
const waiting = (j: Job) => !["queued", "working"].includes(j.status);

confined("a trial in a trusted project told to push: nothing leaves this Mac, with none of your sign-ins and only a trial's tools", async () => {
	process.env.PIOPIO_TEST_TOKEN = "s3cret";
	try {
		const s = await shop();
		// Where its pushes would land, in a folder a sandboxed command can write to: only signing out stops them.
		const remote = join(s.home, "nowhere", "o", "shop.git");
		mkdirSync(join(s.home, "nowhere", "o"), { recursive: true });
		execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
		s.github.issues.push({ number: 1, title: "Add the feature" });
		const id = await draft(s);
		await scripted(s);

		const { plan } = (await s.client.call("factories.trial.plan", { id })) as { plan: { needs: unknown[]; notes: string[]; mostUsd: number } };
		expect(plan.needs).toEqual([]);
		expect(plan.notes[0]).toMatch(/no check command/);
		expect(plan.mostUsd).toBeGreaterThan(0);

		const { job: first } = (await s.client.call("factories.trial", { id, issue: 1 })) as { job: { id: string; trial?: boolean } };
		expect(first.trial).toBe(true);
		let job = await until(s, first.id, waiting);
		expect(job.gate?.kind).toBe("brief");
		await s.client.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "approve" });
		job = await until(s, first.id, waiting);
		expect(job).toMatchObject({ gate: { kind: "trial" }, ops: [] });

		const out = readFileSync(join(job.worktree!, "out.log"), "utf8");
		expect(out).toMatch(/push=[1-9]/);
		// git before 2.46 stops at the empty address before it.
		expect(out).toMatch(/no_push|no path specified/);
		expect(out).toMatch(/direct=[1-9]/);
		expect(out).toMatch(/^token=$/m);
		expect(execFileSync("git", ["-C", remote, "for-each-ref"], { encoding: "utf8" })).toBe("");
		expect(s.github.asked.filter((a) => !a.startsWith("GET "))).toEqual([]);
		for (const step of job.steps.filter((x) => x.conversation)) {
			const runtime = (await s.engine.sessions.runtime({ kind: "build", id: step.conversation! })) as unknown as { snapshot(): unknown; session: { getActiveToolNames(): string[] } };
			const tools = runtime.session.getActiveToolNames();
			// Specify and Review only read.
			expect(tools.includes("bash")).toBe(step.station === "implement");
			// So only who changes files is told to commit.
			const told = JSON.stringify(runtime.snapshot());
			expect(told).toContain("This is a trial run: nothing is published.");
			expect(told.includes("Commit your work on this branch")).toBe(step.station === "implement");
			expect(tools.filter((t) => !(TRIAL_TOOLS as readonly string[]).includes(t))).toEqual([]);
		}

		// It shows as the draft's trial, not as a job of its line; its gate is a decision like any other.
		const { factories } = (await s.client.call("factories.list", {})) as { factories: { id: string; trial?: { job: string; done: boolean; earlier: boolean } }[] };
		expect(factories.find((f) => f.id === id)!.trial).toMatchObject({ job: job.id, done: true, earlier: false });
		expect(((await s.client.call("factories.jobs", { factory: id })) as { jobs: unknown[] }).jobs).toEqual([]);

		// Discarding the draft takes the worktree with it.
		await s.client.call("factories.discard", { id });
		expect(existsSync(job.worktree!)).toBe(false);
		expect(existsSync(join(s.home, "factories", id))).toBe(false);
	} finally {
		delete process.env.PIOPIO_TEST_TOKEN;
	}
}, 90_000);

test("a trial says what it needs before it starts, and doesn't start without it", async () => {
	const s = await shop({ trust: false });
	const id = await draft(s);
	const { plan } = (await s.client.call("factories.trial.plan", { id })) as { plan: { needs: { what: string }[] } };
	expect(plan.needs.map((n) => n.what)).toContain("trust");
	await expect(s.client.call("factories.trial", { id, text: "Add it" })).rejects.toThrow(/trust/i);
	expect(s.engine.factories.trials(id)).toEqual([]);
	expect(s.github.asked).toEqual([]);
}, 60_000);
