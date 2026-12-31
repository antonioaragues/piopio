/**
 * The engine's `sessions.*` methods (docs/spec/03-engine-protocol.md), one handler each. server.ts checks the params
 * against the protocol before calling them. A new `sessions.*` method in packages/protocol goes here: handlers/index.ts
 * doesn't compile until it has one.
 */
import { oneAtATime } from "../sessions/one-at-a-time.js";
import { keepAttachments } from "../attachment-files.js";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { git as gitRun } from "../git.js";
import { parseRepo } from "../github.js";
import { type Params, type Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Runtime } from "../runtimes/runtime.js";
import { StepsView } from "@piopio/runtime";
import { DeltaBatcher } from "../timeline/delta-batcher.js";
import { fold } from "../timeline/fold.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function sessionsHandlers(engine: Engine): Handlers<"sessions"> {
	return {
		"sessions.list": async (params, _call) => {
			const p = params as Params<"sessions.list">;
			return { sessions: engine.sessions.list(p.kind) } satisfies Result<"sessions.list">;
		},
		"sessions.live": async (_params, _call) => ({ live: engine.sessions.live.list() }) satisfies Result<"sessions.live">,
		"sessions.continueIn": async (params, _call) => {
			const p = params as Params<"sessions.continueIn">;
			return { ref: await engine.sessions.continueIn(p.ref, p.cwd, p.approvalMode) } satisfies Result<"sessions.continueIn">;
		},
		"sessions.create": async (params, _call) => {
			const p = params as Params<"sessions.create">;
			if (p.model) await engine.sessions.whenOut.created(p.model);
			return { ref: await engine.sessions.create(p) } satisfies Result<"sessions.create">;
		},
		"sessions.keep": async (params, _call) => {
			await engine.sessions.keep((params as Params<"sessions.keep">).ref);
			return {} satisfies Result<"sessions.keep">;
		},
		"sessions.open": async (params, _call) => {
			const p = params as Params<"sessions.open">;
			const snapshot = (await engine.sessions.runtime(p.ref)).snapshot();
			return (p.fold ? { ...snapshot, items: fold(snapshot.items, engine.sessions.coordinates(p.ref)) } : snapshot) satisfies Result<"sessions.open">;
		},
		"sessions.subscribe": async (params, { conn, owned }) => {
			const p = params as Params<"sessions.subscribe">;
			const runtime = await engine.sessions.runtime(p.ref);
			const subscriptionId = `sub_${randomUUID().slice(0, 8)}`;
			let seq = 0;
			// Folded: this subscription sees a turn's tool calls as one steps item.
			const steps = p.fold ? new StepsView((items) => fold(items, engine.sessions.coordinates(p.ref))) : undefined;
			const snapshot = runtime.snapshot();
			const first = steps ? { ...snapshot, items: steps.snapshot(snapshot.items) } : snapshot;
			// A notification per token is a JSON line and a main-thread hop on the Mac per token: deltas go out a frame at a time.
			const batcher = new DeltaBatcher((events) => conn.notify("session.events", { subscriptionId, seq: ++seq, events }));
			let current = runtime;
			let unsubscribe = runtime.onEvents((events) => {
				batcher.push(steps ? steps.events(events) : events);
			});
			const off = () => {
				unsubscribe();
				batcher.dispose();
				engine.rebinders.delete(subscriptionId);
			};
			engine.subscriptions.set(subscriptionId, off);
			// The conversation's runtime was replaced: listen to the new one, starting from its snapshot.
			if (!p.ref.conversationId) {
				engine.rebinders.set(subscriptionId, {
					refId: p.ref.id,
					rebind: async () => {
						const next = await engine.sessions.runtime(p.ref);
						if (next === current || !engine.subscriptions.has(subscriptionId)) return;
						unsubscribe();
						current = next;
						const snap = next.snapshot();
						batcher.push([{ type: "resnapshot", snapshot: steps ? { ...snap, items: steps.snapshot(snap.items) } : snap }]);
						unsubscribe = next.onEvents((events) => batcher.push(steps ? steps.events(events) : events));
					},
				});
			}
			owned.add(subscriptionId);
			return { subscriptionId, snapshot: first } satisfies Result<"sessions.subscribe">;
		},
		"sessions.unsubscribe": async (params, { owned }) => {
			const p = params as Params<"sessions.unsubscribe">;
			engine.subscriptions.get(p.subscriptionId)?.();
			engine.subscriptions.delete(p.subscriptionId);
			owned.delete(p.subscriptionId);
			return {};
		},
		"sessions.submit": async (params, _call) => {
			const p = params as Params<"sessions.submit">;
			return (await submitInput(engine, p.ref, p.input, p.whenBusy, p.clientRequestId)) satisfies Result<"sessions.submit">;
		},
		"sessions.abort": async (params, _call) => {
			const p = params as Params<"sessions.abort">;
			await (await engine.sessions.runtime(p.ref)).abort();
			return {};
		},
		"sessions.edit": async (params, _call) => {
			const p = params as Params<"sessions.edit">;
			await capability(engine, p.ref, "edit").then((r) => r.edit!(p.itemId, p.text));
			engine.sessions.touch(p.ref);
			return {};
		},
		"sessions.regenerate": async (params, _call) => {
			const p = params as Params<"sessions.regenerate">;
			await capability(engine, p.ref, "regenerate").then((r) => r.regenerate!(p.itemId));
			engine.sessions.touch(p.ref);
			return {};
		},
		"sessions.continue": async (params, _call) => {
			const p = params as Params<"sessions.continue">;
			await engine.sessions.continueAfterStop(p.ref);
			return {};
		},
		"sessions.dismissInterruption": async (params, _call) => {
			const p = params as Params<"sessions.dismissInterruption">;
			return { queued: engine.sessions.dismissInterruption(p.ref) } satisfies Result<"sessions.dismissInterruption">;
		},
		"sessions.switchBranch": async (params, _call) => {
			const p = params as Params<"sessions.switchBranch">;
			await capability(engine, p.ref, "switchBranch").then((r) => r.switchBranch!(p.branch));
			return {};
		},
		"sessions.fork": async (params, _call) => {
			const p = params as Params<"sessions.fork">;
			return { ref: await engine.sessions.fork(p.ref, p.itemId) } satisfies Result<"sessions.fork">;
		},
		"sessions.queue.remove": async (params, _call) => {
			const p = params as Params<"sessions.queue.remove">;
			await capability(engine, p.ref, "removeQueued").then((r) => r.removeQueued!(p.queueId));
			return {};
		},
		"sessions.queue.steer": async (params, _call) => {
			const p = params as Params<"sessions.queue.steer">;
			await capability(engine, p.ref, "steerQueued").then((r) => r.steerQueued!(p.queueId));
			return {};
		},
		"sessions.configure": async (params, _call) => {
			const p = params as Params<"sessions.configure">;
			await engine.sessions.configure(p.ref, { ...(p.model ? { model: p.model } : {}), ...(p.thinking ? { thinking: p.thinking } : {}), ...(p.web !== undefined ? { web: p.web } : {}), ...(p.approvalMode ? { approvalMode: p.approvalMode } : {}), ...(p.planMode !== undefined ? { planMode: p.planMode } : {}), ...(p.toolsOff ? { toolsOff: p.toolsOff } : {}) });
			return {};
		},
		"sessions.rename": async (params, _call) => {
			const p = params as Params<"sessions.rename">;
			engine.sessions.rename(p.ref, p.title);
			return {};
		},
		"sessions.moveToCloud": async (params, _call) => {
			const p = params as Params<"sessions.moveToCloud">;
			return (await engine.sessions.moveToCloud(p.ref, { ...(p.next !== undefined ? { next: p.next } : {}), ...(p.whenIdle ? { whenIdle: true } : {}), ...(p.pushSecrets ? { pushSecrets: p.pushSecrets } : {}) })) satisfies Result<"sessions.moveToCloud">;
		},
		"sessions.moveReview": async (params, _call) => (await engine.sessions.moveReview((params as Params<"sessions.moveReview">).ref)) satisfies Result<"sessions.moveReview">,
		"sessions.cancelMove": async (params, _call) => {
			engine.sessions.cancelMove((params as Params<"sessions.cancelMove">).ref);
			return {};
		},
		"sessions.moveToMac": async (params, _call) => {
			const p = params as Params<"sessions.moveToMac">;
			return (await engine.sessions.moveToMac(p.ref, p.pushCommitted)) satisfies Result<"sessions.moveToMac">;
		},
		// A server's side of a move (docs/spec/33 PS3); on a Mac they're refused.
		"sessions.adopt": async (params, _call) => {
			const p = params as Params<"sessions.adopt">;
			serverOnly(engine);
			return { ref: engine.sessions.adoptChat(p.pack) } satisfies Result<"sessions.adopt">;
		},
		"sessions.adoptBuild": async (params, _call) => {
			const p = params as Params<"sessions.adoptBuild">;
			serverOnly(engine);
			if (!(await engine.github.token())) throw new EngineError("AUTH", "Your server isn't signed in to GitHub, so it can't fetch this project. Sign it in from Settings › Cloud, then move the session again.");
			const project = await serverProject(engine, p.repo);
			return { ref: await engine.sessions.adoptBuild(p.pack, project, p.branch, p.base) } satisfies Result<"sessions.adoptBuild">;
		},
		"sessions.startFromRepo": async (params, _call) => {
			const p = params as Params<"sessions.startFromRepo">;
			serverOnly(engine);
			if (!(await engine.github.token())) throw new EngineError("AUTH", "Your server isn't signed in to GitHub, so it can't get this project. Sign it in from Settings › Cloud, then start the session again.");
			const { repo, ...rest } = p;
			return (await engine.sessions.startFromRepo(await serverProject(engine, repo), rest)) satisfies Result<"sessions.startFromRepo">;
		},
		"sessions.startOnCloud": async (params, _call) => (await engine.sessions.startOnCloud(params as Params<"sessions.startOnCloud">)) satisfies Result<"sessions.startOnCloud">,
		"sessions.pack": async (params, _call) => {
			const p = params as Params<"sessions.pack">;
			serverOnly(engine);
			return (await engine.sessions.packForMac(p.ref, p.pushCommitted)) satisfies Result<"sessions.pack">;
		},
		"sessions.retire": async (params, _call) => {
			const p = params as Params<"sessions.retire">;
			serverOnly(engine);
			await engine.sessions.delete(p.ref);
			return {} satisfies Result<"sessions.retire">;
		},
		"sessions.delete": async (params, _call) => {
			const p = params as Params<"sessions.delete">;
			await engine.sessions.delete(p.ref);
			return {};
		},
		"sessions.export": async (params, _call) => {
			const p = params as Params<"sessions.export">;
			return (await engine.sessions.export(p.ref, p.format)) satisfies Result<"sessions.export">;
		},
		"sessions.agentDraft": async (params, _call) => {
			const p = params as Params<"sessions.agentDraft">;
			return (await engine.sessions.agentDraft(p.ref)) satisfies Result<"sessions.agentDraft">;
		},
		"sessions.changes": async (params, _call) => {
			const p = params as Params<"sessions.changes">;
			return (await (await engine.sessions.checkpointed(p.ref)).changes(p.since)) satisfies Result<"sessions.changes">;
		},
		"sessions.diff": async (params, _call) => {
			const p = params as Params<"sessions.diff">;
			return { patch: await (await engine.sessions.checkpointed(p.ref)).diff(p.path, p.since) } satisfies Result<"sessions.diff">;
		},
		"sessions.restore": async (params, _call) => {
			const p = params as Params<"sessions.restore">;
			return { files: await (await engine.sessions.checkpointed(p.ref)).restore(p.checkpointId, p.paths, p.dryRun ?? false) } satisfies Result<"sessions.restore">;
		},
		"sessions.commands": async (params, _call) => {
			const p = params as Params<"sessions.commands">;
			if (p.ref.kind === "agent") return { commands: await engine.sessions.chatCommands() } satisfies Result<"sessions.commands">;
			return { commands: (await engine.sessions.build(p.ref)).commands() } satisfies Result<"sessions.commands">;
		},
		"sessions.rewind": async (params, _call) => {
			const p = params as Params<"sessions.rewind">;
			return (await (await engine.sessions.build(p.ref)).rewind(p.itemId, p.files, p.dryRun ?? false)) satisfies Result<"sessions.rewind">;
		},
		"sessions.tree": async (params, _call) => {
			const p = params as Params<"sessions.tree">;
			return { nodes: (await engine.sessions.build(p.ref)).tree() } satisfies Result<"sessions.tree">;
		},
		"sessions.navigate": async (params, _call) => {
			const p = params as Params<"sessions.navigate">;
			return (await (await engine.sessions.build(p.ref)).navigate(p.entryId)) satisfies Result<"sessions.navigate">;
		},
		"sessions.compact": async (params, _call) => {
			const p = params as Params<"sessions.compact">;
			await (await engine.sessions.build(p.ref)).compact();
			return {};
		},
		"sessions.pr.draft": async (params, _call) => {
			const p = params as Params<"sessions.pr.draft">;
			return (await engine.sessions.prs.draft(p.ref)) satisfies Result<"sessions.pr.draft">;
		},
		"sessions.pr.create": async (params, _call) => {
			const p = params as Params<"sessions.pr.create">;
			return { pr: await engine.sessions.prs.create(p.ref, { title: p.title, body: p.body, ...(p.base ? { base: p.base } : {}), ...(p.draft ? { draft: true } : {}) }) } satisfies Result<"sessions.pr.create">;
		},
		"sessions.pr.get": async (params, _call) => {
			const p = params as Params<"sessions.pr.get">;
			return { pr: await engine.sessions.prs.status(p.ref) } satisfies Result<"sessions.pr.get">;
		},
		"sessions.pr.address": async (params, _call) => {
			const p = params as Params<"sessions.pr.address">;
			await engine.sessions.prs.address(p.ref, p.what);
			return {} satisfies Result<"sessions.pr.address">;
		},
		"sessions.worktree.adopted": async (params, _call) => {
			const p = params as Params<"sessions.worktree.adopted">;
			await engine.sessions.worktreeAdopted(p.ref, p.action);
			return {} satisfies Result<"sessions.worktree.adopted">;
		},
		"sessions.side.resolve": async (params, _call) => {
			const p = params as Params<"sessions.side.resolve">;
			await engine.sessions.children.resolveThread(p.ref, p.action);
			return {} satisfies Result<"sessions.side.resolve">;
		},
		"sessions.side.start": async (params, _call) => {
			const p = params as Params<"sessions.side.start">;
			const child = await engine.sessions.children.startSide(p.ref, { brief: p.brief, ...(p.title ? { title: p.title } : {}) }, "manual");
			return { ref: child.ref } satisfies Result<"sessions.side.start">;
		},
		"sessions.finish": async (params, _call) => {
			const p = params as Params<"sessions.finish">;
			await engine.sessions.finish(p.ref, p.action);
			return {};
		},
		"sessions.processOutput": async (params, _call) => {
			const p = params as Params<"sessions.processOutput">;
			return (await engine.sessions.build(p.ref)).processOutput(p.id, p.since ?? 0) satisfies Result<"sessions.processOutput">;
		},
		"sessions.processStop": async (params, _call) => {
			const p = params as Params<"sessions.processStop">;
			return (await (await engine.sessions.build(p.ref)).processStop(p.id)) satisfies Result<"sessions.processStop">;
		},
		"sessions.fromIssue": async (params, _call) => {
			const p = params as Params<"sessions.fromIssue">;
			return { ref: await engine.sessions.prs.fromIssue(p.cwd, p.number) } satisfies Result<"sessions.fromIssue">;
		},
		"sessions.review": async (params, _call) => {
			const p = params as Params<"sessions.review">;
			return { ref: await engine.sessions.review(p.ref, p.pr) } satisfies Result<"sessions.review">;
		},
		"sessions.reviewFinding": async (params, _call) => {
			const p = params as Params<"sessions.reviewFinding">;
			engine.sessions.reviewFinding(p.ref, p.id, p.state);
			return {} satisfies Result<"sessions.reviewFinding">;
		},
		"sessions.respond": async (params, _call) => {
			const p = params as Params<"sessions.respond">;
			await engine.sessions.respond(p.ref, p.promptId, p.response);
			return {};
		},
	};
}

