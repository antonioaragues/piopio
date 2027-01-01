/**
 * Factories on your server, from this Mac (docs/spec/56 SF42): moving one there, bringing it back, and showing it with
 * the ones here while it's there. The server's half is arrivals.ts.
 *
 * One side at a time. Each move has a number, the factory's next turn:
 * - Going up: it's held here, the server takes it and checks its project there, this Mac writes that it's the server's,
 *   and only then does it tell the server to start. Until that's written the move can be taken back, since the server
 *   starts nothing by itself.
 * - Coming back: the server stops it and gives it; it runs here once it's written here.
 * - An answer that's lost leaves it `unanswered`, running on neither side, until the server is asked again with the same
 *   number: when it's back, at the next start of Piopio, or when you ask.
 *
 * While it's there, `factories.*` calls about it go to the server, and what it last said is kept
 * (`factories/<id>/there.json`), to show when it doesn't answer. It never starts here by itself.
 */
import { nextOf, scheduleWords } from "./schedule.js";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { join } from "node:path";
import type { Factory as FactoryView, FactoryFigures, FactoryJob, FactoryMoveReview, FactoryLookBack, FactoryPack, FactoryRules } from "@piopio/protocol";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import { EngineError } from "../models.js";
import { packed, unpacked, type Pack, type ProjectSetup } from "./arrivals.js";
import type { FactoryIntake } from "./intake.js";
import { FINISHED, KIND_IS_CODE, type Binding, type Factory, type Move, type Place, type QueueItem, type Tracker } from "./model.js";
import type { FactoryRunner } from "./runner.js";
import { TRACKER_NAME, TRACKERS } from "./trackers.js";
import type { Give } from "./lookback.js";
import type { Scenario } from "./scenarios.js";
import type { Factories } from "./service.js";

type Room = { why?: string; gitHub: boolean; trusted: boolean; models: string[]; scenarios?: boolean; rules?: boolean; trackers?: Tracker[] };
type Known = { factory: FactoryView; queue: QueueItem[]; jobs: FactoryJob[]; scenarios?: Scenario[]; figures?: FactoryFigures; /** Its copy of your rules, or nothing from a server that can't have one. */ rules?: FactoryRules; lookBack?: FactoryLookBack; at: string };

export type MovesHost = {
	/** The server this Mac is paired with; `worker`: a Cloudflare cloud, which runs no factories. */
	cloud(): "server" | "worker" | undefined;
	call<T>(method: string, params: unknown): Promise<T>;
	/** Whether factories can run there, as it said; nothing from a server that needs an update for them. */
	ready(): Promise<{ ready: boolean; why?: string } | undefined>;
	project(id: string): { id: string; name: string; path: string; branch: string } | undefined;
	repoOf(path: string): Promise<string>;
	setupOf(path: string): Promise<ProjectSetup>;
	/** What a model becomes there: itself, or the server's when it has none of that name. */
	there(model: string, offered: string[]): { model: string; changed: boolean };
	/** This Mac's own view of a factory. */
	view(factory: Factory): FactoryView;
	/** Keeps what you saved of a suggestion made there: a rule or a lesson (SF55). */
	take(factory: string, give: Give): { file?: string };
	/** Your rules for Review as the app reads them, with what they caught in `there` too (SF54). */
	rules(factory: Factory, there: FactoryJob[]): Promise<FactoryRules>;
	/** The app reads it again. */
	changed(factory: string): void;
	/** Follow what the server says, from now on: a factory is there. */
	watch(): void;
	/** A conversation of an ended job, to read here in `project`. */
	keepConversation(pack: unknown, project: string): void;
	dropConversations(factory: string): void;
	log(line: string): void;
	/** Between questions about how an arrival goes. */
	pollMs?: number;
};

const lost = (error: unknown) => error instanceof EngineError && error.code === "ENGINE_UNAVAILABLE";
const NEEDS_UPDATE = "Your server needs an update to run factories. Choose Update in Settings › Cloud.";

/** Calls this Mac answers itself, whatever side the factory is on. */
const OWN = new Set(["factories.list", "factories.create", "factories.move", "factories.move.review", "factories.move.cancel", "factories.startHere", "factories.seen", "factories.rules.set", "factories.rules.remove"]);
/** Calls that only read, which what it last said can answer. */
const LAST_KNOWN = new Set(["factories.get", "factories.jobs", "factories.job"]);

export class FactoryMoves {
	private readonly known = new Map<string, Known | undefined>();
	/** Since when the server doesn't answer. */
	private down?: string;
	/** Factories the server says it doesn't have. */
	private readonly gone = new Map<string, string>();
	private readonly running = new Map<string, Promise<void>>();
	private readonly reading = new Map<string, Promise<void>>();
	private readonly again = new Set<string>();
	private readonly wakes = new Map<string, () => void>();
	private stopped = false;

	constructor(
		private readonly factories: Factories,
		private readonly runner: FactoryRunner,
		private readonly intake: FactoryIntake,
		private readonly host: MovesHost,
	) {}

