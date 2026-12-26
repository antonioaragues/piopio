/**
 * What every channel shares (docs/spec/63 §11), on the real agent core with a fake model, against two platforms: one
 * made up, and Telegram's own adapter over a fake Bot API. A new adapter joins by adding itself to `PLATFORMS`.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, describe, expect, test } from "vitest";
import { AgentCore, type AgentDefinition, ChannelError, type ChannelAdapter, type ChannelsHost, type Inbound, newDefinition, type Pairing, telegramAdapter, telegramInbound } from "../src/index.js";

const ctx = BACKGROUND_CONTEXT;
const KEY = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OWNER = "4242424";

type Sent = { id: string; to: string; text: string; buttons: { label: string; value: string }[] };
/** A platform, as a test drives it. `refuse`: what it answers to the next sends. */
type Platform = {
	adapter: ChannelAdapter;
	sent: Sent[];
	edits: { id: string; text: string; buttons: unknown[] }[];
	refuse: { status: number; retryAfter?: number }[];
	message(person: string, text: string, eventId: number): Inbound;
	open(person: string, code: string, eventId: number): Inbound;
	press(person: string, to: Sent, index: number, eventId: number): Inbound;
};

function madeUp(): Platform {
	const p: Platform = {
		sent: [],
		edits: [],
		refuse: [],
		adapter: {
			id: "telegram",
			name: "Telegram",
			limits: { text: 3800, buttons: 5 },
			secrets: (text) => (text.includes(KEY) ? { bot: KEY } : undefined),
			check: async () => ({ account: "@made_up", link: "https://made.up/bot" }),
			pairing: (account, code) => ({ link: `${account.link}?start=${code}`, byHand: code }),
			send: async (_secrets, to, message) => {
				const no = p.refuse.shift();
				if (no) throw new ChannelError(`refused ${no.status}`, no.status === 429, no.retryAfter === undefined ? undefined : no.retryAfter * 1000);
				const id = String(p.sent.length + 1);
				p.sent.push({ id, to, text: message.kind === "text" ? message.markdown : message.kind === "card" ? message.text : message.caption, buttons: message.kind === "card" ? [...message.buttons] : [] });
				return { id };
			},
			update: async (_secrets, _to, id, message) => void p.edits.push({ id, text: message.kind === "card" ? message.text : "", buttons: message.kind === "card" ? [...message.buttons] : [] }),
			direct: (person) => person,
		},
		message: (person, text, eventId) => ({ kind: "message", eventId: String(eventId), person, to: person, text, private: true, name: "Somebody" }),
		open: (person, code, eventId) => ({ kind: "message", eventId: String(eventId), person, to: person, text: `/start ${code}`, private: true, opened: code }),
		press: (person, to, index, eventId) => ({ kind: "button", eventId: String(eventId), person, to: person, messageId: to.id, value: to.buttons[index]!.value }),
	};
	return p;
}

function telegram(): Platform {
	const p = { sent: [], edits: [], refuse: [] } as unknown as Platform;
	const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
	const fetch = (async (url: string, init: RequestInit) => {
		const method = url.split("/").pop();
		const body = JSON.parse(String(init.body)) as { chat_id: number; message_id: number; text: string; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } };
		const buttons = (body.reply_markup?.inline_keyboard ?? []).flat().map((b) => ({ label: b.text, value: b.callback_data }));
		if (method === "getMe") return answer({ ok: true, result: { id: 1, username: "test_bot" } });
		if (method === "editMessageText") p.edits.push({ id: String(body.message_id), text: body.text, buttons });
		if (method !== "sendMessage") return answer({ ok: true, result: true });
		const no = p.refuse.shift();
		if (no) return answer({ ok: false, description: `refused ${no.status}`, ...(no.retryAfter === undefined ? {} : { parameters: { retry_after: no.retryAfter } }) }, no.status);
		p.sent.push({ id: String(p.sent.length + 1), to: String(body.chat_id), text: body.text, buttons });
		return answer({ ok: true, result: { message_id: p.sent.length } });
	}) as never;
	const chat = (person: string) => ({ id: Number(person), type: "private" });
	const message = (person: string, text: string, eventId: number) => telegramInbound({ update_id: eventId, message: { message_id: eventId, chat: chat(person), from: { id: Number(person), first_name: "Somebody" }, text } })!;
	return Object.assign(p, {
		adapter: telegramAdapter({ fetch }),
		message,
		open: (person: string, code: string, eventId: number) => message(person, `/start ${code}`, eventId),
		press: (person: string, to: Sent, index: number, eventId: number) =>
			telegramInbound({ update_id: eventId, callback_query: { id: "x", from: { id: Number(person) }, message: { message_id: Number(to.id), chat: chat(person) }, data: to.buttons[index]!.value } })!,
	});
}

