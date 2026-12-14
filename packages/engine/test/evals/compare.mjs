// Summarize one report at a time to keep builds and prompt revisions separate.
import { readFileSync } from "node:fs";

function median(values) {
	if (!values.length || !values.every(Number.isFinite)) return "—";
	values.sort((a, b) => a - b);
	const mid = Math.floor(values.length / 2);
	return (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2;
}

if (!process.argv[2]) throw new Error("Usage: node compare.mjs results/*.json");
for (const path of process.argv.slice(2)) {
	const report = JSON.parse(readFileSync(path, "utf8"));
	console.log("\n### %s (%s)\n", path, report.commit);
	for (const { runner, why } of report.notRun ?? []) console.log(`Skipped ${runner} — ${why}\n`);
	console.log("| Task | Runner | Passed/run | Skipped | Median s ✓ | Input ✓ | Output ✓ | Cache read ✓ | Cache write ✓ | USD/success incl. failures |");
	console.log("|---|---|---|---|---|---|---|---|---|---|");
	for (const rows of Map.groupBy(report.results, r => JSON.stringify([r.scenario, r.runner])).values()) {
		const runs = rows.filter(r => !r.skipped);
		const ok = runs.filter(r => r.pass);
		const tokens = ["input", "output", "cacheRead", "cacheWrite"].map(k => median(ok.map(r => r.tokens?.[k])));
		const cost = runs.reduce((sum, r) => sum + r.costUsd, 0);
		const usd = ok.length && cost > 0 ? (cost / ok.length).toFixed(4) : "—";
		console.log("| " + [rows[0].scenario, rows[0].runner, ok.length + "/" + runs.length, rows.length - runs.length,
			median(ok.map(r => r.seconds)), ...tokens, usd].join(" | ") + " |");
	}
}
