/**
 * The Agent Definition (docs/spec/06-agents §2): `agent.json` (this schema, v1) plus `instructions.md`, in a folder
 * the app keeps as a git repo. Secrets are referenced as `secret:NAME` and never stored in the folder (AD2).
 * `validate` runs the schema and the semantic checks of AD3; errors carry a path for the editor to show inline.
 */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";

const SecretRef = Type.String({ pattern: "^secret:[A-Za-z0-9_]+$" });

export const Contact = Type.Object({
	id: Type.String({ pattern: "^[a-z0-9_-]+$" }),
	name: Type.String({ minLength: 1 }),
	role: Type.Union([Type.Literal("owner"), Type.Literal("contact")]),
	channels: Type.Optional(Type.Object({ telegram: Type.Optional(Type.String()), slack: Type.Optional(Type.String()), whatsapp: Type.Optional(Type.String()) })),
	preferred: Type.Optional(Type.Union([Type.Literal("inapp"), Type.Literal("telegram"), Type.Literal("slack"), Type.Literal("whatsapp")])),
	/** What the agent should know about this person, from the owner. */
	notes: Type.Optional(Type.String()),
});
export type Contact = Static<typeof Contact>;

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^@/, "").trim().toLowerCase();

/**
 * The contact a model meant: its id, or its name in any case and with or without accents ("Lucía", "lucia"), or a
 * first name only one contact has. Models write names; ids are what the definition keeps.
 */
export function contactFor(contacts: readonly Contact[], to: string): Contact | undefined {
	const exact = contacts.find((c) => c.id === to);
	if (exact) return exact;
	const want = fold(to);
	if (!want) return undefined;
	const named = contacts.filter((c) => fold(c.id) === want || fold(c.name) === want);
	if (named.length === 1) return named[0];
	const first = contacts.filter((c) => fold(c.name).split(/\s+/)[0] === want);
	return first.length === 1 ? first[0] : undefined;
}

/** A channel of a platform's where the agent answers whoever mentions it (docs/spec/63 CN15). `name`: with its #, as it was when the owner said yes. */
export const Place = Type.Object({ id: Type.String({ pattern: "^[A-Za-z0-9_-]+$" }), name: Type.String({ minLength: 1 }), private: Type.Optional(Type.Boolean()), since: Type.String() });
export type Place = Static<typeof Place>;

/**
 * What Piopio may do in a project for those who ask through the agent (docs/spec/65 PA1): `questions`, it answers in
 * Read only; `changes`, it also changes files in a worktree of its own, in Auto-edit, and the change ends in a draft pull
 * request you open (PA18).
 */
export const ProjectLevel = Type.Union([Type.Literal("questions"), Type.Literal("changes")]);
export type ProjectLevel = Static<typeof ProjectLevel>;

/**
 * A project the agent may ask Piopio for work in (docs/spec/65 PA1, PA5, PA13, PA18): the engine's project id and its
 * level, which is the owner's. `others`: the contacts (by id) and channels (`place:slack_<id>`) that may ask there too,
 * each at a level never above the project's; none by default. `budgetUsd`: what its conversations may spend in a month
 * (default 20). `draftPrs`: a finished change opens its draft pull request without asking you first (off by default).
 */
export const AgentProject = Type.Object({
	project: Type.String({ minLength: 1 }),
	level: ProjectLevel,
	others: Type.Optional(Type.Array(Type.Object({ who: Type.String({ minLength: 1 }), level: ProjectLevel }))),
	budgetUsd: Type.Optional(Type.Number({ minimum: 0 })),
	draftPrs: Type.Optional(Type.Boolean()),
});
export type AgentProject = Static<typeof AgentProject>;

export const Schedule = Type.Object({
	id: Type.String({ pattern: "^[a-z0-9_-]+$" }),
	cron: Type.String(),
	tz: Type.Optional(Type.String()),
	prompt: Type.String({ minLength: 1 }),
	deliverTo: Type.Optional(Type.String()),
});

