/**
 * A server's half of a factory's move (docs/spec/56 SF42): what its Mac asks of it. Every call names the factory's turn,
 * a number that grows with each move, so one asked twice does the same once and an old one is refused.
 *
 * Coming here: `adopt` keeps the factory held, clones its project and runs its check, and says how that goes; it starts
 * only with `start`, which the Mac sends once it wrote that it's no longer its own. Going back: `release` stops it here,
 * then gives it whole; it stays, held, until `retire`. So whatever answer is lost, at most one side ever runs it.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { EngineError } from "../models.js";
import type { FactoryIntake } from "./intake.js";
import { FINISHED, type Factory, type Intake, type Job, type QueueItem } from "./model.js";
import type { Playbook } from "./model.js";
import type { LookBackState } from "./lookback.js";
import { rulesFrom, type Rules } from "./rules.js";
import { scenariosFrom, type Scenarios } from "./scenarios.js";
import { TRACKERS } from "./trackers.js";
import type { FactoryRunner } from "./runner.js";
import type { Factories } from "./service.js";

/** A factory between two engines: protocol's FactoryPack, as records. */
export type Pack = { factory: Factory; queue: QueueItem[]; intake?: Intake; /** Linear's and Jira's. */ trackerIntakes?: Intake[]; jobs: Job[]; playbook?: Playbook; scenarios?: Scenarios; rules?: Rules; lookBack?: LookBackState; conversations?: string[] };
/** What the project needs there that isn't in its repository. */
export type ProjectSetup = { check?: string; setup?: string; archive?: string; network?: "filtered" | "off"; hosts?: string[] };

export type ArrivalsHost = {
	/** The project's id here, cloned if it isn't, trusted if you said so, with the Mac's settings where it has none. */
	project(repo: string, trust: boolean, setup: ProjectSetup): Promise<string>;
	/** Its jobs' conversations here, and deleting one. */
	conversations(factory: string): string[];
	forget(conversation: string): Promise<void>;
	log(line: string): void;
};

/** The most a job's files may weigh, as they are: a call takes 64 MB. */
const MAX_FILES = 40 * 1024 * 1024;

/** What goes with a factory: its records, and its jobs' that ended. Their files stay where they were made. */
export function packed(factories: Factories, id: string): Pack {
	const { baseCheck: _b, move: _m, boundThere: _t, mainFailing: _f, dayOut: _d, ...factory } = factories.get(id);
	const playbook = factories.playbooks.get(factory.playbook);
	const intake = factories.store.intake(id);
	const trackerIntakes = TRACKERS.flatMap((t) => factories.store.intake(id, t) ?? []);
	return {
		factory,
		queue: [...factories.store.queue(id)],
		...(intake ? { intake } : {}),
		...(trackerIntakes.length ? { trackerIntakes } : {}),
		jobs: factories.store.jobsOf(id).filter((j) => FINISHED.has(j.status)).map(({ worktree: _w, ...j }) => j),
		...(playbook.builtIn ? {} : { playbook }),
		scenarios: factories.store.scenarios(id),
		rules: factories.rulesKept(id),
		...(factories.store.lookBack(id) ? { lookBack: factories.store.lookBack(id)! } : {}),
	};
}

/** Writes a pack's records here, the factory last: a quit before that leaves nothing half taken. Jobs already here stay as they are. */
export function unpacked(factories: Factories, pack: Pack, as: Pick<Factory, "project" | "place" | "turn"> & Partial<Factory>): Factory {
	const { id } = pack.factory;
	if (!/^f-[0-9a-f]{8}$/.test(id ?? "") || !Array.isArray(pack.queue) || !Array.isArray(pack.jobs)) throw new EngineError("INVALID", "That isn't a factory.");
	// A server from before scenarios says nothing of them: what's here stays.
	const scenarios = pack.scenarios ? scenariosFrom(pack.scenarios) : undefined;
	const playbook = pack.playbook ? factories.playbooks.bring(pack.playbook, (ref) => factories.list().some((f) => f.id !== id && f.playbook === ref)) : pack.factory.playbook;
	factories.playbooks.get(playbook);
	for (const job of pack.jobs) {
		if (!/^j-[0-9a-f]{8}$/.test(job.id) || job.factory !== id || !FINISHED.has(job.status)) throw new EngineError("INVALID", "That isn't one of its jobs.");
		if (!factories.store.job(job.id)) factories.store.putJob(job);
	}
	factories.store.setQueue(id, pack.queue);
	if (pack.intake) factories.store.setIntake(id, pack.intake);
	for (const i of pack.trackerIntakes ?? []) if (i && TRACKERS.includes(i.tracker!)) factories.store.setIntake(id, i);
	if (scenarios) factories.store.setScenarios(id, scenarios);
	const back = pack.lookBack;
	if (back && typeof back.since === "string" && [back.list, back.seen, back.dismissed].every(Array.isArray)) factories.store.setLookBack(id, back);
	const { baseCheck: _b, move: _m, boundThere: _t, ...factory } = pack.factory;
	const arrived = factories.put({ ...factory, playbook, ...as });
	// The Mac's own are the ones that count: what comes back with a factory is only its copy.
	if (as.place === "server" && pack.rules) factories.store.setRules(arrived, rulesFrom(pack.rules));
	return arrived;
}

