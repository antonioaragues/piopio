/**
 * Agents this engine hosts for a Mac, when it runs as a Piopio Server (docs/spec/33 PS0): the methods a Worker's
 * AgentDO answers (`agents.deploy`, `export`, `retire`, `definition`, `status`), answered with the engine's own
 * agents. An agent that arrives is unpacked as one that comes back to the Mac does (`Agents.unpackAgent`), and one
 * that leaves is packed as one going up does (`Agents.packAgent`): one code for both directions, on both sides.
 *
 * Everything else the Mac asks of a hosted agent (its conversations, runs, Run now, pause, approvals, Undo, the
 * Inbox, memory) is the engine's own method, as it is on the Mac.
 */
import type { ContainerRef, Params, Result } from "@piopio/protocol";
import { validate, type AgentDefinition } from "@piopio/runtime";
import { EngineError } from "../models.js";
import type { Agents } from "./agents.js";
import type { CatalogEntry } from "./catalog-entry.js";

export interface HostedHost {
	readonly agents: Agents;
	/** Deletes the agent here: its conversations, folder, memory and automations. */
	remove(ref: ContainerRef): Promise<void>;
	/** After it left: what else of it the host keeps goes too (its browser profile's sign-ins). */
	retired?(id: string): Promise<void> | void;
}

const ownAgent = (ref: ContainerRef): string => {
	if (ref.kind !== "agent") throw new EngineError("INVALID", "Only agents are hosted here.");
	return ref.id;
};

export class HostedAgents {
	constructor(private readonly host: HostedHost) {}

	/** For `GET /v1/agents`: the agents hosted here, as the Worker's registry lists them. */
	list(): { id: string; name: string; avatar?: string; deployedAt: string }[] {
		return [...this.host.agents.entries()]
			.filter((e) => e.ref.kind === "agent" && e.hosted)
			.map((e) => ({ id: e.ref.id, name: e.title, ...(e.agent?.avatar ? { avatar: e.agent.avatar } : {}), deployedAt: e.hosted!.deployedAt }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}

	private entry(id: string): CatalogEntry {
		const entry = this.host.agents.entryOf(id);
		if (!entry?.hosted) throw new EngineError("NOT_FOUND", "This agent isn't hosted here: it moved back to the Mac, or never came.");
		return entry;
	}

	/**
	 * The Mac sends an agent here (a move: it brings memory, reminders or its bot, or isn't here yet), or a change to
	 * one that's here (its definition alone). A change from a copy older than the agent's own latest change here is
	 * refused (CONFLICT), as the Worker refuses it.
	 */
	async deploy(p: Params<"agents.deploy">): Promise<Result<"agents.deploy">> {
		const id = ownAgent(p.ref);
		const definition = p.definition as AgentDefinition;
		const errors = validate(definition);
		if (errors.length) throw new EngineError("INVALID", `The definition doesn't validate: ${errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);
		if (definition.id !== id) throw new EngineError("INVALID", `This is agent ${id}, not ${definition.id}.`);
		const agents = this.host.agents;
		const existing = this.host.agents.entryOf(id);
		if (existing && existing.ref.kind !== "agent") throw new EngineError("INVALID", `${id} is something else here.`);
		const hosted = existing?.hosted;
		if (hosted && p.baseRevision !== undefined && hosted.changedBy === "cloud" && hosted.revision > p.baseRevision) {
			throw new EngineError("CONFLICT", `${existing!.title} changed itself in your cloud since (${hosted.message ?? "a change"}). Its definition on the Mac is being updated; make your change again.`);
		}
		const move = !existing || Boolean(p.memory?.length || p.reminders?.length || p.telegram || p.slack);
		const deployedAt = new Date().toISOString();
		const lines: string[] = [];
		if (move) {
			if (!existing) await agents.adoptAgent(id, definition, p.instructions);
			const unpacked = await agents.unpackAgent(id, p, "Arrived from the Mac");
			// The Mac says what moved in its own words; only memory is counted here, as the Worker does.
			lines.push(...unpacked.lines.filter((l) => l.startsWith("Memory:")));
		} else {
			// A change to its definition: its schedules here are automations already, and stay.
			const next = structuredClone(definition);
			delete next.schedules;
			delete next.heartbeat;
			delete next.triggers;
			const saved = await agents.asMac(id, () => agents.saveAgent({ kind: "agent", id }, next, p.instructions, "Changed on the Mac"));
			if (!saved.saved && saved.errors.length) throw new EngineError("INVALID", saved.errors.map((e) => e.message).join(" "));
		}
		const entry = this.host.agents.entryOf(id)!;
		entry.hosted = { deployedAt: move ? deployedAt : (hosted?.deployedAt ?? deployedAt), revision: (hosted?.revision ?? 0) + 1, changedBy: "mac" };
		agents.touched(entry);
		// Open it now, so its automations, reminders and bot run without anyone writing to it first.
		await agents.open(id);
		return { deployedAt: entry.hosted.deployedAt, lines, revision: entry.hosted.revision };
	}

	/** Everything the Mac needs to run it again, read only: a failed save on the Mac loses nothing here. */
	async export(p: Params<"agents.export">): Promise<Result<"agents.export">> {
		const id = ownAgent(p.ref);
		this.entry(id);
		const pack = await this.host.agents.packAgent(id);
		// What watches something here (a folder on this server) can't run on the Mac as it is: it goes back off.
		const parked = pack.parked.length ? ` (${pack.parked.length} that watch something here stay behind)` : "";
		if (parked) this.host.agents.log(`Hosting: ${id} goes back to the Mac${parked}.`);
		const conversations = await this.host.agents.carryOut(id);
		return { definition: pack.definition, instructions: pack.instructions, memory: pack.memory, reminders: pack.reminders, ...(pack.telegram ? { telegram: pack.telegram } : {}), ...(pack.slack ? { slack: pack.slack } : {}), conversations };
	}

	/** It went back to the Mac: it stops here and its data is deleted. */
	async retire(p: Params<"agents.retire">): Promise<Result<"agents.retire">> {
		const id = ownAgent(p.ref);
		const entry = this.entry(id);
		const agents = this.host.agents;
		await agents.forgetBot(id);
		// Its automations and memory go with it (deleting a conversation doesn't touch automations).
		agents.clearPacked(id, await agents.packAgent(id));
		await this.host.remove(entry.ref);
		await this.host.retired?.(id);
		return {};
	}

	/** The definition as it is here, with the change that made it (the agent's own, or the Mac's). */
	async definition(p: Params<"agents.definition">): Promise<Result<"agents.definition">> {
		const id = ownAgent(p.ref);
		const entry = this.entry(id);
		const { definition, instructions } = this.host.agents.agentDefinition(id);
		const h = entry.hosted!;
		return { definition, instructions, revision: h.revision, changedBy: h.changedBy, ...(h.message ? { message: h.message } : {}) };
	}

	/** Paused, spend, the Inbox, what fires next, and the definition's revision (the catalog's status, from here). */
	async status(p: Params<"agents.status">): Promise<Result<"agents.status">> {
		const id = ownAgent(p.ref);
		const entry = this.entry(id);
		const status = await this.host.agents.liveStatus(id);
		return { ...status, definitionRevision: entry.hosted!.revision };
	}
}
