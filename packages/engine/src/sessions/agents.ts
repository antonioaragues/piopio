/**
 * Agents (docs/spec/06-agents): making one from a template, its definition and Setup, its conversations and runs, its
 * Inbox, memory and trace, agents consulting each other, and moving one to your cloud and back (docs/spec/30 K1).
 * An agent is a catalog entry of kind "agent" whose definition lives in its folder; its runtime is AgentRuntime, which
 * Sessions opens (`host.agent`). Everything this needs from the conversations and the engine comes through
 * `AgentsHost`, which Sessions implements.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { CarriedConversation, CloudMemory, ContainerRef, ModelRef, MoveCheck, Params, Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Runtime } from "../runtimes/runtime.js";
import { AgentRuntime } from "../runtimes/agent.js";
import { describeAgentChange } from "../agent-change.js";
import { alwaysLabel, applySelfChange, placeKey, carriedNotes, type SelfChange, type AgentMemoryMethod, CLOUD_MEMORY, type Envelope, type PeerLog, newDefinition, modelOf, nextFire, validate, TEMPLATES, type AgentDefinition, type DefinitionError, type Watch } from "@piopio/runtime";
import { exportTranscript } from "../export.js";
import type { ConsultBridge } from "../consult.js";
import { systemZone, type Automation } from "../automations/model.js";
import { CloudAgentView, type CloudLink } from "../cloud.js";
import { Channels } from "../channels/manager.js";
import type { CatalogEntry, KeptSlack } from "./catalog-entry.js";
import type { Sessions } from "../sessions.js";

export interface AgentsHost {
	get(id: string): CatalogEntry | undefined;
	has(id: string): boolean;
	set(id: string, entry: CatalogEntry): void;
	all(): Iterable<CatalogEntry>;
	entry(ref: ContainerRef): CatalogEntry;
	/** The agent's runtime, opened if it isn't (an error for a cloud agent). */
	agent(ref: ContainerRef): Promise<AgentRuntime>;
	/** Runtimes open now, by conversation id; `forgetOpen` drops one (it was closed or moved). */
	isOpen(id: string): boolean;
	opened(id: string): Promise<Runtime> | undefined;
	forgetOpen(id: string): void;
	/** Entries changed: write the catalog; `changed` tells clients about one. */
	save(): void;
	changed(entry: CatalogEntry): void;
	log(line: string): void;
	/** Piopio's data folder. */
	home(): string;
	defaultModel(): ModelRef;
	getModel(provider: string, id: string): unknown;
	onInbox(change: Parameters<NonNullable<Sessions["onInbox"]>>[0]): void;
	onAutomationsMigrated(lines: string[]): void;
	askTimeoutMs(): number | undefined;
	// The engine's services, set after Sessions is made (each may be missing in tests).
	agentHost(): Sessions["agentHost"];
	automations(): Sessions["automations"];
	channels(): Sessions["channels"];
	watchers(): Sessions["watchers"];
	secrets(): Sessions["secrets"];
	cloud(): Sessions["cloud"];
}

/**
 * An agent's definition as your cloud gets it. One with no time zone of its own follows the machine's, and up there
 * that's UTC: its quiet hours, daily limits and new reminders would shift. So it goes with this Mac's, `filled`.
 */
function withZone(definition: AgentDefinition): { definition: AgentDefinition; filled?: string } {
	if (definition.timezone) return { definition };
	const filled = systemZone();
	return { definition: { ...definition, timezone: filled }, filled };
}

/** The other way: the zone `withZone` filled in goes, so here it follows this Mac's again. */
function withoutZone(definition: AgentDefinition, filled: string | undefined): AgentDefinition {
	if (!filled || definition.timezone !== filled) return definition;
	const { timezone: _filled, ...rest } = definition;
	return rest;
}

/** Takes Slack out of a definition that goes where it isn't: what it had, for when it's back. */
function withoutSlack(def: AgentDefinition): KeptSlack | undefined {
	if (!def.channels?.slack) return undefined;
	const { slack: entry, ...channels } = def.channels;
	const kept: KeptSlack = { entry, people: {}, preferred: [] };
	def.channels = channels;
	for (const c of def.contacts) {
		if (c.preferred === "slack") {
			kept.preferred.push(c.id);
			c.preferred = channels.telegram && c.channels?.telegram ? "telegram" : "inapp";
		}
		if (!c.channels?.slack) continue;
		const { slack, ...rest } = c.channels;
		kept.people[c.id] = slack;
		c.channels = rest;
	}
	return kept;
}

/** The other way: Slack as it was, for the people it still has. */
function withSlack(def: AgentDefinition, kept: KeptSlack): void {
	def.channels = { ...def.channels, slack: kept.entry };
	for (const c of def.contacts) {
		const person = kept.people[c.id];
		if (person) c.channels = { ...c.channels, slack: person };
		if (person && kept.preferred.includes(c.id)) c.preferred = "slack";
	}
}

/** An agent packed to go elsewhere (`packAgent`): what `agents.deploy` sends, with what stays behind. */
export type AgentPack = {
	definition: AgentDefinition;
	instructions: string;
	memory: CloudMemory[];
	reminders: { id: string; prompt: string; at: number; tz?: string; deliverTo?: string; createdAt: string; by: string }[];
	telegram?: { token: string };
	/** Its Slack app's two keys. */
	slack?: { bot: string; app: string; cursor?: string };
	/** Automations that can't go (they watch something here, or are off): kept to come back with it. */
	parked: Automation[];
	/** What it says about moving, in lines. */
	lines: string[];
	/** Its automations here, by id (removed once the pack arrived). */
	automations: string[];
};

export class Agents {
	/** Each agent's last valid definition, as the runtime uses it. */
	private readonly definitions = new Map<string, { definition: AgentDefinition; instructions: string }>();
	/** A cloud agent's open conversations, by `<agent>|<conversation>`. */
	private readonly cloudViews = new Map<string, Promise<CloudAgentView>>();

	constructor(private readonly host: AgentsHost) {}

	/** Agent folders and memory: an error if the engine didn't set them up. */
	private get services(): NonNullable<ReturnType<AgentsHost["agentHost"]>> {
		const services = this.host.agentHost();
		if (!services) throw new EngineError("INTERNAL", "Agents aren't set up in this engine.");
		return services;
	}

	/** A conversation left the catalog: its definition goes from the cache. */
	forget(id: string): void {
		this.definitions.delete(id);
	}

	// ── Agents (docs/spec/06-agents) ──

