/**
 * Coding agents that run a whole conversation (docs/spec/31): the user's own Claude Code, signed in with their own plan,
 * driven through the Claude Agent SDK. This file finds it and describes it (version, sign-in, plan, models) for
 * Settings › Models and the model picker, and asks it one-off questions (titles, follow-ups: CA5). The conversation
 * itself runs in `runtimes/claude-code.ts`.
 */
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { ModelInfo, ModelRef, PlanWindow, ProviderInfo } from "@piopio/protocol";
import { fullWindow, windowsFromRateLimit, windowsFromUsage } from "./plan-windows.js";
import { fakeClaudeQuery } from "./runtimes/claude-code-fake.js";
import { acpSpec } from "./acp.js";
import { installFolders } from "./command-path.js";

/**
 * The agents a `task` can go to (docs/spec/31 CA14), by the name the model gives: each runs as a task conversation on
 * that agent's runtime, as a conversation on it does (same transcript, approvals in the tray, resumable).
 */
export type ExternalAgent = "claude" | "codex" | "antigravity";
export const EXTERNAL_AGENTS: readonly ExternalAgent[] = ["claude", "codex", "antigravity"];
export const AGENT_NAMES: Record<ExternalAgent, string> = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };
/** The provider each runs under in the model list. */
export const AGENT_PROVIDERS: Record<ExternalAgent, string> = { claude: "claude-code", codex: "codex-cli", antigravity: "antigravity-cli" };
/** The coding agent a person or a model means by "Codex", "claude" or "Claude Code". */
export function codingAgentCalled(name: string): ExternalAgent | undefined {
	const said = name.trim().replace(/^@/, "").toLowerCase();
	return (Object.keys(AGENT_NAMES) as ExternalAgent[]).find((a) => a === said || AGENT_NAMES[a].toLowerCase() === said);
}

export const isExternalAgent = (name: string | undefined): name is ExternalAgent => EXTERNAL_AGENTS.includes(name as ExternalAgent);
/** The agent whose models `provider` lists, if it's one a task can go to. */
export const externalAgentOf = (provider: string | undefined): ExternalAgent | undefined => EXTERNAL_AGENTS.find((a) => AGENT_PROVIDERS[a] === provider);
/** The command that signs in to it, for the user to run in Terminal. */
export const agentSignIn = (agent: ExternalAgent): string => (agent === "claude" ? "claude" : acpSpec(AGENT_PROVIDERS[agent])!.signIn);

function executable(path: string): boolean {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** Where a CLI is, or undefined: on PATH or in the usual install folders (an app-launched engine has a short PATH). */
export function findAgent(name: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): string | undefined {
	const dirs = [...(env.PATH ?? "").split(delimiter), ...installFolders(home)];
	for (const dir of dirs) if (dir && executable(join(dir, name))) return join(dir, name);
	return undefined;
}

/**
 * The environment for an agent's CLI. When Piopio itself was started from inside a Claude Code session (a terminal
 * there, or a script it ran), that session's variables are left out: with them, `claude` takes itself for a child of
 * that session and uses its sign-in, which fails ("OAuth session expired"; seen on a real run, 2026-11-08).
 */
export function agentEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	if (!env.CLAUDECODE && !env.CLAUDE_CODE_SESSION_ID) return env;
	const out: NodeJS.ProcessEnv = {};
	for (const [k, v] of Object.entries(env)) {
		if (k === "CLAUDECODE" || k === "CLAUDE_PID" || k === "CLAUDE_EFFORT" || k === "ANTHROPIC_BASE_URL" || k.startsWith("CLAUDE_CODE_") || k.startsWith("CLAUDE_AGENT_SDK_")) continue;
		out[k] = v;
	}
	return out;
}

/**
 * The model a task to `agent` runs on: the conversation's own when it's on that agent, else the one last used with it,
 * else its first; undefined when it has none here (not installed, or signed out).
 */
export function taskModel(agent: ExternalAgent, models: readonly Pick<ModelInfo, "provider" | "id">[], near?: ModelRef, recent: readonly ModelRef[] = []): ModelRef | undefined {
	const provider = AGENT_PROVIDERS[agent];
	const mine = models.filter((m) => m.provider === provider);
	const pick = (ref?: ModelRef) => (ref ? mine.find((m) => m.provider === ref.provider && m.id === ref.id) : undefined);
	const found = pick(near) ?? recent.map(pick).find(Boolean) ?? mine[0];
	return found ? { provider: found.provider, id: found.id } : undefined;
}

