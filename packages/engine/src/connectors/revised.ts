/** A connected app's call allowed with the user's changes (docs/spec/59 §4.2, §4.3). */
import type { ApprovalAsk, DecisionField, DecisionFieldEdit } from "@piopio/protocol";
import { changedArgs } from "@piopio/runtime";
import type { ConnectorTool } from "./tools.js";

/**
 * `args`: what the call runs with now; none when the change is already in the app (a saved draft). `ask`: the card with
 * the changes. `shown`: what the call has to show when it runs, or it asks again.
 */
export type Revised = { args?: Record<string, unknown>; ask: ApprovalAsk; shown: DecisionField[] };

export type ApplyRevision = (tool: string, args: Record<string, unknown>, change: { edits: DecisionFieldEdit[]; ask: ApprovalAsk }) => Promise<Revised>;

/** Changes the draft, for a tool that sends one; for the rest, the arguments. Throws when the app doesn't take it. */
export function applyRevision(tools: () => readonly ConnectorTool[]): ApplyRevision {
	return async (name, args, { edits, ask }) => {
		const tool = tools().find((t) => t.name === name);
		if (tool?.revise) return { ask, shown: (await tool.revise(args, edits)).fields ?? [] };
		return { args: changedArgs(name, args, edits), ask, shown: ask.fields ?? [] };
	};
}
