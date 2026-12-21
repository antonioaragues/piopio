/**
 * The engine's `phones.*` methods (docs/spec/57 §5.1, PP16): Settings › Cloud › Phones. The pairing and every check are
 * in phones.ts. A server has no phones of its own: they're paired with a Mac.
 */
import type { Params, Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Phones } from "../phones.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function phonesHandlers(engine: Engine): Handlers<"phones"> {
	const phones = (): Phones => {
		if (!engine.phones) throw new EngineError("INVALID", "Phones are paired with your Mac, not with a server.");
		return engine.phones;
	};
	return {
		"phones.list": async (_params, _call) => ({ phones: engine.phones?.list() ?? [] }) satisfies Result<"phones.list">,
		"phones.pair": async (_params, _call) => {
			if (engine.bridge.status !== "connected") throw new EngineError("ENGINE_UNAVAILABLE", "This Mac isn't reaching your cloud now. Check Settings › Cloud, then try again.");
			return (await phones().startPairing()) satisfies Result<"phones.pair">;
		},
		"phones.cancelPair": async (_params, _call) => {
			await phones().cancelPairing();
			return {} satisfies Result<"phones.cancelPair">;
		},
		"phones.remove": async (params, _call) => (await phones().remove((params as Params<"phones.remove">).id)) satisfies Result<"phones.remove">,
	};
}
