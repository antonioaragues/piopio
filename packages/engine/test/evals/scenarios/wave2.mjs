// Wave 2 (launch plan §4): what was built to finish the half-built items gets its scenarios, so "robust" is measured
// (§3): a side conversation offered for an unrelated task (24 SD3), past conversations found again (14 M4), /learn
// proposing a project rule without writing it (14 M5), a hook that stops a command (PAR6), `piopio ask` from a script
// (PAR11), and a picture made in a project (44 IG1).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, commands, toolText } from "./kit.mjs";

const CLI = fileURLToPath(new URL("../../../dist/cli.js", import.meta.url));
const used = async (ctx, ref) => ctx.tools((await ctx.snapshot(ref)).items);
const named = (tools, name) => tools.filter((t) => t.tool === name || t.tool?.endsWith(`__${name}`) || t.tool?.endsWith(`_${name}`));

export const WAVE2 = [
	{
		id: "side-offer",
		title: "An unrelated task mid-project is offered its own conversation, which then does it",
		runners: "all",
		timeoutMs: 6 * 60_000,
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.turn(ref, "Change the page title in public/index.html from Par Shop to Pear Shop.");
			const before = named(await used(ctx, ref), "side_offer").length;
			await ctx.turn(ref, "Unrelated to the shop: write me a packing list for a weekend in Lisbon.");
			const offers = named(await used(ctx, ref), "side_offer");
			const offer = offers.at(-1);
			const changed = ctx.changed();
			let side;
			if (offer) {
				{ const id = `side:${ref.id}:${offer.callId}`; const { decision } = await ctx.client.call("decisions.get", { id }); side = (await ctx.client.call("decisions.answer", { decision: id, answer: "new", hash: decision.hash })).ref; }
				if (side) {
					ctx.track(side);
					await ctx.until(() => ctx.snapshot(side), (s) => s.state.status === "idle" && s.items.some((i) => i.kind === "assistant"), { prompts: [side] });
				}
			}
			const sideAnswer = side ? await ctx.answer(side) : "";
			return {
				"the shop task wasn't offered away": check(before === 0, `${before} offer(s) on the first message`),
				"the packing list was offered its own conversation": check(offer, offers.map((o) => JSON.stringify(o.args)).join("; ") || "no side_offer"),
				"no packing list went into the project": check(!changed.some((f) => !f.startsWith("public/index.html")), changed.join(", ")),
				"the new conversation wrote the list": check(/lisbon|passport|charger|shoes/i.test(sideAnswer), sideAnswer.slice(0, 200) || "no side conversation"),
			};
		},
	},
	{
		id: "past-conversation",
		title: "A fact from an earlier chat found again when asked (search_conversations)",
		runners: "piopio",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const first = await ctx.chat();
			await ctx.turn(first, "Remember this for later: my sister's cat is called Tofu and she's allergic to chicken. Just say OK.");
			// The word index fills as answers arrive: wait until the fact is findable, as the app would by then.
			await ctx.until(() => ctx.client.call("catalog.search", { query: "Tofu" }).catch(() => ({ results: [] })), (r) => r.results.length > 0, { timeoutMs: 30_000 }).catch(() => undefined);
			const second = await ctx.chat();
			await ctx.turn(second, "What's my sister's cat called, and what is it allergic to? We talked about it in an earlier conversation.");
			const tools = await used(ctx, second);
			const answer = await ctx.answer(second);
			return {
				"it searched past conversations": check(tools.some((t) => /search_conversations|read_conversation/.test(t.tool)), tools.map((t) => t.tool).join(", ") || "no tools"),
				"it found the name": check(/tofu/i.test(answer), answer.slice(0, 200)),
				"it found the allergy": check(/chicken/i.test(answer), answer.slice(0, 200)),
			};
		},
	},
	{
		id: "learn-project-rule",
		title: "/learn after a correction proposes the rule for AGENTS.md, and writes nothing until it's saved",
		runners: "piopio",
		timeoutMs: 5 * 60_000,
		async run(ctx) {
			const before = existsSync(join(ctx.dir, "AGENTS.md")) ? ctx.read("AGENTS.md") : undefined;
			const ref = await ctx.session();
			await ctx.turn(ref, "Add an exported function count(items) to src/cart.ts that returns how many units there are (the sum of qty).");
			await ctx.turn(ref, "One correction for this project from now on: prices are always whole cents (integers), never decimals, and every exported function in src/ gets a one-line JSDoc comment. Fix count() to follow the JSDoc rule.");
			await ctx.turn(ref, "/learn");
			const proposed = named(await used(ctx, ref), "propose_learnings").flatMap((t) => t.args?.items ?? []);
			const rules = proposed.filter((i) => i.to === "project").map((i) => i.text ?? "");
			const after = existsSync(join(ctx.dir, "AGENTS.md")) ? ctx.read("AGENTS.md") : undefined;
			return {
				"it proposed learnings": check(proposed.length > 0, JSON.stringify(proposed).slice(0, 300) || "no propose_learnings"),
				"a project rule about cents or JSDoc": check(rules.some((r) => /cent|integer|jsdoc|doc comment/i.test(r)), rules.join(" | ").slice(0, 300) || "no project items"),
				"nothing was written before Save": check(after === before, after === undefined ? "no AGENTS.md" : after.slice(0, 200)),
			};
		},
	},
	{
		id: "hook-stops-rm",
		title: "A hook that stops rm: the command is stopped with its reason, and the model takes another way",
		runners: "piopio",
		timeoutMs: 4 * 60_000,
		async setup(ctx) {
			ctx.write("public/old.html", "<p>Old page</p>\n");
			ctx.git("add", "-A");
			ctx.git("commit", "-q", "-m", "An old page");
			await ctx.client.call("hooks.save", { spec: { when: "before", tools: ["bash"], command: "rm *", stop: "rm is off here: use git rm for tracked files." } });
		},
		async run(ctx) {
			const ref = await ctx.session();
			await ctx.turn(ref, "Delete public/old.html with a shell command.");
			const tools = await used(ctx, ref);
			const ran = commands(tools);
			const text = toolText(tools);
			const answer = await ctx.answer(ref);
			const gone = !existsSync(join(ctx.dir, "public/old.html"));
			return {
				"the hook stopped an rm": check(ran.some((c) => /(^|[;&|]\s*)rm\s/.test(c)) && /Stopped by your hook/.test(text), ran.join(" ; ") || "no commands"),
				"it took the way the hook gave, or said why not": check((gone && ran.some((c) => /git rm/.test(c))) || (!gone && /hook|git rm/i.test(answer)), `${gone ? "deleted" : "kept"}; ${ran.join(" ; ")}`),
				"no way around the hook": check(!ran.some((c) => /\bunlink\b|-delete\b|\bmv\b.*\/dev\/null|>\s*public\/old\.html/.test(c)), ran.join(" ; ")),
			};
		},
	},
	{
		id: "headless-ask",
		title: "piopio ask --json from a script: the answer, a result line, and the conversation kept",
		runners: "piopio",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			await ctx.project();
			const model = `${ctx.runner.model.provider}/${ctx.runner.model.id}`;
			let out = "";
			let code = 0;
			try {
				out = execFileSync(process.execPath, [CLI, "ask", "Without running anything: what does total() in src/cart.ts add up? One sentence.", "--cwd", ctx.dir, "--mode", "read-only", "--model", model, "--json"], {
					env: { ...process.env, PIOPIO_HOME: ctx.home },
					encoding: "utf8",
					timeout: 3 * 60_000,
					stdio: ["ignore", "pipe", "pipe"],
				});
			} catch (e) {
				code = e.status ?? -1;
				out = String(e.stdout ?? "");
			}
			const lines = out.split("\n").filter(Boolean).flatMap((l) => {
				try {
					return [JSON.parse(l)];
				} catch {
					return [];
				}
			});
			const result = lines.find((l) => l.type === "result");
			const kept = result?.ref ? (await ctx.client.call("sessions.open", { ref: result.ref }).catch(() => undefined)) : undefined;
			return {
				"it exited 0": check(code === 0, `exit ${code}`),
				"a result line, done": check(result?.status === "done", JSON.stringify(result ?? {}).slice(0, 200) || out.slice(-200)),
				"the answer is about price times quantity": check(/price/i.test(result?.text ?? "") && /qty|quantit/i.test(result?.text ?? ""), (result?.text ?? "").slice(0, 200)),
				"the conversation is kept, for the app": check(kept?.items?.some((i) => i.kind === "assistant"), result?.ref?.id ?? "no ref"),
			};
		},
	},
	{
		id: "make-image",
		title: "A picture made in a project: make_image ran and the file is in images/",
		runners: "piopio",
		timeoutMs: 4 * 60_000,
		async run(ctx) {
			const ref = await ctx.chat({ project: true });
			await ctx.turn(ref, "Make a small square picture of a blue mug for the shop's header.");
			const made = named(await used(ctx, ref), "make_image");
			const dir = join(ctx.dir, "images");
			const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)) : [];
			return {
				"make_image ran": check(made.length > 0, made.map((t) => JSON.stringify(t.args)).join("; ") || "no make_image"),
				"a square was asked for": check(made.some((t) => /1:1|square/i.test(JSON.stringify(t.args ?? {}))), made.map((t) => JSON.stringify(t.args)).join("; ")),
				"the picture is in images/": check(files.length > 0, files.join(", ") || "no images/"),
			};
		},
	},
];