/** Every file of a job's folder but its record, which goes with the factory. */
export function jobFiles(dir: string): { name: string; data: string }[] {
	const out: { name: string; data: string }[] = [];
	let bytes = 0;
	const walk = (at: string) => {
		if (!existsSync(at)) return;
		for (const name of readdirSync(at).sort()) {
			const path = join(at, name);
			const stat = lstatSync(path);
			if (stat.isDirectory()) walk(path);
			else if (stat.isFile() && path !== join(dir, "job.json") && (bytes += stat.size) <= MAX_FILES) out.push({ name: relative(dir, path), data: readFileSync(path).toString("base64") });
		}
	};
	walk(dir);
	return out;
}

export class FactoryArrivals {
	/** Arrivals under way, by factory. */
	private readonly arriving = new Map<string, Promise<void>>();

	constructor(
		private readonly factories: Factories,
		private readonly runner: FactoryRunner,
		private readonly intake: FactoryIntake,
		private readonly host: ArrivalsHost,
	) {}

	/** How the arrival of a factory at this turn goes; with its pack, it begins if it hasn't. */
	adopt(id: string, turn: number, o: { pack?: Pack; repo?: string; trust?: boolean; project?: ProjectSetup } = {}): { state: "unknown" | "arriving" | "ready" | "refused"; why?: string } {
		const f = this.factories.store.find(id);
		if (f && (f.turn ?? 0) > turn) throw new EngineError("CONFLICT", `${f.name} has moved again since.`);
		if (f && f.turn === turn && f.place === "server") {
			if (!f.move || f.move.arrived === "ready") return { state: "ready" };
			if (f.move.arrived === "refused") return { state: "refused", ...(f.move.problem ? { why: f.move.problem } : {}) };
			// This server restarted halfway: its record says what's left.
			if (!this.arriving.has(id) && o.pack) this.begin(id, turn, o);
			return this.arriving.has(id) ? { state: "arriving" } : { state: "unknown" };
		}
		if (!o.pack || !o.repo) return { state: "unknown" };
		if (f && this.factories.underWay(id).length) throw new EngineError("BUSY", `${f.name} still has jobs under way on your server.`);
		// Held from its first moment here. Its project isn't known until it's cloned.
		unpacked(this.factories, { ...o.pack, factory: { ...o.pack.factory, id } }, { project: "", place: "server", turn, move: { to: "server", state: "moving", turn, at: new Date().toISOString() } });
		this.begin(id, turn, o);
		return { state: "arriving" };
	}

	private begin(id: string, turn: number, o: { repo?: string; trust?: boolean; project?: ProjectSetup }): void {
		const run = this.arrive(id, turn, o)
			.then(
				(why) => this.end(id, turn, why),
				(error: unknown) => this.end(id, turn, (error as Error).message),
			)
			.finally(() => this.arriving.delete(id));
		this.arriving.set(id, run);
	}

	/** Clones the project and runs its check (SF30). Returns why the line can't run here, or nothing. */
	private async arrive(id: string, turn: number, o: { repo?: string; trust?: boolean; project?: ProjectSetup }): Promise<string | undefined> {
		const project = await this.host.project(o.repo!, o.trust === true, o.project ?? {});
		if (!this.current(id, turn)) return undefined;
		const f = this.factories.put({ ...this.factories.get(id), project });
		// A draft's check runs when it's activated.
		if (f.state === "draft") return undefined;
		await this.runner.checkBase(id);
		const check = this.current(id, turn)?.baseCheck;
		return check?.result === "unavailable" ? `On your server the project's check gives no useful result${check.why ? `: ${check.why}` : ""}.` : undefined;
	}

