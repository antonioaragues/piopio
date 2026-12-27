/** What Setup and the Connect sheet ask of an agent's channels (docs/spec/63 §4.4), the same wherever it runs. */
import type { AgentChannels as Info, ChannelKind, Params, Result } from "@piopio/protocol";
import type { AgentDefinition } from "../agents/definition.js";
import type { AgentChannels, ChannelStatus } from "./layer.js";

const CHANNELS: readonly { id: ChannelKind; name: string }[] = [
	{ id: "telegram", name: "Telegram" },
	{ id: "slack", name: "Slack" },
];

/** Its channels as Setup shows them: what its definition says, and what only the running agent knows (`live`). */
export function channelInfo(def: AgentDefinition, live: readonly ChannelStatus[]): Pick<Info, "channels" | "preferred"> {
	const owner = def.contacts.find((c) => c.role === "owner");
	return {
		channels: CHANNELS.map(({ id, name }) => {
			const entry = def.channels?.[id];
			const now = live.find((c) => c.id === id);
			const slack = id === "slack" ? def.channels?.slack : undefined;
			return {
				id,
				name,
				connected: Boolean(entry),
				paired: Boolean(owner?.channels?.[id]),
				...(slack?.place ? { place: slack.place } : {}),
				...(slack ? { team: slack.team } : {}),
				approve: entry?.approve ?? false,
				...(now?.broken ? { broken: now.broken } : {}),
				refused: now?.refused ?? [],
				...(now?.places ? { places: now.places } : {}),
				...(now?.refusedPlaces.length ? { refusedPlaces: now.refusedPlaces } : {}),
			};
		}),
		preferred: owner?.preferred === "telegram" || owner?.preferred === "slack" ? owner.preferred : "inapp",
	};
}

/** Connects Slack with its two keys; without them, a new code with the ones it has. Throws in words for the owner. */
export async function connectSlack(channels: AgentChannels, keys?: { bot: string; app: string }, owner?: string): Promise<Result<"channels.slackKeys">> {
	const secrets = keys && { bot: keys.bot.trim(), app: keys.app.trim() };
	if (secrets && !secrets.bot.startsWith("xoxb-")) throw new Error("The bot key starts with xoxb-.");
	if (secrets && !secrets.app.startsWith("xapp-")) throw new Error("The connection key starts with xapp-.");
	const byName = secrets && owner;
	const { account, pairing } = secrets ? await channels.attach("slack", secrets, owner ? { owner } : {}) : await channels.again("slack");
	return { workspace: account.place ?? "Slack", ...(byName ? {} : { code: pairing.code, until: new Date(pairing.until).toISOString() }) };
}

/** Where it writes to its owner first. Throws when it can't write there. */
export function preferChannel(def: AgentDefinition, channel: Params<"channels.prefer">["channel"]): (def: AgentDefinition) => void {
	if (channel !== "inapp" && !(def.channels?.[channel] && def.contacts.find((c) => c.role === "owner")?.channels?.[channel])) throw new Error("It can't write to you there yet: connect it first.");
	return (d) => void (d.contacts.find((c) => c.role === "owner")!.preferred = channel);
}
