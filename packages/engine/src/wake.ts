/**
 * Noticing that the Mac slept. Node's timers run on a clock that stops while it sleeps, so a timer armed for an hour can
 * fire most of an hour after waking, and a connection open across the sleep may be half-dead. The wall clock doesn't
 * stop: a short timer that finds much more wall time gone by than it waited saw a sleep. In the engine, so it works with
 * the app closed (the LaunchAgent) too.
 */

/** How often it looks, and how much extra wall time counts as a sleep. */
export const WAKE_CHECK_MS = 15_000;
export const WAKE_SLACK_MS = 45_000;

export class WakeWatch {
	private timer?: NodeJS.Timeout;
	private last: number;
	private readonly listeners = new Set<(sleptMs: number) => void>();

	constructor(
		private readonly now: () => number = Date.now,
		private readonly everyMs = WAKE_CHECK_MS,
		private readonly slackMs = WAKE_SLACK_MS,
	) {
		this.last = now();
	}

	/** `listener(sleptMs)` after each wake, with about how long the Mac slept. */
	onWake(listener: (sleptMs: number) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	start(): void {
		if (this.timer) return;
		this.last = this.now();
		this.timer = setInterval(() => this.check(), this.everyMs);
		this.timer.unref?.();
	}

	/** One look: the wake listeners run when much more wall time passed than the timer waited. */
	check(): void {
		const now = this.now();
		const gap = now - this.last - this.everyMs;
		this.last = now;
		if (gap < this.slackMs) return;
		for (const listener of [...this.listeners]) {
			try {
				listener(gap);
			} catch {
				// One part failing to catch up doesn't stop the others.
			}
		}
	}

	stop(): void {
		clearInterval(this.timer);
		this.timer = undefined;
	}
}

/** How often awake time is counted. A longer gap than three of these was a sleep, or a Mac too busy to say. */
const AWAKE_STEP_MS = 5_000;

/**
 * Time the Mac was awake, for a limit on work: asleep, nothing runs, so it isn't work and mustn't use the limit up.
 * `onLimit` is called once, after `limitMs` awake. Stop it when the work ends.
 */
export function awakeTimer(o: { limitMs?: number; onLimit?: () => void; now?: () => number; stepMs?: number } = {}): { ms(): number; stop(): void } {
	const now = o.now ?? Date.now;
	const step = o.stepMs ?? AWAKE_STEP_MS;
	const limit = o.limitMs ?? Number.POSITIVE_INFINITY;
	let last = now();
	let total = 0;
	let timer: NodeJS.Timeout | undefined;
	const count = (): number => {
		const at = now();
		total += Math.min(Math.max(at - last, 0), step * 3);
		last = at;
		return total;
	};
	const arm = (): void => {
		timer = setTimeout(
			() => {
				if (count() >= limit) o.onLimit?.();
				else arm();
			},
			Math.max(1, Math.min(step, limit - total)),
		);
	};
	arm();
	return {
		ms: () => (timer ? count() : total),
		stop: () => {
			if (!timer) return;
			count();
			clearTimeout(timer);
			timer = undefined;
		},
	};
}
