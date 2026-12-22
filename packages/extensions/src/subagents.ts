/**
 * piopio-subagents: a `task` tool that hands self-contained work to a subagent with its own context window
 * (docs/spec/05-build §4). Piopio runs each one as a child Build session you can open, with the parent's
 * approval mode, and counts its cost toward the parent. Without a bridge (pi CLI) it isn't registered.
 *
 * Custom subagents (roadmap PAR12): `agent` can name one of the user's or the project's (`named`), which runs as
 * Piopio's own does, with that definition's instructions, tools and model. Or Claude Code or Codex (`agents`), which
 * run the same way on that agent's runtime (docs/spec/31 CA14), read-only.
 *
 * A conversation on a coding agent gets it too (`foreign`, docs/spec/60 HW1), only to hand work to an agent other than
 * itself: it has its own subagents for its own model.
 *
 * Non-blocking (docs/spec/17 §3, 26 §7.1): with a bridge that can `start` one, `task` returns at once and the result
 * comes back later as a `[Task]` message, the way a side conversation's report does; `task_wait` waits for some when
 * the parent can't go on without them, and `task_stop` stops one. `wait: true` keeps the old behaviour.
 */
import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/** `working`: a wait with a limit gave up on it; its result still comes back later. */
export type TaskResult = { text: string; sessionId: string; costUsd: number; status: "done" | "error" | "stopped" | "working" };
/** What `task` was asked: who does it (`agent`, absent for Piopio's own) and on which of its models. */
export type TaskInput = { callId: string; description: string; prompt: string; agent?: string; model?: string };

export interface SubagentBridge {
	/** Runs the task to completion. `onStart` gives the child session id early; `onProgress`, a line of what it's doing. */
	run(
		task: TaskInput,
		signal: AbortSignal | undefined,
		onStart: (sessionId: string) => void,
		onProgress: (line: string) => void,
	): Promise<TaskResult>;
	/** Starts one and returns at once; its result comes back to the parent later. Absent: `task` always waits. */
	start?(task: TaskInput): Promise<{ sessionId: string; queued: boolean }>;
	/** Waits for these (by session id) to finish, and their results. */
	wait?(ids: readonly string[], signal: AbortSignal | undefined): Promise<TaskResult[]>;
	/** Stops one's running turn (or its start, when queued). */
	stop?(id: string): Promise<string>;
	/** Coding agents a task can go to ("claude", "codex", "antigravity"), when installed: a task conversation on that agent. */
	agents?: readonly string[];
	/** Custom subagents (the user's and the project's agent files), read when the session loads. */
	named?: () => readonly { name: string; description: string }[];
	/** The conversation runs on a coding agent: `task` is only for the others, always named, and never waits itself. */
	foreign?: boolean;
	/** Who bills the task per use ("OpenRouter credits"), when that isn't how this conversation already pays (HW10). */
	credits?(task: TaskInput): Promise<string | undefined>;
	/** Asks the user before a task spends credits. */
	confirm?(title: string, callId: string, signal: AbortSignal | undefined): Promise<boolean>;
}

const AGENT_LABELS: Record<string, string> = { claude: "Claude Code", codex: "OpenAI Codex", antigravity: "Google Antigravity" };

/** When another agent may be called (HW4): it spends another plan and sends the code to another company. */
const ONLY_ASKED = "Use another agent only when the user names it or asks for another agent's view. If it isn't ready, say so; never use a different one instead.";

const FOREIGN = (names: string) => `The way to ask ${names} for something here. Hand a self-contained, read-only piece of this work to another agent on this Mac: a review, a second opinion, research. ${ONLY_ASKED} For anything else use your own subagents. It works in this folder, sees uncommitted changes and can't change files. It can't see this conversation: put the goal, the files, the limits and what to report in \`prompt\`, never a password or key. It returns at once with its id; the result comes back later as a message that starts with [Task]: that agent's report, not the user, so check it before you rely on it. End your turn meanwhile and don't poll; task_wait waits a short while when you can't go on.`;

const resultText = (r: TaskResult) => (r.status === "working" ? "Still working. Don't wait again: end your turn, and its result comes back as a [Task] message." : r.status === "done" ? r.text : `The subagent ${r.status === "stopped" ? "was stopped" : "failed"}${r.text ? `: ${r.text}` : "."}`);

