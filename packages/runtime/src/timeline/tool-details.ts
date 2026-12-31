/**
 * What tool cards show beyond the raw output (docs/spec/05-build BR1), from pi's built-in tools:
 * edit → its unified patch, write → the new file as added lines, bash → command + exit code, read → path.
 */
import type { Todo, ToolDetails } from "@piopio/protocol";

type Args = Record<string, unknown>;
/** pi's tool result: `details` is tool-specific and persisted in the session file; `structuredContent` is live only. */
export type PiToolResult = { details?: unknown; structuredContent?: unknown };

const MAX_WRITE_LINES = 2000;

/** Details known when the call starts (path, command), so a running card already says what it does. */
export function startDetails(tool: string, args: unknown): ToolDetails | undefined {
	const a = (args ?? {}) as Args;
	const path = typeof a.path === "string" ? a.path : undefined;
	switch (tool) {
		case "bash":
			return typeof a.command === "string" ? { type: "terminal", command: a.command } : undefined;
		case "read":
			return path ? { type: "file", path, ...language(path) } : undefined;
		case "edit":
			return path ? { type: "diff", path, diff: "" } : undefined;
		case "write":
			return path && typeof a.content === "string" ? { type: "diff", path, diff: newFilePatch(a.content) } : undefined;
		case "todo":
			return Array.isArray(a.items) ? { type: "todos", items: a.items as Todo[] } : undefined;
		case "task":
			return { type: "task" };
		case "ask_agent":
			return typeof a.agent === "string" ? { type: "agent", agent: { id: "", name: a.agent } } : undefined;
		case "present_files":
			// An agent hands over its kept files by name (06 §14): where they are comes with the result.
			if (Array.isArray(a.names)) return { type: "files", files: [] };
			return Array.isArray(a.files) ? { type: "files", files: (a.files as { path?: unknown; description?: unknown }[]).flatMap((f) => (typeof f?.path === "string" ? [{ path: f.path, name: f.path.split("/").pop() || f.path, ...(typeof f.description === "string" ? { description: f.description } : {}) }] : [])) } : undefined;
		case "make_app":
		case "make_image":
			// The app's file, or the pictures, come with the result once they're written (docs/spec/35 §14, 44).
			return { type: "files", files: [] };
		case "propose_plan": {
			const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
			const files = strings(a.files);
			const risks = strings(a.risks);
			return { type: "plan", summary: typeof a.summary === "string" ? a.summary : "", steps: strings(a.steps), ...(files.length ? { files } : {}), ...(risks.length ? { risks } : {}) };
		}
		default:
			return undefined;
	}
}

