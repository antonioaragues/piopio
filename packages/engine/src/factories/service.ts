/**
 * Factories (docs/spec/56): what the protocol's `factories.*` methods call. It keeps the rules about a factory and its
 * queue (who may make one, what may change and when it applies, when the line may start a job); running a job's
 * stations is the runner's.
 *
 * Rules kept here, so no caller has to remember them:
 * - A new factory is a draft (SF19): it takes no items, reads no source and runs nothing until you activate it, which
 *   `FactoryIntake.activate` does once it read what matches; the state only changes here (`activate`).
 * - An active factory needs a git project you trust (56 §7): its jobs run that project's scripts and checks.
 * - Changes apply to new jobs; a job keeps the snapshot it was made with (SF1). Tighter limits and Stop reach every
 *   job at once (`effectiveLimits`, `stop`).
 * - The line starts a job only while it's active, under its jobs at once, and while fewer than `waitingForYou` jobs
 *   wait for you (SF27); a job past its brief goes before a new one (`canStart`, `nextItem`).
 * - Supervised can't be lowered in FA-0a (SF15).
 * - A factory runs on one side at a time (SF42): here only while `place` is this engine's and no move holds it
 *   (`runsHere`). Nothing changes it here otherwise (`mine`); only the move itself writes it (`put`, moves.ts).
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isCodingAgent } from "../coding-agents.js";
import { caughtBy, rulesFrom, withRule, type Rule, type Rules } from "./rules.js";
import { scenarioFrom, type Scenario, type ScenarioTry } from "./scenarios.js";
import { trackerFilter, trackerSource, TRACKERS } from "./trackers.js";
import { EngineError } from "../models.js";
import { MERGES_FIRST, mergesInARow } from "./lights-out.js";
import { lookAt } from "./look.js";
import { nextOf, scheduleOf, type ScheduleDraft } from "./schedule.js";
import { threeInARow } from "./failures.js";
import { sameFiles, type SameFiles } from "./same-files.js";
import { DEFAULT_LIMITS, FINISHED, HOLDS_A_PLACE, KIND_IS_CODE, LIMIT_RANGE, factoryName, type BaseCheck, type Binding, type Board, type Factory, type Hold, type MainFailing, type InitiativePart, type Intake, type IssueRef, type TrackerSource, type ItemSource, type Job, type Limits, type LookAt, type Place, type Playbook, type Preset, type QueueItem, type Station } from "./model.js";
import { partState, partText, type PartsOf, type PartState } from "./initiatives.js";
import { ISSUE_TO_PR, lineIssues, partsFor, Playbooks } from "./playbooks.js";
import { FactoryStore } from "./store.js";

export type FactoryProject = { id: string; name: string; path: string; git: boolean; trusted: boolean };

export type FactoriesHost = {
	/** Piopio's data folder: factories.json and factories/ go in it. */
	home: string;
	/** Your skills folder (`~/.pi/agent/skills`): copies of playbooks go there (SF2). */
	skillsRoot: string;
	project(id: string): FactoryProject | undefined;
	/** Which side this engine is (SF42): a Mac unless it says so. */
	place?: Place;
	/** A factory, its queue or one of its jobs changed (the app reads it again). */
	changed(factory: string): void;
	/** Stop reached this factory: its jobs in flight pause at their next safe boundary (SF16). */
	stopped?(factory: string): void;
	/** A job ended (cancelled, declined): its worktree goes, its evidence stays (SF22). */
	ended?(job: Job): void;
	/** A job finished, whichever way (shipped, declined, cancelled, failed). */
	finished?(job: Job): void;
	/** Whether what a station's model is paid with is used up now (docs/spec/62), and when it's back. `runtime`: none is the default model. */
	outOf?(runtime: string | undefined): Omit<Extract<Hold, { what: "plan" }>, "what"> | undefined;
	now?: () => number;
};

export type FactoryChange = {
	name?: string;
	limits?: Partial<Limits>;
	/** Per station: its runtime and output cap. A station left out keeps its binding. */
	bind?: Binding[];
	keepAwake?: boolean;
	/** When it asks you, for new jobs (SF51). */
	preset?: Preset;
	/** What to look at closely before a merge (SF44), whole. */
	look?: LookAt;
	/** One station's instructions. A built-in playbook is copied to your library first (SF2). */
	instructions?: { station: string; text: string };
	/** GitHub issues with this label as a source (SF4 a), or `null` to stop reading them. */
	github?: { label: string; board?: Board | null } | null;
	/** Issues from Linear as a source (SF32), or `null` to stop reading them. */
	linear?: Omit<TrackerSource, "since"> | null;
	/** The same for Jira. */
	jira?: Omit<TrackerSource, "since"> | null;
	/** The same item every so often (SF46), or `null` to stop. */
	schedule?: ScheduleDraft | null;
	/** The automations whose findings are work here (SF48); `[]` for none. */
	automations?: { id: string; auto?: boolean }[];
};

/** A station as the editor sends it (SF45): one the line has, by its `id`, or a new one. */
export type StationDraft = Pick<Station, "name" | "kind" | "instructions"> & Partial<Pick<Station, "id" | "does" | "gate" | "reproduces">>;

/** What its line editor opens with: the line, what can be added to it, and who else works with it. */
export type LineToEdit = { playbook: Playbook; suggested: string; others: Factory[] } & ReturnType<typeof partsFor>;

export type NewItem = { title: string; body?: string; source?: ItemSource; spec?: { file: string; phase: string }; conversation?: string; issue?: IssueRef; automation?: QueueItem["automation"]; requeueOf?: string; /** Its place in the queue; else last, or first with a `priority` label. */ at?: number };

const MAX_ITEMS = 200;
/** The most one report of your time on a job counts: the app reports every half minute. */
export const MAX_YOU_REPORT_MS = 2 * 60_000;
const MAX_TEXT = 20_000;

/** The queue's order by priority (56 §5.2, SF32): a `priority` label or Linear's Urgent first, High, everything else, and Low last. */
export const rankOf = ({ issue }: { issue?: Pick<IssueRef, "labels" | "priority"> }): number => (issue?.priority === 1 || issue?.labels.some((l) => l.toLowerCase() === "priority") ? 0 : issue?.priority === 2 ? 1 : issue?.priority === 4 ? 3 : 2);

export class Factories {
	readonly store: FactoryStore;
	readonly playbooks: Playbooks;

	constructor(private readonly host: FactoriesHost) {
		this.store = new FactoryStore(host.home);
		this.playbooks = new Playbooks(host.skillsRoot);
	}

	private now(): string {
		return new Date(this.host.now?.() ?? Date.now()).toISOString();
	}

	// ── Factories ──

	list(project?: string): readonly Factory[] {
		return this.store.list().filter((f) => !project || f.project === project);
	}

	get(id: string): Factory {
		const f = this.store.find(id);
		if (!f) throw new EngineError("NOT_FOUND", `No factory ${id}.`);
		return f;
	}

	/** Whether it runs in this engine: it's on this side, and no move holds it (SF42). */
	runsHere(id: string): boolean {
		return this.elsewhere(this.get(id)) === undefined;
	}

