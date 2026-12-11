import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { generateImages } from "@earendil-works/pi-ai/api/openrouter-chat-images";
import { DEFAULT_IMAGE_MODEL, imageModel, imageName, makeImages, readFrom, shortName } from "../src/images.js";
import { durableImagesExtension, imagesExtension } from "../src/tools/images-tool.js";
import { TelegramBot } from "@piopio/runtime";

// docs/spec/44 IG1: make_image on pi's generateImages. The runtime here hands the call to pi's own OpenRouter image
// API (the code the app runs), with OpenRouter itself stubbed at fetch.

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d5a6b70000000049454e44ae426082", "hex");
const OPENROUTER = { api: "openrouter-chat-images", baseUrl: "https://openrouter.ai/api/v1", output: ["image", "text"] };
const NANO = { ...OPENROUTER, provider: "openrouter", id: "google/gemini-3.1-flash-image", name: "Google: Nano Banana 2 (Gemini 3.1 Flash Image)", input: ["image", "text"], cost: { input: 0.5, output: 3, cacheRead: 0, cacheWrite: 0 } };
const FLUX = { ...OPENROUTER, provider: "openrouter", id: "black-forest-labs/flux.2-pro", name: "Black Forest Labs: FLUX.2 Pro", input: ["text"], output: ["image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };

afterEach(() => vi.unstubAllGlobals());

function setup(answer: (payload: Record<string, unknown>) => { body: unknown }) {
	const payloads: Record<string, unknown>[] = [];
	const costs: { kind: string; model: string; usd: number | undefined; scope: string }[] = [];
	vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: string }) => {
		const payload = JSON.parse(init?.body ?? "{}");
		payloads.push(payload);
		return new Response(JSON.stringify(answer(payload).body), { headers: { "content-type": "application/json" } });
	});
	const rt = {
		getAvailableOfType: async () => [NANO, FLUX],
		getModelOfType: (_t: string, p: string, id: string) => [NANO, FLUX].find((m) => m.provider === p && m.id === id),
		generateImages: (model: never, ctx: never, options: object) => generateImages(model, ctx, { ...options, apiKey: "test-key" }),
	};
	const hub = { buildRuntime: async () => rt, ensureCredential: async () => {}, ledger: { recordCost: (kind: string, model: string, usd: number | undefined, scope: string) => costs.push({ kind, model, usd, scope }) } } as never;
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-images-")));
	return { hub, payloads, costs, folder };
}

/** OpenRouter's answer: a picture, and what it billed (`cost`) when given. */
const image = (cost?: number, text?: string, usage: Record<string, unknown> = {}) => ({
	body: {
		id: "gen-1",
		choices: [{ finish_reason: "stop", message: { role: "assistant", ...(text ? { content: text } : {}), images: [{ type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } }] } }],
		usage: { prompt_tokens: 20, completion_tokens: 1290, ...(cost !== undefined ? { cost, is_byok: false } : {}), ...usage },
	},
});

test("a picture: the aspect reaches OpenRouter, it's saved named from the prompt, and its price is OpenRouter's", async () => {
	const { hub, payloads, costs, folder } = setup(() => image(0.039));
	const r = await makeImages(hub, DEFAULT_IMAGE_MODEL, { prompt: "A flat, warm illustration of a bakery counter, morning light, no text", aspect: "16:9" }, { cwd: folder, folder: join(folder, "images"), scope: "ses_1" });
	expect(payloads[0]).toMatchObject({ model: "google/gemini-3.1-flash-image", image_config: { aspect_ratio: "16:9" } });
	expect(r.images.map((i) => i.path)).toEqual([join(folder, "images", "flat-warm-illustration-bakery-counter.png")]);
	expect(readFileSync(r.images[0]!.path)).toEqual(PNG);
	expect(r).toMatchObject({ model: { name: "Nano Banana 2" }, costUsd: 0.039 });
	expect(costs).toEqual([{ kind: "image", model: "openrouter/google/gemini-3.1-flash-image", usd: 0.039, scope: "ses_1" }]);
	// The same prompt again doesn't overwrite it.
	const again = await makeImages(hub, DEFAULT_IMAGE_MODEL, { prompt: "A flat, warm illustration of a bakery counter, morning light, no text" }, { cwd: folder, folder: join(folder, "images"), scope: "ses_1" });
	expect(again.images[0]!.name).toBe("flat-warm-illustration-bakery-counter-2.png");
	expect(payloads[1]).not.toHaveProperty("image_config");
});

