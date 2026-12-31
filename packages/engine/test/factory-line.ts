import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Job, Preset } from "../src/factories/model.js";
import { FactoryRunner, type RunnerHost, type Turn } from "../src/factories/runner.js";
import { Factories } from "../src/factories/service.js";
import { restoreWorktree } from "../src/worktree-setup.js";

/**
 * A factory's line for tests (docs/spec/56): a repository, a factory on it and its runner. The stations' models and
 * GitHub are fakes, driven by a Script; git, the worktrees and the commands are real, so evidence is about real commits.
 */

export const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

export const BRIEF = `## What changes
A feature file appears.

## Done when
1. **critical** The feature file exists. Check: \`test -f feature.txt\`
2. The readme is still there (**keeps working**). Check: \`test -f README.md\`

## Won't do
Anything else.`;

export type Script = {
	brief?: string;
	/** What Implement does in its worktree on each of its turns (the first, then rounds and returns). */
	implement?: ((cwd: string) => void)[];
	review?: string[];
	check?: string;
	/** Another playbook (Bug fixer's), and what Triage answers. */
	playbook?: string;
	triage?: string;
	/** What an Implement says at the end of its turns, in order. */
	says?: string[];
	/** What Research and Design write, by station id, turn after turn. */
	notes?: Record<string, string[]>;
	/** Preset for the test factory; defaults to supervised so step-by-step gate tests stop at the brief. */
	preset?: Preset;
};

