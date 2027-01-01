/** Local Engine: Engine Protocol over a Unix domain socket. */
import { FactoryResults } from "./factories/results.js";
import { LookBack } from "./factories/lookback.js";
import { lookBackHost } from "./factories/lookback-host.js";
import { ScenarioWriter } from "./factories/scenario-writer.js";
import type { WorkshopProjects } from "./workshop/projects.js";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { join, resolve } from "node:path";
import { existsSync, unlinkSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { CALL_TIMEOUT_MS, methods, PROTOCOL_VERSION, reverseMethods, phoneRefusal, SLOW_METHODS, type MethodName, type Params, type Result } from "@piopio/protocol";
import { Value } from "typebox/value";
import { EngineError, ModelHub } from "./models.js";
import { activity } from "./activity.js";
import type { PiopioRead } from "./app-manifest.js";
import { ensureDirs, loadOrCreateToken, type EnginePaths } from "./paths.js";
import { socketAnswers } from "./lock.js";
import { MethodNotFound, RpcConnection } from "./rpc/connection.js";
import { handlersFor } from "./handlers/index.js";
import type { AllHandlers, Handler } from "./handlers/types.js";
import { SecretBroker } from "./secrets.js";
import { LoginFlows } from "./providers.js";
import { ConnectorHub, NeedsSignIn } from "./connectors/hub.js";
import { choices } from "./connectors/permissions.js";
import { connectorTools, offeredNow } from "./connectors/tools.js";
import type { ConnectorEndpoints } from "./connectors/types.js";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { McpConfig, type RawServer } from "./mcp.js";
import { McpStatus } from "./mcp-probe.js";
import { Projects } from "./projects.js";
import { agentBrowserProfile, Sessions } from "./sessions.js";
import { checkUrl } from "./tools/browser-tools.js";
import { AboutMe } from "./about-me.js";
import { Settings } from "./settings.js";
import { notInChat } from "./tools/mcp-chat.js";
import { ChatResources } from "./tools/chat-resources.js";
import { Packages } from "./packages.js";
import { MemoryProviders } from "./memory.js";
import { AgentFiles } from "./agent-files.js";
import { DEFAULT_HOOKS_PORT, Hooks } from "./hooks.js";
import { Outside } from "./outside/index.js";
import { CLAUDE_CODE, isCodingAgent } from "./coding-agents.js";
import { CodexAgent } from "./codex.js";
import type { ContainerRef, SpendRange } from "@piopio/protocol";

import { AppServices } from "./app-services.js";
import { BrowserSites } from "./tools/browser-tools.js";
import { UndoableTrash } from "./trash.js";
import { ComputerUse } from "./tools/computer-tools.js";
import { Channels } from "./channels/manager.js";
import { ChannelsService } from "./channels/service.js";
import { SlackTool } from "./channels/slack-tool.js";
import { AgentWatchers } from "./watchers.js";
import { Automations } from "./automations/service.js";
import { FINISHED } from "./factories/model.js";
import { Factories } from "./factories/service.js";
import { FactoryRunner } from "./factories/runner.js";
import { factoryGuard, factoryReservations, factoryRunnerHost, modelOf } from "./factories/engine-host.js";
import { AgentProjects, CHANGE_DECISIONS, changeDecisions } from "./agent-projects.js";
import { ModelsOut } from "./factories/models-out.js";
import { FactoryEvents } from "./factories/events.js";
import { FactoryIntake } from "./factories/intake.js";
import { JiraIssues } from "./factories/jira.js";
import { LinearIssues } from "./factories/linear.js";
import { TRACKER_NAME, type TrackerAccount, type Trackers } from "./factories/trackers.js";
import { FactoryWriteBack } from "./factories/write-back.js";
import { FactoryArrivals } from "./factories/arrivals.js";
import { FactoryMoves } from "./factories/moves.js";
import { arrivalsHost, movesHost } from "./factories/move-host.js";
import type { Reservations } from "./factories/reservations.js";
import { AWAY, Decisions } from "./decisions.js";
import { factoryDecisions } from "./factories/decisions.js";
import { trialHost, type TrialHost } from "./factories/trial.js";
import { conversationDecisions } from "./conversation-decisions.js";
import { agentDecisions, decideAgentApproval } from "./agent-decisions.js";
import { applyRevision } from "./connectors/revised.js";
import { sideDecisions } from "./side-decisions.js";
import { interruptedDecisions } from "./interrupted-decisions.js";
import { Library } from "./library.js";
import { Apps } from "./apps.js";
import { REPORT_FILE as AUTOMATIONS_REPORT, reportOf as automationsReport } from "./automations/migrate.js";
import { Watchdog, type WatchdogOptions } from "./watchdog.js";
import { WakeWatch } from "./wake.js";
import { NetworkSense } from "./network-sense.js";
import { cutModelRequests } from "./stall.js";
import { gitThrough } from "./git.js";
import { GitHub, type GitHubOptions } from "./github.js";

/** Set by the release bundle (scripts/bundle.mjs); "dev" when running from tsc output. */
import { ENGINE_VERSION } from "./version.js";
export { ENGINE_VERSION };

export type EngineOptions = {
	/** Production process shutdown for offline backup/restore. */
	onShutdown?: () => void;
	paths: EnginePaths;
	faux?: boolean;
	piSessionDir?: string;
	piAgentDir?: string;
	/** Follow pi's model catalog on pi.dev (models newer than this pi). The app's engine turns it on; tests don't. */
	remoteCatalog?: boolean;
	/** Where deleted build session files go (tests); default ~/.Trash. */
	trashDir?: string;
	/** Where agent folders go (tests); default ~/Piopio/Agents or PIOPIO_AGENTS_DIR. */
	agentsDir?: string;
	/** How long ask_agent waits for another agent (tests); default 10 minutes. */
	agentAskTimeoutMs?: number;
	/** Tests: learned facts with a scripted utility model (docs/spec/14-memory M2). */
	agentLearn?: Sessions["agentLearn"];
	/** The webhook triggers' port (0: any free one, tests); default PIOPIO_HOOKS_PORT or 47615. */
	hooksPort?: number;
	/** Outside agents' MCP port (0: any free one, tests); default PIOPIO_OUTSIDE_PORT or 47321 (docs/spec/41 PM9). */
	outsidePort?: number;
	/** Tests: how client ID metadata documents are fetched. */
	outsideFetch?: typeof fetch;
	/** Tests: whether an outside connection comes from a process the engine started (default: its process tree). */
	outsideIsChild?: (req: import("node:http").IncomingMessage) => Promise<boolean>;
	/** Let web_fetch read localhost (tests). */
	allowPrivateFetch?: boolean;
	/** Where connected apps sign in and call their APIs (tests point them at a fake server). */
	connectorEndpoints?: ConnectorEndpoints;
	/** The Watchdog's thresholds (tests: seconds, not minutes). */
	watchdog?: WatchdogOptions;
	/** GitHub (tests: a fake API and token, and how often PRs are polled; default every 2 minutes). */
	github?: GitHubOptions & { pollMs?: number };
	/** Event routines (tests: check mail and settle folders sooner). */
	watchers?: { mailEveryMs?: number; settleMs?: number };
	/** Telegram's API (tests: a fake one) and how long a poll waits. */
	telegram?: { fetch?: typeof fetch; pollSeconds?: number; retryMs?: number };
	/** Slack (tests: a fake one, and a tool of theirs instead of Slack's). */
	slack?: { fetch?: typeof fetch; socket?: (url: string) => WebSocket; command?: readonly string[]; retryMs?: number };
	/** Tests: how the engine reaches your cloud (a fake fetch, a WebSocket to Miniflare). */
	cloud?: Omit<ConstructorParameters<typeof CloudLink>[0], "file" | "secrets" | "log">;
	/**
	 * This engine is a Piopio Server (docs/spec/33): it hosts agents for a Mac, behind the front door (host/), with its
	 * secrets in its own store instead of a Mac's Keychain.
	 */
	host?: {
		secrets: { get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void>; delete(name: string): Promise<void>; names(): string[] };
		/** The owner's token as it is now: a front-door connection signs in with it. */
		ownerToken(): string | undefined;
		/** Private only (33 §5): join the tailnet, then close the public door, or open it again (host/main.ts). */
		private?: (step: "join" | "close" | "open", authKey?: string) => Promise<{ address?: string }>;
	};
	log?: (line: string) => void;
};

import { InputReceipts } from "./requests.js";
import { MacBridge, ServerBridge, type BridgeSocket } from "./bridge.js";
import { computerName } from "./computer-name.js";
import { Phones } from "./phones.js";
import { LiveViews, type LiveBrowser } from "./live-view.js";
import { type AppToolResult, reachedOn } from "@piopio/runtime";
import { CloudLink } from "./cloud.js";
import { HostedAgents } from "./sessions/hosted.js";
import type { MoveApps } from "./sessions/agents.js";

export class Engine {
	private readonly inputReceipts: InputReceipts;
	readonly id = randomUUID();
	readonly secrets = new SecretBroker();
	/** The agents this engine hosts for a Mac, when it's a Piopio Server (docs/spec/33); unused on a Mac. */
	readonly hosted: HostedAgents;
	cloud!: CloudLink;
	private cloudTick?: NodeJS.Timeout;
	readonly logins: LoginFlows;
	readonly hub: ModelHub;
	readonly connectors: ConnectorHub;
	readonly sessions: Sessions;
	readonly projects: Projects;
	readonly mcp: McpConfig;
	readonly browserSites: BrowserSites;
	/** Settings › Computer use and each conversation's grants (docs/spec/23). */
	readonly computerUse: ComputerUse;
	/** Undo for hooks, skills and subagents moved to the Trash. */
	readonly trash = new UndoableTrash();
	readonly settings: Settings;
	readonly aboutMe: AboutMe;
	readonly mcpStatus = new McpStatus();
	readonly packages: Packages;
	readonly chatResources: ChatResources;
	readonly memory: MemoryProviders;
	readonly hooks: Hooks;
	/** Outside agents (docs/spec/41): Piopio as an MCP server, off until you turn it on. */
	readonly outside: Outside;
	readonly channels: Channels;
	/** Connecting an agent's channels, and Slack's own tool, which makes their apps (docs/spec/63 §5.1). */
	readonly channelsService: ChannelsService;
	readonly slackTool: SlackTool;
	readonly watchers: AgentWatchers;
	readonly automations: Automations;
	/** Factories (docs/spec/56): lines a project keeps running, from a queue to a draft pull request. */
	readonly factories: Factories;
	/** What takes a factory's jobs through their stations (factories/runner.ts). */
	readonly factoryRunner: FactoryRunner;
	/** How a trial's commands run (docs/spec/56 SF21): signed out, with a filtered network. */
	readonly factoryTrials: TrialHost;
	/** A factory's GitHub issues, read with the line's tick (docs/spec/56 SF4 a). */
	readonly factoryIntake: FactoryIntake;
	/** Linear's and Jira's events, on a server (56 FA-5b). */
	readonly factoryEvents: FactoryEvents;
	readonly factoryResults: FactoryResults;
	readonly scenarioWriter: ScenarioWriter;
	readonly lookBack: LookBack;
	/** Linear and Jira, for factories (docs/spec/56 SF31). */
	readonly trackers: Trackers;
	readonly factoryWriteBack: FactoryWriteBack;
	/** Factories between this Mac and your server (docs/spec/56 SF42): this Mac's half, and a server's. */
	readonly factoryMoves: FactoryMoves;
	readonly factoryArrivals: FactoryArrivals;
	private factoryTimer?: ReturnType<typeof setInterval>;
	/** What a factory's model requests have reserved (docs/spec/56 SF17). */
	readonly factoryReservations: Reservations;
	/** Your agents asking Piopio for work in their projects (docs/spec/65). */
	readonly agentProjects?: AgentProjects;
	/** Which stations' models are used up now (56 SF16). */
	readonly factoryModels: ModelsOut;
	/** Everything that waits for you, in one shape (docs/spec/57 PP6). */
	readonly decisions: Decisions;
	/** Apps (docs/spec/35 §14): pages that read their data from files. */
	readonly apps: Apps;
	/** The apps each client has open, closed with it. */
	appOpens = new Map<RpcConnection, string[]>();
	readonly watchdog: Watchdog;
	/** Notices the Mac waking from sleep (wake.ts): what runs on timers or open connections catches up. */
	readonly wake = new WakeWatch();
	/**
	 * The network going away (docs/spec/58 §18): open model requests are cut, so pi's retries and the wait for the model
	 * start in seconds, not when macOS gives up on the socket; back, Offline conversations check at once.
	 */
	readonly network = new NetworkSense({
		down: () => {
			const cut = cutModelRequests();
			this.log(`The network went away${cut ? `: cut ${cut === 1 ? "1 model request" : `${cut} model requests`} so ${cut === 1 ? "its" : "their"} retries start now` : ""}.`);
		},
		up: () => {
			this.log("The network is back.");
			this.sessions.networkWait.woke();
		},
	});
	readonly github: GitHub;
	private prTimer?: NodeJS.Timeout;
	readonly app = new AppServices();
	usageCache?: { at: number; value: Result<"usage.summary"> };
	private server?: Server;
	private token = "";
	subscriptions = new Map<string, () => void>();
	/** Subscriptions by conversation, so they follow it when its runtime is replaced (a switch to or from a coding agent, docs/spec/31). */
	rebinders = new Map<string, { refId: string; rebind: () => Promise<void> }>();
	authed = new Set<RpcConnection>();
	/** Resolves when older threads are indexed for search (tests wait on it). */
	backfill: Promise<number> = Promise.resolve(0);
	readonly startedAt = Date.now();
	private readonly log: (line: string) => void;

	constructor(readonly options: EngineOptions) {
		this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
		ensureDirs(options.paths);
		// A server keeps its secrets itself (docs/spec/33 §6.1): its store answers as a Mac's Keychain does, and is the
		// only one that does (front-door connections never register as secret sources).
		if (options.host) {
			const store = options.host.secrets;
			this.secrets.addRequester((name) => store.get(name), { set: (name, value) => store.set(name, value), delete: (name) => store.delete(name) });
		}
		this.inputReceipts = new InputReceipts(join(options.paths.home, "requests.db"));
		this.hub = new ModelHub(this.secrets, { faux: options.faux ?? false, home: options.paths.home, piAgentDir: options.piAgentDir ?? getAgentDir(), ...(options.remoteCatalog ? { remoteCatalog: true } : {}) });
		this.connectors = new ConnectorHub(this.secrets, {
			home: options.paths.home,
			...(options.connectorEndpoints ? { endpoints: options.connectorEndpoints } : {}),
			emit: (loginId, connector, event) => {
				for (const conn of this.authed) conn.notify("connectors.auth", { loginId, connector, event });
			},
		});
		this.connectors.onChange = () => {
			for (const conn of this.authed) conn.notify("connectors.changed", {});
			// An account gone or a permission changed: open apps show only what they may show now (docs/spec/35 §16).
			this.apps?.connectionsChanged();
		};
		this.hub.onProvidersChanged = () => {
			for (const conn of this.authed) conn.notify("providers.changed", {});
		};
		// Codex's too (docs/spec/70 CX8): the same notification, under its provider.
		for (const agent of this.hub.acpAgents) {
			if (!(agent instanceof CodexAgent)) continue;
			agent.onPlan = (reading) => {
				const plan = { windows: reading.windows, checkedAt: new Date(reading.at).toISOString() };
				for (const conn of this.authed) conn.notify("providers.plan", { provider: agent.spec.id, plan });
			};
		}
		this.hub.claudeCode.onPlan = (reading) => {
			const plan = { windows: reading.windows, checkedAt: new Date(reading.at).toISOString() };
			for (const conn of this.authed) conn.notify("providers.plan", { provider: CLAUDE_CODE, plan });
		};
		this.logins = new LoginFlows(() => this.hub.models, (loginId, provider, event) => {
			for (const conn of this.authed) conn.notify("providers.auth", { loginId, provider, event });
		}, {
			agentName: "Piopio",
			deviceId: () => this.hub.deviceId(),
			finished: (provider, ok) => {
				void (async () => {
					if (ok) await this.hub.signedIn(provider);
					for (const conn of this.authed) conn.notify("providers.changed", {});
				})();
			},
		});
		this.sessions = new Sessions(options.paths, this.hub, {
			...(options.piSessionDir ? { piSessionDir: options.piSessionDir } : {}),
			...(options.piAgentDir ? { piAgentDir: options.piAgentDir } : {}),
			...(options.trashDir ? { trashDir: options.trashDir } : {}),
		}, { allowPrivate: options.allowPrivateFetch ?? false });
		this.sessions.connectors = this.connectors;
		this.hosted = new HostedAgents({
			agents: this.sessions.agents,
			remove: (ref) => this.sessions.delete(ref),
			// Its browser profile's sign-ins don't stay behind (33 §20).
			retired: (id) => this.liveBrowser?.forgetProfile?.(`agent:${id}`),
		});
		this.sessions.onChange((change) => {
			for (const conn of this.authed) conn.notify("catalog.changed", change);
			// A side offer or proposal may have come or gone (docs/spec/57 PP6), or a conversation's interruption (58 §16).
			void this.decisions?.refresh("side");
			void this.decisions?.refresh("interrupted");
		});
		this.sessions.onInbox = (change) => {
			for (const conn of this.authed) conn.notify("inbox.changed", change);
			void this.decisions?.refresh("agent");
		};
		this.sessions.onLive = (ref, status) => {
			for (const conn of this.authed) conn.notify("session.live", { ref, status });
		};
		this.sessions.onWaitingChanged = () => void this.decisions?.refresh("conversation");
		this.sessions.onAttention = (change) => {
			// A Piopio run set to skip what needs your OK (docs/spec/27 AU8) stops there and ends as skipped.
			if (change.kind === "waiting" && this.automations?.runOf({ conversation: change.ref.id })?.automation?.approval === "skip") {
				void this.sessions.stopSession(change.ref.id).catch(() => undefined);
				this.automations.skipped({ conversation: change.ref.id }, `Skipped: it needed your OK (${change.message})`);
				return;
			}
			// One an outside agent started names it (docs/spec/41 §7), in the notification too.
			const client = this.sessions.startedByOf(change.ref.id)?.client;
			const named = client ? { ...change, title: `${client}'s task · ${change.title}` } : change;
			for (const conn of this.authed) conn.notify("session.attention", named);
		};
		// A test agent folder: pi's own lookups (MCP config, codemode) read it from the environment.
		if (options.piAgentDir) process.env.PI_CODING_AGENT_DIR = options.piAgentDir;
		const agentDir = options.piAgentDir ?? getAgentDir();
		this.projects = new Projects(options.paths.projectsIndex, agentDir, options.paths.projectsRoot);
		// Decisions (docs/spec/57 PP6): everything that waits for you, in one shape; a factory's gates first (56 SF29).
		this.decisions = new Decisions((event) => {
			for (const conn of this.authed) conn.notify("decisions.changed", event);
		}, {
			revisionsFile: join(options.paths.home, "decision-revisions.json"),
			finished: (event) => {
				for (const conn of this.authed) conn.notify("decisions.finished", event);
			},
		});
		this.sessions.decisions = this.decisions;
		// Conversations on your server ask there: what they wait for shows here too, and is answered from here.
		this.decisions.relay = this.sessions.away;
		this.sessions.onAwayDecisions = () => void this.decisions?.refresh(AWAY);
		this.sessions.onAwayFinished = (event) => {
			for (const conn of this.authed) conn.notify("decisions.finished", event);
		};
		this.sessions.onCallEnded = (id, outcome, reason) => this.decisions.ended(id, outcome, reason);
		this.factoryModels = new ModelsOut(this.sessions.whenOut.usedUp, () => this.hub.listModels(), () => this.hub.defaultModel);
		this.factories = new Factories({
			home: options.paths.home,
			skillsRoot: join(agentDir, "skills"),
			place: options.host ? "server" : "mac",
			project: (id) => {
				try {
					const p = this.projects.get(id);
					// Trusted means you said so (47 G3): a factory runs the project's scripts and checks with nobody asked.
					return { id: p.id, name: p.name, path: p.path, git: Boolean(p.branch) || existsSync(join(p.path, ".git")), trusted: p.trust === "trusted" };
				} catch {
					return undefined;
				}
			},
			changed: (factory) => {
				for (const conn of this.authed) conn.notify("factory.changed", { factory });
				this.factoryWriteBack?.look(factory);
				void this.decisions?.refresh("factory");
			},
			outOf: (runtime) => this.factoryModels.of(runtime ? modelOf(runtime) : undefined),
			// Stop reaches the jobs in flight at once; a job that ends gives up its worktree (SF16, SF22).
			stopped: (factory) => void this.factoryRunner.stopFactory(factory),
			ended: (job) => void factoryHost.endWorktree(job).catch((error: unknown) => this.log(`Factory job ${job.id}: ${(error as Error).message}`)),
			// What its conversations reported goes with it. A failed job's stays: it may say why.
			finished: (job) => {
				this.factoryMoves.jobEnded(job.factory);
				if (job.status !== "failed") this.watchdog?.settled(this.sessions.list().filter((s) => s.factory?.job === job.id).map((s) => s.ref.id));
			},
		});
		this.factoryTrials = trialHost(this);
		this.sessions.trialHost = (repo) => this.factoryTrials.host(repo);
		const factoryHost = factoryRunnerHost(this, (line) => this.log(line));
		this.factoryRunner = new FactoryRunner(this.factories, factoryHost);
		const signedIn = (tracker: keyof Trackers, connector: string, what: string) => (id?: string): TrackerAccount => {
			const name = TRACKER_NAME[tracker];
			const uses = this.connectors.mcpUses("agent").filter((u) => u.def.id === connector);
			const use = id ? uses.find((u) => u.account.id === id) : uses[0];
			if (!use) throw new NeedsSignIn(uses.length ? `The ${what} it read isn't connected any more. Pick another in Setup, or connect it in Settings › Connectors.` : `${name} isn't connected. Sign in to it in Settings › Connectors.`);
			if (this.connectors.permission(connector, `${connector}.read`) === "off") throw new EngineError("INVALID", `Reading ${name} is off in Settings › Connectors.`);
			const trouble = this.connectors.problem(use.account.id);
			return { id: use.account.id, label: use.account.label, call: use.call, tools: use.tools, canWrite: this.connectors.permission(connector, `${connector}.write`) !== "off", ...(trouble ? { trouble } : {}) };
		};
		this.trackers = { linear: new LinearIssues(signedIn("linear", "linear", "Linear workspace")), jira: new JiraIssues(signedIn("jira", "atlassian", "Atlassian account")) };
		this.factoryWriteBack = new FactoryWriteBack(this.factories, this.trackers, { on: () => this.factoriesOn(), log: (line) => this.log(line) }, {
			item: (repo, number, project, field) => this.github.projectItem(repo, number, project, field),
			set: (project, item, field, option) => this.github.setProjectOption(project, item, field, option),
		});
		this.factoryIntake = new FactoryIntake(this.factories, {
			trackers: this.trackers,
			repoOf: async (path) => {
				const r = await this.github.repoOf(path);
				return `${r.owner}/${r.name}`;
			},
			issuesLabeled: (repo, label) => this.github.issuesLabeled(repo, label),
			issue: (repo, number) => this.github.issue(repo, number),
			openPullRequests: (repo) => this.github.openPullRequests(repo),
			project: (id) => {
				try {
					const p = this.projects.get(id);
					return { name: p.name, path: p.path, trusted: p.trust === "trusted" };
				} catch {
					return undefined;
				}
			},
			signedIn: async () => Boolean(await this.github.token()),
			kick: (factory) => void this.factoryRunner.kick(factory),
			cancel: (job, why) => this.factoryRunner.cancel(job, why),
			closeLeftPr: (job) => this.factoryRunner.closeLeftPr(job),
			finishedTrial: (factory) => this.factoryRunner.finishedTrial(factory),
			changedSinceTrial: (job, item) => this.factoryRunner.changedSinceTrial(job, item),
			carry: (job, item) => this.factoryRunner.carry(job, item),
			log: (line) => this.log(line),
		});
		this.factoryEvents = new FactoryEvents(this.factories, {
			secrets: { get: (name) => this.secrets.get(name, "Linear's and Jira's events for a factory"), set: (name, value) => this.secrets.set(name, value) },
			look: (id) => void this.factoryIntake.scan(id).catch((error: unknown) => this.log(`Factory ${id}: looking after an event: ${(error as Error).message}`)),
			log: (line) => this.log(line),
		});
		// Writing your scenarios and trying them (56 SF11).
		this.scenarioWriter = new ScenarioWriter(this, (line) => this.log(line));
		this.lookBack = new LookBack(this.factories, lookBackHost(this, (line) => this.log(line)));
		// What your automations find, as work for a factory (56 SF48).
		this.factoryResults = new FactoryResults(this.factories, this.factoryIntake, {
			automation: (id) => this.automations.find(id),
			nameOf: (id) => this.automations.nameOf(id),
			runs: (id) => this.automations.runsOf(id, Number.MAX_SAFE_INTEGER),
			answer: async (run) => (run.agent ? await (await this.sessions.agent({ kind: "agent", id: run.agent })).runAnswer(run.agentRun!) : run.conversation ? await this.sessions.runAnswer(run.conversation) : ""),
			kick: (factory) => void this.factoryRunner.kick(factory),
			log: (line) => this.log(line),
		});
		this.factoryArrivals = new FactoryArrivals(this.factories, this.factoryRunner, this.factoryIntake, arrivalsHost(this, (line) => this.log(line)));
		this.factoryMoves = new FactoryMoves(this.factories, this.factoryRunner, this.factoryIntake, movesHost(this, (line) => this.log(line)));
		this.sessions.factoriesThere = this.factoryMoves;
		this.sessions.onAwayReminded = (decisions, days) => this.decisions.remind(decisions, days);
		// Each model request of a factory's station is capped and reserved before it's sent (docs/spec/56 SF17).
		this.factoryReservations = factoryReservations(this);
		this.sessions.factoryGuard = factoryGuard(this, this.factoryReservations);
		// Your agents ask Piopio for work in the projects you gave them (docs/spec/65).
		const asked = this.sessions.askedThroughHost();
		const agentProjects = ((this as { agentProjects?: AgentProjects }).agentProjects = new AgentProjects({
			...asked,
			projects: () => this.projects.list().filter((p) => p.missing !== true).map((p) => ({ id: p.id, name: p.name, path: p.path })),
			definition: (agentId) => {
				try {
					return this.sessions.agents.agentDefinition(agentId).definition;
				} catch {
					return undefined;
				}
			},
			spentUsd: (ids, from) => this.hub.ledger.spentUsd(ids, from),
			// Piopio's own model, never a coding agent (PA17): the default, or the first of Piopio's own.
			confinedModel: async () => {
				const chosen = this.hub.defaultModel;
				if (!isCodingAgent(chosen.provider)) return chosen;
				const own = (await this.hub.listModels().catch(() => [])).find((m) => !isCodingAgent(m.provider));
				return own ? { provider: own.provider, id: own.id } : undefined;
			},
			report: async (agentId, input) => (await this.sessions.agent({ kind: "agent", id: agentId })).core.projectReport(input),
			decisionsChanged: () => void this.decisions.refresh(CHANGE_DECISIONS),
			log: (line) => this.log(line),
		}));
		this.sessions.askedThroughTaken = (entry) => void agentProjects.takenOver(entry).catch((error: unknown) => this.log(`Asked through ${entry.askedThrough?.agent.name}: ${(error as Error).message}`));
		// A finished change waits for your yes to open its draft pull request (PA18), with the rest of what waits for you.
		this.decisions.add(changeDecisions(agentProjects));
		this.sessions.agentProjects = (agentId) => agentProjects.bridge(agentId);
		this.sessions.askedThroughEvents = (entry, events, snapshot) => agentProjects.observe(entry, events, snapshot);
		const gates = factoryDecisions(this.factories, this.factoryRunner);
		this.decisions.add({ ...gates, list: () => (this.factoriesOn() ? gates.list() : []) });
		// What conversations, agents and side offers wait on you for, in the same list (docs/spec/57 PP6).
		this.decisions.add(conversationDecisions({ waiting: () => this.sessions.waiting.list(), respond: (ref, id, response) => this.sessions.respond(ref, id, response), decide: (ref, id, decision) => this.sessions.decide(ref, id, decision), apply: applyRevision(() => connectorTools(this.connectors, "chat")) }));
		this.decisions.add(
			agentDecisions({
				approvals: async () => (await this.sessions.agents.inbox()).items.flatMap((i) => (i.approval ? [{ agent: i.agent, agentName: i.agentName, approval: i.approval }] : [])),
				reread: async (ref, approval) => {
					const args = (approval.editedArgs ?? approval.args ?? {}) as Record<string, unknown>;
					const tool = this.sessions.agents.isCloud(ref.id) ? undefined : connectorTools(this.connectors, "agent").find((t) => t.name === approval.tool);
					return tool?.rereads?.(args) ? (await tool.words!(args)).ask : undefined;
				},
				apply: applyRevision(() => connectorTools(this.connectors, "agent")),
				reports: (ref) => !this.sessions.agents.isCloud(ref.id),
				decide: (ref, id, decision) => decideAgentApproval(this, ref, id, decision),
			}),
		);
		this.decisions.add(sideDecisions({ pending: () => this.sessions.sidePending(), answer: (ref, id, choice) => this.sessions.children.answerSide(ref, id, choice) }));
		// "Continue where it left off?" (docs/spec/58 §16).
		this.decisions.add(
			interruptedDecisions({
				pending: () => this.sessions.interruptedPending(),
				continue: (ref) => this.sessions.continueAfterStop(ref),
				always: (ref) => this.sessions.alwaysContinue(ref),
				wait: (ref) => this.sessions.waitForPlan(ref),
				notNow: (ref) => void this.sessions.dismissInterruption(ref),
			}),
		);
		// An automation's run set to skip what needs your OK (docs/spec/27 AU8): credits are one of those (62 UO8).
		this.sessions.onCreditsAsked = (ref, next) => {
			if (this.automations?.runOf({ conversation: ref.id })?.automation?.approval !== "skip") return false;
			this.automations.skipped({ conversation: ref.id }, `Skipped: your plans are used up, and ${next} needed your OK`);
			return true;
		};
		this.sessions.onAsking = () => void this.decisions?.refresh("interrupted");
		void this.decisions.prime();
		this.mcp = new McpConfig(agentDir);
		this.browserSites = new BrowserSites(join(options.paths.home, "browser-sites.json"));
		this.computerUse = new ComputerUse(join(options.paths.home, "computer-use.json"));
		this.settings = new Settings(join(options.paths.home, "settings.json"));
		this.hub.utilityChoice = () => this.settings.get().models?.utility;
		this.memory = new MemoryProviders(
			join(options.paths.home, "memory.db"),
			this.mcp,
			this.settings,
			async (provider) => {
				const credential = await this.hub.credentials.read(provider).catch(() => undefined);
				return credential?.type === "api_key" ? credential.key : undefined;
			},
			// Search by meaning's embeddings, with the other spending outside conversations (Settings › Models › Costs).
			(model, usd) => this.hub.ledger.recordCost("embeddings", model, usd),
		);
		// Records written before semantic search (or while offline) get their vectors in the background.
		setTimeout(() => this.memory.fill(), 15_000).unref();
		this.aboutMe = new AboutMe(this.memory, this.settings);
		this.packages = new Packages(agentDir);
		this.chatResources = new ChatResources(agentDir);
		this.packages.onChange(() => {
			void this.chatResources.reload();
			void this.sessions.reloadResources();
		});
		this.sessions.chat = { settings: this.settings, aboutMe: this.aboutMe, mcpOff: () => notInChat(this.mcp, (name, server) => this.inChat(name, server)), resources: this.chatResources };
		this.sessions.agentHost = { files: new AgentFiles(options.agentsDir), memory: this.memory, app: this.app, place: options.host ? "server" : "mac" };
		this.sessions.browserSites = this.browserSites;
		this.sessions.computerUse = this.computerUse;
		// What the Mac app serves decides some agents' tools (computer use): refresh them when it connects or leaves.
		this.app.onChange(() => void this.sessions.reconfigureAgents());
		if (options.agentAskTimeoutMs) this.sessions.agentAskTimeoutMs = options.agentAskTimeoutMs;
		if (options.agentLearn) this.sessions.agentLearn = options.agentLearn;
		// Agents on Telegram and Slack from this Mac (docs/spec/63, 19 S4): by polling and by a socket, so no webhook or cloud.
		const channelsChanged = (agent: string) => {
			for (const conn of this.authed) conn.notify("channels.changed", { agent });
		};
		this.channels = new Channels({
			// A cloud agent's bot is read by the cloud, by webhook (docs/spec/30 K1).
			agents: () => this.sessions.agents.agentList().filter((a) => !this.sessions.agents.isCloud(a.id)),
			channels: async (id) => (await this.sessions.agent({ kind: "agent", id })).core.channels,
			save: (id, change, message) => this.sessions.agents.changeAgent(id, change, message),
			// A visual for Telegram: the Mac app draws it and answers with a picture (docs/spec/25 §8).
			picture: async (visual) => {
				const r = await this.app.tool({ name: "show_visual", args: { ...visual, look: true }, groups: ["visuals"], shortcuts: [] });
				const image = r.images?.[0];
				return image ? Buffer.from(image.data, "base64") : undefined;
			},
			// The decision Home shows: with the whole of it, or not at all (63 CN10).
			decision: async (id, approval) => {
				const d = await this.decisions.get(`agent:${id}:${approval.id}`);
				const allow = d?.answers.find((a) => a.id === "allow");
				if (!d || !allow || (approval.ask && !d.content.fields)) return undefined;
				return { text: [d.title, d.content.body, d.content.where].filter(Boolean).join("\n\n"), verb: allow.label, hash: d.hash };
			},
			decide: async (id, approval, allow, hash) => (await this.decisions.answer({ decision: `agent:${id}:${approval.id}`, answer: allow ? "allow" : "deny", hash })).result,
			secrets: this.secrets,
			stateDir: join(options.paths.home, "channels"),
			log: this.log,
			changed: channelsChanged,
			...(options.slack ? { slack: { ...(options.slack.fetch ? { fetch: options.slack.fetch } : {}), ...(options.slack.socket ? { socket: options.slack.socket } : {}) } } : {}),
			...(options.telegram?.fetch ? { fetch: options.telegram.fetch } : {}),
			...(options.telegram?.pollSeconds !== undefined ? { pollSeconds: options.telegram.pollSeconds } : {}),
			...(options.telegram?.retryMs !== undefined ? { retryMs: options.telegram.retryMs } : {}),
		});
		this.sessions.channels = this.channels;
		this.slackTool = new SlackTool({ dir: join(options.paths.home, "slack-tool"), log: this.log, ...(options.slack?.fetch ? { fetch: options.slack.fetch } : {}), ...(options.slack?.command ? { command: options.slack.command } : {}) });
		this.channelsService = new ChannelsService({
			definition: (id) => this.sessions.agents.agentDefinition(id).definition,
			channels: async (id) => (await this.sessions.agent({ kind: "agent", id })).core.channels,
			save: (id, change, message) => this.sessions.agents.changeAgent(id, change, message),
			place: async (id) => (this.sessions.agents.isCloud(id) ? ((await this.sessions.agents.cloudTakesSlack(id)) ? "there" : "without") : "here"),
			call: (id, method, params) => this.cloud.call(id, method, params),
			slack: this.slackTool,
			stateDir: join(options.paths.home, "channels"),
			changed: channelsChanged,
			log: this.log,
			...(options.slack?.retryMs !== undefined ? { retryMs: options.slack.retryMs } : {}),
		});
		// Your cloud (docs/spec/30 K1): agents that keep going with the Mac off.
		this.cloud = new CloudLink({
			file: join(options.paths.home, "cloud.json"),
			secrets: this.secrets,
			log: this.log,
			// Setting up your cloud as it goes, to every app: Settings shows it, closed or not when it started.
			onOperation: (operation) => {
				for (const conn of this.authed) conn.notify("cloud.operation", { operation });
			},
			onSignIn: (event) => {
				for (const conn of this.authed) conn.notify("cloud.auth", { event });
			},
			...(options.cloud ?? {}),
		});
		this.sessions.cloud = this.cloud;
		// Your phones (57): they reach this Mac through the bridge below, and each request is checked here.
		if (!options.host) {
			this.phones = new Phones({
				home: options.paths.home,
				version: ENGINE_VERSION,
				macName: computerName,
				accept: (stream) => this.accept(new RpcConnectionFor(stream), { phone: true }),
				address: () => this.cloud.phoneAddress(),
				cloud: (method, path, body) => this.cloud.phones(method, path, body),
				send: (text) => this.bridge.send(text),
				changed: (phones, added) => {
					for (const conn of this.authed) conn.notify("phones.changed", { phones, ...(added ? { added } : {}) });
				},
				log: this.log,
			});
		}
		// The Mac Bridge (30 §5, K5): cloud agents reach this Mac's Apple apps while it's on; it follows the cloud.
		this.bridge = new MacBridge({
			target: () => this.cloud.bridgeTarget(),
			open: (url, token) => this.cloud.openSocket(url, token),
			answer: (call) => this.answerBridge(call),
			// A sign-in to your cloud's MCP server (41 MS3): the app's sheet, as for this Mac's own.
			consent: (request) => {
				const ask = this.outside.consenter();
				if (!ask) throw new Error("Open Piopio on your Mac to approve.");
				return ask(request);
			},
			...(this.phones ? { phones: { request: (method: string, params: unknown) => this.phones!.onBridge(method, params), closed: (conn: string) => this.phones!.hangUp(conn) } } : {}),
			onChange: (state) => {
				if (state !== "connected") return this.phones?.hangUpAll();
				// A phone removed while your cloud was out of reach goes from there now.
				void this.phones?.reconcile().catch((error: unknown) => this.log(`Phones: couldn't compare with your cloud (${(error as Error).message})`));
			},
			log: this.log,
		});
		this.cloud.bridgeState = () => this.bridge.status;
		// Live View (33 §19): a server streams its own browser; a Mac relays to where the conversation is.
		this.liveViews = new LiveViews({
			browser: () => this.liveBrowser,
			profileOf: (ref) => (ref.kind === "agent" ? agentBrowserProfile(ref.id, this.sessions.agents.agentDefinition(ref.id).definition.tools.browser) : undefined),
			checkUrl: (url) => checkUrl(url, options.allowPrivateFetch ?? false),
			...(options.host ? {} : { remote: (ref: ContainerRef) => ((ref.kind === "agent" ? this.sessions.agents.isCloud(ref.id) : this.sessions.isRemote(ref)) && this.cloud.connected ? this.cloud.socketFor(ref) : undefined) }),
		});
		// A server's end (33 §3): its agents' Apple-app calls go to the owner's Mac through the socket the Mac keeps here.
		if (options.host) {
			this.serverBridge = new ServerBridge();
			this.app.addToolServer((p) => this.serverBridge!.tool(p));
		}
		this.cloud.onReset(() => this.bridge.start());
		this.cloud.onDisconnect(() => this.bridge.start());
		// Chats on your server (33 PS3): kept current here from the start.
		queueMicrotask(() => this.sessions.watchServer());
		// The Library (docs/spec/35 §4): it fills from what search reads, so it's set before the backfill below.
		let libraryNote: NodeJS.Timeout | undefined;
		// Comments on what you see (docs/spec/71): every client lists a conversation's again when they change.
		this.sessions.comments.changed = (ref) => {
			for (const conn of this.authed) conn.notify("comments.changed", { ref });
		};
		this.sessions.library = new Library(join(options.paths.home, "library.json"), () => {
			clearTimeout(libraryNote);
			libraryNote = setTimeout(() => {
				for (const conn of this.authed) conn.notify("library.changed", {});
			}, 300);
			libraryNote.unref?.();
		});
		this.apps = new Apps({
			home: options.paths.home,
			appsDir: join(options.paths.projectsRoot, "Apps"),
			changed: (app) => {
				for (const conn of this.authed) conn.notify("apps.data", { app });
			},
			// Calendar sources (docs/spec/35 §16): every connected account, apart from what chats may use, and the
			// permission Settings › Connectors gives reading it.
			calendar: {
				accounts: () => this.connectors.calendars("agent").map((c) => ({ id: c.account.id, label: c.account.label, app: c.name })),
				permission: (id) => {
					const c = this.connectors.calendars("agent").find((x) => x.account.id === id);
					return c ? this.connectors.permission(c.account.connector, "calendar_events") : "off";
				},
				events: async (id, range) => {
					const c = this.connectors.calendars("agent").find((x) => x.account.id === id);
					if (!c) throw new Error("It isn't connected any more.");
					return c.calendar.events(range);
				},
			},
			// Piopio's own numbers (docs/spec/35 L4, 34's stats.*): the same reads Overview makes, no model.
			piopio: { read: (what, args) => this.piopioRead(what, args) },
			every: (path) => this.automations?.appEvery(path),
			// Connected apps' read tools (docs/spec/35 L4), as agents get them: an app reads only what runs on its own, so a
			// tool set to ask first fails the source instead of asking (nobody is there to answer).
			tools: {
				find: (name) => {
					const tool = connectorTools(this.connectors, "agent").find((t) => t.name === name && offeredNow(t.name, this.connectors, "agent"));
					if (!tool) return undefined;
					return {
						label: tool.label,
						access: (args) => tool.access(args),
						run: (args) =>
							tool.run(args, async (request) => {
								throw new Error(`${request.title}: it asks first in Settings › Connectors, so apps don't read it.`);
							}),
					};
				},
			},
		});
		this.sessions.apps = this.apps;
		this.sessions.secrets = this.secrets;
		// Automations (docs/spec/27): one list of what starts on its own, run as Piopio or as one of your agents.
		this.automations = new Automations({
			file: join(options.paths.home, "automations.json"),
			runsFile: join(options.paths.home, "automation-runs.json"),
			clockFile: join(options.paths.home, "automations-clock.sqlite"),
			log: this.log,
			agent: (id) => {
				const a = this.sessions.agents.agentList().find((x) => x.id === id);
				return a ? { id: a.id, name: a.name, channels: reachedOn(a.definition), contacts: a.definition.contacts.filter((c) => c.role !== "owner").map((c) => c.id), ...(this.sessions.agents.isCloud(a.id) ? { cloud: true } : {}) } : undefined;
			},
			project: (id) => {
				try {
					const p = this.projects.get(id);
					return { id: p.id, name: p.name, path: p.path };
				} catch {
					return undefined;
				}
			},
			runAgent: async (agentId, a, prompt, key) => {
				const run = await (await this.sessions.agent({ kind: "agent", id: agentId })).runAutomation(a, prompt, key);
				return { runId: run.id, conversationId: run.conversationId, status: run.status, ...(run.summary ? { summary: run.summary } : {}) };
			},
			runPiopio: (a, text, budgetUsd) => this.sessions.automationConversation(a, text, a.project ? this.projects.get(a.project).path : undefined, budgetUsd),
			// An app's timed refresh (docs/spec/35 §3.3): its sources read now with no model; an open app redraws.
			refreshApp: async (path) => {
				const view = await this.apps.refresh(path);
				if (!view.allowed) throw new Error("Its sources wait for your Allow: open the app.");
				for (const conn of this.authed) conn.notify("apps.data", { app: view });
				return { title: view.title, failed: view.sources.filter((s) => s.state === "failed").map((s) => s.name) };
			},
			session: (id) => this.sessions.sessionState(id),
			stopSession: (id) => this.sessions.stopSession(id),
			runCostUsd: (runId) => this.hub.ledger.runCostUsd(runId),
			onCostWritten: (listener) => this.hub.ledger.onWrite(listener),
			hookUrl: (id) => (this.hooks?.port ? this.hooks.url("a", id) : undefined),
			mailboxes: () => this.connectors.mailboxes("agent").length,
			ready: () => (this.options.faux ? Promise.resolve() : this.secrets.whenReadable(60_000)),
			changed: () => {
				for (const conn of this.authed) conn.notify("automations.changed", {});
			},
			watchesChanged: () => void this.watchers?.sync().catch(() => undefined),
			hold: () => this.hub.budget.holdReason(),
			heldChanged: () => this.hub.budget.heldChanged(),
			factoriesFor: (id) => (this.factoriesOn() ? this.factoryResults.takers(id) : []),
		});
		this.sessions.automations = this.automations;
		const factoryMaker = { factories: this.factories, intake: this.factoryIntake, projects: () => this.projects.list().filter((p) => !p.missing).map((p) => ({ id: p.id, name: p.name })) };
		// Who had a factory before factories were a choice keeps them on (docs/spec/56 SF43).
		if (!this.hosting && this.settings.get().experimental?.factories === undefined && this.factories.list().length) this.settings.set({ experimental: { factories: true } });
		const offerFactories = () => {
			if (!this.hosting && this.factoriesOn()) this.sessions.factoryMaker = factoryMaker;
			else delete this.sessions.factoryMaker;
		};
		offerFactories();
		this.settings.onChange((value, previous) => {
			const on = value.experimental?.factories === true;
			if (this.hosting || on === (previous.experimental?.factories === true)) return;
			offerFactories();
			if (on) {
				this.factoryRunner.turnedOn();
				void this.factoryIntake.scanAll().then(() => this.factoryRunner.kickAll());
			} else void this.factoryRunner.turnedOff();
			// The app reads the list again: with factories off it's empty.
			for (const conn of this.authed) conn.notify("factory.changed", { factory: "" });
			void this.decisions.refresh("factory");
		});
		// Piopio this month (docs/spec/34 OV3): it holds automations past 100%, and says each level once.
		this.hub.budget.heldRuns = () => this.automations.heldRuns();
		this.hub.budget.releaseAll = () => void this.automations.release().catch((error) => this.log(`Held runs: ${(error as Error).message}`));
		this.hub.budget.onChange = (event) => {
			for (const conn of this.authed) conn.notify("budget.changed", event);
		};
		this.sessions.log = this.log;
		this.sessions.onAutomationsMigrated = (lines) => this.appendAutomationReport(lines);
		this.sessions.onRuntimeReplaced = (ref) => {
			for (const r of this.rebinders.values()) if (r.refId === ref.id) void r.rebind().catch(() => undefined);
		};
		// Folders and connected mail for automations that wait for them (docs/spec/27 §5); webhooks go through hooks.
		this.watchers = new AgentWatchers({
			watches: async () => this.automations.watches(),
			fire: async (_owner, id, happened, key) => void (await this.automations.fire(id, "event", happened, key)),
			mail: () => this.connectors.mailboxes("agent").map((b) => ({ name: b.name, search: (q: string, n: number) => b.mailbox.search(q, n) })),
			stateFile: join(options.paths.home, "watchers.json"),
			log: this.log,
			...(options.watchers?.mailEveryMs !== undefined ? { mailEveryMs: options.watchers.mailEveryMs } : {}),
			...(options.watchers?.settleMs !== undefined ? { settleMs: options.watchers.settleMs } : {}),
		});
		this.sessions.watchers = this.watchers;
		// The Watchdog (docs/spec/17 §4): notes on conversations that look stuck or repeat themselves.
		this.watchdog = new Watchdog(
			{
				deliver: (ref, rule, text) => this.sessions.children.watchdogNote(ref, rule, text),
				title: (ref) => this.sessions.titleOf(ref),
				notify: (ref, title, message) => {
					for (const conn of this.authed) conn.notify("session.attention", { ref, title, kind: "notify", message });
				},
				changed: () => {
					for (const conn of this.authed) conn.notify("watchdog.changed", {});
				},
			},
			join(options.paths.home, "watchdog.json"),
			options.watchdog ?? {},
		);
		this.sessions.watchdog = this.watchdog;
		// A deleted conversation's notes go with it; the ones it left behind before this go on start.
		const known = new Set(this.sessions.list().map((s) => s.ref.id));
		this.watchdog.prune((id) => known.has(id));
		// And a finished job's, from before they went with it.
		const over = new Set(this.factories.list().flatMap((f) => [...this.factories.jobs(f.id), ...this.factories.trials(f.id)]).filter((j) => FINISHED.has(j.status) && j.status !== "failed").map((j) => j.id));
		this.watchdog.settled(this.sessions.list().filter((s) => s.factory && over.has(s.factory.job)).map((s) => s.ref.id));
		this.sessions.onChange((change) => {
			if (change.removed.length) this.watchdog.forget(change.removed.map((r) => r.id));
			// A deleted agent's automations, its Telegram bot, state and token go with it: they ran, or polled, for nobody.
			for (const ref of change.removed) {
				if (ref.kind !== "agent") continue;
				for (const a of this.automations?.list().filter((x) => x.runsAs === ref.id) ?? []) this.automations!.remove(a.id);
				void this.channels?.forget(ref.id).catch(() => undefined);
				this.channelsService?.forget(ref.id);
			}
		});
		// GitHub (docs/spec/05-build G4–G8): pull requests linked to conversations, polled for what happens on them.
		// Its short-lived git sign-in file goes in this engine's data folder, not the default one.
		this.github = new GitHub(this.secrets, {
			home: options.paths.home,
			emit: (loginId, event) => {
				for (const conn of this.authed) conn.notify("github.auth", { loginId, event });
			},
			...options.github,
		});
		this.sessions.github = this.github;
		// The GitHub connector (docs/spec/12 C3) signs in with the same GitHub sign-in.
		this.connectors.tokens.github = { get: async () => (await this.github.token())?.token, help: "Sign in to GitHub in Settings › Connectors › GitHub (or with `gh auth login`), then connect GitHub again." };
		// Side conversations in another project (docs/spec/24 SCQ5, 26 CL11): by its name or id.
		this.projects.coordinatorOf = (id) => this.sessions.coordinators.info(id);
		this.sessions.onCoordinatorsChanged = () => this.projects.touch();
		this.sessions.projectNamed = (name) => {
			const p = this.projects.list().find((x) => x.missing !== true && (x.id === name || x.name.toLowerCase() === name.toLowerCase()));
			return p ? { id: p.id, path: p.path } : undefined;
		};
		// Webhook automations: `/hooks/a/<id>/…`, or an address one had before (an agent's trigger, a project's routine).
		this.hooks = new Hooks(join(options.paths.home, "hooks.key"), (first, second, body, delivery) => this.automations.fireHook(first, second, body, delivery), this.log);
		this.sessions.hookUrl = (agent, trigger) => this.hooks.url(agent, trigger);
		this.outside = new Outside(
			options.paths.home,
			{
				version: ENGINE_VERSION,
				projects: () => this.projects.list().filter((p) => p.missing !== true).map((p) => ({ id: p.id, name: p.name, path: p.path, approvalMode: p.approvalMode })),
				view: (allows) => this.sessions.outsideView(allows),
				models: async () => (await this.hub.listModels().catch(() => [])).map((m) => ({ provider: m.provider, id: m.id, name: m.name, agent: isCodingAgent(m.provider) })),
				appOpen: () => this.outside.appOpen,
				// Your agents and memory (MS2): asked as @Name is from a conversation; About me when it's on.
				agents: () => this.sessions.agents.consultBridge().agents(),
				ask: (agentId, message, from) => this.sessions.agents.consultBridge().ask(agentId, message, from),
				aboutMe: async () => (this.settings.get().aboutMe.enabled ? this.aboutMe.promptText() : undefined),
			},
			{
				...(options.outsidePort !== undefined ? { port: options.outsidePort } : {}),
				...(options.outsideFetch ? { fetch: options.outsideFetch } : {}),
				...(options.outsideIsChild ? { isChild: options.outsideIsChild } : {}),
				// On a server (41 MS3): its front door serves it, and you approve on your Mac through the Mac Bridge.
				...(options.host ? { hosted: { consent: () => (this.serverBridge?.connected ? (request) => this.serverBridge!.consent(request) : undefined) } } : {}),
				log: this.log,
				// start, send, wait and stop (MS1): the same calls the app makes.
				work: {
					start: async (input) => (await this.sessions.startForOutside(input)).id,
					submit: async (id, text, whenBusy) => {
						const runtime = await this.sessions.runtime(this.sessions.refFor(id));
						const first = runtime.snapshot().items.length === 0;
						await runtime.submit(text, { whenBusy });
						this.sessions.touch(runtime.ref, first ? text : undefined);
					},
					abort: async (id) => (await this.sessions.runtime(this.sessions.refFor(id))).abort(),
					snapshot: async (id) => (await this.sessions.runtime(this.sessions.refFor(id))).snapshot(),
					modeFor: (folder) => this.projects.modeFor(folder),
					startedBy: (grantId) => this.sessions.startedByGrant(grantId),
					spentUsd: (ids, from) => this.hub.ledger.spentUsd(ids, from),
					model: async (text) => {
						const at = text.indexOf("/");
						const m = (await this.hub.listModels().catch(() => [])).find((x) => x.provider === text.slice(0, at) && x.id === text.slice(at + 1));
						return m ? { provider: m.provider, id: m.id } : undefined;
					},
				},
			},
		);
		this.sessions.policy = {
			networkFor: (cwd) => this.projects.networkFor(cwd),
			projectFor: (cwd) => this.projects.projectFor(cwd),
			modeFor: (cwd) => this.projects.modeFor(cwd),
			rulesFor: (cwd) => this.projects.rulesFor(cwd),
			foldersFor: (cwd) => this.projects.foldersFor(cwd),
			addRule: (cwd, rule) => this.projects.addRule(cwd, rule),
			prEventsFor: (cwd) => this.projects.prEventsFor(cwd),
			checkFor: (cwd) => this.projects.checkFor(cwd),
			scriptsFor: (cwd) => this.projects.scriptsFor(cwd),
		};
		this.projects.onChange((projects) => {
			for (const conn of this.authed) conn.notify("projects.changed", { projects });
		});
	}

	async listen(): Promise<void> {
		const { socket } = this.options.paths;
		if (Buffer.byteLength(socket) > 103) {
			throw new Error(`Socket path is ${Buffer.byteLength(socket)} bytes; macOS allows 103. Use a shorter PIOPIO_HOME.`);
		}
		if (existsSync(socket)) {
			if (await socketAnswers(socket)) throw new Error(`Another engine is already listening on ${socket}`);
			unlinkSync(socket);
		}
		this.token = loadOrCreateToken(this.options.paths);
		const modelsFrom = performance.now();
		await this.hub.ready();
		const modelsMs = performance.now() - modelsFrom;
		this.server = createServer((stream) => this.accept(new RpcConnectionFor(stream)));
		await new Promise<void>((resolve, reject) => {
			this.server!.once("error", reject);
			this.server!.listen(socket, () => resolve());
		});
		chmodSync(socket, 0o600);
		this.log(`piopio-engine ${ENGINE_VERSION} listening on ${socket}${this.options.faux ? " (faux models)" : ""}`);
		// From the process's start; the app logs its side (category "startup").
		this.log(`Startup: listening at ${Math.round(performance.now())} ms (models ${Math.round(modelsMs)} ms)`);
		void this.scenarioWriter.clean();
		// Factories (docs/spec/56): a job that was working when Piopio quit starts again at its station; the line goes on,
		// and pull requests at Ship are read for their merge every two minutes.
		if (!this.factoriesNotHere()) {
			this.factoryRunner.recover();
			this.factoryRunner.kickAll();
			if (this.factoriesOn()) void this.factoryIntake.scanAll();
			const look = () => {
				if (!this.factoriesOn()) return;
				this.factories.due();
				const failed = (error: unknown) => this.log(`Factories: ${(error as Error).message}`);
				if (!this.hosting) void this.factoryResults.look().catch(failed);
				void this.factoryModels.refresh().catch(failed);
				void this.factoryRunner.watchMain().catch(failed);
				void this.factoryRunner.watchFiles().catch(failed);
				// What was undone first, so tonight's look has it.
				void this.factoryRunner.watchReverts().then(() => this.lookBack.lookAll()).catch(failed);
				this.factoryWriteBack.lookAll();
			};
			look();
			this.factoryTimer = setInterval(() => {
				if (!this.factoriesOn()) return;
				look();
				void this.factoryIntake.scanAll().then(() => this.factoryRunner.kickAll());
				this.factoryRunner.kickAll();
				void this.factoryRunner.watchPullRequests().catch((error: unknown) => this.log(`Factories: ${(error as Error).message}`));
			}, 120_000);
			this.factoryTimer.unref?.();
		}
		// Index older threads for search in the background.
		this.backfill = this.sessions.backfillSearch().catch(() => 0);
		void this.sessions.children.countUncounted().catch((error: unknown) => this.log(`Counting threads' changes: ${(error as Error).message}`));
		// The Mac Bridge, when a Cloudflare cloud is connected (a server has no use for it).
		if (!this.hosting) this.bridge.start();
		// Pick up pi CLI sessions in project folders: what changed while the engine was off, then live.
		const folders = () => this.projects.list().filter((p) => !p.missing).map((p) => p.path);
		for (const cwd of folders()) void this.sessions.syncFolder(cwd);
		this.sessions.watchPiSessions(folders);
		// Agents: webhook triggers, then every agent's schedules (they run with the app closed).
		await this.hooks.listen(this.options.hooksPort ?? (Number(process.env.PIOPIO_HOOKS_PORT) || DEFAULT_HOOKS_PORT)).catch((error) => this.log(`Webhook triggers are off: ${(error as Error).message}`));
		// Outside agents, when they were on (docs/spec/41 PM1).
		await this.outside.start();
		// Automations' clock: what was due while the engine was off runs once (docs/spec/27 AU9).
		this.automations.start();
		// After a sleep: automations and agents' own sleeps due meanwhile run now (not as late as it slept), the time asleep doesn't count as
		// a conversation being stuck, and Telegram's polls and the cloud's sockets start again (they may be half-dead).
		this.wake.onWake((sleptMs) => {
			this.log(`Woke after about ${Math.round(sleptMs / 60_000)} min asleep: catching up.`);
			this.automations?.woke();
			void this.sessions.agents.woke();
			void this.connectors.checkSignIns(true);
			this.watchdog.slept(sleptMs);
			// Offline conversations check the network now (docs/spec/58 PU10).
			this.sessions.networkWait.woke();
			void this.channels?.woke().catch(() => undefined);
			void this.channelsService.check().catch(() => undefined);
			this.cloud?.woke();
		});
		this.wake.start();
		this.network.start();
		void this.sessions.agents.startAgents(this.log);
		// Slack apps an administrator hadn't approved yet.
		this.channelsService.start();
		// MCP apps (Linear): their servers' current tools, for conversations started from now on.
		void this.connectors.refreshMcpTools().catch(() => undefined);
		// Cloud agents' status (paused, spend, Inbox) and their approvals' notifications, every minute (docs/spec/30 K1).
		this.cloudTick = setInterval(() => void this.sessions.agents.refreshCloudAgents(), 60_000);
		this.cloudTick.unref?.();
		void this.sessions.agents.refreshCloudAgents();
		// What the last stop cut goes on by itself, or waits for you (docs/spec/58 PU4, PU5).
		void this.sessions.continueCut().catch((error: unknown) => this.log(`Picking up after the stop: ${(error as Error).message}`));
		// Open pull requests: what happens on them goes to the conversation that owns them (docs/spec/17 §5).
		this.prTimer = setInterval(
			() =>
				void this.sessions.prs
					.poll()
					.catch((error: unknown) => this.log(`Pull requests: ${(error as Error).message}`))
					// What your agents asked for (docs/spec/65 PA20, PA21): a merged change's worktree goes; a pull request you opened is told.
					.then(() => this.agentProjects?.tidy())
					.catch((error: unknown) => this.log(`Asked through your agents: ${(error as Error).message}`)),
			this.options.github?.pollMs ?? 120_000,
		);
		this.prTimer.unref?.();
	}

	/** Whether conversations use a global MCP server: chosen per server, else (before that) all that are on. */
	/** Projects without a folder became folders (CF4): what they remembered goes into their NOTES.md. */
	/** What an app's piopio source reads (docs/spec/35 §3.2): Overview's numbers, automation runs, agents. */
	private async piopioRead(what: PiopioRead, args: Record<string, unknown>): Promise<unknown> {
		const names = this.sessions.usage.names();
		switch (what) {
			case "stats.spend":
				await this.sessions.usage.backfill();
				return this.hub.ledger.spend(args as Params<"stats.spend">, names);
			case "stats.activity":
				await this.sessions.usage.backfill();
				return activity(args.range as SpendRange, { ledger: this.hub.ledger, sessions: this.sessions.list(), runs: this.automations.allRuns(), automationName: (id) => this.automations.find(id)?.name, agentName: (id) => this.sessions.titleOf({ kind: "agent", id }) });
			case "stats.budgets":
				return { budgets: this.sessions.usage.budgets(), piopio: this.hub.budget.state() };
			case "automations.runs": {
				const runs = await this.automations.runsOf(args.automation as string | undefined, (args.limit as number | undefined) ?? 30);
				return runs.map((r) => ({ id: r.id, automation: r.automation, name: this.automations.find(r.automation)?.name ?? "Automation", firedAt: r.firedAt, status: r.status, ...(r.summary ? { summary: r.summary } : {}), ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}) }));
			}
			case "agents": {
				const summaries = new Map(this.sessions.list("agent").map((s) => [s.ref.id, s]));
				return this.sessions.agents.agentList().map((a) => {
					const status = summaries.get(a.id)?.agent?.status;
					return {
						id: a.id,
						name: a.name,
						runsOn: this.sessions.agents.isCloud(a.id) ? "cloud" : "mac",
						model: a.definition.models.default,
						paused: status?.paused ?? false,
						spendUsd: status?.spendUsd ?? 0,
						...(status?.budgetUsd !== undefined ? { budgetUsd: status.budgetUsd } : {}),
						...(status?.nextRun ? { nextRun: status.nextRun } : {}),
						inbox: status?.inbox ?? 0,
					};
				});
			}
		}
	}

	/** The known project a skill's file is in, if any. */
	projectOf(path: string): string | undefined {
		return this.projects.list().map((p) => p.path).find((root) => resolve(path).startsWith(`${resolve(root)}/`));
	}

	/** Chats read skills again now; Build sessions at their next message. */
	async skillsChanged(): Promise<void> {
		await this.chatResources.reload();
		await this.sessions.reloadResources();
	}

	/** On a server: its projects are in the workshop from now on (docs/spec/56 SF38). */
	workshop?: WorkshopProjects;
	private workshopProblems: readonly string[] = [];
	/** `problems`: what the check of its walls found (host/workshop.ts). Sessions still run there; factories don't. Before `listen()`. */
	useWorkshop(projects: WorkshopProjects, problems: readonly string[] = []): void {
		this.workshop = projects;
		this.workshopProblems = problems;
		this.sessions.workshop = projects;
		gitThrough(projects);
	}

	/** On a server, why no factory runs on it (docs/spec/56 SF41); nothing when it can, or on a Mac. */
	factoriesNotHere(): string | undefined {
		if (!this.hosting) return undefined;
		if (!this.workshop) return "This server has nowhere apart to run commands, so factories can't run on it.";
		return this.workshopProblems.length ? this.workshopProblems.join(" ") : undefined;
	}

	/** On a Mac, an experiment you turn on in Settings › General (docs/spec/56 SF43). On a server, those you moved there, where they can run. */
	factoriesOn(): boolean {
		if (this.hosting) return !this.factoriesNotHere();
		return this.settings.get().experimental?.factories === true;
	}

	inChat(name: string, server: RawServer): boolean {
		const chat = this.settings.get().chat;
		return chat.mcpServers ? chat.mcpServers.includes(name) : chat.mcp && server.enabled !== false;
	}

	setChat(name: string, on: boolean): void {
		const current = this.mcp.globalServers().filter((g) => this.inChat(g.name, g.server)).map((g) => g.name);
		const next = on ? [...new Set([...current, name])] : current.filter((n) => n !== name);
		this.settings.set({ chat: { mcpServers: next } });
	}

	/**
	 * The apps an agent's move to your cloud looks at (docs/spec/30 §3.2): those connected on this Mac (every agent has
	 * them here) and those connected for the cloud. Your server connects its own, so those aren't known from here.
	 */
	async moveApps(): Promise<MoveApps> {
		const mac = new Map<string, MoveApps["mac"][number]>();
		for (const a of this.connectors.accounts()) {
			if (!mac.has(a.connector)) mac.set(a.connector, { connector: a.connector, name: this.connectors.definition(a.connector)?.name ?? a.connector, forCloud: this.connectors.connectsForCloud(a.connector) });
		}
		if (!mac.size) return { mac: [], cloud: [] };
		if (this.cloud.config()?.kind === "server") return { mac: [...mac.values()], cloud: "elsewhere" };
		const cloud = await this.cloud.cloudApps().then((r) => r.apps.map((a) => a.connector), () => []);
		return { mac: [...mac.values()], cloud };
	}

	/** Settings › Connectors: each app, its accounts, its settings and what its tools may do. */
	async connectorInfos(): Promise<Result<"connectors.list">["connectors"]> {
		return Promise.all(
			this.connectors.definitions.map(async (d) => {
				const settings = this.connectors.settings(d.id);
				const clientId = this.connectors.clientId(d.id);
				// MCP apps sign in through their own server, nothing to set up, unless they use Piopio's own client (Google's).
				const mcp = d.kind === "mcp";
				const needsSecret = mcp ? Boolean(d.mcp.client?.needsSecret) : d.oauth.needsSecret;
				const ready = (mcp && !d.mcp.client) || (Boolean(clientId) && (!needsSecret || (await this.connectors.hasClientSecret(d.id))));
				return {
					id: d.id,
					name: d.name,
					category: d.category,
					description: d.description,
					ready,
					ownClient: Boolean(settings.clientId),
					needsSecret,
					setupHelp: d.setupHelp,
					connecting: this.connectors.connecting(d.id),
					chats: settings.chats,
					accounts: this.connectors.accounts(d.id).map((a) => ({ id: a.id, label: a.label, addedAt: a.addedAt, ...(this.connectors.problem(a.id) ? { problem: this.connectors.problem(a.id)! } : {}) })),
					capabilities: this.connectors.capabilities(d.id).map((g) => ({ id: g.id, label: g.label, tools: g.tools, access: g.access, permission: g.permission, choices: choices(g.access), ...(g.note ? { note: g.note } : {}) })),
				};
			}),
		);
	}

	/** Lines for "What changed in your routines" (27 §6), shown in the app until you dismiss it. */
	private appendAutomationReport(lines: string[]): void {
		if (!lines.length) return;
		const file = join(this.options.paths.home, AUTOMATIONS_REPORT);
		const before = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("- ")) : [];
		writeFileSync(file, automationsReport([...before, ...lines]));
	}

	async stop(): Promise<void> {
		this.trash.close();
		// First: what's running now stays marked as cut (closing conversations below stops their turns), and the stop was clean (docs/spec/58 PU1).
		this.sessions.marks.stopping();
		this.wake.stop();
		this.network.stop();
		this.bridge.stop();
		this.serverBridge?.close();
		clearInterval(this.cloudTick);
		this.cloud?.close();
		this.channels?.stop();
		this.channelsService?.stop();
		this.watchers?.stop();
		await this.automations?.stop().catch(() => undefined);
		this.apps?.stop();
		this.watchdog?.stop();
		clearInterval(this.prTimer);
		clearInterval(this.factoryTimer);
		this.factoryMoves.close();
		await this.factoryRunner.close();
		this.factoryTrials.close();
		for (const conn of this.authed) conn.close();
		await this.backfill;
		for (const off of this.subscriptions.values()) off();
		this.subscriptions.clear();
		await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
		await this.hooks.close();
		await this.outside.close();
		await this.sessions.closeAll();
		// Codex's one app-server (docs/spec/70 CX2) ends with the engine.
		for (const agent of this.hub.acpAgents) if ("close" in agent) agent.close();
		await this.connectors.close();
		this.inputReceipts.close();
		this.hub.budget.close();
		this.hub.ledger.close();
		await this.memory.reset();
		if (existsSync(this.options.paths.socket)) unlinkSync(this.options.paths.socket);
	}

	/** A call that took more than half the app's wait, and isn't one that's slow by nature: worth knowing (protocol SLOW_METHODS). */
	private async timed<T>(method: MethodName, run: () => Promise<T>): Promise<T> {
		const started = Date.now();
		try {
			return await run();
		} finally {
			const ms = Date.now() - started;
			if (ms > CALL_TIMEOUT_MS / 2 && !(SLOW_METHODS as readonly string[]).includes(method)) {
				this.log(`${method} took ${Math.round(ms / 1000)} s; the app stops waiting at ${CALL_TIMEOUT_MS / 1000} s. If it's slow by nature, add it to SLOW_METHODS (packages/protocol).`);
			}
		}
	}

	/** `remote`: from a server's front door. `phone`: a paired phone's (phones.ts checked who), signed in for what a phone may do. */
	private accept(holder: RpcConnectionFor, how: { remote?: boolean; phone?: boolean } = {}): void {
		let authed = Boolean(how.phone);
		const owned = new Set<string>();
		let unregisterSecrets: (() => void) | undefined;
		let unregisterTools: (() => void) | undefined;
		let unregisterConsent: (() => void) | undefined;

		const conn: RpcConnection = new RpcConnection(holder.stream, async (method, params): Promise<unknown> => {
			if (!(method in methods)) throw new MethodNotFound(`Unknown method ${method}`);
			const schema = methods[method as MethodName].params;
			if (!Value.Check(schema, params)) {
				const first = [...Value.Errors(schema, params)][0];
				throw new EngineError("INVALID", `Invalid params for ${method}${first ? `: ${first.instancePath || "/"} ${first.message}` : ""}`);
			}
			if (method === "engine.hello" && !how.phone) {
				const p = params as Params<"engine.hello">;
				// From a server's front door, the owner's token (checked there too); from this machine, the engine's.
				const expected = how.remote ? this.options.host?.ownerToken() : this.token;
				if (!expected || !sameToken(p.token, expected)) throw new EngineError("AUTH", how.remote ? "Bad owner token." : "Bad engine token.");
				authed = true;
				this.authed.add(conn);
				// From a server's front door: signed in, and nothing else (no secrets, tools or consent from it).
				if (how.remote) return this.hello();
				// Clients offering `secrets.set` also store sign-ins and refreshed tokens (docs/spec/10 §10).
				const writer = p.services?.includes("secrets.set")
					? {
							set: async (name: string, value: string) => void (await conn.request("secrets.set", { name, value })),
							delete: async (name: string) => void (await conn.request("secrets.delete", { name })),
						}
					: undefined;
				unregisterSecrets = this.secrets.addRequester(async (name, purpose) => {
					const res = (await conn.request("secrets.get", { name, purpose } satisfies Params<never> | object)) as { value: string | null };
					return Value.Check(reverseMethods["secrets.get"].result, res) ? res.value : null;
				}, writer);
				void this.channels?.keysReadable().catch(() => undefined);
				// The Mac app serves Apple app tools (§3.12); only a client that says so is asked.
				if (p.services?.includes("app.tool")) {
					unregisterTools = this.app.addToolServer(
						async (call) => {
							const res = await conn.request("app.tool", call);
							if (!Value.Check(reverseMethods["app.tool"].result, res)) throw new Error("The app's answer wasn't understood.");
							return res;
						},
						{ browser: p.services.includes("browser"), visuals: p.services.includes("visuals"), computer: p.services.includes("computer"), computerActs: p.services.includes("computer.act") },
					);
				}
				// The Mac app asks you when a client wants to use Piopio from outside (docs/spec/41 §6.1).
				if (p.services?.includes("app.consent")) {
					unregisterConsent = this.outside.addConsenter(async (request) => {
						const res = await conn.request("app.consent", request, 5 * 60_000);
						if (!Value.Check(reverseMethods["app.consent"].result, res)) throw new Error("The app's answer wasn't understood.");
						return res;
					});
				}
				return this.hello();
			}
			if (!authed) throw new EngineError("AUTH", "Call engine.hello first.");
			if (how.phone) await this.phoneMay(method, params);
			const execute = () => this.timed(method as MethodName, () => this.handle(method as MethodName, params, conn, owned));
			if (method === "sessions.submit" || method === "sessions.edit") {
				const request = params as { clientRequestId?: string };
				if (request.clientRequestId) return this.inputReceipts.run(request.clientRequestId, { method, params }, execute);
			}
			return execute();
		});

		if (how.phone) this.authed.add(conn);
		conn.onClose(() => {
			this.authed.delete(conn);
			for (const path of this.appOpens.get(conn) ?? []) this.apps.closeApp(path);
			this.appOpens.delete(conn);
			unregisterSecrets?.();
			unregisterTools?.();
			unregisterConsent?.();
			for (const id of owned) {
				this.subscriptions.get(id)?.();
				this.subscriptions.delete(id);
			}
		});
	}

	/** What a phone may do (57 PP5), checked again at the last door; and of a decision's answers, only the ones a phone is offered. */
	private async phoneMay(method: string, params: unknown): Promise<void> {
		const refused = phoneRefusal(method, params);
		if (refused) throw new EngineError("INVALID", refused);
		if (method !== "decisions.answer") return;
		const p = params as Params<"decisions.answer">;
		const answer = (await this.decisions.get(p.decision))?.answers.find((a) => a.id === p.answer);
		if (answer && !answer.phone) throw new EngineError("INVALID", `“${answer.label}” is given on your Mac.`);
	}

	private hello(): Result<"engine.hello"> {
		return {
			engineId: this.id,
			kind: this.hosting ? "cloud" : "local",
			version: ENGINE_VERSION,
			protocolVersion: PROTOCOL_VERSION,
			// A server hosts agents (33 PS0), and chats and Build sessions a Mac moves there (PS3).
			// Tools say where they run (30 §8, K4): a server has the web, apps it connects itself and, with Chromium, a
			// browser; a Mac has everything of its own.
			capabilities: { tools: this.hosting ? ["web", "apps", "slack", ...(this.app.browser ? (["browser"] as const) : []), ...(this.serverBridge?.connected ? (["mac-apps"] as const) : [])] : ["web", "apps", "browser", "files", "mac-apps", "computer"], runtimes: this.hosting ? ["agent", "thread", "build"] : ["thread", "build"], models: [`${this.hub.defaultModel.provider}/${this.hub.defaultModel.id}`], ...(this.hosting ? { factories: { ready: this.factoriesOn(), ...(this.factoriesNotHere() ? { why: this.factoriesNotHere()! } : {}) } } : {}) },
		};
	}

	/** The `cwd` of a git call, if it's a project or a session's worktree. */
	folder(params: unknown): string {
		const cwd = (params as { cwd: string }).cwd;
		if (!this.sessions.knowsFolder(cwd)) throw new EngineError("INVALID", "Git runs only in project folders and session worktrees.");
		return cwd;
	}

	/** Every method's handler (handlers/<prefix>.ts, through handlers/index.ts). */
	private readonly handlers: AllHandlers = handlersFor(this);

	/** Whether this engine is a Piopio Server, hosting agents for a Mac (docs/spec/33). */
	get hosting(): boolean {
		return Boolean(this.options.host);
	}

	/**
	 * A server's front door hands over a connection here (host/front-door.ts). It speaks the protocol as the Mac's app
	 * does, but nothing it offers is taken up: a Mac connected to its server never answers for secrets, app tools or
	 * consent there.
	 */
	readonly bridge: MacBridge;
	/** The phones paired with this Mac (57); none on a server. */
	readonly phones?: Phones;
	readonly liveViews: LiveViews;
	/** A server's own browser, for Live View (host/serve.ts sets it when there's Chromium). */
	liveBrowser?: LiveBrowser;
	/** A server's end of the Mac Bridge (33 §3); none on a Mac. */
	readonly serverBridge?: ServerBridge;

	/** The owner's Mac's bridge socket, handed over by a server's front door. */
	acceptBridge(socket: BridgeSocket): void {
		if (!this.serverBridge) return socket.close();
		this.serverBridge.accept(socket);
	}

	/**
	 * A cloud agent's call to this Mac's Apple apps (the Mac Bridge): only for one of this Mac's own cloud agents, with
	 * the apps that agent has on in the Mac's copy of its definition, whatever the call says.
	 */
	private async answerBridge(call: { name: string; args: unknown; agent: { id: string; name: string } }): Promise<AppToolResult> {
		const id = call.agent?.id;
		if (!id || !this.sessions.agents.isCloud(id)) return { ok: false, output: "This Mac doesn't know that agent as one of its cloud agents." };
		const def = this.sessions.agents.agentDefinition(id).definition;
		const groups = [...(def.tools.apple ?? []), ...(def.tools.shortcuts?.length ? ["shortcuts"] : [])];
		return (await this.app.tool({ name: call.name, args: call.args, agent: { id, name: def.name }, groups, shortcuts: def.tools.shortcuts ?? [] })) as AppToolResult;
	}

	private stopSignInRelay?: () => void;

	/** Your server's GitHub sign-in steps, passed on to this Mac's app as its own (`github.auth`). */
	relayServerSignIns(): void {
		this.stopSignInRelay ??= this.cloud.watchServer(
			(method, params) => {
				if (method === "github.auth") for (const conn of this.authed) conn.notify("github.auth", params as never);
			},
			() => {},
		);
	}

	acceptStream(stream: import("node:stream").Duplex): void {
		this.accept(new RpcConnectionFor(stream), { remote: true });
	}

	private async handle(method: MethodName, params: unknown, conn: RpcConnection, owned: Set<string>): Promise<unknown> {
		// A chat on your server: the call goes there as it is (docs/spec/33 PS3).
		const relayed = this.sessions.forwardsTo(method, params) ?? (!this.hosting && this.factoriesOn() ? this.factoryMoves.forwardsTo(method, params) : undefined);
		if (relayed) return relayed;
		const handler = this.handlers[method as keyof AllHandlers] as Handler<MethodName> | undefined;
		if (!handler) throw new MethodNotFound(`Unknown method ${method}`);
		return handler(params as never, { conn, owned });
	}
}

/** Small holder so the constructor can reference the stream before the connection exists. */
export type { ConnectorEndpoints };
class RpcConnectionFor {
	constructor(readonly stream: import("node:stream").Duplex) {}
}

/** The engine token, compared in constant time (hashed first, so lengths match). */
function sameToken(given: string, token: string): boolean {
	const digest = (s: string) => createHash("sha256").update(s).digest();
	return timingSafeEqual(digest(given), digest(token));
}
