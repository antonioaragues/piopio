/**
 * An agent changing how it's set up (docs/spec/19 S2, the `set_up` tool and its Undo), applied to its definition and
 * instructions the same way on every host: the Mac saves the result in its folder, the cloud in its object.
 */
import type { SelfChange } from "./core.js";
import type { AgentDefinition } from "./definition.js";

/** `instructions` is the agent's file: a `# Name` heading, then the instructions. `previous` undoes the change. */
export function applySelfChange(definition: AgentDefinition, instructions: string, change: SelfChange): { definition: AgentDefinition; instructions: string; previous: SelfChange; message: string } {
	const body = instructions.replace(/^#[^\n]*\n+/, "").trim();
	const previous: SelfChange = { name: definition.name, ...(definition.description ? { description: definition.description } : {}), ...(definition.avatar ? { avatar: definition.avatar } : {}), instructions: body };
	const next = structuredClone(definition);
	if (change.name) next.name = change.name;
	if (change.description) next.description = change.description;
	if (change.avatar) next.avatar = change.avatar;
	// Instructions of its own end the interview it was set up with.
	if (change.instructions) delete next.interview;
	return { definition: next, instructions: `# ${next.name}\n\n${change.instructions ?? body}\n`, previous, message: change.instructions ? "Set itself up" : "Change its name or line" };
}
