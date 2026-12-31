/**
 * piopio-approvals: asks before tool calls the session's approval mode doesn't allow (docs/spec/05-build §6).
 * In Piopio the engine passes a bridge (prompt cards, per-project rules). In the pi CLI it falls back to
 * pi's own select dialog, with rules kept for the session.
 */
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { decide, type ApprovalMode, type Rule } from "./policy.js";

export type ApprovalRequest = {
	callId: string;
	tool: string;
	input: Record<string, unknown>;
	title: string;
	detail: string;
	reason?: string;
	rule?: Rule;
};
export type ApprovalAnswer = { decision: "allow" | "always" | "deny"; note?: string };

export interface ApprovalBridge {
	mode(): ApprovalMode;
	rules(): readonly Rule[];
	/** Waits for the user. Resolves "deny" when the run is stopped. */
	ask(request: ApprovalRequest, signal: AbortSignal | undefined): Promise<ApprovalAnswer>;
	addRule(rule: Rule): void;
	/** Tools known to only read (Read only lets them run): connectors' read capabilities. */
	readOnlyTool?(tool: string): boolean;
	/**
	 * Nothing here waits for a person (a factory's station, a change for someone else): what it asks is answered at
	 * once, so an edit by command is asked like any other command, not sent back to the model.
	 */
	nobodyAsked?: boolean;
}

/** Blocked calls carry this, so the transcript can tell "denied" from "failed" (also after a reload). */
export const DENIED_PREFIX = "The user denied this tool call";

export function approvalsExtension(bridge?: ApprovalBridge): ExtensionFactory {
	const sessionRules: Rule[] = [];
	return (pi) => {
		pi.on("tool_call", async (event, ctx) => {
			const input = event.input as Record<string, unknown>;
			const mode = bridge?.mode() ?? cliMode();
			const decided = decide(mode, event.toolName, input, ctx.cwd, bridge?.rules() ?? sessionRules, undefined, (tool) => bridge?.readOnlyTool?.(tool) ?? false);
			if (decided.action === "allow") return undefined;
			// An edit by command in Auto-edit: the model makes it with edit or write instead of waiting for the user.
			if (decided.action === "refuse" && !bridge?.nobodyAsked) return { block: true, reason: decided.reason };
			const decision = decided.action === "refuse" ? { action: "ask" as const } : decided;
			const request: ApprovalRequest = {
				callId: event.toolCallId,
				tool: event.toolName,
				input,
				...describe(event.toolName, input),
				...(decision.reason ? { reason: decision.reason } : {}),
				...(decision.rule ? { rule: decision.rule } : {}),
			};
			let answer: ApprovalAnswer;
			if (bridge) {
				answer = await bridge.ask(request, ctx.signal);
			} else if (ctx.hasUI) {
				const options = ["Allow once", ...(request.rule ? [`Always allow ${request.rule.pattern}`] : []), "Deny"];
				const choice = await ctx.ui.select(`${request.title}${request.reason ? ` (${request.reason})` : ""}: ${request.detail}`, options);
				answer = { decision: choice === "Allow once" ? "allow" : choice?.startsWith("Always") ? "always" : "deny" };
			} else {
				answer = { decision: "deny", note: "nobody is there to approve it" };
			}
			if (answer.decision === "always" && request.rule) {
				if (bridge) bridge.addRule(request.rule);
				else sessionRules.push(request.rule);
			}
			if (answer.decision === "deny") {
				return { block: true, reason: `${DENIED_PREFIX}${answer.note ? `: ${answer.note}` : "."}` };
			}
			return undefined;
		});
	};
}

/** Card title and monospace detail for a call. */
export function describe(tool: string, input: Record<string, unknown>): { title: string; detail: string } {
	const path = typeof input.path === "string" ? input.path : "";
	switch (tool) {
		case "bash":
			return { title: input.outside_project === true ? "Run a command outside the sandbox" : input.background === true ? "Start a command in the background" : "Run a command", detail: String(input.command ?? "") };
		case "edit":
			return { title: "Edit a file", detail: path };
		case "write":
			return { title: "Write a file", detail: path };
		case "read":
		case "grep":
		case "find":
		case "ls":
			return { title: "Read", detail: path || String(input.pattern ?? "") };
		case "web_fetch":
			return { title: "Open a web page", detail: String(input.url ?? "") };
		case "browser_eval":
			return { title: "Run a script in the preview", detail: String(input.script ?? "").slice(0, 400) };
		case "web_search":
			return { title: "Search the web", detail: String(input.query ?? "") };
		case "simulator_build":
			return { title: "Build the app for the simulator", detail: [input.scheme, input.configuration].filter((v) => typeof v === "string" && v).join(" · ") || "xcodebuild" };
		case "simulator_boot":
			return { title: "Start a simulator", detail: String(input.device ?? "the newest iPhone") };
		case "simulator_run":
			return { title: "Run the app in the simulator", detail: String(input.app ?? input.bundle_id ?? "") };
		case "simulator_open_url":
			return { title: "Open a link in the simulator", detail: String(input.url ?? "") };
		case "simulator_tap":
			return { title: "Tap in the simulator", detail: `${Math.round(Number(input.x))}, ${Math.round(Number(input.y))}` };
		case "simulator_swipe":
			return { title: "Swipe in the simulator", detail: `${Math.round(Number(input.from_x))}, ${Math.round(Number(input.from_y))} → ${Math.round(Number(input.to_x))}, ${Math.round(Number(input.to_y))}` };
		case "simulator_type":
			return { title: "Type in the simulator", detail: String(input.text ?? "").slice(0, 400) };
		case "simulator_press":
			return { title: "Press a key in the simulator", detail: String(input.key ?? "") };
		case "simulator_rotate":
			return { title: "Turn the simulator", detail: String(input.orientation ?? "") };
		case "task": {
			const agent = input.agent === "claude" ? "Claude Code" : input.agent === "codex" ? "Codex" : input.agent === "antigravity" ? "Antigravity" : undefined;
			return { title: agent ? `Hand a task to ${agent}` : "Start a subagent", detail: String(input.description ?? input.prompt ?? "").slice(0, 200) };
		}
		case "task_merge":
			return { title: "Merge a task's changes", detail: String(input.id ?? "") };
		default:
			return { title: `Use ${tool}`, detail: JSON.stringify(input).slice(0, 200) };
	}
}

function cliMode(): ApprovalMode {
	const mode = process.env.PIOPIO_APPROVAL_MODE;
	return mode === "ask" || mode === "full_auto" || mode === "read_only" ? mode : "auto_edit";
}
