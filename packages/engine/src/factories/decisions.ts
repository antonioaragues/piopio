/**
 * A factory's gates as decisions (docs/spec/56 SF29, 57 PP6): Home's Waiting on you and notifications draw them as
 * they draw any decision. Each carries the gate's exact content (the brief; the Ship card's evidence, tests changed
 * first), the answers the gate allows with their words, and a hash: an answer is taken only for the gate it was shown
 * for and, where the gate is about a commit, that commit (the runner checks both).
 *
 * `phone` marks what may be answered from a glance (a notification, Home's row, the phone): Approve and Decline a
 * brief, Send back with your words. Merging (only after opening the evidence for that commit, SF29), closing a pull
 * request, editing a brief and what follows a limit or an unsure write are answered with the job in front of you.
 */
import { createHash } from "node:crypto";
import type { Decision, DecisionAnswer } from "@piopio/protocol";
import type { DecisionSource } from "../decisions.js";
import { parseBrief, part } from "./brief.js";
import { MERGES_FIRST } from "./lights-out.js";
import { lookLine } from "./look.js";
import { fixerOf, isRequirement, issueName, type Factory, type Gate, type Job } from "./model.js";
import { ruleAt } from "./rules.js";
import { sameFilesLine } from "./same-files.js";
import type { FactoryRunner } from "./runner.js";
import type { Factories } from "./service.js";

/** Each gate answer's words and weight. */
const ANSWERS: Record<string, Omit<DecisionAnswer, "id">> = {
	approve: { label: "Approve", role: "allow", phone: true },
	accept: { label: "Accept", role: "allow", phone: true },
	decline: { label: "Decline", role: "deny", phone: true },
	edit: { label: "Edit", role: "other", note: "required", phone: false },
	send_back: { label: "Send Back", role: "other", note: "required", phone: true },
	merge: { label: "Merge", role: "allow", phone: false },
	update_merge: { label: "Update and Merge…", role: "allow", phone: false },
	close_pr: { label: "Close PR", role: "deny", phone: false },
	edit_brief: { label: "Edit the Brief", role: "other", note: "required", phone: false },
	cancel: { label: "Cancel Job", role: "deny", phone: false },
	requeue: { label: "Re-queue", role: "other", phone: false },
	// Posting writes on GitHub in your name: with the job in front of you, where you can change the words.
	post: { label: "Post on the Issue", role: "other", phone: false },
	answer: { label: "Answer", role: "allow", note: "required", phone: true },
	split: { label: "Split", role: "allow", phone: false },
	keep: { label: "Keep as One Job", role: "other", phone: false },
	go_on: { label: "Fix Without It", role: "other", phone: false },
	keep_going: { label: "Keep Going", role: "allow", phone: true },
	one_job: { label: "Make It One Job", role: "other", phone: true },
	again: { label: "Do It Again", role: "allow", phone: true },
	without: { label: "Go On Without It", role: "other", phone: false },
	add_fix: { label: "Add a Job to Fix It", role: "allow", phone: true },
	check_again: { label: "Check Again", role: "other", phone: true },
	it_is_there: { label: "It's There", role: "allow", phone: false },
	it_is_not: { label: "It Isn't There", role: "other", phone: false },
};

/** An answer that says something else at another gate. */
const WORDS: Record<string, string> = { "limit:go_on": "Go On", "part:cancel": "Stop the Initiative", "whole:cancel": "Stop the Initiative" };

const TITLE: Record<Gate["kind"], string> = {
	brief: "Brief ready",
	note: "Note ready",
	ship: "Ready to ship",
	returns_used: "Sent back twice",
	limit: "At its limit",
	unsure: "Check GitHub",
	accept: "Accept item",
	clarify: "Needs clarifying",
	split: "More than one job",
	reproduce: "Couldn't reproduce it",
	trial: "Trial done",
	item_ended: "Its issue is over",
	plan: "Plan ready",
	part: "A job didn't make it",
	whole: "The whole doesn't work yet",
};

const mark = { passed: "✓", failed: "✗", unverified: "!", not_covered: "!" } as const;

/** The note a Research or Design wrote. */
const noteOf = (factories: Factories, job: Job, gate: Gate) => {
	const path = job.notes?.find((n) => n.station === gate.station)?.path;
	return ((path && factories.readFile(job, path)) || gate.title).trim();
};

