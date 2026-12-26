/**
 * "Continue where it left off?" as a decision (docs/spec/58 §16, 57 PP6): your own conversations that a stop cut and
 * that didn't go on by themselves (the setting is Ask, or PU5 keeps them), and those waiting for the model (Offline).
 * Home, notifications and later the phone draw it with no code of their own; the conversation's notice answers the
 * same way.
 *
 * Answers: Continue (from a glance too), Always Continue (sets After a restart to Continue, then goes on; only where
 * the setting is what held it), and Not Now (Dismiss). Not Now gives the queued messages back to the composer, so it's
 * offered from a glance only when there are none.
 */
import { createHash } from "node:crypto";
import type { ContainerRef, Decision, DecisionAnswer, Interruption } from "@piopio/protocol";
import type { DecisionSource } from "./decisions.js";
import { staysAfterStop } from "./sessions/turn-marks.js";

export type InterruptedHost = {
	/** Conversations that wait for your answer now. */
	pending(): { ref: ContainerRef; title: string; cut: Interruption }[];
	continue(ref: ContainerRef): Promise<void>;
	always(ref: ContainerRef): Promise<void>;
	/** A plan ran out and credits are next (docs/spec/62 UO4): wait for the plan instead. */
	wait(ref: ContainerRef): void;
	notNow(ref: ContainerRef): void;
};

const hashOf = (parts: unknown) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

/** One line on what happened, for any screen: "It stopped while running “npm test”, when Piopio quit." */
export function interruptionLine(cut: Interruption): string {
	if (cut.reason === "limit") {
		const cutCall = cut.outside && cut.tool ? ` “${cut.tool.replaceAll("`", "")}” was running and may already have happened.` : "";
		return `${cut.out ?? "The model"} ran out.${cutCall}${cut.next ? ` ${cut.next} can go on.` : ""}`;
	}
	if (cut.reason === "offline") return "Piopio couldn't reach the model, and the retries ran out.";
	const when = cut.reason === "quit" ? "when Piopio quit" : "when Piopio stopped unexpectedly";
	const tool = cut.tool ? `“${cut.tool.replaceAll("`", "")}”` : undefined;
	const what = tool ? (cut.outside ? `while ${tool} ran (it may already have happened)` : `while running ${tool}`) : cut.running ? "in the middle of an answer" : "before sending your queued messages";
	const again = (cut.continued ?? 0) > 0 ? " It had already gone on by itself once." : "";
	const queued = cut.queued ? ` ${cut.queued === 1 ? "1 queued message waits" : `${cut.queued} queued messages wait`}.` : "";
	return `It stopped ${what}, ${when}.${again}${queued}`;
}

export function interruptedDecisions(host: InterruptedHost): DecisionSource {
	return {
		kind: "interrupted",
		list: () =>
			host.pending().map(({ ref, title, cut }): Decision => {
				const source: Decision["source"] = { kind: "conversation", ref: ref.id, title, place: "mac" };
				const offline = cut.reason === "offline";
				// Always only where the setting held it: PU5's reasons, and the network, aren't the setting's.
				const limit = cut.reason === "limit";
				const always = !offline && !limit && !staysAfterStop(cut);
				const answers: DecisionAnswer[] = [
					{ id: "not_now", label: "Not Now", role: "deny", phone: !cut.queued },
					...(always ? [{ id: "always", label: "Always Continue", role: "other" as const, phone: false }] : []),
					...(limit && cut.next && cut.until && !cut.outside ? [{ id: "wait", label: "Wait", role: "other" as const, phone: true }] : []),
					{ id: "continue", label: offline ? "Try Now" : limit ? "Go On" : "Continue", role: "allow", phone: true },
				];
				const content: Decision["content"] = { type: "text", body: interruptionLine(cut) };
				return {
					id: `interrupted:${ref.id}`,
					source,
					kind: "select",
					title: offline ? "Continue when the model answers?" : limit ? (cut.next ? `Go on with ${cut.next}?` : "Go on?") : "Continue where it left off?",
					line: content.body,
					content,
					answers,
					hash: hashOf(["interrupted", source, content, answers.map((a) => a.id)]),
					at: cut.at,
				};
			}),
		answer: async (decision, answer) => {
			const waiting = host.pending().find((p) => p.ref.id === decision.source.ref);
			if (!waiting) throw new Error("That was already answered.");
			if (answer === "continue") await host.continue(waiting.ref);
			else if (answer === "wait") host.wait(waiting.ref);
			else if (answer === "always") await host.always(waiting.ref);
			else host.notNow(waiting.ref);
		},
	};
}
