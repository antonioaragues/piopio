/**
 * piopio-notify: lets the agent ask you something and wait (`ask_user`), tell you something without
 * waiting (`notify_user`), or report that its task or setup is broken (`report_problem`, roadmap HL2: for runs
 * nobody watches, so harness problems surface from real runs). In Piopio a question puts the session in "waiting for
 * you" and a report is a note in Needs you; in the pi CLI they use pi's own dialogs.
 */
import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export type Question = { callId: string; question: string; options?: string[] };

export interface NotifyBridge {
	/** Waits for the answer; undefined when the run was stopped. */
	ask(question: Question, signal: AbortSignal | undefined): Promise<string | undefined>;
	notify(message: string): void;
	/** A problem with the task or its setup, kept apart from the work's own news (Needs you, until dismissed). */
	report?(problem: string): void;
}

/** About the setup, not the work. The agents' own `report_problem` (runtime, agents/proactive.ts) says the same for their runs. */
const REPORT_PROBLEM_DESCRIPTION =
	"Report something wrong with your task or its setup, not with the work itself: a file or folder the task expects that isn't there, a credential or connection that fails, a tool that errors or returns nothing without saying why, instructions that contradict each other or can't be followed. It reaches the user as a problem to fix, apart from your answer. Use it most when nobody is watching (an automation's run, a /goal round, a subagent's task); then go on with what you can, or stop if you can't. Don't use it for the task's own findings (a failing test the task is about) or to ask a question.";

export function notifyExtension(bridge?: NotifyBridge): ExtensionFactory {
	return (pi) => {
		pi.registerTool(
			defineTool({
				name: "ask_user",
				label: "Ask the user",
				description:
					"Ask the user a question and wait for the answer. Use it when you need a decision or information only they have (a choice between approaches, a missing requirement). Don't use it for routine confirmations. Offer `options` when the answer is one of a few choices. To ask several things, call it once per question, in turn.",
				promptSnippet: "ask_user: ask the user a question and wait for the answer",
				// Called by the model itself, never from a codemode script: it waits on the user, and its card is the question.
				exposure: "model-only",
				parameters: Type.Object({
					question: Type.String({ description: "The question, in one or two sentences." }),
					options: Type.Optional(Type.Array(Type.String(), { description: "Short choices; the user can still answer in their own words." })),
				}),
				async execute(toolCallId, params, signal, _onUpdate, ctx) {
					let answer: string | undefined;
					if (bridge) answer = await bridge.ask({ callId: toolCallId, question: params.question, ...(params.options?.length ? { options: params.options } : {}) }, signal);
					else if (ctx.hasUI) answer = params.options?.length ? await ctx.ui.select(params.question, params.options) : await ctx.ui.input(params.question);
					const text = answer === undefined ? "The user didn't answer." : `The user answered: ${answer}`;
					return { content: [{ type: "text", text }], details: { answer: answer ?? null } };
				},
			}),
		);
		pi.registerTool(
			defineTool({
				name: "notify_user",
				label: "Notify the user",
				description: "Tell the user something important without waiting for an answer, such as a long task finishing or a problem they should know about.",
				promptSnippet: "notify_user: tell the user something without waiting",
				parameters: Type.Object({ message: Type.String({ description: "One or two sentences." }) }),
				async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
					if (bridge) bridge.notify(params.message);
					else if (ctx.hasUI) ctx.ui.notify(params.message, "info");
					return { content: [{ type: "text", text: "The user was notified." }], details: {} };
				},
			}),
		);
		pi.registerTool(
			defineTool({
				name: "report_problem",
				label: "Report a problem",
				description: REPORT_PROBLEM_DESCRIPTION,
				promptSnippet: "report_problem: report something wrong with your task or its setup",
				parameters: Type.Object({
					problem: Type.String({ description: "What's wrong and how you found out, in one to three sentences: the path, the error, the tool." }),
				}),
				async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
					const problem = params.problem.trim();
					if (!problem) return { content: [{ type: "text", text: "Say what's wrong." }], details: {}, isError: true };
					if (bridge?.report) bridge.report(problem);
					else if (bridge) bridge.notify(`Problem: ${problem}`);
					else if (ctx.hasUI) ctx.ui.notify(`Problem: ${problem}`, "warning");
					return { content: [{ type: "text", text: "Reported. Go on with what you can; if the problem stops the task, say so in your answer and stop." }], details: {} };
				},
			}),
		);
	};
}
