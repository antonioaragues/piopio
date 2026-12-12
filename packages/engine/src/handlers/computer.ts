/**
 * The engine's `computer.*` methods (docs/spec/23 §5, Settings › Computer use), one handler each. server.ts checks the
 * params against the protocol before calling them. A new `computer.*` method in packages/protocol goes here:
 * handlers/index.ts doesn't compile until it has one.
 */
import { type Params } from "@piopio/protocol";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function computerHandlers(engine: Engine): Handlers<"computer"> {
	return {
		"computer.get": async (_params, _call) => engine.computerUse.settings(),
		"computer.set": async (params, _call) => engine.computerUse.set(params as Params<"computer.set">),
		"computer.setApp": async (params, _call) => {
			const p = params as Params<"computer.setApp">;
			return engine.computerUse.setApp(p.id, p.name, p.level);
		},
	};
}
