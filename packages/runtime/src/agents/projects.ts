/**
 * An agent asks Piopio for work in the projects its owner gave it (docs/spec/65). The agent never works in a project:
 * it starts a conversation with Piopio there, passes the request on as it was written, and is woken by that
 * conversation's report to answer where the request came from.
 *
 * - Who asks decides, not the agent (PA5, `levelFor`): the owner at the project's level, in their DM or in Piopio; a
 *   contact in their DM at theirs; in a channel the channel's, or the higher of that and the level of a contact Slack
 *   recognised by account id, never by a name. In a channel even the owner is the channel.
 * - What's quoted is what the person wrote, never the model's words (PA7): the tools read it from the conversation.
 * - The host runs the conversations (the engine's `ProjectsBridge`): it confines those for anyone but the owner
 *   (PA16), keeps the budgets (PA13) and reports back (PA10, `AgentCore.projectReport`).
 */
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-durable";
import type { AgentDefinition, ChannelId, ProjectLevel } from "./definition.js";

/** A report from a project's conversation, in the agent's conversation: a note, not a person's words. */
export const PROJECT_ENTRY = "piopio.project-report";

/** Who is asking, as the agent's conversation knows them. */
export type Asker =
	| { kind: "owner"; contactId: string; name: string }
	| { kind: "contact"; contactId: string; name: string }
	/** In a channel: the channel, and who wrote, with their contact when Slack's id is one of them (63 §9.1). */
	| { kind: "place"; placeId: string; place: string; by: string; contactId?: string };

/** Where an answer goes back to: the channel and the address the request came from (a thread, a DM). */
export type Reply = { channel: ChannelId; to: string };

/** What the person wrote, as the channel brought it, with who and where (PA7). */
export type Said = { text: string; by: string; where: string };

/** The agent's conversation a request came from, for the report and the answer owed (PA10, PA11). */
export type AskedFrom = { conversationId: string; contactId: string; asker: Asker; reply?: Reply };

export type ProjectAsk = {
	agent: { id: string; name: string };
	/** The project's id. */
	project: string;
	title: string;
	brief: string;
	level: ProjectLevel;
	said?: Said;
	from: AskedFrom;
};

export type ProjectRow = { id: string; title: string; project: string; status: "working" | "needs_you" | "done" | "failed" | "stopped"; updatedAt: string };

/** The engine's side. Refusals throw `ProjectRefusal`, whose message the agent reads. */
export interface ProjectsBridge {
	/** The engine's projects, to find one by name. */
	projects(): readonly { id: string; name: string }[];
	ask(input: ProjectAsk): Promise<{ id: string }>;
	send(input: { agent: { id: string; name: string }; id: string; text: string; said?: Said; from: AskedFrom }): Promise<void>;
	stop(input: { agent: { id: string; name: string }; id: string; from: AskedFrom }): Promise<void>;
	/** The conversations it started for this person or channel, the latest first. */
	list(input: { agentId: string; contactId: string }): Promise<ProjectRow[]>;
}

export class ProjectRefusal extends Error {}

const ORDER: readonly ProjectLevel[] = ["questions", "changes"];
const higher = (a: ProjectLevel | undefined, b: ProjectLevel | undefined) => (!a ? b : !b ? a : ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);
const lower = (a: ProjectLevel, b: ProjectLevel) => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

/** What `asker` may ask Piopio for in `project`, or undefined when nothing (PA5). */
export function levelFor(def: Pick<AgentDefinition, "projects" | "contacts">, project: string, asker: Asker): ProjectLevel | undefined {
	const entry = def.projects?.find((p) => p.project === project);
	if (!entry) return undefined;
	if (asker.kind === "owner") return entry.level;
	const of = (who: string | undefined) => (who ? entry.others?.find((o) => o.who === who)?.level : undefined);
	const owner = def.contacts.find((c) => c.role === "owner")?.id;
	// In a channel even the owner is the channel (63 CN15): their own level there is the channel's.
	const level = asker.kind === "contact" ? of(asker.contactId) : higher(of(asker.placeId), asker.contactId && asker.contactId !== owner ? of(asker.contactId) : undefined);
	return level && lower(level, entry.level);
}

/**
 * The projects someone in this conversation may ask about, so the tools and the prompt are offered only there: all of
 * them for the owner, those that name a contact, and in a channel those that name it or any contact (who may write
 * there; each message is checked by `levelFor`).
 */
