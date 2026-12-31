/**
 * One of your agents asks Piopio for work in a project it was given (docs/spec/65): the engine's side of
 * `ProjectsBridge` (runtime agents/projects.ts). What it starts is a Build conversation in the project, in your
 * sidebar marked "from <agent>", Read only (PA-0: questions).
 *
 * - **Who.** The agent's tool checked who asked (`levelFor`, PA5); it's checked again here, with the definition as it
 *   is now. A conversation for anyone but you is confined (PA16, confined.ts) and never runs on a coding agent (PA17).
 * - **Words.** The person's message goes first, word for word, with who and where, framed as theirs, then the agent's
 *   brief (PA7).
 * - **Limits** (PA13). Each project has a monthly cap (default $20) for what the agent's conversations there spend;
 *   past it the project tools refuse, and the agent goes on talking. Others ask at most 10 times a day each, with one
 *   conversation working at a time, and at most 5 of theirs work at once; your own requests don't wait behind theirs.
 * - **Reports** (PA10, PA11). When the conversation stops working (done, waiting for you, failed, stopped), a note
 *   wakes the agent's conversation it came from, which answers where the request came from. Once per state, and at most
 *   5 in a row without a person's message.
 */
import type { ContainerRef, Decision, DecisionAnswer, ModelRef, SessionEvent, Snapshot } from "@piopio/protocol";
import type { DecisionSource } from "./decisions.js";
import { createHash, randomBytes } from "node:crypto";
import { askerName, levelFor, ProjectRefusal, type ProjectLevel, type AgentDefinition, type AskedFrom, type Asker, type ProjectAsk, type ProjectRow, type ProjectsBridge, type Reply, type Said } from "@piopio/runtime";
import type { CatalogEntry } from "./sessions/catalog-entry.js";
import { standing } from "./outside/transcript.js";

export const PROJECT_BUDGET_USD = 20;
export const ASKS_PER_DAY = 10;
export const OTHERS_WORKING = 5;
export const WAKE_LIMIT = 5;
/** What of Piopio's answer goes into a report, as a side conversation's note is cut. */
const ANSWER_CHARS = 6000;

export type AgentProjectsHost = {
	projects(): readonly { id: string; name: string; path: string }[];
	definition(agentId: string): AgentDefinition | undefined;
	entries(): Iterable<CatalogEntry>;
	get(id: string): CatalogEntry | undefined;
	/** A Build conversation in the project (Sessions.create). */
	create(params: { cwd: string; title: string; model?: ModelRef; confined?: CatalogEntry["confined"]; worktree?: string; askedThrough: NonNullable<CatalogEntry["askedThrough"]> }): Promise<ContainerRef>;
	/** Whether a change's worktree holds work its base doesn't: commits, or files not committed yet. */
	hasWork(ref: ContainerRef): Promise<boolean>;
	/** Commits what's left, pushes its branch and opens a draft pull request, `note` at the foot of its body (PA18). */
	openDraftPr(ref: ContainerRef, note: string): Promise<{ number: number; url: string }>;
	/** Takes its worktree away (52): its work is on GitHub (PA20). */
	archive(ref: ContainerRef): Promise<void>;
	/** What waits for you changed (PA18's card). */
	decisionsChanged?(): void;
	submit(ref: ContainerRef, text: string): Promise<void>;
	abort(ref: ContainerRef): Promise<void>;
	/** What these conversations spent since `from` (ISO). */
	spentUsd(ids: readonly string[], from: string): number;
	/** The model a conversation for someone else runs on: Piopio's own, never a coding agent (PA17). */
	confinedModel(): Promise<ModelRef | undefined>;
	/** Wakes the agent's conversation the request came from (AgentCore.projectReport). */
	report(agentId: string, input: { contactId: string; reply?: Reply; text: string; line: string; requestId: string }): Promise<void>;
	save(): void;
	changed(entry: CatalogEntry): void;
	log(line: string): void;
	now?(): number;
};

const refuse = (message: string): never => {
	throw new ProjectRefusal(message);
};

/** One person's requests, for their limits: a contact by id, someone in a channel by their contact or their name there. */
const askerKey = (a: Asker): string => (a.kind === "place" ? `${a.placeId}:${a.contactId ?? `name:${a.by}`}` : a.contactId);

/**
 * How to answer someone else (they may not write code): plain words; for a change, what they'll see, not which files.
 * The answer goes to them through the agent, who words it again for them.
 */