	close(): void {
		this.stopped = true;
		for (const wake of this.wakes.values()) wake();
	}

	/** Whether it's the server's to run now. */
	isThere(id: string): boolean {
		return this.factories.store.find(id)?.place === "server";
	}

	/** Whether this Mac has anything to follow on the server. */
	any(): boolean {
		return this.factories.list().some((f) => f.place === "server" || (f.move && f.move.state !== "failed" && f.move.state !== "waiting"));
	}

	names(): string[] {
		return this.factories.list().filter((f) => f.place === "server" || f.move?.state === "moving" || f.move?.state === "unanswered").map((f) => f.name);
	}

	/** Whether a job is of a factory there: one that isn't known yet is, while any is there. */
	hasJob(job: string): boolean {
		// A line that stopped by itself is asked about as a factory, not as a job (SF16).
		if (this.factories.list().some((f) => f.id === job)) return this.isThere(job);
		return !this.factories.store.job(job) && this.factories.list().some((f) => f.place === "server");
	}

	// ── What you ask ──

	/** The server, or why no factory can go to it. */
	private async room(): Promise<string | undefined> {
		const cloud = this.host.cloud();
		if (!cloud) return "No server is connected. Set one up in Settings › Cloud.";
		if (cloud === "worker") return "Factories run on your own server, not on Cloudflare.";
		const ready = await this.host.ready();
		if (!ready) return NEEDS_UPDATE;
		return ready.ready ? undefined : (ready.why ?? "Factories can't run on your server.");
	}

	async review(id: string, to: Place): Promise<FactoryMoveReview> {
		const f = this.factories.get(id);
		const needs: FactoryMoveReview["needs"] = [];
		const review: FactoryMoveReview = { to, goes: this.goes(f), needs, jobs: [], models: [], offered: [] };
		const project = this.host.project(f.project);
		if (!project) needs.push({ what: "project", text: "Its project isn't on this Mac any more. Add its folder again." });
		if (to === "mac") {
			const jobs = (await this.read(id))?.jobs ?? [];
			review.jobs = jobs.filter((j) => !FINISHED.has(j.status)).map((j) => ({ id: j.id, title: j.item.title, status: j.status }));
			if (this.down) needs.push({ what: "server", text: "Your server doesn't answer." });
			return review;
		}
		review.jobs = this.factories.underWay(id).map((j) => ({ id: j.id, title: j.item.title, status: j.status }));
		const why = await this.room();
		if (why) needs.push({ what: why === NEEDS_UPDATE ? "update" : this.host.cloud() === "server" ? "workshop" : "server", text: why });
		if (!project || why) return review;
		let repo: string;
		try {
			repo = await this.host.repoOf(project.path);
		} catch (error) {
			needs.push({ what: "origin", text: (error as Error).message });
			return review;
		}
		const room = await this.host.call<Room>("factories.room", { repo });
		if (!room.gitHub) needs.push({ what: "github", text: "Your server isn't signed in to GitHub, so it can't get this project or open its pull requests." });
		if (!room.trusted) needs.push({ what: "trust", text: `${project.name} isn't trusted on your server: a factory runs its scripts and checks with nobody asked.` });
		if (this.factories.scenarios(id).length && !room.scenarios) needs.push({ what: "update", text: "It has scenarios, and your server needs an update to run them. Choose Update in Settings › Cloud." });
		if (this.factories.rulesKept(id).list.length && !room.rules) needs.push({ what: "update", text: "It has rules for Review, and your server needs an update to follow them. Choose Update in Settings › Cloud." });
		if (f.sources?.automations) needs.push({ what: "automations", text: "It takes what your automations find, and those run on this Mac. Turn that source off in Setup to move it." });
		// Its intake goes with it, so what it saw there isn't taken again as new (56 FA-1).
		for (const what of TRACKERS) {
			if (!f.sources?.[what] || room.trackers?.includes(what)) continue;
			needs.push({ what, text: room.trackers ? `It takes issues from ${TRACKER_NAME[what]}, and your server isn't connected to it. Connect ${TRACKER_NAME[what] === "Jira" ? "Atlassian" : TRACKER_NAME[what]} in Settings › Cloud › Apps for your server.` : `It takes issues from ${TRACKER_NAME[what]}, and your server needs an update to read them. Choose Update in Settings › Cloud.` });
		}
		review.offered = room.models;
		review.models = this.models(f, room.models);
		for (const m of review.models) if (!m.there) needs.push({ what: "model", text: `${m.name} uses ${m.model}, which isn't on your server. Pick another for it there.` });
		return review;
	}

	/** Each station that runs a model of its own, and whether the server has it. One without uses each side's own. */
	private models(f: Factory, offered: string[]): FactoryMoveReview["models"] {
		return this.factories.playbooks
			.get(f.playbook)
			.stations.filter((s) => !KIND_IS_CODE[s.kind])
			.flatMap((s) => {
				const model = f.bind.find((b) => b.station === s.id)?.runtime;
				return model ? [{ station: s.id, name: s.name, model, there: !this.host.there(model, offered).changed }] : [];
			});
	}

