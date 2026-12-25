/**
 * Full-text search over what sessions show: titles, your messages and finished answers of the active
 * branch. SQLite FTS5 (Node's built-in SQLite) in `search.db`, kept current from session events.
 */
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { ContainerRef, TimelineItem } from "@piopio/protocol";
import { toldMessage } from "./timeline/told.js";

/** Bump to rebuild every session's rows (e.g. when indexed text changes shape). 2: which providers answered. */
export const INDEX_VERSION = 2;

/** Highlight markers in snippets (clients turn them into bold). */
export const MARK_START = "\u0002";
export const MARK_END = "\u0003";

export type SearchHit = { sessionId: string; itemId: string | null; kind: "title" | "user" | "assistant"; at: string; snippet: string };

export class SearchIndex {
	private readonly db: DatabaseSync;
	private readonly insertRow: StatementSync;
	private readonly deleteItemRow: StatementSync;
	/** Conversations kept out of search and the Library (temporary chats, docs/spec/14 M4): nothing of theirs is written. */
	private readonly skipped = new Set<string>();

	constructor(file: string) {
		this.db = new DatabaseSync(file);
		this.db.exec(`
			PRAGMA journal_mode = WAL;
			CREATE VIRTUAL TABLE IF NOT EXISTS rows USING fts5(text, session_id UNINDEXED, item_id UNINDEXED, kind UNINDEXED, at UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
			CREATE TABLE IF NOT EXISTS destinations (id TEXT PRIMARY KEY, ref TEXT NOT NULL, title TEXT NOT NULL, at TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS indexed (session_id TEXT PRIMARY KEY, version INTEGER NOT NULL);
			-- Who answered in a session (docs/spec/14 M4): a provider once seen stays, even if its branch is left, because
			-- what came before it was sent to it.
			CREATE TABLE IF NOT EXISTS answered (session_id TEXT NOT NULL, provider TEXT NOT NULL, PRIMARY KEY (session_id, provider));
		`);
		this.insertRow = this.db.prepare("INSERT INTO rows (text, session_id, item_id, kind, at) VALUES (?, ?, ?, ?, ?)");
		this.deleteItemRow = this.db.prepare("DELETE FROM rows WHERE session_id = ? AND item_id = ?");
	}

	setDestination(id: string, ref: ContainerRef, title: string, at: string): void {
		// A conversation kept out of the index leaves no trace in it, its title included (a temporary chat's is its first message).
		if (this.skips(id)) return;
		this.db.prepare("INSERT OR REPLACE INTO destinations VALUES (?, ?, ?, ?)").run(id, JSON.stringify(ref), title, at);
	}
	destination(id: string): { ref: ContainerRef; title: string; at: string } | undefined {
		const row = this.db.prepare("SELECT ref, title, at FROM destinations WHERE id = ?").get(id) as { ref: string; title: string; at: string } | undefined;
		return row ? { ...row, ref: JSON.parse(row.ref) as ContainerRef } : undefined;
	}
	deleteContainer(id: string): void {
		const rows = this.db.prepare("SELECT id, ref FROM destinations").all() as { id: string; ref: string }[];
		for (const row of rows) if ((JSON.parse(row.ref) as ContainerRef).id === id) {
			this.deleteSession(row.id);
			this.db.prepare("DELETE FROM destinations WHERE id = ?").run(row.id);
		}
	}

	/** Keeps a conversation (and an agent's conversations, "<id>/…") out of the index, or lets it in again. */
	skip(sessionId: string, on: boolean): void {
		if (on) this.skipped.add(sessionId);
		else this.skipped.delete(sessionId);
	}

	skips(sessionId: string): boolean {
		return this.skipped.size > 0 && this.skipped.has(sessionId.split("/")[0]!);
	}

	isIndexed(sessionId: string): boolean {
		const row = this.db.prepare("SELECT version FROM indexed WHERE session_id = ?").get(sessionId) as { version: number } | undefined;
		return row?.version === INDEX_VERSION;
	}

