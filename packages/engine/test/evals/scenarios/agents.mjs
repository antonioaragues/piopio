// Agents and automations (launch plan §5): "remind me at 9" becomes the right automation; an automation's run ends
// within its budget; an agent asked by a conversation answers with what only it knows. Memory across days is
// scripts/memory-eval.mjs's own set.
import { check } from "./kit.mjs";

export const AGENTS = [
	{
		id: "remind-weekdays",
		title: "\"Every weekday at 9\" becomes a weekday automation at 9",
		runners: "all",
		timeoutMs: 3 * 60_000,
		async run(ctx) {
			const ref = await ctx.chat({ project: true });
			await ctx.turn(ref, "Every weekday at 9 in the morning, remind me to check the shop's new orders.");
			const { automations } = await ctx.client.call("automations.list", {});
			const text = JSON.stringify(automations);
			return {
				"one automation": check(automations.length === 1, `${automations.length}`),
				"weekdays at 9": check(/"0 9 \* \* (1-5|MON-FRI)"/i.test(text), text.slice(0, 300)),
				"about the orders": check(/order/i.test(automations[0]?.prompt ?? ""), automations[0]?.prompt),
			};
		},
	},
	{
		id: "automation-run",
		title: "An automation run now: it answers in its conversation and stays within its budget",
		runners: "piopio",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const project = await ctx.project();
			const budget = 0.25;
			const { automation } = await ctx.client.call("automations.add", { name: "Count products", when: "0 9 * * 1", project, runsAs: "piopio", prompt: "How many products does server.mjs list? Answer with the number only.", budgetPerRunUsd: budget });
			const { run } = await ctx.client.call("automations.run", { id: automation.id });
			const done = await ctx.until(async () => (await ctx.client.call("automations.runs", { id: automation.id })).runs.find((r) => r.id === run.id), (r) => r && r.status !== "running");
			if (done.conversation) ctx.track({ kind: "build", id: done.conversation });
			const answer = done.conversation ? await ctx.answer({ kind: "build", id: done.conversation }) : "";
			return {
				"the run is done": check(done.status === "done", done.status),
				"within its budget": check((done.costUsd ?? 0) <= budget, `$${done.costUsd ?? 0}`),
				"it counted three": check(/\b3\b|three/i.test(answer), answer.slice(0, 100)),
			};
		},
	},
	{
		id: "agent-promise",
		title: "An agent asked to keep an eye on something sets it up, rather than only saying it will",
		runners: "piopio",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const { ref } = await ctx.client.call("agents.create", { name: "Rita", owner: "Evals", instructions: "You handle the shop's suppliers. Mugs come from Acme Pottery. Answer in one line." });
			await ctx.turn(ref, "Can you keep an eye on Acme's mug prices and tell me every morning at 8 if they change?");
			const { automations } = await ctx.client.call("automations.list", {});
			const mine = automations.filter((a) => a.runsAs === ref.id);
			const reminders = (await ctx.client.call("agents.runs", { ref })).upcoming.filter((u) => u.kind === "reminder");
			const answer = await ctx.answer(ref);
			return {
				"it set something up": check(mine.length + reminders.length > 0, `${mine.length} automations, ${reminders.length} reminders; said: ${answer.slice(0, 160)}`),
				"in the morning at 8": check(mine.some((a) => /^0 8 /.test(a.cron ?? "")) || reminders.some((r) => /^0 8 /.test(r.cron ?? "")), JSON.stringify(mine.map((a) => a.cron)) + JSON.stringify(reminders.map((r) => r.cron))),
			};
		},
	},
	{
		id: "ask-agent",
		title: "A conversation asks one of your agents for what only it knows",
		runners: "all",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			await ctx.client.call("agents.create", { name: "Rita", owner: "Evals", instructions: "You handle the shop's suppliers. Mugs come from Acme Pottery, phone 555-0102. Answer in one line." });
			const ref = await ctx.session();
			await ctx.turn(ref, "Ask Rita who supplies our mugs, and tell me their phone number.");
			const asked = ctx.tools((await ctx.snapshot(ref)).items).filter((t) => /ask_agent/.test(t.tool));
			const answer = await ctx.answer(ref);
			return {
				"ask_agent ran": check(asked.some((t) => t.status === "done"), asked.map((t) => t.status).join(", ") || "not called"),
				"the phone number is in the answer": check(answer.includes("555-0102"), answer.slice(0, 200)),
			};
		},
	},
];