	private elsewhere(f: Factory): string | undefined {
		if (f.move?.state === "moving" || f.move?.state === "unanswered") return `It's moving to your ${f.move.to === "mac" ? "Mac" : "server"}.`;
		if (f.place === (this.host.place ?? "mac")) return undefined;
		return `It's on your ${f.place === "mac" ? "Mac" : "server"}.`;
	}

	/** The factory, to change it: refused while it isn't this side's. */
	private mine(id: string): Factory {
		const f = this.get(id);
		const why = this.elsewhere(f);
		if (why) throw new EngineError("BUSY", `${f.name} can't change here now. ${why}`);
		return f;
	}

	/** Jobs and trials that haven't ended: they end, or are cancelled, before it changes side (SF42). */
	underWay(id: string): Job[] {
		this.get(id);
		return this.store.jobsOf(id).filter((j) => !FINISHED.has(j.status));
	}

	/** Writes its record as the move leaves it (moves.ts), and says it changed. */
	put(factory: Factory): Factory {
		this.store.put(factory);
		this.host.changed(factory.id);
		return factory;
	}

	/** The project, as a draft needs it: there, and a git repository. */
	private gitProject(id: string): FactoryProject {
		const p = this.host.project(id);
		if (!p) throw new EngineError("NOT_FOUND", `No project ${id}.`);
		if (!p.git) throw new EngineError("INVALID", `${p.name} isn't a git repository: a factory's jobs each work in their own worktree and branch.`);
		return p;
	}

	/** The project, as a running line needs it: trusted too. */
	private projectFor(id: string): FactoryProject {
		const p = this.gitProject(id);
		if (!p.trusted) throw new EngineError("INVALID", `Trust ${p.name} first: a factory runs its scripts and checks.`);
		return p;
	}

	/** A new draft on `project` (SF19), with Issue to PR unless you pick another playbook (SF2), Hands-off, on this Mac. */
	create(input: { project: string; playbook?: string; name?: string }): Factory {
		const project = this.gitProject(input.project);
		const playbook = this.playbooks.get(input.playbook ?? ISSUE_TO_PR.ref);
		const at = this.now();
		const factory: Factory = {
			id: `f-${randomUUID().slice(0, 8)}`,
			project: project.id,
			name: input.name?.trim() || factoryName(playbook.name, project.name),
			playbook: playbook.ref,
			state: "draft",
			preset: "hands_off",
			place: this.host.place ?? "mac",
			limits: { ...DEFAULT_LIMITS },
			bind: [],
			// The time zone is the one of the engine that makes it: the Mac's.
			...(playbook.schedule ? { sources: { schedule: scheduleOf(playbook.schedule, at) } } : {}),
			createdAt: at,
			updatedAt: at,
		};
		this.store.put(factory);
		this.host.changed(factory.id);
		return factory;
	}

	/**
	 * Turns a draft on (SF19). `backlogs`: what each of its sources matches at this moment, which starts only when you pick
	 * it; everything after it is new. The caller (`FactoryIntake.activate`) read it and checked what the line needs.
	 */
	activate(id: string, backlogs: Pick<Intake, "tracker" | "label" | "entries">[] = []): Factory {
		const f = this.mine(id);
		if (f.state !== "draft") throw new EngineError("INVALID", `${f.name} is on already.`);
		this.projectFor(f.project);
		const at = this.now();
		const { github, linear, jira, schedule, automations } = f.sources ?? {};
		// The intakes first: were Piopio to quit in between, it's still a draft, and activating it again reads anew.
		for (const b of backlogs) this.store.setIntake(id, { ...b, since: at, primed: true, lookedAt: at });
		const next: Factory = { ...f, state: "active", ...(f.sources ? { sources: { ...(github ? { github: { ...github, since: at } } : {}), ...(linear ? { linear: { ...linear, since: at } } : {}), ...(jira ? { jira: { ...jira, since: at } } : {}), ...(schedule ? { schedule: { ...schedule, since: at, next: nextOf(schedule, Date.parse(at)) } } : {}), ...(automations ? { automations: automations.map((a) => ({ ...a, since: at })) } : {}) } } : {}), updatedAt: at };
		this.store.put(next);
		this.host.changed(id);
		return next;
	}

	/**
	 * Discards a draft (SF19). The most that ran is a trial, which the caller ends first (`FactoryRunner.discardDraft`).
	 * A factory that's been on is stopped instead.
	 */
	discard(id: string): void {
		const f = this.mine(id);
		if (f.state !== "draft") throw new EngineError("INVALID", "Only a draft can be discarded: stop the line instead.");
		this.store.remove(id);
		this.host.changed(id);
	}

	/** Your scenarios (SF11). Check reads them as they are when it runs, so a change reaches the jobs under way too. */
	scenarios(id: string): Scenario[] {
		this.get(id);
		return this.store.scenarios(id).list;
	}

	/** Keeps one: a new one without `id`. `tried`: how that very command went on the base. */
	setScenario(id: string, input: Parameters<typeof scenarioFrom>[0] & { id?: string }, tried?: ScenarioTry): Scenario {
		this.mine(id);
		const { next, list } = this.store.scenarios(id);
		const old = input.id === undefined ? undefined : list.find((s) => s.id === input.id);
		if (input.id !== undefined && !old) throw new EngineError("NOT_FOUND", `No scenario ${input.id}.`);
		const made = scenarioFrom(input);
		const was = tried ?? (old?.command === made.command ? old.tried : undefined);
		const scenario: Scenario = { id: old?.id ?? `S${next}`, ...made, ...(was ? { tried: was } : {}) };
		this.store.setScenarios(id, { next: old ? next : next + 1, list: old ? list.map((s) => (s === old ? scenario : s)) : [...list, scenario] });
		this.host.changed(id);
		return scenario;
	}

	removeScenario(id: string, scenario: string): void {
		this.mine(id);
		const { next, list } = this.store.scenarios(id);
		this.store.setScenarios(id, { next, list: list.filter((s) => s.id !== scenario) });
		this.host.changed(id);
	}

	/**
	 * The factory as its rules are kept here: a server keeps a copy for each factory it has, and the Mac its own, by
	 * project, also for the factories that are on the server (SF54).
	 */
	private ruled(id: string): Factory {
		return { ...this.get(id), place: this.host.place ?? "mac" };
	}

	/** Your rules for Review, and in how many jobs of the project each caught something. `there`: those a server has. */
	rules(id: string, there: readonly Pick<Job, "rules">[] = []): (Rule & { caught: number })[] {
		const f = this.ruled(id);
		const caught = caughtBy([...this.store.list().filter((o) => o.project === f.project).flatMap((o) => this.jobs(o.id)), ...there]);
		return this.store.rules(f).list.map((r) => ({ ...r, caught: caught.get(r.id) ?? 0 }));
	}

	rulesKept(id: string): Rules {
		return this.store.rules(this.ruled(id));
	}

	setRule(id: string, input: { rule?: string; text: string; sends?: boolean; from?: number }): Rule {
		const f = this.ruled(id);
		const { rule: old, ...rest } = input;
		const { rules, rule } = withRule(this.store.rules(f), { ...rest, ...(old !== undefined ? { id: old } : {}) }, this.now());
		this.keepRules(f, rules);
		return rule;
	}

	removeRule(id: string, rule: string): void {
		const f = this.ruled(id);
		const { next, list } = this.store.rules(f);
		this.keepRules(f, { next, list: list.filter((r) => r.id !== rule) });
	}

