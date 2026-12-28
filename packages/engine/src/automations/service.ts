/**
 * Automations (docs/spec/27 §5): one store, one clock, one set of watchers, one way to fire. A time automation is a
 * pi-durable task that sleeps until its next fire (`clock.ts`; a fire missed while the engine was off runs once when
 * it's back); folder and email ones are
 * handed to the watchers; webhook ones are called through the hooks endpoint, at their own address or one they had
 * before. A fire is a run: an agent's (its run machinery, 06 PR1) or Piopio's (a new conversation, in the project's
 * folder or loose). Rules live here, not in the prompts (26 §7.2): who may run what, where, and with which result.
 */
import { ASKED } from "../factories/results.js";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { EngineError } from "../models.js";
import { outsideText } from "@piopio/pi-extensions";
import { type AutomationSummary, CHANNEL_NAMES, type ChannelId } from "@piopio/runtime";
import { APP_EVERY, APP_REFRESH, DEFAULT_BUDGET, everyOf, nameOf, nextOf, parseWhen, PIOPIO, resultLabel, systemZone, whenLabel, type Automation, type AutomationRun, type ResultTo, type RunStatus, type Trigger } from "./model.js";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import { AutomationClock } from "./clock.js";

/** `cloud`: it runs in your cloud (docs/spec/30 K1), which keeps its own automations. */
/** `contacts`: the ids of the agent's people other than its owner (an automation one of them made doesn't run, below). */
export type AgentInfo = { id: string; name: string; channels: readonly ChannelId[]; cloud?: boolean; contacts?: string[] };

export type AutomationsHost = {
	file: string;
	runsFile: string;
	/** Where the clock keeps its sleeps (pi-durable, SQLite); in memory without one. */
	clockFile?: string;
	log(line: string): void;
	/** One of your agents. */
	agent(id: string): AgentInfo | undefined;
	/** A project by id: its name and folder. */
	project(id: string): { id: string; name: string; path: string } | undefined;
	/** An app's timed refresh (runsAs "app"): reads its sources now, with no model; the sources whose read failed. */
	refreshApp?(path: string): Promise<{ title: string; failed: string[] }>;
	/** Starts an agent's run with this prompt; `key` makes a repeated fire the same run. */
	runAgent(agentId: string, automation: Automation, prompt: string, key: string): Promise<{ runId: string; conversationId: string; status: RunStatus; summary?: string }>;
	/** Piopio: a new conversation (in the project's folder, or loose) with this first message. Its session id. */
	runPiopio(automation: Automation, text: string, budgetUsd?: number): Promise<string>;
	/** A Piopio run's conversation now: running, waiting on you, and its cost. */
	session?(id: string): Promise<{ running: boolean; waiting: boolean; costUsd: number; error?: string; interrupted?: boolean } | undefined>;
	/** Stops a Piopio run's conversation (its budget, or a skip). */
	stopSession?(id: string): Promise<void>;
	/** What a run paid for in all, from the usage ledger: its subagents, side conversations and web searches too. */
	runCostUsd?(runId: string): number;
	/** Called when the usage ledger records something: a run's cost may have changed. Returns how to stop listening. */
	onCostWritten?(listener: () => void): () => void;
	/** How many mailboxes are connected (an email automation needs one to see anything). */
	mailboxes?(): number;
	/** A webhook automation's address. */
	hookUrl?(id: string): string | undefined;
	/** Why background work waits now (Piopio's monthly budget, docs/spec/34 OV3), or nothing. */
	hold?(): string | undefined;
	/** A run was held or let go. */
	heldChanged?(): void;
	/** Resolves when runs can reach their model's key (the app is connected, or it waited long enough). */
	ready?(): Promise<unknown>;
	/** The list or a run changed (the app lists again). */
	changed(): void;
	/** Folder and email automations changed: the watchers start or stop theirs. */
	watchesChanged(): void;
	/** The factories that take what an automation finds, by name (docs/spec/56 SF48). */
	factoriesFor?: (id: string) => string[];
	now?: () => number;
};

/** What `add` and `update` take: the trigger as words (`when`), the rest as the model. */
export type AutomationInput = {
	name?: string;
	on?: Trigger;
	when?: string;
	folder?: string;
	from?: string;
	subject?: string;
	runsAs?: string;
	project?: string | null;
	prompt?: string;
	result?: ResultTo;
	deliverTo?: string;
	approval?: "wait" | "skip";
	budgetPerRunUsd?: number | null;
	enabled?: boolean;
	/** runsAs "app": the app's page (set by `scheduleApp`). */
	app?: string;
};

/** `gone`: removed automations' names by id (the latest 200), so Overview's spending still names them. */
type Store = { automations: Automation[]; fired: string[]; gone?: Record<string, string> };

