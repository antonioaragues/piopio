/**
 * The memory views' methods (`memory.list`, `add`, `forget`, `update`, `history`, `recall`) over one provider, for
 * every host that keeps an agent's memory: the Mac's engine, and the cloud's object for a cloud agent (30 §13's memory
 * gap, closed 2026-12-12). The engine routes `provider: "cloud"` to the agent's object, which answers with these.
 */
import type { Params, Result } from "@piopio/protocol";
import type { MemoryProvider } from "./provider.js";

export const memoryMethods = {
	async list(provider: MemoryProvider, p: Params<"memory.list">): Promise<Result<"memory.list">> {
		if (!provider.list || !provider.capabilities.list) return { records: [], limited: true };
		if (p.query?.trim()) {
			const hits = await provider.recall([p.bank], p.query, { budgetTokens: 20_000, limit: 100, ...(p.kinds ? { kinds: p.kinds as never } : {}) });
			return { records: hits.map(({ bank: _b, tags: _t, confidence: _c, score: _s, ...r }) => r), limited: false };
		}
		const page = await provider.list(p.bank, { ...(p.cursor ? { cursor: p.cursor } : {}), ...(p.kinds ? { kinds: p.kinds as never } : {}), ...(p.includeEnded ? { includeEnded: true } : {}) } as never);
		return { records: page.records.map(({ bank: _b, tags: _t, confidence: _c, ...r }) => r), ...(page.cursor ? { cursor: page.cursor } : {}), limited: false };
	},
	async add(provider: MemoryProvider, p: Params<"memory.add">): Promise<Result<"memory.add">> {
		await provider.retain(p.bank, { content: p.text, kind: "fact", createdBy: "user", ...(p.replaces ? { replaces: p.replaces } : {}) });
		return {};
	},
	async forget(provider: MemoryProvider, p: Params<"memory.forget">): Promise<Result<"memory.forget">> {
		if (!provider.forget) throw new Error("This memory provider can't forget from here.");
		// Forget in Settings › Memory or an agent's memory: gone, history included (About me keeps its own Undo).
		await provider.forget(p.bank, p.id, "user", { purge: true });
		return {};
	},
	async update(provider: MemoryProvider, p: Params<"memory.update">): Promise<Result<"memory.update">> {
		if (!provider.update) throw new Error("This memory provider can't edit from here.");
		await provider.update(p.bank, p.id, { ...(p.text !== undefined ? { text: p.text } : {}), ...(p.pinned !== undefined ? { pinned: p.pinned } : {}) }, "user");
		return {};
	},
	async history(provider: MemoryProvider, p: Params<"memory.history">): Promise<Result<"memory.history">> {
		const events = provider.history ? await provider.history(p.bank, { limit: p.limit ?? 200 }) : [];
		return { events: events.map((e) => ({ id: e.id, at: e.at, action: e.action, recordId: e.recordId, text: e.text, by: e.by })) };
	},
	async recall(provider: MemoryProvider, p: Params<"memory.recall">): Promise<Result<"memory.recall">> {
		const hits = await provider.recall([p.bank], p.query, { budgetTokens: 2000 });
		return { hits: hits.map((h) => ({ id: h.id, text: h.text, score: h.score, ...(h.at ? { at: h.at } : {}) })) };
	},
};

/** The memory methods a host answers for one agent's banks (`<agent id>/…`). */
export const AGENT_MEMORY_METHODS = ["memory.list", "memory.add", "memory.forget", "memory.update", "memory.history", "memory.recall"] as const;
export type AgentMemoryMethod = (typeof AGENT_MEMORY_METHODS)[number];

/** The provider name an agent's memory views use when its memory is kept in your cloud. */
export const CLOUD_MEMORY = "cloud";
