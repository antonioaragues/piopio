/**
 * The engine's `trash.*` methods (docs/spec/03-engine-protocol.md): Undo for a hook, a skill or a subagent that went to
 * the Trash. A new `trash.*` method in packages/protocol goes here: handlers/index.ts doesn't compile until it has one.
 */
import { type Params, type Result } from "@piopio/protocol";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function trashHandlers(engine: Engine): Handlers<"trash"> {
	return {
		"trash.restore": async (params, _call) => {
			engine.trash.restore((params as Params<"trash.restore">).id);
			await engine.skillsChanged();
			return {} satisfies Result<"trash.restore">;
		},
	};
}
