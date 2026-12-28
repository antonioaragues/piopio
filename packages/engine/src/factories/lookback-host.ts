/** Look back's side of the engine (docs/spec/56 SF55): its model, your GitHub login, the project's files, and what you save on the Mac. */
import { join } from "node:path";
import { writeFileAtomic } from "../atomic.js";
import { inWorkshop } from "../git.js";
import { addRules, instructionsFile, readInstructions } from "../learn.js";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import { modelOf, pricingOf, projectCheck } from "./engine-host.js";
import type { Give, LookBackHost } from "./lookback.js";
import type { Factory } from "./model.js";

export function lookBackHost(engine: Engine, log: (line: string) => void): LookBackHost {
	const project = (f: Factory) => engine.projects.list().find((p) => p.id === f.project && !p.missing);
	/** Review's, which judges changes; without one, what Specify runs on. */
	const model = (f: Factory) => {
		const { stations } = engine.factories.playbooks.get(f.playbook);
		const id = (["review", "specify"] as const).map((k) => stations.find((s) => s.kind === k)?.id).find((s) => s);
		const runtime = f.bind.find((b) => b.station === id)?.runtime;
		return runtime ? modelOf(runtime) : engine.hub.defaultModel;
	};
	return {
		held: () => !engine.factoriesOn() || !!engine.hub.budget.holdReason(),
		pricing: async (f) => {
			const ref = model(f);
			const its = (await engine.hub.buildRuntime()).getModel(ref.provider, ref.id);
			return pricingOf(engine, { ...ref, ...(its ? { cost: its.cost as unknown as Record<string, number> } : {}) });
		},
		left: (f) => {
			const month = engine.hub.budget.state();
			const ofMonth = month.limitUsd === undefined || month.state === "allowed" ? Number.POSITIVE_INFINITY : month.limitUsd - month.spentUsd;
			return Math.max(0, Math.min(f.limits.perDayUsd - engine.factories.spentToday(f.id), ofMonth) - engine.factoryReservations.openUsd());
		},
		ask: async (f, system, prompt, maxTokens) => {
			let usd = 0;
			const text = await engine.hub.ask(model(f), system, prompt, "look_back", { maxTokens, spent: (n) => (usd = n) });
			return { text: text ?? '{"suggestions":[]}', usd };
		},
		you: async () => (await engine.github.status()).login,
		project: async (f) => {
			const p = project(f);
			if (!p) return undefined;
			const check = await projectCheck(engine, p.path);
			return { lessons: inWorkshop(p.path) ? "" : readInstructions(p.path, instructionsFile(p.path)), ...(check ? { check } : {}) };
		},
		diff: (f, sha) => engine.github.git(project(f)!.path, ["diff", `${sha}^1`, sha]),
		try: (f, command, signal, commit) => engine.factoryRunner.tryScenario(f.id, command, signal, commit),
		log,
	};
}

/** What you saved that this Mac keeps: a rule with the project's others, a lesson in the project's own file. */
export function take(engine: Engine, factory: string, give: Give): { file?: string } {
	if ("rule" in give) {
		const kept = engine.factories.rulesKept(factory).list;
		// Saved, and the answer got lost: it isn't written twice.
		if (!kept.some((r) => r.text.toLowerCase() === give.rule.text.toLowerCase())) engine.factories.setRule(factory, give.rule);
		void engine.factoryMoves.rulesChanged(factory);
		return {};
	}
	const { path } = engine.projects.get(engine.factories.get(factory).project);
	if (inWorkshop(path)) throw new EngineError("INVALID", "This project's files are in its workshop: ask in a conversation there to add it to AGENTS.md.");
	const file = instructionsFile(path);
	writeFileAtomic(join(path, file), addRules(readInstructions(path, file), [{ text: give.lesson }]).content);
	return { file };
}
