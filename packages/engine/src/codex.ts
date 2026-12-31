/**
 * Codex through its own protocol, `codex app-server` (docs/spec/70), instead of the codex-acp adapter. One app-server
 * process for every Codex conversation (CX2): JSON-RPC over its stdio, a thread per conversation, its notifications
 * and requests routed by `threadId`. This file starts and shares it, finds Codex and reads what it offers (version,
 * account and plan, models) without starting anything of the user's (CX13), and answers one-off questions. The
 * conversation itself runs in `runtimes/codex.ts`. `PIOPIO_CODEX=acp` goes back to codex-acp for one release (P1).
 *
 * The shapes are app-server's as Codex 0.170 generates them (`codex app-server generate-ts`), checked live on
 * 2026-12-31 (docs/research/codex-app-server-p0-2026-12-31.md); only the parts Piopio reads are written here.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelInfo, PlanWindow, ProviderInfo } from "@piopio/protocol";
import { ACP_AGENTS, AcpConnection, findCommand, type AcpAgentSpec } from "./acp.js";
import { PLAN_MAX_AGE_MS, type PlanReading } from "./coding-agents.js";
import { fullWindow, mergeWindows, windowsFromCodex } from "./plan-windows.js";
import { agentIdleMs } from "./runtimes/runtime.js";

export const CODEX_PROVIDER = "codex-cli";

/** Codex's spec as the rest of the engine knows it (its name, sign-in, modes), started as app-server. */
export const CODEX_SPEC: AcpAgentSpec = { ...ACP_AGENTS.find((a) => a.id === CODEX_PROVIDER)!, command: "codex", args: ["app-server"], install: "npm install -g @openai/codex" };

/** Whether Codex runs over app-server (the default) or codex-acp (`PIOPIO_CODEX=acp`, for one release). */
export const codexOverAppServer = (env: NodeJS.ProcessEnv = process.env): boolean => env.PIOPIO_CODEX !== "acp";

// ── The protocol, as far as Piopio reads it ────────────────────────────────

export type CodexSandbox = "read-only" | "workspace-write" | "danger-full-access";
export type CodexApproval = "untrusted" | "on-request" | "never";
export type CodexModel = { id: string; displayName?: string; description?: string; isDefault?: boolean; supportedReasoningEfforts?: ({ reasoningEffort?: string } | string)[] };
export type CodexAccount = { account: { type?: string; planType?: string } | null };
export type CodexItem = { type: string; id: string; [key: string]: unknown };

/** Who hears a thread's notifications and answers its requests. */
export type ThreadHandlers = {
	notify: (method: string, params: Record<string, unknown>) => void;
	request: (method: string, params: Record<string, unknown>) => Promise<unknown>;
	/** The process ended: the thread resumes with the next message. */
	exit: (message: string) => void;
};

// ── The shared process ──────────────────────────────────────────────────────

/** One `codex app-server` for every Codex conversation of this engine (CX2). */
export class CodexServer {
	private conn?: AcpConnection;
	private starting?: Promise<AcpConnection>;
	private readonly threads = new Map<string, ThreadHandlers>();
	private idle?: ReturnType<typeof setTimeout>;
	/** Notifications that name no thread (`account/rateLimits/updated`, `account/updated`). */
	onNotification?: (method: string, params: Record<string, unknown>) => void;

	constructor(
		private readonly command: () => { command: string; args: string[] } | undefined,
		private readonly env: () => NodeJS.ProcessEnv = () => process.env,
	) {}

	/** The process, started and greeted once. */
	connection(): Promise<AcpConnection> {
		if (this.conn?.alive) return Promise.resolve(this.conn);
		this.starting ??= this.start().finally(() => (this.starting = undefined));
		return this.starting;
	}

	private async start(): Promise<AcpConnection> {
		const cmd = this.command();
		if (!cmd) throw new Error("Codex isn't installed.");
		const conn = new AcpConnection(cmd.command, cmd.args, tmpdir(), this.env());
		conn.onNotification = (method, params) => {
			const handler = typeof params.threadId === "string" ? this.threads.get(params.threadId) : undefined;
			if (handler) handler.notify(method, params);
			else if (typeof params.threadId !== "string") this.onNotification?.(method, params);
		};
		conn.onRequest = (method, params) => {
			const handler = typeof params.threadId === "string" ? this.threads.get(params.threadId) : undefined;
			if (!handler) throw Object.assign(new Error("Method not found"), { code: -32601 });
			return handler.request(method, params);
		};
		conn.onExit = (message) => {
			if (this.conn !== conn) return;
			this.conn = undefined;
			for (const h of [...this.threads.values()]) h.exit(message);
			this.threads.clear();
		};
		await conn.request("initialize", { clientInfo: { name: "piopio", title: "Piopio", version: "1" }, capabilities: null }, 30_000);
		conn.notify("initialized", {});
		this.conn = conn;
		this.armIdle();
		return conn;
	}