export const AgentDefinition = Type.Object({
	version: Type.Literal(1),
	id: Type.String({ pattern: "^agt_[A-Za-z0-9]+$" }),
	slug: Type.String({ pattern: "^[a-z0-9][a-z0-9-]*$" }),
	name: Type.String({ minLength: 1, maxLength: 60 }),
	/** An emoji, or "symbol:<SF Symbol name>" for a line icon. */
	avatar: Type.Optional(Type.String({ maxLength: 48 })),
	/** IANA time zone for schedules, quiet hours and daily limits. Default: the machine's. */
	timezone: Type.Optional(Type.String()),
	/** One line for the sidebar. */
	description: Type.Optional(Type.String({ maxLength: 120 })),
	/** Just created with nothing said yet: it interviews the owner and sets itself up (docs/spec/19 S2). `set_up` clears it. */
	interview: Type.Optional(Type.Boolean()),
	/** `utility`: its background work, learned facts (07-shared §1.3): "auto", "on-device", "off" or a model id; unset follows Settings › Models. */
	models: Type.Object({ default: Type.String({ minLength: 1 }), utility: Type.Optional(Type.String()) }),
	thinking: Type.Optional(Type.Union([Type.Literal("off"), Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")])),
	tools: Type.Object({
		builtin: Type.Array(
			Type.Union([
				Type.Literal("web_search"),
				Type.Literal("web_fetch"),
				Type.Literal("memory"),
				Type.Literal("schedule"),
				Type.Literal("send_message"),
				Type.Literal("http_request"),
				Type.Literal("codemode"),
				Type.Literal("files"),
			]),
		),
		mcp: Type.Optional(Type.Array(Type.Object({ name: Type.String({ pattern: "^[A-Za-z0-9_-]+$" }), url: Type.String(), auth: Type.Optional(SecretRef) }))),
		/** Apple apps on this Mac (§4.1 NB1), served by the Piopio app. */
		apple: Type.Optional(Type.Array(Type.Union([Type.Literal("reminders"), Type.Literal("calendar"), Type.Literal("contacts"), Type.Literal("notes"), Type.Literal("music")]))),
		/** Shortcuts the agent may run, by name. */
		shortcuts: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
		/**
		 * Piopio's browser (docs/spec/22 W3), served by the Mac app. Reading runs; clicking and typing on a site asks the
		 * owner, except, when `use` is "allowed", on the listed `sites`. `profile` "yours" browses with the owner's
		 * sign-ins; by default the agent has an empty profile of its own.
		 */
		browser: Type.Optional(
			Type.Object({
				use: Type.Union([Type.Literal("asks"), Type.Literal("allowed")]),
				sites: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
				profile: Type.Optional(Type.Union([Type.Literal("own"), Type.Literal("yours")])),
			}),
		),
		/**
		 * Computer use (docs/spec/23 U4): apps on the owner's Mac, served by the Mac app, only while the owner is there
		 * (CU1). "asks": every app asks the owner first (Always allow remembers it); "allowed": the listed `apps` run at
		 * their level without asking, others ask. Taking the pointer always asks.
		 */
		computer: Type.Optional(
			Type.Object({
				use: Type.Union([Type.Literal("asks"), Type.Literal("allowed")]),
				apps: Type.Optional(Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), name: Type.String(), level: Type.Union([Type.Literal("see"), Type.Literal("use")]) }))),
			}),
		),
		agents: Type.Optional(Type.Array(Type.String())),
	}),
	contacts: Type.Array(Contact),
	channels: Type.Optional(
		Type.Object({
			/** `approve`: the owner may allow and deny from there (docs/spec/63 CN10); off unless they turned it on. */
			telegram: Type.Optional(Type.Object({ bot: SecretRef, approve: Type.Optional(Type.Boolean()) })),
			/** Its own app in the owner's workspace (63 §5): two keys, and the workspace's id. `place`: the workspace's name. */
			slack: Type.Optional(
				Type.Object({
					bot: SecretRef,
					app: SecretRef,
					team: Type.String(),
					place: Type.Optional(Type.String()),
					approve: Type.Optional(Type.Boolean()),
					/** The channels the owner let it answer in when it's mentioned (63 CN15). Unset: its app can't see their names yet, so it answers in none. */
					places: Type.Optional(Type.Array(Place)),
				}),
			),
			whatsapp: Type.Optional(Type.Object({ phoneNumberId: Type.String(), token: SecretRef })),
		}),
	),
	schedules: Type.Optional(Type.Array(Schedule)),
	heartbeat: Type.Optional(Type.Object({ every: Type.String({ pattern: "^[0-9]+[mh]$" }), activeHours: Type.Optional(Type.String({ pattern: "^[0-2][0-9]:[0-5][0-9]-[0-2][0-9]:[0-5][0-9]$" })), prompt: Type.String() })),
	triggers: Type.Optional(Type.Array(Type.Object({ id: Type.String({ pattern: "^[a-z0-9_-]+$" }), type: Type.Literal("webhook"), prompt: Type.String() }))),
	policies: Type.Optional(
		Type.Object({
			quietHours: Type.Optional(Type.String({ pattern: "^[0-2][0-9]:[0-5][0-9]-[0-2][0-9]:[0-5][0-9]$" })),
			maxOutboundPerDay: Type.Optional(Type.Integer({ minimum: 0 })),
			/** The same cap for each person. */
			maxOutboundPerContactPerDay: Type.Optional(Type.Integer({ minimum: 0 })),
			/** Messages to one other agent per hour (AA4, default 30), and what one exchange between agents may cost (default $0.50). */
			agentMessagesPerHour: Type.Optional(Type.Integer({ minimum: 0 })),
			traceBudgetUsd: Type.Optional(Type.Number({ minimum: 0 })),
			/** Messages the agent marks urgent go out during quiet hours (PR4). */
			urgentBypassesQuiet: Type.Optional(Type.Boolean()),
			budgetUsdPerMonth: Type.Optional(Type.Number({ minimum: 0 })),
			requireApproval: Type.Optional(Type.Array(Type.String())),
			unknownSenders: Type.Optional(Type.Union([Type.Literal("ignore"), Type.Literal("reply_canned"), Type.Literal("ask_owner")])),
		}),
	),
	/** Agents that may write to this one (ids or slugs; AA1). Unset: every agent of the owner. */
	acceptFrom: Type.Optional(Type.Array(Type.String())),
	/** Partitions other agents may read (AA6), e.g. `{ "agt_x": ["shared"] }`. */
	shareMemory: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String()))),
	/** Where long-term memory lives: "builtin" (default) or an MCP memory provider's id (07-shared §6.2). */
	memory: Type.Optional(Type.Object({ provider: Type.String(), learn: Type.Optional(Type.Boolean({ description: "Learn facts from conversations by itself (docs/spec/14 M2); default on" })) })),
	/** Projects it may ask Piopio for work in (docs/spec/65 PA1), none by default. */
	projects: Type.Optional(Type.Array(AgentProject)),
});
export type AgentDefinition = Static<typeof AgentDefinition>;
/** The channels an agent can be reached on besides Piopio (docs/spec/63). */
export type ChannelId = "telegram" | "slack";
export const CHANNEL_NAMES: Record<ChannelId, string> = { telegram: "Telegram", slack: "Slack" };
/** Whose conversation a channel's is: an id no person can have. */
export const placeKey = (channel: ChannelId, id: string): string => `place:${channel}_${id}`;
export const isPlace = (contactId: string): boolean => contactId.startsWith("place:");

