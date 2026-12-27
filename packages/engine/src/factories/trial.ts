/**
 * A trial's confinement (docs/spec/56 SF21): a real run of one item that can't publish anything. What makes that so,
 * whatever the project's trust, its approval mode or Settings › Permissions say:
 *
 * - **Tools.** Its stations' conversations have only `TRIAL_TOOLS`: files, commands and web search. An allowlist, so a tool
 *   added later isn't in a trial until someone puts it here. No connected apps, MCP servers, browser, computer use,
 *   subagents, automations or `web_fetch` (it reads any site, past the network filter).
 * - **Network.** Filtered (docs/spec/39), or off where the project's is off, though the project is trusted. A site that
 *   isn't on the lists is refused: nobody is asked. SSH has no way out, and ssh-agent is refused.
 * - **Sign-ins.** Commands run signed out (extensions sandbox.ts `signedOut`): no tokens in their environment, no
 *   credential files, no Keychain, and `git push` has no address.
 * - **GitHub.** The runner's `write` refuses a trial (runner.ts), so the engine's own sign-in isn't used for it either.
 *
 * Every command goes through here or through its session's own proxy (sessions.ts, runtimes/build.ts `signedOut`): the stations', the brief's and the
 * project's checks, Setup, Archive, and the ones on the base. Where Piopio's sandbox can't start, a trial doesn't.
 */
import { sandboxUnavailable } from "@piopio/pi-extensions";
import { isCodingAgent } from "../coding-agents.js";
import { NetworkFilter } from "../network-filter.js";
import { projectCommandLine } from "../project-commands.js";
import type { Engine } from "../server.js";
import type { WorktreeHost } from "../worktree-setup.js";
import { inWorkshop } from "../git.js";
import { workshopLaunch } from "../workshop/build.js";
import { modelOf, pricingOf, projectCheck } from "./engine-host.js";
import type { FactoryIntake } from "./intake.js";
import { KIND_IS_CODE, type TrialPlan } from "./model.js";

/** The only tools a trial's stations have. */
export const TRIAL_TOOLS = ["read", "grep", "find", "ls", "bash", "process_list", "process_output", "process_stop", "edit", "write", "todo", "propose_plan", "web_search"] as const;

/** A trial's network: filtered, unless the project's is off already. */
export const trialNetwork = (project: "open" | "filtered" | "off"): "filtered" | "off" => (project === "off" ? "off" : "filtered");

export type TrialHost = { host(repo: string): Promise<WorktreeHost>; close(): void };

/** The engine's own commands of a trial, by project: their confinement, and one proxy each for their filtered network. */
export function trialHost(engine: Engine): TrialHost {
	const filters = new Map<string, NetworkFilter>();
	return {
		close: () => {
			for (const f of filters.values()) f.close();
		},
		async host(repo) {
			let filter = filters.get(repo);
			if (!filter) {
				filter = new NetworkFilter({
					off: () => engine.projects.networkFor(repo) === "off",
					rules: () => engine.projects.rulesFor(repo).filter((r) => r.kind === "host").map((r) => r.pattern),
					// Nobody watches a trial's commands: a site that isn't allowed already is refused.
					ask: async () => "deny",
					addRule: () => {},
				});
				filters.set(repo, filter);
			}
			// On a server it runs in the workshop, which has none of the sign-ins, and its way out is the trial's.
			if (inWorkshop(repo)) return { ...engine.sessions.worktreeHost(), launch: () => workshopLaunch(engine.workshop!, () => filter), network: () => filter };
			// With no proxy, a filtered command reaches only this Mac: less than it should, never more.
			const filterPort = await filter.start().catch(() => undefined);
			const plain = engine.sessions.worktreeHost();
			return {
				...plain,
				commandLine: (command, cwd) => projectCommandLine(command, cwd, { sandbox: true, mode: "auto_edit", network: trialNetwork(engine.projects.networkFor(repo)), ...(filterPort ? { filterPort } : {}), shell: plain.shell, signedOut: true }),
			};
		},
	};
}

/** What a trial of this draft needs, runs and may spend, before you start it. Asks GitHub nothing. */
export async function trialPlan(engine: Engine, intake: FactoryIntake, factoryId: string): Promise<TrialPlan> {
	const factory = engine.factories.get(factoryId);
	const { playbook } = engine.factories.snapshot(factoryId);
	const needs: TrialPlan["needs"] = (await intake.missing(factoryId)).filter((m) => m.what !== "github" && m.what !== "origin");
	const notes: string[] = [];
	const project = engine.projects.list().find((p) => p.id === factory.project);
	const unavailable = project && inWorkshop(project.path) ? undefined : sandboxUnavailable();
	if (unavailable) needs.push({ what: "sandbox", text: `A trial runs only in Piopio's sandbox, and it can't start on this Mac (${unavailable}).` });
	const models: TrialPlan["models"] = [];
	for (const s of playbook.stations.filter((x) => !KIND_IS_CODE[x.kind])) {
		const bound = factory.bind.find((b) => b.station === s.id)?.runtime;
		const ref = bound ? modelOf(bound) : engine.hub.defaultModel;
		models.push({ station: s.name, model: `${ref.provider}/${ref.id}` });
		const why = await modelProblem(engine, ref);
		if (why && !needs.some((n) => n.text === `${s.name}: ${why}` || n.text.endsWith(why))) needs.push({ what: "runtime", text: `${s.name}: ${why}` });
	}
	const left = Math.max(0, factory.limits.perDayUsd - engine.factories.spentToday(factoryId));
	if (left <= 0) needs.push({ what: "budget", text: "Today's budget is spent. It starts again at midnight." });
	const held = engine.hub.budget.holdReason();
	if (held) needs.push({ what: "budget", text: held });
	const check = project && (await projectCheck(engine, project.path));
	const setup = project && engine.projects.scriptsFor(project.path).setup;
	if (project && !check) notes.push("The project has no check command, so only the brief's own commands show whether it works.");
	return { needs, notes, ...(check ? { check } : {}), ...(setup ? { setup } : {}), mostUsd: Math.min(factory.limits.perJobUsd, left), minutes: factory.limits.jobMinutes, models };
}

async function modelProblem(engine: Engine, ref: { provider: string; id: string }): Promise<string | undefined> {
	if (isCodingAgent(ref.provider)) return "it runs on a coding agent, which can't be confined. Pick a model for it in Setup.";
	try {
		await engine.hub.ensureCredential(ref.provider);
		if (ref.provider === "faux") return undefined;
		const model = (await engine.hub.buildRuntime()).getModel(ref.provider, ref.id);
		if (!model) return `${ref.provider}/${ref.id} isn't a model Piopio knows.`;
		if (pricingOf(engine, model as never).kind === "unknown") return `${ref.provider}/${ref.id} has no known price, so it can't be held to a budget. Pick another model for it in Setup.`;
		return undefined;
	} catch (error) {
		return (error as Error).message;
	}
}
