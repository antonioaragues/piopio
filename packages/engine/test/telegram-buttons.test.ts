/**
 * Buttons on Telegram through the real engine (docs/spec/63 CN10, CN11): a question's answers, and Allow and Deny on
 * the same decision Home shows, once the owner turned that on in the agent's chat.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Decision } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

const TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OWNER = 4242424;
type Button = { text: string; callback_data: string };
type Message = { id: number; text: string; buttons: Button[] };

/** One bot: what it was sent, what it was asked to rewrite, and updates you push. */
class FakeTelegram {
	sent: Message[] = [];
	edits: Message[] = [];
	private queue: { update_id: number }[] = [];
	readonly fetch: typeof fetch = (async (url: string, init?: RequestInit) => {
		const method = url.split("/").pop()!;
		const body = JSON.parse(String(init?.body ?? "{}")) as { offset: number; message_id: number; text: string; reply_markup?: { inline_keyboard: Button[][] } };
		const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
		const buttons = body.reply_markup?.inline_keyboard.flat() ?? [];
		if (method === "getMe") return ok({ id: 1, username: "piopio_test_bot" });
		if (method === "sendMessage") {
			this.sent.push({ id: this.sent.length + 1, text: body.text, buttons });
			return ok({ message_id: this.sent.length });
		}
		if (method === "editMessageText") this.edits.push({ id: body.message_id, text: body.text, buttons });
		if (method === "getUpdates") {
			await new Promise((r) => setTimeout(r, 20));
			return ok(this.queue.filter((u) => u.update_id >= body.offset));
		}
		return ok(true);
	}) as never;

	private push(update: object): void {
		this.queue.push({ update_id: this.queue.length + 1, ...update });
	}
	message(text: string): void {
		this.push({ message: { message_id: 1000 + this.queue.length, chat: { id: OWNER, type: "private" }, from: { id: OWNER, first_name: "Antonio" }, text } });
	}
	press(message: Message, label: string): void {
		this.push({ callback_query: { id: "p", from: { id: OWNER }, message: { message_id: message.id, chat: { id: OWNER, type: "private" } }, data: message.buttons.find((b) => b.text === label)!.callback_data } });
	}
	get cards(): Message[] {
		return this.sent.filter((m) => m.buttons.length);
	}
}

const open: { engine: Engine; client: TestClient }[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 8000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 800)}`);
		await new Promise((r) => setTimeout(r, 20));
	}
}

test("a question is answered with a button; a send is allowed from Telegram as Home shows it, only once that's on", async () => {
	const fake = new FakeTelegram();
	const home = mkdtempSync(join(tmpdir(), "piopio-tgb-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {}, telegram: { fetch: fake.fetch, pollSeconds: 0, retryMs: 30 } });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	const { ref } = await client.call("agents.create", { name: "Coach", owner: "Antonio", model: { provider: "faux", id: "faux-1" } });
	const { definition, instructions } = await client.call("agents.get", { ref });
	definition.contacts.push({ id: "maria", name: "María", role: "contact" });
	definition.tools.builtin = [...new Set([...definition.tools.builtin, "send_message"])];
	definition.policies = { ...definition.policies, requireApproval: ["send_message:to_non_owner"] };
	expect((await client.call("agents.save", { ref, definition, instructions })).errors).toEqual([]);
	await client.call("sessions.submit", { ref, input: { text: TOKEN } });
	fake.message(`/start ${JSON.parse(readFileSync(join(home, "channels", "telegram", `${ref.id}.json`), "utf8")).pairing.code}`);
	await until(() => fake.sent, (s) => s.some((m) => m.text.includes("I'm Coach")));

	// ── A question ──
	fake.message(`call: ask_owner | ${JSON.stringify({ question: "Which day?", options: ["Monday", "Friday"] })}`);
	const [question] = await until(() => fake.cards, (c) => c.length === 1);
	expect(question!.buttons.map((b) => b.text)).toEqual(["Monday", "Friday"]);
	fake.press(question!, "Friday");
	await until(() => fake.sent, (s) => s.some((m) => m.text === "Echo: Friday"));
	await until(() => fake.edits, (e) => e.some((m) => m.id === question!.id && m.text === "Which day?\n\nYou answered: Friday" && !m.buttons.length));

	// ── Approving: off, as it has always been ──
	const send = (text: string) => `call: send_message | ${JSON.stringify({ to: "maria", text })}`;
	const waiting = async () => (await client.call("decisions.list", {})).decisions as Decision[];
	fake.message(send("first"));
	await until(() => fake.sent, (s) => s.some((m) => m.text.startsWith("I need your OK before I go on: ") && m.text.endsWith("Open Piopio to answer.")));
	expect(fake.cards).toHaveLength(1);
	const [plain] = await until(waiting, (d) => d.length === 1);
	await client.call("decisions.answer", { decision: plain!.id, answer: "deny", hash: plain!.hash });
	await client.call("sessions.submit", { ref, input: { text: "/approve telegram on" } });
	expect((await client.call("agents.get", { ref })).definition.channels.telegram.approve).toBe(true);
	expect(JSON.stringify((await client.call("sessions.open", { ref })).items)).toContain("You can allow and deny from Telegram now");

	// ── On: all of it, and what the owner changed on Home since isn't allowed unseen ──
	fake.message(send("See you at eight"));
	const card = (await until(() => fake.cards, (c) => c.length === 2))[1]!;
	expect(card.text).toContain("See you at eight");
	expect(card.text).toContain("María");
	const [shown] = await until(waiting, (d) => d.length === 1);
	const words = shown!.content.fields!.find((f) => JSON.stringify(f.value).includes("See you at eight"))!;
	const value = JSON.parse(JSON.stringify(words.value).replace("See you at eight", "See you at nine")) as unknown;
	expect((await client.call("decisions.revise", { decision: shown!.id, hash: shown!.hash, fields: [{ id: words.id, value }] })).result).toBe("taken");
	fake.press(card, card.buttons[0]!.text);
	const redrawn = (await until(() => fake.cards, (c) => c.length === 3))[2]!;
	expect(redrawn.text).toContain("See you at nine");
	expect(await waiting()).toHaveLength(1);
	await until(() => fake.edits, (e) => e.some((m) => m.id === card.id && m.text.endsWith("It changed since, so nothing was done.")));
	fake.press(redrawn, redrawn.buttons[0]!.text);
	await until(waiting, (d) => d.length === 0);
	await until(() => fake.edits, (e) => e.some((m) => m.id === redrawn.id && /Allowed by you on Telegram, \d\d:\d\d\.$/.test(m.text) && !m.buttons.length));

	// ── Answered in Piopio: Telegram's card says so ──
	fake.message(send("another"));
	const last = (await until(() => fake.cards, (c) => c.length === 4))[3]!;
	const [other] = await until(waiting, (d) => d.length === 1);
	await client.call("decisions.answer", { decision: other!.id, answer: "deny", hash: other!.hash });
	await until(() => fake.edits, (e) => e.some((m) => m.id === last.id && /Denied by you in Piopio, \d\d:\d\d\.$/.test(m.text)));
}, 60_000);
