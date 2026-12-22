/** An approval's words as a decision shows them (docs/spec/57 PP6, 59 WC2). */
import type { ApprovalItem, Decision } from "@piopio/protocol";
import { fieldsText } from "@piopio/runtime";

/** A card's sentence without its bold marks. */
export const plain = (text: string): string => text.replaceAll("**", "");

export const firstLine = (text: string, n = 140) => {
	const line = text.split("\n").find((l) => l.trim())?.trim() ?? "";
	return line.length > n ? `${line.slice(0, n - 1)}…` : line;
};

/**
 * An approval card's words as plain text (57 §7: drawn as text): its question, the quote's heading and text, its rows,
 * and where it happens; or the call's title and arguments when it has no card of its own.
 */
/** `content`: all of it, never the card's quote, which is cut (docs/spec/59 WC1, WC2). */
export function approvalText(a: Pick<ApprovalItem, "title" | "args" | "editedArgs" | "ask">): { title: string; content: Decision["content"]; line: string; verb: string } {
	const ask = a.ask;
	if (!ask) {
		const args = a.editedArgs ?? a.args;
		const body = args && typeof args === "object" ? Object.entries(args as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n") : "";
		return { title: a.title, content: { type: "text", body }, line: firstLine(body || a.title), verb: "Allow" };
	}
	const body = [plain(ask.question), ask.heading, ask.text, ...(ask.rows ?? []).map((r) => `${r.label}: ${r.value}`), ask.context].filter(Boolean).join("\n");
	const content: Decision["content"] = ask.fields ? { type: "text", body: fieldsText(ask.fields), ...(ask.context ? { where: ask.context } : {}), fields: ask.fields, ...(ask.locked ? { locked: ask.locked } : {}) } : { type: "text", body };
	return { title: plain(ask.question), content, line: firstLine(ask.heading ?? ask.text ?? ask.context ?? ""), verb: ask.verb };
}
