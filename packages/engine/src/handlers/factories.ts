/**
 * The engine's `factories.*` methods (docs/spec/56, protocol in packages/protocol/src/factories.ts), one handler each.
 * The rules are in factories/service.ts; this file only turns the engine's records into what the app reads.
 */
import { APP_REFRESH } from "../automations/model.js";
import { TRACKER_NAME, TRACKERS } from "../factories/trackers.js";
import type { Factory as FactoryView, FactoryJob, FactoryPack, FactoryLookBack, FactoryPlaybook, FactoryRules, Params, Result } from "@piopio/protocol";
import { effectiveLimits, FINISHED, issueView, KIND_ALLOWS, KIND_IS_CODE, type Binding, type Factory, type Job, type Playbook } from "../factories/model.js";
import { DEFAULT_LOOK } from "../factories/look.js";
import { lineCheck, sameConfig } from "../factories/service.js";
import { parsePlan } from "../factories/initiatives.js";
import { trialPlan } from "../factories/trial.js";
import { folderThere } from "../factories/engine-host.js";
import { git } from "../git.js";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";
import { jobFiles, type Pack } from "../factories/arrivals.js";
import { figures } from "../factories/figures.js";
import { take } from "../factories/lookback-host.js";
import { MERGES_FIRST } from "../factories/lights-out.js";
import { rulesInFile } from "../factories/rules.js";
import { FactoryEvents } from "../factories/events.js";
import { roomFor } from "../factories/move-host.js";
import { serverOnly } from "./sessions.js";

