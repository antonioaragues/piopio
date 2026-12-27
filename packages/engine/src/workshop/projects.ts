/**
 * A server's projects (docs/spec/56 SF38, SF39): their files live in the workshop, and the engine reaches them only
 * through commands there. What comes from GitHub goes through a repository of the engine's own, which has the keys and
 * nothing the project's commands can write: it fetches there, and hands the commits over as a bundle.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { EngineError } from "../models.js";
import type { Workshop, WorkshopRunOptions } from "./client.js";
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

	/** Brings `url` into a new project: its branches as origin's, and its main branch checked out. */
	async clone(project: string, url: string): Promise<string> {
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
			return cwd;
		} catch (error) {
			rmSync(mirror, { recursive: true, force: true });
			throw error;
		}
	}

	/** What's new at origin, in the project's `origin/*`, as `git fetch --prune` leaves it. */
	async fetch(project: string): Promise<void> {
		await this.o.git(this.mirror(project), ["fetch", "--quiet", "--prune", "--tags", "origin"], 600_000);
		await this.handOver(project);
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

	private async must(cwd: string, args: string[]): Promise<Buffer> {
		const r = await this.git(cwd, args);
		if (r.exit !== 0) throw new EngineError("INVALID", `git ${args[0]} failed in the workshop: ${r.err.toString().trim()}`);
		return r.out;
	}
}