const MAX_RUNS = 100;
/** Who wrote what an event brings, by the automation's trigger (an agent's own watches too: runtimes/agent.ts). */
export const OUTSIDE: Record<string, string> = {
	email: "an email, written by whoever sent it",
	folder: "a file's name, chosen by whoever made the file",
	webhook: "a webhook's body, written by whoever called it",
};

/** A run that starts this long after its time ran late (the list says so). */
const LATE_MS = 5 * 60_000;

export class Automations {
	private store: Store;
	private runs: AutomationRun[];
	private clock?: Promise<AutomationClock | undefined>;
	/** Listening to the usage ledger while a Piopio run works (`watchBudgets`). */
	private budgetWatch?: () => void;
	private budgetCheck?: Promise<void>;
	private budgetAgain = false;
	private stopped = false;
	/** Agent runs that settled before `fire` recorded them (a fast run), by "<agent>/<run>". */
	private readonly early = new Map<string, { id: string; status: "running" | "done" | "failed" | "skipped"; summary?: string; sent: number; costUsd?: number }>();
	/** Removed while the engine runs, by id: a card's Redo brings one back (`restoreRemoved`). Not kept on disk. */
	private readonly removed = new Map<string, Automation>();

	constructor(private readonly host: AutomationsHost) {
		this.store = { automations: [], fired: [], ...readJsonFile<Partial<Store>>(host.file, () => ({})) };
		this.runs = readJsonFile<AutomationRun[]>(host.runsFile, () => []);
	}

	private now(): number {
		return this.host.now?.() ?? Date.now();
	}

	// ── The list ──

	list(): Automation[] {
		return this.store.automations;
	}

	get(id: string): Automation {
		const a = this.store.automations.find((x) => x.id === id);
		if (!a) throw new EngineError("NOT_FOUND", `No automation ${id}.`);
		return a;
	}

	find(id: string): Automation | undefined {
		return this.store.automations.find((x) => x.id === id);
	}

	/** Its name, also once it's removed (Overview's spending keeps saying what cost what). */
	nameOf(id: string): string | undefined {
		return this.find(id)?.name ?? this.store.gone?.[id];
	}

	private remember(a: Automation): void {
		const gone = { ...this.store.gone, [a.id]: a.name };
		this.store.gone = Object.fromEntries(Object.entries(gone).slice(-200));
	}

	/** What a card shows (27 §4): when, who, what, where the result goes, where it runs. */
	summary(a: Automation): AutomationSummary {
		if (a.runsAs === APP_REFRESH) {
			return { id: a.id, name: a.name, when: whenLabel(a), runsAs: this.runnerName(a), does: `Reads the app's sources: ${a.app ?? ""}`, tellsYou: "Updates the app", runsOn: "This Mac, only while it's awake", ...(a.next ? { next: a.next } : {}) };
		}
		const piopio = a.runsAs === PIOPIO;
		const name = piopio ? "Piopio" : (this.host.agent(a.runsAs)?.name ?? "An agent");
		const project = a.project ? this.host.project(a.project)?.name : undefined;
		const url = a.on === "webhook" ? this.host.hookUrl?.(a.id) : undefined;
		const does = a.prompt.split("\n")[0]!.trim();
		return {
			id: a.id,
			name: a.name,
			when: whenLabel(a),
			runsAs: this.runnerName(a),
			does: does.length > 120 ? `${does.slice(0, 119).trimEnd()}…` : does,
			tellsYou: resultLabel(a.result, { piopio, name }, project),
			runsOn: "This Mac, only while it's awake",
			...(url ? { url } : {}),
			...(a.next ? { next: a.next } : {}),
		};
	}

	/** Who runs it, in words: "Piopio", "Piopio in shop", "Rita". */
	runnerName(a: Automation): string {
		if (a.runsAs === APP_REFRESH) return "No model";
		if (a.runsAs === PIOPIO) return a.project ? `Piopio in ${this.host.project(a.project)?.name ?? "a project"}` : "Piopio";
		return this.host.agent(a.runsAs)?.name ?? "An agent that's gone";
	}

	/** A new automation: yours (the app), Piopio's or an agent's (their tools). Checked as a whole before it's kept. */
	add(input: AutomationInput, by: string, id?: string): Automation {
		const a = this.draft(input, by, id);
		this.store.automations.push(a);
		this.saved(a.on !== "time");
		return a;
	}

	/** What `add` would keep, checked the same way, without keeping it: what a card to confirm shows (31 CA12). */
	draft(input: AutomationInput, by: string, id?: string): Automation {
		const now = this.now();
		return this.validate(
			{
				id: id ?? `a${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`,
				name: "",
				on: input.on ?? "time",
				runsAs: input.runsAs ?? PIOPIO,
				...(input.app ? { app: input.app } : {}),
				prompt: input.prompt ?? "",
				result: input.result ?? "chat",
				approval: input.approval ?? "wait",
				enabled: input.enabled ?? true,
				by,
				createdAt: new Date(now).toISOString(),
				runCount: 0,
				fresh: true,
			},
			input,
			true,
		);
	}

