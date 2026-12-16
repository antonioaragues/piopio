/**
 * Outside agents' state in the Worker (docs/spec/41 MS3), in the registry object's SQLite: whether its MCP server is
 * on, the clients that registered, the grants you approved on your Mac, their tokens (kept only as SHA-256 hashes),
 * each grant's activity and what its questions cost this month. A grant stops working 30 days after it was last used
 * and stays listed until you remove it; revoking removes it and its tokens at once.
 *
 * The same tables and rules as the engine's `outside.db` (engine/src/outside/store.ts), in a copy of its own: the
 * engine's is synchronous over node:sqlite with node:crypto's hashing, and here hashing is Web Crypto's (async) over a
 * Durable Object's `sql`. The tables are prefixed, as they share the registry's database.
 */
import type { OutsideCall, OutsideGrant, OutsideScope } from "@piopio/protocol";

export const GRANT_DAYS = 30;
const DAY_MS = 86_400_000;
/** An access token lasts an hour; a refresh token as long as its grant. */
export const ACCESS_MS = 3_600_000;

export type OutsideClient = { id: string; name: string; redirectUris: string[]; kind: "registered" | "metadata"; createdAt: string };
export type StoredGrant = { id: string; clientId: string; client: string; scope: OutsideScope; createdAt: string; lastUsedAt?: string };

