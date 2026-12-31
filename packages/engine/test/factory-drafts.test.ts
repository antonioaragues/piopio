import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { draftFactory } from "../src/factories/tools.js";
import { draft, engineAt, github, open, shop, type Shop } from "./factory-shop.js";

// Drafts, Activate and Preview matches (docs/spec/56 SF19, SF20, SF36, §11), through the real engine and its GitHub
// client, against a local stand-in for GitHub's API: what's asked of it is counted, so "a draft reads nothing" is a fact.

type Matches = { matches: { number: number; status: string; why?: string }[]; error?: string; label?: string };

test("a draft runs nothing and reads nothing, quits and comes back the same, and can be discarded (SF19)", async () => {
	const s = await shop();
	s.github.issues.push({ number: 1, title: "One" });
	const id = await draft(s);
	await s.engine.factoryIntake.scanAll();
	s.engine.factoryRunner.recover();
	s.engine.factoryRunner.kickAll();
	expect(s.github.asked).toEqual([]);
	expect(s.engine.factories.get(id)).toMatchObject({ state: "draft", sources: { github: { label: "bug" } } });
	expect(s.engine.factories.get(id).baseCheck).toBeUndefined();
	expect(s.engine.factoryRunner.checkingBase(id)).toBe(false);
	expect(s.engine.factories.jobs(id)).toEqual([]);
	await expect(s.client.call("factories.items.add", { factory: id, title: "Now" })).rejects.toThrow(/activate it first/);
	await expect(s.client.call("factories.checkBase", { id })).rejects.toThrow(/runs when you activate/);
	await expect(s.client.call("factories.stop", { id })).rejects.toThrow(/nothing runs until/);

	const before = s.engine.factories.get(id);
	const first = open.shift()!;
	first.client.close();
	await first.engine.stop();
	const again = await engineAt(s.home, s.api);
	expect(again.engine.factories.get(id)).toEqual(before);
	expect(s.github.asked).toEqual([]);
	expect(again.engine.factories.jobs(id)).toEqual([]);

	await again.client.call("factories.discard", { id });
	expect(again.engine.factories.list()).toEqual([]);
	expect(existsSync(join(s.home, "factories", id))).toBe(false);
}, 60_000);

test("Preview reads every page and says what each issue would do, with why; it keeps nothing (SF20)", async () => {
	const s = await shop();
	for (let n = 1; n <= 120; n++) s.github.issues.push({ number: n, title: `Issue number ${n}` });
	s.github.issues[1] = { number: 2, title: "From outside", login: "stranger", association: "NONE" };
	s.github.issues[118] = { number: 119, title: "issue number 1!" };
	s.github.prs.push({ number: 300, title: "Third", body: "Fixes #3", head: "third" });
	const id = await draft(s);
	const p = (await s.client.call("factories.preview", { id })) as Matches;
	expect(s.github.asked).toContain("GET /repos/o/shop/issues 2");
	expect(p.matches).toHaveLength(120);
	const of = (n: number) => p.matches.find((m) => m.number === n)!;
	expect(of(1)).toMatchObject({ status: "eligible" });
	expect(of(2)).toMatchObject({ status: "needs_acceptance" });
	expect(of(3)).toMatchObject({ status: "skipped", why: "An open pull request already fixes it: #300" });
	expect(of(119)).toMatchObject({ status: "skipped", why: "A duplicate of #1" });
	expect(p.matches.filter((m) => m.status === "eligible")).toHaveLength(117);
	expect(s.engine.factories.store.intake(id)).toBeUndefined();
	expect(s.engine.factories.queue(id)).toEqual([]);

	// Another label, as you type it, without saving it.
	expect(await s.client.call("factories.preview", { id, label: "docs" })).toMatchObject({ label: "docs", matches: [] });
	expect(s.engine.factories.get(id).sources?.github?.label).toBe("bug");
	// A pasted sample, when nothing matches.
	expect(await s.client.call("factories.preview", { id, sample: "# Totals are wrong\nAn empty cart shows 1." })).toMatchObject({ sample: { title: "Totals are wrong", status: "eligible" } });
	expect(await s.client.call("factories.preview", { id, sample: `Long\n${"x".repeat(25_000)}` })).toMatchObject({ sample: { status: "skipped", why: expect.stringMatching(/Too long/) } });
	// A sign-in that failed is said, not an empty list.
	s.github.status = 401;
	expect(await s.client.call("factories.preview", { id })).toMatchObject({ matches: [], error: expect.stringMatching(/401: Bad credentials/) });
}, 60_000);

test("Activate: only the issues you selected start, each once; the rest wait, and what comes after is taken (SF19)", async () => {
	const s = await shop();
	for (let n = 1; n <= 7; n++) s.github.issues.push({ number: n, title: `Issue number ${n}` });
	const id = await draft(s);
	// Stations that never end, so what works at once is there to count.
	s.engine.hub.faux!.setResponses(Array.from({ length: 20 }, () => () => new Promise<never>(() => {})));
	const { left } = (await s.client.call("factories.activate", { id, issues: [1, 2, 3, 4, 5] })) as { left: unknown[] };
	expect(left).toEqual([]);
	await s.engine.factoryRunner.checkBase(id);
	const numbers = () => [...s.engine.factories.jobs(id).map((j) => j.item.issue!.number), ...s.engine.factories.queue(id).map((q) => q.issue!.number)].sort();
	expect(numbers()).toEqual([1, 2, 3, 4, 5]);
	expect(s.engine.factories.jobs(id).filter((j) => j.status === "working").length).toBeLessThanOrEqual(2);
	const states = () => Object.fromEntries(s.engine.factoryIntake.intake(id)!.entries.map((e) => [e.number, e.state]));
	expect(states()).toMatchObject({ 1: "taken", 5: "taken", 6: "backlog", 7: "backlog" });
	// The same issues again, twice: nothing new. One opened later: taken.
	await s.engine.factoryIntake.scan(id);
	await s.engine.factoryIntake.scan(id);
	expect(numbers()).toEqual([1, 2, 3, 4, 5]);
	s.github.issues.push({ number: 8, title: "Issue number 8" });
	await s.engine.factoryIntake.scan(id);
	expect(numbers()).toEqual([1, 2, 3, 4, 5, 8]);
	await expect(s.client.call("factories.activate", { id, issues: [6] })).rejects.toThrow(/on already/);
	await expect(s.client.call("factories.discard", { id })).rejects.toThrow(/Only a draft/);
}, 60_000);