	private goes(f: Factory): string[] {
		const queue = this.isThere(f.id) ? (this.lastKnown(f.id)?.queue.length ?? 0) : this.factories.store.queue(f.id).length;
		const scenarios = this.isThere(f.id) ? (this.lastKnown(f.id)?.scenarios?.length ?? 0) : this.factories.scenarios(f.id).length;
		const jobs = this.isThere(f.id) ? (this.lastKnown(f.id)?.jobs.length ?? 0) : this.factories.jobs(f.id).length;
		return [
			queue === 1 ? "The item in its queue" : queue ? `The ${queue} items in its queue` : "Its queue, empty now",
			...(f.sources?.github ? [`The issues labeled ${f.sources.github.label}`] : []),
			...(f.sources?.schedule ? [`Its schedule: ${scheduleWords(f.sources.schedule)}`] : []),
			"Its stations, their instructions and its limits",
			...(scenarios ? [scenarios === 1 ? "Its scenario" : `Its ${scenarios} scenarios`] : []),
			...(jobs ? [`Its history: ${jobs === 1 ? "1 job" : `${jobs} jobs`}`] : []),
		];
	}

	/** Starts a move, or asks again about one nobody answered. How it goes comes with `changed`. */
	async move(id: string, to: Place, o: { jobs?: "wait" | "cancel"; trust?: boolean; bind?: { station: string; runtime: string }[] } = {}): Promise<Factory> {
		let f = this.factories.get(id);
		if (f.move?.state === "moving" || f.move?.state === "unanswered") {
			if (f.move.to !== to) throw new EngineError("BUSY", `${f.name} is moving already.`);
			this.go(id);
			return f;
		}
		if (f.place === to) throw new EngineError("INVALID", `${f.name} is on your ${to === "mac" ? "Mac" : "server"} already.`);
		const review = await this.review(id, to);
		const bound = new Set((o.bind ?? []).map((b) => b.station));
		const still = review.needs.filter((n) => !(n.what === "trust" && o.trust) && n.what !== "model");
		const models = review.models.filter((m) => !m.there && !bound.has(m.station));
		for (const b of o.bind ?? []) {
			if (!review.models.some((m) => m.station === b.station) && !this.factories.playbooks.get(f.playbook).stations.some((s) => s.id === b.station && !KIND_IS_CODE[s.kind])) throw new EngineError("NOT_FOUND", `The line has no station ${b.station} that runs a model.`);
			if (this.host.there(b.runtime, review.offered).changed) throw new EngineError("INVALID", `${b.runtime} isn't on your server either.`);
		}
		if (still.length || models.length) throw new EngineError("INVALID", [...still.map((n) => n.text), ...models.map((m) => `Pick another model for ${m.name}: ${m.model} isn't on your server.`)].join(" "));
		f = this.factories.get(id);
		if (f.move && f.move.state !== "failed" && f.move.state !== "waiting") throw new EngineError("BUSY", `${f.name} is moving already.`);
		if (this.intake.activatingNow(id)) throw new EngineError("BUSY", `${f.name} is being activated. Try again in a moment.`);
		const jobs = to === "server" ? this.factories.underWay(id).length : review.jobs.length;
		if (jobs && !o.jobs) throw new EngineError("BUSY", `${f.name} has ${jobs === 1 ? "a job" : `${jobs} jobs`} under way. Wait for ${jobs === 1 ? "it" : "them"} to finish, or cancel ${jobs === 1 ? "it" : "them"}.`);
		const stopped = to === "server" ? f.state === "stopped" : this.lastKnown(id)?.factory.state === "stopped";
		if (jobs && o.jobs === "wait" && stopped) throw new EngineError("INVALID", `${f.name} is stopped, so its ${jobs === 1 ? "job doesn't" : "jobs don't"} finish. Resume it, or cancel ${jobs === 1 ? "it" : "them"}.`);
		const move: Move = { to, state: jobs && o.jobs === "wait" ? "waiting" : "moving", turn: (f.turn ?? 0) + 1, at: new Date().toISOString(), ...(o.jobs === "cancel" ? { cancel: true } : {}), ...(o.trust ? { trust: true } : {}), ...(o.bind?.length ? { bind: o.bind } : {}) };
		if (to === "server" && jobs && o.jobs === "cancel") {
			// Before it's held: a job that's held can't be ended by its gate.
			this.factories.put({ ...f, move: { ...move, state: "waiting" } });
			for (const j of this.factories.underWay(id)) await this.runner.cancel(j.id, "Cancelled to move the factory to your server.").catch((error: unknown) => this.host.log(`Factory job ${j.id}: ${(error as Error).message}`));
			this.jobEnded(id);
			return this.factories.get(id);
		}
		this.factories.put({ ...f, move });
		this.host.watch();
		if (to === "mac" || move.state === "moving") this.go(id);
		return this.factories.get(id);
	}

