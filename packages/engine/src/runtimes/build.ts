/** Build runtime: one pi-coding-agent SDK session, persisted as a pi CLI-compatible JSONL file. */
import { readWorkshopFolder, readWorkshopNotes, runWorkshopCheck, workshopLaunch, workshopToolsExtension } from "../workshop/build.js";
import type { WorkshopProjects } from "../workshop/projects.js";
import { codingConnectorsExtension } from "../connectors/extension.js";
import type { Revised } from "../connectors/revised.js";
import { codingBrowserExtension, type BrowserCall } from "../tools/browser-tools.js";
import { codingComputerExtension, DEFAULT_STEPS, type ComputerCall } from "../tools/computer-tools.js";
import { simulatorExtension } from "../tools/simulator-tools.js";
import { codingVisualsExtension, type VisualCheck } from "../tools/visuals.js";
import { commentsExtension, type CommentsBridge } from "../tools/comments.js";
import { codingAppsExtension } from "../tools/apps-tool.js";
import { imagesExtension, type ImagesBridge } from "../tools/images-tool.js";
import type { Apps, MakeContext } from "../apps.js";
import { groupOf } from "../connectors/permissions.js";
import type { ConnectorHub } from "../connectors/hub.js";
import {
	createAgentSession,
	createCodemodeExtension,
	createMcpExtension,
	createToolSearchExtension,
	DefaultResourceLoader,
	getAgentDir,
	SessionManager,
	SettingsManager,
	type AgentSession,
	type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { backgroundExtension, diagnosticsExtension, openedPaths, ProcessManager, readProjectFile, type BackgroundProcess, type FilteredNetwork, type PlanHandle } from "@piopio/pi-extensions";
import { NetworkFilter } from "../network-filter.js";
import { codeReviewExtension, type ReviewBridge } from "../code-review.js";
import { approvalsExtension, checkpointsExtension, goalExtension, type GoalBridge, notifyExtension, planExtension, presentExtension, reviewable, sandboxExtension, subagentsExtension, todosExtension, type ApprovalMode, type Question, type Rule, type SubagentBridge, type Verdict, commandSites, sandboxUnavailable } from "@piopio/pi-extensions";
import type { ApprovalAsk, ApprovalItem, ApprovalRule, BranchInfo, CheckpointItem, ContainerRef, FileChange, ModelRef, PromptResponse, SessionState, Snapshot, Usage } from "@piopio/protocol";
import { existsSync, readFileSync, realpathSync, rmSync, mkdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CHECKPOINT_ENTRY, type CheckpointStore } from "../checkpoints.js";
import { EngineError, type ModelHub } from "../models.js";
import { contentText, fieldsText, TimelineBuilder, type PiContentBlock, type PiMessage, type ToolImageKeeper } from "@piopio/runtime";
import { sdkMessages, SdkEventMapper } from "../timeline/pi-sdk.js";
import { chatPromptExtension } from "../tools/chat-prompt.js";
import { sdkAsSent, sdkContent, sdkUser, sdkWithWords, TYPED_ENTRY, type ContentBlock, type SdkInput } from "../input.js";
import { chatProfileExtension, NOT_HERE, READ_ONLY_OFF, READ_ONLY_ON, WEB_TOOLS } from "../tools/chat-profile.js";
import { skillSource } from "../tools/chat-resources.js";
import type { WebOptions } from "../tools/web.js";
import { buildPromptExtension } from "../tools/build-prompt.js";
import { coordinatorExtension } from "../tools/coordinator.js";
import { queuedInput, queuedNote } from "../timeline/queued.js";
import { NOTE_PREFIX, sideExtension, type SideBridge } from "../tools/side.js";
import { automationsExtension, type PiopioAutomationsBridge } from "../automations/tools.js";
import { factoriesExtension, type FactoryMaker } from "../factories/tools.js";
import { consultExtension, MENTION_ENTRY, type ConsultBridge } from "../consult.js";
import { guardsExtension } from "../tools/guards.js";
import { attachmentReadExtension } from "../tools/attachment-read.js";
import { CONVERSATION_MIME, formatConversation, historySdkExtension, type HistoryBridge } from "../tools/history.js";
import { earlierExtension, type EarlierMessage } from "../tools/earlier.js";
import { runBudgetExtension, type RunBudgetBridge } from "../tools/run-budget.js";
import { learnSdkExtension, type LearnBridge } from "../tools/learn.js";
import { withPiopioPrompts } from "./piopio-commands.js";
import { PromptBroker, uiBridge, type PromptRequest } from "./prompts.js";
import { ContextBreakdown } from "./context-breakdown.js";
import { recorder } from "./recorder.js";
import { Emitter, type Runtime, type SubmitOptions, withoutNote } from "./runtime.js";
import { promptSection, promptToolsExtension, type PromptEvent } from "../tools/prompt-sections.js";
import { deferredToolsExtension } from "../tools/deferred.js";
import { waitingExtension, type WaitingBridge } from "../tools/waiting.js";
import { projectCommandLine } from "../project-commands.js";
import { SETUP_TIMEOUT_MS, setupNote as noteForSetup, type SetupOutcome } from "../worktree-setup.js";
import { piTrust } from "../project-trust.js";
import { refreshHooks } from "../user-hooks.js";

type Input = SdkInput;

/**
 * A conversation without a project (docs/spec/18; one engine for conversations since 2026-11-15): a pi SDK session in
 * a folder of its own, with a chat's tools (the web, connected apps, MCP servers, the browser, About me) and none of a
 * folder conversation's: no files, commands, plans or approval modes. A connector change or a browser action asks with
 * a card in the transcript, as chats always did.
 */
export type ChatProfile = {
	/** The web tools, on or off for this conversation. */
	web: () => boolean;
	setWeb: (on: boolean) => void;
	/** More extensions: About me. */
	extensions?: ExtensionFactory[];
};

/** pi session entry type for auto review's reason on a command it let run (shown on the command's card). */
const REVIEW_ENTRY = "piopio.review";
/** How long an answer thought (`at`: its message's timestamp), measured live; pi keeps no such time. */
const THOUGHT_ENTRY = "piopio.thought";

export type BuildOpenOptions = {
	/** A chat rather than a folder conversation (see ChatProfile). */
	chat?: ChatProfile;
	/** Keeps images that tools return (screenshots it read) for the transcript (attachment-files.ts). */
	keepImages?: ToolImageKeeper;
	/** The conversation's attachments folder (attachment-files.ts): `read` finds the files the user sent there by their stored name. */
	attachments?: string;
	/** The browser's tools (docs/spec/22), run by the Mac app for this session. */
	browser?: BrowserCall;
	/** Computer use (docs/spec/23), run by the Mac app: the reading tools, and the acting ones with `computerActs`. */
	computer?: ComputerCall;
	computerActs?: boolean;
	/** Actions in apps per turn (Settings › Computer use). */
	computerSteps?: () => number;
	/** Whether it's on in Settings, read whenever the session loads its extensions. */
	computerEnabled?: () => boolean;
	/** The check after the agent's edits (05-build "Diagnostics"): the command for this folder, or undefined for none. */
	checkCommand?: (cwd: string) => string | undefined | Promise<string | undefined>;
	/** A Build session in a project that builds for iOS, on a Mac: the iOS Simulator's tools (roadmap PAR9). */
	simulator?: boolean;
	/** A Build session in a project: the browser has the project preview (docs/spec/22 §6). */
	browserPreview?: boolean;
	/** Visuals drawn and checked by the Mac app (docs/spec/25 §3.2). */
	visuals?: VisualCheck;
	/** Comments on what the user sees (docs/spec/71): comments_reply answers them. */
	comments?: CommentsBridge;
	/** make_app (docs/spec/35 §14): the apps service, and where this conversation is. */
	apps?: { service: Apps; where: () => MakeContext };
	/** make_image (docs/spec/44): pictures saved where this conversation is, priced in the ledger. */
	images?: ImagesBridge;
	/** Connected apps: their tools, asking through Build's approval prompt before a change. */
	connectors?: ConnectorHub;
	/** Connectors and MCP servers this session turned off ("connector:<id>", "mcp:<server>"). */
	toolsOff?: () => string[];
	ref: ContainerRef;
	hub: ModelHub;
	cwd: string;
	model: ModelRef;
	thinking?: string;
	/** Existing session file to resume; a new one is created when absent. */
	sessionFile?: string;
	/** Overrides pi's session directory (tests); default is pi's own (~/.pi/agent/sessions). */
	piSessionDir?: string;
	/** Overrides pi's agent dir (tests); default ~/.pi/agent. */
	piAgentDir?: string;
	/** Approval mode and the project's rules, read on every tool call (they can change mid-session). */
	approvals: { mode(): ApprovalMode; rules(): readonly ApprovalRule[]; addRule(rule: Rule): void };
	/**
	 * The project's network (docs/spec/39), read on every command: open, filtered until it's trusted, or off (only this
	 * Mac); the sites a filtered one may reach besides the built-in ones, and how one becomes such a site (Always).
	 */
	network?: { mode(): "open" | "filtered" | "off"; rules(): readonly string[]; addRule(pattern: string): void };
	/** Folders linked to the project (docs/spec/18 §18), read on every turn. */
	folders?: () => readonly { path: string; edit: boolean }[];
	/** Shadow-git snapshots of the working tree (docs/spec/05-build §7). */
	checkpoints: CheckpointStore;
	/** The session needs the user (a new prompt) or told them something (notify_user). */
	onAttention?: (kind: "waiting" | "notify", message: string) => void;
	/** It reported a problem with its task or setup (`report_problem`, roadmap HL2): a note in Needs you. */
	onProblem?: (problem: string) => void;
	/** Plan mode (piopio-plan), kept by the catalog so it survives a reopen. */
	/** What plan mode starts as where the session's file doesn't say (the extension keeps it there, plan.ts). */
	plan: { initial(): boolean };
	webOptions?: WebOptions;
	/** Where project trust is looked up (the project folder; differs from `cwd` for worktree sessions). */
	trustPath?: string;
	/** Auto review (Settings › Permissions): judges a command before you're asked; undefined when it's off or unsure. */
	review?: (command: string, request: string | undefined, signal: AbortSignal | undefined) => Promise<Verdict | undefined>;
	/** The project's other sessions, for search_conversations / read_conversation (tools/history.ts). */
	history?: HistoryBridge;
	/** /learn's card (tools/learn.ts, docs/spec/14 M5): where rules go, and whether About me takes facts. */
	learn?: LearnBridge;
	/** What another agent said and did earlier in this conversation (docs/spec/62 §5), for the tools that look it up. */
	earlier?: () => EarlierMessage[];
	/** What waits on Home that this conversation was asked about (docs/spec/59 §4.5). */
	waiting?: WaitingBridge;
	/** Shell commands run in macOS's sandbox (piopio-sandbox); read on every command. Default on. */
	sandbox?: () => boolean;
	/** A factory's trial (docs/spec/56 SF21): its commands have none of your sign-ins, and these are the only tools it has. */
	signedOut?: boolean;
	/** For someone else (docs/spec/65 PA16): its commands neither read nor write files that hold secrets. */
	hideSecrets?: boolean;
	onlyTools?: readonly string[];
	/** A factory's station (docs/spec/56 SF17): caps and reserves each model request (factories/request-guard.ts). */
	requestGuard?: ExtensionFactory;
	/** A factory's station (docs/spec/56): what it asks is answered at once, by factories/unattended.ts, never by a person. */
	unattended?: (request: PromptRequest) => PromptResponse | undefined;
	/** Claude Code / Codex, when installed: a task can go to one, as a task conversation on its runtime (31 CA14). */
	externalAgents?: readonly string[];
	/** Custom subagents a task can go to (roadmap PAR12), read when the session loads. */
	namedAgents?: () => readonly { name: string; description: string }[];
	/** This session is a custom subagent (PAR12): its instructions join the system prompt; `tools`, the only ones it gets. */
	subagent?: { name: string; instructions: string; tools?: string[]; denied?: string[] };
	/** On a server, its project's files and commands are in the workshop (docs/spec/56 SF38): `cwd` is a folder there. */
	workshop?: WorkshopProjects;
	/** Runs `task` subagents as child sessions; absent for the children themselves (one level deep). */
	runTask?: SubagentBridge["run"];
	/** Non-blocking `task`, `task_wait`, `task_stop`, `task_send` and `task_merge` (docs/spec/17 §3). */
	tasks?: Required<Pick<SubagentBridge, "start" | "wait" | "stop" | "send" | "merge" | "any" | "credits">>;
	/** A review by an agent (05-build "Review by an agent"): this session reports its findings with report_findings. */
	codeReview?: ReviewBridge;
	/** Your agents, asked from this conversation with ask_agent or @Name (docs/spec/21 D6). */
	consult?: { bridge: ConsultBridge; from: () => string; reserved?: boolean };
	/** Side conversations (docs/spec/24): your conversations, not a helper's or a subagent's. */
	side?: SideBridge;
	/** Automations (docs/spec/27 AU4): Piopio makes them by asking, in your conversations. */
	automations?: PiopioAutomationsBridge;
	/** make_factory (docs/spec/56 §5.4): a factory's draft, by asking. */
	factories?: FactoryMaker;
	/** /goal's count of its subagents' spending since it was set (roadmap HL8). */
	goal?: GoalBridge;
	/** While it's an automation's run: its budget and spending, told as it runs down (roadmap HL1). */
	runBudget?: RunBudgetBridge;
};

export class BuildRuntime implements Runtime {
	private readonly emitter = new Emitter();
	private readonly builder: TimelineBuilder;
	private readonly contextBreakdown: ContextBreakdown;
	private unsubscribe?: () => void;

	private constructor(
		readonly ref: ContainerRef,
		private readonly hub: ModelHub,
		private readonly session: AgentSession,
		private model: ModelRef,
		private readonly broker: PromptBroker,
		private readonly approvalMode: () => ApprovalMode,
		private readonly cwd: string,
		private readonly checkpoints: CheckpointStore,
		private readonly plan: PlanHandle,
		private readonly chat?: ChatProfile,
	) {
		this.builder = new TimelineBuilder(ref);
		// A branched chat has its own copy of the source chat's folder: its cards open the copy (chatsFolderCopy).
		if (chat) this.builder.relocate = chatRelocate(cwd);
		this.contextBreakdown = new ContextBreakdown(session);
	}

	get sessionFile(): string | undefined {
		return this.session.sessionFile;
	}

	private pendingName?: string;

	/**
	 * The conversation's title, kept in pi's session too (its own name entry, what `/name` writes), so pi's CLI shows
	 * the same one and a later sync from the file agrees. While the agent works it waits for the run to end: the entry
	 * goes at the tip of the session.
	 */
	name(title: string): void {
		this.pendingName = undefined;
		if (!title || this.session.sessionName === title) return;
		if (this.session.isStreaming) this.pendingName = title;
		else this.session.setSessionName(title);
	}

	static async open(o: BuildOpenOptions): Promise<BuildRuntime> {
		await o.hub.ensureCredential(o.model.provider);
		const modelRuntime = await o.hub.buildRuntime();
		const model = modelRuntime.getModel(o.model.provider, o.model.id);
		if (!model) throw new EngineError("INVALID", `Unknown model ${o.model.provider}/${o.model.id}`);
		// pi ≥1.8 puts what an opened session creates in the cwd's default folder unless told otherwise: keep it beside the file.
		// A file not made yet (nothing was written before a restart) has no folder of its own to read: it gets the conversation's.
		const sessionManager = o.sessionFile ? SessionManager.open(o.sessionFile, dirname(o.sessionFile), existsSync(o.sessionFile) ? undefined : o.cwd) : SessionManager.create(o.cwd, o.piSessionDir);
		// Piopio's extensions (approvals, notify) join the user's and the project's, discovered as in the CLI.
		const broker = new PromptBroker();
		if (o.unattended) broker.answerUnattended = o.unattended;
		// Commands the agent leaves running (05-build §9 TM4).
		const processes = new ProcessManager(o.workshop ? workshopLaunch(o.workshop, () => filter!) : undefined);
		let runtime: BuildRuntime | undefined;
		let planHandle: PlanHandle | undefined;
		const agentDir = o.piAgentDir ?? getAgentDir();
		refreshHooks(join(agentDir, "extensions"));
		// A project of the workshop has no folder here: pi looks in an empty one, and what it may use is read there.
		const folder = o.workshop ? join(agentDir, "no-folder") : o.cwd;
		if (o.workshop) mkdirSync(folder, { recursive: true });
		const settingsManager = SettingsManager.create(folder, agentDir);
		// A filtered network's proxy (docs/spec/39), the session's own, started the first time a command needs it. With
		// the network off it's the same proxy refusing every site without asking, so the agent hears what was refused.
		let filter: NetworkFilter | undefined;
		let filterPort: number | undefined;
		const networkMode = () => o.network?.mode() ?? "open";
		const network = async (): Promise<FilteredNetwork | undefined> => {
			const mode = networkMode();
			if (mode === "open" || !o.network) return undefined;
			filter ??= makeFilter();
			filterPort = await filter.start();
			return { port: filterPort, refusedSince: (at) => filter!.refusedSince(at), ...(mode === "off" ? { off: true } : {}), ...(o.signedOut ? { trial: true } : {}) };
		};
		const makeFilter = () => {
			const net = o.network;
			return new NetworkFilter({
				off: () => networkMode() === "off",
				rules: () => net?.rules() ?? [],
				addRule: (pattern) => net?.addRule(pattern),
				ask: async (host) => {
					// Only the workshop's commands come by here with the network open: any public site, nobody asked (56 SF40).
					if (networkMode() === "open") return "once";
					const r = await broker.ask({
						kind: "approval",
						title: `Let this project's commands reach ${host}`,
						tool: "network",
						detail: host,
						reason: "This project isn't trusted yet, so its commands reach only package registries, GitHub and the sites you allow.",
						rule: { kind: "host", pattern: host },
					});
					return r?.decision === "always" ? "always" : r?.decision === "allow" ? "once" : r ? "deny" : undefined;
				},
			});
		};
		/**
		 * The sites a command names that its connection would ask about (docs/spec/39 §4), for the command's own card.
		 * None where the filter doesn't stand between it and them, nor where no person answers.
		 */
		const newSites = async (tool: string, input: Record<string, unknown>): Promise<string[]> => {
			if (tool !== "bash" || input.outside_project === true || networkMode() !== "filtered" || broker.answerUnattended || !(o.sandbox?.() ?? true) || sandboxUnavailable()) return [];
			const named = commandSites(String(input.command ?? ""));
			if (!named.length || !(await network().catch(() => undefined))) return [];
			return named.filter((site) => filter!.asks(site));
		};
		/** A command of the project's (its check, Setup, a simulator build), confined as the session's own are. */
		const projectCommand = (command: string, cwd: string) =>
			// The workshop confines it, and it runs only there (`processes` starts it).
			o.workshop ? command : projectCommandLine(command, cwd, { sandbox: o.sandbox?.() ?? true, mode: o.approvals.mode(), network: networkMode(), ...(filterPort ? { filterPort } : {}), ...(o.signedOut ? { signedOut: true } : {}), ...(o.hideSecrets ? { hideSecrets: true } : {}), shell: settingsManager.getShellPath() ?? process.env.SHELL ?? "/bin/sh" });
		// Started now when it's filtered or off, so the check after edits (which can't wait) finds it running.
		if (networkMode() !== "open" && !o.workshop) await network().catch(() => undefined);
		if (o.workshop) filter = makeFilter();
		const projectTrusted = () => piTrust(o.trustPath ?? o.cwd, agentDir) === true;
		const there = o.workshop ? await readWorkshopFolder(o.workshop, o.cwd, projectTrusted()) : undefined;
		const skillFolders = () => resourceLoader.getSkills().skills.map((x) => x.baseDir);
		const resourceLoader: DefaultResourceLoader = new DefaultResourceLoader({
			...(there
				? {
						agentsFilesOverride: (base: { agentsFiles: { path: string; content: string }[] }) => ({ agentsFiles: [...base.agentsFiles, ...there.instructions] }),
						skillsOverride: (base: ReturnType<DefaultResourceLoader["getSkills"]>) => ({ ...base, skills: [...base.skills, ...there.skills.filter((x) => !base.skills.some((b) => b.name === x.name))] }),
					}
				: {}),
			cwd: folder,
			agentDir,
			settingsManager,
			// Piopio's /automation, /grill-me and /browser (docs/spec/32 CM3).
			// A custom subagent's own instructions (PAR12), after pi's and the project's, as pi's --append-system-prompt.
			...(o.subagent?.instructions.trim() ? { appendSystemPromptOverride: (base: string[]) => [...base, subagentPrompt(o.subagent!)] } : {}),
			promptsOverride: (base) => ({ ...base, prompts: withPiopioPrompts(base.prompts, { browser: Boolean(o.browser), automations: Boolean(o.automations), learn: Boolean(o.learn), project: Boolean(o.learn?.project()) }) }),
			extensionFactories: o.chat ? chatFactories(o, broker, () => runtime) : [
				// The pi CLI's built-ins (MCP servers, and codemode / tool search through which MCP tools are
				// reached). Replaceable: a user extension that registers the same tools or /mcp takes over.
				...piBuiltins(),
				// First, so the snapshot is taken before anything else can change files.
				checkpointsExtension({ snapshot: async (callId) => void (await runtime?.takeCheckpoint(callId)) }),
				// Piopio's preamble and guidelines in place of pi's (pi's named sections), before the others' sections.
				buildPromptExtension(),
				// Before approvals: a server turned off here is refused without asking.
				...(o.toolsOff ? [mcpOffExtension(o.toolsOff)] : []),
				notesExtension(o.cwd, o.workshop),
				...(o.folders ? [linkedFoldersExtension(o.folders)] : []),
				...(o.browser
					? [
							codingBrowserExtension(o.browser, (callId, signal) => async (request) => {
								const response = await broker.ask({ kind: "approval", title: request.title, tool: request.tool, callId }, signal);
								return { approved: response?.decision === "allow" || response?.decision === "always", ...(response?.decision === "always" ? { always: true } : {}), ...(response?.text ? { reason: response.text } : {}) };
							}, Boolean(o.browserPreview)),
						]
					: []),
				...(o.computer
					? [
							codingComputerExtension(
								o.computer,
								(callId, signal) => async (request) => {
									const response = await broker.ask({ kind: "approval", title: request.title, tool: request.tool, callId }, signal);
									return { approved: response?.decision === "allow" || response?.decision === "always", ...(response?.decision === "always" && request.canAlways ? { always: true } : {}), ...(response?.text ? { reason: response.text } : {}) };
								},
								{ acting: Boolean(o.computerActs), steps: o.computerSteps ?? (() => DEFAULT_STEPS), ...(o.computerEnabled ? { enabled: o.computerEnabled } : {}) },
							),
						]
					: []),
				// The iOS Simulator (PAR9): xcodebuild confined like the session's commands, as the check after edits is.
				...(o.simulator && !o.workshop
					? [
							simulatorExtension({
								cwd: o.cwd,
								owner: o.ref.id,
								shell: () => settingsManager.getShellPath() ?? process.env.SHELL ?? "/bin/sh",
								wrap: projectCommand,
							}),
						]
					: []),
				guardsExtension(),
				...(o.codeReview ? [codeReviewExtension(o.codeReview)] : []),
				...(o.consult ? [consultExtension(o.consult.bridge, o.consult.from, o.consult.reserved)] : []),
				handNoteExtension(() => runtime),
				// Full access runs commands as before; otherwise they write only inside the project.
				...(o.workshop ? [workshopToolsExtension(o.workshop, o.cwd, { ownFolders: () => [...skillFolders(), ...(o.attachments ? [o.attachments] : [])], network: filter!, processes: () => processes })] : [sandboxExtension(
					{
						enabled: () => (o.sandbox?.() ?? true) && o.approvals.mode() !== "full_auto",
						// Linked folders that can be edited are writable like the project's own (18 §18).
						extraRoots: () => (o.folders?.() ?? []).filter((f) => f.edit).map((f) => f.path),
						network,
						...(o.signedOut ? { signedOut: true } : {}),
						...(o.hideSecrets ? { secrets: true } : {}),
					},
					{ shellPath: () => settingsManager.getShellPath(), processes: () => processes },
				)]),
				backgroundExtension(() => processes),
				approvalsExtension({
					mode: o.approvals.mode,
					// Host rules are the network filter's (docs/spec/39), not a tool's.
					rules: () => o.approvals.rules().flatMap(({ kind, pattern }) => (kind === "host" ? [] : [{ kind, pattern }])),
					addRule: o.approvals.addRule,
					// Connectors' read capabilities (Read only lets them run; their own permissions still apply).
					readOnlyTool: (tool) => groupOf(tool)?.access === "read",
					...(o.unattended ? { nobodyAsked: true } : {}),
					ask: async (request, signal) => {
						let reason = request.reason;
						// Auto review (extensions review.ts): only a plain command that Auto-edit would ask about.
						// Too long to show the reviewer whole: asked, never judged on a part (review.ts `reviewable`).
						if (o.review && o.approvals.mode() === "auto_edit" && request.tool === "bash" && !request.reason && request.input.outside_project !== true && reviewable(String(request.input.command ?? ""))) {
							const command = String(request.input.command ?? "");
							const verdict = await o.review(command, runtime?.lastUserText(), signal).catch(() => undefined);
							if (verdict?.verdict === "allow") {
								runtime?.reviewed(request.callId, verdict.reason);
								return { decision: "allow" };
							}
							if (verdict) reason = `Auto review: ${verdict.reason}`;
						}
						const sites = await newSites(request.tool, request.input);
						const response = await broker.ask(
							{
								kind: "approval",
								title: request.title,
								detail: request.detail,
								tool: request.tool,
								callId: request.callId,
								...(reason ? { reason } : {}),
								...(request.rule ? { rule: request.rule } : {}),
								...(sites.length ? { sites } : {}),
							},
							signal,
						);
						if (!response) return { decision: "deny", note: "the run was stopped" };
						// One answer for the command and the sites its card named. "Always" is the command's rule; the sites' is `alwaysSites`.
						if (response.decision === "allow" || response.decision === "always") for (const site of sites) filter?.allow(site, response.alwaysSites ? "always" : "once");
						return { decision: response.decision ?? "deny", ...(response.text ? { note: response.text } : {}) };
					},
				}),
				// After approvals: a file the user sent is read from Piopio's data folder, which approvals would ask about.
				// Only this conversation's copies, for a read of their stored name that approvals already let through.
				...(o.attachments ? [attachmentReadExtension(o.cwd, o.attachments)] : []),
				// web_search's cost goes on this conversation, not on "the app" (as an agent's goes on the agent).
				chatProfileExtension(o.hub, { ...o.webOptions, scope: o.ref.id }, () => o.approvals.mode() === "read_only", () => true),
				...(o.connectors
					? [
							codingConnectorsExtension(o.connectors, (callId, signal) => async (request) => {
								const response = await broker.ask({ kind: "approval", title: request.title, tool: request.tool, callId, ...(request.ask?.fields ? { detail: fieldsText(request.ask.fields) } : {}) }, signal);
								return { approved: response?.decision === "allow" || response?.decision === "always", ...(response?.decision === "always" && request.canAllowAlways ? { always: true } : {}), ...(response?.text ? { reason: response.text } : {}) };
							}, (id) => o.toolsOff?.().includes(`connector:${id}`) ?? false),
						]
					: []),
				todosExtension(),
				presentExtension(),
				codingVisualsExtension(o.visuals),
				...(o.comments ? [commentsExtension(o.comments)] : []),
				...(o.apps
					? [
							codingAppsExtension(o.apps.service, o.apps.where, (callId, signal) => async (request) => {
								const response = await broker.ask({ kind: "approval", title: request.title, tool: request.tool, callId }, signal);
								return { approved: response?.decision === "allow" || response?.decision === "always", ...(response?.text ? { reason: response.text } : {}) };
							}),
						]
					: []),
				...(o.images ? [imagesExtension(o.images)] : []),
				goalExtension(o.goal),
				...(o.history && !o.history.off() ? [historySdkExtension(o.history)] : []),
				// This conversation's own earlier turns, once a compaction summarized them (roadmap HL6): not a Settings › Memory switch.
				earlierExtension(o.earlier),
				...(o.learn ? [learnSdkExtension(o.learn)] : []),
				...(o.waiting ? [waitingExtension(o.waiting)] : []),
				...(o.side ? [o.side.coordinator ? coordinatorExtension({ ...o.side, coordinator: o.side.coordinator }) : sideExtension(o.side)] : []),
				...(o.automations ? [automationsExtension(o.automations)] : []),
				...(o.factories ? [factoriesExtension(o.factories)] : []),
				planExtension(
					{
					initial: o.plan.initial,
					changed: () => runtime?.planChanged(),
					propose: async (plan, signal) => {
						const response = await broker.ask({ kind: "plan", title: plan.summary, steps: plan.steps, callId: plan.callId }, signal);
						if (!response) return undefined;
						return {
							approved: response.decision === "allow" || response.decision === "always",
							...(response.text ? { note: response.text } : {}),
							...(response.steps?.length ? { steps: response.steps } : {}),
							...(response.summary ? { summary: response.summary } : {}),
						};
					},
					},
					(handle) => (planHandle = handle),
				),
				// The project's check after the agent's edits, confined like its commands (05-build "Diagnostics"). After
				// approvals and plan mode: it runs the check as a baseline on the first edit's tool_call, and pi stops at
				// the first handler that blocks, so a denied or plan-mode edit never runs the project's scripts
				// (re-audit 2026-11-25 V2). Keep it after every extension that can block an edit.
				...(o.checkCommand
					? [
							diagnosticsExtension({
								command: o.checkCommand,
								shell: () => settingsManager.getShellPath() ?? process.env.SHELL ?? "/bin/sh",
								// Filtered (or off) like the session's commands: through its proxy, or nowhere outside this Mac.
								wrap: projectCommand,
								...(o.workshop ? { run: (command: string, cwd: string, signal?: AbortSignal) => runWorkshopCheck(o.workshop!, filter!, command, cwd, signal) } : {}),
							}),
						]
					: []),
				subagentsExtension(o.runTask ? { run: o.runTask, ...(o.tasks ?? {}), confirm: async (title, callId, signal) => (await broker.ask({ kind: "approval", title, tool: "task", callId }, signal))?.decision === "allow", ...(o.externalAgents?.length ? { agents: o.externalAgents } : {}), ...(o.namedAgents ? { named: o.namedAgents } : {}) } : undefined),
				notifyExtension(notifyBridge(o, broker, () => runtime)),
				...(o.runBudget ? [runBudgetExtension(o.runBudget)] : []),
				// A factory's station (docs/spec/56 SF17): each model request capped and reserved before it's sent.
				...(o.requestGuard ? [o.requestGuard] : []),
				// After every extension with a deferred tool: tool_search on, and the list of what waits for it.
				deferredToolsExtension(),
				// Last: pi's tools list and rules for Piopio's preamble, from the tools the others turned on.
				promptToolsExtension(),
			],
		});
		// Project trust, as the pi CLI decides it: the closest saved decision (~/.pi/agent/trust.json) for the
		// project or a parent, else trusted only with defaultProjectTrust "always". Untrusted projects don't
		// load their .pi extensions, settings, MCP servers, prompts or skills.
		// One rule for the whole engine (project-trust.ts `piTrust`).
		await resourceLoader.reload({ resolveProjectTrust: async () => projectTrusted() });
		const only = o.onlyTools ?? o.subagent?.tools;
		const { session } = await createAgentSession({
			cwd: o.cwd,
			agentDir,
			model,
			modelRuntime,
			sessionManager,
			settingsManager,
			resourceLoader,
			...(o.thinking ? { thinkingLevel: o.thinking as never } : {}),
			// A custom subagent's tools (PAR12), or a factory trial's: pi's allowlist. applyMode keeps to it too.
			...(only?.length ? { tools: [...only] } : {}),
		});
		// The extension holds plan mode (in the session's entries); until it has loaded, what the session starts as.
		const plan: PlanHandle = { active: () => planHandle?.active() ?? o.plan.initial(), setActive: (on) => planHandle?.setActive(on) };
		runtime = new BuildRuntime(o.ref, o.hub, session, o.model, broker, o.approvals.mode, o.cwd, o.checkpoints, plan, o.chat);
		runtime.closeNetwork = () => filter?.close();
		if (!o.chat) runtime.useProcesses(processes);
		// The project's own scripts (docs/spec/52 PJ1) run as its check does: confined, behind the session's network.
		runtime.projectCommand = projectCommand;
		runtime.shellPath = () => settingsManager.getShellPath() ?? process.env.SHELL ?? "/bin/sh";
		if (o.keepImages) runtime.builder.keepImages = o.keepImages;
		runtime.connectors = o.connectors;
		runtime.toolsOff = o.toolsOff;
		if (only?.length) runtime.allowedTools = toolMatcher(only);
		// A Claude Code subagent's disallowedTools without a tools line (PAR12): every other tool, but these.
		if (o.subagent?.denied?.length) runtime.deniedTools = toolMatcher(o.subagent.denied);
		if (o.thinking) runtime.thinkingChosen = o.thinking;
		if (o.history) runtime.history = o.history;
		broker.onAdded = (prompt) => o.onAttention?.("waiting", prompt.detail ? `${prompt.title}: ${prompt.detail}` : prompt.title);
		const bound = runtime;
		await session.bindExtensions({ mode: "rpc", uiContext: uiBridge(broker, (level, text) => bound.note(level, text)) });
		runtime.applyMode();
		runtime.attach();
		return runtime;
	}

	private connectors?: ConnectorHub;
	private toolsOff?: () => string[];
	/** A custom subagent's tools (PAR12): the mode's own additions (web tools, Read only's) stay within them. */
	allowedTools?: (name: string) => boolean;
	/** Tools a custom subagent may not use, whatever the mode offers (its disallowedTools, PAR12). */
	deniedTools?: (name: string) => boolean;
	/** The thinking level you picked (a chat shows "default" until then). */
	private thinkingChosen?: string;

	/** What you last asked, for auto review. */
	lastUserText(): string | undefined {
		const last = [...(this.session.messages as PiMessage[])].reverse().find((m) => m.role === "user");
		return last ? contentText((last as { content: string | PiContentBlock[] }).content).trim() || undefined : undefined;
	}

	/** A note in the transcript (notify_user, extension notifications). */
	/** Auto review let a command run: its reason goes on the command's card, and stays in the session file. */
	reviewed(callId: string | undefined, reason: string): void {
		if (!callId) return;
		this.session.sessionManager.appendCustomEntry(REVIEW_ENTRY, { callId, reason });
		this.builder.toolReview(callId, reason);
		this.emitter.emit(this.builder.flush());
	}

	note(level: "info" | "warn" | "error", text: string): void {
		this.builder.system(`sys:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`, level, text);
		this.emitter.emit(this.builder.flush());
	}

	respond(promptId: string, response: PromptResponse): void {
		this.broker.respond(promptId, response);
	}

	// ── A chat's cards (ChatProfile) ────────────────────────────────────────

	private readonly approvals = new Map<string, { item: ApprovalItem; callId: string; resolve: (answer: { approved: boolean; revised?: Revised; always?: boolean; reason?: string }) => void }>();
	/** The cards each running call was allowed on, and whether a later one of its questions was refused. */
	private readonly allowedCalls = new Map<string, { ids: string[]; refused?: boolean }>();
	/** A call the user allowed ended (docs/spec/59 WC14): its card's id, and how. */
	onCallEnded?: (approvalId: string, outcome: "done" | "failed", reason?: string) => void;

	private callEnded(callId: string, failed: boolean, result: unknown): void {
		const call = this.allowedCalls.get(callId);
		if (!call) return;
		this.allowedCalls.delete(callId);
		const text = ((result as { content?: { type: string; text?: string }[] } | undefined)?.content ?? []).map((c) => c.text ?? "").join(" ");
		for (const id of call.ids) this.onCallEnded?.(id, failed || call.refused ? "failed" : "done", failed || call.refused ? text : undefined);
	}

	/** The folders of the skills pi found, which a chat's `read` may open. */
	skillDirs(): string[] {
		return this.session.resourceLoader.getSkills().skills.map((s) => s.baseDir);
	}

	/**
	 * A card in the transcript until answered, or the turn stops (docs/design/approvals, design 2): the sentence and
	 * quote of `ask`, Not now and the action's verb, and "don't ask again" in the button's menu when `always` says what.
	 */
	approvalCard(callId: string, signal: AbortSignal | undefined, request: { tool: string; title: string; args: Record<string, unknown>; always: string; ask?: ApprovalAsk }): Promise<{ approved: boolean; revised?: Revised; always?: boolean; reason?: string }> {
		const id = `conn_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
		const item: ApprovalItem = {
			kind: "approval",
			id: `approval:${id}`,
			at: new Date().toISOString(),
			approvalId: id,
			tool: request.tool,
			title: request.title,
			args: request.args,
			status: "pending",
			expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
			always: request.always,
			source: "connector",
			...(request.ask ? { ask: request.ask } : {}),
		};
		return new Promise((resolve) => {
			this.approvals.set(id, { item, callId, resolve });
			this.builder.insert(item);
			this.emitter.emit(this.builder.flush());
			signal?.addEventListener(
				"abort",
				() => {
					this.settle(id, "cancelled");
					resolve({ approved: false, reason: "The turn was stopped." });
				},
				{ once: true },
			);
		});
	}

	private settle(id: string, status: ApprovalItem["status"], reason?: string): void {
		const pending = this.approvals.get(id);
		if (!pending) return;
		this.approvals.delete(id);
		pending.item.status = status;
		if (reason) pending.item.reason = reason;
		this.emitter.emit([{ type: "item.updated", item: structuredClone(pending.item) }]);
	}

	/** The user's answer to a card (`sessions.decide`). */
	async decide(approvalId: string, decision: { approve: boolean; revised?: Revised; always?: boolean; reason?: string }): Promise<ApprovalItem["status"]> {
		const pending = this.approvals.get(approvalId);
		if (!pending) throw new EngineError("NOT_FOUND", "That request was already answered or has gone.");
		const revised = decision.approve ? decision.revised : undefined;
		if (revised) {
			pending.item.ask = revised.ask;
			pending.item.editedArgs = revised.args ?? pending.item.args;
		}
		const call = this.allowedCalls.get(pending.callId) ?? { ids: [] };
		if (decision.approve) this.allowedCalls.set(pending.callId, { ...call, ids: [...call.ids, approvalId] });
		else if (call.ids.length) call.refused = true;
		pending.resolve({ approved: decision.approve, ...(revised ? { revised } : {}), ...(decision.always ? { always: true } : {}), ...(decision.reason ? { reason: decision.reason } : {}) });
		this.settle(approvalId, decision.approve ? "approved" : "denied", decision.reason);
		return decision.approve ? "approved" : "denied";
	}

	// ── Checkpoints (docs/spec/05-build §7) ────────────────────────────────

	/**
	 * Snapshots the working tree, records it in the pi session file (a custom entry, not sent to the model)
	 * and shows it before the tool call it precedes.
	 */
	async takeCheckpoint(beforeCallId?: string, label?: string): Promise<CheckpointItem> {
		const previous = this.builder.checkpoints();
		const turns = (this.session.messages as PiMessage[]).filter((m) => m.role === "user").length;
		const name = label ?? (previous.length === 0 ? "Session start" : `Before turn ${turns}`);
		const snapshot = await this.checkpoints.snapshot(this.cwd, name);
		const item: CheckpointItem = {
			kind: "checkpoint",
			id: `cp:${snapshot.id.slice(0, 12)}:${Date.now().toString(36)}`,
			at: new Date().toISOString(),
			checkpointId: snapshot.id,
			label: name,
			...(previous.length > 0 ? { files: snapshot.files } : {}),
		};
		this.session.sessionManager.appendCustomEntry(CHECKPOINT_ENTRY, { ...item, ...(beforeCallId ? { beforeCallId } : {}) });
		this.builder.checkpoint(item, beforeCallId ? `tool:${beforeCallId}` : undefined);
		this.emitter.emit(this.builder.flush());
		return item;
	}

	/**
	 * Files that differ from the session's first checkpoint, or from the latest one. Since the session, `before` names
	 * those you had already changed and not committed when it began (the commit sheet leaves them for you to check).
	 */
	async changes(since: "session" | "turn"): Promise<{ base?: string; files: FileChange[]; before?: string[] }> {
		const base = this.base(since);
		if (!base) return { files: [] };
		const files = await this.checkpoints.changes(this.cwd, base);
		if (since !== "session") return { base, files };
		const before = await this.checkpoints.uncommittedAt(this.cwd, base, files.map((f) => f.path)).catch(() => []);
		return { base, files, ...(before.length ? { before } : {}) };
	}

	async diff(path: string, since: "session" | "turn"): Promise<string> {
		const base = this.base(since);
		return base ? this.checkpoints.diff(this.cwd, base, path) : "";
	}

	/**
	 * Puts files back as they were at a checkpoint. The current state is checkpointed first ("Before restore"),
	 * and the agent gets a note listing what changed, so it re-reads those files.
	 */
	async restore(checkpointId: string, paths: string[] | undefined, dryRun: boolean): Promise<FileChange[]> {
		if (dryRun) {
			const files = await this.checkpoints.changes(this.cwd, checkpointId);
			return paths ? files.filter((f) => paths.includes(f.path)) : files;
		}
		if (this.session.isStreaming) throw new EngineError("BUSY", "Stop the agent before restoring files.");
		const target = this.builder.checkpoints().find((c) => c.checkpointId === checkpointId);
		await this.takeCheckpoint(undefined, "Before restore");
		const files = await this.checkpoints.restore(this.cwd, checkpointId, paths);
		if (files.length > 0) {
			const where = target ? `“${target.label}”` : "an earlier checkpoint";
			const list = files.map((f) => `- ${f.path} (${f.status === "added" ? "removed again" : f.status === "deleted" ? "brought back" : "reverted"})`).join("\n");
			await this.session.sendCustomMessage({
				customType: "piopio.restore",
				content: `The user restored ${paths ? "some files" : "the project"} to ${where}. These files changed on disk; re-read them before editing:\n${list}`,
				display: true,
				details: { summary: `Restored ${files.length === 1 ? files[0]!.path : `${files.length} files`} to ${where}. The agent was told.` },
			});
		}
		return files;
	}

	private base(since: "session" | "turn"): string | undefined {
		const all = this.builder.checkpoints();
		return (since === "session" ? all[0] : all.at(-1))?.checkpointId;
	}

	private mapper!: SdkEventMapper;

	/**
	 * Rebuilds the timeline from the session (pi messages plus Piopio's checkpoint entries). Also after a
	 * compaction or a jump in the session tree, when the messages change under the live numbering.
	 */
	private rebuild(emit: boolean): void {
		const messages = this.session.messages as unknown as PiMessage[];
		this.builder.reset(sdkMessages(messages), (i) => SdkEventMapper.idOf(i), false);
		const thought = new Map<number, number>();
		for (const entry of this.session.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === THOUGHT_ENTRY) {
				const { at, ms } = entry.data as { at: number; ms: number };
				thought.set(at, ms);
				continue;
			}
			if (entry.type === "custom" && entry.customType === REVIEW_ENTRY) {
				const { callId, reason } = entry.data as { callId: string; reason: string };
				this.builder.toolReview(callId, reason, false);
				continue;
			}
			if (entry.type !== "custom" || entry.customType !== CHECKPOINT_ENTRY) continue;
			const { beforeCallId, ...item } = entry.data as CheckpointItem & { beforeCallId?: string };
			this.builder.checkpoint(item, beforeCallId ? `tool:${beforeCallId}` : this.builder.firstAfter(item.at), false);
		}
		messages.forEach((m, i) => {
			const ms = m.role === "assistant" ? thought.get(m.timestamp as number) : undefined;
			if (ms !== undefined) this.builder.setThinkingMs(SdkEventMapper.idOf(i), ms);
		});
		this.showTyped(false);
		this.builder.annotateBranches(this.versions(), false);
		this.builder.setState({ ...this.settings(), prompts: this.broker.list(), ...this.context(), usage: this.usage() });
		this.mapper = new SdkEventMapper(this.builder, messages.length);
		if (emit) {
			this.builder.flush();
			this.builder.resnapshot();
			this.emitter.emit(this.builder.flush());
		}
	}

	/** Keeps how long the answer that just ended thought, for when the session is opened again. */
	private keepThought(message: PiMessage): void {
		const item = this.builder.currentItems.findLast((i) => i.kind === "assistant");
		const at = message.timestamp as number | undefined;
		if (item?.kind === "assistant" && item.thinkingMs !== undefined && at !== undefined) {
			this.session.sessionManager.appendCustomEntry(THOUGHT_ENTRY, { at, ms: Math.round(item.thinkingMs) });
		}
	}

	planChanged(): void {
		this.builder.setState({ planMode: this.plan.active() });
		this.emitter.emit(this.builder.flush());
	}

	private attach(): void {
		this.contextBreakdown.observeRequests();
		this.rebuild(false);
		this.builder.flush();
		// Waiting on the user: the session shows "waiting for you" and an approval's tool card waits too.
		this.broker.onChange = (prompts, changed, added) => {
			if (changed.kind === "approval" && changed.callId) this.builder.toolStatus(changed.callId, added ? "pending_approval" : "running");
			const status = prompts.length > 0 ? "waiting_approval" : this.session.isStreaming ? "running" : this.builder.status === "waiting_approval" ? "running" : this.builder.status;
			this.builder.setState({ prompts, status });
			this.emitter.emit(this.builder.flush());
		};
		const record = recorder("pi-sdk", this.ref.id);
		this.unsubscribe = this.session.subscribe((event) => {
			record?.(event);
			if (event.type === "message_end" && event.message.role === "assistant") this.logRequest(event.message);
			this.mapper.apply(event as never);
			if (event.type === "tool_execution_end") this.callEnded(event.toolCallId, event.isError, event.result);
			if (event.type === "message_end" && event.message.role === "assistant") this.keepThought(event.message as unknown as PiMessage);
			if (event.type === "message_end" || event.type === "agent_settled" || (event.type === "message_start" && event.message.role === "assistant")) {
				this.builder.setState(this.context());
			}
			if (event.type === "message_end" || event.type === "tool_execution_end" || event.type === "agent_settled") this.syncUsage();
			if (event.type === "agent_settled" && this.pendingName) this.name(this.pendingName);
			// A new message of yours may stand beside an earlier version (an edit, a retry): refresh the switchers once
			// pi has written it (after its message_end).
			if ((event.type === "message_start" && (event as { message?: PiMessage }).message?.role !== "user") || event.type === "agent_settled") {
				this.showTyped(true);
				this.builder.annotateBranches(this.versions());
			}
			this.emitter.emit(this.builder.flush());
			// Compaction replaces older messages with a summary: renumber from the session.
			if (event.type === "compaction_end") this.rebuild(true);
		});
	}

	/**
	 * What the session has cost: pi's own stats, which count every entry of the session (also what a compaction
	 * summarized away, another branch of the tree, and the summaries themselves), plus what its subagents cost (their
	 * own sessions; the cost is on each `task` result). The timeline only holds the messages in view, so it can't say.
	 */
	private usage(): Usage {
		const stats = this.session.getSessionStats();
		let tasks = 0;
		for (const entry of this.session.sessionManager.getEntries()) {
			if (entry.type !== "message") continue;
			const m = entry.message as { role: string; toolName?: string; details?: { costUsd?: unknown } };
			if (m.role === "toolResult" && m.toolName === "task" && typeof m.details?.costUsd === "number") tasks += m.details.costUsd;
		}
		return { inputTokens: stats.tokens.input, outputTokens: stats.tokens.output, cacheReadTokens: stats.tokens.cacheRead, cacheWriteTokens: stats.tokens.cacheWrite, costUsd: stats.cost + tasks };
	}

	/** The total follows pi's stats (the builder's own sum only covers what it has seen). */
	/**
	 * One request's mix for the usage ledger (performance plan 2026-12, Wave 2): what pi prepared, with what the provider
	 * says it cost. An answer pi didn't prepare a request for (none pending) isn't logged. Never stops the turn.
	 */
	private logRequest(message: { provider?: string; model?: string; stopReason?: string; usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: { total?: number } } }): void {
		const prepared = this.contextBreakdown.takePrepared();
		if (!prepared || !message.usage) return;
		const u = message.usage;
		try {
			this.hub.ledger.recordRequest({
				at: prepared.at, source: this.ref.id, sourceKind: this.ref.kind, purpose: "turn",
				...(message.provider ? { provider: message.provider } : {}), ...(message.model ? { model: message.model } : {}),
				input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite,
				...(typeof u.cost?.total === "number" && u.cost.total > 0 ? { usd: u.cost.total } : {}),
				...(message.stopReason ? { stop: message.stopReason } : {}), messages: prepared.messages, groups: prepared.groups, tools: prepared.tools,
			});
		} catch {
			// A measurement: losing one row is fine.
		}
	}

	private syncUsage(): void {
		const usage = this.usage();
		const shown = this.builder.usage;
		if (JSON.stringify(usage) !== JSON.stringify(shown)) this.builder.setState({ usage });
	}

	/** The context meter (BR7): tokens in the model's context window. */
	private context(): Pick<SessionState, "context"> {
		const usage = this.session.getContextUsage();
		if (!usage) return { context: undefined };
		return { context: {
			tokens: usage.tokens,
			window: usage.contextWindow,
			...(usage.tokens === null ? {} : { breakdown: this.contextBreakdown.read(usage.tokens) }),
		} };
	}

	snapshot(): Snapshot {
		return this.builder.snapshot();
	}

	onEvents(listener: Parameters<Runtime["onEvents"]>[0]): () => void {
		return this.emitter.on(listener);
	}

	/** The project's other sessions (tools/history.ts), for `@conversation:<id>` mentions. */
	history?: HistoryBridge;

	/**
	 * `@conversation:<id>` (the composer's @ list): a bounded, read-only snapshot of that session goes into this one first,
	 * as a displayed note marked as background, and the mention reads as its title. Kept in the session file, so the
	 * model sees the same thing after a reload.
	 */
	private async expandReferences(text: string): Promise<string> {
		const ids = [...new Set([...text.matchAll(/@conversation:([A-Za-z0-9_-]+)/g)].map((m) => m[1]!))];
		if (ids.length === 0 || !this.history) return text;
		let out = text;
		for (const id of ids) {
			const c = await this.history.read(id, "user").catch(() => undefined);
			if (c && c !== "withheld") {
				await this.session.sendCustomMessage({ customType: "piopio.reference", content: formatConversation(id, c), display: true, details: { summary: `Included “${c.title}” as background` } }, { triggerTurn: false });
				out = out.replaceAll(`@conversation:${id}`, `“${c.title}” (the conversation included above)`);
			} else out = out.replaceAll(`@conversation:${id}`, `@conversation:${id} (not found in this project)`);
		}
		this.emitter.emit(this.builder.flush());
		return out;
	}

	async submit(raw: string, options: SubmitOptions) {
		await this.hub.ensureCredential(this.model.provider);
		// A chat's tools follow what's connected and turned off here (they can change between messages).
		if (this.chat) this.applyMode();
		const { text, attachments } = this.chat ? await this.chatReferences(raw) : { text: await this.expandReferences(raw), attachments: [] };
		let input = await this.inputOf(text, [...(options.attachments ?? []), ...attachments]);
		// A worktree's Setup still running (docs/spec/52 PJ7): the message waits for it, in the queue.
		if (this.setupGate) {
			if (options.whenBusy === "reject") throw new EngineError("BUSY", "The worktree's Setup is still running.");
			this.waiting.push(input);
			this.showWaiting();
			if (this.waiting.length === 1) {
				this.builder.system(`sys:${Date.now()}`, "info", `Waiting for Setup to finish before sending (${Math.round(SETUP_TIMEOUT_MS / 60_000)} minutes at most). It's in the terminal.`);
				this.emitter.emit(this.builder.flush());
				void this.setupGate.then(() => {
					if (this.waiting.length) this.waiting[0] = this.withSetupNote(this.waiting[0]!);
					this.sendWaiting();
				});
			}
			return { disposition: "queued" as const };
		}
		input = this.withSetupNote(input);
		if (this.session.isStreaming) {
			if (options.whenBusy === "reject") throw new EngineError("BUSY", "The session is busy.");
			// Without its note: pi would run a hidden message in the queue as a turn of its own. The words say who it's for.
			await this.queue(input, options.whenBusy === "steer" ? "steer" : "followUp");
			return { disposition: "queued" as const };
		}
		if (options.note) this.notes.set(text, options.note);
		// pi refuses a prompt while a compaction runs (the Compact button, or an extension's): it waits for it instead.
		if (this.session.isCompacting || this.waiting.length > 0) {
			if (options.whenBusy === "reject") throw new EngineError("BUSY", "The session is compacting.");
			this.waiting.push(input);
			this.showWaiting();
			if (this.waiting.length === 1) void this.session.waitForIdle().then(() => this.sendWaiting());
			return { disposition: "queued" as const };
		}
		this.start(input);
		return { disposition: "started" as const };
	}

	/**
	 * `@conversation:<id>` in a chat: each one goes with the message as a file framed as background (a CHAT chip), and the
	 * mention reads as its title, so an edit or a retry sends it again.
	 */
	private async chatReferences(text: string): Promise<{ text: string; attachments: NonNullable<SubmitOptions["attachments"]> }> {
		const ids = [...new Set([...text.matchAll(/@conversation:([A-Za-z0-9_-]+)/g)].map((m) => m[1]!))];
		if (ids.length === 0 || !this.history) return { text, attachments: [] };
		const attachments: NonNullable<SubmitOptions["attachments"]> = [];
		let out = text;
		for (const id of ids) {
			const c = await this.history.read(id, "user").catch(() => undefined);
			if (c && c !== "withheld") {
				attachments.push({ kind: "text", name: c.title, mimeType: CONVERSATION_MIME, text: formatConversation(id, c) });
				out = out.replaceAll(`@conversation:${id}`, `“${c.title}”`);
			} else out = out.replaceAll(`@conversation:${id}`, `@conversation:${id} (not found among your chats)`);
		}
		return { text: out, attachments };
	}

	/** The words alone, or with the files sent along (in the message itself: `sdkContent`). */
	private async inputOf(text: string, attachments: SubmitOptions["attachments"]): Promise<Input> {
		if (!attachments?.length) return text;
		if (attachments.some((a) => a.kind === "image")) {
			const model = (await this.hub.buildRuntime()).getModel(this.model.provider, this.model.id);
			if (model && !model.input.includes("image")) throw new EngineError("INVALID", `${model.name} can't read images. Pick a model with vision.`);
		}
		return sdkContent(text, attachments);
	}

	/** After a stop (docs/spec/58 PU6): what was queued joins the turn just started, as `sendWaiting`'s rest does. */
	async queueAfter(messages: readonly { text: string; mode: "steer" | "followUp" }[]): Promise<void> {
		for (const m of messages) await this.queue(m.text, m.mode);
	}

	private async queue(input: Input, mode: "steer" | "followUp"): Promise<void> {
		const [text, images] = typeof input === "string" ? [input, undefined] : [input.text, input.images];
		await (mode === "steer" ? this.session.steer(text, images) : this.session.followUp(text, images));
	}

	/**
	 * What the user sent while this turn runs and the model hasn't read yet, in order: their own words, not the notes
	 * that come as messages (`[Side]`, `[Task]`…). A side conversation can take over the work for them (docs/spec/24 SD4).
	 */
	queuedWords(): string[] {
		return [...this.session.getSteeringMessages(), ...this.session.getFollowUpMessages(), ...this.waiting.map(BuildRuntime.words)].filter((t) => !NOTE_PREFIX.test(t));
	}

	/**
	 * A copy of this conversation's active branch as a pi session of its own in `cwd` (docs/spec/24 §4 `copy`), for a side
	 * conversation that goes on from it. With `beforeCall`, the copy stops before the answer that made that call: the call
	 * has no result yet, and the copy goes on from what came before it.
	 */
	copyFor(cwd: string, sessionDir: string | undefined, beforeCall?: string): string {
		const file = this.session.sessionFile;
		if (!file) throw new EngineError("INVALID", "This conversation isn't saved yet.");
		const branch = this.session.sessionManager.getBranch();
		const at = beforeCall ? branch.findIndex((e) => e.type === "message" && ((e as { message?: PiMessage }).message?.content as { type?: string; id?: string }[] | undefined)?.some?.((c) => c.type === "toolCall" && c.id === beforeCall)) : -1;
		const leaf = at > 0 ? branch[at - 1] : at === 0 ? undefined : branch[branch.length - 1];
		if (!leaf) throw new EngineError("INVALID", "There's nothing in this conversation to copy yet.");
		// The active branch alone, next to this file (as Branch does), then moved to the new folder with pi's own fork.
		const cut = SessionManager.open(file, dirname(file)).createBranchedSession(leaf.id);
		if (!cut) throw new EngineError("INVALID", "Couldn't copy the conversation.");
		try {
			const copy = SessionManager.forkFrom(cut, cwd, sessionDir).getSessionFile();
			if (!copy) throw new EngineError("INVALID", "Couldn't copy the conversation.");
			return copy;
		} finally {
			rmSync(cut, { force: true });
		}
	}

	/** The command line a project's own command runs with in this session (project-commands.ts), once it's open. */
	projectCommand?: (command: string, cwd: string) => string;
	shellPath?: () => string;

	/** The session's background commands (05 TM4), where a worktree's Setup shows as a terminal tab. */
	get backgroundCommands(): ProcessManager | undefined {
		return this.processes;
	}

	/** A worktree's Setup until it ends (docs/spec/52 PJ7); then undefined. */
	private setupGate?: Promise<void>;
	/** The line the agent hears with its next message when Setup didn't go well. */
	private setupNote?: string;

	/**
	 * Setup in the worktree this session just made (docs/spec/52 PJ7): messages wait for it (it ends itself after 10
	 * minutes), then the first goes, with one line for the agent if it failed.
	 */
	holdForSetup(setup: Promise<SetupOutcome>, command?: string): void {
		const gate: Promise<void> = setup
			.catch((error: unknown): SetupOutcome => ({ ok: false, exit: null, lastLines: error instanceof Error ? error.message : String(error), timedOut: false, ms: 0, cloned: [] }))
			.then((outcome) => {
				this.setupNote = noteForSetup(outcome, command);
				if (this.waiting.length && outcome.skipped !== "none") {
					// Said here only while a message waits: before the first message the conversation stays empty.
					const s = Math.round(outcome.ms / 1000);
					this.builder.system(`sys:${Date.now()}`, outcome.ok ? "info" : "error", outcome.ok ? `Setup finished in ${s < 60 ? `${s} s` : `${Math.round(s / 60)} min`}.` : this.setupNote!.replace(/^\[Setup\] /, ""));
					this.emitter.emit(this.builder.flush());
				}
				if (this.setupGate === gate) this.setupGate = undefined;
			});
		this.setupGate = gate;
	}

	/** `input` with Setup's line for the agent after the words, once. */
	private withSetupNote(input: Input): Input {
		const note = this.setupNote;
		if (!note) return input;
		this.setupNote = undefined;
		return typeof input === "string" ? `${input}\n\n${note}` : { ...input, text: `${input.text}\n\n${note}` };
	}

	/** Messages sent during a compaction, in order; shown in the queue until it ends. */
	private waiting: Input[] = [];

	private static words(input: Input): string {
		return typeof input === "string" ? input : sdkUser([{ type: "text", text: input.text }, ...input.images]).text;
	}

	private showWaiting(): void {
		this.builder.setState({ queue: this.waiting.map((input, i) => queuedInput(`wait:${i}`, "followUp", BuildRuntime.words(input))) });
		this.emitter.emit(this.builder.flush());
	}

	private sendWaiting(): void {
		const [first, ...rest] = this.waiting.splice(0);
		this.showWaiting();
		if (first === undefined) return;
		this.start(first);
		// The run just started takes the rest as follow-ups, as if they had been sent while it ran.
		for (const input of rest) void this.queue(input, "followUp");
	}

	/** Who you named with @ in messages that haven't started yet, by their words (`SubmitOptions.note`). */
	private readonly notes = new Map<string, string>();
	takeNote(prompt: string): string | undefined {
		for (const [words, note] of this.notes) {
			if (!prompt.includes(words)) continue;
			this.notes.delete(words);
			return note;
		}
		return undefined;
	}

	private start(input: Input): void {
		if (typeof input === "string" && input.startsWith("/")) this.typed.push(input);
		// The run resolves when it settles; progress arrives through events.
		const run = typeof input === "string" ? this.session.prompt(input) : this.session.prompt(input.text, { images: input.images, expandPromptTemplates: false });
		run.catch((error: unknown) => {
			if (typeof input === "string" && this.typed.includes(input)) this.typed.splice(this.typed.lastIndexOf(input), 1);
			this.builder.system(`sys:${Date.now()}`, "error", error instanceof Error ? error.message : String(error));
			this.builder.setState({ status: "idle" });
			this.emitter.emit(this.builder.flush());
		});
	}

	/** Withdraws one queued message (`steer:<n>`, `follow:<n>`, or `wait:<n>` during a compaction). */
	async removeQueued(queueId: string): Promise<void> {
		const mine = (text: string) => {
			if (queuedNote(text)) throw new EngineError("INVALID", "That's a report, not a message of yours: it's read next.");
		};
		const [kind, n] = queueId.split(":");
		const i = Number(n);
		if (kind === "wait") {
			if (!(i >= 0 && i < this.waiting.length)) throw new EngineError("NOT_FOUND", "That message is no longer queued.");
			mine(BuildRuntime.words(this.waiting[i]!));
			this.waiting.splice(i, 1);
			this.showWaiting();
			return;
		}
		mine((kind === "steer" ? this.session.getSteeringMessages() : this.session.getFollowUpMessages())[i] ?? "");
		const { steering, followUp } = this.session.clearQueue();
		const list = kind === "steer" ? steering : followUp;
		const found = i >= 0 && i < list.length;
		if (found) list.splice(i, 1);
		await this.requeue(steering, followUp);
		if (!found) throw new EngineError("NOT_FOUND", "That message is no longer queued.");
	}

	/** Send now: a message that waits for the turn (`follow:<n>`) joins the ones pi reads at its next step. */
	async steerQueued(queueId: string): Promise<void> {
		const [kind, n] = queueId.split(":");
		const i = Number(n);
		if (kind !== "follow") throw new EngineError("INVALID", "Only a message waiting for the turn to end can go now.");
		const text = this.session.getFollowUpMessages()[i];
		if (text === undefined) throw new EngineError("NOT_FOUND", "That message is no longer queued.");
		if (queuedNote(text)) throw new EngineError("INVALID", "That's a report, not a message of yours: it's read next.");
		if (/^\s*\//.test(text)) throw new EngineError("INVALID", "Commands go after the turn.");
		const { steering, followUp } = this.session.clearQueue();
		const moved = followUp.splice(i, 1);
		await this.requeue([...steering, ...moved], followUp);
	}

	/**
	 * Takes a note back out of the queue before the model reads it: a `[Task]` result that `task_wait` collected
	 * while its note waited for the turn to end. A queued message that is only the note goes; one that holds it with
	 * other notes (a burst of reports is one message) keeps the others. "message" when a whole queued message went,
	 * "part" when others stay in it, undefined when it isn't queued any more (the model already has it).
	 */
	async withdrawQueued(note: string): Promise<"message" | "part" | undefined> {
		const cut = (t: string) => withoutNote(t, note);
		const w = this.waiting.findIndex((input) => typeof input === "string" && input.includes(note));
		if (w >= 0) {
			const rest = cut(this.waiting[w] as string);
			if (rest.trim()) this.waiting[w] = rest;
			else this.waiting.splice(w, 1);
			this.showWaiting();
			return rest.trim() ? "part" : "message";
		}
		const held = this.session.getFollowUpMessages().find((t) => t.includes(note));
		if (held === undefined) return undefined;
		const { steering, followUp } = this.session.clearQueue();
		await this.requeue(
			steering,
			followUp.map(cut).filter((t) => t.trim()),
		);
		return cut(held).trim() ? "part" : "message";
	}

	/** Queued messages back in order after clearQueue; if the run ended meanwhile, the first of them starts the next one. */
	private async requeue(steering: readonly string[], followUp: readonly string[]): Promise<void> {
		const rest: [string, "steer" | "followUp"][] = [...steering.map((t) => [t, "steer"] as [string, "steer"]), ...followUp.map((t) => [t, "followUp"] as [string, "followUp"])];
		for (const [text, mode] of rest) {
			if (this.session.isStreaming) await this.queue(text, mode);
			else this.start(text);
		}
	}

	/**
	 * Stop: pi's abort keeps queued messages for the next prompt, which would send them along with whatever the user
	 * writes next. Stop drops them and says which, so nothing goes out that the user didn't see go. Reports aren't the
	 * user's to lose: they stay as notes, read on the next turn.
	 */
	async abort(): Promise<void> {
		this.broker.cancelAll();
		const { steering, followUp } = this.session.clearQueue();
		const queued = [...this.waiting.splice(0).map(BuildRuntime.words), ...steering, ...followUp];
		const dropped = queued.filter((t) => !queuedNote(t));
		await this.session.abort();
		if (queued.length === 0) return;
		for (const text of queued) {
			const note = queuedNote(text);
			if (note) await this.sideNote(text, note);
		}
		const quote = (t: string) => `“${t.length > 80 ? `${t.slice(0, 79)}…` : t}”`;
		if (dropped.length) this.builder.system(`sys:${Date.now()}`, "info", `Stopped. Not sent: ${dropped.map(quote).join(", ")}`);
		this.builder.setState({ queue: [] });
		this.emitter.emit(this.builder.flush());
	}

	/**
	 * Context the model reads before the first message (docs/spec/18 §5, Continue in): a custom message in the pi
	 * session, shown in the transcript as one line (`summary`). It doesn't start a turn.
	 */
	/**
	 * A note this conversation reads on its next turn without starting one (a side conversation's report that
	 * shouldn't wake it, docs/spec/24 §5). It shows as a line with its summary.
	 */
	async sideNote(text: string, summary: string): Promise<void> {
		await this.session.sendCustomMessage({ customType: "piopio.side_note", content: [{ type: "text", text }], display: true, details: { summary } }, { triggerTurn: false });
		this.emitter.emit(this.builder.flush());
	}

	async seed(text: string, images: { type: "image"; data: string; mimeType: string }[], summary: string): Promise<void> {
		await this.session.sendCustomMessage({ customType: "piopio.continued", content: [{ type: "text", text }, ...images], display: true, details: { summary } }, { triggerTurn: false });
		this.emitter.emit(this.builder.flush());
	}

	/**
	 * The tools for the approval mode (docs/spec/18 §4): Read only drops bash, edit and write and adds the finders; any
	 * other mode brings them back. The web tools are on in every mode (the table in §4: "Reads, search, web"), so a
	 * quick lookup is a search, not the browser. Live: the next model request sees them (no reopen).
	 */
	applyMode(): void {
		if (this.chat) {
			const off = new Set([...CHAT_OFF, ...(this.chat.web() ? [] : ["web_search", "web_fetch"])]);
			// A connected app's tools only while one of its accounts is on here (as a chat always offered them).
			const apps = this.connectors;
			const appOff = (id: string) => this.toolsOff?.().includes(`connector:${id}`) ?? false;
			const calendars = apps ? apps.calendars("chat", appOff).length > 0 : false;
			const mailboxes = apps ? apps.mailboxes("chat", appOff).length > 0 : false;
			const wanted = (name: string) => !off.has(name) && (!name.startsWith("calendar_") || calendars) && (!name.startsWith("mail_") || mailboxes);
			// Deferred tools (an app's many tools) wait for tool_search; the ones it already loaded here stay.
			const loaded = new Set(this.session.getActiveToolNames());
			const offered = (t: { name: string; exposure?: string }) => (t.exposure === "deferred" || t.exposure === "hidden" ? loaded.has(t.name) : wanted(t.name));
			this.session.setActiveToolsByName(this.session.getAllTools().filter(offered).map((t) => t.name));
			return;
		}
		const readOnly = this.approvalMode() === "read_only";
		const known = new Set(this.session.getAllTools().map((t) => t.name));
		const active = new Set(this.session.getActiveToolNames());
		if (readOnly) for (const name of READ_ONLY_OFF) active.delete(name);
		for (const name of [...(readOnly ? READ_ONLY_ON : READ_ONLY_OFF), ...WEB_TOOLS]) if (known.has(name)) active.add(name);
		for (const name of NOT_HERE()) active.delete(name);
		this.session.setActiveToolsByName([...active].filter((name) => (this.allowedTools?.(name) ?? true) && !(this.deniedTools?.(name) ?? false)));
	}

	/** What the session state says about its settings: a chat's (model, thinking, web), or a folder conversation's. */
	private settings() {
		// A chat says "default" until you pick a level, as chats always did.
		if (this.chat) return { model: this.model, thinking: this.thinkingChosen ?? "default", tools: { web: this.chat.web() } };
		return { model: this.model, thinking: this.session.thinkingLevel, approvalMode: this.approvalMode(), planMode: this.plan.active() };
	}

	async configure(change: { model?: ModelRef; thinking?: string; approvalMode?: ApprovalMode; planMode?: boolean; web?: boolean }): Promise<void> {
		if (change.planMode !== undefined && !this.chat) this.plan.setActive(change.planMode);
		if (change.web !== undefined && this.chat) this.chat.setWeb(change.web);
		if (change.approvalMode || change.web !== undefined) this.applyMode();
		if (change.model) {
			const model = (await this.hub.buildRuntime()).getModel(change.model.provider, change.model.id);
			if (!model) throw new EngineError("INVALID", `Unknown model ${change.model.provider}/${change.model.id}`);
			await this.session.setModel(model);
			this.model = change.model;
		}
		// "default" (a chat's menu): the level pi starts with.
		if (change.thinking) {
			this.thinkingChosen = change.thinking === "default" ? undefined : change.thinking;
			if (change.thinking !== "default") this.session.setThinkingLevel(change.thinking as never);
		}
		this.builder.setState({ ...this.settings(), ...this.context() });
		this.emitter.emit(this.builder.flush());
	}

	// ── Composer and tree (docs/spec/05-build BR5, BR6) ─────────────────────

	/** pi prompt templates, skills and extension commands, for `/`. */
	commands(): { name: string; description: string; kind: "template" | "skill" | "extension"; hint?: string; source?: string }[] {
		const templates = this.session.promptTemplates.map((t) => ({ name: t.name, description: t.description, kind: "template" as const, ...(t.argumentHint ? { hint: t.argumentHint } : {}) }));
		const skills = this.session.resourceLoader.getSkills().skills.map((s) => ({ name: `skill:${s.name}`, description: s.description, kind: "skill" as const, source: skillSource(s) }));
		const extensions = this.session.extensionRunner.getRegisteredCommands().map((c) => ({ name: c.invocationName, description: (c as { description?: string }).description ?? "", kind: "extension" as const }));
		return [...templates, ...skills, ...extensions].sort((a, b) => a.name.localeCompare(b.name));
	}

	/** Your messages in pi's session tree; `depth` grows at each branch point. */
	tree(): { entryId: string; text: string; at: string; depth: number; current: boolean; branches: number }[] {
		const onPath = new Set(this.session.sessionManager.getBranch().map((e) => e.id));
		const out: { entryId: string; text: string; at: string; depth: number; current: boolean; branches: number }[] = [];
		type Node = ReturnType<AgentSession["sessionManager"]["getTree"]>[number];
		const walk = (nodes: readonly Node[], depth: number) => {
			const nested = nodes.length > 1 ? depth + 1 : depth;
			for (const node of nodes) {
				const entry = node.entry as { id: string; type: string; timestamp?: string; message?: PiMessage };
				if (entry.type === "message" && entry.message?.role === "user") {
					const text = contentText((entry.message as { content: string | PiContentBlock[] }).content).replace(/\s+/g, " ").trim();
					out.push({ entryId: entry.id, text: text.slice(0, 140), at: entry.timestamp ?? "", depth: nested, current: onPath.has(entry.id), branches: node.children.length });
				}
				walk(node.children, nested);
			}
		};
		walk(this.session.sessionManager.getTree(), 0);
		return out;
	}

	/** Moves to another point of the tree (pi's /tree). Returns the message's text when it's one of yours. */
	async navigate(entryId: string): Promise<{ editorText?: string }> {
		if (this.session.isStreaming) throw new EngineError("BUSY", "Stop the agent before moving in the tree.");
		const result = await this.session.navigateTree(entryId);
		this.rebuild(true);
		return result.editorText ? { editorText: result.editorText } : {};
	}

	// ── Rewind, retry, fork (docs/design chat v3, 14a–14b) ─────────────────

	/** The user message an item belongs to: itself, or the message that started its turn. */
	private turnOf(itemId: string): { index: number; items: Snapshot["items"] } {
		const items = this.builder.snapshot().items;
		let index = items.findIndex((i) => i.id === itemId || (i.kind === "tool" && `steps:${i.id}` === itemId));
		while (index >= 0 && items[index]!.kind !== "user") index--;
		if (index < 0) throw new EngineError("NOT_FOUND", "That message isn't in this session anymore.");
		return { index, items };
	}

	/**
	 * The pi entry of the user message at `index`: counted from the end, which compaction doesn't disturb (it only
	 * folds older messages into a summary).
	 */
	private userEntry(items: Snapshot["items"], index: number): string {
		const fromEnd = items.slice(index + 1).filter((i) => i.kind === "user").length;
		const entries = this.session.sessionManager.getBranch().filter((e) => e.type === "message" && (e as { message?: PiMessage }).message?.role === "user");
		const entry = entries[entries.length - 1 - fromEnd];
		if (!entry) throw new EngineError("NOT_FOUND", "That message isn't in this session anymore.");
		return entry.id;
	}

	/**
	 * Back to just before one of your messages. With `files`, the project goes back to the first checkpoint after it
	 * (saved before that turn changed anything), after checkpointing the current state. The message's text comes back
	 * for the composer. `dryRun` says which files would change and how many turns go.
	 */
	async rewind(itemId: string, files: boolean, dryRun: boolean): Promise<{ files: FileChange[]; turns: number; editorText?: string }> {
		const { index, items } = this.turnOf(itemId);
		const turns = items.slice(index).filter((i) => i.kind === "user").length;
		const checkpoint = items.slice(index + 1).find((i): i is CheckpointItem => i.kind === "checkpoint");
		const changed = files && checkpoint ? await this.checkpoints.changes(this.cwd, checkpoint.checkpointId) : [];
		if (dryRun) return { files: changed, turns };
		if (this.session.isStreaming) throw new EngineError("BUSY", "Stop the agent before rewinding.");
		const entryId = this.userEntry(items, index);
		if (checkpoint && changed.length > 0) {
			await this.takeCheckpoint(undefined, "Before rewind");
			await this.checkpoints.restore(this.cwd, checkpoint.checkpointId);
		}
		const result = await this.session.navigateTree(entryId);
		this.rebuild(true);
		return { files: changed, turns, ...(result.editorText ? { editorText: result.editorText } : {}) };
	}

	// ── Versions of a message (a chat's ‹ 1 / 2 ›; pi's session tree) ───────

	/** Retry: the turn's message again, as it was sent (its files too), as a new version beside it (files stay as they are). */
	async regenerate(itemId: string): Promise<void> {
		await this.again(itemId, sdkAsSent);
	}

	/** Your message with new words (its files stay): a new version beside the old one, answered again. */
	async edit(itemId: string, text: string): Promise<void> {
		await this.again(itemId, (content) => sdkWithWords(content, text));
	}

	private async again(itemId: string, change: (content: string | ContentBlock[]) => Input): Promise<void> {
		if (this.session.isStreaming) throw new EngineError("BUSY", "Stop the agent before asking again.");
		const { index, items } = this.turnOf(itemId);
		const entryId = this.userEntry(items, index);
		const entry = this.session.sessionManager.getEntry(entryId) as { message?: { content?: string | ContentBlock[] } } | undefined;
		const content = entry?.message?.content ?? "";
		await this.session.navigateTree(entryId);
		this.rebuild(true);
		this.start(change(content));
	}

	/** Shows another version (`BranchInfo.previous` / `next`: the newest end of that version). */
	async switchBranch(branch: string): Promise<void> {
		if (this.session.isStreaming) throw new EngineError("BUSY", "Stop the agent before switching versions.");
		if (!this.session.sessionManager.getEntry(branch)) throw new EngineError("NOT_FOUND", `No version ${branch}`);
		await this.session.navigateTree(branch);
		this.rebuild(true);
	}

	/** Your messages on the path, oldest first, with the user items they show as (matched from the end: compaction). */
	private userPath(): { entry: TreeEntry; itemId: string }[] {
		const onPath = (this.session.sessionManager.getBranch() as unknown as TreeEntry[]).filter(isUserEntry);
		const items = this.builder.currentItems.filter((i) => i.kind === "user");
		return onPath.flatMap((entry, k) => {
			const item = items[items.length - onPath.length + k];
			return item ? [{ entry, itemId: item.id }] : [];
		});
	}

	/** `/commands` sent and not yet written down (in order): each one belongs to the next message of yours pi writes. */
	private readonly typed: string[] = [];

	/** Messages that were a `/command`: noted once pi has written them, and shown as typed. */
	private showTyped(emit: boolean): void {
		const sm = this.session.sessionManager;
		const branch = sm.getBranch() as unknown as TreeEntry[];
		const noted = new Map(branch.flatMap((e) => (e.type === "custom" && e.customType === TYPED_ENTRY ? [[(e.data as { entryId: string }).entryId, (e.data as { text: string }).text] as const] : [])));
		if (this.typed.length) {
			const last = [...branch].reverse().find(isUserEntry);
			if (last && !noted.has(last.id)) {
				const text = this.typed.shift()!;
				sm.appendCustomEntry(TYPED_ENTRY, { text, entryId: last.id });
				noted.set(last.id, text);
			}
		}
		for (const { entry, itemId } of this.userPath()) {
			const typed = noted.get(entry.id);
			if (typed) this.builder.setUserText(itemId, typed, emit);
		}
	}

	/** For each message of yours with other versions (the same place in the tree): which one this is, and its neighbours. */
	private versions(): Map<string, BranchInfo> {
		const sm = this.session.sessionManager;
		type Entry = TreeEntry;
		const isUser = isUserEntry;
		// One pass over the session: pi's getChildren scans every entry per call, which made this O(messages × entries).
		const children = childrenIndex(sm.getEntries() as unknown as Entry[]);
		// Where versions part: the first entry above that isn't a note (a typed command, a model change), and what follows it.
		const forkPoint = (e: Entry): string | null => {
			let id = e.parentId;
			while (id) {
				const parent = sm.getEntry(id) as unknown as Entry | undefined;
				if (!parent || !isNote(parent)) break;
				id = parent.parentId;
			}
			return id;
		};
		const versionsAt = (id: string | null): Entry[] => children(id).flatMap((c) => (isNote(c) ? versionsAt(c.id) : isUser(c) ? [c] : []));
		const newest = (id: string): string => {
			for (;;) {
				const kids = children(id);
				if (kids.length === 0) return id;
				id = kids.reduce((a, b) => (b.timestamp > a.timestamp ? b : a)).id;
			}
		};
		const out = new Map<string, BranchInfo>();
		for (const { entry, itemId } of this.userPath()) {
			const around = versionsAt(forkPoint(entry));
			if (around.length < 2) continue;
			around.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
			const i = around.findIndex((e) => e.id === entry.id);
			out.set(itemId, { index: i, count: around.length, ...(i > 0 ? { previous: newest(around[i - 1]!.id) } : {}), ...(i < around.length - 1 ? { next: newest(around[i + 1]!.id) } : {}) });
		}
		return out;
	}

	/** Fork from here: a new pi session file with the conversation up to the end of this item's turn. */
	forkFile(itemId: string): string {
		const { index, items } = this.turnOf(itemId);
		const branch = this.session.sessionManager.getBranch();
		const start = branch.findIndex((e) => e.id === this.userEntry(items, index));
		const next = branch.findIndex((e, i) => i > start && e.type === "message" && (e as { message?: PiMessage }).message?.role === "user");
		const leaf = branch[next > 0 ? next - 1 : branch.length - 1];
		const file = this.session.sessionFile;
		if (!leaf || !file) throw new EngineError("INVALID", "This session isn't saved yet.");
		// A second manager on the same file, so the open session keeps writing to its own.
		const path = SessionManager.open(file, dirname(file)).createBranchedSession(leaf.id);
		if (!path) throw new EngineError("INVALID", "Couldn't create the new session.");
		return path;
	}

	/** Reads pi's resources again (a package was installed, turned off or removed), as pi's /reload does; not mid-run. */
	async reloadResources(): Promise<void> {
		if (this.session.isStreaming || this.session.isCompacting) return;
		await this.session.reload();
		this.applyMode();
	}

	async compact(): Promise<void> {
		if (this.session.isStreaming) throw new EngineError("BUSY", "Wait for the agent to finish before compacting.");
		await this.session.compact();
		this.rebuild(true);
	}

	/** The session's background commands (05-build §9 TM4): listed in its state as they start and end. */
	private processes?: ProcessManager;

	useProcesses(processes: ProcessManager): void {
		this.processes = processes;
		processes.onChange = (list: BackgroundProcess[]) => {
			this.builder.setState({ processes: list });
			this.emitter.emit(this.builder.flush());
		};
	}

	/** The background commands still running (a hand-off says so to the side conversation, docs/spec/24 SD4). */
	runningProcesses(): BackgroundProcess[] {
		return this.processes?.list().filter((p) => p.status === "running") ?? [];
	}

	/** Ports this session's background commands serve on (the project preview, docs/spec/22 §6). */
	previewPorts(): Promise<number[]> {
		return this.processes?.ports() ?? Promise.resolve([]);
	}

	processOutput(id: string, since = 0) {
		if (!this.processes) throw new EngineError("INVALID", "This session has no background commands.");
		try {
			const r = this.processes.output(id, { since, markRead: false });
			return { text: r.text, next: r.next, process: r.process };
		} catch (error) {
			throw new EngineError("NOT_FOUND", (error as Error).message);
		}
	}

	async processStop(id: string) {
		if (!this.processes) throw new EngineError("INVALID", "This session has no background commands.");
		try {
			return { process: await this.processes.stop(id) };
		} catch (error) {
			throw new EngineError("NOT_FOUND", (error as Error).message);
		}
	}

	/** Stops the filtered network's proxy, if it started. */
	closeNetwork?: () => void;

	async close(): Promise<void> {
		this.closeNetwork?.();
		this.broker.cancelAll();
		this.unsubscribe?.();
		await this.processes?.stopAll();
		this.session.dispose();
	}
}

