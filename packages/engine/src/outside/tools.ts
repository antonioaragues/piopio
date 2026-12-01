/**
 * The outside way in's tools (docs/spec/41 §4.1, MS0: read): what a grant may see of your conversations and projects.
 * Each is a thin call into what the app uses, with the grant's checks first, and answers in JSON. Conversations are
 * background, not instructions, as `read_conversation` inside Piopio says (tools/history.ts).
 *
 * `start`, `send`, `wait` and `stop` are work.ts's (MS1); MS2 adds `ask_agent`, `recall_memory` and `list_agents` (§14).
 */
import type { ApprovalMode, OutsideAccess, OutsideScope, TimelineItem } from "@piopio/protocol";
import { keepEnds } from "@piopio/runtime";
import { UNTRUSTED } from "../tools/history.js";
import { MARK_END, MARK_START } from "../search.js";
import { recall } from "../tools/recall.js";
import { NOTES_FILE } from "../runtimes/build.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A project as the grant sees it. */
export type OutsideProject = { id: string; name: string; path: string; approvalMode: ApprovalMode };
type Line = { id: string; title: string; kind: "build" | "chat"; folder?: string; updatedAt: string; status: "working" | "needs_you" | "idle" };

/** What the tools read, from the engine (server.ts wires it). */
export interface OutsideHost {
	version: string;
	projects(): OutsideProject[];
	/** Sessions.outsideView: conversations the grant allows. */
	view(allows: { project: (folder: string) => boolean; loose: boolean }): {
		conversation(id: string): { ref: { id: string }; folder?: string; startedBy?: { client: string; grantId: string; access: OutsideAccess } } | undefined;
		list(folder: string | null | undefined, limit: number): Promise<Line[]>;
		search(query: string, limit: number): Promise<{ hits: (Line & { snippet?: string })[]; withheld: number }>;
		read(id: string): Promise<{ line: Line; items: readonly TimelineItem[] } | "withheld" | undefined>;
	};
	/** Who can run a conversation: models and coding agents. */
	models(): Promise<{ provider: string; id: string; name: string; agent: boolean }[]>;
	/** Whether the Mac app is connected (approvals and Mac apps need it). */
	appOpen(): boolean;
	/** Your agents, and asking one (consult.ts): MS2. */
	agents?(): { id: string; name: string; description?: string }[];
	ask?(agentId: string, message: string, from: string): Promise<string | undefined>;
	/** About me, when it's on in Settings › Memory. */
	aboutMe?(): Promise<string | undefined>;
}

export type OutsideTool = {
	name: string;
	description: string;
	inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
	run(args: Record<string, unknown>): Promise<unknown>;
};

/** A tool's refusal: its message goes back as the tool's error. */
export class OutsideRefusal extends Error {}

const MAX_TRANSCRIPT = 40_000;

export const conversationUrl = (id: string) => `piopio://conversation/${id}`;

/** The projects a scope allows. */
export function allowedProjects(scope: OutsideScope, projects: readonly OutsideProject[]): OutsideProject[] {
	return scope.allProjects ? [...projects] : projects.filter((p) => scope.projects.includes(p.id));
}

