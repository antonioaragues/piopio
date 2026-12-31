/**
 * Playbooks (docs/spec/56 SF2, 26 CL6): how a factory's work is made. A playbook is a skill: Piopio's built-in ones are
 * here, in code; yours are copies kept as skill folders in your library (`~/.pi/agent/skills/<name>/`), never in a
 * project's repository, so a job can't change the line it runs on (56 §7). A copy's folder holds:
 *
 *   SKILL.md    what the line is (frontmatter `disable-model-invocation: true`: a model never loads it as a skill)
 *   line.json   { "piopio": "playbook", "from": "<ref>", "stations": Station[] }, the one source of the stations
 *
 * You edit each station's instructions, and the line itself (SF45): its stations, their order and their names, within
 * `lineIssues`, SF3's rules. A line that breaks one is never written, and one edited by hand into breaking one isn't
 * read, so a line.json can't, say, let a station before the brief edit files.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../atomic.js";
import { EngineError } from "../models.js";
import { formatSkill, skillName } from "../skills.js";
import { KIND_ALLOWS, KIND_IS_CODE, WRITES_NOTE, type Playbook, type Station } from "./model.js";

const SPECIFY = `Write the brief for this item as job.md, and change nothing in the repository.

Read the item, the code it's about, AGENTS.md and NOTES.md first. Then write job.md with three parts:

## What changes
Start with one plain sentence in the user's words, with no file paths or code, saying what will be different when this
is done. Add another sentence or two of detail after it only if needed.

## Done when
Numbered requirements, one line each. Write each requirement as a plain sentence, with no file paths or test names;
paths and test names go only after "Check:". Mark each **critical** or not, and end it with how it will be checked:
"Check:" and the command in backticks (a test by its file and name, new or existing), or "Check:" and a screen to look
at when no command can. A requirement that only has to stay true says **keeps working**. Prefer checks the engine can
run: a test that fails today and passes after the change. Each command runs with /bin/sh from the project's folder once
the change is committed, so \`HEAD\` already has it: to compare with how things were, use the commit you're reading now,
by its hash (given below). Mark anything that's true today and has to stay true as **keeps working**: a check that
passes without the change proves nothing otherwise. For example:

1. **critical** Receipts use the dark theme. Check: \`pnpm vitest run test/receipts.test.ts -t "dark"\`
2. Exporting still works (**keeps working**). Check: \`pnpm vitest run test/export.test.ts\`

## Won't do
What's left out on purpose.

If the item is too vague to write requirements for, write only a "## Needs clarifying" part with the one question to
ask, followed by 2 to 3 short proposed answers, one bullet per line. If it's more than one job, write a "## Split" part
with the parts, one line each.`;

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
  the one question to ask them, polite and complete, as it would be posted on the issue, optionally followed by 2 to 3
  short proposed answers as bullets.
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

Look for the cause in the code, and say in "What changes" (after the first plain sentence) where you think it is and
how sure you are. In "Won't do", leave out anything near it that isn't this bug.`;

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

const NOTHING = `If there's nothing worth doing, don't invent work: say why in one sentence, and end with one last line,
"Verdict: nothing to do".`;

const OUTDATED = `Look at the packages that are behind, listed below, and change nothing.

For each one to update, find where this project uses it and whether anything between the two versions could change how it
behaves here: read the package's own changelog where it's installed, and search the web only for what isn't there. Then
write a note, a page at most: what to update together, anything the change will have to adapt, and which one is most
likely to break something and where it would show. Name the new major versions in one line each and leave them there:
they aren't part of this change.

${NOTHING}

Start with one sentence that says how many packages are behind and whether any looks risky.`;

const SPECIFY_UPDATE = `${SPECIFY}

This is an update of dependencies: one change with every package the notes say to update, and no new major version. In
"What changes", after the first plain sentence, list each package with its version now and its new one. In "Won't do"
name the new major versions, one line each. One requirement is the update itself: **critical**, with a command that
reads the lock file or the manifest and fails today. The rest is that everything **keeps working**.`;

const UPDATE = `Update the packages the approved brief (job.md) names, in this worktree, and nothing else.

Use the project's own package manager, so the lock file is the one it writes: never edit a lock file by hand. Don't move
any package to a new major version, and don't add or remove one. If something breaks, adapt the project's code to the new
version; if that takes more than a small change, leave that package as it was and say so at the end. Don't weaken or
delete a test to get a pass. Keep going until the project's check and the brief's commands pass. Commit your work on this
branch when they do. Never push: shipping is another station's.`;

/** Dependency keeper (SF2, SF47): one update a week, of what doesn't break what uses it. */
export const DEPENDENCY_KEEPER: Playbook = {
	ref: "builtin:dependency-keeper",
	name: "Dependency keeper",
	description: "Updates the packages that are behind, once a week, in one pull request. New major versions are only named.",
	builtIn: true,
	schedule: { every: "week", day: 1, at: "09:00", what: "Update the dependencies that are behind, in one change" },
	stations: [
		{ id: "research", name: "Research", kind: "research", does: "What's outdated", instructions: OUTDATED, gathers: "outdated" },
		{ id: "specify", name: "Specify", kind: "specify", does: "Writes the brief", instructions: SPECIFY_UPDATE, gate: true },
		{ id: "update", name: "Update", kind: "implement", does: "Versions and fixes", instructions: UPDATE },
		{ id: "check", name: "Check", kind: "check", does: "Records evidence, no model", instructions: "" },
		{ id: "review", name: "Review", kind: "review", does: "Diff against the brief", instructions: REVIEW },
		{ id: "ship", name: "Ship", kind: "ship", does: "A draft pull request", instructions: "", gate: true },
	],
};

