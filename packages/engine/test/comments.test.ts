import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, resolveTranscript, type FauxResponseStep, type Tool } from "@earendil-works/pi-ai";
import type { CommentAnchor, CommentSurface, ContainerRef } from "@piopio/protocol";
import { afterEach, describe, expect, test } from "vitest";
import { Comments } from "../src/comments.js";
import { commentsSection, exportTranscript } from "../src/export.js";
import { enginePaths } from "../src/paths.js";
import { collectTools } from "../src/runtimes/claude-code-tools.js";
import { Engine } from "../src/server.js";
import { COMMENTS_ASK, COMMENTS_REPLY, commentsAsk, commentsExtension, commentsReply } from "../src/tools/comments.js";
import { TestClient } from "./client.js";

// Comments on what you see (docs/spec/71 C1): sent together as one message, answered one by one, resolved by you.

const ref: ContainerRef = { kind: "thread", id: "thr_1" };
const file: CommentSurface = { kind: "file", key: "/p/docs/design/settings/b.html", title: "Settings · B", path: "/p/docs/design/settings/b.html" };
const visual: CommentSurface = { kind: "visual", key: "usage card", title: "Usage card" };
const title: CommentAnchor = { selector: "h1.title", tag: "h1", role: "heading", name: "Settings", x: 0.9, y: 0.2, html: '<h1 class="title">Settings</h1>', styles: "font: 600 22px; margin: 0 0 16px" };
const area: CommentAnchor = { selector: "section#accounts", tag: "section", x: 0, y: 0, width: 412, height: 120 };
const home = () => mkdtempSync(join(tmpdir(), "piopio-comments-"));

