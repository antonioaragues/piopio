/**
 * Secrets live in the app's Keychain. The engine asks the connected client with a reverse `secrets.get` request and
 * caches the answer in memory only; provider sign-ins and refreshed tokens go back with `secrets.set` /
 * `secrets.delete` (clients that offer them).
 * With no app to answer (a background engine with the app closed), it reads them through `piopio-secrets`, a helper
 * app in Piopio.app signed with the app's keychain access group (apps/mac/App/SecretsHelper, docs/spec/02 §7).
 * `PIOPIO_SECRETS_HELPER` is its path: the app and the engine launcher set it. Read-only: writes wait for the app.
 * Dev fallback: `PIOPIO_ALLOW_ENV_SECRETS=1` lets `OPENROUTER_API_KEY` from the environment answer.
 */
import { execFile } from "node:child_process";
import { SECRET_OPENROUTER } from "@piopio/protocol";

export type SecretRequester = (name: string, purpose: string) => Promise<string | null>;
/** A client that can also store and remove secrets. */
export type SecretWriter = { set(name: string, value: string): Promise<void>; delete(name: string): Promise<void> };
/** Reads secrets with no app connected. `read`: the value, null when there's none, undefined when it can't tell. */
export type SecretReader = { status(): Promise<boolean>; read(name: string): Promise<string | null | undefined> };

export const ENV_FALLBACK: Record<string, string> = { [SECRET_OPENROUTER]: "OPENROUTER_API_KEY" };

/** `piopio-secrets`' exit codes (apps/mac/Sources/PiopioKit/SecretsHelper.swift). */
export const HELPER_EXIT = { found: 0, missing: 1, unavailable: 2, refused: 3 } as const;

/** The helper at `path`, if there is one. An ad hoc build's helper has no access group: it answers "unavailable". */
export function keychainHelper(path: string | undefined, timeoutMs = 10_000): SecretReader | undefined {
	if (!path) return undefined;
	const run = (args: string[]) =>
		new Promise<{ code: number | undefined; stdout: string }>((resolve) => {
			execFile(path, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, encoding: "utf8" }, (error, stdout) => {
				// A non-zero exit has a numeric code; a helper that couldn't start or was killed doesn't.
				const code = error ? (typeof error.code === "number" && !error.killed ? error.code : undefined) : 0;
				resolve({ code, stdout });
			});
		});
	let status: Promise<boolean> | undefined;
	return {
		status: () => (status ??= run(["status"]).then((r) => r.code === HELPER_EXIT.found)),
		read: async (name) => {
			const { code, stdout } = await run(["get", name]);
			if (code === HELPER_EXIT.found && stdout) return stdout;
			if (code === HELPER_EXIT.missing) return null;
			// Refused: this engine runs in a sandbox (a test, a dev copy started from a Build command). It never will read.
			if (code === HELPER_EXIT.unavailable || code === HELPER_EXIT.refused) status = Promise.resolve(false);
			return undefined;
		},
	};
}

type Requester = { ask: SecretRequester; owner: boolean };

export class SecretBroker {
	private requesters: Requester[] = [];
	private writers: SecretWriter[] = [];
	private cache = new Map<string, string>();
	/** Names the helper has none of, until the app says a secret changed or connects (only the app adds secrets). */
	private helperMisses = new Set<string>();
	/** One helper run per name at a time (runs due at once all want the same key). */
	private helperReads = new Map<string, Promise<string | null | undefined>>();
	/** Writes made while no client could store them; flushed when one connects. */
	private pending = new Map<string, string | null>();
	private waiting: (() => void)[] = [];

	/** Keys the dev fallback read from the environment when the broker was made (main.ts then drops them from it). */
	private readonly envKeys = new Map<string, string>();

	constructor(
		env: NodeJS.ProcessEnv = process.env,
		private readonly helper: SecretReader | undefined = keychainHelper(env.PIOPIO_SECRETS_HELPER || undefined),
	) {
		if (env.PIOPIO_ALLOW_ENV_SECRETS === "1") for (const [name, envName] of Object.entries(ENV_FALLBACK)) if (env[envName]) this.envKeys.set(name, env[envName]!);
	}