/** One of `agent`'s models by the name someone gives it ("sonnet", "Opus 5.5"): its id or name, else the only one that contains it. */
export function agentModelNamed(agent: ExternalAgent, text: string, models: readonly Pick<ModelInfo, "provider" | "id" | "name">[]): ModelRef | undefined {
	const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");
	const want = plain(text);
	if (!want) return undefined;
	const mine = models.filter((m) => m.provider === AGENT_PROVIDERS[agent]);
	const close = mine.filter((m) => plain(m.id).includes(want) || plain(m.name).includes(want));
	const found = mine.find((m) => plain(m.id) === want || plain(m.name) === want) ?? (close.length === 1 ? close[0] : undefined);
	return found && { provider: found.provider, id: found.id };
}

/** The provider id of Claude Code's models: `{ provider: "claude-code", id: "opus" }`. */
export const CLAUDE_CODE = "claude-code";
export const CLAUDE_CODE_NAME = "Claude Code";

/** Claude Code, Antigravity CLI or Codex: an agent that runs a whole conversation (docs/spec/31). */
export const isCodingAgent = (provider: string | undefined): boolean => provider === CLAUDE_CODE || Boolean(acpSpec(provider));

/** A coding agent's name ("Claude Code", "Codex"). */
export const agentName = (provider: string): string => (provider === CLAUDE_CODE ? CLAUDE_CODE_NAME : (acpSpec(provider)?.name ?? provider));

/** The part of the Agent SDK's `Query` Piopio uses (an async stream of SDK messages plus a few controls). */
export interface AgentQuery extends AsyncIterable<AgentMessage> {
	interrupt(): Promise<unknown>;
	setModel(model?: string): Promise<void>;
	setPermissionMode(mode: AgentPermissionMode): Promise<void>;
	supportedModels(): Promise<AgentModel[]>;
	/** How much of the plan is used (docs/spec/67). Experimental in the SDK: absent or failing means it can't say. */
	usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(options?: { skipBehaviors?: boolean }): Promise<unknown>;
	/** Moves a Bash command or subagent running in the foreground to the background; false while it isn't a task yet. */
	backgroundTasks?(toolUseId?: string): Promise<boolean>;
	/** Takes a queued message back (not in the SDK's types; checked on the real CLI, docs/research/claude-code-p0). */
	cancelAsyncMessage?(uuid: string): Promise<boolean>;
	close(): void;
}
export type AgentPermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan";
/** SDK messages, loosely: the runtime reads the fields it needs and ignores the rest. */
export type AgentMessage = { type: string; subtype?: string; [key: string]: unknown };
export type AgentModel = {
	value: string;
	displayName: string;
	description?: string;
	resolvedModel?: string;
	/** Its effort levels, as the SDK says them: the composer's Thinking submenu (docs/design/model-picker A2). */
	supportsEffort?: boolean;
	supportedEffortLevels?: string[];
};
/** What `canUseTool` gets and returns (the SDK's `CanUseTool`, narrowed). */
export type CanUseTool = (
	tool: string,
	input: Record<string, unknown>,
	options: { signal: AbortSignal; suggestions?: unknown[]; decisionReason?: string; blockedPath?: string; toolUseID?: string },
) => Promise<{ behavior: "allow"; updatedInput?: Record<string, unknown>; updatedPermissions?: unknown[] } | { behavior: "deny"; message: string; interrupt?: boolean }>;
export type AgentUserMessage = {
	type: "user";
	message: { role: "user"; content: unknown };
	parent_tool_use_id: null;
	session_id?: string;
	/** "next": read within the running turn, at its next step (docs/spec/67 MT1). Never "now", which can cut an answer (MT3). */
	priority?: "next" | "later";
	/** Its id in Claude Code's queue: `command_lifecycle` names it, and `cancelAsyncMessage` takes it back. */
	uuid?: string;
};
export type QueryFn = (params: { prompt: string | AsyncIterable<AgentUserMessage>; options: Record<string, unknown> }) => AgentQuery;

/** The SDK's `query`, loaded on first use (it's only needed once someone uses Claude Code). */
export async function sdkQuery(): Promise<QueryFn> {
	const sdk = await import("@anthropic-ai/claude-agent-sdk");
	return sdk.query as unknown as QueryFn;
}