describe("the store", () => {
	test("a send becomes one message with an id, the place and a crop for each comment", () => {
		const c = new Comments(home());
		const m = c.compose(ref, file, [
			{ text: "smaller, and not bold", anchor: title, crop: "AAA" },
			{ text: "  this is too much  ", anchor: area },
		], "and keep it under 800 px", "PAGE");
		expect(m.text).toBe(
			[
				"2 comments on «Settings · B» (/p/docs/design/settings/b.html):",
				"",
				"[c1] on h1.title «Settings» (heading): «smaller, and not bold»",
				"     font: 600 22px; margin: 0 0 16px",
				'     <h1 class="title">Settings</h1>',
				"     crop: c1.jpg",
				"[c2] on an area 412×120 px, starting in section#accounts: «this is too much»",
				"",
				"Also: «and keep it under 800 px»",
				"",
				"The whole view: view.jpg",
				"",
				"To change it, edit /p/docs/design/settings/b.html. Then answer each one with comments_reply (its id, done, question or not_done, and a sentence).",
			].join("\n"),
		);
		expect(m.attachments.map((a) => a.name)).toEqual(["c1.jpg", "view.jpg"]);
		expect(m.batch.ids).toEqual(["c1", "c2"]);
		// Nothing is kept until the conversation takes the message.
		expect(c.list(ref).comments).toEqual([]);
	});

	test("a page of the app in the preview is changed in the app's code", () => {
		const page: CommentSurface = { kind: "page", key: "localhost:5173/invoices", title: "Invoices · Ledgerly" };
		const m = new Comments(home()).compose(ref, page, [{ text: "this should open the invoice", anchor: title }]);
		expect(m.text).toContain("1 comment on «Invoices · Ledgerly» (localhost:5173/invoices, a page of the app in the preview):");
		expect(m.text).toContain("change the app's code: the preview reloads with the dev server");
	});

	test("a simulator's screen: the words under each pin and their box, in percent; changed in the app's code", () => {
		const screen: CommentSurface = { kind: "screen", key: "sim:ABC", title: "iPhone 18 Pro" };
		const c = new Comments(home());
		const m = c.compose(ref, screen, [
			{ text: "this should count from one", anchor: { tag: "screen", role: "text", name: "3 birds", x: 0.52, y: 0.61, frame: { x: 0.4, y: 0.6, width: 0.2, height: 0.03 } } },
			{ text: "too much space here", anchor: { tag: "screen", x: 0.1, y: 0.2, width: 0.8, height: 0.15 } },
			{ text: "a logo here", anchor: { tag: "screen", x: 0.5, y: 0.05 } },
		]);
		expect(m.text).toContain("3 comments on «iPhone 18 Pro» (the device's screen in the Simulator view, the app as it shows there now):");
		expect(m.text).toContain("[c1] on «3 birds» on the screen, 52% across and 61% down, its words' box 40–60% across, 60–63% down: «this should count from one»");
		expect(m.text).toContain("[c2] on an area 80% wide and 15% high of the screen, from 10% across and 20% down: «too much space here»");
		expect(m.text).toContain("[c3] on the screen, 50% across and 5% down (no words there): «a logo here»");
		expect(m.text).toContain("then build and run it again on the device");
		// On Android the element says what it is: its kind and its id.
		const android = c.compose(ref, { kind: "screen", key: "sim:android:Pixel", title: "Pixel 9" }, [
			{ text: "count from one", anchor: { tag: "screen", role: "Button", selector: "com.birds:id/add", name: "Add a bird", x: 0.46, y: 0.45, frame: { x: 0.09, y: 0.42, width: 0.81, height: 0.07 } } },
			{ text: "a bigger icon", anchor: { tag: "screen", role: "ImageButton", selector: "com.birds:id/settings", x: 0.93, y: 0.05, frame: { x: 0.89, y: 0.03, width: 0.09, height: 0.04 } } },
		]);
		expect(android.text).toContain("on «Add a bird» (a Button, id com.birds:id/add) on the screen, 46% across and 45% down, its box 9–90% across, 42–49% down: «count from one»");
		expect(android.text).toContain("on an ImageButton with no words (id com.birds:id/settings) on the screen, 93% across and 5% down, its box 89–98% across, 3–7% down: «a bigger icon»");
		// No CSS selector on a device's screen: Piopio asks in words there.
		c.viewing(ref, screen, true);
		expect(() => c.ask(ref, "button", "Which?")).toThrow("ask in your answer instead, naming what's on the screen");
	});

	test("a visual is changed by drawing it again with its title", () => {
		const m = new Comments(home()).compose(ref, visual, [{ text: "bars, not lines", anchor: title }]);
		expect(m.text).toContain("1 comment on «Usage card» (a visual in this conversation):");
		expect(m.text).toContain("call show_visual again with the title «Usage card»");
	});

	test("kept, answered, replied to, resolved; it outlives a restart", () => {
		const dir = home();
		const changed: string[] = [];
		const c = new Comments(dir);
		c.changed = (r) => changed.push(r.id);
		c.keep(ref, c.compose(ref, file, [{ text: "smaller", anchor: title }, { text: "too much", anchor: area }]));
		expect(c.unanswered(ref)).toEqual(["c1", "c2"]);
		c.reply(ref, "c1", "done", "Down to 17 pt, regular weight.");
		c.reply(ref, "c2", "question", "One row with icons, or a row each?");
		expect(c.unanswered(ref)).toEqual([]);

		// Your answer goes in the thread, opens it again and waits for Piopio.
		const again = c.compose(ref, file, [{ id: "c2", text: "a row each" }]);
		expect(again.text).toContain("[c2] your reply, in the thread of c2 (an area 412×120 px, starting in section#accounts; you asked «One row with icons, or a row each?»): «a row each»");
		c.keep(ref, again);
		c.resolve(ref, ["c1"], true);

		const read = new Comments(dir).list(ref);
		expect(read.comments.map((x) => [x.id, x.status, x.resolved, x.thread.map((n) => n.by)])).toEqual([
			["c1", "done", true, ["you", "piopio"]],
			["c2", "sent", false, ["you", "piopio", "you"]],
		]);
		expect(read.batches.map((b) => b.ids)).toEqual([["c1", "c2"], ["c2"]]);
		// New comments keep counting after a restart.
		expect(new Comments(dir).compose(ref, file, [{ text: "x", anchor: title }]).batch.ids).toEqual(["c3"]);
		expect(changed.length).toBe(5);
	});

	test("comments are the conversation's own", () => {
		const c = new Comments(home());
		c.keep(ref, c.compose(ref, file, [{ text: "smaller", anchor: title }]));
		expect(() => c.reply({ kind: "thread", id: "thr_2" }, "c1", "done", "Done.")).toThrow("There's no comment c1 in this conversation.");
		expect(() => c.reply(ref, "c9", "done", "Done.")).toThrow("There's no comment c9 in this conversation. Waiting for an answer: c1.");
		expect(() => c.reply(ref, "c1", "done", "  ")).toThrow("Say in a sentence");
		expect(() => c.compose(ref, file, [{ id: "c7", text: "hm" }])).toThrow("There's no comment c7");
		expect(() => c.compose(ref, file, [{ text: "no place" }])).toThrow("needs where it is");
		// A message the conversation refused leaves nothing behind.
		const undo = c.keep(ref, c.compose(ref, file, [{ text: "second", anchor: title }]));
		expect(c.list(ref).comments.length).toBe(2);
		undo();
		expect(c.list(ref).comments.map((x) => x.id)).toEqual(["c1"]);
		c.forget(ref.id);
		expect(c.list(ref).comments).toEqual([]);
	});

	test("what the page gave is trimmed: HTML to 2 KB, the point inside the element", () => {
		const c = new Comments(home());
		const m = c.compose(ref, file, [{ text: "x", anchor: { ...title, html: `<div>${"a".repeat(5000)}</div>`, x: 3, y: -1 } }]);
		expect(m.comments[0]!.anchor.html!.length).toBe(2048);
		expect([m.comments[0]!.anchor.x, m.comments[0]!.anchor.y]).toEqual([1, 0]);
	});
});