test("several versions in one call; a per-image model with no price from OpenRouter is unknown, never $0", async () => {
	const { hub, costs, folder } = setup(() => image());
	const r = await makeImages(hub, { provider: "openrouter", id: FLUX.id }, { prompt: "Three logo ideas for a shop", count: 3 }, { cwd: folder, folder, scope: "ses_2" });
	expect(r.images.map((i) => i.name)).toEqual(["three-logo-ideas-for-shop.png", "three-logo-ideas-for-shop-2.png", "three-logo-ideas-for-shop-3.png"]);
	expect(r.costUsd).toBeUndefined();
	expect(costs.map((c) => c.usd)).toEqual([undefined, undefined, undefined]);
	// Five is four: at most four a call.
	expect((await makeImages(hub, { provider: "openrouter", id: FLUX.id }, { prompt: "x", count: 5 }, { cwd: folder, folder, scope: "s" })).images).toHaveLength(4);
});

test("no billed amount: pi's estimate from tokens for a model with a token price; with the user's own key, OpenRouter's fee and the upstream cost", async () => {
	const estimated = setup(() => image());
	// 20 tokens in at $0.5/M, 1290 out at $3/M.
	expect((await makeImages(estimated.hub, DEFAULT_IMAGE_MODEL, { prompt: "x" }, { cwd: estimated.folder, folder: estimated.folder, scope: "s" })).costUsd).toBeCloseTo(0.00388, 6);
	const byok = setup(() => image(undefined, undefined, { cost: 0.002, is_byok: true, cost_details: { upstream_inference_cost: 0.039 } }));
	expect((await makeImages(byok.hub, DEFAULT_IMAGE_MODEL, { prompt: "x" }, { cwd: byok.folder, folder: byok.folder, scope: "s" })).costUsd).toBeCloseTo(0.041, 6);
});

