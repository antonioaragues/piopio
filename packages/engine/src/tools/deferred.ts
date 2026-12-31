/**
 * Tools that wait for tool_search (performance plan 2026-12): Piopio's tools that few turns use are registered with
 * pi's `exposure: "deferred"`, so their descriptions stay out of every request until the model loads them with
 * tool_search. This extension keeps tool_search on while any tool waits for it, and names Piopio's deferred tools in a
 * short section, one line each from their own descriptions, so the model knows they exist.
 *
 * Connected apps' deferred tools have their own line (connectors/tools.ts `connectorsSection`); the browser loads its
 * own on the first browser_open (browser-tools.ts); show_visual is named in its own short section (visuals.ts).
 */
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { promptSection, type PromptEvent } from "./prompt-sections.js";

const TOOL_SEARCH = "tool_search";

/** Piopio's tools that wait for tool_search. The browser's are apart: browser_open loads them. */
export const DEFERRED_TOOLS = ["make_app", "make_image", "list_automations", "change_automation", "cancel_automation", "make_factory"] as const;

/** A tool's description up to its first sentence: what the index says about it. */
export function firstSentence(description: string): string {
	const line = description.trim().split("\n")[0] ?? "";
	const end = /[.!?](\s|$)/.exec(line);
	return end ? line.slice(0, end.index + 1) : line;
}

/** The section: Piopio's tools that wait, by name, or undefined when none does. */
export function deferredSection(waiting: readonly { name: string; description: string }[]): string | undefined {
	if (!waiting.length) return undefined;
	return `More of Piopio's tools load with tool_search when a request needs them (search for the name):\n${waiting.map((t) => `- ${t.name}: ${firstSentence(t.description)}`).join("\n")}`;
}

/** Load it after every extension that registers a deferred tool. */
export function deferredToolsExtension(): ExtensionFactory {
	return (pi) => {
		const sync = () => {
			const all = pi.getAllTools();
			const active = new Set(pi.getActiveTools());
			const search = all.find((t) => t.name === TOOL_SEARCH && t.reachesTools);
			// Only a tool_search that can reach tools counts (a coding agent's stand-in has none).
			if (search && !active.has(TOOL_SEARCH) && all.some((t) => t.exposure === "deferred" && !active.has(t.name))) pi.setActiveTools([...active, TOOL_SEARCH]);
			// Listed whether loaded or not: a section that changed when one loads would cost the cached prefix.
			const names = new Set<string>(DEFERRED_TOOLS);
			return search ? all.filter((t) => names.has(t.name) && t.exposure === "deferred") : [];
		};
		pi.on("session_start", () => {
			sync();
			return undefined;
		});
		pi.on("before_agent_start", (event) => {
			promptSection(event as unknown as PromptEvent, "more-tools", deferredSection(sync()));
			return undefined;
		});
	};
}
