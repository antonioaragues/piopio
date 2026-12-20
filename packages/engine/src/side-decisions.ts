/**
 * A conversation's side offers and proposals as decisions (docs/spec/57 PP6, 24 §1): "this could be its own
 * conversation". An offer is answered New conversation or Do it here; a proposal, Start or Dismiss. They're about where
 * work runs, so none is answered from a glance (`phone` false): Home's card and the conversation's own card both
 * answer through `sessions.side.answer`'s code.
 */
import { createHash } from "node:crypto";
import type { ContainerRef, Decision, DecisionAnswer } from "@piopio/protocol";
import type { DecisionSource } from "./decisions.js";

export type SideHost = {
	/** Conversations with offers not answered yet, and proposals not expired. */
	pending(): { ref: ContainerRef; title: string; at: string; offers: { id: string; title: string; brief?: string }[]; proposals: { id: string; title: string; why: string; expiresAt: string }[] }[];
	answer(ref: ContainerRef, id: string, choice: "new" | "here" | "start" | "dismiss"): Promise<{ ref?: ContainerRef; askAlways?: boolean }>;
};

const hashOf = (parts: unknown) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

export function sideDecisions(host: SideHost): DecisionSource {
	return {
		kind: "side",
		list: () =>
			host.pending().flatMap((c) => {
				const source: Decision["source"] = { kind: "conversation", ref: c.ref.id, title: c.title, place: "mac" };
				const offers = c.offers.map((o): Decision => {
					const answers: DecisionAnswer[] = [
						{ id: "here", label: "Do It Here", role: "other", phone: false },
						{ id: "new", label: "New Conversation", role: "allow", phone: false },
					];
					const content: Decision["content"] = { type: "text", body: o.brief ?? o.title };
					return { id: `side:${c.ref.id}:${o.id}`, source, kind: "select", title: `Its own conversation? ${o.title}`, line: o.title, content, answers, hash: hashOf(["side", source, content, answers.map((a) => a.id)]), at: c.at };
				});
				const proposals = c.proposals.map((p): Decision => {
					const answers: DecisionAnswer[] = [
						{ id: "dismiss", label: "Dismiss", role: "deny", phone: false },
						{ id: "start", label: "Start", role: "allow", phone: false },
					];
					const content: Decision["content"] = { type: "text", body: p.why };
					return { id: `side:${c.ref.id}:${p.id}`, source, kind: "select", title: `A task of its own: ${p.title}`, line: p.why, content, answers, hash: hashOf(["side", source, content, answers.map((a) => a.id)]), at: c.at, expiresAt: p.expiresAt };
				});
				return [...offers, ...proposals];
			}),
		answer: async (decision, answer) => {
			const conversation = host.pending().find((c) => c.ref.id === decision.source.ref);
			if (!conversation) throw new Error("That was already answered.");
			const id = decision.id.split(":").slice(2).join(":");
			return host.answer(conversation.ref, id, answer as "new" | "here" | "start" | "dismiss");
		},
	};
}
