/**
 * The engine's `outside.*` methods (docs/spec/41 §10): Settings › Permissions › Outside agents. server.ts checks the params against
 * the protocol before calling them. `on: "cloud"` (MS3) goes to your connected server's own methods.
 */
import type { MethodName, OutsideStatus, Params, Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function outsideHandlers(engine: Engine): Handlers<"outside"> {
	/** The same method on your server, with `on` taken off (there it's the server's own). */
	const onCloud = async <T>(method: MethodName, params: unknown): Promise<T> => {
		if (!engine.cloud.connected) throw new EngineError("INVALID", "Connect your server first, in Settings › Cloud.");
		if (engine.cloud.kind !== "server") throw new EngineError("INVALID", "Outside agents on your Cloudflare cloud aren't available yet; they are on your own server.");
		const { on: _on, ...rest } = params as { on?: string };
		return engine.cloud.serverCall<T>(method, rest);
	};
	/** Your server's status, with the address this Mac reaches it by and whether hosted clients will trust it. */
	const cloudStatus = (status: OutsideStatus): OutsideStatus => {
		const at = engine.cloud.serverAddress();
		return { ...status, ...(status.enabled && at ? { url: `${at.url}/mcp`, certificate: at.pinned ? ("pinned" as const) : ("trusted" as const) } : {}) };
	};
	const cloud = (params: unknown) => (params as { on?: string }).on === "cloud";
	return {
		"outside.status": async (params, _call) => (cloud(params) ? cloudStatus(await onCloud<OutsideStatus>("outside.status", params)) : engine.outside.status()) satisfies Result<"outside.status">,
		"outside.enable": async (params, _call) => {
			const p = params as Params<"outside.enable">;
			return (cloud(p) ? cloudStatus(await onCloud<OutsideStatus>("outside.enable", p)) : await engine.outside.enable(p.enabled)) satisfies Result<"outside.enable">;
		},
		"outside.grants.update": async (params, _call) => {
			const p = params as Params<"outside.grants.update">;
			if (cloud(p)) return onCloud<Result<"outside.grants.update">>("outside.grants.update", p);
			return engine.outside.updateGrant(p.id, p.scope) satisfies Result<"outside.grants.update">;
		},
		"outside.grants.activity": async (params, _call) => {
			const p = params as Params<"outside.grants.activity">;
			if (cloud(p)) return onCloud<Result<"outside.grants.activity">>("outside.grants.activity", p);
			return { calls: engine.outside.activity(p.id) } satisfies Result<"outside.grants.activity">;
		},
		"outside.local": async (params, _call) => (await engine.outside.local((params as Params<"outside.local">).client)) satisfies Result<"outside.local">,
		"outside.grants.revoke": async (params, _call) => {
			const p = params as Params<"outside.grants.revoke">;
			if (cloud(p)) await onCloud("outside.grants.revoke", p);
			else await engine.outside.revoke(p.id);
			return {} satisfies Result<"outside.grants.revoke">;
		},
	};
}
