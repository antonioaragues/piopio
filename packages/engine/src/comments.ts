/**
 * Comments on what you see (docs/spec/71): pins you put on a visual or an HTML file, sent together as one message,
 * answered one by one by the model with `comments_reply`, resolved only by you. Drafts stay in the app; what's here was
 * sent. Each conversation keeps its own, in `<home>/comments/<container id>.json` (DV1, DV2).
 *
 * A send becomes an ordinary message (text and the crops as images) so every runtime takes it as it takes yours: pi,
 * Claude Code, Codex. The message's text is kept with the batch, word for word, so the app can draw that message as
 * comments instead of as text.
 *
 * Pictures stay on this Mac, in `<home>/comments/<container id>/`: each comment's crop as it was sent (before), how its
 * spot looked after Piopio's done answer (after, taken by the app), and the whole view of each send (Before shows it).
 */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Attachment, CommentAnchor, CommentBatch, CommentDraft, CommentInfo, CommentStatus, CommentSurface, ContainerRef } from "@piopio/protocol";
import { readJsonFile, writeFileAtomic } from "./atomic.js";

type Stored = { next: number; comments: CommentInfo[]; batches: CommentBatch[] };

/** What a send becomes before it goes: the message, its images, and what to keep once it's accepted. */
export type ComposedComments = { text: string; attachments: Attachment[]; comments: CommentInfo[]; replies: { id: string; text: string }[]; batch: CommentBatch; next: number };

/** The statuses the model may give (71 RS1). */
export const REPLY_STATUSES = ["done", "question", "not_done"] as const;
export type ReplyStatus = (typeof REPLY_STATUSES)[number];

const HTML_MAX = 2048;
const TEXT_MAX = 2000;

export class Comments {
	private readonly cache = new Map<string, Stored>();
	/** What each conversation has open to comment on now, as the app last said (71 RS4); not kept across a restart. */
	private readonly open = new Map<string, CommentSurface>();
	/** Set by the engine: tells the clients to list a conversation's comments again. */
	changed: (ref: ContainerRef) => void = () => {};

	constructor(private readonly home: string) {}

	list(ref: ContainerRef): { comments: CommentInfo[]; batches: CommentBatch[] } {
		const s = this.load(ref.id);
		return { comments: structuredClone(s.comments), batches: structuredClone(s.batches) };
	}

	/** Whether the conversation has any comment, or one with this id. */
	has(ref: ContainerRef, id?: string): boolean {
		const all = this.load(ref.id).comments;
		return id === undefined ? all.length > 0 : all.some((c) => c.id === id);
	}

