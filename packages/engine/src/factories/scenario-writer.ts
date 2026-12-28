/**
 * Making a scenario (docs/spec/56 SF11, SF49): a model writes its command from your words, and Piopio runs it on the base
 * so you see what it does before you keep it.
 *
 * The one that writes it reads the project as a trial's station does: Read only, with none of your sign-ins. Its
 * conversation would hold the scenario, so nothing can search it, and it's deleted as soon as it has answered; one a quit
 * left behind goes when Piopio opens.
 */
import { isCodingAgent } from "../coding-agents.js";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import { modelOf, projectCheck, turnOf } from "./engine-host.js";
import type { Factory } from "./model.js";
import { SCENARIO_STATION, writePrompt, writtenScenario, type ScenarioTry } from "./scenarios.js";

const WRITE_MS = 10 * 60_000;

export class ScenarioWriter {
	/** How each factory's last command went, so what's kept carries what Piopio saw, not what a client says it saw. */
	private readonly last = new Map<string, { command: string; tried: ScenarioTry }>();

	constructor(
		private readonly engine: Engine,
		private readonly log: (line: string) => void,
	) {}

	private project(f: Factory) {
		if (!this.engine.factories.runsHere(f.id)) throw new EngineError("BUSY", `${f.name} can't change here now.`);
		const p = this.engine.projects.get(f.project);
		if (p.trust !== "trusted") throw new EngineError("INVALID", `Trust ${p.name} first: a scenario runs its code.`);
		return p;
	}

	async write(f: Factory, o: { happens: string; expected: string }): Promise<{ name?: string; command: string }> {
		const project = this.project(f);
		if (!o.happens.trim() || !o.expected.trim()) throw new EngineError("INVALID", "Say what happens and what should happen.");
		const held = this.engine.hub.budget.holdReason();
		if (held) throw new EngineError("INVALID", held);
		const specify = this.engine.factories.playbooks.get(f.playbook).stations.find((s) => s.kind === "specify")?.id;
		const runtime = f.bind.find((b) => b.station === specify)?.runtime;
		const model = runtime ? modelOf(runtime) : undefined;
		if (isCodingAgent((model ?? this.engine.hub.defaultModel).provider)) throw new EngineError("INVALID", "It's written by Piopio's own agent for now: pick a model for Specify that isn't a coding agent's.");
		const { sessions } = this.engine;
		const ref = await sessions.create({
			kind: "build",
			cwd: project.path,
			title: "Writing a scenario",
			approvalMode: "read_only",
			...(model ? { model } : {}),
			factory: { factory: f.id, job: SCENARIO_STATION, station: SCENARIO_STATION, kind: "specify", trial: true },
		});
		try {
			const check = await projectCheck(this.engine, project.path);
			const turn = await turnOf(await sessions.runtime(ref), ref.id, writePrompt({ ...o, ...(check ? { check } : {}) }), AbortSignal.timeout(WRITE_MS));
			if (turn.error) throw new EngineError("MODEL_ERROR", `It couldn't be written: ${turn.error}`);
			return writtenScenario(turn.text);
		} finally {
			await this.forget(ref.id);
		}
	}

	async try(f: Factory, command: string): Promise<ScenarioTry> {
		this.project(f);
		const tried = await this.engine.factoryRunner.tryScenario(f.id, command, AbortSignal.timeout(2 * WRITE_MS));
		this.last.set(f.id, { command: command.trim(), tried });
		return tried;
	}

	triedAs(factory: string, command: string): ScenarioTry | undefined {
		const last = this.last.get(factory);
		return last?.command === command.trim() ? last.tried : undefined;
	}

	/** What a quit left while one was being written. */
	async clean(): Promise<void> {
		for (const s of this.engine.sessions.list()) if (s.factory?.station === SCENARIO_STATION) await this.forget(s.ref.id);
	}

	private async forget(id: string): Promise<void> {
		await this.engine.sessions.stopSession(id).catch(() => undefined);
		await this.engine.sessions.delete({ kind: "build", id }).catch((error: unknown) => this.log(`The conversation that wrote a scenario: ${(error as Error).message}`));
	}
}