	/** A change: any field, the trigger as words. The result is checked as a whole, as `add` does. */
	update(id: string, change: AutomationInput): Automation {
		const current = this.get(id);
		const next = this.changed(id, change);
		Object.assign(current, next);
		for (const key of Object.keys(current) as (keyof Automation)[]) if (next[key] === undefined) delete current[key];
		this.saved(true);
		return current;
	}

	/** What `update` would make of it, checked the same way, without changing it. */
	changed(id: string, change: AutomationInput): Automation {
		const current = this.get(id);
		const triggerChanged = change.on !== undefined || change.when !== undefined || change.folder !== undefined || change.from !== undefined || change.subject !== undefined;
		return this.validate({ ...current }, change, triggerChanged);
	}

	remove(id: string): Automation {
		const a = this.get(id);
		this.store.automations = this.store.automations.filter((x) => x.id !== id);
		this.removed.set(id, structuredClone(a));
		this.remember(a);
		this.saved(a.on !== "time");
		return a;
	}

	/** Redo of an Undo (a creation card): the one removed with this id comes back as it was. */
	restoreRemoved(id: string): Automation {
		if (this.find(id)) return this.get(id);
		const a = this.removed.get(id);
		if (!a) throw new EngineError("NOT_FOUND", "It can't come back any more. Ask again to make it.");
		const back = this.restore(a);
		this.removed.delete(id);
		return back;
	}

	/** Undo of a removal or a change: it comes back as it was (a once whose moment has passed doesn't). */
	restore(a: Automation): Automation {
		a = { ...a };
		if (a.on === "time") {
			a.next = nextOf(a, this.now());
			if (a.next === undefined) throw new EngineError("INVALID", "Its moment has passed.");
		}
		this.store.automations = [...this.store.automations.filter((x) => x.id !== a.id), a];
		this.saved(a.on !== "time");
		return a;
	}

	/** An app's timed refresh (docs/spec/35 §3.3): its choice ("15m" … "1d"), or undefined when it has none. */
	appEvery(path: string): string | undefined {
		const a = this.store.automations.find((x) => x.runsAs === APP_REFRESH && x.app === path);
		return a?.enabled ? everyOf(a.cron) : undefined;
	}

	/**
	 * Sets an app's timed refresh: an automation with no model, "Refresh <title>", listed with the others. `every` null
	 * removes it. Kept apart from Pin (§14).
	 */
	scheduleApp(path: string, title: string, every: string | null): Automation | undefined {
		const had = this.store.automations.find((x) => x.runsAs === APP_REFRESH && x.app === path);
		if (every === null) {
			if (had) this.remove(had.id);
			return undefined;
		}
		const cron = APP_EVERY[every];
		if (!cron) throw new EngineError("INVALID", `An app refreshes every ${Object.keys(APP_EVERY).join(", ")}.`);
		const input: AutomationInput = { name: `Refresh ${title}`, on: "time", when: cron, runsAs: APP_REFRESH, app: path, prompt: `Read the sources of the app “${title}” (${path}), with no model.`, enabled: true };
		return had ? this.update(had.id, input) : this.add(input, "you");
	}

	/** You opened it: the "New" badge goes. */
	opened(id: string): void {
		const a = this.get(id);
		if (!a.fresh) return;
		delete a.fresh;
		this.saved(false);
	}

