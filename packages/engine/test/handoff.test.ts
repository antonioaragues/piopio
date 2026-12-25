/**
 * A conversation changes from one coding agent to another (docs/spec/61 §5): the brief the new one starts from, and
 * looking up what the brief leaves out. The brief on made-up parts first, then the pretend Codex and Claude Code.
 */
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Snapshot } from "@piopio/protocol";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { earlierParts, handoffBrief } from "../src/runtimes/handoff.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

describe("the brief", () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-brief-"));
	let n = 0;
	const part = (messages: unknown[], more: object = {}) => {
		const agentFile = join(dir, `${++n}.json`);
		writeFileSync(agentFile, JSON.stringify({ version: 1, messages, ...more }));
		return { agentFile };
	};
	const user = (content: string) => ({ role: "user", content, timestamp: 1_800_000_000_000 });
	const says = (text: string) => ({ role: "assistant", content: [{ type: "text", text }], timestamp: 1_800_000_000_000 });
	const calls = (id: string, name: string, args: object) => ({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], timestamp: 1_800_000_000_000 });
	const result = (id: string, text: string, isError = false) => ({ role: "toolResult", toolCallId: id, toolName: "bash", content: [{ type: "text", text }], isError, timestamp: 1_800_000_000_000 });

	test("the user's words, the plan, the files, the commands, and what was cut", () => {
		const text = handoffBrief(
			[
				part(
					[user("Add a CSV export.\nDon't touch the API."), calls("c1", "bash", { command: "pnpm test csv" }), result("c1", "1 of 6 failed", true), says("Quotes aren't escaped."), calls("c2", "bash", { command: "pnpm publish" })],
					{ todos: [{ text: "Button", status: "done" }, { text: "Escape quotes", status: "in_progress" }] },
				),
			],
			"Codex",
			[{ path: "csv.ts", status: "added", added: 40, removed: 0 }],
		);
		expect(text).toContain("Codex ran this conversation until now");
		expect(text).toContain("#1\n> Add a CSV export.\n> Don't touch the API.");
		expect(text).toContain("- [x] Button\n- [ ] Escape quotes (in progress)");
		expect(text).toContain("- csv.ts (added, +40 −0)");
		expect(text).toContain("- `pnpm test csv` failed: 1 of 6 failed");
		expect(text).toMatch(/## Where it stopped\n\n- bash .*pnpm publish.* was cut, and nobody knows if it finished/);
		expect(text).toContain("Assistant #4:\nQuotes aren't escaped.");
	});

	test("a long conversation keeps the first message and the latest, and says which are missing", () => {
		const parts = [part(Array.from({ length: 60 }, (_, i) => [user(`request ${i} ${"x".repeat(1000)}`), says(`answer ${i}`)]).flat())];
		const text = handoffBrief(parts, "Codex");
		expect(text).toContain("> request 0 ");
		expect(text).toContain("> request 59 ");
		expect(text).toMatch(/\[\d+ of the user's messages left out, #3 to #\d+/);
		expect(text.length).toBeLessThan(45_000);
		expect(earlierParts(parts)).toHaveLength(120);
		expect(text).not.toContain("## Files that changed");
	});

	test("a finished to-do list isn't handed over, an unanswered message is, and a broken file doesn't stop it", () => {
		const broken = join(dir, "broken.json");
		writeFileSync(broken, "{");
		const text = handoffBrief([{ agentFile: broken }, part([calls("t", "todo", { items: [{ text: "Done", status: "done" }] }), user("and now?")])], "Codex");
		expect(text).not.toContain("## The to-do list");
		expect(text).toContain("The user's last message (#2) got no answer.");
	});
});

describe("between coding agents", () => {
	type Ctx = { home: string; engine: Engine; client: TestClient };
	const open: Ctx[] = [];
	beforeAll(() => {
		process.env.PIOPIO_FAKE_ACP = "1";
		process.env.PIOPIO_FAKE_CLAUDE_CODE = "1";
	});
	const stop = async (ctx: Ctx) => {
		ctx.client.close();
		await ctx.engine.stop();
		open.splice(open.indexOf(ctx), 1);
	};
	afterEach(async () => {
		for (const ctx of [...open]) await stop(ctx);
	});
	async function start(home = mkdtempSync(join(tmpdir(), "piopio-handoff-"))): Promise<Ctx> {
		const paths = enginePaths(home);
		const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, allowPrivateFetch: true, log: () => {} });
		await engine.listen();
		const client = await TestClient.connect(paths.socket);
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
		const ctx = { home, engine, client };
		open.push(ctx);
		return ctx;
	}
	const CODEX = { provider: "codex-cli", id: "gpt-6.2-sol" };
	const CLAUDE = { provider: "claude-code", id: "opus" };
	const FAUX = { provider: "faux", id: "faux-1" };
	const snapshot = (a: Ctx, ref: unknown): Promise<Snapshot> => a.client.call("sessions.open", { ref });
	async function turn(a: Ctx, ref: unknown, text: string): Promise<Snapshot> {
		await a.client.call("sessions.submit", { ref, input: { text } });
		for (let i = 0; i < 150; i++) {
			const s = await snapshot(a, ref);
			const at = s.items.findLastIndex((x) => x.kind === "user" && x.text === text);
			if (at >= 0 && s.state.status === "idle" && s.items.slice(at).some((x) => x.kind === "assistant" && x.parts.length)) return s;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`No answer to ${text}`);
	}
	const answer = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "assistant" ? [i.parts.map((p) => p.text).join("")] : [])).at(-1)!;
	const switches = (s: Snapshot) => s.items.flatMap((i) => (i.kind === "system" && i.id.startsWith("switch:") ? [i.text.split(" · ")[0]] : []));

	test("Codex to Claude Code: it knows the plan and the files, looks up a tool's result, and Piopio's agent can too", { timeout: 60_000 }, async () => {
		const a = await start();
		const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-handoff-project-")));
		writeFileSync(join(folder, "package.json"), "{}");
		const { project } = await a.client.call("projects.add", { path: folder });
		await a.client.call("projects.configure", { id: project.id, network: "open" });
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, model: CODEX });
		await a.client.call("sessions.configure", { ref, approvalMode: "auto_edit" });
		await turn(a, ref, "plan: Add the button | Escape quotes");
		await turn(a, ref, "write: csv.ts | export const csv = 1;");

		await a.client.call("sessions.configure", { ref, model: CLAUDE });
		expect((await snapshot(a, ref)).state).toMatchObject({ model: CLAUDE, handoff: { from: CODEX } });
		let snap = await turn(a, ref, "go on");
		const brief = answer(snap);
		expect(brief).toContain("Codex ran this conversation until now");
		expect(brief).toContain("> plan: Add the button | Escape quotes");
		expect(brief).toContain("- [ ] Add the button (in progress)");
		expect(brief).toMatch(/- csv\.ts \(added, \+1 −0\)/);
		expect(switches(snap)).toEqual(["Now running in Claude Code"]);

		snap = await turn(a, ref, 'call: search_this_conversation | {"query":"Escape quotes"}');
		const lookup = snap.items.findLast((i) => i.kind === "tool");
		expect(lookup).toMatchObject({ tool: "search_this_conversation", status: "done", output: expect.stringContaining("#1 User") });

		// Back to Codex, and after a restart: every part is still there, in order.
		await a.client.call("sessions.configure", { ref, model: CODEX });
		snap = await turn(a, ref, "and back");
		expect(answer(snap)).toContain("Claude Code ran this conversation until now");
		expect(switches(snap)).toEqual(["Now running in Claude Code", "Now running in Codex"]);
		await stop(a);
		const b = await start(a.home);
		expect(switches(await snapshot(b, ref))).toEqual(["Now running in Claude Code", "Now running in Codex"]);
	});

	test("changing your mind before you write: back is an undo, and a third agent still gets the brief", { timeout: 60_000 }, async () => {
		const a = await start();
		const { ref } = await a.client.call("sessions.create", { kind: "thread", model: CODEX });
		await turn(a, ref, "hello codex");
		await a.client.call("sessions.configure", { ref, model: CLAUDE });
		await a.client.call("sessions.configure", { ref, model: CODEX });
		let snap = await snapshot(a, ref);
		expect(switches(snap)).toEqual([]);
		expect(snap.state.handoff).toBeUndefined();

		await a.client.call("sessions.configure", { ref, model: CLAUDE });
		await a.client.call("sessions.configure", { ref, model: FAUX });
		snap = await turn(a, ref, "hello piopio");
		expect(switches(snap)).toEqual(["Now running on Piopio's agent"]);
		expect(answer(snap)).toContain("> hello codex");
	});
});