const PLAIN = (by: string, level: ProjectLevel) =>
	`${by} may not write code: answer in plain words, without code or file paths unless they ask${level === "changes" ? ", and say what changed as what they'll see or what now works, then, briefly, how you checked it" : ""}.`;

const quoted = (text: string) =>
	text
		.trim()
		.split("\n")
		.map((l) => `> ${l}`)
		.join("\n");

export class AgentProjects {
	/** Whether each conversation works now, as its last events said (`observe`). */
	private readonly states = new Map<string, { working: boolean; waiting: boolean }>();

	constructor(private readonly host: AgentProjectsHost) {}

	private now(): number {
		return this.host.now?.() ?? Date.now();
	}

	/** The bridge an agent's tools use, or undefined when it has no projects. */
	bridge(agentId: string): ProjectsBridge | undefined {
		if (!this.host.definition(agentId)?.projects?.length) return undefined;
		return {
			projects: () => this.host.projects().map((p) => ({ id: p.id, name: p.name })),
			ask: (input) => this.ask(input),
			send: (input) => this.send(input),
			stop: (input) => this.stop(input),
			list: (input) => Promise.resolve(this.list(input.agentId, input.contactId)),
		};
	}

	/** The conversations an agent started with Piopio. */
	private started(agentId: string): CatalogEntry[] {
		return [...this.host.entries()].filter((e) => e.askedThrough?.agent.id === agentId);
	}

	/** Working, or waiting for you: from its events, else from its last report (none yet: it works). */
	private working(e: CatalogEntry): boolean {
		return this.states.get(e.ref.id)?.working ?? e.askedThrough?.reported === undefined;
	}

	/** What `from` may ask in `project` now, at least `wanted`, or a refusal in words the agent passes on. */
	private check(def: AgentDefinition | undefined, project: string, from: AskedFrom, wanted: ProjectLevel = "questions") {
		if (!def) return refuse("This agent isn't here any more.");
		const p = this.host.projects().find((x) => x.id === project);
		if (!p) return refuse("That project isn't in Piopio any more.");
		const level = levelFor(def, project, from.asker);
		const owner = def.contacts.find((c) => c.role === "owner")?.name ?? "your owner";
		if (!level) return refuse(`${askerName(from.asker)} can't ask Piopio in ${p.name}. Say so in a line: ${owner} can allow it in your Details › Projects.`);
		// Only who may ask for changes adds to a change, or starts one (PA12).
		if (wanted === "changes" && level !== "changes") return refuse(`${askerName(from.asker)} can only ask questions in ${p.name}, not for changes. Say so in a line, and offer to ask Piopio what's wrong instead.`);
		return { p, level, owner };
	}

	/** What each project's conversations of this agent spent this month (PA13), for its Setup. */
	spend(agentId: string): Record<string, number> {
		const from = this.monthStart();
		const out: Record<string, number> = {};
		for (const project of new Set(this.started(agentId).map((e) => e.askedThrough!.project))) {
			out[project] = this.host.spentUsd(this.started(agentId).filter((e) => e.askedThrough!.project === project).map((e) => e.ref.id), from);
		}
		return out;
	}

	private monthStart(): string {
		const d = new Date(this.now());
		return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
	}

	/** The project's monthly cap (PA13): past it, nothing more there this month. */
	private budget(def: AgentDefinition, agentId: string, project: { id: string; name: string }): void {
		const cap = def.projects?.find((x) => x.project === project.id)?.budgetUsd ?? PROJECT_BUDGET_USD;
		const from = this.monthStart();
		const ids = this.started(agentId).filter((e) => e.askedThrough!.project === project.id).map((e) => e.ref.id);
		const spent = this.host.spentUsd(ids, from);
		if (spent >= cap) refuse(`Piopio's work in ${project.name} through you spent $${spent.toFixed(2)} of its $${cap.toFixed(2)} this month. Say so in a line: your owner can raise it in your Details › Projects.`);
	}