/** Which of an initiative's jobs ended, why, and what waits for it (SF50). */
function partWords(factories: Factories, job: Job, gate: Gate): string {
	const parts = job.initiative?.parts ?? [];
	const waits = parts.filter((p) => p.after.includes(gate.part!) && factories.partState(job, p) === "waiting").map((p) => p.n);
	return [`${gate.title}.${gate.said ? ` ${gate.said}` : ""}`, waits.length ? `${waits.length === 1 ? `Job ${waits[0]} waits` : `Jobs ${waits.join(" and ")} wait`} for it. The rest goes on.` : "The rest goes on."].join("\n\n");
}

/** What the gate shows, as text: the brief, or the Ship card in §5.3's order. */
function content(factories: Factories, job: Job, gate: Gate): Decision["content"] {
	const brief = factories.readFile(job, "job.md") ?? "";
	if (gate.kind === "plan") return { type: "text", body: [...(gate.problems ?? []).map((p) => `! ${p}`), ...(gate.problems?.length ? [""] : []), brief.trim()].join("\n") };
	if (gate.kind === "part") return { type: "text", body: partWords(factories, job, gate) };
	if (gate.kind === "brief") return { type: "text", body: [...(gate.because?.length ? ["It asks you about this one:", ...gate.because.map((b) => `! ${b}`), ""] : []), brief.trim()].join("\n") };
	if (gate.kind === "note") return { type: "text", body: noteOf(factories, job, gate) };
	// An outsider's issue, fenced: you read it before any model does (SF5).
	if (gate.kind === "accept") return { type: "text", body: `${gate.title}\n\n${job.item.title}\n\n${job.item.body.trim() || "(no description)"}${job.item.issue?.commentsLeftOut ? `\n\n${job.item.issue.commentsLeftOut} comment${job.item.issue.commentsLeftOut === 1 ? "" : "s"} from outside ${job.item.issue.tracker ? "your workspace" : "the repository"} left out` : ""}` };
	if (gate.kind === "clarify") return { type: "text", body: gate.question ?? gate.title };
	if (gate.kind === "split") return { type: "text", body: (gate.parts ?? []).map((p, i) => `${i + 1}. ${p}`).join("\n") };
	if (gate.kind === "ship" || gate.kind === "returns_used" || gate.kind === "trial" || gate.kind === "whole") {
		const requirements = parseBrief(brief).requirements;
		const lines: string[] = [];
		if (gate.because?.length) lines.push("It didn't merge on its own:", ...gate.because.map((b) => `! ${b}`), "");
		if (job.brief?.byItself) lines.push("You haven't read its brief: the factory approved it.", part(brief, /^what changes/i) ?? "", "");
		if (job.testsChanged.length) lines.push(`Changed ${job.testsChanged.length === 1 ? "1 existing test" : `${job.testsChanged.length} existing tests`}: ${job.testsChanged.join(", ")}`);
		if (job.look?.reasons.length) lines.push(`Worth a closer look: ${lookLine(job.look)}`);
		const commit = job.evidence[0]?.commit;
		if (commit) lines.push(`Evidence on ${commit.slice(0, 7)}, run by Piopio:`);
		for (const e of job.evidence) {
			const text = e.scenario ? `Scenario ${e.requirement} · ${e.scenario.name}` : e.requirement === "project" ? "The project's check" : e.requirement === "reproduction" ? (e.result === "passed" ? `A test showed the bug before the fix, on ${e.commit.slice(0, 7)}` : "No test was proved to show the bug") : `${e.requirement} · ${requirements.find((r) => String(r.n) === e.requirement)?.text ?? e.how}`;
			const why = e.scenario && e.result === "failed" ? ` (${e.scenario.observed ? `observed: ${e.scenario.observed}` : `exit ${e.exit}`}${e.scenario.critical ? "" : ", not critical"})` : e.why ? ` (${e.why})` : e.result === "unverified" && e.failedOnBase === false ? " (passes on the base too)" : e.excused?.length ? ` (${e.excused.length} not covered here)` : e.result === "failed" ? ` (exit ${e.exit})` : "";
			lines.push(`${mark[e.result]} ${text}${why}`);
		}
		for (const n of factories.get(job.factory).baseCheck?.notCovered ?? []) lines.push(`! Not covered here · ${n.test} (${n.why === "sandbox" ? "can't run in the sandbox" : "broken on the base"})`);
		if (job.diff?.length) lines.push(`${job.diff.length} file${job.diff.length === 1 ? "" : "s"} +${job.diff.reduce((n, d) => n + d.added, 0)} −${job.diff.reduce((n, d) => n + d.removed, 0)}`);
		if (gate.kind === "ship" && job.pr) {
			const ci = job.ci?.summary === "passing" ? "CI passed" : job.ci?.summary === "none" ? "no CI ran" : job.ci?.summary === "failing" ? "CI failed" : "";
			lines.push(`${job.pr.draft ? "Draft PR" : "PR"} #${job.pr.number}${ci ? ` · ${ci}` : ""}: ${job.pr.url}`);
			if (job.baseMoved?.commits) lines.push(`! Base moved · ${job.baseMoved.commits} commit${job.baseMoved.commits === 1 ? "" : "s"}: Update and merge merges it in and runs Check again`);
			if (job.prComments?.length) lines.push(`${job.prComments.length} comment${job.prComments.length === 1 ? "" : "s"} on the pull request: ${job.prComments.map((c) => c.author).filter((a, i, all) => all.indexOf(a) === i).join(", ")}`);
		}
		for (const r of job.rules ?? []) if (r.result === "broken") lines.push(`! ${r.file ? "A rule of REVIEW.md" : "Your rule"} “${r.text}”${ruleAt(r) ? `: ${ruleAt(r)}` : ""}`);
		// What Implement answered last: it may be the brief's check that's wrong.
		if (gate.said) lines.push("", `${fixerOf(job.config.playbook.stations, gate.station)?.name ?? "Implement"} said:`, gate.said);
		return { type: "evidence", body: lines.join("\n") };
	}
	return { type: "text", body: gate.title };
}