export function factoriesHandlers(engine: Engine): Handlers<"factories"> {
	const f = () => engine.factories;
	return whileOn(engine, {
		"factories.list": async (params, _call) => {
			const p = params as Params<"factories.list">;
			return { factories: (engine.factoriesOn() ? f().list(p.project) : []).map((x) => shown(engine, x)), playbooks: f().playbooks.list().map((pb) => playbookView(pb, [])) } satisfies Result<"factories.list">;
		},
		"factories.get": async (params, _call) => {
			const p = params as Params<"factories.get">;
			const factory = f().get(p.id);
			return { factory: factoryView(engine, factory), queue: [...f().queue(p.id)], jobs: f().jobs(p.id).map((j) => jobView(factory, j, engine)), scenarios: f().scenarios(p.id), figures: figures(f().jobs(p.id), Date.now()), rules: await rulesView(engine, factory), ...lookBackView(engine, p.id), ...(factory.state === "draft" ? { missing: await engine.factoryIntake.missing(p.id) } : {}) } satisfies Result<"factories.get">;
		},
		"factories.create": async (params, _call) => {
			const p = params as Params<"factories.create">;
			// A draft (SF19): nothing runs, not even the check on the base.
			return { factory: factoryView(engine, f().create(p)) } satisfies Result<"factories.create">;
		},
		"factories.preview": async (params, _call) => {
			const p = params as Params<"factories.preview">;
			if (p.sample !== undefined) return { matches: [], lookedAt: new Date().toISOString(), sample: engine.factoryIntake.sample(p.id, p.sample) } satisfies Result<"factories.preview">;
			return (await engine.factoryIntake.preview(p.id, p.label, { ...(p.linear ? { linear: p.linear } : {}), ...(p.jira ? { jira: p.jira } : {}) })) satisfies Result<"factories.preview">;
		},
		"factories.activate": async (params, _call) => {
			const p = params as Params<"factories.activate">;
			const { left, carried } = await engine.factoryIntake.activate(p.id, [...(p.issues ?? []), ...(p.refs ?? [])], { ...(p.trial ? { trial: true } : {}), ...(p.allOpen ? { allOpen: true } : {}) });
			// The check on the base runs now, on the base as it is; the line starts after it (SF30).
			void engine.factoryRunner.checkBase(p.id);
			const factory = f().get(p.id);
			return { factory: factoryView(engine, factory), left, ...(carried ? { carried: jobView(factory, f().job(carried.id), engine) } : {}) } satisfies Result<"factories.activate">;
		},
		"factories.trial.plan": async (params, _call) => ({ plan: await trialPlan(engine, engine.factoryIntake, (params as Params<"factories.trial.plan">).id) }) satisfies Result<"factories.trial.plan">,
		"factories.trial": async (params, _call) => {
			const p = params as Params<"factories.trial">;
			// Checked here, not only on the sheet: a trial that can't be confined, or can't pay, doesn't start.
			const { needs } = await trialPlan(engine, engine.factoryIntake, p.id);
			if (needs.length) throw new EngineError("INVALID", needs.map((n) => n.text).join(" "));
			const job = await engine.factoryIntake.trial(p.id, { ...(p.ref !== undefined ? { issue: p.ref } : p.issue !== undefined ? { issue: p.issue } : {}), ...(p.text !== undefined ? { text: p.text } : {}) });
			return { job: jobView(f().get(p.id), job, engine) } satisfies Result<"factories.trial">;
		},
		"factories.trial.changed": async (params, _call) => ({ changed: await engine.factoryIntake.changed((params as Params<"factories.trial.changed">).id) }) satisfies Result<"factories.trial.changed">,
		"factories.lookback.save": async (params, _call) => {
			const { id, suggestion, ...edit } = params as Params<"factories.lookback.save">;
			const give = engine.lookBack.save(id, suggestion, edit);
			if (!give) return {} satisfies Result<"factories.lookback.save">;
			// On a server: its Mac keeps it, and says so with `dismiss`.
			if (engine.options.host) return { give };
			const done = take(engine, id, give);
			engine.lookBack.drop(id, suggestion);
			return done satisfies Result<"factories.lookback.save">;
		},
		"factories.lookback.dismiss": async (params, _call) => {
			const p = params as Params<"factories.lookback.dismiss">;
			if (p.saved) engine.lookBack.drop(p.id, p.suggestion);
			else engine.lookBack.dismiss(p.id, p.suggestion);
			return {} satisfies Result<"factories.lookback.dismiss">;
		},
		"factories.rules.set": async (params, _call) => {
			const { id, ...rule } = params as Params<"factories.rules.set">;
			const kept = f().setRule(id, rule);
			void engine.factoryMoves.rulesChanged(id);
			return { rule: kept } satisfies Result<"factories.rules.set">;
		},
		"factories.rules.remove": async (params, _call) => {
			const p = params as Params<"factories.rules.remove">;
			f().removeRule(p.id, p.rule);
			void engine.factoryMoves.rulesChanged(p.id);
			return {} satisfies Result<"factories.rules.remove">;
		},
		"factories.rules.take": async (params, _call) => {
			serverOnly(engine);
			const p = params as Params<"factories.rules.take">;
			f().takeRules(p.id, p.rules);
			return {} satisfies Result<"factories.rules.take">;
		},
		"factories.reverted": async (params, _call) => {
			const p = params as Params<"factories.reverted">;
			const job = f().setReverted(p.job, p.reverted);
			return { job: jobView(f().get(job.factory), job, engine) } satisfies Result<"factories.reverted">;
		},
		"factories.lightsOut": async (params, _call) => {
			const { id } = params as Params<"factories.lightsOut">;
			const { path, branch } = engine.projects.get(f().get(id).project);
			const [read, url] = await Promise.all([
				engine.factoryRunner.requiredChecks(id).then((required) => ({ required }), (error: unknown) => ({ required: [], error: (error as Error).message })),
				engine.github.repoOf(path).then((r) => `https://github.com/${r.owner}/${r.name}/settings/branches`, () => undefined),
			]);
			return { ...f().lightsNeeds(id), of: MERGES_FIRST, branch: branch ?? "main", ...(url ? { url } : {}), ...read } satisfies Result<"factories.lightsOut">;
		},
		"factories.lightsOut.seen": async (params, _call) => {
			f().sawLightsOff((params as Params<"factories.lightsOut.seen">).id);
			return {} satisfies Result<"factories.lightsOut.seen">;
		},
		"factories.discard": async (params, _call) => {
			// A trial of it that's still there stops first, and its worktree goes.
			await engine.factoryRunner.discardDraft((params as Params<"factories.discard">).id);
			return {} satisfies Result<"factories.discard">;
		},
		"factories.update": async (params, _call) => {
			const { id, ...change } = params as Params<"factories.update">;
			for (const t of TRACKERS) if (change[t] && engine.hosting) throw new EngineError("INVALID", `A factory on your server can't take ${TRACKER_NAME[t]}'s issues yet.`);
			if (change.automations?.length && engine.hosting) throw new EngineError("INVALID", "Your automations run on your Mac, so a factory on your server can't take what they find.");
			for (const a of change.automations ?? []) {
				// One that's gone may stay until you take it out.
				const found = engine.automations.find(a.id);
				if (found?.runsAs === APP_REFRESH) throw new EngineError("INVALID", `${found.name} only refreshes an app: it finds nothing.`);
				if (a.auto && found && found.on !== "time") throw new EngineError("INVALID", `${found.name} reads what others send, so each thing it finds waits for your Accept.`);
			}
			// Last of all it's turned on, and only if GitHub says now that it requires something.
			const lights = change.preset === "lights_out" && f().get(id).preset !== "lights_out";
			if (lights) f().lightsOutReady(id, await engine.factoryRunner.requiredChecks(id));
			let factory = f().update(id, lights ? { ...change, preset: undefined } : change);
			if (lights) factory = f().lightsOut(id);
			// A source just turned on is read now: what matches is the backlog (SF19).
			if ((change.github || change.linear || change.jira) && factory.state === "active") void engine.factoryIntake.scan(id).catch(() => undefined);
			return { factory: factoryView(engine, factory) } satisfies Result<"factories.update">;
		},
		"factories.line": async (params, _call) => {
			const { playbook, suggested, others, add, paired } = f().line((params as Params<"factories.line">).id);
			return { name: suggested, builtIn: playbook.builtIn, stations: playbookView(playbook, []).stations, add: playbookView({ ...playbook, stations: add.map((s) => ({ id: "", ...s })) }, []).stations, ...(paired ? { paired } : {}), others: others.map((o) => ({ id: o.id, name: o.name })) } satisfies Result<"factories.line">;
		},
		"factories.line.check": async (params, _call) => ({ problems: lineCheck((params as Params<"factories.line.check">).stations) }) satisfies Result<"factories.line.check">,
		"factories.line.set": async (params, _call) => {
			const { id, ...line } = params as Params<"factories.line.set">;
			return { factory: factoryView(engine, f().setLine(id, line)) } satisfies Result<"factories.line.set">;
		},
		"factories.stop": async (params, _call) => {
			const p = params as Params<"factories.stop">;
			return { factory: factoryView(engine, f().stop(p.id, p.why)) } satisfies Result<"factories.stop">;
		},
		"factories.resume": async (params, _call) => {
			const p = params as Params<"factories.resume">;
			const factory = f().resume(p.id);
			void engine.factoryRunner.kick(factory.id);
			return { factory: factoryView(engine, factory) } satisfies Result<"factories.resume">;
		},
		"factories.startAnyway": async (params, _call) => {
			const factory = f().startAnyway((params as Params<"factories.startAnyway">).id);
			void engine.factoryRunner.kick(factory.id);
			return { factory: factoryView(engine, factory) } satisfies Result<"factories.startAnyway">;
		},
		"factories.items.add": async (params, _call) => {
			const { factory, ...item } = params as Params<"factories.items.add">;
			const added = f().addItem(factory, item);
			// The line takes it now if it can (one or two at once, three waiting at most).
			void engine.factoryRunner.kick(factory);
			return { item: added } satisfies Result<"factories.items.add">;
		},
		"factories.intake": async (params, _call) => {
			const p = params as Params<"factories.intake">;
			const intake = p.look ? await engine.factoryIntake.lookNow(p.factory) : engine.factoryIntake.intake(p.factory);
			const trackers = engine.factoryIntake.trackers(p.factory);
			const unwritten = engine.factoryWriteBack.problem(p.factory);
			return { ...(intake ? { intake } : {}), ...(trackers.length ? { trackers } : {}), ...(unwritten ? { unwritten } : {}) } satisfies Result<"factories.intake">;
		},
		"factories.boards": async (params, _call) => {
			const p = params as Params<"factories.boards">;
			const factory = f().get(p.id);
			const project = engine.projects.get(factory.project);
			const { owner, name } = await engine.github.repoOf(project.path);
			return { boards: await engine.github.projectBoards(`${owner}/${name}`) } satisfies Result<"factories.boards">;
		},
		"factories.events": async (params, _call) => {
			const p = params as Params<"factories.events">;
			if (!engine.options.host) throw new EngineError("INVALID", "Only a factory on your server gets events: this Mac has no address they could reach.");
			if (!f().get(p.id).sources?.[p.tracker]) throw new EngineError("INVALID", "Turn that source on and save first.");
			return { path: FactoryEvents.path(p.tracker, p.id), secret: await engine.factoryEvents.secret(p.id, p.tracker) } satisfies Result<"factories.events">;
		},
		"factories.tracker": async (params, _call) => {
			const p = params as Params<"factories.tracker">;
			return (await engine.trackers[p.tracker].choices(p.team, p.account)) satisfies Result<"factories.tracker">;
		},
		"factories.intake.pick": async (params, _call) => {
			const p = params as Params<"factories.intake.pick">;
			return { entry: await engine.factoryIntake.pick(p.factory, p.ref ?? p.number ?? 0) } satisfies Result<"factories.intake.pick">;
		},
		"factories.items.remove": async (params, _call) => {
			const p = params as Params<"factories.items.remove">;
			engine.factoryIntake.remove(p.factory, p.item);
			return {} satisfies Result<"factories.items.remove">;
		},
		"factories.items.move": async (params, _call) => {
			const p = params as Params<"factories.items.move">;
			f().moveItem(p.factory, p.item, p.index);
			return {} satisfies Result<"factories.items.move">;
		},
		"factories.jobs": async (params, _call) => {
			const p = params as Params<"factories.jobs">;
			const factory = f().get(p.factory);
			return { jobs: f().jobs(p.factory).map((j) => jobView(factory, j, engine)) } satisfies Result<"factories.jobs">;
		},
		"factories.job": async (params, _call) => {
			const p = params as Params<"factories.job">;
			const job = f().job(p.id);
			return { job: jobView(f().get(job.factory), job, engine) } satisfies Result<"factories.job">;
		},
		"factories.cancel": async (params, _call) => {
			const p = params as Params<"factories.cancel">;
			const job = await engine.factoryRunner.cancel(p.job, p.why);
			return { job: jobView(f().get(job.factory), job, engine) } satisfies Result<"factories.cancel">;
		},
		"factories.checkBase": async (params, _call) => {
			const p = params as Params<"factories.checkBase">;
			const factory = f().get(p.id);
			if (factory.state === "draft") throw new EngineError("INVALID", "It's a draft: the check runs when you activate it.");
			void engine.factoryRunner.checkBase(factory.id);
			return { factory: factoryView(engine, f().get(p.id)) } satisfies Result<"factories.checkBase">;
		},
		"factories.scenarios.write": async (params, _call) => {
			const p = params as Params<"factories.scenarios.write">;
			return (await engine.scenarioWriter.write(f().get(p.id), p)) satisfies Result<"factories.scenarios.write">;
		},
		"factories.scenarios.try": async (params, _call) => {
			const p = params as Params<"factories.scenarios.try">;
			return { tried: await engine.scenarioWriter.try(f().get(p.id), p.command) } satisfies Result<"factories.scenarios.try">;
		},
		"factories.scenarios.set": async (params, _call) => {
			const { id, scenario, ...o } = params as Params<"factories.scenarios.set">;
			return { scenario: f().setScenario(id, { ...o, ...(scenario !== undefined ? { id: scenario } : {}) }, engine.scenarioWriter.triedAs(id, o.command)) } satisfies Result<"factories.scenarios.set">;
		},
		"factories.scenarios.remove": async (params, _call) => {
			const p = params as Params<"factories.scenarios.remove">;
			f().removeScenario(p.id, p.scenario);
			return {} satisfies Result<"factories.scenarios.remove">;
		},
		"factories.notCovered": async (params, _call) => {
			const p = params as Params<"factories.notCovered">;
			return { factory: factoryView(engine, f().markNotCovered(p.id, p.test, p.why, p.note)) } satisfies Result<"factories.notCovered">;
		},
		"factories.seen": async (params, _call) => {
			const p = params as Params<"factories.seen">;
			for (const [job, ms] of Object.entries(engine.factoryMoves.seen(p.ms))) f().addYouMs(job, ms);
			return {} satisfies Result<"factories.seen">;
		},
		"factories.file": async (params, _call) => {
			const p = params as Params<"factories.file">;
			const text = f().readFile(f().job(p.job), p.name);
			return (text === undefined ? {} : { text }) satisfies Result<"factories.file">;
		},
		"factories.diff": async (params, _call) => {
			const p = params as Params<"factories.diff">;
			const job = f().job(p.job);
			if (!job.worktree || !job.base || !(await folderThere(job.worktree))) throw new EngineError("INVALID", "The job's worktree is gone: its diff is on its pull request.");
			const diff = await git(job.worktree, ["diff", `${job.base.commit}...HEAD`, ...(p.path ? ["--", p.path] : [])], { timeoutMs: 30_000 });
			return { diff: diff.slice(0, 2_000_000) } satisfies Result<"factories.diff">;
		},
		"factories.gate": async (params, _call) => {
			const { job: id, ...answer } = params as Params<"factories.gate">;
			const job = await engine.factoryRunner.answer(id, answer);
			return { job: jobView(f().get(job.factory), job, engine) } satisfies Result<"factories.gate">;
		},
		"factories.requeue": async (params, _call) => {
			const p = params as Params<"factories.requeue">;
			return { item: await engine.factoryIntake.requeue(p.job, { ...(p.cancel ? { cancel: true } : {}) }) } satisfies Result<"factories.requeue">;
		},
		"factories.move.review": async (params, _call) => {
			const p = params as Params<"factories.move.review">;
			return { review: await engine.factoryMoves.review(p.id, p.to) } satisfies Result<"factories.move.review">;
		},
		"factories.move": async (params, _call) => {
			const { id, to, ...o } = params as Params<"factories.move">;
			return { factory: shown(engine, await engine.factoryMoves.move(id, to, o)) } satisfies Result<"factories.move">;
		},
		"factories.move.cancel": async (params, _call) => ({ factory: shown(engine, await engine.factoryMoves.cancel((params as Params<"factories.move.cancel">).id)) }) satisfies Result<"factories.move.cancel">,
		"factories.startHere": async (params, _call) => ({ factory: shown(engine, await engine.factoryMoves.startHere((params as Params<"factories.startHere">).id)) }) satisfies Result<"factories.startHere">,
		// On a server: what its Mac asks (factories/arrivals.ts).
		"factories.room": async (params, _call) => {
			serverOnly(engine);
			return (await roomFor(engine, (params as Params<"factories.room">).repo)) satisfies Result<"factories.room">;
		},
		"factories.adopt": async (params, _call) => {
			serverOnly(engine);
			const { id, turn, pack, ...o } = params as Params<"factories.adopt">;
			return engine.factoryArrivals.adopt(id, turn, { ...o, ...(pack ? { pack: pack as unknown as Pack } : {}) }) satisfies Result<"factories.adopt">;
		},
		"factories.start": async (params, _call) => {
			serverOnly(engine);
			const p = params as Params<"factories.start">;
			engine.factoryArrivals.start(p.id, p.turn);
			return {} satisfies Result<"factories.start">;
		},
		"factories.release": async (params, _call) => {
			serverOnly(engine);
			const p = params as Params<"factories.release">;
			const { pack, ...said } = await engine.factoryArrivals.release(p.id, p.turn, p.cancel);
			return { ...said, ...(pack ? { pack: pack as unknown as FactoryPack } : {}) } satisfies Result<"factories.release">;
		},
		"factories.files": async (params, _call) => {
			serverOnly(engine);
			return { files: jobFiles(f().store.jobDir(f().job((params as Params<"factories.files">).job))) } satisfies Result<"factories.files">;
		},
		"factories.conversation": async (params, _call) => {
			serverOnly(engine);
			const p = params as Params<"factories.conversation">;
			const pack = engine.sessions.list().some((s) => s.ref.id === p.conversation && s.factory?.factory === p.id) ? engine.sessions.historyOf(p.conversation) : undefined;
			return (pack ? { pack } : {}) satisfies Result<"factories.conversation">;
		},
		"factories.retire": async (params, _call) => {
			serverOnly(engine);
			const p = params as Params<"factories.retire">;
			await engine.factoryArrivals.retire(p.id, p.turn);
			return {} satisfies Result<"factories.retire">;
		},
	});
}

