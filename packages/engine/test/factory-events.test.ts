import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { FactoryEvents } from "../src/factories/events.js";
import { FrontDoor } from "../src/host/front-door.js";
import { setup as line } from "./factory-line.js";

// Linear's and Jira's events on a server (docs/spec/56 FA-5b): a signed one makes the factory look at once; a bad
// signature, an old timestamp, a factory that isn't here or doesn't take them, does nothing.

function setup() {
	const l = line();
	l.factories.update(l.factory.id, { linear: { team: { id: "t1", name: "Engineering" }, label: "factory" }, jira: { team: { id: "site-1/APP", name: "App" }, label: "factory" } });
	const kept = new Map<string, string>();
	const looked: string[] = [];
	let now = Date.parse("2027-01-01T10:00:00Z");
	const events = new FactoryEvents(l.factories, { secrets: { get: async (n) => kept.get(n) ?? null, set: async (n, v) => void kept.set(n, v) }, look: (id) => void looked.push(id), log: () => {}, now: () => now });
	return { ...l, events, kept, looked, later: (ms: number) => (now += ms), at: () => now };
}

const sign = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("hex");

test("a signed Linear event makes its factory look; a wrong signature, a replay or a stranger does nothing", async () => {
	const s = setup();
	const id = s.factory.id;
	const secret = await s.events.secret(id, "linear");
	expect(await s.events.secret(id, "linear")).toBe(secret);
	expect(await s.events.secret(id, "jira")).not.toBe(secret);
	const body = JSON.stringify({ action: "update", type: "Issue", webhookTimestamp: s.at() });
	const go = (headers: Record<string, string>, b = body, tracker: "linear" | "jira" = "linear", factory = id) => s.events.receive(tracker, factory, headers, Buffer.from(b));
	expect(await go({ "linear-signature": sign(secret, body) })).toEqual({ status: 204 });
	expect(s.looked).toEqual([id]);
	expect(await go({ "linear-signature": sign("other", body) })).toMatchObject({ status: 401 });
	expect(await go({})).toMatchObject({ status: 401 });
	s.later(120_000);
	expect(await go({ "linear-signature": sign(secret, body) })).toMatchObject({ status: 401, error: "Too old" });
	expect(await go({ "linear-signature": sign(secret, body) }, body, "linear", "f-00000000")).toMatchObject({ status: 404 });
	expect(s.looked).toHaveLength(1);

	// Jira's, signed as GitHub's are; once its source is off, it's not found.
	const jira = await s.events.secret(id, "jira");
	const event = JSON.stringify({ webhookEvent: "jira:issue_updated" });
	expect(await go({ "x-hub-signature": `sha256=${sign(jira, event)}` }, event, "jira")).toEqual({ status: 204 });
	s.factories.update(id, { jira: null });
	expect(await go({ "x-hub-signature": `sha256=${sign(jira, event)}` }, event, "jira")).toMatchObject({ status: 404 });
	expect(s.looked).toEqual([id, id]);
});

test("the server's door takes an event without the owner's token, only by POST, and only up to a megabyte", async () => {
	const seen: { tracker: string; factory: string; body: string; signature?: string }[] = [];
	const door = new FrontDoor({
		engine: {
			acceptStream: () => {},
			hostedAgents: () => [],
			events: {
				owns: (path) => FactoryEvents.owns(path),
				receive: async (tracker, factory, headers, body) => {
					seen.push({ tracker, factory, body: body.toString("utf8"), signature: headers["linear-signature"] as string | undefined });
					return headers["linear-signature"] === "good" ? { status: 204 } : { status: 401, error: "Bad signature" };
				},
			},
		},
		version: "test",
		ownerToken: () => "owner",
		pair: () => undefined,
	});
	const at = `http://127.0.0.1:${await door.listen(0, "127.0.0.1")}`;
	try {
		const hook = `${at}/v1/hooks/linear/f-1234abcd`;
		expect((await fetch(hook, { method: "POST", headers: { "linear-signature": "good" }, body: "{}" })).status).toBe(204);
		expect((await fetch(hook, { method: "POST", headers: { "linear-signature": "bad" }, body: "{}" })).status).toBe(401);
		expect((await fetch(hook)).status).toBe(405);
		expect((await fetch(`${at}/v1/hooks/github/f-1234abcd`, { method: "POST", body: "{}" })).status).not.toBe(204);
		expect((await fetch(hook, { method: "POST", headers: { "linear-signature": "good" }, body: "x".repeat(1024 * 1024 + 1) })).status).toBe(413);
		expect(seen.map((e) => [e.tracker, e.factory, e.body])).toEqual([
			["linear", "f-1234abcd", "{}"],
			["linear", "f-1234abcd", "{}"],
		]);
	} finally {
		await door.close();
	}
});