test("Activate turns nothing on when a selected issue changed, or GitHub can't be read; one it can't read in full waits", async () => {
	const s = await shop();
	s.github.issues.push({ number: 1, title: "One" }, { number: 2, title: "Two" });
	const id = await draft(s);
	s.github.prs.push({ number: 9, title: "Fix", body: "Fixes #1", head: "x" });
	await expect(s.client.call("factories.activate", { id, issues: [1] })).rejects.toThrow(/#1 would be skipped now: An open pull request/);
	await expect(s.client.call("factories.activate", { id, issues: [44] })).rejects.toThrow(/#44 isn't open with the label bug/);
	s.github.status = 401;
	await expect(s.client.call("factories.activate", { id })).rejects.toThrow(/Bad credentials/);
	expect(s.engine.factories.get(id).state).toBe("draft");
	expect(s.engine.factories.store.intake(id)).toBeUndefined();
	s.github.status = 200;
	s.github.broken.add(2);
	const { left } = (await s.client.call("factories.activate", { id, issues: [2] })) as { left: { number: number }[] };
	expect(left.map((l) => l.number)).toEqual([2]);
	expect(s.engine.factories.get(id).state).toBe("active");
	expect(s.engine.factoryIntake.intake(id)!.entries.find((e) => e.number === 2)!.state).toBe("backlog");
}, 60_000);

test("Activate with allOpen starts every eligible open issue at once, skipping ones with an open PR", async () => {
	const s = await shop();
	s.github.issues.push({ number: 1, title: "Already has PR" }, { number: 2, title: "First open" }, { number: 3, title: "Second open" });
	s.github.prs.push({ number: 10, title: "Fix", body: "Fixes #1", head: "x" });
	const id = await draft(s);
	s.engine.hub.faux!.setResponses(Array.from({ length: 10 }, () => () => new Promise<never>(() => {})));
	const { left } = (await s.client.call("factories.activate", { id, allOpen: true })) as { left: unknown[] };
	expect(left).toEqual([]);
	await s.engine.factoryRunner.checkBase(id);
	const numbers = [...s.engine.factories.jobs(id).map((j) => j.item.issue!.number), ...s.engine.factories.queue(id).map((q) => q.issue!.number)].sort();
	expect(numbers).toEqual([2, 3]);
}, 60_000);

test("what a draft is missing is said, and Activate refuses: a remote that isn't GitHub, a project you don't trust (SF36)", async () => {
	const s = await shop({ origin: "git@gitlab.com:o/shop.git", trust: false });
	const id = await draft(s, "");
	const { missing } = (await s.client.call("factories.get", { id })) as { missing: { what: string; text: string }[] };
	expect(missing.map((m) => m.what)).toEqual(["trust", "origin"]);
	expect(missing[1]!.text).toBe("This repository is on gitlab.com, not on GitHub. A factory ships through pull requests, and works with GitHub for now.");
	await expect(s.client.call("factories.activate", { id })).rejects.toThrow(/gitlab\.com/);
	expect(s.engine.factories.get(id).state).toBe("draft");
}, 60_000);

test("asked for in a chat: a draft with what it would take now, nothing left behind when a value is wrong (§5.4)", async () => {
	const s = await shop();
	s.github.issues.push({ number: 1, title: "One" }, { number: 2, title: "Two" });
	s.github.prs.push({ number: 9, title: "Fix", body: "Fixes #1", head: "x" });
	const maker = { ...s.engine.sessions.factoryMaker!, project: () => undefined };
	await expect(draftFactory(maker, { label: "bug" })).rejects.toThrow(/Say which project/);
	await expect(draftFactory(maker, { project: "shop", playbook: "Nope" })).rejects.toThrow(/The playbooks: Issue to PR, Bug fixer/);
	await expect(draftFactory(maker, { project: "shop", label: "a,b" })).rejects.toThrow(/one label/);
	expect(s.engine.factories.list()).toEqual([]);
	expect(readdirSync(join(s.home, "factories"), { withFileTypes: true }).filter((e) => e.isDirectory())).toEqual([]);
	const { draft: d, missing } = await draftFactory(maker, { project: "Shop", playbook: "bug fixer", label: "bug" });
	expect(missing).toEqual([]);
	expect(d).toMatchObject({ project: "shop", playbook: "Bug fixer", label: "bug", matches: 1, atOnce: 2, perJobUsd: 3, perDayUsd: 15 });
	expect(d.stations[0]).toBe("Triage");
	expect(s.engine.factories.get(d.id).state).toBe("draft");
	expect(s.engine.factories.jobs(d.id)).toEqual([]);
}, 60_000);