/** The short line a notification may show. */
function line(factories: Factories, job: Job, gate: Gate): string {
	if (gate.kind === "ship") {
		const reqs = job.evidence.filter(isRequirement);
		const ci = job.ci?.summary === "passing" ? "CI passed" : job.ci?.summary === "none" ? "no CI" : undefined;
		const moved = job.baseMoved?.commits ? `base moved ${job.baseMoved.commits}` : undefined;
		return [job.pr ? `PR #${job.pr.number}` : undefined, ci, sameFilesLine(factories.sameFiles(job)), `${reqs.filter((e) => e.result === "passed").length} of ${reqs.length} proved`, moved].filter(Boolean).join(" · ");
	}
	// It ended in its tracker while it waited for something else from you (SF35).
	const over = job.itemEnded && !job.itemKept && job.item.issue ? `${issueName(job.item.issue)} ${job.itemEnded}` : undefined;
	if (gate.kind === "item_ended") return `${job.item.title} · waits at ${job.config.playbook.stations.find((s) => s.id === gate.station)?.name ?? gate.station}`;
	if (over) return over;
	if (gate.kind === "whole") return job.steps.at(-1)?.summary ?? gate.title;
	if (gate.kind === "clarify") return gate.question ?? gate.title;
	if (gate.kind === "note") return gate.said ?? gate.title;
	return gate.title;
}

export function decisionOf(factories: Factories, job: Job, gate: Gate): Decision {
	const factory = factories.get(job.factory);
	const source: Decision["source"] = { kind: "factory", ref: job.id, title: factory.name, place: factory.place === "mac" ? "mac" : "cloud" };
	const body = content(factories, job, gate);
	// Its issue is over, and the row says all there is to know: both answers are on it.
	const answers = gate.answers.map((id) => ({ id, ...(ANSWERS[id] ?? { label: id, role: "other" as const, phone: false }), ...(WORDS[`${gate.kind}:${id}`] ? { label: WORDS[`${gate.kind}:${id}`]! } : {}), ...(job.trial && id === "cancel" ? { label: "Discard Trial" } : {}), ...(gate.kind === "item_ended" ? { phone: true } : {}) }));
	const hash = createHash("sha256").update(JSON.stringify([gate.kind, source, body, answers.map((a) => a.id), gate.hash, gate.head ?? ""])).digest("hex").slice(0, 24);
	return { id: `factory:${job.id}:${gate.id}`, source, kind: "gate", title: gate.kind === "item_ended" ? gate.title : `${job.trial && gate.kind !== "trial" ? "Trial · " : ""}${gate.kind === "note" ? gate.title : TITLE[gate.kind]} · ${job.item.title}`, line: line(factories, job, gate), content: body, hash, answers, at: gate.at };
}

