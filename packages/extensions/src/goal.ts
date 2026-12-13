/**
 * piopio-goal: a session that keeps going until something is done (docs/research/deepseek-harness.md §2.1).
 *
 * - `/goal <what done looks like>` sets the goal and starts. When the agent finishes a turn without saying the goal is
 *   done, it gets another turn ("round") toward it, up to `MAX_ROUNDS`, and while what this session's model calls cost
 *   since the goal was set stays under `MAX_COST_USD` (rounds alone didn't bound it: each one may call tools without end).
 * - The agent ends it with `update_goal`: "done" (with what it did) or "blocked" (with what it needs from you).
 * - Pressing Stop pauses it; `/goal` alone says where it stands, `/goal continue` resumes, `/goal off` clears it.
 * - The model sees its limits (roadmap HL1): the prompt says how many rounds and dollars it has, and each round's
 *   message what's spent and how long it has been at it, so it can plan to fit instead of being cut off.
 * - The goal is kept in the session file, so it survives closing the session or quitting.
 */
import { defineTool, type ExtensionAPI, type ExtensionContext, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export const GOAL_ENTRY = "piopio.goal";
export const MAX_ROUNDS = 25;
/** What a goal may spend on this session's model before it stops and asks; `/goal continue` gives it as much again. */
export const MAX_COST_USD = 5;

export type GoalStatus = "active" | "done" | "blocked" | "paused" | "off";
/**
 * `spentAtStart`: the session's model cost when the goal was set; `maxCostUsd`: what it may spend from there.
 * `startedAt`: when it was set (ms), for the time it has been at it.
 */
export type Goal = { objective: string; status: GoalStatus; rounds: number; maxRounds: number; note?: string; spentAtStart?: number; maxCostUsd?: number; startedAt?: number };

/** What this session's model calls have cost so far: its answers' usage, in the branch. */
export function sessionCost(entries: readonly { type: string; message?: { role?: string; usage?: { cost?: { total?: number } } } }[]): number {
	let total = 0;
	for (const e of entries) if (e.type === "message" && e.message?.role === "assistant") total += e.message.usage?.cost?.total ?? 0;
	return total;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/** The latest goal in a branch's entries, if any. */
export function goalFrom(entries: readonly { type: string; customType?: string; data?: unknown }[]): Goal | undefined {
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i]!;
		if (e.type === "custom" && e.customType === GOAL_ENTRY) return e.data as Goal;
	}
	return undefined;
}

/** In the system prompt for as long as the goal is active: only what stays the same from round to round, so the model's prompt cache holds. */
export function goalPrompt(goal: Goal): string {
	return `You're working toward a goal the user set: ${goal.objective}\nWork through it step by step on your own; you'll get more turns until it's done (each continuation message says which round it is). Check your work (run the tests, open the result).${goal.maxCostUsd !== undefined ? ` You have up to ${goal.maxRounds} rounds and ${usd(goal.maxCostUsd)} of this session's model for it, and Piopio stops it at either; each round's message says what's spent. Plan to fit: if it won't, get the most useful part done and say what's left.` : ""} When the goal is met, call update_goal with status "done" and one line on what you did. If you can't go on without the user (a decision, an access, the same failure again and again), call update_goal with status "blocked" and say what you need. Don't stop to ask whether to continue.`;
}

/** "14 min", "2 h 5 min". */
const elapsed = (ms: number) => {
	const m = Math.max(0, Math.round(ms / 60_000));
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
};

/** Each round's message: the round, and what's spent and for how long (roadmap HL1). */
export function continuation(goal: Goal, spentUsd?: number, now = Date.now()): string {
	const money = goal.maxCostUsd !== undefined && spentUsd !== undefined ? ` · ${usd(spentUsd)} of ${usd(goal.maxCostUsd)} spent` : "";
	const time = goal.startedAt !== undefined ? ` · ${elapsed(now - goal.startedAt)} so far` : "";
	return `Keep going toward the goal: ${goal.objective}\n(Round ${goal.rounds} of ${goal.maxRounds}${money}${time}. When it's met, call update_goal with status "done"; if you're stuck, status "blocked".)`;
}

/** Sets one of pi's named prompt sections (or removes it): pi sends only what changed (docs/spec/38 §8 R1). */
function section(event: unknown, name: string, text: string | undefined): void {
	const sections = (event as { systemPromptOptions: { sections: Record<string, string> } }).systemPromptOptions.sections;
	if (text?.trim()) sections[name] = text.trim();
	else delete sections[name];
}

/** What the host adds to a goal's spending: its subagents', since the goal was set (roadmap HL8). */
export type GoalBridge = { delegatedUsd(sinceMs: number): number };