export function setup(script: Script = {}) {
	const home = mkdtempSync(join(tmpdir(), "piopio-runner-"));
	const repo = join(home, "shop");
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	writeFileSync(join(repo, "README.md"), "shop\n");
	git(repo, "add", "-A");
	git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
	const calls: string[] = [];
	/** What each station was told when it started, by its id. */
	const told: Record<string, string> = {};
	const prs: { number: number; head: string; state: "open" | "closed" | "merged"; draft: boolean; mergedBy?: string }[] = [];
	/** What GitHub's checks say on the pushed head, and each failing check's log. */
	const ci = { summary: "passing" as "pending" | "passing" | "failing" | "none", log: "Error: expected 1 to be 2", running: false, attempt: 1, again: undefined as (() => void) | undefined };
	/** What GitHub's checks say on main, and the models whose plan ran out (`default`: the default one). */
	const main = { summary: "passing" as "pending" | "passing" | "failing" | "none", commit: "3ef5a45" };
	const out = new Map<string, { who: string; credits?: true; until?: number }>();
	const clock = { now: undefined as number | undefined };
	const now = () => clock.now ?? Date.now();
	const remote = new Map<string, string>();
	/** What GitHub requires before a merge. */
	const protection = { required: ["test"] as string[], review: false, down: false };
	let implementTurn = 0;
	let reviewTurn = 0;
	let saysTurn = 0;
	/** Comments on issues, as GitHub has them. */
	const comments: { repo: string; issue: number; body: string }[] = [];
	const factories = new Factories({ home, skillsRoot: join(home, "skills"), project: (id) => (id === "p1" ? { id, name: "shop", path: repo, git: true, trusted: true } : undefined), changed: () => {}, outOf: (r) => out.get(r ?? "default"), now });
	const turn = (conversation: string, text: string): Turn => ({ conversation, text, usd: 0.1, turns: 1, ms: 1000 });
	const fail = { pr: false, findPr: false, comment: false };
	const host: RunnerHost = {
		async startStation(o) {
			calls.push(`start:${o.station.id}`);
			told[o.station.id] = o.text;
			if (o.station.kind === "research" || o.station.kind === "design") return { ...turn(`c-${o.station.id}`, script.notes?.[o.station.id]?.shift() ?? `${o.station.name} says.`), cwd: o.cwd };
			if (o.station.kind === "specify") return { ...turn("c-specify", script.brief ?? BRIEF), cwd: o.cwd };
			if (o.station.kind === "triage") return { ...turn("c-triage", script.triage ?? "The total is wrong.\nVerdict: accept"), cwd: o.cwd };
			if (o.station.kind === "implement" && !o.worktree) {
				// Fix works where Reproduce did, in a conversation of its own.
				script.implement?.[implementTurn++]?.(o.cwd);
				return { ...turn(`c-${o.station.id}`, script.says?.[saysTurn++] ?? "Done."), cwd: o.cwd };
			}
			if (o.station.kind === "implement") {
				const cwd = join(home, "worktrees", o.job.id);
				git(repo, "worktree", "add", "-q", "-b", o.worktree!.branch, cwd, o.worktree!.baseCommit);
				(script.implement?.[implementTurn++] ?? ((c: string) => writeFileSync(join(c, "feature.txt"), "on\n")))(cwd);
				return { ...turn(`c-${o.station.id}`, script.says?.[saysTurn++] ?? "Done."), cwd };
			}
			return { ...turn(`c-${o.station.id}`, script.review?.[reviewTurn++] ?? "All good.\nVerdict: ship"), cwd: o.cwd };
		},
		async continueStation(conversation, text) {
			calls.push(`continue:${conversation}:${text.split("\n")[0]}`);
			const note = script.notes?.[conversation.slice(2)]?.shift();
			if (note !== undefined) return turn(conversation, note);
			const job = factories.list().flatMap((f) => factories.store.jobsOf(f.id)).filter((j) => j.worktree).at(-1)!;
			script.implement?.[implementTurn++]?.(job.worktree!);
			return turn(conversation, script.says?.[saysTurn++] ?? "Fixed.");
		},
		async stopStation(c) {
			calls.push(`stop:${c}`);
		},
		project: () => ({ path: repo, branch: "main" }),
		checkOf: async () => script.check,
		tip: async (r, branch) => git(r, "rev-parse", branch).trim(),
		async run(command, cwd) {
			const r = spawnSync("/bin/sh", ["-c", command], { cwd, encoding: "utf8" });
			return { exit: r.status, output: `${r.stdout}${r.stderr}`, ms: 5, timedOut: false };
		},
		git: async (cwd, args) => git(cwd, ...args),
		async baseWorktree(r, commit) {
			const path = join(home, "base", commit.slice(0, 7) + Math.random().toString(36).slice(2, 6));
			git(r, "worktree", "add", "-q", "--detach", path, commit);
			return { path, remove: async () => void git(r, "worktree", "remove", "--force", path) };
		},
		async push(cwd, branch) {
			calls.push(`push:${branch}`);
			remote.set(branch, git(cwd, "rev-parse", "HEAD").trim());
		},
		remoteHead: async (_cwd, branch) => remote.get(branch),
		async openDraft(_cwd, o) {
			calls.push(`pr:${o.head}->${o.base}`);
			if (fail.pr) throw new Error("Piopio quit");
			prs.push({ number: prs.length + 1, head: o.head, state: "open", draft: true });
			return { number: prs.length, url: `https://github.com/o/shop/pull/${prs.length}` };
		},
		async findPr(_cwd, head) {
			if (fail.findPr) throw new Error("GitHub didn't answer");
			const pr = prs.findLast((p) => p.head === head);
			return pr ? { number: pr.number, url: `https://github.com/o/shop/pull/${pr.number}`, state: pr.state } : undefined;
		},
		async closePr(_cwd, n) {
			calls.push(`close:${n}`);
			prs[n - 1]!.state = "closed";
		},
		async prStatus(_cwd, n) {
			const pr = prs[n - 1]!;
			const checks = ci.summary === "none" ? [] : [{ name: "test", ...(ci.summary === "pending" ? {} : { conclusion: ci.summary === "passing" ? "success" : "failure", url: `https://github.com/o/shop/actions/runs/7/job/${ci.attempt}` }) }, ...(ci.running ? [{ name: "lint" }] : [])];
			return { state: pr.state, draft: pr.draft, headSha: remote.get(pr.head) ?? "", ...(pr.mergedBy ? { mergedBy: pr.mergedBy } : {}), summary: ci.summary, checks, comments: [] };
		},
		async rerunFailed(_cwd, n) {
			if (!ci.again) return false;
			calls.push(`rerun:${n}`);
			ci.again();
			return true;
		},
		mainChecks: async () => ({ commit: main.commit, url: `https://github.com/o/shop/commit/${main.commit}`, summary: main.summary, checks: [{ name: "test", ...(main.summary === "pending" ? {} : { conclusion: main.summary === "failing" ? "failure" : "success", url: "https://github.com/o/shop/actions/runs/9" }) }] }),
		failingLogs: async () => [{ name: "test", log: ci.log }],
		fetchBase: async (_cwd, branch) => git(repo, "rev-parse", branch).trim(),
		async markReady(_cwd, n) {
			calls.push(`ready:${n}`);
			prs[n - 1]!.draft = false;
		},
		async beforeMerge() {
			if (protection.down) throw new Error("GitHub didn't answer");
			return { required: protection.required, ...(protection.review ? { review: true as const } : {}) };
		},
		async merge(_cwd, n, sha) {
			calls.push(`merge:${n}@${sha.slice(0, 7)}`);
			const pr = prs[n - 1]!;
			if (remote.get(pr.head) !== sha) throw new Error("GitHub said 409: Head branch was modified.");
			pr.state = "merged";
			return { sha: `m${sha.slice(0, 6)}`, method: "squash" };
		},
		async comment(repoName, issue, body) {
			calls.push(`comment:#${issue}`);
			comments.push({ repo: repoName, issue, body });
			if (fail.comment) throw new Error("Piopio quit");
		},
		commentThere: async (_repo, issue, marker) => comments.some((c) => c.issue === issue && c.body.includes(marker)),
		async restoreWorktree(job) {
			if (!job.worktree || !job.branch) return;
			if (await restoreWorktree({ repo, branch: job.branch, path: job.worktree }, { scripts: () => ({ trusted: true }), commandLine: (c) => c, shell: "/bin/sh" })) calls.push(`restored:${job.id}`);
		},
		stationLeft(job, station) {
			const cwd = join(home, "worktrees", job.id);
			return station === "implement" && existsSync(cwd) ? { conversation: `c-${station}`, cwd } : undefined;
		},
		async setUpAgain(job) {
			calls.push(`setup-again:${job.id}`);
			return undefined;
		},
		async endWorktree(job) {
			calls.push(`end:${job.status}`);
			if (job.worktree && existsSync(job.worktree)) git(repo, "worktree", "remove", "--force", job.worktree);
		},
		log: () => {},
		now,
	};
	const runner = new FactoryRunner(factories, host);
	const created = factories.create({ project: "p1", ...(script.playbook ? { playbook: script.playbook } : {}) });
	if ((script.preset ?? "supervised") !== created.preset) factories.update(created.id, { preset: script.preset ?? "supervised" });
	const factory = factories.activate(created.id);
	const refusals = new Map<string, { why: string; day?: true }>();
	host.refusal = (job) => {
		const why = refusals.get(job);
		refusals.delete(job);
		return why;
	};
	/** Adds an item and runs the line until it waits. */
	const start = async (title = "Add the feature") => {
		if (!factories.get(factory.id).baseCheck) await runner.checkBase(factory.id);
		factories.addItem(factory.id, { title });
		await runner.kick(factory.id);
		return factories.jobs(factory.id).at(-1)!;
	};
	/** The job once the line has stopped moving it: at a gate, ended, or failed. */
	const settled = async (id: string) => {
		for (let i = 0; i < 600; i++) {
			const j = factories.job(id);
			if (j.status === "waiting_ci") {
				await runner.watchPullRequests();
				continue;
			}
			if (j.status !== "working" && j.status !== "queued") return j;
			await Promise.all(runner.kickAll());
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error(`The job didn't settle: ${factories.job(id).status} at ${factories.job(id).station}`);
	};
	/** Answers the job's gate and runs the line until it waits again. */
	const answer = async (job: Job, a: string, o: { text?: string; head?: string } = {}) => {
		const gate = factories.job(job.id).gate!;
		await runner.answer(job.id, { gate: gate.id, answer: a, ...o, ...(gate.head && !o.head ? { head: gate.head } : {}) });
		return settled(job.id);
	};
	return { home, repo, factories, runner, factory, host, calls, told, prs, remote, fail, ci, comments, settled, start, answer, refusals, main, out, clock, protection };
}
