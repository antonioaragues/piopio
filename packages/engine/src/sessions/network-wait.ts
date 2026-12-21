/**
 * After the retries, wait for the network (docs/spec/58 PU10). A turn that ended because pi's retries ran out on a
 * network or provider error is Interrupted · Offline. This checks the provider's host, sooner first, then less often,
 * and again when the Mac wakes; once it answers, the conversation goes on by itself (the drop wasn't your choice, and
 * nothing was cut in the middle of a tool: their results are saved). After an hour it stops checking, and the
 * conversation waits for your Continue.
 *
 * In memory only: after a restart, an Offline conversation goes on at startup like any cut one (PU4), and fails back
 * here if the network is still down, with its first drop's time kept in the catalog.
 */

/** Waits between checks; the last one repeats. */
export const WAIT_STEPS_MS = [30_000, 60_000, 120_000, 240_000, 300_000];
/** How long after the first drop it keeps checking. */
export const GIVE_UP_MS = 60 * 60_000;

export interface NetworkWaitHost {
	/** Still Offline (not continued, dismissed or answered meanwhile), and since when. */
	offlineSince(id: string): number | undefined;
	/** The provider's address to check; undefined when there's nothing to reach (a local or scripted model). */
	address(id: string): Promise<string | undefined>;
	/** Goes on from where it stopped. */
	continue(id: string): Promise<void>;
	/** How the log names it: “its title”. */
	name(id: string): string;
	log(line: string): void;
}

/** Whether `url`'s host answers at all: any HTTP response, even an error page, means the network is back. */
export async function reachable(url: string, timeoutMs = 5000): Promise<boolean> {
	try {
		await fetch(new URL(url).origin, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) });
		return true;
	} catch {
		return false;
	}
}

export class NetworkWait {
	private readonly waiting = new Map<string, { step: number; timer?: ReturnType<typeof setTimeout> }>();
	steps = WAIT_STEPS_MS;
	giveUpMs = GIVE_UP_MS;

	constructor(
		private readonly host: NetworkWaitHost,
		/** Whether the provider answers (replaced in tests). */
		public probe: (url: string) => Promise<boolean> = reachable,
		private readonly now: () => number = Date.now,
	) {}

	/** A turn of `id` just failed on the network: the next check, one step later than the last for this conversation. */
	wait(id: string): void {
		const w = this.waiting.get(id) ?? { step: 0 };
		clearTimeout(w.timer);
		const ms = this.steps[Math.min(w.step, this.steps.length - 1)]!;
		this.host.log(`${this.host.name(id)}: checking the model again in ${Math.round(ms / 1000)} s.`);
		w.step++;
		w.timer = setTimeout(() => void this.check(id), ms);
		w.timer.unref?.();
		this.waiting.set(id, w);
	}

	/** It went on and answered: its next drop starts from the first step. */
	done(id: string): void {
		clearTimeout(this.waiting.get(id)?.timer);
		this.waiting.delete(id);
	}

	/** The Mac woke: check them all now (a sleep is the common reason for a drop). */
	woke(): void {
		for (const id of this.waiting.keys()) void this.check(id);
	}

	/** Checks one: gone or past the hour, it stops; reachable, it goes on; otherwise the next check. */
	async check(id: string): Promise<void> {
		const w = this.waiting.get(id);
		if (!w) return;
		clearTimeout(w.timer);
		const since = this.host.offlineSince(id);
		if (since === undefined || this.now() - since > this.giveUpMs) {
			if (since !== undefined) this.host.log(`${this.host.name(id)}: no answer from the model for an hour; it stops checking and waits for Continue.`);
			this.waiting.delete(id);
			return;
		}
		const address = await this.host.address(id).catch(() => undefined);
		if (address && !(await this.probe(address))) {
			this.wait(id);
			return;
		}
		// The step stays: if it fails again, the next wait is longer.
		await this.host.continue(id).catch((error: unknown) => this.host.log(`Going on after the network came back: ${(error as Error).message}`));
	}

	stop(): void {
		for (const w of this.waiting.values()) clearTimeout(w.timer);
		this.waiting.clear();
	}
}