/** With factories off (SF43) the list is empty and nothing else answers: what there is stays as it was. */
function whileOn(engine: Engine, handlers: Handlers<"factories">): Handlers<"factories"> {
	const guarded = Object.entries(handlers).map(([method, handle]) => [
		method,
		method === "factories.list"
			? handle
			: async (...args: unknown[]) => {
					if (!engine.factoriesOn()) throw new EngineError("INVALID", engine.factoriesNotHere() ?? "Factories are off. Turn them on in Settings › General, under Experimental.");
					return (handle as (...a: unknown[]) => unknown)(...args);
				},
	]);
	return Object.fromEntries(guarded) as Handlers<"factories">;
}

function playbookView(p: Playbook, bind: readonly Binding[]): FactoryPlaybook {
	return {
		ref: p.ref,
		name: p.name,
		description: p.description,
		builtIn: p.builtIn,
		...(p.label ? { label: p.label } : {}),
		...(p.schedule ? { schedule: p.schedule } : {}),
		stations: p.stations.map((s) => {
			const b = bind.find((x) => x.station === s.id);
			return { ...s, allows: [...KIND_ALLOWS[s.kind]], code: KIND_IS_CODE[s.kind], ...(b?.runtime ? { runtime: b.runtime } : {}), ...(b?.outputCap ? { outputCap: b.outputCap } : {}) };
		}),
	};
}