	/** A job ended here: a move that waited for the last one goes now. */
	jobEnded(id: string): void {
		const f = this.factories.store.find(id);
		if (f?.place !== "mac" || f.move?.to !== "server" || f.move.state !== "waiting" || this.factories.underWay(id).length) return;
		this.factories.put({ ...f, move: { ...f.move, state: "moving" } });
		this.host.watch();
		this.go(id);
	}

	/** Takes a move back, or puts away one that failed. */
	async cancel(id: string): Promise<Factory> {
		const f = this.factories.get(id);
		const { move, ...rest } = f;
		if (!move) return f;
		if (move.state === "failed") return this.factories.put(rest);
		if (f.place === "mac") {
			// It isn't the server's until this Mac says so, and now it won't: the number is spent.
			const back = this.factories.put({ ...rest, ...(move.state === "waiting" ? {} : { turn: move.turn }) });
			this.wakes.get(id)?.();
			if (move.state !== "waiting") void this.retire(id, move.turn).catch(() => undefined);
			this.resume(id);
			return back;
		}
		if (move.to === "server") throw new EngineError("BUSY", `${f.name} is your server's already: it starts there as soon as the server answers. Bring it back then.`);
		// The server may have stopped it already: it's told to go on, with a later number.
		const kept = this.factories.put({ ...rest, move: { to: "server", state: "moving", turn: move.turn + 1, at: new Date().toISOString() } });
		this.wakes.get(id)?.();
		this.go(id);
		return kept;
	}

	/** Start Again on This Mac: from what this Mac last knew, when its server won't give it back. */
	async startHere(id: string): Promise<Factory> {
		const f = this.factories.get(id);
		if (f.place !== "server") throw new EngineError("INVALID", `${f.name} is on this Mac.`);
		const has = await this.host.call<{ factories: FactoryView[] }>("factories.list", {}).then((r) => r.factories.some((x) => x.id === id), () => false);
		if (has) throw new EngineError("INVALID", `Your server answers and has ${f.name}: bring it back instead.`);
		if (!this.host.project(f.project)) throw new EngineError("INVALID", "Its project isn't on this Mac any more. Add its folder again.");
		const known = this.lastKnown(id);
		const { move, boundThere, baseCheck: _b, ...rest } = f;
		const last = known?.factory;
		const at = new Date().toISOString();
		const label = last ? last.sources?.github?.label : f.sources?.github?.label;
		const schedule = (last ?? f).sources?.schedule;
		// A job of an initiative that was under way there is lost with it (SF50).
		if (known) this.factories.store.setQueue(id, known.queue.filter((i) => !i.part || this.factories.store.job(i.part.of)));
		if (known?.scenarios) {
			const next = Math.max(this.factories.store.scenarios(id).next, ...known.scenarios.map((s) => Number(s.id.slice(1)) + 1));
			this.factories.store.setScenarios(id, { next, list: known.scenarios });
		}
		// What matches now is the backlog (SF19): the server may have done part of it.
		if (label) this.factories.store.setIntake(id, { label, since: at, primed: false, entries: this.factories.store.intake(id)?.entries.filter((e) => e.state === "declined") ?? [] });
		const { stoppedWhy: _w, stoppedAt: _a, failures: _f, ...plain } = rest;
		const here = this.factories.put({
			...plain,
			place: "mac",
			turn: Math.max(f.turn ?? 0, move?.turn ?? 0) + 1,
			...(last ? { name: last.name, limits: last.limits, ...(last.look ? { look: last.look } : {}), state: last.state, ...(last.stoppedWhy ? { stoppedWhy: last.stoppedWhy } : {}), ...(last.stoppedAt ? { stoppedAt: last.stoppedAt } : {}), ...(last.failures ? { failures: last.failures } : {}) } : {}),
			sources: { ...(label ? { github: { label, since: at } } : {}), ...(schedule ? { schedule: { ...schedule, next: nextOf(schedule, Date.parse(at)) } } : {}) },
			updatedAt: at,
		});
		this.forget(id);
		this.host.dropConversations(id);
		this.resume(id);
		return here;
	}

	/** It's this Mac's again: the check on its base, its source, and its line. */
	private resume(id: string): void {
		const f = this.factories.get(id);
		if (f.state === "draft") return;
		if (!f.baseCheck) void this.runner.checkBase(id);
		else void this.runner.kick(id);
		if (f.state === "active") void this.intake.scan(id).then(() => this.runner.kick(id), () => undefined);
	}

	// ── The move itself ──

	/** Takes its move a step further, one at a time per factory; asked meanwhile, it looks again after. */
	private go(id: string): void {
		if (this.stopped) return;
		if (this.running.has(id)) {
			this.again.add(id);
			return;
		}
		const run = this.step(id)
			.catch((error: unknown) => this.host.log(`Factory ${id}: its move: ${(error as Error).message}`))
			.finally(() => {
				this.running.delete(id);
				if (this.again.delete(id)) this.go(id);
			});
		this.running.set(id, run);
	}