	/** The factory while this arrival is still the one that counts. */
	private current(id: string, turn: number): Factory | undefined {
		const f = this.factories.store.find(id);
		return f?.turn === turn && f.move?.state === "moving" ? f : undefined;
	}

	private end(id: string, turn: number, why?: string): void {
		const f = this.current(id, turn);
		if (f) this.factories.put({ ...f, move: { ...f.move!, arrived: why ? "refused" : "ready", ...(why ? { problem: why } : {}) } });
	}

	/** Its Mac handed it over (`turn` is its arrival's), or keeps it here after all (a later turn): it runs from now on. */
	start(id: string, turn: number): void {
		const f = this.factories.get(id);
		if ((f.turn ?? 0) > turn) throw new EngineError("CONFLICT", `${f.name} has moved again since.`);
		if (f.move?.to === "server" && f.move.arrived !== "ready") throw new EngineError("BUSY", `${f.name} hasn't finished arriving on your server.`);
		if (f.turn === turn && f.place === "mac") throw new EngineError("CONFLICT", `${f.name} went back to your Mac.`);
		const { move, ...rest } = f;
		if (move || f.place !== "server" || f.turn !== turn) this.factories.put({ ...rest, place: "server", turn });
		if (f.state !== "active") return;
		if (!f.baseCheck) void this.runner.checkBase(id);
		void this.runner.kick(id);
		void this.intake.scan(id).catch(() => undefined);
	}

	/**
	 * Gives it back. While jobs are under way it takes no new one and answers `waiting` (or they're cancelled); then it's
	 * held here and goes whole. Asked again for the same turn, it answers the same.
	 */
	async release(id: string, turn: number, cancel = false): Promise<{ state: "waiting" | "ready"; jobs?: number; pack?: Pack }> {
		let f = this.factories.get(id);
		if ((f.turn ?? 0) > turn) throw new EngineError("CONFLICT", `${f.name} has moved again since.`);
		if (f.place === "server") {
			if (f.move?.state === "moving") throw new EngineError("BUSY", `${f.name} hasn't finished arriving on your server.`);
			if (this.intake.activatingNow(id)) throw new EngineError("BUSY", `${f.name} is being activated. Try again in a moment.`);
			if (cancel) for (const j of this.factories.underWay(id)) await this.runner.cancel(j.id, "Cancelled to move the factory to your Mac.").catch((error: unknown) => this.host.log(`Factory job ${j.id}: ${(error as Error).message}`));
			f = this.factories.get(id);
			const jobs = this.factories.underWay(id).length;
			if (jobs) {
				if (f.move?.state !== "waiting" || f.move.turn !== turn) this.factories.put({ ...f, move: { to: "mac", state: "waiting", turn, at: new Date().toISOString() } });
				return { state: "waiting", jobs };
			}
			// Held before anything else runs, so nothing that comes in now is left behind.
			const { move: _m, ...rest } = f;
			this.factories.put({ ...rest, place: "mac", turn });
			await this.intake.settled(id);
			await this.runner.settled(id);
		}
		return { state: "ready", pack: { ...packed(this.factories, id), conversations: this.host.conversations(id) } };
	}

	/** Its Mac has it at `turn`: this copy goes, with its jobs, whatever they were doing (a server restored from an old backup). */
	async retire(id: string, turn: number): Promise<void> {
		const f = this.factories.store.find(id);
		if (!f) return;
		if ((f.turn ?? 0) > turn || (f.turn === turn && f.place === "server" && !f.move)) throw new EngineError("CONFLICT", `${f.name} runs on your server.`);
		this.factories.put({ ...f, place: "mac", turn });
		for (const j of this.factories.underWay(id)) await this.runner.cancel(j.id, "The factory is on your Mac.").catch((error: unknown) => this.host.log(`Factory job ${j.id}: ${(error as Error).message}`));
		await this.runner.settled(id);
		for (const c of this.host.conversations(id)) await this.host.forget(c).catch((error: unknown) => this.host.log(`Factory conversation ${c}: ${(error as Error).message}`));
		this.factories.store.remove(id);
		this.factories.announce(id);
	}
}
