/**
 * Making pictures (docs/spec/44): pi's own `generateImages` through the model runtime the engine already holds, so the
 * provider, its key or sign-in and its catalog are pi's (IG2). OpenRouter's image models at launch (IG3); Nano Banana
 * 2 unless Settings › Models › Images says another, or Off (IG4).
 *
 * - **Aspect** reaches OpenRouter as `image_config.aspect_ratio`, added through pi's request hook (`onPayload`).
 * - **Price:** pi prices image requests from tokens, which is $0 for models sold per image. OpenRouter's response says
 *   what it charged (`usage.cost`), so the request's `fetch` reads it; with no price from either, the cost is unknown,
 *   never $0 (IG9). Each call is a ledger row of kind `image`.
 * - **Saved** in the conversation's place (IG7: `<project>/images/`, `~/Piopio/Images/`, a temporary chat's own folder),
 *   named from the prompt.
 * - **From:** images to change or use as reference: a path, or a name found in the conversation's folder, its pictures'
 *   folder or its attachments (a picture you attached is its `stored` name). Only image files go.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, join, resolve } from "node:path";
import type { ModelRef } from "@piopio/protocol";
import type { ModelHub } from "./models.js";
import { EngineError } from "./models.js";

/** Nano Banana 2 (IG4, the user's choice 2026-11-30). */
export const DEFAULT_IMAGE_MODEL: ModelRef = { provider: "openrouter", id: "google/gemini-3.1-flash-image" };
export const ASPECTS = ["1:1", "3:2", "2:3", "16:9", "9:16", "4:3", "3:4"] as const;
export type Aspect = (typeof ASPECTS)[number];
/** At most this many per call, and per turn (IG8). */
export const MAX_PER_CALL = 4;
export const MAX_PER_TURN = 8;
/** An image to change, at most this big. */
const MAX_FROM_BYTES = 10 * 1024 * 1024;

export type ImageRequest = { prompt: string; aspect?: Aspect; from?: string[]; count?: number };
export type MadeImage = { path: string; name: string; mimeType: string; data: string };
export type ImageResult = { images: MadeImage[]; model: { provider: string; id: string; name: string }; costUsd?: number; text?: string; from?: string[] };

/** The image model to use now: the setting's, else Nano Banana 2; why not, when none is there. */
export async function imageModel(hub: ModelHub, setting: ModelRef | "off" | undefined): Promise<{ ref: ModelRef; name: string } | { off: string }> {
	if (setting === "off") return { off: "Making images is off in Settings › Models › Images. Tell the user; they can turn it on there." };
	const rt = await hub.buildRuntime();
	const available = await rt.getAvailableOfType("image").catch(() => []);
	const wanted = setting ?? DEFAULT_IMAGE_MODEL;
	const found = available.find((m) => m.provider === wanted.provider && m.id === wanted.id);
	if (found) return { ref: { provider: found.provider, id: found.id }, name: shortName(found.name) };
	if (setting) return { off: `The image model ${setting.provider}/${setting.id} isn't available now (its provider isn't connected). The user picks another in Settings › Models › Images.` };
	return { off: "No connected provider makes images. Piopio makes them with an OpenRouter key: the user adds one in Settings › Models." };
}

/** "Google: Nano Banana 2 (Gemini 3.1 Flash Image)" → "Nano Banana 2". */
export function shortName(name: string): string {
	return name.replace(/^[^:]+:\s*/, "").replace(/\s*\(.*\)\s*$/, "").trim() || name;
}

const MIME_EXT: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };

/** An image file by its first bytes, or undefined: only pictures go to the provider, whatever their name. */
function sniff(bytes: Buffer): string | undefined {
	if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
	if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
	if (bytes.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
	return undefined;
}

/** Where a `from` path is: absolute, or the first of `dirs` that has it. */
export function findFrom(p: string, dirs: readonly string[]): string | undefined {
	if (isAbsolute(p)) return existsSync(p) ? p : undefined;
	return dirs.map((d) => resolve(d, p)).find((full) => existsSync(full) && statSync(full).isFile());
}

/** The images in `from`, found in `dirs` (or absolute); throws with what's wrong. */
export function readFrom(paths: readonly string[], dirs: string | readonly string[]): { path: string; mimeType: string; data: string }[] {
	const where = typeof dirs === "string" ? [dirs] : dirs;
	return paths.map((p) => {
		const full = findFrom(p, where);
		if (!full || !statSync(full).isFile()) throw new EngineError("INVALID", `There's no image at ${p}.`);
		if (statSync(full).size > MAX_FROM_BYTES) throw new EngineError("INVALID", `${p} is over 10 MB.`);
		const bytes = readFileSync(full);
		const mimeType = sniff(bytes);
		if (!mimeType) throw new EngineError("INVALID", `${p} isn't a PNG, JPEG, WebP or GIF image.`);
		return { path: full, mimeType, data: bytes.toString("base64") };
	});
}

/** A file name from the prompt's first words, not taken in `folder`. */
export function imageName(prompt: string, folder: string, ext: string, taken: Set<string> = new Set()): string {
	const stem =
		prompt
			.normalize("NFKD")
			.replace(/[̀-ͯ]/g, "")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, " ")
			.trim()
			.split(" ")
			.filter((w) => w && !["a", "an", "the", "of", "with", "and", "make", "me", "image", "picture"].includes(w))
			.slice(0, 5)
			.join("-") || "image";
	for (let n = 1; ; n++) {
		const name = `${stem}${n > 1 ? `-${n}` : ""}${ext}`;
		if (!taken.has(name) && !existsSync(join(folder, name))) return name;
	}
}

