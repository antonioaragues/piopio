/**
 * What the Connect sheet and Setup ask about an agent's channels (docs/spec/63 §4.4, §5.1): the engine's side of
 * `channels.*`. Signing in to Slack and making apps happen on this Mac; an agent on your server gets its keys sent there,
 * and answers for its own channels.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentChannels as Info, ChannelKind, MethodName, Params, Result, SlackWorkspace } from "@piopio/protocol";
import { type AgentChannels, type AgentDefinition, type ChannelSecrets, slackManifestLink } from "@piopio/runtime";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import { EngineError } from "../models.js";
import type { SlackSignIn, SlackTool } from "./slack-tool.js";

export type ChannelsServiceHost = {
	definition(agentId: string): AgentDefinition;
	/** An agent that runs here, with its channels. */
	channels(agentId: string): Promise<AgentChannels>;
	save(agentId: string, change: (def: AgentDefinition) => void, message: string): Promise<void>;
	/** Where it runs: here, in a cloud that takes Slack (your server), or in one that doesn't yet (Cloudflare). */
	place(agentId: string): Promise<"here" | "there" | "without">;
	call<M extends MethodName>(agentId: string, method: M, params: Params<M>): Promise<Result<M>>;
	slack: SlackTool;
	/** `<home>/channels`. */
	stateDir: string;
	changed(agentId: string): void;
	log(line: string): void;
	/** Tests: how often an app waiting for an administrator is tried. */
	retryMs?: number;
};

const CHANNELS: readonly { id: ChannelKind; name: string }[] = [
	{ id: "telegram", name: "Telegram" },
	{ id: "slack", name: "Slack" },
];
/** Apps an administrator hasn't approved yet, by agent. */
type Waiting = Record<string, { team: string; since: string }>;

export class ChannelsService {
	private timer: ReturnType<typeof setInterval> | undefined;
	private checking: Promise<void> | undefined;

	constructor(private readonly host: ChannelsServiceHost) {}

	/** Goes on waiting for the apps an administrator hadn't approved when the engine stopped. */
	start(): void {
		if (this.timer || !Object.keys(this.waiting()).length) return;
		this.timer = setInterval(() => void this.check(), this.host.retryMs ?? 10 * 60_000);
		this.timer.unref?.();
	}

	stop(): void {
		clearInterval(this.timer);
		this.timer = undefined;
	}

	async status(agent: string): Promise<Info> {
		const def = this.host.definition(agent);
		const place = await this.host.place(agent).catch(() => "without" as const);
		const waiting = this.waiting()[agent];
		const workspaces = this.host.slack.signIns();
		const mine = {
			workspaces: workspaces.map(({ team, workspace, as }): SlackWorkspace => ({ team, workspace, as })),
			...(waiting ? { waiting: workspaces.find((w) => w.team === waiting.team)?.workspace ?? "Slack" } : {}),
		};
		if (place === "there") {
			const there = await this.host.call(agent, "channels.status", { agent }).catch(() => undefined);
			if (there) return { ...there, ...mine };
		}
		const live = place === "here" ? await (await this.host.channels(agent)).status() : [];
		const owner = def.contacts.find((c) => c.role === "owner");
		return {
			channels: CHANNELS.map(({ id, name }) => {
				const entry = def.channels?.[id];
				const now = live.find((c) => c.id === id);
				const workspace = def.channels?.slack?.place;
				return { id, name, connected: Boolean(entry), paired: Boolean(owner?.channels?.[id]), ...(id === "slack" && workspace ? { place: workspace } : {}), ...(id === "slack" && def.channels?.slack ? { team: def.channels.slack.team } : {}), approve: entry?.approve ?? false, ...(now?.broken ? { broken: now.broken } : {}), refused: now?.refused ?? [], ...(now?.places ? { places: now.places } : {}), ...(now?.refusedPlaces.length ? { refusedPlaces: now.refusedPlaces } : {}) };
			}),
			preferred: owner?.preferred === "telegram" || owner?.preferred === "slack" ? owner.preferred : "inapp",
			...mine,
			...(place === "without" ? { noSlack: true } : {}),
		};
	}

	async code(code: string): Promise<SlackWorkspace> {
		const { team, workspace, as } = await said(this.host.slack.finish(code));
		return { team, workspace, as };
	}

	/** Makes its app in a workspace and connects it, or waits for the administrator who has to approve it. */
	async make(agent: string, team: string): Promise<{ state: "connected" | "waiting"; workspace: string }> {
		const signIn = this.host.slack.signIns().find((s) => s.team === team);
		if (!signIn) throw new EngineError("INVALID", "Sign in to Slack first.");
		await this.takesSlack(agent);
		const made = await said(this.host.slack.make(team, this.about(agent)));
		if (made.state === "waiting") {
			this.setWaiting(agent, { team, since: new Date().toISOString() });
			this.start();
			this.host.changed(agent);
			return { state: "waiting", workspace: signIn.workspace };
		}
		await this.connect(agent, made.keys, signIn);
		return { state: "connected", workspace: signIn.workspace };
	}

	cancel(agent: string): void {
		this.setWaiting(agent, undefined);
		this.host.slack.forget(agent);
		this.host.changed(agent);
	}

	page(agent: string): string {
		return slackManifestLink(this.about(agent));
	}