	/**
	 * The message a send becomes. Nothing is kept until `keep`: a send the conversation refuses leaves no comment behind.
	 * A draft with `id` is your reply in that comment's thread; one without is new and needs an anchor.
	 */
	compose(ref: ContainerRef, surface: CommentSurface, drafts: CommentDraft[], note?: string, page?: string, at = new Date()): ComposedComments {
		const s = this.load(ref.id);
		const when = at.toISOString();
		let next = s.next;
		const comments: CommentInfo[] = [];
		const replies: { id: string; text: string }[] = [];
		const lines: string[] = [];
		const attachments: Attachment[] = [];
		const ids: string[] = [];
		for (const draft of drafts) {
			const text = clip(draft.text.trim(), TEXT_MAX);
			if (!text) continue;
			let line: string;
			if (draft.id) {
				const earlier = s.comments.find((c) => c.id === draft.id);
				if (!earlier) throw new Error(`There's no comment ${draft.id} in this conversation.`);
				replies.push({ id: earlier.id, text });
				ids.push(earlier.id);
				const last = [...earlier.thread].reverse().find((n) => n.by === "piopio");
				line = `[${earlier.id}] your reply, in the thread of ${earlier.id} (${where(earlier.anchor)}${last ? `; you ${last.status === "question" ? "asked" : "answered"} «${clip(last.text, 300)}»` : ""}): «${text}»`;
			} else {
				if (!draft.anchor) throw new Error("A new comment needs where it is (anchor).");
				const n = next++;
				const id = `c${n}`;
				const anchor = tidyAnchor(draft.anchor);
				comments.push({ id, n, surface: structuredClone(surface), anchor, thread: [{ by: "you", text, at: when }], status: "sent", resolved: false, at: when });
				ids.push(id);
				line = `[${id}] on ${where(anchor)}: «${text}»`;
				if (anchor.styles) line += `\n     ${anchor.styles}`;
				if (anchor.html) line += `\n     ${anchor.html.replace(/\s+/g, " ")}`;
			}
			if (draft.crop) {
				const name = `${ids[ids.length - 1]}.jpg`;
				attachments.push({ kind: "image", name, mimeType: "image/jpeg", data: draft.crop });
				line += `\n     crop: ${name}`;
			}
			lines.push(line);
		}
		if (!ids.length) throw new Error("Nothing to send: every comment is empty.");
		if (page) attachments.push({ kind: "image", name: "view.jpg", mimeType: "image/jpeg", data: page });
		const count = ids.length === 1 ? "1 comment" : `${ids.length} comments`;
		const head = `${count} on «${surface.title}» (${surfaceIs(surface)}):`;
		const how =
			surface.kind === "visual"
				? `To change it, call show_visual again with the title «${surface.title}».`
				: surface.kind === "page"
					? "To change it, change the app's code: the preview reloads with the dev server. Check the page with the browser if you need to."
					: surface.kind === "screen"
						? "To change it, change the app's code, then build and run it again on the device, and look at the screen."
						: `To change it, edit ${surface.path ?? surface.key}.`;
		const text = [
			head,
			"",
			...lines,
			...(note?.trim() ? ["", `Also: «${clip(note.trim(), TEXT_MAX)}»`] : []),
			...(page ? ["", "The whole view: view.jpg"] : []),
			"",
			`${how} Then answer each one with comments_reply (its id, done, question or not_done, and a sentence).`,
		].join("\n");
		return { text, attachments, comments, replies, batch: { text, surface: structuredClone(surface), ids, at: when }, next };
	}

	/**
	 * Keeps what `compose` made. It's kept before the message goes, so the turn it starts already has the comments
	 * (comments_reply switches on then); the function it returns puts things back if the message was refused.
	 */
	keep(ref: ContainerRef, composed: ComposedComments): () => void {
		const s = this.load(ref.id);
		const before = structuredClone(s);
		// The crops and the whole view, kept beside the conversation's comments (C3).
		const picture = (name: string) => composed.attachments.find((a) => a.name === name && a.kind === "image");
		for (const c of composed.comments) {
			const crop = picture(`${c.id}.jpg`);
			if (crop?.kind === "image") c.before = this.writePicture(ref, `${c.id}-before.jpg`, crop.data);
		}
		const view = picture("view.jpg");
		if (view?.kind === "image") composed.batch.picture = this.writePicture(ref, `send-${s.batches.length + 1}.jpg`, view.data);
		s.next = Math.max(s.next, composed.next);
		s.comments.push(...composed.comments);
		for (const r of composed.replies) {
			const c = s.comments.find((x) => x.id === r.id);
			if (!c) continue;
			c.thread.push({ by: "you", text: r.text, at: composed.batch.at });
			// Your reply opens it again, and it waits for Piopio's answer.
			c.status = "sent";
			c.resolved = false;
		}
		s.batches.push(composed.batch);
		this.save(ref);
		return () => {
			this.cache.set(ref.id, before);
			this.save(ref);
		};
	}

	/** Piopio's answer to one comment (71 RS1). Throws with a sentence the model can act on. */
	reply(ref: ContainerRef, id: string, status: ReplyStatus, text: string, at = new Date()): CommentInfo {
		const s = this.load(ref.id);
		const c = s.comments.find((x) => x.id === id.trim());
		if (!c) {
			const open = s.comments.filter((x) => !x.resolved && x.status === "sent").map((x) => x.id);
			throw new Error(`There's no comment ${id} in this conversation.${open.length ? ` Waiting for an answer: ${open.join(", ")}.` : ""}`);
		}
		const words = clip(text.trim(), TEXT_MAX);
		if (!words) throw new Error("Say in a sentence what you did, what you're asking, or why not.");
		c.thread.push({ by: "piopio", text: words, at: at.toISOString(), status });
		c.status = status;
		this.save(ref);
		return structuredClone(c);
	}