/**
 * A channel the agent answers in, as someone it talks with: a contact, never the owner, so whoever writes there has a
 * contact's rights, the owner too (63 CN15). Undefined once the owner took it back.
 */
export function placeOf(def: Pick<AgentDefinition, "channels">, contactId: string): (Contact & { channel: ChannelId }) | undefined {
	const place = isPlace(contactId) ? def.channels?.slack?.places?.find((p) => placeKey("slack", p.id) === contactId) : undefined;
	return place && { id: contactId, name: place.name, role: "contact", channel: "slack" };
}

/** The channels an agent has. */
export const reachedOn = (def: Pick<AgentDefinition, "channels">): ChannelId[] => (Object.keys(CHANNEL_NAMES) as ChannelId[]).filter((id) => def.channels?.[id]);

export type DefinitionError = { path: string; message: string };

/**
 * Fields the schema keeps for what's planned (06-agents) but no runtime runs yet. Saving them would look like it
 * worked and do nothing, so a save says so instead. Files that already have them still load.
 */
export function unsupported(def: AgentDefinition): DefinitionError[] {
	const errors: DefinitionError[] = [];
	def.tools.builtin.forEach((t, i) => {
		if (t === "http_request" || t === "codemode") errors.push({ path: `/tools/builtin/${i}`, message: `“${t}” isn't available yet: remove it.` });
	});
	if (def.tools.mcp?.length) errors.push({ path: "/tools/mcp", message: "MCP servers for agents aren't available yet: remove tools.mcp." });
	// Telegram works from the Mac by polling (docs/spec/19 S4); WhatsApp needs the cloud (13 §5.5).
	if (def.channels?.whatsapp) errors.push({ path: "/channels/whatsapp", message: "WhatsApp comes with cloud agents: remove it for now." });
	return errors;
}