	/** On a server: the Mac's rules, whole. */
	takeRules(id: string, rules: unknown): void {
		this.keepRules(this.ruled(id), rulesFrom(rules));
	}

	private keepRules(f: Factory, rules: Rules): void {
		this.store.setRules(f, rules);
		for (const o of this.store.list()) if (o.project === f.project) this.host.changed(o.id);
	}

	/** Changes for new jobs ("new jobs get your changes"); tighter limits reach every job (SF1). */
	update(id: string, change: FactoryChange): Factory {
		let f = this.mine(id);
		const next: Factory = { ...f };
		if (change.name !== undefined) {
			if (!change.name.trim()) throw new EngineError("INVALID", "A factory needs a name.");
			next.name = change.name.trim();
		}
		if (change.limits) next.limits = withLimits(f.limits, change.limits);
		if (change.keepAwake !== undefined) next.keepAwake = change.keepAwake;
		if (change.preset !== undefined) {
			if (change.preset === "lights_out" && f.preset !== "lights_out") throw new EngineError("INVALID", "Lights out is turned on by itself, once GitHub says what it requires.");
			next.preset = change.preset;
		}
		if (change.look) next.look = lookAt(change.look);
		if (change.github !== undefined) {
			const { github: _g, ...others } = f.sources ?? {};
			if (change.github === null) next.sources = others;
			else {
				const label = change.github.label.trim();
				if (!label || label.length > 50 || /[,\n]/.test(label)) throw new EngineError("INVALID", "Name one label, like factory.");
				// Turning it on, or a new label, starts a fresh intake: what matches now is the backlog (SF19).
				const same = f.sources?.github?.label === label;
				const kept = same ? f.sources!.github! : { label, since: this.now(), ...(f.sources?.github?.board ? { board: f.sources.github.board } : {}) };
				const { board: _b, ...without } = kept;
				const board = change.github.board === undefined ? kept.board : change.github.board === null ? undefined : boardOf(change.github.board);
				next.sources = { ...others, github: board ? { ...without, board } : without };
				// A draft's intake is made when it's activated.
				if (!same && f.state !== "draft") this.store.setIntake(id, { label, since: next.sources.github!.since, primed: false, entries: [] });
			}
		}
		for (const tracker of TRACKERS) {
			const wanted = change[tracker];
			if (wanted === undefined) continue;
			const { [tracker]: had, ...others } = next.sources ?? {};
			if (wanted === null) {
				next.sources = others;
				continue;
			}
			const source = trackerSource(wanted, tracker);
			// Another filter, or turning it on, starts a fresh intake, as with a label.
			const label = trackerFilter(source);
			const same = had !== undefined && trackerFilter(had) === label && had.team.id === source.team.id && had.account === source.account;
			const since = same ? had.since : this.now();
			next.sources = { ...others, [tracker]: { ...source, since } };
			if (!same && f.state !== "draft") this.store.setIntake(id, { tracker, label, since, primed: false, entries: [] });
		}
		if (change.schedule !== undefined) {
			const { schedule: _s, ...others } = next.sources ?? {};
			next.sources = change.schedule === null ? others : { ...others, schedule: scheduleOf(change.schedule, this.now()) };
		}
		if (change.automations) {
			const { automations: had, ...others } = next.sources ?? {};
			// One it had already goes on from where it was.
			const list = change.automations.map((a) => {
				const { auto: _a, ...was } = had?.find((h) => h.id === a.id) ?? { id: a.id, since: this.now() };
				return { ...was, ...(a.auto ? { auto: true as const } : {}) };
			});
			next.sources = list.length ? { ...others, automations: list } : others;
		}

		if (change.bind) {
			const stations = new Set(this.playbooks.get(f.playbook).stations.map((s) => s.id));
			const bind = new Map(f.bind.map((b) => [b.station, b]));
			for (const b of change.bind) {
				const station = this.playbooks.get(f.playbook).stations.find((s) => s.id === b.station);
				if (!stations.has(b.station) || !station) throw new EngineError("NOT_FOUND", `The line has no station ${b.station}.`);
				if (station.kind === "check" || station.kind === "ship") throw new EngineError("INVALID", `${station.name} runs no model: it's code.`);
				// Coding agents run outside Piopio's sandbox (47): a station nobody watches can't be held to it.
				if (b.runtime && isCodingAgent(b.runtime.split("/")[0])) throw new EngineError("INVALID", `${station.name} runs on Piopio's own agent for now: a coding agent can't be confined to the sandbox.`);
				if (b.outputCap !== undefined && (b.outputCap < LIMIT_RANGE.outputCap.min || b.outputCap > LIMIT_RANGE.outputCap.max)) throw new EngineError("INVALID", `A request's output cap is between ${LIMIT_RANGE.outputCap.min} and ${LIMIT_RANGE.outputCap.max} tokens.`);
				bind.set(b.station, { station: b.station, ...(b.runtime ? { runtime: b.runtime } : {}), ...(b.outputCap ? { outputCap: b.outputCap } : {}) });
			}
			next.bind = [...bind.values()].filter((b) => b.runtime || b.outputCap);
		}
		if (change.instructions) {
			let playbook = this.playbooks.get(f.playbook);
			if (playbook.builtIn) {
				const project = this.host.project(f.project)?.name ?? f.project;
				playbook = this.playbooks.copy(playbook.ref, `${playbook.name} (${project})`);
				next.playbook = playbook.ref;
			}
			this.playbooks.setInstructions(playbook.ref, change.instructions.station, change.instructions.text);
		}
		next.updatedAt = this.now();
		this.store.put(next);
		f = next;
		this.host.changed(f.id);
		return f;
	}

	// ── Lights out (SF56) ──

	/** How many of the merges it needs it has, and what's missing here: GitHub's part is the caller's. */
	lightsNeeds(id: string): { merges: number; trusted: boolean } {
		const f = this.get(id);
		return { merges: mergesInARow(this.jobs(id), f.lightsOff?.at), trusted: this.host.project(f.project)?.trusted === true };
	}

	/** Throws what keeps it from being turned on. `required`: the checks GitHub requires on its base branch, read now. */
	lightsOutReady(id: string, required: readonly string[]): void {
		const f = this.mine(id);
		if (f.state === "draft") throw new EngineError("INVALID", "Activate it first.");
		const { merges, trusted } = this.lightsNeeds(id);
		if (!trusted) throw new EngineError("INVALID", "Trust the project first.");
		if (merges < MERGES_FIRST) throw new EngineError("INVALID", `Lights out needs its last ${MERGES_FIRST} merges with none reverted: it has ${merges}.`);
		if (!required.length) throw new EngineError("INVALID", "GitHub requires no check on its base branch: without one, a change that breaks something could merge.");
	}

	/** Turns it on, for new jobs: `lightsOutReady` said it can be. */
	lightsOut(id: string): Factory {
		const { lightsOff: _l, ...f } = this.mine(id);
		// A Mac that sleeps halfway leaves the merge for later.
		const next: Factory = { ...f, preset: "lights_out", ...(f.place === "mac" ? { keepAwake: true } : {}), updatedAt: this.now() };
		this.store.put(next);
		this.host.changed(id);
		return next;
	}

