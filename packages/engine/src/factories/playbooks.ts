/**
 * Playbooks (docs/spec/56 SF2, 26 CL6): how a factory's work is made. A playbook is a skill: Piopio's built-in ones are
 * here, in code; yours are copies kept as skill folders in your library (`~/.pi/agent/skills/<name>/`), never in a
 * project's repository, so a job can't change the line it runs on (56 §7). A copy's folder holds:
 *
 *   SKILL.md    what the line is (frontmatter `disable-model-invocation: true`: a model never loads it as a skill)
 *   line.json   { "piopio": "playbook", "from": "<ref>", "stations": Station[] }, the one source of the stations
 *
 * In FA-0a the order of the stations is the playbook's; you edit each station's instructions (here), its runtime and
 * limits (the factory's binding). Adding, removing and reordering stations, with the full validator, is FA-1 (SF3).
 * `lineProblems` already refuses a line that breaks SF3's rules, so a hand-edited line.json can't, say, let a station
 * before the brief edit files.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../atomic.js";
import { EngineError } from "../models.js";
import { formatSkill, skillName } from "../skills.js";
import type { Playbook, Station } from "./model.js";

const SPECIFY = `Write the brief for this item as job.md, and change nothing in the repository.

Read the item, the code it's about, AGENTS.md and NOTES.md first. Then write job.md with three parts:

## What changes
A few sentences: what will be different when this is done, in the user's words.

## Done when
Numbered requirements, one line each. Mark each **critical** or not, and end it with how it will be checked: "Check:"
and the command in backticks (a test by its file and name, new or existing), or "Check:" and a screen to look at when
no command can. A requirement that only has to stay true says **keeps working**. Prefer checks the engine can run: a
test that fails today and passes after the change. Each command runs with /bin/sh from the project's folder once the
change is committed, so \`HEAD\` already has it: to compare with how things were, use the commit you're reading now, by
its hash (given below). Mark anything that's true today and has to stay true as **keeps working**: a check that passes without the
change proves nothing otherwise. For example:

1. **critical** Receipts use the dark theme. Check: \`pnpm vitest run test/receipts.test.ts -t "dark"\`
2. Exporting still works (**keeps working**). Check: \`pnpm vitest run test/export.test.ts\`

## Won't do
What's left out on purpose.

If the item is too vague to write requirements for, write only a "## Needs clarifying" part with the one question to
ask. If it's more than one job, write a "## Split" part with the parts, one line each.`;

const IMPLEMENT = `Make the change the approved brief (job.md) describes, in this worktree, and nothing else.

Plan first. Write the tests the brief names before the code, and make sure each new test fails without your change.
Don't weaken or delete an existing test to get a pass: a change to a test that already existed is shown to the person
first. Keep going until the project's check and the brief's tests pass. Commit your work on this branch when it does.
Never push: shipping is another station's.`;

const REVIEW = `Review the job's diff against its brief (job.md). Change nothing.

For each requirement, say whether the diff does what it says. Then list findings: anything that would be wrong in
production, a requirement the tests don't really prove, a change outside the brief, a test that was weakened. Mark a
finding **blocking** only when the job shouldn't ship with it. End with one last line: "Verdict: ship" when nothing
is blocking, or "Verdict: send back" when something is.`;

const TRIAGE = `Decide whether this item is one bug this project should fix now. Read only: change nothing, and don't fix it.

Read the item, then the code it's about, enough to tell. Then answer with one of these, and end with its last line:

- It's a bug in this project, clear enough to write a brief for: say in one sentence what's wrong and where.
  Last line: "Verdict: accept"
- You can't tell what's wrong or how it should behave without asking whoever wrote it: write a "## Question" part with
  the one question to ask them, polite and complete, as it would be posted on the issue.
  Last line: "Verdict: ask"
- It's several separate bugs: write a "## Split" part with one line for each.
  Last line: "Verdict: split"
- It isn't a bug here: it's fixed already, it's how the project is meant to work, it's a request for something new, or
  it isn't about this project. Say why in one sentence that whoever wrote it would understand.
  Last line: "Verdict: decline"

When you doubt between accept and decline, accept: the brief is read by a person before anything changes.`;

const SPECIFY_BUG = `${SPECIFY}

This item is a bug, so one requirement is the bug itself: what should happen where it goes wrong today. Mark it
**critical** and (**reproduces**), and give it a command that runs one new test by its file and name. The next station
writes that test and Piopio checks that it fails before anything is fixed. For example:

1. **critical** An empty cart shows a total of 0 (**reproduces**). Check: \`pnpm vitest run test/cart.test.ts -t "empty cart"\`

Look for the cause in the code, and say in "What changes" where you think it is and how sure you are. In "Won't do",
leave out anything near it that isn't this bug.`;

const REPRODUCE = `Write the test that reproduces the bug in the approved brief (job.md), in this worktree, and nothing else.

The requirement marked (**reproduces**) names the command that runs it: put the test where that command finds it. The
test says how the code should behave, so it fails today because of the bug and passes once the bug is fixed. Run it and
read why it fails: a missing import, a typo or a wrong setup isn't the bug.

Change test files only: don't fix the bug, and don't change a test that exists. Commit the test on this branch. Never
push. If you've tried and the bug doesn't show, end with one last line: "Can't reproduce: " and why.`;

const FIX = `Fix the bug the approved brief (job.md) describes, in this worktree, and nothing else.

A test that reproduces it is on this branch already, and it fails. Find the cause before you change anything, and fix
the cause, not the symptom. Don't change the test that reproduces it, and don't weaken or delete any other: a change to
a test is shown to the person first. Write the other tests the brief names. Keep going until that test, the project's
check and the brief's tests pass. Commit your work on this branch when they do. Never push: shipping is another
station's.`;

/** Issue to PR (SF2): Piopio's first built-in line. */
export const ISSUE_TO_PR: Playbook = {
	ref: "builtin:issue-to-pr",
	name: "Issue to PR",
	description: "Takes an item to a draft pull request: a brief you approve, the change and its tests, evidence for every requirement, a review, and the pull request.",
	builtIn: true,
	stations: [
		{ id: "specify", name: "Specify", kind: "specify", does: "Writes the brief", instructions: SPECIFY, gate: true },
		{ id: "implement", name: "Implement", kind: "implement", does: "Code and tests", instructions: IMPLEMENT },
		{ id: "check", name: "Check", kind: "check", does: "Records evidence, no model", instructions: "" },
		{ id: "review", name: "Review", kind: "review", does: "Diff against the brief", instructions: REVIEW },
		{ id: "ship", name: "Ship", kind: "ship", does: "A draft pull request", instructions: "", gate: true },
	],
};

