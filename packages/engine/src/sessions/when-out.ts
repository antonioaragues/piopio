/**
 * When a plan or credits run out (docs/spec/62): the conversation goes on with the first model of your list that isn't
 * used up, asks before one that costs money, or waits for the first one back. With no list, nothing here runs.
 *
 * What asks and what waits is an `Interruption` with the reason `limit`, so Home, the conversation's notice and a
 * restart already know what to do with it.
 */
import type { ContainerRef, Interruption, ModelInfo, ModelRef, TimelineItem } from "@piopio/protocol";
import { agentName, isCodingAgent } from "../coding-agents.js";
import { EngineError } from "../models.js";
import { billedPerUse } from "../providers.js";
import { CodingAgentRuntime } from "../runtimes/coding-agent-runtime.js";
import type { Runtime } from "../runtimes/runtime.js";
import { innerOf } from "../runtimes/segments.js";
import { resetIn, saysRanOut, UNKNOWN_REST_MS, type UsedUp } from "../used-up.js";
import type { CatalogEntry } from "./catalog-entry.js";
import { actsOutside, CONTINUE_PREFIX, describeTool } from "./turn-marks.js";

/** How often it looks whether something that waits may go on: a sleeping Mac stops timers, so it reads the clock. */
export const LOOK_MS = 20_000;

export interface WhenOutHost {
	/** The list, in order, and whether to ask before credits. */
	list(): { next: ModelRef[]; ask: boolean };
	models(): Promise<ModelInfo[]>;
	defaultModel(): ModelRef;
	entries(): Iterable<CatalogEntry>;
	runtime(ref: ContainerRef): Promise<Runtime>;
	/** Changes the conversation's model, with the handoff when the agent changes. */
	apply(entry: CatalogEntry, model: ModelRef): Promise<void>;
	/** An automation's run: coding agents aren't used for those yet (UO-3). */
	automation(entry: CatalogEntry): boolean;
	/** The messages kept in `interruptedQueue` go after the turn that just started. */
	resumeQueued(entry: CatalogEntry, runtime: Runtime): Promise<void>;
	/** `entry` changed: saved and told. */
	changed(entry: CatalogEntry): void;
	/** It waits for your yes. */
	ask(entry: CatalogEntry): void;
	log(line: string): void;
	/**
	 * Until when `model`'s plan can't be used, as its agent says before any turn (Claude Code: docs/spec/67 QP7), and for
	 * one model's week, the family it holds. Undefined when it has room or can't say.
	 */
	fullUntil?(model: ModelInfo): Promise<{ until: number; family?: string } | undefined>;
}

type Out = { until?: number; family?: string; unsent: string[] };

const same = (a: ModelRef, b: ModelRef) => a.provider === b.provider && a.id === b.id;
const nameOf = (m: ModelInfo) => m.name.replace(/^[^:]+:\s*/, "");
/** What runs out, as people call it: "Codex", "OpenRouter". */
const accountOf = (m: ModelInfo) => (isCodingAgent(m.provider) ? agentName(m.provider) : (m.providerName ?? m.provider));
const isLocal = (m: ModelInfo) => m.billing === "On this Mac" || m.billing === "Your server";
const costs = (m: ModelInfo) => billedPerUse(m.billing) && (m.pricing.input > 0 || m.pricing.output > 0 || isCodingAgent(m.provider));
const withWhat = (m: ModelInfo) => `${nameOf(m)} ${isCodingAgent(m.provider) ? `in ${agentName(m.provider)}` : `on ${m.billing ?? accountOf(m)}`}`;

export class WhenOut {
	/** Conversations changing model now: between two turns, and still working. */
	private readonly moving = new Map<string, symbol>();
	/** Conversations whose turn is running, so an old failure read again isn't a new one. */
	private readonly ran = new Set<string>();
	/** Turns that ran out, by conversation: whether it goes on, asks or waits, or (false) stays at its error. */
	private readonly taken = new Map<string, Promise<boolean>>();
	private readonly timer: ReturnType<typeof setInterval>;

	constructor(
		private readonly host: WhenOutHost,
		readonly usedUp: UsedUp,
		private readonly now: () => number = Date.now,
	) {
		this.timer = setInterval(() => void this.look(), LOOK_MS);
		this.timer.unref?.();
	}

	stop(): void {
		clearInterval(this.timer);
	}

	/** Between two models: its turn ended, and the next one is about to start. */
	busy(id: string): boolean {
		return this.moving.has(id);
	}