	/** The rules (27 §5): who runs it, where, with which result; the trigger as words. Throws what to do instead. */
	private validate(base: Automation, input: AutomationInput, trigger: boolean): Automation {
		const a: Automation = { ...base };
		const now = this.now();
		if (input.prompt !== undefined) a.prompt = input.prompt.trim();
		if (!a.prompt) throw new EngineError("INVALID", "Say what should happen then.");
		if (input.name !== undefined) a.name = input.name.trim();
		if (!a.name) a.name = nameOf(a.prompt);
		if (input.runsAs !== undefined) a.runsAs = input.runsAs.trim() || PIOPIO;
		// An app's timed refresh (docs/spec/35 §3.3): no model, no project, no budget, nothing to tell.
		if (a.runsAs === APP_REFRESH) {
			if (!a.app) throw new EngineError("INVALID", "An app's refresh is made from the app (its Sources menu), not here.");
			delete a.project;
			delete a.deliverTo;
			delete a.budgetPerRunUsd;
			a.result = "quiet";
			if (input.enabled !== undefined) a.enabled = input.enabled;
			if (trigger) {
				if ((input.on ?? a.on) !== "time") throw new EngineError("INVALID", "An app refreshes on a time.");
				if (input.when !== undefined) {
					const when = parseWhen(input.when, systemZone(), now);
					if ("error" in when || !("cron" in when)) throw new EngineError("INVALID", "error" in when ? when.error : "An app refreshes on a repeating time.");
					a.cron = when.cron;
					a.tz = systemZone();
				}
			}
			if (a.on === "time") a.next = nextOf(a, now);
			return a;
		}
		const piopio = a.runsAs === PIOPIO;
		const agent = piopio ? undefined : this.host.agent(a.runsAs);
		if (!piopio && !agent) throw new EngineError("INVALID", `No agent “${a.runsAs}”. Run it as Piopio or as one of your agents.`);
		// A cloud agent's automations live up there, as its schedules and reminders: it makes them itself.
		if (agent?.cloud && (input.runsAs !== undefined || trigger || input.enabled === true)) throw new EngineError("INVALID", `${agent.name} runs in your cloud, which keeps its own automations. Ask it in its chat (“every weekday at 8, …”), or move it to this Mac first.`);
		if (input.project !== undefined) {
			if (input.project) a.project = input.project;
			else delete a.project;
		}
		if (a.project) {
			if (!piopio) throw new EngineError("INVALID", "Only Piopio works in a project. Run it as Piopio there (its prompt can ask an agent with @Name), or leave the project out.");
			const project = this.host.project(a.project);
			if (!project) throw new EngineError("INVALID", `No project “${a.project}”.`);
			a.project = project.id;
		}
		if (input.result !== undefined) a.result = input.result;
		// Piopio has no channels (AU7): a conversation, or only if it needs you. An agent: its chat, a channel it has, or quiet.
		const channel = a.result === "telegram" || a.result === "slack" ? a.result : undefined;
		if (piopio && (a.result === "chat" || channel)) {
			if (channel && input.result === channel) throw new EngineError("INVALID", `Piopio has no channels. Its result opens a conversation, or stays quiet unless it needs you. To be told on ${CHANNEL_NAMES[channel]}, run it as an agent that has ${CHANNEL_NAMES[channel]}.`);
			a.result = "conversation";
		}
		if (!piopio && a.result === "conversation") a.result = "chat";
		if (!piopio && channel && !agent!.channels.includes(channel)) throw new EngineError("INVALID", `${agent!.name} isn't connected to ${CHANNEL_NAMES[channel]}. Connect it first, or tell the user in ${agent!.name}'s chat.`);
		if (input.deliverTo !== undefined) {
			if (input.deliverTo && !piopio) a.deliverTo = input.deliverTo;
			else delete a.deliverTo;
		}
		if (piopio) delete a.deliverTo;
		if (input.approval !== undefined) a.approval = input.approval;
		if (input.budgetPerRunUsd !== undefined) {
			if (input.budgetPerRunUsd === null) delete a.budgetPerRunUsd;
			else if (!(input.budgetPerRunUsd > 0)) throw new EngineError("INVALID", "A budget per run is more than $0.");
			else a.budgetPerRunUsd = input.budgetPerRunUsd;
		}
		if (a.budgetPerRunUsd === undefined) a.budgetPerRunUsd = piopio ? DEFAULT_BUDGET.piopio : DEFAULT_BUDGET.agent;
		if (input.enabled !== undefined) a.enabled = input.enabled;
		if (trigger) {
			if (input.on !== undefined) a.on = input.on;
			for (const key of ["cron", "at", "tz", "folder", "from", "subject"] as const) if (input.on !== undefined && input.on !== base.on) delete a[key];
			if (a.on === "time") {
				if (input.when !== undefined || (a.cron === undefined && a.at === undefined)) {
					const tz = systemZone();
					const when = parseWhen(input.when ?? "", tz, now);
					if ("error" in when) throw new EngineError("INVALID", when.error);
					delete a.cron;
					delete a.at;
					Object.assign(a, when, { tz });
				}
				delete a.folder;
				delete a.from;
				delete a.subject;
			} else {
				delete a.cron;
				delete a.at;
				delete a.tz;
				delete a.next;
				if (a.on === "folder") {
					const folder = (input.folder ?? a.folder ?? "").trim();
					if (!/^(\/|~\/)/.test(folder)) throw new EngineError("INVALID", "Give the folder as an absolute path (/Users/…) or one starting with ~/.");
					a.folder = folder;
					delete a.from;
					delete a.subject;
				} else if (a.on === "email") {
					const from = (input.from ?? a.from ?? "").trim();
					const subject = (input.subject ?? a.subject ?? "").trim();
					if (!from && !subject) throw new EngineError("INVALID", "Say whose emails (from) or which subject to watch for.");
					if (input.on === "email" && this.host.mailboxes?.() === 0) throw new EngineError("INVALID", "No mailbox is connected, so nothing would see that email. Tell the user to connect Gmail or Outlook in Settings › Connected apps, then ask again.");
					if (from) a.from = from;
					else delete a.from;
					if (subject) a.subject = subject;
					else delete a.subject;
					delete a.folder;
				} else {
					delete a.folder;
					delete a.from;
					delete a.subject;
				}
			}
		}
		if (a.on === "time") a.next = nextOf(a, now);
		return a;
	}

	// ── Runs ──