/**
 * Bug fixer (SF2, SF6, SF8): Triage first, since anyone can label an issue `bug`; then the bug is shown by a test that
 * fails before the fix, which is evidence of its own.
 */
export const BUG_FIXER: Playbook = {
	ref: "builtin:bug-fixer",
	name: "Bug fixer",
	description: "Takes a bug to a draft pull request: whether it's one bug, a brief you approve, a test that fails because of it, the fix, evidence, a review, and the pull request.",
	builtIn: true,
	label: "bug",
	stations: [
		{ id: "triage", name: "Triage", kind: "triage", does: "Is it one bug, and clear?", instructions: TRIAGE },
		{ id: "specify", name: "Specify", kind: "specify", does: "Writes the brief", instructions: SPECIFY_BUG, gate: true },
		{ id: "reproduce", name: "Reproduce", kind: "implement", does: "A test that fails first", instructions: REPRODUCE, reproduces: true },
		{ id: "fix", name: "Fix", kind: "implement", does: "Makes that test pass", instructions: FIX },
		{ id: "check", name: "Check", kind: "check", does: "Records evidence, no model", instructions: "" },
		{ id: "review", name: "Review", kind: "review", does: "Diff against the brief", instructions: REVIEW },
		{ id: "ship", name: "Ship", kind: "ship", does: "A draft pull request", instructions: "", gate: true },
	],
};

const BUILT_IN: readonly Playbook[] = [ISSUE_TO_PR, BUG_FIXER];

/**
 * What's wrong with a line, by SF3's rules, or nothing: one Ship, last; a Specify before any Implement; a Check and a
 * Review after the last Implement; a Reproduce before the Implement that fixes; and, Supervised (SF15), Specify and
 * Ship ask.
 */
export function lineProblems(stations: readonly Station[]): string[] {
	const out: string[] = [];
	const ids = new Set<string>();
	for (const s of stations) {
		if (ids.has(s.id)) out.push(`Two stations are called ${s.id}.`);
		ids.add(s.id);
	}
	const at = (kind: Station["kind"]) => stations.map((s, i) => (s.kind === kind ? i : -1)).filter((i) => i >= 0);
	const ships = at("ship");
	if (ships.length !== 1 || ships[0] !== stations.length - 1) out.push("A line has one Ship station, and it's the last.");
	const implement = at("implement");
	const specify = at("specify");
	if (!specify.length || (implement.length && specify[0]! > implement[0]!)) out.push("A Specify station comes before any Implement.");
	const lastImplement = implement.at(-1) ?? -1;
	if (!at("check").some((i) => i > lastImplement)) out.push("A Check station comes after the last Implement.");
	if (!at("review").some((i) => i > lastImplement)) out.push("A Review station comes after the last Implement.");
	for (const [i, s] of stations.entries()) if (s.reproduces && (s.kind !== "implement" || i >= lastImplement)) out.push(`${s.name} writes a test that fails: an Implement station that fixes it comes after.`);
	for (const s of stations) if ((s.kind === "specify" || s.kind === "ship") && !s.gate) out.push(`${s.name} asks you before the job goes on (Supervised).`);
	return out;
}

type LineFile = { piopio: "playbook"; from?: string; name?: string; description?: string; label?: string; stations: Station[] };