/** The notes file New project makes (projects.ts). */
export const NOTES_FILE = "NOTES.md";

/** About 1,500 tokens of notes in every turn; the rest is in the file. */
const MAX_NOTES = 6_000;

/**
 * A project's shared notes (docs/spec/18 CF4): when the folder has a NOTES.md, every turn reads it, and the model is
 * asked to add what later conversations need. A plain file: the user reads and edits it in Finder or any editor.
 */
export function notesExtension(cwd: string, workshop?: WorkshopProjects): ExtensionFactory {
	return (pi) => {
		const show = (event: unknown, text: string | undefined): undefined => {
			const notes = text?.trim();
			if (notes === undefined) return undefined;
			const shown = notes.length > MAX_NOTES ? `${notes.slice(0, MAX_NOTES)}\n\n[… the rest is in ${NOTES_FILE}]` : notes;
			promptSection(event as PromptEvent, "project-notes", `This project keeps shared notes in ${NOTES_FILE}, read by every conversation here. When something comes up that later conversations will need (a decision, a number, a date, a preference), add it to ${NOTES_FILE} as one short line, if you can edit files. The notes now:\n\n${shown}`);
			return undefined;
		};
		// Only the project's own file: not one a symlink takes elsewhere, nor a credential (readProjectFile). In the
		// workshop, what its user may read.
		if (workshop) pi.on("before_agent_start", async (event) => show(event, await readWorkshopNotes(workshop, cwd, NOTES_FILE)));
		else pi.on("before_agent_start", (event) => show(event, readProjectFile(cwd, NOTES_FILE, 64 * 1024)));
	};
}