	/** Its move, if it's still this one. */
	private same(id: string, turn: number, to: Place): (Factory & { move: Move }) | undefined {
		const f = this.factories.store.find(id);
		return f?.move && f.move.turn === turn && f.move.to === to && f.move.state !== "failed" ? (f as Factory & { move: Move }) : undefined;
	}

	private async step(id: string): Promise<void> {
		const f = this.factories.store.find(id);
		const move = f?.move;
		if (!f || !move || move.state === "failed" || (move.state === "waiting" && move.to === "server")) return;
		if (move.state === "unanswered") {
			const { problem: _p, ...rest } = move;
			this.factories.put({ ...f, move: { ...rest, state: "moving" } });
		}
		try {
			if (move.to === "mac") await this.fetch(id, move.turn);
			else {
				if (f.place === "mac") await this.hand(id, move.turn);
				await this.confirm(id, move.turn);
			}
			this.answers();
		} catch (error) {
			const now = this.same(id, move.turn, move.to);
			const problem = (error as Error).message;
			if (lost(error)) this.silent();
			if (this.stopped) return;
			// Taken back meanwhile, or it's done and only what it left there is missing: `sync` sees to that.
			if (!now) return this.host.log(`Factory ${id}: after its move: ${problem}`);
			// Its jobs go on there.
			if (now.move.state === "waiting" && lost(error)) return;
			// Handed over, it's the server's: it can't be this Mac's again until the server says something.
			const handed = now.place === "server" && move.to === "server";
			if (lost(error) || handed || !this.host.cloud()) {
				this.factories.put({ ...now, move: { ...now.move, state: "unanswered", problem } });
				return;
			}
			this.host.log(`Factory ${id} didn't move: ${problem}`);
			this.fail(now, problem);
		}
	}

	/** It stays where it is, with why; the number is spent, so what the other side has of it is old. */
	private fail(f: Factory & { move: Move }, problem: string): void {
		const { cancel: _c, trust: _t, bind: _b, ...move } = f.move;
		this.factories.put({ ...f, turn: f.place === "mac" ? move.turn : move.turn + 1, move: { ...move, state: "failed", problem } });
		if (f.place === "mac") {
			void this.retire(f.id, move.turn).catch(() => undefined);
			this.resume(f.id);
		} else void this.host.call("factories.start", { id: f.id, turn: move.turn + 1 }).catch(() => undefined);
	}

	private async hand(id: string, turn: number): Promise<void> {
		await this.intake.settled(id);
		let now = this.same(id, turn, "server");
		if (!now) return;
		let said = await this.host.call<{ state: string; why?: string }>("factories.adopt", { id, turn });
		if (said.state === "unknown") {
			const project = this.host.project(now.project);
			if (!project) throw new EngineError("INVALID", "Its project isn't on this Mac any more.");
			const [repo, setup] = [await this.host.repoOf(project.path), await this.host.setupOf(project.path)];
			now = this.same(id, turn, "server");
			if (!now) return;
			const pack = packed(this.factories, id);
			pack.factory = { ...pack.factory, bind: rebound(pack.factory.bind, now.move.bind) };
			said = await this.host.call("factories.adopt", { id, turn, repo, project: setup, ...(now.move.trust ? { trust: true } : {}), pack: pack as unknown as FactoryPack });
		}
		while (said.state === "arriving") {
			await this.wake(id);
			if (this.stopped || !this.same(id, turn, "server")) return;
			said = await this.host.call("factories.adopt", { id, turn });
		}
		now = this.same(id, turn, "server");
		if (!now) return;
		if (said.state === "refused") throw new EngineError("INVALID", said.why ?? "Your server couldn't take it.");
		if (said.state !== "ready") throw new EngineError("INVALID", "Your server lost it on the way. Move it again.");
		// From here it's the server's, written before the server is told.
		this.factories.put({ ...now, place: "server", turn, boundThere: rebound(now.bind, now.move.bind) });
	}

	private async confirm(id: string, turn: number): Promise<void> {
		if (this.stopped || !this.same(id, turn, "server") || !this.isThere(id)) return;
		await this.host.call("factories.start", { id, turn });
		const now = this.same(id, turn, "server");
		if (!now) return;
		const { move: _m, ...rest } = now;
		this.factories.put({ ...rest, turn });
		await this.read(id);
	}