	/** How a comment's spot looks after Piopio's done answer at `answer` (71 RS5): the app took it. */
	after(ref: ContainerRef, id: string, answer: string, data: string): void {
		const s = this.load(ref.id);
		const c = s.comments.find((x) => x.id === id);
		if (!c) throw new Error(`There's no comment ${id} in this conversation.`);
		if (!c.thread.some((n) => n.by === "piopio" && n.at === answer)) throw new Error(`Piopio didn't answer ${id} at ${answer}.`);
		c.after = { path: this.writePicture(ref, `${id}-after.jpg`, data), answer };
		this.save(ref);
	}

	/** You opened a surface to comment on, or closed it (the app says so). Closing another one changes nothing. */
	viewing(ref: ContainerRef, surface: CommentSurface, open: boolean): void {
		if (open) this.open.set(ref.id, structuredClone(surface));
		else if (this.open.get(ref.id)?.key === surface.key) this.open.delete(ref.id);
	}

	/** What the conversation has open to comment on now, if anything. */
	opened(ref: ContainerRef): CommentSurface | undefined {
		const s = this.open.get(ref.id);
		return s ? structuredClone(s) : undefined;
	}

	/**
	 * Piopio asks on a pin (71 RS4): a comment whose thread starts with its question, on the element `selector` of what
	 * you have open. Only while you have something open; you answer in the pin, and it goes with your next send.
	 */
	ask(ref: ContainerRef, selector: string, question: string, at = new Date()): CommentInfo {
		const surface = this.opened(ref);
		if (!surface) throw new Error("The user has nothing open to comment on in Piopio now (a visual or page in the View tab, or the app in the Browser's preview). Ask in your answer instead.");
		if (surface.kind === "screen") throw new Error("The user has a device's screen open in the Simulator view, where there's no CSS selector to pin on: ask in your answer instead, naming what's on the screen.");
		const css = selector.trim();
		if (!css) throw new Error("Which element? Give a CSS selector of it in the page, like footer > button.save.");
		const text = clip(question.trim(), TEXT_MAX);
		if (!text) throw new Error("What's the question?");
		const s = this.load(ref.id);
		const n = s.next++;
		const when = at.toISOString();
		const c: CommentInfo = { id: `c${n}`, n, surface, anchor: { selector: clip(css, 300), x: 0.5, y: 0.5 }, thread: [{ by: "piopio", text, at: when, status: "question" }], status: "question", resolved: false, at: when };
		s.comments.push(c);
		this.save(ref);
		return structuredClone(c);
	}

	/** Only you resolve (71 RS3). */
	resolve(ref: ContainerRef, ids: string[], resolved: boolean): void {
		const s = this.load(ref.id);
		let touched = false;
		for (const c of s.comments) if (ids.includes(c.id) && c.resolved !== resolved) ((c.resolved = resolved), (touched = true));
		if (touched) this.save(ref);
	}

	delete(ref: ContainerRef, id: string): void {
		const s = this.load(ref.id);
		const before = s.comments.length;
		s.comments = s.comments.filter((c) => c.id !== id);
		if (s.comments.length !== before) this.save(ref);
	}

	/** The conversation was deleted. */
	forget(containerId: string): void {
		this.cache.delete(containerId);
		this.open.delete(containerId);
		rmSync(this.file(containerId), { force: true });
		rmSync(this.pictures(containerId), { recursive: true, force: true });
	}

	/** Comments the model was sent and hasn't answered since (71 RS2). */
	unanswered(ref: ContainerRef): string[] {
		return this.load(ref.id).comments.filter((c) => !c.resolved && c.status === "sent").map((c) => c.id);
	}

	private pictures(containerId: string): string {
		return join(this.home, "comments", containerId.replace(/[^\w.-]/g, "_"));
	}