test("changing an image: only real images in from go to the provider, read from the conversation's place", async () => {
	const { hub, payloads, folder } = setup(() => image(0.04));
	writeFileSync(join(folder, "photo.png"), PNG);
	writeFileSync(join(folder, "notes.png"), "not really a picture");
	await makeImages(hub, DEFAULT_IMAGE_MODEL, { prompt: "Make the background white", from: ["photo.png"] }, { cwd: folder, folder, scope: "s" });
	const content = (payloads[0]!.messages as { content: { type: string; image_url?: { url: string } }[] }[])[0]!.content;
	expect(content.map((c) => c.type)).toEqual(["text", "image_url"]);
	expect(content[1]!.image_url!.url).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
	// By its name alone: the conversation's folder, then its pictures' folder, then its attachments (a picture you attached).
	mkdirSync(join(folder, "images"));
	mkdirSync(join(folder, "attachments"));
	writeFileSync(join(folder, "images", "sea.png"), PNG);
	writeFileSync(join(folder, "attachments", "a1b2.png"), PNG);
	const changed = await makeImages(hub, DEFAULT_IMAGE_MODEL, { prompt: "Darker sky", from: ["sea.png", "a1b2.png"] }, { cwd: join(folder, "chat"), folder: join(folder, "images"), scope: "s", attachments: join(folder, "attachments") });
	expect(changed.from).toEqual([join(folder, "images", "sea.png"), join(folder, "attachments", "a1b2.png")]);
	await expect(makeImages(hub, DEFAULT_IMAGE_MODEL, { prompt: "x", from: ["nope.png"] }, { cwd: folder, folder: join(folder, "images"), scope: "s" })).rejects.toThrow(/There's no image at nope.png/);
	expect(() => readFrom(["notes.png"], folder)).toThrow(/isn't a PNG, JPEG, WebP or GIF/);
	expect(() => readFrom(["gone.png"], folder)).toThrow(/There's no image at gone.png/);
});

test("changing an image reads only from the conversation's folders, never a credential, whatever a path or a link says", () => {
	const { folder } = setup(() => image());
	const chat = join(folder, "chat");
	const outside = join(folder, "elsewhere");
	mkdirSync(chat);
	mkdirSync(outside);
	writeFileSync(join(outside, "secret.png"), PNG);
	writeFileSync(join(chat, "mine.png"), PNG);
	symlinkSync(join(outside, "secret.png"), join(chat, "link.png"));
	expect(readFrom([join(chat, "mine.png")], chat)[0]!.path).toBe(join(chat, "mine.png"));
	expect(() => readFrom([join(outside, "secret.png")], chat)).toThrow(/There's no image at/);
	expect(() => readFrom(["../elsewhere/secret.png"], chat)).toThrow(/There's no image at/);
	expect(() => readFrom(["link.png"], chat)).toThrow(/There's no image at/);
	// A folder of keys inside the conversation's folder (its home, say) stays out.
	const home = join(folder, "home");
	mkdirSync(join(home, ".aws"), { recursive: true });
	writeFileSync(join(home, ".aws", "key.png"), PNG);
	const prior = process.env.HOME;
	process.env.HOME = home;
	try {
		expect(() => readFrom([".aws/key.png"], home)).toThrow(/There's no image at/);
	} finally {
		process.env.HOME = prior;
	}
});

test("the provider's refusal comes back as it is; an answer with no picture says what the model said", async () => {
	const refuse = setup(() => ({ body: { id: "gen-2", choices: [], error: { code: 400, message: "This model refused the prompt: it looks like a real person." } } }));
	await expect(makeImages(refuse.hub, DEFAULT_IMAGE_MODEL, { prompt: "x" }, { cwd: refuse.folder, folder: refuse.folder, scope: "s" })).rejects.toThrow("This model refused the prompt: it looks like a real person.");
	const words = setup(() => ({ body: { id: "gen-3", choices: [{ finish_reason: "stop", message: { role: "assistant", content: "I can't draw that." } }] } }));
	await expect(makeImages(words.hub, DEFAULT_IMAGE_MODEL, { prompt: "x" }, { cwd: words.folder, folder: words.folder, scope: "s" })).rejects.toThrow("The model answered without an image: I can't draw that.");
	expect(existsSync(join(words.folder, "x.png"))).toBe(false);
});

test("which model: Nano Banana 2 by default, the one Settings names, or why there's none", async () => {
	const { hub } = setup(() => image());
	expect(await imageModel(hub, undefined)).toEqual({ ref: DEFAULT_IMAGE_MODEL, name: "Nano Banana 2" });
	expect(await imageModel(hub, { provider: "openrouter", id: FLUX.id })).toEqual({ ref: { provider: "openrouter", id: FLUX.id }, name: "FLUX.2 Pro" });
	expect(await imageModel(hub, "off")).toEqual({ off: expect.stringContaining("off in Settings › Models › Images") });
	expect(await imageModel(hub, { provider: "openai", id: "gpt-image-1" })).toEqual({ off: expect.stringContaining("isn't available now") });
	const none = { buildRuntime: async () => ({ getAvailableOfType: async () => [] }) } as never;
	expect(await imageModel(none, undefined)).toEqual({ off: expect.stringContaining("Piopio makes them with an OpenRouter key") });
	expect(shortName("OpenAI: GPT-5 Image")).toBe("GPT-5 Image");
	expect(imageName("Make me an image of the sea", "/nowhere", ".png")).toBe("sea.png");
});

test("the tool: the model sees the pictures and the price; at most eight a turn", async () => {
	let registered: { execute: (...a: unknown[]) => Promise<{ content: { type: string; text?: string }[]; details: { files?: { path: string }[]; image?: unknown }; isError?: boolean }> } | undefined;
	const handlers: Record<string, () => void> = {};
	imagesExtension({
		make: async (req) => ({ images: Array.from({ length: req.count ?? 1 }, (_, i) => ({ path: `/p/images/sea-${i}.png`, name: `sea-${i}.png`, mimeType: "image/png", data: PNG.toString("base64") })), model: { provider: "openrouter", id: "x", name: "Nano Banana 2" }, costUsd: 0.04 * (req.count ?? 1) }),
	})({ on: (name: string, h: () => void) => (handlers[name] = h), registerTool: (t: never) => (registered = t) } as never);
	handlers.agent_start!();
	const first = await registered!.execute("c1", { prompt: "The sea", count: 4 });
	expect(first.content[0]!.text).toBe("Made 4 images with Nano Banana 2: /p/images/sea-0.png, /p/images/sea-1.png, /p/images/sea-2.png, /p/images/sea-3.png (for from, to change them). It cost $0.16. The user already sees them, with the price and Show in Finder: don't repeat paths or file names in your answer.");
	expect(first.content.filter((c) => c.type === "image")).toHaveLength(4);
	expect(first.details).toMatchObject({ files: [{ path: "/p/images/sea-0.png" }, {}, {}, {}], image: { model: "Nano Banana 2", costUsd: 0.16 } });
	await registered!.execute("c2", { prompt: "The sea", count: 4 });
	expect(await registered!.execute("c3", { prompt: "More" })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("over 8 images in one turn") }] });
	handlers.agent_start!();
	expect((await registered!.execute("c4", { prompt: "More" })).isError).toBeUndefined();
});

test("an agent's make_image (IG2): the same result on pi-durable, capped per conversation over a few minutes", async () => {
	const made: { prompt: string; count?: number }[] = [];
	const ext = durableImagesExtension({
		make: async (req) => {
			made.push({ prompt: req.prompt, ...(req.count ? { count: req.count } : {}) });
			return { images: Array.from({ length: req.count ?? 1 }, (_, i) => ({ path: `/Agents/coach/birthday-${i}.png`, name: `birthday-${i}.png`, mimeType: "image/png", data: PNG.toString("base64") })), model: { provider: "openrouter", id: "x", name: "Nano Banana 2" }, costUsd: 0.04 };
		},
	}) as unknown as { tools: { name: string; execute: (args: unknown, api: unknown) => Promise<{ output: { type: string; text?: string }[]; details?: { files?: { path: string }[]; image?: unknown }; isError?: boolean }> }[] };
	const tool = ext.tools.find((t) => t.name === "make_image")!;
	const r = await tool.execute({ prompt: "A birthday card for Ana", count: 4 }, { conversationId: "person:ana", callId: "c1" });
	expect(r.output[0]!.text).toContain("Made 4 images with Nano Banana 2: /Agents/coach/birthday-0.png");
	expect(r.output.filter((o) => o.type === "image")).toHaveLength(4);
	expect(r.details).toMatchObject({ files: [{ path: "/Agents/coach/birthday-0.png" }, {}, {}, {}], image: { model: "Nano Banana 2", costUsd: 0.04 } });
	await tool.execute({ prompt: "Another", count: 4 }, { conversationId: "person:ana", callId: "c2" });
	expect(await tool.execute({ prompt: "More" }, { conversationId: "person:ana", callId: "c3" })).toMatchObject({ isError: true, output: [{ text: expect.stringContaining("over 8 images in a few minutes") }] });
	// Another conversation has its own count.
	expect((await tool.execute({ prompt: "For Rita" }, { conversationId: "person:rita", callId: "c4" })).isError).toBeUndefined();
	expect(made.map((m) => m.prompt)).toEqual(["A birthday card for Ana", "Another", "For Rita"]);
});

test("Telegram sends a made picture with its own type, not as a JPEG", async () => {
	const sent: { type: string; name: string; caption: string }[] = [];
	const bot = new TelegramBot("123:abc", (async (_url: string, init?: RequestInit) => {
		const photo = (init!.body as FormData).get("photo") as File;
		sent.push({ type: photo.type, name: photo.name, caption: String((init!.body as FormData).get("caption")) });
		return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
	}) as never);
	await bot.sendPhoto(42, PNG, "A birthday card for Ana", "image/png");
	await bot.sendPhoto(42, PNG, "A visual");
	expect(sent).toEqual([{ type: "image/png", name: "picture.png", caption: "A birthday card for Ana" }, { type: "image/jpeg", name: "picture.jpg", caption: "A visual" }]);
});

