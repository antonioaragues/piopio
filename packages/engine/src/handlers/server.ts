/**
 * The engine's `server.*` methods: what only a Piopio Server answers (docs/spec/33). One handler each; server.ts
 * checks the params against the protocol before calling them.
 */
import { type Params, type Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

/** What the Mac may set on its server: a model provider's key (`provider.<id>.apiKey`, as the Mac names them), nothing else. */
const PROVIDER_KEY = /^provider\.[a-z0-9-]{1,40}\.apiKey$/;

/** Private only, on the server (33 §5): `join`, then `close` once the Mac reached it on the tailnet; `open` undoes it. */
async function privateStep(engine: Engine, p: Params<"server.private">): Promise<Result<"server.private">> {
	const step = engine.options.host?.private;
	if (!engine.hosting || !step) throw new EngineError("INVALID", "Only your server answers this: this engine runs on your Mac.");
	return step(p.step, p.authKey);
}

export function serverHandlers(engine: Engine): Handlers<"server"> {
	return {
		"server.secrets": async (params, _call) => {
			const p = params as Params<"server.secrets">;
			const store = engine.options.host?.secrets;
			if (!engine.hosting || !store) throw new EngineError("INVALID", "Only a Piopio Server keeps secrets this way.");
			const refused = p.secrets.find((s) => !PROVIDER_KEY.test(s.name));
			if (refused) throw new EngineError("INVALID", `A server takes model providers' keys only, not “${refused.name}”.`);
			for (const s of p.secrets) {
				if (s.value === null) await store.delete(s.name);
				else await store.set(s.name, s.value);
				engine.secrets.forget(s.name);
			}
			return { names: store.names().filter((n) => PROVIDER_KEY.test(n)) } satisfies Result<"server.secrets">;
		},
		"server.private": async (params, _call) => privateStep(engine, params as Params<"server.private">),
	};
}
