/**
 * Setting up your cloud as it goes (docs/spec/30 §3.3, 33 §4): one operation at a time, kept in a file so it's known
 * after Settings closed, the app quit or the engine stopped halfway. Steps in order; what it made that may still be
 * there (`left`: a rented machine, an install over SSH) is kept until it's taken away, so nothing billed is forgotten.
 * The file has no secrets: what Remove needs (the provider's token) stays in the Keychain.
 */
import type { CloudOperation } from "@piopio/protocol";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { readJsonFile, writeFileAtomic } from "./atomic.js";
import { EngineError } from "./models.js";

/** What an operation made that may be left: enough to take it away again (the machine's id, the SSH address). */
export type Left = { provider: "hetzner"; serverId: number; name: string } | { provider: "ssh"; address: string; system: "linux" | "mac"; name: string };

type Kept = CloudOperation & { leftDetail?: Left };

/** What the work sees: move to a step, say what's happening, note what it made, and whether it was cancelled. */
export interface OperationRun {
	readonly signal: AbortSignal;
	/** The step now going (the one before is done). Throws once the operation was cancelled, so work stops at a step. */
	step(id: string, detail?: string): void;
	detail(text: string): void;
	/** What it made that would be left if it stopped now; none once it's gone again. */
	left(what: Left | undefined): void;
}

export class CloudOperations {
	private current: Kept | undefined;
	private abort: AbortController | undefined;

	constructor(
		private readonly file: string,
		private readonly emit: (operation: CloudOperation) => void = () => {},
	) {
		const kept = readJsonFile<Kept | undefined>(file, () => undefined);
		// Still going when the engine stopped: it didn't finish, and what it made may be there.
		if (kept?.state === "running") {
			kept.state = "interrupted";
			kept.endedAt = new Date().toISOString();
			for (const s of kept.steps) if (s.state === "active") s.state = "failed";
			kept.error = kept.leftDetail ? `It stopped halfway (Piopio quit). ${kept.leftDetail.name} may still be there: remove it, or set up again.` : "It stopped halfway (Piopio quit). Set it up again: what's there already is reused.";
			this.current = kept;
			this.save();
		} else this.current = kept;
	}

	/** The operation going, or the last one until it's dismissed. */
	get(): CloudOperation | undefined {
		return this.current ? publicOf(this.current) : undefined;
	}

	/** What the last operation left, to take away (`removeLeft`). */
	left(): Left | undefined {
		return this.current?.state === "running" ? undefined : this.current?.leftDetail;
	}

	get running(): boolean {
		return this.current?.state === "running";
	}

	async run<T>(kind: CloudOperation["kind"], title: string, steps: { id: string; label: string }[], work: (run: OperationRun) => Promise<T>): Promise<T> {
		if (this.running) throw new EngineError("BUSY", `${this.current!.title} is still going. Wait for it to finish, or cancel it in Settings › Cloud.`);
		if (this.current?.leftDetail) throw new EngineError("INVALID", `${this.current.leftDetail.name} is still there from the last setup. Remove it in Settings › Cloud first, or dismiss it once you've removed it yourself.`);
		const abort = new AbortController();
		this.abort = abort;
		const op: Kept = { id: randomUUID(), kind, title, state: "running", steps: steps.map((s) => ({ ...s, state: "pending" })), startedAt: new Date().toISOString() };
		this.current = op;
		const changed = () => (this.save(), this.emit(publicOf(op)));
		const run: OperationRun = {
			signal: abort.signal,
			step: (id, detail) => {
				abort.signal.throwIfAborted();
				let reached = false;
				for (const s of op.steps) {
					if (s.id === id) {
						s.state = "active";
						reached = true;
					} else if (!reached) s.state = "done";
				}
				if (detail !== undefined) op.detail = detail;
				else delete op.detail;
				changed();
			},
			detail: (text) => {
				op.detail = text;
				changed();
			},
			left: (what) => {
				if (what) op.leftDetail = what;
				else delete op.leftDetail;
				changed();
			},
		};
		changed();
		try {
			const result = await work(run);
			for (const s of op.steps) s.state = "done";
			op.state = "done";
			delete op.detail;
			delete op.leftDetail;
			return result;
		} catch (error) {
			op.state = abort.signal.aborted ? "cancelled" : "failed";
			for (const s of op.steps) if (s.state === "active") s.state = "failed";
			op.error = (error as Error).message;
			throw error;
		} finally {
			op.endedAt = new Date().toISOString();
			if (this.abort === abort) this.abort = undefined;
			changed();
		}
	}

	/** Stops the operation going: the work sees its signal and stops at its next step, taking away what it made. */
	cancel(): void {
		if (!this.running) throw new EngineError("INVALID", "Nothing is being set up.");
		this.abort?.abort(new EngineError("INVALID", "Cancelled."));
	}

	/** Forgets an ended operation. One that left something keeps it until it's removed (or you say you did). */
	dismiss(force = false): void {
		if (this.running) throw new EngineError("INVALID", "It's still going: cancel it first.");
		if (this.current?.leftDetail && !force) throw new EngineError("INVALID", `${this.current.leftDetail.name} may still be there. Remove it first.`);
		this.current = undefined;
		this.save();
	}

	private save(): void {
		if (this.current) writeFileAtomic(this.file, JSON.stringify(this.current, null, "\t"));
		else rmSync(this.file, { force: true });
	}
}

function publicOf(op: Kept): CloudOperation {
	const { leftDetail, ...rest } = op;
	return { ...rest, ...(leftDetail ? { left: { provider: leftDetail.provider, name: leftDetail.name } } : {}) };
}