	/** A new local agent from a template (or from scratch): its folder, its git repo, its catalog entry. */
	async createAgent(params: { name: string; template?: string; avatar?: string; model?: ModelRef; owner?: string; instructions?: string; schedule?: string | null }): Promise<ContainerRef> {
		const name = params.name.trim();
		if (!name) throw new EngineError("INVALID", "The agent needs a name.");
		if (params.template && !TEMPLATES.some((t) => t.id === params.template)) throw new EngineError("INVALID", `No template “${params.template}”.`);
		const id = `agt_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
		const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent";
		const model = params.model ?? this.host.defaultModel();
		const folder = this.services.files.folderFor(slug);
		// Nothing said yet (no template, no instructions): it interviews the owner and sets itself up (docs/spec/19 S2).
		const interview = !params.template && !params.instructions?.trim();
		const made = newDefinition({ id, slug: basename(folder), name, owner: params.owner?.trim() || "Owner", model: model.provider === "openrouter" ? model.id : `${model.provider}:${model.id}`, ...(params.template ? { template: params.template } : {}), ...(params.avatar ? { avatar: params.avatar } : {}), ...(params.instructions !== undefined ? { instructions: params.instructions } : {}), ...(params.schedule !== undefined ? { schedule: params.schedule } : {}), ...(interview ? { interview: true } : {}) });
		// A template's schedule is an automation the agent runs (docs/spec/27 AU2), not part of who it is.
		const scheduled = this.host.automations() && made.definition.schedules?.length ? (await import("../automations/migrate.js")).fromAgent({ id, name, definition: made.definition }, { reminders: [], watches: [], runs: [] }, Date.now()).automations : [];
		if (this.host.automations()) delete made.definition.schedules;
		await this.services.files.create(folder, made);
		this.definitions.set(id, made);
		const now = new Date().toISOString();
		const entry: CatalogEntry = { ref: { kind: "agent", id }, title: name, createdAt: now, updatedAt: now, file: join(this.host.home(), "agents", `${id}.sqlite`), agentFolder: folder };
		mkdirSync(dirname(entry.file!), { recursive: true });
		this.setAgentInfo(entry, made.definition);
		this.host.set(id, entry);
		this.host.save();
		this.host.changed(entry);
		if (scheduled.length) this.host.automations()!.adopt(scheduled.map((a) => ({ ...a, fresh: true })), []);
		if (interview) {
			const owner = made.definition.contacts[0]!.name;
			const hi = owner && owner !== "Owner" ? `Hi ${owner}!` : "Hi!";
			// "What should I do for you?" with three ideas to tap (docs/spec/21 D4, design 5a); or their own words.
			await (await this.host.agent(entry.ref)).greet(`${hi} What should I do for you? Pick an idea, or tell me in your own words.`, [
				"Every morning, tell me what's ahead",
				"Watch my email and warn me about bills",
				"Keep a shared list for the family",
			]);
		}
		return entry.ref;
	}

	/** `set_up` from the agent itself (docs/spec/19 S2): saved like an edit, and the interview ends once it has instructions. */
	async updateAgentSelf(id: string, change: SelfChange) {
		const { definition, instructions } = this.agentDefinition(id);
		const next = applySelfChange(definition, instructions, change);
		const result = await this.saveAgent({ kind: "agent", id }, next.definition, next.instructions, next.message);
		if (!result.saved && result.errors.length) throw new Error(result.errors.map((e) => e.message).join(" "));
		return next.previous;
	}

	/** The definition as it is on disk, its errors and history. */
	async getAgent(ref: ContainerRef): Promise<{ definition: unknown; instructions: string; folder: string; errors: DefinitionError[]; history: { commit: string; at: string; message: string }[] }> {
		const entry = this.host.entry({ kind: "agent", id: ref.id });
		const folder = entry.agentFolder!;
		let definition: unknown;
		let instructions = "";
		let errors: DefinitionError[];
		try {
			const read = this.services.files.read(folder);
			definition = read.definition;
			instructions = read.instructions;
			errors = this.validateAgent(definition, ref.id);
		} catch (error) {
			definition = this.definitions.get(ref.id)?.definition ?? {};
			errors = [{ path: "/", message: `agent.json can't be read: ${(error as Error).message}` }];
		}
		return { definition, instructions, folder, errors, history: await this.services.files.history(folder) };
	}

	/** Validates; with no errors, writes, commits and reconfigures the running agent. */
	async saveAgent(ref: ContainerRef, definition: unknown, instructions: string, message?: string): Promise<{ errors: DefinitionError[]; saved: boolean }> {
		const entry = this.host.entry({ kind: "agent", id: ref.id });
		const def = definition as AgentDefinition;
		const errors = this.validateAgent(definition, ref.id);
		if (!errors.length && def.id !== ref.id) errors.push({ path: "/id", message: "The id can't change." });
		if (errors.length) return { errors, saved: false };
		// History's line: what this save changed, unless the caller said (ux-ui audit 2026-12-12: every save read the same).
		if (!message?.trim()) {
			let before: { definition: AgentDefinition; instructions: string } | undefined;
			try {
				before = this.agentDefinition(ref.id);
			} catch {
				before = undefined;
			}
			message = describeAgentChange(before, { definition: def, instructions });
		}
		if (entry.cloud) {
			// It runs in your cloud: the change goes up as data first (its schedules there stay unless this one has some),
			// and is kept here once the cloud took it. Refused when the agent changed itself up there since this Mac's
			// copy: that change is read in, and nothing of this edit is saved.
			let revision: number | undefined;
			const zoned = withZone(def);
			try {
				revision = (await this.cloudLink().call(ref.id, "agents.deploy", { ref: { kind: "agent", id: ref.id }, definition: zoned.definition, instructions, ...(entry.cloud.revision !== undefined ? { baseRevision: entry.cloud.revision } : {}) })).revision;
			} catch (error) {
				if (error instanceof EngineError && error.code === "CONFLICT") await this.pullCloudDefinition(ref.id).catch(() => undefined);
				throw error;
			}
			const saved = await this.services.files.save(entry.agentFolder!, { definition: def, instructions }, message);
			this.definitions.set(ref.id, { definition: def, instructions });
			entry.title = def.name;
			this.setAgentInfo(entry, def);
			entry.updatedAt = new Date().toISOString();
			const { timezone: _before, ...cloud } = entry.cloud;
			entry.cloud = { ...cloud, ...(revision !== undefined ? { revision } : {}), ...(zoned.filled ? { timezone: zoned.filled } : {}) };
			this.host.save();
			this.host.changed(entry);
			return { errors: [], saved };
		}
		const saved = await this.services.files.save(entry.agentFolder!, { definition: def, instructions }, message);
		const toolsBefore = this.definitions.get(ref.id)?.definition.tools;
		this.definitions.set(ref.id, { definition: def, instructions });
		entry.title = def.name;
		this.setAgentInfo(entry, def);
		entry.updatedAt = new Date().toISOString();
		// Hosted for a Mac (a Piopio Server): a change that isn't the Mac's is the agent's own, which the Mac reads in.
		if (entry.hosted && !this.macEditing.has(ref.id)) entry.hosted = { ...entry.hosted, revision: entry.hosted.revision + 1, changedBy: "cloud", message: message };
		this.host.save();
		this.host.changed(entry);
		if (this.host.isOpen(ref.id)) await (await this.host.agent(ref)).reconfigure();
		// Tools switched on or off: a note in the owner's chat, so the agent stops going by what it said before.
		if (toolsBefore && JSON.stringify(toolsBefore) !== JSON.stringify(def.tools)) await (await this.host.agent(ref)).core.switchesChanged(toolsBefore).catch((error: unknown) => this.host.log(`Agents: couldn't note ${def.name}'s tool change: ${(error as Error).message}`));
		// Schedules, a heartbeat or webhook triggers written into the definition become its automations (docs/spec/27);
		// opening the agent hands them over.
		if (this.host.automations() && (def.schedules?.length || def.heartbeat || def.triggers?.length)) {
			if (this.host.isOpen(ref.id)) await this.handOverToAutomations(ref.id, await this.host.agent(ref));
			else await this.host.agent(ref);
		}
		await this.host.channels()?.sync();
		return { errors: [], saved };
	}

	async agentConversations(ref: ContainerRef) {
		if (this.host.get(ref.id)?.cloud) return (await this.cloudLink().call(ref.id, "agents.conversations", { ref: { kind: "agent", id: ref.id } })).people;
		const def = this.agentDefinition(ref.id).definition;
		const runtime = await this.host.agent(ref);
		const people = await runtime.people();
		const humans = def.contacts.map((c) => {
			const p = people.find((x) => x.contactId === c.id);
			return { contactId: c.id, name: c.name, role: c.role, conversationId: `person:${c.id}`, started: p?.started ?? false, ...(p?.lastAt ? { lastAt: p.lastAt } : {}), ...(p?.preview ? { preview: p.preview } : {}) };
		});
		const agents = (await runtime.peers()).map((a) => ({ contactId: `agent:${a.id}`, name: a.name, role: "agent" as const, conversationId: `agent:${a.id}`, started: true, ...(a.lastAt ? { lastAt: a.lastAt } : {}), ...(a.preview ? { preview: a.preview } : {}) }));
		// The channels it has answered in, to read what was said there.
		const places = (def.channels?.slack?.places ?? []).flatMap((place) => {
			const p = people.find((x) => x.contactId === placeKey("slack", place.id));
			return p?.started ? [{ ...p, name: place.name, role: "place" as const, conversationId: `person:${p.contactId}` }] : [];
		});
		return [...humans, ...places, ...agents];
	}

	/** Runs, held messages and what fires next (the Runs tab). */
	async agentRuns(ref: ContainerRef) {
		if (this.host.get(ref.id)?.cloud) return this.cloudLink().call(ref.id, "agents.runs", { ref: { kind: "agent", id: ref.id } });
		const { runs, outbox, upcoming } = await (await this.host.agent(ref)).runs();
		const iso = (t: number) => new Date(t).toISOString();
		// A schedule the runtime hasn't armed yet has no next time: it comes from its cron (Home, the agent page).
		const schedules = (() => {
			try {
				return this.agentDefinition(ref.id).definition.schedules ?? [];
			} catch {
				return [];
			}
		})();
		for (const u of upcoming) {
			if (u.next || u.kind !== "schedule") continue;
			const s = schedules.find((x) => x.id === u.id);
			try {
				if (s) u.next = nextFire(s.cron, s.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone, Date.now());
			} catch {
				// a cron that never fires
			}
		}
		return {
			runs: runs.map(({ conversationId: _c, deliverTo: _d, ...r }) => r),
			outbox: outbox.map((o) => ({ id: o.id, to: o.to, text: o.text, notBefore: iso(o.notBefore), reason: o.reason })),
			upcoming: upcoming.map((u) => ({ id: u.id, kind: u.kind, label: u.label, ...(u.next ? { next: iso(u.next) } : {}), ...(u.cron ? { cron: u.cron } : {}) })),
		};
	}

	/**
	 * An agent's schedules, heartbeat and webhook triggers (its definition), and the reminders and watches it set itself,
	 * become automations it runs (docs/spec/27 §6), once. The definition keeps a copy beside it as it was.
	 */
	async handOverToAutomations(id: string, agent: AgentRuntime): Promise<void> {
		const automations = this.host.automations();
		if (!automations) return;
		const { definition } = this.agentDefinition(id);
		const fromDefinition = Boolean(definition.schedules?.length || definition.heartbeat || definition.triggers?.length);
		const legacy = await agent.handOver();
		if (!fromDefinition && !legacy.reminders.length && !legacy.watches.length) return;
		const { fromAgent } = await import("../automations/migrate.js");
		const migrated = fromAgent({ id, name: definition.name, definition }, legacy, Date.now());
		automations.adopt(migrated.automations, migrated.runs);
		if (fromDefinition) {
			// Written here, not through saveAgent: this runs while the agent opens, and saveAgent would wait for it.
			const entry = this.host.entry({ kind: "agent", id });
			const { instructions } = this.agentDefinition(id);
			const next = structuredClone(definition);
			delete next.schedules;
			delete next.heartbeat;
			delete next.triggers;
			if (entry.agentFolder) {
				writeFileSync(join(entry.agentFolder, "definition.before-27.json"), JSON.stringify(definition, null, "\t"));
				await this.services.files.save(entry.agentFolder, { definition: next, instructions }, "Schedules became automations");
			}
			this.definitions.set(id, { definition: next, instructions });
			this.setAgentInfo(entry, next);
			this.host.save();
			this.host.changed(entry);
			await agent.reconfigure();
		}
		this.host.onAutomationsMigrated(migrated.lines);
	}

	/** After the Mac slept: every open agent runs what fell due meanwhile. */
	async woke(): Promise<void> {
		for (const entry of [...this.host.all()].filter((e) => e.ref.kind === "agent" && !e.cloud && this.host.isOpen(e.ref.id))) {
			await this.host
				.agent(entry.ref)
				.then((agent) => agent.woke())
				.catch((error: unknown) => this.host.log(`Agent ${entry.title}: couldn't catch up after sleep: ${(error as Error).message}`));
		}
	}

	/** Opens every agent, so their schedules, reminders and held messages run while the app is closed (06 §6). */
	async startAgents(log: (line: string) => void): Promise<void> {
		for (const entry of [...this.host.all()].filter((e) => e.ref.kind === "agent" && !e.cloud)) {
			await this.host.agent(entry.ref).catch((error: unknown) => log(`Agent ${entry.title}: couldn't start: ${(error as Error).message}`));
			await this.agentStatus(entry);
		}
		await this.host.channels()?.sync().catch((error: unknown) => log(`Channels: ${(error as Error).message}`));
		await this.host.watchers()?.sync().catch((error: unknown) => log(`Routines: ${(error as Error).message}`));
	}

	/** Every open agent's event routines (watchers.ts). */
	async agentWatches(): Promise<{ agentId: string; watches: Watch[] }[]> {
		const out = [];
		for (const entry of [...this.host.all()].filter((e) => e.ref.kind === "agent" && this.host.isOpen(e.ref.id))) {
			out.push({ agentId: entry.ref.id, watches: await (await this.host.agent(entry.ref)).watches() });
		}
		return out;
	}

	/** Local agents and their definitions (channels). */
	agentList(): { id: string; name: string; definition: AgentDefinition }[] {
		return [...this.host.all()]
			.filter((e) => e.ref.kind === "agent")
			.flatMap((e) => {
				try {
					return [{ id: e.ref.id, name: e.title, definition: this.agentDefinition(e.ref.id).definition }];
				} catch {
					return [];
				}
			});
	}

	// ── Your cloud (docs/spec/30 K1) ──

	isCloud(id: string): boolean {
		return Boolean(this.host.get(id)?.cloud);
	}

	/** Whether a cloud agent can be on Slack where it is: on your server, and not yet on Cloudflare (63 CN-3). */
	async cloudTakesSlack(id: string): Promise<boolean> {
		return (await this.cloudLink().agent(id).hello()).capabilities.tools?.includes("slack") ?? false;
	}

	/** Approvals already announced from the cloud, by agent (so each notifies once). */
	private cloudApprovals = new Map<string, Set<string>>();

	/**
	 * A cloud agent's status into the catalog (paused, spend, Inbox, next run), as `agentStatus` does for the Mac's,
	 * and a notification for each approval it asks for. The engine calls it every minute and after anything you do to it.
	 */
	async refreshCloudAgent(id: string): Promise<void> {
		const entry = this.host.get(id);
		const cloud = this.host.cloud();
		if (!entry?.cloud || !entry.agent || !cloud?.connected) return;
		const ref: ContainerRef = { kind: "agent", id };
		const read = await cloud.call(id, "agents.status", { ref }).catch(() => undefined);
		if (!read || !this.host.get(id)?.cloud) return;
		const { definitionRevision, ...status } = read;
		// It changed its own definition up there (its set-up, a Telegram pairing): kept in its folder here too.
		if (definitionRevision !== undefined && definitionRevision > (entry.cloud.revision ?? 0)) await this.pullCloudDefinition(id).catch((error: unknown) => this.host.log(`Cloud: couldn't read ${entry.title}'s definition: ${(error as Error).message}`));
		const changed = JSON.stringify(status) !== JSON.stringify(entry.agent.status);
		entry.agent.status = status;
		if (changed) {
			this.host.save();
			this.host.changed(entry);
		}
		let fresh: { approvalId: string; title: string } | undefined;
		if (status.inbox > 0) {
			const inbox = await cloud.call(id, "inbox.list", {}).catch(() => undefined);
			const seen = this.cloudApprovals.get(id) ?? new Set<string>();
			for (const item of (inbox?.items ?? []).filter((i) => i.agent.id === id)) {
				const a = item.approval;
				if (!a || a.status !== "pending" || seen.has(a.approvalId)) continue;
				seen.add(a.approvalId);
				fresh ??= { approvalId: a.approvalId, title: a.title };
			}
			this.cloudApprovals.set(id, seen);
		}
		this.host.onInbox({ count: this.inboxCount(), ...(fresh ? { approval: { agent: ref, agentName: entry.title, ...fresh } } : {}) });
	}

	/**
	 * The cloud agent's definition as it is up there, kept in its folder when it's newer than this Mac's copy: a change
	 * it made itself is saved with its own line in the history ("In your cloud: Set itself up").
	 */
	async pullCloudDefinition(id: string): Promise<boolean> {
		const entry = this.host.get(id);
		if (!entry?.cloud) return false;
		const up = await this.cloudLink().call(id, "agents.definition", { ref: { kind: "agent", id } });
		if (up.revision <= (entry.cloud.revision ?? 0)) return false;
		const def = withoutZone(up.definition as AgentDefinition, entry.cloud.timezone);
		// Its shape only: its model may be one only the cloud reaches, as the move up already saved it.
		const errors = validate(def);
		if (errors.length) throw new EngineError("INVALID", `its definition up there doesn't validate here: ${errors[0]!.message}`);
		const current = this.agentDefinition(id);
		if (JSON.stringify(current.definition) !== JSON.stringify(def) || current.instructions !== up.instructions) {
			await this.services.files.save(entry.agentFolder!, { definition: def, instructions: up.instructions }, up.changedBy === "cloud" ? `In your cloud: ${up.message ?? "it changed itself"}` : "From your cloud");
			this.definitions.set(id, { definition: def, instructions: up.instructions });
			entry.title = def.name;
			this.setAgentInfo(entry, def);
			entry.updatedAt = new Date().toISOString();
		}
		entry.cloud = { ...entry.cloud, revision: up.revision };
		this.host.save();
		this.host.changed(entry);
		return true;
	}

	/** Every cloud agent's status (the engine's minute tick). */
	async refreshCloudAgents(): Promise<void> {
		for (const entry of [...this.host.all()].filter((e) => e.ref.kind === "agent" && e.cloud)) await this.refreshCloudAgent(entry.ref.id).catch(() => undefined);
	}

	/** Calls a cloud agent's object, then reads its status again (Run now, pause, an approval, Undo). */
	async cloudAgentCall<M extends "agents.runNow" | "agents.pause" | "agents.decide" | "agents.undo">(id: string, method: M, params: Params<M>): Promise<Result<M>> {
		const result = await this.cloudLink().call(id, method, params);
		await this.refreshCloudAgent(id);
		return result;
	}

	private cloudLink(): CloudLink {
		const cloud = this.host.cloud();
		if (!cloud?.connected) throw new EngineError("INVALID", "No cloud is connected. Connect one in Settings › Cloud.");
		return cloud;
	}

	/** A cloud agent's conversation, opened through its socket (one per conversation, shared by subscribers). */
	cloudView(ref: ContainerRef): Promise<CloudAgentView> {
		const key = `${ref.id}|${ref.conversationId ?? ""}`;
		let view = this.cloudViews.get(key);
		if (!view) {
			view = CloudAgentView.open(this.cloudLink(), ref);
			view.catch(() => this.cloudViews.delete(key));
			this.cloudViews.set(key, view);
		}
		return view;
	}

	private async closeCloudViews(id: string): Promise<void> {
		for (const [key, view] of [...this.cloudViews]) {
			if (!key.startsWith(`${id}|`)) continue;
			this.cloudViews.delete(key);
			await (await view.catch(() => undefined))?.close();
		}
	}

	/** Moves an agent to your cloud or back to this Mac (docs/spec/30 §3.2). What moved, in lines. */
	async moveAgent(ref: ContainerRef, to: "cloud" | "local"): Promise<string[]> {
		const cloud = this.cloudLink();
		const entry = this.host.entry({ kind: "agent", id: ref.id });
		if (to === "cloud") {
			if (entry.cloud) throw new EngineError("INVALID", `${entry.title} already runs in your cloud.`);
			return this.moveUp(entry, cloud);
		}
		if (!entry.cloud) throw new EngineError("INVALID", `${entry.title} already runs on this Mac.`);
		return this.moveDown(entry, cloud);
	}

	/**
	 * Before it moves (docs/spec/30 §3.2): what it depends on and how each part fares where it's going, so its question
	 * says it before anything moves. `apps`: the apps connected on this Mac, and those connected for the cloud (none
	 * known when the cloud is your server, which connects its own). Nothing moves.
	 */
	async moveReview(ref: ContainerRef, to: "cloud" | "local", apps: MoveApps = { mac: [], cloud: [] }): Promise<MoveCheck[]> {
		const entry = this.host.entry({ kind: "agent", id: ref.id });
		const { definition } = this.agentDefinition(ref.id);
		if (to === "local") {
			const mac = entry.cloud?.model?.mac;
			return [
				{ status: "ready", text: "Its memory and automations come back; its conversations in the cloud are saved as text in its folder." },
				...(mac ? [{ status: "ready" as const, text: `Its model goes back to ${modelOf(mac).modelId}, the one it used on this Mac.` }] : []),
				{ status: "limited", text: "It stops while your Mac sleeps or is off." },
			];
		}
		const hello = await this.cloudLink().agent(ref.id).hello();
		const there = new Set<string>(hello.capabilities.tools ?? []);
		const tools = definition.tools;
		const checks: MoveCheck[] = [];
		const ready = (text: string) => checks.push({ status: "ready", text });
		const limited = (text: string) => checks.push({ status: "limited", text });

		const provider = definition.memory?.provider ?? "builtin";
		if (provider === "builtin") ready("Its instructions and memory");
		else limited(`Its instructions go, but its memory is in ${provider}, which the cloud can't reach yet: there it starts with none.`);

		const model = cloudModel(definition.models.default, hello.capabilities.models, "would");
		if (model.line) limited(model.line);
		else ready(`Its model, ${modelOf(definition.models.default).modelId}`);

		const sorted = this.sortAutomations(ref.id, entry.title);
		const goes = sorted.schedules.length + sorted.reminders.length;
		if (goes) ready(goes === 1 ? "Its automation at a time" : `Its ${goes} automations at a time`);
		for (const line of sorted.lines.filter((l) => !l.startsWith("Automations:"))) limited(line);

		if (definition.channels?.telegram) ready("Telegram");
		if (definition.channels?.slack) {
			if (there.has("slack")) ready("Slack");
			else limited("Slack stays on this Mac: your cloud needs an update for it. Click Update in Settings › Cloud first.");
		}
		if (definition.channels?.whatsapp) limited("WhatsApp stays on this Mac: the cloud can't reach it yet.");

		if (tools.builtin.some((t) => t === "web_search" || t === "web_fetch")) {
			if (there.has("web")) ready("Searching the web and reading pages");
			else limited("Searching the web and reading pages: not there yet.");
		}

		// Connected apps: every agent has those connected where it runs, so the cloud needs its own sign-in.
		if (apps.mac.length) {
			for (const app of apps.mac) {
				if (!there.has("apps") || apps.cloud === "elsewhere") limited(`${app.name} stays on this Mac for now: connect it on your server to use it there.`);
				else if (apps.cloud.includes(app.connector)) ready(app.name);
				else if (app.forCloud) checks.push({ status: "setup", text: `${app.name} isn't connected for your cloud yet.`, connect: app.connector });
				else limited(`${app.name} stays on this Mac: the cloud can't use it yet.`);
			}
		}

		const apple = [...(tools.apple ?? []).map((a) => a[0]!.toUpperCase() + a.slice(1)), ...(tools.shortcuts?.length ? ["Shortcuts"] : [])];
		if (apple.length) {
			const named = apple.length === 1 ? apple[0]! : `${apple.slice(0, -1).join(", ")} and ${apple.at(-1)}`;
			if (there.has("mac-apps")) checks.push({ status: "mac", text: `${named}: through your Mac, while it's on.` });
			else limited(`${named}: not there; they need this Mac.`);
		}
		if (tools.browser) {
			if (!there.has("browser")) limited("Its browser stays on this Mac: the cloud has none yet.");
			else if (tools.browser.profile === "yours") limited("Its browser goes, without your sign-ins on this Mac: it signs in again there.");
			else ready("Its browser");
		}
		if (tools.builtin.includes("files") && !there.has("files")) limited("Keeping the files you send it works only on this Mac.");
		if (tools.computer && !there.has("computer")) limited("Using your Mac's apps (computer use) stays on this Mac.");
		return checks;
	}

	/**
	 * Its automations, sorted for going elsewhere: at a time, as schedules and one-off reminders, which go; the ones
	 * that watch something here (a folder, your email, a URL) or are off, `parked`, which stay, said in `lines`.
	 */
	private sortAutomations(id: string, title: string): { schedules: NonNullable<AgentDefinition["schedules"]>; reminders: AgentPack["reminders"]; parked: Automation[]; lines: string[]; mine: Automation[] } {
		const lines: string[] = [];
		const mine = this.host.automations()?.list().filter((a) => a.runsAs === id) ?? [];
		const schedules: NonNullable<AgentDefinition["schedules"]> = [];
		const reminders: AgentPack["reminders"] = [];
		const parked: Automation[] = [];
		for (const a of mine) {
			if (a.on === "time" && a.enabled && a.cron) schedules.push({ id: a.id.toLowerCase().replace(/[^a-z0-9_-]/g, "") || "schedule", cron: a.cron, ...(a.tz ? { tz: a.tz } : {}), prompt: a.prompt, ...(a.deliverTo ? { deliverTo: a.deliverTo } : {}) });
			else if (a.on === "time" && a.enabled && a.at !== undefined) reminders.push({ id: a.id, prompt: a.prompt, at: a.at, ...(a.tz ? { tz: a.tz } : {}), ...(a.deliverTo ? { deliverTo: a.deliverTo } : {}), createdAt: a.createdAt, by: a.by === "you" ? "owner" : a.by });
			else {
				parked.push(a);
				lines.push(a.on === "time" ? `“${a.name}” is off, so it stays on this Mac.` : `“${a.name}” watches ${a.on === "folder" ? "a folder" : a.on === "email" ? "your email" : "a URL"} on this Mac, so it stays here, off, until ${title} comes back.`);
			}
		}
		if (schedules.length || reminders.length) lines.push(`Automations: ${schedules.length + reminders.length} now run in the cloud.`);
		return { schedules, reminders, parked, lines, mine };
	}

	/**
	 * Everything an agent is, to send it elsewhere (your cloud, or from a server back to the Mac), read only: its
	 * definition with its automations at a time as schedules, its one-off reminders, its memory from the built-in
	 * provider, its Telegram bot's token. Automations that watch something here (a folder, your email, a URL) or are
	 * off can't go: they're `parked`, kept to come back with it.
	 */
	async packAgent(id: string): Promise<AgentPack> {
		const entry = this.host.entry({ kind: "agent", id });
		const { definition, instructions } = this.agentDefinition(id);
		const def = structuredClone(definition);
		const { schedules, reminders, parked, lines, mine } = this.sortAutomations(id, entry.title);
		def.schedules = schedules;

		// Memory, from the built-in provider (the others aren't reachable from elsewhere yet).
		const provider = def.memory?.provider ?? "builtin";
		const memory: CloudMemory[] = [];
		const prefix = `${id}/`;
		const builtin = this.services.memory.builtin;
		if (provider === "builtin") {
			for (const { bank } of builtin.banks().filter((b) => b.bank.startsWith(prefix))) {
				let cursor: string | undefined;
				do {
					const page = await builtin.list(bank, { limit: 200, ...(cursor ? { cursor } : {}) });
					for (const r of page.records) if (!r.endedAt) memory.push({ partition: bank.slice(prefix.length), text: r.text, kind: r.kind, createdBy: r.createdBy, at: r.at, ...(r.tags?.length ? { tags: r.tags } : {}), ...(r.pinned ? { pinned: true } : {}) });
					cursor = page.cursor;
				} while (cursor);
			}
		} else lines.push(`Its memory is in ${provider}, which the cloud can't reach yet: there it starts with none.`);

		const bot = def.channels?.telegram?.bot;
		const token = bot?.startsWith("secret:") ? await this.host.secrets()?.get(bot.slice("secret:".length), `Telegram for ${entry.title}`) : undefined;
		const keys = def.channels?.slack;
		const [slackBot, slackApp] = keys ? await Promise.all([keys.bot, keys.app].map((ref) => this.host.secrets()?.get(ref.slice("secret:".length), `Slack for ${entry.title}`))) : [];
		const cursor = this.host.channels()?.slackCursor(id);
		const slack = slackBot && slackApp ? { bot: slackBot, app: slackApp, ...(cursor ? { cursor } : {}) } : undefined;
		return { definition: def, instructions, memory, reminders, ...(token ? { telegram: { token } } : {}), ...(slack ? { slack } : {}), parked, lines, automations: mine.map((a) => a.id) };
	}

	/** After a pack went elsewhere: its automations and memory leave this engine. */
	clearPacked(id: string, pack: AgentPack): void {
		for (const a of pack.automations) this.host.automations()?.remove(a);
		const builtin = this.services.memory.builtin;
		if ((pack.definition.memory?.provider ?? "builtin") === "builtin") for (const { bank } of builtin.banks().filter((b) => b.bank.startsWith(`${id}/`))) builtin.wipe(bank);
	}

	/**
	 * An agent that arrives (back from your cloud, or on a server from the Mac): its definition saved in its folder
	 * without schedules, which become automations here with its reminders (27's migration) and any `parked` ones; its
	 * memory kept; its Telegram bot's token in this engine's secrets. The catalog entry must exist.
	 */
	async unpackAgent(id: string, pack: { definition: unknown; instructions: string; memory?: CloudMemory[]; reminders?: unknown[]; telegram?: { token: string }; slack?: { bot: string; app: string; cursor?: string } }, message: string, parked: Automation[] = []): Promise<{ definition: AgentDefinition; lines: string[] }> {
		const entry = this.host.entry({ kind: "agent", id });
		const arrived = pack.definition as AgentDefinition;
		const lines: string[] = [];
		const { fromAgent } = await import("../automations/migrate.js");
		const migrated = fromAgent({ id, name: arrived.name, definition: arrived }, { reminders: (pack.reminders ?? []) as never[], watches: [], runs: [] }, Date.now());
		const next = structuredClone(arrived);
		delete next.schedules;
		delete next.heartbeat;
		delete next.triggers;
		const secrets = this.host.secrets();
		if (pack.telegram && secrets) {
			const name = Channels.secretName("telegram", id);
			await secrets.set(name, pack.telegram.token);
			next.channels = { ...next.channels, telegram: { ...next.channels?.telegram, bot: `secret:${name}` } };
		}
		if (pack.slack && next.channels?.slack && secrets) {
			const [bot, app] = [Channels.secretName("slack", id, "bot"), Channels.secretName("slack", id, "app")];
			await secrets.set(bot, pack.slack.bot);
			await secrets.set(app, pack.slack.app);
			next.channels.slack = { ...next.channels.slack, bot: `secret:${bot}`, app: `secret:${app}` };
			if (pack.slack.cursor) this.host.channels()?.slackFrom(id, pack.slack.cursor);
		}
		await this.services.files.save(entry.agentFolder!, { definition: next, instructions: pack.instructions }, message);
		this.definitions.set(id, { definition: next, instructions: pack.instructions });

		const memory = pack.memory ?? [];
		if ((next.memory?.provider ?? "builtin") === "builtin") {
			const builtin = this.services.memory.builtin;
			for (const r of memory) await builtin.retain(`${id}/${r.partition}`, { content: r.text, kind: r.kind as never, createdBy: r.createdBy, at: r.at, ...(r.tags ? { tags: r.tags } : {}), ...(r.pinned ? { pinned: true } : {}) });
			if (memory.length) lines.push(`Memory: ${memory.length} ${memory.length === 1 ? "record" : "records"}.`);
		}
		const automations = this.host.automations();
		if (automations && (migrated.automations.length || parked.length)) {
			automations.adopt([...migrated.automations, ...parked], []);
			lines.push(`Automations: ${migrated.automations.length + parked.length} run on this Mac again.`);
		}
		return { definition: next, lines };
	}

	private async moveUp(entry: CatalogEntry, cloud: CloudLink): Promise<string[]> {
		const id = entry.ref.id;
		const ref: ContainerRef = { kind: "agent", id };
		const local = await this.host.agent(ref);
		if (local.snapshot().state.status === "running" || (await local.runs()).runs.some((r) => r.status === "running")) throw new EngineError("BUSY", `${entry.title} is working. Move it when it's done.`);
		const { definition, instructions } = this.agentDefinition(id);
		const def = structuredClone(definition);
		const lines: string[] = [];

		// Its model: the cloud reaches API-key providers through OpenRouter; anything else needs this Mac.
		const socket = cloud.agent(id);
		const hello = await socket.hello();
		const chosen = cloudModel(def.models.default, hello.capabilities.models, "does");
		def.models.default = chosen.model;
		if (chosen.line) lines.push(chosen.line);

		// Its automations at a time, memory and Telegram bot go with it; what watches something here stays, off.
		const pack = await this.packAgent(id);
		pack.definition.models.default = def.models.default;
		const zoned = withZone(pack.definition);
		lines.push(...pack.lines);
		const { memory, reminders, parked } = pack;
		const token = pack.telegram?.token;

		// Slack: a cloud that has it gets the keys. One from before it did, or without keys to send, gets a definition that doesn't name it, and it waits here.
		const takesSlack = hello.capabilities.tools?.includes("slack") ?? false;
		const goes = takesSlack && Boolean(pack.slack);
		const slack = goes ? undefined : withoutSlack(zoned.definition);
		if (slack && takesSlack) lines.push("Slack stays on this Mac: its keys couldn't be read.");
		// One place listens at a time (63 §5.2). What it read until then goes along.
		await this.host.channels()?.hold(id);
		const read = this.host.channels()?.slackCursor(id);
		const deployed = await cloud
			.call(id, "agents.deploy", { ref, definition: zoned.definition, instructions, memory, reminders, ...(token ? { telegram: { token } } : {}), ...(goes && pack.slack ? { slack: { ...pack.slack, ...(read ? { cursor: read } : {}) } } : {}) })
			.catch(async (error: unknown) => {
				await this.host.channels()?.release(id);
				throw error;
			});
		lines.push(...deployed.lines.filter((l) => !l.startsWith("Reminders:")));

		// Up there now: nothing of it runs here.
		this.clearPacked(id, pack);
		this.host.forgetOpen(id);
		await local.close();
		if (def.models.default !== definition.models.default || slack) {
			const next = { ...structuredClone(definition), models: { ...definition.models, default: def.models.default } };
			withoutSlack(next);
			await this.services.files.save(entry.agentFolder!, { definition: next, instructions }, slack ? "Moved to the cloud, without Slack" : "Moved to the cloud: a model it can use there");
			this.definitions.set(id, { definition: next, instructions });
		}
		// The model it had here, to have again when it comes back (the folder says the one it uses up there).
		const model = def.models.default !== definition.models.default ? { mac: definition.models.default, cloud: def.models.default } : undefined;
		entry.cloud = { deployedAt: deployed.deployedAt, ...(parked.length ? { parked } : {}), ...(deployed.revision !== undefined ? { revision: deployed.revision } : {}), ...(model ? { model } : {}), ...(slack ? { slack } : {}), ...(zoned.filled ? { timezone: zoned.filled } : {}) };
		this.setAgentInfo(entry, this.agentDefinition(id).definition);
		this.host.save();
		this.host.changed(entry);
		await this.host.channels()?.release(id);
		await this.refreshCloudAgent(id);
		return [`${entry.title} runs in your cloud now: it keeps going with your Mac off.`, ...lines];
	}

	private async moveDown(entry: CatalogEntry, cloud: CloudLink): Promise<string[]> {
		const id = entry.ref.id;
		const ref: ContainerRef = { kind: "agent", id };
		const exported = await cloud.call(id, "agents.export", { ref });
		const lines: string[] = [];
		const since = entry.cloud?.deployedAt ?? new Date().toISOString();

		// Its conversations up there join the Mac's once it's open here (below). A Worker from before they travelled
		// sends none: those are kept as text in its folder, as they were.
		const people = exported.conversations ? [] : await this.agentConversations(ref).catch(() => []);
		const kept: string[] = [];
		for (const person of people.filter((p) => p.started)) {
			const view = await this.cloudView({ ...ref, conversationId: person.conversationId }).catch(() => undefined);
			const items = view?.snapshot().items ?? [];
			if (!items.length) continue;
			const file = exportTranscript(`${entry.title} with ${person.name} (cloud)`, items, "markdown", { what: "conversation", speaker: entry.title });
			const dir = join(entry.agentFolder!, "cloud-conversations");
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, `${new Date().toISOString().slice(0, 10)} ${file.filename}`), file.content);
			kept.push(person.name);
		}
		if (kept.length) lines.push(`Its conversations in the cloud (with ${kept.join(", ")}) are saved as text in its folder, under cloud-conversations.`);

		// The definition as the cloud had it; its schedules and reminders become automations here again, with the ones
		// parked here while it was up there.
		// Its own model again, unless someone chose another one for it while it was up there.
		const model = entry.cloud?.model;
		const arrived = withoutZone(exported.definition as AgentDefinition, entry.cloud?.timezone);
		if (model && arrived.models?.default === model.cloud) {
			arrived.models = { ...arrived.models, default: model.mac };
			lines.push(`Its model is ${modelOf(model.mac).modelId} again, the one it used on this Mac.`);
		}
		if (entry.cloud?.slack) withSlack(arrived, entry.cloud.slack);
		const unpacked = await this.unpackAgent(id, { ...exported, definition: arrived }, "Moved back from the cloud", entry.cloud?.parked ?? []);
		lines.push(...unpacked.lines);
		const next = unpacked.definition;

		await cloud.call(id, "agents.retire", { ref });
		this.cloudApprovals.delete(id);
		await this.closeCloudViews(id);
		cloud.drop(id);
		delete entry.cloud;
		this.setAgentInfo(entry, next);
		this.host.save();
		this.host.changed(entry);
		const local = await this.host.agent(ref);
		if (exported.conversations?.length) lines.push(await this.carryIn(entry, local, exported.conversations, since, cloud.kind));
		await this.host.channels()?.sync();
		return [`${entry.title} runs on this Mac again: it stops while your Mac sleeps or is off.`, ...lines];
	}

	/**
	 * What people said to it up there, into their conversations here between two notes (docs/spec/30 §3.2). Its data
	 * up there is gone by now: if writing fails, the conversations are kept in its folder as they came, and the line says so.
	 */
	private async carryIn(entry: CatalogEntry, local: AgentRuntime, conversations: CarriedConversation[], since: string, place: "worker" | "server"): Promise<string> {
		try {
			const took = await local.core.carryIn(conversations, carriedNotes(entry.title, place === "server" ? "server" : "cloud"), since);
			return took ? `Its conversations up there are in its chat${took > 1 ? "s" : ""} here, after a note that says where they happened.` : "";
		} catch (error) {
			this.host.log(`Agents: couldn't bring ${entry.title}'s conversations back: ${(error as Error).message}`);
			const dir = join(entry.agentFolder!, "cloud-conversations");
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, `${new Date().toISOString().slice(0, 10)} conversations.json`), JSON.stringify(conversations, null, "\t"));
			return "Its conversations up there couldn't join its chat here: they're saved in its folder, under cloud-conversations.";
		}
	}

	/** Each person's conversation with it here, to go with it (your server, when it goes back to the Mac). */
	async carryOut(id: string): Promise<CarriedConversation[]> {
		return (await this.host.agent({ kind: "agent", id })).core.carryOut();
	}

	/** Changes an agent's definition in code (channels pairing), saved like an edit. */
	async changeAgent(id: string, change: (def: AgentDefinition) => void, message: string): Promise<void> {
		const { definition, instructions } = this.agentDefinition(id);
		const next = structuredClone(definition);
		change(next);
		const result = await this.saveAgent({ kind: "agent", id }, next, instructions, message);
		if (!result.saved && result.errors.length) throw new EngineError("INVALID", result.errors.map((e) => e.message).join(" "));
	}

	/** Your agents, for drafts that suggest them (docs/spec/21 D7). */
	consultAgents() {
		return this.consultBridge().agents();
	}

	/** Answers your conversations wait for (docs/spec/21 D6), by request id. */
	private readonly consulting = new Map<string, (reply: Envelope) => void>();

	/** Your agents, asked from a conversation: each answers in its conversation with Piopio. */
	consultBridge(): ConsultBridge {
		return {
			agents: () =>
				[...this.host.all()].flatMap((e) => {
					if (e.ref.kind !== "agent") return [];
					try {
						const def = this.agentDefinition(e.ref.id).definition;
						return def.interview ? [] : [{ id: e.ref.id, name: def.name, ...(def.description ? { description: def.description } : {}) }];
					} catch {
						return [];
					}
				}),
			ask: async (agentId, message, from) => {
				const def = this.agentDefinition(agentId).definition;
				const requestId = `amsg_${randomUUID().slice(0, 12)}`;
				const envelope: Envelope = {
					id: requestId,
					mode: "ask",
					from: { id: "piopio", name: "Piopio" },
					to: { id: agentId, name: def.name },
					text: `For the user, from their conversation “${from}”:\n\n${message}`,
					traceId: `tr_${randomUUID().slice(0, 12)}`,
					hop: 1,
					requestId,
					at: new Date().toISOString(),
				};
				let timer: ReturnType<typeof setTimeout> | undefined;
				const answer = new Promise<Envelope | undefined>((resolve) => {
					this.consulting.set(requestId, resolve);
					timer = setTimeout(() => resolve(undefined), this.host.askTimeoutMs() ?? 10 * 60_000);
				});
				try {
					await (await this.host.agent({ kind: "agent", id: agentId })).core.peers.receive(envelope);
					const reply = await answer;
					// Why it couldn't answer, for whoever asked: a failed call, not an answer.
					if (reply?.failed) throw new EngineError("MODEL_ERROR", reply.text);
					return reply?.text;
				} finally {
					clearTimeout(timer);
					this.consulting.delete(requestId);
				}
			},
		};
	}

	/** Agents reaching each other in this engine (06 §7 AA7): who they are, delivery, a trace's cost, shared memory. */
	peerHost() {
		const agents = () => [...this.host.all()].filter((e) => e.ref.kind === "agent");
		const defOf = (id: string) => {
			try {
				return this.agentDefinition(id).definition;
			} catch {
				return undefined;
			}
		};
		return {
			directory: async () =>
				agents().flatMap((e) => {
					const def = defOf(e.ref.id);
					return def ? [{ id: def.id, slug: def.slug, name: def.name, ...(def.acceptFrom ? { acceptFrom: def.acceptFrom } : {}) }] : [];
				}),
			deliver: async (to: string, envelope: Envelope) => {
				// An answer to one of your conversations (consultBridge).
				if (to === "piopio" && envelope.mode === "reply") {
					this.consulting.get(envelope.requestId ?? "")?.(envelope);
					return;
				}
				if (this.host.get(to)?.ref.kind !== "agent") throw new Error("No such agent.");
				await (await this.host.agent({ kind: "agent", id: to })).core.peers.receive(envelope);
			},
			traceCost: async (traceId: string) => (await this.traceLogs(traceId)).reduce((n, l) => n + (l.costUsd ?? 0), 0),
			sharedBanks: async (agentId: string) => {
				const me = defOf(agentId);
				return agents().flatMap((e) => {
					const share = defOf(e.ref.id)?.shareMemory;
					const parts = share?.[agentId] ?? (me ? share?.[me.slug] : undefined) ?? [];
					return e.ref.id === agentId ? [] : parts.map((p) => `${e.ref.id}/${p}`);
				});
			},
		};
	}

	/** A trace's messages from every agent's log: the receiver's entry (with its answer and cost) wins. */
	private async traceLogs(traceId: string): Promise<PeerLog[]> {
		const byId = new Map<string, PeerLog>();
		for (const entry of [...this.host.all()].filter((e) => e.ref.kind === "agent")) {
			const runtime = await this.host.agent(entry.ref).catch(() => undefined);
			for (const l of (await runtime?.core.peers.logs()) ?? []) {
				if (l.traceId !== traceId) continue;
				const had = byId.get(l.id);
				if (!had || l.side === "in") byId.set(l.id, had && l.side === "in" ? { ...had, ...l, reply: l.reply ?? had.reply } : l);
			}
		}
		return [...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
	}

	/** The trace view (AA5). */
	async agentTrace(traceId: string) {
		const logs = await this.traceLogs(traceId);
		if (!logs.length) throw new EngineError("NOT_FOUND", "No such trace.");
		return {
			traceId,
			costUsd: logs.reduce((n, l) => n + (l.costUsd ?? 0), 0),
			hops: logs
				.filter((l) => l.mode !== "reply")
				.map((l) => ({ id: l.id, ...(l.parent ? { parent: l.parent } : {}), hop: l.hop, mode: l.mode, from: l.from, to: l.to, text: l.text, ...(l.reply ? { reply: l.reply } : {}), at: l.at, status: l.status, ...(l.costUsd !== undefined ? { costUsd: l.costUsd } : {}), ...(l.error ? { error: l.error } : {}) })),
		};
	}

	/** Pause, spend and the Inbox count, from the running agent into the catalog (sidebar, header, badges). */
	async agentStatus(entry: CatalogEntry): Promise<void> {
		const runtime = await this.host.opened(entry.ref.id)?.catch(() => undefined);
		if (!(runtime instanceof AgentRuntime) || !entry.agent) return;
		const safety = await runtime.core.safety.status().catch(() => undefined);
		if (!safety || !this.host.has(entry.ref.id)) return;
		// What fires next (the sidebar's "Next run tomorrow 7:00").
		const next = (await runtime.runs().catch(() => undefined))?.upcoming.map((u) => u.next).filter((n): n is number => typeof n === "number").sort((a, b) => a - b)[0];
		const status = { ...safety, ...(next && !safety.paused ? { nextRun: new Date(next).toISOString() } : {}) };
		const changed = JSON.stringify(status) !== JSON.stringify(entry.agent.status);
		entry.agent.status = status;
		if (changed) {
			this.host.save();
			this.host.changed(entry);
		}
		this.host.onInbox({ count: this.inboxCount() });
	}

	/** What waits for you across agents. */
	inboxCount(): number {
		return [...this.host.all()].reduce((n, e) => n + (e.ref.kind === "agent" ? (e.agent?.status?.inbox ?? 0) : 0), 0);
	}

	/** The Inbox (06 §12): every agent's entries, newest first. */
	async inbox() {
		const items = [];
		for (const entry of [...this.host.all()].filter((e) => e.ref.kind === "agent")) {
			const runtime = await this.host.agent(entry.ref).catch(() => undefined);
			if (!runtime) continue;
			const def = runtime.definition();
			for (const e of await runtime.core.safety.entries()) {
				const a = e.approval;
				items.push({
					id: e.id,
					agent: entry.ref,
					agentName: entry.title,
					...(entry.agent?.avatar ? { avatar: entry.agent.avatar } : {}),
					kind: e.kind,
					at: e.at,
					title: e.title,
					body: e.body,
					needsYou: e.needsYou && (a ? true : !e.read),
					read: e.read ?? false,
					...(e.conversation ? { conversationId: e.conversation } : {}),
					...(a
						? {
								approval: {
									kind: "approval" as const,
									id: `approval:${a.id}`,
									at: a.requestedAt,
									approvalId: a.id,
									tool: a.tool,
									title: a.title,
									args: a.args,
									...(a.ask ? { ask: a.ask } : {}),
									status: a.status,
									...(a.editedArgs ? { editedArgs: a.editedArgs } : {}),
									...(a.reason ? { reason: a.reason } : {}),
									expiresAt: new Date(a.expiresAt).toISOString(),
									always: alwaysLabel(a.key, def),
								},
							}
						: {}),
				});
			}
		}
		// Agents in your cloud keep their own Inbox (docs/spec/30 K1); one that can't be reached right now shows none.
		for (const entry of [...this.host.all()].filter((e) => e.ref.kind === "agent" && e.cloud)) {
			const theirs = await this.host.cloud()?.call(entry.ref.id, "inbox.list", {}).catch(() => undefined);
			// A server answers for all the agents it hosts; a Worker's object only for its own.
			if (theirs) items.push(...theirs.items.filter((i) => i.agent.id === entry.ref.id).map((i) => ({ ...i, agent: entry.ref, agentName: entry.title })));
		}
		items.sort((a, b) => b.at.localeCompare(a.at));
		return { count: this.inboxCount(), items };
	}

	async inboxRead(items: readonly { agentId: string; id: string }[]): Promise<void> {
		const byAgent = new Map<string, string[]>();
		for (const i of items) byAgent.set(i.agentId, [...(byAgent.get(i.agentId) ?? []), i.id]);
		for (const [agentId, ids] of byAgent) {
			if (this.isCloud(agentId)) {
				await this.cloudLink().call(agentId, "inbox.read", { items: ids.map((id) => ({ agentId, id })) });
				await this.refreshCloudAgent(agentId);
			} else await (await this.host.agent({ kind: "agent", id: agentId })).core.safety.markRead(ids);
		}
	}

	/** A webhook trigger (hooks.ts): the agent must exist and have it. */
	async fireTrigger(agentId: string, triggerId: string, body: string, deliveryId?: string): Promise<{ runId: string }> {
		if (this.host.get(agentId)?.ref.kind !== "agent") throw new EngineError("NOT_FOUND", "No such agent.");
		const run = await (await this.host.agent({ kind: "agent", id: agentId })).trigger(triggerId, body, deliveryId);
		return { runId: run.id };
	}

	agentMemory(ref: ContainerRef) {
		const def = this.agentDefinition(ref.id).definition;
		const partitions = [
			{ id: "owner", label: def.contacts.find((c) => c.role === "owner")?.name ?? "Owner", bank: `${def.id}/owner` },
			{ id: "shared", label: "Shared", bank: `${def.id}/shared` },
			...def.contacts.filter((c) => c.role === "contact").map((c) => ({ id: `contacts/${c.id}`, label: c.name, bank: `${def.id}/contacts/${c.id}` })),
			...(def.channels?.slack?.places ?? []).map((p) => ({ id: `places/slack_${p.id}`, label: p.name, bank: `${def.id}/places/slack_${p.id}` })),
		];
		// A cloud agent's memory is kept up there: its views ask the cloud (`cloudMemory`).
		return { provider: this.isCloud(ref.id) ? CLOUD_MEMORY : (def.memory?.provider ?? "builtin"), partitions };
	}

	/** A memory view's call for a cloud agent's bank (`<agent id>/…`), answered by that agent's object. */
	async cloudMemory<M extends AgentMemoryMethod>(method: M, params: Params<M>): Promise<Result<M>> {
		const id = params.bank.split("/")[0]!;
		if (!this.isCloud(id)) throw new EngineError("NOT_FOUND", "That memory isn't in your cloud.");
		return this.cloudLink().call(id, method, params);
	}

	/** Settings › Memory: the agents that use memory, their partitions' names, and whether they learn by themselves. */
	memoryOwners(): { agents: { id: string; name: string; avatar?: string; learns: boolean; provider: string; partitions: { bank: string; label: string }[] }[] } {
		const agents = [...this.host.all()]
			.filter((e) => e.ref.kind === "agent")
			.flatMap((e) => {
				const def = this.agentDefinition(e.ref.id).definition;
				if (!def.tools.builtin.includes("memory")) return [];
				const { provider, partitions } = this.agentMemory(e.ref);
				return [{ id: def.id, name: def.name, ...(def.avatar ? { avatar: def.avatar } : {}), learns: def.memory?.learn !== false, provider, partitions: partitions.map((p) => ({ bank: p.bank, label: p.label })) }];
			});
		return { agents };
	}

	/** Turns an agent's learned facts on or off (its definition's memory.learn), as a saved change in its history. */
	async setLearning(ref: ContainerRef, learn: boolean): Promise<void> {
		const { definition, instructions } = this.agentDefinition(ref.id);
		const next = { ...definition, memory: { provider: definition.memory?.provider ?? "builtin", ...definition.memory, learn } };
		const saved = await this.saveAgent(ref, next, instructions, learn ? "Learn facts from conversations" : "Stop learning facts from conversations");
		if (!saved.saved) throw new EngineError("INVALID", saved.errors[0]?.message ?? "Couldn't save the agent.");
	}

	private validateAgent(definition: unknown, id: string): DefinitionError[] {
		const knownAgents = [...this.host.all()].filter((e) => e.ref.kind === "agent" && e.ref.id !== id).map((e) => e.ref.id);
		const cloud = this.isCloud(id);
		const current = cloud ? this.definitions.get(id)?.definition.models : undefined;
		const errors = validate(definition, {
			unsupported: true,
			knownAgents,
			// In your cloud it reaches OpenRouter's models, and keeps the ones it has (the move up picked them there);
			// on this Mac, the models this Mac has.
			knownModels: (m) => {
				const { provider, modelId } = modelOf(m);
				if (cloud) return provider === "openrouter" || m === current?.default || m === current?.utility;
				return Boolean(this.host.getModel(provider, modelId));
			},
		});
		return cloud ? errors.map((e) => (e.path.startsWith("/models") && e.message.startsWith("Unknown model") ? { ...e, message: `${e.message} In your cloud it can use OpenRouter's models.` } : e)) : errors;
	}

	/** The last valid definition: from memory, else from disk (falling back to nothing usable). */
	/** An agent's models, for work done in its name; a definition that doesn't read counts as utility off. */
	agentModels(id: string): { default: string; utility?: string } {
		try {
			return this.agentDefinition(id).definition.models;
		} catch {
			return { default: "", utility: "off" };
		}
	}

	// ── Hosting, on a Piopio Server (sessions/hosted.ts) ──

	/** Agents being changed by the Mac's deploy right now (a save in their name isn't the agent's own change). */
	private readonly macEditing = new Set<string>();

	/** Runs `change` as the Mac's edit of a hosted agent. */
	async asMac<T>(id: string, change: () => Promise<T>): Promise<T> {
		this.macEditing.add(id);
		try {
			return await change();
		} finally {
			this.macEditing.delete(id);
		}
	}

	/** A catalog entry and folder for an agent made elsewhere (it keeps its id), before it's unpacked here. */
	async adoptAgent(id: string, definition: AgentDefinition, instructions: string): Promise<void> {
		if (this.host.has(id)) return;
		const folder = this.services.files.folderFor(definition.slug || "agent");
		const made = { definition: { ...structuredClone(definition), slug: basename(folder) }, instructions };
		delete made.definition.schedules;
		await this.services.files.create(folder, made);
		this.definitions.set(id, made);
		const now = new Date().toISOString();
		const entry: CatalogEntry = { ref: { kind: "agent", id }, title: definition.name, createdAt: now, updatedAt: now, file: join(this.host.home(), "agents", `${id}.sqlite`), agentFolder: folder };
		mkdirSync(dirname(entry.file!), { recursive: true });
		this.setAgentInfo(entry, made.definition);
		this.host.set(id, entry);
		this.host.save();
		this.host.changed(entry);
	}

	/** An agent's catalog entry, if there is one. */
	entryOf(id: string): CatalogEntry | undefined {
		const entry = this.host.get(id);
		return entry?.ref.kind === "agent" ? entry : undefined;
	}

	/** Every agent's catalog entry. */
	entries(): CatalogEntry[] {
		return [...this.host.all()].filter((e) => e.ref.kind === "agent");
	}

	/** The entry changed out of band (hosting): saved and told to clients. */
	touched(entry: CatalogEntry): void {
		entry.updatedAt = new Date().toISOString();
		this.host.save();
		this.host.changed(entry);
	}

	/** Opens the agent (its automations, reminders and bot start). */
	async open(id: string): Promise<void> {
		await this.host.agent({ kind: "agent", id });
		await this.host.channels()?.sync();
	}

	/** Its Telegram bot stops here and its token goes from this engine's secrets. */
	async forgetBot(id: string): Promise<void> {
		const bot = this.definitions.get(id)?.definition.channels?.telegram?.bot;
		if (bot?.startsWith("secret:")) await this.host.secrets()?.delete(bot.slice("secret:".length)).catch(() => undefined);
	}

	log(line: string): void {
		this.host.log(line);
	}

	/** Paused, spend, the Inbox and what fires next, read from the running agent (opened if it isn't). */
	async liveStatus(id: string): Promise<Omit<Result<"agents.status">, "definitionRevision">> {
		const runtime = await this.host.agent({ kind: "agent", id });
		const safety = await runtime.core.safety.status();
		const next = (await runtime.runs()).upcoming.map((u) => u.next).filter((n): n is number => typeof n === "number").sort((a, b) => a - b)[0];
		return { ...safety, ...(next && !safety.paused ? { nextRun: new Date(next).toISOString() } : {}) };
	}

	agentDefinition(id: string): { definition: AgentDefinition; instructions: string } {
		let cached = this.definitions.get(id);
		if (!cached) {
			const entry = this.host.entry({ kind: "agent", id });
			const read = this.services.files.read(entry.agentFolder!);
			if (validate(read.definition).length) {
				entry.agent = entry.agent ? { ...entry.agent, invalid: true } : entry.agent;
				throw new EngineError("INVALID", `${entry.title}'s agent.json doesn't validate; fix it in the Definition tab.`);
			}
			cached = read;
			this.definitions.set(id, cached);
		}
		return cached;
	}

	private setAgentInfo(entry: CatalogEntry, def: AgentDefinition): void {
		const status = entry.agent?.status;
		entry.agent = {
			...(status ? { status } : {}),
			...(def.policies?.requireApproval?.length ? { asksFirst: true } : {}),
			...(def.interview ? { draft: true } : {}),
			slug: def.slug,
			...(def.avatar ? { avatar: def.avatar } : {}),
			...(def.description ? { description: def.description } : {}),
			folder: entry.agentFolder!,
			location: entry.cloud ? "cloud" : "local",
			model: def.models.default,
			contacts: def.contacts.map((c) => ({ id: c.id, name: c.name, role: c.role })),
		};
	}
}

