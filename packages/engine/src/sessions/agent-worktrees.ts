/**
 * A worktree the agent makes from its own terminal (docs/design/j3-ideas): Claude Code or Codex run `git worktree
 * add` and work there, and the conversation goes on saying the project's branch. At a turn's start the project's
 * worktrees are listed; at its end, if exactly one new one is there that no conversation of Piopio's works in, the
 * conversation follows it: its folder, its branch, Changes and the terminal.
 */
import { realpathSync } from "node:fs";
import type { CatalogEntry } from "./catalog-entry.js";
import { listWorktrees, status } from "../git.js";

export type Adopted = { path: string; branch: string; base: string };

const real = (path: string): string => {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
};

export class AgentWorktrees {
	private before = new Map<string, Promise<Set<string> | undefined>>();

	constructor(
		private readonly host: {
			entries(): Iterable<CatalogEntry>;
			adopt(entry: CatalogEntry, worktree: Adopted): Promise<void>;
			log(line: string): void;
		},
	) {}

	/** A Build conversation working in its project's own folder; not a task's, a side's, a factory's or a remote one. */
	static watches(entry: CatalogEntry): boolean {
		return entry.ref.kind === "build" && Boolean(entry.cwd) && (!entry.worktree || Boolean(entry.worktree.finished)) && !entry.taskWork && !entry.factory && !entry.remote && !entry.side && !entry.parent;
	}

	/** Its turn started: what worktrees there are now (once a turn). */
	started(entry: CatalogEntry): void {
		if (this.before.has(entry.ref.id) || !AgentWorktrees.watches(entry)) return;
		this.before.set(
			entry.ref.id,
			listWorktrees(entry.cwd!).then(
				(list) => new Set(list.map((w) => real(w.path))),
				() => undefined,
			),
		);
	}

	/** Its turn ended: one new worktree of nobody's, and it follows it. */
	async ended(entry: CatalogEntry): Promise<void> {
		// Taken at once: the idle state can come twice, and only one may look.
		const pending = this.before.get(entry.ref.id);
		this.before.delete(entry.ref.id);
		const before = await pending;
		if (!before || !AgentWorktrees.watches(entry)) return;
		const now = await listWorktrees(entry.cwd!).catch(() => []);
		const taken = new Set([...this.host.entries()].flatMap((e) => (e.cwd ? [real(e.cwd)] : [])));
		const fresh = now.filter((w) => w.branch && !before.has(real(w.path)) && !taken.has(real(w.path)));
		if (fresh.length !== 1) {
			if (fresh.length > 1) this.host.log(`${entry.ref.id}: its agent made ${fresh.length} worktrees; the conversation stays where it is.`);
			return;
		}
		const base = (await status(entry.cwd!).catch(() => undefined))?.branch ?? "HEAD";
		await this.host.adopt(entry, { path: real(fresh[0]!.path), branch: fresh[0]!.branch!, base });
	}
}