	/** Its latest turn ran out: whether it goes on, asks or waits, once that's known. Undefined when it ended otherwise. */
	afterRunningOut(id: string): Promise<boolean> | undefined {
		return this.taken.get(id);
	}

	started(id: string): void {
		this.ran.add(id);
		this.taken.delete(id);
	}

	/** A turn ended. True when it ran out and this takes care of it. */
	ended(entry: CatalogEntry, runtime: Runtime): boolean {
		if (!this.ran.delete(entry.ref.id) || !this.host.list().next.length || !follows(entry)) return false;
		const inner = innerOf(runtime);
		const overage = inner instanceof CodingAgentRuntime && inner.planLimit?.overage;
		const out = ranOut(inner, runtime.snapshot().items, this.now());
		if (!out) {
			void this.noteAnswer(entry, runtime, Boolean(overage)).catch(() => undefined);
			return false;
		}
		const goesOn = this.whileMoving(entry, () => this.goOn(entry, runtime, out)).catch((error: unknown) => {
			this.host.log(`“${entry.title}” ran out and couldn't go on: ${(error as Error).message}`);
			return false;
		});
		this.taken.set(entry.ref.id, goesOn);
		return true;
	}

	/** A factory's station ended its turn: whether it ran out, noted for every conversation. Its line waits for it (56 SF16). */
	async stationRanOut(entry: CatalogEntry, runtime: Runtime): Promise<boolean> {
		const out = ranOut(innerOf(runtime), runtime.snapshot().items, this.now());
		if (!out) {
			await this.noteAnswer(entry, runtime, false);
			return false;
		}
		const m = find(await this.host.models(), entry.model ?? this.host.defaultModel());
		if (!m || isLocal(m)) return false;
		this.usedUp.mark(m, out.until, out.family);
		return true;
	}

	/** Busy while `work` runs. The next turn can end, and move again, before `work` does: the last one says when it's over. */
	private async whileMoving<T>(entry: CatalogEntry, work: () => Promise<T>): Promise<T> {
		const mine = Symbol();
		this.moving.set(entry.ref.id, mine);
		try {
			return await work();
		} finally {
			if (this.moving.get(entry.ref.id) === mine) this.moving.delete(entry.ref.id);
			this.host.changed(entry);
		}
	}

	/** It answered: its plan has room, unless Claude Code said it's past it, on paid extra usage. */
	private async noteAnswer(entry: CatalogEntry, runtime: Runtime, overage: boolean): Promise<void> {
		const last = runtime.snapshot().items.findLast((i) => i.kind === "assistant");
		if (last?.kind !== "assistant" || last.status !== "done") return;
		const m = find(await this.host.models(), entry.model ?? this.host.defaultModel());
		if (!m) return;
		if (overage) this.usedUp.mark(m, (innerOf(runtime) as CodingAgentRuntime).planLimit?.resetsAt);
		else this.usedUp.works(m);
	}

	/** False: it stays at its error, as without a list. */
	private async goOn(entry: CatalogEntry, runtime: Runtime, out: Out): Promise<boolean> {
		const models = await this.host.models();
		const current = find(models, entry.model ?? this.host.defaultModel());
		if (!current || isLocal(current)) return false;
		this.usedUp.mark(current, out.until, out.family);
		// Something of yours that was queued already started another turn: that one's end decides.
		if (runtime.snapshot().state.status === "running") {
			this.ran.add(entry.ref.id);
			return true;
		}
		if (out.unsent.length) entry.interruptedQueue = [...(entry.interruptedQueue ?? []), ...out.unsent.map((text) => ({ text, mode: "followUp" as const }))];
		const outside = cutOutside(runtime.snapshot().items);
		const target = this.first(entry, models);
		if (target && !outside && !this.needsYes(entry, current, target)) {
			await this.move(entry, current, target);
			return true;
		}
		const until = target ? this.usedUp.until(current) : this.firstBack(entry, models);
		// Nothing else to use, and nobody said when one is back: the error stays, as without a list.
		if (!target && !until) {
			this.host.log(`“${entry.title}”: everything in the list is used up, and nobody said until when.`);
			return false;
		}
		const at = new Date(this.now()).toISOString();
		entry.interrupted = {
			at,
			startedAt: at,
			reason: "limit",
			running: true,
			out: target ? accountOf(current) : this.backName(entry, models, until!),
			...(target ? { next: withWhat(target) } : {}),
			...(until ? { until: new Date(until).toISOString() } : {}),
			...(outside ? { tool: outside, outside: true } : {}),
			...(entry.interruptedQueue?.length ? { queued: entry.interruptedQueue.length } : {}),
		};
		this.host.log(`“${entry.title}”: ${accountOf(current)} ran out; ${target ? `it asks before going on with ${withWhat(target)}` : `it waits until ${entry.interrupted.until}`}.`);
		this.host.changed(entry);
		if (target) this.host.ask(entry);
		return true;
	}

