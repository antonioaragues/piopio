/**
 * The engine's `decisions.*` methods (docs/spec/57 §5.5): everything that waits for you, and your answers. The rules
 * (the hash, the first answer counts, a note where it's needed) are in decisions.ts.
 */
import type { Params, Result } from "@piopio/protocol";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function decisionsHandlers(engine: Engine): Handlers<"decisions"> {
	return {
		"decisions.list": async (_params, _call) => ({ decisions: await engine.decisions.current() }) satisfies Result<"decisions.list">,
		"decisions.get": async (params, _call) => {
			const p = params as Params<"decisions.get">;
			const decision = await engine.decisions.get(p.id);
			return (decision ? { decision } : {}) satisfies Result<"decisions.get">;
		},
		"decisions.revise": async (params, _call) => (await engine.decisions.revise(params as Params<"decisions.revise">)) satisfies Result<"decisions.revise">,
		"decisions.answer": async (params, _call) => {
			const p = params as Params<"decisions.answer">;
			return (await engine.decisions.answer(p)) satisfies Result<"decisions.answer">;
		},
	};
}