/** Details once the call finished. */
export function endDetails(tool: string, args: unknown, result: PiToolResult | undefined, output: string | undefined, isError: boolean): ToolDetails | undefined {
	if (tool === "automate" || tool === "change_automation") {
		// The card the app draws for it (docs/spec/27 §4), from what the tool returned.
		const d = (result?.details ?? {}) as { automation?: Extract<ToolDetails, { type: "automation" }>["automation"]; changed?: boolean };
		return !isError && d.automation ? { type: "automation", automation: d.automation, ...(d.changed ? { changed: true } : {}) } : undefined;
	}
	if (tool === "make_factory") {
		const d = (result?.details ?? {}) as { factory?: Extract<ToolDetails, { type: "factory" }>["factory"] };
		return !isError && d.factory ? { type: "factory", factory: d.factory } : undefined;
	}
	if (tool === "propose_learnings") {
		// The /learn card (docs/spec/14 M5): what it proposes; where it stands comes with the session (`learned`).
		const d = result?.details as Extract<ToolDetails, { type: "learn" }> | undefined;
		return !isError && d?.type === "learn" && Array.isArray(d.items) ? d : undefined;
	}
	if (tool === "search_conversations" || tool === "read_conversation") {
		// The card (docs/spec/14 M4): the conversations it found or read, to open, and how many it held back.
		const d = result?.details as Extract<ToolDetails, { type: "conversations" }> | undefined;
		return d?.type === "conversations" && Array.isArray(d.conversations) ? { type: "conversations", conversations: d.conversations, ...(d.withheld ? { withheld: d.withheld } : {}) } : undefined;
	}
	const start = startDetails(tool, args);
	if (!start) return undefined;
	if (tool === "task") {
		const d = (result?.details ?? {}) as { sessionId?: string; status?: "done" | "error" | "stopped"; costUsd?: number };
		return { type: "task", ...(d.sessionId ? { sessionId: d.sessionId } : {}), ...(d.status ? { status: d.status } : {}), ...(typeof d.costUsd === "number" ? { costUsd: d.costUsd } : {}) };
	}
	if (tool === "propose_plan" && start.type === "plan") {
		const d = (result?.details ?? {}) as { approved?: boolean; summary?: string; steps?: string[]; edited?: boolean; note?: string };
		if (!result?.details) return { ...start, outcome: "unanswered" };
		return {
			...start,
			...(d.edited && d.summary ? { summary: d.summary } : {}),
			...(d.edited && d.steps ? { steps: d.steps } : {}),
			outcome: d.approved ? "approved" : output?.startsWith("The plan wasn't answered") ? "unanswered" : "changes",
			...(d.edited ? { edited: true } : {}),
			...(d.note ? { note: d.note } : {}),
		};
	}
	if (tool === "ask_agent") {
		// Who answered, as the engine resolved it, and whether an @mention brought it in (consult.ts).
		const d = (result?.details ?? {}) as { agent?: { id: string; name: string }; joined?: boolean; status?: "replied" | "no_reply" | "failed" };
		return { type: "agent", agent: d.agent ?? (start.type === "agent" ? start.agent : { id: "", name: "agent" }), ...(d.joined ? { joined: true } : {}), ...(d.status ? { status: d.status } : {}) };
	}
	if (tool === "present_files" || tool === "make_app" || tool === "make_image") {
		// The engine's view: absolute paths, sizes and which files were missing (persisted with the result); a picture's model and price.
		const d = result?.details as { files?: unknown; image?: { model?: unknown; costUsd?: unknown; from?: unknown } } | undefined;
		const from = Array.isArray(d?.image?.from) ? d.image.from.filter((f): f is string => typeof f === "string") : [];
		const image = typeof d?.image?.model === "string" ? { model: d.image.model, ...(typeof d.image.costUsd === "number" ? { costUsd: d.image.costUsd } : {}), ...(from.length ? { from } : {}) } : undefined;
		return Array.isArray(d?.files) ? { type: "files", files: d.files as Extract<ToolDetails, { type: "files" }>["files"], ...(image ? { image } : {}) } : start;
	}
	if (tool === "edit" && start.type === "diff") {
		const patch = (result?.details as { patch?: unknown } | undefined)?.patch;
		return typeof patch === "string" ? { ...start, diff: patch } : isError ? undefined : start;
	}
	if (tool === "bash" && start.type === "terminal") {
		const own = background(result?.details);
		const exitCode = (result?.structuredContent as { exit_code?: unknown } | undefined)?.exit_code;
		if (typeof exitCode === "number") return { ...start, ...own, exitCode };
		const reported = /Command exited with code (\d+)\s*$/.exec(output ?? "")?.[1];
		if (reported) return { ...start, ...own, exitCode: Number(reported) };
		return isError ? { ...start, ...own } : { ...start, ...own, exitCode: 0 };
	}
	return start;
}

/**
 * What a background command's result says of it, for its terminal card: Piopio's own (`details.background`, the
 * process), or what a runtime noted (`details.ended`, `details.leftRunning`).
 */
function background(details: unknown): Partial<Extract<ToolDetails, { type: "terminal" }>> {
	const d = (details ?? {}) as { background?: { id?: unknown; status?: unknown; exitCode?: unknown }; ended?: { exitCode?: unknown; stopped?: unknown }; leftRunning?: unknown; movedForMessage?: unknown };
	const out: Partial<Extract<ToolDetails, { type: "terminal" }>> = {};
	if (typeof d.background?.id === "string") {
		out.process = d.background.id;
		if (d.background.status === "stopped") out.ended = { stopped: true };
		else if (d.background.status !== undefined && d.background.status !== "running") out.ended = typeof d.background.exitCode === "number" ? { exitCode: d.background.exitCode } : {};
	}
	if (d.ended) out.ended = { ...(typeof d.ended.exitCode === "number" ? { exitCode: d.ended.exitCode } : {}), ...(d.ended.stopped === true ? { stopped: true } : {}) };
	if (d.leftRunning === true) out.leftRunning = true;
	if (d.movedForMessage === true) out.movedForMessage = true;
	return out;
}

/** A whole new file as a unified patch of added lines (capped). */
export function newFilePatch(content: string): string {
	const lines = content.replace(/\n$/, "").split("\n");
	const shown = lines.slice(0, MAX_WRITE_LINES);
	const body = shown.map((l) => `+${l}`).join("\n");
	const more = lines.length > shown.length ? `\n… ${lines.length - shown.length} more lines` : "";
	return `@@ -0,0 +1,${lines.length} @@\n${body}${more}`;
}

function language(path: string): { language?: string } {
	const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase();
	return ext ? { language: ext } : {};
}