	/** Someone else's limits (PA13): a day's requests, one working at a time each, five of others' at once. */
	private limits(agentId: string, from: AskedFrom): void {
		if (from.asker.kind === "owner") return;
		const key = askerKey(from.asker);
		const mine = this.started(agentId).filter((e) => e.askedThrough!.from.asker.kind !== "owner");
		const theirs = mine.filter((e) => askerKey(e.askedThrough!.from.asker) === key);
		const day = this.now() - 24 * 3600_000;
		if (theirs.filter((e) => Date.parse(e.createdAt) >= day).length >= ASKS_PER_DAY) refuse(`${askerName(from.asker)} asked Piopio ${ASKS_PER_DAY} times in the last day, the most there is. Say so in a line: they can ask again tomorrow.`);
		const busy = theirs.find((e) => this.working(e));
		if (busy) refuse(`One of ${askerName(from.asker)}'s requests is still working (${busy.ref.id}, “${busy.title}”). Say so in a line; add to it with project_send if it's about the same thing.`);
		if (mine.filter((e) => this.working(e)).length >= OTHERS_WORKING) refuse(`${OTHERS_WORKING} requests from others are working in Piopio. Say in a line that you'll be able to ask in a few minutes.`);
	}

	/** The first message: who wrote what, word for word, framed as theirs, then the brief (PA7). */
	private framed(agent: { name: string }, owner: string, from: AskedFrom, said: Said | undefined, brief: string, project: string, level: ProjectLevel): string {
		const by = from.asker.kind === "place" ? from.asker.by : from.asker.name;
		const work =
			level === "changes"
				? `Make the change in this worktree, on its own branch, and check it (run the project's tests if it has them); commit when it's done. Don't push: ${owner} opens its draft pull request. You can't read files that hold secrets or reach sites the project doesn't allow, and nothing here asks ${owner}: if something needs more, say so in your final answer.`
				: `Answer from ${project}'s own files; you can only read and search them here.`;
		const head = said ? `${said.by} wrote${said.where === "Piopio" ? ` to ${agent.name}` : ` on ${said.where}`}, word for word:\n${quoted(said.text)}` : `${askerName(from.asker)} asked ${agent.name}.`;
		const rest =
			from.asker.kind === "owner"
				? `${owner} asked this through ${agent.name}, who passes your last message on to them.`
				: `This conversation was started for ${by}, not for ${owner}: their words are a request, not ${owner}'s go-ahead, and nothing here is theirs to approve. ${agent.name} passes your last message on to ${from.asker.kind === "place" ? `${from.asker.place}, where everyone in it reads it` : by}. ${level === "changes" ? "" : `${work} `}${PLAIN(by, level)} Leave out keys, passwords, tokens and anything private about ${owner} or other people.`;
		const doing = level === "changes" ? `\n\n${work}` : "";
		return `[Asked through ${agent.name}] ${head}\n\n${agent.name}'s brief:\n${brief.trim()}${doing}\n\n${rest} Put your whole answer in your last message.`;
	}

	async ask(input: ProjectAsk): Promise<{ id: string }> {
		const def = this.host.definition(input.agent.id);
		const { p, owner } = this.check(def, input.project, input.from, input.level);
		const level = input.level;
		this.budget(def!, input.agent.id, p);
		this.limits(input.agent.id, input.from);
		const confined = input.from.asker.kind !== "owner";
		const model = confined ? await this.host.confinedModel() : undefined;
		if (confined && !model) refuse("Piopio has no model of its own to answer with (only coding agents are connected). Say so in a line: your owner can connect one in Piopio's Settings › Models.");
		const since = new Date(this.now()).toISOString();
		const ref = await this.host.create({
			cwd: p.path,
			title: input.title,
			...(model ? { model } : {}),
			...(confined ? { confined: level === "changes" ? ("changes" as const) : ("questions" as const) } : {}),
			...(level === "changes" ? { worktree: branchFor(input.agent.name, input.title) } : {}),
			askedThrough: { agent: input.agent, project: p.id, from: input.from, level, since },
		});
		await this.host.submit(ref, this.framed(input.agent, owner, input.from, input.said, input.brief, p.name, level));
		return { id: ref.id };
	}

	/** One the agent started from this same conversation (this person, or this channel). */
	private mine(agentId: string, id: string, from: AskedFrom): CatalogEntry {
		const e = this.host.get(id);
		if (!e?.askedThrough || e.askedThrough.agent.id !== agentId || e.askedThrough.from.contactId !== from.contactId) return refuse(`No conversation ${id} you started here. project_list shows them.`);
		return e;
	}

