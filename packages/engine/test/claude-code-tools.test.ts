import { expect, test } from "vitest";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { collectTools } from "../src/runtimes/claude-code-tools.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { imagesExtension } from "../src/tools/images-tool.js";
import { sideExtension, type SideBridge } from "../src/tools/side.js";
import { automationsExtension } from "../src/automations/tools.js";
import { Automations } from "../src/automations/service.js";
import { recall as recallText, recallExtension } from "../src/tools/recall.js";

// docs/spec/31 A5, step 1 (41 §14): Piopio's tools hosted for a coding agent hear each turn start, with the user's
// words, as they do in Build, so what an extension keeps per turn is right.

test("a hosted extension hears each turn start and the user's words", () => {
	const heard: string[] = [];
	const listening: ExtensionFactory = ((pi: { on: (e: string, h: (event: { message?: { role: string; content: string } }) => void) => void }) => {
		pi.on("agent_start", () => void heard.push("start"));
		pi.on("message_start", (event) => void heard.push(`${event.message?.role}: ${event.message?.content}`));
	}) as never;
	const { turn } = collectTools([listening]);
	expect(heard).toEqual([]);
	turn("Fix the failing test");
	turn("Now the docs");
	expect(heard).toEqual(["start", "user: Fix the failing test", "start", "user: Now the docs"]);
	// A handler that throws doesn't stop the turn.
	const broken: ExtensionFactory = ((pi: { on: (e: string, h: () => void) => void }) => pi.on("agent_start", () => { throw new Error("needs more of pi"); })) as never;
	expect(() => collectTools([broken, listening]).turn("x")).not.toThrow();
});

test("make_image's cap of eight a turn resets when the agent's next turn starts, as in Build", async () => {
	const { tools, turn } = collectTools([
		imagesExtension({ make: async (req) => ({ images: Array.from({ length: req.count ?? 1 }, (_, i) => ({ path: `/p/${i}.png`, name: `${i}.png`, mimeType: "image/png", data: "" })), model: { provider: "openrouter", id: "x", name: "Nano Banana 2" }, costUsd: 0.04 }) }),
	]);
	const make = tools.find((t) => t.name === "make_image")!;
	turn("Make pictures");
	await make.execute("c1", { prompt: "a", count: 4 }, undefined, undefined, {});
	await make.execute("c2", { prompt: "b", count: 4 }, undefined, undefined, {});
	expect((await make.execute("c3", { prompt: "c" }, undefined, undefined, {})).isError).toBe(true);
	turn("More, please");
	expect((await make.execute("c4", { prompt: "d" }, undefined, undefined, {})).isError).toBeUndefined();
});

// Step 2 (41 §14, 31 CA12): the tools a coding agent gets on the conversation's way in.

test("a coding agent's side conversations come without side_handoff, which needs the agent's own tool results", async () => {
	const bridge = { list: () => [], settings: () => ({ onUnrelated: "ask" as const, propose: true }), projects: () => [], queued: async () => [] } as unknown as SideBridge;
	const coding = collectTools([sideExtension(bridge, { handoff: false })]);
	expect(coding.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["side_start", "side_offer", "side_propose", "side_send", "side_read", "side_stop"]));
	expect(coding.tools.map((t) => t.name)).not.toContain("side_handoff");
	expect(await coding.prompt()).toContain("side_offer");
	expect(await coding.prompt()).not.toContain("side_handoff");
	// Build's keeps it.
	expect(collectTools([sideExtension(bridge)]).tools.map((t) => t.name)).toContain("side_handoff");
});

test("a coding agent's automate, change and removal wait for the card you confirm; a no changes nothing", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-cc-auto-"));
	const service = new Automations({
		file: join(home, "automations.json"),
		runsFile: join(home, "automation-runs.json"),
		log: () => {},
		agent: () => undefined,
		project: () => undefined,
		runAgent: async () => ({ runId: "r", conversationId: "c", status: "done" }),
		runPiopio: async () => "ses_1",
		changed: () => {},
		watchesChanged: () => {},
	});
	const asked: { title: string; tool: string; callId: string }[] = [];
	let answer = { approved: false, reason: "not now" } as { approved: boolean; reason?: string };
	const { tools, prompt } = collectTools([
		automationsExtension({ service, agents: () => [], project: () => undefined, confirm: async (request, callId) => (asked.push({ ...request, callId }), answer) }),
	]);
	expect(await prompt()).toContain("confirms it on a card first");
	const run = (name: string, callId: string, args: object) => tools.find((t) => t.name === name)!.execute(callId, args, undefined, undefined, {});
	const no = await run("automate", "c1", { name: "Weekly brief", when: "0 9 * * 1", prompt: "Write the weekly brief" });
	expect(no.isError).toBe(true);
	expect(JSON.stringify(no.content)).toContain("not now");
	expect(service.list()).toEqual([]);
	expect(asked[0]).toMatchObject({ tool: "automate", callId: "c1" });
	expect(asked[0]!.title).toContain("Weekly brief");
	answer = { approved: true };
	expect((await run("automate", "c2", { name: "Weekly brief", when: "0 9 * * 1", prompt: "Write the weekly brief" })).isError).toBeUndefined();
	const [made] = service.list();
	expect(made!.name).toBe("Weekly brief");
	// The card named the automation that was made.
	expect(asked[1]!.title).toContain(made!.id);
	answer = { approved: false };
	await run("change_automation", "c3", { id: made!.id, when: "0 10 * * 1" });
	await run("cancel_automation", "c4", { id: made!.id });
	expect(service.list().map((a) => [a.id, a.cron])).toEqual([[made!.id, "0 9 * * 1"]]);
	expect(asked.map((a) => a.tool)).toEqual(["automate", "automate", "change_automation", "cancel_automation"]);
	answer = { approved: true };
	await run("cancel_automation", "c5", { id: made!.id });
	expect(service.list()).toEqual([]);
	// Without confirm (Build, a chat), it makes it at once and the card has Undo.
	const build = collectTools([automationsExtension({ service, agents: () => [], project: () => undefined })]);
	expect(await build.prompt()).toContain("card with Undo");
});

test("recall_memory reads About me and the project's NOTES.md, each with its source, and finds lines by words", async () => {
	const { tools } = collectTools([recallExtension({ aboutMe: async () => "- Lives in Madrid\n- Prefers tea", notes: () => ({ path: "/p/NOTES.md", text: "- Launch on March 3\n- Price is 9 EUR" }) })]);
	const recall = tools.find((t) => t.name === "recall_memory")!;
	const all = JSON.stringify((await recall.execute("r1", {}, undefined, undefined, {})).content);
	expect(all).toContain("About me");
	expect(all).toContain("/p/NOTES.md");
	expect(all).toContain("Prefers tea");
	const launch = JSON.stringify((await recall.execute("r2", { about: "when is the launch" }, undefined, undefined, {})).content);
	expect(launch).toContain("March 3");
	expect(launch).not.toContain("9 EUR");
	const notes = JSON.stringify((await recall.execute("r3", { from: "notes" }, undefined, undefined, {})).content);
	expect(notes).not.toContain("Madrid");
	expect(await recallText({}, "all")).toBe("There's no memory this conversation may read.");
});
