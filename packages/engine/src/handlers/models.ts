/**
 * The engine's `models.*` methods (docs/spec/03-engine-protocol.md), one handler each. server.ts checks the params
 * against the protocol before calling them. A new `models.*` method in packages/protocol goes here: handlers/index.ts
 * doesn't compile until it has one.
 */
import { type Params, type Result } from "@piopio/protocol";
import type { Engine } from "../server.js";
import { DEFAULT_IMAGE_MODEL, shortName } from "../images.js";
import type { Handlers } from "./types.js";

export function modelsHandlers(engine: Engine): Handlers<"models"> {
	return {
		"models.images": async (_params, _call) => {
			const rt = await engine.hub.buildRuntime();
			const models = (await rt.getAvailableOfType("image").catch(() => [])).map((m) => ({ provider: m.provider, id: m.id, name: shortName(m.name), editsImages: m.input.includes("image"), ...(m.cost?.output > 0 ? { outputPerMillionUsd: m.cost.output } : {}) }));
			return { models: models.sort((a, b) => a.name.localeCompare(b.name)), defaultModel: DEFAULT_IMAGE_MODEL } satisfies Result<"models.images">;
		},
		"models.onDevice": async (_params, _call) => {
			return (await engine.hub.onDevice.status()) satisfies Result<"models.onDevice">;
		},
		"models.ping": async (params, _call) => {
			const p = params as Params<"models.ping">;
			return (await engine.hub.ping(p.model)) satisfies Result<"models.ping">;
		},
		"models.list": async (params, _call) => {
			const p = params as Params<"models.list">;
			return { models: await engine.hub.listModels(p.refresh ?? false), defaultModel: engine.hub.defaultModel } satisfies Result<"models.list">;
		},
	};
}
