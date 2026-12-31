/**
 * Session catalog + open runtimes. Phase 0 keeps the catalog in a JSON index;
 * it moves to catalog.db (SQLite + FTS) with the Phase 1 sidebar.
 */
import { NetworkFilter } from "./network-filter.js";
import { workshopCheck, workshopLaunch } from "./workshop/build.js";
import type { WorkshopProjects } from "./workshop/projects.js";
import { browserCaller, type BrowserCall, type BrowserSites } from "./tools/browser-tools.js";
import { agentComputerCaller, computerCaller, type AgentComputerCall, type ComputerCall, type ComputerUse } from "./tools/computer-tools.js";
import { gitKey, oneAtATime } from "./sessions/one-at-a-time.js";
import { releaseSimulators } from "./tools/simulator-holds.js";
import { isIosProject, shutDownSimulator, simulatorExtension } from "./tools/simulator-tools.js";
import type { ConnectorHub } from "./connectors/hub.js";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { listSubagents, matchModel, type Subagent } from "./custom-subagents.js";
import { getAgentDir, SessionManager } from "@earendil-works/pi-coding-agent";
import type { ApprovalAsk, ApprovalMode, ApprovalRule, ContainerRef, Decision, DecisionProgress, ModelRef, PromptResponse, Result, SessionSummary, TimelineItem, WorkOn } from "@piopio/protocol";
import { EngineError, type ModelHub } from "./models.js";
import type { EnginePaths } from "./paths.js";
import { CheckpointStore } from "./checkpoints.js";
import { attachmentsDir, copyAttachments, deleteAttachments, toolImageKeeper, type KeptAttachment } from "./attachment-files.js";
import { draftAgent, type AgentDraft } from "./agent-draft.js";
import { AgentWorktrees, type Adopted } from "./sessions/agent-worktrees.js";
import { inWorkshop, addWorktree, checkout, commitRest, git as runGit, mergeWorktree, removeWorktree, status as gitStatus } from "./git.js";
import { BuildRuntime, NOTES_FILE } from "./runtimes/build.js";
import { ClaudeCodeRuntime, type ToolAsk } from "./runtimes/claude-code.js";
import { CodingAgentRuntime } from "./runtimes/coding-agent-runtime.js";
import { agentSetupBlocking, claudeCodeProjectAllowed } from "./project-trust.js";
import { AcpRuntime } from "./runtimes/acp.js";
import { CodexRuntime } from "./runtimes/codex.js";
import { CodexAgent } from "./codex.js";
import { acpSpec } from "./acp.js";
import { ToolServer } from "./tool-server.js";
import { codeReviewExtension, MAX_DIFF, reviewPrompt as codeReviewPrompt, type ReviewBridge } from "./code-review.js";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { codingBrowserExtension } from "./tools/browser-tools.js";
import { codingConnectorsExtension } from "./connectors/extension.js";
import type { Revised } from "./connectors/revised.js";
import type { Decisions, Outcome } from "./decisions.js";
import { codingVisualsExtension } from "./tools/visuals.js";
import { commentsExtension, type CommentsBridge } from "./tools/comments.js";
import { Comments } from "./comments.js";
import { appConversationExtension, codingAppsExtension } from "./tools/apps-tool.js";
import { imagesExtension, type ImagesBridge } from "./tools/images-tool.js";
import { imageModel, makeImages } from "./images.js";
import type { Apps, MakeContext } from "./apps.js";
import { earlierExtension, type EarlierMessage } from "./tools/earlier.js";
import { historySdkExtension } from "./tools/history.js";
import { recallExtension, type RecallBridge } from "./tools/recall.js";
import { queuedNote } from "./timeline/queued.js";
import { sideExtension } from "./tools/side.js";
import { Coordinators } from "./sessions/coordinators.js";
import { broughtInNote, consultExtension, handedTo, handNote, otherAgentsSection } from "./consult.js";
import { AGENT_PROVIDERS, agentModelNamed, CLAUDE_CODE, EXTERNAL_AGENTS, externalAgentOf, isCodingAgent, taskModel, type ExternalAgent } from "./coding-agents.js";
import { earlierParts, firstCheckpoint, handoffBrief } from "./runtimes/handoff.js";
import { fileAnswers, fileItems, innerOf, pastItems, runnerName, sameRunner, SegmentedRuntime, type Segment } from "./runtimes/segments.js";
import { subagentsExtension, type TaskInput, parseVerdict, REVIEW_SYSTEM, reviewPrompt, PLAN_ENTRY, planFrom, readProjectFile, sandboxUnavailable, type CodingAgentId } from "@piopio/pi-extensions";
import type { PromptRequest } from "./runtimes/prompts.js";
import { unattendedAnswer } from "./factories/unattended.js";
import { LiveStatuses } from "./sessions/live.js";
import { AwayDecisions } from "./sessions/away-decisions.js";
import { WaitingOnYou } from "./sessions/waiting.js";
import { AboutWaiting, type AboutItem } from "./sessions/about-waiting.js";
import { waitingExtension } from "./tools/waiting.js";
import type { Runtime } from "./runtimes/runtime.js";
import { aboutMeExtension, aboutMeSdkExtension, type AboutMe } from "./about-me.js";
import type { Settings } from "./settings.js";
import type { ChatResources } from "./tools/chat-resources.js";
import { AgentRuntime, type AgentOpenOptions } from "./runtimes/agent.js";
import { writingExtension } from "./tools/writing.js";
import { durableVisualsExtension, visualChecker, type VisualCheck } from "./tools/visuals.js";
import { budgetIntro, fieldsText, placeExtension, reachedOn, type ProjectsBridge } from "@piopio/runtime";
import type { AgentFiles } from "./agent-files.js";
import { AgentFileStore } from "./agent-file-store.js";
import type { AppServices } from "./app-services.js";
import type { MemoryProviders } from "./memory.js";
import type { Extension } from "@earendil-works/pi-durable";
import type { WebOptions } from "./tools/web.js";
import { exportTranscript, type ExportFormat } from "./export.js";
import { SearchIndex } from "./search.js";
import { type Library, LibrarySearch, type LibraryOrigin, NOTE_PROMPT, noteRequest } from "./library.js";
import type { HistoryBridge, HistoryHit } from "./tools/history.js";
import type { Channels } from "./channels/manager.js";
import type { AgentWatchers } from "./watchers.js";
import { projectCommandLine } from "./project-commands.js";
import { mergeAndTearDown, needsSetup, runSetup, setupNote, tearDownWorktree, type ProjectScripts, type WorktreeHost } from "./worktree-setup.js";
import { restoreGitLink } from "./task-changes.js";
import type { Watchdog } from "./watchdog.js";
import type { GitHub } from "./github.js";
import { agentBridge, automationsExtension } from "./automations/tools.js";
import type { FactoryMaker } from "./factories/tools.js";
import { SCENARIO_STATION } from "./factories/scenarios.js";
import { trialNetwork, TRIAL_TOOLS } from "./factories/trial.js";
import { CHANGE_TOOLS, confinedChangeAnswer, confinedExtension, QUESTION_TOOLS } from "./confined.js";
import { turnError, type Automation } from "./automations/model.js";
import type { Automations } from "./automations/service.js";
import type { SessionEvent, Snapshot } from "@piopio/protocol";
import { CloudAgentView, type CloudLink } from "./cloud.js";
import { committedSecrets, copyKept, filesUnder, snapshotCommit, workBranch } from "./sessions/remote-build.js";
import { modelThere, sessionChecks } from "./sessions/move-review.js";
import { cannotMove, chatFiles, LOCAL_FOR_REMOTE, mirror, packRef, packSession, unpackSession, type SessionPack } from "./sessions/remote.js";
import type { SecretBroker } from "./secrets.js";
import { portsServedIn } from "./ports.js";
import { readJsonFile, writeFileAtomic } from "./atomic.js";
import { asksAboutLimit, WhenOut } from "./sessions/when-out.js";
import { UsedUp } from "./used-up.js";
import { SaveTimes } from "./save-times.js";
import { TEMPORARY_TITLE, type CatalogEntry } from "./sessions/catalog-entry.js";
import { PullRequests } from "./sessions/pull-requests.js";
import { SessionUsage } from "./sessions/usage.js";
import { LearnCards } from "./sessions/learn.js";
import { Children, FOREIGN_WAIT_MS, forgetCount, reader, THREAD_NOTE } from "./sessions/children.js";
import { Agents } from "./sessions/agents.js";
import { CONTINUE_PREFIX, continuationNote, staysAfterStop, TurnMarks } from "./sessions/turn-marks.js";
import { GIVE_UP_MS, NetworkWait } from "./sessions/network-wait.js";

/** A temporary chat lasts this long after its last message (docs/spec/14 M4). */
export const TEMPORARY_MS = 24 * 60 * 60_000;

/** Where Build sessions get their default approval mode and "always allow" rules (the projects). */
/**
 * Why a coding agent can't start in a project with this network (docs/spec/39 §6, 47 G3), or undefined. Coding agents
 * run their commands in their own process, which Piopio's network filter doesn't see, so they wait for the project to
 * be trusted (filtered) or its network turned on (off), as Full access does (39 NF3).
 */
export function codingAgentNetworkBlocking(network: "open" | "filtered" | "off", agent: string): string | undefined {
	if (network === "open") return undefined;
	const name = agent === "claude-code" ? "Claude Code" : agent.startsWith("codex") ? "Codex" : agent.startsWith("antigravity") ? "Antigravity" : "This coding agent";
	return network === "filtered"
		? `${name} runs its commands itself, outside Piopio's network filter, and you haven't trusted this project yet. Trust it (the project's settings › Permissions, or the banner above the conversation), or pick one of Piopio's own models, whose commands go through the filter.`
		: `${name} runs its commands itself, so it can't keep this project's network off. Turn the network on in the project's settings › Permissions, or pick one of Piopio's own models.`;
}

export type ApprovalPolicy = {
	/** The project that contains `cwd` (worktrees live under the project's id). */
	projectFor(cwd: string): { id: string; path: string } | undefined;
	modeFor(cwd: string): ApprovalMode;
	rulesFor(cwd: string): ApprovalRule[];
	addRule(cwd: string, rule: { kind: ApprovalRule["kind"]; pattern: string }): void;
	/** Folders linked to the project (docs/spec/18 §18). */
	foldersFor?(cwd: string): { path: string; edit: boolean }[];
	/** Its commands' network (docs/spec/39): open, filtered until it's trusted, or off. */
	networkFor?(cwd: string): "open" | "filtered" | "off";
	/** What a conversation hears about its pull request (docs/spec/17 §5). */
	prEventsFor?(cwd: string): "off" | "tell" | "act";
	/** The check after the agent's edits (05-build "Diagnostics"). */
	checkFor?<T = string | undefined>(cwd: string, detect?: (path: string) => T): T | string | undefined;
	/** Its Setup and Archive scripts, and whether it's trusted enough to run them (docs/spec/52 PJ1, PJ3). */
	scriptsFor?(cwd: string): ProjectScripts & { trusted: boolean };
};

