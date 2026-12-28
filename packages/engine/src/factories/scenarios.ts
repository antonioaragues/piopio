/**
 * Scenarios (docs/spec/56 SF11, SF49): checks you keep that the agents writing the code never see, so a change made only
 * to pass its own test is caught. Each has a command, run by the engine (never a model) in a clean copy of the job's
 * commit, which goes afterwards. It says what it saw on a line that starts with "Observed:".
 *
 * They're kept in factories/<id>/scenarios.json, in Piopio's data, which no station can read: its commands are refused
 * there by the sandbox, and its read tools by the approval nobody is there to give. What a job is told of one that failed
 * is what should happen and what was seen (`toldOf`), never its name or its command. Review is told only its ID.
 */
import { EngineError } from "../models.js";
import type { Evidence } from "./model.js";

export type ScenarioTry = { commit: string; at: string; result: "passed" | "failed" | "unverified"; observed?: string; ms: number; output: string };

export type Scenario = {
	/** "S1": never used again once it's gone, since old evidence names it. */
	id: string;
	name: string;
	/** What someone does, and what should happen then: the second is what an agent is told if it fails. */
	happens: string;
	expected: string;
	command: string;
	/** A failure sends the job back; without it, it's only shown. */
	critical?: true;
	/** How it went on the base when you last tried this command. */
	tried?: ScenarioTry;
};

export type Scenarios = { next: number; list: Scenario[] };

/** The station of the conversation that writes one: it isn't a job's, and it's deleted once it has answered. */
export const SCENARIO_STATION = "scenario";

const MAX_OBSERVED = 200;

/**
 * What the command said it saw: its last "Observed:" line. Nothing when it repeats a piece of the command itself (code
 * under test can read the arguments it was started with), since this is what goes back to Implement.
 */
export function observedIn(output: string, command: string): string | undefined {
	const said = output.split(/\r?\n/).map((l) => /^\s*Observed:\s*(.+?)\s*$/i.exec(l)?.[1]).filter(Boolean).at(-1);
	if (!said) return undefined;
	const squeezed = said.replace(/\s+/g, " ");
	const pieces = command.split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, " ")).filter((l) => l.length >= 12);
	if (pieces.some((p) => squeezed.includes(p))) return undefined;
	return squeezed.length > MAX_OBSERVED ? `${squeezed.slice(0, MAX_OBSERVED - 1)}…` : squeezed;
}

const sentence = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** What a job sent back is told of a scenario that failed. */
export const toldOf = (e: Evidence): string =>
	`A scenario failed. Expected: ${sentence(e.how)} Observed: ${sentence(e.scenario?.observed ?? (e.exit < 0 ? "it was stopped before it ended" : "something else"))}`;

export const TOLD_OF_SCENARIOS = "A scenario is a check you don't see. Make what's expected true in general, not for one case.";

/** One as you wrote it, checked. */
export function scenarioFrom(input: { name?: string; happens: string; expected: string; command: string; critical?: boolean }): Omit<Scenario, "id"> {
	const [happens, expected, command] = [input.happens.trim(), input.expected.trim(), input.command.trim()];
	if (!happens) throw new EngineError("INVALID", "Say what happens.");
	if (!expected) throw new EngineError("INVALID", "Say what should happen.");
	if (!command) throw new EngineError("INVALID", "It needs a command that checks it.");
	return { name: input.name?.trim() || happens, happens, expected, command, ...(input.critical ? { critical: true as const } : {}) };
}

/** What makes a trial's result on them stale. */
export const scenarioKey = (s: { id: string; expected: string; command: string; critical?: boolean }) => JSON.stringify([s.id, s.expected, s.command, Boolean(s.critical)]);

/** What the one that writes it is asked: it reads the project, changes nothing and runs nothing. */
export const writePrompt = (o: { happens: string; expected: string; check?: string }) => `Write one check for this project, from what a person says should be true. You can read the project; you can't change it or run anything.

What happens: ${o.happens.trim()}
What should happen: ${o.expected.trim()}

Read enough of the code to know how to do this from outside: what a user, a caller or a command line would use, not a private detail that a correct change could rename.${o.check ? ` The project's own check is \`${o.check}\`, which shows how it runs its code.` : ""}

The check is a shell command, on one line or several, that Piopio runs with sh in the project's folder, in a clean copy of it:
- It exits with 0 only when what should happen is true, and with another code when it isn't.
- It prints one line that starts with "Observed: " and says in a few plain words what it saw, such as "Observed: shipping 490". No code in it.
- It puts its script in the command itself and writes no file in the project.
- It doesn't use the network, and it ends by itself.

Answer with exactly this and nothing else:

Name: a short sentence that says what's true when it passes
\`\`\`sh
the command
\`\`\``;

export function writtenScenario(answer: string): { name?: string; command: string } {
	const command = /```[a-z]*\r?\n([\s\S]*?)\r?\n```/i.exec(answer)?.[1]?.trim();
	if (!command) throw new EngineError("MODEL_ERROR", "It answered without a command. Try again, or write the check yourself.");
	const name = /^\s*\**Name:\**\s*(.+?)\s*$/im.exec(answer)?.[1];
	return { ...(name ? { name } : {}), command };
}

/** Scenarios another engine sends with a factory (SF42): each checked as one of yours, and its IDs kept. */
export function scenariosFrom(sent: unknown): Scenarios {
	const { next, list } = (sent ?? {}) as Partial<Scenarios>;
	const bad = () => new EngineError("INVALID", "Those aren't a factory's scenarios.");
	if (!Number.isInteger(next) || !Array.isArray(list)) throw bad();
	const ids = new Set<number>();
	const kept = list.map((s) => {
		const n = Number(/^S([1-9]\d{0,5})$/.exec(s?.id ?? "")?.[1]);
		if (!n || n >= next! || ids.has(n)) throw bad();
		ids.add(n);
		return { id: s.id, ...scenarioFrom(s), ...(s.tried ? { tried: s.tried } : {}) };
	});
	return { next: next!, list: kept };
}