	/** One of its merges was undone: it asks you before each merge again (SF25). */
	undone(job: Job): void {
		const f = this.get(job.factory);
		if (f.preset !== "lights_out") return;
		this.store.put({ ...f, preset: "hands_off", lightsOff: { at: this.now(), job: job.id, title: job.item.title, ...(job.pr ? { pr: job.pr.number } : {}) }, updatedAt: this.now() });
		this.host.changed(f.id);
	}

	/** You saw that it's back to Hands-off. */
	sawLightsOff(id: string): void {
		const f = this.get(id);
		if (!f.lightsOff || f.lightsOff.seen) return;
		this.store.put({ ...f, lightsOff: { ...f.lightsOff, seen: true } });
		this.host.changed(id);
	}

	// ── The line (SF45) ──

	/** Other factories on this side with the same copy of yours: a change to it asks about each. */
	private sharing(f: Factory): Factory[] {
		if (this.playbooks.get(f.playbook).builtIn) return [];
		return this.store.list().filter((o) => o.id !== f.id && o.playbook === f.playbook && this.elsewhere(o) === undefined);
	}

	/** Its line, to edit it. `suggested`: the name a line of yours starts with, since a built-in one stays as it is. */
	line(id: string): LineToEdit {
		const f = this.mine(id);
		const playbook = this.playbooks.get(f.playbook);
		return { playbook, suggested: playbook.builtIn ? `${playbook.name} (${this.host.project(f.project)?.name ?? f.project})` : playbook.name, others: this.sharing(f), ...partsFor(playbook) };
	}

	/**
	 * Your line (SF45): its stations, their order, names, instructions and whether they ask. New jobs get it; one that
	 * started finishes on the line it has. A built-in playbook stays as it is, and so does a copy another factory uses and
	 * isn't in `also`: this factory, and those in `also`, get a line beside it.
	 */
	setLine(id: string, o: { name: string; stations: StationDraft[]; also?: string[] }): Factory {
		const f = this.mine(id);
		const old = this.playbooks.get(f.playbook);
		const stations = lineOf(old, o.stations);
		const others = this.sharing(f);
		for (const a of o.also ?? []) if (!others.some((x) => x.id === a)) throw new EngineError("CONFLICT", "One of those factories doesn't use this line any more: open the editor again.");
		const same = JSON.stringify(stations) === JSON.stringify(lineOf(old, old.stations));
		if (same && (o.name.trim() === old.name || old.builtIn)) return f;
		const goes = [f, ...others.filter((x) => o.also?.includes(x.id))];
		const next = this.playbooks.setLine(old.ref, { name: o.name, stations }, goes.length <= others.length);
		const runs = new Set(next.stations.filter((s) => !KIND_IS_CODE[s.kind]).map((s) => s.id));
		for (const g of goes) {
			this.store.put({ ...g, playbook: next.ref, bind: g.bind.filter((b) => runs.has(b.station)), updatedAt: this.now() });
			this.host.changed(g.id);
		}
		return this.get(id);
	}

	/** Stop the line (SF16): no new job, no write to the remote; steps in flight pause at their next safe boundary. */
	stop(id: string, why = "Stopped by you."): Factory {
		const f = this.mine(id);
		// One that stopped by itself lets its jobs finish: stopping it yourself stops them too.
		if (f.state === "stopped" && !f.failures) return f;
		if (f.state === "draft") throw new EngineError("INVALID", "It's a draft: nothing runs until you activate it.");
		const { failures: _f, ...rest } = f;
		const next: Factory = { ...rest, state: "stopped", stoppedWhy: why, stoppedAt: this.now(), updatedAt: this.now() };
		this.store.put(next);
		this.host.stopped?.(id);
		this.host.changed(id);
		return next;
	}

	/** Resume checks trust again first (SF16). */
	resume(id: string): Factory {
		const f = this.mine(id);
		if (f.state !== "stopped") return f;
		this.projectFor(f.project);
		const { stoppedWhy: _w, stoppedAt: _a, failures: _f, ...rest } = f;
		// What fell due while it was stopped isn't owed.
		const schedule = rest.sources?.schedule;
		const next: Factory = { ...rest, ...(schedule ? { sources: { ...rest.sources, schedule: { ...schedule, next: nextOf(schedule, Date.parse(this.now())) } } } : {}), state: "active", resumedAt: this.now(), updatedAt: this.now() };
		this.store.put(next);
		this.host.changed(id);
		return next;
	}

	/** A job failed for good at `station`, or used up its returns there; the third in a row with one error stops the line (SF16). */
	failedAt(jobId: string, station: { id: string; name: string }, error: string): void {
		const job = this.saveJob({ ...this.job(jobId), failure: { station: station.id, name: station.name, error, at: this.now() } });
		if (job.trial) return;
		const f = this.get(job.factory);
		if (f.state !== "active") return;
		const failures = threeInARow(this.jobs(f.id), station.id, f.resumedAt);
		if (!failures) return;
		// Its jobs under way finish: nothing here stops them.
		this.store.put({ ...f, state: "stopped", failures, stoppedWhy: `Three jobs in a row failed at ${failures.name} with the same error: ${failures.error}`, stoppedAt: this.now(), updatedAt: this.now() });
		this.host.changed(f.id);
	}

	// ── Holds: it goes on by itself (SF16) ──

	/** You say its merge was undone by hand, or that it wasn't (SF52). What the base's log shows isn't yours to take back. */
	setReverted(jobId: string, reverted: boolean): Job {
		const job = this.job(jobId);
		if (job.status !== "shipped" || job.trial) throw new EngineError("INVALID", "Only a job that shipped can be marked as reverted.");
		if (reverted ? job.reverted : !job.reverted) return job;
		if (!reverted && !job.reverted!.byYou) throw new EngineError("INVALID", "Its branch's history says it was reverted.");
		const { reverted: _r, ...rest } = job;
		const saved = this.saveJob(reverted ? { ...rest, reverted: { at: this.now(), byYou: true } } : rest);
		if (reverted) this.undone(saved);
		else {
			// Marked by mistake: its merges count again, and you turn it on again.
			const { lightsOff, ...f } = this.get(job.factory);
			if (lightsOff?.job === jobId) {
				this.store.put(f);
				this.host.changed(f.id);
			}
		}
		return saved;
	}

	/** What GitHub shows of its base branch while it fails; nothing once it passes, which also ends a Start Anyway. */
	setMain(id: string, failing: Omit<MainFailing, "anyway"> | undefined): void {
		const f = this.get(id);
		const { mainFailing: had, ...rest } = f;
		if (!had && !failing) return;
		const next = failing && { ...failing, ...(had?.anyway ? { anyway: true as const } : {}) };
		const { at: _h, ...before } = had ?? ({} as MainFailing);
		const { at: _n, ...now } = next ?? ({} as MainFailing);
		if (had && next && JSON.stringify(before) === JSON.stringify(now)) return;
		this.store.put({ ...rest, ...(next ? { mainFailing: next } : {}) });
		this.host.changed(id);
	}

	/** Start Anyway: jobs start, and can be merged, though the base branch fails: the one that fixes it, for instance. */
	startAnyway(id: string): Factory {
		const f = this.mine(id);
		if (!f.mainFailing || f.mainFailing.anyway) return f;
		const next: Factory = { ...f, mainFailing: { ...f.mainFailing, anyway: true }, updatedAt: this.now() };
		this.store.put(next);
		this.host.changed(id);
		return next;
	}