export const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 20)}`;

/** `pushSecrets`: files that look like secrets in commits GitHub doesn't have yet, which you agreed to push. */
type MoveOptions = { next?: string; pushSecrets?: string[] };

export type CatalogListener = (change: { upserted: SessionSummary[]; removed: ContainerRef[] }) => void;

/** The profile an agent's browser tabs use (22 W3): its own (`agent:<id>`), or yours when its Setup says so. */
export function agentBrowserProfile(id: string, setting: { profile?: string } | undefined): string | undefined {
	return setting?.profile === "yours" ? undefined : `agent:${id}`;
}

type SessionChange = { model?: ModelRef; thinking?: string; web?: boolean; approvalMode?: ApprovalMode; planMode?: boolean; toolsOff?: string[] };

export class Sessions {
	private entries = new Map<string, CatalogEntry>();
	/** What each open conversation waits on you for (docs/spec/57 PP6): decisions read it. */
	readonly waiting = new WaitingOnYou((id) => this.open.has(id), () => this.onWaitingChanged?.());
	/** What each open conversation is doing now (`sessions.live`). */
	readonly live = new LiveStatuses((id) => this.open.has(id), (ref, status) => this.onLive?.(ref, status));
	/** One started, stopped or waits (an engine hook: `session.live`). */
	onLive?: ConstructorParameters<typeof LiveStatuses>[1];
	/** What open conversations wait on you for changed (an engine hook: decisions read it again). */
	onWaitingChanged?: () => void;
	/** Agents, here and in your cloud (sessions/agents.ts). */
	readonly agents = new Agents({
		get: (id) => this.entries.get(id),
		has: (id) => this.entries.has(id),
		set: (id, entry) => void this.entries.set(id, entry),
		all: () => this.entries.values(),
		entry: (ref) => this.entry(ref),
		agent: (ref) => this.agent(ref),
		isOpen: (id) => this.open.has(id),
		opened: (id) => this.open.get(id),
		forgetOpen: (id) => void this.open.delete(id),
		save: () => this.save(),
		changed: (entry) => this.changed(entry),
		log: (line) => this.log(line),
		home: () => this.paths.home,
		defaultModel: () => this.hub.defaultModel,
		getModel: (provider, id) => this.hub.models.getModel(provider, id),
		onInbox: (change) => this.onInbox?.(change),
		onAutomationsMigrated: (lines) => this.onAutomationsMigrated?.(lines),
		askTimeoutMs: () => this.agentAskTimeoutMs,
		agentHost: () => this.agentHost,
		automations: () => this.automations,
		channels: () => this.channels,
		watchers: () => this.watchers,
		secrets: () => this.secrets,
		cloud: () => this.cloud,
	});
	/** Subagents and side conversations: a conversation's children (sessions/children.ts). */
	readonly children = new Children({
		entry: (ref) => this.entry(ref),
		get: (id) => this.entries.get(id),
		all: () => this.entries.values(),
		create: (params) => this.create(params),
		runtime: (ref) => this.runtime(ref),
		save: () => this.save(),
		changed: (entry) => this.changed(entry),
		coordinators: () => this.coordinators,
		touch: (ref, firstInput) => this.touch(ref, firstInput),
		modeAt: (place, mode) => this.modeAt(place, mode),
		defaultMode: (cwd) => this.policy.modeFor(cwd),
		chatSettings: () => this.chat?.settings.get().chat,
		agentModel: async (agent, near, named) => {
			const models = await this.hub.listModels().catch(() => []);
			if (named) return agentModelNamed(agent, named, models);
			// The one last used with that agent, from your newest conversations.
			const recent = [...this.entries.values()].filter((e) => e.model).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((e) => e.model!);
			return taskModel(agent, models, near, recent);
		},
		piopioModel: () => this.piopioModel(),
		billingOf: async (model) => (await this.hub.listModels().catch(() => [])).find((m) => m.provider === model.provider && m.id === model.id)?.billing,
		subagentNamed: (place, name) => this.subagentsAt(place).find((a) => a.name === name),
		modelNamed: async (text, near) => matchModel(text, await this.hub.listModels().catch(() => []), near?.provider),
		projectNamed: (name) => this.projectNamed?.(name),
		setUp: async (child, signal) => {
			if (!child.setupPending || !child.projectPath || !child.cwd) return undefined;
			const host = this.worktreeHost();
			const note = needsSetup(child.projectPath, child.cwd, host) ? setupNote(await runSetup(child.projectPath, child.cwd, host, { signal }), host.scripts(child.projectPath).setup) : undefined;
			delete child.setupPending;
			this.save();
			return note;
		},
		finish: (ref, action, by) => this.finish(ref, action, by),
		copyHistory: (parent, child, beforeCall) => this.copyHistory(parent, child, beforeCall),
		afterRunningOut: (id) => this.whenOut.afterRunningOut(id),
	});

	/**
	 * `child` goes on from a copy of `parent`'s active branch (side conversations' `copy`, docs/spec/24 §4): pi's own fork
	 * into the child's folder, with the attachments, and a chat's files as Branch copies them.
	 */
	private async copyHistory(parent: CatalogEntry, child: CatalogEntry, beforeCall?: string): Promise<void> {
		const inner = innerOf(await this.runtime(parent.ref));
		if (!(inner instanceof BuildRuntime)) throw new EngineError("INVALID", "This conversation can't be copied.");
		child.sessionFile = inner.copyFor(child.cwd!, child.ref.kind === "thread" ? this.paths.chatsDir : this.piOverrides.piSessionDir, beforeCall);
		copyAttachments(this.paths.home, parent.ref.id, child.ref.id);
		if (child.ref.kind === "thread" && parent.cwd && resolve(parent.cwd).startsWith(`${resolve(this.paths.scratchDir)}/`) && existsSync(parent.cwd)) cpSync(parent.cwd, child.cwd!, { recursive: true });
		this.save();
	}

	/** Custom subagents a conversation at `place` can hand work to (roadmap PAR12): yours, and a trusted project's. */
	subagentsAt(place: string): Subagent[] {
		return listSubagents(this.piOverrides.piAgentDir ?? getAgentDir(), this.policy.projectFor(place)?.path ?? place);
	}
	/** What conversations spent: the usage ledger's side, Overview's names and every budget (sessions/usage.ts). */
	readonly usage = new SessionUsage({
		entry: (id) => this.entries.get(id),
		entries: () => this.entries.values(),
		automations: () => this.automations,
		ledger: () => this.hub.ledger,
		indexContainer: (entry) => this.indexContainer(entry),
		storedAnswers: (entry) => this.storedAnswers(entry),
		agentAnswers: async (entry) => {
			const agent = await this.open.get(entry.ref.id)?.catch(() => undefined);
			return agent instanceof AgentRuntime ? agent.answers() : undefined;
		},
	});
	/** /learn cards: what a conversation may write, saving one and taking it back (sessions/learn.ts). */
	readonly learn = new LearnCards({
		entry: (ref) => this.entry(ref),
		runtime: (ref) => this.runtime(ref),
		chat: () => this.chat,
		save: () => this.save(),
		changed: (entry) => this.changed(entry),
		reloadResources: () => this.reloadResources(),
	});
	/** Projects' coordinators and their records (sessions/coordinators.ts). */
	readonly coordinators: Coordinators;
	/** Which conversation coordinates a project changed; set by the engine (`projects.changed`). */
	onCoordinatorsChanged?: () => void;
	/** Conversations' pull requests (sessions/pull-requests.ts). */
	readonly prs = new PullRequests({
		entry: (ref) => this.entry(ref),
		entries: () => this.entries.values(),
		runtime: (ref) => this.runtime(ref),
		save: () => this.save(),
		changed: (entry) => this.changed(entry),
		youWrote: (ref) => this.youWrote(ref),
		touch: (ref) => this.touch(ref),
		utility: (system, prompt, scope, purpose) => this.hub.utility(system, prompt, scope, purpose ? { purpose } : {}),
		github: () => this.github,
		prEventsFor: (path) => this.policy.prEventsFor?.(path) ?? "tell",
		notify: (entry, message) => this.onAttention?.({ ref: entry.ref, title: entry.title, kind: "notify", message }),
		create: (params) => this.create(params),
		projectFor: (cwd) => this.policy.projectFor(cwd),
	});
	private open = new Map<string, Promise<Runtime>>();
	/** Worktrees its agent makes from its terminal, which the conversation then follows (docs/design/j3-ideas). */
	private agentWorktrees = new AgentWorktrees({
		entries: () => this.entries.values(),
		adopt: (entry, worktree) => this.adoptWorktree(entry, worktree),
		log: (line) => this.log(line),
	});
	private listeners = new Set<CatalogListener>();
	readonly search: SearchIndex;
	private searchReady = new Set<string>();
	private searchLoads = new Map<string, Promise<void>>();
	private indexedViews = new WeakSet<Runtime>();
	readonly checkpoints: CheckpointStore;
	/** Turns running now, so the next start knows which a stop cut (docs/spec/58 PU1). */
	readonly marks: TurnMarks;
	/** Comments on what you see (docs/spec/71), kept per conversation. */
	readonly comments: Comments;
	/** Conversations whose turn the network cut after pi's retries, waiting for it to come back (docs/spec/58 PU10). */
	readonly networkWait: NetworkWait;
	/** What goes on when a plan or credits run out (docs/spec/62). */
	readonly whenOut: WhenOut;
	/** An automation's run asks for credits: true when its own setting skips it instead (engine hook). */
	onCreditsAsked?: (ref: ContainerRef, next: string) => boolean;
	/** When each Offline conversation first lost the network, kept across its tries until one answers. */
	private readonly offlineSince = new Map<string, string>();
	/** Your conversations the startup sweep didn't send on: they ask "Continue where it left off?" (docs/spec/58 §16). */
	private readonly asking = new Set<string>();
	/** What conversations on your server wait on you for, shown and answered from here. */
	readonly away = new AwayDecisions({
		// A chat in a Worker has an object of its own, without decisions: it never asks.
		isThere: (id) => {
			const entry = this.entries.get(id);
			return Boolean(entry?.remote) && !(this.onWorker && entry!.ref.kind === "thread");
		},
		isJobThere: (job) => this.factoriesThere?.hasJob(job) ?? false,
		reminded: (decisions, days) => this.onAwayReminded?.(decisions, days),
		call: (method, params) => this.server().call(method, params),
		changed: () => this.onAwayDecisions?.(),
		finished: (event) => this.onAwayFinished?.(event),
		log: (line) => this.log(line),
	});
	/** What waits on your server changed (engine hooks: its decisions and how an allowed call ended). */
	onAwayDecisions?: () => void;
	onAwayReminded?: (decisions: Decision[], days: number) => void;
	/** Your factories on your server (docs/spec/56 SF42), set by the engine: they're followed on the same connection. */
	factoriesThere?: { any(): boolean; isThere(factory: string): boolean; hasJob(job: string): boolean; heard(method: string, params: unknown): void; sync(): Promise<void> };
	onAwayFinished?: (event: { id: string; progress: DecisionProgress }) => void;
	/** The asking list changed (the engine reads its decisions again). */
	onAsking?: () => void;
	policy: ApprovalPolicy = { projectFor: () => undefined, modeFor: () => "auto_edit", rulesFor: () => [], addRule: () => {} };
	/** Settings, About me and MCP for conversations (set by the engine). */
	chat?: { settings: Settings; aboutMe: AboutMe; mcpOff: () => string[]; resources: ChatResources };
	/** Agent folders and memory (set by the engine). */
	agentHost?: { files: AgentFiles; memory: MemoryProviders; app?: AppServices; place?: "mac" | "server" };
	private aboutMeExtensions = new Map<"thread" | "agent", Extension>();
	/** A Build session needs the user (a new prompt) or told them something (notify_user). */
	onAttention?: (change: { ref: ContainerRef; title: string; kind: "waiting" | "notify"; message: string }) => void;
	/** Tests: where the Claude Code / Codex CLIs are (default: PATH and the usual folders). */
	findExternal: (agent: ExternalAgent) => string | undefined = (agent) =>
		agent === "claude" ? this.hub.claudeCode.installed() : this.hub.acpAgents.find((a) => a.spec.id === AGENT_PROVIDERS[agent])?.command()?.command;
	/** The coding agents a task can go to. One that's signed out is offered: starting it says how to sign in. */
	private externalAgents(): ExternalAgent[] {
		// They run on this machine with its sign-ins, and a server's projects are in its workshop.
		if (this.workshop) return [];
		return EXTERNAL_AGENTS.filter((agent) => this.findExternal(agent));
	}

	/**
	 * What the agent reads with a message of yours that names others with @, and you don't see (docs/spec/60 HW3): the
	 * coding agents it hands work to, in Build. Piopio's own agent hears of your agents from consultExtension; a coding
	 * agent, here.
	 */
	mentionNote(ref: ContainerRef, text: string): string | undefined {
		const entry = this.entries.get(ref.id);
		if (!text.includes("@") || !entry || ref.kind === "agent" || entry.parent || entry.helper || entry.factory) return undefined;
		const build = ref.kind === "build";
		const own = this.agents.consultBridge().agents();
		const runs = entry.model?.provider;
		const hand = build ? handNote(handedTo(text, own).filter((a) => a !== externalAgentOf(runs)), this.externalAgents()) : undefined;
		const joined = isCodingAgent(runs) ? broughtInNote(text, own, build) : undefined;
		return [joined, hand].filter(Boolean).join("\n\n") || undefined;
	}

	/** The subagents a conversation can start, whoever runs it (docs/spec/17 §3, 60 HW1). */
	private taskBridge(entry: CatalogEntry) {
		return {
			start: (task: TaskInput) => this.children.startTask(entry.ref, task),
			stop: (id: string) => this.children.stopTask(entry.ref, id),
			send: (id: string, message: string) => this.children.sendTask(entry.ref, id, message),
			merge: (id: string) => this.children.mergeTask(entry.ref, id),
			any: () => [...this.entries.values()].some((e) => e.parent?.id === entry.ref.id),
			credits: (task: TaskInput) => this.children.credits(entry.ref, task),
		};
	}
	private namedAgents(entry: CatalogEntry) {
		return this.subagentsAt(entry.projectPath ?? entry.cwd!).map((a) => ({ name: a.name, description: a.description }));
	}
	/** Tests: a scripted auto reviewer (system prompt, prompt → its reply). */
	reviewer?: (system: string, prompt: string) => Promise<string | undefined>;
	/** How long ask_agent waits (tests shorten it). */
	agentAskTimeoutMs?: number;
	/** Tests: a scripted utility model for learned facts, a short quiet time, and a hook when learning ends. */
	agentLearn?: Pick<AgentOpenOptions, "learn" | "learnQuietMs" | "onLearned">;
	/** Everything that waits for the user (docs/spec/57 PP6); the engine sets it. */
	decisions?: Decisions;
	private readonly about = new AboutWaiting({ decisions: () => this.decisions, save: () => this.save() });
	/** What waits on Home that a message is about, as it goes with it (docs/spec/59 §4.5). */
	attachWaiting(ref: ContainerRef, items: readonly AboutItem[]) {
		return this.about.attach(this.entry(ref), items);
	}
	/** A call the user allowed ended: its decision's id, and how (docs/spec/59 WC14). */
	onCallEnded?: (decision: string, outcome: Outcome, reason?: string) => void;
	/** The Inbox changed (badges), with the approval an agent just asked for (notifications). */
	onInbox?: (change: { count: number; approval?: { agent: ContainerRef; agentName: string; approvalId: string; title: string } }) => void;
	/** Agents on Telegram and other channels from here (channels/manager.ts), set by the engine. */
	channels?: Channels;
	/** The Watchdog (docs/spec/17 §4), set by the engine: it follows every open Build session and chat. */
	watchdog?: Watchdog;
	/** GitHub (docs/spec/05-build G4–G8), set by the engine. */
	github?: GitHub;
	/** Event routines on this Mac (watchers.ts), and a webhook's local URL; set by the engine. */
	watchers?: AgentWatchers;
	hookUrl?: (agentId: string, triggerId: string) => string;
	/** Automations (docs/spec/27), set by the engine: agents and Piopio make them by asking. */
	automations?: Automations;
	/** What make_factory needs (docs/spec/56 §5.4); nothing on a server, which has no factories. */
	factoryMaker?: Omit<FactoryMaker, "project">;
	/** What an agent's schedules became (27 §6): lines for the migration report. Set by the engine. */
	onAutomationsMigrated?: (lines: string[]) => void;
	/** The engine's log, set by the engine. */
	log: (line: string) => void = () => {};
	/** How long catalog saves take, a line in the log every 200 (performance plan 2026-12, Wave 2). */
	private readonly saveTimes = new SaveTimes((line) => this.log(line));
	/** Your cloud (docs/spec/30 K1) and the Keychain, set by the engine. */
	cloud?: CloudLink;
	/** The Library (docs/spec/35 §4), set by the engine: it reads what search reads; new files without a note get one. */
	private libraryIndex?: Library;
	get library(): Library | undefined {
		return this.libraryIndex;
	}
	set library(library: Library | undefined) {
		this.libraryIndex = library;
		if (library) {
			library.describe = async (file, origin) => {
				const request = noteRequest(origin.ref.kind === "agent" ? this.agents.agentModels(origin.ref.id) : undefined, this.entries.get(origin.ref.id)?.model);
				if (!request) return undefined;
				return this.hub.utility(NOTE_PROMPT, `File: ${file.name}\nFrom the conversation: ${origin.title}\n\n${file.text}`, origin.ref.id, request);
			};
		}
	}
	secrets?: SecretBroker;
	/** Apps (docs/spec/35 §14), set by the engine: make_app in chats and Build. */
	apps?: Apps;

	constructor(
		private readonly paths: EnginePaths,
		private readonly hub: ModelHub,
		private readonly piOverrides: { piSessionDir?: string; piAgentDir?: string; trashDir?: string } = {},
		private readonly webOptions: WebOptions = {},
	) {
		// Utility, web search and embeddings are recorded by scope (a conversation's or an agent's id).
		this.hub.ledger.resolve = (scope) => {
			const entry = this.entries.get(scope);
			return entry ? this.usage.source(entry) : undefined;
		};
		this.search = new LibrarySearch(join(paths.home, "search.db"), {
			replaced: (key, items) => {
				const origin = this.libraryOrigin(key);
				if (origin) this.library?.observe(origin, items);
			},
			item: (key, item) => {
				const origin = this.libraryOrigin(key);
				if (origin) this.library?.observeItem(origin, item);
			},
			deleted: (id) => this.library?.forget(id),
		});
		this.coordinators = new Coordinators({
			dir: join(paths.home, "coordinators"),
			all: () => this.entries.values(),
			create: (params) => this.create(params),
			entry: (ref) => this.entry(ref),
			model: (wanted) => this.piopioModel(wanted),
			save: () => this.save(),
			changed: () => this.onCoordinatorsChanged?.(),
		});
		this.checkpoints = new CheckpointStore(join(paths.home, "checkpoints"));
		this.marks = new TurnMarks(paths.home);
		this.comments = new Comments(paths.home);
		this.networkWait = new NetworkWait({
			offlineSince: (id) => {
				const cut = this.entries.get(id)?.interrupted;
				return cut?.reason === "offline" ? Date.parse(cut.at) : undefined;
			},
			address: async (id) => {
				const entry = this.entries.get(id);
				const model = (this.open.has(id) ? (await this.open.get(id))?.snapshot().state.model : undefined) ?? entry?.model;
				return model ? (await this.hub.buildRuntime()).getModel(model.provider, model.id)?.baseUrl : undefined;
			},
			continue: async (id) => {
				const entry = this.entries.get(id);
				if (entry?.interrupted?.reason === "offline") await this.continueAfterStop(entry.ref, { by: "network" });
			},
			name: (id) => named(this.entries.get(id)),
			log: (line) => this.log(line),
		});
		this.whenOut = new WhenOut(
			{
				list: () => {
					const models = this.chat?.settings.get().models;
					return { next: models?.next ?? [], ask: models?.askBeforeCredits ?? true };
				},
				models: () => this.hub.listModels(),
				defaultModel: () => this.hub.defaultModel,
				entries: () => this.entries.values(),
				runtime: (ref) => this.runtime(ref),
				apply: (entry, model) => this.applyChange(entry.ref, { model }),
				automation: (entry) => this.isRun(entry),
				resumeQueued: (entry, runtime) => this.resumeQueued(entry, runtime),
				changed: (entry) => {
					this.save();
					this.changed(entry);
				},
				ask: (entry) => {
					const next = entry.interrupted?.next;
					if (next && this.onCreditsAsked?.(entry.ref, next)) return void this.dismissInterruption(entry.ref);
					this.ask(entry);
				},
				log: (line) => this.log(line),
				fullUntil: async (model) => {
					if (model.provider === CLAUDE_CODE) return this.hub.claudeCode.fullUntil(model);
					// Codex's plan too (docs/spec/70 CX8).
					const codex = this.hub.acpAgents.find((a): a is CodexAgent => a instanceof CodexAgent && a.spec.id === model.provider);
					return codex?.fullUntil(model);
				},
			},
			new UsedUp(paths.home),
		);
		// Temporary chats past their 24 hours go, checked now and every ten minutes (docs/spec/14 M4).
		this.expiry = setInterval(() => void this.expireTemporary(), 10 * 60_000);
		this.expiry.unref();
		setTimeout(() => void this.expireTemporary(), 5_000).unref();
		if (existsSync(paths.catalogIndex)) {
			for (const e of readJsonFile<CatalogEntry[]>(paths.catalogIndex, () => [])) {
				// Chat-lens sessions are Read only now (docs/spec/18 §4): the profile follows the approval mode.
				if (e.ref.kind === "build" && e.profile === "chat") e.approvalMode = "read_only";
				// Notebooks are gone (docs/spec/18 CF8): their files stay in spaces/, they no longer show.
				if ((e.ref.kind as string) === "space") continue;
				// Projects without a folder are folders now (CF4); their conversations stay, as conversations.
				delete (e as { projectId?: string }).projectId;
				// Debates are gone (2026-11-15): a debate thread opens as a chat with its author.
				delete (e as { debate?: unknown }).debate;
				// A side conversation or subagent the engine stopped in the middle of (a quit, a crash) is stopped until it goes on
				// (docs/spec/58 PU8: `continueCut`, then working again); one still queued stays queued, and starts after (§14).
				// One that waited for its plan wasn't cut: it goes on waiting (docs/spec/62).
				if (e.side?.state === "working" && e.interrupted?.reason !== "limit") e.side.state = "stopped";
				if (e.parent?.state === "working") e.parent.state = "stopped";
				// A move to your cloud the stop cut: it's there already, or it stayed here (docs/spec/55 §4.4).
				if (e.move && e.move.state !== "failed") {
					if (e.remote && !e.move.next) delete e.move;
					else e.move = { ...e.move, state: "failed", problem: e.remote ? "It moved, but Piopio stopped before sending your message." : "Piopio stopped before it moved, so it stayed on this Mac." };
				}
				// Temporary chats (docs/spec/14 M4) stay out of search and the Library, and their titles out of the ledger and
				// search's list of conversations, where engines before 2026-11-25 put them (re-audit V6).
				if (e.temporary) {
					this.search.skip(e.ref.id, true);
					this.search.deleteContainer(e.ref.id);
					this.hub.ledger.retitle(e.ref.id, TEMPORARY_TITLE);
				}
				this.entries.set(e.ref.id, e);
			}
		}
		this.recoverCut();
	}

	/**
	 * Turns the last stop cut (docs/spec/58 PU2): each such conversation is Interrupted, with what was queued kept,
	 * until you Continue or Dismiss it, or send something. Read once, before any conversation opens.
	 */
	private recoverCut(): void {
		const cuts = this.marks.recover();
		let changed = false;
		for (const [id, cut] of cuts) {
			const entry = this.entries.get(id);
			if (!entry || entry.ref.kind === "agent" || entry.remote) continue;
			entry.interrupted = cut.interrupted;
			if (cut.queued.length) entry.interruptedQueue = cut.queued;
			else delete entry.interruptedQueue;
			changed = true;
		}
		if (changed) this.save();
	}

	/**
	 * At startup, once the engine is ready (docs/spec/58 PU4, PU5): what the last stop cut goes on by itself, side
	 * conversations and subagents first (their parents may wait for them), `gapMs` apart so they
	 * don't all start at once. One that stays (cut again after going on once, or during a call that acts outside) waits
	 * for a person: a child's parent hears, and you get a notification for your own.
	 */
	async continueCut(gapMs = 1500): Promise<void> {
		const child = (e: CatalogEntry) => Boolean(e.side || e.parent);
		// The board's helpers don't go on: nothing collects their work since the board was removed (docs/spec/61 CO16).
		for (const e of [...this.entries.values()]) if (e.helper && e.interrupted) this.dismissInterruption(e.ref);
		const cut = [...this.entries.values()].filter((e) => e.interrupted).sort((a, b) => Number(child(b)) - Number(child(a)));
		// Your own conversations ask first unless After a restart says Continue (§16); work nobody watches goes on.
		const ask = this.afterRestart() === "ask";
		// The engine's log says what the restart found and what each does (docs/spec/58 §17).
		if (cut.length) {
			const how = cut.some((e) => e.interrupted!.reason === "crash") ? "Piopio stopped unexpectedly" : "Piopio quit";
			this.log(`After the stop (${how}): ${cut.length === 1 ? "1 conversation was" : `${cut.length} conversations were`} cut. After a restart: ${ask ? "Ask" : "Continue on their own"}.`);
		}
		let started = 0;
		for (const entry of cut) {
			// Offline for over an hour (PU10): it stopped checking, and waits for your Continue.
			if (entry.interrupted!.reason === "offline" && Date.now() - Date.parse(entry.interrupted!.at) > GIVE_UP_MS) {
				this.log(`${named(entry)} waited for the model over an hour: it asks before continuing.`);
				this.ask(entry);
				continue;
			}
			// Waiting for the model when the engine stopped (PU10): it keeps waiting, and goes on when the model answers.
			// The stop didn't cut a turn, so there's nothing to ask; the notice's "goes on when it's back" stays true.
			if (entry.interrupted!.reason === "offline") {
				this.log(`${named(entry)} keeps waiting for the model.`);
				this.networkWait.wait(entry.ref.id);
				continue;
			}
			// Its plan ran out (docs/spec/62): it still asks, or waits for its time (`whenOut` looks at the clock).
			if (entry.interrupted!.reason === "limit") {
				if (asksAboutLimit(entry.interrupted!)) this.ask(entry);
				continue;
			}
			const why = staysAfterStop(entry.interrupted!);
			if (why) {
				this.log(`${named(entry)} waits for a person: ${why}.`);
				this.waitsAfterStop(entry, why);
				continue;
			}
			if (ask && this.yours(entry)) {
				this.log(`${named(entry)} asks before continuing.`);
				this.ask(entry);
				continue;
			}
			if (started++ > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
			if (!entry.interrupted) continue; // Continued or dismissed meanwhile.
			await this.continueAfterStop(entry.ref, { auto: true }).catch((error: unknown) => this.log(`“${entry.title}” didn't go on after the stop: ${(error as Error).message}`));
		}
		// Then the children that were still queued, as their parents have room (§14).
		await this.children.startQueued().catch((error: unknown) => this.log(`Queued side conversations after the stop: ${(error as Error).message}`));
	}

	/** A cut turn that waits for a person (PU5): a child's parent hears; your own asks (§16). */
	private waitsAfterStop(entry: CatalogEntry, why: string): void {
		const text = `stopped in the middle when Piopio stopped, and won't go on by itself: ${why}. It goes on with Continue in its conversation.`;
		if (this.children.stoppedInMiddle(entry, text) === "elsewhere") return;
		this.ask(entry);
	}

	/** After a restart (§16): ask, or go on by itself. Unset: ask. */
	private afterRestart(): "ask" | "continue" {
		return this.chat?.settings.get().afterRestart ?? "ask";
	}

	/** One you started and watch: not a side conversation, subagent, helper, factory station or automation run. */
	private yours(entry: CatalogEntry): boolean {
		return !(entry.side || entry.parent || entry.helper || entry.factory || this.isRun(entry));
	}

	/** An automation's run as Piopio, from when its conversation is made (its record comes a moment later). */
	private isRun(entry: CatalogEntry): boolean {
		return this.runs.has(entry.ref.id) || Boolean(this.automations?.allRuns().some((r) => !r.agent && r.conversation === entry.ref.id));
	}
	private readonly runs = new Set<string>();

	/** It waits for your answer: Home, a notification and its own notice ask (the "interrupted" decisions). */
	private ask(entry: CatalogEntry): void {
		this.asking.add(entry.ref.id);
		this.onAsking?.();
	}

	/** What waits for "Continue where it left off?" now: asked after the stop, or waiting for the model. */
	interruptedPending(): { ref: ContainerRef; title: string; cut: NonNullable<CatalogEntry["interrupted"]> }[] {
		return [...this.entries.values()].flatMap((e) => {
			const cut = e.interrupted;
			if (!cut || (cut.reason === "limit" ? !asksAboutLimit(cut) : !this.asking.has(e.ref.id) && cut.reason !== "offline")) return [];
			return [{ ref: e.ref, title: e.title, cut }];
		});
	}

	/** Always Continue (§16): After a restart becomes Continue, and this one goes on. */
	async alwaysContinue(ref: ContainerRef): Promise<void> {
		this.chat?.settings.set({ afterRestart: "continue" });
		this.log("After a restart is now Continue on their own (Always Continue).");
		await this.continueAfterStop(ref);
	}

	/**
	 * Continue (docs/spec/58 PU3): the turn goes on from the cut, with a note on what got no result; then what was
	 * queued. `auto`: it goes on by itself at startup, and counts toward PU5's once.
	 */
	async continueAfterStop(ref: ContainerRef, options: { auto?: boolean; by?: "network" } = {}): Promise<void> {
		const entry = this.entry(ref);
		const cut = entry.interrupted;
		if (!cut) throw new EngineError("INVALID", "This conversation wasn't interrupted.");
		const runtime = await this.runtime(ref);
		if (runtime.snapshot().state.status === "running") throw new EngineError("BUSY", "It's already working.");
		if (cut.reason === "limit") {
			await this.whenOut.continue(entry, Boolean(cut.next));
			return this.touch(ref);
		}
		this.marks.continuing(ref.id, options.auto ? (cut.continued ?? 0) + 1 : 0);
		if (cut.running) {
			await runtime.submit(`${CONTINUE_PREFIX}${continuationNote(cut)}`, { whenBusy: "reject" });
		} else {
			// Only messages waited (for Setup or a compaction): the first starts the turn.
			const [first, ...rest] = entry.interruptedQueue ?? [];
			entry.interruptedQueue = rest;
			if (first) await runtime.submit(first.text, { whenBusy: "reject" });
		}
		this.log(`${named(entry)} ${options.auto ? "goes on by itself" : options.by === "network" ? "continues: the model answers again" : "continues (Continue)"}${entry.interruptedQueue?.length ? `, then ${entry.interruptedQueue.length} queued` : ""}.`);
		await this.resumeQueued(entry, runtime);
		this.touch(ref);
	}

	/** Wait for the plan instead of going on with credits (docs/spec/62 UO4). */
	waitForPlan(ref: ContainerRef): void {
		const entry = this.entry(ref);
		this.whenOut.wait(entry);
		void this.children.sideRanOut(entry).catch(() => undefined);
		this.asking.delete(ref.id);
		this.onAsking?.();
	}

	/** Before a message of yours goes: the model it should go to (docs/spec/62 UO6). A change that fails doesn't stop it. */
	async beforeSending(ref: ContainerRef): Promise<void> {
		const entry = this.entries.get(ref.id);
		if (!entry) return;
		await this.whenOut.beforeSending(entry).catch((error: unknown) => this.log(`“${entry.title}”: ${(error as Error).message}`));
		await this.simulatorArrived(entry).catch((error: unknown) => this.log(`“${entry.title}”: ${(error as Error).message}`));
	}

	/** Whether each open runtime was made with the simulator's tools (`simulatorFor` when it opened). */
	private withSimulator = new Map<string, boolean>();

	/**
	 * An app project made during the conversation (spec 68 §4.11): the runtime opened when the folder built nothing has
	 * no simulator. Before the next message it closes and opens again with it, as after a worktree is adopted; idle
	 * only, so a turn is never cut.
	 */
	private async simulatorArrived(entry: CatalogEntry): Promise<void> {
		const open = this.open.get(entry.ref.id);
		if (!open || this.withSimulator.get(entry.ref.id) !== false || !this.simulatorFor(entry)) return;
		const runtime = await open.catch(() => undefined);
		if (!runtime || runtime.snapshot().state.status !== "idle" || this.open.get(entry.ref.id) !== open) return;
		this.open.delete(entry.ref.id);
		await runtime.close();
		this.onRuntimeReplaced?.(entry.ref);
		this.log(`${named(entry)}: its project builds an app now, so it gets the simulator.`);
	}

	private async keepNotes(ref: ContainerRef, texts: readonly string[]): Promise<void> {
		const runtime = reader(await this.runtime(ref));
		for (const text of texts) {
			const note = queuedNote(text);
			if (note) await runtime?.sideNote(text, note);
		}
	}

	/** Dismiss (PU6): Interrupted no more, and what was queued comes back unsent, for the composer. */
	dismissInterruption(ref: ContainerRef): string[] {
		const entry = this.entry(ref);
		const cut = (entry.interruptedQueue ?? []).map((q) => q.text);
		// Reports that waited aren't words for the composer: they stay as notes, read on the next turn.
		const queued = cut.filter((text) => !queuedNote(text));
		const ranOut = entry.interrupted?.reason === "limit";
		if (!entry.interrupted && cut.length === 0) return [];
		this.log(`${named(entry)}: Not now${queued.length ? ` (${queued.length} queued back to the composer)` : ""}.`);
		delete entry.interrupted;
		delete entry.interruptedQueue;
		this.asking.delete(ref.id);
		this.offlineSince.delete(ref.id);
		this.networkWait.done(ref.id);
		this.save();
		this.changed(entry);
		if (cut.length > queued.length) void this.keepNotes(ref, cut).catch((error: unknown) => this.log(`${named(entry)}: its reports weren't kept: ${(error as Error).message}`));
		if (ranOut) void this.children.sideGaveUp(entry).catch(() => undefined);
		return queued;
	}

	/**
	 * A turn ended (PU10): after pi's retries ran out on the network or the provider, it's Interrupted · Offline and
	 * waits for the network; one that answered ends any waiting.
	 */
	private turnEnded(entry: CatalogEntry, runtime: Runtime): void {
		if (this.whenOut.ended(entry, runtime)) return;
		const failed = networkFailure(runtime.snapshot().items);
		if (!failed) {
			this.offlineSince.delete(entry.ref.id);
			this.networkWait.done(entry.ref.id);
			return;
		}
		const now = new Date().toISOString();
		const since = this.offlineSince.get(entry.ref.id) ?? now;
		this.offlineSince.set(entry.ref.id, since);
		const last = [...runtime.snapshot().items].reverse().find((i) => i.kind === "assistant");
		const why = last?.kind === "assistant" ? `${last.errorKind ?? "error"}: ${(last.errorDetail ?? last.error ?? "").split("\n")[0]!.slice(0, 160)}` : "an error";
		this.log(`${named(entry)} couldn't reach the model after the retries (${why}); it waits for it.`);
		entry.interrupted = { at: since, reason: "offline", startedAt: now, running: true };
		this.save();
		this.changed(entry);
		this.networkWait.wait(entry.ref.id);
	}

	/**
	 * A turn started on an Interrupted conversation (Continue, a message of yours, Ask again): it isn't Interrupted any
	 * more, and the messages that were queued go after it, in their order, as you sent them before the stop.
	 */
	private async resumeQueued(entry: CatalogEntry, runtime: Runtime): Promise<void> {
		if (!entry.interrupted && !entry.interruptedQueue?.length) return;
		const queued = entry.interruptedQueue ?? [];
		delete entry.interrupted;
		delete entry.interruptedQueue;
		this.asking.delete(entry.ref.id);
		this.save();
		this.changed(entry);
		if (queued.length === 0) return;
		// In the turn's own queue: a submit now could find pi not yet streaming and start a second turn beside it.
		if (runtime.queueAfter) await runtime.queueAfter(queued).catch((error: unknown) => this.log(`Queued messages after a stop: ${(error as Error).message}`));
		else for (const q of queued) await runtime.submit(q.text, { whenBusy: q.mode === "steer" ? "steer" : "followUp" }).catch(() => undefined);
	}

	get openCount(): number {
		return this.open.size;
	}

	list(kind?: string): SessionSummary[] {
		return [...this.entries.values()]
			.filter((e) => !kind || e.ref.kind === kind)
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
			.map(summary);
	}

	onChange(listener: CatalogListener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/**
	 * A conversation reported a problem with its task or setup (`report_problem`, roadmap HL2). It goes to you, not to a
	 * parent: a subagent's or a helper's report is about Piopio's setup too, which only you can fix. It's noted on the
	 * conversation you opened, so Open lands somewhere you know, and says which task it came from.
	 */
	private reportProblem(entry: CatalogEntry, problem: string): void {
		let root = entry;
		for (let i = 0; i < 8 && root.parent; i++) root = this.entries.get(root.parent.id) ?? root;
		this.watchdog?.report(root.ref, root === entry ? problem : `Its task “${entry.title}”: ${problem}`);
	}

	/** A conversation's subagents, theirs, and so on (not side conversations: those are yours to run). */
	private descendants(id: string): string[] {
		const out: string[] = [];
		const children = (of: string) => [...this.entries.values()].filter((e) => e.parent?.id === of);
		for (let next = children(id); next.length && out.length < 500; next = next.flatMap((e) => children(e.ref.id))) out.push(...next.map((e) => e.ref.id));
		return out;
	}

	private changed(entry: CatalogEntry): void {
		this.searchReady.delete(entry.ref.id);
		for (const l of this.listeners) l({ upserted: [summary(entry)], removed: [] });
	}

	/**
	 * Full access needs a project whose network is open (docs/spec/39 §2): it has no sandbox and asks nothing, so in a
	 * project whose network is filtered (one you added or cloned and haven't trusted) or off it's Auto-edit.
	 */
	private modeAt(place: string, mode: ApprovalMode): ApprovalMode {
		return mode === "full_auto" && (this.policy.networkFor?.(place) ?? "open") !== "open" ? "auto_edit" : mode;
	}

	/** The project folder a session works for: its own, a worktree's project, or an old board helper's (its worktree is elsewhere). */
	private placeOf(entry: CatalogEntry): string {
		return entry.projectPath ?? (entry.helper ? this.projectNamed?.(entry.helper.project)?.path : undefined) ?? entry.cwd!;
	}

	/** A factory's station ended its turn: whether its plan or credits ran out (docs/spec/56 SF16). */
	stationRanOut(ref: ContainerRef, runtime: Runtime): Promise<boolean> {
		return this.whenOut.stationRanOut(this.entry(ref), runtime);
	}

	async configure(ref: ContainerRef, change: SessionChange): Promise<void> {
		if (change.model) await this.whenOut.picked(this.entry(ref), change.model);
		await this.applyChange(ref, change);
	}

	private async applyChange(ref: ContainerRef, change: SessionChange): Promise<void> {
		const entry = this.entry(ref);
		if (change.approvalMode === "full_auto" && entry.cwd && this.modeAt(this.placeOf(entry), "full_auto") !== "full_auto") {
			throw new EngineError("INVALID", "Full access needs a trusted project: this one's commands run in the sandbox until you trust it (the project's settings › Permissions, or the banner above the conversation).");
		}
		if (change.approvalMode) {
			entry.approvalMode = change.approvalMode; // read by the runtime's approvals bridge
			entry.profile = change.approvalMode === "read_only" ? "chat" : "build"; // the runtime switches its tools
		}
		// Plan mode lives in the pi session (plan.ts): an open one takes it below; a closed one gets it in its file; one
		// with no file yet starts as this.
		if (change.planMode !== undefined && !this.open.has(ref.id) && !this.inPiSession(entry, (manager) => void (planFrom(manager.getBranch() as never) === change.planMode || manager.appendCustomEntry(PLAN_ENTRY, { on: change.planMode })))) {
			entry.planMode = change.planMode;
		}
		if (change.toolsOff) {
			// Read live by the runtimes; chat MCP tools are reinstalled, connector tools follow on the next turn.
			const list = [...new Set(change.toolsOff.filter((t) => /^(connector|mcp):.+/.test(t)))].sort();
			if (list.length) entry.toolsOff = list;
			else delete entry.toolsOff;
		}
		let replaced = false;
		const current = entry.model ?? this.hub.defaultModel;
		if (change.model && entry.coordinator && isCodingAgent(change.model.provider)) throw new EngineError("INVALID", "The coordinator runs on Piopio's own agent: choose one of your providers' models.");
		if (change.model && entry.ref.kind !== "agent" && !sameRunner(change.model, current)) {
			// Another agent takes over (docs/spec/31 CA7, 62 §5): a new runner, from a brief of where the work stands.
			await this.switchRunner(entry, current, change.model);
			replaced = true;
		}
		if (this.open.has(ref.id) && !replaced) await (await this.runtime(ref)).configure(change);
		if (change.web !== undefined) entry.web = change.web;
		if (change.model) entry.model = change.model;
		if (change.thinking === "default") delete entry.thinking;
		else if (change.thinking) entry.thinking = change.thinking;
		this.save();
		this.changed(entry);
		if (replaced) {
			await this.runtime(ref);
			this.onRuntimeReplaced?.(ref);
		}
	}

	// ── Review by an agent (docs/spec/05-build, roadmap PAR4) ─────────────────────────────────────

	/**
	 * Asks an agent to review this session's changes (since its first checkpoint; with none, its branch against the
	 * base), or pull request `pr` of the project's repository. The review is a Read-only session of its own; its findings
	 * land on this session's `review` (a pull request's, on the review's own).
	 */
	async review(ref: ContainerRef, pr?: number): Promise<ContainerRef> {
		const entry = this.entry(ref);
		if (entry.ref.kind !== "build" || !entry.cwd) throw new EngineError("INVALID", "Reviews are for Build sessions.");
		const cwd = entry.cwd;
		let target: string;
		let diff: string;
		let notes = "";
		if (pr !== undefined) {
			if (!this.github) throw new EngineError("INTERNAL", "GitHub isn't set up in this engine.");
			const repo = await this.github.repoOf(entry.projectPath ?? cwd);
			const p = await this.github.pullRequestDiff(`${repo.owner}/${repo.name}`, pr);
			target = `PR #${pr} · ${p.title}`;
			diff = p.diff;
			notes = `it's pull request #${pr} of ${repo.owner}/${repo.name} (${p.head} into ${p.base}), “${p.title}”. This folder may not have that branch checked out: judge the diff, and read files only for context${p.body.trim() ? `. Its description:\n\n${p.body.trim().slice(0, 4000)}` : ""}`;
		} else {
			const runtime = innerOf(await this.runtime(ref));
			const checkpointed = runtime instanceof BuildRuntime || runtime instanceof CodingAgentRuntime ? runtime : undefined;
			const changes = checkpointed ? await checkpointed.changes("session").catch(() => ({ files: [] })) : { files: [] };
			if (checkpointed && changes.files.length) {
				target = "this session's changes";
				diff = (await Promise.all(changes.files.map((f) => checkpointed.diff(f.path, "session").catch(() => "")))).join("\n");
			} else {
				const head = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
				const origin = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "origin/HEAD"]).catch(() => "")).trim();
				const candidates = [origin, "origin/main", "main", "origin/master", "master"].filter((b) => b && b !== head);
				let base = "";
				for (const b of candidates) {
					base = (await runGit(cwd, ["merge-base", "HEAD", b]).catch(() => "")).trim();
					if (base) {
						target = `branch ${head || "HEAD"} against ${b.replace(/^origin\//, "")}`;
						break;
					}
				}
				if (!base) throw new EngineError("INVALID", "There's nothing to review: this session changed nothing, and there's no base branch to compare with.");
				diff = await runGit(cwd, ["diff", base]);
				target ??= "this branch";
			}
		}
		if (!diff.trim()) throw new EngineError("INVALID", "There's nothing to review: no changes.");
		if (diff.length > MAX_DIFF) {
			diff = diff.slice(0, MAX_DIFF);
			notes = `${notes ? `${notes}; ` : ""}the diff was cut at ${MAX_DIFF.toLocaleString("en")} characters, so read the remaining files yourself`;
		}
		const reviewer = await this.create({ kind: "build", cwd: pr !== undefined ? (entry.projectPath ?? cwd) : cwd, title: pr !== undefined ? `Review · PR #${pr}` : `Review · ${entry.title}`, approvalMode: "read_only", ...(entry.model ? { model: entry.model } : {}) });
		const reviewerEntry = this.entry(reviewer);
		const owner = pr !== undefined ? reviewerEntry : entry;
		reviewerEntry.reviewFor = owner.ref;
		owner.review = { reviewer, target: target!, status: "running", findings: [], at: new Date().toISOString() };
		this.save();
		this.changed(owner);
		if (owner !== reviewerEntry) this.changed(reviewerEntry);
		const runtime = await this.runtime(reviewer);
		// A review that ends without reporting failed (its conversation says why).
		let started = false;
		const off = runtime.onEvents((events) => {
			for (const e of events) {
				if (e.type !== "state") continue;
				if (e.state.status === "running") started = true;
				if (started && e.state.status === "idle") {
					off();
					if (owner.review?.reviewer.id === reviewer.id && owner.review.status === "running") {
						owner.review = { ...owner.review, status: "failed", summary: "The review ended without reporting findings." };
						this.save();
						this.changed(owner);
					}
				}
			}
		});
		await runtime.submit(codeReviewPrompt(target!, notes), { whenBusy: "reject", attachments: [{ kind: "text", name: "changes.diff", mimeType: "text/x-diff", text: diff }] });
		this.touch(reviewer);
		return reviewer;
	}

	/** Fixing or setting aside one finding of a session's review. */
	reviewFinding(ref: ContainerRef, id: string, state: "open" | "fixing" | "dismissed"): void {
		const entry = this.entry(ref);
		const finding = entry.review?.findings.find((f) => f.id === id);
		if (!entry.review || !finding) throw new EngineError("NOT_FOUND", "That finding isn't in this session's review.");
		finding.state = state;
		this.save();
		this.changed(entry);
		if (state === "fixing") void this.watchFix(ref, id);
	}

	/**
	 * A finding sent to fix (the Review panel's Fix) is fixed once that turn finishes; a turn that's stopped or fails
	 * puts it back to open. One you dismiss or reopen meanwhile stays as you left it.
	 */
	private async watchFix(ref: ContainerRef, id: string): Promise<void> {
		const runtime = await this.runtime(ref).catch(() => undefined);
		if (!runtime) return;
		// The app sends the message first, so the turn is usually running already.
		let started = runtime.snapshot().state.status !== "idle";
		const off = runtime.onEvents((events) => {
			for (const e of events) {
				if (e.type !== "state") continue;
				if (e.state.status !== "idle") {
					started = true;
					continue;
				}
				if (!started) continue;
				off();
				const entry = this.entries.get(ref.id);
				const finding = entry?.review?.findings.find((f) => f.id === id);
				if (!entry || !finding || finding.state !== "fixing") return;
				const last = [...runtime.snapshot().items].reverse().find((i) => i.kind === "assistant");
				finding.state = last?.kind === "assistant" && last.status === "done" ? "fixed" : "open";
				this.save();
				this.changed(entry);
				return;
			}
		});
	}

	/** Where a review session's report_findings goes. */
	private reviewBridge(entry: CatalogEntry): ReviewBridge {
		return {
			report: (summary, findings) => {
				const owner = entry.reviewFor ? this.entries.get(entry.reviewFor.id) : undefined;
				if (!owner?.review || owner.review.reviewer.id !== entry.ref.id) return "This review was replaced by a newer one: nothing was reported.";
				owner.review = { ...owner.review, status: "done", summary, findings: findings.map((f, i) => ({ ...f, id: `f${i + 1}`, state: "open" as const })), at: new Date().toISOString() };
				this.save();
				this.changed(owner);
				return findings.length ? `Reported ${findings.length} finding${findings.length === 1 ? "" : "s"} to the user, who will fix or dismiss each one. You're done.` : "Reported: nothing to fix. You're done.";
			},
		};
	}

	/** A conversation's runtime was replaced (the server moves its subscriptions to the new one). */
	onRuntimeReplaced?: (ref: ContainerRef) => void;

	/**
	 * Closes the conversation's runner so the next open uses the new one (the caller sets the model). With messages, the
	 * current part becomes an earlier segment and the next one starts from a brief of it. Without any, it's dropped; and
	 * when the part before it ran on the runner you're going back to, that part is the current one again (an undo).
	 */
	private async switchRunner(entry: CatalogEntry, from: ModelRef, to: ModelRef): Promise<void> {
		const open = this.open.get(entry.ref.id);
		this.open.delete(entry.ref.id);
		const runtime = open ? await open.catch(() => undefined) : undefined;
		const items = runtime ? innerOf(runtime).snapshot().items : fileItems(entry.ref, entry);
		await runtime?.close().catch(() => undefined);
		if (items.some((i) => i.kind === "user")) {
			(entry.segments ??= []).push({ model: from, ...(entry.sessionFile ? { sessionFile: entry.sessionFile } : {}), ...(entry.agentFile ? { agentFile: entry.agentFile } : {}), at: new Date().toISOString() });
			delete entry.sessionFile;
			delete entry.agentFile;
			entry.handoff = true;
			return;
		}
		// Nothing said in this part: its files go.
		if (entry.agentFile) rmSync(entry.agentFile, { force: true });
		if (entry.sessionFile && existsSync(entry.sessionFile) && !readFileSync(entry.sessionFile, "utf8").includes('"type":"message"')) rmSync(entry.sessionFile, { force: true });
		delete entry.agentFile;
		delete entry.sessionFile;
		const previous = entry.segments?.at(-1);
		if (previous && sameRunner(previous.model, to)) {
			entry.segments!.pop();
			if (previous.sessionFile) entry.sessionFile = previous.sessionFile;
			if (previous.agentFile) entry.agentFile = previous.agentFile;
			if (!entry.segments!.length) delete entry.segments;
			delete entry.handoff;
		}
	}

	/** A temporary chat becomes a normal one (docs/spec/14 M4): searched from now on, with what it says so far. */
	async keep(ref: ContainerRef): Promise<void> {
		const entry = this.entry(ref);
		if (!entry.temporary) return;
		delete entry.temporary;
		this.search.skip(ref.id, false);
		this.save();
		this.changed(entry);
		// Its runtime was made without About me and earlier conversations: the next message opens it with them.
		const runtime = this.open.get(ref.id);
		if (runtime) {
			const r = await runtime.catch(() => undefined);
			if (r && r.snapshot().state.status !== "running") {
				this.open.delete(ref.id);
				await r.close();
			}
		}
		await this.backfillSearch();
	}

	/** Deletes temporary chats whose 24 hours are up (not one that's answering right now). */
	async expireTemporary(now = Date.now()): Promise<number> {
		let gone = 0;
		for (const entry of [...this.entries.values()]) {
			if (!entry.temporary || Date.parse(entry.temporary.expiresAt) > now) continue;
			const open = this.open.get(entry.ref.id);
			const r = open ? await open.catch(() => undefined) : undefined;
			if (r?.snapshot().state.status === "running") continue;
			await this.delete(entry.ref).then(() => gone++, () => undefined);
		}
		return gone;
	}

	rename(ref: ContainerRef, title: string): void {
		const entry = this.entry(ref);
		entry.title = title.trim().slice(0, 120) || entry.title;
		this.search.setTitle(ref.id, entry.title, entry.updatedAt);
		this.save();
		this.changed(entry);
		this.nameInPi(entry);
	}

	/**
	 * A conversation's title also goes into its pi session, as pi's own name entry: pi's CLI then lists it by that name,
	 * and `syncFolder`, which takes a name from the file, never brings an older one back. Only where pi keeps the
	 * session (not an agent's, nor one a coding agent runs).
	 */
	private nameInPi(entry: CatalogEntry): void {
		if (entry.ref.kind === "agent" || (entry.model && isCodingAgent(entry.model.provider))) return;
		const title = entry.title;
		const open = this.open.get(entry.ref.id);
		if (open) {
			void open.then((runtime) => {
				const inner = innerOf(runtime);
				if (inner instanceof BuildRuntime) inner.name(title);
			}, () => undefined);
			return;
		}
		this.inPiSession(entry, (manager) => void (manager.getSessionName() === title || manager.appendSessionInfo(title)));
	}

	/**
	 * Writes to the pi session file of a conversation that isn't open (a name, a setting kept as an entry). False when
	 * it has no file yet. The file keeps its date: this isn't activity, so the conversation stays where it was in every
	 * list.
	 */
	private inPiSession(entry: CatalogEntry, write: (manager: SessionManager) => void): boolean {
		const file = entry.sessionFile;
		if (entry.ref.kind === "agent" || (entry.model && isCodingAgent(entry.model.provider)) || !file || !existsSync(file)) return false;
		try {
			const { atimeMs, mtimeMs } = statSync(file);
			write(SessionManager.open(file));
			utimesSync(file, atimeMs / 1000, mtimeMs / 1000);
			return true;
		} catch (error) {
			this.log(`Couldn't write to the pi session of “${entry.title}”: ${(error as Error).message}`);
			return false;
		}
	}

	/** Full-text search across sessions, with the catalog's titles and refs. */
	async find(query: string, limit = 30, kind?: string) {
		await this.backfillSearch();
		return this.search.search(query, 5000).flatMap((hit) => {
			const destination = this.search.destination(hit.sessionId);
			const entry = destination ?? this.entries.get(hit.sessionId);
			return entry && this.entries.has(entry.ref.id) && (!kind || entry.ref.kind === kind)
				? [{ ref: entry.ref, title: entry.title, ...(hit.itemId ? { itemId: hit.itemId } : {}), kind: hit.kind, snippet: hit.snippet, at: hit.at }] : [];
		}).slice(0, Math.min(100, Math.max(1, limit)));
	}

	/**
	 * What a conversation may look into with search_conversations / read_conversation (tools/history.ts, docs/spec/14
	 * M4): in a project, its other conversations (Build sessions and chats); a chat without a project, the other chats
	 * without one. Not agents. One that only ran on models on this Mac is held back from a conversation whose model
	 * isn't on this Mac (14 Q1), unless the user brings it with @conversation.
	 */
	historyBridge(entry: CatalogEntry): HistoryBridge | undefined {
		const scopeOf = (e: CatalogEntry) =>
			e.ref.kind === "build" ? `project:${e.projectPath ?? e.cwd}` : e.ref.kind === "thread" ? (e.projectPath ? `project:${e.projectPath}` : "chats") : undefined;
		const scope = scopeOf(entry);
		// A temporary chat looks in no earlier conversation (docs/spec/14 M4); and none finds it, as it isn't indexed.
		if (!scope || entry.temporary) return undefined;
		// Off stops the tools (they aren't offered to a conversation that starts while it's off); the user's own
		// @conversation still works.
		const off = () => this.chat?.settings.get().memory.pastChats === false;
		const mine = (id: string) => {
			const e = this.entries.get(id);
			return e && id !== entry.ref.id && !e.temporary && e.factory?.station !== SCENARIO_STATION && scopeOf(e) === scope ? e : undefined;
		};
		// This conversation's model now (it can change between turns), and whether another's content may reach it.
		const here = () => (this.entries.get(entry.ref.id) ?? entry).model ?? this.hub.defaultModel;
		const allowed = (e: CatalogEntry) => this.hub.isLocalProvider(here().provider) || this.search.providers(e.ref.id).some((p) => !this.hub.isLocalProvider(p));
		const kindOf = (e: CatalogEntry) => (e.ref.kind === "build" ? "build" : "thread") as "thread" | "build";
		return {
			scope: scope === "chats" ? "the user's other chats" : "this project",
			off,
			search: async (query, limit) => {
				const seen = new Set<string>();
				const hits: HistoryHit[] = [];
				let withheld = 0;
				for (const hit of await this.find(query, 100)) {
					const e = !hit.ref.conversationId ? mine(hit.ref.id) : undefined;
					if (!e || seen.has(e.ref.id)) continue;
					seen.add(e.ref.id);
					if (!allowed(e)) {
						withheld++;
						continue;
					}
					if (hits.length < limit) hits.push({ id: e.ref.id, title: e.title, at: e.updatedAt, kind: kindOf(e), ...(hit.kind !== "title" ? { snippet: hit.snippet } : {}) });
				}
				return { hits, withheld };
			},
			read: async (id, by = "user") => {
				const e = mine(id);
				if (!e) return undefined;
				if (by === "model") {
					await this.backfillSearch();
					if (!allowed(e)) return "withheld";
				}
				return { title: e.title, at: e.updatedAt, kind: kindOf(e), items: await this.itemsOf(e) };
			},
		};
	}

	/**
	 * What an outside client may see (docs/spec/41 MS0): your conversations, Build sessions and chats, in the projects
	 * its grant allows, and loose chats when it allows them; never agents', helpers', subagents' or temporary ones. One
	 * that ran only on models on this Mac is held back (14 Q1): the client's model isn't one.
	 */
	outsideView(allows: { project: (folder: string) => boolean; loose: boolean }) {
		const folderOf = (e: CatalogEntry) => (e.ref.kind === "build" ? (e.projectPath ?? e.cwd) : e.ref.kind === "thread" ? e.projectPath : undefined);
		const visible = (e: CatalogEntry | undefined): e is CatalogEntry => {
			if (!e || (e.ref.kind !== "build" && e.ref.kind !== "thread") || e.temporary || e.parent || e.helper || e.factory?.station === SCENARIO_STATION) return false;
			const folder = folderOf(e);
			return folder ? allows.project(folder) : e.ref.kind === "thread" && allows.loose;
		};
		const localOnly = (e: CatalogEntry) => !this.search.providers(e.ref.id).some((p) => !this.hub.isLocalProvider(p)) && this.search.providers(e.ref.id).length > 0;
		// Whether it's working or waiting on you now: only an open conversation can be.
		const status = async (e: CatalogEntry): Promise<"working" | "needs_you" | "idle"> => {
			const open = this.open.get(e.ref.id);
			const state = open ? (await open.catch(() => undefined))?.snapshot().state.status : undefined;
			return state === "waiting_approval" ? "needs_you" : state === "running" ? "working" : "idle";
		};
		const line = async (e: CatalogEntry) => ({ id: e.ref.id, title: e.title, kind: (e.ref.kind === "build" ? "build" : "chat") as "build" | "chat", ...(folderOf(e) ? { folder: folderOf(e)! } : {}), updatedAt: e.updatedAt, status: await status(e) });
		type Line = Awaited<ReturnType<typeof line>>;
		return {
			/** One the grant may see: its ref, project folder and who started it. */
			conversation: (id: string) => {
				const e = this.entries.get(id);
				return visible(e) ? { ref: e.ref, ...(folderOf(e) ? { folder: folderOf(e)! } : {}), ...(e.startedBy ? { startedBy: e.startedBy } : {}) } : undefined;
			},
			/** Newest first; `folder` a project's (null: loose ones). */
			list: (folder: string | null | undefined, limit: number): Promise<Line[]> =>
				Promise.all(
					[...this.entries.values()]
						.filter((e) => visible(e) && (folder === undefined || (folder === null ? !folderOf(e) : folderOf(e) === folder)))
						.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
						.slice(0, limit)
						.map(line),
				),
			search: async (query: string, limit: number) => {
				await this.backfillSearch();
				const seen = new Set<string>();
				const hits: (Line & { snippet?: string })[] = [];
				let withheld = 0;
				for (const hit of await this.find(query, 200)) {
					const e = !hit.ref.conversationId ? this.entries.get(hit.ref.id) : undefined;
					if (!visible(e) || seen.has(e.ref.id)) continue;
					seen.add(e.ref.id);
					if (localOnly(e)) withheld++;
					else if (hits.length < limit) hits.push({ ...(await line(e)), ...(hit.kind !== "title" ? { snippet: hit.snippet } : {}) });
				}
				return { hits, withheld };
			},
			read: async (id: string): Promise<{ line: Line; items: readonly TimelineItem[] } | "withheld" | undefined> => {
				const e = this.entries.get(id);
				if (!visible(e)) return undefined;
				await this.backfillSearch();
				if (localOnly(e)) return "withheld";
				return { line: await line(e), items: await this.itemsOf(e) };
			},
		};
	}

	/**
	 * A conversation an outside client starts (docs/spec/41 MS1): in a project (a Build session, in a worktree of its
	 * own when asked and the folder is a git repository) or loose (a chat), marked as the client's.
	 */
	async startForOutside(input: { folder?: string; mode: ApprovalMode; planMode?: boolean; model?: ModelRef; worktree?: boolean; title: string; startedBy: NonNullable<CatalogEntry["startedBy"]> }): Promise<ContainerRef> {
		const slug = input.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "task";
		const workOn: WorkOn | undefined = input.folder && input.worktree && input.mode !== "read_only" && (await gitStatus(input.folder)).repo ? { kind: "worktree", branch: `outside/${slug}-${randomUUID().slice(0, 4)}` } : undefined;
		const ref = await this.create({
			kind: input.folder ? "build" : "thread",
			...(input.folder ? { cwd: input.folder, approvalMode: this.modeAt(input.folder, input.mode) } : {}),
			...(input.model ? { model: input.model } : {}),
			...(input.planMode ? { planMode: true } : {}),
			...(workOn ? { workOn } : {}),
			title: input.title,
		});
		const entry = this.entry(ref);
		entry.startedBy = input.startedBy;
		this.save();
		this.changed(entry);
		return ref;
	}

	/**
	 * What asking Piopio through one of your agents needs of the catalog (docs/spec/65, agent-projects.ts): its
	 * conversations are Build ones in the project, Read only, marked "from <agent>" (41 PM7's line and bar).
	 */
	askedThroughHost() {
		return {
			entries: () => this.entries.values(),
			get: (id: string) => this.entries.get(id),
			create: async (params: { cwd: string; title: string; model?: ModelRef; confined?: CatalogEntry["confined"]; worktree?: string; askedThrough: NonNullable<CatalogEntry["askedThrough"]> }): Promise<ContainerRef> => {
				const change = params.askedThrough.level === "changes";
				// A change works in a worktree of its own, always (docs/spec/65 PA6), in Auto-edit.
				if (change && !(await gitStatus(params.cwd)).repo) throw new EngineError("INVALID", "This project isn't a git repository, so Piopio can't make a change apart from it.");
				const ref = await this.create({
					kind: "build",
					cwd: params.cwd,
					title: params.title,
					approvalMode: change ? "auto_edit" : "read_only",
					...(change && params.worktree ? { workOn: { kind: "worktree" as const, branch: params.worktree } } : {}),
					...(params.model ? { model: params.model } : {}),
					...(params.confined ? { confined: params.confined } : {}),
					askedThrough: params.askedThrough,
				});
				const entry = this.entry(ref);
				entry.startedBy = { client: params.askedThrough.agent.name, grantId: `agent:${params.askedThrough.agent.id}`, access: change ? "supervised" : "read_only" };
				this.save();
				this.changed(entry);
				return ref;
			},
			submit: async (ref: ContainerRef, text: string): Promise<void> => {
				const runtime = await this.runtime(ref);
				const first = runtime.snapshot().items.length === 0;
				await runtime.submit(text, { whenBusy: "followUp" });
				this.touch(ref, first ? text : undefined);
			},
			abort: async (ref: ContainerRef): Promise<void> => (await this.runtime(ref)).abort(),
			// A change's worktree: commits its base doesn't have, or files not committed yet (PA18).
			hasWork: async (ref: ContainerRef): Promise<boolean> => {
				const entry = this.entry(ref);
				if (!entry.worktree || entry.worktree.finished || !entry.cwd) return false;
				if ((await gitStatus(entry.cwd)).files.length) return true;
				const ahead = await runGit(entry.cwd, ["rev-list", "--count", "--end-of-options", `${entry.worktree.base}..HEAD`]).catch(() => "0");
				return Number(ahead.trim()) > 0;
			},
			// What's left committed, then pushed and opened as a draft by the engine, with your sign-in (PA18).
			openDraftPr: async (ref: ContainerRef, note: string): Promise<{ number: number; url: string }> => {
				const entry = this.entry(ref);
				await commitRest(entry.cwd!, entry.title);
				const draft = await this.prs.draft(ref);
				const pr = await this.prs.create(ref, { title: draft.title, body: `${draft.body}${draft.body ? "\n\n" : ""}${note}`, draft: true });
				return { number: pr.number, url: pr.url };
			},
			// Its pull request merged or closed (PA20): the worktree goes, its work being on GitHub.
			archive: async (ref: ContainerRef): Promise<void> => void (await this.finish(ref, "discard")),
			save: () => this.save(),
			changed: (entry: CatalogEntry) => this.changed(entry),
		};
	}

	/** A conversation's ref by its id. */
	refFor(id: string): ContainerRef {
		const e = this.entries.get(id);
		if (!e) throw new EngineError("NOT_FOUND", `No conversation ${id}.`);
		return e.ref;
	}

	/** The outside agent that started a conversation, if one did. */
	startedByOf(id: string): CatalogEntry["startedBy"] {
		return this.entries.get(id)?.startedBy;
	}

	/** The conversations a grant started. */
	startedByGrant(grantId: string): string[] {
		return [...this.entries.values()].filter((e) => e.startedBy?.grantId === grantId).map((e) => e.ref.id);
	}

	/** A conversation's items without keeping it open: Build history straight from its file (no extensions, no key). */
	private async itemsOf(entry: CatalogEntry): Promise<readonly TimelineItem[]> {
		const open = this.open.get(entry.ref.id);
		if (open) return (await open).snapshot().items;
		if (entry.ref.kind === "build" || entry.ref.kind === "thread") return this.storedItems(entry);
		const runtime = await this.runtime(entry.ref);
		const items = runtime.snapshot().items;
		this.open.delete(entry.ref.id);
		await runtime.close();
		return items;
	}

	/**
	 * Where a Library item came from (docs/spec/35 §4.2), from search's key: a conversation's id, or an agent's id and
	 * one of its conversations ("<agent>/person:<contact>", "<agent>/run:<id>"). Who made it is Piopio, or the agent.
	 */
	private libraryOrigin(key: string): LibraryOrigin | undefined {
		const slash = key.indexOf("/");
		const id = slash < 0 ? key : key.slice(0, slash);
		const entry = this.entries.get(id);
		if (!entry) return undefined;
		const ref: ContainerRef = slash < 0 ? entry.ref : { ...entry.ref, conversationId: key.slice(slash + 1) };
		const scratch = resolve(this.paths.scratchDir);
		const chatFolder = entry.ref.kind === "thread" && entry.cwd && resolve(entry.cwd).startsWith(`${scratch}/`) ? entry.cwd : undefined;
		return {
			ref,
			title: this.search.destination(key)?.title ?? entry.title,
			by: entry.ref.kind === "agent" ? entry.title : "Piopio",
			...(entry.ref.kind === "build" ? { project: entry.projectPath ?? entry.cwd } : {}),
			...(chatFolder ? { chatFolder } : {}),
		};
	}

	/** Index all active branches, including agent conversations. */
	async backfillSearch(): Promise<number> {
		let count = 0;
		for (const entry of [...this.entries.values()]) {
			if (this.searchReady.has(entry.ref.id)) continue;
			let pending = this.searchLoads.get(entry.ref.id);
			if (!pending) {
				pending = this.indexContainer(entry);
				this.searchLoads.set(entry.ref.id, pending);
				pending.finally(() => this.searchLoads.delete(entry.ref.id)).catch(() => {});
			}
			try { await pending; count++; } catch { /* Retry unreadable/missing files on the next search. */ }
		}
		return count;
	}

	private async indexContainer(entry: CatalogEntry): Promise<void> {
		// Searching unopened Build history must not load project extensions or require a provider key.
		if ((entry.ref.kind === "build" || entry.ref.kind === "thread") && !this.open.has(entry.ref.id)) {
			const items = this.storedItems(entry);
			if (!items.length) return;
			this.search.setDestination(entry.ref.id, entry.ref, entry.title, entry.updatedAt);
			this.search.replaceSession(entry.ref.id, entry.title, entry.updatedAt, items);
			this.usage.record(entry, items);
			this.searchReady.add(entry.ref.id);
			return;
		}
		const wasOpen = this.open.has(entry.ref.id);
		const runtime = await this.runtime(entry.ref);
		const refs: { ref: ContainerRef; title: string }[] = [{ ref: entry.ref, title: entry.title }];
		if (entry.ref.kind === "agent") {
			for (const person of await this.agents.agentConversations(entry.ref)) if (person.started && person.role !== "owner") refs.push({ ref: { ...entry.ref, conversationId: person.conversationId }, title: `${entry.title} › ${person.name}` });
			for (const run of (await this.agents.agentRuns(entry.ref)).runs) refs.push({ ref: { ...entry.ref, conversationId: `run:${run.id}` }, title: `${entry.title} › Run ${run.id}` });
		}
		for (const { ref, title } of refs) {
			const view = ref.conversationId ? await this.runtime(ref) : runtime;
			const key = ref.conversationId ? `${ref.id}/${ref.conversationId}` : ref.id;
			this.search.setDestination(key, ref, title, entry.updatedAt);
			this.search.replaceSession(key, title, entry.updatedAt, view.snapshot().items);
			this.usage.record({ ...entry, ref: { ...ref, id: key }, title }, view.snapshot().items);
			if (!this.indexedViews.has(view)) {
				this.indexedViews.add(view);
				view.onEvents(events => this.index({ ...entry, ref: { ...ref, id: key }, title }, events));
			}
		}
		if (!wasOpen && entry.ref.kind !== "agent") {
			this.open.delete(entry.ref.id);
			await runtime.close();
		}
		this.searchReady.add(entry.ref.id);
	}

	/** Keeps the search index and the usage ledger in step with what the session shows. */
	private index(entry: CatalogEntry, events: readonly SessionEvent[]): void {
		const id = entry.ref.id;
		for (const event of events) {
			switch (event.type) {
				case "item.added":
				case "item.updated":
					this.search.upsertItem(id, event.item);
					this.usage.record(entry, [event.item]);
					break;
				case "item.replaced":
					this.search.upsertItem(id, event.item, event.oldId);
					this.usage.record(entry, [event.item]);
					break;
				case "item.removed":
					// A removed answer (a branch left, a retry) was still paid for: the ledger keeps it.
					this.search.removeItem(id, event.itemId);
					break;
				case "resnapshot":
					this.search.replaceSession(id, entry.title, entry.updatedAt, event.snapshot.items);
					this.usage.record(entry, event.snapshot.items);
					break;
			}
		}
	}

	/**
	 * Copies a thread into a new one that continues from `itemId` (inclusive) of the active branch.
	 * The SQLite file is copied with VACUUM INTO, so the source can stay open.
	 */
	async fork(ref: ContainerRef, itemId: string): Promise<ContainerRef> {
		const source = this.entry(ref);
		if (ref.kind === "build") {
			// pi writes the new session file next to this one; the folder sync picks it up like a CLI session.
			const runtime = await this.build(ref);
			const file = runtime.forkFile(itemId);
			await this.syncFolder(source.cwd!);
			const copy = [...this.entries.values()].find((e) => e.sessionFile === file);
			if (!copy) throw new EngineError("INTERNAL", "The new session didn't show up.");
			copy.title = `${source.title} (fork)`;
			copyAttachments(this.paths.home, ref.id, copy.ref.id);
			if (source.model) copy.model = source.model;
			this.save();
			this.changed(copy);
			return copy.ref;
		}
		if (ref.kind !== "thread") throw new EngineError("INVALID", "Only conversations can be branched into a new one.");
		const runtime = await this.build(ref);
		if (runtime.snapshot().state.status === "running") throw new EngineError("BUSY", "Wait for the answer to finish before branching into a new thread.");
		// pi writes the branched session file next to this one, in chatsDir.
		const file = runtime.forkFile(itemId);
		const now = new Date().toISOString();
		const copy: CatalogEntry = { ...structuredClone(source), ref: { kind: "thread", id: newId("thr") }, title: `${source.title} (branch)`, createdAt: now, updatedAt: now, sessionFile: file };
		delete copy.file;
		delete copy.continuedIn;
		// Earlier parts (another runner, docs/spec/31 CA7): the branch's own copies, so deleting either keeps the other's.
		if (source.segments) copy.segments = source.segments.map((s, i) => copyPart(s, `${copy.ref.id}-part${i}`, join(this.paths.chatsDir, "agents")));
		copy.cwd = this.scratch(copy.ref.id);
		// The files the chat made, so the branch's cards open its own copies (BuildRuntime's chatRelocate).
		if (source.cwd && resolve(source.cwd).startsWith(`${resolve(this.paths.scratchDir)}/`) && existsSync(source.cwd)) cpSync(source.cwd, copy.cwd, { recursive: true });
		copyAttachments(this.paths.home, ref.id, copy.ref.id);
		if (copy.temporary) this.search.skip(copy.ref.id, true);
		this.entries.set(copy.ref.id, copy);
		this.save();
		this.changed(copy);
		return copy.ref;
	}

	/**
	 * Any conversation: a chat, a Build session, an agent's chat with you, a contact, another agent, or one of its runs.
	 * The header says which; an agent's answers carry its name.
	 */
	async export(ref: ContainerRef, format: ExportFormat) {
		const entry = this.entry(ref);
		const items = (await this.runtime(ref)).snapshot().items;
		const conversation = ref.conversationId;
		let title = entry.title;
		let what = entry.ref.kind === "thread" ? "Chat" : entry.ref.kind === "build" ? "Build session" : "Agent";
		const folder = entry.projectPath ?? entry.cwd;
		if (entry.ref.kind === "build" && folder) what += ` in ${basename(folder)}`;
		if (entry.ref.kind === "agent" && conversation?.startsWith("run:")) {
			const run = (await this.agents.agentRuns(entry.ref)).runs.find((r) => r.id === conversation.slice(4));
			title = `${entry.title} › Run ${run ? localMinute(run.firedAt) : conversation.slice(4)}`;
			what = "Agent run";
		} else if (entry.ref.kind === "agent" && conversation) {
			title = this.search.destination(`${ref.id}/${conversation}`)?.title ?? title;
			what = conversation.startsWith("agent:") ? "Between agents" : "Agent conversation";
		}
		// The comments on what you saw go at the end, as a list (docs/spec/71 DV3).
		const comments = entry.ref.kind === "agent" ? [] : this.comments.list(entry.ref).comments;
		return exportTranscript(title, items, format, { what, ...(entry.ref.kind === "agent" ? { speaker: entry.title } : {}), ...(comments.length ? { comments } : {}) });
	}

	/**
	 * Threads lose their history file. A build session's pi file goes to the Trash (it would be found
	 * again on disk otherwise, and the pi CLI would still list it).
	 */
	async delete(ref: ContainerRef): Promise<void> {
		const entry = this.entry(ref);
		this.notMoving(ref);
		// A coordinator's threads stay, as conversations of their own (docs/spec/61 §4.4).
		if (entry.coordinator) await this.removeCoordinator(entry.coordinator.project);
		// On your server: deleted there, then forgotten here (it has no files here). One left behind on a cloud this Mac
		// disconnected from is only forgotten here.
		if (entry.remote) {
			if (this.cloud?.connected) await this.remote(ref).call("sessions.delete", { ref }).catch((error: unknown) => {
				if (!(error instanceof EngineError && error.code === "NOT_FOUND")) throw error;
			});
			await this.closeRemoteView(ref.id);
			rmSync(this.keptDir(ref.id), { recursive: true, force: true });
		}
		this.waitingMoves.delete(ref.id);
		const runtime = this.open.get(ref.id);
		this.open.delete(ref.id);
		if (runtime) await (await runtime.catch(() => undefined))?.close();
		// Its simulators are free for others, and what Piopio started for it shuts down (docs/spec/68 PN6, PN7).
		if (process.platform === "darwin") await releaseSimulators(ref.id, shutDownSimulator).catch(() => undefined);
		await this.dropWorktree(entry);
		// A file another conversation still reads stays: branches made before 2026-11-22 share their earlier parts with
		// the chat they came from.
		const others = new Set([...this.entries.values()].filter((e) => e !== entry).flatMap(historyFiles));
		const mine = (file: string | undefined): file is string => Boolean(file) && !others.has(file!);
		if (mine(entry.file)) for (const suffix of ["", "-wal", "-shm"]) rmSync(entry.file + suffix, { force: true });
		// A coding agent's conversation: Piopio's copy of its transcript. A chat's own sessions in the agents go too (a
		// Build session's stay, as its pi file goes to the Trash: you may carry on in the agent's CLI).
		const agentParts = [{ model: entry.model, agentFile: entry.agentFile }, ...(entry.segments ?? [])].filter((p) => mine(p.agentFile) && p.model && isCodingAgent(p.model.provider));
		if (entry.ref.kind === "thread" && entry.cwd) {
			for (const part of agentParts) {
				const sessionId = (() => {
					try {
						return (JSON.parse(readFileSync(part.agentFile!, "utf8")) as { sessionId?: string }).sessionId;
					} catch {
						return undefined;
					}
				})();
				if (sessionId) void this.hub.forgetAgentSession(part.model!.provider, sessionId, entry.cwd).catch(() => undefined);
			}
		}
		for (const file of [entry.agentFile, ...(entry.segments ?? []).map((s) => s.agentFile)]) if (mine(file)) rmSync(file, { force: true });
		// Earlier parts' pi sessions go as the current one does: deleted for a chat, to the Trash for Build.
		for (const s of entry.segments ?? []) {
			if (!mine(s.sessionFile) || !existsSync(s.sessionFile)) continue;
			if (entry.ref.kind === "thread") rmSync(s.sessionFile, { force: true });
			else moveToTrash(s.sessionFile, this.piOverrides.trashDir ?? join(homedir(), ".Trash"));
		}
		if (entry.ref.kind === "thread") {
			// A chat's files are Piopio's own (chatsDir, scratchDir): they go, as a chat's history always did.
			if (mine(entry.sessionFile)) rmSync(entry.sessionFile, { force: true });
			const folder = this.chatFolder(entry);
			if (folder) rmSync(folder, { recursive: true, force: true });
		} else if (mine(entry.sessionFile) && entry.factory?.station === SCENARIO_STATION) {
			// It holds the scenario it wrote, which nothing else may (docs/spec/56 SF11): not even the Trash.
			rmSync(entry.sessionFile, { force: true });
		} else if (mine(entry.sessionFile) && existsSync(entry.sessionFile)) moveToTrash(entry.sessionFile, this.piOverrides.trashDir ?? join(homedir(), ".Trash"));
		if (entry.ref.kind === "agent") {
			this.agentHost?.memory.builtin.dropBanks(`${entry.ref.id}/`);
			if (entry.agentFolder) this.agentHost?.files.trash(entry.agentFolder, this.piOverrides.trashDir);
			this.agents.forget(entry.ref.id);
		}
		deleteAttachments(this.paths.home, ref.id);
		this.search.deleteContainer(ref.id);
		this.search.deleteSession(ref.id);
		this.marks.forget(ref.id);
		this.comments.forget(ref.id);
		this.entries.delete(ref.id);
		this.save();
		for (const l of this.listeners) l({ upserted: [], removed: [entry.ref] });
	}

	/** A factory station's request guard (docs/spec/56 SF17), set by the engine: caps and reserves its model requests. */
	factoryGuard?: (entry: CatalogEntry) => ExtensionFactory | undefined;
	/** Asking Piopio for work in the projects an agent was given (docs/spec/65), set by the engine (agent-projects.ts). */
	agentProjects?: (agentId: string) => ProjectsBridge | undefined;
	/** You wrote in a conversation one of your agents started (docs/spec/65 PA21), set by the engine. */
	askedThroughTaken?: (entry: CatalogEntry) => void;
	/** A conversation one of your agents started moved on (docs/spec/65 PA10), set by the engine (agent-projects.ts). */
	askedThroughEvents?: (entry: CatalogEntry, events: readonly SessionEvent[], snapshot: () => Snapshot) => void;
	/** How a trial's commands run (docs/spec/56 SF21), set by the engine: for its worktree's Archive. */
	trialHost?: (repo: string) => Promise<WorktreeHost>;

	/**
	 * Side offers not answered yet and proposals not expired, by conversation (docs/spec/24 §1): decisions read them
	 * (side-decisions.ts).
	 */
	sidePending(now = Date.now()) {
		return [...this.entries.values()].flatMap((e) => {
			const offers = Object.entries(e.sideOffers ?? {}).filter(([, o]) => !o.answered).map(([id, o]) => ({ id, title: o.title, ...(o.brief ? { brief: o.brief } : {}) }));
			const proposals = (e.sideProposals ?? []).filter((p) => Date.parse(p.expiresAt) > now);
			return offers.length || proposals.length ? [{ ref: e.ref, title: e.title, at: e.updatedAt, offers, proposals }] : [];
		});
	}

	/** Where a conversation works: its folder, or its worktree (a factory's Implement, docs/spec/56). */
	cwdOf(ref: ContainerRef): string | undefined {
		return this.entries.get(ref.id)?.cwd;
	}

	private entry(ref: ContainerRef): CatalogEntry {
		const entry = this.entries.get(ref.id);
		if (!entry || entry.ref.kind !== ref.kind) throw new EngineError("NOT_FOUND", `No ${ref.kind} ${ref.id}`);
		return entry;
	}

	/**
	 * `startAt`: a worktree's first commit when it isn't its base's tip (a hand-off starts at the parent's work in progress, docs/spec/24 SD4).
	 * `projectPath`: `cwd` is a worktree of this project that another conversation made (a factory's Fix, docs/spec/56 SF8).
	 */
	async create(params: { kind: "thread" | "build"; instructions?: string; app?: string; cwd?: string; model?: ModelRef; thinking?: string; title?: string; workOn?: WorkOn; approvalMode?: ApprovalMode; planMode?: boolean; profile?: "build" | "chat"; temporary?: boolean; startAt?: string; projectPath?: string; factory?: CatalogEntry["factory"]; confined?: CatalogEntry["confined"]; askedThrough?: CatalogEntry["askedThrough"] }): Promise<ContainerRef> {
		if (params.temporary && (params.kind !== "thread" || params.app)) throw new EngineError("INVALID", "Only a chat with no project can be temporary.");
		if (params.kind === "build" && !params.cwd) throw new EngineError("INVALID", "Build sessions need a cwd.");
		if (params.planMode && params.kind !== "build") throw new EngineError("INVALID", "Only folder conversations support Plan mode.");
		if (params.kind === "build" && !inWorkshop(params.cwd!) && !existsSync(params.cwd!)) throw new EngineError("INVALID", `No such folder: ${params.cwd}`);
		const ref: ContainerRef = { kind: params.kind, id: newId(params.kind === "thread" ? "thr" : "ses") };
		// Build: a new branch in the project, or a worktree of its own (BP5) under <data>/worktrees/<project>/<session>.
		let cwd = params.cwd;
		let worktree: CatalogEntry["worktree"];
		let setupPending = false;
		if (params.kind === "build" && params.workOn && params.workOn.kind !== "current") {
			const base = params.workOn.base ?? (await gitStatus(params.cwd!)).branch ?? "HEAD";
			if (params.workOn.kind === "branch") {
				await checkout(params.cwd!, params.workOn.branch, true, params.workOn.base);
			} else {
				const project = this.policy.projectFor(params.cwd!);
				const there = this.workshop?.projectAt(params.cwd!);
				cwd = there ? this.workshop!.worktree(there, ref.id) : join(this.paths.home, "worktrees", project?.id ?? "other", ref.id);
				const branch = params.workOn.branch;
				await oneAtATime(gitKey(params.cwd!), () => addWorktree(params.cwd!, cwd!, branch, params.startAt ?? base));
				worktree = { branch: params.workOn.branch, base };
				// Its clones and Setup script run once, when it opens: in its background commands (docs/spec/52 PJ7).
				setupPending = true;
			}
		}
		const now = new Date().toISOString();
		const entry: CatalogEntry = {
			ref,
			title: params.title?.trim() || (params.kind === "thread" ? "New thread" : "New session"),
			createdAt: now,
			updatedAt: now,
			model: params.model ?? this.hub.defaultModel,
			...(cwd ? { cwd } : {}),
			...(worktree ? { projectPath: params.cwd!, worktree } : params.projectPath ? { projectPath: params.projectPath } : {}),
			...(setupPending ? { setupPending: true } : {}),
			...(params.thinking ? { thinking: params.thinking } : {}),
			...(params.planMode ? { planMode: true } : {}),
			...(params.factory ? { factory: params.factory } : {}),
			...(params.confined ? { confined: params.confined } : {}),
			...(params.askedThrough ? { askedThrough: params.askedThrough } : {}),
			...(params.kind === "build" ? buildMode(params.profile === "chat" || params.confined === "questions" ? "read_only" : this.modeAt(params.cwd!, params.approvalMode ?? this.policy.modeFor(params.cwd!))) : {}),
			// An app's conversation works where the app is (docs/spec/35 §15): its project, or its own folder.
			...(params.kind === "thread" ? { cwd: params.app && params.cwd ? params.cwd : this.scratch(ref.id) } : {}),
			...(params.app ? { app: params.app } : {}),
			...(params.temporary ? { temporary: { expiresAt: new Date(Date.parse(now) + TEMPORARY_MS).toISOString() } } : {}),
		};
		// One that writes a scenario (docs/spec/56 SF11) is deleted once it answers, and nothing can find it until then.
		if (entry.temporary || entry.factory?.station === SCENARIO_STATION) this.search.skip(ref.id, true);
		this.entries.set(ref.id, entry);
		this.save();
		this.changed(entry);
		return ref;
	}

	async runtime(ref: ContainerRef): Promise<Runtime> {
		if (ref.kind === "agent" && this.entries.get(ref.id)?.cloud) return this.agents.cloudView(ref);
		if (ref.kind !== "agent" && this.entries.get(ref.id)?.remote) return this.remoteView(ref);
		let view: Runtime | undefined;
		if (ref.kind === "agent" && ref.conversationId?.startsWith("run:")) view = await (await this.agent(ref)).runView(ref.conversationId.slice(4));
		else if (ref.kind === "agent" && ref.conversationId?.startsWith("agent:")) view = await (await this.agent(ref)).peerView(ref.conversationId.slice(6));
		else if (ref.kind === "agent" && ref.conversationId) view = await (await this.agent(ref)).view(ref.conversationId.replace(/^person:/, ""));
		if (view) {
			const entry = this.entry(ref);
			const key = `${ref.id}/${ref.conversationId}`;
			const title = this.search.destination(key)?.title ?? `${entry.title} › ${ref.conversationId}`;
			this.search.setDestination(key, ref, title, entry.updatedAt);
			if (!this.indexedViews.has(view)) {
				this.indexedViews.add(view);
				this.search.replaceSession(key, title, entry.updatedAt, view.snapshot().items);
				this.usage.record({ ...entry, title, ref: { ...ref, id: key } }, view.snapshot().items);
				view.onEvents(events => {
					this.searchReady.delete(entry.ref.id);
					this.index({ ...entry, title: this.search.destination(key)?.title ?? title, ref: { ...ref, id: key } }, events);
				});
			}
			return view;
		}

		const entry = this.entry(ref);
		let pending = this.open.get(ref.id);
		if (!pending) {
			pending = this.openRuntime(entry);
			this.open.set(ref.id, pending);
			pending.catch(() => this.open.delete(ref.id));
			// A side conversation reports to its parent whenever it's open (docs/spec/24 §5).
			if (entry.side || entry.parent) void pending.then((runtime) => this.children.watchChild(entry, runtime)).catch(() => undefined);
			if (entry.ref.kind === "build" || entry.ref.kind === "thread") void pending.then((runtime) => this.watchdog?.watch(entry.ref, runtime)).catch(() => undefined);
		}
		return pending;
	}

	/**
	 * Ends a worktree session: merges its branch into the base (in the project's checkout) or discards both.
	 * The worktree is removed; the session goes on in the project folder. A task's changes go into the folder of the
	 * conversation that asked, whatever branch it's on (docs/spec/60 HW7). Returns what happened, in words.
	 */
	/**
	 * The conversation follows a worktree its agent made (`AgentWorktrees`): once its turn is over, its runtime closes
	 * and opens again there, as after a worktree's Merge, and the app says so until you keep it or go back.
	 */
	private async adoptWorktree(entry: CatalogEntry, worktree: Adopted): Promise<void> {
		const runtime = await this.open.get(entry.ref.id)?.catch(() => undefined);
		if (runtime && runtime.snapshot().state.status !== "idle") return;
		this.open.delete(entry.ref.id);
		await runtime?.close();
		const from = entry.cwd!;
		entry.projectPath ??= from;
		entry.cwd = worktree.path;
		entry.worktree = { branch: worktree.branch, base: worktree.base };
		entry.adoptedWorktree = { from, at: new Date().toISOString() };
		entry.updatedAt = new Date().toISOString();
		this.save();
		this.changed(entry);
		this.onRuntimeReplaced?.(entry.ref);
		this.log(`${named(entry)} follows the worktree its agent made: ${worktree.path} on ${worktree.branch}.`);
	}

	/** You kept the worktree the agent made (`keep`), or went back to where the conversation was (`stay`). */
	async worktreeAdopted(ref: ContainerRef, action: "keep" | "stay"): Promise<void> {
		const entry = this.entry(ref);
		const adopted = entry.adoptedWorktree;
		if (!adopted) return;
		if (action === "stay") {
			const runtime = await this.open.get(ref.id)?.catch(() => undefined);
			if (runtime && runtime.snapshot().state.status !== "idle") throw new EngineError("BUSY", "Stop the agent first.");
			this.open.delete(ref.id);
			await runtime?.close();
			entry.cwd = adopted.from;
			delete entry.worktree;
		}
		delete entry.adoptedWorktree;
		entry.updatedAt = new Date().toISOString();
		this.save();
		this.changed(entry);
		if (action === "stay") this.onRuntimeReplaced?.(ref);
	}

	async finish(ref: ContainerRef, action: "merge" | "discard", by: "you" | "lead" = "you"): Promise<string> {
		const entry = this.entry(ref);
		if (!entry.worktree || !entry.projectPath) throw new EngineError("INVALID", "This session doesn't have a worktree.");
		if (entry.worktree.finished) throw new EngineError("INVALID", `This worktree was already ${entry.worktree.finished}.`);
		const runtime = this.open.get(ref.id);
		if (runtime) {
			const r = await runtime.catch(() => undefined);
			if (r?.snapshot().state.status === "running") throw new EngineError("BUSY", "Stop the agent first.");
		}
		if (entry.taskWork && this.children.taskBusy(entry)) throw new EngineError("BUSY", "It's still working: stop it first.");
		// The project's Archive runs first, with 2 minutes to finish (docs/spec/52 PJ1, PJ8): after the merge, before the removal.
		const r = runtime && (await runtime.catch(() => undefined));
		const inner = r && innerOf(r);
		const run = inner instanceof BuildRuntime && inner.backgroundCommands ? { processes: inner.backgroundCommands } : {};
		const host = entry.factory?.trial && this.trialHost ? await this.trialHost(entry.projectPath) : this.worktreeHost(inner instanceof BuildRuntime ? inner.projectCommand : undefined);
		const params = { repo: entry.projectPath, path: entry.cwd!, branch: entry.worktree.branch, base: entry.worktree.base };
		// A thread's Merge takes all of what you reviewed, not only what it committed (docs/spec/61 §5.9).
		if (action === "merge" && this.children.isThread(entry)) await commitRest(entry.cwd!, entry.title);
		const landed = entry.taskWork && action === "merge" ? await this.children.land(entry) : undefined;
		if (entry.taskWork) await restoreGitLink(entry.cwd!, entry.taskWork);
		const archive = action === "merge" && !entry.taskWork ? await mergeAndTearDown(params, host, run) : await tearDownWorktree({ ...params, force: true }, host, run);
		if (!archive.ok && archive.skipped !== "untrusted") this.log(`Archive in ${entry.cwd}: ${archive.timedOut ? "stopped after 2 minutes" : `exited ${archive.exit}`}`);
		this.open.delete(ref.id);
		if (runtime) await (await runtime.catch(() => undefined))?.close();
		entry.worktree = { ...entry.worktree, finished: action === "merge" ? "merged" : "discarded" };
		entry.cwd = entry.projectPath;
		if (entry.side) forgetCount(entry.side);
		// A task's agent is in the project's folder now, where others write: it only reads there (HW5).
		if (entry.taskWork) entry.approvalMode = "read_only";
		entry.updatedAt = new Date().toISOString();
		this.save();
		this.changed(entry);
		// What's showing it goes on with it in the project folder: its runtime in the worktree was closed.
		this.onRuntimeReplaced?.(ref);
		const files = landed ? `${landed.files.length === 1 ? "1 file" : `${landed.files.length} files`} (${landed.files.slice(0, 20).join(", ")}${landed.files.length > 20 ? "…" : ""})` : "";
		const said =
			action === "discard"
				? `Its changes were discarded, with ${entry.worktree.branch}.`
				: landed?.as === "commit"
					? `Merged into this folder as one commit: ${files}.`
					: landed?.as === "uncommitted"
						? `Merged into this folder's files and left uncommitted, because it changed files with uncommitted changes here: ${files}.`
						: "Merged: there was nothing new to bring in.";
		if (entry.taskWork && by === "you") await this.children.finishedByYou(entry, said).catch(() => undefined);
		return said;
	}

	// ── Turn into an agent (docs/spec/18 phase 3) ────────────────────────────

	/** A draft agent from a conversation: its active branch, written up by the background model when there is one. */
	async agentDraft(ref: ContainerRef): Promise<AgentDraft> {
		const entry = this.entry(ref);
		if (entry.ref.kind !== "thread" && entry.ref.kind !== "build") throw new EngineError("INVALID", "Only conversations can become agents.");
		const runtime = await this.runtime(ref);
		const snapshot = runtime.snapshot();
		const lines: { role: "user" | "assistant"; text: string }[] = [];
		for (const i of snapshot.items) {
			if (i.kind === "user" && i.text.trim()) lines.push({ role: "user", text: i.text });
			if (i.kind === "assistant") {
				const text = i.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim();
				if (text) lines.push({ role: "assistant", text });
			}
		}
		const model = snapshot.state.model ?? entry.model;
		return draftAgent(entry.title, lines, (system, prompt) => this.hub.utility(system, prompt, ref.id, model ? { model } : {}));
	}

	// ── Continue in a project folder (docs/spec/18 §5) ───────────────────────

	/**
	 * A chat continues in a folder: a Build session there whose first entry is the chat's active branch, as context the
	 * model reads (user and assistant text, one line per tool call, the images attached). Thinking and other branches
	 * stay behind. The chat stays where it was, with a link to the new conversation.
	 */
	async continueIn(from: ContainerRef, cwd: string, approvalMode?: ApprovalMode): Promise<ContainerRef> {
		const source = this.entry(from);
		if (source.ref.kind !== "thread") throw new EngineError("INVALID", "Only a conversation without a project can continue in one.");
		if (!existsSync(cwd)) throw new EngineError("NOT_FOUND", `No folder ${cwd}`);
		const chat = await this.runtime(from);
		const items = chat.snapshot().items;
		const model = chat.snapshot().state.model ?? source.model;
		const lines: string[] = [];
		const images: { type: "image"; data: string; mimeType: string }[] = [];
		let messages = 0;
		for (const item of items) {
			if (item.kind === "user") {
				messages++;
				const names = (item.attachments ?? []).map((a) => a.name);
				lines.push(`User: ${item.text}${names.length ? `\n[Attached: ${names.join(", ")}]` : ""}`);
				for (const a of item.attachments ?? []) {
					if (a.kind !== "image" || !a.stored) continue;
					const file = join(attachmentsDir(this.paths.home, from.id), a.stored);
					if (existsSync(file)) images.push({ type: "image", data: readFileSync(file).toString("base64"), mimeType: a.mimeType ?? "image/png" });
				}
			} else if (item.kind === "assistant") {
				const text = item.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim();
				if (text) {
					messages++;
					lines.push(`Assistant: ${text}`);
				}
			} else if (item.kind === "tool") {
				lines.push(`(tool ${item.tool}: ${item.status})`);
			}
		}
		const ref = await this.create({ kind: "build", cwd, ...(approvalMode ? { approvalMode } : {}), ...(model ? { model } : {}), title: source.title });
		const child = this.entry(ref);
		child.continuedFrom = { id: source.ref.id, title: source.title };
		source.continuedIn = { id: ref.id, title: source.title };
		const runtime = await this.build(ref);
		const intro = `This conversation continues an earlier one, “${source.title}”, now in the folder ${cwd}. Here it is, so you know what was said:`;
		await runtime.seed(`${intro}\n\n${lines.join("\n\n")}`, images, `Continued from “${source.title}” · ${messages} message${messages === 1 ? "" : "s"}`);
		this.save();
		this.changed(source);
		this.changed(child);
		return ref;
	}

	titleOf(ref: ContainerRef): string {
		return this.entries.get(ref.id)?.title ?? ref.id;
	}

	/** A project by name (or id), for a side conversation in another project; set by the engine. */
	projectNamed?: (name: string) => { id: string; path: string } | undefined;
	/** You wrote in a conversation yourself (sessions/children.ts). */
	youWrote(ref: ContainerRef): void {
		this.children.youWrote(ref);
		// One of your agents started it (docs/spec/65 PA21): from your first message it's yours.
		const asked = this.entries.get(ref.id);
		if (asked?.askedThrough && !asked.askedThrough.takenOver) this.askedThroughTaken?.(asked);
	}

	// ── Agents (docs/spec/06-agents) ─────────────────────────────────────────

	/**
	 * Open agents take their tools again: the Mac app connected or left, so what it serves (computer use) changed.
	 * Agents open when the engine starts, before the app connects (the first real computer use try, 2026-12-12).
	 */
	async reconfigureAgents(): Promise<void> {
		for (const id of this.open.keys()) {
			const entry = this.entries.get(id);
			if (entry?.ref.kind !== "agent" || entry.cloud) continue;
			await (await this.agent(entry.ref)).reconfigure().catch((error: unknown) => this.log(`Agents: couldn't refresh ${id}'s tools: ${(error as Error).message}`));
		}
	}

	async agent(ref: ContainerRef): Promise<AgentRuntime> {
		const cloud = this.entries.get(ref.id);
		if (cloud?.cloud) throw new EngineError("INVALID", `${cloud.title} runs in your cloud, where this isn't available yet. Move it to this Mac for it.`);
		const runtime = await this.runtime({ kind: "agent", id: ref.id });
		if (!(runtime instanceof AgentRuntime)) throw new EngineError("INVALID", "Not an agent.");
		return runtime;
	}

	private get host() {
		if (!this.agentHost) throw new EngineError("INTERNAL", "Agents aren't set up in this engine.");
		return this.agentHost;
	}

	/**
	 * An automation run as Piopio (docs/spec/27 §5): a new conversation, in the project's folder or loose, titled after
	 * it, with its message. Its id.
	 */
	async automationConversation(automation: Automation, text: string, projectPath?: string, budgetUsd?: number): Promise<string> {
		// Settings › Models › Automations (docs/spec/62 UO8), while it's still there to use.
		const chosen = this.chat?.settings.get().models?.automations;
		const model = chosen && (await this.hub.listModels()).some((m) => m.provider === chosen.provider && m.id === chosen.id) ? { model: chosen } : {};
		const ref = await this.create({ ...(projectPath ? { kind: "build" as const, cwd: projectPath } : { kind: "thread" as const }), title: automation.name, ...model });
		this.runs.add(ref.id);
		await this.beforeSending(ref);
		const runtime = await this.runtime(ref);
		// Its budget, after the first paragraph, only where Piopio counts this route in dollars (roadmap HL1).
		if (budgetUsd && (await this.countsDollars(runtime))) {
			const at = text.indexOf("\n\n");
			const intro = budgetIntro(budgetUsd);
			text = at < 0 ? `${text} ${intro}` : `${text.slice(0, at)} ${intro}${text.slice(at)}`;
		}
		await runtime.submit(text, { whenBusy: "followUp" });
		this.touch(ref);
		return ref.id;
	}

	/**
	 * Whether Piopio counts this conversation's spending in dollars, so a budget stops it (roadmap HL1): pi's routes
	 * yes; Claude Code only with an API key, not on a plan (31 CA6); other coding agents (ACP) report no cost.
	 */
	private async countsDollars(runtime: Runtime): Promise<boolean> {
		if (runtime instanceof AcpRuntime || runtime instanceof CodexRuntime) return false;
		if (runtime instanceof ClaudeCodeRuntime) return !(await this.hub.claudeCode.status().catch(() => undefined))?.plan;
		return true;
	}

	/** A conversation now, for an automation's run: running, waiting on you, and what it has cost. */
	async sessionState(id: string): Promise<{ running: boolean; waiting: boolean; costUsd: number; error?: string; interrupted?: boolean } | undefined> {
		const entry = this.entries.get(id);
		if (!entry) return undefined;
		const { state, items } = (await this.runtime(entry.ref)).snapshot();
		// Going on with another model, or waiting for a plan to be back, isn't the end (docs/spec/62).
		const cut = entry.interrupted;
		const limit = cut?.reason === "limit";
		const running = state.status === "running" || this.whenOut.busy(id) || (limit && !asksAboutLimit(cut!));
		const error = running ? undefined : turnError(items);
		// Cut by a stop (docs/spec/58 PU8): not done, whatever its last item says.
		const interrupted = !running && Boolean(cut) && !limit;
		return { running, waiting: (state.prompts?.length ?? 0) > 0 || (!running && limit), costUsd: state.usage?.costUsd ?? 0, ...(error ? { error } : {}), ...(interrupted ? { interrupted } : {}) };
	}

	/** What a run answered at its end (docs/spec/56 SF48): before you wrote anything in its conversation yourself. */
	async runAnswer(id: string): Promise<string> {
		const entry = this.entries.get(id);
		if (!entry) return "";
		const { items } = (await this.runtime(entry.ref)).snapshot();
		const yours = items.findIndex((i, n) => i.kind === "user" && n > items.findIndex((x) => x.kind === "user"));
		const last = (yours < 0 ? items : items.slice(0, yours)).findLast((i) => i.kind === "assistant");
		return last?.kind === "assistant" ? last.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n") : "";
	}

	/** Stops a conversation's turn (an automation's budget or skip). */
	async stopSession(id: string): Promise<void> {
		const entry = this.entries.get(id);
		if (!entry) return;
		if (entry.interrupted?.reason === "limit") this.dismissInterruption(entry.ref);
		await (await this.runtime(entry.ref)).abort();
	}

	/** Piopio's automation tools in a conversation (docs/spec/27 AU4): its project, and your agents by name. */
	private automationsBridge(entry: CatalogEntry) {
		return {
			service: this.automations!,
			agents: () => this.agents.agentList().map((a) => ({ id: a.id, name: a.name, channels: reachedOn(a.definition) })),
			project: () => this.projectOf(entry),
		};
	}

	private projectOf(entry: CatalogEntry): { id: string; name: string } | undefined {
		const p = entry.cwd || entry.projectPath ? this.policy.projectFor(entry.projectPath ?? entry.cwd!) : undefined;
		return p ? { id: p.id, name: basename(p.path) } : undefined;
	}

	/** Making a factory's draft by asking (docs/spec/56 §5.4): in your own conversations, never in a factory's station. */
	private factoriesBridge(entry: CatalogEntry): { factories?: FactoryMaker } {
		if (!this.factoryMaker || entry.parent || entry.helper || entry.factory) return {};
		return { factories: { ...this.factoryMaker, project: () => this.projectOf(entry) } };
	}

	private aboutMeFor(kind: "thread" | "agent"): Extension | undefined {
		if (!this.chat) return undefined;
		let aboutMe = this.aboutMeExtensions.get(kind);
		if (!aboutMe) {
			aboutMe = aboutMeExtension(this.chat.aboutMe, this.chat.settings, kind) as unknown as Extension;
			this.aboutMeExtensions.set(kind, aboutMe);
		}
		return aboutMe;
	}

	/** About me in an agent, when Settings › Memory › About me shares it with agents. */
	/** No em dashes, tables as Markdown tables (tools/writing.ts), in conversations and agents. */
	private writing?: Extension;
	private visuals?: Extension;
	private serverPlace?: Extension;

	private agentExtras(): Extension[] {
		const s = this.chat?.settings.get().aboutMe;
		const aboutMe = s?.enabled && s.inAgents ? this.aboutMeFor("agent") : undefined;
		this.writing ??= writingExtension() as unknown as Extension;
		this.visuals ??= durableVisualsExtension() as unknown as Extension;
		// On your server (33): where it runs, and that the Mac's apps go through the owner's Mac (the Mac Bridge).
		if (this.agentHost?.place === "server") this.serverPlace ??= placeExtension("server") as unknown as Extension;
		const base = [this.writing, this.visuals, ...(this.serverPlace ? [this.serverPlace] : [])];
		return aboutMe ? [aboutMe, ...base] : base;
	}

	/** Sites the browser may act on (docs/spec/22 §4.4); set by the engine. */
	browserSites?: BrowserSites;
	/** Settings › Computer use and each conversation's grants (docs/spec/23); set by the engine. */
	computerUse?: ComputerUse;

	/** The browser for a conversation or Build session, through the Mac app (docs/spec/22). */
	private browserFor(ref: ContainerRef): { browser?: BrowserCall; browserPreview?: boolean } {
		const app = this.agentHost?.app;
		if (!app) return {};
		// A Build session's project preview (docs/spec/22 §6): the project's own profile, and its commands' ports.
		const entry = this.entries.get(ref.id);
		const preview =
			entry?.ref.kind === "build"
				? {
						profile: entry.projectPath ?? entry.cwd ?? ref.id,
						ports: async () => {
							const open = this.open.get(ref.id);
							const runtime = open ? innerOf(await open) : undefined;
							// Piopio's own background commands; a coding agent's are found by where they run (ports.ts).
							if (runtime instanceof BuildRuntime) return runtime.previewPorts();
							return entry.cwd ? portsServedIn(entry.cwd) : [];
						},
					}
				: undefined;
		return {
			browser: browserCaller(app, ref, { allowPrivate: this.webOptions.allowPrivate ?? false, ...(this.browserSites ? { sites: this.browserSites } : {}), ...(preview ? { preview } : {}) }),
			...(preview ? { browserPreview: true } : {}),
		};
	}

	/**
	 * Computer use for a chat or a Build session (docs/spec/23 CU2: conversations first, agents in U4), when a connected
	 * app runs it. Its tools exist only while it's on in Settings (read when the session loads its extensions, which
	 * turning it on or off does again); off, the model gets one line saying where to turn it on. The acting tools only
	 * when the app can act (U2). The steps per turn are read on every call.
	 */
	private computerFor(ref: ContainerRef): { computer?: ComputerCall; computerActs?: boolean; computerSteps?: () => number; computerEnabled?: () => boolean } {
		const app = this.agentHost?.app;
		const store = this.computerUse;
		if (!app?.computer || !store) return {};
		return { computer: computerCaller(app, ref, store, { acting: () => app.computerActs }), computerActs: app.computerActs, computerSteps: () => store.settings().steps, computerEnabled: () => store.enabled };
	}

	/**
	 * The iOS Simulator (roadmap PAR9): a Build session, not a review or a chat lens, in a project that builds for iOS,
	 * on a Mac. isIosProject reads a few small files when the session opens.
	 */
	/**
	 * Whether a conversation gets the simulator: a folder conversation whose project builds for one, in every mode. In
	 * Read only it lists, looks and reads the log freely, and asks before it builds, starts, runs, touches or turns
	 * (policy.ts), as the guide says; the Simulator view shows too.
	 */
	private simulatorFor(entry: CatalogEntry): boolean {
		if (process.platform !== "darwin" || entry.ref.kind !== "build" || entry.reviewFor) return false;
		const place = entry.cwd ?? entry.projectPath;
		return Boolean(place && isIosProject(place));
	}

	/**
	 * An agent's browser (docs/spec/22 W3): its tabs in a profile of its own (or yours, when its Setup says so), the
	 * sites its Setup allows, and the sites you allow or block everywhere (Settings › Tools › Browser). One caller for the
	 * agent, so its calls run one at a time on its tab, from every conversation it has (browserCaller); the Setup is
	 * read on each call.
	 */
	private agentBrowser(ref: ContainerRef): { browser?: BrowserCall } {
		const app = this.agentHost?.app;
		if (!app) return {};
		const id = ref.id;
		const setting = () => this.agents.agentDefinition(id).definition.tools.browser;
		const call = browserCaller(app, { kind: "agent", id }, {
			allowPrivate: false,
			...(this.browserSites ? { sites: this.browserSites } : {}),
			agent: { profile: () => agentBrowserProfile(id, setting()), sites: () => (setting()?.use === "allowed" ? (setting()?.sites ?? []) : []) },
		});
		return {
			browser: (name, args, ask) => {
				if (!setting()) return Promise.resolve({ text: "The browser is off in this agent's Setup.", images: [], isError: true });
				return call(name, args, ask);
			},
		};
	}

	/**
	 * An agent's computer use (docs/spec/23 U4): its Setup's apps, asking the owner for the rest, only while the owner
	 * is at the Mac. Offered while the connected app runs computer use: `computerReady` is read on every turn, because
	 * agents are opened when the engine starts, before the app connects (the first real try, 2026-12-12: an agent with
	 * it on got no tools). The Setup is read on every call.
	 */
	private agentComputer(ref: ContainerRef): { computer?: AgentComputerCall; computerReady?: () => boolean } {
		const app = this.agentHost?.app;
		const store = this.computerUse;
		if (!app || !store) return {};
		const id = ref.id;
		return { computer: agentComputerCaller(app, { kind: "agent", id }, store, () => this.agents.agentDefinition(id).definition.tools.computer), computerReady: () => app.computer && store.enabled };
	}

	/** make_app for a conversation: where it is, and whether that's a chat's own folder (which goes with the chat). */
	private appsFor(entry: CatalogEntry): { apps?: { service: Apps; where: () => MakeContext } } {
		const service = this.apps;
		if (!service) return {};
		const where = (): MakeContext => {
			const cwd = entry.cwd && existsSync(entry.cwd) ? entry.cwd : this.scratch(entry.ref.id);
			return { cwd, ...(resolve(cwd).startsWith(`${resolve(this.paths.scratchDir)}/`) ? { chatFolder: cwd } : {}) };
		};
		return { apps: { service, where } };
	}

	/**
	 * make_image for a conversation (docs/spec/44): the model from Settings › Models › Images (Nano Banana 2 by default),
	 * and where its pictures go (IG7): a project's folder (or its worktree) under images/, a temporary chat's own folder,
	 * otherwise ~/Piopio/Images. Each request is in the ledger under the conversation.
	 */
	private imagesFor(entry: CatalogEntry): { images?: ImagesBridge } {
		return {
			images: {
				make: async (request, signal) => {
					const chosen = await imageModel(this.hub, this.chat?.settings.get().models?.images);
					if ("off" in chosen) throw new EngineError("INVALID", chosen.off);
					const cwd = entry.cwd && existsSync(entry.cwd) ? entry.cwd : this.scratch(entry.ref.id);
					const project = this.policy.projectFor(entry.projectPath ?? cwd);
					const folder = project ? join(cwd, "images") : entry.temporary ? cwd : join(this.paths.projectsRoot, "Images");
					return makeImages(this.hub, chosen.ref, request, { cwd, folder, scope: entry.ref.id, attachments: attachmentsDir(this.paths.home, entry.ref.id) }, signal);
				},
			},
		};
	}

	/** comments_reply for a conversation (docs/spec/71 RS1): its answers go on its own comments only. */
	private commentsFor(ref: ContainerRef): CommentsBridge {
		return {
			reply: (id, status, text) => this.comments.reply(ref, id, status, text),
			any: () => this.comments.has(ref) || this.comments.opened(ref) !== undefined,
			opened: () => this.comments.opened(ref),
			ask: (selector, question) => this.comments.ask(ref, selector, question),
		};
	}

	/** The check of visuals for a conversation or Build session, by the Mac app (docs/spec/25 §3.2). */
	private visualsFor(ref: ContainerRef): { visuals?: VisualCheck } {
		const app = this.agentHost?.app;
		return app ? { visuals: visualChecker(app, ref) } : {};
	}

	/** `/commands` of a conversation: prompt templates and skills from pi's folder and packages. */
	async chatCommands() {
		await this.chat?.resources.ready();
		return this.chat?.resources.commands() ?? [];
	}

	/**
	 * After an answer: up to three short next messages (docs/design v2 "You could also"), from the utility model, only
	 * when the answer invites a reply (it asks something, offers options or a next step). A finished task, a fact or a
	 * confirmation gets none: suggestions under every answer were noise.
	 */
	private async suggestFollowUps(entry: CatalogEntry, runtime: Runtime): Promise<void> {
		if (this.chat?.settings.get().chat.followUps === false) return;
		// Nobody reads a subagent's, an old board helper's or a reviewer's: asking the utility model for them was spending for nothing.
		if (entry.parent || entry.helper || entry.reviewFor) return;
		const items = runtime.snapshot().items;
		const answer = [...items].reverse().find((i) => i.kind === "assistant" && i.status === "done" && i.parts.some((p) => p.type === "text" && p.text.trim()));
		const asked = [...items].reverse().find((i) => i.kind === "user");
		if (!answer || answer.kind !== "assistant" || !asked || asked.kind !== "user") return;
		if (!followUpsFit(items)) return;
		const text = answer.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
		const reply = await this.hub
			.utility(
				FOLLOW_UPS_PROMPT,
				followUpsInput(asked.text, text),
				entry.ref.id,
				{ model: runtime.snapshot().state.model ?? entry.model, purpose: "follow_ups" },
			)
			.catch(() => undefined);
		const list = reply ? (/\[[\s\S]*\]/.exec(reply)?.[0] ?? "") : "";
		const followUps = parseFollowUps(list);
		if (!followUps) return;
		// Still the latest answer, and nobody wrote meanwhile.
		const latest = [...runtime.snapshot().items].reverse().find((i) => i.kind === "assistant");
		if (!followUps.length || latest?.id !== answer.id || !this.entries.has(entry.ref.id)) return;
		entry.followUps = followUps;
		this.save();
		this.changed(entry);
	}

	/** A model for Piopio's own agent: `wanted` when it is one, else the default one, else the last used, else any; none with no provider connected. */
	private async piopioModel(wanted?: ModelRef): Promise<ModelRef | undefined> {
		const models = (await this.hub.listModels().catch(() => [])).filter((m) => !m.agent);
		const here = (ref: ModelRef | undefined) => ref && models.some((m) => m.provider === ref.provider && m.id === ref.id);
		const recent = [...this.entries.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((e) => e.model);
		const found = [wanted, this.hub.defaultModel, ...recent].find(here) ?? models[0];
		return found && { provider: found.provider, id: found.id };
	}

	/** Whether a conversation is its project's coordinator (docs/spec/61). */
	coordinates(ref: ContainerRef): boolean {
		return Boolean(this.entries.get(ref.id)?.coordinator);
	}

	/**
	 * Removes a project's coordinator (docs/spec/61 §4.4): its conversation and its threads stay, as ordinary ones; the
	 * threads that never started go, with their empty branches. Returns how many those were.
	 */
	async removeCoordinator(project: string): Promise<number> {
		const entry = this.coordinators.need(project);
		delete entry.coordinator;
		const unstarted = this.children.release(entry);
		this.coordinators.forget(project);
		this.changed(entry);
		this.onCoordinatorsChanged?.();
		for (const thread of unstarted) {
			if (thread.worktree && !thread.worktree.finished) await this.finish(thread.ref, "discard").catch((error: unknown) => this.log(`${named(thread)}: ${(error as Error).message}`));
			await this.delete(thread.ref).catch((error: unknown) => this.log(`${named(thread)}: ${(error as Error).message}`));
		}
		// Idle, it opens again with an ordinary conversation's tools; working, its next turn has none of the coordinator's.
		const open = this.open.get(entry.ref.id);
		if (open && !(await this.answering(entry.ref))) {
			this.open.delete(entry.ref.id);
			await (await open.catch(() => undefined))?.close();
			await this.runtime(entry.ref);
			this.onRuntimeReplaced?.(entry.ref);
		}
		return unstarted.length;
	}

	/** Folders git may run in: a project, or a Build session's worktree. */
	knowsFolder(cwd: string): boolean {
		return Boolean(this.policy.projectFor(cwd)) || [...this.entries.values()].some((e) => e.ref.kind === "build" && e.cwd === cwd);
	}

	/** pi's resources changed (packages): open conversations read them again. */
	async reloadResources(): Promise<void> {
		for (const pending of this.open.values()) {
			const runtime = await pending.catch(() => undefined);
			const inner = runtime && innerOf(runtime);
			if (inner instanceof BuildRuntime) await inner.reloadResources().catch(() => undefined);
		}
	}

	/** A Build session's runtime (checkpoints, approvals). */
	async build(ref: ContainerRef): Promise<BuildRuntime> {
		const runtime = innerOf(await this.runtime(ref));
		if (!(runtime instanceof BuildRuntime)) throw new EngineError("INVALID", "Only Build sessions have checkpoints and approvals.");
		return runtime;
	}

	/** A conversation with checkpoints: a Build session, or one on a coding agent in a project (docs/spec/31 CA13). */
	async checkpointed(ref: ContainerRef): Promise<BuildRuntime | CodingAgentRuntime> {
		const runtime = innerOf(await this.runtime(ref));
		if (runtime instanceof BuildRuntime || runtime instanceof CodingAgentRuntime) return runtime;
		throw new EngineError("INVALID", "Only conversations in a project have checkpoints.");
	}

	/** Answers a pending prompt of a Build session. */
	/** Connected apps (docs/spec/12-connectors), set by the engine. */
	connectors?: ConnectorHub;

	/** The user's answer to a connector approval in a chat. */
	async decide(ref: ContainerRef, approvalId: string, decision: { approve: boolean; revised?: Revised; always?: boolean; reason?: string }) {
		const runtime = innerOf(await this.runtime(ref));
		if (!(runtime instanceof BuildRuntime) || ref.kind !== "thread") throw new EngineError("INVALID", "Only chats ask this way.");
		return runtime.decide(approvalId, decision);
	}

	async respond(ref: ContainerRef, promptId: string, response: PromptResponse): Promise<void> {
		const runtime = innerOf(await this.runtime(ref));
		if (!(runtime instanceof BuildRuntime) && !(runtime instanceof ClaudeCodeRuntime) && !(runtime instanceof AcpRuntime) && !(runtime instanceof CodexRuntime)) throw new EngineError("INVALID", "Only Build sessions ask for approval.");
		runtime.respond(promptId, response);
	}

	/** Called after a submit: bumps recency and auto-titles from the first input. */
	touch(ref: ContainerRef, firstInput?: string): void {
		const entry = this.entries.get(ref.id);
		if (!entry) return;
		delete entry.followUps;
		entry.updatedAt = new Date().toISOString();
		// A /learn card you wrote past without answering folds to "not saved" (docs/spec/14 M5).
		for (const state of Object.values(entry.learned ?? {})) if (state.status === "pending") state.status = "later";
		if (entry.temporary) entry.temporary = { expiresAt: new Date(Date.parse(entry.updatedAt) + TEMPORARY_MS).toISOString() };
		if (firstInput && (entry.title === "New thread" || entry.title === "New session")) {
			entry.title = titleFrom(firstInput) || entry.title;
			this.search.setTitle(ref.id, entry.title, entry.updatedAt);
			this.nameInPi(entry);
		}
		this.save();
		this.changed(entry);
	}

	// ── pi session discovery (docs/spec/05-build BP3) ──────────────────────

	private watcher?: FSWatcher;

	/** pi's session folder for `cwd`: `<agentDir>/sessions/--path-with-dashes--`, or the test override. */
	private piSessionDir(cwd: string): string {
		if (this.piOverrides.piSessionDir) return this.piOverrides.piSessionDir;
		return join(this.piSessionsRoot(), `--${resolve(cwd).replace(/^\//, "").replace(/[/:]/g, "-")}--`);
	}

	private piSessionsRoot(): string {
		return this.piOverrides.piSessionDir ?? join(this.piOverrides.piAgentDir ?? join(homedir(), ".pi", "agent"), "sessions");
	}

	/**
	 * Brings the catalog in line with pi's session files for `cwd`: sessions started with the pi CLI
	 * appear, and sessions whose files were deleted go away.
	 */
	async syncFolder(cwd: string): Promise<void> {
		let infos: Awaited<ReturnType<typeof SessionManager.list>>;
		try {
			infos = await SessionManager.list(cwd, this.piSessionDir(cwd));
		} catch {
			return;
		}
		const byFile = new Map([...this.entries.values()].flatMap(e => [
			...(e.sessionFile ? [[e.sessionFile, e] as const] : []),
			// A conversation's earlier parts are its own, not sessions of their own (docs/spec/31 CA7).
			...(e.segments ?? []).flatMap((s) => (s.sessionFile ? [[s.sessionFile, e] as const] : [])),
			...(e.restoredFromSessionFile ? [[e.restoredFromSessionFile, e] as const] : []),
		]));
		const upserted: CatalogEntry[] = [];
		for (const info of infos) {
			const modified = info.modified.toISOString();
			const entry = byFile.get(info.path);
			if (entry?.restoredFromSessionFile === info.path && entry.sessionFile !== info.path) continue;
			if (entry && entry.sessionFile !== info.path && entry.restoredFromSessionFile !== info.path) continue;
			if (entry) {
				let changed = !entry.onDisk;
				entry.onDisk = true;
				if (!this.open.has(entry.ref.id) && modified > entry.updatedAt) {
					entry.updatedAt = modified;
					if (info.name) entry.title = info.name;
					changed = true;
				}
				if (changed) upserted.push(entry);
				continue;
			}
			const created: CatalogEntry = {
				ref: { kind: "build", id: newId("ses") },
				title: info.name ?? (titleFrom(info.firstMessage) || "Untitled session"),
				createdAt: info.created.toISOString(),
				updatedAt: modified,
				cwd,
				model: this.hub.defaultModel,
				sessionFile: info.path,
				onDisk: true,
			};
			this.entries.set(created.ref.id, created);
			upserted.push(created);
		}
		const removed = [...this.entries.values()].filter(
			(e) => e.ref.kind === "build" && e.cwd === cwd && e.onDisk && e.sessionFile && !existsSync(e.sessionFile) && !this.open.has(e.ref.id),
		);
		for (const e of removed) {
			this.entries.delete(e.ref.id);
			this.search.deleteSession(e.ref.id);
		}
		if (!upserted.length && !removed.length) return;
		for (const entry of upserted) this.searchReady.delete(entry.ref.id);
		this.save();
		const change = { upserted: upserted.map(summary), removed: removed.map((e) => e.ref) };
		for (const l of this.listeners) l(change);
	}

	/** Re-syncs folders when pi writes session files from outside this engine (the CLI). */
	watchPiSessions(folders: () => string[]): void {
		const root = this.piSessionsRoot();
		mkdirSync(root, { recursive: true });
		const dirty = new Set<string>();
		let timer: NodeJS.Timeout | undefined;
		this.watcher = watch(root, { recursive: true }, (_event, name) => {
			if (!name?.endsWith(".jsonl")) return;
			const file = join(root, name);
			// Our own sessions write as they stream; their catalog entries are already current.
			if ([...this.entries.values()].some((e) => e.sessionFile === file && this.open.has(e.ref.id))) return;
			const dir = join(root, dirname(name));
			for (const cwd of folders()) if (this.piSessionDir(cwd) === dir || this.piOverrides.piSessionDir) dirty.add(cwd);
			clearTimeout(timer);
			timer = setTimeout(() => {
				const cwds = [...dirty];
				dirty.clear();
				for (const cwd of cwds) void this.syncFolder(cwd);
			}, 300);
		});
	}

	/** Drops the build sessions of a folder from the catalog (the files stay with pi). */
	/**
	 * A project the user removed: its conversations (in its folder, and in worktrees of it) leave the list, with what
	 * Piopio kept for them (attachments, worktrees), and its checkpoints go: they hold the history of the project's files.
	 * The pi session files stay where pi keeps them, as the user's own.
	 */
	async forgetFolder(cwd: string): Promise<void> {
		const gone = [...this.entries.values()].filter((e) => e.ref.kind === "build" && (e.cwd === cwd || e.projectPath === cwd));
		for (const e of gone) {
			const runtime = this.open.get(e.ref.id);
			this.open.delete(e.ref.id);
			if (runtime) await (await runtime.catch(() => undefined))?.close();
			await this.dropWorktree(e);
			deleteAttachments(this.paths.home, e.ref.id);
			this.entries.delete(e.ref.id);
			this.search.deleteSession(e.ref.id);
		}
		await this.checkpoints.forget(cwd).catch(() => undefined);
		if (!gone.length) return;
		this.save();
		for (const l of this.listeners) l({ upserted: [], removed: gone.map((e) => e.ref) });
	}

	/**
	 * A conversation's own worktree, when the conversation goes: removed when it's clean, moved to the Trash when it holds
	 * work not committed. Its branch stays in the repository, so no commit is lost; its checkpoints go with it.
	 */
	private async dropWorktree(entry: CatalogEntry): Promise<void> {
		if (!entry.worktree || entry.worktree.finished || !entry.projectPath || !entry.cwd) return;
		const repo = entry.projectPath;
		const path = entry.cwd;
		try {
			// In the workshop there's no Trash: what isn't committed stays where it is, in its worktree.
			if (inWorkshop(path)) {
				if (!(await gitStatus(path)).files.length) await runGit(repo, ["worktree", "remove", "--force", path]);
			} else if (!existsSync(path)) await runGit(repo, ["worktree", "prune"]);
			else if ((await gitStatus(path)).files.length) {
				moveToTrash(path, this.piOverrides.trashDir ?? join(homedir(), ".Trash"));
				await runGit(repo, ["worktree", "prune"]);
			} else await runGit(repo, ["worktree", "remove", "--force", path]);
		} catch {
			// The repository moved or isn't there: the folder stays where it is.
		}
		await this.checkpoints.forget(path).catch(() => undefined);
	}

	async closeAll(): Promise<void> {
		clearInterval(this.expiry);
		this.networkWait.stop();
		this.children.stop();
		this.whenOut.stop();
		this.saveTimes.flush();
		this.watcher?.close();
		const runtimes = await Promise.allSettled(this.open.values());
		this.open.clear();
		await Promise.allSettled(runtimes.map((r) => (r.status === "fulfilled" ? r.value.close() : undefined)));
		this.search.close();
		await this.toolServer?.close();
	}

	private async openRuntime(entry: CatalogEntry): Promise<Runtime> {
		if (entry.ref.kind !== "build") await this.chat?.resources.ready();
		this.withSimulator.set(entry.ref.id, this.simulatorFor(entry));
		const runtime = await this.withSegments(entry, await this.createRuntime(entry));
		if (!this.search.isIndexed(entry.ref.id)) this.search.replaceSession(entry.ref.id, entry.title, entry.updatedAt, runtime.snapshot().items);
		this.usage.record(entry, runtime.snapshot().items);
		// What it waits on you for, from now on (docs/spec/57 PP6); an agent's approvals come from its Inbox instead.
		const waits = entry.ref.kind !== "agent" && !entry.remote;
		if (waits) this.waiting.seed(entry, runtime.snapshot());
		this.live.set(entry.ref, runtime.snapshot().state.status);
		runtime.onEvents((events) => {
			this.live.observe(entry.ref, events);
			// Asked through one of your agents (docs/spec/65 PA10): its report wakes that agent's conversation.
			if (entry.askedThrough) this.askedThroughEvents?.(entry, events, () => runtime.snapshot());
			if (waits) this.waiting.observe(entry, events);
			this.searchReady.delete(entry.ref.id);
			this.index(entry, events);
			// Its turn's mark (docs/spec/58 PU1); a turn that starts on an Interrupted one ends the interruption.
			if (entry.ref.kind !== "agent" && !entry.remote) {
				this.marks.observe(entry.ref.id, events);
				if (events.some((e) => e.type === "state" && e.state.status === "running")) {
					this.whenOut.started(entry.ref.id);
					this.agentWorktrees.started(entry);
				}
				if (events.some((e) => e.type === "state" && e.state.status === "idle")) void this.agentWorktrees.ended(entry).catch((error: unknown) => this.log(`Its agent's worktree: ${(error as Error).message}`));
				if (entry.interrupted && events.some((e) => e.type === "state" && e.state.status === "running")) void this.resumeQueued(entry, runtime);
				if (events.some((e) => e.type === "state" && e.state.status === "idle") && !entry.interrupted) this.turnEnded(entry, runtime);
				if (entry.move?.state === "waiting" && events.some((e) => e.type === "state" && e.state.status === "idle")) void this.moveWaiting(entry);
				// pi's retries, in the engine's log too (docs/spec/58 §17).
				for (const e of events) if ((e.type === "item.added" || e.type === "item.updated") && e.item.kind === "system" && e.item.text.startsWith("Retrying (")) this.log(`${named(entry)}: ${e.item.text}`);
			}
			// A rejected sign-in or key marks its provider "Needs attention" in Settings › Models (docs/spec/10 FR1).
			for (const e of events) {
				if ((e.type === "item.added" || e.type === "item.updated") && e.item.kind === "assistant" && e.item.errorKind === "auth" && e.item.model) {
					this.hub.needsAttention(e.item.model.split("/")[0]!, e.item.error ?? "Sign-in or key rejected.");
				}
			}
			const idle = events.some((e) => e.type === "state" && e.state.status === "idle");
			if ((entry.ref.kind === "thread" || entry.ref.kind === "build") && idle) void this.suggestFollowUps(entry, runtime);
		});
		return runtime;
	}

	/** A conversation that changed who runs it: its earlier parts before the current runtime's (docs/spec/31 CA7). */
	private async withSegments(entry: CatalogEntry, runtime: Runtime): Promise<Runtime> {
		if (!entry.segments?.length) return runtime;
		const past = pastItems(entry.ref, entry.segments, entry.model ?? this.hub.defaultModel);
		const handoff = entry.handoff
			? {
					from: entry.segments.at(-1)!.model,
					summary: handoffBrief(entry.segments, runnerName(entry.segments.at(-1)!.model), await this.changedSince(entry, firstCheckpoint(entry.segments))),
					sent: () => {
						delete entry.handoff;
						this.save();
					},
				}
			: undefined;
		return new SegmentedRuntime(runtime, past, handoff);
	}

	/** The project's files that differ from a checkpoint; undefined without one, or when it's gone. */
	private async changedSince(entry: CatalogEntry, checkpoint: string | undefined) {
		return checkpoint && entry.cwd ? this.checkpoints.changes(entry.cwd, checkpoint).catch(() => undefined) : undefined;
	}

	/** What other agents said and did earlier in this conversation, for the tools that look it up (docs/spec/62 §5). */
	private earlierOf(entry: CatalogEntry): { earlier?: () => EarlierMessage[] } {
		const segments = entry.segments;
		return segments?.length ? { earlier: () => earlierParts(segments) } : {};
	}

	/** A conversation's items from its files (every part), without opening it. */
	/** Every answer its files paid for, earlier segments included (the usage ledger). */
	private storedAnswers(entry: CatalogEntry): TimelineItem[] {
		return [...(entry.segments ?? []), entry].flatMap((files) => fileAnswers(files));
	}

	private storedItems(entry: CatalogEntry): TimelineItem[] {
		const current = fileItems(entry.ref, entry);
		return entry.segments?.length ? [...pastItems(entry.ref, entry.segments, entry.model ?? this.hub.defaultModel), ...current] : current;
	}

	/** An agent's kept files (docs/spec/06-agents §14), one store per folder. */
	agentFileStore(entry: CatalogEntry): AgentFileStore | undefined {
		return entry.agentFolder ? new AgentFileStore(entry.agentFolder) : undefined;
	}

	/** The app's Files (06 §14 FL5). */
	agentFiles(ref: ContainerRef): AgentFileStore {
		const store = this.agentFileStore(this.entry({ kind: "agent", id: ref.id }));
		if (!store) throw new EngineError("NOT_FOUND", "This agent has no folder.");
		return store;
	}

	private agentFileHandle(entry: CatalogEntry) {
		const store = this.agentFileStore(entry)!;
		return { bridge: store, keep: (attachments: readonly KeptAttachment[], from: string) => store.keep(attachments, { attachmentsRoot: attachmentsDir(this.paths.home, entry.ref.id), from }) };
	}

	private async createRuntime(entry: CatalogEntry): Promise<Runtime> {
		const model = entry.ref.kind === "agent" ? (entry.model ?? this.hub.defaultModel) : await this.conversationModel(entry);
		if (entry.ref.kind === "agent") {
			const id = entry.ref.id;
			this.agents.agentDefinition(id);
			let opened: AgentRuntime | undefined;
			const automations = this.automations;
			const agent = await AgentRuntime.open({
				ref: entry.ref,
				file: entry.file!,
				hub: this.hub,
				definition: () => this.agents.agentDefinition(id).definition,
				instructions: () => this.agents.agentDefinition(id).instructions,
				memory: () => this.host.memory.get(this.agents.agentDefinition(id).definition.memory?.provider ?? "builtin"),
				webOptions: this.webOptions,
				onActivity: () => this.touch(entry.ref),
				...(this.agentHost?.app ? { appTool: (call: Parameters<AppServices["tool"]>[0]) => this.agentHost!.app!.tool(call) } : {}),
				...(this.agentHost?.place ? { place: this.agentHost.place } : {}),
				...this.agentBrowser(entry.ref),
				...this.agentComputer(entry.ref),
				peers: this.agents.peerHost(),
				// Piopio's projects it was given (docs/spec/65), where the engine reaches them.
				...(this.agentProjects ? { projects: () => this.agentProjects?.(id) } : {}),
				...(this.connectors ? { connectors: this.connectors } : {}),
				extraExtensions: () => this.agentExtras(),
				...(this.agentAskTimeoutMs ? { askTimeoutMs: this.agentAskTimeoutMs } : {}),
				...(this.agentLearn ? this.agentLearn : {}),
				onStatus: () => void this.agents.agentStatus(entry),
				onEnded: (approval, outcome, reason) => this.onCallEnded?.(`agent:${id}:${approval.id}`, outcome, reason),
				onApproval: (approval) => {
					void (async () => {
						const run = opened ? await opened.core.proactive.runOf(approval.conversationId) : undefined;
						const a = run?.kind === "automation" ? automations?.find(run.source) : undefined;
						// Answered: an automation's run that waited goes on (docs/spec/27 §5).
						if (approval.status !== "pending") {
							if (run && a) automations!.agentRunWaiting(id, run.id, undefined);
							return;
						}
						// An automation's run set to skip what needs your OK (AU8) is denied and ends as skipped.
						if (run && a?.approval === "skip") {
							await opened!.core.safety.decide(approval.id, { approve: false, reason: "This automation skips runs that need your OK." }).catch(() => undefined);
							automations!.skipped({ agent: id, agentRun: run.id }, `Skipped: it needed your OK (${approval.title})`);
							return;
						}
						if (run && a) automations!.agentRunWaiting(id, run.id, approval.title);
						this.onInbox?.({ count: this.agents.inboxCount(), approval: { agent: entry.ref, agentName: entry.title, approvalId: approval.id, title: approval.title } });
						await (opened ?? (await this.agent(entry.ref))).core.channels.approval(approval);
					})().catch((error: unknown) => this.log(`Approvals: ${(error as Error).message}`));
				},
				// make_image (docs/spec/44 IG2): in the agent's folder (else ~/Piopio/Images), priced under the agent.
				images: {
					make: async (request, signal) => {
						const chosen = await imageModel(this.hub, this.chat?.settings.get().models?.images);
						if ("off" in chosen) throw new EngineError("INVALID", chosen.off);
						const folder = entry.agentFolder && existsSync(entry.agentFolder) ? entry.agentFolder : join(this.paths.projectsRoot, "Images");
						return makeImages(this.hub, chosen.ref, request, { cwd: folder, folder, scope: id, attachments: attachmentsDir(this.paths.home, id) }, signal);
					},
				},
				...(this.channels ? { channels: this.channels.for(id) } : {}),
				// An automation whose result goes to Telegram or Slack sends there even when the chat is where they usually talk.
				resultChannel: (from) => {
					const result = automations?.runOf({ agent: id, agentRun: from })?.automation?.result;
					return result === "telegram" || result === "slack" ? result : undefined;
				},
				...(this.hookUrl ? { watchUrl: (watchId: string) => this.hookUrl!(id, watchId) } : {}),
				onWatches: () => void this.watchers?.sync().catch(() => undefined),
				updateSelf: (change) => this.agents.updateAgentSelf(id, change),
				// Files kept in its folder (docs/spec/06-agents §14).
				...(entry.agentFolder ? { files: this.agentFileHandle(entry) } : {}),
				...(automations
					? {
							automations: agentBridge(automations, id),
							onRun: (run: { id: string; status: "running" | "done" | "failed" | "skipped"; summary?: string; sent: number; costUsd?: number; kind: string }) => {
								if (run.kind === "automation") automations.agentRunChanged(id, run);
							},
						}
					: {}),
			});
			opened = agent;
			await this.agents.handOverToAutomations(id, agent).catch((error: unknown) => this.log(`Automations: couldn't move ${entry.title}'s schedules: ${(error as Error).message}`));
			return agent;
		}
		// For someone else (docs/spec/65 PA17): a coding agent's own tools and sign-ins are out of the confinement's reach.
		if (entry.confined && isCodingAgent(model.provider)) throw new EngineError("INVALID", `“${entry.title}” was started for someone else, so it runs only on Piopio's own models, not ${model.provider}.`);
		if (isCodingAgent(model.provider)) return this.openCodingAgent(entry, model);
		if (entry.ref.kind === "thread") return this.openChat(entry, model);
		// A factory's trial (docs/spec/56 SF21): confined whatever the project and Settings say (factories/trial.ts).
		const trial = entry.factory?.trial === true;
		// Started for someone else through one of your agents (docs/spec/65 PA16): confined the same way (confined.ts), Read
		// only for a question; for a change, Auto-edit in its worktree, its commands kept from files that hold secrets.
		const questions = entry.confined === "questions";
		const changes = entry.confined === "changes";
		const runtime = await BuildRuntime.open({
			ref: entry.ref,
			...(trial
				? { signedOut: true, onlyTools: TRIAL_TOOLS }
				: questions
					? { signedOut: true, onlyTools: QUESTION_TOOLS, requestGuard: confinedExtension(entry.projectPath ?? entry.cwd!, entry.cwd!) }
					: changes
						? { signedOut: true, hideSecrets: true, onlyTools: CHANGE_TOOLS, requestGuard: confinedExtension(entry.cwd!, entry.cwd!), unattended: confinedChangeAnswer }
						: {}),
			hub: this.hub,
			cwd: entry.cwd!,
			model,
			...(entry.thinking ? { thinking: entry.thinking } : {}),
			...(entry.sessionFile ? { sessionFile: entry.sessionFile } : {}),
			...this.piOverrides,
			approvals: {
				mode: () => {
					if (questions) return "read_only";
					if (changes) return "auto_edit";
					const mode = this.modeAt(this.placeOf(entry), entry.approvalMode ?? this.policy.modeFor(entry.projectPath ?? entry.cwd!));
					return trial && mode === "full_auto" ? "auto_edit" : mode;
				},
				// Linked folders that can be edited (18 §18) are written to as the project's own folder is: without asking in
				// Auto-edit and Full auto; Ask still asks, and Read only can't.
				rules: () => {
					const place = entry.projectPath ?? entry.cwd!;
					const mode = this.modeAt(place, entry.approvalMode ?? this.policy.modeFor(place));
					const linked = mode === "auto_edit" || mode === "full_auto" ? (this.policy.foldersFor?.(place) ?? []).filter((f) => f.edit) : [];
					return [...this.policy.rulesFor(place), ...linked.map((f) => ({ id: `linked:${f.path}`, kind: "path" as const, pattern: `${f.path}/**`, createdAt: "" }))];
				},
				addRule: (rule) => this.policy.addRule(entry.projectPath ?? entry.cwd!, rule),
			},
			// A project you haven't trusted yet: its commands reach only the sites allowed; one whose network you turned off,
			// only this Mac (docs/spec/39). A chat's own folder isn't a project, so its network stays open.
			network: {
				mode: () => {
					const mode = this.policy.networkFor?.(this.placeOf(entry)) ?? "open";
					return trial || entry.confined ? trialNetwork(mode) : mode;
				},
				rules: () => this.policy.rulesFor(this.placeOf(entry)).filter((r) => r.kind === "host").map((r) => r.pattern),
				addRule: (pattern: string) => this.policy.addRule(this.placeOf(entry), { kind: "host", pattern }),
			},
			folders: () => this.policy.foldersFor?.(entry.projectPath ?? entry.cwd!) ?? [],
			// The project's check after the agent's edits (05-build "Diagnostics"); not for a review or a chat lens.
			...(entry.reviewFor || entry.profile === "chat" ? {} : { checkCommand: () => (inWorkshop(entry.cwd!) && this.workshop ? this.policy.checkFor?.(entry.projectPath ?? entry.cwd!, (path) => workshopCheck(this.workshop!, path)) : this.policy.checkFor?.(entry.projectPath ?? entry.cwd!)) }),
			checkpoints: this.checkpoints,
			webOptions: this.webOptions,
			keepImages: toolImageKeeper(attachmentsDir(this.paths.home, entry.ref.id)),
			attachments: attachmentsDir(this.paths.home, entry.ref.id),
			...this.browserFor(entry.ref),
			...this.computerFor(entry.ref),
			...(this.simulatorFor(entry) ? { simulator: true } : {}),
			...this.visualsFor(entry.ref),
			comments: this.commentsFor(entry.ref),
			...this.appsFor(entry),
			...this.imagesFor(entry),
			...(inWorkshop(entry.cwd!) && this.workshop ? { workshop: this.workshop } : {}),
			sandbox: () => trial || Boolean(entry.confined) || this.chat?.settings.get().build?.sandbox !== false,
			// A factory's station (docs/spec/56): nobody watches it, so nothing it asks waits for a person.
			...(entry.factory
				? {
						...((guard) => (guard ? { requestGuard: guard } : {}))(this.factoryGuard?.(entry)),
						unattended: (request: PromptRequest) => {
							const mode = this.modeAt(this.placeOf(entry), entry.approvalMode ?? this.policy.modeFor(entry.projectPath ?? entry.cwd!));
							// In the workshop everything is confined: there's nowhere else for it to run.
							const confined = inWorkshop(entry.cwd!) || ((trial || (this.chat?.settings.get().build?.sandbox !== false && mode !== "full_auto")) && !sandboxUnavailable());
							return unattendedAnswer(request, { kind: entry.factory!.kind, confined });
						},
					}
				: {}),
			// Auto review on the session's own model (Settings › Permissions; off by default).
			review: async (command, request) => {
				if (this.chat?.settings.get().build?.autoReview !== true) return undefined;
				const ask = this.reviewer ?? ((system: string, prompt: string) => this.hub.utility(system, prompt, entry.ref.id, { choice: entry.model ?? model }));
				return parseVerdict(await ask(REVIEW_SYSTEM, reviewPrompt(command, entry.cwd!, request)));
			},
			...(this.historyBridge(entry) ? { history: this.historyBridge(entry)! } : {}),
			...(!entry.parent && !entry.helper && !entry.factory ? { waiting: this.about.bridge(entry) } : {}),
			...this.earlierOf(entry),
			...(this.learn.bridge(entry) ? { learn: this.learn.bridge(entry)! } : {}),
			...(entry.projectPath ? { trustPath: entry.projectPath } : {}),
			plan: { initial: () => entry.planMode ?? false },
			...(entry.parent || entry.helper
				? {}
				: {
						runTask: (task, signal, onStart, onProgress) => this.children.runTask(entry, task, signal, onStart, onProgress),
						tasks: { ...this.taskBridge(entry), wait: (ids, signal) => this.children.waitTasks(entry.ref, ids, signal) },
						externalAgents: this.externalAgents(),
						namedAgents: () => this.namedAgents(entry),
					}),
			// A custom subagent (PAR12): its instructions and the only tools it gets.
			...(entry.subagent ? { subagent: entry.subagent } : {}),
			...(entry.reviewFor ? { codeReview: this.reviewBridge(entry) } : {}),
			// Side conversations (docs/spec/24): your own conversations, not a helper's or a subagent's.
			// A coordinator's thread has none (docs/spec/61 CO13): one level of delegation.
			...(!entry.parent && !entry.helper && !this.children.isThread(entry) ? { side: this.children.sideBridge(entry) } : {}),
			...(!entry.parent && !entry.helper && this.automations ? { automations: this.automationsBridge(entry) } : {}),
			...this.factoriesBridge(entry),
			// Your agents, from your conversations (not a helper's task or a subagent): ask_agent and @Name.
			...(!entry.parent && !entry.helper ? { consult: { bridge: this.agents.consultBridge(), from: () => entry.title, reserved: true } } : {}),
			onAttention: (kind, message) => this.onAttention?.({ ref: entry.ref, title: entry.title, kind, message }),
			onProblem: (problem) => this.reportProblem(entry, problem),
			// /goal's cap counts its subagents too (roadmap HL8): their requests are in the ledger under their own ids.
			goal: { delegatedUsd: (sinceMs) => this.hub.ledger.costSinceUsd(this.descendants(entry.ref.id), new Date(sinceMs).toISOString()) },
			// An automation's run: where it stands against its budget (roadmap HL1). Not its subagents: the run's count has them.
			...(!entry.parent && this.automations ? { runBudget: { budget: () => this.automations!.runBudget(entry.ref.id) } } : {}),
			...(this.connectors ? { connectors: this.connectors } : {}),
			toolsOff: () => [...new Set([...(entry.toolsOff ?? []), ...((entry.parent && this.entries.get(entry.parent.id)?.toolsOff) || [])])],
		});
		if (runtime.sessionFile && runtime.sessionFile !== entry.sessionFile) {
			entry.sessionFile = runtime.sessionFile;
			this.save();
		}
		// A worktree just made (docs/spec/52 PJ5, PJ7): its clones and Setup, once, as a terminal tab the first turn waits for.
		if (entry.setupPending && entry.projectPath && entry.cwd && !entry.worktree?.finished) {
			delete entry.setupPending;
			this.save();
			const host = this.worktreeHost(runtime.projectCommand);
			const processes = runtime.backgroundCommands;
			// Nothing to clone and no Setup: the first turn doesn't wait at all.
			if (needsSetup(entry.projectPath, entry.cwd, host)) runtime.holdForSetup(runSetup(entry.projectPath, entry.cwd, host, processes ? { processes } : {}), host.scripts(entry.projectPath).setup);
		}
		return runtime;
	}

	/** What a project's scripts and checks reach in the workshop: with nobody to ask, any public site or none. */
	private readonly workshopNetworks = new Map<string, NetworkFilter>();
	private workshopNetwork(repo: string): NetworkFilter {
		let filter = this.workshopNetworks.get(repo);
		if (!filter) this.workshopNetworks.set(repo, (filter = new NetworkFilter({ off: () => (this.policy.networkFor?.(repo) ?? "open") !== "open", rules: () => [], addRule: () => {}, ask: async () => "once" })));
		return filter;
	}

	/**
	 * What a project's Setup and Archive need (docs/spec/52 §A): its scripts and trust from projects.json, and the
	 * command line they run with, confined as the project's commands are. `commandLine`: a Build session's own (its
	 * network filter's proxy); without it, the project's mode and network, and a filtered network reaches only this Mac.
	 * A factory job (spec 56) passes this to `setUpWorktree` and `tearDownWorktree`.
	 */
	worktreeHost(commandLine?: (command: string, cwd: string) => string): WorktreeHost {
		const shell = process.env.SHELL || "/bin/zsh";
		return {
			scripts: (repo) => this.policy.scriptsFor?.(repo) ?? { trusted: false },
			// In the workshop it's the command itself, and it runs only there.
			launch: (repo) => (inWorkshop(repo) && this.workshop ? workshopLaunch(this.workshop, () => this.workshopNetwork(repo)) : undefined),
			network: (repo) => (inWorkshop(repo) ? this.workshopNetwork(repo) : undefined),
			commandLine: commandLine
				? (command, cwd) => commandLine(command, cwd)
				: (command, cwd, repo) => inWorkshop(repo) ? command : projectCommandLine(command, cwd, { sandbox: this.chat?.settings.get().build?.sandbox !== false, mode: this.modeAt(repo, this.policy.modeFor(repo)), network: this.policy.networkFor?.(repo) ?? "open", shell }),
			shell,
		};
	}

	// ── On your server (docs/spec/33 PS3): chats that moved there, relayed from here ────────────────

	private readonly remoteViews = new Map<string, Promise<CloudAgentView>>();
	private stopWatching?: () => void;

	/** The server this Mac is paired with, for chats: a Cloudflare Worker runs agents only. */
	private server(): { call<T = unknown>(method: string, params: unknown): Promise<T> } {
		const cloud = this.cloud;
		if (!cloud?.connected) throw new EngineError("INVALID", "No cloud is connected. Pair your own server in Settings › Cloud.");
		// Your own server, or a Worker's build machine (docs/spec/30 K7), which answers as a server does.
		return { call: (method, params) => cloud.serverCall(method, params) };
	}

	/**
	 * Where a moved conversation lives: your server (one socket for everything), or, in your Cloudflare Worker, a chat's
	 * own object on its own socket (docs/spec/30 K2). A Worker takes chats only.
	 */
	private remote(ref: ContainerRef): { call<T = unknown>(method: string, params: unknown): Promise<T> } {
		const cloud = this.cloud;
		if (!cloud?.connected) throw new EngineError("INVALID", "No cloud is connected. Connect one in Settings › Cloud.");
		// Your server, or in a Worker its build machine for Build sessions (K7); a Worker's chat has an object of its own.
		if (cloud.config()?.kind === "server" || ref.kind !== "thread") return { call: (method, params) => cloud.serverCall(method, params) };
		return { call: (method, params) => cloud.agent(ref.id).call(method, params) };
	}

	private get onWorker(): boolean {
		return Boolean(this.cloud?.connected) && this.cloud?.config()?.kind !== "server";
	}

	private remoteView(ref: ContainerRef): Promise<CloudAgentView> {
		let view = this.remoteViews.get(ref.id);
		if (!view) {
			view = CloudAgentView.open(this.cloud!, { kind: ref.kind, id: ref.id });
			view.catch(() => this.remoteViews.delete(ref.id));
			this.remoteViews.set(ref.id, view);
			// A chat in the Worker says what changed (its title, its last message) on its own socket.
			if (this.onWorker) this.cloud!.agent(ref.id).notifications.add((method, params) => {
				if (method !== "catalog.changed") return;
				const change = params as { upserted?: SessionSummary[]; removed?: ContainerRef[] };
				this.applyRemote(change.upserted ?? [], change.removed ?? []);
			});
		}
		this.watchServer();
		return view;
	}

	private async closeRemoteView(id: string): Promise<void> {
		const view = this.remoteViews.get(id);
		this.remoteViews.delete(id);
		await (await view?.catch(() => undefined))?.close();
	}

	/**
	 * A call the app makes for a chat on the server, sent there as it is (its edits, branches, model, approvals…);
	 * undefined for anything this Mac answers itself (sessions/remote.ts `LOCAL_FOR_REMOTE`).
	 */
	/** Whether a chat or Build session lives on your server or in your cloud now (not an agent: see `agents.isCloud`). */
	isRemote(ref: ContainerRef): boolean {
		return Boolean(this.entries.get(ref.id)?.remote);
	}

	/** The chats and Build sessions on your server or in your cloud, by title, as this Mac last knew them. */
	remoteTitles(): string[] {
		return [...this.entries.values()].filter((e) => e.remote && !e.factory).map((e) => e.title);
	}

	/** On a server: a factory's conversation as it was, to read on its Mac: no work goes with it, that's in its pull request. */
	historyOf(id: string): SessionPack | undefined {
		const entry = this.entries.get(id);
		return entry?.factory ? packSession(entry, { home: this.paths.home }) : undefined;
	}

	/** One of those, here: it only reads now, in the project's folder. */
	keepHistory(pack: SessionPack, project: string): void {
		const ref = packRef(pack);
		const there = this.entries.get(ref.id);
		if (ref.kind !== "build" || (there && !there.remote)) return;
		void this.closeRemoteView(ref.id);
		const entry = unpackSession(pack, { sessionsDir: this.piSessionDir(project), folder: project, home: this.paths.home });
		entry.projectPath = project;
		entry.approvalMode = "read_only";
		this.entries.set(ref.id, entry);
		this.save();
		this.changed(entry);
	}

	/** Forgets the conversations of a factory that isn't on the server any more. */
	dropRemote(factory: string): void {
		this.applyRemote([], [...this.entries.values()].filter((e) => e.remote && e.factory?.factory === factory).map((e) => e.ref));
	}

	/** Refuses while any conversation is being carried to your cloud. */
	noneMoving(): void {
		for (const e of this.entries.values()) this.notMoving(e.ref);
	}

	forwardsTo(method: string, params: unknown): Promise<unknown> | undefined {
		if (LOCAL_FOR_REMOTE.has(method)) return undefined;
		const p = params as { ref?: ContainerRef; cwd?: unknown; on?: string } | undefined;
		// A setting of your server's (its MCP servers, MS3): the call without `on`, there.
		if (p?.on === "server") {
			const { on: _on, ...rest } = p;
			return this.server().call(method, rest);
		}
		const ref = p?.ref;
		if (ref && typeof ref === "object" && ref.kind !== "agent" && this.entries.get(ref.id)?.remote) {
			const sent = this.remote(ref).call(method, params);
			// A Worker's chat isn't followed between turns: read what the call changed (a new title, say).
			if (this.onWorker && ref.kind === "thread") void sent.then(() => this.syncRemote([ref.id]).catch(() => undefined), () => undefined);
			return sent;
		}
		// git.*, projects.* and the like for a Build session there: its folder is the server's.
		if (typeof p?.cwd === "string" && !existsSync(p.cwd) && [...this.entries.values()].some((e) => e.remote && e.cwd === p.cwd)) return this.server().call(method, params);
		return undefined;
	}

	/**
	 * Keeps the chats on the server current here: its catalog notifications (a title, a state, one deleted there) and,
	 * after each (re)connection, its list. Runs while any chat is there.
	 */
	watchServer(): void {
		const factories = this.factoriesThere?.any() ?? false;
		if (this.stopWatching || !this.cloud || (!factories && ![...this.entries.values()].some((e) => e.remote))) return;
		// A Worker's chats are followed on their own sockets while open (remoteView), and read after each call; its
		// build machine's Build sessions on its socket, as a server's.
		if (this.onWorker && !factories && ![...this.entries.values()].some((e) => e.remote && e.ref.kind === "build")) return;
		const cloud = this.cloud;
		this.stopWatching = cloud.watchServer(
			(method, params) => {
				this.away.heard(method, params);
				this.factoriesThere?.heard(method, params);
				if (method !== "catalog.changed") return;
				const change = params as { upserted?: SessionSummary[]; removed?: ContainerRef[] };
				this.applyRemote(change.upserted ?? [], change.removed ?? []);
			},
			() => {
				void this.syncRemote().catch((error: unknown) => this.log(`Server chats: couldn't read the list (${(error as Error).message})`));
				void this.away.read();
				void this.factoriesThere?.sync().catch((error: unknown) => this.log(`Factories on the server: ${(error as Error).message}`));
			},
		);
	}

	/** The server's list, read now: what's there is mirrored here, and what's gone from there leaves. */
	async syncRemote(only?: string[]): Promise<void> {
		const cloud = this.cloud;
		if (!cloud) return;
		if (this.onWorker) {
			// Each chat's own object; one that answers with nothing has gone (deleted there). One that doesn't answer stays.
			const remote = [...this.entries.values()].filter((e) => e.remote && (!only || only.includes(e.ref.id)));
			for (const e of remote.filter((x) => x.ref.kind === "thread")) {
				const listed = await cloud.agent(e.ref.id).call<{ sessions: SessionSummary[] }>("sessions.list", {}).catch(() => undefined);
				if (listed) this.applyRemote(listed.sessions, listed.sessions.length ? [] : [e.ref]);
			}
			// Build sessions on its build machine, as on a server.
			if (remote.some((x) => x.ref.kind === "build")) {
				const { sessions } = await cloud.serverCall<{ sessions: SessionSummary[] }>("sessions.list", { kind: "build" });
				const there = new Set(sessions.map((x) => x.ref.id));
				this.applyRemote(sessions, [...this.entries.values()].filter((x) => x.remote && x.ref.kind === "build" && !there.has(x.ref.id)).map((x) => x.ref));
			}
			return;
		}
		const lists = await Promise.all((["thread", "build"] as const).map((kind) => cloud.serverCall<{ sessions: SessionSummary[] }>("sessions.list", { kind })));
		const sessions = lists.flatMap((l) => l.sessions);
		const there = new Set(sessions.map((s) => s.ref.id));
		this.applyRemote(sessions, [...this.entries.values()].filter((e) => e.remote && !there.has(e.ref.id)).map((e) => e.ref));
	}

	private applyRemote(upserted: SessionSummary[], removed: ContainerRef[]): void {
		const changed: CatalogEntry[] = [];
		for (const s of upserted) {
			// The one writing a scenario is gone in a moment, and nothing here should keep it.
			if (s.factory?.station === SCENARIO_STATION) continue;
			let entry = this.entries.get(s.ref.id);
			// A job's station of a factory of yours there: its conversation opens from its job, as one here does.
			if (!entry && s.factory && this.factoriesThere?.isThere(s.factory.factory)) {
				entry = { ref: s.ref, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt, remote: { movedAt: new Date().toISOString() } } as CatalogEntry;
				this.entries.set(s.ref.id, entry);
			}
			if (!entry?.remote) continue;
			mirror(entry, s);
			changed.push(entry);
		}
		const gone = removed.map((r) => this.entries.get(r.id)).filter((e): e is CatalogEntry => Boolean(e?.remote));
		for (const e of gone) this.entries.delete(e.ref.id);
		if (!changed.length && !gone.length) return;
		this.save();
		if (gone.length) this.onAwayDecisions?.();
		for (const l of this.listeners) l({ upserted: changed.map(summary), removed: gone.map((e) => e.ref) });
	}

	/** Refuses while a chat answers or waits for an approval: a move waits for the turn to end (30 §3.2). */
	private async idle(ref: ContainerRef, title: string): Promise<void> {
		const open = await this.open.get(ref.id)?.catch(() => undefined);
		const status = open?.snapshot().state.status;
		if (status === "waiting_approval") throw new EngineError("BUSY", `“${title}” is waiting for your answer. Answer it, or stop it, and then move it.`);
		if (status === "running") throw new EngineError("BUSY", `“${title}” is answering. Move it once it's done.`);
	}

	/** Why a conversation can't move to the cloud connected now, thrown. */
	private checkMoves(entry: CatalogEntry): void {
		if (entry.remote) throw new EngineError("INVALID", `“${entry.title}” is in your cloud already.`);
		const why = cannotMove(entry);
		if (why) throw new EngineError("INVALID", why);
		if (entry.coordinator) throw new EngineError("INVALID", "A coordinator works on this Mac, where its threads are.");
		this.remote(entry.ref);
		if (this.onWorker && entry.ref.kind === "thread" && entry.segments?.length) throw new EngineError("INVALID", "This chat changed who runs it partway, so it moves to your own server, not to Cloudflare.");
	}

	private async answering(ref: ContainerRef): Promise<boolean> {
		const status = (await this.open.get(ref.id)?.catch(() => undefined))?.snapshot().state.status;
		return status === "running" || status === "waiting_approval";
	}

	/** Before it moves (docs/spec/55 §4.4): what goes and what doesn't. Nothing moves, and nothing is pushed. */
	async moveReview(ref: ContainerRef): Promise<Result<"sessions.moveReview">> {
		const entry = this.entry(ref);
		this.checkMoves(entry);
		const build = ref.kind === "build";
		const folder = this.chatFolder(entry);
		const files = chatFiles({ ...entry, sessionFile: undefined, segments: undefined } as CatalogEntry, folder, this.paths.home).some((d) => filesUnder(d).length > 0);
		// A Worker's build machine isn't started to be asked: the move asks it.
		const offered = this.onWorker ? undefined : (await this.cloud!.serverHello()).capabilities.models;
		const gitHub = build && !this.onWorker ? await this.server().call<{ connected: boolean; via?: string }>("github.status", {}).then((s) => s.connected || Boolean(s.via), () => undefined) : undefined;
		const checks = sessionChecks(entry, { worker: this.onWorker, files, ...(offered ? { offered } : {}), ...(gitHub !== undefined ? { gitHub } : {}) });
		const busy = await this.answering(ref);
		if (!build) return { busy, checks };
		const { cwd, repo, branch } = await this.pushTarget(entry);
		const [work, committed, visibility] = await Promise.all([snapshotCommit(cwd, "Review", this.paths.home), committedSecrets(cwd), this.github!.visibility(repo)]);
		return { busy, checks, git: { repo, branch, ...(visibility ? { visibility } : {}), files: work.files.slice(0, 200), count: work.files.length, kept: work.kept, committed } };
	}

	/** Moves that wait for an answer to end: what was agreed to when they were asked for. A stop ends them (the constructor says so on each). */
	private readonly waitingMoves = new Map<string, MoveOptions>();

	/**
	 * Moves a chat or Build session to your cloud (docs/spec/33 PS3, 55 §4.4). `whenIdle`: while it answers, the move
	 * waits for that to end instead of refusing. `next` is sent to it there.
	 */
	async moveToCloud(ref: ContainerRef, options: MoveOptions & { whenIdle?: boolean } = {}): Promise<SessionSummary> {
		const { whenIdle, ...move } = options;
		const entry = this.entry(ref);
		this.notMoving(ref);
		this.checkMoves(entry);
		const next = move.next?.trim() || undefined;
		if (whenIdle && (await this.answering(ref))) {
			this.waitingMoves.set(ref.id, move);
			this.setMove(entry, { state: "waiting", ...(next ? { next } : {}) });
			// It may have ended between the question and the mark.
			void this.moveWaiting(entry);
			return summary(entry);
		}
		this.waitingMoves.delete(ref.id);
		await this.idle(ref, entry.title);
		this.notMoving(ref);
		this.setMove(entry, { state: "moving", ...(next ? { next } : {}) });
		try {
			await this.carryUp(entry, move.pushSecrets ?? []);
		} catch (error) {
			this.setMove(entry, undefined);
			throw error;
		}
		this.setMove(entry, undefined);
		if (next) {
			try {
				const runtime = await this.runtime(ref);
				const first = runtime.snapshot().items.length === 0;
				await runtime.submit(next, { whenBusy: "followUp" });
				this.touch(ref, first ? next : undefined);
			} catch (error) {
				this.setMove(entry, { state: "failed", next, problem: `It moved, but your message didn't reach it: ${(error as Error).message}` });
			}
		}
		return summary(this.entries.get(ref.id) ?? entry);
	}

	/** An answer ended: a move that waited for it goes now. One that was cut, or can't go, says why and stays here. */
	private async moveWaiting(entry: CatalogEntry): Promise<void> {
		// A queued message starts right after an idle: only a rest is the end.
		await new Promise((r) => setTimeout(r, 300));
		const move = this.waitingMoves.get(entry.ref.id);
		if (!move || entry.move?.state !== "waiting" || this.entries.get(entry.ref.id) !== entry || (await this.answering(entry.ref))) return;
		this.waitingMoves.delete(entry.ref.id);
		const next = entry.move.next;
		const failed = (problem: string) => this.setMove(entry, { state: "failed", problem, ...(next ? { next } : {}) });
		if (entry.interrupted) return failed("Its answer was cut, so it stayed on this Mac.");
		await this.moveToCloud(entry.ref, move).catch((error: unknown) => {
			this.log(`${named(entry)} didn't move when it finished: ${(error as Error).message}`);
			failed((error as Error).message);
		});
	}

	/** Takes back a move that waits, or dismisses one that failed. One under way finishes. */
	cancelMove(ref: ContainerRef): void {
		const entry = this.entry(ref);
		this.notMoving(ref);
		this.waitingMoves.delete(ref.id);
		if (entry.move) this.setMove(entry, undefined);
	}

	/** Refuses while it's being carried to your cloud: what's said here then would be left behind. */
	notMoving(ref: ContainerRef): void {
		const entry = this.entries.get(ref.id);
		if (entry?.move?.state === "moving") throw new EngineError("BUSY", `“${entry.title}” is moving to your cloud. Try again in a moment.`);
	}

	private setMove(entry: CatalogEntry, move: CatalogEntry["move"]): void {
		if (move) entry.move = move;
		else delete entry.move;
		if (!this.entries.has(entry.ref.id)) return;
		this.save();
		this.changed(entry);
	}

	/** The move itself: it goes there, its files here go to the Trash. */
	private async carryUp(entry: CatalogEntry, pushSecrets: string[]): Promise<void> {
		const ref = entry.ref;
		const server = this.remote(ref);
		const folder = this.chatFolder(entry);
		// A chat in the Worker runs in its own object (K2); a Build session there, on its build machine (K7), as on a server.
		const worker = this.onWorker && ref.kind === "thread";
		const pack = packSession(entry, { ...(!worker && folder ? { folder } : {}), home: this.paths.home });
		// A chat in the Worker runs without its files (K2): only its conversation goes; its attachments and folder stay
		// here, where it finds them again when it comes back.
		if (worker) {
			pack.files = pack.files.filter((f) => f.role === "session");
			if (pack.files.reduce((n, f) => n + f.data.length, 0) > 24 * 1024 * 1024) throw new EngineError("INVALID", `“${entry.title}” is too long for Cloudflare (over 18 MB of history). Your own server takes it.`);
		}
		// A Build session's cloud must be there before its work is pushed (a Worker's build machine, ready).
		if (ref.kind === "build") {
			await server.call("sessions.list", { kind: "build" });
			// And able to fetch it: signed in to GitHub.
			const gitHub = await server.call<{ connected: boolean; via?: string }>("github.status", {}).catch(() => undefined);
			if (gitHub && !gitHub.connected && !gitHub.via) throw new EngineError("AUTH", "Your server isn't signed in to GitHub, so it can't fetch this project. Sign it in from Settings › Cloud, then move the session again.");
		}
		// Its own model, or the cloud's when it isn't there.
		const model = worker ? undefined : modelThere(entry.model, (await this.cloud!.serverHello()).capabilities.models);
		if (model?.changed) pack.entry.model = model.model;
		const build = ref.kind === "build" ? await this.pushForServer(entry, (f) => pushSecrets.includes(f)) : undefined;
		// What stayed out of the push, for when it comes back: its worktree goes. Before the server has it, so a copy that
		// fails stops the move.
		if (build && entry.worktree && !entry.worktree.finished) {
			rmSync(this.keptDir(ref.id), { recursive: true, force: true });
			copyKept(build.top, build.kept, this.keptDir(ref.id));
		}
		if (build) await server.call("sessions.adoptBuild", { pack, repo: build.repo, branch: build.branch, base: build.base });
		else await server.call("sessions.adopt", { pack });
		const runtime = this.open.get(ref.id);
		this.open.delete(ref.id);
		await (await runtime?.catch(() => undefined))?.close();
		const trash = this.piOverrides.trashDir ?? join(homedir(), ".Trash");
		for (const file of worker ? [entry.sessionFile].filter((f): f is string => Boolean(f) && existsSync(f!)) : chatFiles(entry, folder, this.paths.home)) moveToTrash(file, trash);
		// Its own worktree here: its work is on the branch now, so the folder goes to the Trash and the branch with it.
		if (build && entry.worktree && !entry.worktree.finished && entry.projectPath && entry.cwd && existsSync(entry.cwd)) {
			moveToTrash(entry.cwd, trash);
			await runGit(entry.projectPath, ["worktree", "prune"]).catch(() => undefined);
			await runGit(entry.projectPath, ["branch", "-D", "--", build.branch]).catch(() => undefined);
		}
		for (const field of ["sessionFile", "file", "agentFile", "cwd", "onDisk", "projectPath", "worktree"] as const) delete entry[field];
		if (entry.segments) entry.segments = entry.segments.map(({ sessionFile: _s, agentFile: _a, ...rest }) => rest);
		entry.remote = { movedAt: new Date().toISOString(), ...(build ? { build: { project: build.project, branch: build.branch, base: build.base } } : {}), ...((worker || model?.changed) && entry.model ? { model: entry.model } : {}), ...(model?.changed ? { modelThere: model.model } : {}) };
		this.save();
		this.watchServer();
		// What the server made of it (a Build session's folder there), here before the move answers.
		await this.syncRemote([ref.id]).catch(() => this.changed(entry));
		await this.followMove(ref);
	}

	/**
	 * What's showing a conversation that moved goes on with it where it is now: its runtime here was closed. One that
	 * can't be opened yet doesn't undo the move: opening it again tries again.
	 */
	private async followMove(ref: ContainerRef): Promise<void> {
		try {
			await this.runtime(ref);
			this.onRuntimeReplaced?.(ref);
		} catch (error) {
			this.log(`“${this.entry(ref).title}” moved, but couldn't be opened there yet (${(error as Error).message})`);
		}
	}

	/** Files that stayed on this Mac when a Build session's worktree went, because they look like secrets. */
	private keptDir(id: string): string {
		return join(this.paths.home, "kept", id);
	}

	/**
	 * A Build session's kept files, back in its worktree. The Mac's own keep their names; one made there with the same
	 * name and something else inside stays beside it.
	 */
	private restoreKept(id: string, cwd: string): void {
		const from = this.keptDir(id);
		const files = filesUnder(from);
		try {
			for (const file of files) {
				const there = join(cwd, file);
				if (existsSync(there) && !readFileSync(there).equals(readFileSync(join(from, file)))) renameSync(there, `${there}.from-cloud`);
			}
			copyKept(from, files, cwd);
			rmSync(from, { recursive: true, force: true });
		} catch (error) {
			// The conversation comes back all the same; the files stay where they were kept.
			this.log(`Kept files didn't go back to ${cwd}; they're in ${from} (${(error as Error).message})`);
		}
	}

	/** Brings a chat back from your server, with what it did there; then the server forgets it. */
	async moveToMac(ref: ContainerRef, pushCommitted = false): Promise<SessionSummary> {
		const entry = this.entry(ref);
		if (!entry.remote) throw new EngineError("INVALID", `“${entry.title}” is on this Mac already.`);
		const server = this.remote(ref);
		const { pack, git: work } = await server.call<{ pack: SessionPack; git?: { repo: string; branch: string; base: string } }>("sessions.pack", { ref, ...(pushCommitted ? { pushCommitted } : {}) });
		await this.closeRemoteView(ref.id);
		const back = ref.kind === "build" ? await this.fetchFromServer(entry, pack, work) : unpackSession(pack, { sessionsDir: this.paths.chatsDir, folder: this.scratch(ref.id), home: this.paths.home });
		// Its own model again, unless another was chosen there.
		const given = entry.remote.modelThere;
		if (entry.remote.model && (!given || (back.model?.provider === given.provider && back.model.id === given.id))) back.model = entry.remote.model;
		if (ref.kind === "build" && back.cwd) this.restoreKept(ref.id, back.cwd);
		this.entries.set(ref.id, back);
		this.save();
		this.changed(back);
		this.onAwayDecisions?.();
		await server.call("sessions.retire", { ref }).catch((error: unknown) => this.log(`Server chats: “${back.title}” came back, but the server kept its copy (${(error as Error).message})`));
		await this.followMove(ref);
		return summary(back);
	}

	/** On a server: a chat a Mac moved here. */
	adoptChat(pack: SessionPack): ContainerRef {
		const ref = packRef(pack);
		if (ref.kind !== "thread") throw new EngineError("INVALID", "A Build session comes with its branch (sessions.adoptBuild).");
		if (this.entries.has(ref.id)) throw new EngineError("CONFLICT", "That chat is here already.");
		const entry = unpackSession(pack, { sessionsDir: this.paths.chatsDir, folder: this.scratch(ref.id), home: this.paths.home });
		this.entries.set(entry.ref.id, entry);
		this.save();
		this.changed(entry);
		return entry.ref;
	}

	/** On a server: a conversation packed to go back to its Mac (it stays until `sessions.retire`); a Build session's work pushed first. */
	async packForMac(ref: ContainerRef, pushCommitted = false): Promise<{ pack: SessionPack; git?: { repo: string; branch: string; base: string } }> {
		const entry = this.entry(ref);
		await this.idle(ref, entry.title);
		const folder = this.chatFolder(entry);
		if (ref.kind !== "build") return { pack: packSession(entry, { ...(folder ? { folder } : {}), home: this.paths.home }) };
		const pushed = await this.pushForServer(entry, () => pushCommitted);
		// What GitHub doesn't get goes straight to the Mac: here it's deleted once it's back.
		const there = this.workshop?.projectAt(pushed.top) ? this.workshop : undefined;
		const pack = packSession(entry, { home: this.paths.home, ...(there ? {} : { kept: { from: pushed.top, files: pushed.kept } }) });
		if (there) for (const f of await there.readFiles(pushed.top, pushed.kept)) pack.files.push({ role: "kept", name: f.name, data: f.data.toString("base64") });
		return { pack, git: { repo: pushed.repo, branch: pushed.branch, base: pushed.base } };
	}

	/**
	 * A Build session's work, pushed to its branch on GitHub so the other side can fetch it: its commits and what's
	 * uncommitted, as one commit made beside the folder (sessions/remote-build.ts). Needs a GitHub origin and a sign-in.
	 * Changed files that look like secrets stay out (`kept`, relative to `top`); ones in its commits refuse the push,
	 * unless `agreed` to each.
	 */
	private async pushForServer(entry: CatalogEntry, agreed: (file: string) => boolean): Promise<{ repo: string; branch: string; base: string; project: string; kept: string[]; top: string }> {
		const { cwd, project, repo, branch } = await this.pushTarget(entry);
		const refused = (await committedSecrets(cwd)).filter((f) => !agreed(f));
		if (refused.length) throw new EngineError("SECRETS", `${refused.slice(0, 5).join(", ")}${refused.length > 5 ? ` and ${refused.length - 5} more` : ""} ${refused.length === 1 ? "looks like a secret and is" : "look like secrets and are"} in a commit GitHub doesn't have yet. Moving “${entry.title}” would put ${refused.length === 1 ? "it" : "them"} in ${repo}.`);
		const base = entry.worktree?.base ?? (await gitStatus(project)).branch ?? "main";
		const { commit, kept } = await snapshotCommit(cwd, `Work in progress from “${entry.title}”, moved by Piopio`, this.paths.home);
		await this.github!.push(cwd, commit, branch).catch((error: unknown) => {
			throw new EngineError("CONFLICT", `Piopio couldn't push the work to ${branch} on GitHub (${String((error as Error).message).split("\n")[0]}).`);
		});
		return { repo, branch, base, project, kept, top: (await runGit(cwd, ["rev-parse", "--show-toplevel"])).trim() };
	}

	/** Where a Build session's work is pushed. */
	private async pushTarget(entry: CatalogEntry): Promise<{ cwd: string; project: string; repo: string; branch: string }> {
		const github = this.github;
		const cwd = entry.cwd;
		if (!github || !cwd || (!inWorkshop(cwd) && !existsSync(cwd))) throw new EngineError("INVALID", `“${entry.title}” has no folder here to move.`);
		const project = entry.projectPath ?? cwd;
		const repo = await github.repoOf(project);
		return { cwd, project, repo: `${repo.owner}/${repo.name}`, branch: workBranch(entry) };
	}

	/** Coming back: the branch fetched into a worktree of its own in the project on this Mac, and the conversation in it. */
	private async fetchFromServer(entry: CatalogEntry, pack: SessionPack, work?: { branch: string; base: string }): Promise<CatalogEntry> {
		const build = entry.remote?.build;
		if (!build || !work) throw new EngineError("INVALID", `Piopio doesn't know where “${entry.title}” goes on this Mac.`);
		if (!existsSync(build.project)) throw new EngineError("INVALID", `${build.project} isn't on this Mac anymore, so “${entry.title}” can't come back to it.`);
		return this.intoWorktree(pack, build.project, work.branch, work.base);
	}

	/** A Build session's branch, fetched from origin into `<data>/worktrees/<project>/<session>`, with its conversation. */
	private async intoWorktree(pack: SessionPack, project: string, branch: string, base: string): Promise<CatalogEntry> {
		const ref = packRef(pack);
		const github = this.github;
		if (!github) throw new EngineError("INTERNAL", "GitHub isn't set up in this engine.");
		const there = this.workshop?.projectAt(project);
		const cwd = there ? this.workshop!.worktree(there, ref.id) : join(this.paths.home, "worktrees", this.policy.projectFor(project)?.id ?? "other", ref.id);
		if (!there && existsSync(cwd)) throw new EngineError("CONFLICT", `${cwd} is in the way.`);
		// One at a time in a repository: several sessions arriving together share its clone (PAR10).
		await oneAtATime(gitKey(project), async () => {
			await this.fetchOrigin(github, project, ["--", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
			// A branch of that name left from an earlier visit goes: its work is on origin.
			await runGit(project, ["branch", "-D", "--", branch]).catch(() => undefined);
			await addWorktree(project, cwd, branch, `origin/${branch}`);
		});
		const kept: { name: string; data: Buffer }[] = [];
		const entry = unpackSession(pack, { sessionsDir: this.piSessionDir(cwd), folder: cwd, home: this.paths.home, ...(there ? { kept } : {}) });
		if (there) await this.workshop!.writeFiles(cwd, kept);
		entry.projectPath = project;
		entry.worktree = { branch, base };
		return entry;
	}

	/** On a server: where projects' files and commands are (docs/spec/56 SF37), set by the engine. Without it, on its own disk. */
	workshop?: WorkshopProjects;

	/** What's new at origin, with your sign-in; a project of the workshop gets it from the engine's own copy (SF39). */
	private async fetchOrigin(github: GitHub, project: string, args: string[]): Promise<void> {
		const there = this.workshop?.projectAt(project);
		if (there) await this.workshop!.fetch(there);
		else await github.git(project, ["fetch", "--quiet", ...args]);
	}

	/** On a server: a Build session a Mac moved here, its branch in a worktree of `project` (a clone of its repository). */
	async adoptBuild(pack: SessionPack, project: string, branch: string, base: string): Promise<ContainerRef> {
		const ref = packRef(pack);
		if (ref.kind !== "build") throw new EngineError("INVALID", "A chat comes without a branch (sessions.adopt).");
		if (this.entries.has(ref.id)) throw new EngineError("CONFLICT", "That session is here already.");
		const entry = await this.intoWorktree(pack, project, branch, base);
		this.entries.set(ref.id, entry);
		this.save();
		this.changed(entry);
		return ref;
	}

	/**
	 * Starts a Build session on your server from a project's GitHub repository (roadmap PAR10): it begins at the
	 * repository's branch on GitHub, not at this Mac's folder, so nothing here is pushed and this Mac can sleep while it
	 * works. Start several and they run side by side, each on a branch and in a worktree of its own there. It stays under
	 * its project here and comes back with Bring Back like a session that moved.
	 */
	async startOnCloud(params: { project: string; base?: string; title?: string; model?: ModelRef; thinking?: string; approvalMode?: ApprovalMode; planMode?: boolean }): Promise<SessionSummary> {
		const github = this.github;
		if (!github) throw new EngineError("INTERNAL", "GitHub isn't set up in this engine.");
		const repo = await github.repoOf(params.project).catch(() => {
			throw new EngineError("INVALID", "This project has no GitHub repository, so your server can't get it. Publish it to GitHub first.");
		});
		const server = this.server();
		// A Worker's build machine is made ready first (K7), as a move does.
		await server.call("sessions.list", { kind: "build" });
		const { on: _on, project: _p, ...rest } = params as typeof params & { on?: string };
		const started = await server.call<{ ref: ContainerRef; branch: string; base: string }>("sessions.startFromRepo", { ...rest, repo: `${repo.owner}/${repo.name}` });
		const now = new Date().toISOString();
		const entry: CatalogEntry = {
			ref: started.ref,
			title: params.title?.trim() || "New session",
			createdAt: now,
			updatedAt: now,
			...(params.model ? { model: params.model } : {}),
			remote: { movedAt: now, build: { project: params.project, branch: started.branch, base: started.base } },
		} as CatalogEntry;
		this.entries.set(entry.ref.id, entry);
		this.save();
		this.watchServer();
		await this.syncRemote([entry.ref.id]).catch(() => this.changed(entry));
		return summary(this.entries.get(entry.ref.id) ?? entry);
	}

	/**
	 * On a server: a new Build session for `project` (a clone of its GitHub repository), on a branch of its own in a
	 * worktree, starting at `base` as it is on GitHub now (the repository's default branch when none is given).
	 */
	async startFromRepo(project: string, params: { base?: string; title?: string; model?: ModelRef; thinking?: string; approvalMode?: ApprovalMode; planMode?: boolean }): Promise<{ ref: ContainerRef; branch: string; base: string }> {
		const github = this.github;
		if (!github) throw new EngineError("INTERNAL", "GitHub isn't set up in this engine.");
		const base = await oneAtATime(gitKey(project), async () => {
			await this.fetchOrigin(github, project, ["--prune", "origin"]);
			const wanted = params.base?.trim() || (await runGit(project, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).catch(() => "origin/main")).trim().replace(/^origin\//, "");
			await runGit(project, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${wanted}`]).catch(() => {
				throw new EngineError("INVALID", `There's no branch “${wanted}” on GitHub.`);
			});
			return wanted;
		});
		const slug = (params.title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
		const branch = `piopio/${slug || "session"}-${randomBytes(3).toString("hex")}`;
		const ref = await this.create({
			kind: "build",
			cwd: project,
			workOn: { kind: "worktree", branch, base },
			startAt: `origin/${base}`,
			...(params.title ? { title: params.title } : {}),
			...(params.model ? { model: params.model } : {}),
			...(params.thinking ? { thinking: params.thinking } : {}),
			...(params.approvalMode ? { approvalMode: params.approvalMode } : {}),
			...(params.planMode ? { planMode: true } : {}),
		});
		return { ref, branch, base };
	}

	// ── Chats: conversations without a project (one engine for conversations, 2026-11-15) ─────────

	/** A chat's own folder, where its pi session runs. */
	private scratch(id: string): string {
		const dir = join(this.paths.scratchDir, id);
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		return dir;
	}

	/** A chat on the pi SDK, with a chat's tools (BuildRuntime's ChatProfile); its session file is in `chatsDir`. */
	/**
	 * A conversation's model. One with no message yet follows the default of now when its own provider isn't
	 * connected: it got the default of when it was made, maybe before any provider was (OpenRouter's then), and
	 * nobody chose it. One with messages keeps its model; the error then says to connect it or pick another.
	 */
	private async conversationModel(entry: CatalogEntry): Promise<ModelRef> {
		const model = entry.model ?? this.hub.defaultModel;
		if (model.provider === "faux" || isCodingAgent(model.provider)) return model;
		const connected = await this.hub.connected();
		if (connected.size === 0 || connected.has(model.provider)) return model;
		const file = entry.sessionFile;
		if (file && existsSync(file) && readFileSync(file, "utf8").includes('"type":"message"')) return model;
		entry.model = this.hub.defaultModel;
		this.save();
		this.changed(entry);
		return entry.model;
	}

	private async openChat(entry: CatalogEntry, model: ModelRef): Promise<Runtime> {
		const cwd = entry.cwd && existsSync(entry.cwd) ? entry.cwd : this.scratch(entry.ref.id);
		if (entry.cwd !== cwd) entry.cwd = cwd;
		this.aboutMeSdk ??= this.chat ? aboutMeSdkExtension(this.chat.aboutMe, this.chat.settings) : undefined;
		const runtime = await BuildRuntime.open({
			ref: entry.ref,
			hub: this.hub,
			cwd,
			model,
			...(entry.thinking ? { thinking: entry.thinking } : {}),
			...(entry.sessionFile ? { sessionFile: entry.sessionFile } : {}),
			piSessionDir: this.paths.chatsDir,
			...(this.piOverrides.piAgentDir ? { piAgentDir: this.piOverrides.piAgentDir } : {}),
			// Nothing in a chat goes through approval modes: it has no file or command tools.
			approvals: { mode: () => "full_auto", rules: () => [], addRule: () => {} },
			checkpoints: this.checkpoints,
			plan: { initial: () => false },
			webOptions: this.webOptions,
			keepImages: toolImageKeeper(attachmentsDir(this.paths.home, entry.ref.id)),
			attachments: attachmentsDir(this.paths.home, entry.ref.id),
			...this.browserFor(entry.ref),
			...this.computerFor(entry.ref),
			...this.visualsFor(entry.ref),
			comments: this.commentsFor(entry.ref),
			...this.appsFor(entry),
			...this.imagesFor(entry),
			...(this.historyBridge(entry) ? { history: this.historyBridge(entry)! } : {}),
			...(!entry.parent && !entry.helper && !entry.factory ? { waiting: this.about.bridge(entry) } : {}),
			...this.earlierOf(entry),
			...(this.learn.bridge(entry) ? { learn: this.learn.bridge(entry)! } : {}),
			// No side conversations in a chat (2026-12-12, docs/spec/24): Build sessions only.
			...(this.automations ? { automations: this.automationsBridge(entry) } : {}),
			...this.factoriesBridge(entry),
			...(this.connectors ? { connectors: this.connectors } : {}),
			// Global MCP servers that aren't on for chats (Settings › Tools) are refused, as are those turned off here.
			toolsOff: () => [...(entry.toolsOff ?? []), ...(this.chat?.mcpOff() ?? []).map((name) => `mcp:${name}`)],
			chat: {
				web: () => entry.web ?? true,
				setWeb: (on) => {
					entry.web = on;
					this.save();
				},
				// A temporary chat neither reads nor adds to About me (docs/spec/14 M4).
				...((this.aboutMeSdk && !entry.temporary) || entry.app ? { extensions: [...(this.aboutMeSdk && !entry.temporary ? [this.aboutMeSdk] : []), ...(entry.app && this.apps ? [appConversationExtension(this.apps, entry.app)] : [])] } : {}),
			},
		});
		runtime.onCallEnded = (approval, outcome, reason) => this.onCallEnded?.(`conversation:${entry.ref.id}:a:${approval}`, outcome, reason);
		if (runtime.sessionFile && runtime.sessionFile !== entry.sessionFile) {
			entry.sessionFile = runtime.sessionFile;
			this.save();
		}
		return runtime;
	}

	private aboutMeSdk?: ReturnType<typeof aboutMeSdkExtension>;
	private aboutMeReadOnly?: ReturnType<typeof aboutMeSdkExtension>;
	private expiry: ReturnType<typeof setInterval>;
	/** Piopio's tools by address, for coding agents that take MCP servers that way (docs/spec/31 CA8). */
	private toolServer?: ToolServer;

	/**
	 * A conversation run by Claude Code (docs/spec/31): in the project's folder, or a chat's own folder. Its transcript
	 * is Piopio's copy next to the chats' sessions.
	 */
	private async openCodingAgent(entry: CatalogEntry, model: ModelRef): Promise<Runtime> {
		const chat = entry.ref.kind === "thread";
		const spec = acpSpec(model.provider);
		if (entry.cwd && inWorkshop(entry.cwd)) throw new EngineError("INVALID", "On your server, a project's conversations run on Piopio's own agent. Choose another model.");
		const cwd = entry.cwd && existsSync(entry.cwd) ? entry.cwd : this.scratch(entry.ref.id);
		if (entry.cwd !== cwd) entry.cwd = cwd;
		if (!entry.agentFile) {
			// Not an earlier part's (back in Claude Code after Piopio's agent): that one is history, its session done.
			const taken = new Set(historyFiles(entry));
			let file = join(this.paths.chatsDir, "agents", `${entry.ref.id}.json`);
			for (let i = 1; taken.has(file); i++) file = join(this.paths.chatsDir, "agents", `${entry.ref.id}-${i}.json`);
			entry.agentFile = file;
			this.save();
		}
		// The agent's own guards (CA13): its sandbox by Settings › Build, and checkpoints around each turn in a project.
		const guards = { sandbox: () => this.chat?.settings.get().build?.sandbox !== false, ...(chat ? {} : { checkpoints: { store: this.checkpoints, cwd } }), networkBlocking: () => codingAgentNetworkBlocking(this.policy.networkFor?.(entry.projectPath ?? cwd) ?? "open", model.provider) };
		const acp = spec && this.hub.acpAgents.find((a) => a.spec.id === spec.id);
		// Codex: through its own app-server (docs/spec/70).
		if (acp instanceof CodexAgent) {
			return CodexRuntime.open({
				ref: entry.ref,
				cwd,
				model,
				...(entry.thinking ? { thinking: entry.thinking } : {}),
				file: entry.agentFile,
				agent: acp,
				approvalMode: () => this.modeAt(entry.projectPath ?? cwd, entry.approvalMode ?? this.policy.modeFor(entry.projectPath ?? cwd)),
				...(chat ? { chat: true } : {}),
				keepImages: toolImageKeeper(attachmentsDir(this.paths.home, entry.ref.id)),
				onAttention: (message) => this.onAttention?.({ ref: entry.ref, title: entry.title, kind: "waiting", message }),
				tools: (ask) => this.piopioTools(entry, ask),
				toolServer: (this.toolServer ??= new ToolServer()),
				setupBlocking: () => agentSetupBlocking(acp.spec.id as CodingAgentId, cwd, entry.projectPath ?? cwd, this.piOverrides.piAgentDir ?? getAgentDir()),
				...guards,
			});
		}
		// Antigravity CLI, and Codex with PIOPIO_CODEX=acp: over ACP (docs/spec/31 A3).
		if (acp) {
			return AcpRuntime.open({
				ref: entry.ref,
				cwd,
				model,
				...(entry.thinking ? { thinking: entry.thinking } : {}),
				file: entry.agentFile,
				agent: acp,
				approvalMode: () => this.modeAt(entry.projectPath ?? cwd, entry.approvalMode ?? this.policy.modeFor(entry.projectPath ?? cwd)),
				...(chat ? { chat: true } : {}),
				keepImages: toolImageKeeper(attachmentsDir(this.paths.home, entry.ref.id)),
				onAttention: (message) => this.onAttention?.({ ref: entry.ref, title: entry.title, kind: "waiting", message }),
				tools: (ask) => this.piopioTools(entry, ask),
				toolServer: (this.toolServer ??= new ToolServer()),
				setupBlocking: () => agentSetupBlocking(acp.spec.id as CodingAgentId, cwd, entry.projectPath ?? cwd, this.piOverrides.piAgentDir ?? getAgentDir()),
				...guards,
			});
		}
		return ClaudeCodeRuntime.open({
			ref: entry.ref,
			cwd,
			model,
			...(entry.thinking ? { thinking: entry.thinking } : {}),
			file: entry.agentFile,
			agent: this.hub.claudeCode,
			approvalMode: () => this.modeAt(entry.projectPath ?? cwd, entry.approvalMode ?? this.policy.modeFor(entry.projectPath ?? cwd)),
			...(chat ? { chat: true } : {}),
			...(entry.parent?.callId ? { handed: true } : {}),
			keepImages: toolImageKeeper(attachmentsDir(this.paths.home, entry.ref.id)),
			onAttention: (_kind, message) => this.onAttention?.({ ref: entry.ref, title: entry.title, kind: "waiting", message }),
			tools: (ask) => this.piopioTools(entry, ask),
			projectTrusted: () => claudeCodeProjectAllowed(cwd, entry.projectPath ?? cwd, this.piOverrides.piAgentDir ?? getAgentDir()),
			...guards,
		});
	}

	/**
	 * Piopio's own tools for a conversation on a coding agent (docs/spec/31 CA8, CA12): the browser, connected apps,
	 * visuals, earlier conversations, recall_memory and, in a chat, About me; in your own conversations (not a helper's or
	 * a subagent's) also your agents (ask_agent), side conversations without side_handoff, and automations behind a card
	 * you confirm. The same extensions a Build session loads, asking through `ask`.
	 */
	private piopioTools(entry: CatalogEntry, ask: ToolAsk): ExtensionFactory[] {
		const decision = async (request: { title: string; tool: string; ask?: ApprovalAsk }, callId: string, signal: AbortSignal | undefined, canAlways = true) => {
			// The whole email or event, not just its line (docs/spec/59 WC1).
			const response = await ask({ title: request.title, tool: request.tool, callId, ...(request.ask?.fields ? { detail: fieldsText(request.ask.fields) } : {}) }, signal);
			return { approved: response?.decision === "allow" || response?.decision === "always", ...(response?.decision === "always" && canAlways ? { always: true } : {}), ...(response?.text ? { reason: response.text } : {}) };
		};
		const { browser, browserPreview } = this.browserFor(entry.ref);
		const { visuals } = this.visualsFor(entry.ref);
		const history = this.historyBridge(entry);
		const off = () => [...(entry.toolsOff ?? []), ...(entry.ref.kind === "thread" ? (this.chat?.mcpOff() ?? []).map((name) => `mcp:${name}`) : [])];
		// A coding agent has no /learn card: it reads About me and proposes nothing (about-me.ts).
		this.aboutMeReadOnly ??= this.chat ? aboutMeSdkExtension(this.chat.aboutMe, this.chat.settings, { proposes: false }) : undefined;
		const own = !entry.parent && !entry.helper;
		const recall = this.recallBridge(entry);
		return [
			...(browser ? [codingBrowserExtension(browser, (callId, signal) => (request) => decision(request, callId, signal), browserPreview)] : []),
			...(this.connectors ? [codingConnectorsExtension(this.connectors, (callId, signal) => (request) => decision(request, callId, signal, request.canAllowAlways), (id) => off().includes(`connector:${id}`))] : []),
			codingVisualsExtension(visuals),
			commentsExtension(this.commentsFor(entry.ref)),
			...(this.appsFor(entry).apps ? [codingAppsExtension(this.apps!, this.appsFor(entry).apps!.where, (callId, signal) => (request) => decision(request, callId, signal, false))] : []),
			...(this.imagesFor(entry).images ? [imagesExtension(this.imagesFor(entry).images!)] : []),
			// The simulator without simulator_build: a coding agent builds with its own commands, in its own sandbox.
			...(this.simulatorFor(entry) && entry.cwd ? [simulatorExtension({ cwd: entry.cwd, owner: entry.ref.id })] : []),
			...(history && !history.off() ? [historySdkExtension(history)] : []),
			...(entry.segments?.length ? [earlierExtension(this.earlierOf(entry).earlier)] : []),
			...(entry.ref.kind === "thread" && this.aboutMeReadOnly && !entry.temporary ? [this.aboutMeReadOnly] : []),
			// A review on a coding agent reports its findings the same way (05-build "Review by an agent").
			...(entry.reviewFor ? [codeReviewExtension(this.reviewBridge(entry))] : []),
			...(recall.aboutMe || recall.notes ? [recallExtension(recall)] : []),
			...(own && entry.about?.length ? [waitingExtension(this.about.bridge(entry))] : []),
			...(own ? [consultExtension(this.agents.consultBridge(), () => entry.title, entry.ref.kind === "build")] : []),
			// Side conversations: Build sessions only (2026-12-12).
			...(own && entry.ref.kind === "build" ? [sideExtension(this.children.sideBridge(entry), { handoff: false })] : []),
			// The other agents (docs/spec/60 HW1): its own model's subagents are its own.
			...(own && entry.ref.kind === "build"
				? [
						otherAgentsSection(this.externalAgents().filter((a) => a !== externalAgentOf(entry.model?.provider))),
						subagentsExtension({
							...this.taskBridge(entry),
							run: (task, signal, onStart, onProgress) => this.children.runTask(entry, task, signal, onStart, onProgress),
							wait: (ids, signal) => this.children.waitTasks(entry.ref, ids, signal, FOREIGN_WAIT_MS),
							agents: this.externalAgents().filter((a) => a !== externalAgentOf(entry.model?.provider)),
							named: () => this.namedAgents(entry),
							foreign: true,
							confirm: async (title, callId, signal) => (await decision({ title, tool: "task" }, callId, signal, false)).approved,
							// Piopio's own agent asks by its policy; a coding agent calls Piopio's tools without asking.
							mergeAsks: () => this.modeAt(entry.projectPath ?? entry.cwd!, entry.approvalMode ?? this.policy.modeFor(entry.projectPath ?? entry.cwd!)) === "ask",
						}),
					]
				: []),
			...(own && this.automations ? [automationsExtension({ ...this.automationsBridge(entry), confirm: (request, callId, signal) => decision(request, callId, signal, false) })] : []),
		];
	}

	/**
	 * What recall_memory reads (docs/spec/31 CA12): About me where it applies (a chat that isn't temporary, when it's
	 * shared with chats), and the NOTES.md of the conversation's project.
	 */
	private recallBridge(entry: CatalogEntry): RecallBridge {
		const chat = this.chat;
		const folder = entry.projectPath ?? (entry.ref.kind === "build" ? entry.cwd : undefined);
		return {
			...(chat && entry.ref.kind === "thread" && !entry.temporary
				? {
						aboutMe: async () => {
							const s = chat.settings.get().aboutMe;
							return s.enabled && s.inThreads ? chat.aboutMe.promptText() : undefined;
						},
					}
				: {}),
			...(folder
				? {
						notes: () => {
							const text = readProjectFile(folder, NOTES_FILE);
							return text === undefined ? undefined : { path: join(folder, NOTES_FILE), text };
						},
					}
				: {}),
		};
	}

	private save(): void {
		// Unindented: written whole on every change, and only the engine and backups (which parse it) read it.
		this.saveTimes.time(() => {
			const text = JSON.stringify([...this.entries.values()]);
			writeFileAtomic(this.paths.catalogIndex, text);
			return Buffer.byteLength(text);
		});
		this.saveBackupExclusions();
	}

	/** A chat's own folder in Piopio's data (its scratch folder), which goes with it; undefined for any other. */
	private chatFolder(entry: CatalogEntry): string | undefined {
		return entry.ref.kind === "thread" && entry.cwd && resolve(entry.cwd).startsWith(`${resolve(this.paths.scratchDir)}/`) ? entry.cwd : undefined;
	}

	/**
	 * What a backup leaves out (apps/mac BackupArchive, docs/backup.md): temporary chats, which are meant to be gone in a
	 * day (docs/spec/14 M4; re-audit 2026-11-25 V6). Their catalog entries, and every file of theirs `delete` removes:
	 * their history files, their folder and their attachments. Written with the catalog, so the list is never older
	 * than it; the backup runs with the engine stopped.
	 */
	private lastExclusions = "";
	private saveBackupExclusions(): void {
		const temporary = [...this.entries.values()].filter((e) => e.temporary);
		const paths = temporary.flatMap((e) => [
			...historyFiles(e).flatMap((f) => [f, `${f}-wal`, `${f}-shm`]),
			...(this.chatFolder(e) ? [this.chatFolder(e)!] : []),
			attachmentsDir(this.paths.home, e.ref.id),
		]);
		const text = `${JSON.stringify({ conversations: temporary.map((e) => e.ref.id), paths }, null, "\t")}\n`;
		if (text === this.lastExclusions) return;
		writeFileAtomic(join(this.paths.home, BACKUP_EXCLUDE), text);
		this.lastExclusions = text;
	}
}

/** Beside the catalog: what a backup leaves out (Sessions.saveBackupExclusions). */
export const BACKUP_EXCLUDE = "backup-exclude.json";

/** Every file a conversation's history reads. */
function historyFiles(e: CatalogEntry): string[] {
	return [e.file, e.sessionFile, e.agentFile, ...(e.segments ?? []).flatMap((s) => [s.sessionFile, s.agentFile])].filter((f): f is string => Boolean(f));
}

/**
 * A branch's own copy of an earlier part. A coding agent's transcript goes without its session id: that session stays
 * the original's (deleting the branch doesn't end it), and the branch only shows what was said.
 */
function copyPart(segment: Segment, name: string, agentsDir: string): Segment {
	const part: Segment = { model: segment.model, at: segment.at };
	if (segment.sessionFile && existsSync(segment.sessionFile)) {
		part.sessionFile = join(dirname(segment.sessionFile), `${name}.jsonl`);
		cpSync(segment.sessionFile, part.sessionFile);
	}
	if (segment.agentFile && existsSync(segment.agentFile)) {
		part.agentFile = join(agentsDir, `${name}.json`);
		const text = readFileSync(segment.agentFile, "utf8");
		let copy = text;
		try {
			const { sessionId: _, ...rest } = JSON.parse(text) as { sessionId?: string };
			copy = JSON.stringify(rest);
		} catch {}
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(part.agentFile, copy);
	}
	return part;
}

function summary({ remote: _remote, file: _f, sessionFile: _s, agentFile: _af, segments: _sg, handoff: _h, reviewFor: _rf, restoredFromSessionFile: _recovered, onDisk: _d, thinking: _t, sideBrief: _b, sideBy: _y, sideWoke: _w, sidePending: _p, sideOffers: _o, sideBriefs: _sb, sideFor: _sf, coordinator: _co, prSeen: _ps, prFailedSha: _pf, prFixes: _px, issue: _is, learnUndo: _lu, setupPending: _sp, factory, interruptedQueue: _iq, picked: _pk, creditsOk: _ck, taskWork: _tw, about: _ab, ...rest }: CatalogEntry): SessionSummary {
	// Proposals go after a week (docs/spec/24 §3).
	if (rest.sideProposals) {
		const live = rest.sideProposals.filter((p) => Date.parse(p.expiresAt) > Date.now());
		if (live.length) rest.sideProposals = live;
		else delete rest.sideProposals;
	}
	// A chat's folder is the engine's: the app knows a chat by having no project.
	if (rest.ref.kind === "thread") delete rest.cwd;
	if (_remote) rest.location = "cloud";
	// A Build session there stays under its project here; its folder (`cwd`) is the server's, where its git calls go.
	if (_remote?.build) rest.projectPath = _remote.build.project;
	// A queued subagent's brief, for its column until it starts (docs/spec/37).
	if (rest.parent?.state === "queued" && _b) rest.parent = { ...rest.parent, brief: _b };
	// A coordinator's thread, the same (docs/spec/61 §5.9), without what Piopio adds for the thread itself.
	if (rest.side?.state === "queued" && _b?.includes(THREAD_NOTE)) rest.side = { ...rest.side, brief: _b.split("\n\n").filter((part) => !part.startsWith(THREAD_NOTE)).join("\n\n") };
	// Which factory job and step it's of (docs/spec/56 §5.1); what the step may do stays here.
	return factory ? { ...rest, factory: { factory: factory.factory, job: factory.job, station: factory.station } } : rest;
}

/** Moves a file into the Trash folder under a free name (same volume: a rename), and says where it went. */
export function moveToTrash(file: string, trash: string): string {
	mkdirSync(trash, { recursive: true });
	const name = basename(file);
	let target = join(trash, name);
	for (let i = 2; existsSync(target); i++) target = join(trash, name.replace(/(\.[^.]*)?$/, ` ${i}$1`));
	renameSync(file, target);
	return target;
}

/** A short plain-text title from a first message: markdown markup removed, first line, ≤ 60 chars. */
export function titleFrom(text: string): string {
	const plain = text
		// "/goal Add tests…": the command's words, not its name.
		.replace(/^\s*\/[\w:-]+\s+(?=\S)/, "")
		.replace(/```[\s\S]*?(```|$)/g, " ")
		.replace(/^\s*\|.*$/gm, " ")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*_`~#>|]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (plain.length <= 60) return plain;
	const cut = plain.slice(0, 60);
	const space = cut.lastIndexOf(" ");
	return `${(space > 30 ? cut.slice(0, space) : cut).trim()}…`;
}

/** A Build session's approval mode, and the profile that goes with it: Read only is the chat profile (18 §4). */
function buildMode(approvalMode: ApprovalMode): { approvalMode: ApprovalMode; profile: "build" | "chat" } {
	return { approvalMode, profile: approvalMode === "read_only" ? "chat" : "build" };
}

/** Tools whose card already asks the user for their answer: suggestions under it would ask a second time. */
const ASKS_ON_A_CARD = new Set(["ask_user", "ask_owner", "side_offer", "side_propose", "propose_plan", "propose_learnings"]);

/**
 * Whether a turn's end may get suggested replies: not when it ended on a card that waits for the user (it asks
 * already, with its own buttons), and not after a note the user didn't write (a side conversation's report, the
 * board, a routine), whose answer reports rather than asks.
 */
export function followUpsFit(items: readonly TimelineItem[]): boolean {
	const last = items.findLastIndex((i) => i.kind === "user");
	if (last < 0) return false;
	const asked = items[last]!;
	if (asked.kind === "user" && /^\[(Side|Task|Board|Routine|Automation)\] /.test(asked.text)) return false;
	return !items.slice(last + 1).some((i) => (i.kind === "tool" && ASKS_ON_A_CARD.has(i.tool)) || (i.kind === "steps" && i.tools.some((t) => ASKS_ON_A_CARD.has(t.tool))));
}

/** What the utility model is asked after an answer (suggestFollowUps). Empty when nothing calls for a reply. */
export const FOLLOW_UPS_PROMPT =
	"Decide whether the assistant's last answer calls for a quick reply from the user: it asks the user something, offers options, or proposes a next step the user would confirm. If it does, give up to three short replies the user might send, in the user's language, each under 7 words, concrete to this exchange. If the answer is complete and expects nothing (a finished task, a plain fact, a confirmation, a report), give none. Answer with a JSON array of strings only, [] for none.";

/**
 * What the utility model reads for suggestFollowUps: the question's end and the answer's start and end. What invites a
 * reply ("Want me to…?", the options) is at the end of a long answer: reading only its first 4,000 characters missed it.
 */
export function followUpsInput(asked: string, answer: string): string {
	const ends = (text: string, head: number, tail: number) => (text.length <= head + tail ? text : `${text.slice(0, head)}\n…\n${text.slice(-tail)}`);
	return `User: ${ends(asked, 0, 1500)}\n\nAssistant: ${ends(answer, 1000, 2000)}`;
}

/** The replies in the utility model's answer (at most three), [] when it gave none, undefined when it isn't a list. */
export function parseFollowUps(list: string): string[] | undefined {
	try {
		const parsed = JSON.parse(list) as unknown;
		if (!Array.isArray(parsed)) return undefined;
		return parsed.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean).slice(0, 3);
	} catch {
		return undefined;
	}
}

/** "2026-11-20 08:00" in this Mac's time zone. */
function localMinute(iso: string): string {
	const d = new Date(iso);
	const two = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * The turn's last answer failed on the network or at the provider (a 5xx, overloaded, a passing rate limit), after
 * pi's own retries: the kinds a wait can fix (docs/spec/58 PU10). Not a sign-in, credits or a plan's limit (those are
 * "credits"), nor a context that's too long.
 */
function networkFailure(items: readonly TimelineItem[]): boolean {
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]!;
		if (item.kind === "user") return false;
		if (item.kind === "assistant") return item.status === "error" && (item.errorKind === "network" || item.errorKind === "provider" || item.errorKind === "rate_limit");
	}
	return false;
}

/** A conversation in the engine's log: its title, short and quoted. */
function named(entry: CatalogEntry | undefined): string {
	const title = entry?.title ?? "A conversation";
	return `“${title.length > 60 ? `${title.slice(0, 59)}…` : title}”`;
}