	/** Go On, or its time came: the first one that can, which may be the one it was on. */
	async continue(entry: CatalogEntry, yes: boolean): Promise<void> {
		const models = await this.host.models();
		const current = find(models, entry.model ?? this.host.defaultModel());
		const target = this.first(entry, models);
		if (!current || !target) throw new EngineError("BUSY", "Everything in your list is still used up. Pick another model, or wait.");
		if (yes && costs(target)) entry.creditsOk = true;
		else if (this.needsYes(entry, current, target)) {
			entry.interrupted = { ...entry.interrupted!, out: accountOf(current), next: withWhat(target) };
			this.host.changed(entry);
			return this.host.ask(entry);
		}
		await this.move(entry, current, target, entry.interrupted?.outside ? entry.interrupted.tool : undefined);
	}

	/** Wait instead of going on with credits: until the first of your plans is back. */
	wait(entry: CatalogEntry): void {
		const cut = entry.interrupted;
		if (cut?.reason !== "limit" || !cut.until) throw new EngineError("INVALID", "Nobody said when it's back, so it can't wait for it.");
		delete cut.next;
		this.host.log(`“${entry.title}” waits until ${cut.until}.`);
		this.host.changed(entry);
	}

	/**
	 * Before a message of yours goes: back to the model you picked if its plan has room again (UO6), or on from one known
	 * to be used up. It never moves to credits here without a yes: the message goes as it is, and that asks.
	 */
	async beforeSending(entry: CatalogEntry): Promise<void> {
		if ((!entry.picked && !this.host.list().next.length) || !follows(entry) || this.moving.has(entry.ref.id)) return;
		const models = await this.host.models();
		const current = find(models, entry.model ?? this.host.defaultModel());
		// A plan its agent says is full isn't sent a turn only to be refused (docs/spec/67 QP7).
		const full = current && !isLocal(current) ? await this.host.fullUntil?.(current).catch(() => undefined) : undefined;
		if (current && full) this.usedUp.mark(current, full.until, full.family);
		const target = this.first(entry, models);
		if (!current || !target || same(current, target) || this.needsYes(entry, current, target)) return;
		if ((await this.host.runtime(entry.ref)).snapshot().state.status === "running") return;
		await this.change(entry, current, target);
	}

	/** You picked a model in the picker: that's the one it goes back to, and try it even if it was marked used up. */
	async picked(entry: CatalogEntry, model?: ModelRef): Promise<void> {
		delete entry.picked;
		delete entry.creditsOk;
		if (!model) return;
		const m = find(await this.host.models().catch(() => []), model);
		if (m) this.usedUp.works(m);
	}

	/** You started a new conversation on this model: clear a guessed credit rest (e.g. OpenRouter after topping up), keeping known plan reset times. */
	async created(model: ModelRef): Promise<void> {
		const m = find(await this.host.models().catch(() => []), model);
		if (m) this.usedUp.clearGuess(m);
	}

	/** What waits and whose time came goes on. */
	async look(): Promise<void> {
		for (const entry of this.host.entries()) {
			const cut = entry.interrupted;
			if (cut?.reason !== "limit" || cut.next || cut.outside || !cut.until || Date.parse(cut.until) > this.now() || this.moving.has(entry.ref.id)) continue;
			await this.whileMoving(entry, async () => {
				try {
					await this.continue(entry, false);
				} catch (error) {
					this.host.log(`“${entry.title}” waited and didn't go on: ${(error as Error).message}`);
					// Another conversation emptied it again meanwhile: its new time, or an hour.
					if (entry.interrupted === cut) cut.until = new Date(this.firstBack(entry, await this.host.models()) ?? this.now() + UNKNOWN_REST_MS).toISOString();
				}
			});
		}
	}

