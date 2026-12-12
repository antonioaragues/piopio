/**
 * How long the catalog's saves take (performance plan 2026-12, Wave 2): `Sessions.save` rewrites sessions.json whole
 * and fsyncs it on the engine's thread. Batching saves is worth it only if they're slow in real use, so this measures
 * them: every `every` saves, one line in engine.log with p50, p95, the slowest and the file's size, then it starts again.
 */
export class SaveTimes {
	private times: number[] = [];
	private bytes = 0;

	constructor(
		private readonly log: (line: string) => void,
		private readonly every = 200,
	) {}

	/** Runs `save` (which returns the bytes it wrote), timing it; a save that throws is rethrown, not counted. */
	time(save: () => number): void {
		const started = performance.now();
		this.bytes = save();
		this.times.push(performance.now() - started);
		if (this.times.length >= this.every) this.flush();
	}

	/** The summary line, or undefined with nothing timed. */
	summary(): string | undefined {
		if (!this.times.length) return undefined;
		const sorted = [...this.times].sort((a, b) => a - b);
		const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!.toFixed(1);
		return `Catalog saves: ${sorted.length}, p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, slowest ${sorted.at(-1)!.toFixed(1)} ms, ${Math.round(this.bytes / 1024)} KB`;
	}

	/** Logs what's been timed since the last line (also when the engine stops) and starts again. */
	flush(): void {
		const line = this.summary();
		if (line) this.log(line);
		this.times = [];
	}
}
