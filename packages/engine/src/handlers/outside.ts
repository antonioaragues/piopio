/**
 * The engine's `outside.*` methods (docs/spec/41 §10): Settings › Permissions › Outside agents. server.ts checks the params against
 * the protocol before calling them.
 */
import type { Params, Result } from "@piopio/protocol";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function outsideHandlers(engine: Engine): Handlers<"outside"> {
	return {
		"outside.status": async (_params, _call) => engine.outside.status() satisfies Result<"outside.status">,
		"outside.enable": async (params, _call) => (await engine.outside.enable((params as Params<"outside.enable">).enabled)) satisfies Result<"outside.enable">,
		"outside.grants.update": async (params, _call) => {
			const p = params as Params<"outside.grants.update">;
			return engine.outside.updateGrant(p.id, p.scope) satisfies Result<"outside.grants.update">;
		},
		"outside.grants.activity": async (params, _call) => ({ calls: engine.outside.activity((params as Params<"outside.grants.activity">).id) }) satisfies Result<"outside.grants.activity">,
		"outside.local": async (params, _call) => (await engine.outside.local((params as Params<"outside.local">).client)) satisfies Result<"outside.local">,
		"outside.grants.revoke": async (params, _call) => {
			await engine.outside.revoke((params as Params<"outside.grants.revoke">).id);
			return {} satisfies Result<"outside.grants.revoke">;
		},
	};
}