	/** Its two keys, pasted by hand, or made on the Mac of an agent that runs here. Without them: a new code with the ones it has. */
	async keys(agent: string, keys?: { bot: string; app: string }, owner?: string): Promise<Result<"channels.slackKeys">> {
		if ((await this.takesSlack(agent)) === "there") return this.host.call(agent, "channels.slackKeys", { agent, ...(keys ? { keys } : {}), ...(owner ? { owner } : {}) });
		const channels = await this.host.channels(agent);
		const connected = async ({ account, pairing }: Awaited<ReturnType<AgentChannels["attach"]>>) => {
			this.host.changed(agent);
			return { workspace: account.place ?? "Slack", ...(owner ? {} : { code: pairing.code, until: new Date(pairing.until).toISOString() }) };
		};
		if (!keys) return connected(await said(channels.again("slack")));
		const secrets = { bot: keys.bot.trim(), app: keys.app.trim() };
		if (!secrets.bot.startsWith("xoxb-")) throw new EngineError("INVALID", "The bot key starts with xoxb-.");
		if (!secrets.app.startsWith("xapp-")) throw new EngineError("INVALID", "The connection key starts with xapp-.");
		return connected(await said(channels.attach("slack", secrets, owner ? { owner } : {})));
	}

	async disconnect(agent: string, channel: ChannelKind): Promise<void> {
		if (await this.elsewhere(agent, "channels.disconnect", { agent, channel })) return;
		await (await this.host.channels(agent)).disconnect(channel);
		this.host.changed(agent);
	}

	async approve(agent: string, channel: ChannelKind, on: boolean): Promise<void> {
		if (await this.elsewhere(agent, "channels.approve", { agent, channel, on })) return;
		if (!this.host.definition(agent).channels?.[channel]) throw new EngineError("INVALID", "It isn't connected there.");
		await (await this.host.channels(agent)).approveFrom(channel, on);
		this.host.changed(agent);
	}

	async prefer(agent: string, channel: Params<"channels.prefer">["channel"]): Promise<void> {
		if (await this.elsewhere(agent, "channels.prefer", { agent, channel })) return;
		const def = this.host.definition(agent);
		if (channel !== "inapp" && !(def.channels?.[channel] && def.contacts.find((c) => c.role === "owner")?.channels?.[channel])) throw new EngineError("INVALID", "It can't write to you there yet: connect it first.");
		await this.host.save(agent, (d) => void (d.contacts.find((c) => c.role === "owner")!.preferred = channel), "Where it writes first");
		this.host.changed(agent);
	}

	async letIn(agent: string, channel: ChannelKind, person: string): Promise<void> {
		if (await this.elsewhere(agent, "channels.letIn", { agent, channel, person })) return;
		await (await this.host.channels(agent)).letIn(channel, person);
		this.host.changed(agent);
	}

	async answerIn(agent: string, channel: ChannelKind, place: string, on: boolean): Promise<void> {
		if (await this.elsewhere(agent, "channels.answerIn", { agent, channel, place, on })) return;
		await (await this.host.channels(agent)).answerIn(channel, place, on);
		this.host.changed(agent);
	}

	/** A deleted agent: nothing waits for it, and what made its app goes. */
	forget(agent: string): void {
		this.setWaiting(agent, undefined);
		this.host.slack.forget(agent);
	}

	/** Tries again the apps an administrator had to approve. */
	check(): Promise<void> {
		return (this.checking ??= this.checkNow().finally(() => (this.checking = undefined)));
	}

	private async checkNow(): Promise<void> {
		for (const [agent, { team }] of Object.entries(this.waiting())) {
			const signIn = this.host.slack.signIns().find((s) => s.team === team);
			if (!signIn) continue;
			try {
				const made = await this.host.slack.make(team, this.about(agent));
				// Cancelled meanwhile: it isn't wanted any more.
				if (made.state === "waiting" || !this.waiting()[agent]) continue;
				await this.connect(agent, made.keys, signIn);
			} catch (error) {
				this.host.log(`Slack for ${agent}: ${(error as Error).message}`);
			}
		}
		if (!Object.keys(this.waiting()).length) this.stop();
	}

	private async connect(agent: string, keys: ChannelSecrets, signIn: SlackSignIn): Promise<void> {
		// Signing in said whose account it is: no code (CN6).
		await this.keys(agent, { bot: keys.bot!, app: keys.app! }, `${signIn.team}/${signIn.user}`);
		this.setWaiting(agent, undefined);
		this.host.changed(agent);
	}

	private about(agent: string): { id: string; name: string; description?: string } {
		const { name, description } = this.host.definition(agent);
		return { id: agent, name, ...(description ? { description } : {}) };
	}

	private async takesSlack(agent: string): Promise<"here" | "there"> {
		const place = await this.host.place(agent);
		if (place === "without") throw new EngineError("INVALID", "Slack doesn't reach agents in Cloudflare yet. It works for those on this Mac and on your own server.");
		return place;
	}

	/** Runs in your cloud: it's changed there. True when it was. */
	private async elsewhere<M extends MethodName>(agent: string, method: M, params: Params<M>): Promise<boolean> {
		const place = await this.host.place(agent);
		if (place === "here") return false;
		if (place === "without") throw new EngineError("INVALID", "Change this in the agent's chat: it runs in your cloud.");
		await this.host.call(agent, method, params);
		this.host.changed(agent);
		return true;
	}

	private get file(): string {
		return join(this.host.stateDir, "slack-waiting.json");
	}
	private waiting(): Waiting {
		return readJsonFile<Waiting>(this.file, () => ({}));
	}
	private setWaiting(agent: string, value: Waiting[string] | undefined): void {
		const { [agent]: before, ...rest } = this.waiting();
		if (!before && !value) return;
		mkdirSync(this.host.stateDir, { recursive: true });
		writeFileAtomic(this.file, JSON.stringify(value ? { ...rest, [agent]: value } : rest), { mode: 0o600 });
	}
}

/** What went wrong, in words for the sheet. */
async function said<T>(work: Promise<T>): Promise<T> {
	try {
		return await work;
	} catch (error) {
		throw error instanceof EngineError ? error : new EngineError("INVALID", (error as Error).message);
	}
}
