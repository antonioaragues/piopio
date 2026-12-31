/** How a turn's tool calls fold into steps lines for clients that ask for it (`fold` in sessions.open and sessions.subscribe). */
import type { TimelineItem, ToolItem } from "@piopio/protocol";
import { groupSteps } from "@piopio/runtime";
import { replacedVisuals } from "../tools/visuals.js";
import { told } from "./told.js";

/** Subagents keep their own card (it opens their session). */
/** Tools that stay their own item when steps fold: subagent tasks, background commands, questions you answered, plans, files handed over, visuals and apps made (they read as part of the conversation). */
const keepAlone = (tool: ToolItem) => (tool.tool === "bash" && (tool.args as { background?: unknown } | undefined)?.background === true) || tool.tool === "make_app" || tool.tool === "task" || tool.tool === "ask_user" || tool.tool === "ask_owner" || tool.tool === "ask_agent" || tool.tool === "side_offer" || tool.tool === "propose_learnings" || tool.tool === "side_start" || tool.tool === "side_handoff" || tool.tool === "side_propose" || tool.tool === "automate" || tool.tool === "make_factory" || tool.tool === "change_automation" || tool.tool === "propose_plan" || tool.tool === "present_files" || tool.tool === "make_image" || tool.tool === "show_visual";
/**
 * Folds a turn's tool calls into steps lines; a visual that a later one replaced (docs/spec/25 §3.4) folds in too. In a
 * coordinator (docs/spec/61), so does what it wrote besides what it told you.
 */
export const fold = (all: readonly TimelineItem[], coordinator = false): TimelineItem[] => {
	const items = told(all, coordinator);
	const replaced = replacedVisuals(items);
	const grouped = groupSteps(items, (tool) => keepAlone(tool) && !replaced.has(tool.id));
	return coordinator ? threadsTogether(grouped) : grouped;
};

type Steps = Extract<TimelineItem, { kind: "steps" }>;

/**
 * The threads a coordinator starts one after another read as one list (docs/spec/61 §5.5): what it thinks and does
 * between them joins the line above the first, until it says something. The rows never move, so a view that follows
 * the conversation only has a line to update.
 */
function threadsTogether(items: readonly TimelineItem[]): TimelineItem[] {
	const out: TimelineItem[] = [];
	/** Where the run's line is, and its first thread; undefined outside a run. */
	let line: number | undefined;
	let first: number | undefined;
	for (const item of items) {
		if (item.kind === "steps" && first !== undefined) {
			if (line === undefined) {
				out.splice(first, 0, item);
				line = first++;
			} else out[line] = joined(out[line] as Steps, item);
			continue;
		}
		if (item.kind === "steps") line = out.length;
		else if (item.kind === "tool" && item.tool === "side_start") first ??= out.length;
		else if (item.kind !== "checkpoint" && !(item.kind === "assistant" && item.status === "streaming" && !item.parts.some((p) => p.type === "text" && p.text.trim()))) line = first = undefined;
		out.push(item);
	}
	return out;
}

function joined(a: Steps, b: Steps): Steps {
	const thinking = [a.thinking, b.thinking].filter(Boolean).join("\n\n");
	const ms = a.thinkingMs === undefined && b.thinkingMs === undefined ? undefined : (a.thinkingMs ?? 0) + (b.thinkingMs ?? 0);
	return { ...a, tools: [...a.tools, ...b.tools], ...(thinking ? { thinking } : {}), ...(ms !== undefined ? { thinkingMs: ms } : {}), ...(b.thinkingLive ? { thinkingLive: b.thinkingLive } : {}) };
}
