/**
 * A conversation's prompts and a chat's connector approval cards as decisions (docs/spec/57 PP6): what a Build
 * session or a chat waits on you for, in the one shape Home, notifications and the phone read. Each answer becomes the
 * response the conversation's own card would send (`sessions.respond`, `sessions.decide`), through the same code.
 *
 * Answers a glance may give (`phone`): Allow and Deny, a question's options and a written answer, Confirm and Cancel.
 * Always allow is given on the Mac only (PP5), and so is approving a plan, whose steps you may want to edit first.
 */
import { createHash } from "node:crypto";
import type { ApprovalItem, ContainerRef, Decision, DecisionAnswer, PendingPrompt, PromptResponse } from "@piopio/protocol";
import { approvalText, firstLine } from "./approval-text.js";
import type { ApplyRevision, Revised } from "./connectors/revised.js";
import type { AnswerEdits, DecisionSource } from "./decisions.js";
import { EngineError } from "./models.js";
import type { Waiting } from "./sessions/waiting.js";

export type ConversationHost = {
	waiting(): Waiting[];
	respond(ref: ContainerRef, promptId: string, response: PromptResponse): Promise<void>;
	decide(ref: ContainerRef, approvalId: string, decision: { approve: boolean; revised?: Revised; always?: boolean; reason?: string }): Promise<unknown>;
	/** What the user changed, ready for the call: its new arguments, or the draft already changed (59 §4.2, §4.3). */
	apply?: ApplyRevision;
};

function hashOf(parts: unknown): string {
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
}

function make(w: Waiting, id: string, kind: Decision["kind"], title: string, line: string, content: Decision["content"], answers: DecisionAnswer[], at: string, expiresAt?: string): Decision {
	const source: Decision["source"] = { kind: "conversation", ref: w.ref.id, title: w.title, place: "mac" };
	return { id, source, kind, title, line, content, answers, hash: hashOf([kind, source, content, answers.map((a) => a.id)]), at, ...(expiresAt ? { expiresAt } : {}) };
}

/** A prompt the conversation's harness asked. */
export function promptDecision(w: Waiting, p: PendingPrompt): Decision {
	const id = `conversation:${w.ref.id}:p:${p.id}`;
	switch (p.kind) {
		case "approval": {
			const answers: DecisionAnswer[] = [
				{ id: "deny", label: "Deny", role: "deny", note: "optional", phone: true },
				{ id: "allow", label: "Allow", role: "allow", phone: true },
			];
			if (p.rule) answers.push({ id: "always", label: `Always allow ${p.rule.pattern}`, role: "allow", phone: false });
			const body = [p.detail ?? "", p.reason ? `Why it asks: ${p.reason}` : ""].filter(Boolean).join("\n\n");
			// Allowing it lets the command reach these too: in the title, and first in the line, since Home cuts both.
			const sites = p.sites?.join(", ");
			const line = firstLine(p.detail ?? p.title);
			return make(w, id, "approval", sites ? `${p.title} and connect to ${sites}` : p.title, sites ? `Connects to ${sites} · ${line}` : line, { type: p.tool === "bash" ? "command" : "text", body }, answers, p.at);
		}
		case "plan": {
			const steps = (p.steps ?? []).map((s, i) => `${i + 1}. ${s}`).join("\n");
			return make(w, id, "plan", p.title, `${p.steps?.length ?? 0} steps`, { type: "steps", body: steps }, [
				{ id: "deny", label: "Keep Planning", role: "deny", note: "optional", phone: true },
				{ id: "allow", label: "Approve and Build", role: "allow", phone: false },
			], p.at);
		}
		case "confirm":
			return make(w, id, "confirm", p.title, firstLine(p.message ?? p.title), { type: "text", body: p.message ?? "" }, [
				{ id: "cancel", label: "Cancel", role: "deny", phone: true },
				{ id: "confirm", label: "Confirm", role: "allow", phone: true },
			], p.at);
		case "question":
		case "select": {
			const options = p.options ?? [];
			const answers: DecisionAnswer[] = options.map((o, i) => ({ id: `option:${i}`, label: o, role: "other", phone: true }));
			if (p.kind === "question") answers.push({ id: "reply", label: options.length ? "Something Else" : "Answer", role: "other", note: "required", phone: true });
			const body = [p.message ?? "", ...options.map((o, i) => `${i + 1}. ${o}`)].filter(Boolean).join("\n");
			return make(w, id, p.kind, p.title, options.length ? options.slice(0, 3).join(" · ") : firstLine(p.message ?? ""), { type: options.length ? "choices" : "text", body }, answers, p.at);
		}
		default:
			return make(w, id, "input", p.title, firstLine(p.message ?? ""), { type: "text", body: p.message ?? "" }, [{ id: "reply", label: "Answer", role: "other", note: "required", phone: true }], p.at);
	}
}