/** A transcript for a client: who said what, each tool call in one line, the last answer in full. */
export function transcriptMarkdown(title: string, items: readonly TimelineItem[], options: { since?: string; lastAnswerOnly?: boolean } = {}): string {
	const answer = (i: TimelineItem) => (i.kind === "assistant" ? i.parts.filter((p) => p.type === "text").map((p) => p.text).join("").trim() : "");
	if (options.lastAnswerOnly) {
		const last = [...items].reverse().find((i) => i.kind === "assistant" && answer(i));
		return last ? answer(last) : "(no answer yet)";
	}
	const shown = options.since ? items.filter((i) => i.at > options.since!) : items;
	const lines: string[] = [];
	for (const i of shown) {
		if (i.kind === "user") lines.push(`**User:** ${i.text.trim()}`);
		else if (i.kind === "assistant" && answer(i)) lines.push(`**Piopio:** ${answer(i)}`);
		else if (i.kind === "tool") {
			const what = i.details && "path" in i.details && typeof i.details.path === "string" ? i.details.path : i.details && "command" in i.details && typeof i.details.command === "string" ? i.details.command : "";
			lines.push(`- \`${i.tool}\`${what ? ` ${what.split("\n")[0]!.slice(0, 160)}` : ""} (${i.status})`);
		}
	}
	let text = lines.join("\n\n");
	if (text.length > MAX_TRANSCRIPT) text = keepEnds(text, { maxChars: MAX_TRANSCRIPT }).text;
	return `# ${title}\n\n${text || "(nothing new)"}`;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object" as const, properties, ...(required.length ? { required } : {}) });

/** The read tools for one grant (MS0). `scope` is read on each call: an edit in Settings applies at once. */
export function readTools(host: OutsideHost, grant: () => { client: string; scope: OutsideScope }): OutsideTool[] {
	const projects = () => allowedProjects(grant().scope, host.projects());
	const view = () => {
		const allowed = new Set(projects().map((p) => p.path));
		return host.view({ project: (folder) => allowed.has(folder), loose: grant().scope.loose });
	};
	const projectOf = (folder?: string) => (folder ? host.projects().find((p) => p.path === folder) : undefined);
	const shape = (l: Line) => ({ id: l.id, title: l.title, kind: l.kind, project: projectOf(l.folder)?.name ?? null, status: l.status, updated_at: l.updatedAt, url: conversationUrl(l.id) });
	/** A project by id or name, among the allowed ones. */
	const project = (ref: string) => {
		const p = projects().find((x) => x.id === ref || x.name.toLowerCase() === ref.toLowerCase());
		if (!p) throw new OutsideRefusal(`No project “${ref}” this client may use. list_projects shows them.`);
		return p;
	};
	return [
		{
			name: "capabilities",
			description: "Who you are to Piopio (client, access level, allowed projects), Piopio's version, which models and coding agents can run a conversation, and whether the Piopio app is open (approvals need it). Call it first.",
			inputSchema: obj({}),
			run: async () => {
				const g = grant();
				const models = await host.models().catch(() => []);
				return {
					client: g.client,
					access: g.scope.access,
					projects: projects().map((p) => p.name),
					loose_conversations: g.scope.loose,
					memory: g.scope.memory,
					piopio_version: host.version,
					models: models.filter((m) => !m.agent).map((m) => `${m.provider}/${m.id}`),
					coding_agents: [...new Set(models.filter((m) => m.agent).map((m) => m.provider))],
					app_open: host.appOpen(),
					tools: g.scope.access === "read_only" ? "read: search and read conversations" : g.scope.access === "supervised" ? "read, and start, send, wait and stop on conversations this client starts (each at most Ask)" : "read, and start, send, wait and stop on any allowed conversation",
				};
			},
		},
		{
			name: "list_projects",
			description: "The projects this client may use: name, folder, default permission and id.",
			inputSchema: obj({}),
			run: async () => ({ projects: projects().map((p) => ({ id: p.id, name: p.name, folder: p.path, permission: p.approvalMode })) }),
		},
		{
			name: "list_conversations",
			description: "Conversations in a project (or, with loose: true, those without one), newest first: id, title, status (working, needs_you, idle) and when it was last updated.",
			inputSchema: obj({ project: { type: "string", description: "A project's name or id; default every allowed project" }, loose: { type: "boolean", description: "Conversations without a project instead" }, limit: { type: "number", minimum: 1, maximum: 100 } }),
			run: async (a) => {
				const limit = Math.min(100, Math.max(1, Math.round(Number(a.limit) || 20)));
				if (a.loose === true && !grant().scope.loose) throw new OutsideRefusal("This client may not read conversations without a project.");
				const folder = a.loose === true ? null : typeof a.project === "string" ? project(a.project).path : undefined;
				return { conversations: (await view().list(folder, limit)).map(shape) };
			},
		},
		{
			name: "read_conversation",
			description: `A conversation's transcript as Markdown: messages, each tool call in one line, the last answer in full. since (an ISO time) returns only what came after it; last_answer_only just the answer. ${UNTRUSTED}`,
			inputSchema: obj({ id: { type: "string", description: "The conversation's id (ses_… or thr_…)" }, since: { type: "string", description: "ISO time: only what came after" }, last_answer_only: { type: "boolean" } }, ["id"]),
			run: async (a) => {
				const found = await view().read(String(a.id));
				if (found === "withheld") throw new OutsideRefusal("That conversation ran only on models on this Mac, so Piopio doesn't hand it to an outside client.");
				if (!found) throw new OutsideRefusal(`No conversation ${String(a.id)} this client may read.`);
				return {
					...shape(found.line),
					note: UNTRUSTED,
					transcript: transcriptMarkdown(found.line.title, found.items, { ...(typeof a.since === "string" ? { since: a.since } : {}), ...(a.last_answer_only === true ? { lastAnswerOnly: true } : {}) }),
				};
			},
		},
		{
			name: "search_conversations",
			description: `Full-text search over the conversations this client may read, with the matching lines. ${UNTRUSTED}`,
			inputSchema: obj({ query: { type: "string" }, limit: { type: "number", minimum: 1, maximum: 30 } }, ["query"]),
			run: async (a) => {
				const query = String(a.query ?? "").trim();
				if (!query) throw new OutsideRefusal("Give words to look for.");
				const { hits, withheld } = await view().search(query, Math.min(30, Math.max(1, Math.round(Number(a.limit) || 10))));
				return {
					note: UNTRUSTED,
					results: hits.map((h) => ({ ...shape(h), ...(h.snippet ? { snippet: h.snippet.replaceAll(MARK_START, "«").replaceAll(MARK_END, "»").replace(/\s+/g, " ").trim() } : {}) })),
					...(withheld ? { withheld: `${withheld} more ran only on models on this Mac and aren't shown.` } : {}),
				};
			},
		},
	];
}

/** Your agents and your memory, as the grant allows (MS2): list_agents, ask_agent, recall_memory. */
export function agentAndMemoryTools(host: OutsideHost, grant: () => { client: string; scope: OutsideScope }): OutsideTool[] {
	const agents = () => {
		const allowed = new Set(grant().scope.agents ?? []);
		return (host.agents?.() ?? []).filter((a) => allowed.has(a.id));
	};
	const agent = (ref: string) => {
		const a = agents().find((x) => x.id === ref || x.name.toLowerCase() === ref.replace(/^@/, "").toLowerCase());
		if (!a) throw new OutsideRefusal(`No agent “${ref}” this client may ask. list_agents shows them.`);
		return a;
	};
	return [
		{
			name: "list_agents",
			description: "The user's agents this client may ask: name and what each does. Ask one with ask_agent.",
			inputSchema: obj({}),
			run: async () => ({ agents: agents().map((a) => ({ name: a.name, ...(a.description ? { does: a.description } : {}) })) }),
		},
		{
			name: "ask_agent",
			description: "Ask one of the user's agents something and wait for its answer, as @Name does inside Piopio. It answers with its own instructions, tools and memory, and sees that you ask on the user's behalf; give it the context it needs.",
			inputSchema: obj({ agent: { type: "string", description: "The agent's name" }, message: { type: "string" } }, ["agent", "message"]),
			run: async (a) => {
				const found = agent(String(a.agent ?? ""));
				const message = String(a.message ?? "").trim();
				if (!message) throw new OutsideRefusal("Give the message.");
				if (!host.ask) throw new OutsideRefusal("Agents aren't available here.");
				const answer = await host.ask(found.id, message, `${grant().client}, an outside agent working for the user`);
				if (answer === undefined) throw new OutsideRefusal(`${found.name} didn't answer in time. Try again later.`);
				return { agent: found.name, answer };
			},
		},
		{
			name: "recall_memory",
			description: `Read what the user keeps for agents like you, as this client is allowed: About me (who they are, their preferences) and a project's NOTES.md (decisions, numbers, dates). about keeps the lines that mention it. ${UNTRUSTED}`,
			inputSchema: obj({ from: { type: "string", enum: ["about_me", "notes", "all"] }, project: { type: "string", description: "Whose NOTES.md: a project's name or id" }, about: { type: "string" } }),
			run: async (a) => {
				const { memory } = grant().scope;
				if (!memory.aboutMe && !memory.notes) throw new OutsideRefusal("This client may not read the user's memory. The user can allow it in Piopio's Settings › Outside agents.");
				const ref = typeof a.project === "string" ? a.project : undefined;
				const project = ref ? allowedProjects(grant().scope, host.projects()).find((p) => p.id === ref || p.name.toLowerCase() === ref.toLowerCase()) : undefined;
				if (ref && !project) throw new OutsideRefusal(`No project “${ref}” this client may use.`);
				const from = a.from === "about_me" || a.from === "notes" ? a.from : "all";
				const text = await recall(
					{
						...(memory.aboutMe && host.aboutMe ? { aboutMe: () => host.aboutMe!() } : {}),
						...(memory.notes && project
							? {
									notes: () => {
										const path = join(project.path, NOTES_FILE);
										try {
											return { path, text: readFileSync(path, "utf8") };
										} catch {
											return undefined;
										}
									},
								}
							: {}),
					},
					from,
					typeof a.about === "string" ? a.about : undefined,
				);
				return { memory: text };
			},
		},
	];
}