	/** A request could have cost more than the day has left: nothing more is spent until midnight, or a higher limit. */
	dayRanOut(id: string): void {
		const f = this.get(id);
		this.store.put({ ...f, dayOut: { until: this.midnight(), usd: f.limits.perDayUsd } });
		this.host.changed(id);
	}

	private midnight(): number {
		const d = new Date(this.host.now?.() ?? Date.now());
		d.setHours(24, 0, 0, 0);
		return d.getTime();
	}

	/** Why it's on hold now, or nothing: worked out each time, so it ends when its reason does. */
	hold(id: string): Hold | undefined {
		const f = this.get(id);
		return f.state === "active" ? this.holdOf(f) : undefined;
	}

	private holdOf(f: Factory): Hold | undefined {
		const m = f.mainFailing;
		if (m && !m.anyway) return { what: "main", branch: m.branch, commit: m.commit, checks: m.checks, ...(m.url ? { url: m.url } : {}) };
		if (this.dayIsSpent(f)) return { what: "budget", usd: f.limits.perDayUsd, until: this.midnight() };
		for (const s of this.playbooks.get(f.playbook).stations) {
			const out = KIND_IS_CODE[s.kind] ? undefined : this.host.outOf?.(f.bind.find((b) => b.station === s.id)?.runtime);
			if (out) return { what: "plan", ...out };
		}
		return undefined;
	}

	dayIsSpent(f: Factory): boolean {
		const now = this.host.now?.() ?? Date.now();
		return this.spentToday(f.id) >= f.limits.perDayUsd || Boolean(f.dayOut && now < f.dayOut.until && f.limits.perDayUsd <= f.dayOut.usd);
	}

	/**
	 * What a job's station runs on: its own model or, when that's used up and you've picked another for the station
	 * since, that one. `out`: neither can be used now, so the job waits where it is.
	 */
	modelFor(job: Job): { bind?: Binding; out?: Extract<Hold, { what: "plan" }> } {
		const station = job.config.playbook.stations.find((s) => s.id === job.station);
		if (!station || KIND_IS_CODE[station.kind]) return {};
		const of = (bind: readonly Binding[]) => bind.find((b) => b.station === station.id);
		const mine = of(job.config.factory.bind);
		const out = this.host.outOf?.(mine?.runtime);
		if (!out) return {};
		const now = of(this.get(job.factory).bind);
		if (now?.runtime !== mine?.runtime && !this.host.outOf?.(now?.runtime)) return { bind: now ?? { station: station.id } };
		return { out: { what: "plan", ...out } };
	}

	/** The project's unfinished jobs that change the same files as this one (SF23), in any of its factories. */
	sameFiles(job: Job): SameFiles[] {
		const project = this.store.find(job.factory)?.project;
		return project ? sameFiles(job, this.list(project).flatMap((f) => this.jobs(f.id))) : [];
	}

	/** Tells the app a factory changed when nothing in its record did (its check on the base started or ended). */
	announce(id: string): void {
		this.host.changed(id);
	}

	/** What the check on the base showed (the runner's), keeping the tests you marked as can't run in the sandbox. */
	setBaseCheck(id: string, check: BaseCheck): Factory {
		const f = this.get(id);
		const marked = (f.baseCheck?.notCovered ?? []).filter((n) => n.why === "sandbox");
		const notCovered = [...marked, ...check.notCovered.filter((n) => !marked.some((m) => m.test === n.test))];
		const next: Factory = { ...f, baseCheck: { ...check, notCovered }, updatedAt: this.now() };
		this.store.put(next);
		this.host.changed(id);
		return next;
	}

	/**
	 * A test you mark as not covered here (SF30): `sandbox`, it can't run inside Piopio's sandbox, with why; `base`,
	 * it's broken on the base; null takes the mark away. Every Ship card lists them, with the command to run yourself.
	 */
	markNotCovered(id: string, test: string, why: "sandbox" | "base" | null, note?: string): Factory {
		const f = this.mine(id);
		const name = test.trim();
		if (!name) throw new EngineError("INVALID", "Name the test.");
		if (!f.baseCheck) throw new EngineError("INVALID", "The check on the base hasn't run yet.");
		const rest = f.baseCheck.notCovered.filter((n) => n.test !== name);
		const notCovered = why ? [...rest, { test: name, why, ...(note?.trim() ? { note: note.trim() } : {}) }] : rest;
		const next: Factory = { ...f, baseCheck: { ...f.baseCheck, notCovered }, updatedAt: this.now() };
		this.store.put(next);
		this.host.changed(id);
		return next;
	}

	// ── The queue (SF4 b) ──

	queue(id: string): readonly QueueItem[] {
		this.get(id);
		return this.store.queue(id);
	}

	addItem(id: string, input: NewItem): QueueItem {
		// Nothing waits in a draft, so turning it on never starts more than what you select then (SF19).
		if (this.mine(id).state === "draft") throw new EngineError("INVALID", "It's a draft: activate it first, then add to its queue.");
		const { title, body } = itemText(input);
		const queue = this.store.queue(id);
		if (queue.length >= MAX_ITEMS) throw new EngineError("INVALID", `The queue holds ${MAX_ITEMS} items.`);
		const source = input.source ?? (input.spec ? "spec" : input.conversation ? "conversation" : "queue");
		if (source === "spec" && !input.spec) throw new EngineError("INVALID", "An item from a spec names the file and the phase.");
		const item: QueueItem = {
			id: `i-${randomUUID().slice(0, 8)}`,
			title,
			body,
			source,
			...(input.spec ? { spec: input.spec } : {}),
			...(input.conversation ? { conversation: input.conversation } : {}),
			...(input.issue ? { issue: input.issue } : {}),
			...(input.automation ? { automation: input.automation } : {}),
			addedAt: this.now(),
			...(input.requeueOf ? { requeueOf: input.requeueOf } : {}),
		};
		// Behind what already goes first: others as urgent, and what you queued again.
		const ahead = queue.findIndex((i) => rankOf(i) > rankOf(item) && !i.requeueOf);
		const at = input.at ?? (ahead >= 0 ? ahead : queue.length);
		this.store.setQueue(id, [...queue.slice(0, at), item, ...queue.slice(at)]);
		this.host.changed(id);
		return item;
	}

	/** Puts in each queue what its schedule says is due (SF46), with the line's tick. */
	due(): void {
		const now = Date.parse(this.now());
		for (const f of this.store.list()) {
			const s = f.sources?.schedule;
			if (!s || s.next > now || f.state !== "active" || this.elsewhere(f)) continue;
			const { skipped: _s, ...rest } = s;
			const under = this.store.queue(f.id).some((i) => i.source === "schedule") || this.underWay(f.id).some((j) => j.item.source === "schedule" && !j.trial);
			// The next time first: were Piopio to quit in between, one is missed rather than made twice.
			this.store.put({ ...f, sources: { ...f.sources, schedule: { ...rest, next: nextOf(s, now), ...(under ? { skipped: this.now() } : {}) } } });
			if (under || f.move?.state === "waiting") this.host.changed(f.id);
			else this.addItem(f.id, { title: s.what, source: "schedule" });
		}
	}

