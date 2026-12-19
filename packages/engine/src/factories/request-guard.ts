/**
 * The pi extension a factory station's session runs with (docs/spec/56 SF17): before each model request, its output
 * is capped (16k by default, per station) and the request is reserved (reservations.ts); a request that can't be
 * afforded isn't sent: the turn is stopped before it leaves, and the job waits at its limit. When the answer ends,
 * the reservation is settled at its real cost.
 *
 * The cap is written in the provider's own field: pi-ai builds a different payload per API, and pi's
 * `before_provider_request` hands it over as built. A payload whose output field isn't known gets none written; the
 * reservation still counts the cap. (Spec 56 §14: whether every provider honors a cap isn't verified.)
 */
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { Pricing, Reservations } from "./reservations.js";

type Payload = Record<string, unknown>;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Writes the output cap into a provider payload, in place; whether it could. */
export function capOutput(payload: unknown, api: string | undefined, cap: number): boolean {
	if (!payload || typeof payload !== "object") return false;
	const p = payload as Payload;
	const lower = (obj: Payload, key: string) => {
		obj[key] = num(obj[key]) ? Math.min(obj[key] as number, cap) : cap;
	};
	let done = false;
	for (const key of ["max_tokens", "max_completion_tokens", "max_output_tokens"]) {
		if (key in p) {
			lower(p, key);
			done = true;
		}
	}
	const gen = p.generationConfig as Payload | undefined;
	if (gen && typeof gen === "object") {
		lower(gen, "maxOutputTokens");
		done = true;
	}
	const inference = p.inferenceConfig as Payload | undefined;
	if (inference && typeof inference === "object") {
		lower(inference, "maxTokens");
		done = true;
	}
	if (!done) {
		// None was written: the API's own field.
		if (api?.startsWith("anthropic")) p.max_tokens = cap;
		else if (api === "openai-responses" || api === "azure-openai-responses") p.max_output_tokens = cap;
		else if (api?.startsWith("openai") || api === "mistral-conversations") p.max_tokens = cap;
		else return false;
	}
	// Anthropic's thinking budget must stay under the output it may use.
	const thinking = p.thinking as Payload | undefined;
	if (thinking && typeof thinking === "object" && num(thinking.budget_tokens) && thinking.budget_tokens >= cap) {
		if (cap > 2_048) thinking.budget_tokens = cap - 1_024;
		else delete p.thinking;
	}
	return true;
}

/** The input a payload carries, in tokens, roughly: a character in four, rounded up. */
export function inputTokens(payload: unknown): number {
	try {
		return Math.ceil(JSON.stringify(payload).length / 4);
	} catch {
		return 0;
	}
}

export function factoryRequestGuard(o: { job: string; cap: number; reservations: Reservations; pricing: (model: { provider: string; id: string; cost?: Record<string, number> }) => Pricing }): ExtensionFactory {
	return (pi) => {
		/** This session's reservations, in the order its requests went out. */
		const pending: string[] = [];
		pi.on("before_provider_request", (event, ctx) => {
			const model = ctx.model;
			if (!model) return undefined;
			capOutput(event.payload, model.api, o.cap);
			const r = o.reservations.reserve(o.job, o.pricing(model as never), inputTokens(event.payload), o.cap);
			if ("refuse" in r) {
				// Stopped before it's sent: the runner reads why (`refusal`) and the job waits at its limit.
				ctx.abort();
				return event.payload;
			}
			pending.push(r.id);
			return event.payload;
		});
		pi.on("message_end", (event) => {
			const m = event.message as { role?: string; usage?: { cost?: { total?: number } } };
			if (m.role !== "assistant") return undefined;
			const id = pending.shift();
			if (id) o.reservations.settle(id, m.usage?.cost?.total ?? 0);
			return undefined;
		});
		pi.on("agent_end", () => {
			for (const id of pending.splice(0)) o.reservations.release(id);
		});
	};
}
