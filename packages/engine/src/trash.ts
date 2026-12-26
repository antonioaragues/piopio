/**
 * Moves a file or folder to the Trash and can bring it back for a while: Undo for hooks, skills and subagents.
 *
 * macOS may let the engine put something in ~/.Trash and not take it out (that needs Full Disk Access), so a copy waits
 * in a private temporary folder. Undo moves the original back when it can, and else writes the copy where it was; the
 * Trash then keeps its own.
 */
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { EngineError } from "./models.js";
import { moveToTrash } from "./sessions.js";

/** How long Undo works. */
const KEPT_MS = 10 * 60_000;

type Moved = { from: string; trashed: string; copy: string; timer: NodeJS.Timeout };

export class UndoableTrash {
	private readonly moved = new Map<string, Moved>();

	/** Moves `path` to `trash`; the id undoes it. */
	move(path: string, trash: string): string {
		const id = randomUUID();
		// mkdtemp's folder is only yours to read (0700).
		const copy = join(mkdtempSync(join(tmpdir(), "piopio-undo-")), basename(path));
		let trashed: string;
		try {
			cpSync(path, copy, { recursive: true, verbatimSymlinks: true });
			trashed = moveToTrash(path, trash);
		} catch (error) {
			rmSync(dirname(copy), { recursive: true, force: true });
			throw error;
		}
		const timer = setTimeout(() => this.forget(id), KEPT_MS);
		timer.unref();
		this.moved.set(id, { from: path, trashed, copy, timer });
		return id;
	}

	/** Puts it back where it was. Never over something made there since. */
	restore(id: string): void {
		const m = this.moved.get(id);
		if (!m) throw new EngineError("NOT_FOUND", "It's too late to undo that here. It's still in the Trash.");
		if (present(m.from)) throw new EngineError("CONFLICT", `There's a new ${basename(m.from)} in its place. The old one is in the Trash.`);
		mkdirSync(dirname(m.from), { recursive: true });
		try {
			renameSync(m.trashed, m.from);
		} catch {
			cpSync(m.copy, m.from, { recursive: true, verbatimSymlinks: true });
		}
		this.forget(id);
	}

	/** Every copy goes (the engine stops). */
	close(): void {
		for (const id of [...this.moved.keys()]) this.forget(id);
	}

	private forget(id: string): void {
		const m = this.moved.get(id);
		if (!m) return;
		clearTimeout(m.timer);
		this.moved.delete(id);
		rmSync(dirname(m.copy), { recursive: true, force: true });
	}
}

/** Something is there, a broken link included. */
function present(path: string): boolean {
	return existsSync(path) || Boolean(lstatSync(path, { throwIfNoEntry: false }));
}
