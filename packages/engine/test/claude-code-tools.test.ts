import { expect, test } from "vitest";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { collectTools } from "../src/runtimes/claude-code-tools.js";
import { imagesExtension } from "../src/tools/images-tool.js";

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