/** The apps a move looks at: connected on this Mac (`forCloud`: it can connect for the cloud), and for the cloud. */
export type MoveApps = { mac: { connector: string; name: string; forCloud: boolean }[]; cloud: string[] | "elsewhere" };

/**
 * The model an agent uses in your cloud (docs/spec/30 §3.2): its own when it goes through OpenRouter, which the cloud
 * reaches with your key, or when the cloud offers it; anything else needs this Mac (a subscription, a model on it), so
 * the cloud's first one, and a line that says so (`tense`: "would" before the move, "does" after it).
 */
export function cloudModel(current: string, offered: string[], tense: "would" | "does"): { model: string; line?: string } {
	const model = modelOf(current);
	if (model.provider === "openrouter" || offered.includes(`${model.provider}/${model.modelId}`)) return { model: current };
	const fallback = offered[0] ?? "openrouter/anthropic/claude-haiku-5.5";
	const slash = fallback.indexOf("/");
	const [provider, modelId] = [fallback.slice(0, slash), fallback.slice(slash + 1)];
	const uses = tense === "would" ? `would use ${modelId} there` : `uses ${modelId} there`;
	return { model: provider === "openrouter" ? modelId : `${provider}:${modelId}`, line: `Its model (${model.modelId}) needs this Mac, so it ${uses}. It gets ${model.modelId} back when it returns to this Mac.` };
}
