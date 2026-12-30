/**
 * The brief (docs/spec/56 SF7): `job.md`, written by the Specify station as its answer and saved by the engine (the
 * station itself is Read only). Its "Done when" part holds the numbered requirements the job is checked against:
 *
 *   ## Done when
 *   1. **critical** Receipts show the dark theme. Check: `pnpm vitest run test/receipts.test.ts -t "dark"`
 *   2. The old export still works (**keeps working**). Check: `pnpm vitest run test/export.test.ts`
 *   3. The settings page reads well. Check: look at Settings › Appearance
 *
 * In Bug fixer one requirement is the bug itself, marked (**reproduces**): its command is the test Reproduce writes,
 * which has to fail before the fix (SF8).
 *
 * In Test writer each requirement is marked (**covers** `<commit>`): its test is for code that commit brought, so it has to
 * fail on the code from before it, not on the job's base (SF47).
 *
 * A requirement's check is a command when it's in backticks after "Check:"; anything else is a check the engine can't
 * run, so a critical one stays unverified until CI or you cover it (SF9, SF30).
 */

export type Requirement = {
	n: number;
	text: string;
	critical: boolean;
	/** It only has to stay true: its test may pass on the base (SF9). */
	keepsWorking: boolean;
	/** The bug itself: its command is the test that fails before the fix (SF8). */
	reproduces?: boolean;
	/** The commit whose behavior its test covers (SF47). */
	covers?: string;
	/** The command that checks it, when there is one. */
	command?: string;
	/** How it's checked, in words (the command, or "look at Settings › Appearance"). */
	how: string;
};

export type Brief = {
	text: string;
	requirements: Requirement[];
	/** Specify couldn't write requirements: the question to ask (SF6's needs clarifying). */
	needsClarifying?: string;
	/** Proposed short answers for `needsClarifying`, when Specify offered any. */
	clarifyOptions?: string[];
	/** Specify found more than one job: the parts (SF6's split). */
	split?: string[];
};

/** Splits a clarifying question from optional bulleted/numbered proposed answers below it. */
export function parseClarify(raw: string): { question: string; options?: string[] } {
	const lines = raw.trim().split(/\r?\n/);
	const question: string[] = [];
	const options: string[] = [];
	const after: string[] = [];
	const bullet = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;
	let inOptions = false;
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		if (/^options?:?$/i.test(trimmed)) {
			inOptions = true;
			continue;
		}
		const m = bullet.exec(line);
		if (m && (question.length > 0 || inOptions)) {
			inOptions = true;
			const opt = m[1]!.trim();
			if (opt) options.push(opt);
			continue;
		}
		// Prose after the options ("If neither, say how long") still belongs to the question.
		if (!inOptions) question.push(trimmed);
		else after.push(trimmed);
	}
	const q = [...question, ...after].join("\n").trim() || raw.trim();
	return { question: q, ...(options.length ? { options } : {}) };
}

