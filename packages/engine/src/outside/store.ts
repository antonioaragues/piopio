/**
 * Outside agents' state (docs/spec/41 §5, §10), in the engine's `outside.db`: whether the server is on, the clients
 * that registered (dynamic registration, or a client ID metadata document), the grants you approved, and their tokens,
 * kept only as SHA-256 hashes. A grant stops working 30 days after it was last used and stays listed, expired, until
 * you remove it; revoking removes it and its tokens at once.
 */
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { OutsideCall, OutsideGrant, OutsideScope } from "@piopio/protocol";
import { SQLITE_PRAGMAS } from "../requests.js";

export const GRANT_DAYS = 30;
const DAY_MS = 86_400_000;
/** An access token lasts an hour; a refresh token as long as its grant. */
export const ACCESS_MS = 3_600_000;

export type OutsideClient = { id: string; name: string; redirectUris: string[]; kind: "registered" | "metadata"; createdAt: string };
export type StoredGrant = { id: string; clientId: string; client: string; scope: OutsideScope; createdAt: string; lastUsedAt?: string };

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export class OutsideStore {
	private readonly db: DatabaseSync;

	constructor(
		file: string,
		private readonly now: () => number = Date.now,
	) {
		this.db = new DatabaseSync(file);
		this.db.exec(SQLITE_PRAGMAS);
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS grants (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, client TEXT NOT NULL, scope TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
			CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL);
			CREATE INDEX IF NOT EXISTS tokens_grant ON tokens (grant_id);
			CREATE TABLE IF NOT EXISTS activity (grant_id TEXT NOT NULL, at TEXT NOT NULL, tool TEXT NOT NULL, conversation TEXT, error INTEGER NOT NULL DEFAULT 0);
			CREATE INDEX IF NOT EXISTS activity_grant ON activity (grant_id, at);
		`);
	}

	get enabled(): boolean {
		return (this.db.prepare("SELECT value FROM meta WHERE key = 'enabled'").get() as { value: string } | undefined)?.value === "1";
	}

	set enabled(on: boolean) {
		this.db.prepare("INSERT INTO meta (key, value) VALUES ('enabled', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(on ? "1" : "0");
	}

	// ── Clients ─────────────────────────────────────────────────────────────

	addClient(client: Omit<OutsideClient, "createdAt">): OutsideClient {
		const made = { ...client, createdAt: new Date(this.now()).toISOString() };
		this.db
			.prepare("INSERT INTO clients (id, name, redirect_uris, kind, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, redirect_uris = excluded.redirect_uris")
			.run(made.id, made.name, JSON.stringify(made.redirectUris), made.kind, made.createdAt);
		return made;
	}

	client(id: string): OutsideClient | undefined {
		const row = this.db.prepare("SELECT * FROM clients WHERE id = ?").get(id) as { id: string; name: string; redirect_uris: string; kind: OutsideClient["kind"]; created_at: string } | undefined;
		return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[], kind: row.kind, createdAt: row.created_at } : undefined;
	}

	// ── Grants ──────────────────────────────────────────────────────────────

	/** A client's grant: a new consent for the same client replaces its scope. */
	grant(clientId: string, client: string, scope: OutsideScope): StoredGrant {
		const existing = this.db.prepare("SELECT id FROM grants WHERE client_id = ?").get(clientId) as { id: string } | undefined;
		const at = new Date(this.now()).toISOString();
		if (existing) {
			this.db.prepare("UPDATE grants SET client = ?, scope = ?, last_used_at = ? WHERE id = ?").run(client, JSON.stringify(scope), at, existing.id);
			return this.find(existing.id)!;
		}
		const id = `grt_${randomBytes(8).toString("hex")}`;
		this.db.prepare("INSERT INTO grants (id, client_id, client, scope, created_at) VALUES (?, ?, ?, ?, ?)").run(id, clientId, client, JSON.stringify(scope), at);
		return this.find(id)!;
	}

	find(id: string): StoredGrant | undefined {
		const row = this.db.prepare("SELECT * FROM grants WHERE id = ?").get(id) as GrantRow | undefined;
		return row ? fromRow(row) : undefined;
	}

	grants(): StoredGrant[] {
		return (this.db.prepare("SELECT * FROM grants ORDER BY created_at").all() as GrantRow[]).map(fromRow);
	}

	update(id: string, scope: OutsideScope): StoredGrant | undefined {
		this.db.prepare("UPDATE grants SET scope = ? WHERE id = ?").run(JSON.stringify(scope), id);
		return this.find(id);
	}

	revoke(id: string): boolean {
		this.db.prepare("DELETE FROM tokens WHERE grant_id = ?").run(id);
		this.db.prepare("DELETE FROM activity WHERE grant_id = ?").run(id);
		return Number(this.db.prepare("DELETE FROM grants WHERE id = ?").run(id).changes) > 0;
	}

	expiresAt(g: StoredGrant): number {
		return Date.parse(g.lastUsedAt ?? g.createdAt) + GRANT_DAYS * DAY_MS;
	}

	expired(g: StoredGrant): boolean {
		return this.expiresAt(g) <= this.now();
	}

	/** Used now: its 30 days start again. */
	used(id: string): void {
		this.db.prepare("UPDATE grants SET last_used_at = ? WHERE id = ?").run(new Date(this.now()).toISOString(), id);
	}

	/** As Settings shows it. */
	info(g: StoredGrant): OutsideGrant {
		return { id: g.id, client: g.client, scope: g.scope, createdAt: g.createdAt, ...(g.lastUsedAt ? { lastUsedAt: g.lastUsedAt } : {}), expiresAt: new Date(this.expiresAt(g)).toISOString(), expired: this.expired(g) };
	}

	// ── Activity (41 §7: the last 50 calls, kept 30 days) ───────────────────

	called(grantId: string, tool: string, conversation?: string, error = false): void {
		this.db.prepare("INSERT INTO activity (grant_id, at, tool, conversation, error) VALUES (?, ?, ?, ?, ?)").run(grantId, new Date(this.now()).toISOString(), tool, conversation ?? null, error ? 1 : 0);
		this.db.prepare("DELETE FROM activity WHERE at < ?").run(new Date(this.now() - GRANT_DAYS * DAY_MS).toISOString());
	}

	activity(grantId: string, limit = 50): OutsideCall[] {
		const rows = this.db.prepare("SELECT at, tool, conversation, error FROM activity WHERE grant_id = ? ORDER BY at DESC, rowid DESC LIMIT ?").all(grantId, limit) as { at: string; tool: string; conversation: string | null; error: number }[];
		return rows.map((r) => ({ at: r.at, tool: r.tool, ...(r.conversation ? { conversation: r.conversation } : {}), ...(r.error ? { error: true } : {}) }));
	}

	// ── Tokens ──────────────────────────────────────────────────────────────

	/** A new access token and refresh token for a grant (a refresh replaces the old pair's refresh token). */
	issue(grantId: string): { access: string; refresh: string; expiresIn: number } {
		const access = `pio_at_${randomBytes(32).toString("base64url")}`;
		const refresh = `pio_rt_${randomBytes(32).toString("base64url")}`;
		const g = this.find(grantId)!;
		const insert = this.db.prepare("INSERT INTO tokens (hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)");
		insert.run(hash(access), grantId, "access", this.now() + ACCESS_MS);
		insert.run(hash(refresh), grantId, "refresh", this.expiresAt(g));
		this.db.prepare("DELETE FROM tokens WHERE expires_at < ?").run(this.now());
		return { access, refresh, expiresIn: ACCESS_MS / 1000 };
	}

	/** The grant a live token belongs to, or undefined (unknown, expired, revoked, or its grant expired). */
	check(token: string, kind: "access" | "refresh"): StoredGrant | undefined {
		const row = this.db.prepare("SELECT grant_id, expires_at FROM tokens WHERE hash = ? AND kind = ?").get(hash(token), kind) as { grant_id: string; expires_at: number } | undefined;
		if (!row || row.expires_at <= this.now()) return undefined;
		const g = this.find(row.grant_id);
		return g && !this.expired(g) ? g : undefined;
	}

	/** A refresh token is used once. */
	spend(token: string): void {
		this.db.prepare("DELETE FROM tokens WHERE hash = ?").run(hash(token));
	}

	close(): void {
		this.db.close();
	}
}

type GrantRow = { id: string; client_id: string; client: string; scope: string; created_at: string; last_used_at: string | null };
const fromRow = (row: GrantRow): StoredGrant => ({ id: row.id, clientId: row.client_id, client: row.client, scope: JSON.parse(row.scope) as OutsideScope, createdAt: row.created_at, ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}) });
