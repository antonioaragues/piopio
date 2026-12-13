/**
 * Budgets the model can see (roadmap HL1): a model can't plan around a limit it isn't shown. In "Unhobbling agent
 * harnesses" (Anthropic, 2026-12-08) a run with a limit it couldn't see stopped early and left hand-off notes nobody
 * read (41% of the work against 100%). So a run with a budget Piopio enforces is told it when it starts, and is told
 * again, on a tool's result, when it passes half, 80% and 95% of it. The hard stop stays as the backstop.
 *
 * Only for a budget Piopio counts in dollars: a coding agent on a plan, or one that reports no cost, is never told a
 * dollar limit that doesn't apply to it.
 */

/** The shares of a budget at which a run is told where it stands. */
export const BUDGET_MARKS = [0.5, 0.8, 0.95] as const;

const usd = (n: number) => `$${n.toFixed(2)}`;

/** What a run is told when it starts. */
export function budgetIntro(limitUsd: number): string {
	return `This run has a budget of ${usd(limitUsd)}, and Piopio stops it there. Plan the work to fit: if it won't, do the most useful part first and say what's left. You'll be told as it runs down.`;
}

/**
 * The line for the highest mark passed and not told yet (`told`: the highest told, 0 for none), or undefined when
 * there's nothing new to say.
 */
export function budgetNote(limitUsd: number, spentUsd: number, told: number): { mark: number; line: string } | undefined {
	if (!(limitUsd > 0)) return undefined;
	const share = spentUsd / limitUsd;
	const mark = [...BUDGET_MARKS].reverse().find((m) => share >= m);
	if (mark === undefined || mark <= told) return undefined;
	const left = Math.max(0, limitUsd - spentUsd);
	const advice = mark >= 0.95 ? " Stop calling tools soon: say what's done and what's left." : mark >= 0.8 ? " Wrap up: finish the most useful part, then say what's done and what's left." : "";
	return { mark, line: `[Budget] ${usd(spentUsd)} of this run's ${usd(limitUsd)} spent, ${usd(left)} left.${advice}` };
}