/** A line that stopped by itself waits for your Resume (SF16). One you stopped, or on hold, isn't a decision. */
function stopOf(factory: Factory): Decision | undefined {
	const { failures: f } = factory;
	if (factory.state !== "stopped" || !f) return undefined;
	const source: Decision["source"] = { kind: "factory", ref: factory.id, title: factory.name, place: factory.place === "mac" ? "mac" : "cloud" };
	const body = [`Three jobs in a row failed at ${f.name}, all with the same error:`, "", f.error, "", ...f.jobs.map((j) => `- ${j.issue ? `${j.key ?? `#${j.issue}`} ` : ""}${j.title}`), "", "No new job starts until you resume the line."].join("\n");
	const id = `factory:${factory.id}:stopped-${Date.parse(factory.stoppedAt ?? "") || 0}`;
	const hash = createHash("sha256").update(JSON.stringify([id, body])).digest("hex").slice(0, 24);
	return { id, source, kind: "gate", title: `The line stopped · ${factory.name}`, line: `Three jobs in a row failed at ${f.name} with the same error`, content: { type: "text", body }, hash, answers: [{ id: "resume", label: "Resume", role: "allow", phone: true }], at: factory.stoppedAt ?? factory.updatedAt };
}

/** A revert turned Lights out off (SF56): you're told once, until you say you saw it. */
function lightsOffOf(factory: Factory): Decision | undefined {
	const { lightsOff: l } = factory;
	if (!l || l.seen) return undefined;
	const source: Decision["source"] = { kind: "factory", ref: factory.id, title: factory.name, place: factory.place === "mac" ? "mac" : "cloud" };
	const what = l.pr ? `PR #${l.pr}` : `“${l.title}”`;
	const body = `${what} (${l.title}) was undone. The factory asks you before each merge again, and Lights out needs ${MERGES_FIRST} more merges with none reverted.`;
	const id = `factory:${factory.id}:lights-${Date.parse(l.at) || 0}`;
	return { id, source, kind: "gate", title: `Back to Hands-off · ${factory.name}`, line: `${what} was reverted · it asks you before each merge again`, content: { type: "text", body }, hash: createHash("sha256").update(JSON.stringify([id, body])).digest("hex").slice(0, 24), answers: [{ id: "ok", label: "OK", role: "allow", phone: true }], at: l.at };
}

/** What Look back proposes waits for you on the factory's page (SF55): Home has a row that opens it. */
function proposedBy(factories: Factories, factory: Factory): Decision | undefined {
	const s = factories.store.lookBack(factory.id);
	if (!s?.list.length || !s.last) return undefined;
	const source: Decision["source"] = { kind: "factory", ref: factory.id, title: factory.name, place: factory.place === "mac" ? "mac" : "cloud" };
	const title = `Looked back at ${s.last.jobs === 1 ? "1 job" : `${s.last.jobs} jobs`} · ${s.list.length === 1 ? "1 suggestion" : `${s.list.length} suggestions`}`;
	const body = s.list.map((x) => `- ${x.text}`).join("\n");
	const id = `factory:${factory.id}:lookback-${Date.parse(s.last.at) || 0}`;
	return { id, source, kind: "gate", title, line: `${factory.name} · nothing changes until you save it`, content: { type: "text", body }, hash: createHash("sha256").update(JSON.stringify([id, body])).digest("hex").slice(0, 24), answers: [], at: s.last.at };
}

/** Every factory's waiting gates, and answers sent back through the runner. */
export function factoryDecisions(factories: Factories, runner: FactoryRunner): DecisionSource {
	return {
		kind: "factory",
		list: () =>
			factories.list().flatMap((f) => [
				...(factories.runsHere(f.id) ? [stopOf(f), lightsOffOf(f), proposedBy(factories, f)] : []).filter((d) => d !== undefined),
				...[...factories.jobs(f.id), ...factories.trials(f.id)]
					.filter((j) => (j.status === "waiting_you" || j.status === "waiting_accept") && j.gate)
					.map((j) => decisionOf(factories, j, j.gate!)),
			]),
		answer: async (decision, answer, note) => {
			const factory = factories.list().find((f) => f.id === decision.source.ref);
			if (factory && lightsOffOf(factory)?.id === decision.id) return factories.sawLightsOff(factory.id);
			if (factory) {
				if (stopOf(factory)?.id !== decision.id) throw new Error("That was already answered.");
				factories.resume(factory.id);
				void runner.kick(factory.id);
				return;
			}
			const job = factories.job(decision.source.ref);
			const gate = job.gate;
			if (!gate || decision.id !== `factory:${job.id}:${gate.id}`) throw new Error("That was already answered.");
			await runner.answer(job.id, { gate: gate.id, answer, ...(note ? { text: note } : {}), ...(gate.head ? { head: gate.head } : {}) });
		},
	};
}