	private async fetch(id: string, turn: number): Promise<void> {
		const asked = this.same(id, turn, "mac");
		if (!asked) return;
		const project = this.host.project(asked.project);
		if (!project) throw new EngineError("INVALID", "Its project isn't on this Mac any more. Add its folder again, then bring it back.");
		const said = await this.host.call<{ state: string; jobs?: number; pack?: Pack }>("factories.release", { id, turn, ...(asked.move.cancel ? { cancel: true } : {}) });
		const now = this.same(id, turn, "mac");
		if (!now) return;
		if (said.state === "waiting" || !said.pack) {
			// The server says when its last job ends (`heard`).
			if (now.move.state !== "waiting") this.factories.put({ ...now, move: { ...now.move, state: "waiting" } });
			return;
		}
		if (now.move.state === "waiting") this.factories.put({ ...now, move: { ...now.move, state: "moving" } });
		// Its own models again, unless another was picked there.
		const bind = said.pack.factory.bind.map((b) => {
			const given = now.boundThere?.find((x) => x.station === b.station);
			const own = now.bind.find((x) => x.station === b.station);
			return given && own && given.runtime === b.runtime ? { ...b, ...(own.runtime ? { runtime: own.runtime } : {}) } : b;
		});
		unpacked(this.factories, { ...said.pack, factory: { ...said.pack.factory, id } }, { project: project.id, place: "mac", turn, bind });
		this.forget(id);
		this.resume(id);
		await this.collect(id, turn, said.pack);
	}

	/** The files and conversations its jobs left there, and then the server forgets it. What couldn't come stays there, to try again. */
	private async collect(id: string, turn: number, pack: Pack): Promise<void> {
		const project = this.host.project(this.factories.get(id).project);
		for (const job of pack.jobs) {
			const dir = this.factories.store.jobDir(job);
			// Brought by an earlier try. One that was made here has no files there.
			if (existsSync(join(dir, ".brought"))) continue;
			const { files } = await this.host.call<{ files: { name: string; data: string }[] }>("factories.files", { job: job.id });
			mkdirSync(dir, { recursive: true });
			for (const f of files) {
				const path = resolve(dir, f.name);
				if (!path.startsWith(resolve(dir) + sep) || path === join(dir, "job.json")) continue;
				mkdirSync(dirname(path), { recursive: true });
				writeFileSync(path, Buffer.from(f.data, "base64"));
			}
			writeFileSync(join(dir, ".brought"), "");
		}
		for (const conversation of pack.conversations ?? []) {
			const got = await this.host.call<{ pack?: unknown }>("factories.conversation", { id, conversation });
			if (got.pack && project) this.host.keepConversation(got.pack, project.path);
		}
		this.host.dropConversations(id);
		await this.retire(id, turn);
	}

	private async retire(id: string, turn: number): Promise<void> {
		await this.host.call("factories.retire", { id, turn });
	}

	/** Until the server says something about it, or a while. */
	private wake(id: string): Promise<void> {
		return new Promise((done) => {
			const end = () => (clearTimeout(timer), this.wakes.delete(id), done());
			const timer = setTimeout(end, this.host.pollMs ?? 5_000);
			timer.unref?.();
			this.wakes.set(id, end);
		});
	}

	// ── What the server says ──

	/** A notification of the server's. */
	heard(method: string, params: unknown): void {
		if (method !== "factory.changed") return;
		const { factory: id } = params as { factory: string };
		this.wakes.get(id)?.();
		const f = this.factories.store.find(id);
		if (!f) return;
		if (f.move?.state === "waiting" && f.move.to === "mac") this.go(id);
		if (f.place === "server") void this.read(id);
	}

	/**
	 * Its connection is up (again): moves nobody answered are asked again, and both sides' records are compared. Of two
	 * that say a factory is theirs (one was restored from a backup), the one with the later turn is right.
	 */
	async sync(): Promise<void> {
		if (this.stopped || !this.host.cloud()) return;
		let there: FactoryView[];
		try {
			there = (await this.host.call<{ factories: FactoryView[] }>("factories.list", {})).factories;
		} catch (error) {
			if (lost(error)) this.silent();
			return;
		}
		this.answers();
		for (const f of this.factories.list()) {
			const its = there.find((x) => x.id === f.id);
			if (this.running.has(f.id)) continue;
			if (f.move && f.move.state !== "failed" && !(f.move.state === "waiting" && f.move.to === "server")) {
				this.go(f.id);
				continue;
			}
			const [mine, theirs] = [f.turn ?? 0, its?.turn ?? 0];
			if (f.place === "server") {
				if (!its) this.lostThere(f);
				else {
					this.gone.delete(f.id);
					// Stopped there, or an older copy: this Mac says it's the server's, at this turn.
					if (its.place !== "server" || theirs < mine) await this.host.call("factories.start", { id: f.id, turn: mine }).catch((error: unknown) => this.host.log(`Factory ${f.id}: ${(error as Error).message}`));
					await this.read(f.id);
				}
			} else if (its && theirs > mine && its.place === "server") {
				this.host.log(`Factory ${f.id} is on the server at turn ${theirs}; this Mac's copy is older (${mine}).`);
				await this.runner.stopFactory(f.id);
				this.factories.put({ ...f, place: "server", turn: theirs });
				await this.read(f.id);
			} else if (its && theirs <= mine) void this.leftThere(f.id, mine, its).catch((error: unknown) => this.host.log(`Factory ${f.id}: what it left on the server: ${(error as Error).message}`));
		}
		this.host.watch();
	}

