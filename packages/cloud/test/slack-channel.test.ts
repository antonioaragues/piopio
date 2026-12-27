/**
 * Slack from the cloud (docs/spec/63 §8.1): the built Worker in Miniflare with the faux model and a pretend Slack, whose
 * sockets each get their share of the messages, as the real one's do. The turns are short here, and started by hand.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { newDefinition } from "@piopio/runtime";
import { convertV4MiniflareOptions, Miniflare, Response as MfResponse, WebSocketPair } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { WsClient } from "./client.js";

const TOKEN = "owner-token";
// Joined, so that nothing here is shaped like a real key: GitHub refuses a push that has one.
const KEYS = { bot: ["xoxb", "0000000000", "aaaaaaaaaaaaaaaaaaaaaaaa"].join("-"), app: ["xapp", "1", "A000", "0000000000", "bbbbbbbbbbbbbbbbbbbbbb"].join("-") };
/** Five minutes of a turn. */
const TURN = 3000;
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[]; triggers: { crons: string[] } };

type Sock = { send(data: string): void; close(): void; accept(): void; addEventListener(type: string, on: (event: { data?: unknown }) => void): void };
const slack = {
	sockets: [] as Sock[],
	/** How many were opened in all. */
	opened: 0,
	calls: [] as { method: string; body: Record<string, unknown> }[],
	confirmed: [] as string[],
	history: [] as { user: string; text: string; ts: string }[],
	dead: undefined as string | undefined,
};
const sent = () => slack.calls.filter((c) => c.method === "chat.postMessage").map((c) => String(c.body.markdown_text ?? c.body.text));
let clock = Date.now() / 1000;
const stamp = () => (clock = Math.max(clock + 0.001, Date.now() / 1000)).toFixed(6);
/** Someone writes to the agent: one of those listening gets it, or nobody and it's only in the history. */
function say(text: string, by = 0, user = "U1"): string {
	const ts = stamp();
	slack.history.push({ user, text, ts });
	slack.sockets.at(by)?.send(JSON.stringify({ type: "events_api", envelope_id: ts, payload: { team_id: "T1", event: { type: "message", channel_type: "im", channel: "D1", user, team: "T1", text, ts } } }));
	return ts;
}

async function answer(request: Request): Promise<unknown> {
	if (request.headers.get("upgrade") === "websocket") {
		const [client, server] = Object.values(new WebSocketPair()) as unknown as [never, Sock];
		server.accept();
		server.addEventListener("message", (event) => void slack.confirmed.push(JSON.parse(String(event.data)).envelope_id));
		server.addEventListener("close", () => void slack.sockets.splice(slack.sockets.indexOf(server), 1));
		slack.sockets.push(server);
		slack.opened++;
		setTimeout(() => server.send('{"type":"hello"}'), 5);
		return new MfResponse(null, { status: 101, webSocket: client });
	}
	const method = new URL(request.url).pathname.split("/").pop()!;
	const text = await request.text();
	const body = (request.headers.get("content-type")?.startsWith("application/json") ? JSON.parse(text || "{}") : Object.fromEntries(new URLSearchParams(text))) as Record<string, unknown>;
	slack.calls.push({ method, body });
	const reply = (r: object) => MfResponse.json({ ok: true, ...r }, { headers: { "x-oauth-scopes": "chat:write,channels:read,groups:read" } });
	if (slack.dead) return MfResponse.json({ ok: false, error: slack.dead });
	switch (method) {
		case "auth.test":
			return reply({ team: "Acme", team_id: "T1", user: "rita", user_id: "UBOT", bot_id: "B1" });
		case "apps.connections.open":
			return reply({ url: "ws://slack.fake/link" });
		case "conversations.open":
			return reply({ channel: { id: "D1" } });
		case "conversations.list":
			return reply({ channels: [{ id: "D1", user: "U1" }] });
		case "conversations.history":
			return reply({ messages: slack.history.filter((m) => Number(m.ts) > Number(body.oldest ?? 0)).reverse() });
		default:
			return reply({ ts: stamp() });
	}
}

let mf: Miniflare;
let base: URL;
const clients: WsClient[] = [];
beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "2000", PIOPIO_TEST_HOOKS: "1", PIOPIO_TEST_SLACK_API: "http://slack.fake/api", PIOPIO_TEST_SLACK_TURN_MS: String(TURN) },
			outboundService: answer as never,
		}),
	);
	base = await mf.ready;
});
afterAll(async () => {
	for (const c of clients) c.close();
	await mf?.dispose();
});

