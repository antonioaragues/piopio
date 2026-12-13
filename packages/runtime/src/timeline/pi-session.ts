/**
 * A chat's history between its two homes (docs/spec/30 K2): on the Mac a pi SDK session file (JSON lines, a tree of
 * entries by `parentId`), in the Cloudflare Worker a pi-durable conversation (entries of kind `pi.user`,
 * `pi.assistant`, `pi.tool-result`). Both hold pi-ai's own messages, so the history crosses as those messages: read
 * from the file's active branch, written as durable entries, read back and written as a file again.
 *
 * What only one side has stays there: compaction summaries (the raw messages they summarized are kept on both sides,
 * so the history is whole), a pi SDK session's model and label changes, pi-durable's resets.
 */
type Role = "user" | "assistant" | "toolResult";
/** A pi-ai message, as both sides store it (only its role is read here). */
export type PiHistoryMessage = { role: Role; [key: string]: unknown };

const KIND: Record<Role, string> = { user: "pi.user", assistant: "pi.assistant", toolResult: "pi.tool-result" };
const ROLE: Record<string, Role> = { "pi.user": "user", "pi.assistant": "assistant", "pi.tool-result": "toolResult" };

/** The messages on a pi SDK session file's active branch (its last entry back to the first), oldest first. */
export function piSessionMessages(text: string): PiHistoryMessage[] {
	const entries = new Map<string, { parentId: string | null; type: string; message?: PiHistoryMessage }>();
	let last: string | undefined;
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		let entry: { type?: string; id?: string; parentId?: string | null; message?: PiHistoryMessage };
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		if (entry.type === "session" || !entry.id) continue;
		entries.set(entry.id, { parentId: entry.parentId ?? null, type: entry.type ?? "", ...(entry.message ? { message: entry.message } : {}) });
		last = entry.id;
	}
	const branch: PiHistoryMessage[] = [];
	const seen = new Set<string>();
	for (let id = last; id && !seen.has(id); id = entries.get(id)?.parentId ?? undefined) {
		seen.add(id);
		const entry = entries.get(id);
		if (entry?.type === "message" && entry.message && entry.message.role in KIND) branch.push(entry.message);
	}
	return branch.reverse();
}

/** A pi SDK session file with these messages, one after another, working in `cwd`. */
export function piSessionFile(messages: readonly PiHistoryMessage[], o: { id: string; cwd: string; now?: Date }): string {
	const at = (o.now ?? new Date()).toISOString();
	const lines = [JSON.stringify({ type: "session", version: 3, id: o.id, timestamp: at, cwd: o.cwd })];
	let parentId: string | null = null;
	messages.forEach((message, i) => {
		const id = `m${String(i).padStart(6, "0")}${o.id.replace(/[^a-z0-9]/gi, "").slice(-6)}`;
		lines.push(JSON.stringify({ type: "message", id, parentId, timestamp: at, message }));
		parentId = id;
	});
	return `${lines.join("\n")}\n`;
}

/** Messages as pi-durable entry drafts (`tx.appendEntry`), for a conversation that starts with this history. */
export function durableEntries(messages: readonly PiHistoryMessage[]): { kind: string; model: PiHistoryMessage[] }[] {
	return messages.filter((m) => m.role in KIND).map((m) => ({ kind: KIND[m.role], model: [m] }));
}

/** The messages a pi-durable conversation's entries hold, oldest first. */
export function durableMessages(entries: readonly { kind: string; model?: readonly unknown[] }[]): PiHistoryMessage[] {
	return entries.filter((e) => e.kind in ROLE && e.model?.length).map((e) => e.model![0] as PiHistoryMessage);
}
