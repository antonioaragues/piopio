/**
 * What the user changed in something that waits, before answering it (docs/spec/59 §4.2): one file, by decision id, so
 * a change survives a restart as an agent's approval does. A change goes with its decision. What it says is never logged.
 */
import { rmSync } from "node:fs";
import type { MadeEdit } from "@piopio/runtime";
import { readJsonFile, writeFileAtomic } from "./atomic.js";

/** `base`: the hash of what was asked, which the edits are to. `by` and `conversation`: the latest change's. */
export type Revision = { base: string; by: "you" | "piopio"; at: string; conversation?: string; edits: MadeEdit[] };

export class Revisions {
	private readonly all: Map<string, Revision>;

	/** Without a file they last as long as the engine (tests). */
	constructor(private readonly file?: string) {
		const kept = file ? readJsonFile<Record<string, Revision>>(file, () => ({})) : {};
		this.all = new Map(Object.entries(kept));
	}

	get(id: string): Revision | undefined {
		return this.all.get(id);
	}

	ids(): string[] {
		return [...this.all.keys()];
	}

	set(id: string, revision: Revision | undefined): void {
		if (!revision && !this.all.has(id)) return;
		if (revision) this.all.set(id, revision);
		else this.all.delete(id);
		if (!this.file) return;
		if (this.all.size) writeFileAtomic(this.file, JSON.stringify(Object.fromEntries(this.all)), { mode: 0o600 });
		else rmSync(this.file, { force: true });
	}
}
