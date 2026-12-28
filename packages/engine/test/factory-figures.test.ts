import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { figures } from "../src/factories/figures.js";
import type { Job } from "../src/factories/model.js";
import { revertOf, type BaseCommit } from "../src/factories/reverts.js";
import { git, setup } from "./factory-line.js";

/** Merges that were undone, and how a factory did (docs/spec/56 SF52, SF53). */

const SHA = "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3";
const DAY = 86_400_000;
const T = Date.parse("2026-03-02T10:00:00Z");
const job = { merged: { sha: SHA, method: "squash" }, pr: { number: 437, url: "", head: "", draft: false }, endedAt: new Date(T).toISOString() };
const commit = (subject: string, body = "", days = 2): BaseCommit => ({ sha: "f".repeat(40), at: new Date(T + days * DAY).toISOString(), subject, body });

test("a revert is known by what GitHub's button and git write", () => {
	const at = new Date(T + 2 * DAY).toISOString();
	expect(revertOf(job, [commit("Undo it (#445)", `This reverts commit ${SHA}.`)])).toEqual({ at, sha: "f".repeat(40), pr: 445 });
	expect(revertOf(job, [commit("Take it out", `This reverts commit ${SHA.slice(0, 9)}.`)])).toEqual({ at, sha: "f".repeat(40) });
	// Merged on GitHub, so its commit isn't known: by its number.
	const there = { pr: job.pr, endedAt: job.endedAt };
	expect(revertOf(there, [commit('Revert "Dark receipts (#437)" (#445)')])?.pr).toBe(445);
	expect(revertOf(there, [commit("Undo", "Reverts o/shop#437")])).toBeDefined();
	expect(revertOf(there, [commit("Merge pull request #445 from o/revert-437-dark"), commit('Revert "Dark receipts"', "This reverts commit 1234567.")])?.pr).toBe(445);
});

test("what only looks like one isn't", () => {
	expect(revertOf(job, [commit("Fix what #437 broke", "After #437, see o/shop#437")])).toBeUndefined();
	expect(revertOf(job, [commit('Revert "Something else (#4371)" (#4400)', "Reverts o/shop#4371")])).toBeUndefined();
	expect(revertOf(job, [commit('Revert "Revert "Dark receipts (#437)" (#445)" (#450)', "This reverts commit 1234567.")])).toBeUndefined();
	expect(revertOf(job, [commit("x", `This reverts commit ${SHA}.`, 8)])).toBeUndefined();
	expect(revertOf(job, [commit("x", `This reverts commit ${SHA}.`, -1)])).toBeUndefined();
});

test("the line finds it on the base branch, and you can mark one undone by hand", async () => {
	const s = setup();
	const one = await s.answer(await s.answer(await s.settled((await s.start("One")).id), "approve"), "merge");
	expect(one.status).toBe("shipped");
	writeFileSync(join(s.repo, "one.txt"), "1\n");
	git(s.repo, "add", "-A");
	git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "One");
	s.factories.saveJob({ ...s.factories.job(one.id), merged: { sha: git(s.repo, "rev-parse", "HEAD").trim(), method: "squash" } });
	await s.runner.watchReverts();
	expect(s.factories.job(one.id).reverted).toBeUndefined();
	git(s.repo, "-c", "user.name=t", "-c", "user.email=t@t", "revert", "--no-edit", "HEAD");
	// Not again within the half hour.
	await s.runner.watchReverts();
	expect(s.factories.job(one.id).reverted).toBeUndefined();
	s.clock.now = Date.now() + 31 * 60_000;
	await s.runner.watchReverts();
	expect(s.factories.job(one.id).reverted).toEqual({ at: expect.any(String), sha: git(s.repo, "rev-parse", "HEAD").trim() });
	expect(() => s.factories.setReverted(one.id, false)).toThrow("history says");
	const { reverted: _r, ...rest } = s.factories.job(one.id);
	s.factories.saveJob(rest);
	expect(s.factories.setReverted(one.id, true).reverted).toMatchObject({ byYou: true });
	expect(s.factories.setReverted(one.id, false).reverted).toBeUndefined();
});

test("the figures are the last four weeks beside the four before", () => {
	const now = T;
	const made = (o: Partial<Job> & { days: number }): Job => ({ config: { playbook: { stations: [{ id: "check", name: "Check", kind: "check" }, { id: "review", name: "Review", kind: "review" }, { id: "ship", name: "Ship", kind: "ship" }] } }, steps: [], returns: 0, usd: 1, youMs: 60_000, status: "shipped", endedAt: new Date(now - o.days * DAY).toISOString(), ...o }) as unknown as Job;
	const back = (station: string) => ({ station, startedAt: "", status: "sent_back" as const });
	const jobs = [
		made({ days: 1 }),
		made({ days: 2, returns: 2, steps: [back("check"), back("ship")] }),
		made({ days: 3, corrections: [{ what: "brief", at: "", text: "+ x" }] }),
		made({ days: 4, corrections: [{ what: "send_back", at: "", text: "no" }], reverted: { at: "" } }),
		made({ days: 5, status: "cancelled", usd: 3, steps: [back("check")] }),
		made({ days: 6, status: "failed", usd: 2 }),
		made({ days: 6, status: "declined", usd: 0, nothing: true }),
		made({ days: 7, usd: 4, youMs: 0, initiative: { parts: [] } }),
		made({ days: 7, trial: true }),
		made({ days: 7, status: "working" }),
		made({ days: 40 }),
		made({ days: 60 }),
	];
	expect(figures(jobs, now)).toEqual({
		now: { ended: 6, shipped: 4, youMs: 240_000, usd: 8, firstTime: 2, reverted: 1 },
		before: { ended: 1, shipped: 1, youMs: 60_000, usd: 1, firstTime: 1, reverted: 0 },
		returns: [{ who: "Check", n: 2 }, { who: "CI", n: 1 }, { who: "You", you: true, n: 1 }],
		unshipped: { ended: { cancelled: 1, failed: 1 }, n: 2, usd: 5 },
	});
});
