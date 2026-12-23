/**
 * What a tool call would send or write, whole, for whoever has to allow it (docs/spec/59 WC1, WC2, §4.1): its fields
 * (To, Subject, the text), and the sentence and verb its card uses. The Mac's connectors, the agents' approvals and the
 * cloud all read calls through this file, so they show the same thing.
 *
 * Nothing the call would do is left out: an argument this file doesn't know is shown as a line, and a call that only
 * names something (a Gmail draft, the message it answers) is read from the app first. When that can't be done it throws
 * `CannotShow`, and the call isn't offered for approval at all.
 */
import type { ApprovalAsk, DecisionField } from "@piopio/protocol";
import { HTMLElement, NodeType, parse, type Node } from "node-html-parser";
import { contactFor, type Contact } from "./definition.js";
import { editable } from "./revisions.js";

/** `title`: the whole action in one line, for Build's prompt and lists; without it the caller's own stands. */
/** `args`: the call with what the app would have filled in by itself written out (who a reply goes to), to run instead. */
export type CallWords = { title?: string; ask: ApprovalAsk; args?: Record<string, unknown> };

/** The call can't be shown whole, so it can't be allowed (59 WC1). Its message is for the model and the user. */
export class CannotShow extends Error {}

/** Calls one of the app's own reading tools, by the server's name. */
export type ReadApp = (tool: string, args: Record<string, unknown>) => Promise<{ text: string; isError?: boolean }>;

/** More than this isn't something a person reads before allowing it. */
export const MAX_SHOWN = 100_000;

export const lineField = (id: string, label: string, text: string): DecisionField => ({ id, label, kind: "line", value: { text } });
export const textField = (id: string, label: string, text: string): DecisionField => ({ id, label, kind: "text", value: { text } });
export const peopleField = (id: string, label: string, people: readonly string[]): DecisionField => ({ id, label, kind: "people", value: { people: [...people] } });

/** The start of a text on one line, for a card's quote. */
export function excerpt(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > 280 ? `${line.slice(0, 279)}…` : line;
}

export type Email = { to: readonly string[]; cc?: readonly string[]; bcc?: readonly string[]; subject?: string; body: string; attachments?: readonly string[] };

/** An email's fields; Cc, Bcc and attachments only when there are any. */
export function emailFields(m: Email): DecisionField[] {
	return [
		peopleField("to", "To", m.to),
		...(m.cc?.length ? [peopleField("cc", "Cc", m.cc)] : []),
		...(m.bcc?.length ? [peopleField("bcc", "Bcc", m.bcc)] : []),
		...(m.subject !== undefined ? [lineField("subject", "Subject", m.subject)] : []),
		...(m.attachments?.length ? [lineField("attachments", m.attachments.length === 1 ? "Attachment" : "Attachments", m.attachments.join(", "))] : []),
		textField("body", "Text", m.body),
	];
}

/** Everyone who gets it, for its sentence: "ana@example.com, luis@example.com". */
export const everyone = (m: Pick<Email, "to" | "cc" | "bcc">): string => [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])].join(", ") || "nobody";

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []);

/** An agent's message to one of its contacts. */
export function messageWords(args: Record<string, unknown>, contacts: readonly Contact[]): CallWords {
	const who = contactFor([...contacts], str(args.to))?.name ?? str(args.to);
	const text = str(args.text);
	const rest = Object.entries(args).filter(([k]) => k !== "to" && k !== "text");
	return {
		ask: {
			question: `Send this message to **${who}**?`,
			done: `Sent a message to **${who}**`,
			notDone: `Didn't send the message to **${who}**`,
			verb: "Send",
			text: excerpt(text),
			// To is one of the agent's contacts: only the text can change.
			fields: editable([peopleField("to", "To", [who]), ...rest.map(([k, v]) => lineField(k, k, str(v))), textField("text", "Text", text)], ["text"]),
		},
	};
}

const GMAIL_MAIL = new Set(["send_message", "create_draft", "update_draft", "reply", "forward"]);
const KNOWN = new Set(["to", "cc", "bcc", "subject", "body", "htmlBody", "forwardText", "attachments", "draftId", "messageId", "replyToMessageId", "replyThreadId", "replyAll", "includeSignature"]);

/** Whether this file writes this Gmail tool's words (`tool`: the server's own name). */
export const isGmailMail = (tool: string): boolean => GMAIL_MAIL.has(tool);