	/**
	 * Registers a client able to answer `secrets.get`; returns an unregister function. A client with a writer (the app)
	 * owns the Keychain: its "none" is final, while other clients' misses (piopio-cli's own keychain) still ask the helper.
	 */
	addRequester(requester: SecretRequester, writer?: SecretWriter): () => void {
		const entry: Requester = { ask: requester, owner: Boolean(writer) };
		this.requesters.push(entry);
		this.helperMisses.clear();
		for (const wake of this.waiting.splice(0)) wake();
		if (writer) {
			this.writers.push(writer);
			void this.flush();
		}
		return () => {
			this.requesters = this.requesters.filter((r) => r !== entry);
			if (writer) this.writers = this.writers.filter((w) => w !== writer);
		};
	}

	/** Whether any client can answer right now (a miss without one isn't an answer). */
	get connected(): boolean {
		return this.requesters.length > 0;
	}

	/**
	 * Resolves true at once when secrets can be read (a client is connected, or the helper can read the Keychain), else
	 * once a client connects, or after `timeoutMs` (true if one did). Work that starts on its own right after the
	 * engine does (a fire missed while the Mac slept) waits for it, so it doesn't fail for a key nobody could read yet.
	 */
	async whenReadable(timeoutMs: number): Promise<boolean> {
		if (this.connected) return true;
		if (this.helper && (await this.helper.status().catch(() => false))) return true;
		if (this.connected) return true; // one connected while the helper answered
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this.waiting = this.waiting.filter((w) => w !== wake);
				resolve(this.connected);
			}, timeoutMs);
			timer.unref?.();
			const wake = () => (clearTimeout(timer), resolve(true));
			this.waiting.push(wake);
		});
	}

	/** Stores a secret in the client's Keychain; kept in memory (and retried) when no client can store it. */
	async set(name: string, value: string): Promise<void> {
		this.cache.set(name, value);
		this.pending.set(name, value);
		await this.flush();
	}

	async delete(name: string): Promise<void> {
		this.cache.delete(name);
		this.pending.set(name, null);
		await this.flush();
	}

	private async flush(): Promise<void> {
		const writer = this.writers.at(-1);
		if (!writer) return;
		for (const [name, value] of [...this.pending]) {
			try {
				if (value === null) await writer.delete(name);
				else await writer.set(name, value);
				if (this.pending.get(name) === value) this.pending.delete(name);
			} catch {
				// keep it for the next client
			}
		}
	}

	async get(name: string, purpose: string): Promise<string | null> {
		const cached = this.cache.get(name);
		if (cached) return cached;
		if (this.pending.get(name) === null) return null;
		// Newest client first: it is the one the user is looking at.
		let ownerAnswered = false;
		for (const requester of [...this.requesters].reverse()) {
			try {
				const value = await requester.ask(name, purpose);
				if (value) {
					this.cache.set(name, value);
					return value;
				}
				ownerAnswered ||= requester.owner;
			} catch {
				// try the next client
			}
		}
		// No app answered (none connected, or it failed): the helper reads the same Keychain.
		if (!ownerAnswered && this.helper && !this.helperMisses.has(name)) {
			let read = this.helperReads.get(name);
			if (!read) {
				read = this.helper.read(name).catch(() => undefined);
				this.helperReads.set(name, read);
				void read.finally(() => this.helperReads.delete(name));
			}
			const value = await read;
			if (value) {
				this.cache.set(name, value);
				return value;
			}
			if (value === null) this.helperMisses.add(name);
		}
		const fromEnv = this.envKeys.get(name);
		if (fromEnv) {
			this.cache.set(name, fromEnv);
			return fromEnv;
		}
		return null;
	}

	forget(name: string): void {
		this.cache.delete(name);
		this.helperMisses.delete(name);
	}
}