	async request<T = Record<string, unknown>>(method: string, params: unknown, timeoutMs = 60_000): Promise<T> {
		return (await this.connection()).request<T>(method, params, timeoutMs);
	}

	/** A conversation's thread hears its notifications and answers its requests until `leave`. */
	join(threadId: string, handlers: ThreadHandlers): void {
		this.threads.set(threadId, handlers);
		if (this.idle) clearTimeout(this.idle);
		this.idle = undefined;
	}

	leave(threadId: string): void {
		this.threads.delete(threadId);
		this.armIdle();
	}

	/** With no thread open for a while, the process ends; the next conversation starts it again. */
	private armIdle(): void {
		if (this.idle) clearTimeout(this.idle);
		this.idle = undefined;
		if (this.threads.size) return;
		// As long as a conversation's own process would wait (PIOPIO_AGENT_IDLE_MS): it starts again with the next one.
		this.idle = setTimeout(() => this.close(), agentIdleMs());
		this.idle.unref?.();
	}

	/** Its process id, for tests. */
	get pid(): number | undefined {
		return this.conn?.alive ? this.conn.pid : undefined;
	}

	close(): void {
		if (this.idle) clearTimeout(this.idle);
		this.idle = undefined;
		const conn = this.conn;
		this.conn = undefined;
		conn?.close();
	}
}

// ── Codex on this Mac ──────────────────────────────────────────────────────

/** The pretend app-server (PIOPIO_FAKE_ACP=1, tests and captures), run with this Node. */
function fakeServerCommand(): { command: string; args: string[] } {
	const here = dirname(fileURLToPath(import.meta.url));
	const script = [join(here, "runtimes", "codex-fake-server.js"), join(here, "runtimes", "codex-fake-server.ts")].find(existsSync)!;
	return { command: process.execPath, args: [script] };
}

export type CodexStatus = {
	path?: string;
	version?: string;
	signedIn: boolean;
	plan?: string;
	problem?: string;
	/** Its models, as the "model" setting's choices were over ACP. */
	models: { value: string; name: string; description?: string; levels: string[] }[];
	/** The thinking levels of its default model. */
	levels: string[];
};

/** "plus" → "ChatGPT Plus plan"; an API key → "OpenAI API via Codex". */
export function codexBilling(account: CodexAccount["account"]): string {
	if (account?.type === "apiKey") return "OpenAI API via Codex";
	const plan = account?.planType && account.planType !== "unknown" ? account.planType : undefined;
	return plan ? `ChatGPT ${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan` : CODEX_SPEC.plan;
}

const levelsOf = (m: CodexModel): string[] => (m.supportedReasoningEfforts ?? []).map((e) => (typeof e === "string" ? e : (e.reasoningEffort ?? ""))).filter(Boolean);

/** Runs a command and collects what it printed. */
function output(path: string, args: string[], timeoutMs = 8000): Promise<string> {
	return new Promise((resolve) => {
		const child = spawn(path, args, { stdio: ["ignore", "pipe", "ignore"] });
		let out = "";
		const timer = setTimeout(() => child.kill(), timeoutMs);
		child.stdout.on("data", (d: Buffer) => (out += d.toString()));
		child.on("error", () => resolve(""));
		child.on("close", () => {
			clearTimeout(timer);
			resolve(out);
		});
	});
}

/**
 * Codex on this Mac, the way `AcpAgent` describes an ACP agent (the engine lists both alike): found, signed in, its plan
 * and models, read without opening a thread, so none of the user's MCP servers or hooks start (CX13, P0 §1).
 */
export class CodexAgent {
	readonly spec = CODEX_SPEC;
	readonly server: CodexServer;
	private cached?: { at: number; status: CodexStatus };
	private probing?: Promise<CodexStatus>;
	private plan?: PlanReading;
	private readingPlan?: Promise<PlanReading | undefined>;
	/** What it says of its plan changed: the app is told (`providers.plan`, docs/spec/70 CX8). */
	onPlan?: (reading: PlanReading) => void;

	constructor(private readonly options: { fake?: boolean; find?: (name: string) => string | undefined } = {}) {
		this.server = new CodexServer(() => this.command());
		// During its turns it says how its plan is going on its own, at no cost (QP3).
		this.server.onNotification = (method, params) => {
			if (method === "account/rateLimits/updated") this.noteRateLimits(params);
		};
	}