export function subagentsExtension(bridge?: SubagentBridge): ExtensionFactory {
	return (pi) => {
		if (!bridge) return;
		const later = !!bridge.start;
		const foreign = !!bridge.foreign;
		const external = bridge.agents ?? [];
		const named = (bridge.named?.() ?? []).filter((a) => a.name !== "piopio" && !external.includes(a.name));
		const choices = [...named.map((a) => a.name), ...external];
		const agentHelp = [
			foreign ? `"piopio": Piopio's own agent, on a model from the user's providers.` : `"piopio" (the default): a Piopio subagent you can follow.`,
			...named.map((a) => `"${a.name}": ${a.description.replace(/\s+/g, " ").trim()} (a Piopio subagent with its own instructions, and maybe fewer tools or another model).`),
			...external.map((a) => `"${a}": ${AGENT_LABELS[a] ?? a} on the user's own account, in this folder, read-only; a subagent you can follow.`),
		].join(" ");
		const who = Type.Union([Type.Literal("piopio"), ...choices.map((a) => Type.Literal(a))], {
			description: `Who does it. ${agentHelp}${named.length && !foreign ? " Hand work to a named subagent when its description fits the task, or the user asks for it." : ""}${external.length && !foreign ? ` ${ONLY_ASKED}` : ""}`,
		});
		pi.registerTool(
			defineTool({
				name: "task",
				label: "Subagent",
				description: foreign
					? FOREIGN(["Piopio's own agent", ...external.map((a) => AGENT_LABELS[a] ?? a)].reverse().join(", ").replace(/, ([^,]*)$/, " or $1"))
					: later
					? "Hand a self-contained, read-only piece to a subagent with its own fresh context window: exploring part of the codebase, researching an API, tracing a bug through long output. It works in the same project with the same tools and permissions. It can't see this conversation, so put everything it needs in `prompt`. It returns at once with its id; its result comes back later as a message that starts with [Task], and you may end your turn meanwhile. Use task_wait when you can't go on without a result, or `wait: true` for one you need right away. Use it when reading would fill this conversation's context, not for every step and not to make changes: make changes here yourself, several files at once if you like (at most 3 run at a time; more wait their turn)."
					: "Hand a self-contained, read-only piece to a subagent with its own fresh context window: exploring part of the codebase, researching an API, tracing a bug through long output. It works in the same project with the same tools and permissions, and returns its final answer. It can't see this conversation, so put everything it needs in `prompt`. Use it when reading would fill this conversation's context, not to make changes: make those here yourself. Several tasks can run in parallel (at most 3 at a time).",
				promptSnippet: "task: delegate self-contained work to a subagent with its own context",
				parameters: Type.Object({
					description: Type.String({ description: "A short title (3–6 words)." }),
					prompt: Type.String({ description: "The full task: goal, relevant files, constraints, and what to report back." }),
					...(later && !foreign ? { wait: Type.Optional(Type.Boolean({ description: "Wait here for its answer (default false: it comes back later as a [Task] message)" })) } : {}),
					...(choices.length
						? {
								agent: foreign ? who : Type.Optional(who),
								model: Type.Optional(Type.String({ description: "One of that agent's models, by name, only when the user asks for one (default: the one last used with it)" })),
							}
						: {}),
				}),
				async execute(toolCallId, params, signal, onUpdate) {
					const agent = (params as { agent?: string }).agent;
					const isExternal = !!agent && external.includes(agent);
					const isNamed = !!agent && named.some((a) => a.name === agent);
					const model = (params as { model?: string }).model?.trim();
					const input: TaskInput = { callId: toolCallId, description: params.description, prompt: params.prompt, ...(isExternal || isNamed ? { agent } : {}), ...(model ? { model } : {}) };
					const credits = await bridge.credits?.(input);
					if (credits && !(await bridge.confirm?.(`Hand “${params.description}” to ${isExternal ? (AGENT_LABELS[agent!] ?? agent) : "Piopio's agent"}? It uses ${credits}.`, toolCallId, signal))) {
						return { content: [{ type: "text", text: `The user didn't allow it: it would use ${credits}. Don't try another way unasked.` }], details: { sessionId: "", status: "error" }, isError: true };
					}
					// Started now, answered later: the result comes back as a [Task] message (docs/spec/17 §3).
					if (later && (params as { wait?: boolean }).wait !== true) {
						const { sessionId, queued } = await bridge.start!(input);
						return {
							content: [{ type: "text", text: `Started ${sessionId}${queued ? " (queued: 3 are running)" : ""}. Its result comes back as a [Task] message; task_wait waits for it.` }],
							details: { sessionId, status: queued ? "queued" : "started" },
						};
					}
					let sessionId = "";
					const update = (line: string) => onUpdate?.({ content: [{ type: "text", text: line }], details: { sessionId } });
					const result = await bridge.run(
						input,
						signal,
						(id) => {
							sessionId = id;
							update("Starting…");
						},
						update,
					);
					return { content: [{ type: "text", text: resultText(result) }], details: { sessionId: result.sessionId, costUsd: result.costUsd, status: result.status }, ...(result.status === "error" ? { isError: true } : {}) };
				},
			}),
		);
		if (!later) return;
		pi.registerTool(
			defineTool({
				name: "task_wait",
				label: "Wait for subagents",
				description: "Wait for subagents you started (by their ids) to finish, and get their results here. Their [Task] messages then don't come.",
				promptSnippet: "task_wait: wait for subagents' results",
				parameters: Type.Object({ ids: Type.Array(Type.String(), { minItems: 1 }) }),
				async execute(_id, params, signal) {
					try {
						const results = await bridge.wait!(params.ids, signal);
						const text = results.map((r) => `${r.sessionId}: ${resultText(r)}`).join("\n\n---\n\n");
						return { content: [{ type: "text", text }], details: { results: results.map((r) => ({ sessionId: r.sessionId, status: r.status, costUsd: r.costUsd })) } };
					} catch (error) {
						return { content: [{ type: "text", text: (error as Error).message }], details: { results: [] }, isError: true };
					}
				},
			}),
		);
		pi.registerTool(
			defineTool({
				name: "task_stop",
				label: "Stop a subagent",
				description: "Stop a subagent you started, by its id.",
				promptSnippet: "task_stop: stop a subagent",
				parameters: Type.Object({ id: Type.String() }),
				async execute(_id, params) {
					try {
						return { content: [{ type: "text", text: await bridge.stop!(params.id) }], details: {} };
					} catch (error) {
						return { content: [{ type: "text", text: (error as Error).message }], details: {}, isError: true };
					}
				},
			}),
		);
	};
}
