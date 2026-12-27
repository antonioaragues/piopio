/**
 * A server's projects (docs/spec/56 SF38, SF39): their files live in the workshop, and the engine reaches them only
 * through commands there. What comes from GitHub goes through a repository of the engine's own, which has the keys and
 * nothing the project's commands can write: it fetches there, and hands the commits over as a bundle.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EngineError } from "../models.js";
import type { Workshop, WorkshopRunOptions } from "./client.js";
import { oneAtATime } from "../sessions/one-at-a-time.js";
import { quote } from "./tools.js";

/** git with the engine's sign-in, in a folder of the engine's. */
export type SignedInGit = (cwd: string, args: string[], timeoutMs?: number) => Promise<string>;

export class WorkshopProjects {
	/** `mirrors`: the engine's own repositories. `work`: the workshop's folder, as it sees it. */
	constructor(
		readonly workshop: Workshop,
		private readonly o: { mirrors: string; work?: string; git: SignedInGit },
	) {}

	/** Where a project's repository is, as the workshop sees it. The engine has no such folder. */
	folder(project: string): string {
		return `${this.root}/${project}/repo`;
	}

	/** A worktree of a project's, beside its repository. */
	worktree(project: string, id: string): string {
		return `${this.root}/${project}/worktrees/${id}`;
	}

	/** A folder of the engine's own work in the project that `path` is in, beside its repository. */
	beside(path: string, name: string): string {
		return `${this.root}/${this.projectAt(path) ?? ""}/${name}`;
	}

	/** The project whose folder `path` is in, or nothing: then it's the engine's own. */
	projectAt(path: string): string | undefined {
		return path.startsWith(`${this.root}/`) ? path.slice(this.root.length + 1).split("/")[0] || undefined : undefined;
	}

	private get root(): string {
		return `${this.o.work ?? "/work"}/projects`;
	}