	/** An `account/rateLimits/updated`: the windows it names, over what was known. */
	noteRateLimits(params: unknown): void {
		const windows = windowsFromCodex(params);
		if (windows?.length) this.keep(mergeWindows(windows, this.plan?.windows));
	}

	private keep(windows: PlanWindow[]): PlanReading {
		const changed = JSON.stringify(windows) !== JSON.stringify(this.plan?.windows);
		this.plan = { windows, at: Date.now() };
		if (changed) this.onPlan?.(this.plan);
		return this.plan;
	}

	/**
	 * How much of its plan is used, as Codex last said it, read again with `account/rateLimits/read` when older than
	 * `maxAgeMs` (CX8, as Claude Code's in docs/spec/67). Undefined when it can't say (signed out, an API key).
	 */
	async planWindows(maxAgeMs = PLAN_MAX_AGE_MS): Promise<PlanReading | undefined> {
		if (this.plan && Date.now() - this.plan.at < maxAgeMs) return this.plan;
		this.readingPlan ??= this.readPlan().finally(() => (this.readingPlan = undefined));
		return this.readingPlan;
	}

	private async readPlan(): Promise<PlanReading | undefined> {
		const status = await this.status();
		if (!status.signedIn) return undefined;
		const answer = await this.server.request("account/rateLimits/read", null, 20_000).catch(() => undefined);
		const windows = windowsFromCodex(answer);
		return windows ? this.keep(windows) : undefined;
	}

	/** Until when `model` can't be used, when one of its plan's windows is full (QP7). */
	async fullUntil(model: { id: string; name: string }): Promise<{ until: number; family?: string } | undefined> {
		const plan = await this.planWindows().catch(() => undefined);
		return plan && fullWindow(plan.windows, model);
	}

	get fake(): boolean {
		return this.options.fake ?? false;
	}

	/** How to start app-server: the user's `codex`, or the pretend one. */
	command(): { command: string; args: string[] } | undefined {
		if (this.options.fake) return fakeServerCommand();
		const path = (this.options.find ?? findCommand)("codex");
		return path ? { command: path, args: ["app-server"] } : undefined;
	}

	async status(refresh = false): Promise<CodexStatus> {
		if (!refresh && this.cached && Date.now() - this.cached.at < 10 * 60_000) return this.cached.status;
		this.probing ??= this.probe()
			.then((status) => {
				this.cached = { at: Date.now(), status };
				return status;
			})
			.finally(() => (this.probing = undefined));
		return this.probing;
	}

	private async probe(): Promise<CodexStatus> {
		const cmd = this.command();
		if (!cmd) return { signedIn: false, models: [], levels: [] };
		const out: CodexStatus = { path: this.options.fake ? "/usr/local/bin/codex" : cmd.command, signedIn: false, models: [], levels: [] };
		const version = this.options.fake ? "codex-cli 0.170.0" : (await output(cmd.command, ["--version"])).trim();
		if (version) out.version = version.replace(/^codex-cli\s+/, "");
		try {
			const { account } = await this.server.request<CodexAccount>("account/read", { refreshToken: false }, 20_000);
			if (!account) {
				out.problem = `Codex is signed out. Run \`${this.spec.signIn}\` in Terminal to sign in.`;
				return out;
			}
			out.signedIn = true;
			out.plan = codexBilling(account);
			const list = await this.server.request<{ data?: CodexModel[] }>("model/list", {}, 20_000);
			const models = list.data ?? [];
			out.models = models.map((m) => ({ value: m.id, name: m.displayName ?? m.id, ...(m.description ? { description: m.description } : {}), levels: levelsOf(m) }));
			out.levels = levelsOf(models.find((m) => m.isDefault) ?? models[0] ?? { id: "" });
		} catch (error) {
			out.problem = `Codex didn't start: ${(error as Error).message}`;
		}
		return out;
	}