/** The coding agents you named with @ in the message that starts the run (docs/spec/60 HW3): kept with it, not shown. */
function handNoteExtension(runtime: () => BuildRuntime | undefined): ExtensionFactory {
	return (pi) => {
		pi.on("before_agent_start", (event) => {
			const content = event.messageType === "user" ? runtime()?.takeNote(event.prompt) : undefined;
			return content ? { message: { customType: MENTION_ENTRY, display: false, content } } : undefined;
		});
	};
}

/**
 * Folders linked to the project (docs/spec/18 §18): every turn, the model is told where they are and whether it may
 * change them. Read is allowed anywhere already; writing to a read-only one asks, as anywhere outside the project.
 */
export function linkedFoldersExtension(folders: () => readonly { path: string; edit: boolean }[]): ExtensionFactory {
	return (pi) => {
		pi.on("before_agent_start", (event) => {
			const list = folders();
			if (!list.length) return undefined;
			const lines = list.map((f) => `- ${f.path} (${f.edit ? "part of the project: you may change files here, under the same permissions" : "read only: read and search it, but don't change anything there"})`);
			promptSection(event as unknown as PromptEvent, "linked-folders", `Besides its own folder, this project uses these folders on the Mac. Use their absolute paths; look in them when the task concerns what they hold:\n${lines.join("\n")}`);
			return undefined;
		});
	};
}