export type ClaudeCodeStatus = {
	path?: string;
	version?: string;
	signedIn: boolean;
	/** "pro", "max", "team"… from `claude auth status`. */
	plan?: string;
	/** "claude.ai" (a plan) or an API key. */
	method?: string;
	problem?: string;
};

/** Run a command and collect stdout (with a timeout; the app's engine has a short PATH, so commands get full paths). */
function run(path: string, args: string[], timeoutMs = 8000): Promise<{ stdout: string; code: number | null }> {
	return new Promise((resolve) => {
		const child = spawn(path, args, { stdio: ["ignore", "pipe", "ignore"] });
		let stdout = "";
		const timer = setTimeout(() => child.kill(), timeoutMs);
		child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
		child.on("error", () => {
			clearTimeout(timer);
			resolve({ stdout, code: null });
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ stdout, code });
		});
	});
}

/** "pro" → "Claude Pro plan"; an API key → "Anthropic API". */
export function claudeBilling(status: Pick<ClaudeCodeStatus, "plan" | "method">): string {
	if (status.method && status.method !== "claude.ai") return "Anthropic API via Claude Code";
	const plan = status.plan?.trim();
	if (!plan) return "Claude plan";
	return `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan`;
}

/**
 * A query that only asks Claude Code something (its models, its plan, a one-off answer): no settings, hooks or MCP
 * servers of the user or the project, and none of the account's claude.ai connectors, which it otherwise connects to
 * every time (docs/spec/67 QP2, checked on the real CLI 2026-12-30).
 */
export function passiveOptions(path: string, env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
	const vars: Record<string, string> = {};
	for (const [k, v] of Object.entries(agentEnv(env))) if (v !== undefined) vars[k] = v;
	vars.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
	return { pathToClaudeCodeExecutable: path, settingSources: [], persistSession: false, mcpServers: {}, strictMcpConfig: true, env: vars };
}

/** A prompt that never sends anything: the query answers control requests without a turn. */
const idlePrompt = (): AsyncIterable<AgentUserMessage> => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) });

/** How long a plan reading holds before it's read again (docs/spec/67 QP3). */
export const PLAN_MAX_AGE_MS = 5 * 60_000;
const PLAN_READ_TIMEOUT_MS = 10_000;

function within<T>(work: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([work, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), ms)))]).finally(() => clearTimeout(timer));
}

/** What Claude Code last said of its plan, and when. */
export type PlanReading = { windows: PlanWindow[]; at: number };

/** A Claude Code model's effort levels: its own list, else Low / Medium / High, none when it has no effort. */
export function effortLevels(m: AgentModel): string[] {
	if (m.supportsEffort === false) return [];
	return m.supportedEffortLevels?.length ? m.supportedEffortLevels : ["low", "medium", "high"];
}

const FALLBACK_MODELS: AgentModel[] = [
	{ value: "opus", displayName: "Opus" },
	{ value: "sonnet", displayName: "Sonnet" },
	{ value: "haiku", displayName: "Haiku" },
];

export type ClaudeCodeOptions = {
	/** Where `claude` is; by default the usual install folders (`findAgent`). */
	find?: () => string | undefined;
	/** `claude auth status` and `claude --version`, replaceable in tests. */
	run?: typeof run;
	/** The Agent SDK's `query`, replaceable in tests. */
	query?: () => Promise<QueryFn>;
	/** A pretend Claude Code (PIOPIO_FAKE_CLAUDE_CODE=1): signed in, answers by echoing; for captures and tests. */
	fake?: boolean;
};

export class ClaudeCodeAgent {
	private cached?: { at: number; status: ClaudeCodeStatus };
	private modelList?: AgentModel[];
	private loadingModels?: Promise<AgentModel[]>;
	private plan?: PlanReading;
	private readingPlan?: Promise<PlanReading | undefined>;
	/** Open conversations' queries, asked first for the plan: no process of its own (QP2). */
	private readonly live = new Set<AgentQuery>();
	/** What it says of its plan changed: the app is told (`providers.plan`). */
	onPlan?: (reading: PlanReading) => void;

	constructor(private readonly options: ClaudeCodeOptions = {}) {}

	get fake(): boolean {
		return this.options.fake ?? false;
	}

	/** The SDK's `query` (or the fake one). */
	async queryFn(): Promise<QueryFn> {
		if (this.options.fake) return fakeClaudeQuery;
		return (this.options.query ?? sdkQuery)();
	}