const UNTESTED = `Look at the changes to code that came without a test, listed below, and change nothing.

Read each one (the diffs are attached, and the files are here as they are now) and the tests the project has. Leave
out what a test covers already and what isn't worth one: renames, text, configuration. Then write a note, a page at
most, with at most three behaviors that deserve a test, the riskiest first: for each, the commit that brought it, the
file, what it should do, and what would go wrong if it broke. Name the test file where each belongs.

${NOTHING}

Start with one sentence that says the most important thing without a test.`;

const SPECIFY_TESTS = `${SPECIFY}

This job writes tests for code that's there already: it changes no code. Each requirement is one behavior from the notes,
with a command that runs its new test by file and name, and it's marked (**covers** \`<commit>\`) with the commit that brought
the behavior. Piopio runs the test on the code from before that commit too, where it should fail. For example:

1. **critical** An empty cart shows a total of 0 (**covers** \`3ef5a45\`). Check: \`pnpm vitest run test/cart.test.ts -t "empty cart"\``;

const WRITE_TESTS = `Write the tests the approved brief (job.md) names, in this worktree, and nothing else.

Change test files only. The code is there already, so each test passes now; make sure it says something: it would fail if
the behavior broke. Test what the code does for whoever uses it, not how it does it, in the style of the tests next to
it. If a test shows a bug, don't fix it and don't write the test so that the bug passes: leave that one out and say it at
the end. Don't change a test that exists. Keep going until the project's check and the brief's commands pass. Commit your
work on this branch when they do. Never push: shipping is another station's.`;

/** Test writer (SF2, SF47): tests for what was merged without any, shown to fail on the code from before. */
export const TEST_WRITER: Playbook = {
	ref: "builtin:test-writer",
	name: "Test writer",
	description: "Once a week, writes tests for the changes that were merged without any, and runs them on the code from before too.",
	builtIn: true,
	schedule: { every: "week", day: 3, at: "09:00", what: "Write tests for the changes that came without any" },
	stations: [
		{ id: "research", name: "Research", kind: "research", does: "What has no test", instructions: UNTESTED, gathers: "untested" },
		{ id: "specify", name: "Specify", kind: "specify", does: "Writes the brief", instructions: SPECIFY_TESTS, gate: true },
		{ id: "write", name: "Write tests", kind: "implement", does: "Tests only", instructions: WRITE_TESTS, only: "tests" },
		{ id: "check", name: "Check", kind: "check", does: "On the old code too", instructions: "" },
		{ id: "review", name: "Review", kind: "review", does: "Diff against the brief", instructions: REVIEW },
		{ id: "ship", name: "Ship", kind: "ship", does: "A draft pull request", instructions: "", gate: true },
	],
};

const MERGED = `Look at what was merged, listed below, against the project's documentation, and change nothing.

Documentation is the README, the docs folder and any other text written for people who use or work on the project. Read
each change (the diffs are attached) that could make some of it wrong or leave something out, and the parts of the documentation it touches. Then
write a note, a page at most: each place that's now wrong or missing, with its file and heading, what it says, what the
code does, and the commit that changed it. Leave out what no reader would notice.

${NOTHING}

Start with one sentence that says the most important thing the documentation has wrong.`;

