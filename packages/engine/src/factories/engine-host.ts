/**
 * The runner's host in the engine (docs/spec/56 §6): station conversations are Build sessions (unattended, in the
 * station's mode), commands run as the project's do (its sandbox and network, project-commands.ts), worktrees come
 * from 52 §A's `setUpWorktree`, and GitHub is github.ts. Nothing here decides anything; runner.ts does.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ContainerRef, ModelRef } from "@piopio/protocol";
import { isCodingAgent } from "../coding-agents.js";
import { git, inWorkshop, validBranch } from "../git.js";
import { workshopCheck } from "../workshop/build.js";
import { EngineError } from "../models.js";
import type { Runtime } from "../runtimes/runtime.js";
import type { Engine } from "../server.js";
import { restoreWorktree, runSetup, setUpWorktree, tearDownWorktree } from "../worktree-setup.js";
import { awakeTimer } from "../wake.js";
import { runCommand, runWorkshopCommand } from "./command.js";
import type { Job, Station } from "./model.js";
import type { CommandRun, RunnerHost, Turn } from "./runner.js";
import { stationMode } from "./unattended.js";
import { effectiveLimits } from "./model.js";
import { factoryRequestGuard } from "./request-guard.js";
import { decisionOf } from "./decisions.js";
import { Reservations, type Pricing } from "./reservations.js";
import type { CatalogEntry } from "../sessions/catalog-entry.js";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

/** "openrouter/anthropic/claude-x" → { provider: "openrouter", id: "anthropic/claude-x" }. */
export function modelOf(runtime: string): ModelRef {
	const at = runtime.indexOf("/");
	if (at <= 0) throw new EngineError("INVALID", `“${runtime}” isn't a model: say provider/model.`);
	return { provider: runtime.slice(0, at), id: runtime.slice(at + 1) };
}

/** A project's check: yours, or the one its files suggest, looked at where they are. */
export const projectCheck = async (engine: Engine, repo: string): Promise<string | undefined> =>
	inWorkshop(repo) ? engine.projects.checkFor(repo, (path) => workshopCheck(engine.workshop!, path)) : engine.projects.checkFor(repo);

/** Whether a job's folder is still there, on this machine or in the workshop. */
export const folderThere = async (path: string): Promise<boolean> => (inWorkshop(path) ? git(path, ["rev-parse", "--git-dir"]).then(() => true, () => false) : existsSync(path));

/** git config that runs no hook. */
const NO_HOOKS = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null" };

/** What a trial's stations are told besides their instructions (SF21). The engine holds them to it; this saves them trying. */
const trialNote = (kind: Station["kind"]) =>
	`This is a trial run: nothing is published. ${kind === "implement" ? "Commit your work on this branch as usual, but don't" : "Don't"} push, open a pull request or post anything; commands have no sign-ins and reach only package registries, GitHub and the sites the project already allows.`;

/** Sends `text` and waits for the turn it starts (after any queued Setup) to end. */
export async function turnOf(runtime: Runtime, conversation: string, text: string, signal: AbortSignal, attachment?: { name: string; text: string }): Promise<Turn> {
	const before = runtime.snapshot();
	const assistants = before.items.filter((i) => i.kind === "assistant").length;
	const costBefore = before.state.usage.costUsd;
	// Asleep isn't work (SF28).
	const time = awakeTimer();
	try {
		await runtime.submit(text, { whenBusy: "followUp", ...(attachment ? { attachments: [{ kind: "text", name: attachment.name, mimeType: "text/x-diff", text: attachment.text }] } : {}) });
		await new Promise<void>((resolve, reject) => {
			let off = () => {};
			const onAbort = () => {
				off();
				reject(new Error("Stopped."));
			};
			const check = () => {
				const snap = runtime.snapshot();
				const answered = snap.items.filter((i) => i.kind === "assistant").length > assistants;
				const last = snap.items.findLast((i) => i.kind === "assistant");
				if (snap.state.status !== "running" && snap.state.queue.length === 0 && answered && last?.kind === "assistant" && last.status !== "streaming") {
					off();
					signal.removeEventListener("abort", onAbort);
					resolve();
				}
			};
			if (signal.aborted) return onAbort();
			signal.addEventListener("abort", onAbort, { once: true });
			off = runtime.onEvents(check);
			check();
		});
	} finally {
		time.stop();
	}
	const snap = runtime.snapshot();
	const mine = snap.items.filter((i) => i.kind === "assistant").slice(assistants);
	const last = mine.at(-1);
	const textOf = last?.kind === "assistant" ? last.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n") : "";
	const error = last?.kind === "assistant" && (last.status === "error" || last.status === "aborted") ? (last.error ?? last.status) : undefined;
	return { conversation, text: textOf, usd: Math.max(0, snap.state.usage.costUsd - costBefore), turns: mine.length, ms: time.ms(), ...(error ? { error } : {}) };
}