	/** Where it is, without starting it. */
	installed(): string | undefined {
		return this.options.fake ? "/usr/local/bin/claude" : (this.options.find ?? (() => findAgent("claude")))();
	}

	/** Found, signed in and which plan (cached for 30 s; `refresh` asks again). */
	async status(refresh = false): Promise<ClaudeCodeStatus> {
		if (!refresh && this.cached && Date.now() - this.cached.at < 30_000) return this.cached.status;
		const status = await this.probe();
		this.cached = { at: Date.now(), status };
		return status;
	}

	private async probe(): Promise<ClaudeCodeStatus> {
		if (this.options.fake) return { path: "/usr/local/bin/claude", version: "2.1.0 (Claude Code)", signedIn: true, plan: "pro", method: "claude.ai" };
		const path = this.installed();
		if (!path) return { signedIn: false };
		const exec = this.options.run ?? run;
		const [version, auth] = await Promise.all([exec(path, ["--version"]), exec(path, ["auth", "status"])]);
		const out: ClaudeCodeStatus = { path, signedIn: false };
		const v = version.stdout.trim().split("\n")[0];
		if (v) out.version = v;
		try {
			const s = JSON.parse(auth.stdout) as { loggedIn?: boolean; authMethod?: string; subscriptionType?: string };
			out.signedIn = s.loggedIn === true;
			if (s.subscriptionType) out.plan = s.subscriptionType;
			if (s.authMethod) out.method = s.authMethod;
		} catch {
			out.problem = auth.code === null ? "Claude Code didn't answer." : "Couldn't read Claude Code's sign-in.";
		}
		if (!out.signedIn && !out.problem) out.problem = "Claude Code is signed out. Run `claude` in Terminal to sign in.";
		return out;
	}

	/** Ready to run a conversation. */
	async available(): Promise<boolean> {
		const s = await this.status();
		return Boolean(s.path) && s.signedIn;
	}

	/** The models Claude Code offers this account (its own list, without "Default"), cached once read. */
	async models(): Promise<AgentModel[]> {
		if (this.modelList) return this.modelList;
		this.loadingModels ??= this.readModels()
			.then((list) => (this.modelList = list.length ? list : FALLBACK_MODELS))
			.catch(() => FALLBACK_MODELS)
			.finally(() => (this.loadingModels = undefined));
		return this.loadingModels;
	}