export function goalExtension(bridge?: GoalBridge): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		let goal: Goal | undefined;
		/** What the goal has spent: this session's model since it was set, and its subagents' (the host's count). */
		const spentOn = (g: Goal, ctx: ExtensionContext) => sessionCost(ctx.sessionManager.getBranch() as never) - (g.spentAtStart ?? 0) + (g.startedAt !== undefined ? (bridge?.delegatedUsd(g.startedAt) ?? 0) : 0);

		const save = (next: Goal) => {
			goal = next;
			pi.appendEntry(GOAL_ENTRY, next);
		};
		const note = (summary: string) => pi.sendMessage({ customType: GOAL_ENTRY, content: summary, display: true, details: { summary } }, { triggerTurn: false });
		const restore = (ctx: ExtensionContext) => {
			goal = goalFrom(ctx.sessionManager.getBranch() as never);
		};
		pi.on("session_start", (_e, ctx) => restore(ctx));
		pi.on("session_tree", (_e, ctx) => restore(ctx));

		pi.on("before_agent_start", (event) => {
			section(event, "goal", goal?.status === "active" ? goalPrompt(goal) : undefined);
			return undefined;
		});

		// Each round is a new run, started once the session has fully settled, so it shows like any other message.
		let outcome: "completed" | "aborted" | "error" = "completed";
		pi.on("agent_before_settle", (event) => {
			outcome = event.outcome;
			return undefined;
		});
		pi.on("agent_settled", (event, ctx) => {
			if (goal?.status !== "active") return;
			if (event.aborted || outcome !== "completed") {
				save({ ...goal, status: "paused", note: event.aborted ? "You stopped it" : "The run failed" });
				note(`Goal paused (${goal.note!.toLowerCase()}). /goal continue picks it up again.`);
				return;
			}
			const spent = spentOn(goal, ctx);
			if (goal.maxCostUsd !== undefined && spent >= goal.maxCostUsd) {
				save({ ...goal, status: "blocked", note: `It reached its budget of ${usd(goal.maxCostUsd)}` });
				note(`Goal stopped at its budget: ${usd(spent)} spent, of ${usd(goal.maxCostUsd)}, without being done. /goal continue gives it another ${usd(MAX_COST_USD)}.`);
				return;
			}
			if (goal.rounds >= goal.maxRounds) {
				save({ ...goal, status: "blocked", note: `It reached ${goal.maxRounds} rounds` });
				note(`Goal stopped after ${goal.maxRounds} rounds without being done. /goal continue gives it more.`);
				return;
			}
			save({ ...goal, rounds: goal.rounds + 1 });
			pi.sendMessage({ customType: GOAL_ENTRY, content: continuation(goal, spent), display: true, details: { summary: `Goal · round ${goal.rounds} of ${goal.maxRounds}` } }, { triggerTurn: true });
		});

		pi.registerTool(
			defineTool({
				name: "update_goal",
				label: "Goal",
				description: "End the goal the user set with /goal: \"done\" once it's met (and checked), or \"blocked\" when you can't go on without the user. Only while a goal is active.",
				parameters: Type.Object({
					status: Type.Union([Type.Literal("done"), Type.Literal("blocked")]),
					note: Type.String({ description: "Done: what you did, in one line. Blocked: what you need from the user." }),
				}),
				async execute(_id, params) {
					if (goal?.status !== "active") return { content: [{ type: "text", text: "There's no active goal." }], details: {}, isError: true } as never;
					save({ ...goal, status: params.status, note: params.note });
					return { content: [{ type: "text", text: params.status === "done" ? "Goal marked done." : "Goal marked blocked; the user will see what you need." }], details: { goal } };
				},
			}),
		);

		pi.registerCommand("goal", {
			description: "Keep working on its own until something is done: /goal <what done looks like>. /goal off stops; /goal continue resumes.",
			handler: async (args, ctx) => {
				const text = args.trim();
				if (!text) {
					ctx.ui.notify(goal && goal.status !== "off" ? `Goal (${goal.status}${goal.note ? `: ${goal.note}` : ""}, round ${goal.rounds} of ${goal.maxRounds}): ${goal.objective}` : "No goal. Set one with /goal <what done looks like>.", "info");
					return;
				}
				if (text === "off" || text === "stop" || text === "clear") {
					if (goal) save({ ...goal, status: "off" });
					note("Goal cleared.");
					return;
				}
				if (text === "continue" || text === "resume") {
					if (!goal || goal.status === "off" || goal.status === "done") {
						ctx.ui.notify("There's no goal to continue. Set one with /goal <what done looks like>.", "warning");
						return;
					}
					// More rounds, or more budget, when it ran out of them.
					const spent = spentOn(goal, ctx);
					const outOfBudget = goal.maxCostUsd !== undefined && spent >= goal.maxCostUsd;
					save({
						...goal,
						status: "active",
						note: undefined,
						maxRounds: goal.rounds >= goal.maxRounds ? goal.rounds + MAX_ROUNDS : goal.maxRounds,
						...(outOfBudget ? { maxCostUsd: spent + MAX_COST_USD } : {}),
						startedAt: goal.startedAt ?? Date.now(),
					});
					note(`Goal resumed: ${goal.objective}`);
					pi.sendUserMessage(continuation(goal, spentOn(goal, ctx)));
					return;
				}
				save({ objective: text, status: "active", rounds: 1, maxRounds: MAX_ROUNDS, spentAtStart: sessionCost(ctx.sessionManager.getBranch() as never), maxCostUsd: MAX_COST_USD, startedAt: Date.now() });
				note(`Goal set: ${text.replace(/[.!\s]+$/, "")}. Piopio keeps it going for up to ${MAX_ROUNDS} rounds or ${usd(MAX_COST_USD)}, until it's done or needs you.`);
				pi.sendUserMessage(`My goal for this session: ${text}`);
			},
		});
	};
}