/**
 * MCP servers a session turned off (docs/design/session-panel, step 3). pi connects the servers from mcp.json for every
 * session, so their tools are refused here instead, through pi's tool pipeline (codemode scripts included), and the
 * model is told which servers are off. Turning a server back on takes effect with the next call.
 */
/** An entry of pi's session tree, as Piopio reads it. */
type TreeEntry = { id: string; parentId: string | null; type: string; timestamp: string; customType?: string; data?: unknown; message?: PiMessage };

const isUserEntry = (e: TreeEntry) => e.type === "message" && e.message?.role === "user";

/** Entries that aren't part of the conversation: Piopio's notes, pi's model and thinking changes, labels. */
const isNote = (e: TreeEntry | undefined) => !!e && (e.message?.role === "system" || !["message", "custom_message", "compaction", "branch_summary"].includes(e.type));

/**
 * The children of each entry, built in one pass: what pi's `getChildren(id)` gives (in session order), and for `null`
 * the roots as pi's `getTree()` counts them (no parent, its own parent, or a parent that isn't in the session; an
 * orphan is also listed under its missing parent, as `getChildren` would). An entry is never its own child.
 * pi's `getChildren` scans the whole session on each call; asked once per message of yours, that was quadratic.
 */
export function childrenIndex<E extends { id: string; parentId: string | null }>(entries: readonly E[]): (id: string | null) => E[] {
	const ids = new Set(entries.map((e) => e.id));
	const byParent = new Map<string | null, E[]>();
	const add = (parent: string | null, e: E) => {
		const list = byParent.get(parent);
		if (list) list.push(e);
		else byParent.set(parent, [e]);
	};
	for (const e of entries) {
		if (e.parentId === null || e.parentId === e.id) add(null, e);
		else {
			if (!ids.has(e.parentId)) add(null, e);
			add(e.parentId, e);
		}
	}
	return (id) => byParent.get(id) ?? [];
}

