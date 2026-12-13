/**
 * Onboarding's look around this Mac (docs/spec/54 §4.1): the coding agents, the providers already connected, model
 * servers answering here, and GitHub, all at once. Each source reports as soon as it answers (the Connect screen
 * fills in as they come), with its own time limit, so a slow one (an agent's first start can take many seconds)
 * holds up nothing else. Then the model for new conversations by 54 OB3. Reads only: nothing is saved.
 */
import type { GitHubStatus, LocalServerFound, ModelInfo, ModelRef, OnboardingProblem, OnboardingSource, ProviderInfo } from "@piopio/protocol";
import { CLAUDE_CODE } from "./coding-agents.js";
import { PREFERRED_MODEL } from "./providers.js";

export type ScanParts = { agents: ProviderInfo[]; providers: ProviderInfo[]; local: LocalServerFound[]; github: GitHubStatus };
export type ScanSources = { [K in OnboardingSource]: () => Promise<ScanParts[K]> };
/** One source's answer, or why it has none. */
export type ScanFound = { source: OnboardingSource; problem?: string } & Partial<ScanParts>;

/** How long each source may take. An agent's check starts it and opens a session, which is slow on a cold Mac. */
export const SCAN_TIMEOUTS: Record<OnboardingSource, number> = { agents: 60_000, providers: 15_000, local: 10_000, github: 10_000 };

const EMPTY: () => ScanParts = () => ({ agents: [], providers: [], local: [], github: { connected: false } });
const SOURCES: readonly OnboardingSource[] = ["agents", "providers", "local", "github"];

function within<T>(work: Promise<T>, ms: number): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("It took too long to answer.")), ms)));
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Every source at once; `found` hears each as it answers. A source that fails or runs out of time is a problem, not an error. */
export async function scanMac(sources: ScanSources, found: (part: ScanFound) => void, timeouts: Record<OnboardingSource, number> = SCAN_TIMEOUTS): Promise<{ parts: ScanParts; problems: OnboardingProblem[] }> {
	const parts = EMPTY();
	const problems: OnboardingProblem[] = [];
	await Promise.all(
		SOURCES.map(async (source) => {
			try {
				const value = await within((sources[source] as () => Promise<unknown>)(), timeouts[source]);
				(parts as Record<OnboardingSource, unknown>)[source] = value;
				found({ source, [source]: value });
			} catch (error) {
				const message = (error as Error).message || "It didn't answer.";
				problems.push({ source, message });
				found({ source, problem: message });
			}
		}),
	);
	return { parts, problems };
}

/** The coding agents in the order 54 OB3 prefers them. */
const AGENT_ORDER = [CLAUDE_CODE, "codex-cli", "antigravity-cli"];

/**
 * The model new conversations start with, by 54 OB3, among models that can answer now: a coding agent on a plan
 * (Claude Code, then Codex, then Antigravity) › a sign-in (ChatGPT, Claude) › a key (its preferred model) › a model
 * server on this Mac › one elsewhere. Undefined when nothing can answer.
 */
export function suggestModel(models: readonly Pick<ModelInfo, "provider" | "id">[], providers: readonly ProviderInfo[], preferred: Record<string, string> = PREFERRED_MODEL): ModelRef | undefined {
	const pick = (provider: string): ModelRef | undefined => {
		const mine = models.filter((m) => m.provider === provider);
		const want = provider === CLAUDE_CODE ? "opus" : preferred[provider];
		const model = mine.find((m) => m.id === want) ?? mine[0];
		return model ? { provider, id: model.id } : undefined;
	};
	const connected = providers.filter((p) => p.status === "connected" && p.kind !== "agent");
	const ids = (keep: (p: ProviderInfo) => boolean) => connected.filter(keep).map((p) => p.id);
	const tiers = [
		AGENT_ORDER,
		ids((p) => !p.endpoint && p.connectedWith === "oauth"),
		ids((p) => !p.endpoint && p.connectedWith !== "oauth"),
		ids((p) => Boolean(p.endpoint?.local)),
		ids((p) => Boolean(p.endpoint && !p.endpoint.local)),
	];
	for (const tier of tiers) for (const id of tier) {
		const ref = pick(id);
		if (ref) return ref;
	}
	return undefined;
}
