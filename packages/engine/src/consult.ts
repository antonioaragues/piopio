/**
 * Your agents in a conversation (docs/spec/21 AD4, D6, design 5c-2). They're never assigned to a project: a
 * conversation asks one with `ask_agent`, on its own or because you wrote `@Name`, which brings that agent in for that
 * message. The agent answers in its own conversation with Piopio (its instructions, model and memory), and its answer
 * shows here: "Rita · joined for this message", or "Asked Rita" when the model chose to.
 */
import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { promptSection, type PromptEvent } from "./tools/prompt-sections.js";
import { AGENT_NAMES, codingAgentCalled, EXTERNAL_AGENTS, type ExternalAgent } from "./coding-agents.js";

export type ConsultAgent = { id: string; name: string; description?: string };
export type ConsultBridge = {
	agents(): ConsultAgent[];
	/** Asks the agent and waits for its answer; undefined when it hasn't answered in time. */
	ask(agentId: string, message: string, from: string): Promise<string | undefined>;
};

/**
 * The agents a message brings in with `@Name` (longest names first, so "@Code reviewer" isn't "@Code"). `reserved`: in
 * Build, `@codex`, `@claude` and `@antigravity` are the coding agents (docs/spec/60 HW3), so one of yours with such a
 * name comes in as `@agent:Codex`, which is what the composer writes for it.
 */
export function mentioned(text: string, agents: ConsultAgent[], reserved = false): ConsultAgent[] {
	return findMentioned(text, agents, reserved).found;
}

/** Who's in it, and the text in lower case with their mentions blanked out. */
function findMentioned(text: string, agents: ConsultAgent[], reserved: boolean): { found: ConsultAgent[]; rest: string } {
	const found: ConsultAgent[] = [];
	let rest = text.toLowerCase();
	for (const a of [...agents].sort((x, y) => y.name.length - x.name.length)) {
		const name = a.name.toLowerCase();
		for (const tag of [`@agent:${name}`, ...(reserved && codingAgentCalled(name) ? [] : [`@${name}`])]) {
			const at = rest.indexOf(tag);
			if (at < 0) continue;
			const after = rest[at + tag.length];
			if (after && /[\p{L}\p{N}_]/u.test(after)) continue;
			found.push(a);
			rest = rest.slice(0, at) + " ".repeat(tag.length) + rest.slice(at + tag.length);
			break;
		}
	}
	return { found, rest };
}

/** `@codex`, `@claude` or `@Claude Code`, `@antigravity`: not a path or package (`@codex/x`), an address, or in backticks. */
const HAND_TAGS = EXTERNAL_AGENTS.map((agent) => {
	const names = [AGENT_NAMES[agent].toLowerCase(), agent].join("|");
	return { agent, tag: new RegExp(`(?<![\\p{L}\\p{N}_\`./@-])@(?:${names})(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}])`, "u") };
});

/**
 * The coding agents a message of yours names with @, in order (docs/spec/60 HW3). What it quotes doesn't count: a code
 * block, or lines that start with `>` (a pasted "@codex review" from a pull request).
 */
export function handedTo(text: string, agents: ConsultAgent[] = []): ExternalAgent[] {
	const own = text.replace(/^[ \t]*(```|~~~)[\s\S]*?(^[ \t]*\1|(?![\s\S]))/gm, "").replace(/^[ \t]*>.*$/gm, "");
	const { rest } = findMentioned(own, agents, true);
	return HAND_TAGS.flatMap(({ agent, tag }) => {
		const at = rest.search(tag);
		return at < 0 ? [] : [{ agent, at }];
	})
		.sort((a, b) => a.at - b.at)
		.map((f) => f.agent);
}

/** What the agent running the conversation reads with a message that names others with @; you don't see it. */
export function handNote(named: readonly ExternalAgent[], installed: readonly ExternalAgent[]): string | undefined {
	if (!named.length) return undefined;
	const here = named.filter((a) => installed.includes(a));
	const missing = named.filter((a) => !installed.includes(a));
	const names = (list: readonly ExternalAgent[]) => list.map((a) => AGENT_NAMES[a]).join(" and ");
	return [
		"[Piopio]",
		...(here.length
			? [
					`In this message the user named ${here.map((a) => `${AGENT_NAMES[a]} (agent "${a}")`).join(" and ")} with @: what they ask of ${here.length === 1 ? "it" : "each"} is for ${here.length === 1 ? "it" : "that agent"} to do. Hand it over with Piopio's \`task\` tool when its part comes, with \`work: "change"\` if it has to build or fix something. They have decided: don't ask first, and don't do that part yourself. If it's about a task it already has here, write to that one with \`task_send\`. If they only mention it and ask nothing of it, just answer.`,
				]
			: []),
		...(missing.length ? [`The user named ${names(missing)} with @, and ${missing.length === 1 ? "it isn't" : "they aren't"} installed on this Mac. Say so; don't give that part to another agent or do it yourself unless they ask.`] : []),
	].join(" ");
}

/** What it reads with a message that brings in your own agents. */
const joinedNote = (names: readonly string[]) =>
	`[Piopio] In the message above, the user brought in ${names.join(" and ")} with @. Before you answer, call ask_agent for ${names.length === 1 ? "it" : "each"} with what they ask of it and the context it needs. The user sees its answer, so don't repeat it; build on it.`;

