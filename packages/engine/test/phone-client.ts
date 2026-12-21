/** A phone as the iPhone app is one (docs/spec/57): it reads a QR code, pairs, signs each request. For tests. */
import { createHmac, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { phoneAcceptedText, phoneRequestText, phoneSealText, type PhoneRequest, type SessionEvent } from "@piopio/protocol";
import { pinnedFetch, pinnedWebSocket } from "../src/host/pinned.js";

export type Qr = { v: number; u: string; c: string; s: string; m: string; n: string; f?: string };
export const readQr = (code: string): Qr => JSON.parse(Buffer.from(new URL(code).searchParams.get("d")!, "base64url").toString("utf8"));

/** Reaches the cloud as any site (a Worker) or by its pinned certificate (`cert`, a server's). */
export const reach = (cert?: string) => ({
	fetch: cert ? pinnedFetch(cert) : fetch,
	webSocket: cert ? pinnedWebSocket(cert) : (url: string, token: string) => new WebSocket(url, { headers: { Authorization: `Bearer ${token}` } } as unknown as string[]),
});
type Reach = ReturnType<typeof reach>;

export type PhoneIdentity = { id: string; token: string; mac: string; url: string; key: KeyObject };

/** Pairs; `tamper` changes what's sent, as a cloud in the middle would. */
export async function pairPhone(code: string, r: Reach, tamper: (body: Record<string, string>) => Record<string, string> = (b) => b): Promise<{ status: number; phone?: PhoneIdentity; error?: string }> {
	const qr = readQr(code);
	const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
	const point = publicKey.export({ format: "der", type: "spki" }).subarray(-65).toString("base64url");
	const name = "Ana’s iPhone";
	const secret = Buffer.from(qr.s, "base64url");
	const seal = createHmac("sha256", secret).update(phoneSealText(qr.c, point, name)).digest("base64url");
	const res = await r.fetch(`${qr.u}/v1/phone/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(tamper({ code: qr.c, publicKey: point, name, seal })) });
	const b = (await res.json()) as { id: string; token: string; seal: string; error?: string };
	if (!res.ok) return { status: res.status, error: b.error };
	if (b.seal !== createHmac("sha256", secret).update(phoneAcceptedText(qr.c, b.id, qr.m)).digest("base64url")) throw new Error("the Mac's seal is wrong");
	return { status: res.status, phone: { id: b.id, token: b.token, mac: qr.m, url: qr.u, key: privateKey } };
}

export function signed(p: PhoneIdentity, epoch: string, method: string, params: unknown, at = Date.now()): PhoneRequest {
	const r = { call: JSON.stringify({ method, params }), nonce: randomBytes(18).toString("base64url"), at, epoch };
	return { ...r, signature: sign("sha256", Buffer.from(phoneRequestText(p.id, p.mac, r)), { key: p.key, dsaEncoding: "ieee-p1363" }).toString("base64url") };
}

export class PhoneClient {
	private id = 1;
	private readonly waiting = new Map<number, (m: { result?: any; error?: { code: string; message: string } }) => void>();
	readonly notes: { method: string; params: any }[] = [];
	mac: { awake: boolean; epoch?: string; cloud: string } = { awake: false, cloud: "" };
	closed?: number;

	constructor(
		readonly me: PhoneIdentity,
		private readonly ws: WebSocket,
	) {
		ws.addEventListener("message", (e) => {
			const m = JSON.parse(String((e as MessageEvent).data));
			if (m.id !== undefined) return void this.waiting.get(m.id)?.(m);
			if (m.method === "gateway.mac") this.mac = m.params;
			this.notes.push(m);
		});
		ws.addEventListener("close", (e) => (this.closed = (e as CloseEvent).code));
		ws.addEventListener("error", () => undefined);
	}

	static open(me: PhoneIdentity, r: Reach): PhoneClient {
		return new PhoneClient(me, r.webSocket(`${me.url.replace(/^http/, "ws")}/v1/phone/ws`, me.token) as WebSocket);
	}

	/** Sends exactly this and answers with what came back, an error included. */
	raw(request: PhoneRequest): Promise<{ result?: any; error?: { code: string; message: string } }> {
		const id = this.id++;
		return new Promise((resolve) => {
			this.waiting.set(id, resolve);
			this.ws.send(JSON.stringify({ id, ...request }));
		});
	}

	ask(method: string, params: unknown = {}) {
		return this.raw(signed(this.me, this.mac.epoch ?? "", method, params));
	}

	events(subscriptionId: string): SessionEvent[] {
		return this.notes.filter((n) => n.method === "session.events" && n.params.subscriptionId === subscriptionId).flatMap((n) => n.params.events);
	}

	close(): void {
		this.ws.close();
	}
}
