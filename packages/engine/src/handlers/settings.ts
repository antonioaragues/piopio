/**
 * The engine's `settings.*` methods (docs/spec/03-engine-protocol.md), one handler each. server.ts checks the params
 * against the protocol before calling them. A new `settings.*` method in packages/protocol goes here: handlers/index.ts
 * doesn't compile until it has one.
 */
import { type Params, type Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function settingsHandlers(engine: Engine): Handlers<"settings"> {
	return {
		"settings.get": async (_params, _call) => {
			return engine.settings.get() satisfies Result<"settings.get">;
		},
		"settings.set": async (params, _call) => {
			const p = params as Params<"settings.set">;
			// Off here, one on your server would go on with nobody seeing its gates (docs/spec/56 SF42, SF43).
			const there = p.experimental?.factories === false && !engine.hosting ? engine.factoryMoves.names() : [];
			if (there.length) throw new EngineError("INVALID", `${there.join(", ")} ${there.length === 1 ? "runs" : "run"} on your server. Bring ${there.length === 1 ? "it" : "them"} back to this Mac, then turn factories off.`);
			return engine.settings.set(p) satisfies Result<"settings.set">;
		},
	};
}
