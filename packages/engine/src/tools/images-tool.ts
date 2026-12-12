/**
 * `make_image` (docs/spec/44 IG1): a picture from a prompt, or a change to one, in chats and Build. It doesn't ask
 * (IG8: a paid request inside the conversation, shown with its price, as a web search is); Read only asks, since it
 * writes a file. At most MAX_PER_CALL images a call and MAX_PER_TURN a turn. The engine saves them where the
 * conversation's place says (images.ts) and records their cost; the result gives the model the pictures to see.
 */
import { Type } from "typebox";
import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { defineExtension, defineTool as defineDurableTool } from "@earendil-works/pi-durable";
import { ASPECTS, MAX_PER_CALL, MAX_PER_TURN, type ImageRequest, type ImageResult } from "../images.js";

export const MAKE_IMAGE = "make_image";

export type ImagesBridge = { make(request: ImageRequest, signal?: AbortSignal): Promise<ImageResult> };

const DESCRIPTION = `Make a picture: an illustration, a photo-like image, a logo idea, an icon, a header, or a change to an existing image. It costs what the provider charges (shown to the user with the picture), so make what was asked, once.
- prompt: full sentences: the subject, the style, the light, what's in the frame. Say "no text" unless text is wanted, and give the exact words when it is.
- To change an image (one you made, one the user attached, or one in the folder), pass its path or its file name in from (an attached image: its stored name) and say only the change ("make the sky darker").
- Don't call it again because a picture looks wrong: say what's wrong and change it with from.
- Don't make pictures that pass for real photos of real people, or that copy a real brand's logo, unless the user says they're theirs.
- The user sees the pictures in the conversation, with their price and a Show in Finder button: don't write their paths or file names in your answer, and don't describe them at length. A line on what you made, or what you'd change, is enough.`;

const PARAMETERS = Type.Object({
	prompt: Type.String({ description: "What to draw, or the change to make, in full sentences." }),
	aspect: Type.Optional(Type.Union(ASPECTS.map((a) => Type.Literal(a)), { description: "The shape: 1:1 (default), 3:2, 2:3, 16:9, 9:16, 4:3 or 3:4." })),
	from: Type.Optional(Type.Array(Type.String(), { description: "Images to change or use as reference: paths in this folder, its pictures or attachments (relative, or absolute inside them)." })),
	count: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_PER_CALL, description: `How many versions, 1 to ${MAX_PER_CALL} (default 1). Each one costs.` })),
});

const money = (usd: number) => (usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`);

/** What the model reads, and what the card and the Library read, for the pictures one call made. */
function resultOf(r: ImageResult, prompt: string) {
	const price = r.costUsd === undefined ? "Its price wasn't reported" : `It cost ${money(r.costUsd)}`;
	const text = `Made ${r.images.length} image${r.images.length === 1 ? "" : "s"} with ${r.model.name}: ${r.images.map((i) => i.path).join(", ")} (for from, to change them). ${price}. The user already sees ${r.images.length === 1 ? "it" : "them"}, with the price and Show in Finder: don't repeat paths or file names in your answer.${r.text ? `\nThe model said: ${r.text}` : ""}`;
	return {
		content: [{ type: "text" as const, text }, ...r.images.map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mimeType }))],
		details: { files: r.images.map((i) => ({ path: i.path, name: i.name, description: prompt.slice(0, 200) })), image: { model: r.model.name, ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}), ...(r.from?.length ? { from: r.from } : {}) } },
	};
}

export function imagesExtension(bridge: ImagesBridge): ExtensionFactory {
	return (pi) => {
		let made = 0;
		pi.on("agent_start", () => {
			made = 0;
			return undefined;
		});
		pi.registerTool(
			defineTool({
				name: MAKE_IMAGE,
				label: "Make an image",
				description: DESCRIPTION,
				promptSnippet: `${MAKE_IMAGE}: make a picture, or change one`,
				parameters: PARAMETERS,
				// Few turns make a picture: it waits for tool_search (tools/deferred.ts).
				exposure: "deferred",
				async execute(_callId, params, signal) {
					const count = Math.min(params.count ?? 1, MAX_PER_CALL);
					if (made + count > MAX_PER_TURN) return { content: [{ type: "text", text: `That's over ${MAX_PER_TURN} images in one turn. Show the user what you made and ask before making more.` }], details: {}, isError: true } as never;
					try {
						const r = await bridge.make({ prompt: params.prompt, ...(params.aspect ? { aspect: params.aspect } : {}), ...(params.from?.length ? { from: params.from } : {}), count }, signal);
						made += r.images.length;
						return resultOf(r, params.prompt) as never;
					} catch (error) {
						return { content: [{ type: "text", text: (error as Error).message }], details: {}, isError: true } as never;
					}
				},
			}),
		);
	};
}

/**
 * An agent's make_image (docs/spec/44 IG2): the same tool on pi-durable, its pictures in the agent's folder and its cost
 * under the agent (its monthly budget, Overview). A turn isn't a thing pi-durable tells a tool, so the cap is per
 * conversation over ten minutes: MAX_PER_TURN pictures.
 */
export function durableImagesExtension(bridge: ImagesBridge) {
	const recent = new Map<string, number[]>();
	return defineExtension({
		name: "piopio-images",
		tools: [
			defineDurableTool({
				name: MAKE_IMAGE,
				description: DESCRIPTION,
				parameters: PARAMETERS,
				execute: async (params, api) => {
					const count = Math.min(params.count ?? 1, MAX_PER_CALL);
					const key = String(api.conversationId);
					const since = Date.now() - 10 * 60_000;
					const made = (recent.get(key) ?? []).filter((t) => t > since);
					if (made.length + count > MAX_PER_TURN) return { output: [{ type: "text" as const, text: `That's over ${MAX_PER_TURN} images in a few minutes. Show the person what you made and ask before making more.` }], isError: true };
					try {
						const r = await bridge.make({ prompt: params.prompt, ...(params.aspect ? { aspect: params.aspect } : {}), ...(params.from?.length ? { from: params.from } : {}), count });
						recent.set(key, [...made, ...r.images.map(() => Date.now())]);
						const { content, details } = resultOf(r, params.prompt);
						return { output: content, details: details as never };
					} catch (error) {
						return { output: [{ type: "text" as const, text: (error as Error).message }], isError: true };
					}
				},
			}),
		],
	});
}