/** The "always" answer's words: most say "Always allow …" themselves. */
export const alwaysAnswer = (what: string) => (/^always\b/i.test(what) ? what : `Always: ${what}`);

/** A chat's card asking before a connected app changes something (`sessions.decide`). */
export function connectorDecision(w: Waiting, a: ApprovalItem): Decision {
	const id = `conversation:${w.ref.id}:a:${a.approvalId}`;
	const t = approvalText(a);
	const answers: DecisionAnswer[] = [
		{ id: "deny", label: "Deny", role: "deny", note: "optional", phone: true },
		{ id: "allow", label: t.verb, role: "allow", phone: true },
	];
	if (a.always) answers.push({ id: "always", label: alwaysAnswer(a.always), role: "allow", phone: false });
	return make(w, id, "approval", t.title, t.line, t.content, answers, a.at, a.expiresAt);
}

/** The response a prompt's card would send for this answer; a plan approved with your edits carries them. */
export function responseFor(p: PendingPrompt, answer: string, note: string | undefined, edits: AnswerEdits = {}): PromptResponse {
	if (answer === "allow" && p.kind === "plan" && edits.plan) return { decision: "allow", summary: edits.plan.summary, steps: edits.plan.steps };
	if (answer.startsWith("option:")) return { choice: p.options?.[Number(answer.slice(7))] ?? "" };
	switch (answer) {
		case "allow":
			return { decision: "allow" };
		case "always":
			return { decision: "always" };
		case "deny":
			return { decision: "deny", ...(note ? { text: note } : {}) };
		case "confirm":
			return { confirmed: true };
		case "cancel":
			return { confirmed: false };
		default:
			return { text: note ?? "" };
	}
}

export function conversationDecisions(host: ConversationHost): DecisionSource {
	const find = (decision: Decision) => {
		const w = host.waiting().find((x) => x.ref.id === decision.source.ref);
		if (!w) throw new EngineError("NOT_FOUND", "That conversation isn't waiting any more.");
		return w;
	};
	const card = (id: string) => {
		const [, ref, type, approval] = id.split(":");
		return type === "a" ? host.waiting().find((w) => w.ref.id === ref)?.approvals.find((a) => a.approvalId === approval) : undefined;
	};
	return {
		kind: "conversation",
		ask: (id) => card(id)?.ask,
		reports: () => true,
		list: () => host.waiting().flatMap((w) => [...w.prompts.map((p) => promptDecision(w, p)), ...w.approvals.map((a) => connectorDecision(w, a))]),
		answer: async (decision, answer, note, edits) => {
			const w = find(decision);
			const [, , type, id] = decision.id.split(":");
			if (type === "a") {
				const asked = card(decision.id);
				const revised = edits.revised && asked ? await host.apply!(asked.tool, (asked.args ?? {}) as Record<string, unknown>, edits.revised) : undefined;
				await host.decide(w.ref, id!, { approve: answer !== "deny", ...(revised ? { revised } : {}), ...(answer === "always" ? { always: true } : {}), ...(note ? { reason: note } : {}) });
				return;
			}
			const prompt = w.prompts.find((p) => p.id === id);
			if (!prompt) throw new EngineError("NOT_FOUND", "That was already answered.");
			await host.respond(w.ref, prompt.id, responseFor(prompt, answer, note, edits));
		},
	};
}
