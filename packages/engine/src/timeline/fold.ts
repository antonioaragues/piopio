/** How a turn's tool calls fold into steps lines for clients that ask for it (`fold` in sessions.open and sessions.subscribe). */
import type { TimelineItem, ToolItem } from "@piopio/protocol";
import { groupSteps } from "@piopio/runtime";
import { replacedVisuals } from "../tools/visuals.js";
import { told } from "./told.js";

/** Subagents keep their own card (it opens their session). */
/** Tools that stay their own item when steps fold: subagent tasks, questions you answered, plans, files handed over, visuals and apps made (they read as part of the conversation). */
const keepAlone = (tool: ToolItem) => tool.tool === "make_app" || tool.tool === "task" || tool.tool === "ask_user" || tool.tool === "ask_owner" || tool.tool === "ask_agent" || tool.tool === "side_offer" || tool.tool === "propose_learnings" || tool.tool === "side_start" || tool.tool === "side_handoff" || tool.tool === "side_propose" || tool.tool === "automate" || tool.tool === "make_factory" || tool.tool === "change_automation" || tool.tool === "propose_plan" || tool.tool === "present_files" || tool.tool === "make_image" || tool.tool === "show_visual";
/**
 * Folds a turn's tool calls into steps lines; a visual that a later one replaced (docs/spec/25 §3.4) folds in too. In a
 * coordinator (docs/spec/61), so does what it wrote besides what it told you.
 */
export const fold = (all: readonly TimelineItem[], coordinator = false): TimelineItem[] => {
	const items = told(all, coordinator);
	const replaced = replacedVisuals(items);
	return groupSteps(items, (tool) => keepAlone(tool) && !replaced.has(tool.id));
};
