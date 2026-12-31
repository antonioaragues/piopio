/**
 * Which conversation holds which simulator (docs/spec/68 PN6, PN7). A simulator is the Mac's, not a conversation's:
 * a conversation holds the one it starts or acts on, another one that asks for it gets a free one or is told to ask,
 * and the hold ends when the conversation is deleted or after 30 minutes unused. Then Piopio shuts down what it
 * started itself; a simulator that was already on, or that you started, stays as it was.
 *
 * Kept in a file (default ~/Library/Caches/Piopio/simulator-holds.json, next to the apps' output) so it outlives an
 * engine restart, and so the app's Simulator panel can say which device another conversation holds.
 */
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { readJsonFile, writeFileAtomic } from "../atomic.js";

export type Hold = {
	udid: string;
	name: string;
	/** The conversation's ref id. */
	owner: string;
	/** Piopio started it for this conversation: it shuts it down when the hold ends. */
	started: boolean;
	/** When the conversation last used it (ms since the epoch). */
	usedAt: number;
};

export const HOLD_IDLE_MS = 30 * 60_000;

export type HoldsOptions = {
	file?: string;
	shutDown: (udid: string) => Promise<void>;
	now?: () => number;
	idleMs?: number;
};

export class SimulatorHolds {
	readonly file: string;
	private readonly now: () => number;
	private readonly idleMs: number;

	constructor(private readonly options: HoldsOptions) {
		this.file = options.file ?? join(homedir(), "Library", "Caches", "Piopio", "simulator-holds.json");
		this.now = options.now ?? Date.now;
		this.idleMs = options.idleMs ?? HOLD_IDLE_MS;
	}

	/** A file that doesn't parse is moved aside and counts as no holds (readJsonFile). */
	private read(): Record<string, Hold> {
		const data = readJsonFile<Record<string, Hold>>(this.file, () => ({}));
		return typeof data === "object" ? data : {};
	}

	private write(holds: Record<string, Hold>): void {
		mkdirSync(dirname(this.file), { recursive: true });
		writeFileAtomic(this.file, JSON.stringify(holds, null, "\t"));
	}

	private live(hold: Hold | undefined): Hold | undefined {
		return hold && this.now() - hold.usedAt < this.idleMs ? hold : undefined;
	}

	/** Who holds this device now, if anyone (an idle hold doesn't count). */
	holder(udid: string): Hold | undefined {
		return this.live(this.read()[udid]);
	}

	/** The devices this conversation holds now. */
	held(owner: string): Hold[] {
		return Object.values(this.read()).filter((h) => h.owner === owner && this.live(h));
	}

	/**
	 * This conversation holds the device from now on, or the hold of the conversation that has it. `started`: Piopio
	 * just started it for this conversation (kept once true while the same conversation holds it).
	 */
	take(udid: string, name: string, owner: string, started = false): Hold | undefined {
		const holds = this.read();
		const other = this.live(holds[udid]);
		if (other && other.owner !== owner) return other;
		const keep = holds[udid]?.owner === owner && holds[udid]!.started;
		holds[udid] = { udid, name, owner, started: started || keep, usedAt: this.now() };
		this.write(holds);
		return undefined;
	}

	/** The conversation lets go of its devices (deleted): what Piopio started for it is shut down. */
	async release(owner: string): Promise<void> {
		const holds = this.read();
		const ending = Object.values(holds).filter((h) => h.owner === owner);
		if (!ending.length) return;
		for (const h of ending) delete holds[h.udid];
		this.write(holds);
		await this.shutDown(ending);
	}

	/** Ends the holds unused for 30 minutes, shutting down what Piopio started. */
	async sweep(): Promise<void> {
		const holds = this.read();
		const ending = Object.values(holds).filter((h) => !this.live(h));
		if (!ending.length) return;
		for (const h of ending) delete holds[h.udid];
		this.write(holds);
		await this.shutDown(ending);
	}

	private async shutDown(ending: Hold[]): Promise<void> {
		for (const h of ending.filter((h) => h.started)) await this.options.shutDown(h.udid).catch(() => undefined);
	}
}

let shared: SimulatorHolds | undefined;

/**
 * The engine's holds, swept every minute while it runs (the timer doesn't keep it alive). `shutDown` runs
 * `xcrun simctl shutdown`.
 */
export function simulatorHolds(shutDown: (udid: string) => Promise<void>): SimulatorHolds {
	if (shared) return shared;
	shared = new SimulatorHolds({ shutDown });
	const holds = shared;
	void holds.sweep();
	setInterval(() => void holds.sweep(), 60_000).unref();
	return holds;
}

/**
 * A deleted conversation lets go of its simulators (PN6), shutting down what Piopio started for it (PN7). Nothing to
 * do, and no timer started, when no conversation has ever held one.
 */
export async function releaseSimulators(owner: string, shutDown: (udid: string) => Promise<void>): Promise<void> {
	if (!shared && !existsSync(new SimulatorHolds({ shutDown }).file)) return;
	await simulatorHolds(shutDown).release(owner);
}