	/** Runs, newest first: one automation's, or everyone's. Their state is read again from the agent or the conversation. */
	async runsOf(id?: string, limit = 50): Promise<AutomationRun[]> {
		const list = this.runs.filter((r) => !id || r.automation === id).slice(-limit).reverse();
		for (const r of list) if (r.status === "running" || r.status === "waiting" || r.status === "interrupted") await this.refresh(r).catch(() => undefined);
		return list;
	}

	/** A Piopio run's state, from its conversation. */
	private async refresh(r: AutomationRun): Promise<void> {
		if (r.agent || !r.conversation || !this.host.session) return;
		const s = await this.host.session(r.conversation);
		if (!s) return;
		// A turn that ended in an error (the model failed, the run threw) is a failed run, not a done one.
		// Cut by a stop (docs/spec/58 PU8): interrupted, not done, until it goes on (by itself, or your Continue).
		const status: RunStatus = s.running ? "running" : s.waiting ? "waiting" : s.interrupted ? "interrupted" : s.error ? "failed" : "done";
		// The conversation's own total, or the ledger's for the run if more: that one has its subagents, side
		// conversations and web searches too.
		const costUsd = Math.max(s.costUsd, this.host.runCostUsd?.(r.id) ?? 0);
		if (status !== r.status || costUsd !== r.costUsd) {
			r.status = status;
			r.costUsd = costUsd;
			if (status === "failed") r.summary = s.error;
			else if (status === "interrupted") r.summary = "Piopio stopped in the middle of this run. Continue it from its conversation.";
			else if (r.summary?.startsWith("Piopio stopped in the middle")) delete r.summary;
			this.saveRuns();
			if (status !== "running") this.host.changed();
		}
	}

	/** An agent's run started or settled (its onRun): the automation's run follows it. */
	agentRunChanged(agentId: string, run: { id: string; status: "running" | "done" | "failed" | "skipped"; summary?: string; sent: number; costUsd?: number }): void {
		const r = this.runs.find((x) => x.agent === agentId && x.agentRun === run.id);
		if (!r) {
			if (run.status !== "running") this.early.set(`${agentId}/${run.id}`, run);
			return;
		}
		// A skipped run stays skipped, but what it cost to get there still counts (A3).
		if (r.status === "skipped") {
			if (run.costUsd !== undefined && run.costUsd !== r.costUsd) {
				r.costUsd = run.costUsd;
				this.saveRuns();
				this.host.changed();
			}
			return;
		}
		r.status = run.status === "done" && run.sent === 0 ? "quiet" : run.status;
		if (run.summary) r.summary = run.summary;
		if (run.costUsd !== undefined) r.costUsd = run.costUsd;
		this.saveRuns();
		this.host.changed();
	}

	/** An agent's run waits for your OK (AU8, `wait`), or goes on once you answered: the run says so. */
	agentRunWaiting(agentId: string, agentRun: string, waiting: string | undefined): void {
		const r = this.runs.find((x) => x.agent === agentId && x.agentRun === agentRun);
		if (!r || (r.status !== "running" && r.status !== "waiting")) return;
		const status = waiting ? "waiting" : "running";
		if (r.status === status) return;
		r.status = status;
		if (waiting) r.summary = `Waiting for your OK: ${waiting}`;
		else delete r.summary;
		this.saveRuns();
		this.host.changed();
	}

	/** A run that needed your approval and is set to skip (AU8): it ends as skipped. */
	skipped(match: { agent: string; agentRun: string } | { conversation: string }, why: string): AutomationRun | undefined {
		const r = this.runs.find((x) => ("conversation" in match && !x.agent ? x.conversation === match.conversation : "agent" in match && x.agent === match.agent && x.agentRun === match.agentRun));
		if (!r) return undefined;
		r.status = "skipped";
		r.summary = why;
		this.saveRuns();
		this.host.changed();
		return r;
	}

	/**
	 * A Piopio run's budget and what it has spent so far, while it's going (roadmap HL1: what the run is told as its
	 * budget runs down). The same count as the stop's: the conversation's total, or the ledger's for the run if more.
	 */
	async runBudget(conversation: string): Promise<{ limitUsd: number; spentUsd: number } | undefined> {
		const r = this.runs.findLast((x) => x.conversation === conversation && !x.agent);
		if (!r || (r.status !== "running" && r.status !== "waiting" && r.status !== "interrupted")) return undefined;
		const limitUsd = this.find(r.automation)?.budgetPerRunUsd;
		if (!limitUsd) return undefined;
		const s = await this.host.session?.(conversation);
		return { limitUsd, spentUsd: Math.max(s?.costUsd ?? 0, this.host.runCostUsd?.(r.id) ?? 0) };
	}

	/** An automation's latest run (the list's last-run column). */
	lastRun(id: string): AutomationRun | undefined {
		for (let i = this.runs.length - 1; i >= 0; i--) if (this.runs[i]!.automation === id) return this.runs[i];
		return undefined;
	}

