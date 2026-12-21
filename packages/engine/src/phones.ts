/**
 * The phones paired with this Mac (docs/spec/57 PP3, PP5, PP16, §5.1, §5.2). A phone reaches this Mac through your
 * cloud's gateway and the Mac Bridge, and this file is written as if that cloud were hostile: a request is taken only
 * with the signature of a phone paired here, once, fresh, made for this run of the engine, and for something a phone may
 * ask. The cloud can drop or delay one; it can't make, change or repeat one.
 *
 * Each of a phone's sockets is a connection of the engine's own (`accept`), so its subscriptions close with it and it
 * gets a phone's notifications only.
 */
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import { join } from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import {
	OLDEST_PHONE_PROTOCOL,
	PHONE_NOTIFICATIONS,
	PHONE_PAIRING_MS,
	PHONE_PROTOCOL,
	PHONE_REQUEST_MS,
	phoneAcceptedText,
	phoneRefusal,
	phoneRequestText,
	phoneSealText,
	type PhoneInfo,
	type PhoneRequest,
} from "@piopio/protocol";
import { readJsonFile, writeFileAtomic } from "./atomic.js";
import { EngineError } from "./models.js";

/** `shared`: made from the QR code's secret, which the cloud never saw: end-to-end encryption can start from it without pairing again (57 §11). */
type Paired = { id: string; name: string; publicKey: string; shared: string; addedAt: string; lastSeen?: string };
type File = { mac: string; phones: Paired[] };
type Answer = { result: unknown } | { error: { code: string; message: string } };

/** A seen time is saved at most this often. */
const SEEN_MS = 60_000;
/** A P-256 public key as DER, up to the 65 bytes of its point. */
const P256 = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

const same = (a: string, b: string) => {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
};
const hmac = (secret: Buffer, text: string) => createHmac("sha256", secret).update(text).digest("base64url");

function keyOf(publicKey: string): KeyObject {
	const point = Buffer.from(publicKey, "base64url");
	if (point.length !== 65 || point[0] !== 4) throw new Error("Not a P-256 key.");
	return createPublicKey({ key: Buffer.concat([P256, point]), format: "der", type: "spki" });
}

/** One socket of a phone's, as a connection of the engine's. */
class PhoneLine {
	private readonly end: Duplex;
	private buffer = Buffer.alloc(0);
	private next = 1;
	private readonly waiting = new Map<number, (a: Answer) => void>();

	constructor(
		readonly phone: string,
		accept: (stream: Duplex) => void,
		private readonly notify: (message: string) => void,
	) {
		const [here, there] = duplexPair();
		this.end = here;
		here.on("data", (chunk: Buffer) => this.read(chunk));
		here.on("error", () => undefined);
		this.there = there;
		accept(there);
	}
	private readonly there: Duplex;

	call(method: string, params: unknown): Promise<Answer> {
		const id = this.next++;
		return new Promise((resolve) => {
			this.waiting.set(id, resolve);
			this.end.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		});
	}

	close(): void {
		this.there.destroy();
		this.end.destroy();
		for (const settle of this.waiting.values()) settle({ error: { code: "ENGINE_UNAVAILABLE", message: "The connection closed." } });
		this.waiting.clear();
	}

	private read(chunk: Buffer): void {
		this.buffer = Buffer.concat([this.buffer, chunk]);
		let newline: number;
		while ((newline = this.buffer.indexOf(0x0a)) !== -1) {
			const line = this.buffer.subarray(0, newline).toString("utf8");
			this.buffer = this.buffer.subarray(newline + 1);
			const m = JSON.parse(line) as { id?: number; method?: string; result?: unknown; error?: { message: string; data?: { code: string } } };
			if (m.method !== undefined) {
				// A phone's notifications only, and nothing the engine might ask a client (it has no id a phone answers).
				if (m.id === undefined && PHONE_NOTIFICATIONS.includes(m.method)) this.notify(line);
				continue;
			}
			const settle = this.waiting.get(m.id!);
			if (!settle) continue;
			this.waiting.delete(m.id!);
			settle(m.error ? { error: { code: m.error.data?.code ?? "INTERNAL", message: m.error.message } } : { result: m.result });
		}
	}
}

