/**
 * Where factories are kept (docs/spec/56 §4), all in Piopio's data folder, never in a repository (SF1):
 *
 *   factories.json                         { factories: Factory[] }
 *   factories/<factory>/queue.json         QueueItem[], in the order they'll start
 *   factories/<factory>/intake.json        Intake: each GitHub issue it saw, and what it did with it (intake-linear.json, intake-jira.json: Linear's and Jira's)
 *   factories/<factory>/scenarios.json     Scenarios: your checks the code's agents never see (SF11)
 *   factories/<factory>/lookback.json      Look back: what it has read, and what it proposes (SF55)
 *   factories/rules/<project>.json         your rules for Review (SF54); on a server, factories/<factory>/rules.json
 *   factories/<factory>/jobs/<job>/        job.json, job.md (the brief), the item's snapshot, evidence outputs, patches
 *
 * Every write is atomic and every read goes through readJsonFile (atomic.ts), so a crash mid-write leaves the last
 * good copy. Jobs are read once at start and kept in memory; each change writes its job.json.
 */
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import type { LookBackState } from "./lookback.js";
import type { Rules } from "./rules.js";
import type { Scenarios } from "./scenarios.js";
import type { Factory, Intake, Job, QueueItem, Tracker } from "./model.js";

const intakeFile = (where: "github" | Tracker) => (where === "github" ? "intake.json" : `intake-${where}.json`);

export class FactoryStore {
	private factories: Factory[];
	private readonly queues = new Map<string, QueueItem[]>();
	private readonly jobs = new Map<string, Job>();

	constructor(private readonly home: string) {
		this.factories = readJsonFile<{ factories: Factory[] }>(this.file, () => ({ factories: [] })).factories ?? [];
		for (const f of this.factories) {
			const dir = this.jobsDir(f.id);
			if (!existsSync(dir)) continue;
			for (const id of readdirSync(dir)) {
				const file = join(dir, id, "job.json");
				if (!existsSync(file)) continue;
				const job = readJsonFile<Job | undefined>(file, () => undefined);
				if (job) this.jobs.set(job.id, job);
			}
		}
	}

	private get file(): string {
		return join(this.home, "factories.json");
	}

	/** A factory's own folder. */
	dir(factory: string): string {
		return join(this.home, "factories", factory);
	}

	private jobsDir(factory: string): string {
		return join(this.dir(factory), "jobs");
	}

	/** A job's folder: its brief, the item's snapshot, the evidence's outputs. */
	jobDir(job: Pick<Job, "id" | "factory">): string {
		return join(this.jobsDir(job.factory), job.id);
	}

	// ── Factories ──

	list(): readonly Factory[] {
		return this.factories;
	}

	find(id: string): Factory | undefined {
		return this.factories.find((f) => f.id === id);
	}

	put(factory: Factory): void {
		const i = this.factories.findIndex((f) => f.id === factory.id);
		this.factories = i < 0 ? [...this.factories, factory] : this.factories.map((f, j) => (j === i ? factory : f));
		mkdirSync(this.home, { recursive: true });
		writeFileAtomic(this.file, `${JSON.stringify({ factories: this.factories }, null, "\t")}\n`);
	}

	/** Forgets a factory and its folder: a draft's, whose only jobs are its trials, ended by now. */
	remove(id: string): void {
		for (const job of this.jobsOf(id)) this.jobs.delete(job.id);
		this.factories = this.factories.filter((f) => f.id !== id);
		this.queues.delete(id);
		writeFileAtomic(this.file, `${JSON.stringify({ factories: this.factories }, null, "\t")}\n`);
		rmSync(this.dir(id), { recursive: true, force: true });
	}

	// ── The queue ──

	queue(factory: string): readonly QueueItem[] {
		let q = this.queues.get(factory);
		if (!q) {
			q = readJsonFile<QueueItem[]>(join(this.dir(factory), "queue.json"), () => []);
			this.queues.set(factory, q);
		}
		return q;
	}

	setQueue(factory: string, items: QueueItem[]): void {
		this.queues.set(factory, items);
		mkdirSync(this.dir(factory), { recursive: true });
		writeFileAtomic(join(this.dir(factory), "queue.json"), `${JSON.stringify(items, null, "\t")}\n`);
	}

	// ── The intake (SF4 a, SF6) ──

	/** Each place issues come from has its own: intake.json is GitHub's, intake-linear.json Linear's, intake-jira.json Jira's. */
	intake(factory: string, where: "github" | Tracker = "github"): Intake | undefined {
		return readJsonFile<Intake | undefined>(join(this.dir(factory), intakeFile(where)), () => undefined);
	}

	setIntake(factory: string, intake: Intake): void {
		mkdirSync(this.dir(factory), { recursive: true });
		writeFileAtomic(join(this.dir(factory), intakeFile(intake.tracker ?? "github")), `${JSON.stringify(intake, null, "\t")}\n`);
	}

	// ── Scenarios (SF11) ──

	scenarios(factory: string): Scenarios {
		return readJsonFile<Scenarios>(join(this.dir(factory), "scenarios.json"), () => ({ next: 1, list: [] }));
	}

	setScenarios(factory: string, scenarios: Scenarios): void {
		mkdirSync(this.dir(factory), { recursive: true });
		writeFileAtomic(join(this.dir(factory), "scenarios.json"), `${JSON.stringify(scenarios, null, "\t")}\n`);
	}

	// ── Your rules for Review (SF54) ──

	/** On the Mac they're a project's, whatever its factories; on a server, a copy beside the factory they came with. */
	private rulesFile(f: Factory): string {
		return f.place === "server" ? join(this.dir(f.id), "rules.json") : join(this.home, "factories", "rules", `${f.project.replace(/[^\w.-]/g, "_")}.json`);
	}

	rules(factory: Factory): Rules {
		return readJsonFile<Rules>(this.rulesFile(factory), () => ({ next: 1, list: [] }));
	}

	setRules(factory: Factory, rules: Rules): void {
		const file = this.rulesFile(factory);
		mkdirSync(dirname(file), { recursive: true });
		writeFileAtomic(file, `${JSON.stringify(rules, null, "\t")}\n`);
	}

	// ── Look back (SF55) ──

	lookBack(factory: string): LookBackState | undefined {
		return readJsonFile<LookBackState | undefined>(join(this.dir(factory), "lookback.json"), () => undefined);
	}

	setLookBack(factory: string, state: LookBackState): void {
		mkdirSync(this.dir(factory), { recursive: true });
		writeFileAtomic(join(this.dir(factory), "lookback.json"), `${JSON.stringify(state, null, "\t")}\n`);
	}

	// ── Jobs ──

	jobsOf(factory: string): Job[] {
		return [...this.jobs.values()].filter((j) => j.factory === factory).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}

	job(id: string): Job | undefined {
		return this.jobs.get(id);
	}

	putJob(job: Job): void {
		this.jobs.set(job.id, job);
		const dir = this.jobDir(job);
		mkdirSync(dir, { recursive: true });
		writeFileAtomic(join(dir, "job.json"), `${JSON.stringify(job, null, "\t")}\n`);
	}
}