async function capability(engine: Engine, ref: Params<"sessions.open">["ref"], name: "edit" | "regenerate" | "switchBranch" | "removeQueued" | "steerQueued"): Promise<Runtime> {
	const runtime = await engine.sessions.runtime(ref);
	if (!runtime[name]) throw new EngineError("INVALID", `${ref.kind} sessions don't support ${name} yet.`);
	return runtime;
}

/** A method only a Piopio Server answers (docs/spec/33): a Mac's engine refuses it. */
export function serverOnly(engine: Engine): void {
	if (!engine.hosting) throw new EngineError("INVALID", "Only your server answers this: this engine runs on your Mac.");
}

/**
 * On a server: the project for a GitHub repository, cloned into its projects folder the first time a session needs it.
 * One at a time per repository: sessions arriving together share one clone (PAR10).
 */
export function serverProject(engine: Engine, repo: string): Promise<string> {
	return oneAtATime(`repo:${repo.toLowerCase()}`, () => findOrClone(engine, repo));
}

async function findOrClone(engine: Engine, repo: string): Promise<string> {
	const wanted = repo.toLowerCase();
	for (const project of engine.projects.list()) {
		if (project.missing) continue;
		// With a workshop, new work goes there: a project from before stays beside the engine for the sessions it has.
		if (engine.workshop && !engine.workshop.projectAt(project.path)) continue;
		const r = await engine.github.repoOf(project.path).catch(() => undefined);
		if (r && `${r.owner}/${r.name}`.toLowerCase() === wanted) return project.path;
	}
	if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new EngineError("INVALID", `“${repo}” isn't a GitHub repository.`);
	const name = repo.split("/")[1]!;
	const workshop = engine.workshop;
	if (workshop) {
		const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "project";
		let id = slug;
		for (let n = 2; !(await workshop.free(id)); n++) id = `${slug}-${n}`;
		const made = await workshop.clone(id, `https://github.com/${repo}.git`);
		return engine.projects.addFromWorkshop(made.path, name, made.branch).path;
	}
	const root = engine.options.paths.projectsRoot;
	mkdirSync(root, { recursive: true });
	let dest = join(root, name);
	for (let n = 2; existsSync(dest); n++) dest = join(root, `${name}-${n}`);
	await engine.github.clone(repo, dest);
	const project = engine.projects.add(dest);
	await engine.sessions.syncFolder(project.path);
	return project.path;
}