describe("how it looked (C3)", () => {
	test("the crop and the whole view are kept as they were sent; the after picture follows a done answer", () => {
		const dir = home();
		const c = new Comments(dir);
		const jpeg = (s: string) => Buffer.from(s).toString("base64");
		c.keep(ref, c.compose(ref, file, [{ text: "smaller", anchor: title, crop: jpeg("before-1") }, { text: "too much", anchor: area }], undefined, jpeg("view-1")));
		const listed = c.list(ref);
		expect(readFileSync(listed.comments[0]!.before!, "utf8")).toBe("before-1");
		expect(listed.comments[1]!.before).toBeUndefined();
		expect(readFileSync(listed.batches[0]!.picture!, "utf8")).toBe("view-1");

		const answer = c.reply(ref, "c1", "done", "Down to 17 pt.").thread.at(-1)!.at;
		expect(() => c.after(ref, "c1", "2020-01-01T00:00:00.000Z", jpeg("x"))).toThrow("Piopio didn't answer c1 at");
		c.after(ref, "c1", answer, jpeg("after-1"));
		const after = new Comments(dir).list(ref).comments[0]!.after!;
		expect(after.answer).toBe(answer);
		expect(readFileSync(after.path, "utf8")).toBe("after-1");

		// They go with the conversation.
		c.forget(ref.id);
		expect(existsSync(after.path)).toBe(false);
		expect(existsSync(listed.batches[0]!.picture!)).toBe(false);
	});

	test("an export ends with the comments, each with its state and its thread", () => {
		const c = new Comments(home());
		c.keep(ref, c.compose(ref, file, [{ text: "smaller", anchor: title }, { text: "too much", anchor: area }]));
		c.reply(ref, "c1", "done", "Down to 17 pt.");
		c.reply(ref, "c2", "question", "One row or two?");
		c.resolve(ref, ["c1"], true);
		const section = commentsSection(c.list(ref).comments).join("\n");
		expect(section).toBe(
			["## Comments", "", "**1** · Settings · B · resolved", "", "- You: smaller", "- Piopio (done): Down to 17 pt.", "", "**2** · Settings · B · a question for you", "", "- You: too much", "- Piopio (question): One row or two?", ""].join("\n"),
		);
		const md = exportTranscript("Settings", [], "markdown", { comments: c.list(ref).comments }).content;
		expect(md.trimEnd().endsWith("- Piopio (question): One row or two?")).toBe(true);
		expect(exportTranscript("Settings", [], "markdown").content).not.toContain("## Comments");
	});
});