/** Whether what a Gmail call would send lives in Gmail and may change while it waits: a saved draft. */
export const gmailReadsDraft = (tool: string, args: Record<string, unknown>): boolean => tool === "send_message" && Boolean(str(args.draftId));

/**
 * What one of Gmail's own tools would write or send, by Google's schema (read from its server 2026-12-21). `account`:
 * whose mailbox. `read` reaches the same mailbox, for a draft it sends by id and a message it answers or forwards.
 */
export async function gmailWords(tool: string, args: Record<string, unknown>, account: string, read: ReadApp): Promise<CallWords> {
	const mail: Email = { to: list(args.to), cc: list(args.cc), bcc: list(args.bcc), body: "", attachments: attachmentsIn(args.attachments) };
	const extra: DecisionField[] = [];
	const plain = str(tool === "forward" ? args.forwardText : args.body);
	const html = str(args.htmlBody) ? wholeText(str(args.htmlBody)) : "";
	mail.body = html || plain;
	// Both are sent, and which one is read depends on the mail app: when they differ, both show.
	const same = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");
	if (html && plain && !same(html, plain)) extra.push(textField("plain", "Plain-text version", plain));
	if (args.includeSignature === true) extra.push(lineField("signature", "Signature", "Yours, added by Gmail"));
	for (const [k, v] of Object.entries(args)) if (!KNOWN.has(k) && v !== undefined && v !== null) extra.push(lineField(k, k, str(v)));

	// The text only when it's plain: written back as text, an HTML email would lose its look. A saved draft isn't in the
	// call's arguments, so nothing of it is; a reply's and a forward's subject is Gmail's.
	const saved = gmailReadsDraft(tool, args);
	const changeable = saved ? [] : ["to", "cc", "bcc", ...(tool === "reply" || tool === "forward" ? [] : ["subject"]), ...(html ? [] : ["body"])];
	const locked = saved ? "It's a draft saved in Gmail: change it there." : html ? "Its text has formatting, so it can't be changed here." : undefined;
	const words = (verb: string, what: { ask: string; done: string; not: string; title: string }, m: Email): CallWords => ({
		title: `${what.title}${m.subject ? `: “${m.subject}”` : ""} in Gmail (${account})`,
		ask: {
			question: `${what.ask}?`,
			done: what.done,
			notDone: what.not,
			verb,
			...(m.subject ? { heading: m.subject } : {}),
			text: excerpt(m.body),
			context: account,
			fields: whole(editable([...emailFields(m), ...extra], changeable)),
			...(locked ? { locked } : {}),
		},
	});
	const sending = (m: Email) => words("Send", { ask: `Send this email to **${everyone(m)}**`, done: `Sent an email to **${everyone(m)}**`, not: `Didn't send the email to **${everyone(m)}**`, title: `Send to ${everyone(m)}` }, m);

	if (gmailReadsDraft(tool, args)) {
		// With a draft's id Gmail ignores every other argument and sends that draft: only the draft is what goes out.
		extra.length = 0;
		const draft = await readMail(read, "get_draft", { draftId: str(args.draftId) }, "the draft");
		if (draft.filesUnknown) extra.push(lineField("attachments", "Attachments", "Gmail doesn't say whether this draft has any"));
		return sending(draft);
	}
	if (tool === "reply" || tool === "forward") {
		const original = await readMail(read, "get_message", { messageId: str(args.messageId) }, tool === "reply" ? "the message it answers" : "the message it forwards");
		const from = original.from || "someone";
		if (tool === "reply") {
			const all = args.replyAll === true;
			// Google's defaults, which `to` and `cc` replace: the sender, and with replyAll the others on the message.
			// They go written out in the call (`args`), so it's sent to who you were shown: the message's own Reply-To, which
			// Gmail doesn't tell us, could say someone else.
			const mine = (a: string) => a.toLowerCase() === account.toLowerCase();
			const answered = original.from && !mine(original.from) ? [original.from] : original.to;
			const to = mail.to.length ? mail.to : [...new Set([...answered, ...(all ? original.to : [])])].filter((a) => !mine(a));
			const cc = mail.cc?.length ? mail.cc : all ? (original.cc ?? []).filter((a) => !mine(a)) : [];
			if (!to.length) throw new CannotShow("Piopio couldn't tell who this reply would go to, so the user wasn't asked and nothing was sent. Say who with `to`.");
			const m: Email = { ...mail, to, cc, subject: /^re:/i.test(original.subject ?? "") ? original.subject! : `Re: ${original.subject ?? ""}`.trim() };
			extra.push(lineField("original", "Answers", `${from} · ${original.subject || "(no subject)"}`));
			const pinned = { ...args, to: [...to], ...(cc.length ? { cc: [...cc] } : {}), replyAll: false };
			return { args: pinned, ...words("Send reply", { ask: `Send this reply to **${everyone(m)}**`, done: `Replied to **${everyone(m)}**`, not: `Didn't reply to **${everyone(m)}**`, title: `Reply to ${everyone(m)}` }, m) };
		}
		const m: Email = { ...mail, subject: /^fwd?:/i.test(original.subject ?? "") ? original.subject! : `Fwd: ${original.subject ?? ""}`.trim(), attachments: [...(mail.attachments ?? []), ...(original.attachments ?? [])] };
		extra.push(textField("original", `Forwarded, from ${from}`, original.body));
		return words("Forward", { ask: `Forward this email to **${everyone(m)}**`, done: `Forwarded an email to **${everyone(m)}**`, not: `Didn't forward the email to **${everyone(m)}**`, title: `Forward to ${everyone(m)}` }, m);
	}
	const m: Email = { ...mail, subject: str(args.subject) };
	if (str(args.replyToMessageId) || str(args.replyThreadId)) extra.push(lineField("thread", "In the conversation", str(args.replyToMessageId) || str(args.replyThreadId)));
	if (tool === "send_message") return sending(m);
	const change = tool === "update_draft";
	if (change) extra.push(lineField("draft", "Replaces draft", str(args.draftId)));
	const who = everyone(m);
	return change
		? words("Change draft", { ask: `Change a draft to **${who}** in **Gmail**`, done: `Changed a draft to **${who}** in Gmail`, not: `Didn't change the draft to **${who}**`, title: `Change a draft to ${who}` }, m)
		: words("Save draft", { ask: `Save a draft to **${who}** in **Gmail**`, done: `Saved a draft to **${who}** in Gmail`, not: `Didn't save the draft to **${who}**`, title: `Save a draft to ${who}` }, m);
}

