/**
 * Your agents' approvals as decisions (docs/spec/57 PP6): a tool call an agent waits on you for (06 §9 AS1), from its
 * Inbox, an agent in your cloud included. Answering one is `agents.decide`'s code: Allow (as asked), Deny with a reason,
 * or Always allow that kind of call where the agent may.
 */
import { createHash } from "node:crypto";
import type { ApprovalAsk, ApprovalItem, ContainerRef, Decision, DecisionAnswer } from "@piopio/protocol";
import { gmailReadsDraft } from "@piopio/runtime";
import { approvalText } from "./approval-text.js";
import type { ApplyRevision } from "./connectors/revised.js";
import { alwaysAnswer } from "./conversation-decisions.js";
import type { DecisionSource } from "./decisions.js";
import { EngineError } from "./models.js";
import type { Engine } from "./server.js";

export type AgentApproval = { agent: ContainerRef; agentName: string; approval: ApprovalItem };

export type AgentHost = {
	/** Every agent's approvals still pending. */
	approvals(): Promise<AgentApproval[]>;
	/**
	 * What the call would send as it is in the app now, when that can change while it waits (a saved draft); nothing for a
	 * call whose arguments say it all. Throws when it can't be read.
	 */
	reread?(agent: ContainerRef, approval: ApprovalItem): Promise<ApprovalAsk | undefined>;
	/** What the owner changed, ready for the call (59 §4.2, §4.3). */
	apply?: ApplyRevision;
	/** Whether how its calls end is known here: not for one in your cloud. */
	reports?(agent: ContainerRef): boolean;
	decide(agent: ContainerRef, approvalId: string, decision: { approve: boolean; args?: unknown; ask?: ApprovalAsk; always?: boolean; reason?: string }): Promise<unknown>;
};

/** `now`: its content read again: other words, or why it can't be read, and then only a no can be given (59 WC1). */
export function agentDecision(a: AgentApproval, now?: { ask: ApprovalAsk } | { unreadable: string }): Decision {
	// An agent in a cloud from before calls carried their words: a Gmail draft it would send is only an id here.
	const args = (a.approval.args ?? {}) as Record<string, unknown>;
	const idOnly = !a.approval.ask && a.approval.tool === "gmail_send_message" && gmailReadsDraft("send_message", args);
	const unreadable = now && "unreadable" in now ? now.unreadable : idOnly ? "it's a draft in Gmail, and your cloud needs an update to show it. Deny it, and update your cloud in Settings." : undefined;
	const t = approvalText(now && "ask" in now ? { ...a.approval, ask: now.ask } : a.approval);
	const source: Decision["source"] = { kind: "agent", ref: a.agent.id, title: a.agentName, place: "mac" };
	const answers: DecisionAnswer[] = [
		{ id: "deny", label: "Deny", role: "deny", note: "optional", phone: true },
		...(unreadable === undefined ? [{ id: "allow", label: t.verb, role: "allow" as const, phone: true }] : []),
	];
	if (a.approval.always && unreadable === undefined) answers.push({ id: "always", label: alwaysAnswer(a.approval.always), role: "allow", phone: false });
	const content: Decision["content"] = unreadable === undefined ? t.content : { type: "text", body: `Piopio can't read this now, so it can't be allowed: ${unreadable}` };
	const hash = createHash("sha256").update(JSON.stringify(["approval", source, content, answers.map((x) => x.id)])).digest("hex").slice(0, 24);
	return { id: `agent:${a.agent.id}:${a.approval.approvalId}`, source, kind: "approval", title: t.title, line: t.line, content, hash, answers, at: a.approval.at, expiresAt: a.approval.expiresAt };
}

export function agentDecisions(host: AgentHost): DecisionSource {
	/** What a second reading said, by decision: what's shown from then on, until it's answered. */
	const reread = new Map<string, { ask: ApprovalAsk } | { unreadable: string }>();
	const idOf = (a: AgentApproval) => `agent:${a.agent.id}:${a.approval.approvalId}`;
	const list = async () => {
		const pending = (await host.approvals()).filter((a) => a.approval.status === "pending");
		const ids = new Set(pending.map(idOf));
		for (const id of reread.keys()) if (!ids.has(id)) reread.delete(id);
		return pending;
	};
	return {
		kind: "agent",
		ask: async (id) => {
			const now = reread.get(id);
			return now ? ("ask" in now ? now.ask : undefined) : (await list()).find((a) => idOf(a) === id)?.approval.ask;
		},
		reports: (decision) => host.reports?.({ kind: "agent", id: decision.source.ref }) ?? false,
		list: async () => (await list()).map((a) => agentDecision(a, reread.get(idOf(a)))),
		read: async (id) => {
			const a = (await list()).find((x) => idOf(x) === id);
			if (!a) return undefined;
			try {
				const ask = await host.reread?.(a.agent, a.approval);
				if (ask) reread.set(id, { ask });
			} catch (error) {
				reread.set(id, { unreadable: (error as Error).message });
			}
			return agentDecision(a, reread.get(id));
		},
		answer: async (decision, answer, note, edits) => {
			const approvalId = decision.id.split(":").slice(2).join(":");
			const asked = edits.revised ? (await list()).find((a) => idOf(a) === decision.id)?.approval : undefined;
			const revised = edits.revised && asked ? await host.apply!(asked.tool, (asked.args ?? {}) as Record<string, unknown>, edits.revised) : undefined;
			// Allowed with what you changed, on Home (`revised`) or on the agent's card (`args`).
			if (revised) edits = { args: revised.args };
			await host.decide({ kind: "agent", id: decision.source.ref }, approvalId, { approve: answer !== "deny", ...(edits.args !== undefined ? { args: edits.args } : {}), ...(revised ? { ask: revised.ask } : {}), ...(answer === "always" ? { always: true } : {}), ...(note ? { reason: note } : {}) });
		},
	};
}

/**
 * Answers an agent's approval: one in your cloud through its cloud, one here through its safety (06 §9 AS1).
 * `agents.decide` and the agents' decisions both answer through this.
 */
export async function decideAgentApproval(engine: Engine, ref: ContainerRef, approvalId: string, decision: { approve: boolean; args?: unknown; ask?: ApprovalAsk; always?: boolean; reason?: string }): Promise<{ status: ApprovalItem["status"] }> {
	if (engine.sessions.agents.isCloud(ref.id)) return (await engine.sessions.agents.cloudAgentCall(ref.id, "agents.decide", { ref: { kind: "agent", id: ref.id }, approvalId, ...decision })) as { status: ApprovalItem["status"] };
	const runtime = await engine.sessions.agent(ref);
	try {
		const a = await runtime.core.safety.decide(approvalId, { approve: decision.approve, ...(decision.args && typeof decision.args === "object" ? { args: decision.args as never } : {}), ...(decision.ask ? { ask: decision.ask } : {}), ...(decision.always ? { always: true } : {}), ...(decision.reason ? { reason: decision.reason } : {}) });
		return { status: a.status };
	} catch (error) {
		throw new EngineError("CONFLICT", (error as Error).message);
	}
}
