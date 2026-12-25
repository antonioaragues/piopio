/**
 * The coordinator's replay (docs/spec/61 §8): each message of test/replay/coordinator.json, with the requests and
 * threads open when it came, against what the engine tells the coordinator (`coordinatorPrompt`). What it does first
 * says what it chose: side_send follows up, request_add or side_start starts, anything else answers here. Real model,
 * so opt-in and paid (a few cents a run):
 *
 *   PIOPIO_REPLAY=coordinator OPENROUTER_API_KEY=… pnpm vitest run test/coordinator-replay.test.ts
 *
 * The set isn't in git (it's the owner's real messages); without it this skips. Each case:
 *
 *   { "id": "…", "message": "…", "expect": "answer" | "start" | "split" | "follow", "to"?: "<thread id>", "pieces"?: 2,
 *     "requests": [{ "id": "r1", "words": "…", "threads": [{ "id": "t1", "title": "…", "state": "working" }] }] }
 *
 * PIOPIO_REPLAY_MODELS picks OpenRouter models (comma-separated; default: the default chat model). Results go to
 * test/replay/results/coordinator-<date>-<model>.json. The worst mistake is a follow-up sent to the wrong thread: the
 * work goes to the wrong place.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage, Tool } from "@earendil-works/pi-ai";
import type { CoordinatorRequest } from "@piopio/protocol";
import { Type } from "typebox";
import { expect, test } from "vitest";
import { DEFAULT_MODEL } from "../src/models.js";
import { coordinatorPrompt } from "../src/tools/coordinator.js";

type Thread = { id: string; title: string; state: string };
type Case = { id: string; message: string; expect: "answer" | "start" | "split" | "follow"; to?: string; pieces?: number; requests: { id: string; words: string; threads: Thread[] }[]; note?: string };
type Choice = { got: Case["expect"]; to?: string; pieces: number };

const file = join(__dirname, "replay", "coordinator.json");
const set = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { cases: Case[] }) : undefined;
const on = Boolean(set) && process.env.PIOPIO_REPLAY === "coordinator" && Boolean(process.env.OPENROUTER_API_KEY);

const tool = (name: string, description: string, parameters: object): Tool => ({ name, description, parameters }) as Tool;
const TOOLS: Tool[] = [
	tool("request_add", "Record something the user asked for in their latest message, so threads can start for it. Returns the request's id.", Type.Object({ words: Type.String() })),
	tool("request_update", "Close a request, open it again when the user asks, or add a decision the user made about it.", Type.Object({ id: Type.String(), state: Type.Optional(Type.String()), decision: Type.Optional(Type.String()) })),
	tool("side_start", "Start a thread for an open request.", Type.Object({ title: Type.String(), brief: Type.String(), request: Type.String() })),
	tool("side_send", "Write to one of this conversation's threads: a follow-up, a correction, more context.", Type.Object({ id: Type.String(), message: Type.String() })),
	tool("side_read", "Read a thread: its state, branch, changed files and last answer.", Type.Object({ id: Type.String() })),
	tool("tell_user", "Write to the user: a result, a decision to make, a change of plan, or the answer to their message.", Type.Object({ message: Type.String() })),
	tool("read", "Read a file of the project.", Type.Object({ path: Type.String() })),
	tool("bash", "Run a shell command in the project.", Type.Object({ command: Type.String() })),
];

/** What its first answer chose, from its calls. */
export function choice(reply: AssistantMessage): Choice {
	const calls = reply.content.filter((b) => b.type === "toolCall") as { name: string; arguments?: { id?: string } }[];
	const sends = calls.filter((c) => c.name === "side_send");
	const pieces = Math.max(calls.filter((c) => c.name === "request_add").length, calls.filter((c) => c.name === "side_start").length);
	if (sends.length + pieces > 1) return { got: "split", pieces: sends.length + pieces };
	if (sends.length) return { got: "follow", to: sends[0]!.arguments?.id ?? "", pieces: 1 };
	return { got: pieces ? "start" : "answer", pieces };
}

test("a first answer's calls say what it chose", () => {
	const reply = (...calls: [string, object][]) => ({ content: calls.map(([name, args]) => ({ type: "toolCall", id: name, name, arguments: args })) }) as unknown as AssistantMessage;
	expect(choice(reply(["read", { path: "a" }])).got).toBe("answer");
	expect(choice(reply(["side_send", { id: "t1" }]))).toEqual({ got: "follow", to: "t1", pieces: 1 });
	expect(choice(reply(["request_add", { words: "a" }])).got).toBe("start");
	expect(choice(reply(["request_add", { words: "a" }], ["request_add", { words: "b" }]))).toMatchObject({ got: "split", pieces: 2 });
});

test.skipIf(!on)("coordinator replay (61 §8)", async () => {
	const models = (process.env.PIOPIO_REPLAY_MODELS ?? DEFAULT_MODEL.id).split(",").map((s) => s.trim()).filter(Boolean);
	const rt = await ModelRuntime.create({ modelsPath: null, refreshOnCreate: false });
	for (const id of models) {
		const model = rt.getModel("openrouter", id);
		if (!model) throw new Error(`No OpenRouter model ${id} in pi's catalog`);
		const results: (Case & Choice & { right: boolean; costUsd: number })[] = [];
		const failed: { id: string; error?: string }[] = [];
		const queue = [...set!.cases];
		// Four at a time: quick, and gentle with the provider.
		await Promise.all(
			Array.from({ length: 4 }, async () => {
				for (let c = queue.shift(); c; c = queue.shift()) {
					const requests = c.requests.map((r): CoordinatorRequest => ({ id: r.id, words: r.words, at: new Date().toISOString(), state: "open", threads: r.threads.map((t) => t.id), decisions: [] }));
					const systemPrompt = `You are Piopio, an AI assistant working with the user in their project on their Mac.\n\n${coordinatorPrompt(requests, c.requests.flatMap((r) => r.threads), false)}`;
					const reply = await rt.complete(model, { systemPrompt, messages: [{ role: "user", content: c.message, timestamp: Date.now() }], tools: TOOLS }, { apiKey: process.env.OPENROUTER_API_KEY!, maxTokens: 2000 } as never);
					if (reply.stopReason === "error" || !reply.content.length) {
						failed.push({ id: c.id, error: (reply as { errorMessage?: string }).errorMessage });
						continue;
					}
					const got = choice(reply);
					const right = got.got === c.expect && (c.expect !== "follow" || got.to === c.to) && (c.expect !== "split" || !c.pieces || got.pieces === c.pieces);
					results.push({ ...c, ...got, ...(got.to ? { sentTo: got.to, to: c.to } : {}), right, costUsd: reply.usage?.cost?.total ?? 0 });
				}
			}),
		);
		const summary = {
			at: new Date().toISOString(),
			model: id,
			right: `${results.filter((r) => r.right).length}/${results.length}`,
			needlessThreads: results.filter((r) => ["answer", "follow"].includes(r.expect) && ["start", "split"].includes(r.got)).length,
			wrongThread: results.filter((r) => r.expect === "follow" && r.got === "follow" && !r.right).length,
			costUsd: Number(results.reduce((s, r) => s + r.costUsd, 0).toFixed(4)),
			failed,
		};
		const dir = join(__dirname, "replay", "results");
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, `coordinator-${summary.at.slice(0, 10)}-${id.split("/").pop()}.json`), `${JSON.stringify({ ...summary, results }, null, "\t")}\n`);
		console.log(summary);
		expect(results.length + failed.length).toBe(set!.cases.length);
	}
}, 600_000);