/** The pi CLI's MCP servers, and codemode / tool search through which their tools are reached. */
function piBuiltins() {
	return [
		{ name: "codemode", factory: createCodemodeExtension(), replaceable: true, builtin: true },
		{ name: "tool-search", factory: createToolSearchExtension(), replaceable: true, builtin: true },
		{ name: "mcp", factory: createMcpExtension(), replaceable: true, builtin: true },
	];
}

/**
 * pi's tools a chat doesn't get: it has no folder of the user's to look in, and runs no commands. `read` stays, for
 * skills; `write` and `edit` stay for the files it makes for you, in its own folder only (`chatFilesOnly`).
 */
const CHAT_OFF = ["bash", "powershell", "grep", "find", "ls"];

/** `ask_user` and `notify_user`: a question waits on the session's question card, a notice is a note in the transcript. */
function notifyBridge(o: BuildOpenOptions, broker: PromptBroker, runtime: () => BuildRuntime | undefined) {
	return {
		ask: async (question: Question, signal: AbortSignal | undefined) => {
			const response = await broker.ask({ kind: "question", title: question.question, callId: question.callId, ...(question.options ? { options: question.options } : {}) }, signal);
			return response?.choice ?? response?.text;
		},
		notify: (message: string) => {
			runtime()?.note("info", message);
			o.onAttention?.("notify", message);
		},
		report: (problem: string) => {
			runtime()?.note("warn", `Reported a problem: ${problem}`);
			if (o.onProblem) o.onProblem(problem);
			else o.onAttention?.("notify", `Reported a problem: ${problem}`);
		},
	};
}