/** SHA-256, hex. */
export async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** SHA-256, base64url: PKCE's S256. */
export async function sha256Base64url(text: string): Promise<string> {
	return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** `bytes` random bytes, base64url. */
export function randomToken(bytes: number): string {
	return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function base64url(bytes: Uint8Array): string {
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type GrantRow = { id: string; client_id: string; client: string; scope: string; created_at: string; last_used_at: string | null };
const fromRow = (row: GrantRow): StoredGrant => ({ id: row.id, clientId: row.client_id, client: row.client, scope: JSON.parse(row.scope) as OutsideScope, createdAt: row.created_at, ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}) });

export class OutsideStore {
	constructor(
		private readonly sql: SqlStorage,
		private readonly now: () => number = Date.now,
	) {
		for (const statement of [
			"CREATE TABLE IF NOT EXISTS outside_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
			"CREATE TABLE IF NOT EXISTS outside_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL)",
			"CREATE TABLE IF NOT EXISTS outside_grants (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, client TEXT NOT NULL, scope TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT)",
			"CREATE TABLE IF NOT EXISTS outside_tokens (hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL)",
			"CREATE INDEX IF NOT EXISTS outside_tokens_grant ON outside_tokens (grant_id)",
			"CREATE TABLE IF NOT EXISTS outside_activity (grant_id TEXT NOT NULL, at TEXT NOT NULL, tool TEXT NOT NULL, conversation TEXT, error INTEGER NOT NULL DEFAULT 0)",
			"CREATE INDEX IF NOT EXISTS outside_activity_grant ON outside_activity (grant_id, at)",
			"CREATE TABLE IF NOT EXISTS outside_spend (grant_id TEXT NOT NULL, month TEXT NOT NULL, usd REAL NOT NULL, PRIMARY KEY (grant_id, month))",
		])
			sql.exec(statement);
	}

	private rows<T>(query: string, ...params: SqlStorageValue[]): T[] {
		return this.sql.exec(query, ...params).toArray() as T[];
	}

	private iso(at = this.now()): string {
		return new Date(at).toISOString();
	}

	get enabled(): boolean {
		return this.rows<{ value: string }>("SELECT value FROM outside_meta WHERE key = 'enabled'")[0]?.value === "1";
	}

	set enabled(on: boolean) {
		this.sql.exec("INSERT INTO outside_meta (key, value) VALUES ('enabled', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", on ? "1" : "0");
	}

	// ── Clients ─────────────────────────────────────────────────────────────

	addClient(client: Omit<OutsideClient, "createdAt">): OutsideClient {
		const made = { ...client, createdAt: this.iso() };
		this.sql.exec(
			"INSERT INTO outside_clients (id, name, redirect_uris, kind, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, redirect_uris = excluded.redirect_uris",
			made.id,
			made.name,
			JSON.stringify(made.redirectUris),
			made.kind,
			made.createdAt,
		);
		return made;
	}

	client(id: string): OutsideClient | undefined {
		const row = this.rows<{ id: string; name: string; redirect_uris: string; kind: OutsideClient["kind"]; created_at: string }>("SELECT * FROM outside_clients WHERE id = ?", id)[0];
		return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[], kind: row.kind, createdAt: row.created_at } : undefined;
	}

	// ── Grants ──────────────────────────────────────────────────────────────

	/** A client's grant: a new consent for the same client replaces its scope. */
	grant(clientId: string, client: string, scope: OutsideScope): StoredGrant {
		const existing = this.rows<{ id: string }>("SELECT id FROM outside_grants WHERE client_id = ?", clientId)[0];
		if (existing) {
			this.sql.exec("UPDATE outside_grants SET client = ?, scope = ?, last_used_at = ? WHERE id = ?", client, JSON.stringify(scope), this.iso(), existing.id);
			return this.find(existing.id)!;
		}
		const id = `grt_${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
		this.sql.exec("INSERT INTO outside_grants (id, client_id, client, scope, created_at) VALUES (?, ?, ?, ?, ?)", id, clientId, client, JSON.stringify(scope), this.iso());
		return this.find(id)!;
	}

	find(id: string): StoredGrant | undefined {
		const row = this.rows<GrantRow>("SELECT * FROM outside_grants WHERE id = ?", id)[0];
		return row ? fromRow(row) : undefined;
	}

	grants(): StoredGrant[] {
		return this.rows<GrantRow>("SELECT * FROM outside_grants ORDER BY created_at").map(fromRow);
	}

	update(id: string, scope: OutsideScope): StoredGrant | undefined {
		this.sql.exec("UPDATE outside_grants SET scope = ? WHERE id = ?", JSON.stringify(scope), id);
		return this.find(id);
	}

	revoke(id: string): boolean {
		const had = this.find(id) !== undefined;
		this.sql.exec("DELETE FROM outside_tokens WHERE grant_id = ?", id);
		this.sql.exec("DELETE FROM outside_activity WHERE grant_id = ?", id);
		this.sql.exec("DELETE FROM outside_spend WHERE grant_id = ?", id);
		this.sql.exec("DELETE FROM outside_grants WHERE id = ?", id);
		return had;
	}

	expiresAt(g: StoredGrant): number {
		return Date.parse(g.lastUsedAt ?? g.createdAt) + GRANT_DAYS * DAY_MS;
	}

	expired(g: StoredGrant): boolean {
		return this.expiresAt(g) <= this.now();
	}

	/** Used now: its 30 days start again. */
	used(id: string): void {
		this.sql.exec("UPDATE outside_grants SET last_used_at = ? WHERE id = ?", this.iso(), id);
	}

	/** As Settings shows it. */
	info(g: StoredGrant): OutsideGrant {
		return { id: g.id, client: g.client, scope: g.scope, createdAt: g.createdAt, ...(g.lastUsedAt ? { lastUsedAt: g.lastUsedAt } : {}), expiresAt: new Date(this.expiresAt(g)).toISOString(), expired: this.expired(g) };
	}

	// ── Activity (41 §7: the last 50 calls, kept 30 days) ───────────────────

	called(grantId: string, tool: string, conversation?: string, error = false): void {
		this.sql.exec("INSERT INTO outside_activity (grant_id, at, tool, conversation, error) VALUES (?, ?, ?, ?, ?)", grantId, this.iso(), tool, conversation ?? null, error ? 1 : 0);
		this.sql.exec("DELETE FROM outside_activity WHERE at < ?", this.iso(this.now() - GRANT_DAYS * DAY_MS));
	}

	activity(grantId: string, limit = 50): OutsideCall[] {
		const rows = this.rows<{ at: string; tool: string; conversation: string | null; error: number }>("SELECT at, tool, conversation, error FROM outside_activity WHERE grant_id = ? ORDER BY at DESC, rowid DESC LIMIT ?", grantId, limit);
		return rows.map((r) => ({ at: r.at, tool: r.tool, ...(r.conversation ? { conversation: r.conversation } : {}), ...(r.error ? { error: true } : {}) }));
	}

	// ── Spend (41 §5: a grant's monthly budget) ─────────────────────────────

	private month(): string {
		return this.iso().slice(0, 7);
	}

	/** What the grant's questions cost this month, in USD. */
	spent(grantId: string): number {
		return this.rows<{ usd: number }>("SELECT usd FROM outside_spend WHERE grant_id = ? AND month = ?", grantId, this.month())[0]?.usd ?? 0;
	}

	addSpend(grantId: string, usd: number): void {
		if (!(usd > 0)) return;
		this.sql.exec("INSERT INTO outside_spend (grant_id, month, usd) VALUES (?, ?, ?) ON CONFLICT (grant_id, month) DO UPDATE SET usd = usd + excluded.usd", grantId, this.month(), usd);
	}

	// ── Tokens ──────────────────────────────────────────────────────────────

	/** A new access token and refresh token for a grant. */
	async issue(grantId: string): Promise<{ access: string; refresh: string; expiresIn: number }> {
		const access = `pio_at_${randomToken(32)}`;
		const refresh = `pio_rt_${randomToken(32)}`;
		const g = this.find(grantId)!;
		this.sql.exec("INSERT INTO outside_tokens (hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)", await sha256Hex(access), grantId, "access", this.now() + ACCESS_MS);
		this.sql.exec("INSERT INTO outside_tokens (hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)", await sha256Hex(refresh), grantId, "refresh", this.expiresAt(g));
		this.sql.exec("DELETE FROM outside_tokens WHERE expires_at < ?", this.now());
		return { access, refresh, expiresIn: ACCESS_MS / 1000 };
	}

	/** The grant a live access token belongs to, or undefined (unknown, expired, revoked, or its grant expired). */
	async check(token: string): Promise<StoredGrant | undefined> {
		const row = this.rows<{ grant_id: string; expires_at: number }>("SELECT grant_id, expires_at FROM outside_tokens WHERE hash = ? AND kind = 'access'", await sha256Hex(token))[0];
		if (!row || row.expires_at <= this.now()) return undefined;
		const g = this.find(row.grant_id);
		return g && !this.expired(g) ? g : undefined;
	}

	/**
	 * A refresh token's grant, the token used up in the same statement: two requests racing with one token can't both
	 * get new ones (hashing is async here, so a check and a later delete could interleave).
	 */
	async takeRefresh(token: string): Promise<StoredGrant | undefined> {
		const row = this.rows<{ grant_id: string; expires_at: number }>("DELETE FROM outside_tokens WHERE hash = ? AND kind = 'refresh' RETURNING grant_id, expires_at", await sha256Hex(token))[0];
		if (!row || row.expires_at <= this.now()) return undefined;
		const g = this.find(row.grant_id);
		return g && !this.expired(g) ? g : undefined;
	}
}