export type PhonesOptions = {
	home: string;
	version: string;
	/** This Mac's name, for the phone's "Connected to". */
	macName: () => string;
	/** Opens a connection of the engine's that only does what a phone may. */
	accept: (stream: Duplex, phone: string) => void;
	/** Your cloud's address for the QR code, with its certificate's fingerprint when it's the server's own. */
	address: () => { url: string; fingerprint?: string; unreadable?: boolean } | undefined;
	/** A call to your cloud's `/v1/phones…` routes, with the owner's token. */
	cloud: <T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => Promise<T>;
	/** Sends a phone's socket something, over the bridge. */
	send: (text: string) => void;
	changed: (phones: PhoneInfo[], added?: string) => void;
	log?: (line: string) => void;
	now?: () => number;
};

export class Phones {
	private readonly path: string;
	private readonly file: File;
	/** This run of the engine: requests are signed for it, so none outlives a restart, when `nonces` is empty again. */
	private readonly epoch = randomBytes(16).toString("hex");
	private readonly nonces = new Map<string, number>();
	private readonly lines = new Map<string, PhoneLine>();
	private pairing?: { code: string; secret: Buffer; until: number };
	private lastRefusal?: { why: string; at: number };

	constructor(private readonly o: PhonesOptions) {
		this.path = join(o.home, "phones.json");
		this.file = readJsonFile<File>(this.path, () => ({ mac: `mac_${randomBytes(12).toString("hex")}`, phones: [] }));
	}

	private now(): number {
		return this.o.now?.() ?? Date.now();
	}

	private save(): void {
		writeFileAtomic(this.path, `${JSON.stringify(this.file, null, "\t")}\n`, { mode: 0o600 });
	}

	list(): PhoneInfo[] {
		const open = new Set([...this.lines.values()].map((l) => l.phone));
		return this.file.phones.map((p) => ({ id: p.id, name: p.name, addedAt: p.addedAt, ...(p.lastSeen ? { lastSeen: p.lastSeen } : {}), connected: open.has(p.id) }));
	}

	// ── Pairing (57 §5.1) ─────────────────────────────────────────────────────

	/** A QR code: your cloud's address, a code it knows by its hash, and a secret it never sees. */
	async startPairing(): Promise<{ code: string; expiresAt: string }> {
		const at = this.o.address();
		if (!at) throw new EngineError("INVALID", "Connect your cloud first: a phone reaches this Mac through it.");
		if (at.unreadable) throw new EngineError("INVALID", "An iPhone can't read your server's certificate, made by an older Piopio. On the server, delete tls-cert.pem and tls-key.pem from Piopio's folder and restart Piopio; then disconnect it here and connect it again.");
		const code = randomBytes(16).toString("base64url");
		const secret = randomBytes(32);
		await this.o.cloud("POST", "/codes", { hash: createHash("sha256").update(code).digest("hex") });
		const until = this.now() + PHONE_PAIRING_MS;
		this.pairing = { code, secret, until };
		const qr = { v: PHONE_PROTOCOL, u: at.url, c: code, s: secret.toString("base64url"), m: this.file.mac, n: this.o.macName(), ...(at.fingerprint ? { f: at.fingerprint.replaceAll(":", "").toLowerCase() } : {}) };
		return { code: `piopio://pair?d=${Buffer.from(JSON.stringify(qr)).toString("base64url")}`, expiresAt: new Date(until).toISOString() };
	}

	async cancelPairing(): Promise<void> {
		if (!this.pairing) return;
		this.pairing = undefined;
		await this.o.cloud("DELETE", "/codes").catch(() => undefined);
	}