/** Making an app asks with what it reads, when it refreshes and where it's saved (docs/spec/35 §17). */
function makeAppAsk(args: Record<string, unknown>): ApprovalAsk {
	const card = (args.card ?? {}) as { title?: string; reads?: string[]; refresh?: string; where?: string };
	const title = card.title ?? String(args.title ?? "App");
	const rows = [
		{ label: "Reads", value: (card.reads ?? []).join(", ") },
		{ label: "Refreshes", value: card.refresh ?? "" },
		{ label: "Saved in", value: card.where ?? "" },
	].filter((r) => r.value);
	return { question: `Make an app, **${title}**?`, done: `Made **${title}**`, notDone: `Didn't make **${title}**`, verb: "Make app", ...(rows.length ? { rows } : {}) };
}

/** A chat's extensions (ChatProfile): its prompt and tools, and cards in the transcript where Build would ask. */
function chatFactories(o: BuildOpenOptions, broker: PromptBroker, runtime: () => BuildRuntime | undefined) {
	const card = (callId: string, signal: AbortSignal | undefined) => (request: { tool: string; title: string; args: Record<string, unknown>; always: string; ask?: ApprovalAsk }) => runtime()!.approvalCard(callId, signal, request);
	return [
		...piBuiltins(),
		chatPromptExtension(o.chat!.web),
		...(o.toolsOff ? [mcpOffExtension(o.toolsOff)] : []),
		// Before the read limits, so they see where a file the user sent really is (and let it be read).
		...(o.attachments ? [attachmentReadExtension(o.cwd, o.attachments)] : []),
		skillsOnlyRead(o.cwd, () => [...(o.attachments ? [o.attachments] : []), ...(runtime()?.skillDirs() ?? [])]),
		chatFilesOnly(o.cwd),
		// The files it made, as cards to open or save (as Claude.ai's present_files).
		presentExtension(),
		...(o.browser ? [codingBrowserExtension(o.browser, (callId, signal) => (request) => card(callId, signal)({ ...request, always: `Always allow ${request.site}` }))] : []),
		...(o.computer
			? [
					codingComputerExtension(o.computer, (callId, signal) => async (request) => {
						const answer = await card(callId, signal)({ tool: request.tool, title: request.title, args: request.args, always: request.canAlways ? "Always" : "", ask: request.words });
						return { ...answer, ...(answer.always && !request.canAlways ? { always: false } : {}) };
					}, { acting: Boolean(o.computerActs), steps: o.computerSteps ?? (() => DEFAULT_STEPS), ...(o.computerEnabled ? { enabled: o.computerEnabled } : {}) }),
				]
			: []),
		guardsExtension(),
		chatProfileExtension(o.hub, { ...o.webOptions, scope: o.ref.id }, () => false),
		codingVisualsExtension(o.visuals),
		...(o.comments ? [commentsExtension(o.comments)] : []),
		...(o.apps ? [codingAppsExtension(o.apps.service, o.apps.where, (callId, signal) => (request) => card(callId, signal)({ ...request, always: "", ask: makeAppAsk(request.args) }))] : []),
		...(o.images ? [imagesExtension(o.images)] : []),
		// Questions for the user get the question card, as in Build, not a form drawn with show_visual.
		notifyExtension(notifyBridge(o, broker, runtime)),
		...(o.runBudget ? [runBudgetExtension(o.runBudget)] : []),
		...(o.connectors
			? [
					codingConnectorsExtension(
						o.connectors,
						(callId, signal) => (request) => {
							const label = o.connectors!.definition(request.connector)?.name ?? request.connector;
							const what = o.connectors!.groupFor(request.connector, request.tool)?.label;
							const always = what ? `“${what}” in ${label} won't ask again` : `${label} won't ask again for this`;
							return card(callId, signal)({ tool: request.tool, title: request.title, args: request.args, always: request.canAllowAlways ? (request.alwaysLabel ?? always) : "", ...(request.ask ? { ask: request.ask } : {}) });
						},
						(id) => o.toolsOff?.().includes(`connector:${id}`) ?? false,
					),
				]
			: []),
		// Off in Settings › Memory: no tools (docs/spec/14 M4); @conversation still works.
		...(o.history && !o.history.off() ? [historySdkExtension(o.history)] : []),
		// This conversation's own earlier turns, once a compaction summarized them (roadmap HL6): not a Settings › Memory switch.
		earlierExtension(o.earlier),
		// /learn (docs/spec/14 M5): in a chat, facts about you and skills.
		...(o.learn ? [learnSdkExtension(o.learn)] : []),
		...(o.waiting ? [waitingExtension(o.waiting)] : []),
		// No side conversations in a chat (2026-12-12): a coding pattern, and its rules cost every request.
		...(o.automations ? [automationsExtension(o.automations)] : []),
		...(o.factories ? [factoriesExtension(o.factories)] : []),
		// /goal: it keeps going on its own until the goal is met (docs/spec/32 CM4), bounded as in Build.
		goalExtension(o.goal),
		...(o.chat!.extensions ?? []),
		// After every extension with a deferred tool: tool_search on, and the list of what waits for it.
		deferredToolsExtension(),
		// Last: pi's tools list and rules for the chat's preamble, from the tools the others turned on.
		promptToolsExtension(),
	];
}