	/**
	 * One question in a thread of its own, its answer's text (`models.ping`, titles on a Mac with only Codex: CX11). The
	 * thread is ephemeral, read-only and never asks, with the user's MCP servers off by name (`config/read`): a question
	 * needs no tools, and a thread would otherwise start them (P0 §7).
	 */
	async complete(prompt: string, model?: string, timeoutMs = 60_000, options: { instructions?: string; effort?: string } = {}): Promise<string> {
		const config = await this.server.request<{ config?: { mcp_servers?: Record<string, unknown> } }>("config/read", {}, 20_000).catch(() => ({ config: {} }) as { config?: { mcp_servers?: Record<string, unknown> } });
		const off = Object.fromEntries(Object.keys(config.config?.mcp_servers ?? {}).map((name) => [name, { enabled: false }]));
		const started = await this.server.request<{ thread?: { id?: string } }>("thread/start", { cwd: tmpdir(), ...(model ? { model } : {}), sandbox: "read-only", approvalPolicy: "never", ephemeral: true, ...(options.instructions ? { developerInstructions: options.instructions } : {}), config: { mcp_servers: off } }, 30_000);
		const threadId = started.thread?.id;
		if (!threadId) throw new Error("Codex didn't start a thread.");
		let text = "";
		const done = new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("Codex didn't answer in time.")), timeoutMs);
			this.server.join(threadId, {
				notify: (method, params) => {
					const item = params.item as CodexItem | undefined;
					if (method === "item/completed" && item?.type === "agentMessage" && typeof item.text === "string") text = item.text;
					if (method === "turn/completed") {
						clearTimeout(timer);
						const turn = params.turn as { status?: string; error?: { message?: string } } | undefined;
						if (turn?.status === "failed") reject(new Error(turn.error?.message ?? "Codex couldn't answer."));
						else resolve();
					}
				},
				// It asks nothing it may do: every request is declined.
				request: async (method) => (method === "mcpServer/elicitation/request" ? { action: "decline", content: null, _meta: null } : { decision: "decline" }),
				exit: (message) => {
					clearTimeout(timer);
					reject(new Error(message));
				},
			});
		});
		try {
			await this.server.request("turn/start", { threadId, input: [{ type: "text", text: prompt, text_elements: [] }], ...(options.effort ? { effort: options.effort } : {}) }, 30_000);
			await done;
			return text.trim();
		} finally {
			this.server.leave(threadId);
		}
	}

	/**
	 * Its cheapest model, for work in the background (docs/spec/70 CX11): the one it describes as affordable or for easy
	 * tasks (`gpt-6-luna`: "Fast and affordable model for easier tasks"), else a mini or luna by name, else its default.
	 * Its effort levels, so the caller asks for "low" only where there is one.
	 */
	async cheapestModel(): Promise<{ id: string; levels: string[] } | undefined> {
		const { models } = await this.status();
		const pick = models.find((m) => /affordable|cheap|easier tasks|lightweight/i.test(m.description ?? "")) ?? models.find((m) => /luna|mini|nano/i.test(m.value)) ?? models[0];
		return pick && { id: pick.value, levels: pick.levels };
	}

	/** Deletes one of its threads (a deleted chat's). */
	async deleteSession(sessionId: string): Promise<void> {
		await this.server.request("thread/delete", { threadId: sessionId }, 20_000);
	}

	/** Its models as the picker lists them (docs/spec/31 §5), each with its own thinking levels. */
	async modelInfos(): Promise<ModelInfo[]> {
		const s = await this.status();
		if (!s.signedIn) return [];
		return s.models.map((m) => ({
			provider: this.spec.id,
			id: m.value,
			name: m.name,
			contextWindow: 0,
			maxOutputTokens: 0,
			pricing: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			supports: { vision: true, reasoning: m.levels.length > 0 },
			...(m.levels.length ? { thinking: m.levels } : {}),
			providerName: this.spec.name,
			...(s.plan ? { billing: s.plan } : {}),
			agent: true,
		}));
	}

	/** Its row in Settings › Models › Agents on this Mac. */
	async providerInfo(): Promise<ProviderInfo> {
		const s = await this.status();
		const plan = s.signedIn ? await this.planWindows().catch(() => undefined) : undefined;
		return {
			id: this.spec.id,
			name: this.spec.name,
			methods: [],
			status: !s.path ? "not_connected" : s.signedIn ? "connected" : "needs_attention",
			...(s.signedIn && s.plan ? { billing: s.plan } : {}),
			...(s.path && !s.signedIn && s.problem ? { message: s.problem } : {}),
			featured: false,
			models: s.models.length,
			kind: "agent",
			families: ["gpt"],
			sampleModels: s.models.slice(0, 3).map((m) => m.name),
			agent: { ...(s.path ? { path: s.path } : {}), ...(s.version ? { version: s.version } : {}), signedIn: s.signedIn, install: this.spec.install, signIn: this.spec.signIn, ...(plan ? { plan: { windows: plan.windows, checkedAt: new Date(plan.at).toISOString() } } : {}) },
		};
	}

	close(): void {
		this.server.close();
	}
}