export function offeredIn(def: Pick<AgentDefinition, "projects" | "contacts">, who: { id: string; role: "owner" | "contact"; place: boolean }): string[] {
	const contacts = new Set(def.contacts.filter((c) => c.role !== "owner").map((c) => c.id));
	return (def.projects ?? [])
		.filter((p) => who.role === "owner" && !who.place ? true : (p.others ?? []).some((o) => o.who === who.id || (who.place && contacts.has(o.who))))
		.map((p) => p.project);
}

/** Who `asker` is, in a line: "Marta in #shop", "Toño", "#shop". */
export const askerName = (asker: Asker): string => (asker.kind === "place" ? `${asker.by} in ${asker.place}` : asker.name);

export type ProjectToolsHost = {
	definition(): AgentDefinition;
	bridge(): ProjectsBridge | undefined;
	/** Who the conversation is with, what they wrote last and where to answer; undefined in a run or with another agent. */
	asked(conversationId: string): Promise<{ asker: Asker; said?: Said; reply?: Reply; contactId: string } | undefined>;
};

const text = (t: string, isError = false) => ({ output: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });

export function projectTools(host: ProjectToolsHost) {
	const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
	/** The request, and refusals in words the agent can pass on. */
	const context = async (conversationId: string) => {
		const bridge = host.bridge();
		if (!bridge) throw new ProjectRefusal("Piopio's projects aren't reachable from where you run now.");
		const asked = await host.asked(conversationId);
		if (!asked) throw new ProjectRefusal("You can ask Piopio for work only in a conversation with a person or a channel.");
		const def = host.definition();
		const from: AskedFrom = { conversationId, contactId: asked.contactId, asker: asked.asker, ...(asked.reply ? { reply: asked.reply } : {}) };
		return { bridge, asked, def, from, agent: { id: def.id, name: def.name } };
	};
	const run = async (fn: () => Promise<ReturnType<typeof text>>) => {
		try {
			return await fn();
		} catch (error) {
			return text((error as Error).message, true);
		}
	};

	const ask = defineTool({
		name: "project_ask",
		description:
			"Ask Piopio for work in one of the projects you were given: it starts a conversation with Piopio there, which reads the project's files and answers, or, for a change, makes it on a branch of its own. The person's message goes with your brief as they wrote it. It returns at once; Piopio's answer comes back later as a [Project] note, and you answer the person then.",
		parameters: Type.Object({
			project: Type.String({ description: "The project's name or id" }),
			title: Type.String({ description: "A few words for the conversation's title" }),
			brief: Type.String({ description: "What Piopio needs to know: the question or the change, and what was said before that matters. Piopio doesn't see your conversation" }),
			change: Type.Optional(Type.Boolean({ description: "True when they ask for a change to the project's files (a fix, a new feature), not only a question" })),
		}),
		execute: async (args, api) =>
			run(async () => {
				const { bridge, asked, def, from, agent } = await context(String(api.conversationId));
				const given = def.projects ?? [];
				const all = bridge.projects();
				const want = fold(args.project);
				const project = all.find((p) => given.some((g) => g.project === p.id) && (p.id === args.project || fold(p.name) === want));
				if (!project) {
					const names = all.filter((p) => given.some((g) => g.project === p.id)).map((p) => p.name);
					return text(`No project “${args.project}” of yours.${names.length ? ` You have: ${names.join(", ")}.` : ""}`, true);
				}
				const level = levelFor(def, project.id, asked.asker);
				const owner = def.contacts.find((c) => c.role === "owner")?.name ?? "your owner";
				if (!level) return text(`${askerName(asked.asker)} can't ask Piopio in ${project.name}. Say so in a line: ${owner} can allow it in your Details › Projects.`, true);
				if (args.change && level !== "changes") return text(`${askerName(asked.asker)} can only ask questions in ${project.name}, not for changes. Say so in a line, and offer to ask Piopio what's wrong instead.`, true);
				const brief = args.brief.trim();
				if (!brief) return text("Give the brief.", true);
				const wanted: ProjectLevel = args.change ? "changes" : "questions";
				const { id } = await bridge.ask({ agent, project: project.id, title: args.title.trim().slice(0, 80) || brief.slice(0, 60), brief, level: wanted, ...(asked.said ? { said: asked.said } : {}), from });
				const here = from.reply ? "here" : "in this chat";
				return text(`Asked Piopio in ${project.name} (conversation ${id}). Say now, in a line, that you've asked Piopio in ${project.name} and will answer ${here}. Its answer comes back as a [Project] note.`);
			}),
	});

	const send = defineTool({
		name: "project_send",
		description: "Add to a conversation you started with Piopio for this person or channel (project_list shows them): what they wrote goes as they wrote it, with your words. It goes after Piopio's current turn.",
		parameters: Type.Object({ conversation_id: Type.String(), message: Type.String({ description: "Your words for Piopio, with what it needs" }) }),
		execute: async (args, api) =>
			run(async () => {
				const { bridge, asked, from, agent } = await context(String(api.conversationId));
				const message = args.message.trim();
				if (!message) return text("Give the message.", true);
				await bridge.send({ agent, id: args.conversation_id, text: message, ...(asked.said ? { said: asked.said } : {}), from });
				return text(`Sent to ${args.conversation_id}. Its answer comes back as a [Project] note.`);
			}),
	});

	const stop = defineTool({
		name: "project_stop",
		description: "Stop the turn of a conversation you started with Piopio for this person or channel.",
		parameters: Type.Object({ conversation_id: Type.String() }),
		execute: async (args, api) =>
			run(async () => {
				const { bridge, from, agent } = await context(String(api.conversationId));
				await bridge.stop({ agent, id: args.conversation_id, from });
				return text(`Stopped ${args.conversation_id}.`);
			}),
	});

	const list = defineTool({
		name: "project_list",
		description: "The conversations you started with Piopio for this person or channel, the latest first, with where each stands.",
		parameters: Type.Object({}),
		execute: async (_args, api) =>
			run(async () => {
				const { bridge, asked, agent } = await context(String(api.conversationId));
				const rows = await bridge.list({ agentId: agent.id, contactId: asked.contactId });
				const names = new Map(bridge.projects().map((p) => [p.id, p.name]));
				if (!rows.length) return text("None yet.");
				return text(rows.map((r) => `- ${r.id} · ${names.get(r.project) ?? r.project} · “${r.title}” · ${r.status.replace("_", " ")} · ${r.updatedAt.slice(0, 16).replace("T", " ")}`).join("\n"));
			}),
	});

	return { ask, send, stop, list, all: [ask, send, stop, list] };
}

