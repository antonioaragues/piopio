/**
 * How an outside client sees a conversation (docs/spec/41): its transcript, where it stands for an attempt, and its
 * progress line. Kept free of the engine's heavy modules: `piopio list/read/send/wait` (cli.ts) use it too.
 */
import type { Snapshot, TimelineItem } from "@piopio/protocol";
import { progressLine } from "../progress-line.js";

const MAX_TRANSCRIPT = 40_000;

export const conversationUrl = (id: string) => `piopio://conversation/${id}`;

/** A transcript for a client: who said what, each tool call in one line, the last answer in full. */
export function transcriptMarkdown(title: string, items: readonly TimelineItem[], options: { since?: string; lastAnswerOnly?: boolean } = {}): string {
	const answer = (i: TimelineItem) => (i.kind === "assistant" ? i.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim() : "");
	if (options.lastAnswerOnly) {
		const last = [...items].reverse().find((i) => i.kind === "assistant" && answer(i));
		return last ? answer(last) : "(no answer yet)";
	}
	const shown = options.since ? items.filter((i) => i.at > options.since!) : items;
	const lines: string[] = [];
	for (const i of shown) {
		if (i.kind === "user") lines.push(`**User:** ${i.text.trim()}`);
		else if (i.kind === "assistant" && answer(i)) lines.push(`**Piopio:** ${answer(i)}`);
		else if (i.kind === "tool") {
			const what = i.details && "path" in i.details && typeof i.details.path === "string" ? i.details.path : i.details && "command" in i.details && typeof i.details.command === "string" ? i.details.command : "";
			lines.push(`- \`${i.tool}\`${what ? ` ${what.split("\n")[0]!.slice(0, 160)}` : ""} (${i.status})`);
		}
	}
	let text = lines.join("\n\n");
	if (text.length > MAX_TRANSCRIPT) text = `${text.slice(0, (MAX_TRANSCRIPT * 2) / 3)}\n\n[… the middle is left out …]\n\n${text.slice(-MAX_TRANSCRIPT / 3)}`;
	return `# ${title}\n\n${text || "(nothing new)"}`;
}

const lastAnswer = (items: readonly TimelineItem[], since: string) => [...items].reverse().find((i): i is Extract<TimelineItem, { kind: "assistant" }> => i.kind === "assistant" && i.at >= since);
const answerText = (i: Extract<TimelineItem, { kind: "assistant" }>) => i.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim();

/** "Worked 40s · 6 steps · Running npm test": the attempt's progress, for wait's notifications. */
export function workedLine(snap: Snapshot, since: string, now: number): string {
	const tools = snap.items.filter((i): i is Extract<TimelineItem, { kind: "tool" }> => i.kind === "tool" && i.at >= since);
	const seconds = since ? Math.max(0, Math.round((now - Date.parse(since)) / 1000)) : 0;
	const last = tools.at(-1);
	return [`Worked ${seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`}`, `${tools.length} step${tools.length === 1 ? "" : "s"}`, ...(last ? [progressLine(last.tool, last.args)] : [])].join(" · ");
}

/** Where a conversation stands for the client's attempt. */
export function standing(snap: Snapshot, since: string): { status: "working" | "needs_you" | "done" | "failed" | "stopped"; answer?: string; waiting_on?: string } {
	const state = snap.state;
	if (state.status === "waiting_approval" || state.prompts?.length) {
		const p = state.prompts?.[0];
		return { status: "needs_you", waiting_on: p ? `${p.title}${p.detail ? `: ${p.detail.split("\n")[0]!.slice(0, 200)}` : ""}. The user answers in Piopio.` : "The user's answer in Piopio." };
	}
	if (state.status === "running" || state.queue.length) return { status: "working" };
	const last = lastAnswer(snap.items, since);
	if (!last) return { status: "working" };
	if (last.status === "error") return { status: "failed", answer: last.error ?? answerText(last) };
	if (last.status === "aborted") return { status: "stopped", answer: answerText(last) };
	return { status: "done", answer: answerText(last) };
}