	/** The automation a run belongs to (approvals, budgets). */
	runOf(match: { agent: string; agentRun: string } | { conversation: string }): { run: AutomationRun; automation?: Automation } | undefined {
		const r = this.runs.find((x) => ("conversation" in match && !x.agent ? x.conversation === match.conversation : "agent" in match && x.agent === match.agent && x.agentRun === match.agentRun));
		return r ? { run: r, automation: this.find(r.automation) } : undefined;
	}

	/**
	 * Fires: a run with the prompt (and what happened, for an event). `key` keeps the same event or time from running
	 * twice. A paused automation runs only when you ask (Run now).
	 */
	async fire(id: string, cause: AutomationRun["cause"], happened?: string, key?: string, dueAt?: number): Promise<AutomationRun | undefined> {
		const a = this.get(id);
		if (!a.enabled && cause !== "now") return undefined;
		const dedupe = key ? `${a.id}:${key}` : undefined;
		if (dedupe && this.store.fired.includes(dedupe)) return [...this.runs].reverse().find((r) => r.automation === a.id);
		if (dedupe) this.store.fired = [...this.store.fired, dedupe].slice(-500);
		const now = this.now();
		a.runCount++;
		a.lastRun = new Date(now).toISOString();
		// Late by more than a few minutes (the Mac slept through its time): kept so the list can say why it ran when it did.
		if (cause === "time" && dueAt !== undefined && now - dueAt > LATE_MS) a.lastDue = new Date(dueAt).toISOString();
		else delete a.lastDue;
		this.save();
		// What happened goes where the prompt asks for it ({{body}}, as webhook triggers had), or after it, marked as
		// coming from outside: an email's sender, a webhook's caller or whoever named a file wrote it, not the user.
		const detail = happened?.trim().slice(0, 20_000) ?? "";
		const outside = detail ? outsideText(detail, OUTSIDE[a.on] ?? "something that happened") : "";
		const factories = this.host.factoriesFor?.(a.id) ?? [];
		const asked = a.prompt.includes("{{body}}") ? a.prompt.replaceAll("{{body}}", outside) : `${a.prompt}${outside ? `\n\nWhat happened:\n${outside}` : ""}`;
		// What it finds is work for a factory (docs/spec/56 SF48): it's told how to end.
		const prompt = factories.length ? `${asked}\n\n${ASKED(factories)}` : asked;
		const run: AutomationRun = { id: `ar${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`, automation: a.id, firedAt: new Date(now).toISOString(), cause, status: "running" };
		// Past Piopio's monthly budget, a run waits for your yes. Run now is your yes already. An app's refresh costs nothing.
		const hold = cause === "now" || a.runsAs === APP_REFRESH ? undefined : this.host.hold?.();
		if (hold) {
			run.status = "waiting";
			run.summary = hold;
			run.held = { prompt, ...(key ? { key } : {}) };
			this.runs.push(run);
			this.runs = this.runs.slice(-this.maxRuns());
			this.saveRuns();
			this.host.changed();
			this.host.heldChanged?.();
			return run;
		}
		return this.execute(a, run, prompt, key, cause, now);
	}

	/** Every run kept (Overview › Activity counts them), oldest first. */
	allRuns(): readonly AutomationRun[] {
		return this.runs;
	}

	/** Runs the budget holds, oldest first. */
	heldRuns(): { run: string; automation: string; name: string; at: string }[] {
		return this.runs.filter((r) => r.held).map((r) => ({ run: r.id, automation: r.automation, name: this.find(r.automation)?.name ?? "Automation", at: r.firedAt }));
	}

	/** Your yes for a held run (or all of them): it runs now, as it would have. */
	async release(runId?: string): Promise<void> {
		for (const run of this.runs.filter((r) => r.held && (!runId || r.id === runId))) {
			const held = run.held!;
			delete run.held;
			const a = this.find(run.automation);
			if (!a) {
				run.status = "skipped";
				run.summary = "Its automation is gone.";
				continue;
			}
			run.status = "running";
			delete run.summary;
			this.runs = this.runs.filter((r) => r !== run);
			await this.execute(a, run, held.prompt, held.key, run.cause, this.now());
		}
		this.saveRuns();
		this.host.changed();
		this.host.heldChanged?.();
	}