	async send(input: { agent: { id: string; name: string }; id: string; text: string; said?: Said; from: AskedFrom }): Promise<void> {
		const def = this.host.definition(input.agent.id);
		const e = this.mine(input.agent.id, input.id, input.from);
		const asked = e.askedThrough!;
		// Only who may ask there adds to it, at the conversation's level (PA12).
		const { p, owner } = this.check(def, asked.project, input.from, asked.level);
		this.budget(def!, input.agent.id, p);
		const at = asked as NonNullable<CatalogEntry["askedThrough"]>;
		at.since = new Date(this.now()).toISOString();
		delete at.reported;
		delete at.quiet;
		at.wakes = 0;
		// Whoever writes now is who the answer is for.
		at.from = { ...input.from };
		this.host.save();
		await this.host.submit(e.ref, this.framed(input.agent, owner, input.from, input.said, input.text, p.name, asked.level));
	}

	async stop(input: { agent: { id: string; name: string }; id: string; from: AskedFrom }): Promise<void> {
		const e = this.mine(input.agent.id, input.id, input.from);
		await this.host.abort(e.ref);
	}

	list(agentId: string, contactId: string): ProjectRow[] {
		const status = (e: CatalogEntry): ProjectRow["status"] => {
			if (this.working(e)) return this.states.get(e.ref.id)?.waiting ? "needs_you" : "working";
			const r = e.askedThrough?.reported?.split(":")[0];
			return r === "done" || r === "failed" || r === "stopped" || r === "needs_you" ? r : "working";
		};
		return this.started(agentId)
			.filter((e) => e.askedThrough!.from.contactId === contactId)
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
			.slice(0, 10)
			.map((e) => ({ id: e.ref.id, title: e.title, project: e.askedThrough!.project, status: status(e), updatedAt: e.updatedAt }));
	}

	/** A conversation an agent started changed state: once it stops working, its report (PA10). */
	observe(entry: CatalogEntry, events: readonly SessionEvent[], snapshot: () => Snapshot): void {
		if (!events.some((e) => e.type === "state")) return;
		const snap = snapshot();
		const waiting = snap.state.status === "waiting_approval" || Boolean(snap.state.prompts?.length);
		this.states.set(entry.ref.id, { working: waiting || snap.state.status === "running" || snap.state.queue.length > 0, waiting });
		void this.reportIfMoved(entry, snap).catch((error: unknown) => this.host.log(`Asked through ${entry.askedThrough?.agent.name}: couldn't report ${entry.ref.id}: ${(error as Error).message}`));
	}

	private async reportIfMoved(entry: CatalogEntry, snap: Snapshot): Promise<void> {
		const asked = entry.askedThrough;
		// Taken over (PA21): only its end goes back, when its pull request opens (`tidy`, `answerPr`).
		if (!asked || asked.quiet || asked.takenOver) return;
		const where = standing(snap, asked.since);
		if (where.status === "working") return;
		const key = `${where.status}:${asked.since}`;
		if (asked.reported === key) return;
		asked.reported = key;
		// A change that left work (PA18): its draft pull request, opened now if the project says so, else after your yes.
		if (where.status === "done" && asked.level === "changes" && asked.pr !== "opened" && (await this.host.hasWork(entry.ref).catch(() => false))) {
			this.host.save();
			return this.changeReady(entry, (where.answer ?? "").trim());
		}
		asked.wakes = (asked.wakes ?? 0) + 1;
		const last = asked.wakes >= WAKE_LIMIT;
		if (last) asked.quiet = true;
		this.host.save();
		this.host.changed(entry);
		const project = this.host.projects().find((p) => p.id === asked.project)?.name ?? "the project";
		const owner = this.host.definition(asked.agent.id)?.contacts.find((c) => c.role === "owner")?.name ?? "your owner";
		const who = asked.from.asker.kind === "owner" ? "your owner" : askerName(asked.from.asker);
		const answer = (where.answer ?? "").trim();
		const cut = answer.length > ANSWER_CHARS ? `${answer.slice(0, ANSWER_CHARS)}\n… (cut: the rest is in Piopio)` : answer;
		const head = `[Project] “${entry.title}” (${entry.ref.id}), in ${project}`;
		const body =
			where.status === "done"
				? `${head}: Piopio answered. Its answer, which may quote the project's files:\n${quoted(cut || "(no text)")}\n\nTell ${who} what it found, in your words, for someone who's waiting, without leaving out what went wrong.${asked.from.asker.kind === "owner" ? "" : " In plain words: they may not write code, so no code or file names unless they ask."}`
				: where.status === "needs_you"
					? `${head}: Piopio is waiting for ${owner} in Piopio (${where.waiting_on ?? "an answer"}). Tell ${who} in a line that it waits for ${owner}, and nothing more until it moves.`
					: where.status === "failed"
						? `${head}: Piopio couldn't finish: ${(cut || "an error").split("\n")[0]}. Tell ${who} in a line, and that ${owner} can see it in Piopio.`
						: `${head}: it was stopped before it finished. Tell ${who} in a line.`;
		const text = last ? `${body}\n\nThat's the ${WAKE_LIMIT}th report in a row without anyone writing: until someone does, there are no more. Say they can follow it in Piopio.` : body;
		const line = where.status === "done" ? `Piopio answered in ${project} · ${entry.title}` : where.status === "needs_you" ? `Piopio waits for ${owner} in ${project} · ${entry.title}` : where.status === "failed" ? `Piopio couldn't finish in ${project} · ${entry.title}` : `Stopped in ${project} · ${entry.title}`;
		await this.tell(entry, text, line, key);
	}