async function until<T>(get: () => T | Promise<T>, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v)?.slice(0, 600)}`);
		await new Promise((r) => setTimeout(r, 25));
	}
}
/** A turn, as Cloudflare starts it. */
const turn = async (): Promise<unknown> => (await mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: config.triggers.crons[0]! } as never);

/** An agent moved up with its Slack, read until `cursor`. */
async function moved(agent: string, cursor?: string): Promise<{ c: WsClient; ref: { kind: "agent"; id: string } }> {
	const c = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=${agent}`, TOKEN);
	clients.push(c);
	const hello = await c.call("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" });
	expect(hello.capabilities.tools).toContain("slack");
	const definition = { ...newDefinition({ id: agent, slug: "rita", name: "Rita", owner: "Ana", model: "faux:echo" }).definition, channels: { slack: { bot: "secret:B", app: "secret:A", team: "T1", place: "Acme", places: [{ id: "C1", name: "#pricing", since: "2026-12-27T10:00:00.000Z" }] } } };
	Object.assign(definition.contacts[0]!, { channels: { slack: "T1/U1" }, preferred: "slack" });
	const ref = { kind: "agent" as const, id: agent };
	await c.call("agents.deploy", { ref, definition, instructions: "# Rita", slack: { ...KEYS, ...(cursor ? { cursor } : {}) } });
	return { c, ref };
}
const answers = (text: string) => sent().filter((t) => t.includes(text)).length;
const heard = (text: string) => until(() => answers(text), (n) => n > 0);

test("it moves with its Slack, the turns take over from it and hand over to each other, and every message is answered once", async () => {
	const before = stamp();
	say("written on the way", 99);
	const { c, ref } = await moved("agt_0000000000000051", before);
	// No turn has come yet: it listens by itself, and reads what was written while it moved.
	await heard("written on the way");
	say("before any turn");
	await heard("before any turn");

	const alone = slack.sockets[0]!;
	const first = turn();
	// The turn has it: its object stops listening, which is what would cost.
	await until(() => slack.opened === 2 && !slack.sockets.includes(alone) && slack.sockets.length, (n) => n === 1);
	const words: string[] = [];
	const chat = (async () => {
		for (let i = 0; i < 24; i++) {
			words.push(`number ${i}.`);
			// Whichever is listening, the old or the new, as Slack does.
			say(`number ${i}.`, i % 2 ? -1 : 0);
			await new Promise((r) => setTimeout(r, 200));
		}
	})();
	await new Promise((r) => setTimeout(r, TURN * 0.8));
	const second = turn();
	await first;
	await chat;
	await until(() => words.filter((w) => !answers(w)), (left) => left.length === 0);
	expect(words.map((w) => answers(w))).toEqual(words.map(() => 1));
	expect(answers("written on the way")).toBe(1);

	// Setup, from the Mac.
	const status = await c.call("channels.status", { agent: ref.id });
	expect(status).toMatchObject({ preferred: "slack", channels: [{ id: "telegram", connected: false }, { id: "slack", connected: true, paired: true, place: "Acme", team: "T1", places: [{ name: "#pricing" }] }] });
	await c.call("channels.approve", { agent: ref.id, channel: "slack", on: true });
	expect((await c.call("channels.status", { agent: ref.id })).channels[1].approve).toBe(true);
	await expect(c.call("channels.prefer", { agent: ref.id, channel: "telegram" })).rejects.toThrow("connect it first");

	// Back to the Mac: its keys and how far it was read go, and what comes now is left for whoever listens there.
	const packed = await c.call("agents.export", { ref });
	expect(packed.slack).toMatchObject({ ...KEYS, cursor: expect.stringMatching(/^\d+\.\d+$/) });
	expect(Number(packed.slack.cursor)).toBeGreaterThan(Number(before));
	await c.call("agents.retire", { ref });
	const late = say("for the Mac");
	await second;
	expect(slack.confirmed).not.toContain(late);
	expect(answers("for the Mac")).toBe(0);
	await until(() => slack.sockets.length, (n) => n === 0, 2000);
	// Nobody to listen for: a turn ends at once.
	const at = Date.now();
	await turn();
	expect(Date.now() - at).toBeLessThan(TURN / 2);
}, 40_000);

test("a turn whose next doesn't come goes on; a key that stops working is said once, and it's back by itself", async () => {
	const opened = slack.opened;
	const { c, ref } = await moved("agt_0000000000000052");
	await until(() => slack.opened, (n) => n === opened + 1);
	const long = turn();
	await new Promise((r) => setTimeout(r, TURN * 1.5));
	say("nobody came after");
	await heard("nobody came after");
	slack.dead = "account_inactive";
	slack.sockets.at(-1)!.close();
	await until(async () => (await c.call("channels.status", { agent: ref.id })).channels[1].broken, Boolean);
	await long;
	await turn();
	slack.dead = undefined;
	const back = turn();
	await until(async () => (await c.call("channels.status", { agent: ref.id })).channels[1].broken, (b) => !b);
	const notices = JSON.stringify((await c.call("sessions.subscribe", { ref })).snapshot).split("Slack stopped working").length - 1;
	expect(notices).toBe(1);
	await c.call("channels.disconnect", { agent: ref.id, channel: "slack" });
	expect((await c.call("channels.status", { agent: ref.id })).channels[1].connected).toBe(false);
	say("anyone?");
	await back;
	expect(answers("anyone?")).toBe(0);
}, 40_000);