describe("Piopio asks on a pin (C4)", () => {
	test("only on what you have open; its question waits for you; your answer goes with the next send", () => {
		const c = new Comments(home());
		expect(() => c.ask(ref, "footer > button.save", "Primary or secondary?")).toThrow("The user has nothing open to comment on in Piopio now");
		c.viewing(ref, file, true);
		expect(c.opened(ref)?.key).toBe(file.key);
		const asked = c.ask(ref, "  footer > button.save ", "Primary or secondary?");
		expect(asked).toMatchObject({ id: "c1", n: 1, status: "question", surface: { key: file.key }, anchor: { selector: "footer > button.save", x: 0.5, y: 0.5 } });
		expect(asked.thread).toEqual([expect.objectContaining({ by: "piopio", text: "Primary or secondary?", status: "question" })]);
		expect(() => c.ask(ref, " ", "x")).toThrow("Which element?");
		expect(() => c.ask(ref, "h1", " ")).toThrow("What's the question?");

		const answer = c.compose(ref, file, [{ id: "c1", text: "primary" }]);
		expect(answer.text).toContain("[c1] your reply, in the thread of c1 (footer > button.save; you asked «Primary or secondary?»): «primary»");
		c.keep(ref, answer);
		expect(c.list(ref).comments[0]!.status).toBe("sent");

		// Closing something else changes nothing; closing it does; the next comment's number follows.
		c.viewing(ref, visual, false);
		expect(c.opened(ref)).toBeDefined();
		c.viewing(ref, file, false);
		expect(c.opened(ref)).toBeUndefined();
		expect(c.compose(ref, file, [{ text: "x", anchor: title }]).batch.ids).toEqual(["c2"]);
	});

	test("comments_ask says where it asked, or why it couldn't", () => {
		const c = new Comments(home());
		const bridge = { reply: () => ({ n: 0 }), any: () => true, opened: () => c.opened(ref), ask: (s: string, q: string) => c.ask(ref, s, q) };
		expect(commentsAsk(bridge, { selector: "button.save", question: "Primary?" })).toMatchObject({ isError: true });
		c.viewing(ref, file, true);
		expect(commentsAsk(bridge, { selector: "button.save", question: "Primary?" }).text).toBe(
			"Asked on button.save in «Settings · B» as pin 1 (c1). Their answer comes with their next comments; if that element isn't on the page, the pin shows in their list as unplaced.",
		);
	});
});

describe("comments_reply", () => {
	test("answers by id, with the status the model gave", () => {
		const c = new Comments(home());
		c.keep(ref, c.compose(ref, file, [{ text: "smaller", anchor: title }]));
		const bridge = { reply: (id: string, status: "done" | "question" | "not_done", text: string) => c.reply(ref, id, status, text), any: () => c.has(ref), opened: () => undefined, ask: () => { throw new Error("no"); } };
		expect(commentsReply(bridge, { id: "[c1]", status: "not_done", text: "It's the system font's size." })).toEqual({ text: "Answered c1 (pin 1) as not done." });
		expect(commentsReply(bridge, { id: "c1", status: "maybe", text: "x" })).toEqual({ text: "status is done, question or not_done.", isError: true });
		expect(commentsReply(bridge, { status: "done", text: "x" }).isError).toBe(true);
		expect(c.list(ref).comments[0]!.thread.at(-1)).toMatchObject({ by: "piopio", status: "not_done", text: "It's the system font's size." });
	});

	test("coding agents get it with Piopio's tools", () => {
		const { tools } = collectTools([commentsExtension({ reply: () => ({ n: 1 }), any: () => true, opened: () => undefined, ask: () => { throw new Error("no"); } })]);
		expect(tools.map((t) => t.name).sort()).toEqual([COMMENTS_ASK, COMMENTS_REPLY]);
	});
});