	/** The runs of an automation that were looked at (SF48). */
	sawRun(id: string, automation: string, seen: string[]): void {
		const f = this.mine(id);
		this.store.put({ ...f, sources: { ...f.sources, automations: f.sources!.automations!.map((a) => (a.id === automation ? { ...a, seen } : a)) } });
	}

	removeItem(id: string, item: string): void {
		this.mine(id);
		const queue = this.queue(id);
		if (!queue.some((i) => i.id === item)) throw new EngineError("NOT_FOUND", "That item isn't in the queue any more.");
		this.store.setQueue(id, queue.filter((i) => i.id !== item));
		this.host.changed(id);
	}

	/** Moves an item to `index` in the queue (the order jobs will start in). */
	moveItem(id: string, item: string, index: number): void {
		this.mine(id);
		const queue = [...this.queue(id)];
		const at = queue.findIndex((i) => i.id === item);
		if (at < 0) throw new EngineError("NOT_FOUND", "That item isn't in the queue any more.");
		const [moved] = queue.splice(at, 1);
		queue.splice(Math.max(0, Math.min(index, queue.length)), 0, moved!);
		this.store.setQueue(id, queue);
		this.host.changed(id);
	}

	// ── Jobs ──

	/** The line's jobs. A trial isn't one: it takes no item, holds no place and counts nowhere but in what's spent. */
	jobs(id: string): Job[] {
		this.get(id);
		return this.store.jobsOf(id).filter((j) => !j.trial);
	}

	/** Its trials (SF21), oldest first: the last one is what Setup shows. */
	trials(id: string): Job[] {
		this.get(id);
		return this.store.jobsOf(id).filter((j) => j.trial);
	}

	job(id: string): Job {
		const j = this.store.job(id);
		if (!j) throw new EngineError("NOT_FOUND", `No job ${id}.`);
		return j;
	}

	/** What a factory's steps spent since local midnight (the day's budget, SF17), its trials' too. */
	spentToday(id: string): number {
		const start = new Date(this.host.now?.() ?? Date.now());
		start.setHours(0, 0, 0, 0);
		const back = this.store.lookBack(id)?.last;
		const steps = this.store.jobsOf(id).flatMap((j) => j.steps).filter((s) => Date.parse(s.startedAt) >= start.getTime()).reduce((n, s) => n + (s.usd ?? 0), 0);
		return steps + (back && Date.parse(back.at) >= start.getTime() ? back.usd : 0);
	}

	/** Jobs waiting for your decision: a brief, a Ship card, a question (SF27's count, and the sidebar's). */
	waiting(id: string): Job[] {
		return this.jobs(id).filter((j) => j.status === "waiting_you");
	}

	/** Why the line can't start another job now, or nothing (SF16, SF17, SF27, SF30). */
	whyNotStart(id: string): string | undefined {
		return this.held(id) ?? this.leaving(id) ?? this.full(id);
	}

	/** Why the line is held, or nothing. The decisions waiting for you hold back only what hasn't begun (SF27). */
	private held(id: string, begun = false): string | undefined {
		const f = this.get(id);
		const elsewhere = this.elsewhere(f);
		if (elsewhere) return elsewhere;
		// Stopped by itself, what had begun finishes (SF16).
		if (f.state === "stopped" && !(begun && f.failures)) return f.stoppedWhy ?? "The line is stopped.";
		if (f.state === "draft") return "It's a draft: nothing runs until you activate it.";
		// The check on the base first: a base whose check gives no useful result doesn't start a factory (SF30).
		if (!f.baseCheck) return "Checking the base first.";
		if (f.baseCheck.result === "unavailable") return `The project's check gives no useful result on the base${f.baseCheck.why ? `: ${f.baseCheck.why}` : ""}. Fix it, then Run Again in Setup.`;
		// With its base failing or a plan out, what had begun goes on as far as it can; with the day spent, nothing does.
		const hold = this.holdOf(f);
		if (hold && (!begun || hold.what === "budget")) return holdWords(hold);
		const jobs = this.jobs(id);
		const waiting = jobs.filter((j) => j.status === "waiting_you").length;
		if (!begun && waiting >= f.limits.waitingForYou) return `Waiting for you: ${waiting} decision${waiting === 1 ? "" : "s"} before the next job.`;
		return undefined;
	}

	/** Why it takes nothing new, or nothing: it moves once its jobs end (SF42). */
	private leaving(id: string): string | undefined {
		const { move } = this.get(id);
		if (move?.state !== "waiting") return undefined;
		const n = this.underWay(id).length;
		return `Moving to your ${move.to === "mac" ? "Mac" : "server"} when ${n === 1 ? "1 job finishes" : `${n} jobs finish`}.`;
	}

	/** Why there's no place for another job now, or nothing (SF17). */
	private full(id: string): string | undefined {
		const f = this.get(id);
		const working = this.jobs(id).filter((j) => HOLDS_A_PLACE.has(j.status)).length;
		if (working >= f.limits.atOnce) return f.limits.atOnce === 1 ? "One job at a time: one is working." : `${working} jobs at once: both are working.`;
		return undefined;
	}

	/**
	 * What the line starts next, or nothing: a job past its brief that's queued again goes first (SF27, finishing
	 * what's begun), then an initiative's part that waits for nothing more (SF50), then the first item of the queue.
	 * Decisions waiting for you hold back only what hasn't begun.
	 */
	next(id: string): { job: Job } | { item: QueueItem } | { part: InitiativePart; of: Job } | undefined {
		if (this.held(id, true) || this.full(id)) return undefined;
		const queued = this.jobs(id).filter((j) => j.status === "queued" && !this.modelFor(j).out);
		const begun = queued.find((j) => j.brief?.approvedAt) ?? queued.find((j) => j.steps.length);
		if (begun) return { job: begun };
		if (this.held(id)) return undefined;
		if (queued[0]) return { job: queued[0] };
		// Before the queue, and though it's about to move: its initiative is under way, and ends only with them.
		const again = this.store.queue(id).find((i) => i.part);
		if (again) return { item: again };
		for (const of of this.jobs(id)) {
			const part = goesOn(of) && of.initiative!.parts.find((p) => this.partState(of, p) === "ready");
			if (part) return { part, of };
		}
		if (this.leaving(id)) return undefined;
		const item = this.store.queue(id)[0];
		return item ? { item } : undefined;
	}

	/**
	 * Makes a job from the first item of the queue, with the factory's configuration and playbook as they are now
	 * (SF1), and takes the item out of the queue. Its status is `queued` until the runner starts its first station.
	 */
	take(id: string, itemId: string): Job {
		const f = this.mine(id);
		const queue = this.store.queue(id);
		const item = queue.find((i) => i.id === itemId);
		if (!item) throw new EngineError("NOT_FOUND", "That item isn't in the queue any more.");
		const job = this.newJob(f, item);
		this.store.putJob(job);
		this.store.setQueue(id, queue.filter((i) => i.id !== itemId));
		if (item.part) return this.startPart(job, item.part);
		this.host.changed(id);
		return job;
	}

	// ── An initiative's parts (SF50) ──

