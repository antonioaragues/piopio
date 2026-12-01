/**
 * The outside way in's work tools (docs/spec/41 §4.2, MS1): `start`, `send`, `wait` and `stop`, for Supervised and
 * Full grants. A conversation an outside client starts is an ordinary conversation in your sidebar, marked "from
 * <client>", that you can take over (PM7). The client never approves anything: `wait` returns `needs_you` with what
 * Piopio is waiting for, and you answer in Piopio (PM4).
 *
 * - Supervised: its own conversations only, each at most Ask; Full: any allowed one, up to the project's own default.
 * - Every `start` and `send` gives an attempt id; `wait`, `send` and `stop` with an older one get `superseded`, so a
 *   stale retry can't take a newer answer (41 §8, Orca's lesson).
 * - At most 5 of a grant's conversations work at once; past its monthly budget, `start` and `send` fail.
 */
import { randomBytes } from "node:crypto";
import type { ApprovalMode, ModelRef, OutsideAccess, OutsideScope, Snapshot, TimelineItem } from "@piopio/protocol";
import { conversationUrl, OutsideRefusal, type OutsideHost } from "./tools.js";
import type { OutsideTool } from "./tools.js";

const MODES: readonly ApprovalMode[] = ["read_only", "ask", "auto_edit", "full_auto"];
const lower = (a: ApprovalMode, b: ApprovalMode) => (MODES.indexOf(a) <= MODES.indexOf(b) ? a : b);
export const MAX_WORKING = 5;
export const WORK_TOOLS = ["start", "send", "wait", "stop"];
const WAIT_DEFAULT_S = 50;
const WAIT_MAX_S = 300;

/** What the work tools need of the engine besides what reading needs. */
export interface OutsideWorkHost {
	start(input: { folder?: string; mode: ApprovalMode; planMode?: boolean; model?: ModelRef; worktree?: boolean; title: string; startedBy: { client: string; grantId: string; access: OutsideAccess } }): Promise<string>;
	submit(id: string, text: string, whenBusy: "followUp" | "steer"): Promise<void>;
	abort(id: string): Promise<void>;
	snapshot(id: string): Promise<Snapshot>;
	/** A project's own default permission. */
	modeFor(folder: string): ApprovalMode;
	/** The conversations a grant started, and what they spent since `from`. */
	startedBy(grantId: string): string[];
	spentUsd(ids: readonly string[], from: string): number;
	/** A model by "provider/id", among those that can run a conversation. */
	model(text: string): Promise<ModelRef | undefined>;
}

/** The latest attempt on each conversation, and when it went in. */
export type Attempts = Map<string, { attempt: string; since: string }>;

type Grant = { id: string; client: string; scope: OutsideScope };

const lastAnswer = (items: readonly TimelineItem[], since: string) => [...items].reverse().find((i): i is Extract<TimelineItem, { kind: "assistant" }> => i.kind === "assistant" && i.at >= since);
const answerText = (i: Extract<TimelineItem, { kind: "assistant" }>) => i.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim();

/** Where a conversation stands for the client's attempt. */
export function standing(snap: Snapshot, since: string): { status: "working" | "needs_you" | "done" | "failed" | "stopped"; answer?: string; waiting_on?: string } {
	const state = snap.state;
	if (state.status === "waiting_approval" || state.prompts?.length) {
		const p = state.prompts?.[0];
		return { status: "needs_you", waiting_on: p ? `${p.title}${p.detail ? `: ${p.detail.split("\n")[0]!.slice(0, 200)}` : ""}. The user answers in Piopio.` : "The user's answer in Piopio." };
	}
	if (state.status === "running" || state.queue.length) return { status: "working" };
	const last = lastAnswer(snap.items, since);
	if (!last) return { status: "working" };
	if (last.status === "error") return { status: "failed", answer: last.error ?? answerText(last) };
	if (last.status === "aborted") return { status: "stopped", answer: answerText(last) };
	return { status: "done", answer: answerText(last) };
}