	private async execute(a: Automation, run: AutomationRun, prompt: string, key: string | undefined, cause: AutomationRun["cause"], now: number): Promise<AutomationRun> {
		try {
			if (a.runsAs === APP_REFRESH) {
				if (!this.host.refreshApp || !a.app) throw new EngineError("INVALID", "Apps can't be refreshed here.");
				const read = await this.host.refreshApp(a.app);
				run.costUsd = 0;
				run.status = read.failed.length ? "failed" : "done";
				run.summary = read.failed.length ? `Couldn't read ${read.failed.join(", ")}; the app shows what it read before.` : `Read “${read.title}”'s sources`;
			} else if (a.runsAs === PIOPIO) {
				const text = `[Automation] “${a.name}” (${whenLabel(a)}). Nobody started this conversation: the automation did.${a.result === "quiet" ? " If nothing needs the user, end with one line saying so." : ""}\n\n${prompt}`;
				// Its budget is told where the conversation's route counts dollars (roadmap HL1): the host knows the route.
				run.conversation = await this.host.runPiopio(a, text, a.budgetPerRunUsd ?? DEFAULT_BUDGET.piopio);
				run.summary = "Opened a conversation";
				this.watchBudgets();
			} else {
				const agent = this.host.agent(a.runsAs);
				if (!agent) throw new EngineError("NOT_FOUND", "Its agent is gone.");
				// An agent's runs act for its owner (06 AS2): one a contact had it make (before contacts lost the tool,
				// 2026-12-12) never runs. The owner can make it again.
				if (agent.contacts?.includes(a.by)) throw new EngineError("INVALID", "Not run: one of the agent's contacts made it, and its runs act for you. Make it yourself if you want it.");
				const started = await this.host.runAgent(a.runsAs, a, prompt, `auto:${a.id}:${key ?? `${cause}@${now}`}`);
				run.agent = a.runsAs;
				run.agentRun = started.runId;
				run.conversation = `run:${started.runId}`;
				run.status = started.status === "done" ? "done" : started.status;
				if (started.summary) run.summary = started.summary;
			}
		} catch (error) {
			run.status = "failed";
			run.summary = (error as Error).message;
			this.host.log(`Automation ${a.id}: ${(error as Error).message}`);
		}
		if (!this.runs.some((r) => r.agent && r.agent === run.agent && r.agentRun === run.agentRun)) this.runs.push(run);
		this.runs = this.runs.slice(-this.maxRuns());
		// The agent's run may have settled before it was recorded here.
		const early = run.agent ? this.early.get(`${run.agent}/${run.agentRun}`) : undefined;
		if (early) {
			this.early.delete(`${run.agent}/${run.agentRun}`);
			this.agentRunChanged(run.agent!, early);
		}
		this.saveRuns();
		this.host.changed();
		return run;
	}

	private maxRuns(): number {
		return Math.max(MAX_RUNS, this.store.automations.length * MAX_RUNS);
	}

	/** A webhook: its own address (`a/<id>`), or one an automation had before (an agent's trigger, a project's routine). */
	async fireHook(first: string, second: string, body: string, delivery?: string): Promise<{ runId: string }> {
		const a = first === "a" ? this.find(second) : this.store.automations.find((x) => x.aliases?.includes(`${first}/${second}`));
		if (!a || a.on !== "webhook") throw new EngineError("NOT_FOUND", "No automation at this address.");
		// {{body}} in the prompt takes the body as it came (as webhook triggers did); otherwise it's said what happened.
		const happened = a.prompt.includes("{{body}}") ? body : `Its URL was called. Body:\n${body}`;
		const run = await this.fire(a.id, "event", happened, delivery ?? `${this.now()}`);
		if (!run) throw new EngineError("INVALID", "That automation is paused.");
		return { runId: run.id };
	}

	/** Folder and email automations, in the shape the watchers take. */
	watches(): { agentId: string; watches: { id: string; on: "folder" | "email"; prompt: string; folder?: string; from?: string; subject?: string; createdAt: string; by: string }[] }[] {
		const watches = this.store.automations
			.filter((a) => a.enabled && (a.on === "folder" || a.on === "email"))
			.map((a) => ({ id: a.id, on: a.on as "folder" | "email", prompt: a.prompt, ...(a.folder ? { folder: a.folder } : {}), ...(a.from ? { from: a.from } : {}), ...(a.subject ? { subject: a.subject } : {}), createdAt: a.createdAt, by: a.by }));
		return watches.length ? [{ agentId: "automations", watches }] : [];
	}

	// ── The clock ──

	/** Starts the clock: what's due fires (once, for what was missed while the engine was off). */
	start(): void {
		this.stopped = false;
		let changed = false;
		for (const a of this.store.automations) {
			if (a.on === "time" && a.next === undefined && a.cron) {
				a.next = nextOf(a, this.now());
				changed = true;
			}
		}
		if (changed) this.save();
		this.clock = AutomationClock.open({
			...(this.host.clockFile ? { file: this.host.clockFile } : {}),
			...(this.host.now ? { now: this.host.now } : {}),
			log: (line) => this.host.log(line),
			wanted: () => this.store.automations.filter((a) => this.sleeps(a)).map((a) => ({ id: a.id, sig: sigOf(a) })),
			next: (id, sig) => {
				const a = this.find(id);
				return a && this.sleeps(a) && sigOf(a) === sig ? a.next : undefined;
			},
			fire: (id, at) => this.due(id, at).catch((error: unknown) => this.host.log(`Automation ${id}: ${(error as Error).message}`)),
		}).catch((error: unknown) => {
			this.host.log(`Automations' clock didn't start: ${(error as Error).message}`);
			return undefined;
		});
		this.sync();
		this.watchBudgets();
	}