const PLATFORMS: [string, () => Platform][] = [
	["a made-up platform", madeUp],
	["Telegram", telegram],
];

/** Echoes; `call: <tool> | <json>` calls a tool; `slow` waits for `release`. */
function model(gate: { release?: () => void }) {
	const faux = fauxProvider({ provider: "faux", models: [{ id: "echo" }] });
	const textOf = (c: unknown) => (typeof c === "string" ? c : (c as { text?: string }[]).map((b) => b.text ?? "").join(""));
	const step = async (context: { messages: readonly { role: string; content: unknown }[] }, options?: { signal?: AbortSignal }) => {
		faux.appendResponses([step as never]);
		const last = context.messages.at(-1)!;
		if (last.role === "toolResult") return fauxAssistantMessage([fauxText(`Done: ${textOf(last.content)}`)]);
		const text = textOf([...context.messages].reverse().find((m) => m.role === "user")!.content).replace(/^\[Sent [^\]\n]*\](\n\n)?/, "");
		const call = /^call: (\w+) \| (\{.*\})$/s.exec(text.trim());
		if (call) return fauxAssistantMessage([fauxToolCall(call[1]!, JSON.parse(call[2]!) as never)], { stopReason: "toolUse" });
		if (text.startsWith("slow")) await new Promise<void>((r, stopped) => {
			gate.release = r;
			// A real model's request ends when the engine stops.
			options?.signal?.addEventListener("abort", () => stopped(new Error("aborted")), { once: true });
		});
		return fauxAssistantMessage([fauxText(`Echo: ${text}`)]);
	};
	faux.setResponses([step as never]);
	const models = createModels();
	models.setProvider(faux.provider);
	return models;
}

type World = { definition: AgentDefinition; keys?: { bot: string }; pairing?: Pairing; file: string; log: string[] };
const open: Harness[] = [];
afterEach(async () => {
	for (const h of open.splice(0)) await h.close(ctx).catch(() => undefined);
});

async function start(platform: Platform, world: World, host: Partial<ChannelsHost> = {}) {
	const gate: { release?: () => void } = {};
	const registry = createRegistry();
	const harness = await Harness.open(await openNodeSqliteStorage(world.file), { models: model(gate) as never, registry }, ctx);
	open.push(harness);
	const core: AgentCore = new AgentCore({
		harness,
		definition: () => world.definition,
		instructions: () => "Be brief.",
		memory: () => ({ capabilities: {} }) as never,
		extensions: () => [],
		context: ctx,
		onApproval: (a) => void (a.status === "pending" && core.channels.approval(a)),
		channels: {
			adapters: [platform.adapter],
			secrets: async () => world.keys,
			keep: async (_channel, secrets, _account, pairing) => ((world.keys = secrets as { bot: string }), (world.pairing = pairing), { bot: "secret:BOT" }),
			pairing: async () => world.pairing,
			paired: async () => void delete world.pairing,
			save: async (change) => {
				const next = structuredClone(world.definition);
				change(next);
				world.definition = next;
			},
			log: (line) => void world.log.push(line),
			retryMs: 20,
			...host,
		},
	});
	registry.install(core.extension as never);
	await core.configureAll();
	harness.resume();
	await core.start();
	return { core, harness, gate };
}

function world(paired = true): World {
	const { definition } = newDefinition({ id: "agt_1", slug: "coach", name: "Coach", owner: "Antonio", model: "faux:echo" });
	definition.tools = { builtin: ["send_message"] };
	definition.contacts.push({ id: "maria", name: "María", role: "contact", channels: { telegram: "777777" } });
	definition.policies = { requireApproval: ["send_message:to_non_owner"] };
	if (paired) {
		definition.channels = { telegram: { bot: "secret:BOT" } };
		const owner = definition.contacts.find((c) => c.role === "owner")!;
		owner.channels = { telegram: OWNER };
		owner.preferred = "telegram";
	}
	return { definition, file: join(mkdtempSync(join(tmpdir(), "piopio-ch-")), "agent.db"), log: [], ...(paired ? { keys: { bot: KEY } } : {}) };
}

