/**
 * The engine's `outside.*` methods (docs/spec/41 §10): Settings › Permissions › Outside agents. server.ts checks the params against
 * the protocol before calling them. `on: "cloud"` (MS3) goes to your connected server's own methods, or to your
 * Cloudflare Worker's owner routes.
 */
import type { MethodName, OutsideStatus, Params, Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

/** Where the Worker serves each method for the owner (packages/cloud's `/v1/outside/…`). */
const WORKER_ROUTES: Partial<Record<MethodName, { method: "GET" | "POST"; path: string }>> = {
	"outside.status": { method: "GET", path: "/status" },
	"outside.enable": { method: "POST", path: "/enable" },
	"outside.grants.update": { method: "POST", path: "/grants/update" },
	"outside.grants.revoke": { method: "POST", path: "/grants/revoke" },
	"outside.grants.activity": { method: "GET", path: "/grants/activity" },
};

export function outsideHandlers(engine: Engine): Handlers<"outside"> {
	/**
	 * The same method on your cloud, with `on` taken off: your server's own method, or your Cloudflare Worker's owner
	 * route for it (the Worker serves agents only, 41 §6.2).
	 */
	const onCloud = async <T>(method: MethodName, params: unknown): Promise<T> => {
		if (!engine.cloud.connected) throw new EngineError("INVALID", "Connect your cloud first, in Settings › Cloud.");
		const { on: _on, ...rest } = params as { on?: string; id?: string };
		if (engine.cloud.kind === "server") return engine.cloud.serverCall<T>(method, rest);
		const route = WORKER_ROUTES[method];
		if (!route) throw new EngineError("INVALID", `${method} isn't available on your Cloudflare cloud.`);
		const query = route.method === "GET" && rest.id ? `?id=${encodeURIComponent(rest.id)}` : "";
		return engine.cloud.workerOutside<T>(route.method, `${route.path}${query}`, route.method === "POST" ? rest : undefined);
	};
	/** Your cloud's status, with the address this Mac reaches it by and whether hosted clients will trust it. */
	const cloudStatus = (status: OutsideStatus): OutsideStatus => {
		const at = engine.cloud.kind === "worker" ? engine.cloud.workerAddress() : engine.cloud.serverAddress();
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