	/** A time automation that waits for its next fire. */
	private sleeps(a: Automation): boolean {
		return a.enabled && a.on === "time" && a.next !== undefined;
	}

	/** The list changed: the clock's tasks follow it. Nothing to do before `start` (the list is read then). */
	private sync(): void {
		void this.clock?.then((clock) => (this.stopped ? undefined : clock?.reconcile()));
	}

	/**
	 * After the Mac slept: the clock's timer was armed on a clock that stopped meanwhile, so what fell due while it
	 * slept would have waited up to an hour more. Armed again, it fires what's due now.
	 */
	woke(): void {
		void this.clock?.then((clock) => clock?.woke());
	}

	async stop(): Promise<void> {
		this.stopped = true;
		this.budgetWatch?.();
		this.budgetWatch = undefined;
		const clock = await this.clock;
		this.clock = undefined;
		await clock?.close();
	}

	/** A time automation's moment came (its task woke): it fires, and its next is set. A once that has fired goes. */
	private async due(id: string, at: number): Promise<void> {
		// Right after the engine starts, the app may not have handed over the keys yet: wait for it (at most a minute).
		await this.host.ready?.();
		const a = this.find(id);
		if (!a || !this.sleeps(a)) return;
		a.next = nextOf(a, this.now());
		await this.fire(a.id, "time", undefined, `time:${Math.floor(at / 60_000)}`, at).catch((error: unknown) => this.host.log(`Automation ${a.id}: ${(error as Error).message}`));
		if (a.at !== undefined && a.next === undefined) {
			this.store.automations = this.store.automations.filter((x) => x !== a);
			this.remember(a);
		}
		this.save();
		this.host.changed();
	}

	/**
	 * While a Piopio run works, its cost is checked each time the usage ledger records something (an answer, a web
	 * search): over its budget, it stops and says so (AU8). No timer: a run that spends nothing has nothing to check.
	 */
	private watchBudgets(): void {
		if (this.budgetWatch || this.stopped || !this.host.session || !this.host.onCostWritten) return;
		this.budgetWatch = this.host.onCostWritten(() => this.scheduleBudgetCheck());
	}

	/** One check at a time; writes during one ask for one more after it. */
	private scheduleBudgetCheck(): void {
		if (this.budgetCheck) {
			this.budgetAgain = true;
			return;
		}
		this.budgetCheck = this.checkBudgets()
			.catch(() => undefined)
			.finally(() => {
				this.budgetCheck = undefined;
				if (this.budgetAgain) {
					this.budgetAgain = false;
					this.scheduleBudgetCheck();
				}
			});
	}

	private async checkBudgets(): Promise<void> {
		const live = this.runs.filter((r) => !r.agent && r.conversation && (r.status === "running" || r.status === "waiting" || r.status === "interrupted"));
		if (!live.length) {
			this.budgetWatch?.();
			this.budgetWatch = undefined;
			return;
		}
		for (const r of live) {
			await this.refresh(r);
			const budget = this.find(r.automation)?.budgetPerRunUsd;
			if (budget === undefined || (r.costUsd ?? 0) < budget || (r.status !== "running" && r.status !== "waiting" && r.status !== "interrupted")) continue;
			await this.host.stopSession?.(r.conversation!).catch(() => undefined);
			r.status = "failed";
			r.summary = `Stopped at its budget of $${budget.toFixed(2)}`;
			this.saveRuns();
			this.host.changed();
		}
	}

	// ── Keeping ──

	private saved(watches: boolean): void {
		this.save();
		this.sync();
		this.host.changed();
		if (watches) this.host.watchesChanged();
	}

	private save(): void {
		mkdirSync(dirname(this.host.file), { recursive: true });
		writeFileAtomic(this.host.file, JSON.stringify(this.store, null, "\t"));
	}

	private saveRuns(): void {
		mkdirSync(dirname(this.host.runsFile), { recursive: true });
		writeFileAtomic(this.host.runsFile, JSON.stringify(this.runs, null, "\t"));
	}

	/** The migration's records (27 §6), written before anything runs. Ids already here are kept as they are. */
	adopt(automations: Automation[], runs: AutomationRun[]): void {
		for (const a of automations) if (!this.store.automations.some((x) => x.id === a.id)) this.store.automations.push(a);
		for (const r of runs) if (!this.runs.some((x) => x.id === r.id)) this.runs.push(r);
		this.runs.sort((x, y) => x.firedAt.localeCompare(y.firedAt));
		this.saveRuns();
		this.saved(automations.some((a) => a.on === "folder" || a.on === "email"));
	}
}

/** An automation's trigger in time, as its clock task was made for: a changed one gets a new task. */
function sigOf(a: Automation): string {
	return `${a.cron ?? ""}|${a.at ?? ""}|${a.tz ?? ""}`;
}
