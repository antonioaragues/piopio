/**
 * How an outside client sees a conversation (docs/spec/41): its transcript, where it stands for an attempt, and its
 * progress line. Kept free of the engine's heavy modules: `piopio list/read/send/wait` (cli.ts) use it too, and the
 * transcript is the runtime's light `outside-agents` subpath.
 */
import type { Snapshot, TimelineItem } from "@piopio/protocol";
import { progressLine } from "../progress-line.js";

/** One copy for the engine and the Worker (cloud/src/outside/), in the runtime. */
export { conversationUrl, transcriptMarkdown } from "@piopio/runtime/outside-agents";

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