/** The fields, when a person can be shown them whole. */
export function whole(fields: DecisionField[]): DecisionField[] {
	const size = fields.reduce((n, f) => n + (f.value.text?.length ?? 0) + (f.value.people ?? []).join("").length, 0);
	if (size > MAX_SHOWN) throw new CannotShow("It's too long to show whole in Piopio, so it can't be approved here. The user can send it from their mail app.");
	return fields;
}

/** Without a file's name, that there is one still shows. */
function attachmentsIn(v: unknown): string[] {
	return Array.isArray(v) ? v.map((a) => str((a as { filename?: unknown } | null)?.filename) || "a file with no name") : [];
}

/** A message or draft as Gmail's server answers with it: JSON, with the addresses as text or as objects. */
async function readMail(read: ReadApp, tool: string, args: Record<string, unknown>, what: string): Promise<Email & { from?: string; filesUnknown?: boolean }> {
	const cannot = (why: string) => new CannotShow(`Piopio couldn't read ${what} in Gmail to show the user what would be sent (${why}), so it wasn't asked and nothing was sent.`);
	const answer = await read(tool, { ...args, messageFormat: "PLAIN_TEXT" }).catch((error: unknown) => {
		throw cannot((error as Error).message);
	});
	if (answer.isError) throw cannot(answer.text.slice(0, 200));
	let m: Record<string, unknown>;
	try {
		const parsed = JSON.parse(answer.text) as Record<string, unknown>;
		// A draft may hold its message inside.
		m = parsed.message && typeof parsed.message === "object" ? (parsed.message as Record<string, unknown>) : parsed;
	} catch {
		throw cannot("its answer wasn't readable");
	}
	const address = (p: unknown) => (p && typeof p === "object" ? str((p as { email?: unknown }).email ?? (p as { address?: unknown }).address) : str(p));
	// "Ana Ruiz <ana@example.com>" is ana@example.com: the name is the sender's to choose.
	const people = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).map((p) => address(p).replace(/^.*<([^<>]+)>\s*$/, "$1").trim()).filter(Boolean);
	const mail = { to: people(m.toRecipients), cc: people(m.ccRecipients), bcc: people(m.bccRecipients) };
	// No text at all isn't an empty email we know of: Gmail leaves an empty field out, but then there's a recipient or a subject.
	if (typeof m.plaintextBody !== "string" && typeof m.subject !== "string" && !everyoneIn(mail)) throw cannot("its answer had no email in it");
	const files = attachmentsIn(m.attachments);
	const ids = Array.isArray(m.attachmentIds) ? m.attachmentIds.length : 0;
	const filesUnknown = m.attachments === undefined && m.attachmentIds === undefined;
	return { ...mail, ...(filesUnknown ? { filesUnknown } : {}), from: people(m.sender)[0] ?? "", subject: str(m.subject), body: str(m.plaintextBody), attachments: files.length ? files : Array.from({ length: ids }, () => "a file with no name") };
}

