/**
 * Telegram from the cloud through the shared channel layer (docs/spec/63): the built Worker in Miniflare with the faux
 * model and a fake Bot API, its process ended with answers owed, a bot connected by an earlier version, and buttons.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { WsClient } from "./client.js";

const TOKEN = "owner-token";
const BOT = "123456789:AAH-trial_bot-token-0123456789abcdefghij";
const API = "http://telegram.fake";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };

/** What the fake Telegram does with the messages it's sent. */
let down = false;
type Call = { method: string; body: Record<string, unknown> };
const calls: Call[] = [];

let mf: Miniflare;
let base: URL;
const clients: WsClient[] = [];

const disk = mkdtempSync(join(tmpdir(), "piopio-tgc-"));

async function start(): Promise<void> {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			resourcePersistencePath: disk,
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "200", PIOPIO_TEST_HOOKS: "1", PIOPIO_TEST_TELEGRAM_API: API },
			// The Bot API, faked: what the Worker calls is recorded.
			outboundService: async (request: Request) => {
				const url = new URL(request.url);
				const method = url.pathname.split("/").pop()!;
				if (!url.pathname.startsWith(`/bot${BOT}/`)) return Response.json({ ok: false, description: "Unauthorized" }, { status: 401 });
				const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
				if (method === "sendMessage" && down) return Response.json({ ok: false, description: "Bad Gateway" }, { status: 502 });
				calls.push({ method, body });
				if (method === "getMe") return Response.json({ ok: true, result: { id: 123456789, first_name: "Trial", username: "trial_bot" } });
				if (method === "sendMessage") return Response.json({ ok: true, result: { message_id: calls.length } });
				return Response.json({ ok: true, result: true });
			},
		}),
	);
	base = await mf.ready;
}

beforeAll(start);

afterAll(async () => {
	for (const c of clients) c.close();
	await mf?.dispose();
});

const agent = "agt_00000000000000c1";
const ref = { kind: "agent" as const, id: agent };

