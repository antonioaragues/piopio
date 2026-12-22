/**
 * Before a chat or Build session moves to your cloud (docs/spec/55 §4.4): what goes, what doesn't, and which model it
 * runs on there. Agents have their own (`agents.moveReview`), with the same words where they share a part.
 */
import type { ModelRef, MoveCheck } from "@piopio/protocol";
import { modelOf } from "@piopio/runtime";
import { cloudModel } from "./agents.js";
import type { CatalogEntry } from "./catalog-entry.js";

/**
 * The model a conversation runs on in your cloud: its own when the cloud has it (`offered`, from `engine.hello`), or
 * the cloud's first one. The rule is agents' (`cloudModel`).
 */
export function modelThere(model: ModelRef | undefined, offered: string[]): { model: ModelRef; changed: boolean } | undefined {
	if (!model) return undefined;
	const there = modelOf(cloudModel(`${model.provider}:${model.id}`, offered, "would").model);
	const changed = there.provider !== model.provider || there.modelId !== model.id;
	return { model: { provider: there.provider, id: there.modelId }, changed };
}

/**
 * `worker`: your cloud is Cloudflare, not a server of yours. `offered`: its models; nothing when they aren't known
 * before the move (a build machine that isn't up). `gitHub`: whether it's signed in there, when that's known.
 */
export function sessionChecks(entry: CatalogEntry, there: { worker: boolean; offered?: string[]; gitHub?: boolean; files: boolean }): MoveCheck[] {
	const checks: MoveCheck[] = [];
	const add = (status: MoveCheck["status"], text: string) => checks.push({ status, text });
	const build = entry.ref.kind === "build";
	add("ready", "The whole conversation");
	if (!build && there.files) {
		if (there.worker) add("limited", "Its files and attachments stay on this Mac, and are here when it comes back.");
		else add("ready", "Its files and attachments");
	}

	// The Worker's rule for a chat (chat-do.ts): an OpenRouter model is kept, any other gives way to its own.
	if (there.worker && !build && entry.model && entry.model.provider !== "openrouter") add("limited", `Its model (${entry.model.id}) isn't in your cloud, so it uses your cloud's own there. It gets ${entry.model.id} back on this Mac.`);
	else if (entry.model) {
		const model = there.offered && modelThere(entry.model, there.offered);
		if (model?.changed) add("limited", `Its model (${entry.model.id}) isn't in your cloud, so it uses ${model.model.id} there. It gets ${entry.model.id} back on this Mac.`);
		else if (model || entry.model.provider === "openrouter") add("ready", `Its model, ${entry.model.id}`);
		else add("limited", `Its model (${entry.model.id}) may not be in your cloud. If it isn't, it uses your cloud's own there.`);
	}

	if (build) {
		if (there.gitHub === false) add("setup", "Your server isn't signed in to GitHub, so it can't get this project. Sign it in from Settings › Cloud.");
		add("limited", entry.worktree && !entry.worktree.finished
			? "Files Git ignores, like node_modules, don't go. Its copy of the project on this Mac goes to the Trash."
			: "Files Git ignores, like node_modules, don't go. Your project folder stays as it is.");
		if (entry.approvalMode === "ask" || entry.approvalMode === "auto_edit") add("limited", "When it needs your approval, it waits for you, even with your Mac off.");
	}
	add("limited", "This Mac's apps, its MCP servers and its files aren't there.");
	return checks;
}
