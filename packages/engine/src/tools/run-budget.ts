/**
 * An automation's run told where it stands against its budget (roadmap HL1): when its spending passes half, 80% and
 * 95% of the budget, the next tool result ends with one line saying so (`budgetNote`, the same words agents' runs
 * get). It's told the budget itself in its first message (sessions.ts `automationConversation`). Only pi's routes have
 * this extension; Piopio's stop at the budget stays the backstop.
 */
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { budgetNote } from "@piopio/runtime";

export interface RunBudgetBridge {
	/** The run's budget and what it has spent, while this conversation is an automation's run that's going; else nothing. */
	budget(): Promise<{ limitUsd: number; spentUsd: number } | undefined>;
}

export function runBudgetExtension(bridge: RunBudgetBridge): ExtensionFactory {
	return (pi) => {
		let told = 0;
		pi.on("tool_result", async (event) => {
			const b = await bridge.budget().catch(() => undefined);
			if (!b) return undefined;
			const note = budgetNote(b.limitUsd, b.spentUsd, told);
			if (!note) return undefined;
			told = note.mark;
			// Replacing the content drops a structured result unless it's passed on (pi's ToolResultEvent).
			return { content: [...event.content, { type: "text" as const, text: `\n\n${note.line}` }], ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}) };
		});
	};
}