	private async readModels(): Promise<AgentModel[]> {
		const status = await this.status();
		if (!status.path || !status.signedIn) return FALLBACK_MODELS;
		const query = await this.queryFn();
		const q = query({ prompt: idlePrompt(), options: passiveOptions(status.path) });
		try {
			const list = await Promise.race([q.supportedModels(), new Promise<AgentModel[]>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000))]);
			return list.filter((m) => m.value !== "default");
		} finally {
			q.close();
		}
	}

	/** Its models as the picker lists them, under its own section (docs/spec/31 §5). */
	async modelInfos(): Promise<ModelInfo[]> {
		const status = await this.status();
		if (!status.path || !status.signedIn) return [];
		const billing = claudeBilling(status);
		return (await this.models()).map((m) => ({
			provider: CLAUDE_CODE,
			id: m.value,
			name: m.displayName,
			// Claude Code manages the context itself; Piopio doesn't know the window.
			contextWindow: 0,
			maxOutputTokens: 0,
			pricing: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			supports: { vision: true, reasoning: true },
			...(effortLevels(m).length ? { thinking: effortLevels(m) } : {}),
			providerName: CLAUDE_CODE_NAME,
			billing,
			agent: true,
		}));
	}

	/** A conversation's query started: asked first for the plan while it's open. */
	opened(query: AgentQuery): void {
		this.live.add(query);
	}

	closed(query: AgentQuery): void {
		this.live.delete(query);
	}

	/** What a turn's `rate_limit_event` says of the session and the week: no call of its own (QP3). */
	noteRateLimit(info: unknown): void {
		const windows = windowsFromRateLimit(info, this.plan?.windows);
		if (windows) this.keep(windows);
	}

	/** A new reading; the app hears of it when the windows changed. */
	private keep(windows: PlanWindow[]): PlanReading {
		const changed = JSON.stringify(windows) !== JSON.stringify(this.plan?.windows);
		this.plan = { windows, at: Date.now() };
		if (changed) this.onPlan?.(this.plan);
		return this.plan;
	}

	/**
	 * How much of its plan is used, as Claude Code last said it, read again when older than `maxAgeMs` (QP3): from an
	 * open conversation, else a passive query of its own. Undefined when it can't say (signed out, or the SDK's
	 * experimental call failed or changed: QP6).
	 */
	async planWindows(maxAgeMs = PLAN_MAX_AGE_MS): Promise<PlanReading | undefined> {
		if (this.plan && Date.now() - this.plan.at < maxAgeMs) return this.plan;
		this.readingPlan ??= this.readPlan().finally(() => (this.readingPlan = undefined));
		return this.readingPlan;
	}

	/** Until when `model` can't be used, when one of its plan's windows is full (QP7). */
	async fullUntil(model: { id: string; name: string }): Promise<{ until: number; family?: string } | undefined> {
		const plan = await this.planWindows().catch(() => undefined);
		return plan && fullWindow(plan.windows, model);
	}

	private async readPlan(): Promise<PlanReading | undefined> {
		const status = await this.status();
		if (!status.path || !status.signedIn) return undefined;
		for (const q of this.live) {
			const windows = await this.usageOf(q);
			if (windows) return this.keep(windows);
		}
		const q = (await this.queryFn())({ prompt: idlePrompt(), options: passiveOptions(status.path) });
		try {
			const windows = await this.usageOf(q);
			return windows ? this.keep(windows) : undefined;
		} finally {
			q.close();
		}
	}

	private async usageOf(q: AgentQuery): Promise<PlanWindow[] | undefined> {
		if (typeof q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET !== "function") return undefined;
		try {
			return windowsFromUsage(await within(q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), PLAN_READ_TIMEOUT_MS));
		} catch {
			return undefined;
		}
	}

	/** Its row in Settings › Models › Agents on this Mac. */
	async providerInfo(): Promise<ProviderInfo> {
		const status = await this.status();
		const models = status.signedIn ? await this.models() : [];
		const plan = status.signedIn ? await this.planWindows().catch(() => undefined) : undefined;
		return {
			id: CLAUDE_CODE,
			name: CLAUDE_CODE_NAME,
			methods: [],
			status: !status.path ? "not_connected" : status.signedIn ? "connected" : "needs_attention",
			...(status.signedIn ? { billing: claudeBilling(status) } : {}),
			...(status.path && !status.signedIn && status.problem ? { message: status.problem } : {}),
			featured: false,
			models: models.length,
			kind: "agent",
			families: ["claude"],
			sampleModels: models.slice(0, 3).map((m) => m.displayName),
			agent: {
				...(status.path ? { path: status.path } : {}),
				...(status.version ? { version: status.version } : {}),
				signedIn: status.signedIn,
				install: "npm install -g @anthropic-ai/claude-code",
				signIn: "claude",
				...(plan ? { plan: { windows: plan.windows, checkedAt: new Date(plan.at).toISOString() } } : {}),
			},
		};
	}

	/** Deletes one of its sessions (a deleted chat's). Nothing when it's fake or can't. */
	async deleteSession(sessionId: string, cwd: string): Promise<void> {
		if (this.options.fake) return;
		const sdk = await import("@anthropic-ai/claude-agent-sdk");
		await sdk.deleteSession(sessionId, { dir: cwd });
	}

	/**
	 * A one-off answer with no tools (titles, follow-ups, commit messages for a conversation on Claude Code: CA5), on
	 * its smallest model. Undefined when it can't answer.
	 */
	/** The pretend Claude Code (PIOPIO_FAKE_CLAUDE_CODE=1), which answers no one-off questions. */
	get isFake(): boolean {
		return Boolean(this.options.fake);
	}

	async complete(systemPrompt: string, prompt: string, model: ModelRef = { provider: CLAUDE_CODE, id: "haiku" }): Promise<string | undefined> {
		if (this.options.fake) return undefined;
		const status = await this.status();
		if (!status.path || !status.signedIn) return undefined;
		const query = await this.queryFn();
		const q = query({
			prompt,
			options: { ...passiveOptions(status.path), model: model.id, systemPrompt, tools: [], maxTurns: 1 },
		});
		let text: string | undefined;
		try {
			for await (const m of q) {
				if (m.type === "result") {
					if (m.subtype === "success" && typeof m.result === "string") text = m.result.trim();
					break;
				}
			}
		} finally {
			q.close();
		}
		return text;
	}
}
