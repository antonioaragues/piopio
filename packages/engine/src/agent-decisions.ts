/**
 * Your agents' approvals as decisions (docs/spec/57 PP6): a tool call an agent waits on you for (06 §9 AS1), from its
 * Inbox, an agent in your cloud included. Answering one is `agents.decide`'s code: Allow (as asked), Deny with a reason,
 * or Always allow that kind of call where the agent may. Editing the call's arguments before allowing it stays on the
 * agent's card (the Inbox), which still answers through `agents.decide`.
 */
import { createHash } from "node:crypto";
import type { ApprovalItem, ContainerRef, Decision, DecisionAnswer } from "@piopio/protocol";
import { approvalText } from "./conversation-decisions.js";
import type { DecisionSource } from "./decisions.js";
import { EngineError } from "./models.js";
import type { Engine } from "./server.js";

export type AgentApproval = { agent: ContainerRef; agentName: string; approval: ApprovalItem };

export type AgentHost = {
	/** Every agent's approvals still pending. */
	approvals(): Promise<AgentApproval[]>;
	decide(agent: ContainerRef, approvalId: string, decision: { approve: boolean; args?: unknown; always?: boolean; reason?: string }): Promise<unknown>;
};

export function agentDecision(a: AgentApproval): Decision {
	const t = approvalText(a.approval);
	const source: Decision["source"] = { kind: "agent", ref: a.agent.id, title: a.agentName, place: "mac" };
	const answers: DecisionAnswer[] = [
		{ id: "deny", label: "Deny", role: "deny", note: "optional", phone: true },
		{ id: "allow", label: t.verb, role: "allow", phone: true },
	];
	if (a.approval.always) answers.push({ id: "always", label: `Always: ${a.approval.always}`, role: "allow", phone: false });
	const content: Decision["content"] = { type: "text", body: t.body };
	const hash = createHash("sha256").update(JSON.stringify(["approval", source, content, answers.map((x) => x.id)])).digest("hex").slice(0, 24);
	return { id: `agent:${a.agent.id}:${a.approval.approvalId}`, source, kind: "approval", title: t.title, line: t.line, content, hash, answers, at: a.approval.at, expiresAt: a.approval.expiresAt };
}

export function agentDecisions(host: AgentHost): DecisionSource {
	return {
		kind: "agent",
		list: async () => (await host.approvals()).filter((a) => a.approval.status === "pending").map(agentDecision),
		answer: async (decision, answer, note, edits) => {
			const approvalId = decision.id.split(":").slice(2).join(":");
			// Allowed with the arguments you changed on the agent's card, when you did.
			await host.decide({ kind: "agent", id: decision.source.ref }, approvalId, { approve: answer !== "deny", ...(edits.args !== undefined ? { args: edits.args } : {}), ...(answer === "always" ? { always: true } : {}), ...(note ? { reason: note } : {}) });
		},
	};
}

/**
 * Answers an agent's approval: one in your cloud through its cloud, one here through its safety (06 §9 AS1).
 * `agents.decide` and the agents' decisions both answer through this.
 */
export async function decideAgentApproval(engine: Engine, ref: ContainerRef, approvalId: string, decision: { approve: boolean; args?: unknown; always?: boolean; reason?: string }): Promise<{ status: ApprovalItem["status"] }> {
	if (engine.sessions.agents.isCloud(ref.id)) return (await engine.sessions.agents.cloudAgentCall(ref.id, "agents.decide", { ref: { kind: "agent", id: ref.id }, approvalId, ...decision })) as { status: ApprovalItem["status"] };
	const runtime = await engine.sessions.agent(ref);
	try {
		const a = await runtime.core.safety.decide(approvalId, { approve: decision.approve, ...(decision.args && typeof decision.args === "object" ? { args: decision.args as never } : {}), ...(decision.always ? { always: true } : {}), ...(decision.reason ? { reason: decision.reason } : {}) });
		return { status: a.status };
	} catch (error) {
		throw new EngineError("CONFLICT", (error as Error).message);
	}
}