/** The next local midnight: when the day's budget starts again (SF17). */
function nextMidnight(now = new Date()): number {
	const d = new Date(now);
	d.setHours(24, 0, 0, 0);
	return d.getTime();
}

/** Monday, at local midnight: the week the shipped jobs are counted in. */
function monday(now = new Date()): number {
	const d = new Date(now);
	d.setHours(0, 0, 0, 0);
	d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
	return d.getTime();
}

/** What All factories draws of a factory's jobs (56 §5.1): where they are, the last thing it did and this week's shipped. */
export function lineView(jobs: readonly Job[], now = new Date()): Pick<FactoryView, "stationJobs" | "last" | "shippedThisWeek"> {
	const at = new Map<string, { station: string; waiting: number; working: number; held: number }>();
	let last: FactoryView["last"];
	const newer = (when: string | undefined): when is string => Boolean(when && (!last || when > last.at));
	for (const j of jobs) {
		const about = { job: j.id, title: j.item.title, ...issueView(j.item.issue) };
		for (const s of j.steps) if (newer(s.endedAt)) last = { ...about, what: "station", ...(s.summary ? { summary: s.summary } : {}), at: s.endedAt };
		if (FINISHED.has(j.status)) {
			// A job that ends in the same moment as its last step says how it ended.
			if (newer(j.endedAt) || (j.endedAt && last?.job === j.id && j.endedAt === last.at)) last = { ...about, what: j.status as "shipped" | "declined" | "cancelled" | "failed", ...(j.why ? { summary: j.why } : {}), at: j.endedAt! };
			continue;
		}
		// An initiative is where its jobs are.
		if (j.status === "waiting_jobs") continue;
		const s = at.get(j.station) ?? { station: j.station, waiting: 0, working: 0, held: 0 };
		if (j.status === "waiting_you" || j.status === "waiting_accept") s.waiting++;
		else if (j.status === "working") s.working++;
		else s.held++;
		at.set(j.station, s);
	}
	const week = monday(now);
	return { stationJobs: [...at.values()], ...(last ? { last } : {}), shippedThisWeek: jobs.filter((j) => j.status === "shipped" && j.endedAt && Date.parse(j.endedAt) >= week).length };
}

