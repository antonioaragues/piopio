/**
 * Making a factory by asking (docs/spec/56 SF19, §5.4): `make_factory`, in your conversations with Piopio. It makes a
 * draft, so it asks nothing first: nothing runs and no source is read until you activate it on its page. The result
 * carries what the card shows (Review Draft, Undo). Not in a factory's own stations: a job can't make another line.
 */
import { scheduleWords } from "./schedule.js";
import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { FactoryDraft } from "@piopio/protocol";
import { Type } from "typebox";
import { EngineError } from "../models.js";
import type { FactoryIntake } from "./intake.js";
import type { Factories } from "./service.js";

export type FactoryMaker = {
	factories: Factories;
	intake: Pick<FactoryIntake, "missing" | "preview">;
	projects(): { id: string; name: string }[];
	/** The project this conversation is in, if any. */
	project(): { id: string; name: string } | undefined;
};

const named = <T extends { name: string }>(list: readonly T[], value: string): T | undefined => list.find((x) => x.name.toLowerCase() === value.trim().toLowerCase());

/** Makes the draft, and says what it would take now. Nothing is left behind when a value isn't right. */
export async function draftFactory(maker: FactoryMaker, input: { project?: string; playbook?: string; label?: string; name?: string }): Promise<{ draft: FactoryDraft; missing: string[] }> {
	const { factories } = maker;
	const project = input.project ? (maker.projects().find((p) => p.id === input.project) ?? named(maker.projects(), input.project)) : maker.project();
	if (!project) throw new EngineError("INVALID", input.project ? `No project called “${input.project}”. The projects: ${maker.projects().map((p) => p.name).join(", ") || "none"}.` : "Say which project: this conversation isn't in one.");
	const playbooks = factories.playbooks.list();
	const playbook = input.playbook ? (playbooks.find((p) => p.ref === input.playbook) ?? named(playbooks, input.playbook)) : undefined;
	if (input.playbook && !playbook) throw new EngineError("INVALID", `No playbook called “${input.playbook}”. The playbooks: ${playbooks.map((p) => p.name).join(", ")}.`);
	let factory = factories.create({ project: project.id, ...(playbook ? { playbook: playbook.ref } : {}), ...(input.name ? { name: input.name } : {}) });
	try {
		if (input.label?.trim()) factory = factories.update(factory.id, { github: { label: input.label } });
	} catch (error) {
		factories.discard(factory.id);
		throw error;
	}
	const label = factory.sources?.github?.label;
	const [preview, missing] = await Promise.all([label ? maker.intake.preview(factory.id) : undefined, maker.intake.missing(factory.id)]);
	const line = factories.playbooks.get(factory.playbook);
	return {
		draft: {
			id: factory.id,
			name: factory.name,
			project: project.name,
			playbook: line.name,
			stations: line.stations.map((s) => s.name),
			...(label ? { label } : {}),
			...(preview && !preview.error ? { matches: preview.matches.filter((m) => m.status !== "skipped").length } : {}),
			...(factory.sources?.schedule ? { schedule: scheduleWords(factory.sources.schedule) } : {}),
			atOnce: factory.limits.atOnce,
			perJobUsd: factory.limits.perJobUsd,
			perDayUsd: factory.limits.perDayUsd,
		},
		missing: missing.map((m) => m.text),
	};
}

const text = (t: string, details: Record<string, unknown> = {}, isError = false) => ({ content: [{ type: "text" as const, text: t }], details, ...(isError ? { isError: true } : {}) });

export function factoriesExtension(maker: FactoryMaker): ExtensionFactory {
	return (pi) => {
		pi.registerTool(
			defineTool({
				name: "make_factory",
				label: "New factory",
				description:
					"Draft a factory: a line that turns a project's issues into tested pull requests. It takes changes one by one (GitHub issues with a label, or what the user puts in its queue) and asks the user before merging, and before coding only when something is unclear or sensitive. Use it when the user wants a kind of work done continuously (\"fix every issue labeled bug\", \"work through this backlog\"), not for one change. It only makes a draft: nothing runs until the user reviews it and activates it on its page, so don't say it's working. Playbooks: Issue to PR (any change), Bug fixer (a failing test first, then the fix), and three that work by themselves once a week: Dependency keeper (packages that are behind), Test writer (tests for changes that came without any), Docs keeper (documentation that fell behind the code).",
				promptSnippet: "make_factory: a draft of a line that turns issues into pull requests",
				// Rarely needed: it waits for tool_search (tools/deferred.ts).
				exposure: "deferred",
				parameters: Type.Object({
					project: Type.Optional(Type.String({ description: "The project's name (default: this conversation's)" })),
					playbook: Type.Optional(Type.String({ description: "Issue to PR (default), Bug fixer, Dependency keeper, Test writer, Docs keeper, or one of the user's own" })),
					label: Type.Optional(Type.String({ description: "Take open GitHub issues with this one label. Leave out to use only its queue" })),
					name: Type.Optional(Type.String({ description: "A few words; default the playbook and the project" })),
				}),
				async execute(_callId, p) {
					try {
						const { draft, missing } = await draftFactory(maker, p);
						const source = draft.label ? `GitHub issues labeled ${draft.label}${draft.matches === undefined ? " (GitHub couldn't be read)" : `, ${draft.matches} match now`}, and its queue` : "its queue";
						return text(
							`Made a draft of the factory “${draft.name}” in ${draft.project}: ${draft.stations.join(" · ")}. It takes ${source}${draft.schedule ? `, and works by itself ${draft.schedule}` : ""}; at most $${draft.perJobUsd} a job and $${draft.perDayUsd} a day. Nothing runs until the user reviews it and activates it; the user sees a card with Review Draft and Undo.${missing.length ? ` Before it can be activated: ${missing.join(" ")}` : ""}`,
							{ factory: draft },
						);
					} catch (error) {
						return text((error as Error).message, {}, true);
					}
				},
			}),
		);
	};
}