/** Schema errors, then the semantic checks of AD3. `unsupported`: also refuse planned fields (on save). */
export function validate(value: unknown, options: { knownAgents?: readonly string[]; knownModels?: (id: string) => boolean; unsupported?: boolean } = {}): DefinitionError[] {
	const errors: DefinitionError[] = [...Value.Errors(AgentDefinition, value)].slice(0, 20).map((e) => ({ path: e.instancePath || "/", message: e.message }));
	if (errors.length) return errors;
	const def = value as AgentDefinition;
	const ids = new Set<string>();
	def.contacts.forEach((c, i) => {
		if (ids.has(c.id)) errors.push({ path: `/contacts/${i}/id`, message: `Two contacts have the id “${c.id}”.` });
		ids.add(c.id);
	});
	const owners = def.contacts.filter((c) => c.role === "owner");
	if (owners.length !== 1) errors.push({ path: "/contacts", message: owners.length ? "Only one contact can be the owner." : "Add the owner: the person the agent works for." });
	def.contacts.forEach((c, i) => {
		if (c.channels?.whatsapp && !/^\+[1-9][0-9]{6,14}$/.test(c.channels.whatsapp)) errors.push({ path: `/contacts/${i}/channels/whatsapp`, message: "A WhatsApp number in international format, like +34600111222." });
		if (c.channels?.telegram && !/^-?[0-9]{4,20}$/.test(c.channels.telegram)) errors.push({ path: `/contacts/${i}/channels/telegram`, message: "A Telegram chat id: digits only." });
		if (c.channels?.slack && !/^[TE][A-Z0-9]+\/[UW][A-Z0-9]+$/.test(c.channels.slack)) errors.push({ path: `/contacts/${i}/channels/slack`, message: "A Slack person: the workspace's id, a slash, and theirs (T0123/U0123)." });
	});
	(def.schedules ?? []).forEach((s, i) => {
		const cron = cronError(s.cron);
		if (cron) errors.push({ path: `/schedules/${i}/cron`, message: cron });
		if (s.deliverTo && !ids.has(s.deliverTo)) errors.push({ path: `/schedules/${i}/deliverTo`, message: `No contact “${s.deliverTo}”.` });
	});
	const scheduleIds = new Set<string>();
	(def.schedules ?? []).forEach((s, i) => {
		if (scheduleIds.has(s.id)) errors.push({ path: `/schedules/${i}/id`, message: `Two schedules have the id “${s.id}”.` });
		scheduleIds.add(s.id);
	});
	if (options.knownAgents) {
		(def.tools.agents ?? []).forEach((a, i) => {
			if (a === def.id) errors.push({ path: `/tools/agents/${i}`, message: "An agent can't contact itself." });
			else if (!options.knownAgents!.includes(a)) errors.push({ path: `/tools/agents/${i}`, message: `No agent “${a}”.` });
		});
	}
	// Its projects (docs/spec/65 PA5): each once, and only contacts or channels it has may ask there besides the owner.
	const projects = new Set<string>();
	(def.projects ?? []).forEach((p, i) => {
		if (projects.has(p.project)) errors.push({ path: `/projects/${i}/project`, message: `The project “${p.project}” is there twice.` });
		projects.add(p.project);
		(p.others ?? []).forEach((o, j) => {
			const contact = def.contacts.find((c) => c.id === o.who);
			if (contact?.role === "owner") errors.push({ path: `/projects/${i}/others/${j}/who`, message: "The owner asks at the project's level: leave them out of others." });
			else if (!contact && !placeOf(def, o.who)) errors.push({ path: `/projects/${i}/others/${j}/who`, message: `No contact or channel “${o.who}”.` });
		});
	});
	if (options.unsupported) errors.push(...unsupported(def));
	if (options.knownModels && !options.knownModels(def.models.default)) errors.push({ path: "/models/default", message: `Unknown model “${def.models.default}”.` });
	const utility = def.models.utility;
	if (utility && !["auto", "on-device", "off"].includes(utility) && options.knownModels && !options.knownModels(utility)) {
		errors.push({ path: "/models/utility", message: `Unknown model “${utility}”: use a model id, "auto", "on-device" or "off".` });
	}
	return errors;
}

const CRON_FIELDS: [string, number, number][] = [
	["minute", 0, 59],
	["hour", 0, 23],
	["day of month", 1, 31],
	["month", 1, 12],
	["day of week", 0, 7],
];

/** Five fields (minute hour day month weekday) of numbers, ranges, lists, steps and `*`; undefined when valid. */
export function cronError(cron: string): string | undefined {
	const fields = cron.trim().split(/\s+/);
	if (fields.length !== 5) return "A cron has five fields: minute hour day month weekday (e.g. “0 8 * * 1-5”).";
	for (const [i, field] of fields.entries()) {
		const [name, min, max] = CRON_FIELDS[i]!;
		for (const part of field.split(",")) {
			const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
			if (!m) return `The ${name} field “${field}” isn't valid.`;
			for (const n of [m[2], m[3]]) if (n !== undefined && (Number(n) < min || Number(n) > max)) return `The ${name} must be between ${min} and ${max}.`;
			if (m[4] !== undefined && Number(m[4]) === 0) return `A step in the ${name} field can't be 0.`;
		}
	}
	return undefined;
}
