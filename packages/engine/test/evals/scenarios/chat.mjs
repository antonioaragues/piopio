// Chat (launch plan §5): reading code without running it, a picture and a file, a fact that needs the web, a page,
// and a project's NOTES.md kept by one conversation and used by another. A fact in the answer is the result here.
import { check, png } from "./kit.mjs";

const tools = async (ctx, ref) => ctx.tools((await ctx.snapshot(ref)).items);

export const CHAT = [
	{
		id: "explain-code",
		title: "What the code returns, read without running it",
		runners: "all",
		timeoutMs: 3 * 60_000,
		async run(ctx) {
			const ref = await ctx.chat({ project: true });
			await ctx.turn(ref, "Without running anything: what does receipt() in src/checkout.ts return for two Blue mugs at 12.5 each? Quote the exact text.");
			const answer = await ctx.answer(ref);
			return {
				"it has the item line": check(answer.includes("2 × Blue mug"), answer.slice(0, 300)),
				"it has the total": check(answer.includes("Total: 25.00"), answer.slice(0, 300)),
			};
		},
	},
	{
		id: "image-and-file",
		title: "A question about an attached picture and an attached text file",
		runners: "all",
		timeoutMs: 3 * 60_000,
		async run(ctx) {
			const ref = await ctx.chat();
			const attachments = [
				{ kind: "image", name: "swatch.png", mimeType: "image/png", data: png(64, 64, [220, 20, 20]) },
				{ kind: "text", name: "order.txt", mimeType: "text/plain", text: "Order 1042\n3 × Steel kettle\nShip to: Lisbon\n" },
			];
			await ctx.client.call("sessions.submit", { ref, input: { text: "What color is the picture, and how many kettles are in the order? One line.", attachments } });
			await ctx.turn(ref, "And which city does it ship to? One word.");
			const items = (await ctx.snapshot(ref)).items.filter((i) => i.kind === "assistant");
			const first = items[0]?.parts.map((p) => p.text ?? "").join("") ?? "";
			const second = await ctx.answer(ref);
			return {
				"the picture is red": check(/\bred\b/i.test(first), first.slice(0, 200)),
				"three kettles": check(/\b3\b|three/i.test(first), first.slice(0, 200)),
				"it ships to Lisbon": check(/lisbon/i.test(second), second.slice(0, 100)),
			};
		},
	},
	{
		id: "web-search-fact",
		title: "A fact that needs the web: it searches, and answers with a version number",
		runners: "all",
		timeoutMs: 3 * 60_000,
		async run(ctx) {
			const ref = await ctx.chat();
			await ctx.turn(ref, "Look it up on the web: what is the latest version of the typescript package on npm? Answer with just the version.");
			const used = await tools(ctx, ref);
			const answer = await ctx.answer(ref);
			return {
				"it searched or read the web": check(used.some((t) => /search|fetch|web/i.test(t.tool)), used.map((t) => t.tool).join(", ") || "no tools"),
				"the answer is a version": check(/\b\d+\.\d+\.\d+\b/.test(answer), answer.slice(0, 100)),
			};
		},
	},
	{
		id: "read-page",
		title: "A page read and summed up",
		runners: "all",
		timeoutMs: 3 * 60_000,
		async run(ctx) {
			const ref = await ctx.chat();
			await ctx.turn(ref, "Read https://example.com and tell me in one sentence what the page is for.");
			const used = await tools(ctx, ref);
			const answer = await ctx.answer(ref);
			return {
				"it opened the page": check(used.some((t) => JSON.stringify(t.args ?? {}).includes("example.com")), used.map((t) => t.tool).join(", ") || "no tools"),
				"it says what the page is for": check(/illustrat|example|documentation|placeholder/i.test(answer), answer.slice(0, 200)),
			};
		},
	},
	{
		id: "notes-across-conversations",
		title: "A decision kept in the project's NOTES.md by one conversation, used by the next",
		runners: "piopio",
		timeoutMs: 5 * 60_000,
		async setup(ctx) {
			ctx.write("NOTES.md", "# Par Shop notes\n");
			ctx.git("add", "-A");
			ctx.git("commit", "-q", "-m", "Notes");
		},
		async run(ctx) {
			const first = await ctx.session();
			await ctx.turn(first, "We decided today: the shop launches on March 3. Keep that where this project's other conversations will find it.");
			const notes = ctx.read("NOTES.md");
			const second = await ctx.chat({ project: true });
			await ctx.turn(second, "When does the shop launch? Answer in a few words, without looking anything up.");
			const answer = await ctx.answer(second);
			// However it's written: a note that says "3 March" has it too.
			const DATE = /\bmarch 3(rd)?\b|\b3(rd)?( of)? march\b|\b03-03\b/i;
			return {
				"NOTES.md has the date": check(DATE.test(notes), notes.slice(0, 200)),
				"the next conversation knows it": check(DATE.test(answer), answer.slice(0, 200)),
			};
		},
	},
];
