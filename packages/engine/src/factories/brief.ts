/**
 * The brief (docs/spec/56 SF7): `job.md`, written by the Specify station as its answer and saved by the engine (the
 * station itself is Read only). Its "Done when" part holds the numbered requirements the job is checked against:
 *
 *   ## Done when
 *   1. **critical** Receipts show the dark theme. Check: `pnpm vitest run test/receipts.test.ts -t "dark"`
 *   2. The old export still works (**keeps working**). Check: `pnpm vitest run test/export.test.ts`
 *   3. The settings page reads well. Check: look at Settings › Appearance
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
	/** Specify found more than one job: the parts (SF6's split). */
	split?: string[];
};

/** A part of the brief by its heading ("## Done when"), without the heading. */
function part(text: string, heading: RegExp): string | undefined {
	const lines = text.split(/\r?\n/);
	const at = lines.findIndex((l) => /^#{1,3}\s/.test(l) && heading.test(l.replace(/^#+\s*/, "")));
	if (at < 0) return undefined;
	const end = lines.findIndex((l, i) => i > at && /^#{1,3}\s/.test(l));
	return lines.slice(at + 1, end < 0 ? undefined : end).join("\n").trim();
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
			const check = /\bcheck(?:ed)?(?: by| with)?:\s*(.*)$/i.exec(r.text);
			const command = check ? /`([^`]+)`/.exec(check[1]!)?.[1]?.trim() : undefined;
			if (command) r.command = command;
			r.how = command ?? check?.[1]?.trim() ?? "not said";
		}
	}
	const clarify = part(text, /^needs clarifying/i);
	const split = part(text, /^split/i);
	return {
		text,
		requirements,
		...(clarify ? { needsClarifying: clarify } : {}),
		...(split ? { split: split.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim()).filter(Boolean) } : {}),
	};
}