/**
 * Makes `count` images (one request each) and saves them in `folder`. Records each request in the ledger under
 * `scope`. Throws with the provider's words when nothing came back.
 */
export async function makeImages(hub: ModelHub, model: ModelRef, request: ImageRequest, place: { cwd: string; folder: string; scope: string; attachments?: string }, signal?: AbortSignal): Promise<ImageResult> {
	const rt = await hub.buildRuntime();
	await hub.ensureCredential(model.provider);
	const found = rt.getModelOfType("image", model.provider, model.id);
	if (!found) throw new EngineError("INVALID", `Unknown image model ${model.provider}/${model.id}.`);
	const count = Math.min(Math.max(1, Math.floor(request.count ?? 1)), MAX_PER_CALL);
	const from = request.from?.length ? readFrom(request.from, [place.cwd, place.folder, ...(place.attachments ? [place.attachments] : [])]) : [];
	const input = [{ type: "text" as const, text: request.prompt }, ...from.map((i) => ({ type: "image" as const, mimeType: i.mimeType, data: i.data }))];
	const hasPricing = Object.values(found.cost ?? {}).some((v) => typeof v === "number" && v > 0);
	const one = async () => {
		let charged: number | undefined;
		const reply = await rt.generateImages(found, { input }, {
			...(signal ? { signal } : {}),
			// The aspect, and OpenRouter's own cost in its answer (pi prices from tokens only).
			onPayload: (payload: unknown) => ({ ...(payload as object), ...(request.aspect ? { image_config: { aspect_ratio: request.aspect } } : {}), usage: { include: true } }),
			fetch: async (url: string | URL | Request, init?: RequestInit) => {
				const response = await fetch(url, init);
				try {
					const cost = ((await response.clone().json()) as { usage?: { cost?: unknown } }).usage?.cost;
					if (typeof cost === "number" && Number.isFinite(cost)) charged = cost;
				} catch {
					// Not JSON: pi says why.
				}
				return response;
			},
		});
		const estimated = reply.usage?.cost?.total;
		const usd = charged ?? (hasPricing && typeof estimated === "number" && estimated > 0 ? estimated : undefined);
		hub.ledger.recordCost("image", `${model.provider}/${model.id}`, usd, place.scope);
		return { reply, usd };
	};
	const replies = await Promise.all(Array.from({ length: count }, one));
	const images: MadeImage[] = [];
	const failed: string[] = [];
	const texts: string[] = [];
	mkdirSync(place.folder, { recursive: true });
	const taken = new Set<string>();
	for (const { reply } of replies) {
		if (reply.stopReason === "error" || reply.stopReason === "aborted") {
			failed.push(reply.errorMessage ?? "The image model failed.");
			continue;
		}
		for (const part of reply.output) {
			if (part.type === "text" && part.text.trim()) texts.push(part.text.trim());
			if (part.type !== "image") continue;
			const ext = MIME_EXT[part.mimeType] ?? (extname(part.mimeType) || ".png");
			const name = imageName(request.prompt, place.folder, ext, taken);
			taken.add(name);
			const path = join(place.folder, name);
			writeFileSync(path, Buffer.from(part.data, "base64"));
			images.push({ path, name, mimeType: part.mimeType, data: part.data });
		}
	}
	if (!images.length) throw new EngineError("MODEL_ERROR", failed[0] ?? (texts[0] ? `The model answered without an image: ${texts[0].slice(0, 300)}` : "The model made no image."));
	const costs = replies.map((r) => r.usd);
	return {
		images,
		model: { provider: model.provider, id: model.id, name: shortName(found.name) },
		...(costs.every((c) => typeof c === "number") ? { costUsd: costs.reduce<number>((s, c) => s + (c ?? 0), 0) } : {}),
		...(texts.length ? { text: texts.join("\n").slice(0, 2000) } : {}),
		...(from.length ? { from: from.map((f) => f.path) } : {}),
	};
}
