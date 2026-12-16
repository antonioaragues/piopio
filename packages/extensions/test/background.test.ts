/** Background commands (docs/spec/05-build §9 TM4): the process manager. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { describeProcess, MAX_RUNNING, ProcessManager, shortCommand, startedText } from "../src/background.js";

const managers: ProcessManager[] = [];
const manager = () => {
	const m = new ProcessManager();
	managers.push(m);
	return m;
};
afterEach(async () => {
	for (const m of managers.splice(0)) await m.stopAll();
});
const cwd = () => mkdtempSync(join(tmpdir(), "piopio-bg-"));
const node = (script: string) => `node -e ${JSON.stringify(script)}`;

test("a dev server: started, its address found, its output read in pieces, stopped with what it started", async () => {
	const m = manager();
	const changes: string[] = [];
	m.onChange = (list) => changes.push(list.map((p) => `${p.id}:${p.status}:${p.urls.join(",")}`).join(" "));
	const cmd = node("console.log('\\u001b[32mready\\u001b[0m on http://0.0.0.0:5173/'); setInterval(() => console.log('tick'), 100)");
	const p = m.start(cmd, cmd, cwd(), { shell: "/bin/sh" });
	expect(p).toMatchObject({ id: expect.stringMatching(/^p1-[a-z0-9]{3}$/), status: "running" });
	const id = p.id;
	await m.settle(id, 3000);
	const first = m.output(id);
	expect(first.text).toContain("ready on http://0.0.0.0:5173/");
	expect(first.text).not.toContain("\u001b");
	expect(first.process.urls).toEqual(["http://localhost:5173/"]);
	expect(startedText(first.process, first.text)).toContain("It's serving http://localhost:5173/");
	await new Promise((r) => setTimeout(r, 350));
	const next = m.output(id);
	expect(next.text).toMatch(/^tick\n/);
	expect(next.text).not.toContain("ready");
	expect(m.output(id, { tail: 1 }).text).toBe("tick");
	// The app reads from a position of its own, without moving the agent's.
	expect(m.output(id, { since: 0, markRead: false }).text).toContain("ready");
	const stopped = await m.stop(id);
	expect(stopped).toMatchObject({ status: "stopped" });
	expect(changes.at(-1)).toBe(`${id}:stopped:http://localhost:5173/`);
});

test("a command that ends on its own reports its exit code", async () => {
	const m = manager();
	const { id } = m.start("exit 3", "echo bye; exit 3", cwd(), { shell: "/bin/sh" });
	for (let i = 0; i < 50 && m.get(id)!.status === "running"; i++) await new Promise((r) => setTimeout(r, 50));
	expect(m.get(id)).toMatchObject({ status: "exited", exitCode: 3 });
	expect(m.output(id).text).toBe("bye\n");
});

test("stopping one stops its children too; at most MAX_RUNNING at once", async () => {
	const m = manager();
	const { id } = m.start("parent", "sleep 30 & sleep 30 & wait", cwd(), { shell: "/bin/sh" });
	const p = await m.stop(id, 500);
	expect(p.status).toBe("stopped");
	for (let i = 0; i < MAX_RUNNING; i++) m.start("sleep", "sleep 30", cwd(), { shell: "/bin/sh" });
	expect(() => m.start("one more", "sleep 30", cwd(), { shell: "/bin/sh" })).toThrow(/already running/);
});

test("ids don't repeat when the session loads again: an old one is refused, not taken for another command", async () => {
	const before = manager().start("sleep", "sleep 30", cwd(), { shell: "/bin/sh" });
	const after = manager();
	const now = after.start("sleep", "sleep 30", cwd(), { shell: "/bin/sh" });
	expect(now.id).toMatch(/^p1-/);
	expect(now.id).not.toBe(before.id);
	expect(() => after.output(before.id)).toThrow(/from before this session last loaded.*This session's are: p1-/);
	await expect(after.stop("p1")).rejects.toThrow(/no background command p1\. It may be from before/);
});

test("its line names it by description and first command line, not the whole script", () => {
	const script = "cd receiver && cat > /tmp/demo.py <<'EOF'\nimport json\nprint(1)\nEOF\npython3 /tmp/demo.py";
	expect(shortCommand(script)).toBe("cd receiver && cat > /tmp/demo.py <<'EOF' …");
	expect(shortCommand(`echo ${"x".repeat(200)}`)).toHaveLength(80);
	const line = describeProcess({ id: "p2-abc", command: script, description: "Demo server", cwd: "/", status: "stopped", startedAt: "", urls: ["http://localhost:8766"] });
	expect(line).toBe("p2-abc · stopped · Demo server · cd receiver && cat > /tmp/demo.py <<'EOF' … · http://localhost:8766");
	expect(startedText({ id: "p2-abc", command: script, cwd: "/", status: "running", startedAt: "", urls: [] }, "")).not.toContain("import json");
});

test("wait: until a line comes, until it ends, or until the time is up, without losing what it printed", async () => {
	const m = manager();
	const { id } = m.start("server", node("setTimeout(() => console.log('booting'), 100); setTimeout(() => console.log('Listening on 8765'), 400); setInterval(() => {}, 1000)"), cwd(), { shell: "/bin/sh" });
	expect(await m.wait(id, { until: /listening/im, ms: 5000 })).toBe("matched");
	expect(m.output(id).text).toBe("booting\nListening on 8765\n");
	// Only what's new counts: the line already read doesn't match again.
	expect(await m.wait(id, { until: /listening/im, ms: 300 })).toBe("timeout");
	const aborted = new AbortController();
	setTimeout(() => aborted.abort(), 100);
	expect(await m.wait(id, { until: /never/, ms: 5000, signal: aborted.signal })).toBe("aborted");
	const short = m.start("short", "sleep 0.3; echo done", cwd(), { shell: "/bin/sh" });
	expect(await m.wait(short.id, { ms: 5000 })).toBe("ended");
	expect(m.output(short.id).text).toBe("done\n");
});
