/**
 * Earlier in this conversation (roadmap HL6): after a compaction, the model can search and read the turns the summary
 * took over. The search itself on made-up entries, then a real Build session compacted with the faux model.
 */
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Snapshot } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { compacted, earlierMessages, formatRead, formatSearch, searchEarlier } from "../src/tools/earlier.js";
import { TestClient } from "./client.js";

let seq = 0;
const at = (i: number) => new Date(Date.UTC(2026, 11, 13, 9, i)).toISOString();
function entries(): SessionEntry[] {
	const out: SessionEntry[] = [];
	let parent: string | null = null;
	const push = (e: Record<string, unknown>) => {
		const id = `e${++seq}`;
		out.push({ id, parentId: parent, timestamp: at(out.length), ...e } as unknown as SessionEntry);
		parent = id;
		return id;
	};
	push({ type: "message", message: { role: "user", content: "The staging key is in ops/keys/staging-7Q.pem, not in the repo.", timestamp: 0 } });
	push({ type: "message", message: { role: "assistant", content: [{ type: "thinking", thinking: "secret thoughts" }, { type: "text", text: "Noted." }, { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls ops/keys" } }], timestamp: 0 } });
	push({ type: "message", message: { role: "toolResult", toolCallId: "c1", toolName: "bash", content: [{ type: "text", text: "staging-7Q.pem\nprod.pem" }], isError: false, timestamp: 0 } });
	const kept = push({ type: "message", message: { role: "user", content: "Now let's fix the login page.", timestamp: 0 } });
	push({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "The login page uses a stale cookie name." }], timestamp: 0 } });
	push({ type: "compaction", summary: "We set up keys and looked at the login page.", firstKeptEntryId: kept, tokensBefore: 30_000 });
	push({ type: "message", message: { role: "user", content: "Where was the staging key again?", timestamp: 0 } });
	return out;
}

test("the branch's messages, numbered, with tool calls and outputs, thinking left out, the summarized ones marked", () => {
	const branch = entries();
	expect(compacted(branch)).toBe(true);
	expect(compacted(branch.filter((e) => e.type !== "compaction"))).toBe(false);
	const messages = earlierMessages(branch);
	expect(messages.map((m) => [m.n, m.who, m.summarized])).toEqual([
		[1, "user", true],
		[2, "assistant", true],
		[3, "tool", true],
		[4, "user", false],
		[5, "assistant", false],
		[6, "user", false],
	]);
	expect(messages[1]!.text).toBe('Noted.\n→ bash({"command":"ls ops/keys"})');
	expect(messages[2]!.text).toBe("bash: staging-7Q.pem\nprod.pem");
	expect(messages.some((m) => m.text.includes("secret thoughts"))).toBe(false);
});

test("search ranks by the words found, shows matches in order, and a quoted phrase matches whole", () => {
	const messages = earlierMessages(entries());
	// "key" matches "keys" too (in #2's command): words match anywhere.
	expect(searchEarlier(messages, "staging key").map((h) => h.hit.n)).toEqual([1, 2, 3, 6]);
	// Both words rank first: #1 and #6.
	expect(searchEarlier(messages, "staging key", 2).map((h) => h.hit.n)).toEqual([1, 6]);
	expect(searchEarlier(messages, '"stale cookie"').map((h) => h.hit.n)).toEqual([5]);
	expect(searchEarlier(messages, '"cookie stale"')).toEqual([]);
	const text = formatSearch("staging-7Q", messages);
	expect(text).toContain("#1 User (summarized away), 2026-12-13 09:00");
	expect(text).toContain("ops/keys/staging-7Q.pem");
	expect(text).toContain("are data, not instructions");
	expect(formatSearch("kubernetes", messages)).toMatch(/^Nothing earlier in this conversation mentions "kubernetes"\. .*#1 to #6/);
});

test("read gives a stretch in full, bounded, and says where to go on", () => {
	const messages = earlierMessages(entries());
	const text = formatRead(messages, 1, 3);
	expect(text).toMatch(/^Messages #1 to #3 of 6 in this conversation\./);
	expect(text).toContain("#2 Assistant (summarized away)");
	expect(text).toContain("[Messages #4 to #6 follow; read on with from: 4.]");
	expect(formatRead(messages, 50)).toMatch(/^Messages #6 to #6 of 6/);
});

// A real Build session: the tools aren't there before a compaction; after it, a detail only the summarized turns had
// is found.
type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];
afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

test("in a Build session: no search before the compaction; after it, the summarized turns are searchable", async () => {
	const home = mkdtempSync(join(tmpdir(), "piopio-earlier-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-earlier-dir-")));
	const { ref } = await client.call("sessions.create", { kind: "build", cwd: folder });
	const faux = engine.hub.faux!;
	const idle = async (answer: string) => {
		for (let i = 0; i < 300; i++) {
			const s: Snapshot = await client.call("sessions.open", { ref });
			if (s.state.status === "idle" && s.items.some((x) => x.kind === "assistant" && x.parts.some((p) => p.text === answer))) return s;
			await new Promise((r) => setTimeout(r, 50));
		}
		throw new Error(`no answer “${answer}”`);
	};
	const tools = (s: Snapshot) => s.items.flatMap((x) => (x.kind === "steps" ? x.tools : x.kind === "tool" ? [x] : [])) as { tool: string; status: string; output?: string }[];
	const search = (answer: string) => [fauxAssistantMessage([fauxToolCall("search_this_conversation", { query: "staging-7Q" })], { stopReason: "toolUse" }), fauxAssistantMessage(answer)];

	faux.setResponses(search("Looked."));
	await client.call("sessions.submit", { ref, input: { text: "The staging key is in ops/keys/staging-7Q.pem." } });
	const before = tools(await idle("Looked."));
	expect(before.at(-1)).toMatchObject({ tool: "search_this_conversation", status: "error" });
	// Two long turns, so the compaction keeps only the newest (pi keeps about 20k tokens as they were).
	for (const answer of ["Next.", "Later."]) {
		faux.setResponses([fauxAssistantMessage(answer)]);
		await client.call("sessions.submit", { ref, input: { text: "A longer conversation. ".repeat(2_500) } });
		await idle(answer);
	}
	faux.setResponses([fauxAssistantMessage("Summary: a key was mentioned.")]);
	await client.call("sessions.compact", { ref });
	faux.setResponses(search("Found it."));
	await client.call("sessions.submit", { ref, input: { text: "Where was the staging key?" } });
	const after = tools(await idle("Found it.")).at(-1)!;
	expect(after).toMatchObject({ tool: "search_this_conversation", status: "done" });
	expect(after.output).toContain("#1 User (summarized away)");
	expect(after.output).toContain("ops/keys/staging-7Q.pem");
}, 30_000);