/**
 * A playbook's line.json, or nothing. It's yours (you may edit it by hand), so one that doesn't parse is skipped, not
 * moved aside: `get` then can't find it, and nothing writes over it.
 */
function readLine(file: string): LineFile | undefined {
	if (!existsSync(file)) return undefined;
	try {
		return JSON.parse(readFileSync(file, "utf8")) as LineFile;
	} catch {
		return undefined;
	}
}

/** The built-in playbooks, and your copies in the skills folder `root` (`~/.pi/agent/skills`). */
export class Playbooks {
	constructor(private readonly root: string) {}

	list(): Playbook[] {
		const mine: Playbook[] = [];
		if (existsSync(this.root)) {
			for (const name of readdirSync(this.root)) {
				const p = this.read(name);
				if (p) mine.push(p);
			}
		}
		return [...BUILT_IN, ...mine];
	}

	get(ref: string): Playbook {
		const p = BUILT_IN.find((b) => b.ref === ref) ?? (ref.startsWith("builtin:") ? undefined : this.read(ref));
		if (!p) throw new EngineError("NOT_FOUND", `No playbook ${ref}.`);
		return p;
	}

	/** A library skill that is a playbook, or nothing (any other skill, or a line that breaks SF3's rules). */
	private read(name: string): Playbook | undefined {
		const line = readLine(join(this.root, name, "line.json"));
		if (line?.piopio !== "playbook" || !Array.isArray(line.stations) || lineProblems(line.stations).length) return undefined;
		return { ref: name, name: line.name ?? name, description: line.description ?? "", stations: line.stations, builtIn: false, ...(line.label ? { label: line.label } : {}) };
	}

	/** A copy of `ref` you can edit, as a skill in your library: "Issue to PR (piopio)". */
	copy(ref: string, name: string): Playbook {
		const from = this.get(ref);
		let folder = skillName(name);
		if (!folder) throw new EngineError("INVALID", "A playbook needs a name.");
		for (let n = 2; existsSync(join(this.root, folder)); n++) folder = `${skillName(name)}-${n}`;
		this.write(folder, { ...from, ref: folder, name, builtIn: false }, from.ref);
		return this.get(folder);
	}

	/**
	 * A playbook of the other side's library, with a factory that came from there (SF42). The same one here is used as it
	 * is; one here with its name and other instructions is replaced, unless another factory uses it (`inUse`): then it
	 * comes beside it, under another name.
	 */
	bring(from: unknown, inUse: (ref: string) => boolean): string {
		const p = from as Playbook;
		if (typeof p?.ref !== "string" || skillName(p.ref) !== p.ref || typeof p.name !== "string" || !Array.isArray(p.stations)) throw new EngineError("INVALID", "That isn't a playbook.");
		const same = (x: Playbook | undefined) => x && JSON.stringify([x.name, x.stations]) === JSON.stringify([p.name, p.stations]);
		if (same(this.read(p.ref))) return p.ref;
		let ref = p.ref;
		// A folder of that name that isn't a playbook is a skill of yours: never written over.
		for (let n = 2; existsSync(join(this.root, ref)) && (!this.read(ref) || inUse(ref)); n++) {
			ref = `${p.ref}-${n}`;
			if (same(this.read(ref))) return ref;
		}
		this.write(ref, { ...p, ref, description: p.description ?? "", builtIn: false });
		return ref;
	}

	/** Changes one station's instructions in a copy of yours; a built-in one can't change. */
	setInstructions(ref: string, station: string, instructions: string): Playbook {
		const p = this.get(ref);
		if (p.builtIn) throw new EngineError("INVALID", `${p.name} is built in: copy it to change its instructions.`);
		if (!p.stations.some((s) => s.id === station)) throw new EngineError("NOT_FOUND", `${p.name} has no station ${station}.`);
		const stations = p.stations.map((s) => (s.id === station ? { ...s, instructions } : s));
		this.write(p.ref, { ...p, stations });
		return this.get(p.ref);
	}

	private write(folder: string, p: Playbook, from?: string): void {
		const problems = lineProblems(p.stations);
		if (problems.length) throw new EngineError("INVALID", problems.join(" "));
		const dir = join(this.root, folder);
		mkdirSync(dir, { recursive: true });
		const body = [`# ${p.name}`, "", p.description, "", "A Piopio factory's playbook (docs/spec/56). Its stations are in line.json:", "", ...p.stations.map((s, i) => `${i + 1}. **${s.name}** (${s.kind}): ${s.does}`)].join("\n");
		writeFileAtomic(join(dir, "SKILL.md"), formatSkill({ name: folder, description: `Piopio factory playbook: ${p.description}`, body, manual: true }));
		const previous = readLine(join(dir, "line.json"));
		const line: LineFile = { piopio: "playbook", ...((from ?? previous?.from) ? { from: from ?? previous?.from } : {}), name: p.name, description: p.description, ...(p.label ? { label: p.label } : {}), stations: p.stations };
		writeFileAtomic(join(dir, "line.json"), `${JSON.stringify(line, null, "\t")}\n`);
	}
}
