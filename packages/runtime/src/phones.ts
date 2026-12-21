/**
 * The phones' gateway (docs/spec/57 PP2, §5.1): the part of your cloud that lets a paired phone in and passes its
 * requests on. One implementation for the Cloudflare Worker (RegistryDO) and a Piopio Server (host/phones.ts), which
 * own the sockets, the storage and the Mac's bridge.
 *
 * It holds no secret that works on the Mac: it checks the phone's own token and the table of what a phone may ask
 * (@piopio/protocol phone.ts), and the Mac checks the phone's signature again (packages/engine/src/phones.ts). A phone's
 * token opens nothing else here, and the owner's token is never on a phone.
 */
import { PHONE_PAIRING_MS, phoneRefusal, type PhoneRequest } from "@piopio/protocol";
import type { BridgeReply } from "./agents/mac-bridge.js";
import { MAC_AWAY } from "./agents/mac-bridge.js";

/** A phone as your cloud keeps it: its token only as a hash. */
export type GatewayPhone = { id: string; name: string; tokenHash: string; addedAt: string };
type PairingCode = { hash: string; until: number };

/** Where the gateway keeps its phones and the one code that's waiting. */
export interface GatewayStore {
	phones(): Promise<GatewayPhone[]>;
	phone(id: string): Promise<GatewayPhone | undefined>;
	put(phone: GatewayPhone): Promise<void>;
	remove(id: string): Promise<void>;
	/** The pairing code, taken out as it's read when `take`: one scan. */
	setCode(code: PairingCode | undefined): Promise<void>;
	takeCode(hash: string): Promise<PairingCode | undefined>;
}

/** The Mac's end of the bridge, when it's there. */
export type MacEnd = { request(method: string, params: unknown, timeoutMs: number): Promise<BridgeReply> };

/** What a phone is told on connecting and each time the Mac comes or goes (`gateway.mac`). */
export type PhoneMacState = {
	awake: boolean;
	/** The Mac's engine run its requests are signed for. */
	epoch?: string;
	version?: string;
	/** PP15: what the Mac speaks with phones, and the oldest phone it takes. */
	protocol?: number;
	oldestPhone?: number;
	/** The cloud's name for the app ("Cloudflare", "Your server"). */
	cloud: string;
};

export type GatewayAnswer = { status: number; body: unknown };

/** A message with pictures in it, at most. */
export const PHONE_MESSAGE_BYTES = 8 * 1024 * 1024;
const PAIR_WAIT_MS = 20_000;
/** As long as the Mac app waits for the same calls (CALL_TIMEOUT_MS), less the way back. */
const CALL_WAIT_MS = 55_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SHA = /^[0-9a-f]{64}$/;