/** What the agent's prompt says when it has projects for whoever it's talking with. */
export function projectsPrompt(def: AgentDefinition, bridge: ProjectsBridge | undefined, who: { id: string; role: "owner" | "contact"; place: boolean } | undefined): string {
	if (!bridge || !who) return "";
	const names = new Map(bridge.projects().map((p) => [p.id, p.name]));
	const mine = offeredIn(def, who).filter((id) => names.has(id));
	if (!mine.length) return "";
	const changes = mine.filter((id) => def.projects?.find((p) => p.project === id)?.level === "changes");
	const where = who.place
		? " Not everyone here may ask: project_ask says when someone can't, and then you say so. Everyone here reads what you answer, so say so before your first answer about a project."
		: "";
	return `\n\nYou can ask Piopio about these projects${who.role === "owner" && !who.place ? " for your owner" : ""}: ${mine.map((id) => names.get(id)).join(", ")}. When someone asks about one (how something works, where something is, why something fails), call project_ask with a brief, say in a line that you've asked, and stop: Piopio's answer comes back as a [Project] note. Then tell them what it found, in your words, for someone who's waiting, without leaving out what went wrong${who.role === "owner" && !who.place ? "" : ": in plain words, since they may not write code, with no code or file names unless they ask"}. ${changes.length ? `When they ask for a change in ${changes.map((id) => names.get(id)).join(", ")}, call project_ask with change: true; Piopio makes it on a branch of its own, and when it's done ${who.role === "owner" && !who.place ? "you" : "your owner"} open${who.role === "owner" && !who.place ? "" : "s"} its draft pull request. project_ask says when whoever asks can only ask questions. ` : ""}${changes.length === mine.length ? "" : `In ${mine.filter((id) => !changes.includes(id)).map((id) => names.get(id)).join(", ")} Piopio only reads: if they ask for a change there, say Piopio can only answer questions, and offer to ask what's wrong. `}A later message about the same request goes with project_send to the same conversation (project_list shows them).${where}`;
}
