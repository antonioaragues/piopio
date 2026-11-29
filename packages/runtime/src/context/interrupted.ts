/**
 * A tool call cut off by a restart (the engine stopped, the Mac slept or crashed while it ran). pi-durable doesn't run it
 * again, since none of Piopio's tools is declared replay-safe, and gives the model an `interrupted` error. What the call
 * does may have happened anyway: the email left, the event exists, the message reached the person. Left alone, a model
 * reads "interrupted" as "didn't happen" and does it again (re-audit 2026-11-25 §5.2). So the result says so first.
 *
 * One rule for every tool, not a list of the ones with outside effects: a list would miss the next one added, and for a
 * tool that only reads, checking again costs nothing.
 */
import type { ToolExecutionResult } from "@earendil-works/pi-durable";

export const INTERRUPTED_NOTE =
	"Piopio stopped while this was running (a restart, or the Mac slept), so it may already have happened, or partly. Before doing it again, check whether it did: look for the email in Sent, the event in the calendar, the message in the conversation, the file on disk. Never send a message or an email again without checking.";

/** The result with the note in front, when the call was cut off by a restart; undefined otherwise. */
export function afterInterruption(result: ToolExecutionResult): ToolExecutionResult | undefined {
	if (!result.diagnostics?.some((d) => d.code === "interrupted")) return undefined;
	return { ...result, isError: true, output: [{ type: "text", text: INTERRUPTED_NOTE }, ...(result.output ?? [])] };
}