/** A factory as the app reads it, whichever side it's on. */
const shown = (engine: Engine, factory: Factory): FactoryView => (!engine.hosting && factory.place === "server" ? engine.factoryMoves.view(factory) : factoryView(engine, factory));

export function factoryView(engine: Engine, factory: Factory): FactoryView {
	const jobs = engine.factories.jobs(factory.id);
	const trial = trialView(engine, factory);
	const spentTodayUsd = engine.factories.spentToday(factory.id);
	const why = engine.factories.whyNotStart(factory.id);
	let projectName = factory.project;
	try {
		projectName = engine.projects.get(factory.project).name;
	} catch {
		// removed since: its id
	}
	const { bind, playbook: _p, move, boundThere: _t, mainFailing, dayOut: _d, resumedAt: _r, ...rest } = factory;
	const hold = engine.factories.hold(factory.id);
	const underWay = move?.state === "waiting" ? engine.factories.underWay(factory.id).length : 0;
	const { automations, ...sources } = rest.sources ?? {};
	return {
		...rest,
		...(rest.sources ? { sources: { ...sources, ...(automations ? { automations: automations.map(({ id, auto }) => ({ id, ...(auto ? { auto } : {}) })) } : {}) } } : {}),
		look: factory.look ?? DEFAULT_LOOK,
		...(move ? { move: { to: move.to, state: move.state, at: move.at, ...(underWay ? { jobs: underWay } : {}), ...(move.problem ? { problem: move.problem } : {}) } } : {}),
		projectName,
		playbook: playbookView(engine.factories.playbooks.get(factory.playbook), bind),
		waiting: jobs.filter((j) => j.status === "waiting_you" || j.status === "waiting_accept").length,
		working: jobs.filter((j) => j.status === "working").length,
		queued: engine.factories.store.queue(factory.id).length + jobs.filter((j) => j.status === "queued").length,
		...(why ? { whyNotStart: why } : {}),
		...(hold ? { hold } : {}),
		...(mainFailing?.anyway ? { startedAnyway: true } : {}),
		...(trial ? { trial } : {}),
		...lineView(jobs),
		checkingBase: engine.factoryRunner.checkingBase(factory.id),
		spentTodayUsd: Math.round(spentTodayUsd * 10_000) / 10_000,
		nextResetAt: nextMidnight(),
	};
}

