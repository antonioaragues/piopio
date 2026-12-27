/**
 * Where people reach an agent besides Piopio (docs/spec/63): connecting Slack, and what Setup shows and changes of any
 * channel. Telegram still connects by pasting its key in the agent's chat. index.ts spreads these into the protocol; the
 * engine's side is packages/engine/src/channels/service.ts.
 */
import { Type, type Static, type TSchema } from "typebox";
import { literals, named } from "./schema-kit.js";

/** The container `index.ts` calls ContainerRef: an agent. */
const AgentId = Type.String({ description: "The agent's id" });

export const ChannelKind = named("ChannelKind", literals("telegram", "slack"));
export type ChannelKind = Static<typeof ChannelKind>;

/** Someone the user didn't let in: they can change their mind. */
export const RefusedPerson = named("RefusedPerson", Type.Object({ person: Type.String(), name: Type.String() }));
export type RefusedPerson = Static<typeof RefusedPerson>;

/** A channel of Slack's where the agent answers whoever mentions it (docs/spec/63 CN15). */
export const AnswerPlace = named("AnswerPlace", Type.Object({ id: Type.String(), name: Type.String(), private: Type.Optional(Type.Boolean()), since: Type.String() }));
export type AnswerPlace = Static<typeof AnswerPlace>;

/** One the user said no to, or took back. */
export const RefusedPlace = named("RefusedPlace", Type.Object({ id: Type.String(), name: Type.String() }));
export type RefusedPlace = Static<typeof RefusedPlace>;

export const ChannelStatus = named("ChannelStatus", Type.Object({
	id: ChannelKind,
	name: Type.String(),
	connected: Type.Boolean(),
	/** The owner has shown which account is theirs. Until then nobody is answered. */
	paired: Type.Boolean(),
	/** Slack's workspace: "Kiosko". */
	place: Type.Optional(Type.String()),
	/** That workspace's id, as in `workspaces`. */
	team: Type.Optional(Type.String()),
	/** What the agent asks can be allowed and denied from there. */
	approve: Type.Boolean(),
	/** It stopped working, since when and why. */
	broken: Type.Optional(Type.Object({ at: Type.String(), why: Type.String() })),
	refused: Type.Array(RefusedPerson),
	/** The channels it answers in. Unset on Slack: its app was made before it could, and has to be updated (`channels.slackMake` again). */
	places: Type.Optional(Type.Array(AnswerPlace)),
	refusedPlaces: Type.Optional(Type.Array(RefusedPlace)),
}));
export type ChannelStatus = Static<typeof ChannelStatus>;

/** A Slack workspace this Mac is signed in to, so making the next agent's app there is one click. */
export const SlackWorkspace = named("SlackWorkspace", Type.Object({
	team: Type.String(),
	workspace: Type.String(),
	/** The person signed in, as Slack calls them ("" when it didn't say). */
	as: Type.String(),
}));
export type SlackWorkspace = Static<typeof SlackWorkspace>;

export const AgentChannels = named("AgentChannels", Type.Object({
	channels: Type.Array(ChannelStatus),
	/** Where it writes first. */
	preferred: literals("inapp", "telegram", "slack"),
	workspaces: Type.Array(SlackWorkspace),
	/** An administrator has to approve its app in this workspace; Piopio finishes when they do. */
	waiting: Type.Optional(Type.String()),
	/** Slack doesn't reach it where it runs now (Cloudflare, until 63 CN-3). */
	noSlack: Type.Optional(Type.Boolean()),
}));
export type AgentChannels = Static<typeof AgentChannels>;

/** An app's two keys, as its owner pasted them. */
const SlackKeys = Type.Object({ bot: Type.String(), app: Type.String() });

export const channelMethods = {
	"channels.status": { params: Type.Object({ agent: AgentId }), result: AgentChannels },
	/** Starts signing in to Slack: the line to paste there. Downloads Slack's tool the first time. */
	"channels.slackSignIn": { params: Type.Object({}), result: Type.Object({ line: Type.String() }) },
	/** The code Slack gave back. */
	"channels.slackCode": { params: Type.Object({ code: Type.String() }), result: SlackWorkspace },
	"channels.slackSignOut": { params: Type.Object({ team: Type.String() }), result: Type.Object({}) },
	/** Makes the agent's app in a workspace, with the sign-in, and connects it. `waiting`: an administrator has to approve it. */
	"channels.slackMake": { params: Type.Object({ agent: AgentId, team: Type.String() }), result: Type.Object({ state: literals("connected", "waiting"), workspace: Type.String() }) },
	/** Stops waiting for the administrator. */
	"channels.slackCancel": { params: Type.Object({ agent: AgentId }), result: Type.Object({}) },
	/** By hand: Slack's page for making the app, filled in. */
	"channels.slackPage": { params: Type.Object({ agent: AgentId }), result: Type.Object({ url: Type.String() }) },
	/** By hand: its two keys. `code`: what the owner sends it there, to show which account is theirs. `owner`: that account, when it's known already. Without `keys`: the ones it has, for a new code. */
	"channels.slackKeys": { params: Type.Object({ agent: AgentId, keys: Type.Optional(SlackKeys), owner: Type.Optional(Type.String()) }), result: Type.Object({ workspace: Type.String(), code: Type.Optional(Type.String()), until: Type.Optional(Type.String()) }) },
	"channels.disconnect": { params: Type.Object({ agent: AgentId, channel: ChannelKind }), result: Type.Object({}) },
	/** Whether what it asks can be allowed and denied from there (CN10). */
	"channels.approve": { params: Type.Object({ agent: AgentId, channel: ChannelKind, on: Type.Boolean() }), result: Type.Object({}) },
	/** Where it writes first (CN8). */
	"channels.prefer": { params: Type.Object({ agent: AgentId, channel: literals("inapp", "telegram", "slack") }), result: Type.Object({}) },
	/** Someone who was told no, let in after all. */
	"channels.letIn": { params: Type.Object({ agent: AgentId, channel: ChannelKind, person: Type.String() }), result: Type.Object({}) },
	/** It stops answering in a channel (`on` false), or answers in one the user had said no to. */
	"channels.answerIn": { params: Type.Object({ agent: AgentId, channel: ChannelKind, place: Type.String(), on: Type.Boolean() }), result: Type.Object({}) },
} satisfies Record<string, { params: TSchema; result: TSchema }>;

export const channelNotifications = {
	/** Something of `channels.status` changed: paired, stopped working, approved by an administrator. */
	"channels.changed": Type.Object({ agent: AgentId }),
} satisfies Record<string, TSchema>;
