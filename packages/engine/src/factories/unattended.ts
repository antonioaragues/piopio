/**
 * What a factory station's session is answered when it asks (docs/spec/56 SF3, SF15, SF30): nobody watches a job
 * between its gates, so every approval, question or confirm is answered here at once, and none waits for a person.
 *
 * - A plain shell command (no deny-list reason, not `outside_project`) runs when the station's kind allows `bash` and
 *   commands are confined (the sandbox on, never Full access). Everything else that asks is refused: a factory never
 *   runs a command outside the sandbox (SF30), never writes outside its worktree, and never hands work to another agent.
 * - A plan is accepted: Implement plans first, and its brief was already approved at the Specify gate.
 * - A question gets a note telling the model to decide within the brief and say so in its final answer.
 *
 * The session's approval mode does the rest: Read only for every station but Implement, Auto-edit for Implement
 * (edits in its worktree without asking).
 */
import type { PromptResponse } from "@piopio/protocol";
import type { PromptRequest } from "../runtimes/prompts.js";
import { KIND_ALLOWS, type StationKind } from "./model.js";

export const NOBODY = "Nobody is watching this factory job, so nothing can be asked now. Decide within the brief, and say in your final answer what you decided and anything you'd need from the person.";

export function unattendedAnswer(request: PromptRequest, o: { kind: StationKind; confined: boolean }): PromptResponse {
	switch (request.kind) {
		case "approval": {
			const plainCommand = request.tool === "bash" && !request.reason;
			if (plainCommand && KIND_ALLOWS[o.kind].includes("bash") && o.confined) return { decision: "allow" };
			const why = !plainCommand
				? `It would need a person's yes (${request.reason ?? request.title}), and a factory job can't ask.`
				: !KIND_ALLOWS[o.kind].includes("bash")
					? "This station only reads."
					: "A factory runs commands only in the sandbox, and it's off (Settings › Permissions).";
			return { decision: "deny", text: `${why} ${NOBODY}` };
		}
		case "plan":
			return { decision: "allow" };
		case "confirm":
			return { confirmed: false };
		default:
			return { text: NOBODY };
	}
}

/** The approval mode a station's session works in: only Implement changes files (SF3). */
export const stationMode = (kind: StationKind) => (KIND_ALLOWS[kind].includes("edit") ? ("auto_edit" as const) : ("read_only" as const));
