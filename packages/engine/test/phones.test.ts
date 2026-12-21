/** A phone through your own server (docs/spec/57 PP-1): the journey in phone-journey.ts, and decisions. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { methods, PHONE_ACCESS } from "@piopio/protocol";
import { afterAll, beforeAll, expect, test } from "vitest";
import { iPhoneReads } from "../src/host/tls.js";
import type { Engine } from "../src/server.js";
import type { TestClient } from "./client.js";
import { phoneCloud, type PhoneCloud } from "./phone-cloud.js";
import { PhoneClient, pairPhone, reach } from "./phone-client.js";
import { pairing, removedAway, until, using } from "./phone-journey.js";

let server: Engine;
let cloud: PhoneCloud;
let mac: Engine;
let app: TestClient;
let macHome: string;
let cert: string;
beforeAll(async () => {
	cloud = await phoneCloud();
	({ server, mac, app, macHome, cert } = cloud);
}, 60_000);

afterAll(() => cloud?.close());

test("every method says whether a phone may call it, and nothing that sets Piopio up is among them", () => {
	expect(Object.keys(PHONE_ACCESS).sort()).toEqual(Object.keys(methods).sort());
	const allowed = Object.entries(PHONE_ACCESS).filter(([, a]) => a !== "no").map(([m]) => m);
	expect(allowed).toHaveLength(19);
	expect(allowed.filter((m) => /^(settings|secrets|providers|connectors|engine|git|phones|outside|computer|packages|hooks|mcp)\.|configure|delete|remove$/.test(m) && m !== "sessions.queue.remove")).toEqual([]);
});

test("a server's certificate is one an iPhone reads, and an older one is told apart", () => {
	expect(iPhoneReads(cert)).toBe(true);
	const dir = mkdtempSync(join(tmpdir(), "piopio-phones-cert-"));
	execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-pkeyopt", "ec_param_enc:explicit", "-nodes", "-subj", "/CN=old", "-keyout", join(dir, "k"), "-out", join(dir, "c")], { stdio: "ignore" });
	expect(iPhoneReads(readFileSync(join(dir, "c"), "utf8"))).toBe(false);
});

test("a phone pairs, uses the Mac through your server, and is removed", { timeout: 60_000 }, async () => {
	const setup = { mac, app, cert, cloud: "Your server" };
	await using(setup, await pairing(setup));
	await removedAway(setup);
	// Its key and seal secret are readable by this user only.
	expect(statSync(join(macHome, "phones.json")).mode & 0o777).toBe(0o600);
});

test("a phone allows the command it was shown, and only with an answer a phone is offered", { timeout: 60_000 }, async () => {
	const { phone: me } = await pairPhone((await app.call<{ code: string }>("phones.pair")).code, reach(cert));
	const phone = PhoneClient.open(me!, reach(cert));
	await until(() => phone.mac, (m) => m.awake);
	const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-phones-project-")));
	await app.call("projects.add", { path: project });
	const { ref } = await app.call<{ ref: { kind: "build"; id: string } }>("sessions.create", { kind: "build", cwd: project });
	await app.call("sessions.configure", { ref, approvalMode: "ask" });
	await phone.ask("sessions.submit", { ref, input: { text: "$ touch made.txt" }, clientRequestId: "b1" });
	const [d] = await until(async () => (await phone.ask("decisions.list")).result.decisions, (l) => l.length > 0);
	expect(d.content.body).toBe("touch made.txt");
	expect(phone.notes.some((n) => n.method === "decisions.changed")).toBe(true);
	const answer = (a: string, hash = d.hash) => phone.ask("decisions.answer", { decision: d.id, answer: a, hash });
	const always = d.answers.find((a: { phone: boolean }) => !a.phone);
	expect((await answer(always.id)).error?.message).toMatch(/given on your Mac/);
	// The gateway showed another command: its hash isn't the Mac's.
	expect((await answer("allow", "0".repeat(64))).result.result).toBe("changed");
	expect((await phone.ask("decisions.list")).result.decisions).toHaveLength(1);
	const allow = d.answers.find((a: { role: string; phone: boolean }) => a.role === "allow" && a.phone);
	expect((await answer(allow.id)).result.result).toBe("taken");
	expect((await answer(allow.id)).result.result).toBe("already");
	phone.close();
	await until(async () => (await app.call<{ phones: { connected: boolean }[] }>("phones.list")).phones[0]!.connected, (c) => !c);
});

test("disconnecting your cloud forgets its phones", async () => {
	await app.call("cloud.disconnect");
	expect((await app.call<{ phones: unknown[] }>("phones.list")).phones).toEqual([]);
	await expect(app.call("phones.pair")).rejects.toThrow();
});