export function factoryRunnerHost(engine: Engine, log: (line: string) => void): RunnerHost {
	/** `caffeinate -i` while a factory that asks for it works; tied to the engine's process, so it never outlives it. */
	let caffeinate: ChildProcess | undefined;
	/** How the project's commands run: as they always do, or as a trial's, with none of your sign-ins (SF21). */
	const worktrees = async (repo: string, trial?: boolean) => (trial ? engine.factoryTrials.host(repo) : engine.sessions.worktreeHost());
	const build = (id: string): ContainerRef => ({ kind: "build", id });
	/** A server's commands run in its workshop or not at all (SF41): beside the engine they'd have the keys at hand. */
	const confined = (repo: string) => {
		if (engine.hosting && (!inWorkshop(repo) || engine.factoriesNotHere())) throw new EngineError("INVALID", engine.factoriesNotHere() ?? "On a server, a factory works only on projects of its workshop.");
	};
	/** The conversations that worked in the job's worktree, in order: the first one made it (Reproduce, in Bug fixer). */
	const implementsOf = (job: Job) => [...new Set(job.steps.filter((s) => s.conversation && job.config.playbook.stations.find((x) => x.id === s.station)?.kind === "implement").map((s) => s.conversation!))];
	/** Worktrees being put back, by job: the line's tick and your answer may both ask for the same one. */
	const restoring = new Map<string, Promise<void>>();
	/** A turn that ended because its plan or credits ran out says so: its line waits for them (SF16). */
	const checked = async (ref: ContainerRef, runtime: Runtime, turn: Turn): Promise<Turn> => {
		if (!(await engine.sessions.stationRanOut(ref, runtime))) return turn;
		await engine.factoryModels.refresh();
		const out = engine.factoryModels.of(engine.sessions.list().find((s) => s.ref.id === ref.id)?.model);
		return out ? { ...turn, out } : turn;
	};
	/** A conversation whose model ran out goes on with the one its station has now, if you picked another. */
	const onModelThatWorks = async (conversation: string) => {
		const s = engine.sessions.list().find((x) => x.ref.id === conversation);
		if (!s?.factory || !engine.factoryModels.of(s.model)) return;
		const bind = engine.factories.job(s.factory.job).config.factory.bind.find((b) => b.station === s.factory!.station);
		const model = bind?.runtime ? modelOf(bind.runtime) : engine.hub.defaultModel;
		if (!engine.factoryModels.of(model) && !isCodingAgent(model.provider)) await engine.sessions.configure(s.ref, { model });
	};
	return {
		async startStation(o) {
			const project = engine.projects.get(o.job.config.factory.project);
			confined(project.path);
			const bind = o.job.config.factory.bind.find((b) => b.station === o.station.id);
			const model = bind?.runtime ? modelOf(bind.runtime) : undefined;
			// Coding agents run outside Piopio's sandbox (47), so an unattended station can't be held to it.
			if (isCodingAgent((model ?? engine.hub.defaultModel).provider)) throw new EngineError("INVALID", `${o.station.name} runs on Piopio's own agent for now: a coding agent can't be confined to the sandbox.`);
			const ref = await engine.sessions.create({
				kind: "build",
				cwd: o.worktree ? project.path : o.cwd,
				title: o.title,
				approvalMode: stationMode(o.station.kind),
				...(o.worktree ? { workOn: { kind: "worktree" as const, branch: o.worktree.branch, base: o.worktree.baseBranch }, startAt: o.worktree.baseCommit } : {}),
				// Fix works in the worktree Reproduce made: the project it belongs to is what it's trusted by.
				...(!o.worktree && o.station.kind === "implement" ? { projectPath: project.path } : {}),
				...(model ? { model } : {}),
				factory: { factory: o.job.factory, job: o.job.id, station: o.station.id, kind: o.station.kind, ...(o.job.trial ? { trial: true as const } : {}) },
			});
			const runtime = await engine.sessions.runtime(ref);
			const turn = await turnOf(runtime, ref.id, o.job.trial ? `${o.text}\n\n${trialNote(o.station.kind)}` : o.text, o.signal, o.attachment);
			return { ...(await checked(ref, runtime, turn)), cwd: engine.sessions.cwdOf(ref) ?? o.cwd };
		},
		async continueStation(conversation, text, signal) {
			const ref = build(conversation);
			await onModelThatWorks(conversation);
			const runtime = await engine.sessions.runtime(ref);
			return checked(ref, runtime, await turnOf(runtime, conversation, text, signal));
		},
		stopStation: (conversation) => engine.sessions.stopSession(conversation),
		project(id) {
			try {
				const p = engine.projects.get(id);
				return { path: p.path, branch: p.branch ?? "main" };
			} catch {
				return undefined;
			}
		},
		checkOf: (repo) => projectCheck(engine, repo),
		async tip(repo, branch) {
			const there = engine.workshop?.projectAt(repo);
			if (!there) return (await git(repo, ["rev-parse", branch])).trim();
			// Without GitHub, from what it knows: Ship says when the base moved (SF13).
			await engine.workshop!.fetch(there).catch((error: unknown) => log(`Factories: ${(error as Error).message}`));
			const tip = (await git(repo, ["rev-parse", "--verify", `refs/remotes/origin/${branch}`])).trim();
			// The folder Triage and Specify read. Nobody works in it; if something's in the way, it stays as it was.
			await git(repo, ["merge", "--ff-only", "--quiet", tip], { env: NO_HOOKS }).catch(() => "");
			return tip;
		},
		async run(command, cwd, repo, o): Promise<CommandRun> {
			confined(repo);
			const host = await worktrees(repo, o.trial);
			const network = host.network?.(repo);
			if (network) return runWorkshopCommand(engine.workshop!, network, command, cwd, o);
			const line = host.commandLine(command, cwd, repo);
			return runCommand(host.shell, line, cwd, o);
		},
		// Without hooks: they'd run outside the sandbox with nobody watching, and a job's agent can edit them (husky keeps
		// them in the project). What they check, Check does.
		git: (cwd, args) => git(cwd, args, { timeoutMs: 120_000, env: NO_HOOKS }),
		async baseWorktree(repo, commit, signal, trial) {
			confined(repo);
			const host = await worktrees(repo, trial);
			const id = randomUUID().slice(0, 8);
			const project = engine.projects.list().find((p) => p.path === repo);
			const there = engine.workshop?.projectAt(repo);
			const path = there ? engine.workshop!.worktree(there, `factory-base-${id}`) : join(engine.options.paths.home, "worktrees", project?.id ?? "other", `factory-base-${id}`);
			const branch = `factory-base/${id}`;
			if (!there) mkdirSync(join(path, ".."), { recursive: true });
			const remove = async () => void (await tearDownWorktree({ repo, branch, path, force: true }, host));
			// One that failed halfway (git couldn't write its index, found in FA-0b's run) goes too: nobody else would remove it.
			const setup = await setUpWorktree({ repo, branch, base: commit, path }, host, { signal }).catch(async (error: unknown) => {
				await remove().catch(() => undefined);
				throw error;
			});
			if (!setup.ok && setup.skipped !== "none") log(`Factory base worktree: Setup ${setup.timedOut ? "timed out" : `exited ${setup.exit}`}`);
			return { path, remove };
		},
		push: (cwd, branch, commit) => (inWorkshop(cwd) ? engine.github.push(cwd, commit, branch) : engine.github.pushBranch(cwd, branch, { noHooks: true })),
		remoteHead: (cwd, branch) => engine.github.remoteHead(cwd, branch),
		async openDraft(cwd, o) {
			const pr = await engine.github.openPullRequest(cwd, { ...o, draft: true });
			return { number: pr.number, url: pr.url };
		},
		async findPr(cwd, head) {
			const pr = await engine.github.pullRequestFrom(cwd, head);
			return pr ? { number: pr.number, url: pr.url, state: pr.state } : undefined;
		},
		closePr: (cwd, number) => engine.github.closePullRequest(cwd, number),
		async prStatus(cwd, number) {
			const repo = await engine.github.repoOf(cwd);
			const pr = await engine.github.pullRequest(`${repo.owner}/${repo.name}`, number);
			return {
				state: pr.state,
				draft: pr.draft,
				headSha: pr.headSha,
				...(pr.mergedBy ? { mergedBy: pr.mergedBy } : {}),
				summary: pr.summary,
				checks: pr.checks.map((c) => ({ name: c.name, ...(c.conclusion ? { conclusion: c.conclusion } : {}), ...(c.url ? { url: c.url } : {}) })),
				// Only the repository's own people reach the Ship card (SF12); bots and outsiders don't.
				comments: pr.comments.filter((c) => c.trusted && !c.bot && c.body.trim()).map((c) => ({ author: c.author, body: c.body, at: c.at, ...(c.url ? { url: c.url } : {}), ...(c.path ? { path: c.path } : {}) })),
			};
		},
		async mainChecks(cwd, branch) {
			const repo = await engine.github.repoOf(cwd);
			const { commit, url, summary, checks } = await engine.github.branchStatus(`${repo.owner}/${repo.name}`, branch);
			return { commit, url, summary, checks: checks.map((c) => ({ name: c.name, ...(c.conclusion ? { conclusion: c.conclusion } : {}), ...(c.url ? { url: c.url } : {}) })) };
		},
		async failingLogs(cwd, number) {
			const repo = await engine.github.repoOf(cwd);
			return engine.github.failingLogs(await engine.github.pullRequest(`${repo.owner}/${repo.name}`, number));
		},
		async rerunFailed(cwd, number) {
			const repo = await engine.github.repoOf(cwd);
			return engine.github.rerunFailed(await engine.github.pullRequest(`${repo.owner}/${repo.name}`, number));
		},
		async fetchBase(cwd, branch) {
			validBranch(branch);
			const there = engine.workshop?.projectAt(cwd);
			if (there) {
				await engine.workshop!.fetch(there);
				return (await git(cwd, ["rev-parse", "--verify", `refs/remotes/origin/${branch}`])).trim();
			}
			await engine.github.git(cwd, ["fetch", "--quiet", "--", "origin", `refs/heads/${branch}`]);
			return (await git(cwd, ["rev-parse", "FETCH_HEAD"])).trim();
		},
		async markReady(cwd, number) {
			const repo = await engine.github.repoOf(cwd);
			await engine.github.markReady(`${repo.owner}/${repo.name}`, number);
		},
		async beforeMerge(cwd, branch, number) {
			const { owner, name } = await engine.github.repoOf(cwd);
			const repo = `${owner}/${name}`;
			const [required, review] = await Promise.all([engine.github.requiredChecks(repo, branch), number === undefined ? false : engine.github.needsReview(repo, number)]);
			return { required, ...(review ? { review: true as const } : {}) };
		},
		async merge(cwd, number, sha) {
			const { owner, name } = await engine.github.repoOf(cwd);
			const repo = `${owner}/${name}`;
			const method = (await engine.github.mergeMethods(repo))[0];
			if (!method) throw new EngineError("INVALID", "The repository allows no way to merge a pull request.");
			const merged = await engine.github.mergePullRequest(repo, number, { sha, method });
			return { sha: merged.sha, method };
		},
		comment: (repo, issue, body) => engine.github.comment(repo, issue, body),
		commentThere: (repo, issue, marker) => engine.github.commentThere(repo, issue, marker),
		tracker: {
			async comment(issue, body) {
				await engine.trackers[issue.tracker!].comment(issue.key!, body, { ...(issue.account ? { account: issue.account } : {}) });
			},
			commentThere: async (issue, marker) => Boolean(await engine.trackers[issue.tracker!].commentWith(issue.key!, marker, issue.account)),
		},
		async endWorktree(job) {
			const conversations = implementsOf(job);
			const conversation = conversations[0];
			if (!conversation || !job.worktree || !(await folderThere(job.worktree))) return;
			// What wasn't committed is kept as a patch in the job's folder before the worktree goes (SF22), new files
			// included: they're staged first (the worktree is about to go, so its index doesn't matter).
			// A trial's inside its confinement: the repository's config can name programs that `add` runs (filters).
			if (job.trial) await this.run("git add -A", job.worktree, engine.projects.list().find((p) => p.id === job.config.factory.project)?.path ?? job.worktree, { timeoutMs: 120_000, signal: new AbortController().signal, trial: true });
			else await git(job.worktree, ["add", "-A"], { env: NO_HOOKS }).catch(() => "");
			const patch = await git(job.worktree, ["diff", "--cached", "--binary", "HEAD"]).catch(() => "");
			if (patch.trim()) writeFileSync(join(engine.factories.store.jobDir(job), "uncommitted.patch"), patch);
			for (const c of conversations) await engine.sessions.stopSession(c).catch(() => undefined);
			await engine.sessions.finish(build(conversation), "discard");
		},
		restoreWorktree(job) {
			const { worktree, branch } = job;
			if (!worktree || !branch) return Promise.resolve();
			const going = restoring.get(job.id);
			if (going) return going;
			const done = (async () => {
				const repo = engine.projects.get(job.config.factory.project).path;
				confined(repo);
				const host = await worktrees(repo, job.trial);
				const fetch = () => engine.github.git(repo, ["fetch", "--quiet", "--", "origin", `refs/heads/${branch}:refs/heads/${branch}`]);
				const setup = await restoreWorktree({ repo, branch, path: worktree, fetch }, host);
				if (setup) log(`Factory job ${job.id}: its worktree was gone; put back from ${branch}${setup.ok || setup.skipped !== "none" ? "" : `, though Setup ${setup.timedOut ? "timed out" : `exited ${setup.exit}`}`}.`);
			})().finally(() => restoring.delete(job.id));
			restoring.set(job.id, done);
			return done;
		},
		stationLeft(job, station) {
			const s = engine.sessions.list().find((x) => x.factory?.job === job.id && x.factory.station === station);
			const cwd = s && engine.sessions.cwdOf(s.ref);
			return s && cwd ? { conversation: s.ref.id, cwd } : undefined;
		},
		async setUpAgain(job, signal) {
			if (!job.worktree) return undefined;
			const repo = engine.projects.get(job.config.factory.project).path;
			confined(repo);
			const setup = await runSetup(repo, job.worktree, await worktrees(repo, job.trial), { signal });
			return setup.ok || setup.skipped !== "none" ? undefined : `${setup.timedOut ? "timed out" : `exited ${setup.exit}`}${setup.lastLines ? `: ${setup.lastLines.split("\n").slice(-3).join(" ⏎ ")}` : ""}`;
		},
		keepAwake(on) {
			if (process.platform !== "darwin") return;
			if (on && !caffeinate) {
				caffeinate = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
				caffeinate.on("exit", () => (caffeinate = undefined));
				caffeinate.on("error", () => (caffeinate = undefined));
			} else if (!on && caffeinate) {
				caffeinate.kill();
				caffeinate = undefined;
			}
		},
		refusal: (job) => engine.factoryReservations.refusal(job),
		// A reminder is the gate's decision again, as a notification that says how long it has waited (SF22).
		remind: (job, days) => {
			if (!job.gate) return;
			engine.decisions.remind([decisionOf(engine.factories, job, job.gate)], days);
		},
		hold: () => engine.hub.budget.holdReason(),
		off: () => !engine.factoriesOn(),
		leftoverJobs: () => engine.factoryReservations.leftoverJobs(),
		declinedIssue: (factory, issue, why) => engine.factoryIntake.declined(factory, issue, why),
		askedIssue: (factory, issue) => engine.factoryIntake.asked(factory, issue),
		requeue: async (job) => void (await engine.factoryIntake.requeue(job, { cancel: true })),
		takeLeftover: (job) => engine.factoryReservations.takeLeftover(job),
		log,
	};
}

