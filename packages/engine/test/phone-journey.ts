/**
 * The way in (docs/spec/57 PP-1, §10), the same on both clouds: a phone pairs by a QR code, reads and writes on the
 * Mac, and is removed; and what a cloud that was broken into, or someone with the code, tries is refused.
 * phones.test.ts runs it through a Piopio Server, packages/cloud/test/phones.test.ts through the Worker.
 */
import { expect } from "vitest";
import type { Engine } from "../src/server.js";
import type { TestClient } from "./client.js";
import { PhoneClient, pairPhone, readQr, reach, signed, type PhoneIdentity } from "./phone-client.js";

export async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v)?.slice(0, 600)}`);
		await new Promise((r) => setTimeout(r, 50));
	}
}

type Setup = { mac: Engine; app: TestClient; cert?: string; cloud: string };
const listed = (app: TestClient) => app.call<{ phones: { id: string; name: string; connected: boolean }[] }>("phones.list").then((r) => r.phones);

export async function pairing({ app, cert }: Setup): Promise<PhoneIdentity> {
	const r = reach(cert);
	const show = async () => (await app.call<{ code: string }>("phones.pair")).code;

	// The gateway swaps the phone's key while pairing: the Mac refuses it, and that code is spent.
	const swapped = await show();
	const other = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
	expect(await pairPhone(swapped, r, (b) => ({ ...b, publicKey: other }))).toMatchObject({ status: 403 });
	expect(await pairPhone(swapped, r)).toMatchObject({ status: 401 });
	// Someone who saw the code go by, but not the QR's secret.
	const seen = await show();
	expect(await pairPhone(seen, r, (b) => ({ ...b, name: "Mine" }))).toMatchObject({ status: 403 });
	// Another code on screen replaces the last; a closed sheet ends it.
	const old = await show();
	const next = await show();
	expect(await pairPhone(old, r)).toMatchObject({ status: 401 });
	expect(await pairPhone(next, r, (b) => ({ ...b, code: "made-up" }))).toMatchObject({ status: 401 });
	await app.call("phones.cancelPair");
	expect(await pairPhone(next, r)).toMatchObject({ status: 401 });
	expect(await listed(app)).toEqual([]);

	// Two scans at once: one phone.
	const code = await show();
	const both = await Promise.all([pairPhone(code, r), pairPhone(code, r)]);
	expect(both.map((b) => b.status).sort()).toEqual([200, 401]);
	const phone = both.find((b) => b.phone)!.phone!;
	expect(await listed(app)).toMatchObject([{ id: phone.id, name: "Ana’s iPhone", connected: false }]);
	expect(app.notifications.filter((n) => n.method === "phones.changed").at(-1)!.params.added).toBe(phone.id);
	// The QR carries no token of the owner's.
	expect(Object.keys(readQr(code)).sort()).toEqual([...(cert ? ["f"] : []), "u", "c", "s", "m", "n", "v"].sort());
	return phone;
}

export async function using({ mac, app, cert, cloud }: Setup, me: PhoneIdentity): Promise<void> {
	const phone = PhoneClient.open(me, reach(cert));
	await until(() => phone.mac, (m) => m.awake);
	expect(phone.mac.cloud).toBe(cloud);

	// It lists the Mac's conversations, opens one, writes in it and reads the answer as it streams.
	const { ref } = await app.call<{ ref: { kind: "thread"; id: string } }>("sessions.create", { kind: "thread", title: "Trip" });
	expect((await phone.ask("sessions.list")).result.sessions.map((s: { title: string }) => s.title)).toContain("Trip");
	expect((await listed(app))[0]!.connected).toBe(true);
	const live = () => phone.notes.filter((n) => n.method === "session.live" && n.params.ref.id === ref.id).map((n) => n.params.status);
	const sub = (await phone.ask("sessions.subscribe", { ref, fold: true })).result;
	expect(sub.snapshot.items).toEqual([]);
	const message = { ref, input: { text: "hello from the phone" }, clientRequestId: "m1" };
	expect((await phone.ask("sessions.submit", message)).result).toMatchObject({ accepted: true });
	// Sent again after a dropped connection: one message.
	expect((await phone.ask("sessions.submit", message)).result).toMatchObject({ accepted: true });
	await until(() => phone.events(sub.subscriptionId), (e) => e.some((x) => x.type === "state" && x.state.status === "idle"));
	const items = (await app.call<{ items: { kind: string; text?: string }[] }>("sessions.open", { ref })).items;
	expect(items.filter((i) => i.kind === "user").map((i) => i.text)).toEqual(["hello from the phone"]);
	expect(items.some((i) => i.kind === "assistant")).toBe(true);
	expect([live()[0], live().at(-1)]).toEqual(["running", "idle"]);
	expect((await phone.ask("sessions.live")).result).toEqual({ live: [] });
	// A new chat, and nothing else that starts.
	expect((await phone.ask("sessions.create", { kind: "thread" })).result.ref.kind).toBe("thread");

	// As one HTTPS request, with no socket (PP2).
	const once = await reach(cert).fetch(`${me.url}/v1/phone/request`, { method: "POST", headers: { authorization: `Bearer ${me.token}` }, body: JSON.stringify({ id: 1, ...signed(me, phone.mac.epoch!, "projects.list", {}) }) });
	expect(await once.json()).toMatchObject({ id: 1, result: { projects: [] } });

	// What a phone may not do: refused by the cloud, and by the Mac when it's sent past it.
	for (const [method, params] of [
		["settings.set", { patch: {} }],
		["projects.add", { path: "/tmp" }],
		["sessions.configure", { ref, approvalMode: "full" }],
		["sessions.create", { kind: "build", cwd: "/tmp" }],
		["sessions.create", { kind: "thread", model: { provider: "faux", id: "faux-1" } }],
		["sessions.submit", { ref, input: { text: "no id" } }],
		["sessions.submit", { ref, input: { text: "", attachments: [{ kind: "text", name: "a", text: "", path: "/etc/hosts" }] }, clientRequestId: "x" }],
		["phones.pair", {}],
		["constructor", {}],
	] as const) {
		expect((await phone.ask(method, params)).error?.code, method).toBe("NOT_ALLOWED");
		expect(await mac.phones!.onBridge("phone.call", { phone: me.id, conn: "x", ...signed(me, phone.mac.epoch!, method, params) }), method).toMatchObject({ error: { code: "NOT_ALLOWED" } });
	}

	// The gateway changes, repeats, invents or holds back a request: the Mac refuses it.
	const direct = (r: object, conn = "x", id = me.id) => mac.phones!.onBridge("phone.call", { phone: id, conn, ...r });
	const good = () => signed(me, phone.mac.epoch!, "sessions.list", {});
	const g = good();
	expect(await direct({ ...g, call: JSON.stringify({ method: "sessions.abort", params: { ref } }) })).toMatchObject({ error: { code: "AUTH" } });
	expect(await direct({ ...g, at: g.at + 1 })).toMatchObject({ error: { code: "AUTH" } });
	expect(await direct({ ...g, signature: "" })).toMatchObject({ error: { code: "AUTH" } });
	expect(await direct({ call: g.call })).toMatchObject({ error: { code: "AUTH" } });
	expect(await direct(g, "x", "ph_unknown")).toMatchObject({ error: { code: "AUTH" } });
	expect(await direct(g)).toMatchObject({ result: { sessions: expect.any(Array) } });
	expect(await direct(g)).toMatchObject({ error: { code: "AUTH", message: "This request was already taken." } });
	expect(await direct(signed(me, phone.mac.epoch!, "sessions.list", {}, Date.now() - 3 * 60_000))).toMatchObject({ error: { code: "STALE" } });
	expect(await direct(signed(me, "0".repeat(32), "sessions.list", {}))).toMatchObject({ error: { code: "STALE" } });
	expect(await direct(signed({ ...me, mac: "mac_other" }, phone.mac.epoch!, "sessions.list", {}))).toMatchObject({ error: { code: "AUTH" } });

	// The phone's token opens nothing of the owner's.
	for (const path of ["/v1/agents", "/v1/phones"]) expect((await reach(cert).fetch(`${me.url}${path}`, { headers: { authorization: `Bearer ${me.token}` } })).status).toBe(401);

	// The Mac goes: the phone hears it at once, and an answer doesn't wait. It comes back, and works again.
	mac.bridge.stop();
	await until(() => phone.mac, (m) => !m.awake);
	expect((await phone.ask("sessions.list")).error?.code).toBe("MAC_AWAY");
	expect((await listed(app))[0]!.connected).toBe(false);
	mac.bridge.start();
	await until(() => phone.mac, (m) => m.awake);
	expect((await phone.ask("sessions.list")).result.sessions.length).toBeGreaterThan(0);

	// Removed with its app open: its socket closes at once, its token and its signature work nowhere.
	const epoch = phone.mac.epoch!;
	expect(await app.call("phones.remove", { id: me.id })).toEqual({ cloud: true });
	expect(await until(() => phone.closed, (c) => c !== undefined)).toBe(4401);
	expect(await direct(signed(me, epoch, "sessions.list", {}))).toMatchObject({ error: { code: "AUTH" } });
	expect((await reach(cert).fetch(`${me.url}/v1/phone/request`, { method: "POST", headers: { authorization: `Bearer ${me.token}` }, body: "{}" })).status).toBe(401);
	expect(await listed(app)).toEqual([]);
}

/** Removed while the cloud is out of reach: refused by the Mac at once, and the cloud hears when it's back. */
export async function removedAway({ mac, app, cert }: Setup): Promise<void> {
	const { phone } = await pairPhone((await app.call<{ code: string }>("phones.pair")).code, reach(cert));
	const cloud = mac.cloud.phones;
	mac.cloud.phones = () => Promise.reject(new Error("out of reach"));
	expect(await app.call("phones.remove", { id: phone!.id })).toEqual({ cloud: false });
	mac.cloud.phones = cloud;
	mac.bridge.start();
	await until(async () => (await mac.cloud.phones<{ phones: unknown[] }>("GET", "")).phones, (p) => p.length === 0);
}