/** Its last trial. One it was activated with is a job of the line by now, so it isn't here. */
function trialView(engine: Engine, factory: Factory): FactoryView["trial"] {
	const j = engine.factories.trials(factory.id).at(-1);
	if (!j) return undefined;
	return { job: j.id, title: j.item.title, ...issueView(j.item.issue), ...(j.item.issue?.tracker ? { tracker: j.item.issue.tracker } : {}), status: j.status, done: j.gate?.kind === "trial", earlier: !sameConfig(j.config, engine.factories.snapshot(factory.id)), usd: j.usd, ...(j.why ? { why: j.why } : {}), at: j.endedAt ?? j.updatedAt };
}

/** An initiative as the app draws it (SF50): its plan's jobs, or the ones it would be while you decide. */
function initiativeView(job: Job, engine: Engine): FactoryJob["initiative"] {
	const parts = job.initiative?.parts ?? (job.brief && !job.brief.approvedAt ? parsePlan(engine.factories.readFile(job, "job.md") ?? "")?.parts : undefined);
	if (!parts) return undefined;
	const approved = Boolean(job.initiative);
	const { usd, youMs } = engine.factories.spentOn(job.id);
	const limits = effectiveLimits(job, engine.factories.get(job.factory));
	return {
		approved,
		usd,
		youMs,
		mostUsd: parts.length * limits.perJobUsd,
		parts: parts.map((p) => {
			const part = p.job ? engine.factories.store.job(p.job) : undefined;
			return { ...p, state: approved ? engine.factories.partState(job, p) : "waiting", ...(part ? { status: part.status, station: part.config.playbook.stations.find((s) => s.id === part.station)?.name ?? part.station, ...(part.pr ? { pr: part.pr.number } : {}) } : {}) };
		}),
	};
}