	/** A phone scanned the code (relayed by your cloud): paired only if the seal is right. One try per code. */
	private pair(p: { code?: unknown; publicKey?: unknown; name?: unknown; seal?: unknown }): { id: string; name: string; seal: string } {
		const waiting = this.pairing;
		this.pairing = undefined;
		const name = String(p.name ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60);
		const publicKey = String(p.publicKey ?? "");
		if (!waiting || waiting.until < this.now() || !same(String(p.code ?? ""), waiting.code)) throw new Error("no code is waiting, or it expired");
		if (!name || !same(String(p.seal ?? ""), hmac(waiting.secret, phoneSealText(waiting.code, publicKey, String(p.name))))) throw new Error("the seal is wrong: its key or name changed on the way");
		keyOf(publicKey);
		const id = `ph_${randomBytes(9).toString("hex")}`;
		this.file.phones.push({ id, name, publicKey, shared: hmac(waiting.secret, "piopio-shared-v1"), addedAt: new Date(this.now()).toISOString() });
		this.save();
		this.o.log?.(`Phones: paired ${id}`);
		this.o.changed(this.list(), id);
		return { id, name, seal: hmac(waiting.secret, phoneAcceptedText(waiting.code, id, this.file.mac)) };
	}

	/** Forgets a phone: refused here at once, whether or not your cloud hears now (`reconcile` tells it later). */
	async remove(id: string): Promise<{ cloud: boolean }> {
		if (!this.file.phones.some((p) => p.id === id)) throw new EngineError("NOT_FOUND", "That phone isn't paired.");
		this.file.phones = this.file.phones.filter((p) => p.id !== id);
		this.save();
		for (const [conn, line] of this.lines) if (line.phone === id) this.hangUp(conn);
		this.o.changed(this.list());
		try {
			await this.o.cloud("DELETE", `/${id}`);
			return { cloud: true };
		} catch (error) {
			this.o.log?.(`Phones: your cloud didn't hear ${id} was removed (${(error as Error).message}); it will when it's back`);
			return { cloud: false };
		}
	}

	/** Disconnecting from the cloud: its phones have no way here any more. */
	async forgetAll(): Promise<void> {
		for (const p of [...this.file.phones]) await this.remove(p.id);
	}

	/** Your cloud lets in only the phones this Mac knows: any other (removed while it was away) goes. */
	async reconcile(): Promise<void> {
		const known = new Set(this.file.phones.map((p) => p.id));
		const { phones } = await this.o.cloud<{ phones: { id: string }[] }>("GET", "");
		for (const p of phones) if (!known.has(p.id)) await this.o.cloud("DELETE", `/${encodeURIComponent(p.id)}`);
	}

	// ── What comes over the bridge ────────────────────────────────────────────

	/** A request of your cloud's gateway, when it's one of the phones'; undefined: not ours. */
	async onBridge(method: string, params: unknown): Promise<unknown> {
		if (method === "phone.hello") return { epoch: this.epoch, version: this.o.version, protocol: PHONE_PROTOCOL, oldestPhone: OLDEST_PHONE_PROTOCOL };
		if (method === "phone.pair") {
			try {
				return this.pair(params as never);
			} catch (error) {
				this.o.log?.(`Phones: refused a phone that tried to pair: ${(error as Error).message}`);
				throw new EngineError("AUTH", "Refused.");
			}
		}
		if (method === "phone.call") return this.call(params as never);
		throw new EngineError("INVALID", `Unknown request ${method}`);
	}