	private async move(entry: CatalogEntry, current: ModelInfo, target: ModelInfo, cutTool?: string): Promise<void> {
		const stays = same(current, target);
		if (!stays) await this.change(entry, current, target);
		const runtime = await this.host.runtime(entry.ref);
		// The first line is what the conversation shows; the rest is for the model.
		const line = stays ? `${accountOf(current)} is back. ${nameOf(current)} goes on.` : `${accountOf(current)} ran out. ${nameOf(target)} goes on ${isCodingAgent(target.provider) ? "in" : "with"} ${costs(target) && target.billing && !isCodingAgent(target.provider) ? target.billing : accountOf(target)}.`;
		const tool = cutTool ? ` ${cutTool} was running and got no result: it may or may not have finished, so check before doing it again.` : "";
		await runtime.submit(`${CONTINUE_PREFIX}${line}\n\nThe last turn stopped there.${tool} Go on with what was being done, from where it stopped, and with any message that got no answer.`, { whenBusy: "reject" });
		await this.host.resumeQueued(entry, runtime);
	}

	private async change(entry: CatalogEntry, current: ModelInfo, target: ModelInfo): Promise<void> {
		const picked = entry.picked ?? { provider: current.provider, id: current.id };
		await this.host.apply(entry, { provider: target.provider, id: target.id });
		if (same(picked, target)) delete entry.picked;
		else entry.picked = picked;
		// A yes to credits holds until a plan is back.
		if (!costs(target)) delete entry.creditsOk;
		this.host.log(`“${entry.title}”: from ${withWhat(current)} to ${withWhat(target)}.`);
		this.host.changed(entry);
	}

	/** What it may use, in order: the model you picked, then the list. */
	private rows(entry: CatalogEntry, models: ModelInfo[]): ModelInfo[] {
		const picked = entry.picked ?? entry.model ?? this.host.defaultModel();
		// A coordinator runs only on Piopio's own agent (docs/spec/61-coordinator.md).
		const ownAgentOnly = this.host.automation(entry) || Boolean(entry.coordinator);
		return [picked, ...this.host.list().next].flatMap((ref, i) => {
			const m = find(models, ref);
			return m && !(ownAgentOnly && i > 0 && isCodingAgent(m.provider)) ? [m] : [];
		});
	}

	private first(entry: CatalogEntry, models: ModelInfo[]): ModelInfo | undefined {
		return this.rows(entry, models).find((m) => !this.usedUp.is(m));
	}

	private firstBack(entry: CatalogEntry, models: ModelInfo[]): number | undefined {
		const times = this.rows(entry, models).flatMap((m) => this.usedUp.until(m) ?? []);
		return times.length ? Math.min(...times) : undefined;
	}

	private backName(entry: CatalogEntry, models: ModelInfo[], until: number): string {
		return accountOf(this.rows(entry, models).find((m) => this.usedUp.until(m) === until)!);
	}

	private needsYes(entry: CatalogEntry, current: ModelInfo, target: ModelInfo): boolean {
		return this.host.list().ask && !entry.creditsOk && costs(target) && !costs(current);
	}
}

/** Yours to follow the list: not an agent, one on your server, or one whose parent hears how it ended. */
const follows = (e: CatalogEntry) => e.ref.kind !== "agent" && !e.remote && !e.parent && !e.helper && !e.factory;

const find = (models: ModelInfo[], ref: ModelRef) => models.find((m) => same(m, ref));

/** Whether the turn that just ended stopped because the plan or the credits ran out, and what was said about it. */
function ranOut(inner: Runtime, items: readonly TimelineItem[], now: number): Out | undefined {
	if (inner instanceof CodingAgentRuntime) {
		const end = inner.lastEnd;
		if (end?.status !== "error") return undefined;
		const limit = inner.planLimit;
		if (!limit?.rejected && !saysRanOut(end.error)) return undefined;
		const until = limit?.resetsAt ?? resetIn(end.error, now);
		return { unsent: end.unsent ?? [], ...(until ? { until } : {}), ...(limit?.family ? { family: limit.family } : {}) };
	}
	const last = items.findLast((i) => i.kind === "assistant" || i.kind === "user");
	if (last?.kind !== "assistant" || last.status !== "error" || last.errorKind !== "credits") return undefined;
	const until = resetIn(last.errorDetail ?? last.error ?? "", now);
	return { unsent: [], ...(until ? { until } : {}) };
}

/** A call that acts outside the Mac and got no result in the last turn: it may have happened (58 PU5). */
function cutOutside(items: readonly TimelineItem[]): string | undefined {
	for (const item of items.slice(items.findLastIndex((i) => i.kind === "user") + 1)) {
		if (item.kind === "tool" && (item.status === "running" || item.status === "interrupted") && actsOutside(item.tool, item.args)) return describeTool(item);
	}
	return undefined;
}

/** Whether an interruption holds the conversation for your answer (Home shows it), and not only for the clock. */
export const asksAboutLimit = (cut: Interruption): boolean => cut.reason === "limit" && Boolean(cut.next || cut.outside);