const SPECIFY_DOCS = `${SPECIFY}

This job changes documentation only, never code. Each requirement is one place from the notes and what it should say. Where
a command can show it, give one that fails today, such as a search for the words that have to be there; otherwise say
what to read. If the project has a command that checks its documentation, it **keeps working**.`;

const WRITE_DOCS = `Change the documentation as the approved brief (job.md) says, in this worktree, and nothing else.

Change documentation files only. Read the code before you write about it: every sentence says what the code does now, not
what the brief or a commit's title says it does. Write as the text around it does, for the same reader, and as short.
Don't describe the change itself ("now", "new"): describe how things are. Keep going until the project's check and the
brief's commands pass. Commit your work on this branch when they do. Never push: shipping is another station's.`;

/** Docs keeper (SF2, SF47): the documentation, after what was merged. */
export const DOCS_KEEPER: Playbook = {
	ref: "builtin:docs-keeper",
	name: "Docs keeper",
	description: "Once a week, brings the documentation up to date with what was merged since the last time.",
	builtIn: true,
	schedule: { every: "week", day: 5, at: "09:00", what: "Bring the documentation up to date with what was merged" },
	stations: [
		{ id: "research", name: "Research", kind: "research", does: "What was merged", instructions: MERGED, gathers: "merged" },
		{ id: "specify", name: "Specify", kind: "specify", does: "Writes the brief", instructions: SPECIFY_DOCS, gate: true },
		{ id: "write", name: "Write docs", kind: "implement", does: "Docs only", instructions: WRITE_DOCS, only: "docs" },
		{ id: "check", name: "Check", kind: "check", does: "Records evidence, no model", instructions: "" },
		{ id: "review", name: "Review", kind: "review", does: "Diff against the brief", instructions: REVIEW },
		{ id: "ship", name: "Ship", kind: "ship", does: "A draft pull request", instructions: "", gate: true },
	],
};

const BUILT_IN: readonly Playbook[] = [ISSUE_TO_PR, BUG_FIXER, DEPENDENCY_KEEPER, TEST_WRITER, DOCS_KEEPER];

/** Triage in a line that isn't Bug fixer's: whether the item is work for this project, of any kind. */
const TRIAGE_ANY = `Decide whether this item is one piece of work this project should do now. Read only: change nothing.

Read the item, then the code it's about, enough to tell. Then answer with one of these, and end with its last line:

- It's one change to this project, clear enough to write a brief for: say in one sentence what it changes and where.
  Last line: "Verdict: accept"
- You can't tell what's wanted without asking whoever wrote it: write a "## Question" part with the one question to ask
  them, polite and complete, as it would be posted on the issue, optionally followed by 2 to 3 short proposed answers as
  bullets.
  Last line: "Verdict: ask"
- It's several separate changes: write a "## Split" part with one line for each.
  Last line: "Verdict: split"
- It's done already, or it isn't about this project. Say why in one sentence that whoever wrote it would understand.
  Last line: "Verdict: decline"

When you doubt between accept and decline, accept: the brief is read by a person before anything changes.`;

const RESEARCH = `Gather what the next steps need to know about this item, and change nothing.

Read the item, the code it's about, AGENTS.md and NOTES.md, and the tests that cover it. Then write a note, a page at
most: how it works today and in which files, who else uses what would change, what the project already has that serves,
and what you couldn't find out. Name files and functions. Say what's so, not what to do: that's the brief's.

Start with one sentence that says the most important thing you found.`;

const DESIGN = `Write how the change will be built, and change nothing.

Read what's asked and the code it touches. Then write a note, a page at most: which files change and how, what's new and
where it goes, what stays as it is, and what you ruled out and why. Prefer what the project already does to something
new. Don't write the code.

Start with one sentence that says the whole approach.`;

/** What you can add to a line (SF45), with the instructions each starts with. Specify and Ship are always there. */
const TEMPLATES: readonly Omit<Station, "id">[] = [
	{ name: "Triage", kind: "triage", does: "Is it work for this line, and clear?", instructions: TRIAGE_ANY },
	{ name: "Research", kind: "research", does: "Reads and gathers what's needed", instructions: RESEARCH },
	{ name: "Design", kind: "design", does: "Writes how it will be built", instructions: DESIGN, gate: true },
	{ name: "Implement", kind: "implement", does: "Changes code and tests", instructions: IMPLEMENT },
	{ name: "Check", kind: "check", does: "Runs the commands, no model", instructions: "" },
	{ name: "Review", kind: "review", does: "Reads the diff against the brief", instructions: REVIEW },
];
const REPRODUCE_TEMPLATE: Omit<Station, "id"> = { name: "Reproduce", kind: "implement", does: "A test that fails before the fix", instructions: REPRODUCE, reproduces: true };