export async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomText(bytes: number): string {
	return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Equal hashes, in constant time (both are 64 hex digits). */
function sameHash(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

export class PhoneGateway {
	constructor(
		private readonly o: {
			store: GatewayStore;
			mac: () => MacEnd | undefined;
			cloud: string;
			/** Closes the phone's sockets: it was removed. */
			drop: (phone: string) => void;
			now?: () => number;
		},
	) {}

	private now(): number {
		return this.o.now?.() ?? Date.now();
	}

	/**
	 * The owner's routes, for the Mac (`/v1/phones…`; the host checked the owner's token): `POST /codes` a QR code it's
	 * showing (its hash), `DELETE /codes`, `GET` the phones, `DELETE /<id>` one of them.
	 */
	async owner(method: string, path: string, body?: unknown): Promise<GatewayAnswer> {
		if (path === "/v1/phones" && method === "GET") return { status: 200, body: { phones: (await this.o.store.phones()).map(({ tokenHash: _, ...p }) => p) } };
		if (path === "/v1/phones/codes" && method === "POST") {
			const hash = (body as { hash?: unknown } | undefined)?.hash;
			if (typeof hash !== "string" || !SHA.test(hash)) return { status: 400, body: { error: "Bad code." } };
			await this.o.store.setCode({ hash, until: this.now() + PHONE_PAIRING_MS });
			return { status: 200, body: { ok: true } };
		}
		if (path === "/v1/phones/codes" && method === "DELETE") {
			await this.o.store.setCode(undefined);
			return { status: 200, body: { ok: true } };
		}
		const id = /^\/v1\/phones\/([^/]+)$/.exec(path)?.[1];
		if (id && ID.test(id) && method === "DELETE") {
			await this.o.store.remove(id);
			this.o.drop(id);
			return { status: 200, body: { ok: true } };
		}
		return { status: 404, body: { error: "Not found" } };
	}

	/**
	 * `POST /v1/phone/pair`, open to anyone with the code: once, and only while it's fresh. The Mac checks the seal,
	 * which this cloud can't make, and names the phone; only then does it get a token.
	 */
	async pair(body: unknown): Promise<GatewayAnswer> {
		const b = (body ?? {}) as { code?: unknown; publicKey?: unknown; name?: unknown; seal?: unknown };
		if (!text(b.code, 100) || !text(b.publicKey, 200) || !text(b.name, 100) || !text(b.seal, 100)) return { status: 400, body: { error: "That isn't a pairing request." } };
		const code = await this.o.store.takeCode(await sha256Hex(b.code));
		if (!code || code.until < this.now()) return { status: 401, body: { error: "This code was used or expired. Show a new one on your Mac." } };
		const mac = this.o.mac();
		if (!mac) return { status: 503, body: { error: "Your Mac isn't reachable. Keep it awake with Piopio open, and show a new code." } };
		const reply = await mac.request("phone.pair", { code: b.code, publicKey: b.publicKey, name: b.name, seal: b.seal }, PAIR_WAIT_MS);
		const r = reply.result as { id?: unknown; seal?: unknown; name?: unknown } | undefined;
		if (!r || !text(r.id, 64) || !ID.test(r.id) || !text(r.seal, 100)) return { status: 403, body: { error: reply.unavailable ? "Your Mac didn't answer. Show a new code and try again." : "Your Mac refused this phone. Show a new code and try again." } };
		const secret = randomText(32);
		await this.o.store.put({ id: r.id, name: text(r.name, 100) ? r.name : b.name, tokenHash: await sha256Hex(secret), addedAt: new Date(this.now()).toISOString() });
		return { status: 200, body: { id: r.id, token: `${r.id}.${secret}`, seal: r.seal } };
	}

	/** The phone a token is for (`<id>.<secret>`), if it's still paired. */
	async signIn(token: string | undefined): Promise<GatewayPhone | undefined> {
		const [id, secret, more] = (token ?? "").split(".");
		if (!id || !secret || more !== undefined || !ID.test(id)) return undefined;
		const phone = await this.o.store.phone(id);
		return phone && sameHash(phone.tokenHash, await sha256Hex(secret)) ? phone : undefined;
	}

	/** How the Mac is, for the phones (`gateway.mac`). */
	async macState(): Promise<PhoneMacState> {
		const reply = await this.o.mac()?.request("phone.hello", {}, 10_000);
		const m = reply?.result as { epoch?: string; version?: string; protocol?: number; oldestPhone?: number } | undefined;
		if (!m || typeof m.epoch !== "string") return { awake: false, cloud: this.o.cloud };
		return { awake: true, epoch: m.epoch, ...(m.version ? { version: m.version } : {}), ...(m.protocol ? { protocol: m.protocol } : {}), ...(m.oldestPhone ? { oldestPhone: m.oldestPhone } : {}), cloud: this.o.cloud };
	}

	/**
	 * One request of a phone's, from its socket or as one HTTPS call (PP2): what a phone may ask goes to the Mac as it
	 * came, signature and all. `conn`: the socket it came on, whose subscriptions the Mac keeps apart. Undefined: not a
	 * request.
	 */
	async message(phone: string, conn: string, raw: string): Promise<string | undefined> {
		if (raw.length > PHONE_MESSAGE_BYTES) return undefined;
		let m: Partial<PhoneRequest> & { id?: unknown };
		let method: unknown;
		let params: unknown;
		try {
			m = JSON.parse(raw);
			if ((typeof m.id !== "number" && typeof m.id !== "string") || typeof m.call !== "string") return undefined;
			({ method, params } = JSON.parse(m.call));
		} catch {
			return undefined;
		}
		const id = m.id;
		const fail = (code: string, message: string) => JSON.stringify({ id, error: { code, message } });
		// Removed while its socket was closing.
		if (!(await this.o.store.phone(phone))) return fail("AUTH", "This phone was removed.");
		const refused = phoneRefusal(String(method), params);
		if (refused) return fail("NOT_ALLOWED", refused);
		const reply = (await this.o.mac()?.request("phone.call", { phone, conn, call: m.call, nonce: m.nonce, at: m.at, epoch: m.epoch, signature: m.signature }, CALL_WAIT_MS)) ?? { unavailable: MAC_AWAY };
		if (reply.unavailable) return fail("MAC_AWAY", "Your Mac isn't reachable.");
		if (reply.error !== undefined) return fail("INTERNAL", reply.error || "Your Mac couldn't do it.");
		const r = reply.result as { result?: unknown; error?: { code: string; message: string } } | undefined;
		return JSON.stringify(r?.error ? { id, error: r.error } : { id, result: r?.result ?? {} });
	}
}

/** A phone's message from the Mac, for the socket it's for (`phone.notify`), if that's what this is. */
export function phoneNotify(raw: string): { conn: string; message: string } | undefined {
	// Most bridge messages are answers: don't parse them twice.
	if (!raw.startsWith('{"jsonrpc":"2.0","method":"phone.notify"')) return undefined;
	try {
		const p = (JSON.parse(raw) as { params?: { conn?: unknown; message?: unknown } }).params;
		return typeof p?.conn === "string" && typeof p.message === "string" ? { conn: p.conn, message: p.message } : undefined;
	} catch {
		return undefined;
	}
}