/** A part of the brief by its heading ("## Done when"), without the heading. */
export function part(text: string, heading: RegExp): string | undefined {
	const lines = text.split(/\r?\n/);
	const at = lines.findIndex((l) => /^#{1,3}\s/.test(l) && heading.test(l.replace(/^#+\s*/, "")));
	if (at < 0) return undefined;
	const end = lines.findIndex((l, i) => i > at && /^#{1,3}\s/.test(l));
	return lines.slice(at + 1, end < 0 ? undefined : end).join("\n").trim();
}

/** The command a check names. A file named in a sentence ("read the diff of `src/cart.ts`") is something to look at. */
function commandIn(how: string): string | undefined {
	const m = /^([^`]*)`([^`]+)`/.exec(how);
	const command = m?.[2]!.trim();
	if (!command || (/\w/.test(m![1]!) && !/\b(run|runs|running|with)[\s:]*$/i.test(m![1]!) && /^[^\s]+\.\w+$/.test(command))) return undefined;
	return command;
}

export function parseBrief(raw: string): Brief {
	const text = raw.trim();
	const requirements: Requirement[] = [];
	const done = part(text, /^done when/i);
	if (done) {
		for (const line of done.split(/\r?\n/)) {
			const m = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
			if (!m) {
				// A wrapped line belongs to the requirement above it.
				const last = requirements.at(-1);
				if (last && line.trim()) last.text = `${last.text} ${line.trim()}`;
				continue;
			}
			requirements.push({ n: Number(m[1]), text: m[2]!.trim(), critical: false, keepsWorking: false, how: "" });
		}
		for (const r of requirements) {
			r.critical = /\*\*critical\*\*|\bcritical\b/i.test(r.text);
			r.keepsWorking = /keeps working/i.test(r.text);
			if (/\*\*reproduces\*\*/i.test(r.text)) r.reproduces = true;
			const covers = /\*\*covers\*\*\s*`?([0-9a-f]{7,40})\b/i.exec(r.text)?.[1];
			if (covers) r.covers = covers;
			const check = /\bcheck(?:ed)?(?: by| with)?:\s*(.*)$/i.exec(r.text);
			const command = check ? commandIn(check[1]!) : undefined;
			if (command) r.command = command;
			r.how = command ?? check?.[1]?.trim() ?? "not said";
		}
	}
	const clarifyRaw = part(text, /^needs clarifying/i);
	const clarify = clarifyRaw ? parseClarify(clarifyRaw) : undefined;
	const split = part(text, /^split/i);
	return {
		text,
		requirements,
		...(clarify ? { needsClarifying: clarify.question, ...(clarify.options ? { clarifyOptions: clarify.options } : {}) } : {}),
		...(split ? { split: listed(split) } : {}),
	};
}

/**
 * A brief you edited, with the quotes and dashes in its commands as a shell reads them: macOS turns ' and -- into ’ and
 * — while you type, and the command then fails. What the brief's commands already had before (`was`) stays.
 */
export function straightCommands(text: string, was = ""): string {
	const had = (was.match(/`[^`\n]+`/g) ?? []).join("");
	const plain: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "—": "--" };
	return text.replace(/`[^`\n]+`/g, (command) => command.replace(/[‘’“”—]/g, (c) => (had.includes(c) ? c : plain[c]!)));
}

/** A list's lines without their marks. */
export const listed = (text: string) =>
	text
		.split(/\r?\n/)
		.map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim())
		.filter(Boolean);

/**
 * The requirement whose test reproduces the bug (SF8): the one marked so, or else the first with a command that isn't
 * only kept working, critical ones first. Nothing when no command can show it.
 */
export function reproductionOf(brief: Brief): (Requirement & { command: string }) | undefined {
	const can = brief.requirements.filter((r): r is Requirement & { command: string } => !!r.command && !r.keepsWorking);
	return can.find((r) => r.reproduces) ?? can.find((r) => r.critical) ?? can[0];
}

/** What Triage says about an item (SF3): its last line is the verdict, and before it the question, the parts or why. */
export type Triage = { verdict: "accept" | "ask" | "split" | "decline"; why: string; question?: string; parts?: string[] };

/**
 * Triage's answer, or nothing when it gave no usable verdict (none at all, ask without a question, split without two
 * parts): the item then goes on to Specify, whose brief you read anyway.
 */
export function parseTriage(raw: string): Triage | undefined {
	const text = raw.trim();
	const verdict = /verdict:\s*\**\s*(accept|ask|split|decline)\b[\s*.]*$/i.exec(text)?.[1]?.toLowerCase() as Triage["verdict"] | undefined;
	if (!verdict) return undefined;
	const before = text.replace(/\n?[^\n]*$/, "").trim();
	const question = part(before, /^(question|needs clarifying)/i);
	const parts = part(before, /^split/i);
	const why = before.replace(/^#{1,3}\s.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 300);
	if (verdict === "ask") return question ? { verdict, why, question } : undefined;
	if (verdict === "split") {
		const list = parts ? listed(parts) : [];
		return list.length > 1 ? { verdict, why, parts: list } : undefined;
	}
	return { verdict, why };
}

/** Whether a Research that gathers found nothing worth doing (SF47), and why. */
export function nothingToDo(raw: string): string | undefined {
	const text = raw.trim();
	if (!/verdict:\s*\**\s*nothing to do[\s*.]*$/i.test(text)) return undefined;
	return firstLine(text.replace(/\n?[^\n]*$/, "").trim()) || "it found nothing worth doing";
}

/** The first sentence of prose in a note (SF45), for the timeline and the row that asks you: headings and marks left out. */
export function firstLine(text: string, max = 160): string {
	const line = text.split("\n").map((l) => l.trim()).find((l) => l && !/^(#{1,6}\s|```|---|\||>)/.test(l)) ?? text.trim().split("\n")[0] ?? "";
	const plain = line.replace(/^([-*+]|\d+\.)\s+/, "").replace(/\*\*|`/g, "").trim();
	const sentence = /^.+?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
	return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}