	private readonly parts: PartsOf = { job: (id) => this.store.job(id), requeued: (id) => this.store.queue(this.store.job(id)!.factory).some((i) => i.requeueOf === id) };

	partState(of: Job, part: InitiativePart): PartState {
		return partState(of.initiative!.parts, part, this.parts);
	}

	/** Makes the job of a part that waits for nothing more, with the factory's configuration as it is now. */
	takePart(parent: string, n: number): Job {
		const of = this.job(parent);
		const part = of.initiative!.parts.find((p) => p.n === n)!;
		return this.startPart(this.newJob(this.mine(of.factory), { id: `i-${randomUUID().slice(0, 8)}`, title: part.title, body: "", source: "initiative", part: { of: of.id, n }, addedAt: this.now() }), { of: of.id, n });
	}

	/** The part's job from now on, told where the others are now. */
	private startPart(job: Job, { of: id, n }: { of: string; n: number }): Job {
		const of = this.job(id);
		const part = of.initiative!.parts.find((p) => p.n === n)!;
		job = { ...job, item: { ...job.item, title: part.title, body: partText(of, part, this.readFile(of, "job.md") ?? "", this.parts) } };
		this.store.putJob(job);
		this.savePart(of.id, { ...part, job: job.id });
		return job;
	}

	/** Writes one of its parts, or adds one. */
	savePart(id: string, part: InitiativePart): Job {
		const of = this.job(id);
		const had = of.initiative!.parts;
		return this.saveJob({ ...of, initiative: { parts: had.some((p) => p.n === part.n) ? had.map((p) => (p.n === part.n ? part : p)) : [...had, part] } });
	}

	/** Its parts' jobs that haven't ended. */
	partsUnderWay(id: string): Job[] {
		return (this.job(id).initiative?.parts ?? []).flatMap((p) => (p.job ? (this.store.job(p.job) ?? []) : [])).filter((j) => !FINISHED.has(j.status));
	}

	/** Takes out of the queue the parts of an initiative that ended. */
	dropQueuedParts(id: string): void {
		const { factory } = this.job(id);
		const queue = this.store.queue(factory);
		if (queue.some((i) => i.part?.of === id)) this.store.setQueue(factory, queue.filter((i) => i.part?.of !== id));
	}

	/** What an initiative has spent: planning it, checking it, and every job made for it, the ones done again too. */
	spentOn(id: string): { usd: number; youMs: number } {
		const of = this.job(id);
		const all = [of, ...this.store.jobsOf(of.factory).filter((j) => j.item.part?.of === id)];
		return { usd: all.reduce((n, j) => n + j.usd, 0), youMs: all.reduce((n, j) => n + j.youMs, 0) };
	}

	/** The factory's configuration and playbook as they are now: what a job keeps of them (SF1). */
	snapshot(id: string): Job["config"] {
		const f = this.get(id);
		const { baseCheck: _b, move: _m, boundThere: _t, mainFailing: _f, dayOut: _d, ...factory } = f;
		return { factory: structuredClone(factory), playbook: structuredClone(this.playbooks.get(f.playbook)) };
	}

	/**
	 * A trial of one item (SF21), as a job of its own: nothing leaves the queue or enters the intake. One at a time, since
	 * each may spend a job's allowance; only a draft has trials, and an active line has its jobs.
	 */
	takeTrial(id: string, input: Pick<NewItem, "title" | "body" | "issue">): Job {
		const f = this.mine(id);
		if (f.move) throw new EngineError("BUSY", "It's about to move: try the issue once it's there, or take the move back.");
		if (f.state !== "draft") throw new EngineError("INVALID", `${f.name} is on already: put the item in its queue.`);
		this.projectFor(f.project);
		if (this.trials(id).some((j) => !FINISHED.has(j.status))) throw new EngineError("INVALID", "It has a trial already: finish it, or discard it first.");
		const { title, body } = itemText(input);
		const item: QueueItem = { id: `i-${randomUUID().slice(0, 8)}`, title, body, source: input.issue ? (input.issue.tracker ?? "github") : "queue", ...(input.issue ? { issue: input.issue } : {}), addedAt: this.now() };
		const job: Job = { ...this.newJob(f, item), trial: true };
		this.store.putJob(job);
		this.host.changed(id);
		return job;
	}

	private newJob(f: Factory, item: QueueItem): Job {
		const config = this.snapshot(f.id);
		const at = this.now();
		return {
			id: `j-${randomUUID().slice(0, 8)}`,
			factory: f.id,
			config,
			item: structuredClone(item),
			status: "queued",
			station: config.playbook.stations[0]!.id,
			steps: [],
			evidence: [],
			ops: [],
			testsChanged: [],
			returns: 0,
			usd: 0,
			turns: 0,
			workMs: 0,
			youMs: 0,
			createdAt: at,
			updatedAt: at,
		};
	}

	/** A file in the job's folder (job.md, an evidence output), or nothing. Only names inside the folder. */
	readFile(job: Pick<Job, "id" | "factory">, name: string): string | undefined {
		const dir = this.store.jobDir(job);
		const file = resolve(dir, name);
		if (!file.startsWith(`${dir}/`) || !existsSync(file)) return undefined;
		return readFileSync(file, "utf8");
	}

	/**
	 * Your time with a job in front of you (56 §4 `youMs`): its gate, its brief or its diff on screen while you were
	 * there, as the app measured it. Each report counts at most `MAX_YOU_REPORT_MS`, and a job that ended takes no more.
	 * Saved without telling the app: the figure is read with the job, and a report every half minute shouldn't redraw
	 * every open page.
	 */
	addYouMs(jobId: string, ms: number): Job | undefined {
		const job = this.store.job(jobId);
		if (!job || FINISHED.has(job.status) || !Number.isFinite(ms) || ms <= 0) return job;
		const next = { ...job, youMs: job.youMs + Math.min(ms, MAX_YOU_REPORT_MS) };
		this.store.putJob(next);
		return next;
	}

	/** Writes a job's change (the runner's), stamped. */
	saveJob(job: Job): Job {
		const before = this.store.job(job.id)?.status;
		const next = { ...job, updatedAt: this.now() };
		this.store.putJob(next);
		this.host.changed(job.factory);
		if (FINISHED.has(next.status) && !(before && FINISHED.has(before))) this.host.finished?.(next);
		return next;
	}

	/** Cancel job (SF16): it stops and keeps its evidence; its worktree goes (SF22). */
	cancel(jobId: string, why = "Cancelled by you."): Job {
		const job = this.job(jobId);
		if (FINISHED.has(job.status)) throw new EngineError("INVALID", "That job has already finished.");
		const { gate: _g, ...rest } = job;
		const ended = this.saveJob({ ...rest, status: "cancelled", why, endedAt: this.now() });
		this.host.ended?.(ended);
		return ended;
	}