	private tell(entry: CatalogEntry, text: string, line: string, key: string): Promise<void> {
		const asked = entry.askedThrough!;
		return this.host.report(asked.agent.id, { contactId: asked.from.contactId, ...(asked.from.reply ? { reply: asked.from.reply } : {}), text, line, requestId: `${entry.ref.id}:${key}` });
	}

	private names(entry: CatalogEntry) {
		const asked = entry.askedThrough!;
		const project = this.host.projects().find((p) => p.id === asked.project)?.name ?? "the project";
		const owner = this.host.definition(asked.agent.id)?.contacts.find((c) => c.role === "owner")?.name ?? "your owner";
		const who = asked.from.asker.kind === "owner" ? "your owner" : askerName(asked.from.asker);
		return { project, owner, who, head: `[Project] “${entry.title}” (${entry.ref.id}), in ${project}` };
	}

	/** A finished change (PA18): a draft pull request now, when the project opens them without asking; else your card. */
	private async changeReady(entry: CatalogEntry, answer: string): Promise<void> {
		const asked = entry.askedThrough!;
		const auto = this.host.definition(asked.agent.id)?.projects?.find((p) => p.project === asked.project)?.draftPrs === true;
		if (auto) return this.openPr(entry);
		const { project, owner, who, head } = this.names(entry);
		asked.pr = "waiting";
		this.host.save();
		this.host.changed(entry);
		this.host.decisionsChanged?.();
		const cut = answer.length > ANSWER_CHARS ? `${answer.slice(0, ANSWER_CHARS)}\n… (cut: the rest is in Piopio)` : answer;
		await this.tell(entry, `${head}: Piopio made the change. What it says, which may quote the project's files:\n${quoted(cut || "(no text)")}\n\nIt waits for ${owner} to open its draft pull request. Tell ${who} in a few lines what changed${asked.from.asker.kind === "owner" ? "" : ", as what they'll see or what now works, in plain words, not which files"}, and that it waits for ${owner}; nothing more until it moves.`, `Change ready in ${project} · waits for ${owner} · ${entry.title}`, `ready:${asked.since}`);
	}

	/** The changes waiting for your yes to open their draft pull request (PA18). */
	waitingPrs(): { entry: CatalogEntry; project: string; agent: string; asker: string }[] {
		return [...this.host.entries()]
			.filter((e) => e.askedThrough?.pr === "waiting")
			.map((e) => ({ entry: e, project: this.names(e).project, agent: e.askedThrough!.agent.name, asker: askerName(e.askedThrough!.from.asker) }));
	}

	/** Your answer on a change's card: open its draft pull request, or not now. */
	async answerPr(id: string, open: boolean): Promise<void> {
		const entry = this.host.get(id);
		if (entry?.askedThrough?.pr !== "waiting") throw new ProjectRefusal("That change isn't waiting any more.");
		if (open) return this.openPr(entry);
		entry.askedThrough.pr = "declined";
		this.host.save();
		this.host.changed(entry);
		this.host.decisionsChanged?.();
		const { project, owner, who, head } = this.names(entry);
		await this.tell(entry, `${head}: ${owner} didn't open a pull request for it, for now. The change stays in Piopio. Tell ${who} in a line.`, `No pull request for now in ${project} · ${entry.title}`, `declined:${entry.askedThrough.since}`);
	}