/** Where `path` (absolute, or in the chat's folder) really is: symlinks resolved as far as they exist. */
function chatPath(cwd: string, path: string): string {
	const logical = resolve(cwd, path);
	// A new file doesn't exist yet: resolve its nearest existing folder (the chat's folder, under a /var → /private/var link).
	for (let dir = logical, rest = ""; ; rest = rest ? join(basename(dir), rest) : basename(dir), dir = dirname(dir)) {
		if (existsSync(dir)) return rest ? join(realpathSync(dir), rest) : realpathSync(dir);
		if (dirname(dir) === dir) return logical;
	}
}

/**
 * A file another chat made (`<scratch>/<other id>/<path>`), as this chat's copy of it when there is one: a branch
 * copies the folder, and the source chat (and its folder) may be deleted later.
 */
export function chatRelocate(cwd: string): (path: string) => string {
	const scratch = dirname(resolve(cwd));
	return (path) => {
		if (!path.startsWith(`${scratch}/`) || insideDir(path, resolve(cwd))) return path;
		const rest = path.slice(scratch.length + 1).split("/").slice(1).join("/");
		const copy = join(cwd, rest);
		return rest && existsSync(copy) ? copy : path;
	};
}

const insideDir = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

/**
 * `write` and `edit` in a chat: inside its own folder only (the engine's scratch folder for it, which goes with the
 * chat). That's where the files it makes for you live; the user's own files stay out of reach, as before.
 */