	/** git in the workshop, as the project's user, with its answer whatever it is. */
	async git(cwd: string, args: readonly string[], o: WorkshopRunOptions = {}) {
		const project = this.projectAt(cwd);
		if (!project) throw new Error(`${cwd} isn't a project of the workshop.`);
		return this.workshop.run(project, `exec git ${args.map(quote).join(" ")}`, { ...o, cwd, env: { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", ...o.env } });
	}

	/** Whether nothing is there under that name: a project you removed leaves its files, as on a Mac. */
	async free(project: string): Promise<boolean> {
		return !existsSync(this.mirror(project)) && (await this.workshop.run(project, `[ -z "$(ls -A)" ]`)).exit === 0;
	}

	/** Brings `url` into a new project (`free`): its branches as origin's, and its main branch checked out. */
	async clone(project: string, url: string): Promise<{ path: string; branch: string }> {
		const mirror = this.mirror(project);
		mkdirSync(this.o.mirrors, { recursive: true });
		rmSync(mirror, { recursive: true, force: true });
		const cwd = this.folder(project);
		try {
			await this.o.git(this.o.mirrors, ["clone", "--quiet", "--bare", "--", url, mirror], 600_000);
			// A bare clone keeps no rule for fetching.
			await this.o.git(mirror, ["config", "remote.origin.fetch", "+refs/heads/*:refs/heads/*"]);
			const main = (await this.o.git(mirror, ["symbolic-ref", "--short", "HEAD"])).trim();
			await this.must(cwd, ["init", "--quiet", "-b", main]);
			await this.must(cwd, ["remote", "add", "origin", url]);
			// Nothing to hand over from a repository with no commits.
			if (await this.handOver(project)) await this.must(cwd, ["checkout", "--quiet", "-B", main, "--track", `origin/${main}`]);
			await this.must(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${main}`]).catch(() => undefined);
			return { path: cwd, branch: main };
		} catch (error) {
			rmSync(mirror, { recursive: true, force: true });
			// What it had begun, in a folder that was empty.
			await this.workshop.run(project, "find . -mindepth 1 -delete").catch(() => undefined);
			throw error;
		}
	}

	/** What's new at origin, in the project's `origin/*`, as `git fetch --prune` leaves it. */
	async fetch(project: string): Promise<void> {
		// Two jobs of a factory may ask at once, and git locks its refs.
		await oneAtATime(`mirror:${this.mirror(project)}`, async () => {
			await this.o.git(this.mirror(project), ["fetch", "--quiet", "--prune", "--tags", "origin"], 600_000);
			await this.handOver(project);
		});
	}

	/** The engine's own repository of the project at `path`: what it knows of origin, which nothing there can change. */
	mirrorOf(path: string): string {
		return this.mirror(this.projectAt(path) ?? "");
	}

	/**
	 * Publishes `source` (a commit or a branch there) as origin's `branch`, never with force: the commit comes out as a
	 * bundle, is checked to be that one, and goes out from the engine's own repository (SF39). Returns the commit.
	 */
	async push(cwd: string, source: string, branch: string): Promise<string> {
		const project = this.projectAt(cwd);
		if (!project) throw new Error(`${cwd} isn't a project of the workshop.`);
		const mirror = this.mirror(project);
		const commit = (await this.must(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${source}^{commit}`])).toString().trim();
		// Asked for by its name, it's that one or none (SF13).
		if (!/^[0-9a-f]{40,64}$/.test(commit) || (/^[0-9a-f]{40,64}$/.test(source) && commit !== source)) throw new EngineError("INVALID", "The workshop didn't say which commit to publish.");
		const id = randomBytes(6).toString("hex");
		const out = `refs/piopio/out/${id}`;
		try {
			// Only what the engine's repository doesn't have travels.
			const has = async (at: string) => this.o.git(mirror, ["cat-file", "-e", `${at}^{commit}`]).then(() => true, () => false);
			if (!(await has(commit))) {
				const theirs = new Set((await this.must(cwd, ["for-each-ref", "--format=%(objectname)", "refs/remotes/origin"])).toString().split("\n"));
				const known: string[] = [];
				for (const at of theirs) if (/^[0-9a-f]{40,64}$/.test(at) && (await has(at))) known.push(at);
				await this.must(cwd, ["update-ref", out, commit]);
				const bundle = await this.must(cwd, ["bundle", "create", "--quiet", "-", out, ...known.map((at) => `^${at}`)], 600_000);
				const scratch = mkdtempSync(join(this.o.mirrors, "bundle-"));
				try {
					const file = join(scratch, "b");
					writeFileSync(file, bundle);
					// Made by whatever ran there: its objects are checked before they're kept.
					await this.o.git(mirror, ["-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", file, `${out}:${out}`], 600_000);
				} finally {
					rmSync(scratch, { recursive: true, force: true });
				}
				const came = (await this.o.git(mirror, ["rev-parse", "--verify", "--quiet", out])).trim();
				if (came !== commit) throw new EngineError("CONFLICT", "The commit that came out of the workshop isn't the one asked for, so nothing was published.");
			}
			await this.o.git(mirror, ["push", "--quiet", "--", "origin", `${commit}:refs/heads/${branch}`], 600_000);
			await this.o.git(mirror, ["update-ref", `refs/heads/${branch}`, commit]);
		} finally {
			await this.git(cwd, ["update-ref", "-d", out]).catch(() => undefined);
			await this.o.git(mirror, ["update-ref", "-d", out]).catch(() => undefined);
		}
		// As a push leaves it there. It's out already, whatever these say.
		await this.git(cwd, ["update-ref", `refs/remotes/origin/${branch}`, commit]).catch(() => undefined);
		return commit;
	}

	/** Files of a project's folder that travel apart from git; links and what isn't there are left out. */
	async readFiles(cwd: string, names: readonly string[]): Promise<{ name: string; data: Buffer }[]> {
		const files: { name: string; data: Buffer }[] = [];
		for (const name of names) {
			const r = await this.workshop.run(this.projectAt(cwd) ?? "", `p=${quote(`./${name}`)}; [ -f "$p" ] && [ ! -L "$p" ] || exit 44; exec cat -- "$p"`, { cwd });
			if (r.exit === 44) continue;
			if (r.exit !== 0) throw new EngineError("INVALID", `${name} couldn't be read in the workshop: ${r.err.toString().trim()}`);
			files.push({ name, data: r.out });
		}
		return files;
	}

	/** Writes them, never over one that's there. */
	async writeFiles(cwd: string, files: readonly { name: string; data: Buffer }[]): Promise<void> {
		for (const { name, data } of files) {
			const r = await this.workshop.run(this.projectAt(cwd) ?? "", `p=${quote(`./${name}`)}; { [ -e "$p" ] || [ -L "$p" ]; } && exit 0; umask 077; mkdir -p -- "$(dirname -- "$p")" && cat > "$p"`, { cwd, input: data });
			if (r.exit !== 0) throw new EngineError("INVALID", `${name} couldn't be written in the workshop: ${r.err.toString().trim()}`);
		}
	}

	private mirror(project: string): string {
		return join(this.o.mirrors, `${project}.git`);
	}

	/** The mirror's branches and tags into the project; only the commits it doesn't have travel. False: there are none at all. */
	private async handOver(project: string): Promise<boolean> {
		const mirror = this.mirror(project);
		const cwd = this.folder(project);
		const refs = async (list: string) => new Map(list.split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]));
		const format = "--format=%(refname) %(objectname)";
		const ours = await refs(await this.o.git(mirror, ["for-each-ref", format, "refs/heads", "refs/tags"]));
		if (!ours.size) return false;
		const theirs = await refs((await this.must(cwd, ["for-each-ref", format, "refs/remotes/origin", "refs/tags"])).toString());
		const there = (ref: string) => ref.replace(/^refs\/heads\//, "refs/remotes/origin/");
		const changed = [...ours].filter(([ref, at]) => theirs.get(there(ref)) !== at).map(([ref]) => ref);
		const gone = [...theirs.keys()].filter((ref) => ref.startsWith("refs/remotes/origin/") && ref !== "refs/remotes/origin/HEAD" && ![...ours.keys()].some((o) => there(o) === ref));
		if (changed.length) {
			// What it says it has, only as far as this repository knows it too.
			const known: string[] = [];
			for (const at of new Set(theirs.values())) if (/^[0-9a-f]{40,64}$/.test(at) && (await this.o.git(mirror, ["cat-file", "-e", at]).then(() => true, () => false))) known.push(at);
			const scratch = mkdtempSync(join(this.o.mirrors, "bundle-"));
			try {
				const file = join(scratch, "b");
				const pack = (not: string[]) => this.o.git(mirror, ["bundle", "create", "--quiet", file, ...changed, ...not.map((at) => `^${at}`)], 600_000);
				// A branch moved back to a commit it already has: git makes no bundle without commits, so it goes whole.
				await pack(known).catch(() => pack([]));
				const inside = `"$(git rev-parse --absolute-git-dir)/piopio-in.bundle"`;
				const r = await this.workshop.run(project, `f=${inside}; cat > "$f" && git fetch --quiet --no-tags --no-write-fetch-head "$f" ${changed.map((ref) => quote(`+${ref}:${there(ref)}`)).join(" ")}; e=$?; rm -f "$f"; exit $e`, { cwd, input: readFileSync(file) });
				if (r.exit !== 0) throw new EngineError("INVALID", `The project's commits didn't get to the workshop: ${r.err.toString().trim()}`);
			} finally {
				rmSync(scratch, { recursive: true, force: true });
			}
		}
		for (const ref of gone) await this.must(cwd, ["update-ref", "-d", ref]);
		return true;
	}

	private async must(cwd: string, args: string[], timeoutMs?: number): Promise<Buffer> {
		const r = await this.git(cwd, args, timeoutMs ? { timeoutMs } : {});
		if (r.exit !== 0) throw new EngineError("INVALID", `git ${args[0]} failed in the workshop: ${r.err.toString().trim()}`);
		return r.out;
	}
}