	/** The server still has a copy of one that's here: what it holds comes, if it was given back, and it's forgotten there. */
	private async leftThere(id: string, turn: number, its: FactoryView): Promise<void> {
		if (its.place !== "mac" || its.turn !== turn) return this.retire(id, turn);
		const { pack } = await this.host.call<{ pack?: Pack }>("factories.release", { id, turn });
		if (pack) await this.collect(id, turn, pack);
	}

	private lostThere(f: Factory): void {
		if (this.gone.has(f.id)) return;
		this.gone.set(f.id, new Date().toISOString());
		this.host.changed(f.id);
	}

	private silent(): void {
		if (this.down) return;
		this.down = new Date().toISOString();
		for (const f of this.factories.list()) if (f.place === "server") this.host.changed(f.id);
	}

	private answers(): void {
		if (!this.down) return;
		delete this.down;
		for (const f of this.factories.list()) if (f.place === "server") this.host.changed(f.id);
	}

	/** Reads it there and keeps it; asked while it's being read, it's read once more after. */
	private async read(id: string): Promise<Known | undefined> {
		const running = this.reading.get(id);
		if (running) {
			this.again.add(`read:${id}`);
			await running;
			return this.lastKnown(id);
		}
		const run = (async () => {
			do {
				this.again.delete(`read:${id}`);
				try {
					const got = await this.host.call<Omit<Known, "at">>("factories.get", { id });
					this.answers();
					this.gone.delete(id);
					// Changed while it didn't answer.
					if (got.rules && !this.sameRules(id, got.rules)) await this.sendRules(id);
					this.keep(id, { factory: got.factory, queue: got.queue, jobs: got.jobs, ...(got.scenarios ? { scenarios: got.scenarios } : {}), ...(got.figures ? { figures: got.figures } : {}), ...(got.rules ? { rules: got.rules } : {}), ...(got.lookBack ? { lookBack: got.lookBack } : {}), at: new Date().toISOString() });
				} catch (error) {
					if (lost(error)) this.silent();
					else if ((error as EngineError).code === "NOT_FOUND" && this.isThere(id)) this.lostThere(this.factories.get(id));
				}
			} while (this.again.has(`read:${id}`) && !this.stopped);
		})().finally(() => this.reading.delete(id));
		this.reading.set(id, run);
		await run;
		this.host.changed(id);
		return this.lastKnown(id);
	}

	/** Whether the server's copy of your rules is what this Mac has. */
	private sameRules(id: string, there: FactoryRules): boolean {
		const of = (list: readonly { id: string; text: string; sends?: boolean }[]) => JSON.stringify(list.map((r) => [r.id, r.text, r.sends ?? false]));
		return of(there.list) === of(this.factories.rulesKept(id).list);
	}

	/** Your rules changed: the factories of the project that are there get them now, or once the server answers. */
	async rulesChanged(factory: string): Promise<void> {
		const { project } = this.factories.get(factory);
		await Promise.all(this.factories.list().filter((f) => f.project === project && this.isThere(f.id)).map((f) => this.sendRules(f.id)));
	}

	private async sendRules(id: string): Promise<void> {
		await this.host.call("factories.rules.take", { id, rules: this.factories.rulesKept(id) }).catch((error: unknown) => this.host.log(`Factory ${id}: its server didn't get your rules: ${(error as Error).message}`));
	}

	private file(id: string): string {
		return join(this.factories.store.dir(id), "there.json");
	}

	private lastKnown(id: string): Known | undefined {
		if (!this.known.has(id)) this.known.set(id, readJsonFile<Known | undefined>(this.file(id), () => undefined));
		return this.known.get(id);
	}

	private keep(id: string, known: Known): void {
		if (!this.isThere(id) || !this.factories.store.find(id)) return;
		this.known.set(id, known);
		mkdirSync(this.factories.store.dir(id), { recursive: true });
		writeFileAtomic(this.file(id), `${JSON.stringify(known)}\n`);
	}

	private forget(id: string): void {
		this.known.set(id, undefined);
		this.gone.delete(id);
		if (existsSync(this.file(id))) writeFileAtomic(this.file(id), "null\n");
	}

	// ── What the app sees ──

	/** A factory there as the app reads it: the server's own view, in this Mac's project. */
	view(f: Factory, its: FactoryView | undefined = this.lastKnown(f.id)?.factory): FactoryView {
		const here = this.host.view(f);
		const since = this.gone.get(f.id) ?? (this.host.cloud() ? this.down : (this.down ?? this.lastKnown(f.id)?.at ?? f.updatedAt));
		const gone = this.gone.has(f.id);
		const { move: _m, away: _a, ...rest } = its ?? here;
		return {
			...rest,
			project: here.project,
			projectName: here.projectName,
			place: "server",
			...(f.turn !== undefined ? { turn: f.turn } : {}),
			...(here.move ? { move: here.move } : {}),
			...(since ? { away: { since, why: gone ? "gone" : "unreachable", text: gone ? "Your server doesn't have it any more." : this.host.cloud() ? "Your server doesn't answer." : "No server is connected." } } : {}),
		};
	}

