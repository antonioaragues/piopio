import { SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, test } from "vitest";
import { childrenIndex } from "../src/runtimes/build.js";

type E = { id: string; parentId: string | null; timestamp: string };
const user = (text: string) => ({ role: "user" as const, content: text, timestamp: Date.now() });
const assistant = (text: string) => ({ role: "assistant", content: [{ type: "text", text }], api: "faux", provider: "faux", model: "faux", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() }) as never;

test("childrenIndex gives what pi's getChildren and getTree give, on a branched session", () => {
	const sm = SessionManager.inMemory("/tmp");
	const first = sm.appendMessage(user("one"));
	sm.appendMessage(assistant("1"));
	const fork = sm.appendModelChange("faux", "other"); // a note between versions
	sm.appendMessage(user("two"));
	sm.appendMessage(assistant("2"));
	sm.branch(fork);
	sm.appendMessage(user("two, edited"));
	sm.appendMessage(assistant("2b"));
	sm.branch(first);
	sm.appendMessage(assistant("1, retried"));

	const entries = sm.getEntries() as unknown as E[];
	const children = childrenIndex(entries);
	for (const e of entries) expect(children(e.id).map((c) => c.id)).toEqual((sm.getChildren(e.id) as unknown as E[]).map((c) => c.id));
	expect(children(null).map((e) => e.id)).toEqual(sm.getTree().map((n) => n.entry.id));
	expect(children(fork)).toHaveLength(2);
});

test("childrenIndex: orphans are roots and stay under their missing parent; nothing is its own child", () => {
	const at = "2026-12-12T10:00:00.000Z";
	const entries: E[] = [
		{ id: "a", parentId: null, timestamp: at },
		{ id: "b", parentId: "a", timestamp: at },
		{ id: "o", parentId: "gone", timestamp: at },
		{ id: "s", parentId: "s", timestamp: at },
	];
	const children = childrenIndex(entries);
	expect(children(null).map((e) => e.id)).toEqual(["a", "o", "s"]);
	expect(children("gone").map((e) => e.id)).toEqual(["o"]);
	expect(children("s")).toEqual([]);
	expect(children("b")).toEqual([]);
});

test("childrenIndex stays linear: every lookup on a 20,000-entry session in well under a second", () => {
	const at = "2026-12-12T10:00:00.000Z";
	const entries: E[] = Array.from({ length: 20_000 }, (_, i) => ({ id: `e${i}`, parentId: i ? `e${i - 1}` : null, timestamp: at }));
	const started = performance.now();
	const children = childrenIndex(entries);
	for (const e of entries) children(e.id);
	expect(performance.now() - started).toBeLessThan(500);
});
