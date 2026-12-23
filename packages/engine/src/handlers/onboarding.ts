/**
 * The engine's `onboarding.*` methods (docs/spec/54): what the Connect screen shows. server.ts checks the params
 * against the protocol before calling them. A new `onboarding.*` method in packages/protocol goes here:
 * handlers/index.ts doesn't compile until it has one.
 */
import { type Params, type Result } from "@piopio/protocol";
import { newLocalServers } from "../endpoints.js";
import { scanMac, suggestModel } from "../onboarding.js";
import { otherAppsProjects } from "../other-apps.js";
import { claudeCodeNotes, readFacts } from "../what-they-know.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function onboardingHandlers(engine: Engine): Handlers<"onboarding"> {
	return {
		"onboarding.scan": async (params, call) => {
			const p = params as Params<"onboarding.scan">;
			const { parts, problems } = await scanMac(
				{
					agents: () => engine.hub.listAgents(),
					providers: async () => (await engine.hub.listProviders((id) => engine.logins.connecting(id), { agents: false })).filter((x) => x.status !== "not_connected"),
					local: () => newLocalServers(engine.hub.endpoints.list()),
					github: () => engine.github.status(),
				},
				(found) => call.conn.notify("onboarding.found", { scanId: p.scanId, ...found }),
			);
			const models = await engine.hub.listModels().catch(() => []);
			const suggested = suggestModel(models, [...parts.agents, ...parts.providers]);
			return { ...parts, problems, ...(suggested ? { suggested } : {}) } satisfies Result<"onboarding.scan">;
		},
		"onboarding.projects": async (_params, _call) => {
			return { projects: otherAppsProjects() } satisfies Result<"onboarding.projects">;
		},
		"onboarding.notes": async (_params, _call) => {
			return { notes: claudeCodeNotes() } satisfies Result<"onboarding.notes">;
		},
		"onboarding.facts": async (params, _call) => {
			const p = params as Params<"onboarding.facts">;
			const { model } = p;
			return readFacts(p.text, model && ((system, prompt) => engine.hub.ask(model, system, prompt, "onboarding"))) satisfies Promise<Result<"onboarding.facts">>;
		},
	};
}