/**
 * The factory's reservations (SF17), over the engine's jobs, the day's spend and Piopio's monthly budget, kept in
 * factories/reservations.json so a quit loses none of what was spent.
 */
export function factoryReservations(engine: Engine): Reservations {
	return new Reservations(
		{
			job: (id) => engine.factories.job(id),
			factory: (id) => engine.factories.get(id),
			spentToday: (id) => engine.factories.spentToday(id),
			monthLeft: () => {
				const s = engine.hub.budget.state();
				if (s.limitUsd === undefined || s.state === "allowed") return undefined;
				return Math.max(0, s.limitUsd - s.spentUsd);
			},
		},
		join(engine.options.paths.home, "factories", "reservations.json"),
	);
}

/**
 * What a model request costs a factory (SF17): a plan, nothing (a model on this Mac, a free route, the scripted
 * model of tests), a known price per million tokens, or no known price, which doesn't run.
 */
export function pricingOf(engine: Engine, model: { provider: string; id: string; cost?: Record<string, number> }): Pricing {
	if (model.provider === "faux" || engine.hub.isLocalProvider(model.provider) || model.id.endsWith(":free")) return { kind: "free" };
	if (engine.hub.billedToPlan(model.provider, 0)) return { kind: "plan" };
	const input = model.cost?.input ?? 0;
	const output = model.cost?.output ?? 0;
	if (input > 0 || output > 0) return { kind: "priced", input, output };
	return { kind: "unknown", model: `${model.provider}/${model.id}` };
}

/** The request guard for a factory station's session: its station's output cap, and the factory's reservations. */
export function factoryGuard(engine: Engine, reservations: Reservations): (entry: CatalogEntry) => ExtensionFactory | undefined {
	return (entry) => {
		if (!entry.factory) return undefined;
		let job;
		try {
			job = engine.factories.job(entry.factory.job);
		} catch {
			return undefined;
		}
		const limits = effectiveLimits(job, engine.factories.get(job.factory));
		const cap = job.config.factory.bind.find((b) => b.station === entry.factory!.station)?.outputCap ?? limits.outputCap;
		return factoryRequestGuard({ job: job.id, cap, reservations, pricing: (model) => pricingOf(engine, model) });
	};
}