/** What Look back proposes, without what only the engine needs of a try. */
function lookBackView(engine: Engine, id: string): { lookBack?: FactoryLookBack } {
	const back = engine.lookBack.view(id);
	if (!back) return {};
	return { lookBack: { ...back, list: back.list.map((s) => (s.kind === "scenario" && s.tried ? { ...s, tried: { reverted: s.tried.reverted, main: s.tried.main.result } } : { ...s, tried: undefined })) as FactoryLookBack["list"] } };
}

/** Your rules for Review and the repository's own (SF54), and whether its line has a Review to read them. */
export async function rulesView(engine: Engine, factory: Factory, there: readonly FactoryJob[] = []): Promise<FactoryRules> {
	const project = engine.projects.list().find((p) => p.id === factory.project && !p.missing);
	const file = project ? await engine.github.git(project.path, ["show", `${project.branch ?? "main"}:REVIEW.md`]).catch(() => "") : "";
	return { list: engine.factories.rules(factory.id, there as unknown as Pick<Job, "rules">[]), file: rulesInFile(file).map((r) => r.text) };
}

function jobView(factory: Factory, job: Job, engine: Engine): FactoryJob {
	const { config, touches: _t, failure: _f, gathered: _g, initiative: _i, oneJob: _o, corrections: _c, merging: _m, remarks, ...rest } = job;
	const initiative = initiativeView(job, engine);
	const parent = job.item.part && engine.factories.store.job(job.item.part.of);
	const same = engine.factories.sameFiles(job).map(({ job: o, files }) => ({ job: o.id, factory: o.factory, title: o.item.title, ...issueView(o.item.issue), files, station: o.config.playbook.stations.find((s) => s.id === o.station)?.name ?? o.station, status: o.status }));
	const hold = engine.factories.hold(factory.id);
	const earlier = job.trial && !sameConfig(config, engine.factories.snapshot(factory.id));
	return { ...rest, ...(remarks && Object.keys(remarks).length ? { remarks } : {}), ...(initiative ? { initiative } : {}), ...(parent?.initiative ? { partOf: { job: parent.id, title: parent.item.title, n: job.item.part!.n, of: parent.initiative.parts.length } } : {}), ...(same.length ? { sameFiles: same } : {}), ...(job.gate?.kind === "ship" && hold?.what === "main" ? { mainFailing: hold } : {}), ...(earlier ? { earlierDraft: true } : {}), stations: playbookView(config.playbook, config.factory.bind).stations, limits: effectiveLimits(job, factory) };
}