describe("through the engine", () => {
	type Ctx = { engine: Engine; client: TestClient; tools: Set<string>[]; asked: string[] };
	const open: Ctx[] = [];
	afterEach(async () => {
		for (const c of open.splice(0)) {
			c.client.close();
			await c.engine.stop();
		}
	});
	const text = (c: unknown) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((x: { text?: string }) => x.text ?? "").join("") : "");

	/** The model answers every comment of the message it was sent: done for the first, a question for the rest. */
	const answer = (ctx: Pick<Ctx, "tools" | "asked">): FauxResponseStep => (context) => {
		const messages = resolveTranscript(context, false).messages as { role: string; content?: unknown; toolsAdded?: Tool[] }[];
		const tools = new Set<string>();
		for (const m of messages) for (const t of m.toolsAdded ?? []) tools.add(t.name);
		ctx.tools.push(tools);
		const last = messages.filter((m) => m.role !== "system").at(-1)!;
		if (last.role !== "user") return fauxAssistantMessage("Done.");
		const body = text(last.content);
		ctx.asked.push(body);
		const ids = [...body.matchAll(/^\[(c\d+)\]/gm)].map((m) => m[1]!);
		if (!ids.length) return fauxAssistantMessage("Done.");
		return fauxAssistantMessage(ids.map((id, i) => fauxToolCall(COMMENTS_REPLY, i === 0 ? { id, status: "done", text: `Did ${id}.` } : { id, status: "question", text: `Which way for ${id}?` })), { stopReason: "toolUse" });
	};

	async function start(): Promise<Ctx> {
		const dir = home();
		const paths = enginePaths(dir);
		const engine = new Engine({ paths, faux: true, piSessionDir: join(dir, "pi-sessions"), piAgentDir: join(dir, "pi-agent"), trashDir: join(dir, "trash"), agentsDir: join(dir, "Agents"), hooksPort: 0, log: () => {} });
		await engine.listen();
		const client = await TestClient.connect(paths.socket);
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
		const ctx: Ctx = { engine, client, tools: [], asked: [] };
		engine.hub.faux!.setResponses(Array.from({ length: 50 }, () => answer(ctx)));
		open.push(ctx);
		return ctx;
	}

	test("a send is your message, with its crops; each comment comes back answered on its pin", async () => {
		const c = await start();
		const thread = (await c.client.call("sessions.create", { kind: "thread" })).ref;
		const sent = await c.client.call("comments.send", { ref: thread, surface: file, comments: [{ text: "smaller", anchor: title, crop: Buffer.from("crop").toString("base64") }, { text: "too much", anchor: area }] });
		expect(sent).toEqual({ ids: ["c1", "c2"], disposition: "started" });
		await expect.poll(async () => (await c.client.call("comments.list", { ref: thread })).comments.map((x: { status: string }) => x.status), { timeout: 10_000 }).toEqual(["done", "question"]);

		const listed = await c.client.call("comments.list", { ref: thread });
		expect(listed.comments[1].thread.at(-1)).toMatchObject({ by: "piopio", status: "question", text: "Which way for c2?" });
		expect(listed.batches[0].ids).toEqual(["c1", "c2"]);
		// The message the transcript has starts with the batch's text, word for word, with the crop as its image.
		const snap = await c.client.call("sessions.open", { ref: thread });
		const user = snap.items.find((i: { kind: string }) => i.kind === "user");
		expect(user.text.startsWith(listed.batches[0].text)).toBe(true);
		expect(user.attachments.map((a: { name: string }) => a.name)).toEqual(["c1.jpg"]);
		expect(c.tools[0]!.has(COMMENTS_REPLY)).toBe(true);
		expect(c.client.notifications.filter((n) => n.method === "comments.changed").length).toBeGreaterThanOrEqual(3);

		// Resolving is yours; a send that refers to someone else's comment is refused and keeps nothing.
		await c.client.call("comments.resolve", { ref: thread, ids: ["c1"], resolved: true });
		await expect(c.client.call("comments.send", { ref: thread, surface: file, comments: [{ id: "c9", text: "hm" }] })).rejects.toThrow("There's no comment c9");
		expect((await c.client.call("comments.list", { ref: thread })).comments.map((x: { resolved: boolean }) => x.resolved)).toEqual([true, false]);
	});

	test("with something open, the model has comments_ask and its question lands as a pin", async () => {
		const c = await start();
		const thread = (await c.client.call("sessions.create", { kind: "thread" })).ref;
		await c.client.call("comments.viewing", { ref: thread, surface: file, open: true });
		const asks: Set<string>[] = [];
		c.engine.hub.faux!.setResponses([
			(context) => {
				const messages = resolveTranscript(context, false).messages as { role: string; toolsAdded?: Tool[] }[];
				asks.push(new Set(messages.flatMap((m) => (m.toolsAdded ?? []).map((t) => t.name))));
				return fauxAssistantMessage([fauxToolCall(COMMENTS_ASK, { selector: "footer > button.save", question: "Primary or secondary?" })], { stopReason: "toolUse" });
			},
			() => fauxAssistantMessage("I asked on the button."),
		]);
		await c.client.call("sessions.submit", { ref: thread, input: { text: "Which one should be primary?" } });
		await expect.poll(async () => (await c.client.call("comments.list", { ref: thread })).comments.length, { timeout: 10_000 }).toBe(1);
		expect(asks[0]!.has(COMMENTS_ASK)).toBe(true);
		const asked = (await c.client.call("comments.list", { ref: thread })).comments[0];
		expect(asked).toMatchObject({ id: "c1", status: "question", anchor: { selector: "footer > button.save" } });
	});

	test("deleting the conversation deletes its comments", async () => {
		const c = await start();
		const thread = (await c.client.call("sessions.create", { kind: "thread" })).ref;
		await c.client.call("comments.send", { ref: thread, surface: visual, comments: [{ text: "bars", anchor: title }] });
		await expect.poll(async () => (await c.client.call("comments.list", { ref: thread })).comments.length, { timeout: 10_000 }).toBe(1);
		await expect.poll(async () => (await c.client.call("sessions.open", { ref: thread })).state.status, { timeout: 10_000 }).toBe("idle");
		await c.client.call("sessions.delete", { ref: thread });
		expect(c.engine.sessions.comments.list(thread).comments).toEqual([]);
	});
});
