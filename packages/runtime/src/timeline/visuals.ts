/** Which visuals of a turn stand (docs/spec/25 §3.4): what the app draws, and what a channel sends. */
import type { TimelineItem } from "@piopio/protocol";

export const SHOW_VISUAL = "show_visual";

/** What makes two visuals of a turn the same one. */
export const visualKey = (args: unknown): string => {
	const title = (args as { title?: unknown } | undefined)?.title;
	return typeof title === "string" ? title.trim().toLowerCase() : "";
};

/**
 * The visuals a later one replaces (docs/spec/25 §3.4): within a turn (until the next message to the model), a
 * `show_visual` with the same title takes the place of the earlier ones, which fold into the turn's steps. A call that
 * failed replaces nothing.
 */
export function replacedVisuals(items: readonly TimelineItem[]): Set<string> {
	const replaced = new Set<string>();
	let latest = new Map<string, string>();
	for (const item of items) {
		if (item.kind === "user" || item.kind === "agent_msg") latest = new Map();
		// Calls from a codemode script count too: they're cards like the others.
		if (item.kind !== "tool" || item.tool !== SHOW_VISUAL) continue;
		const key = visualKey(item.args);
		if (!key) continue;
		const before = latest.get(key);
		if (item.status === "error") {
			if (!before) latest.set(key, item.id);
			continue;
		}
		if (before) replaced.add(before);
		latest.set(key, item.id);
	}
	return replaced;
}