	/** Where a job is: this Mac's record, or what the server last said. */
	private factoryOf(job: string): string | undefined {
		const here = this.factories.store.job(job);
		if (here) return here.factory;
		const there = this.factories.list().filter((f) => f.place === "server");
		return there.find((f) => this.lastKnown(f.id)?.jobs.some((j) => j.id === job) || this.lastKnown(f.id)?.factory.trial?.job === job)?.id ?? (there.length === 1 ? there[0]!.id : undefined);
	}

	/**
	 * A `factories.*` call about a factory there, sent there; nothing for the rest, which this Mac answers. What only
	 * reads is answered with what the server last said when it doesn't answer; anything else says that it doesn't.
	 */
	forwardsTo(method: string, params: unknown): Promise<unknown> | undefined {
		if (!method.startsWith("factories.") || OWN.has(method)) return undefined;
		const p = params as { id?: string; factory?: string; job?: string };
		const job = p.job ?? (method === "factories.job" ? p.id : undefined);
		// A job that ended here before the factory moved: its files are here.
		const ended = job !== undefined ? this.factories.store.job(job) : undefined;
		if (ended && ["factories.job", "factories.file", "factories.diff"].includes(method)) return undefined;
		const id = job !== undefined ? this.factoryOf(job) : (p.factory ?? p.id);
		if (!id || !this.isThere(id)) return undefined;
		return this.send(id, method, params, job);
	}

	private async send(id: string, method: string, params: unknown, job?: string): Promise<unknown> {
		const f = this.factories.get(id);
		let result: Record<string, unknown>;
		try {
			result = await this.host.call<Record<string, unknown>>(method, params);
			this.answers();
		} catch (error) {
			const away = lost(error) || !this.host.cloud();
			if (lost(error)) this.silent();
			if (!away && !(this.gone.has(id) || (error as EngineError).code === "NOT_FOUND")) throw error;
			if (!away && !job) this.lostThere(f);
			const known = this.lastKnown(id);
			if (LAST_KNOWN.has(method)) {
				if (method === "factories.get") return { factory: this.view(f), queue: known?.queue ?? [], jobs: known?.jobs ?? [], ...(known?.scenarios ? { scenarios: known.scenarios } : {}), ...(known?.figures ? { figures: known.figures } : {}), ...(known?.rules ? { rules: await this.host.rules(f, known.jobs) } : {}) };
				if (method === "factories.jobs") return { jobs: known?.jobs ?? [] };
				const found = known?.jobs.find((j) => j.id === job);
				if (found) return { job: found };
			}
			if (!away) throw error;
			throw new EngineError("ENGINE_UNAVAILABLE", `${f.name} is on your server, which doesn't answer, so nothing changed. Try again when it does.`);
		}
		if (method === "factories.lookback.save" && result.give) {
			// Written here first: were the server not to hear it, the suggestion only stays there, and saving it again adds nothing.
			const done = this.host.take(id, result.give as Give);
			await this.host.call("factories.lookback.dismiss", { id, suggestion: (params as { suggestion: string }).suggestion, saved: true });
			return done;
		}
		if (method === "factories.discard") {
			this.forget(id);
			this.factories.store.remove(id);
			this.host.changed(id);
			return result;
		}
		const view = result.factory as FactoryView | undefined;
		if (!view) return result;
		const known = this.lastKnown(id);
		if (method === "factories.get") this.keep(id, { factory: view, queue: result.queue as QueueItem[], jobs: result.jobs as FactoryJob[], ...(result.scenarios ? { scenarios: result.scenarios as Scenario[] } : {}), ...(result.figures ? { figures: result.figures as FactoryFigures } : {}), ...(result.rules ? { rules: result.rules as FactoryRules } : {}), ...(result.lookBack ? { lookBack: result.lookBack as FactoryLookBack } : {}), at: new Date().toISOString() });
		else if (known) this.keep(id, { ...known, factory: view });
		return { ...result, factory: this.view(this.factories.get(id), view), ...(result.rules ? { rules: await this.host.rules(f, (result.jobs ?? []) as FactoryJob[]) } : {}) };
	}

	/** Your time with jobs there goes there; the rest is this Mac's (`factories.seen`). */
	seen(ms: Record<string, number>): Record<string, number> {
		const away = Object.entries(ms).filter(([job]) => !this.factories.store.job(job));
		if (away.length && this.any()) void this.host.call("factories.seen", { ms: Object.fromEntries(away) }).catch(() => undefined);
		return Object.fromEntries(Object.entries(ms).filter(([job]) => this.factories.store.job(job)));
	}
}

/** Bindings with other models for some stations. */
function rebound(bind: readonly Binding[], change: readonly Binding[] = []): Binding[] {
	const out = new Map(bind.map((b) => [b.station, b]));
	for (const b of change) out.set(b.station, { ...out.get(b.station), station: b.station, ...(b.runtime ? { runtime: b.runtime } : {}) });
	return [...out.values()];
}
