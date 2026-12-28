/**
 * Whether what a station's model is paid with is used up (docs/spec/56 SF16, 62 §7): a line whose plan is out waits, and
 * goes on when it's back. The line asks with no time to wait, so what models are is kept here as last listed.
 */
import type { ModelInfo, ModelRef } from "@piopio/protocol";
import { billedPerUse } from "../providers.js";
import { planOf, type UsedUp } from "../used-up.js";
import type { Hold } from "./model.js";

export type Out = Omit<Extract<Hold, { what: "plan" }>, "what">;

const key = (m: ModelRef) => `${m.provider}/${m.id}`;
const NAMES: Record<string, string> = { claude: "Claude", chatgpt: "ChatGPT" };

export class ModelsOut {
	private known = new Map<string, ModelInfo>();

	constructor(
		private readonly usedUp: UsedUp,
		private readonly list: () => Promise<ModelInfo[]>,
		private readonly fallback: () => ModelRef,
	) {}

	/** Reads what models there are, when something is used up: with nothing out there's nothing to say. */
	async refresh(): Promise<void> {
		if (!this.usedUp.any()) return;
		this.known = new Map((await this.list()).map((m) => [key(m), m]));
	}

	/** Whether `model` (none: the default one) can't be used now, and when it's back if its provider said. */
	of(model: ModelRef | undefined): Out | undefined {
		const m = this.known.get(key(model ?? this.fallback()));
		if (!m || !this.usedUp.is(m)) return undefined;
		const until = this.usedUp.until(m);
		return { who: NAMES[planOf(m)] ?? m.providerName ?? m.provider, ...(billedPerUse(m.billing) ? { credits: true as const } : {}), ...(until ? { until } : {}) };
	}
}