export function workTools(host: OutsideHost, work: OutsideWorkHost, grant: () => Grant, attempts: Attempts, now: () => number = Date.now): OutsideTool[] {
	const projects = () => {
		const g = grant().scope;
		return host.projects().filter((p) => g.allProjects || g.projects.includes(p.id));
	};
	const view = () => {
		const allowed = new Set(projects().map((p) => p.path));
		return host.view({ project: (folder) => allowed.has(folder), loose: grant().scope.loose });
	};
	const canWork = () => {
		if (grant().scope.access === "read_only") throw new OutsideRefusal("This client has Read only access: it can search and read, not start or continue conversations. The user can change that in Piopio's Settings › Outside agents.");
	};
	/** A conversation this client may work in: Supervised, only its own. */
	const mine = (id: string) => {
		const c = view().conversation(id);
		if (!c) throw new OutsideRefusal(`No conversation ${id} this client may use.`);
		if (grant().scope.access === "supervised" && c.startedBy?.grantId !== grant().id) throw new OutsideRefusal("With Supervised access, this client continues only conversations it started.");
		return c;
	};
	const budget = () => {
		const limit = grant().scope.budgetUsd;
		if (limit === undefined) return;
		const month = new Date(now());
		const from = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1)).toISOString();
		const spent = work.spentUsd(work.startedBy(grant().id), from);
		if (spent >= limit) throw new OutsideRefusal(`QUOTA: this client's conversations spent $${spent.toFixed(2)} of its $${limit.toFixed(2)} this month. The user can raise it in Piopio's Settings › Outside agents.`);
	};
	const busy = async (except?: string) => {
		const ids = work.startedBy(grant().id).filter((id) => id !== except);
		const states = await Promise.all(ids.map((id) => work.snapshot(id).then((s) => s.state.status, () => "idle")));
		if (states.filter((s) => s === "running" || s === "waiting_approval").length >= MAX_WORKING) throw new OutsideRefusal(`BUSY: ${MAX_WORKING} of this client's conversations are working. wait for one, or stop one.`);
	};
	const attempt = (id: string) => {
		const a = { attempt: `att_${randomBytes(6).toString("hex")}`, since: new Date(now()).toISOString() };
		attempts.set(id, a);
		return a.attempt;
	};
	/** An older attempt than the conversation's latest: superseded. */
	const stale = (id: string, given: unknown) => typeof given === "string" && attempts.get(id) !== undefined && attempts.get(id)!.attempt !== given;
	/** The client's words, framed so the model knows who wrote them (41 §8: a message, not the user's words). */
	const framed = (text: string) => `[From ${grant().client}, an outside agent working for the user]\n${text}`;

	return [
		{
			name: "start",
			description:
				"Start a Piopio conversation with a prompt, in a project (or, if allowed, without one). It returns at once with conversation_id and attempt_id; then call wait. Piopio works with its own tools, memory and the user's connected apps; anything that changes something may ask the user in Piopio, and wait tells you when it does.",
			inputSchema: {
				type: "object",
				properties: {
					prompt: { type: "string", description: "The task, with everything Piopio needs: it doesn't see your conversation" },
					project: { type: "string", description: "A project's name or id (list_projects); leave out for a conversation without a project" },
					permission: { type: "string", enum: ["read_only", "ask", "auto_edit", "full_auto", "plan"], description: "What it may do without asking; capped by this client's access" },
					model: { type: "string", description: "provider/id of a model or coding agent (capabilities lists them); default the user's" },
					worktree: { type: "boolean", description: "Work in a git worktree of its own" },
					title: { type: "string" },
				},
				required: ["prompt"],
			},
			run: async (a) => {
				canWork();
				const prompt = String(a.prompt ?? "").trim();
				if (!prompt) throw new OutsideRefusal("Give the prompt.");
				const ref = typeof a.project === "string" && a.project.trim() ? a.project.trim() : undefined;
				const project = ref ? projects().find((p) => p.id === ref || p.name.toLowerCase() === ref.toLowerCase()) : undefined;
				if (ref && !project) throw new OutsideRefusal(`No project “${ref}” this client may use. list_projects shows them.`);
				if (!project && !grant().scope.loose) throw new OutsideRefusal("This client may start conversations only in a project. Give project.");
				budget();
				await busy();
				const cap = grant().scope.access === "supervised" ? "ask" : project ? work.modeFor(project.path) : "auto_edit";
				const asked = typeof a.permission === "string" && (MODES as readonly string[]).includes(a.permission) ? (a.permission as ApprovalMode) : cap;
				const model = typeof a.model === "string" && a.model.trim() ? await work.model(a.model.trim()) : undefined;
				if (typeof a.model === "string" && a.model.trim() && !model) throw new OutsideRefusal(`No model “${a.model}” here. capabilities lists them.`);
				const first = prompt.split("\n")[0]!.replace(/\s+/g, " ");
				const title = typeof a.title === "string" && a.title.trim() ? a.title.trim().slice(0, 80) : first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first;
				const id = await work.start({
					...(project ? { folder: project.path } : {}),
					mode: lower(asked, cap),
					...(a.permission === "plan" ? { planMode: true } : {}),
					...(model ? { model } : {}),
					...(a.worktree === true ? { worktree: true } : {}),
					title,
					startedBy: { client: grant().client, grantId: grant().id, access: grant().scope.access },
				});
				const attemptId = attempt(id);
				await work.submit(id, framed(prompt), "followUp");
				return { conversation_id: id, attempt_id: attemptId, permission: a.permission === "plan" ? "plan" : lower(asked, cap), url: conversationUrl(id), next: "Call wait with conversation_id and attempt_id." };
			},
		},
		{
			name: "send",
			description: "Send another message to a conversation: one this client started (or, with Full access, any allowed one). when_busy: queue (default, it goes after the current turn) or steer (it goes in now). Returns a new attempt_id for wait.",
			inputSchema: {
				type: "object",
				properties: { conversation_id: { type: "string" }, message: { type: "string" }, attempt_id: { type: "string", description: "The latest you have; an older one is refused" }, when_busy: { type: "string", enum: ["queue", "steer"] } },
				required: ["conversation_id", "message"],
			},
			run: async (a) => {
				canWork();
				const id = String(a.conversation_id);
				mine(id);
				if (stale(id, a.attempt_id)) return { status: "superseded", latest_attempt_id: attempts.get(id)!.attempt, note: "A newer attempt went in since yours: read_conversation, then send with the latest." };
				const message = String(a.message ?? "").trim();
				if (!message) throw new OutsideRefusal("Give the message.");
				budget();
				await busy(id);
				const attemptId = attempt(id);
				await work.submit(id, framed(message), a.when_busy === "steer" ? "steer" : "followUp");
				return { conversation_id: id, attempt_id: attemptId, url: conversationUrl(id) };
			},
		},
		{
			name: "wait",
			description: `Wait for a conversation to stop working: up to timeout_s seconds (default ${WAIT_DEFAULT_S}, at most ${WAIT_MAX_S}). Returns status: working (call wait again), needs_you (Piopio waits for the user: tell them to look at Piopio, then wait again), done (with the answer), failed or stopped; superseded when a newer attempt went in.`,
			inputSchema: { type: "object", properties: { conversation_id: { type: "string" }, attempt_id: { type: "string" }, timeout_s: { type: "number", minimum: 1, maximum: WAIT_MAX_S } }, required: ["conversation_id"] },
			run: async (a) => {
				const id = String(a.conversation_id);
				const c = view().conversation(id);
				if (!c) throw new OutsideRefusal(`No conversation ${id} this client may read.`);
				const deadline = now() + Math.min(WAIT_MAX_S, Math.max(1, Number(a.timeout_s) || WAIT_DEFAULT_S)) * 1000;
				for (;;) {
					if (stale(id, a.attempt_id)) return { status: "superseded", latest_attempt_id: attempts.get(id)!.attempt };
					const since = attempts.get(id)?.since ?? "";
					const where = standing(await work.snapshot(id), since);
					if (where.status !== "working" || now() >= deadline) return { conversation_id: id, attempt_id: attempts.get(id)?.attempt ?? null, ...where, url: conversationUrl(id) };
					await new Promise((r) => setTimeout(r, 250));
				}
			},
		},
		{
			name: "stop",
			description: "Stop the current turn of a conversation this client started (or, with Full access, any allowed one).",
			inputSchema: { type: "object", properties: { conversation_id: { type: "string" }, attempt_id: { type: "string" } }, required: ["conversation_id"] },
			run: async (a) => {
				canWork();
				const id = String(a.conversation_id);
				mine(id);
				if (stale(id, a.attempt_id)) return { status: "superseded", latest_attempt_id: attempts.get(id)!.attempt };
				await work.abort(id);
				return { conversation_id: id, status: "stopped" };
			},
		},
	];
}
