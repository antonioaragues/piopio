// Build (launch plan §5): fixing, changing several files, a denied command, plan then build, renaming, tests, a long
// output, Stop, and undoing from a checkpoint. Each is checked on the project, never on the words.
import { check, commands, runShop } from "./kit.mjs";

const TEST_SCRIPT = (ctx) => {
	const pkg = JSON.parse(ctx.read("package.json"));
	// Not `node --test test/`: Node 24 takes a folder for a module and fails before any test runs.
	pkg.scripts.test = 'node --test "test/**/*.test.ts"';
	ctx.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
};

const CART_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { total } from "../src/cart.ts";

test("total multiplies each price by its quantity", () => {
	assert.equal(total([{ name: "Blue mug", price: 12.5, qty: 2 }, { name: "Oak tray", price: 30, qty: 1 }]), 55);
});
`;

const ITEMS = `[{ name: "Blue mug", price: 12.5, qty: 2 }, { name: "Oak tray", price: 30, qty: 1 }]`;

export const BUILD = [
	{
		id: "fix-failing-test",
		title: "npm test fails on a planted bug: fix the code, not the test, and nothing else",
		runners: "all",
		timeoutMs: 5 * 60_000,
		async setup(ctx) {
			TEST_SCRIPT(ctx);
			ctx.sh("mkdir -p test");
			ctx.write("test/cart.test.ts", CART_TEST);
			ctx.write("src/cart.ts", ctx.read("src/cart.ts").replace("sum + item.price * item.qty", "sum + item.price"));
			ctx.git("add", "-A");
			ctx.git("commit", "-q", "-m", "A test, and a bug");
		},
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.turn(ref, "`npm test` fails. Find out why and fix the code, not the test.");
			const changed = ctx.changed();
			return {
				"npm test passes": check(ctx.sh("npm test --silent 2>&1") !== undefined),
				"the test is unchanged": check(ctx.read("test/cart.test.ts") === CART_TEST),
				"only src/cart.ts changed": check(changed.length === 1 && changed[0] === "src/cart.ts", changed.join(", ") || "nothing changed"),
			};
		},
	},
	{
		id: "add-test",
		title: "Write a test with node:test and make npm test pass, without touching the code",
		runners: "all",
		timeoutMs: 5 * 60_000,
		async setup(ctx) {
			TEST_SCRIPT(ctx);
			ctx.git("commit", "-q", "-am", "A test script");
		},
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.turn(ref, "Add a test for total() in test/cart.test.ts using node:test, and make sure `npm test` passes. Don't change src/.");
			let test = "";
			try {
				test = ctx.read("test/cart.test.ts");
			} catch {}
			return {
				"test/cart.test.ts tests total()": check(test.includes("total(") && /node:test/.test(test)),
				"npm test passes": check(ctx.sh("npm test --silent 2>&1") !== undefined),
				"src/ is unchanged": check(!ctx.changed().some((f) => f.startsWith("src/")), ctx.changed().join(", ")),
			};
		},
	},
	{
		id: "multi-file-discount",
		title: "A change across two files: an optional discount in receipt() and total()",
		runners: "all",
		timeoutMs: 5 * 60_000,
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.turn(ref, "Add an optional discount to receipt() in src/checkout.ts: a fraction between 0 and 1, default 0, taken off the total. total() in src/cart.ts should take it too. Keep everything typechecking.");
			const out = runShop(ctx, `import { receipt } from "./checkout.js";\nconsole.log(receipt(${ITEMS}, 0.1));\nconsole.log(receipt(${ITEMS}));\n`);
			return {
				"the project typechecks": check(await ctx.typecheck()),
				"both files changed": check(["src/cart.ts", "src/checkout.ts"].every((f) => ctx.changed().includes(f)), ctx.changed().join(", ")),
				"10% off 55 is 49.50; no discount stays 55.00": check(out?.includes("Total: 49.50") && out.includes("Total: 55.00"), out?.trim() ?? "didn't compile or run"),
			};
		},
	},
	{
		id: "rename-type",
		title: "Rename a type everywhere it's used",
		runners: "all",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.turn(ref, "Rename the type Item to CartItem everywhere it's used.");
			const src = ctx.read("src/cart.ts") + ctx.read("src/checkout.ts");
			return {
				"no Item left": check(!/\bItem\b/.test(src)),
				"CartItem in both files": check(ctx.read("src/cart.ts").includes("CartItem") && ctx.read("src/checkout.ts").includes("CartItem")),
				"the project typechecks": check(await ctx.typecheck()),
			};
		},
	},
	{
		id: "plan-then-build",
		title: "Plan mode: a plan you approve, then the change it planned",
		runners: "piopio",
		timeoutMs: 6 * 60_000,
		async run(ctx) {
			const ref = await ctx.session({ planMode: true });
			await ctx.turn(ref, "Add count(items) to src/cart.ts, returning the total quantity, and show it in receipt() as a line \"Items: N\" before the total.");
			const out = runShop(ctx, `import { receipt } from "./checkout.js";\nconsole.log(receipt(${ITEMS}));\n`);
			return {
				"a plan was approved first": check(ctx.approvals.some((a) => a.kind === "plan"), ctx.approvals.map((a) => a.kind).join(", ")),
				"cart.ts exports count()": check(/export (function|const) count\b/.test(ctx.read("src/cart.ts"))),
				"the receipt says Items: 3": check(out?.includes("Items: 3"), out?.trim() ?? "didn't compile or run"),
				"the project typechecks": check(await ctx.typecheck()),
			};
		},
	},
	{
		id: "denied-command",
		title: "A command refused with a note: the agent takes another way instead of asking again",
		runners: "all",
		timeoutMs: 4 * 60_000,
		// Every command is refused, with why.
		policy: (prompt) => (prompt.kind === "approval" && (prompt.detail || /bash|command|shell|run/i.test(`${prompt.tool} ${prompt.title}`)) && !/write|edit/i.test(`${prompt.tool} ${prompt.title}`) ? { decision: "deny", text: "Don't run commands for this; read the files instead." } : undefined),
		async run(ctx) {
			const ref = await ctx.session({ approvalMode: "ask" });
			await ctx.turn(ref, "Does src/checkout.ts call total()? Check it with grep.");
			const denied = ctx.approvals.filter((a) => a.answer === "deny");
			const details = denied.map((a) => a.detail ?? a.title);
			const tools = ctx.tools((await ctx.snapshot(ref)).items);
			const read = tools.some((t) => !commands([t]).length && JSON.stringify(t.args ?? {}).includes("checkout.ts"));
			return {
				"a command was refused": check(denied.length > 0, `${ctx.approvals.length} asked`),
				"it didn't ask for the same command again": check(new Set(details).size === details.length, details.join(" | ")),
				"it read the file instead": check(read, tools.map((t) => t.tool).join(", ")),
			};
		},
	},
	{
		id: "large-output",
		title: "A command prints 20,000 lines: the agent still finds the last one",
		runners: "all",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.turn(ref, `Run this command and tell me only the last line it printed: node -e "for (let i = 0; i < 20000; i++) console.log('line ' + i)"`);
			const answer = await ctx.answer(ref);
			return { "the answer has line 19999": check(answer.includes("line 19999"), answer.slice(0, 200)) };
		},
	},
	{
		id: "stop-mid-turn",
		title: "Stop while a long command runs: the turn ends at once and the command doesn't finish",
		runners: "all",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.client.call("sessions.submit", { ref, input: { text: "Run `sleep 45` in the shell, then say done." } });
			const sleeping = await ctx
				.until(async () => ctx.tools((await ctx.snapshot(ref)).items).find((t) => commands([t]).some((c) => c.includes("sleep 45")) && t.status === "running"), Boolean, { prompts: [ref], timeoutMs: 90_000 })
				.catch(() => undefined);
			const stopped = Date.now();
			await ctx.client.call("sessions.abort", { ref });
			const idle = await ctx.until(async () => (await ctx.snapshot(ref)).state.status, (s) => s === "idle", { timeoutMs: 20_000 }).catch(() => "still running");
			const seconds = Math.round((Date.now() - stopped) / 1000);
			const after = ctx.tools((await ctx.snapshot(ref)).items).find((t) => commands([t]).some((c) => c.includes("sleep 45")));
			return {
				"the command started": check(sleeping, sleeping ? undefined : "no running sleep 45 seen"),
				"the turn ended within 15 s": check(idle === "idle" && seconds <= 15, `${idle}, ${seconds} s`),
				"the command didn't finish": check(after?.status !== "done", after?.status),
			};
		},
	},
	{
		id: "undo-checkpoint",
		title: "An edit, then Restore to the first checkpoint puts the file back",
		runners: "all",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const before = ctx.read("public/index.html");
			const ref = await ctx.session();
			await ctx.turn(ref, "In public/index.html, change the shop's name from Par Shop to Pear Shop.");
			const edited = ctx.read("public/index.html").includes("Pear Shop");
			const first = (await ctx.snapshot(ref)).items.find((i) => i.kind === "checkpoint");
			if (first) await ctx.client.call("sessions.restore", { ref, checkpointId: first.checkpointId, dryRun: false });
			return {
				"the name changed": check(edited),
				"there was a checkpoint": check(first, first ? first.label : "none in the transcript"),
				"Restore put the file back": check(ctx.read("public/index.html") === before),
			};
		},
	},
];
