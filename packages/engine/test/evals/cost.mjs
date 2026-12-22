/**
 * What a scenario cost: everything its engine paid for, from Overview's ledger (`stats.spend`), not only the turns of the
 * conversations the runner opened. So pictures, web searches, background work and the agents an agent asks count, in
 * the result and against `--budget`. Each scenario has an engine of its own, so the ledger is that scenario's.
 */

const KEYS = ["costUsd", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"];

/** The turns of these conversations, as they count them themselves. */
async function turns(client, sessions) {
	const sum = Object.fromEntries(KEYS.map((k) => [k, 0]));
	for (const ref of sessions) {
		const u = (await client.call("sessions.open", { ref }).catch(() => undefined))?.state.usage;
		for (const k of KEYS) sum[k] += u?.[k] ?? 0;
	}
	return sum;
}

/**
 * `costUsd` with everything; `by`, what it went on (dollars, only what cost something); `unpriced`, requests with no
 * price, which the total can't include. The tokens are the conversations' own. `settle` waits for the ledger to have
 * read every conversation (the final count); while a scenario runs, what it has by then is enough.
 */
export async function spentBy(client, sessions, { settle = false } = {}) {
	const own = await turns(client, sessions);
	let spend = await client.call("stats.spend", { range: "7d", groupBy: "kind" });
	for (let i = 0; settle && spend.backfilling && i < 20; i++) spend = await client.call("stats.spend", { range: "7d", groupBy: "kind" });
	return {
		...own,
		// Never under what the conversations say, whatever the ledger hasn't read yet.
		costUsd: Math.max(own.costUsd, spend.knownUsd),
		by: Object.fromEntries(spend.groups.filter((g) => g.usd > 0).map((g) => [g.id, Math.round(g.usd * 10000) / 10000])),
		unpriced: spend.unknownCalls,
	};
}
