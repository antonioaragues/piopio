/**
 * Security audit 2026-12-11, M-16: the daily message limits are checked and counted in one write, so messages sent at
 * the same moment (two runs, or one run's parallel tool calls) can't all take the last one.
 */
import { expect, test } from "vitest";
import { Proactivity, type ProactiveHost } from "../src/agents/proactive.js";

const tick = () => new Promise((r) => setTimeout(r, 5));

/** A host whose writes are transactions one after another (as pi-durable's commit), and reads and deliveries take time. */
function host(limit: number) {
	const state: Record<string, unknown> & { people: Record<string, string> } = { people: {} };
	let chain = Promise.resolve();
	const delivered: string[] = [];
	const h = {
		harness: {} as never,
		context: {} as never,
		definition: () => ({ id: "agt", slug: "ada", name: "Ada", contacts: [{ id: "owner", name: "Antonio", role: "owner" }], policies: { maxOutboundPerDay: limit } }) as never,
		now: () => Date.parse("2026-12-12T10:00:00Z"),
		read: async () => {
			await tick();
			return structuredClone(state) as never;
		},
		write: (change: (s: never) => void) =>
			(chain = chain.then(async () => {
				await tick();
				change(state as never);
			})),
		person: async () => ({
			id: "conv" as never,
			submit: async (input: { entry: { data: { text: string } } }) => {
				await tick();
				delivered.push(input.entry.data.text);
			},
		}),
		newConversation: async () => "c" as never,
		submitWatched: async () => {},
		recallForRun: async () => {},
	} as unknown as ProactiveHost;
	return { h, state, delivered };
}

test("messages sent at once can't pass the day's limit together; the one over it waits", async () => {
	const { h, state, delivered } = host(1);
	const p = new Proactivity(h);
	(p as unknown as { ensureOutbox: () => Promise<void> }).ensureOutbox = async () => {};
	(p as unknown as { notice: () => Promise<void> }).notice = async () => {};
	const results = await Promise.all([p.send("owner", "first", "run_a"), p.send("owner", "second", "run_b"), p.send("owner", "third", "run_c")]);
	expect(results.map((r) => r.status).sort()).toEqual(["queued", "queued", "sent"]);
	expect(delivered).toHaveLength(1);
	expect((state.sent as Record<string, number>)["2026-12-12"]).toBe(1);
	expect(state.outbox as unknown[]).toHaveLength(2);
});