async function until<T>(get: () => T | Promise<T>, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 600)}`);
		await new Promise((r) => setTimeout(r, 100));
	}
}

const sent = (chat: number) => calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === chat).map((c) => String(c.body.text));
let nextUpdate = 1;
const post = async (secret: string, update: object, updateId = nextUpdate++) => {
	const response = await mf.dispatchFetch(`${base.href}v1/channels/telegram/${agent}`, { method: "POST", headers: { "content-type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify({ update_id: updateId, ...update }) });
	// Read to its end: an answer left open holds the object, and it couldn't be evicted.
	await response.text();
	return response;
};
const from = (chat: number, text: string) => ({ message: { message_id: nextUpdate, chat: { id: chat, type: "private" }, from: { id: chat, first_name: "T" }, text } });

type Button = { text: string; callback_data: string };
type Card = { id: number; text: string; buttons: Button[] };
/** The messages with buttons a chat was sent, with their ids. */
const cards = (chat: number): Card[] =>
	calls.flatMap((c, i) => {
		const buttons = (c.body.reply_markup as { inline_keyboard: Button[][] } | undefined)?.inline_keyboard.flat();
		return c.method === "sendMessage" && c.body.chat_id === chat && buttons?.length ? [{ id: i + 1, text: String(c.body.text), buttons }] : [];
	});
const press = (chat: number, card: Card, index: number) => ({ callback_query: { id: "press", from: { id: chat }, message: { message_id: card.id, chat: { id: chat, type: "private" } }, data: card.buttons[index]!.callback_data } });
const edits = () => calls.filter((c) => c.method === "editMessageText").map((c) => c.body as { message_id: number; text: string; reply_markup: unknown });
const hook = (path: string, body: object) => mf.dispatchFetch(`${base.href}__test/agent/${path}?agent=${agent}`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<Record<string, unknown>>);
/** The Worker's process ends, whatever it was doing, and another starts on the same storage. */
const restart = async () => {
	for (const c of clients.splice(0)) c.close();
	await mf.dispose();
	await start();
};
const connect = async () => {
	const c = await WsClient.connect(`${base.href.replace(/^http/, "ws")}v1/ws?agent=${agent}`, TOKEN);
	clients.push(c);
	await c.call("engine.hello", { token: TOKEN, client: "test", protocolVersion: "1.0" });
	return c;
};
const OWNER = 4242;

test("answers survive the object going away, a bot from before keeps working, and the owner answers and approves with buttons", async () => {
	let c = await connect();
	// A contact to send to, which asks the owner first.
	const mine = await c.call("agents.export", { ref });
	const definition = mine.definition as { slug: string; contacts: object[]; tools: { builtin: string[] }; policies?: { requireApproval?: string[] } };
	definition.slug = "coach";
	definition.contacts.push({ id: "maria", name: "María", role: "contact" });
	definition.tools.builtin = [...new Set([...definition.tools.builtin, "send_message"])];
	definition.policies = { ...definition.policies, requireApproval: ["send_message:to_non_owner"] };
	await c.call("agents.deploy", { ref, definition, instructions: mine.instructions });
	await c.call("sessions.submit", { ref, input: { text: BOT } });
	const set = await until(() => calls.find((x) => x.method === "setWebhook"), Boolean);
	const secret = String(set!.body.secret_token);
	const note = await until(async () => JSON.stringify((await c.call("sessions.subscribe", { ref })).snapshot), (s) => s.includes("?start="));
	await post(secret, from(OWNER, `/start ${/\?start=([0-9a-f]+)/.exec(note)![1]}`));
	// Paired: the same webhook, now with presses, and without dropping what waits.
	const again = await until(() => calls.filter((x) => x.method === "setWebhook")[1], Boolean);
	expect(again!.body).toMatchObject({ url: set!.body.url, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: false });

	// Everything stops in the middle of a turn, with nobody connected after: its alarm finishes it, and the answer arrives.
	const long = `long ${"word ".repeat(300)}the end`;
	expect((await post(secret, from(OWNER, long))).status).toBe(200);
	await until(() => calls.some((x) => x.method === "sendChatAction"), Boolean);
	expect(sent(OWNER).some((t) => t.startsWith("Echo: long"))).toBe(false);
	await restart();
	// The Agents SDK's alarm for work under way is due 30 seconds after it was last set.
	await until(() => sent(OWNER), (s) => s.some((t) => t.endsWith("the end")), 60_000);

	// Telegram out of reach when the answer is ready: it goes when it's back.
	down = true;
	await post(secret, from(OWNER, "are you there?"));
	await new Promise((r) => setTimeout(r, 1500));
	await restart();
	down = false;
	// Someone connects, which wakes it sooner than its alarm.
	await connect();
	await until(() => sent(OWNER), (s) => s.includes("Echo: are you there?"), 30_000);

	// A bot as the version before left it: presses not asked for, an update handled, an answer owed.
	const owed = await hook("say", { text: "from before", wait: false });
	await hook("telegram-before", { seen: [9000], owed: [{ operationId: owed.operationId, session: owed.session, chatId: OWNER }] });
	const webhooks = calls.filter((x) => x.method === "setWebhook").length;
	await restart();
	expect((await post(secret, from(OWNER, "handled already"), 9000)).status).toBe(200);
	await until(() => sent(OWNER), (s) => s.includes("Echo: from before"));
	await until(() => calls.filter((x) => x.method === "setWebhook").length, (n) => n === webhooks + 1);

	// A question, answered with a button.
	await post(secret, from(OWNER, `/call ask_owner ${JSON.stringify({ question: "Which day?", options: ["Monday", "Friday"] })}`));
	const [question] = await until(() => cards(OWNER), (x) => x.length === 1);
	expect(question).toMatchObject({ text: "Which day?", buttons: [{ text: "Monday" }, { text: "Friday" }] });
	await post(secret, press(OWNER, question!, 1));
	await until(() => sent(OWNER), (s) => s.includes("Echo: Friday"));
	expect(edits().some((e) => e.message_id === question!.id && e.text.endsWith("You answered: Friday"))).toBe(true);

	// Something that needs an OK is said there; answering there only once it's turned on, in the agent's own chat.
	const send = (text: string) => `/call send_message ${JSON.stringify({ to: "maria", text })}`;
	await post(secret, from(OWNER, send("one")));
	await until(() => sent(OWNER), (s) => s.some((t) => t.includes("Open Piopio to answer")));
	c = await connect();
	const items = (await c.call("sessions.subscribe", { ref })).snapshot.items as { kind: string; approvalId?: string }[];
	await c.call("agents.decide", { ref, approvalId: items.find((i) => i.kind === "approval")!.approvalId, approve: false });
	await c.call("sessions.submit", { ref, input: { text: "/approve telegram on" } });
	await post(secret, from(OWNER, send("See you at eight")));
	const card = (await until(() => cards(OWNER), (x) => x.length === 2))[1]!;
	expect(card.text).toContain("See you at eight");
	await post(secret, press(OWNER, card, 0));
	await until(() => edits(), (e) => e.some((x) => x.message_id === card.id && /Allowed by you on Telegram, \d\d:\d\d\.$/.test(x.text)));
	await until(() => sent(OWNER), (s) => s.at(-1)!.startsWith("Done:"));

	await new Promise((r) => setTimeout(r, 500));
	for (const text of ["Echo: are you there?", "Echo: from before", "Echo: Friday"]) expect(sent(OWNER).filter((t) => t === text)).toHaveLength(1);
	expect(sent(OWNER).some((t) => t.includes("handled already"))).toBe(false);
}, 180_000);
