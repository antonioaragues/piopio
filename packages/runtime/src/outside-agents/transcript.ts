/**
 * A conversation as an outside client reads it (docs/spec/41 §4.1, `read_conversation`): who said what, each tool call
 * in one line, the last answer in full. One copy for the Mac's and a server's engine (engine/src/outside/) and the
 * Cloudflare Worker (cloud/src/outside/). Pure, and free of the runtime's heavy modules: `piopio read` uses it too.
 */
import type { TimelineItem } from "@piopio/protocol";

const MAX_TRANSCRIPT = 40_000;

export const conversationUrl = (id: string) => `piopio://conversation/${id}`;

/**
 * A transcript for a client. `names` labels the two sides ("User" and "Piopio" unless given): in an agent's
 * conversation with a client, the agent answers, and the client's messages are named by their sender.
 */
export function transcriptMarkdown(title: string, items: readonly TimelineItem[], options: { since?: string; lastAnswerOnly?: boolean; names?: { user?: string; assistant?: string } } = {}): string {
	const answer = (i: TimelineItem) => (i.kind === "assistant" ? i.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim() : "");
	if (options.lastAnswerOnly) {
		const last = [...items].reverse().find((i) => i.kind === "assistant" && answer(i));
		return last ? answer(last) : "(no answer yet)";
	}
	const user = options.names?.user ?? "User";
	const assistant = options.names?.assistant ?? "Piopio";
	const shown = options.since ? items.filter((i) => i.at > options.since!) : items;
	const tool = (i: Extract<TimelineItem, { kind: "tool" }>) => {
		const what = i.details && "path" in i.details && typeof i.details.path === "string" ? i.details.path : i.details && "command" in i.details && typeof i.details.command === "string" ? i.details.command : "";
		return `- \`${i.tool}\`${what ? ` ${what.split("\n")[0]!.slice(0, 160)}` : ""} (${i.status})`;
	};
	const lines: string[] = [];
	for (const i of shown) {
		if (i.kind === "user") lines.push(`**${user}:** ${i.text.trim()}`);
		else if (i.kind === "assistant" && answer(i)) lines.push(`**${assistant}:** ${answer(i)}`);
		else if (i.kind === "tool") lines.push(tool(i));
		// An agent's turn draws its tool calls as one line of steps.
		else if (i.kind === "steps" && i.tools.length) lines.push(i.tools.map(tool).join("\n"));
		// A message from another agent, or an outside agent (in an agent's conversation with it), and one it sent.
		else if (i.kind === "agent_msg" && i.direction === "in") lines.push(`**${i.fromAgent.name}:** ${i.text.trim()}`);
		else if (i.kind === "agent_msg") lines.push(`**${assistant} to ${i.toAgent.name}:** ${i.text.trim()}${i.reply ? `\n\n**${i.toAgent.name}:** ${i.reply.trim()}` : ""}`);
	}
	let text = lines.join("\n\n");
	if (text.length > MAX_TRANSCRIPT) text = `${text.slice(0, (MAX_TRANSCRIPT * 2) / 3)}\n\n[… the middle is left out …]\n\n${text.slice(-MAX_TRANSCRIPT / 3)}`;
	return `# ${title}\n\n${text || "(nothing new)"}`;
}
