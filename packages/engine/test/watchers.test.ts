import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Watch } from "@piopio/runtime";
import { expect, test } from "vitest";
import { AgentWatchers, matches } from "../src/watchers.js";

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 500)}`);
		await new Promise((r) => setTimeout(r, 50));
	}
}


test("mail watches (automations, docs/spec/27 §5): new messages from someone or about something, each once", async () => {
	const dir = mkdtempSync(join(tmpdir(), "piopio-mail-"));
	const watch: Watch = { id: "w1", on: "email", prompt: "Summarize it", from: "bank", createdAt: "2026-11-10T08:00:00Z", by: "owner" };
	const inbox = [
		{ id: "m0", subject: "Old", from: "My Bank <alerts@bank.es>", to: [], received: "2026-11-10T07:00:00Z", preview: "before the routine" },
		{ id: "m1", subject: "Your statement", from: "My Bank <alerts@bank.es>", to: [], received: "2026-11-10T09:00:00Z", preview: "ready" },
		{ id: "m2", subject: "Lunch?", from: "ana@example.com", to: [], received: "2026-11-10T09:30:00Z", preview: "hi" },
	];
	const fired: { key: string; happened: string }[] = [];
	const watchers = new AgentWatchers({
		watches: async () => [{ agentId: "agt_x", watches: [watch] }],
		fire: async (_a, _w, happened, key) => void fired.push({ key, happened }),
		mail: () => [{ name: "Outlook", search: async () => inbox }],
		stateFile: join(dir, "watchers.json"),
		log: () => {},
		mailEveryMs: 60,
	});
	await watchers.sync();
	await until(() => fired, (f) => f.length >= 1);
	await new Promise((r) => setTimeout(r, 200));
	watchers.stop();
	expect(fired.map((f) => f.key)).toEqual(["mail:m1"]);
	expect(fired[0]!.happened).toContain("Subject: Your statement");
	expect(matches({ from: "Ana <ana@example.com>", subject: "Invoice 12" }, { subject: "invoice" })).toBe(true);
	expect(matches({ from: "Ana", subject: "Invoice" }, { from: "bank", subject: "invoice" })).toBe(false);
});

// Security audit 2026-12-11, M-13: a routine's runs would learn a credential folder's file names and changes.
test("a folder routine can't watch a credential folder; another folder in the home folder it can", async () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-home-")));
	mkdirSync(join(home, ".aws"));
	mkdirSync(join(home, "Invoices"));
	const saved = process.env.HOME;
	process.env.HOME = home;
	const logs: string[] = [];
	const fired: string[] = [];
	const watches: Watch[] = [
		{ id: "w_aws", on: "folder", folder: "~/.aws", prompt: "Look", createdAt: "2026-12-12T08:00:00Z", by: "owner" },
		{ id: "w_inv", on: "folder", folder: "~/Invoices", prompt: "Look", createdAt: "2026-12-12T08:00:00Z", by: "owner" },
	];
	const watchers = new AgentWatchers({
		watches: async () => [{ agentId: "agt_x", watches }],
		fire: async (_a, w, happened) => void fired.push(`${w}: ${happened}`),
		mail: () => [],
		stateFile: join(home, "watchers.json"),
		log: (line) => void logs.push(line),
		settleMs: 50,
	});
	try {
		await watchers.sync();
		writeFileSync(join(home, ".aws", "credentials"), "secret");
		writeFileSync(join(home, "Invoices", "march.pdf"), "pdf");
		await until(() => fired, (f) => f.length >= 1);
		await new Promise((r) => setTimeout(r, 300));
		expect(fired).toEqual([`w_inv: A file appeared in ${join(home, "Invoices")}: ${join(home, "Invoices", "march.pdf")}`]);
		expect(logs).toContain(`Routine w_aws: ${join(home, ".aws")} holds ~/.aws, which routines can't watch.`);
	} finally {
		watchers.stop();
		process.env.HOME = saved;
	}
});
