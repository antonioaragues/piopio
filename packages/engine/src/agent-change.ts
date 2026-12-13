/**
 * What a save from an agent's Setup changed, as its History's line: "Changed quiet hours and monthly budget",
 * "Changed its instructions (+2 −1 lines)", "Changed its model to claude-haiku-5.5". Every save was "Edit the
 * definition" before, so History was a column of identical rows (ux-ui audit 2026-12-12).
 */
import type { AgentDefinition } from "@piopio/runtime";

/** Each part of the definition people change in Setup, by how Setup names it. Order is the order they're listed in. */
const PARTS: [string, (d: AgentDefinition) => unknown][] = [
	["its name", (d) => d.name],
	["what it's for", (d) => d.description],
	["its picture", (d) => d.avatar],
	["its model", (d) => d.models.default],
	["its background model", (d) => d.models.utility],
	["thinking", (d) => d.thinking],
	["its tools", (d) => d.tools],
	["its people", (d) => d.contacts],
	["where you reach it", (d) => d.channels],
	["who it accepts", (d) => d.acceptFrom],
	["shared memory", (d) => d.shareMemory],
	["its memory", (d) => d.memory],
	["quiet hours", (d) => d.policies?.quietHours],
	["time zone", (d) => d.timezone],
	["monthly budget", (d) => d.policies?.budgetUsdPerMonth],
	["messages a day", (d) => [d.policies?.maxOutboundPerDay, d.policies?.maxOutboundPerContactPerDay]],
	["urgent messages", (d) => d.policies?.urgentBypassesQuiet],
	["unknown senders", (d) => d.policies?.unknownSenders],
	["what asks first", (d) => d.policies?.requireApproval],
	["its schedules", (d) => [d.schedules, d.heartbeat, d.triggers]],
];

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** +added −removed lines between two texts (a multiset of lines, enough for a History line). */
function lineCounts(before: string, after: string): { added: number; removed: number } {
	const count = (text: string) => {
		const m = new Map<string, number>();
		for (const line of text.split("\n")) m.set(line, (m.get(line) ?? 0) + 1);
		return m;
	};
	const a = count(before);
	const b = count(after);
	let added = 0;
	let removed = 0;
	for (const [line, n] of b) added += Math.max(0, n - (a.get(line) ?? 0));
	for (const [line, n] of a) removed += Math.max(0, n - (b.get(line) ?? 0));
	return { added, removed };
}

/** The History line for a save: what changed, by Setup's names. */
export function describeAgentChange(before: { definition: AgentDefinition; instructions: string } | undefined, after: { definition: AgentDefinition; instructions: string }): string {
	if (!before) return "Edit the definition";
	const changed = PARTS.filter(([, get]) => !same(get(before.definition), get(after.definition))).map(([label]) => label);
	const instructions = before.instructions.trim() !== after.instructions.trim();
	if (instructions) changed.push("its instructions");
	if (changed.length === 0) {
		// Something outside what Setup shows (a field written by hand).
		return same(before.definition, after.definition) ? "Saved without changes" : "Edit the definition";
	}
	if (changed.length === 1) {
		const [only] = changed;
		if (only === "its name") return `Renamed to “${after.definition.name}”`;
		if (only === "its model") return `Changed its model to ${after.definition.models.default.split(/[/:]/).pop()}`;
		if (only === "its instructions") {
			const { added, removed } = lineCounts(before.instructions.trim(), after.instructions.trim());
			return `Changed its instructions (+${added} −${removed} line${added + removed === 1 ? "" : "s"})`;
		}
	}
	const shown = changed.length > 3 ? [...changed.slice(0, 2), `${changed.length - 2} more`] : changed;
	return `Changed ${shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`}`;
}