async function until(ok: () => unknown, ms = 5000): Promise<void> {
	const end = Date.now() + ms;
	while (!(await ok())) {
		if (Date.now() > end) throw new Error(`timed out waiting for ${ok}`);
		await new Promise((r) => setTimeout(r, 10));
	}
}
const quiet = () => new Promise((r) => setTimeout(r, 150));
const transcript = async (core: AgentCore) => JSON.stringify((await (await core.conversation("owner") as unknown as { entries(q: object, n: number, c: undefined, x: typeof ctx): Promise<{ items: unknown[] }> }).entries({}, 500, undefined, ctx)).items);
const send = (text: string) => `call: send_message | ${JSON.stringify({ to: "maria", text })}`;

describe.each(PLATFORMS)("channels, on %s", (_name, make) => {
	test("an event delivered twice is answered once; two messages with the same text, twice and in order", async () => {
		const p = make();
		const { core } = await start(p, world());
		await core.channels.receive("telegram", p.message(OWNER, "hello", 1));
		await core.channels.receive("telegram", p.message(OWNER, "hello", 1));
		await until(() => p.sent.length === 1);
		await Promise.all([p.message(OWNER, "same", 2), p.message(OWNER, "same", 3), p.message(OWNER, "last", 4)].map((e) => core.channels.receive("telegram", e)));
		await until(() => p.sent.length === 4);
		await quiet();
		expect(p.sent.map((s) => s.text)).toEqual(["Echo: hello", "Echo: same", "Echo: same", "Echo: last"]);
		expect(p.sent.every((s) => s.to === OWNER)).toBe(true);
	});

	test("a restart after confirming still answers, once; before confirming, the platform's retry is taken", async () => {
		const p = make();
		const w = world();
		const first = await start(p, w);
		await receive(first.core, p.message(OWNER, "slow one", 1));
		await until(() => first.gate.release);
		await first.harness.close(ctx);
		expect(p.sent).toEqual([]);
		const second = await start(p, w);
		// Not confirmed, as far as the platform knows: it comes again.
		await receive(second.core, p.message(OWNER, "slow one", 1));
		await until(() => second.gate.release);
		second.gate.release!();
		await until(() => p.sent.length === 1);
		// One that never got in before the stop is a message like any other.
		await receive(second.core, p.message(OWNER, "after", 2));
		await until(() => p.sent.length === 2);
		await quiet();
		expect(p.sent.map((s) => s.text)).toEqual(["Echo: slow one", "Echo: after"]);
	});

	test("pasting a key connects; its code pairs once and in time; the key is never in the transcript or the log", async () => {
		const p = make();
		const w = world(false);
		const { core } = await start(p, w);
		expect(await core.intercept("owner", `here: ${KEY}`)).toBe(true);
		expect(w.definition.channels?.telegram).toEqual({ bot: "secret:BOT" });
		const code = w.pairing!.code;
		expect(await transcript(core)).toContain(`?start=${code}`);

		// A stranger with a wrong code, and with the right one too late.
		await receive(core, p.open("5555555", "000000000000", 1));
		await until(() => p.sent.length === 1);
		expect(p.sent[0]!.text).toContain("I only talk with the people my owner adds");
		const until_ = w.pairing!.until;
		w.pairing!.until = Date.now() - 1;
		await receive(core, p.open("5555555", code, 2));
		w.pairing!.until = until_;
		expect(w.definition.contacts[0]!.channels).toBeUndefined();

		// In time, on its own as when the link's code got lost.
		await receive(core, p.message(OWNER, code, 3));
		expect(w.definition.contacts.find((c) => c.role === "owner")).toMatchObject({ channels: { telegram: OWNER }, preferred: "telegram" });
		expect(p.sent.at(-1)!.text).toContain("I'm Coach");
		// Used: it pairs nobody else.
		await receive(core, p.open("5555555", code, 4));
		expect(w.definition.contacts.find((c) => c.role === "owner")!.channels).toEqual({ telegram: OWNER });
		// The owner opening the link again starts nothing.
		const before = p.sent.length;
		await receive(core, p.open(OWNER, code, 5));
		await quiet();
		expect(p.sent).toHaveLength(before);

		expect(await transcript(core)).not.toContain(KEY);
		expect(w.log.join("\n")).not.toContain(KEY);
	});

	test("a stranger: ignored, told, or passed on to the owner, as the agent's setup says", async () => {
		const p = make();
		const w = world();
		const { core } = await start(p, w);
		await receive(core, p.message("5555555", "hi", 1));
		w.definition.policies!.unknownSenders = "reply_canned";
		await receive(core, p.message("5555555", "hi again", 2));
		w.definition.policies!.unknownSenders = "ask_owner";
		await receive(core, p.message("5555555", "let me in", 3));
		await quiet();
		expect(p.sent.map((s) => s.to)).toEqual(["5555555"]);
		expect(await transcript(core)).toContain("Somebody wrote to me on Telegram (chat 5555555): “let me in”");
	});

	test("too many requests: it waits as asked and the answer arrives once; a revoked key: a note in the chat, no more tries", async () => {
		const p = make();
		const { core } = await start(p, world());
		p.refuse.push({ status: 429, retryAfter: 0.1 });
		await receive(core, p.message(OWNER, "busy?", 1));
		await until(() => p.sent.length === 1);
		expect(p.sent[0]!.text).toBe("Echo: busy?");
		p.refuse.push({ status: 401 });
		await receive(core, p.message(OWNER, "gone?", 2));
		await until(async () => (await transcript(core)).includes("My answer didn't reach Telegram (refused 401)"));
		expect(p.sent).toHaveLength(1);
	});

	test("refused for as long as it's tried: a note says it didn't arrive", async () => {
		const p = make();
		const { core } = await start(p, world(), { giveUpMs: 60 });
		for (let i = 0; i < 20; i++) p.refuse.push({ status: 429 });
		await receive(core, p.message(OWNER, "anyone?", 1));
		await until(async () => (await transcript(core)).includes("My answer didn't reach Telegram"));
		expect(p.sent).toHaveLength(0);
	});

	test("a question goes out with its answers as buttons; the first answer counts, from the person it was for", async () => {
		const p = make();
		const { core } = await start(p, world());
		await receive(core, p.message(OWNER, `call: ask_owner | ${JSON.stringify({ question: "Which day?", options: ["Monday", "Friday"] })}`, 1));
		await until(() => p.sent.some((s) => s.buttons.length));
		const asked = p.sent.find((s) => s.buttons.length)!;
		expect(asked).toMatchObject({ text: "Which day?", buttons: [{ label: "Monday" }, { label: "Friday" }] });
		// Another contact's press does nothing.
		await receive(core, p.press("777777", asked, 0, 2));
		await quiet();
		expect(p.edits).toEqual([]);
		await receive(core, p.press(OWNER, asked, 1, 3));
		await receive(core, p.press(OWNER, asked, 0, 4));
		await until(() => p.sent.some((s) => s.text === "Echo: Friday") && p.edits.length);
		await quiet();
		expect(p.edits.at(-1)).toEqual({ id: asked.id, text: "Which day?\n\nYou answered: Friday", buttons: [] });
		expect(p.sent.some((s) => s.text === "Echo: Monday")).toBe(false);
	});

	test("answering a question in words takes its buttons away", async () => {
		const p = make();
		const { core } = await start(p, world());
		await receive(core, p.message(OWNER, `call: ask_owner | ${JSON.stringify({ question: "Which day?", options: ["Monday", "Friday"] })}`, 1));
		await until(() => p.sent.some((s) => s.buttons.length));
		await receive(core, p.message(OWNER, "Sunday", 2));
		await until(() => p.edits.length === 1);
		expect(p.edits[0]).toMatchObject({ text: "Which day?", buttons: [] });
	});

	test("approving is off until it's turned on in Piopio, never from the channel", async () => {
		const p = make();
		const w = world();
		const { core } = await start(p, w);
		await receive(core, p.message(OWNER, "/approve telegram on", 1));
		expect(w.definition.channels!.telegram!.approve).toBeUndefined();
		expect(p.sent.at(-1)!.text).toContain("Only from my chat in Piopio");
		await receive(core, p.message(OWNER, send("See you at 8"), 2));
		await until(() => p.sent.some((s) => s.text.includes("Open Piopio to answer")));
		expect(p.sent.at(-1)!.buttons).toEqual([]);
		expect(p.sent.at(-1)!.text).toContain("I need your OK before I go on: ");

		expect(await core.intercept("owner", "/approve telegram on")).toBe(true);
		expect(w.definition.channels!.telegram!.approve).toBe(true);
		expect(await core.intercept("owner", "/approve telegram off")).toBe(true);
		expect(w.definition.channels!.telegram!.approve).toBeUndefined();
	});

	test("moving the agent keeps approving on; connecting a bot by hand turns it off", async () => {
		const p = make();
		const w = world();
		w.definition.channels!.telegram!.approve = true;
		const { core } = await start(p, w);
		await core.channels.connect("telegram", { bot: KEY }, true);
		expect(w.definition.channels!.telegram).toEqual({ bot: "secret:BOT", approve: true });
		await core.intercept("owner", KEY);
		expect(w.definition.channels!.telegram).toEqual({ bot: "secret:BOT" });
	});

	test("a send is allowed with a button, seeing all of it; pressed by someone else it stays; pressed twice it runs once", async () => {
		const p = make();
		const w = world();
		w.definition.channels!.telegram!.approve = true;
		const { core } = await start(p, w);
		await receive(core, p.message(OWNER, send("See you at [8](https://example.com)"), 1));
		await until(() => p.sent.some((s) => s.buttons.length));
		const card = p.sent.find((s) => s.buttons.length)!;
		expect(card.text).toContain("See you at [8](https://example.com)");
		expect(card.text).toContain("María");
		expect(card.buttons.map((b) => b.label)).toEqual(["Send", "Deny"]);
		await receive(core, p.press("777777", card, 0, 2));
		expect((await core.safety.approvals()).at(-1)!.status).toBe("pending");
		await receive(core, p.press(OWNER, card, 0, 3));
		await receive(core, p.press(OWNER, card, 0, 4));
		expect((await core.safety.approvals()).at(-1)!.status).toBe("approved");
		await until(() => p.edits.length && p.sent.some((s) => s.text.startsWith("Done:")));
		expect(p.edits.at(-1)!.text).toMatch(/Allowed by you on Telegram, \d\d:\d\d\.$/);
		expect(p.edits.at(-1)!.buttons).toEqual([]);
		expect((await core.safety.approvals()).length).toBe(1);
	});

	test("what doesn't fit whole has no buttons; answered in Piopio, the buttons say so; changed since, nothing is done", async () => {
		const p = make();
		const w = world();
		w.definition.channels!.telegram!.approve = true;
		const { core } = await start(p, w);
		await receive(core, p.message(OWNER, send("x".repeat(4000)), 1));
		await until(() => p.sent.some((s) => s.text.includes("Open Piopio to answer")));
		expect(p.sent.some((s) => s.buttons.length)).toBe(false);
		await core.safety.decide((await core.safety.approvals()).at(-1)!.id, { approve: false });
		await until(() => p.sent.some((s) => s.text.startsWith("Done:")));

		await receive(core, p.message(OWNER, send("one"), 2));
		await until(() => p.sent.some((s) => s.buttons.length));
		await core.safety.decide((await core.safety.approvals()).at(-1)!.id, { approve: false });
		await until(() => p.edits.length === 1);
		expect(p.edits[0]!.text).toMatch(/Denied by you in Piopio, \d\d:\d\d\.$/);

		const cards = p.sent.filter((s) => s.buttons.length).length;
		await receive(core, p.message(OWNER, send("two"), 3));
		await until(() => p.sent.filter((s) => s.buttons.length).length === cards + 1);
		const card = p.sent.filter((s) => s.buttons.length).at(-1)!;
		// The call's words are no longer the ones it was shown with.
		await (core.safety as unknown as { host: { write(c: (s: { approvals: { ask: { fields: { id: string; value: { text: string } }[] } }[] }) => void): Promise<void> } }).host.write((s) => void (s.approvals.at(-1)!.ask.fields.find((f) => f.id === "text")!.value.text = "something else"));
		await receive(core, p.press(OWNER, card, 0, 4));
		await until(() => p.sent.filter((s) => s.buttons.length).length === cards + 2);
		expect((await core.safety.approvals()).at(-1)!.status).toBe("pending");
		await until(() => p.edits.some((e) => e.id === card.id && e.text.endsWith("It changed since, so nothing was done.")));
		expect(p.sent.filter((s) => s.buttons.length).at(-1)!.text).toContain("something else");
	});
});

const receive = (core: AgentCore, event: Inbound) => core.channels.receive("telegram", event);
