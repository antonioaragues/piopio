/**
 * A message with attachments, as an agent's pi-durable conversation takes it, for every host of an agent (the Mac's
 * engine, the cloud's object): the model gets one content array, each text attachment as a tagged block, each image
 * as an image block, and the words last. The transcript gets a display entry (`piopio.user`) with just the words and
 * the file names. A cloud agent's chat takes attachments since 2026-12-12 (30 §13's gap).
 */
import type { Attachment, AttachmentInfo } from "@piopio/protocol";

export const USER_ENTRY = "piopio.user";

/** Per message. `totalImageBase64Bytes` caps the images together: ten at the per-image limit were 80 MiB in one entry. */
export const LIMITS = { textChars: 200_000, totalTextChars: 400_000, images: 10, imageBase64Bytes: 8 * 1024 * 1024, totalImageBase64Bytes: 32 * 1024 * 1024 };

export type ContentBlock = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type UserEntryData = { text: string; attachments: AttachmentInfo[] };
export type BuiltInput = { content: string | ContentBlock[]; entry?: { kind: string; data: UserEntryData } };

/** What was attached can't go: too many, too large. Hosts answer it as an invalid request. */
export class InputError extends Error {
	override readonly name = "InputError";
}

export function buildInput(text: string, attachments: readonly (Attachment & { stored?: string })[] = []): BuiltInput {
	if (attachments.length === 0) return { content: text };
	const images = attachments.filter((a) => a.kind === "image");
	if (images.length > LIMITS.images) throw new InputError(`At most ${LIMITS.images} images per message.`);
	if (images.reduce((sum, a) => sum + a.data.length, 0) > LIMITS.totalImageBase64Bytes) throw new InputError("The images are too large together. Attach fewer or smaller images.");
	const blocks: ContentBlock[] = [];
	const infos: AttachmentInfo[] = [];
	let totalText = 0;
	for (const a of attachments) {
		if (a.kind === "image") {
			if (a.data.length > LIMITS.imageBase64Bytes) throw new InputError(`${a.name} is too large; images are limited to about 6 MB.`);
			blocks.push({ type: "image", data: a.data, mimeType: a.mimeType });
			infos.push({ name: a.name, kind: "image", mimeType: a.mimeType, size: Math.floor((a.data.length * 3) / 4), ...(a.stored ? { stored: a.stored } : {}) });
		} else {
			let body = a.text;
			if (body.length > LIMITS.textChars) body = `${body.slice(0, LIMITS.textChars)}\n[… truncated: the file has ${a.text.length} characters]`;
			totalText += body.length;
			if (totalText > LIMITS.totalTextChars) throw new InputError("The attached files are too long together. Attach fewer or shorter files.");
			blocks.push({ type: "text", text: `<attachment name="${a.name.replaceAll('"', "'")}">\n${body}\n</attachment>` });
			infos.push({ name: a.name, kind: "text", ...(a.mimeType ? { mimeType: a.mimeType } : {}), size: a.text.length, ...(a.stored ? { stored: a.stored } : {}) });
		}
	}
	blocks.push({ type: "text", text });
	return { content: blocks, entry: { kind: USER_ENTRY, data: { text, attachments: infos } } };
}