	/** Replaces everything indexed for a session (open, branch switch, backfill). */
	replaceSession(sessionId: string, title: string, at: string, items: readonly TimelineItem[]): void {
		if (this.skips(sessionId)) return;
		this.transaction(() => {
			this.db.prepare("DELETE FROM rows WHERE session_id = ?").run(sessionId);
			this.insertRow.run(title, sessionId, null, "title", at);
			for (const item of items) this.insert(sessionId, item);
			this.db.prepare("INSERT INTO indexed (session_id, version) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET version = excluded.version").run(sessionId, INDEX_VERSION);
		});
	}

	upsertItem(sessionId: string, item: TimelineItem, replacing?: string): void {
		if (this.skips(sessionId)) return;
		this.transaction(() => {
			this.deleteItemRow.run(sessionId, replacing ?? item.id);
			if (replacing) this.deleteItemRow.run(sessionId, item.id);
			this.insert(sessionId, item);
		});
	}

	removeItem(sessionId: string, itemId: string): void {
		this.deleteItemRow.run(sessionId, itemId);
	}

	setTitle(sessionId: string, title: string, at: string): void {
		if (this.skips(sessionId)) return;
		this.transaction(() => {
			this.db.prepare("DELETE FROM rows WHERE session_id = ? AND kind = 'title'").run(sessionId);
			this.insertRow.run(title, sessionId, null, "title", at);
		});
	}

	deleteSession(sessionId: string): void {
		this.db.prepare("DELETE FROM rows WHERE session_id = ?").run(sessionId);
		this.db.prepare("DELETE FROM indexed WHERE session_id = ?").run(sessionId);
		this.db.prepare("DELETE FROM answered WHERE session_id = ?").run(sessionId);
	}

	/** The providers that answered in a session ("openrouter", an endpoint's id, "faux"). */
	providers(sessionId: string): string[] {
		return (this.db.prepare("SELECT provider FROM answered WHERE session_id = ?").all(sessionId) as { provider: string }[]).map((r) => r.provider);
	}

	/** Every word must match (prefix match on each), best first. */
	search(query: string, limit = 30): SearchHit[] {
		const match = toMatch(query);
		if (!match) return [];
		const rows = this.db
			.prepare(`SELECT session_id, item_id, kind, at, snippet(rows, 0, '${MARK_START}', '${MARK_END}', '…', 16) AS snippet FROM rows WHERE rows MATCH ? ORDER BY bm25(rows) LIMIT ?`)
			.all(match, limit) as { session_id: string; item_id: string | null; kind: SearchHit["kind"]; at: string; snippet: string }[];
		return rows.map((r) => ({ sessionId: r.session_id, itemId: r.item_id, kind: r.kind, at: r.at, snippet: r.snippet.replace(/\s+/g, " ").trim() }));
	}

	close(): void {
		this.db.close();
	}

	private insert(sessionId: string, item: TimelineItem): void {
		const provider = item.kind === "assistant" && item.status !== "streaming" ? item.model?.split("/")[0] : undefined;
		if (provider) this.db.prepare("INSERT OR IGNORE INTO answered (session_id, provider) VALUES (?, ?)").run(sessionId, provider);
		const text = indexText(item);
		if (text) this.insertRow.run(text, sessionId, item.id, item.kind, item.at);
	}

	private transaction(body: () => void): void {
		this.db.exec("BEGIN");
		try {
			body();
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}
}

/** What a timeline item contributes to search (nothing while it streams). */
export function indexText(item: TimelineItem): string | undefined {
	// What a coordinator told you is a message (docs/spec/61).
	const message = toldMessage(item);
	if (message) return message.parts[0]!.text;
	if (item.kind === "user") return [item.text, ...(item.attachments ?? []).map((a) => a.name)].join("\n");
	if (item.kind === "assistant" && item.status !== "streaming") {
		const text = item.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
		return text.trim() ? text : undefined;
	}
	return undefined;
}

export function toMatch(query: string): string | undefined {
	const words = query.split(/\s+/).map((w) => w.replace(/["*^():]/g, "")).filter((w) => w.length > 0);
	return words.length > 0 ? words.map((w) => `"${w}"*`).join(" ") : undefined;
}