function chatFilesOnly(cwd: string): ExtensionFactory {
	return (pi) => {
		pi.on("tool_call", (event) => {
			if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
			const raw = String((event.input as { path?: unknown }).path ?? "");
			const own = chatPath(cwd, ".");
			return raw && openedPaths(raw, cwd).every((p) => insideDir(chatPath(cwd, p), own))
				? undefined
				: { block: true, reason: "In a conversation without a project, files go in this conversation's own folder: use a plain file name, like report.md." };
		});
	};
}

/** `read` in a chat: a skill's files, the files it made in its own folder, and the files the user sent (pi lists the skills for the model to read). */
function skillsOnlyRead(cwd: string, dirs: () => readonly string[]): ExtensionFactory {
	return (pi) => {
		pi.on("tool_call", (event) => {
			if (event.toolName !== "read") return undefined;
			const raw = String((event.input as { path?: unknown }).path ?? "");
			const own = chatPath(cwd, ".");
			// Each place pi may open for this path (`file://`, other spellings), not only the one it reads like.
			const allowed = (p: string) => insideDir(chatPath(cwd, p), own) || dirs().some((d) => insideDir(resolve(p), d));
			return raw && openedPaths(raw, cwd).every(allowed) ? undefined : { block: true, reason: "In a conversation without a project, read opens a skill's files, the files you made here and the files the user sent only." };
		});
	};
}

function mcpOffExtension(toolsOff: () => string[]): ExtensionFactory {
	const servers = () => toolsOff().flatMap((t) => (t.startsWith("mcp:") ? [t.slice(4)] : []));
	return (pi) => {
		pi.on("before_agent_start", (event) => {
			const off = servers();
			promptSection(event as unknown as PromptEvent, "mcp-off", off.length ? `These MCP servers are turned off in this conversation, so don't use their tools: ${off.join(", ")}.` : undefined);
			return undefined;
		});
		pi.on("tool_call", (event) => {
			const hit = servers().find((s) => event.toolName.startsWith(`mcp__${s}__`) || event.toolName.startsWith(`mcp__${s.replace(/[^A-Za-z0-9_]/g, "_")}__`));
			return hit ? { block: true, reason: `The MCP server “${hit}” is turned off in this conversation. The user can turn it back on in the composer's + menu.` } : undefined;
		});
	};
}

/** A custom subagent's part of the system prompt (PAR12): who it is, then its definition's instructions. */
export function subagentPrompt(agent: { name: string; instructions: string }): string {
	return `You are working as the subagent "${agent.name}": another conversation handed you this task. Follow these instructions from its definition:\n\n${agent.instructions.trim()}`;
}

/** Whether a tool's name is on a list of names or patterns (`*` matches any characters), as pi's `tools` reads it. */
export function toolMatcher(patterns: readonly string[]): (name: string) => boolean {
	const res = patterns.map((p) => new RegExp(`^${p.trim().split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`));
	return (name) => res.some((r) => r.test(name));
}