/**
 * Instructions written to work with a Reproduce, and the general ones for the same station: taking Reproduce out of a
 * line, or putting it back, changes the ones you haven't edited (SF45).
 */
const PAIRED = { specify: { reproduce: SPECIFY_BUG, general: SPECIFY }, fix: { reproduce: FIX, general: IMPLEMENT } } as const;

/** Whether a line may have a Reproduce: it began as Bug fixer, whose brief says what the test must show. */
const mayReproduce = (p: Playbook) => (p.builtIn ? p.ref : p.from) === BUG_FIXER.ref || p.stations.some((s) => s.reproduces);

/** What you can add to this line, and the instructions that go with a Reproduce. */
export function partsFor(p: Playbook): { add: Omit<Station, "id">[]; paired?: typeof PAIRED } {
	return mayReproduce(p) ? { add: [REPRODUCE_TEMPLATE, ...TEMPLATES], paired: PAIRED } : { add: [...TEMPLATES] };
}

/** The schedule of the built-in playbook a copy began as. */
const scheduled = (from: string | undefined) => {
	const schedule = BUILT_IN.find((b) => b.ref === from)?.schedule;
	return schedule ? { schedule } : {};
};

/** What's wrong with a line, and the station it's said under. */
export type LineIssue = { station?: string; text: string };

/**
 * The validator (SF3, SF45): one Ship, last; one Specify, before anything changes; an Implement that makes the change;
 * a Check and a Review after the last one, and none before there's a change to look at; a Reproduce before the first
 * Implement that fixes; Triage before the brief. Specify and Ship ask you (Supervised, SF15); of the rest, only Research
 * and Design may.
 */
export function lineIssues(stations: readonly Station[]): LineIssue[] {
	const out: LineIssue[] = [];
	const ids = new Set<string>();
	for (const s of stations) {
		if (ids.has(s.id)) out.push({ station: s.id, text: `Two steps are called ${s.id}.` });
		ids.add(s.id);
		if (!(s.kind in KIND_ALLOWS)) return [{ station: s.id, text: `There's no kind of step called ${s.kind}.` }];
		if (!s.name?.trim()) out.push({ station: s.id, text: "Give this step a name." });
		if (!KIND_IS_CODE[s.kind] && !s.instructions?.trim()) out.push({ station: s.id, text: `${s.name} needs instructions.` });
	}
	const all = stations.map((s, at) => ({ ...s, at }));
	const of = (kind: Station["kind"]) => all.filter((s) => s.kind === kind);
	const say = (s: Station | undefined, text: string) => out.push({ ...(s ? { station: s.id } : {}), text });

	const ships = of("ship");
	if (ships.length !== 1 || ships[0]!.at !== all.length - 1) say(ships[0], "A line has one Ship, and it's the last step.");
	const [specify, ...moreSpecify] = of("specify");
	const changes = of("implement");
	const fixes = changes.filter((s) => !s.reproduces);
	const [reproduce, ...moreReproduce] = changes.filter((s) => s.reproduces);
	if (!specify) say(undefined, "A line needs a Specify: it writes the brief you approve.");
	for (const s of moreSpecify) say(s, "One Specify is enough: a job has one brief.");
	const early = specify && changes.find((s) => s.at < specify.at);
	if (early) say(early, `Nothing changes before you approve the brief. Put ${specify.name} before ${early.name}.`);
	const [triage, ...moreTriage] = of("triage");
	for (const s of moreTriage) say(s, "One Triage is enough: it decides whether there's a job.");
	if (triage && specify && triage.at > specify.at) say(triage, `It decides whether there's a job at all. Put ${triage.name} before ${specify.name}.`);

	const [first] = fixes;
	const last = fixes.at(-1);
	if (!first || !last) say(reproduce, reproduce ? `${reproduce.name} writes a test that fails: put an Implement that fixes it after.` : "A line needs an Implement: it makes the change.");
	for (const s of moreReproduce) say(s, "One Reproduce is enough: a job fixes one bug.");
	if (reproduce && first && reproduce.at > first.at) say(reproduce, `Its test has to fail before the fix. Put ${reproduce.name} before ${first.name}.`);
	if (first && last) {
		for (const [kind, missing] of [["check", "Nothing proves what this step changes. Put a Check after"], ["review", "Nobody reviews what this step changes. Put a Review after"]] as const) {
			const early = of(kind).filter((s) => s.at < first.at);
			for (const s of early) say(s, `${reproduce && reproduce.at < s.at ? "Only the test that fails is there" : "Nothing has changed yet"} when this runs. Put ${s.name} after ${first.name}.`);
			if (!early.length && !of(kind).some((s) => s.at > last.at)) say(last, `${missing} ${last.name}.`);
		}
	}
	for (const s of all) {
		const always = s.kind === "specify" || s.kind === "ship";
		if (always && !s.gate) say(s, `${s.name} asks you before the job goes on (Supervised).`);
		else if (s.gate && !always && !WRITES_NOTE.has(s.kind)) say(s, `${s.name} can't ask you: only Specify, Research, Design and Ship can.`);
	}
	return out;
}

