/**
 * A Piopio Server's secrets (docs/spec/33 §6.1): the Mac keeps them in its Keychain, a server has none, so it keeps
 * them in one file in its data folder, encrypted (AES-256-GCM) with a key it makes on first start and keeps beside it,
 * both readable by its own user only. Model keys arrive from the Mac (`server.secrets`, at pairing and Update);
 * what the engine stores itself (a Telegram bot's token, a refreshed sign-in) is written here.
 *
 * The key beside the file protects a copy of the file alone (a backup sent somewhere), not a copy of the folder.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import type { SecretWriter } from "../secrets.js";

type Sealed = { v: 1; iv: string; tag: string; data: string };

export class FileSecretStore implements SecretWriter {
	private readonly file: string;
	private readonly keyFile: string;
	private values?: Map<string, string>;

	constructor(home: string) {
		this.file = join(home, "secrets.enc");
		this.keyFile = join(home, "secrets.key");
	}

	private key(): Buffer {
		if (!existsSync(this.keyFile)) {
			writeFileSync(this.keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });
			chmodSync(this.keyFile, 0o600);
		}
		const key = Buffer.from(readFileSync(this.keyFile, "utf8").trim(), "base64");
		if (key.length !== 32) throw new Error(`${this.keyFile} isn't a key this server made.`);
		return key;
	}

	private load(): Map<string, string> {
		if (this.values) return this.values;
		// A file that doesn't parse is moved aside (the Mac gives the keys again on Update); one that parses but doesn't
		// open with this key throws: it's never written over.
		const sealed = readJsonFile<Sealed | undefined>(this.file, () => undefined);
		if (!sealed) return (this.values = new Map());
		const decipher = createDecipheriv("aes-256-gcm", this.key(), Buffer.from(sealed.iv, "base64"));
		decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
		const plain = Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8");
		return (this.values = new Map(Object.entries(JSON.parse(plain) as Record<string, string>)));
	}

	private save(values: Map<string, string>): void {
		const iv = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
		const data = Buffer.concat([cipher.update(JSON.stringify(Object.fromEntries(values)), "utf8"), cipher.final()]);
		const sealed: Sealed = { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
		writeFileAtomic(this.file, JSON.stringify(sealed), { mode: 0o600 });
		this.values = values;
	}

	/** As the engine's broker asks: the value, or null when there's none. */
	async get(name: string): Promise<string | null> {
		return this.load().get(name) ?? null;
	}

	async set(name: string, value: string): Promise<void> {
		const next = new Map(this.load());
		next.set(name, value);
		this.save(next);
	}

	async delete(name: string): Promise<void> {
		const next = new Map(this.load());
		if (!next.delete(name)) return;
		this.save(next);
	}

	/** The names it holds (Settings: what the server has, never the values). */
	names(): string[] {
		return [...this.load().keys()].sort();
	}
}