/** The same for a coding agent, whose messages have no hidden part of their own: it goes at the end of what's sent to it. */
export function broughtInNote(text: string, agents: ConsultAgent[], reserved: boolean): string | undefined {
	const names = mentioned(text, agents, reserved).map((a) => a.name);
	return names.length ? joinedNote(names) : undefined;
}

function resolve(ref: string, agents: ConsultAgent[]): ConsultAgent | undefined {
	const r = ref.trim().replace(/^@/, "").toLowerCase();
	return agents.find((a) => a.id.toLowerCase() === r) ?? agents.find((a) => a.name.toLowerCase() === r);
}

/** The note that a message brought agents in with @. */
export const MENTION_ENTRY = "piopio.mention";

export function consultExtension(bridge: ConsultBridge, from: () => string, reserved = false): ExtensionFactory {
	return (pi) => {
		/** Who this message brought in: their calls say "joined for this message". */
		let joined = new Set<string>();
		pi.on("before_agent_start", (event) => {
			const agents = bridge.agents();
			if (!agents.length) return undefined;
			if (event.messageType === "user") joined = new Set(mentioned(event.prompt, agents, reserved).map((a) => a.id));
			const list = agents.map((a) => `- ${a.name}${a.description ? `: ${a.description}` : ""}`).join("\n");
			promptSection(event as unknown as PromptEvent, "your-agents", `The user's own agents. Ask one with ask_agent when its job fits what's needed; the user can bring one in by writing @Name. Never ask one to get around a limit here: a tool or app this conversation doesn't have, one the user turned off or one that's disconnected. Tell the user what's missing and how to turn it on instead.\n${list}`);
			// Who this message brought in belongs to the message, not the system prompt: there it changed the prompt for one
			// turn and again on the next (docs/spec/38 R3). A message pi keeps with it, which the transcript doesn't show.
			const now = event.messageType === "user" ? agents.filter((a) => joined.has(a.id)).map((a) => a.name) : [];
			if (!now.length) return undefined;
			return {
				message: {
					customType: MENTION_ENTRY,
					display: false,
					content: joinedNote(now),
				},
			};
		});
		// Every message you write, follow-ups included, says who it brings in.
		pi.on("message_start", (event) => {
			const m = event.message as { role?: string; content?: unknown };
			if (m.role !== "user") return;
			const text = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? (m.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("") : "";
			joined = new Set(mentioned(text, bridge.agents(), reserved).map((a) => a.id));
		});
		pi.registerTool(
			defineTool({
				name: "ask_agent",
				label: "Ask an agent",
				description: "Ask one of the user's own Piopio agents something and wait for its answer (not Codex, Claude Code or Antigravity: those take a `task`). It has its own instructions, model and memory and doesn't see this conversation: give it the context it needs. Not a way around a tool or app this conversation doesn't have (not connected, or turned off here): tell the user instead.",
				promptSnippet: "ask_agent: ask one of the user's agents",
				parameters: Type.Object({ agent: Type.String({ description: "The agent's name" }), message: Type.String() }),
				async execute(_id, params) {
					const agents = bridge.agents();
					const to = resolve(params.agent, agents);
					const coding = codingAgentCalled(params.agent);
					if (!to && coding) return { content: [{ type: "text" as const, text: `${AGENT_NAMES[coding]} isn't one of the user's own agents: hand it the work with \`task\` and agent "${coding}", if you have it.` }], details: {}, isError: true };
					if (!to) return { content: [{ type: "text" as const, text: `No agent called “${params.agent}”. The user's agents: ${agents.map((a) => a.name).join(", ") || "none"}.` }], details: {}, isError: true };
					const details = { agent: { id: to.id, name: to.name }, ...(joined.has(to.id) ? { joined: true } : {}) };
					try {
						const reply = await bridge.ask(to.id, params.message, from());
						if (reply === undefined) return { content: [{ type: "text" as const, text: `${to.name} hasn't answered yet.` }], details: { ...details, status: "no_reply" } };
						return { content: [{ type: "text" as const, text: reply }], details: { ...details, status: "replied" } };
					} catch (error) {
						return { content: [{ type: "text" as const, text: (error as Error).message }], details: { ...details, status: "failed" }, isError: true };
					}
				},
			}),
		);
	};
}

/**
 * How a conversation on a coding agent asks another one (docs/spec/60). Said in its instructions and not only in the
 * tool: Codex, asked for Claude Code, ran `claude -p` itself, which its sandbox keeps from signing in and you can't follow.
 */
export function otherAgentsSection(agents: readonly ExternalAgent[]): ExtensionFactory {
	return (pi) => {
		if (!agents.length) return;
		const names = agents.map((a) => `${AGENT_NAMES[a]} (agent "${a}")`).join(" and ");
		pi.on("before_agent_start", (event) => {
			promptSection(event as unknown as PromptEvent, "other-agents", `When the user asks for ${names}, hand it the work with Piopio's \`task\` tool: the user follows it there. They have already decided, so don't offer a side conversation for it. Never run its command line yourself.`);
		});
	};
}