/**
 * A message of yours to a conversation, as `sessions.submit` sends it: comments on what you see (docs/spec/71) go the
 * same way, so they queue, wake and count as you exactly as a typed message does.
 */
export async function submitInput(engine: Engine, ref: Params<"sessions.submit">["ref"], input: Params<"sessions.submit">["input"], whenBusy?: Params<"sessions.submit">["whenBusy"], clientRequestId?: string): Promise<Result<"sessions.submit">> {
	// A subagent still queued: your words join its brief; it starts in its turn (docs/spec/37).
	if (engine.sessions.children.addToQueuedBrief(ref, input.text)) return { accepted: true, disposition: "queued" };
	engine.sessions.notMoving(ref);
	// Back to the model you picked if its plan has room again (docs/spec/62 UO6).
	await engine.sessions.beforeSending(ref);
	const runtime = await engine.sessions.runtime(ref);
	const isFirst = runtime.snapshot().items.length === 0;
	// An app's conversation: the page's changes from now on are this request's, for Undo (docs/spec/35 §15).
	const appPath = engine.apps.appOf(ref.id);
	if (appPath) engine.apps.noteRequest(appPath, input.text);
	// Your own words (docs/spec/24 §5): side conversations may wake this one again; one you drive doesn't wake its parent.
	engine.sessions.youWrote(ref);
	// What waits on Home that it's about goes first, as its files do (docs/spec/59 §4.5).
	const attachments = [...(input.about?.length ? await engine.sessions.attachWaiting(ref, input.about) : []), ...(input.attachments ?? [])];
	// Only here: a report, a pull request's comment or another program saying "@codex" isn't you.
	const note = engine.sessions.mentionNote(ref, input.text);
	const { disposition } = await runtime.submit(input.text, {
		whenBusy: whenBusy ?? "followUp",
		...(note ? { note } : {}),
		...(clientRequestId ? { requestId: clientRequestId } : {}),
		...(attachments.length ? { attachments: keepAttachments(engine.options.paths.home, ref.id, attachments) } : {}),
	});
	engine.sessions.touch(ref, isFirst ? input.text : undefined);
	return { accepted: true, disposition };
}