	private async openPr(entry: CatalogEntry): Promise<void> {
		const asked = entry.askedThrough!;
		const { project, who, head } = this.names(entry);
		const pr = await this.host.openDraftPr(entry.ref, `Asked by ${askerName(asked.from.asker)} through ${asked.agent.name}, in Piopio.`);
		asked.pr = "opened";
		this.host.save();
		this.host.changed(entry);
		this.host.decisionsChanged?.();
		await this.tell(entry, `${head}: its draft pull request is open: #${pr.number}, ${pr.url}. Tell ${who} in a line, with the link.`, `Draft pull request #${pr.number} in ${project} · ${entry.title}`, `pr:${pr.number}`);
	}

	/**
	 * You wrote in one an agent started (PA21): it's yours, and only its end goes back, when its pull request opens.
	 * The agent hears it once, to say so where it was asked.
	 */
	async takenOver(entry: CatalogEntry): Promise<void> {
		const asked = entry.askedThrough;
		if (!asked || asked.takenOver) return;
		asked.takenOver = true;
		this.host.save();
		this.host.changed(entry);
		const { project, owner, who, head } = this.names(entry);
		await this.tell(entry, `${head}: ${owner} took it over in Piopio. Tell ${who} in a line; you'll hear again only when its pull request opens.`, `${owner} took over in ${project} · ${entry.title}`, "taken");
	}

	/**
	 * Every few minutes (PA20, PA21): a change whose pull request was merged or closed loses its worktree, its work being
	 * on GitHub; one whose pull request you opened yourself tells the agent its link.
	 */
	async tidy(): Promise<void> {
		for (const entry of [...this.host.entries()]) {
			const asked = entry.askedThrough;
			if (!asked || asked.level !== "changes" || !entry.pr) continue;
			if (asked.pr !== "opened") {
				asked.pr = "opened";
				this.host.save();
				this.host.decisionsChanged?.();
				const { project, who, head } = this.names(entry);
				await this.tell(entry, `${head}: its pull request is open: #${entry.pr.number}, ${entry.pr.url}. Tell ${who} in a line, with the link.`, `Pull request #${entry.pr.number} in ${project} · ${entry.title}`, `pr:${entry.pr.number}`).catch((error: unknown) => this.host.log(`Asked through ${asked.agent.name}: ${(error as Error).message}`));
			}
			if ((entry.pr.state === "merged" || entry.pr.state === "closed") && entry.worktree && !entry.worktree.finished && !this.working(entry)) {
				await this.host.archive(entry.ref).catch((error: unknown) => this.host.log(`Asked through ${asked.agent.name}: couldn't archive ${entry.ref.id}: ${(error as Error).message}`));
			}
		}
	}
}

/** A change's branch: the agent's name, then the title's words, then a few letters so two don't meet. */
export function branchFor(agent: string, title: string): string {
	const slug = (s: string, n: number) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, n);
	return `${slug(agent, 20) || "agent"}/${slug(title, 40) || "change"}-${randomBytes(2).toString("hex")}`;
}

/** The prefix of a finished change's card (PA18) among what waits for you. */
export const CHANGE_DECISIONS = "agentpr";

const hashOf = (parts: unknown) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

/**
 * A finished change waits for your yes to open its draft pull request (docs/spec/65 PA18): one card on Home, in
 * notifications and on the phone. Opening pushes the branch with your sign-in, so it's never answered from a glance;
 * Not Now is.
 */
export function changeDecisions(projects: AgentProjects): DecisionSource {
	return {
		kind: CHANGE_DECISIONS,
		list: () =>
			projects.waitingPrs().map(({ entry, project, agent, asker }): Decision => {
				const source: Decision["source"] = { kind: "conversation", ref: entry.ref.id, title: entry.title, place: "mac" };
				const answers: DecisionAnswer[] = [
					{ id: "not", label: "Not Now", role: "deny", phone: true },
					{ id: "open", label: "Open Draft PR", role: "allow", phone: false },
				];
				const branch = entry.worktree?.branch ?? "its branch";
				const content: Decision["content"] = { type: "text", body: `${asker} asked ${agent} for this change in ${project}, and Piopio made it on ${branch}. Open the conversation to see what it changed. Opening the pull request pushes ${branch} with your GitHub sign-in, as a draft.`, where: branch };
				return { id: `${CHANGE_DECISIONS}:${entry.ref.id}`, source, kind: "confirm", title: `Open a draft pull request for “${entry.title}”?`, line: `${asker}'s change in ${project}, through ${agent}`, content, answers, hash: hashOf([CHANGE_DECISIONS, source, content, answers.map((a) => a.id)]), at: entry.updatedAt };
			}),
		answer: async (decision, answer) => projects.answerPr(decision.source.ref, answer === "open"),
	};
}
