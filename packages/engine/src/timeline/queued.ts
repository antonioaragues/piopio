import type { QueuedInput } from "@piopio/protocol";

/**
 * What a queued message says when it's reports from side conversations, threads or background tasks and not your own
 * words: "“Export” finished" (several joined by commas); undefined for a message of yours. What waits like that isn't
 * yours to edit or remove (docs/spec/61 §5.4).
 */
export function queuedNote(text: string): string | undefined {
	const report = /(?:^|\n\n)\[(?:Side|Task)\] “([^\n]*?)” \([^)\n]*\) ([a-z ]+)/g;
	if (text.search(report) !== 0) return undefined;
	return [...text.matchAll(report)].map(([, title, word]) => `“${title}” ${word!.trim() === "needs the user" ? "needs you" : word!.trim()}`).join(", ");
}

export function queuedInput(id: string, mode: QueuedInput["mode"], text: string): QueuedInput {
	const note = queuedNote(text);
	return { id, mode, text, ...(note ? { note } : {}) };
}