const everyoneIn = (m: Pick<Email, "to" | "cc" | "bcc">) => m.to.length + (m.cc?.length ?? 0) + (m.bcc?.length ?? 0);

const BLOCKS = new Set(["p", "div", "section", "article", "main", "header", "footer", "table", "tr", "ul", "ol", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "pre"]);

/**
 * An HTML email's words, all of them, hidden ones included, with where each link goes. Unlike `htmlToMarkdown`, which
 * keeps a page's main content, this drops nothing a recipient could be sent.
 */
export function wholeText(html: string): string {
	const render = (node: Node): string => {
		if (node.nodeType === NodeType.TEXT_NODE) return node.text.replace(/\s+/g, " ");
		if (!(node instanceof HTMLElement)) return "";
		const tag = node.rawTagName?.toLowerCase() ?? "";
		if (tag === "style" || tag === "script" || tag === "title") return "";
		if (tag === "br") return "\n";
		if (tag === "img") return `[image${node.getAttribute("alt") ? `: ${node.getAttribute("alt")}` : ""}]`;
		const inner = node.childNodes.map(render).join("");
		if (tag === "li") return `\n- ${inner.trim()}`;
		if (tag === "td" || tag === "th") return `${inner.trim()} `;
		if (tag === "a") {
			const href = node.getAttribute("href") ?? "";
			return href && href.replace(/^mailto:/, "") !== inner.trim() ? `${inner} (${href})` : inner;
		}
		return BLOCKS.has(tag) ? `\n${inner}\n` : inner;
	};
	return render(parse(html, { comment: false })).split("\n").map((l) => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** "Fri, 9 Jan", and "Mon, 2 Aug 2027" when it isn't this year: without it, nobody can tell which year they approve. */
export function dayText(iso: string, timeZone = zone()): string {
	const at = new Date(iso);
	const year = (d: Date) => d.toLocaleDateString("en-GB", { year: "numeric", timeZone });
	return at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(year(at) === year(new Date()) ? {} : { year: "numeric" }), timeZone });
}

/** "Fri, 9 Jan 10:00–11:00", in this Mac's time zone. */
export function whenText(w: { start: string; end: string; allDay?: boolean }): string {
	const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone() });
	// Whole days are dates, with no time zone: read as UTC they'd move a day.
	if (w.allDay) {
		const date = (d: string) => dayText(`${d.slice(0, 10)}T12:00:00Z`, "UTC");
		const last = new Date(Date.parse(`${w.end.slice(0, 10)}T12:00:00Z`) - 86_400_000).toISOString();
		return last.slice(0, 10) > w.start.slice(0, 10) ? `${date(w.start)} – ${date(last)}, all day` : `${date(w.start)}, all day`;
	}
	const from = dayText(w.start), to = dayText(w.end);
	return from === to ? `${from} ${time(w.start)}–${time(w.end)}` : `${from} ${time(w.start)} – ${to} ${time(w.end)}`;
}

/** A field's value as text. */
export function valueText(v: DecisionField["value"]): string {
	return v.when ? whenText(v.when) : v.people ? v.people.join(", ") || "nobody" : (v.text ?? "");
}

/** The same content as plain text, complete, for a screen that doesn't draw fields (59 WC2). */
export function fieldsText(fields: readonly DecisionField[]): string {
	const lines = fields.filter((f) => f.kind !== "text").map((f) => `${f.label}: ${valueText(f.value)}${f.was ? ` (was ${valueText(f.was)})` : ""}`);
	const texts = fields.filter((f) => f.kind === "text").map((f) => {
		const body = f.value.text ?? "";
		return `${f.id === "body" || f.id === "text" ? "" : `${f.label}:\n`}${body || "(empty)"}${f.was ? `\n\nWas:\n${f.was.text ?? ""}` : ""}`;
	});
	return [lines.join("\n"), ...texts].filter(Boolean).join("\n\n");
}
