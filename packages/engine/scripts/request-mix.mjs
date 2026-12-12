#!/usr/bin/env node
// The token baseline (performance plan 2026-12, Wave 2): reads the usage ledger's `request_mix` rows and prints where
// model input goes. Numbers and tool names only; it reads, never writes.
//
//   node scripts/request-mix.mjs [--days 7] [--db <usage.db>]
//
// The db defaults to $PIOPIO_HOME/usage.db, else ~/Library/Application Support/Piopio/usage.db.
// Provider counts (new input, cache read/write, output) are what was billed. The category and tool shares are Piopio's
// estimates of what each request carried (about 4 characters a token): compare shares, not totals.
import { DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const days = Number(flag("days", "7"));
const home = process.env.PIOPIO_HOME ?? join(homedir(), "Library", "Application Support", "Piopio");
const db = new DatabaseSync(flag("db", join(home, "usage.db")), { readOnly: true });
const from = new Date(Date.now() - days * 86_400_000).toISOString();
const rows = db.prepare("SELECT * FROM request_mix WHERE at >= ? ORDER BY at").all(from).map((r) => ({ ...r, groups: JSON.parse(r.groups), tools: JSON.parse(r.tools) }));
db.close();

const n = (x) => Math.round(x).toLocaleString("en-US");
const pct = (part, whole) => (whole > 0 ? `${((100 * part) / whole).toFixed(1)}%` : "—");
const table = (head, lines) => {
	console.log(`| ${head.join(" | ")} |`);
	console.log(`|${head.map((_, i) => (i ? "---:" : "---")).join("|")}|`);
	for (const line of lines) console.log(`| ${line.join(" | ")} |`);
	console.log("");
};
const sum = (list, f) => list.reduce((s, r) => s + f(r), 0);

const turns = rows.filter((r) => r.purpose === "turn");
const sessions = new Set(turns.map((r) => r.source));
console.log(`# Request mix, last ${days} days\n`);
console.log(`${turns.length} conversation requests in ${sessions.size} conversations; ${rows.length - turns.length} utility requests.\n`);

console.log("## Provider counts by model (conversation requests)\n");
const byModel = Map.groupBy(turns, (r) => `${r.provider ?? "?"}/${r.model ?? "?"}`);
table(
	["Model", "Requests", "New input", "Cache read", "Cache write", "Output", "Cache-read share of input", "Known $"],
	[...byModel].map(([model, list]) => {
		const input = sum(list, (r) => r.input), read = sum(list, (r) => r.cache_read), write = sum(list, (r) => r.cache_write);
		return [model, list.length, n(input), n(read), n(write), n(sum(list, (r) => r.output)), pct(read, input + read + write), sum(list, (r) => r.usd ?? 0).toFixed(4)];
	}),
);

console.log("## What the requests carried, by category (estimated)\n");
const groups = new Map();
for (const r of turns) for (const [kind, tokens] of Object.entries(r.groups)) groups.set(kind, (groups.get(kind) ?? 0) + tokens);
const carried = [...groups.values()].reduce((s, x) => s + x, 0);
table(["Category", "Estimated tokens", "Share"], [...groups].sort((a, b) => b[1] - a[1]).map(([kind, tokens]) => [kind, n(tokens), pct(tokens, carried)]));

console.log("## Tool calls and results, by tool (estimated)\n");
const tools = new Map();
for (const r of turns) for (const [name, tokens] of Object.entries(r.tools)) tools.set(name, (tools.get(name) ?? 0) + tokens);
table(["Tool", "Estimated tokens", "Share of all carried"], [...tools].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([name, tokens]) => [name, n(tokens), pct(tokens, carried)]));

console.log("## Requests per conversation\n");
const perSession = [...Map.groupBy(turns, (r) => r.source).values()].map((list) => list.length).sort((a, b) => a - b);
const at = (q) => perSession[Math.min(perSession.length - 1, Math.floor(q * perSession.length))] ?? 0;
table(["p50", "p90", "max"], [[at(0.5), at(0.9), perSession.at(-1) ?? 0]]);

console.log("## Utility requests, by purpose\n");
const utility = Map.groupBy(rows.filter((r) => r.purpose !== "turn"), (r) => r.purpose);
// An empty answer ([] from follow-ups) is a couple of output tokens.
table(
	["Purpose", "Calls", "Input", "Output", "Answers of ≤ 3 tokens", "Known $"],
	[...utility].map(([purpose, list]) => [purpose, list.length, n(sum(list, (r) => r.input + r.cache_read + r.cache_write)), n(sum(list, (r) => r.output)), pct(list.filter((r) => r.output <= 3).length, list.length), sum(list, (r) => r.usd ?? 0).toFixed(4)]),
);