	/** The phone behind a request, once its signature and freshness hold; otherwise why not. */
	private check(p: Partial<PhoneRequest> & { phone?: unknown }): { phone: Paired } | { code: string; why: string } {
		const phone = this.file.phones.find((x) => x.id === p.phone);
		if (!phone) return { code: "AUTH", why: "This phone isn't paired with this Mac." };
		if (typeof p.call !== "string" || typeof p.nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(p.nonce) || typeof p.at !== "number" || !Number.isSafeInteger(p.at) || typeof p.epoch !== "string" || typeof p.signature !== "string") return { code: "AUTH", why: "The request isn't signed." };
		// The signature first: nothing below is worth saying about a request the phone didn't make.
		const text = phoneRequestText(phone.id, this.file.mac, { call: p.call, nonce: p.nonce, at: p.at, epoch: p.epoch });
		let signed = false;
		try {
			signed = verify("sha256", Buffer.from(text), { key: keyOf(phone.publicKey), dsaEncoding: "ieee-p1363" }, Buffer.from(p.signature, "base64url"));
		} catch {
			// A signature that isn't one.
		}
		if (!signed) return { code: "AUTH", why: "The signature is wrong: the request changed on the way." };
		if (p.epoch !== this.epoch) return { code: "STALE", why: "Piopio restarted on your Mac. Ask again." };
		const now = this.now();
		if (Math.abs(now - p.at) > PHONE_REQUEST_MS) return { code: "STALE", why: "The request is too old, or your iPhone's clock and your Mac's don't agree." };
		// A nonce is kept until its request would be too old anyway.
		for (const [nonce, at] of this.nonces) if (now - at > PHONE_REQUEST_MS) this.nonces.delete(nonce);
		if (this.nonces.has(p.nonce)) return { code: "AUTH", why: "This request was already taken." };
		this.nonces.set(p.nonce, p.at);
		return { phone };
	}

	private async call(p: Partial<PhoneRequest> & { phone?: unknown; conn?: unknown }): Promise<Answer> {
		const refuse = (code: string, message: string): Answer => {
			// Said once, not once per try: a cloud that repeats itself can't fill the log.
			if (this.lastRefusal?.why !== message || this.now() - this.lastRefusal.at > 60_000) this.o.log?.(`Phones: refused a request for ${String(p.phone).slice(0, 40)}: ${message}`);
			this.lastRefusal = { why: message, at: this.now() };
			return { error: { code, message } };
		};
		const checked = this.check(p);
		if ("why" in checked) return refuse(checked.code, checked.why);
		let method: unknown;
		let params: unknown;
		try {
			({ method, params = {} } = JSON.parse(p.call!) as { method?: unknown; params?: unknown });
		} catch {
			return refuse("INVALID", "The request isn't JSON.");
		}
		const refused = phoneRefusal(String(method), params);
		if (refused) return refuse("NOT_ALLOWED", refused);
		const { phone } = checked;
		if (!phone.lastSeen || this.now() - Date.parse(phone.lastSeen) > SEEN_MS) {
			phone.lastSeen = new Date(this.now()).toISOString();
			this.save();
		}
		const conn = String(p.conn ?? "").slice(0, 100);
		let line = this.lines.get(conn);
		// The socket's name is the cloud's word: it can't put one phone's request on another's line.
		if (line && line.phone !== phone.id) return refuse("AUTH", "That connection is another phone's.");
		if (!line) {
			line = new PhoneLine(phone.id, (stream) => this.o.accept(stream, phone.id), (message) => this.o.send(JSON.stringify({ jsonrpc: "2.0", method: "phone.notify", params: { conn, message } })));
			this.lines.set(conn, line);
			this.o.changed(this.list());
		}
		return line.call(String(method), params);
	}

	/** A phone's socket closed at your cloud. */
	hangUp(conn: string): void {
		const line = this.lines.get(conn);
		if (!line) return;
		this.lines.delete(conn);
		line.close();
		this.o.changed(this.list());
	}

	/** The bridge went: every phone's connection with it (they come back, and subscribe again). */
	hangUpAll(): void {
		if (!this.lines.size) return;
		for (const line of this.lines.values()) line.close();
		this.lines.clear();
		this.o.changed(this.list());
	}
}