	/** A JPEG (base64) in the conversation's pictures folder; its path. */
	private writePicture(ref: ContainerRef, name: string, base64: string): string {
		const dir = this.pictures(ref.id);
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
		const path = join(dir, name);
		writeFileAtomic(path, Buffer.from(base64, "base64"));
		return path;
	}

	private file(containerId: string): string {
		return join(this.home, "comments", `${containerId.replace(/[^\w.-]/g, "_")}.json`);
	}

	private load(containerId: string): Stored {
		let s = this.cache.get(containerId);
		if (!s) {
			const read = readJsonFile<Partial<Stored>>(this.file(containerId), () => ({}));
			s = { next: typeof read.next === "number" ? read.next : 1, comments: Array.isArray(read.comments) ? read.comments : [], batches: Array.isArray(read.batches) ? read.batches : [] };
			this.cache.set(containerId, s);
		}
		return s;
	}

	private save(ref: ContainerRef): void {
		const s = this.load(ref.id);
		const dir = join(this.home, "comments");
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
		writeFileAtomic(this.file(ref.id), JSON.stringify(s, null, "\t"));
		this.changed(ref);
	}
}

/** What the surface is, after its title in the message's first line. */
function surfaceIs(surface: CommentSurface): string {
	if (surface.kind === "file") return surface.path ?? surface.key;
	if (surface.kind === "page") return `${surface.key}, a page of the app in the preview`;
	if (surface.kind === "screen") return "the device's screen in the Simulator view, the app as it shows there now";
	return "a visual in this conversation";
}

/** Where a comment is, in words: "h1.title «Settings» (heading)", "an area 412×120 in section#accounts". */
export function where(a: CommentAnchor): string {
	// A device's screen (71 C5): the words under the pin and their box, in percent of the screen; on Android also the
	// element's kind and id, from its layout.
	if (a.tag === "screen") {
		const pct = (n: number) => `${Math.round(n * 100)}%`;
		const range = (from: number, size: number) => `${Math.round(from * 100)}–${pct(from + size)}`;
		const article = (w: string) => `${/^[aeiou]/i.test(w) ? "an" : "a"} ${w}`;
		const element = a.selector ? ` (${a.role && a.role !== "text" ? `${article(a.role)}, ` : ""}id ${a.selector})` : "";
		const box = a.frame ? `, its ${a.selector ? "" : "words' "}box ${range(a.frame.x, a.frame.width)} across, ${range(a.frame.y, a.frame.height)} down` : "";
		if (a.width && a.height) return `an area ${pct(a.width)} wide and ${pct(a.height)} high of the screen, from ${pct(a.x)} across and ${pct(a.y)} down${a.name ? `, starting at «${clip(a.name, 80)}»` : ""}`;
		if (a.name) return `«${clip(a.name, 80)}»${element} on the screen, ${pct(a.x)} across and ${pct(a.y)} down${box}`;
		if (a.selector) return `${a.role ? article(a.role) : "an element"} with no words (id ${a.selector}) on the screen, ${pct(a.x)} across and ${pct(a.y)} down${box}`;
		return `the screen, ${pct(a.x)} across and ${pct(a.y)} down (no words there)`;
	}
	const el = a.selector || a.tag || "the page";
	const label = a.name || a.text;
	const said = `${el}${label ? ` «${clip(label, 80)}»` : ""}${a.role ? ` (${a.role})` : ""}`;
	return a.width && a.height ? `an area ${Math.round(a.width)}×${Math.round(a.height)} px, starting in ${said}` : said;
}

function tidyAnchor(a: CommentAnchor): CommentAnchor {
	const out: CommentAnchor = { ...a, x: clamp01(a.x), y: clamp01(a.y) };
	if (out.frame) out.frame = { x: clamp01(out.frame.x), y: clamp01(out.frame.y), width: clamp01(out.frame.width), height: clamp01(out.frame.height) };
	if (out.html) out.html = clip(out.html, HTML_MAX);
	if (out.text) out.text = clip(out.text, 200);
	if (out.name) out.name = clip(out.name, 200);
	return out;
}

function clamp01(n: number): number {
	return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function clip(s: string, max: number): string {
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export type { CommentStatus };
