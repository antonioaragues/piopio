/**
 * The engine's `memory.*` methods (docs/spec/03-engine-protocol.md), one handler each. server.ts checks the params
 * against the protocol before calling them. A new `memory.*` method in packages/protocol goes here: handlers/index.ts
 * doesn't compile until it has one.
 */
import { join } from "node:path";
import { existsSync, statSync } from "node:fs";
import { type Params, type Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import { ABOUT_ME_BANK } from "../about-me.js";
import { exportMemory } from "../memory.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";
import { CLOUD_MEMORY, memoryMethods } from "@piopio/runtime";

/**
 * The provider a memory view names, as this engine keeps it: on a Piopio Server, a hosted agent's memory (`cloud` to
 * the Mac) is its built-in one.
 */
const providerFor = (engine: Engine, name: string) => engine.memory.get(engine.hosting && name === CLOUD_MEMORY ? "builtin" : name);

/** A provider that can't do what was asked says so as an invalid request. */
const invalid = (error: unknown): never => {
	throw new EngineError("INVALID", error instanceof Error ? error.message : String(error));
};

export function memoryHandlers(engine: Engine): Handlers<"memory"> {
	return {
		// An agent's memory views: the built-in provider here, or the agent's own in your cloud (`cloud`, 30 §13).
		"memory.list": async (params, _call) => {
			const p = params as Params<"memory.list">;
			if (p.provider === CLOUD_MEMORY && !engine.hosting) return engine.sessions.agents.cloudMemory("memory.list", p);
			return memoryMethods.list(providerFor(engine, p.provider), p) satisfies Promise<Result<"memory.list">>;
		},
		"memory.add": async (params, _call) => {
			const p = params as Params<"memory.add">;
			if (p.provider === CLOUD_MEMORY && !engine.hosting) return engine.sessions.agents.cloudMemory("memory.add", p);
			return memoryMethods.add(providerFor(engine, p.provider), p);
		},
		"memory.forget": async (params, _call) => {
			const p = params as Params<"memory.forget">;
			if (p.provider === CLOUD_MEMORY && !engine.hosting) return engine.sessions.agents.cloudMemory("memory.forget", p);
			return memoryMethods.forget(providerFor(engine, p.provider), p).catch(invalid);
		},
		"memory.update": async (params, _call) => {
			const p = params as Params<"memory.update">;
			if (p.provider === CLOUD_MEMORY && !engine.hosting) return engine.sessions.agents.cloudMemory("memory.update", p);
			return memoryMethods.update(providerFor(engine, p.provider), p).catch(invalid);
		},
		"memory.tools": async (params, _call) => {
			const p = params as Params<"memory.tools">;
			if (!p.server === !p.url) throw new EngineError("INVALID", "Give an MCP server's name or a URL.");
			return { tools: await engine.memory.tools(p) } satisfies Result<"memory.tools">;
		},
		"memory.status": async (_params, _call) => {
			return (await engine.memory.status()) satisfies Result<"memory.status">;
		},
		"memory.banks": async (_params, _call) => {
			const owners = engine.sessions.agents.memoryOwners();
			const labels = new Map(owners.agents.flatMap((a) => a.partitions.map((p) => [p.bank, { label: p.label, agent: a }] as const)));
			const banks = engine.memory.builtin.banks().map((b) => {
				const owner = labels.get(b.bank);
				const area = b.bank === ABOUT_ME_BANK ? "about-me" : owner ? "agent" : "other";
				return {
					...b,
					label: b.bank === ABOUT_ME_BANK ? "About me" : (owner?.label ?? b.bank),
					area,
					...(owner ? { agent: { id: owner.agent.id, name: owner.agent.name, ...(owner.agent.avatar ? { avatar: owner.agent.avatar } : {}), learns: owner.agent.learns } } : {}),
				};
			});
			const bytes = ["memory.db", "memory.db-wal"].reduce((n, f) => n + (existsSync(join(engine.options.paths.home, f)) ? statSync(join(engine.options.paths.home, f)).size : 0), 0);
			return { banks, agents: owners.agents.map(({ partitions: _p, ...a }) => a), bytes } satisfies Result<"memory.banks">;
		},
		"memory.history": async (params, _call) => {
			const p = params as Params<"memory.history">;
			if (p.provider === CLOUD_MEMORY && !engine.hosting) return engine.sessions.agents.cloudMemory("memory.history", p);
			return memoryMethods.history(providerFor(engine, p.provider), p) satisfies Promise<Result<"memory.history">>;
		},
		"memory.export": async (params, _call) => {
			const p = params as Params<"memory.export">;
			return exportMemory(engine.memory.builtin, p.folder, (bank) => (bank === ABOUT_ME_BANK ? "About me" : bank)) satisfies Result<"memory.export">;
		},
		"memory.wipe": async (params, _call) => {
			const p = params as Params<"memory.wipe">;
			return { records: engine.memory.builtin.wipe(p.bank === "*" ? undefined : p.bank) } satisfies Result<"memory.wipe">;
		},
		"memory.reindex": async (_params, _call) => {
			return { pending: engine.memory.reindex() } satisfies Result<"memory.reindex">;
		},
		"memory.setLearning": async (params, _call) => {
			const p = params as Params<"memory.setLearning">;
			await engine.sessions.agents.setLearning(p.ref, p.learn);
			return {} satisfies Result<"memory.setLearning">;
		},
		"memory.recall": async (params, _call) => {
			const p = params as Params<"memory.recall">;
			if (p.provider === CLOUD_MEMORY && !engine.hosting) return engine.sessions.agents.cloudMemory("memory.recall", p);
			return memoryMethods.recall(providerFor(engine, p.provider), p) satisfies Promise<Result<"memory.recall">>;
		},
	};
}