/** The same, as text: nothing when the line is fine. */
export const lineProblems = (stations: readonly Station[]): string[] => lineIssues(stations).map((i) => i.text);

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
		if (p) return p;
		// One you edited by hand into breaking a rule says which.
		const line = ref.startsWith("builtin:") || skillName(ref) !== ref ? undefined : readLine(join(this.root, ref, "line.json"));
		const wrong = line?.piopio === "playbook" && Array.isArray(line.stations) ? lineProblems(line.stations) : [];
		throw new EngineError("NOT_FOUND", `No playbook ${ref}${wrong.length ? `: its line.json breaks a rule. ${wrong.join(" ")}` : "."}`);
	}

	/** A library skill that is a playbook, or nothing (any other skill, or a line that breaks SF3's rules). */
	private read(name: string): Playbook | undefined {
		const line = readLine(join(this.root, name, "line.json"));
		if (line?.piopio !== "playbook" || !Array.isArray(line.stations) || lineProblems(line.stations).length) return undefined;
		return { ref: name, name: line.name ?? name, description: line.description ?? "", stations: line.stations, builtIn: false, ...(line.label ? { label: line.label } : {}), ...(line.from ? { from: line.from } : {}), ...scheduled(line.from) };
	}

	/** A copy of `ref` you can edit, as a skill in your library: "Issue to PR (piopio)". */
	copy(ref: string, name: string): Playbook {
		return this.add({ ...this.get(ref), name });
	}

	/** Writes `p` as a playbook of its own, in a folder nothing uses. */
	private add(p: Playbook): Playbook {
		const wanted = skillName(p.name);
		if (!wanted) throw new EngineError("INVALID", "A playbook needs a name.");
		let folder = wanted;
		for (let n = 2; existsSync(join(this.root, folder)); n++) folder = `${wanted}-${n}`;
		this.write(folder, { ...p, ref: folder, builtIn: false, ...(p.builtIn ? { from: p.ref } : {}) });
		return this.get(folder);
	}

	/**
	 * Your line, from `ref` (SF45). In its place when it's a copy of yours; beside it (`apart`) when it's built in or
	 * another factory keeps the old one. A name another playbook has gets a number.
	 */
	setLine(ref: string, line: { name: string; stations: Station[] }, apart: boolean): Playbook {
		const p = this.get(ref);
		const wanted = line.name.replace(/\s+/g, " ").trim();
		if (!wanted || wanted.length > 80) throw new EngineError("INVALID", "Give the line a name, 80 characters at most.");
		const beside = apart || p.builtIn;
		const taken = new Set(this.list().filter((o) => beside || o.ref !== ref).map((o) => o.name));
		let name = wanted;
		for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`;
		if (beside) return this.add({ ...p, name, stations: line.stations });
		this.write(p.ref, { ...p, name, stations: line.stations });
		return this.get(p.ref);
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

	private write(folder: string, p: Playbook): void {
		const problems = lineProblems(p.stations);
		if (problems.length) throw new EngineError("INVALID", problems.join(" "));
		const dir = join(this.root, folder);
		mkdirSync(dir, { recursive: true });
		const body = [`# ${p.name}`, "", p.description, "", "A Piopio factory's playbook (docs/spec/56). Its stations are in line.json:", "", ...p.stations.map((s, i) => `${i + 1}. **${s.name}** (${s.kind}): ${s.does}`)].join("\n");
		writeFileAtomic(join(dir, "SKILL.md"), formatSkill({ name: folder, description: `Piopio factory playbook: ${p.description}`, body, manual: true }));
		const line: LineFile = { piopio: "playbook", ...(p.from ? { from: p.from } : {}), name: p.name, description: p.description, ...(p.label ? { label: p.label } : {}), stations: p.stations };
		writeFileAtomic(join(dir, "line.json"), `${JSON.stringify(line, null, "\t")}\n`);
	}
}