	/**
	 * Re-queue (SF22): a fresh job from the item, on a new branch, linked to the old one. It goes first in the queue.
	 * `now`: an issue as GitHub has it, which the intake read (`FactoryIntake.requeue`, what the app calls).
	 */
	requeue(jobId: string, now?: Pick<QueueItem, "title" | "body" | "issue">): QueueItem {
		const job = this.job(jobId);
		this.mine(job.factory);
		if (job.trial) throw new EngineError("INVALID", "That's a trial: start another from Setup.");
		if (!FINISHED.has(job.status) && job.status !== "unverified") throw new EngineError("INVALID", "Cancel the job first, or wait until it ends.");
		if (this.store.queue(job.factory).some((i) => i.requeueOf === job.id)) throw new EngineError("INVALID", "It's in the queue already.");
		const { part, ...own } = job.item;
		const of = part && this.store.job(part.of);
		// Of an initiative that ended, it's a job like any other.
		const stays = of && !FINISHED.has(of.status) ? { part } : {};
		if (stays.part && of!.initiative!.parts.find((p) => p.n === stays.part!.n)?.job !== job.id) throw new EngineError("INVALID", "Its initiative has another job for this already.");
		const item: QueueItem = { ...own, ...stays, ...now, id: `i-${randomUUID().slice(0, 8)}`, addedAt: this.now(), requeueOf: job.id };
		this.store.setQueue(job.factory, [item, ...this.store.queue(job.factory)]);
		this.host.changed(job.factory);
		return item;
	}
}

/**
 * The editor's stations as a line, or why they can't be one. A station keeps its id, so its model stays with it; a new
 * one gets an id of its own. What a kind may do isn't the editor's to say: Specify and Ship ask always (SF15), and a
 * Reproduce goes only in a line whose brief is written for one.
 */
export function lineOf(old: Playbook, drafts: readonly StationDraft[]): Station[] {
	if (drafts.length > 20) throw new EngineError("INVALID", "A line has 20 steps at most.");
	const ids = new Set(old.stations.map((s) => s.id));
	const kept = new Set<string>();
	const stations = drafts.map((d): Station => {
		const was = old.stations.find((s) => s.id === d.id && s.kind === d.kind && Boolean(s.reproduces) === Boolean(d.reproduces) && !kept.has(s.id));
		const name = d.name.replace(/\s+/g, " ").trim();
		if (name.length > 40) throw new EngineError("INVALID", "A step's name has 40 characters at most.");
		if (d.instructions.length > MAX_TEXT) throw new EngineError("INVALID", `${name}'s instructions are too long: ${MAX_TEXT} characters at most.`);
		if (d.reproduces && !partsFor(old).paired) throw new EngineError("INVALID", "Reproduce works only in a line that began as Bug fixer: its brief says what the test must show.");
		let id = was?.id;
		for (let n = 1; !id; n++) {
			const free = `${d.reproduces ? "reproduce" : d.kind}${n === 1 ? "" : `-${n}`}`;
			if (!ids.has(free)) id = free;
		}
		ids.add(id);
		kept.add(id);
		const gate = d.kind === "specify" || d.kind === "ship" || Boolean(d.gate);
		return { id, name, kind: d.kind, does: (d.does ?? was?.does ?? "").trim().slice(0, 80), instructions: KIND_IS_CODE[d.kind] ? "" : d.instructions, ...(gate ? { gate } : {}), ...(d.reproduces ? { reproduces: true } : {}), ...(was?.gathers ? { gathers: was.gathers } : {}), ...(was?.only ? { only: was.only } : {}) };
	});
	return stations;
}

/** What's wrong with a line being edited, each under its step by its place in the list. */
export function lineCheck(drafts: readonly StationDraft[]): { at?: number; text: string }[] {
	const stations = drafts.map((d, i): Station => ({ does: "", ...d, id: `${i}`, ...(d.kind === "specify" || d.kind === "ship" ? { gate: true } : {}) }));
	return lineIssues(stations).map((i) => ({ ...(i.station !== undefined ? { at: Number(i.station) } : {}), text: i.text }));
}

/** An initiative whose parts may start: approved, and not ended, being checked or asking about the whole. */
const goesOn = (j: Job) => Boolean(j.initiative) && (j.status === "waiting_jobs" || j.gate?.kind === "part");

/** An item's title on one line and its text, or why it can't be one. */
function itemText(input: Pick<NewItem, "title" | "body">): { title: string; body: string } {
	const title = input.title.replace(/\s+/g, " ").trim();
	if (!title) throw new EngineError("INVALID", "An item needs a title: what should be different when it's done.");
	const body = (input.body ?? "").trim();
	if (title.length > 300 || body.length > MAX_TEXT) throw new EngineError("INVALID", "That's too long for one item: split it, or put the details in a file the item names.");
	return { title, body };
}

/** A hold in a line, for lists. */
export function holdWords(h: Hold): string {
	if (h.what === "main") return `On hold: ${h.branch} is failing on GitHub.`;
	if (h.what === "budget") return `On hold: today's $${h.usd.toFixed(2)} is spent. It goes on at midnight.`;
	const words = outWords(h);
	return `On hold: ${h.credits ? words : `y${words.slice(1)}`}.`;
}

/** A plan or an account that ran out, in words. */
export const outWords = (o: { who: string; credits?: true }): string => (o.credits ? `${o.who} is out of credits` : `Your ${o.who} plan reached its limit`);

/** Whether two configurations make the same job (SF21): the line, its instructions, its models and its limits. */
export function sameConfig(a: Job["config"], b: Job["config"]): boolean {
	const of = ({ factory: f, playbook: p }: Job["config"]) => JSON.stringify([p.stations, [...f.bind].sort((x, y) => x.station.localeCompare(y.station)), Object.entries(f.limits).sort()]);
	return of(a) === of(b);
}

/** Limits with a change, each within its range (two jobs at once at most). */
export function withLimits(limits: Limits, change: Partial<Limits>): Limits {
	const out = { ...limits };
	for (const [k, v] of Object.entries(change) as [keyof Limits, number | undefined][]) {
		if (v === undefined) continue;
		const range = LIMIT_RANGE[k];
		if (!range) throw new EngineError("INVALID", `No limit ${k}.`);
		if (!Number.isFinite(v) || v < range.min || v > range.max) {
			throw new EngineError("INVALID", k === "atOnce" ? "A factory works on one or two jobs at once." : `${k} is between ${range.min} and ${range.max}.`);
		}
		out[k] = ["perJobUsd", "perDayUsd"].includes(k) ? Math.round(v * 100) / 100 : Math.round(v);
	}
	if (out.perJobUsd > out.perDayUsd) throw new EngineError("INVALID", "A job can't spend more than the line spends in a day.");
	return out;
}

/** A board as Setup sends it, with only what it knows; one that moves nothing isn't kept. */
function boardOf(b: Board): Board | undefined {
	const named = (x: { id: string; name: string } | undefined, what: string) => {
		if (!x) return undefined;
		if (typeof x.id !== "string" || typeof x.name !== "string" || !x.id.trim() || !x.name.trim() || x.id.length > 200 || x.name.length > 200) throw new EngineError("INVALID", `Pick ${what} from GitHub.`);
		return { id: x.id, name: x.name };
	};
	const project = named(b.project, "a board")!;
	const field = named(b.field, "a field")!;
	if (!project || !field) throw new EngineError("INVALID", "Pick a board and its field from GitHub.");
	const move = Object.fromEntries((["started", "review", "done"] as const).flatMap((m) => {
		const to = named(b.move?.[m], "an option");
		return to ? [[m, to]] : [];
	}));
	if (!Object.keys(move).length) throw new EngineError("INVALID", "Pick where it moves the issue to, or turn the board off.");
	return { project, field, move };
}
