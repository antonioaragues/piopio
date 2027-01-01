/**
 * Piopio Engine Protocol (see docs/spec/03-engine-protocol.md).
 *
 * Schemas are TypeBox, so they double as JSON Schema for the Swift side.
 * Phase 0 covers the S1 subset: handshake, sessions (thread + build), timeline events and secrets.
 */
import { Type, type Static, type TSchema } from "typebox";
import { literals, named } from "./schema-kit.js";
import { FactoryDraft, factoryMethods, factoryNotifications } from "./factories.js";
import { AboutWaiting, DecisionField, decisionMethods, decisionNotifications } from "./decisions.js";
import { channelMethods, channelNotifications } from "./channels.js";
import { phoneMethods, phoneNotifications } from "./phone.js";

// Factories (docs/spec/56) keep their types in their own file.
export * from "./factories.js";
export * from "./decisions.js";
export * from "./channels.js";
export * from "./phone.js";

export const PROTOCOL_VERSION = "1.0";

// ── Common ──────────────────────────────────────────────────────────────────

export const ContainerKind = named("ContainerKind", literals("build", "thread", "agent"));
export type ContainerKind = Static<typeof ContainerKind>;

export const ContainerRef = named("ContainerRef", Type.Object({ kind: ContainerKind, id: Type.String(), conversationId: Type.Optional(Type.String()) }));

/**
 * Computer use (docs/spec/23 §4.4, 48): what the model may do in one Mac app. `see`: read its windows; `ask`: read, and
 * each action asks; `use`: act beside you; `full`: also take the real pointer without asking again; `blocked`: nothing.
 */
export const ComputerLevel = named("ComputerLevel", literals("see", "ask", "use", "full", "blocked"));
export type ComputerLevel = Static<typeof ComputerLevel>;
/** An app by its bundle id, with the name the user knows it by. */
export const ComputerApp = named("ComputerApp", Type.Object({ id: Type.String(), name: Type.String() }));
export type ComputerApp = Static<typeof ComputerApp>;
/** Settings › Computer use (23 §5): off until you turn it on (CU8). */
export const ComputerSettings = named(
	"ComputerSettings",
	Type.Object({
		enabled: Type.Boolean(),
		/** Apps you've given a level (always), by bundle id. */
		apps: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), level: ComputerLevel })),
		/** Never, whatever you allow (23 §4.2): shown, not editable. */
		never: Type.Array(ComputerApp),
		/** Terminals: every action asks, whatever the level. */
		askEveryTime: Type.Array(ComputerApp),
		/** Browsers are look-only unless this is on (CU6). */
		browsers: Type.Array(ComputerApp),
		browsersAct: Type.Boolean(),
		/** Actions in one turn before it checks in (default 50). */
		steps: Type.Integer({ minimum: 5, maximum: 500 }),
		/** Pictures of the windows it saw: with the conversation (default), 7 days, or not kept. */
		keepPictures: literals("conversation", "7d", "none"),
	}),
);
export type ComputerSettings = Static<typeof ComputerSettings>;
export type ContainerRef = Static<typeof ContainerRef>;

export const ErrorCode = named("ErrorCode", literals("NOT_FOUND", "BUSY", "AUTH", "ENGINE_UNAVAILABLE", "MODEL_ERROR", "INVALID", "CONFLICT", "SECRETS", "QUOTA", "INTERNAL"));
export type ErrorCode = Static<typeof ErrorCode>;

export const Usage = named("Usage", Type.Object({
	inputTokens: Type.Number(),
	outputTokens: Type.Number(),
	cacheReadTokens: Type.Number(),
	cacheWriteTokens: Type.Number(),
	costUsd: Type.Number(),
}));
export type Usage = Static<typeof Usage>;

export const ModelRef = named("ModelRef", Type.Object({ provider: Type.String(), id: Type.String() }));
export type ModelRef = Static<typeof ModelRef>;

// ── Timeline ────────────────────────────────────────────────────────────────

export const AssistantPart = named("AssistantPart", Type.Union([
	Type.Object({ type: Type.Literal("text"), text: Type.String() }),
	Type.Object({ type: Type.Literal("thinking"), text: Type.String(), redacted: Type.Optional(Type.Boolean()) }),
]));
export type AssistantPart = Static<typeof AssistantPart>;

export const ToolStatus = named("ToolStatus", literals("pending_approval", "running", "done", "error", "interrupted", "denied"));
export type ToolStatus = Static<typeof ToolStatus>;

/** An automation as its card shows it (docs/spec/27 §4): when, who runs it, what it does, where the result goes. */
export const AutomationSummary = named("AutomationSummary", Type.Object({
	id: Type.String(),
	name: Type.String(),
	when: Type.String({ description: "“Every Monday at 09:00”, “When an email from the bank arrives”" }),
	runsAs: Type.String({ description: "“Rita”, “Piopio in shop”" }),
	does: Type.String(),
	tellsYou: Type.String({ description: "“Rita’s chat”, “Telegram”, “A conversation in shop”, “Only if it needs you”" }),
	runsOn: Type.String({ description: "“This Mac, only while it's awake”" }),
	url: Type.Optional(Type.String({ description: "webhook: where to POST" })),
	next: Type.Optional(Type.Number({ description: "time: the next run, epoch ms" })),
}));
export type AutomationSummary = Static<typeof AutomationSummary>;

/** One thing /learn proposes to keep (docs/spec/14 M5): a project rule (under a section of AGENTS.md) or a fact about you. */
export const LearnItem = named("LearnItem", Type.Object({
	/** project: a rule for the instructions file; about_me: a fact; skill: how to do a kind of job (40 SH0). */
	to: literals("project", "about_me", "skill"),
	/** A rule or fact as it's written; for a skill, its "used when" (the description the model routes on). */
	text: Type.String(),
	why: Type.Optional(Type.String()),
	section: Type.Optional(Type.String()),
	/** skill: its name (lowercase-with-hyphens). */
	name: Type.Optional(Type.String()),
	/** skill: its instructions (Markdown: the steps, what to check). */
	body: Type.Optional(Type.String()),
	/** skill: add to this existing skill of yours instead of making a new one. */
	addTo: Type.Optional(Type.String()),
	/** skill: kept for this project only (its .pi/skills), not every project. */
	projectOnly: Type.Optional(Type.Boolean()),
}));
export type LearnItem = Static<typeof LearnItem>;

/** One of your hooks (PAR6): what Piopio writes as a pi extension file from a sentence. */
export const HookSpec = named("HookSpec", Type.Object({
	when: literals("before", "after", "end"),
	tools: Type.Optional(Type.Array(literals("edit", "write", "bash", "any"))),
	files: Type.Optional(Type.String()),
	command: Type.Optional(Type.String()),
	run: Type.Optional(Type.String()),
	stop: Type.Optional(Type.String()),
}));
export type HookSpec = Static<typeof HookSpec>;
/** What went to the Trash can come back for a while: `trash.restore` with this id. */
export const Trashed = named("Trashed", Type.Object({ undo: Type.String() }));

export const HookInfo = named("HookInfo", Type.Object({
	path: Type.String(),
	name: Type.String(),
	on: Type.Boolean(),
	/** yours: ~/.pi/agent/extensions; project: the project's .pi/extensions (they run once it's trusted). */
	where: literals("yours", "project"),
	/** Piopio's own, unchanged: editable as a sentence. Absent: changed by hand, so it's code. */
	spec: Type.Optional(HookSpec),
	sentence: Type.String(),
}));
export type HookInfo = Static<typeof HookInfo>;

/** A skill pi loads (backlog D9): where it lives, and whether Piopio may change it. */
export const SkillInfo = named("SkillInfo", Type.Object({
	name: Type.String(),
	description: Type.String(),
	/** Its SKILL.md. */
	path: Type.String(),
	/** yours: ~/.pi/agent/skills or ~/.agents/skills; project: a project's .pi/skills or .agents/skills; package: a pi package's. */
	where: literals("yours", "project", "package"),
	/** Only through /skill:name (`disable-model-invocation`). */
	manual: Type.Boolean(),
	editable: Type.Boolean(),
	/** package: its folder, as Settings › Extensions names it. */
	source: Type.Optional(Type.String()),
}));
export type SkillInfo = Static<typeof SkillInfo>;

/** A custom subagent (roadmap PAR12): one of pi's agent files, a task's `agent` by its name. */
export const SubagentInfo = named("SubagentInfo", Type.Object({
	name: Type.String(),
	/** What it's for: what the conversation reads to decide to hand it work. */
	description: Type.String(),
	/** The only tools it gets (within its parent's); absent, all of them. */
	tools: Type.Optional(Type.Array(Type.String())),
	/** Its model as the file says it (`provider/id` or an id); absent, the conversation's. */
	model: Type.Optional(Type.String()),
	/** Its file. */
	path: Type.String(),
	/** yours: ~/.pi/agent/agents; project: a trusted project's .pi/agents. */
	where: literals("yours", "project"),
}));
export type SubagentInfo = Static<typeof SubagentInfo>;

/** An item of the agent's checklist (piopio-todos): its title in a few words, a sentence on what it covers, how far it is. */
export const Todo = named("Todo", Type.Object({ text: Type.String(), detail: Type.Optional(Type.String()), status: literals("pending", "in_progress", "waiting", "done") }));
export type Todo = Static<typeof Todo>;

export const ToolDetails = named("ToolDetails", Type.Union([
	Type.Object({ type: Type.Literal("diff"), path: Type.String(), diff: Type.String() }),
	Type.Object({ type: Type.Literal("file"), path: Type.String(), language: Type.Optional(Type.String()) }),
	Type.Object({
		type: Type.Literal("terminal"),
		command: Type.String(),
		exitCode: Type.Optional(Type.Integer()),
		/** A command left running in the background: Piopio's process for it (its row in Background, its terminal tab). */
		process: Type.Optional(Type.String()),
		/** How that background command ended, once it did: its exit code, or that it was stopped. */
		ended: Type.Optional(Type.Object({ exitCode: Type.Optional(Type.Integer()), stopped: Type.Optional(Type.Boolean()) })),
		/** An agent's command (Codex, Antigravity) still running when its turn ended: how it went isn't known. */
		leftRunning: Type.Optional(Type.Boolean()),
		/** Moved to the background so the agent could read a message you sent while it ran (docs/spec/67 MT2). */
		movedForMessage: Type.Optional(Type.Boolean()),
	}),
	Type.Object({ type: Type.Literal("json"), value: Type.Unknown() }),
	/** The agent's checklist (piopio-todos). */
	Type.Object({ type: Type.Literal("todos"), items: Type.Array(Todo) }),
	/** A subagent (piopio-subagents): its child session, once started, and the outcome. */
	Type.Object({ type: Type.Literal("task"), sessionId: Type.Optional(Type.String()), status: Type.Optional(literals("started", "queued", "done", "error", "stopped")), costUsd: Type.Optional(Type.Number()) }),
	/** Files the agent handed over (piopio-present): where they are, what they are, and which ones don't exist. */
	Type.Object({
		type: Type.Literal("files"),
		files: Type.Array(Type.Object({ path: Type.String(), name: Type.String(), description: Type.Optional(Type.String()), size: Type.Optional(Type.Integer()), missing: Type.Optional(Type.Boolean()) })),
		/** make_image's pictures (docs/spec/44): the model, and what they cost when the provider said. */
		image: Type.Optional(Type.Object({ model: Type.String(), costUsd: Type.Optional(Type.Number()), from: Type.Optional(Type.Array(Type.String({ description: "The images it changed or started from, absolute" }))) })),
	}),
	/**
	 * Earlier conversations a turn searched or read (docs/spec/14 M4): which ones it found, to open from the card, and
	 * how many it couldn't see from this model (they ran only on models on this Mac).
	 */
	Type.Object({
		type: Type.Literal("conversations"),
		conversations: Type.Array(Type.Object({ id: Type.String(), title: Type.String(), kind: literals("thread", "build") })),
		withheld: Type.Optional(Type.Integer()),
	}),
	/**
	 * What a conversation learned (docs/spec/14 M5, /learn): rules for the project's instructions file and facts for
	 * About me, each with why. Saving is the user's, from the card (`learn.save`); where it stands is the session's
	 * `learned`.
	 */
	Type.Object({
		type: Type.Literal("learn"),
		/** The project's instructions file it would go into ("AGENTS.md", or "CLAUDE.md" when that's the one there). */
		file: Type.Optional(Type.String()),
		items: Type.Array(LearnItem),
	}),
	/** A proposed plan (piopio-plan): what it says, and how you answered (approved, with your edits, or sent back). */
	Type.Object({
		type: Type.Literal("plan"),
		summary: Type.String(),
		steps: Type.Array(Type.String()),
		files: Type.Optional(Type.Array(Type.String())),
		risks: Type.Optional(Type.Array(Type.String())),
		outcome: Type.Optional(literals("approved", "changes", "unanswered")),
		edited: Type.Optional(Type.Boolean()),
		note: Type.Optional(Type.String()),
	}),
	/** One of your agents asked from a conversation (docs/spec/21 D6): who, whether an @mention brought it in, and how it went. */
	Type.Object({
		type: Type.Literal("agent"),
		agent: Type.Object({ id: Type.String(), name: Type.String() }),
		joined: Type.Optional(Type.Boolean({ description: "Brought in with @Name for this message" })),
		status: Type.Optional(literals("replied", "no_reply", "failed")),
	}),
	/** Piopio made or changed an automation (docs/spec/27 §4): its card, with Open in Automations and Undo. */
	Type.Object({ type: Type.Literal("automation"), automation: AutomationSummary, changed: Type.Optional(Type.Boolean()) }),
	/** Piopio made a factory's draft (docs/spec/56 §5.4): its card, with Review Draft and Undo. */
	Type.Object({ type: Type.Literal("factory"), factory: FactoryDraft }),
]));
export type ToolDetails = Static<typeof ToolDetails>;

/** Where a user message sits among alternative versions (edits/regenerations) at the same point. */
export const BranchInfo = named("BranchInfo", Type.Object({
	index: Type.Integer(), // 0-based position of the shown version
	count: Type.Integer(),
	/** Branch ids to pass to `sessions.switchBranch` for the neighbouring versions. */
	previous: Type.Optional(Type.String()),
	next: Type.Optional(Type.String()),
}));
export type BranchInfo = Static<typeof BranchInfo>;

/** A file sent with a message, as the transcript shows it. */
export const AttachmentInfo = named("AttachmentInfo", Type.Object({
	name: Type.String(),
	kind: literals("image", "text"),
	mimeType: Type.Optional(Type.String()),
	size: Type.Optional(Type.Number()),
	/** Where Piopio keeps a copy, relative to `<home>/attachments/<container id>/` (to show it again). */
	stored: Type.Optional(Type.String()),
}));
export type AttachmentInfo = Static<typeof AttachmentInfo>;

/**
 * A file to send. Clients prepare it: images as base64 (already downscaled), documents as extracted text. `path` is the
 * original on this Mac, which the engine copies so the file can be shown again; it never reaches the model.
 */
export const Attachment = named("Attachment", Type.Union([
	Type.Object({ kind: Type.Literal("image"), name: Type.String(), mimeType: Type.String(), data: Type.String(), path: Type.Optional(Type.String()) }),
	Type.Object({ kind: Type.Literal("text"), name: Type.String(), mimeType: Type.Optional(Type.String()), text: Type.String(), path: Type.Optional(Type.String()) }),
]));
export type Attachment = Static<typeof Attachment>;

/** A file an agent keeps (06 §14). */
export const AgentFile = named("AgentFile", Type.Object({
	name: Type.String(),
	note: Type.Optional(Type.String()),
	kind: literals("image", "pdf", "text", "other"),
	size: Type.Number(),
	addedAt: Type.String(),
	path: Type.String(),
	readable: Type.Boolean(),
}));

export const UserItem = named("UserItem", Type.Object({
	kind: Type.Literal("user"),
	id: Type.String(),
	at: Type.String(),
	text: Type.String(),
	attachments: Type.Optional(Type.Array(AttachmentInfo)),
	branch: Type.Optional(BranchInfo),
	/** The channel it was written on ("Slack"); none in Piopio. */
	via: Type.Optional(Type.String()),
}));

/** Why a model request failed, so clients can offer the right fix. */
export const ErrorKind = named("ErrorKind", literals("auth", "credits", "model", "rate_limit", "provider", "network", "context", "other"));
export type ErrorKind = Static<typeof ErrorKind>;
export const AssistantItem = named("AssistantItem", Type.Object({
	kind: Type.Literal("assistant"),
	id: Type.String(),
	at: Type.String(),
	parts: Type.Array(AssistantPart),
	model: Type.Optional(Type.String()),
	usage: Type.Optional(Usage),
	status: literals("streaming", "done", "error", "aborted"),
	error: Type.Optional(Type.String()),
	errorKind: Type.Optional(ErrorKind),
	/** The provider's raw error, for "show details". */
	errorDetail: Type.Optional(Type.String()),
	/** An agent's message sent on its own (send_message), and where from: a run id or a person's conversation. */
	outbound: Type.Optional(Type.Object({ from: Type.String(), suggestions: Type.Optional(Type.Array(Type.String(), { description: "Quick replies offered with it (a new agent's greeting)" })) })),
	/** How long it thought before answering or acting (measured live, and kept with the session where the runner can). */
	thinkingMs: Type.Optional(Type.Number()),
	/** Its thinking shows in the activity line above it (a `steps` item), not on its own (docs/design/activity). */
	thoughtInLine: Type.Optional(Type.Boolean()),
}));
export const ToolItem = named("ToolItem", Type.Object({
	kind: Type.Literal("tool"),
	id: Type.String(),
	at: Type.String(),
	callId: Type.String(),
	tool: Type.String(),
	args: Type.Unknown(),
	status: ToolStatus,
	output: Type.Optional(Type.String()),
	details: Type.Optional(ToolDetails),
	durationMs: Type.Optional(Type.Number()),
	parentCallId: Type.Optional(Type.String()),
	/** Auto review let this command run without asking you (Build, Auto-edit): its reason. */
	review: Type.Optional(Type.String()),
	/** Images the tool returned (a screenshot it read), kept like sent files so the transcript can show them. */
	images: Type.Optional(Type.Array(AttachmentInfo)),
}));
export const SystemItem = named("SystemItem", Type.Object({
	kind: Type.Literal("system"),
	id: Type.String(),
	at: Type.String(),
	level: literals("info", "warn", "error"),
	text: Type.String(),
	/** The conversation moved to another runner here (docs/spec/62): "Now running in Claude Code · …". */
	runnerSwitch: Type.Optional(Type.Boolean()),
	/** A run of the agent, shown in its owner's conversation as a divider (docs/spec/21 D3); opens as `run:<id>`. */
	run: Type.Optional(Type.Object({ id: Type.String(), status: literals("running", "done", "failed", "skipped"), sent: Type.Integer(), summary: Type.Optional(Type.String()), costUsd: Type.Optional(Type.Number()), automation: Type.Optional(Type.Object({ id: Type.String(), name: Type.String() }, { description: "The automation that started it (docs/spec/27 §4): “From <name>”" })) })),
}));
export const CompactionItem = named("CompactionItem", Type.Object({
	kind: Type.Literal("compaction"),
	id: Type.String(),
	at: Type.String(),
	summary: Type.String(),
	/** What making the summary cost (a model request of its own), when the runner reports it: the usage ledger counts it. */
	usage: Type.Optional(Usage),
}));

/** A snapshot of the working tree before a turn changed files (Build, docs/spec/05-build §7). */
export const CheckpointItem = named("CheckpointItem", Type.Object({
	kind: Type.Literal("checkpoint"),
	id: Type.String(),
	at: Type.String(),
	checkpointId: Type.String(),
	/** "Session start", "Before turn 3", "Before restore". */
	label: Type.String(),
	/** Files that changed since the previous checkpoint. */
	files: Type.Optional(Type.Integer()),
}));

/** A turn's tool calls as one line, "Worked 18s · 2 steps" (06-agents §12 UI2): agents' conversations. */
export const StepsItem = named("StepsItem", Type.Object({
	kind: Type.Literal("steps"),
	id: Type.String(),
	at: Type.String(),
	tools: Type.Array(ToolItem),
	/** What the model thought in this turn's answers, folded into the same line (docs/design/activity). */
	thinking: Type.Optional(Type.String()),
	thinkingMs: Type.Optional(Type.Number()),
	/** The answer still thinking, whose thought shows in this line as it streams: the line says "Thinking…". */
	thinkingLive: Type.Optional(Type.String()),
}));

/** Where an agent's approval stands. */
export const ApprovalStatus = named("ApprovalStatus", literals("pending", "approved", "denied", "expired", "cancelled"));
export type ApprovalStatus = Static<typeof ApprovalStatus>;
/**
 * How a card asks, in words (docs/design/approvals, design 2): one sentence with the names in **bold**, what it will
 * write quoted under it, and the action's own verb on the button. Without it the card asks with the item's title.
 */
export const ApprovalAsk = named("ApprovalAsk", Type.Object({
	/** "Save a draft to **ana@example.com** in **Outlook**?" */
	question: Type.String(),
	/** Once done, in the past tense: "Saved a draft to **ana@example.com** in Outlook". */
	done: Type.String(),
	/** Not done: "Didn't save the draft to **ana@example.com**". */
	notDone: Type.String(),
	/** The black button: "Save draft". */
	verb: Type.String(),
	/** The quote's bold first line (an email's subject, an event's title). */
	heading: Type.Optional(Type.String()),
	/** The quote's text (the start of an email's body, an event's time). */
	text: Type.Optional(Type.String()),
	/** Facts as label and value (an app's Reads / Refreshes / Saved in). */
	rows: Type.Optional(Type.Array(Type.Object({ label: Type.String(), value: Type.String() }))),
	/** A Mac app's bundle id (computer use): its icon on the card and on the answered receipt, which offers Change. */
	appId: Type.Optional(Type.String()),
	/** Grey, under the quote: where it happens ("m.ruiz@outlook.com"). */
	context: Type.Optional(Type.String()),
	/** What would be sent or written, whole, field by field (docs/spec/59 WC1); gone from an agent's once it's answered. */
	fields: Type.Optional(Type.Array(DecisionField)),
	/** Why part of it can't be changed before allowing it (docs/spec/59 WC4). */
	locked: Type.Optional(Type.String()),
}));
export type ApprovalAsk = Static<typeof ApprovalAsk>;
/** An agent's tool call waiting for the owner (06-agents §9 AS1), or how it was answered. */
export const ApprovalItem = named("ApprovalItem", Type.Object({
	kind: Type.Literal("approval"),
	id: Type.String(),
	at: Type.String(),
	approvalId: Type.String(),
	tool: Type.String(),
	/** "Send to María: “…”". */
	title: Type.String(),
	args: Type.Unknown(),
	status: ApprovalStatus,
	editedArgs: Type.Optional(Type.Unknown()),
	reason: Type.Optional(Type.String()),
	expiresAt: Type.String(),
	/** What "Always allow" would allow, in words ("" when it can't be offered: sending, deleting). */
	always: Type.String(),
	/** "connector": a connected app's change in a chat (Allow / Deny, no editing; answered as a decision). Else an agent's. */
	source: Type.Optional(Type.Literal("connector")),
	/** The card's sentence, quote and verb; absent, it asks with `title`. */
	ask: Type.Optional(ApprovalAsk),
}));
/** What an agent's tool changed, with Undo while it can be undone (06-agents §4.2 RC1–RC2). */
export const ResultItem = named("ResultItem", Type.Object({
	kind: Type.Literal("result"),
	id: Type.String(),
	at: Type.String(),
	callId: Type.String(),
	card: Type.Object({
		kind: literals("reminder", "message", "memory", "event", "contact", "note", "music", "shortcut", "setup", "automation", "file"),
		title: Type.String(),
		detail: Type.Optional(Type.String()),
		/** A reminder's: in whose time, where it runs, who it's for ("Madrid time · Runs on this Mac, while it's awake · For you"). */
		meta: Type.Optional(Type.String()),
		/** An automation made or changed (docs/spec/27 §4): what its card shows. */
		automation: Type.Optional(AutomationSummary),
	}),
	undo: Type.Optional(Type.Object({ id: Type.String(), status: literals("available", "undone", "failed", "expired"), until: Type.String() })),
}));
/** Where a message between agents stands. */
export const AgentMsgStatus = named("AgentMsgStatus", literals("waiting", "replied", "no_reply", "sent", "failed"));
export type AgentMsgStatus = Static<typeof AgentMsgStatus>;
/** A message between agents: a question, news, or an answer. */
export const AgentMsgMode = named("AgentMsgMode", literals("ask", "tell", "reply"));
export type AgentMsgMode = Static<typeof AgentMsgMode>;
/** A message between two of the owner's agents (06-agents §7 AA5): sent (`out`, with the answer once it comes) or received (`in`). */
export const AgentMsgItem = named("AgentMsgItem", Type.Object({
	kind: Type.Literal("agent_msg"),
	id: Type.String(),
	at: Type.String(),
	fromAgent: Type.Object({ id: Type.String(), name: Type.String() }),
	toAgent: Type.Object({ id: Type.String(), name: Type.String() }),
	text: Type.String(),
	direction: literals("in", "out"),
	mode: AgentMsgMode,
	status: Type.Optional(AgentMsgStatus),
	reply: Type.Optional(Type.String()),
	/** Opens the trace view (`agents.trace`). */
	traceId: Type.Optional(Type.String()),
}));
export const TimelineItem = named("TimelineItem", Type.Union([UserItem, AssistantItem, ToolItem, SystemItem, CompactionItem, CheckpointItem, StepsItem, ApprovalItem, ResultItem, AgentMsgItem]));
export type TimelineItem = Static<typeof TimelineItem>;
export type UserItem = Static<typeof UserItem>;
export type AssistantItem = Static<typeof AssistantItem>;
export type ApprovalItem = Static<typeof ApprovalItem>;
export type ResultItem = Static<typeof ResultItem>;
export type AgentMsgItem = Static<typeof AgentMsgItem>;
export type ToolItem = Static<typeof ToolItem>;
export type SystemItem = Static<typeof SystemItem>;
export type CheckpointItem = Static<typeof CheckpointItem>;

/** A file that differs from a checkpoint. */
export const FileChange = named("FileChange", Type.Object({
	path: Type.String(),
	status: literals("added", "modified", "deleted"),
	added: Type.Integer(),
	removed: Type.Integer(),
	binary: Type.Optional(Type.Boolean()),
}));
export type FileChange = Static<typeof FileChange>;

/** Compared with the session's first checkpoint, or its latest one (the last turn). */
export const ChangesSince = named("ChangesSince", literals("session", "turn"));

// ── Session state & events ─────────────────────────────────────────────────

export const SessionStatus = named("SessionStatus", literals("idle", "running", "waiting_approval", "error"));

/** A command the agent started with bash `background: true` (docs/spec/05-build §9 TM4). */
export const BackgroundProcess = named("BackgroundProcess", Type.Object({
	id: Type.String(),
	command: Type.String(),
	description: Type.Optional(Type.String()),
	cwd: Type.String(),
	status: literals("running", "exited", "stopped"),
	exitCode: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
	startedAt: Type.String(),
	endedAt: Type.Optional(Type.String()),
	/** Local addresses it printed (a dev server's). */
	urls: Type.Array(Type.String()),
	/** A project script the engine started in a worktree (docs/spec/52 PJ7): the terminal shows "Setup · worktree". */
	script: Type.Optional(literals("setup", "archive")),
}));
export type BackgroundProcess = Static<typeof BackgroundProcess>;

/** Build approval modes (docs/spec/05-build §6). */
/** How much a Build session may do on its own (05-build §6). `read_only`: reads and the web; no edits or commands (18 §4). */
export const ApprovalMode = named("ApprovalMode", literals("read_only", "ask", "auto_edit", "full_auto"));
export type ApprovalMode = Static<typeof ApprovalMode>;

/** What an "Always allow" rule matches: a bash command prefix, a tool, a path glob, or a site (docs/spec/39). */
export const ApprovalRuleKind = named("ApprovalRuleKind", literals("command", "tool", "path", "host"));
export type ApprovalRuleKind = Static<typeof ApprovalRuleKind>;
/** "Always allow" rules, per project (AP2): a bash command prefix, a tool name, or a path glob. */
/** "host": a site a filtered project's commands may reach (docs/spec/39), "example.com" or "*.example.com". */
export const ApprovalRule = named("ApprovalRule", Type.Object({ id: Type.String(), kind: ApprovalRuleKind, pattern: Type.String(), createdAt: Type.String() }));
export type ApprovalRule = Static<typeof ApprovalRule>;

/**
 * Something the session waits on you for: a tool approval, an agent's question (`ask_user`), or an
 * extension's confirm/select/input. Lives in the session state until answered, so it survives reconnects.
 */
export const PendingPrompt = named("PendingPrompt", Type.Object({
	id: Type.String(),
	kind: literals("approval", "question", "confirm", "select", "input", "plan"),
	title: Type.String(),
	message: Type.Optional(Type.String()),
	/** Monospace detail: the command, or the path. */
	detail: Type.Optional(Type.String()),
	/** Approvals: the tool and its call (the tool card shows "waiting for approval"). */
	tool: Type.Optional(Type.String()),
	callId: Type.Optional(Type.String()),
	/** Why it asks even though the mode would allow it (deny-list, outside the project). */
	reason: Type.Optional(Type.String()),
	/** Approvals: the rule "Always allow" would add; absent when it can't be made a rule (deny-list). */
	rule: Type.Optional(Type.Object({ kind: ApprovalRuleKind, pattern: Type.String() })),
	/** Commands in a filtered project (docs/spec/39 §4): the new sites the command names. Allowing it allows them too, in this conversation. */
	sites: Type.Optional(Type.Array(Type.String())),
	/** Questions and selects: the choices offered. */
	options: Type.Optional(Type.Array(Type.String())),
	placeholder: Type.Optional(Type.String()),
	/** Plans (propose_plan): the steps. Approve = decision "allow"; keep planning = "deny" with a note. */
	steps: Type.Optional(Type.Array(Type.String())),
	at: Type.String(),
}));
export type PendingPrompt = Static<typeof PendingPrompt>;

export const PromptResponse = named("PromptResponse", Type.Object({
	/** Approvals. "always" also adds the prompt's rule. */
	decision: Type.Optional(literals("allow", "always", "deny")),
	/** Approvals with `sites`, allowed: the project keeps the sites as rules. Absent: this conversation only. */
	alwaysSites: Type.Optional(Type.Boolean()),
	/** Deny: a note for the agent. Questions/inputs: the answer. */
	text: Type.Optional(Type.String()),
	/** Selects and questions with options: the chosen option. */
	choice: Type.Optional(Type.String()),
	/** Confirms. */
	confirmed: Type.Optional(Type.Boolean()),
	/** Plans: the user's edited version, approved with decision "allow". */
	summary: Type.Optional(Type.String()),
	steps: Type.Optional(Type.Array(Type.String())),
}));
export type PromptResponse = Static<typeof PromptResponse>;
export type SessionStatus = Static<typeof SessionStatus>;

export const QueuedInput = named("QueuedInput", Type.Object({ id: Type.String(), mode: Type.Union([Type.Literal("steer"), Type.Literal("followUp")]), text: Type.Optional(Type.String()), note: Type.Optional(Type.String({ description: "A report from a side conversation, a thread or a background task, not your words: this shows in place of `text`, and it can't be edited or removed" })), waits: Type.Optional(Type.String({ description: "Why a message sent to go now waits for the turn to end after all (docs/spec/67 MT6, MT8): \"commands go after the turn\", \"Codex reads it when its turn ends\"" })), now: Type.Optional(Type.Boolean({ description: "A message waiting for the turn to end that can go within it instead: Send now (`sessions.queue.steer`, docs/design/j3-ideas)" })) }));
export type QueuedInput = Static<typeof QueuedInput>;

/** What fills the context: pi's total spread over categories by their estimated shares, so they add up to `tokens`. */
const ContextBreakdown = Type.Object({
	source: literals("request", "session"),
	groups: Type.Array(Type.Object({
		kind: literals("instructions", "tools", "conversation", "toolUse", "attachments", "summaries"),
		tokens: Type.Number(),
		parts: Type.Array(Type.Object({ label: Type.String(), tokens: Type.Number() })),
	})),
});

export const SessionState = named("SessionState", Type.Object({
	status: SessionStatus,
	queue: Type.Array(QueuedInput),
	model: Type.Optional(ModelRef),
	thinking: Type.Optional(Type.String()),
	/** Optional tool sets enabled for this session. */
	tools: Type.Optional(Type.Object({ web: Type.Boolean() })),
	usage: Usage,
	/** Build: approval mode and what the session is waiting on you for. */
	approvalMode: Type.Optional(ApprovalMode),
	prompts: Type.Optional(Type.Array(PendingPrompt)),
	/** Build: the agent's current checklist, and whether plan mode is on. */
	todos: Type.Optional(Type.Array(Todo)),
	planMode: Type.Optional(Type.Boolean()),
	/**
	 * The conversation just changed who runs it (docs/spec/31 CA7) and hasn't sent anything since: who ran it before, for
	 * the composer's Undo.
	 */
	handoff: Type.Optional(Type.Object({ from: ModelRef })),
	/** Build: commands the agent left running (docs/spec/05-build §9 TM4). */
	processes: Type.Optional(Type.Array(BackgroundProcess)),
	/**
	 * A conversation on a coding agent (docs/spec/31 CA13): whether the agent's own sandbox guards its commands and
	 * edits now, and whose it is ("Claude Code"), for the toolbar.
	 */
	agentSandbox: Type.Optional(Type.Object({ on: Type.Boolean(), by: Type.String() })),
	/** How full the model's context is (Build). `tokens` is null right after a compaction. */
	context: Type.Optional(Type.Object({
		tokens: Type.Union([Type.Number(), Type.Null()]),
		window: Type.Number(),
		breakdown: Type.Optional(ContextBreakdown),
	})),
}));
export type SessionState = Static<typeof SessionState>;

export const Snapshot = named("Snapshot", Type.Object({ ref: ContainerRef, items: Type.Array(TimelineItem), state: SessionState }));
export type Snapshot = Static<typeof Snapshot>;

export const SessionEvent = named("SessionEvent", Type.Union([
	/** Appended, or inserted before the item `before` when set (checkpoints go before the change they precede). */
	Type.Object({ type: Type.Literal("item.added"), item: TimelineItem, before: Type.Optional(Type.String()) }),
	Type.Object({ type: Type.Literal("item.delta"), itemId: Type.String(), partIndex: Type.Integer(), partType: Type.Union([Type.Literal("text"), Type.Literal("thinking")]), textDelta: Type.String() }),
	Type.Object({ type: Type.Literal("item.updated"), item: TimelineItem }),
	Type.Object({ type: Type.Literal("item.removed"), itemId: Type.String() }),
	/** A provisional item (e.g. a streaming answer) got its durable id. Same position. */
	Type.Object({ type: Type.Literal("item.replaced"), oldId: Type.String(), item: TimelineItem }),
	Type.Object({ type: Type.Literal("state"), state: SessionState }),
	Type.Object({ type: Type.Literal("resnapshot"), snapshot: Snapshot }),
]));
export type SessionEvent = Static<typeof SessionEvent>;

export const SessionEventsNotification = named("SessionEventsNotification", Type.Object({ subscriptionId: Type.String(), seq: Type.Integer(), events: Type.Array(SessionEvent) }));
export type SessionEventsNotification = Static<typeof SessionEventsNotification>;

/** A Build session in its own worktree (docs/spec/05-build BP5). */
export const WorktreeInfo = named("WorktreeInfo", Type.Object({
	branch: Type.String(),
	base: Type.String(),
	/** Set once finished: merged into base, or discarded. The session then continues in the project folder. */
	finished: Type.Optional(literals("merged", "discarded")),
}));
export type WorktreeInfo = Static<typeof WorktreeInfo>;

/** One operation of an MCP memory provider: the tool, and its arguments with {placeholders} (07-shared §6.2 MM1). */
export const McpMemoryMapping = named("McpMemoryMapping", Type.Object({ tool: Type.String(), args: Type.Record(Type.String(), Type.Unknown()) }));
/** A memory system reached through its MCP server: a server from mcp.json, or a URL. */
export const McpMemoryProvider = named("McpMemoryProvider", Type.Object({
	id: Type.String(),
	name: Type.String(),
	server: Type.Optional(Type.String()),
	url: Type.Optional(Type.String()),
	tools: Type.Object({
		recall: McpMemoryMapping,
		retain: Type.Optional(McpMemoryMapping),
		list: Type.Optional(McpMemoryMapping),
		forget: Type.Optional(McpMemoryMapping),
		reflect: Type.Optional(McpMemoryMapping),
	}),
}));
export type McpMemoryProvider = Static<typeof McpMemoryProvider>;

/**
 * Where background model work runs (07-shared §1.3): "auto" (the default) uses the provider each conversation already
 * uses; or Apple's on-device model, a model you picked, or nowhere.
 */
export const UtilityChoice = named("UtilityChoice", Type.Union([Type.Literal("auto"), Type.Literal("on_device"), Type.Literal("off"), ModelRef]));
export type UtilityChoice = Static<typeof UtilityChoice>;

/** Side conversations (docs/spec/24 §6): when you bring up something unrelated, ask (default), start one, or do nothing. */
export const SideOnUnrelated = named("SideOnUnrelated", literals("ask", "start", "off"));
export type SideOnUnrelated = Static<typeof SideOnUnrelated>;

/**
 * After a restart (docs/spec/58 §16): what your own conversations that a stop cut do. "ask" (the default) asks in the
 * conversation, on Home and in a notification; "continue" goes on by itself. Work nobody watches always goes on.
 */
export const AfterRestart = named("AfterRestart", literals("ask", "continue"));
export type AfterRestart = Static<typeof AfterRestart>;

/** Engine-wide settings (07-shared §5, §7). */
export const EngineSettings = named("EngineSettings", Type.Object({
	/** Your conversations a stop cut: ask first, or go on by themselves (docs/spec/58 §16). Unset: ask. */
	afterRestart: Type.Optional(AfterRestart),
	/** Background model work (07-shared §1.3). Unset: automatic. */
	models: Type.Optional(
		Type.Object({
			/** Titles, summaries, suggested replies, commit messages, learned facts. */
			utility: Type.Optional(UtilityChoice),
			/** make_image (docs/spec/44 IG4): this model, or "off". Unset: Nano Banana 2 when its provider is connected. */
			images: Type.Optional(Type.Union([Type.Literal("off"), ModelRef])),
			/** When one runs out (docs/spec/62): what goes on, in order. Empty or unset: nothing does. */
			next: Type.Optional(Type.Array(ModelRef)),
			/** Ask before going on with one that costs money. Unset: ask. */
			askBeforeCredits: Type.Optional(Type.Boolean()),
			/** What automations that run as Piopio start with. Unset: what new conversations use. */
			automations: Type.Optional(ModelRef),
		}),
	),
	chat: Type.Object({
		/** Before per-server choices: every global server that's on is used in chats too. */
		mcp: Type.Boolean(),
		/** The global MCP servers chats use (Settings › MCP servers, per server). Absent: `mcp` decides. */
		mcpServers: Type.Optional(Type.Array(Type.String())),
		/** After an answer, suggest a few next messages (docs/design v2 "You could also"). */
		followUps: Type.Optional(Type.Boolean()),
		/** Side conversations (docs/spec/24 §6): when you bring up something unrelated, ask (default), start one, or do nothing. */
		sideOnUnrelated: Type.Optional(SideOnUnrelated),
		/** Piopio proposes follow-ups it notices as cards you start (default on). */
		sidePropose: Type.Optional(Type.Boolean()),
		/** A side conversation's report wakes the conversation it came from (default on). */
		sideWake: Type.Optional(Type.Boolean()),
	}),
	/** Build sessions (docs/research/deepseek-harness.md). Absent fields: their defaults. */
	build: Type.Optional(
		Type.Object({
			/** Shell commands run in macOS's sandbox and write only inside the project (default on; Full access runs them as before). */
			sandbox: Type.Optional(Type.Boolean()),
			/** Auto-edit: before asking you about a command, the session's model judges it and runs the clearly safe ones (default off). */
			autoReview: Type.Optional(Type.Boolean()),
		}),
	),
	/** What's still changing, each off until you turn it on (Settings › General). */
	experimental: Type.Optional(
		Type.Object({
			/** Factories (docs/spec/56 SF43). Off: nothing of them runs or shows, and what there is stays. */
			factories: Type.Optional(Type.Boolean()),
		}),
	),
	aboutMe: Type.Object({
		/** Shown to the agents. */
		enabled: Type.Boolean(),
		/** Chats propose facts on the /learn card (`propose_learnings`); nothing is saved until you save it. Agents never add. */
		capture: Type.Boolean(),
		inThreads: Type.Boolean(),
		/** Agents read it too (Settings › Chat, "Share with … + Agents"). */
		inAgents: Type.Optional(Type.Boolean()),
		/** Where About me lives: "builtin", or an MCP memory provider's id. */
		provider: Type.String(),
	}),
	memory: Type.Object({
		/** MCP memory providers (07-shared §6.2). */
		providers: Type.Array(McpMemoryProvider),
		/**
		 * Search memory by meaning (docs/spec/14-memory M1): memories are embedded through OpenRouter (or the OpenAI API
		 * key). Off by default: search matches words and nothing leaves the Mac. Unset with `embeddings`: on.
		 */
		semantic: Type.Optional(Type.Boolean()),
		/** Older name for `semantic: false` (read, no longer written). */
		localOnly: Type.Optional(Type.Boolean()),
		/**
		 * Past conversations (docs/spec/14 M4, Q1): a conversation may search and read your earlier ones
		 * (`search_conversations`, `read_conversation`). On unless false.
		 */
		pastChats: Type.Optional(Type.Boolean()),
		/** Another embedding endpoint than the default (OpenRouter, then the OpenAI API key): an OpenAI-compatible server. */
		embeddings: Type.Optional(Type.Object({ baseUrl: Type.String(), model: Type.String(), dims: Type.Number(), provider: Type.Optional(Type.String()) })),
	}),
}));
export type EngineSettings = Static<typeof EngineSettings>;

/** What a pi package brings, by kind. */
export const PackageResourceKind = named("PackageResourceKind", literals("extensions", "skills", "prompts", "themes"));
export type PackageResourceKind = Static<typeof PackageResourceKind>;
/** Where a pi package comes from. */
export const PackageKind = named("PackageKind", literals("npm", "git", "local"));
export type PackageKind = Static<typeof PackageKind>;
/** A pi package (07-shared §6.1): what it brings, and what of it is on. */
export const PiPackage = named("PiPackage", Type.Object({
	source: Type.String(),
	kind: PackageKind,
	/** From its package.json, once installed. */
	name: Type.Optional(Type.String()),
	version: Type.Optional(Type.String()),
	description: Type.Optional(Type.String()),
	/** A newer version on npm (unpinned npm packages). */
	latest: Type.Optional(Type.String()),
	installedPath: Type.Optional(Type.String()),
	installed: Type.Boolean(),
	/** Some of it is on. */
	enabled: Type.Boolean(),
	/** Kinds of resources turned off. */
	off: Type.Array(PackageResourceKind),
	resources: Type.Object({
		extensions: Type.Array(Type.Object({ path: Type.String(), enabled: Type.Boolean() })),
		skills: Type.Array(Type.Object({ path: Type.String(), enabled: Type.Boolean() })),
		prompts: Type.Array(Type.Object({ path: Type.String(), enabled: Type.Boolean() })),
		themes: Type.Array(Type.Object({ path: Type.String(), enabled: Type.Boolean() })),
	}),
}));
export type PiPackage = Static<typeof PiPackage>;

/** What a package would add, before installing it (Settings › Extensions, Install sheet). */
export const PackagePreview = named("PackagePreview", Type.Object({
	ok: Type.Boolean(),
	kind: PackageKind,
	name: Type.Optional(Type.String()),
	version: Type.Optional(Type.String()),
	description: Type.Optional(Type.String()),
	author: Type.Optional(Type.String()),
	extensions: Type.Array(Type.String()),
	skills: Type.Array(Type.String()),
	prompts: Type.Array(Type.String()),
	themes: Type.Array(Type.String()),
	/** Whether the lists above are known (a git repository off GitHub isn't read before installing). */
	contentsKnown: Type.Boolean(),
	error: Type.Optional(Type.String()),
}));
export type PackagePreview = Static<typeof PackagePreview>;

/** An agent in the catalog (06-agents §12): enough for the sidebar and the header. */
export const AgentInfo = named("AgentInfo", Type.Object({
	slug: Type.String(),
	avatar: Type.Optional(Type.String()),
	description: Type.Optional(Type.String()),
	folder: Type.String(),
	location: literals("local", "cloud"),
	model: Type.String(),
	contacts: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), role: literals("owner", "contact") })),
	/** The definition on disk doesn't validate (the agent keeps running its last good version). */
	invalid: Type.Optional(Type.Boolean()),
	/** Some tool calls wait for the owner (`policies.requireApproval`): the header's "Asks first". */
	asksFirst: Type.Optional(Type.Boolean()),
	/** Just made, still learning its job by talking (docs/spec/21 D4): shown as a draft. */
	draft: Type.Optional(Type.Boolean()),
	/** While the engine runs it: paused (AS4), this month's spend against the budget (AS3), Inbox items waiting. */
	status: Type.Optional(Type.Object({ paused: Type.Boolean(), spendUsd: Type.Number(), budgetUsd: Type.Optional(Type.Number()), inbox: Type.Integer(), nextRun: Type.Optional(Type.String()) })),
}));
export type AgentInfo = Static<typeof AgentInfo>;

export const DefinitionError = named("DefinitionError", Type.Object({ path: Type.String(), message: Type.String() }));

/** A memory record on its way between the Mac and the cloud: its partition (the bank is `<agent>/<partition>`). */
export const CloudMemory = named("CloudMemory", Type.Object({
	partition: Type.String(),
	text: Type.String(),
	kind: Type.String(),
	createdBy: literals("agent", "user", "extraction"),
	at: Type.String(),
	tags: Type.Optional(Type.Array(Type.String())),
	pinned: Type.Optional(Type.Boolean()),
}));
export type CloudMemory = Static<typeof CloudMemory>;

/** An entry of an agent's conversation on its way back to the Mac (docs/spec/30 §3.2): written there as it is. */
export const CarriedEntry = named("CarriedEntry", Type.Object({ kind: Type.String(), data: Type.Optional(Type.Unknown()), model: Type.Optional(Type.Array(Type.Unknown())) }));
export type CarriedEntry = Static<typeof CarriedEntry>;
/** One person's conversation with an agent elsewhere, oldest first. */
export const CarriedConversation = named("CarriedConversation", Type.Object({ contactId: Type.String(), entries: Type.Array(CarriedEntry) }));
export type CarriedConversation = Static<typeof CarriedConversation>;

/**
 * A chat or Build session on its way between a Mac and its server (docs/spec/33 PS3): its catalog entry without the
 * machine's paths, and its files (base64): its pi session, earlier parts', a chat's folder and its attachments. A
 * Build session's files go by git, on its branch; `kept` are the ones coming back that look like secrets, which don't.
 */
export const SessionPack = named("SessionPack", Type.Object({ entry: Type.Record(Type.String(), Type.Unknown()), files: Type.Array(Type.Object({ role: literals("session", "segment", "folder", "attachment", "kept"), name: Type.String(), index: Type.Optional(Type.Integer()), data: Type.String() })) }));
export type SessionPack = Static<typeof SessionPack>;

/**
 * Where a setting lives when it isn't this Mac: your server (docs/spec/33 PS3, MS3). The Mac's engine sends a call with
 * `on: "server"` to the server as it is, so its MCP servers are set up from this Mac's Settings.
 */
export const OnServer = named("OnServer", literals("server"));

/**
 * One part of an agent and how it fares when it moves (docs/spec/30 §3.2): `ready` goes with it; `setup` works there
 * once set up (`connect`: the app to connect for your cloud); `mac` works there through your Mac while it's on;
 * `limited` doesn't work there (it stays on this Mac, or there it does without).
 */
export const MoveCheck = named("MoveCheck", Type.Object({
	status: literals("ready", "setup", "mac", "limited"),
	text: Type.String(),
	connect: Type.Optional(Type.String()),
}));
export type MoveCheck = Static<typeof MoveCheck>;

/**
 * Setting up your cloud as it goes (docs/spec/30 §3.3, 33 §4): kept by the engine, so it goes on with Settings closed
 * or the app quit, and is still known after the engine stopped halfway (`interrupted`). `steps` in order; `left` is what
 * it made that may still be there (a rented machine, an install over SSH) after it failed, was cancelled or interrupted:
 * Remove takes it away. Never secrets.
 */
export const CloudOperation = named("CloudOperation", Type.Object({
	id: Type.String(),
	kind: literals("setup", "rent", "ssh"),
	title: Type.String(),
	state: literals("running", "done", "failed", "cancelled", "interrupted"),
	steps: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), state: literals("pending", "active", "done", "failed") })),
	/** What's happening now, in a line (the step's detail). */
	detail: Type.Optional(Type.String()),
	error: Type.Optional(Type.String()),
	left: Type.Optional(Type.Object({ provider: literals("hetzner", "ssh"), name: Type.String() })),
	startedAt: Type.String(),
	endedAt: Type.Optional(Type.String()),
}));
export type CloudOperation = Static<typeof CloudOperation>;

/** Your cloud as the Mac sees it (docs/spec/30 K1). */
export const CloudStatus = named("CloudStatus", Type.Object({
	connected: Type.Boolean(),
	url: Type.Optional(Type.String()),
	/**
	 * It answered `/v1/health` just now (false: offline, or the token stopped working; see `error`). `error` with it
	 * reachable says what it still needs to run agents (a server without this Mac's model key).
	 */
	reachable: Type.Optional(Type.Boolean()),
	version: Type.Optional(Type.String()),
	error: Type.Optional(Type.String()),
	connectedAt: Type.Optional(Type.String()),
	/** Piopio deployed it with your Cloudflare token, so it can update it (`cloud.update`). */
	managed: Type.Optional(Type.Boolean()),
	/** A Worker Piopio deployed, from another version than this Piopio: `cloud.update` would change it. Absent: not known. */
	updateAvailable: Type.Optional(Type.Boolean()),
	/** Which kind of cloud: your Cloudflare Worker, or a Piopio Server (docs/spec/33). Absent: a Worker. */
	kind: Type.Optional(literals("worker", "server")),
	/** A server's certificate this Mac pinned when it paired (SHA-256), when no public authority signed it. */
	fingerprint: Type.Optional(Type.String()),
	/**
	 * A server Piopio made: rented for you (docs/spec/33 §4.1: where, what size, what it costs a month; Remove deletes
	 * it) or installed over SSH on a machine you have (§4 path B: `name` is user@host; Update installs this Piopio's
	 * server again, Remove uninstalls it).
	 */
	machine: Type.Optional(Type.Object({
		provider: literals("hetzner", "ssh"),
		name: Type.String(),
		location: Type.Optional(Type.String()),
		serverType: Type.Optional(Type.String()),
		monthlyEur: Type.Optional(Type.Number()),
		system: Type.Optional(literals("linux", "mac")),
	})),
	/**
	 * The Mac Bridge (docs/spec/30 §5, K5), with a Cloudflare cloud: whether this Mac is reachable from it now, so cloud
	 * agents can use its Apple apps.
	 */
	bridge: Type.Optional(literals("connected", "connecting", "off")),
	/** Whether factories can run on your server (docs/spec/56 §17): `update` when it's older than them, `no` with why. Absent: a Worker, or not known. */
	factories: Type.Optional(Type.Object({ state: literals("ready", "update", "no"), why: Type.Optional(Type.String()) })),
	/** Private only (docs/spec/33 §5): your server is reachable on your tailnet only, at this address. */
	private: Type.Optional(Type.Object({ address: Type.String() })),
	/** The agents the Worker's registry lists. */
	agents: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), avatar: Type.Optional(Type.String()), deployedAt: Type.String() })),
}));
export type CloudStatus = Static<typeof CloudStatus>;

/** A finding of a review by an agent (docs/spec/05-build "Review by an agent"). */
export const ReviewFinding = named("ReviewFinding", Type.Object({
	id: Type.String(),
	severity: literals("bug", "risk", "nit"),
	file: Type.String(),
	line: Type.Optional(Type.Integer()),
	title: Type.String(),
	detail: Type.String(),
	suggestion: Type.Optional(Type.String()),
	/** Sent to the session to fix, or set aside. */
	/** "fixed": the turn Fix started finished (a stopped or failed one puts it back to "open"). */
	state: literals("open", "fixing", "fixed", "dismissed"),
}));
export type ReviewFinding = Static<typeof ReviewFinding>;
/** A review of a session's changes or a pull request, and what it found. */
export const ReviewInfo = named("ReviewInfo", Type.Object({
	/** The review's own session. */
	reviewer: ContainerRef,
	/** "This session's changes", "Branch fix-export against main", "PR #42 · Fix export". */
	target: Type.String(),
	status: literals("running", "done", "failed"),
	summary: Type.Optional(Type.String()),
	findings: Type.Array(ReviewFinding),
	at: Type.String(),
}));
export type ReviewInfo = Static<typeof ReviewInfo>;

/** A pull request's state. */
export const PrState = named("PrState", literals("open", "closed", "merged"));
export type PrState = Static<typeof PrState>;
/** A pull request's checks, summed up. */
export const PrChecks = named("PrChecks", literals("pending", "passing", "failing", "none"));
export type PrChecks = Static<typeof PrChecks>;
/** A project session's profile (04-chat P2): "build" (coding tools) or "chat" (a knowledge assistant: no bash, web tools). */
export const SessionProfile = named("SessionProfile", literals("build", "chat"));
export type SessionProfile = Static<typeof SessionProfile>;
/** What a client may do (41 §5): read only; Supervised, its own conversations, at most Ask; Full. */
export const OutsideAccess = named("OutsideAccess", literals("read_only", "supervised", "full"));
export type OutsideAccess = Static<typeof OutsideAccess>;

/**
 * A turn that a stop cut (docs/spec/58 PU2): when, how the engine stopped (`quit`: cleanly; `crash`: a crash or a
 * power loss), whether a turn was running or only messages waited, the tool running then (`outside`: it acts outside
 * the Mac and was running, so it may have happened), how many queued messages were kept, and how many times in a row it
 * already went on by itself (`continued`). Until you Continue or Dismiss it, or send something. Most go on by themselves
 * at the next start (PU4); those that don't wait for you (PU5).
 */
export const Interruption = named("Interruption", Type.Object({
	at: Type.String(),
	/**
	 * `offline`: pi's retries ran out on the network or the provider (PU10); it goes on when the network is back.
	 * `limit`: a plan or credits ran out and the list in Settings has nothing it may use yet (docs/spec/62): with `next`
	 * it asks before going on with it, otherwise it waits until `until`.
	 */
	reason: literals("quit", "crash", "offline", "limit"),
	startedAt: Type.String(),
	running: Type.Boolean(),
	tool: Type.Optional(Type.String()),
	outside: Type.Optional(Type.Boolean()),
	queued: Type.Optional(Type.Integer()),
	continued: Type.Optional(Type.Integer()),
	/** `limit`: what ran out ("Codex"), or what it waits for. */
	out: Type.Optional(Type.String()),
	/** `limit`: what would go on, and what pays for it ("Sonnet 5.6 with OpenRouter credits"). Your yes is needed. */
	next: Type.Optional(Type.String()),
	/** `limit`: when the first one is back, if the provider said. */
	until: Type.Optional(Type.String()),
}));
export type Interruption = Static<typeof Interruption>;

/**
 * A conversation on its way to your cloud (docs/spec/55 §4.4): `waiting` for its answer to end, `moving`, or `failed`
 * (`problem` says why; it stays until it's dismissed or moved). `next`: what it's asked once it's there; after a
 * failure, what wasn't sent.
 */
export const CloudMove = named("CloudMove", Type.Object({ state: literals("waiting", "moving", "failed"), problem: Type.Optional(Type.String()), next: Type.Optional(Type.String()) }));
export type CloudMove = Static<typeof CloudMove>;

export const SessionSummary = named("SessionSummary", Type.Object({
	/** It's on its way to your cloud, or a move there failed. */
	move: Type.Optional(CloudMove),
	/** A turn the last stop cut (docs/spec/58): the conversation is Interrupted. */
	interrupted: Type.Optional(Interruption),
	/** Where it runs when it isn't this Mac: on your server (docs/spec/33 PS3), which the Mac's engine relays to. */
	location: Type.Optional(literals("cloud")),
	/** A temporary chat (docs/spec/14 M4): when it's deleted, 24 hours after its last message, unless kept. */
	temporary: Type.Optional(Type.Object({ expiresAt: Type.String() })),
	/** Started by an outside agent (docs/spec/41 §7): the sidebar says "from <client>", the transcript its level. */
	startedBy: Type.Optional(Type.Object({ client: Type.String(), grantId: Type.String(), access: OutsideAccess })),
	/**
	 * Its /learn cards (docs/spec/14 M5), by tool call: "pending" until answered, "later" once you wrote again without
	 * answering (or chose Not now), "saved" (and where), "dismissed".
	 */
	learned: Type.Optional(Type.Record(Type.String(), Type.Object({ status: literals("pending", "later", "saved", "dismissed"), file: Type.Optional(Type.String()), aboutMe: Type.Optional(Type.Integer()), skills: Type.Optional(Type.Array(Type.String())) }))),
	/** A conversation about an app (docs/spec/35 §15): the app's file. */
	app: Type.Optional(Type.String()),
	/** A factory job's station (docs/spec/56 §5.1): reached from its job's page, not from your lists. */
	factory: Type.Optional(Type.Object({ factory: Type.String(), job: Type.String(), station: Type.String() })),
	ref: ContainerRef,
	title: Type.String(),
	createdAt: Type.String(),
	updatedAt: Type.String(),
	cwd: Type.Optional(Type.String()),
	model: Type.Optional(ModelRef),
	/** Build: the project folder (differs from `cwd` for worktree sessions). */
	projectPath: Type.Optional(Type.String()),
	/** Build: the latest review by an agent of this session's changes (or, for a review of a pull request, its own). */
	review: Type.Optional(ReviewInfo),
	worktree: Type.Optional(WorktreeInfo),
	/**
	 * Its agent made the worktree it now follows, from its own terminal (docs/design/j3-ideas): where it was before,
	 * until you keep it or go back there (`sessions.worktree.adopted`).
	 */
	adoptedWorktree: Type.Optional(Type.Object({ from: Type.String(), at: Type.String() })),
	/** Project sessions: the profile they were created with (04-chat P2). */
	profile: Type.Optional(SessionProfile),
	/**
	 * A subagent's session: the parent session and the `task` call that started it; its state (queued while 3 others
	 * of its parent run, docs/spec/17 §3) and, while it works, a line on what it's doing.
	 */
	parent: Type.Optional(Type.Object({ id: Type.String(), callId: Type.String(), state: Type.Optional(literals("queued", "working", "done", "failed", "stopped")), line: Type.Optional(Type.String()), startedAt: Type.Optional(Type.String({ description: "When its latest turn started (docs/spec/37)" })), endedAt: Type.Optional(Type.String({ description: "When its latest turn ended" })), costUsd: Type.Optional(Type.Number({ description: "What the subagent has cost so far" })), brief: Type.Optional(Type.String({ description: "While queued: what it will be told when it starts" })), alert: Type.Optional(Type.String({ description: "The Watchdog's note while it looks stuck or repeats itself" })), agent: Type.Optional(Type.String({ description: "A custom subagent's name, when the task went to one (roadmap PAR12), or the coding agent's (Claude Code, docs/spec/31 CA14)" })), files: Type.Optional(Type.Integer({ description: "A task that changes files in its own worktree (docs/spec/60 HW7): how many it has changed, as of its latest turn" })) })),
	/** A helper's session, from when projects had a board (docs/spec/26, removed 2026-12-25). None are made now; old ones stay out of your lists. */
	helper: Type.Optional(Type.Object({ project: Type.String(), kind: literals("build", "review"), taskId: Type.String() })),
	/**
	 * A side conversation (docs/spec/24): the conversation it was started from, how (asked in words, or by hand with
	 * /side), its state (queued while 4 others of its parent run), and while it works, a line on what it's doing.
	 */
	side: Type.Optional(Type.Object({ parent: Type.Object({ id: Type.String(), title: Type.String() }), how: literals("asked", "manual", "offered", "proposed", "handoff", "coordinator"), state: literals("queued", "working", "needs_you", "done", "failed", "stopped"), line: Type.Optional(Type.String()), files: Type.Optional(Type.Integer({ description: "A coordinator's thread that isn't working: how many files differ on its branch, not merged yet (docs/spec/61 §5.9)" })), paths: Type.Optional(Type.Array(Type.String(), { description: "Those files, relative to the project, at most 100: a link to one opens this change" })), checked: Type.Optional(Type.String({ description: "The coordinator says it checked that work, and how" })), brief: Type.Optional(Type.String({ description: "A coordinator's thread still queued: what it will be asked" })), costUsd: Type.Optional(Type.Number({ description: "What it had cost when its latest turn ended: its coordinator's cost line adds its threads' (docs/spec/61 §6)" })), from: Type.Optional(Type.String({ description: "The tool call that started it (side_start, side_handoff, an offer's or a proposal's), for its line in the parent's transcript" })) })),
	/** Side conversations Piopio proposed from here (docs/spec/24 §3): each a card you may start, until it expires. */
	sideProposals: Type.Optional(Type.Array(Type.Object({ id: Type.String(), title: Type.String(), why: Type.String(), project: Type.Optional(Type.String()), expiresAt: Type.String() }))),
	/** Its pull request (docs/spec/05-build G6–G7): the conversation that created it owns it. */
	pr: Type.Optional(Type.Object({ repo: Type.String(), number: Type.Integer(), url: Type.String(), title: Type.String(), head: Type.String(), base: Type.String(), state: PrState, checks: Type.Optional(PrChecks) })),
	/** A chat continued in a project folder (18 §5): the new conversation, and in it, where it came from. */
	continuedIn: Type.Optional(Type.Object({ id: Type.String(), title: Type.String() })),
	continuedFrom: Type.Optional(Type.Object({ id: Type.String(), title: Type.String() })),
	/** Agents. Refs to a person's conversation carry `conversationId: "person:<contactId>"`. */
	agent: Type.Optional(AgentInfo),
	/** Threads and sessions: next messages the utility model suggests after the latest answer (until you write). */
	followUps: Type.Optional(Type.Array(Type.String())),
	/**
	 * Tools turned off in this conversation only (docs/design/session-panel, step 3): "connector:<id>" for a connected
	 * app, "mcp:<server>" for an MCP server. Settings decides what's on; this can only take things away.
	 */
	toolsOff: Type.Optional(Type.Array(Type.String())),
}));
export type SessionSummary = Static<typeof SessionSummary>;

export const ModelInfo = named("ModelInfo", Type.Object({
	provider: Type.String(),
	id: Type.String(),
	name: Type.String(),
	contextWindow: Type.Number(),
	maxOutputTokens: Type.Number(),
	/** USD per million tokens. */
	pricing: Type.Object({ input: Type.Number(), output: Type.Number(), cacheRead: Type.Number(), cacheWrite: Type.Number() }),
	supports: Type.Object({ vision: Type.Boolean(), reasoning: Type.Boolean() }),
	/**
	 * The thinking levels it offers, lowest first ("off", "minimal", "low", "medium", "high", "xhigh", "max"), as the
	 * composer's Thinking submenu lists them (docs/design/model-picker A2). Absent or empty: nothing to set.
	 */
	thinking: Type.Optional(Type.Array(Type.String())),
	/** The provider's display name ("OpenAI", "OpenAI API", "OpenRouter"). */
	providerName: Type.Optional(Type.String()),
	/** Who bills for it: "ChatGPT subscription", "OpenRouter credits", "OpenAI API billing" (docs/spec/10 FR2). */
	billing: Type.Optional(Type.String()),
	/** A model inside a coding agent (Claude Code), which runs the whole conversation (docs/spec/31). */
	agent: Type.Optional(Type.Boolean()),
}));
export type ModelInfo = Static<typeof ModelInfo>;

/** How a provider is connected: an API key, or signing in. */
export const AuthMethod = named("AuthMethod", literals("api_key", "oauth"));
export type AuthMethod = Static<typeof AuthMethod>;
/** The API a custom endpoint speaks. */
export const EndpointFormat = named("EndpointFormat", literals("openai", "anthropic"));
export type EndpointFormat = Static<typeof EndpointFormat>;
/**
 * One window of a coding agent's plan and how much of it is used (docs/spec/67 QP4): the 5-hour session, the week, or
 * the week for one model ("Opus").
 */
export const PlanWindow = named(
	"PlanWindow",
	Type.Object({
		/** `monthly`: a plan whose main window is a month (Codex's Free and Go: docs/spec/70 CX8). */
		kind: literals("session", "weekly", "weekly_model", "monthly"),
		/** For `weekly_model`: the model's name, as the agent gives it. */
		model: Type.Optional(Type.String()),
		/** How much is used, 0–100. */
		percent: Type.Number(),
		/** When it starts again (ISO 8601). */
		resetsAt: Type.Optional(Type.String()),
	}),
);
export type PlanWindow = Static<typeof PlanWindow>;
/** What a coding agent last said of its plan (docs/spec/67), and when. */
export const AgentPlan = named("AgentPlan", Type.Object({ windows: Type.Array(PlanWindow), checkedAt: Type.String() }));
export type AgentPlan = Static<typeof AgentPlan>;
/** A model provider and how it's connected (docs/spec/10-model-providers FR1). */
export const ProviderInfo = named("ProviderInfo", Type.Object({
	id: Type.String(),
	name: Type.String(),
	/** Ways to connect it: an API key, or signing in (OAuth); `subscription` when sign-in uses a paid plan. */
	methods: Type.Array(Type.Object({ type: AuthMethod, label: Type.String(), subscription: Type.Optional(Type.Boolean()) })),
	status: literals("not_connected", "connecting", "connected", "needs_attention"),
	connectedWith: Type.Optional(AuthMethod),
	billing: Type.Optional(Type.String()),
	/** Why it needs attention ("Sign-in expired"). */
	message: Type.Optional(Type.String()),
	/** Shown first in Settings (OpenRouter, ChatGPT, OpenAI API). */
	featured: Type.Boolean(),
	models: Type.Integer(),
	/** A custom endpoint added by address (LiteLLM, Ollama, LM Studio…). */
	endpoint: Type.Optional(
		Type.Object({
			baseUrl: Type.String(),
			local: Type.Boolean(),
			keyless: Type.Boolean(),
			format: Type.Optional(EndpointFormat),
			headers: Type.Optional(Type.Record(Type.String(), Type.String())),
			contextWindow: Type.Optional(Type.Number()),
		}),
	),
	/** Catalog (Add provider sheet): cloud API, subscription or cloud platform; "agent": a coding agent on this Mac (docs/spec/31). */
	kind: Type.Optional(literals("cloud", "subscription", "platform", "custom", "agent")),
	/** A coding agent: where it is, its version, whether it's signed in, and the commands to install it and sign in. */
	agent: Type.Optional(
		Type.Object({
			path: Type.Optional(Type.String()),
			version: Type.Optional(Type.String()),
			signedIn: Type.Boolean(),
			install: Type.String(),
			signIn: Type.String(),
			/**
			 * How much of its plan is used, as the agent itself last said (docs/spec/67): Claude Code only. Absent when it
			 * couldn't say; empty windows on an API key, which has none.
			 */
			plan: Type.Optional(AgentPlan),
		}),
	),
	/** The "Popular" card's one line. */
	popular: Type.Optional(Type.String()),
	/** Where to create a key. */
	keyPage: Type.Optional(Type.String()),
	/** Model families it serves ("claude", "gpt"…), for search. */
	families: Type.Optional(Type.Array(Type.String())),
	/** The stored key, masked ("sk-or-v1-755…a30"). */
	keyHint: Type.Optional(Type.String()),
	/** Models you hid from the picker. */
	hiddenModels: Type.Optional(Type.Integer()),
	/** A few model names, for the connect sheet's preview. */
	sampleModels: Type.Optional(Type.Array(Type.String())),
}));
export type ProviderInfo = Static<typeof ProviderInfo>;

/** A model server answering on this Mac and not added yet (Ollama, LM Studio…). */
export const LocalServerFound = named("LocalServerFound", Type.Object({ name: Type.String(), baseUrl: Type.String(), models: Type.Integer(), preset: Type.String() }));
export type LocalServerFound = Static<typeof LocalServerFound>;
/** GitHub (docs/spec/05-build G4): signed in or not, how (`gh` or a token you added), and as whom. */
export const GitHubStatus = named("GitHubStatus", Type.Object({ connected: Type.Boolean(), via: Type.Optional(literals("gh", "token")), login: Type.Optional(Type.String()), error: Type.Optional(Type.String()) }));
export type GitHubStatus = Static<typeof GitHubStatus>;
/** What onboarding looks for on this Mac (docs/spec/54 §4.1). */
export const OnboardingSource = named("OnboardingSource", literals("agents", "providers", "local", "github"));
export type OnboardingSource = Static<typeof OnboardingSource>;
/** A source that didn't answer in time, or failed. */
export const OnboardingProblem = named("OnboardingProblem", Type.Object({ source: OnboardingSource, message: Type.String() }));
export type OnboardingProblem = Static<typeof OnboardingProblem>;

/** One step of a provider sign-in (pi's AuthInteraction, docs/spec/10 §10). `prompt` waits for `providers.answer`. */
export const ProviderAuthEvent = named("ProviderAuthEvent", Type.Union([
	Type.Object({ type: Type.Literal("auth_url"), url: Type.String(), instructions: Type.Optional(Type.String()) }),
	Type.Object({ type: Type.Literal("device_code"), userCode: Type.String(), verificationUri: Type.String(), expiresInSeconds: Type.Optional(Type.Number()) }),
	Type.Object({ type: Type.Literal("progress"), message: Type.String() }),
	Type.Object({ type: Type.Literal("info"), message: Type.String(), links: Type.Optional(Type.Array(Type.Object({ url: Type.String(), label: Type.Optional(Type.String()) }))) }),
	Type.Object({
		type: Type.Literal("prompt"),
		promptId: Type.String(),
		kind: literals("text", "secret", "select", "manual_code"),
		message: Type.String(),
		placeholder: Type.Optional(Type.String()),
		options: Type.Optional(Type.Array(Type.Object({ id: Type.String(), label: Type.String(), description: Type.Optional(Type.String()) }))),
	}),
	Type.Object({ type: Type.Literal("prompt_closed"), promptId: Type.String() }),
	Type.Object({ type: Type.Literal("done") }),
	Type.Object({ type: Type.Literal("failed"), message: Type.String() }),
]));
export type ProviderAuthEvent = Static<typeof ProviderAuthEvent>;

export const ConnectorPermission = named("ConnectorPermission", literals("runs", "ask", "off"));

/** A connected app (docs/spec/12-connectors): what it is, its accounts and settings. */
export const ConnectorInfo = named("ConnectorInfo", Type.Object({
	id: Type.String(),
	name: Type.String(),
	category: Type.String(),
	description: Type.String(),
	/** An OAuth client is set up (Piopio's own, or yours). */
	ready: Type.Boolean(),
	/** You set your own OAuth client (Settings shows its fields filled). */
	ownClient: Type.Boolean(),
	needsSecret: Type.Boolean(),
	setupHelp: Type.String(),
	connecting: Type.Boolean(),
	/** Its tools are offered in chats and Build (agents always get them). */
	chats: Type.Boolean(),
	accounts: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), addedAt: Type.String(), problem: Type.Optional(Type.String()) })),
	/** What it can do, grouped as Settings shows it: each capability's tools and whether it runs, asks first or is off. */
	capabilities: Type.Array(
		Type.Object({
			id: Type.String(),
			label: Type.String(),
			tools: Type.Array(Type.String()),
			access: literals("read", "write", "send", "destructive"),
			permission: ConnectorPermission,
			/** The permissions it can take: sending and deleting can't run on their own. */
			choices: Type.Array(ConnectorPermission),
			note: Type.Optional(Type.String()),
		}),
	),
}));
export type ConnectorInfo = Static<typeof ConnectorInfo>;

/** A project's commands' network (docs/spec/39): open, filtered, or off (only this Mac). */
export const ProjectNetwork = named("ProjectNetwork", literals("open", "filtered", "off"));
export type ProjectNetwork = Static<typeof ProjectNetwork>;
/** What a conversation hears about its pull request (docs/spec/17 §5): nothing, a notification, or a follow-up it works on. */
export const PrEvents = named("PrEvents", literals("off", "tell", "act"));
export type PrEvents = Static<typeof PrEvents>;
/** Where a project shows (04-chat P1): Build, Chat, or both. */
export const ProjectLens = named("ProjectLens", literals("build", "chat"));
export type ProjectLens = Static<typeof ProjectLens>;
/**
 * A project (docs/spec/18 §3, CF4): a folder on the Mac. One the user opened (05-build BP1), or one New project made in
 * ~/Piopio with an AGENTS.md and a NOTES.md.
 */
export const ProjectInfo = named("ProjectInfo", Type.Object({
	id: Type.String(),
	path: Type.String(),
	name: Type.String(),
	addedAt: Type.String(),
	/** Current git branch; absent outside a git repo. */
	branch: Type.Optional(Type.String()),
	/** AGENTS.md or CLAUDE.md, when present. */
	contextFile: Type.Optional(Type.String()),
	/** The folder has a pi project config (`.pi/`). */
	piConfig: Type.Boolean(),
	/** Approval mode new sessions start with (default: auto_edit). */
	approvalMode: ApprovalMode,
	/** What a conversation hears about its pull request (docs/spec/17 §5): off, tell (a notification, default) or act (a follow-up it works on). */
	prEvents: Type.Optional(PrEvents),
	rules: Type.Array(ApprovalRule),
	/**
	 * pi project trust (shared with the pi CLI, ~/.pi/agent/trust.json): whether the project's own .pi
	 * extensions, MCP servers, settings, prompts and skills load. `needsTrust`: the project has such resources.
	 */
	/** The check after the agent's edits (05-build "Diagnostics"): the command, and whether you set it, it was detected, or it's off. */
	check: Type.Optional(Type.Object({ command: Type.Optional(Type.String()), source: literals("auto", "set", "off") })),
	/**
	 * The project's scripts (docs/spec/52 PJ1), one command line each: Setup runs once when a worktree is made, Archive
	 * before one is removed. Neither runs before the project is trusted; both run in its sandbox and network.
	 */
	scripts: Type.Optional(Type.Object({ setup: Type.Optional(Type.String()), archive: Type.Optional(Type.String()) })),
	/** It has scripts that don't run yet: it isn't trusted, in pi's trust store or Claude Code's (52 PJ3). */
	scriptsWaitForTrust: Type.Optional(Type.Boolean()),
	trust: literals("trusted", "untrusted", "undecided"),
	needsTrust: Type.Boolean(),
	/**
	 * Its commands' network (docs/spec/39): open, filtered (only package registries, GitHub and the sites allowed;
	 * others ask), or off (only this Mac). Projects added or cloned start filtered until they're trusted; off is set
	 * by hand and stays until it's changed.
	 */
	network: Type.Optional(ProjectNetwork),
	/** Where the project shows (04-chat P1): Build, Chat, or both. Detected when added; "Show in…" changes it. */
	lenses: Type.Array(ProjectLens),
	/** Its coordinator (docs/spec/61): the conversation that starts threads for what you ask here, and whether it asks first. */
	coordinator: Type.Optional(Type.Object({ ref: ContainerRef, askFirst: Type.Boolean() })),
	/** The folder no longer exists. */
	missing: Type.Optional(Type.Boolean()),
	/**
	 * Other folders on the Mac linked to the project (docs/spec/18 §18): every conversation here is told about them and
	 * @ finds their files. `edit`: they follow the project's permissions like its own folder; otherwise read only.
	 */
	folders: Type.Optional(Type.Array(Type.Object({ path: Type.String(), edit: Type.Boolean(), missing: Type.Optional(Type.Boolean()) }))),
}));
export type ProjectInfo = Static<typeof ProjectInfo>;

/** What you asked a coordinator for (docs/spec/61 §5.2), in your words, with the threads that work on it. */
export const CoordinatorRequest = named("CoordinatorRequest", Type.Object({
	id: Type.String(),
	words: Type.String(),
	at: Type.String(),
	state: literals("open", "done", "dropped"),
	closedAt: Type.Optional(Type.String()),
	/** Its threads' conversation ids, oldest first. */
	threads: Type.Array(Type.String()),
	decisions: Type.Array(Type.String()),
}));
export type CoordinatorRequest = Static<typeof CoordinatorRequest>;

export const ProjectsChanged = named("ProjectsChanged", Type.Object({ projects: Type.Array(ProjectInfo) }));
export type ProjectsChanged = Static<typeof ProjectsChanged>;

/** Where an MCP server is configured: your global mcp.json, or a project's. */
export const McpScope = named("McpScope", literals("global", "project"));
export type McpScope = Static<typeof McpScope>;
/** An MCP server as configured in a pi mcp.json (docs: pi-coding-agent docs/mcp.md). */
export const McpServerInfo = named("McpServerInfo", Type.Object({
	name: Type.String(),
	scope: McpScope,
	transport: literals("stdio", "http"),
	command: Type.Optional(Type.String()),
	args: Type.Optional(Type.Array(Type.String())),
	url: Type.Optional(Type.String()),
	enabled: Type.Boolean(),
	description: Type.Optional(Type.String()),
	/** A project entry that only overrides a global server's `enabled`/exposure. */
	override: Type.Optional(Type.Boolean()),
	/** Names of its environment variables (values stay in the file). */
	env: Type.Optional(Type.Array(Type.String())),
	/** Tools turned off (pi's `toolExposure`: "hidden"). */
	hiddenTools: Type.Optional(Type.Array(Type.String())),
	/** Global servers: chats use it too. */
	chat: Type.Optional(Type.Boolean()),
}));
export type McpServerInfo = Static<typeof McpServerInfo>;

/** A server started to see it works: its tools and how long it took, or what went wrong (with its stderr). */
export const McpProbe = named("McpProbe", Type.Object({
	ok: Type.Boolean(),
	ms: Type.Optional(Type.Number()),
	tools: Type.Array(Type.Object({ name: Type.String(), description: Type.Optional(Type.String()) })),
	error: Type.Optional(Type.String()),
	log: Type.Optional(Type.String()),
}));
export type McpProbe = Static<typeof McpProbe>;

// ── Git (Build, docs/spec/05-build §8 G1–G3) ──────────────────────────────

export const GitFile = named("GitFile", Type.Object({
	path: Type.String(),
	status: literals("added", "modified", "deleted", "renamed", "conflicted", "untracked"),
	staged: Type.Boolean(),
	from: Type.Optional(Type.String()),
	/** Lines added and removed against HEAD (untracked: the file's lines); absent for binary files. */
	added: Type.Optional(Type.Integer()),
	removed: Type.Optional(Type.Integer()),
}));
export type GitFile = Static<typeof GitFile>;

export const GitStatus = named("GitStatus", Type.Object({
	repo: Type.Boolean(),
	branch: Type.Optional(Type.String()),
	detached: Type.Optional(Type.Boolean()),
	upstream: Type.Optional(Type.String()),
	ahead: Type.Integer(),
	behind: Type.Integer(),
	files: Type.Array(GitFile),
}));
export type GitStatus = Static<typeof GitStatus>;

/** A pull request as Piopio sees it (docs/spec/05-build G7): state, checks and the comments on it. */
export const PrStatus = named("PrStatus", Type.Object({
	repo: Type.String(),
	number: Type.Integer(),
	url: Type.String(),
	title: Type.String(),
	state: PrState,
	draft: Type.Boolean(),
	head: Type.String(),
	base: Type.String(),
	headSha: Type.String(),
	summary: PrChecks,
	checks: Type.Array(Type.Object({ name: Type.String(), status: literals("queued", "in_progress", "completed"), conclusion: Type.Optional(Type.String()), url: Type.Optional(Type.String()), jobId: Type.Optional(Type.Number()) })),
	comments: Type.Array(Type.Object({ id: Type.String(), author: Type.String(), bot: Type.Boolean(), trusted: Type.Optional(Type.Boolean({ description: "Written by the repository's owner, a member or a collaborator: someone Piopio may act for" })), body: Type.String(), at: Type.String(), url: Type.Optional(Type.String()), path: Type.Optional(Type.String()), line: Type.Optional(Type.Integer()), kind: literals("review", "comment", "verdict") })),
}));
export type PrStatus = Static<typeof PrStatus>;
/** What starts an automation (docs/spec/27). */
export const AutomationTrigger = named("AutomationTrigger", literals("time", "folder", "email", "webhook"));
export type AutomationTrigger = Static<typeof AutomationTrigger>;
/** Where an automation's result goes (docs/spec/27). */
export const AutomationDelivery = named("AutomationDelivery", literals("chat", "telegram", "slack", "conversation", "quiet"));
export type AutomationDelivery = Static<typeof AutomationDelivery>;
/** What an automation's run does with a tool call that needs you while you're away: wait for you, or skip it. */
export const AutomationApproval = named("AutomationApproval", literals("wait", "skip"));
export type AutomationApproval = Static<typeof AutomationApproval>;
/** How an automation's run went. */
/** `interrupted`: a stop cut the run's conversation (docs/spec/58 PU8); it goes on by itself, or waits for Continue. */
export const AutomationRunStatus = named("AutomationRunStatus", literals("running", "done", "quiet", "waiting", "skipped", "failed", "interrupted"));
export type AutomationRunStatus = Static<typeof AutomationRunStatus>;
/**
 * An automation (docs/spec/27): work that starts when nobody started it. A trigger (a time, an email, a file in a
 * folder, a URL), who runs it (Piopio or an agent), the prompt, a project (Piopio only), where the result goes, and
 * what it may do while you're away.
 */
export const Automation = named("Automation", Type.Object({
	id: Type.String(),
	name: Type.String(),
	on: AutomationTrigger,
	cron: Type.Optional(Type.String()),
	at: Type.Optional(Type.Number({ description: "time, once: epoch ms" })),
	tz: Type.Optional(Type.String()),
	folder: Type.Optional(Type.String()),
	from: Type.Optional(Type.String()),
	subject: Type.Optional(Type.String()),
	runsAs: Type.String({ description: "“piopio”, or an agent's id" }),
	project: Type.Optional(Type.String({ description: "A project's id; only when Piopio runs it" })),
	prompt: Type.String(),
	result: AutomationDelivery,
	deliverTo: Type.Optional(Type.String({ description: "An agent's contact the result is for (default its owner)" })),
	approval: AutomationApproval,
	budgetPerRunUsd: Type.Optional(Type.Number()),
	enabled: Type.Boolean(),
	by: Type.String({ description: "“you”, “piopio”, or the agent that made it" }),
	createdAt: Type.String(),
	next: Type.Optional(Type.Number({ description: "time: the next run, epoch ms" })),
	lastRun: Type.Optional(Type.String()),
	/** When the last run was due, if it ran more than 5 minutes late (the Mac asleep, Piopio closed). */
	lastDue: Type.Optional(Type.String()),
	runCount: Type.Integer(),
	fresh: Type.Optional(Type.Boolean({ description: "Not opened since it was made (the list's “New” badge)" })),
	aliases: Type.Optional(Type.Array(Type.String())),
	/** Words for the app. */
	label: Type.String({ description: "“Every Monday at 09:00”, “When a file appears in ~/Inbox”" }),
	runnerName: Type.String({ description: "“Piopio”, “Piopio in shop”, “Rita”" }),
	resultLabel: Type.String({ description: "“Rita’s chat”, “Telegram”, “A conversation in shop”, “Only if it needs you”" }),
	url: Type.Optional(Type.String({ description: "webhook: where to POST" })),
	lastStatus: Type.Optional(AutomationRunStatus),
	lastSummary: Type.Optional(Type.String()),
}));
export type Automation = Static<typeof Automation>;
export const AutomationRun = named("AutomationRun", Type.Object({
	id: Type.String(),
	automation: Type.String(),
	firedAt: Type.String(),
	cause: literals("time", "event", "now"),
	status: AutomationRunStatus,
	summary: Type.Optional(Type.String()),
	costUsd: Type.Optional(Type.Number()),
	/** A Piopio run's conversation (a session id), or an agent's run (`run:<id>`, opened in that agent). */
	conversation: Type.Optional(Type.String()),
	agent: Type.Optional(Type.String()),
	agentRun: Type.Optional(Type.String()),
}));
export type AutomationRun = Static<typeof AutomationRun>;
/** What a Library item is (docs/spec/35 §4.2): by its file's extension, or a visual in a conversation. */
export const LibraryKind = named("LibraryKind", literals("app", "document", "page", "visual", "image", "data", "slides", "file"));
export type LibraryKind = Static<typeof LibraryKind>;
/**
 * One thing Piopio or an agent made (docs/spec/35 §4): a file where it lives, or a visual still in its conversation.
 * The Library lists them; it never moves or copies a file.
 */
export const LibraryItem = named("LibraryItem", Type.Object({
	id: Type.String(),
	kind: LibraryKind,
	name: Type.String(),
	/** An app's own name, from its page's manifest: shown before the file's name. */
	title: Type.Optional(Type.String()),
	/** The file; absent for a visual that was never saved. */
	path: Type.Optional(Type.String()),
	/** What it is, in a line: the note it was handed over with. */
	note: Type.Optional(Type.String()),
	/** When it was made (handed over, written, shown or added). */
	at: Type.String(),
	/** "Piopio", an agent's name, or "You" for a file added by hand. */
	by: Type.String(),
	how: literals("presented", "written", "visual", "added"),
	/** The conversation that made it: open it from the Library. `project` is the project's folder. */
	origin: Type.Optional(Type.Object({ ref: ContainerRef, title: Type.String(), project: Type.Optional(Type.String()) })),
	/** A visual: its tool call in that conversation, and a hash of its HTML (a new one means a new picture). */
	visual: Type.Optional(Type.Object({ callId: Type.String(), version: Type.Optional(Type.String()) })),
	/** The file isn't where it was: Locate… or Remove. */
	missing: Type.Optional(Type.Boolean()),
	size: Type.Optional(Type.Integer()),
	changedAt: Type.Optional(Type.String()),
	pinned: Type.Optional(Type.Boolean()),
}));
export type LibraryItem = Static<typeof LibraryItem>;

// ── Comments on what you see (docs/spec/71) ─────────────────────────────────

/**
 * What a comment is on: a visual of the conversation (by its title, as 25 §3.4 replaces them), an HTML file, or a page
 * of your app in the Browser's project preview (71 DS4).
 */
export const CommentSurface = named("CommentSurface", Type.Object({
	/** `screen`: a simulator's screen in the Simulator panel (71 C5), the app as it shows there. */
	kind: literals("visual", "file", "page", "screen"),
	/**
	 * A visual's title, trimmed and lowercased; a file's absolute path; a page's local address and path, without the
	 * query ("localhost:5173/invoices"). Comments on the same key are one surface.
	 */
	key: Type.String(),
	/** What the message and the View tab call it: the visual's title or the file's name. */
	title: Type.String(),
	path: Type.Optional(Type.String()),
}));
export type CommentSurface = Static<typeof CommentSurface>;

/**
 * Where a comment is (71 CV2, CV3): the element under it, as the page's isolated script read it, and the point within
 * it. Piopio finds the element again by `selector`, then by `role`, `name` and `text`; `x` and `y` are where in it, from
 * 0 to 1. An area is `width` × `height` page pixels from that point.
 */
export const CommentAnchor = named("CommentAnchor", Type.Object({
	selector: Type.Optional(Type.String()),
	tag: Type.Optional(Type.String()),
	role: Type.Optional(Type.String()),
	name: Type.Optional(Type.String()),
	text: Type.Optional(Type.String()),
	x: Type.Number(),
	y: Type.Number(),
	width: Type.Optional(Type.Number()),
	height: Type.Optional(Type.Number()),
	/** The element's outer HTML, at most 2 KB, for the model. */
	html: Type.Optional(Type.String()),
	/** The computed styles that decide how it looks ("font: 600 22px; margin: 0 0 16px"), for the model. */
	styles: Type.Optional(Type.String()),
	/**
	 * On a simulator's screen (71 C5): the box of the words under the pin (`name`), as fractions of the screen, read from
	 * the screen with text recognition. There `x` and `y` are fractions of the screen too, and an area's `width` and
	 * `height`.
	 */
	frame: Type.Optional(Type.Object({ x: Type.Number(), y: Type.Number(), width: Type.Number(), height: Type.Number() })),
}));
export type CommentAnchor = Static<typeof CommentAnchor>;

export const CommentStatus = named("CommentStatus", literals("sent", "done", "question", "not_done"));
export type CommentStatus = Static<typeof CommentStatus>;

/** One line of a comment's thread: yours, or Piopio's answer with the status it gave. */
export const CommentNote = named("CommentNote", Type.Object({
	by: literals("you", "piopio"),
	text: Type.String(),
	at: Type.String(),
	status: Type.Optional(CommentStatus),
}));
export type CommentNote = Static<typeof CommentNote>;

/** A comment that was sent (drafts stay in the app). `id` is what the model answers to: "c3", numbered per conversation. */
export const CommentInfo = named("CommentInfo", Type.Object({
	id: Type.String(),
	n: Type.Integer(),
	surface: CommentSurface,
	anchor: CommentAnchor,
	thread: Type.Array(CommentNote),
	/** sent until Piopio answers; then the status of its last answer (71 RS1). */
	status: CommentStatus,
	/** Only you resolve (71 RS3). */
	resolved: Type.Boolean(),
	at: Type.String(),
	/** The crop sent with it, kept on this Mac: how its spot looked (71 RS5). */
	before: Type.Optional(Type.String()),
	/** How its spot looked after Piopio's done answer at `answer` (that note's `at`), taken by the app (71 RS5). */
	after: Type.Optional(Type.Object({ path: Type.String(), answer: Type.String() })),
}));
export type CommentInfo = Static<typeof CommentInfo>;

/** One send: the message it became, word for word, so the transcript can draw the user message that starts with it as comments (71 §3, step 5). */
export const CommentBatch = named("CommentBatch", Type.Object({
	text: Type.String(),
	surface: CommentSurface,
	ids: Type.Array(Type.String()),
	at: Type.String(),
	/** The whole view as it was sent, kept on this Mac: Before shows it (71 DS3). */
	picture: Type.Optional(Type.String()),
}));
export type CommentBatch = Static<typeof CommentBatch>;

/** A comment to send: new (with `anchor`), or your reply in the thread of `id`. `crop` is a JPEG of its spot, base64. */
export const CommentDraft = named("CommentDraft", Type.Object({
	id: Type.Optional(Type.String()),
	text: Type.String({ minLength: 1 }),
	anchor: Type.Optional(CommentAnchor),
	crop: Type.Optional(Type.String()),
}));
export type CommentDraft = Static<typeof CommentDraft>;

/** One source of an app (docs/spec/35 §14): a file, its last read, and why it failed. */
export const AppSourceStatus = named("AppSourceStatus", Type.Object({
	name: Type.String(),
	/**
	 * piopio: Piopio's own numbers (34's `stats.*`, automation runs, agents), read with no model. tool: a connected app's
	 * read tool with fixed arguments; script: a script beside the app that calls read tools (docs/spec/35 L4).
	 */
	kind: literals("file", "calendar", "piopio", "tool", "script"),
	/** As the manifest says it: relative to the app's file, or absolute; a calendar or piopio source in words. */
	file: Type.String(),
	/** A file source's path, or a script source's script ("" for a calendar, piopio or tool source). */
	path: Type.String(),
	columns: Type.Optional(Type.Array(Type.String())),
	/** A calendar source (docs/spec/35 §16): each account and how its last read went; "gone" when it's disconnected. */
	accounts: Type.Optional(
		Type.Array(
			Type.Object({
				id: Type.String(),
				label: Type.String(),
				state: literals("ok", "failed", "gone"),
				error: Type.Optional(Type.String()),
				readAt: Type.Optional(Type.String()),
				failedAt: Type.Optional(Type.String()),
			}),
		),
	),
	/** ok: read now; failed: the latest read failed (the page has the last good data); waiting: not allowed yet. */
	state: literals("ok", "failed", "waiting"),
	error: Type.Optional(Type.String()),
	readAt: Type.Optional(Type.String()),
	failedAt: Type.Optional(Type.String()),
}));
export type AppSourceStatus = Static<typeof AppSourceStatus>;
/** How often an app reads its sources on its own (docs/spec/35 §3.3): at least every 15 minutes; once a day is at 08:00. */
export const AppEvery = named("AppEvery", literals("15m", "30m", "1h", "3h", "6h", "1d"));
export type AppEvery = Static<typeof AppEvery>;
/** An app as it is now: its page, each source's state, and the data `piopio.onData` gets. */
export const AppView = named("AppView", Type.Object({
	path: Type.String(),
	title: Type.String(),
	html: Type.String(),
	sources: Type.Array(AppSourceStatus),
	data: Type.Record(Type.String(), Type.Unknown()),
	stale: Type.Array(Type.String()),
	/** False when the manifest lists sources not allowed yet: the page draws what was read before. */
	allowed: Type.Boolean(),
	updatedAt: Type.Optional(Type.String()),
	/** The latest change the app's conversation made that Undo would take back. */
	undo: Type.Optional(Type.Object({ label: Type.String(), at: Type.String() })),
	/** The conversation about it (a chat's id), once there is one. */
	conversation: Type.Optional(Type.String()),
	/** Read on a timer too (docs/spec/35 §3.3): an automation with no model, "Refresh <title>". Absent: when you open it. */
	every: Type.Optional(AppEvery),
}));
export type AppView = Static<typeof AppView>;
/** What `automations.add` and `automations.update` take: the trigger in words (`when`), the rest as the record. */
export const AutomationChange = named("AutomationChange", Type.Object({
	name: Type.Optional(Type.String()),
	on: Type.Optional(AutomationTrigger),
	when: Type.Optional(Type.String({ description: "time: a 5-field cron, or a local date-time once" })),
	folder: Type.Optional(Type.String()),
	from: Type.Optional(Type.String()),
	subject: Type.Optional(Type.String()),
	runsAs: Type.Optional(Type.String()),
	project: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	prompt: Type.Optional(Type.String()),
	result: Type.Optional(AutomationDelivery),
	approval: Type.Optional(AutomationApproval),
	budgetPerRunUsd: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
	enabled: Type.Optional(Type.Boolean()),
}));
export type AutomationChange = Static<typeof AutomationChange>;
export const GitBranch = named("GitBranch", Type.Object({ name: Type.String(), upstream: Type.Optional(Type.String()), lastCommitAt: Type.Optional(Type.String()), current: Type.Boolean() }));
export type GitBranch = Static<typeof GitBranch>;
export const GitCommitFile = named("GitCommitFile", Type.Object({ path: Type.String(), added: Type.Integer(), removed: Type.Integer() }));
export type GitCommitFile = Static<typeof GitCommitFile>;
/** A commit on the current branch (a session's results: what was committed since it started), with the files it touched. */
export const GitCommit = named("GitCommit", Type.Object({ hash: Type.String(), subject: Type.String(), at: Type.String(), files: Type.Optional(Type.Array(GitCommitFile)) }));
export type GitCommit = Static<typeof GitCommit>;

/** Where a new Build session works: the project as it is, a new branch in it, or a new worktree. */
export const WorkOn = named("WorkOn", Type.Union([
	Type.Object({ kind: Type.Literal("current") }),
	Type.Object({ kind: Type.Literal("branch"), branch: Type.String(), base: Type.Optional(Type.String()) }),
	Type.Object({ kind: Type.Literal("worktree"), branch: Type.String(), base: Type.Optional(Type.String()) }),
]));
export type WorkOn = Static<typeof WorkOn>;

export const CatalogChanged = named("CatalogChanged", Type.Object({ upserted: Type.Array(SessionSummary), removed: Type.Array(ContainerRef) }));
export type CatalogChanged = Static<typeof CatalogChanged>;

// ── Methods (client → engine) ───────────────────────────────────────────────

/**
 * What a host serves (docs/spec/30 §8, K4: tools say where they run): its runtimes and models, and `tools`, the groups
 * of tools its conversations get there: `web`, `apps` (connected apps), `browser`, `files`, `mac-apps` (Calendar,
 * Notes… on the Mac), `computer`. Absent `tools`: an engine from before K4.
 */
export const EngineCapabilities = named("EngineCapabilities", Type.Object({ runtimes: Type.Array(ContainerKind), models: Type.Array(Type.String()), tools: Type.Optional(Type.Array(literals("web", "apps", "browser", "files", "mac-apps", "computer", "slack"))), factories: Type.Optional(Type.Object({ ready: Type.Boolean(), why: Type.Optional(Type.String()) }, { description: "A server: whether factories can run there (docs/spec/56 SF41). Absent from one that needs an update for them." })) }));

// ── Overview (docs/spec/34) ─────────────────────────────────────────────────

/** Days are local to the engine's Mac. "month" is this calendar month, "12m" the last twelve, by month. */
export const SpendRange = named("SpendRange", literals("today", "7d", "month", "last_month", "12m"));
export type SpendRange = Static<typeof SpendRange>;
/** kind: what the money went on: conversations' model turns, images, web search, memory search, background work (docs/spec/44 IG9). */
export const SpendGroupBy = named("SpendGroupBy", literals("what", "model", "provider", "project", "where", "kind"));
export type SpendGroupBy = Static<typeof SpendGroupBy>;
export const SpendGroup = named("SpendGroup", Type.Object({
	/** Stable within a grouping: "conversations", "build", "piopio", "agent:<id>", "automation:<id>", a model, a provider, a project path, a place. */
	id: Type.String(),
	label: Type.String(),
	/** Known USD (unknown prices excluded and counted in `unknownCalls`). */
	usd: Type.Number(),
	calls: Type.Integer(),
	unknownCalls: Type.Integer(),
	/** Billed to a subscription plan: shown as tokens, never as dollars (OV4). */
	plan: Type.Boolean(),
	tokens: Type.Number(),
	/** Of the range's known USD, 0…1. */
	share: Type.Number(),
	/** What it opens: an agent, a conversation. */
	ref: Type.Optional(ContainerRef),
}));
export type SpendGroup = Static<typeof SpendGroup>;
export const SpendDay = named("SpendDay", Type.Object({
	/** "2026-11-23", or "2026-11" on 12 months. */
	day: Type.String(),
	macUsd: Type.Number(),
	cloudUsd: Type.Number(),
	calls: Type.Integer(),
	/** Requests that day with no price. */
	unknownCalls: Type.Integer(),
	/** That day's top three spenders (the What grouping). */
	top: Type.Array(Type.Object({ label: Type.String(), usd: Type.Number() })),
}));
/** Cheaper next time (34 §5.5, OV7): a saving with the number it's based on, and one thing to do about it. */
export const SpendSuggestion = named("SpendSuggestion", Type.Object({
	id: Type.String(),
	/** "Morning briefing spent $4.10 on Opus 5.5; Haiku 5.5 would have been about $0.80". */
	text: Type.String(),
	/** The saving it's based on (USD this range); informational ones too. */
	savingUsd: Type.Number(),
	action: Type.Optional(Type.Object({
		kind: literals("automation", "agent", "on_device"),
		/** The automation's or agent's id. */
		id: Type.Optional(Type.String()),
		label: Type.String(),
	})),
}));
export type SpendSuggestion = Static<typeof SpendSuggestion>;
export const SpendResult = named("SpendResult", Type.Object({
	range: SpendRange,
	/** The range's start and end (end is exclusive; for an open range, its natural end). */
	from: Type.String(),
	to: Type.String(),
	knownUsd: Type.Number(),
	calls: Type.Integer(),
	/** Requests with no price: counted, never shown as $0. */
	unknownCalls: Type.Integer(),
	/** Requests billed to a subscription plan, and their tokens (shown instead of dollars). */
	planCalls: Type.Integer(),
	planTokens: Type.Number(),
	tokens: Type.Object({ input: Type.Number(), output: Type.Number(), cacheRead: Type.Number(), cacheWrite: Type.Number() }),
	/** "About" this much by the month's end, straight-line from the days so far; only for "month" from day 5. */
	forecastUsd: Type.Optional(Type.Number()),
	days: Type.Array(SpendDay),
	groupBy: SpendGroupBy,
	groups: Type.Array(SpendGroup),
	/** The oldest request in the ledger (what the numbers can't see before). */
	since: Type.Optional(Type.String()),
	/** Past conversations are still being read into the ledger. */
	backfilling: Type.Optional(Type.Boolean()),
	/** At most three (OV7), only when the numbers support them. */
	suggestions: Type.Array(SpendSuggestion),
	/** Your cloud's usage is counted up to this time (it was unreachable since). Absent when current or no cloud. */
	cloudAsOf: Type.Optional(Type.String()),
}));
export type SpendResult = Static<typeof SpendResult>;
export const SpendItem = named("SpendItem", Type.Object({ ref: ContainerRef, title: Type.String(), usd: Type.Number(), calls: Type.Integer(), unknownCalls: Type.Integer(), plan: Type.Boolean(), tokens: Type.Number(), lastAt: Type.String() }));
export type SpendItem = Static<typeof SpendItem>;
export const Budget = named("Budget", Type.Object({
	/** "agent:<id>", "automation:<id>". */
	id: Type.String(),
	kind: literals("agent", "automation"),
	name: Type.String(),
	spentUsd: Type.Number(),
	limitUsd: Type.Number(),
	/** An agent's budget is per month; an automation's per run (its latest run's spend). */
	period: literals("month", "run"),
	/** When a monthly budget starts again (the 1st, local). */
	resets: Type.Optional(Type.String()),
	ref: Type.Optional(ContainerRef),
	/** An automation's id, to open its page. */
	automation: Type.Optional(Type.String()),
}));
export type Budget = Static<typeof Budget>;
/** Overview › Activity (34 §7): one number, the same for the range before, and what it counts. */
export const ActivityRow = named("ActivityRow", Type.Object({
	id: Type.String(),
	label: Type.String(),
	value: Type.Number(),
	/** The range before, of the same length (absent when Piopio didn't exist yet). */
	previous: Type.Optional(Type.Number()),
	/** count (default) · ms: a duration · files. */
	unit: Type.Optional(literals("count", "ms", "files")),
	/** A word on what it is ("Morning briefing failed most", "read_file, bash, edit"). */
	detail: Type.Optional(Type.String()),
}));
export const ActivityGroup = named("ActivityGroup", Type.Object({ id: Type.String(), title: Type.String(), rows: Type.Array(ActivityRow) }));
export const ActivityResult = named("ActivityResult", Type.Object({
	range: SpendRange,
	from: Type.String(),
	to: Type.String(),
	groups: Type.Array(ActivityGroup),
	/** A year of days (34 §7, OV5): from the day Piopio started or a year ago, how much happened each local day. */
	year: Type.Array(Type.Object({ day: Type.String(), count: Type.Number() })),
	backfilling: Type.Optional(Type.Boolean()),
}));
export type ActivityResult = Static<typeof ActivityResult>;
/** Overview › Activity › Disk (34 §7.1): sizes inside the data folder, and what can be cleaned. */
export const StorageResult = named("StorageResult", Type.Object({
	totalBytes: Type.Number(),
	items: Type.Array(Type.Object({
		id: Type.String(),
		label: Type.String(),
		bytes: Type.Number(),
		detail: Type.Optional(Type.String()),
		/** A cleanup, with what it would free. */
		action: Type.Optional(Type.Object({ id: literals("worktrees"), label: Type.String(), freesBytes: Type.Number(), count: Type.Integer() })),
	})),
	/** The data folder (shown, not opened). */
	path: Type.String(),
}));
export type StorageResult = Static<typeof StorageResult>;
/** Overview › Setup (34 §6): a node of the map. */
export const SetupNode = named("SetupNode", Type.Object({
	id: Type.String(),
	column: literals("you", "piopio", "uses"),
	kind: literals("device", "channel", "place", "provider", "coding_agent", "connector", "mcp", "memory"),
	name: Type.String(),
	/** One line of what matters: "3 agents · 4 automations", "first · Sonnet 5.5". */
	line: Type.String(),
	/** needs_you: the blue dot, and `reason` says why · unused: dashed (a cleanup candidate) · off. */
	state: literals("ok", "needs_you", "unused", "off"),
	reason: Type.Optional(Type.String()),
	/** What a click opens. */
	open: Type.Optional(Type.Object({ kind: literals("agent", "settings", "automation", "project", "overview"), id: Type.Optional(Type.String()), pane: Type.Optional(Type.String()) })),
	/** Agents that live on this place (a place's own list, drawn inside it). */
	agents: Type.Optional(Type.Array(Type.Object({ id: Type.String(), name: Type.String(), avatar: Type.Optional(Type.String()), state: literals("ok", "needs_you", "unused", "off"), reason: Type.Optional(Type.String()) }))),
}));
export type SetupNode = Static<typeof SetupNode>;
export const SetupResult = named("SetupResult", Type.Object({
	nodes: Type.Array(SetupNode),
	/** From → to by node id, or "agent:<id>" for an agent inside a place. */
	edges: Type.Array(Type.Object({ from: Type.String(), to: Type.String() })),
	/** What runs where (34 §6.2). */
	rows: Type.Array(Type.Object({
		kind: literals("agent", "automation"),
		id: Type.String(),
		name: Type.String(),
		runsOn: literals("mac", "cloud"),
		model: Type.Optional(Type.String()),
		/** "Telegram", "its chat", "a conversation", "quietly". */
		reachesYouIn: Type.String(),
		nextRun: Type.Optional(Type.String()),
		monthUsd: Type.Number(),
		paused: Type.Optional(Type.Boolean()),
	})),
}));
export type SetupResult = Static<typeof SetupResult>;
/**
 * Piopio this month (docs/spec/34 §5.4, OV3): one budget over everything the ledger counts on this Mac, off until set.
 * At 80% it notifies once; at 100% background work (automations) waits for your yes; your conversations keep going.
 */
export const PiopioBudget = named("PiopioBudget", Type.Object({
	/** "2026-11": the month it's measured in (local). */
	month: Type.String(),
	limitUsd: Type.Optional(Type.Number()),
	spentUsd: Type.Number(),
	resets: Type.String(),
	/** off: no budget · ok · near: past 80% · over: at 100%, background work waits · allowed: over, and you said go on this month. */
	state: literals("off", "ok", "near", "over", "allowed"),
	/** Automation runs waiting because of it, oldest first. */
	held: Type.Array(Type.Object({ run: Type.String(), automation: Type.String(), name: Type.String(), at: Type.String() })),
}));
export type PiopioBudget = Static<typeof PiopioBudget>;

/** A path that's a file or a folder. */
export const PathKind = named("PathKind", literals("file", "folder"));
export type PathKind = Static<typeof PathKind>;
// ── Outside agents (docs/spec/41): other agents use Piopio through MCP ───────

/** What a grant allows besides its level: projects (all, or these ids), loose chats, and the memory it may read. */
export const OutsideScope = named("OutsideScope", Type.Object({
	access: OutsideAccess,
	/** Every project, now and later; otherwise those in `projects` (ids). */
	allProjects: Type.Boolean(),
	projects: Type.Array(Type.String()),
	/** Chats without a project (off by default). */
	loose: Type.Boolean(),
	memory: Type.Object({ aboutMe: Type.Boolean(), notes: Type.Boolean() }),
	/** What conversations it starts may spend in a month (34), in USD; none: no limit of its own. */
	budgetUsd: Type.Optional(Type.Number()),
	/** Your agents it may ask (ids); none by default. Their memory isn't readable from outside. */
	agents: Type.Optional(Type.Array(Type.String())),
}));
export type OutsideScope = Static<typeof OutsideScope>;

/** One client's access (41 §5): it stops working 30 days after it was last used, and stays listed until removed. */
export const OutsideGrant = named("OutsideGrant", Type.Object({
	id: Type.String(),
	/** The client's own name ("Claude Code"), as it registered. */
	client: Type.String(),
	scope: OutsideScope,
	createdAt: Type.String(),
	lastUsedAt: Type.Optional(Type.String()),
	expiresAt: Type.String(),
	expired: Type.Boolean(),
}));
export type OutsideGrant = Static<typeof OutsideGrant>;

/** Settings › Outside agents: off by default; the address while it's on; who has access. */
export const OutsideStatus = named("OutsideStatus", Type.Object({
	enabled: Type.Boolean(),
	/** `http://127.0.0.1:47321/mcp`, while it listens. */
	url: Type.Optional(Type.String()),
	/** Why it isn't listening although it's on. */
	problem: Type.Optional(Type.String()),
	grants: Type.Array(OutsideGrant),
	/**
	 * Your cloud's (41 MS3): "pinned" when your server's certificate is its own, trusted only by Piopio, so hosted clients
	 * (ChatGPT, Claude.ai) can't connect until it has one they trust; "trusted" when a public authority signed it.
	 */
	certificate: Type.Optional(literals("trusted", "pinned")),
}));
export type OutsideStatus = Static<typeof OutsideStatus>;

/** Whose MCP server a call is about (41 MS3): this Mac's (the default) or your connected cloud's. */
export const OutsidePlace = named("OutsidePlace", literals("mac", "cloud"));
export type OutsidePlace = Static<typeof OutsidePlace>;

/** One call a client made (41 §7, Activity): kept 30 days, the last 50 shown. */
export const OutsideCall = named("OutsideCall", Type.Object({ at: Type.String(), tool: Type.String(), conversation: Type.Optional(Type.String()), error: Type.Optional(Type.Boolean()) }));
export type OutsideCall = Static<typeof OutsideCall>;

/** What you do in a Live View (`browser.liveInput`): positions are fractions of the frame (0–1); `key` as browser_key takes it. */
export const LiveInput = named(
	"LiveInput",
	Type.Union([
		Type.Object({ kind: Type.Literal("mouse"), type: literals("down", "up", "move"), x: Type.Number(), y: Type.Number(), button: Type.Optional(literals("left", "right")), clickCount: Type.Optional(Type.Integer()) }),
		Type.Object({ kind: Type.Literal("wheel"), x: Type.Number(), y: Type.Number(), dx: Type.Number(), dy: Type.Number() }),
		Type.Object({ kind: Type.Literal("key"), key: Type.String() }),
		Type.Object({ kind: Type.Literal("text"), text: Type.String() }),
		Type.Object({ kind: Type.Literal("open"), url: Type.String() }),
		Type.Object({ kind: Type.Literal("back") }),
		Type.Object({ kind: Type.Literal("reload") }),
	]),
);

export const methods = {
	...factoryMethods,
	...decisionMethods,
	...phoneMethods,
	...channelMethods,
	"engine.hello": {
		params: Type.Object({
			token: Type.String(),
			client: Type.String(),
			protocolVersion: Type.String(),
			/** Reverse requests this client answers besides `secrets.get` (§3.12): `app.tool`, `secrets.set` (also `secrets.delete`); `browser` when its `app.tool` runs the browser tools (22-browser); `computer` when it runs computer use's (23). */
			services: Type.Optional(Type.Array(Type.String())),
		}),
		result: Type.Object({ engineId: Type.String(), kind: Type.Union([Type.Literal("local"), Type.Literal("cloud")]), version: Type.String(), protocolVersion: Type.String(), capabilities: EngineCapabilities }),
	},
	"engine.status": {
		params: Type.Object({}),
		result: Type.Object({ uptimeMs: Type.Number(), openSessions: Type.Integer(), subscriptions: Type.Integer(), runtime: Type.String(), memoryMB: Type.Number(), dataPath: Type.String(), piVersion: Type.Optional(Type.String({ description: "The pi the engine runs (pi-coding-agent's version); absent from engines that don't say." })) }),
	},
	/** What each conversation is doing now, for a list that shows it without opening them; the idle ones aren't here. */
	"sessions.live": {
		params: Type.Object({}),
		result: Type.Object({ live: Type.Array(Type.Object({ ref: ContainerRef, status: SessionStatus })) }),
	},
	"sessions.list": {
		params: Type.Object({ kind: Type.Optional(ContainerKind) }),
		result: Type.Object({ sessions: Type.Array(SessionSummary) }),
	},
	/**
	 * Continue a chat in a project folder (18 §5): a new conversation there that starts with the chat's active branch
	 * (text, one line per tool call, images). The chat stays, linked to it. Nothing is sent to the model yet.
	 */
	"sessions.continueIn": {
		params: Type.Object({ ref: ContainerRef, cwd: Type.String(), approvalMode: Type.Optional(ApprovalMode) }),
		result: Type.Object({ ref: ContainerRef }),
	},
	"sessions.create": {
		params: Type.Object({
			kind: Type.Union([Type.Literal("thread"), Type.Literal("build")]),
			cwd: Type.Optional(Type.String()),
			/** Build: branch or worktree to work on (default: the project as it is). */
			workOn: Type.Optional(WorkOn),
			/** Project sessions: "build" (coding tools) or "chat" (knowledge assistant: no bash, web tools). */
			profile: Type.Optional(SessionProfile),
			approvalMode: Type.Optional(ApprovalMode),
			planMode: Type.Optional(Type.Boolean()),
			model: Type.Optional(ModelRef),
			thinking: Type.Optional(Type.String()),
			title: Type.Optional(Type.String()),
			/**
			 * A temporary chat (docs/spec/14 M4): a thread with no project, never searched or added to the Library, with
			 * no About me and no earlier conversations, deleted 24 hours after its last message unless kept.
			 */
			temporary: Type.Optional(Type.Boolean()),
		}),
		result: Type.Object({ ref: ContainerRef }),
	},
	/** Saves a /learn card (docs/spec/14 M5): its items, or the ones you edited; writes the instructions file and About me. */
	"learn.save": {
		params: Type.Object({ ref: ContainerRef, callId: Type.String(), items: Type.Optional(Type.Array(LearnItem)) }),
		result: Type.Object({ file: Type.Optional(Type.String()), project: Type.Integer(), aboutMe: Type.Integer(), skills: Type.Array(Type.String()) }),
	},
	/** Skills (backlog D9, PAR12): yours (every project), a project's, and packages' (read-only). */
	"skills.list": {
		params: Type.Object({ project: Type.Optional(Type.String()) }),
		result: Type.Object({ skills: Type.Array(SkillInfo) }),
	},
	"skills.get": {
		params: Type.Object({ path: Type.String() }),
		result: Type.Object({ info: SkillInfo, body: Type.String() }),
	},
	/** A new skill (no `path`) or a change to one of yours (`path`: its SKILL.md; a new name renames its folder). */
	"skills.save": {
		params: Type.Object({ path: Type.Optional(Type.String()), project: Type.Optional(Type.String()), name: Type.String(), description: Type.String(), body: Type.String(), manual: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ path: Type.String() }),
	},
	/** Custom subagents (roadmap PAR12): yours, and a project's with `project` (only while it's trusted). */
	"subagents.list": {
		params: Type.Object({ project: Type.Optional(Type.String()) }),
		result: Type.Object({ subagents: Type.Array(SubagentInfo) }),
	},
	"subagents.get": {
		params: Type.Object({ path: Type.String() }),
		result: Type.Object({ info: SubagentInfo, instructions: Type.String() }),
	},
	/** A new subagent (no `path`) or a change to one (`path`: its file; a new name renames it). `project`: in its .pi/agents. */
	"subagents.save": {
		params: Type.Object({ path: Type.Optional(Type.String()), project: Type.Optional(Type.String()), name: Type.String(), description: Type.String(), tools: Type.Optional(Type.Array(Type.String())), model: Type.Optional(Type.String()), instructions: Type.String() }),
		result: Type.Object({ path: Type.String() }),
	},
	/** Moves a subagent's file to the Trash; `undo` brings it back (`trash.restore`). */
	"subagents.delete": {
		params: Type.Object({ path: Type.String() }),
		result: Trashed,
	},
	/** Your hooks (PAR6), and a project's with `project`; `claude`: that project's Claude Code hooks, to import. */
	"hooks.list": {
		params: Type.Object({ project: Type.Optional(Type.String()) }),
		result: Type.Object({ hooks: Type.Array(HookInfo), claude: Type.Array(Type.Object({ spec: HookSpec, sentence: Type.String() })) }),
	},
	/** A new hook (no `path`) or a change to one Piopio wrote; `project`: in that project's .pi/extensions. */
	"hooks.save": {
		params: Type.Object({ path: Type.Optional(Type.String()), project: Type.Optional(Type.String()), spec: HookSpec }),
		result: Type.Object({ path: Type.String() }),
	},
	"hooks.toggle": {
		params: Type.Object({ path: Type.String(), on: Type.Boolean() }),
		result: Type.Object({ path: Type.String() }),
	},
	/** Moves a hook's file to the Trash; `undo` brings it back (`trash.restore`). */
	"hooks.delete": {
		params: Type.Object({ path: Type.String() }),
		result: Trashed,
	},
	/** Runs a hook's command once, on a file it would match when there is one. */
	"hooks.try": {
		params: Type.Object({ spec: HookSpec, project: Type.Optional(Type.String()) }),
		result: Type.Object({ code: Type.Integer(), output: Type.String(), ms: Type.Number(), file: Type.Optional(Type.String()) }),
	},
	/** Writes a project's Claude Code hooks as pi extensions in its .pi/extensions. */
	"hooks.importClaude": {
		params: Type.Object({ project: Type.String() }),
		result: Type.Object({ paths: Type.Array(Type.String()) }),
	},
	/** Moves one of your skills' folder to the Trash; `undo` brings it back (`trash.restore`). */
	"skills.delete": {
		params: Type.Object({ path: Type.String() }),
		result: Trashed,
	},
	/** Undoes one of those: what it moved goes back where it was. For 10 minutes, while this engine runs. */
	"trash.restore": {
		params: Type.Object({ id: Type.String() }),
		result: Type.Object({}),
	},
	/** Not now (folds it), Dismiss, or Undo a save (it's back to waiting). */
	"learn.answer": {
		params: Type.Object({ ref: ContainerRef, callId: Type.String(), choice: literals("later", "dismiss", "undo") }),
		result: Type.Object({}),
	},
	/** A temporary chat becomes a normal one: searched from now on, with About me and earlier conversations. */
	"sessions.keep": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({}),
	},
	"sessions.open": {
		/** `fold`: a turn's tool calls come as one `steps` item (the app's folded activity line, docs/design v2). */
		params: Type.Object({ ref: ContainerRef, fold: Type.Optional(Type.Boolean()) }),
		result: Snapshot,
	},
	"sessions.subscribe": {
		params: Type.Object({ ref: ContainerRef, fold: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ subscriptionId: Type.String(), snapshot: Snapshot }),
	},
	"sessions.unsubscribe": {
		params: Type.Object({ subscriptionId: Type.String() }),
		result: Type.Object({}),
	},
	"sessions.submit": {
		params: Type.Object({
			ref: ContainerRef,
			/** `about`: what waits on Home that the message is about; the conversation may change it, never answer it (docs/spec/59 WC9). */
			input: Type.Object({ text: Type.String(), attachments: Type.Optional(Type.Array(Attachment)), about: Type.Optional(Type.Array(AboutWaiting)) }),
			whenBusy: Type.Optional(Type.Union([Type.Literal("followUp"), Type.Literal("steer"), Type.Literal("reject")])),
			clientRequestId: Type.Optional(Type.String()),
		}),
		result: Type.Object({ accepted: Type.Boolean(), disposition: Type.Union([Type.Literal("started"), Type.Literal("queued")]) }),
	},
	"sessions.abort": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({}),
	},
	/** Re-asks from a user message with new text, as a new branch (threads). */
	"sessions.edit": {
		params: Type.Object({ ref: ContainerRef, itemId: Type.String(), text: Type.String(), clientRequestId: Type.Optional(Type.String()) }),
		result: Type.Object({}),
	},
	/** Asks again for a new answer: `itemId` is the answer, or the user message whose answer failed. */
	"sessions.regenerate": {
		params: Type.Object({ ref: ContainerRef, itemId: Type.String() }),
		result: Type.Object({}),
	},
	"sessions.switchBranch": {
		params: Type.Object({ ref: ContainerRef, branch: Type.String() }),
		result: Type.Object({}),
	},
	/** An Interrupted conversation goes on from where the stop cut it, then sends what was queued (docs/spec/58 PU3). */
	"sessions.continue": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({}),
	},
	/** An Interrupted conversation stays as it is: the messages that were queued come back, unsent, for the composer (PU6). */
	"sessions.dismissInterruption": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({ queued: Type.Array(Type.String()) }),
	},
	/** Copies the conversation up to and including `itemId` into a new session of the same kind. */
	"sessions.fork": {
		params: Type.Object({ ref: ContainerRef, itemId: Type.String() }),
		result: Type.Object({ ref: ContainerRef }),
	},
	/** Withdraws one queued input. */
	"sessions.queue.remove": {
		params: Type.Object({ ref: ContainerRef, queueId: Type.String() }),
		result: Type.Object({}),
	},
	/**
	 * A worktree the agent made that the conversation now follows (`SessionSummary.adoptedWorktree`): `keep` stays
	 * there, `stay` goes back to the folder it was in. The worktree itself is left as it is.
	 */
	"sessions.worktree.adopted": {
		params: Type.Object({ ref: ContainerRef, action: literals("keep", "stay") }),
		result: Type.Object({}),
	},
	/** Send now: a message waiting for the turn to end goes within it, as ⌥↩ would have sent it. Only one marked `now`. */
	"sessions.queue.steer": {
		params: Type.Object({ ref: ContainerRef, queueId: Type.String() }),
		result: Type.Object({}),
	},
	"sessions.export": {
		params: Type.Object({ ref: ContainerRef, format: literals("markdown", "html", "jsonl") }),
		/** `visuals`: the ones the export shows, by tool call, so the app can draw them without the conversation open. */
		result: Type.Object({ filename: Type.String(), mimeType: Type.String(), content: Type.String(), visuals: Type.Optional(Type.Array(Type.Object({ callId: Type.String(), title: Type.String(), html: Type.String() }))) }),
	},
	"sessions.configure": {
		/** `toolsOff` replaces the conversation's list (see SessionSummary.toolsOff). */
		params: Type.Object({ ref: ContainerRef, model: Type.Optional(ModelRef), thinking: Type.Optional(Type.String()), web: Type.Optional(Type.Boolean()), approvalMode: Type.Optional(ApprovalMode), planMode: Type.Optional(Type.Boolean()), toolsOff: Type.Optional(Type.Array(Type.String())) }),
		result: Type.Object({}),
	},
	"sessions.rename": {
		params: Type.Object({ ref: ContainerRef, title: Type.String() }),
		result: Type.Object({}),
	},
	/**
	 * Moves a chat or Build session to your server (docs/spec/33 PS3): its history and attachments go there (a chat's
	 * folder too; a Build session's work by git, pushed to its branch on GitHub), and this Mac relays to it from then on
	 * (`location: "cloud"`). Refused for what only runs here (a coding agent, an app, a temporary chat), and while it
	 * runs, unless `whenIdle`: then it answers at once and moves when the answer ends (`SessionSummary.move`). `next` is
	 * sent to it there. Changed files that look like secrets never go to GitHub; ones already in a commit that isn't
	 * there yet refuse the move (`SECRETS`) unless each is in `pushSecrets`.
	 */
	"sessions.moveToCloud": { params: Type.Object({ ref: ContainerRef, next: Type.Optional(Type.String()), whenIdle: Type.Optional(Type.Boolean()), pushSecrets: Type.Optional(Type.Array(Type.String())) }), result: SessionSummary },
	/** Takes back a move that waits for the answer to end, or dismisses one that failed. */
	"sessions.cancelMove": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({}) },
	/**
	 * Before `sessions.moveToCloud` (docs/spec/55 §4.4): what goes and what doesn't, and for a Build session where its
	 * work is pushed. Nothing moves. `busy`: it's answering, so it would move when that ends.
	 */
	"sessions.moveReview": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({
			busy: Type.Boolean(),
			checks: Type.Array(MoveCheck),
			git: Type.Optional(Type.Object({
				repo: Type.String(),
				/** Who can read it; absent when GitHub didn't say. */
				visibility: Type.Optional(literals("public", "private")),
				branch: Type.String(),
				/** Uncommitted files that go, at most 200 (`count`: all of them). */
				files: Type.Array(Type.String()),
				count: Type.Integer(),
				/** Uncommitted files that look like secrets: they stay on this Mac. */
				kept: Type.Array(Type.String()),
				/** Files that look like secrets in commits GitHub doesn't have: pushing publishes them. */
				committed: Type.Array(Type.String()),
			})),
		}),
	},
	/** Brings a chat or Build session back from your server, with what it did there (a Build session's in a worktree). Refused while it runs, and (`SECRETS`) when a commit made there has a file that looks like a secret, unless `pushCommitted`. */
	"sessions.moveToMac": { params: Type.Object({ ref: ContainerRef, pushCommitted: Type.Optional(Type.Boolean()) }), result: SessionSummary },
	/** On a server: takes in a chat a Mac moves here (its pack, from `sessions.moveToCloud`). */
	"sessions.adopt": { params: Type.Object({ pack: SessionPack }), result: Type.Object({ ref: ContainerRef }) },
	/**
	 * On a server: a Build session a Mac moves here (docs/spec/33 PS3): its pack, and the GitHub repository and branch
	 * the Mac pushed its work to. The server fetches it into a worktree of its own, with its own GitHub sign-in.
	 */
	"sessions.adoptBuild": { params: Type.Object({ pack: SessionPack, repo: Type.String(), branch: Type.String(), base: Type.String() }), result: Type.Object({ ref: ContainerRef }) },
	/**
	 * Starts a Build session on your server from a project's GitHub repository (roadmap PAR10): at its branch on GitHub
	 * (`base`, default the repository's default branch), on a new branch of its own there, with nothing pushed from this
	 * Mac. It stays under the project here (`location: "cloud"`) and comes back with `sessions.moveToMac`.
	 */
	"sessions.startOnCloud": {
		params: Type.Object({ project: Type.String(), base: Type.Optional(Type.String()), title: Type.Optional(Type.String()), model: Type.Optional(ModelRef), thinking: Type.Optional(Type.String()), approvalMode: Type.Optional(ApprovalMode), planMode: Type.Optional(Type.Boolean()) }),
		result: SessionSummary,
	},
	/** On a server: a new Build session in its clone of `repo` (cloned the first time), as `sessions.startOnCloud` asks. */
	"sessions.startFromRepo": {
		params: Type.Object({ repo: Type.String(), base: Type.Optional(Type.String()), title: Type.Optional(Type.String()), model: Type.Optional(ModelRef), thinking: Type.Optional(Type.String()), approvalMode: Type.Optional(ApprovalMode), planMode: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ ref: ContainerRef, branch: Type.String(), base: Type.String() }),
	},
	/**
	 * On a server: a chat or Build session packed to go back to the Mac (it stays here until `sessions.retire`). A Build
	 * session's work is pushed to its branch first (`git`).
	 */
	"sessions.pack": { params: Type.Object({ ref: ContainerRef, pushCommitted: Type.Optional(Type.Boolean()) }), result: Type.Object({ pack: SessionPack, git: Type.Optional(Type.Object({ repo: Type.String(), branch: Type.String(), base: Type.String() })) }) },
	/** On a server: forgets a chat that went back to the Mac, with its files. */
	"sessions.retire": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({}) },
	/** Threads: deletes the history. Build sessions: moves the pi session file to the Trash. */
	"sessions.delete": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({}),
	},
	/** Full-text search over session titles and messages (active branches). Snippets mark matches with \u0002…\u0003. */
	"catalog.search": {
		params: Type.Object({ query: Type.String(), limit: Type.Optional(Type.Integer()), kind: Type.Optional(ContainerKind) }),
		result: Type.Object({
			results: Type.Array(Type.Object({ ref: ContainerRef, title: Type.String(), itemId: Type.Optional(Type.String()), kind: literals("title", "user", "assistant"), snippet: Type.String(), at: Type.String() })),
		}),
	},
	/** Gracefully stops the local process for offline backup/restore. */
	"engine.shutdown": { params: Type.Object({}), result: Type.Object({}) },
	"usage.extras": {
		params: Type.Object({ ref: Type.Optional(ContainerRef) }),
		result: Type.Object({ scope: Type.String(), knownUsd: Type.Number(), unknownCalls: Type.Integer(), calls: Type.Integer(), breakdown: Type.Array(Type.Object({ kind: Type.String(), calls: Type.Integer(), knownUsd: Type.Number(), unknownCalls: Type.Integer() })) }),
	},
	/**
	 * Overview › Spend (docs/spec/34 §5, §8): Piopio's own estimate from the usage ledger, one row per request. Never
	 * includes a provider's bill (`usage.summary`); unknown prices are counted, not added as $0.
	 */
	"stats.spend": {
		params: Type.Object({
			range: SpendRange,
			groupBy: Type.Optional(SpendGroupBy),
			/** Only what one agent, automation or place spent (an agent's "$0.31 this month" opens Spend filtered to it). */
			filter: Type.Optional(Type.Object({ agent: Type.Optional(Type.String()), automation: Type.Optional(Type.String()), place: Type.Optional(Type.String()) })),
		}),
		result: SpendResult,
	},
	/** What one grouped row counts (conversations, agents' conversations and runs), costliest first. */
	"stats.items": {
		params: Type.Object({ range: SpendRange, groupBy: SpendGroupBy, group: Type.String() }),
		result: Type.Object({ items: Type.Array(SpendItem) }),
	},
	/** Every budget Piopio has (34 §5.4): an agent's month, an automation's run. */
	"stats.budgets": { params: Type.Object({}), result: Type.Object({ budgets: Type.Array(Budget), piopio: PiopioBudget }) },
	/** Sets (or, with null, turns off) Piopio's monthly budget. */
	"stats.budget.set": { params: Type.Object({ monthUsd: Type.Union([Type.Number(), Type.Null()]) }), result: PiopioBudget },
	/** Your yes at 100%: run one held automation run, or let background work go on for the rest of this month (and run what's held). */
	"stats.budget.release": { params: Type.Object({ run: Type.Optional(Type.String()), month: Type.Optional(Type.Boolean()) }), result: PiopioBudget },
	/** Overview › Activity (34 §7): what got done in the range, against the range before, and a year of days. */
	"stats.activity": { params: Type.Object({ range: SpendRange }), result: ActivityResult },
	/** Overview › Disk (34 §7.1). */
	"stats.storage": { params: Type.Object({}), result: StorageResult },
	/** Runs a Disk cleanup; says what it freed. */
	"stats.storage.clean": { params: Type.Object({ action: literals("worktrees") }), result: Type.Object({ freedBytes: Type.Number(), removed: Type.Integer() }) },
	/** Overview › Setup (34 §6): the map and What runs where. */
	"stats.setup": { params: Type.Object({}), result: SetupResult },
	/** The ledger for a range as CSV, one row per request (34 §8.3). Refs and numbers only. */
	"stats.export": { params: Type.Object({ range: SpendRange }), result: Type.Object({ csv: Type.String(), rows: Type.Integer() }) },
	/** OpenRouter-key billing; includes other apps sharing that key. Cached a minute. */
	"usage.summary": {
		params: Type.Object({ refresh: Type.Optional(Type.Boolean()) }),
		result: Type.Object({
			connected: Type.Boolean(),
			/** "sk-or-v1-755…a30". */
			keyHint: Type.Optional(Type.String()),
			todayUsd: Type.Optional(Type.Number()),
			monthUsd: Type.Optional(Type.Number()),
			totalUsd: Type.Optional(Type.Number()),
		}),
	},
	/** Checks a provider key without saving it (welcome, settings). */
	/** Whether Apple's on-device model can run on this Mac now (07-shared §1.3), and why not. */
	/**
	 * Settings › Models › Images (docs/spec/44 IG4): the image models of the connected providers, the default (Nano Banana
	 * 2), and the price per million tokens where the catalog has it (some are sold per image: their price shows after).
	 */
	"models.images": {
		params: Type.Object({}),
		result: Type.Object({
			models: Type.Array(Type.Object({ provider: Type.String(), id: Type.String(), name: Type.String(), editsImages: Type.Boolean(), outputPerMillionUsd: Type.Optional(Type.Number()) })),
			defaultModel: ModelRef,
		}),
	},
	"models.onDevice": { params: Type.Object({}), result: Type.Object({ available: Type.Boolean(), reason: Type.Optional(Type.String()) }) },
	/**
	 * A one-word test message to a model (docs/spec/54 §4.2): "connected" means it answered. Never throws for the model's
	 * own failure: `ok` is false and `error` says why (a plan limit, an unknown model). A row in the usage ledger, as any request.
	 */
	"models.ping": {
		params: Type.Object({ model: ModelRef }),
		result: Type.Object({ ok: Type.Boolean(), ms: Type.Integer(), error: Type.Optional(Type.String()) }),
	},
	"models.list": {
		params: Type.Object({ refresh: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ models: Type.Array(ModelInfo), defaultModel: ModelRef }),
	},
	/** Every model provider pi knows, and how each is connected (docs/spec/10 FR1). */
	"providers.list": {
		params: Type.Object({}),
		result: Type.Object({ providers: Type.Array(ProviderInfo) }),
	},
	/** Starts connecting a provider; its steps arrive as `providers.auth` notifications with this `loginId`. */
	"providers.login": {
		params: Type.Object({ provider: Type.String(), method: AuthMethod }),
		result: Type.Object({ loginId: Type.String() }),
	},
	/** Answers a sign-in prompt (`value`), or cancels it (no value). */
	"providers.answer": {
		params: Type.Object({ loginId: Type.String(), promptId: Type.String(), value: Type.Optional(Type.String()) }),
		result: Type.Object({}),
	},
	"providers.cancelLogin": {
		params: Type.Object({ loginId: Type.String() }),
		result: Type.Object({}),
	},
	/** Asks an OpenAI-compatible server for its models, without saving anything. */
	"endpoints.check": {
		params: Type.Object({ baseUrl: Type.String(), key: Type.Optional(Type.String()), id: Type.Optional(Type.String()), format: Type.Optional(EndpointFormat), headers: Type.Optional(Type.Record(Type.String(), Type.String())) }),
		result: Type.Object({
			ok: Type.Boolean(),
			/** The address that answered (with /v1 added when needed). */
			baseUrl: Type.Optional(Type.String()),
			models: Type.Array(Type.Object({ id: Type.String(), contextWindow: Type.Optional(Type.Number()), embedding: Type.Optional(Type.Boolean()) })),
			message: Type.Optional(Type.String()),
			/** What went wrong, for the right help (design m5). */
			error: Type.Optional(literals("refused", "auth", "not_found", "empty", "tls", "invalid", "other")),
			latencyMs: Type.Optional(Type.Number()),
		}),
	},
	/** Adds or updates (`id`) a custom endpoint after checking it (`force`: save even if it doesn't answer). No `key` on update keeps the stored one. */
	"endpoints.save": {
		params: Type.Object({
			id: Type.Optional(Type.String()),
			name: Type.String(),
			baseUrl: Type.String(),
			key: Type.Optional(Type.String()),
			format: Type.Optional(EndpointFormat),
			headers: Type.Optional(Type.Record(Type.String(), Type.String())),
			contextWindow: Type.Optional(Type.Number()),
			/** Model ids to keep out of the picker (embeddings are hidden by default). */
			hidden: Type.Optional(Type.Array(Type.String())),
			force: Type.Optional(Type.Boolean()),
		}),
		result: Type.Object({ id: Type.String() }),
	},
	"endpoints.remove": {
		params: Type.Object({ id: Type.String() }),
		result: Type.Object({}),
	},
	/**
	 * Onboarding's Connect screen (docs/spec/54 §4.1): what this Mac already has, looked for at once. Each source arrives
	 * as an `onboarding.found` with this `scanId` as soon as it answers; the result is all of them. Reads only: it saves
	 * nothing and sends nothing off the Mac but GitHub's own check of a token it found.
	 * - `agents`: the coding agents (Claude Code, Codex, Antigravity CLI), found or not, with sign-in and plan.
	 * - `providers`: model providers already connected (pi sign-ins, keys, endpoints), not the agents.
	 * - `local`: model servers answering on this Mac that aren't added yet.
	 * - `suggested`: the model for new conversations by 54 OB3, among what can answer now.
	 */
	"onboarding.scan": {
		params: Type.Object({ scanId: Type.String({ minLength: 1 }) }),
		result: Type.Object({
			agents: Type.Array(ProviderInfo),
			providers: Type.Array(ProviderInfo),
			local: Type.Array(LocalServerFound),
			github: GitHubStatus,
			suggested: Type.Optional(ModelRef),
			problems: Type.Array(OnboardingProblem),
		}),
	},
	/** The projects you have in T3 Code and Orca on this Mac (docs/spec/54 §3.5): where each one is, nothing else. */
	"onboarding.projects": {
		params: Type.Object({}),
		result: Type.Object({ projects: Type.Array(Type.Object({ path: Type.String(), app: Type.String() })) }),
	},
	/** Claude Code's notes about you on this Mac, a line each (docs/spec/54 §3.7). Read only, and sent nowhere. */
	"onboarding.notes": {
		params: Type.Object({}),
		result: Type.Object({ notes: Type.Array(Type.Object({ id: Type.String(), text: Type.String() })) }),
	},
	/**
	 * The facts in an answer pasted from Claude or ChatGPT, read with `model`; by its lines without one, or when it
	 * fails (`problem`). Saves nothing.
	 */
	"onboarding.facts": {
		params: Type.Object({ text: Type.String({ minLength: 1, maxLength: 60_000 }), model: Type.Optional(ModelRef) }),
		result: Type.Object({ facts: Type.Array(Type.String()), problem: Type.Optional(Type.String()) }),
	},
	/** Ollama and LM Studio answering on this Mac, and not added yet. */
	"endpoints.detect": {
		params: Type.Object({}),
		result: Type.Object({ found: Type.Array(Type.Object({ name: Type.String(), baseUrl: Type.String(), models: Type.Integer(), preset: Type.String() })) }),
	},
	/** Connected apps (docs/spec/12-connectors). */
	"connectors.list": {
		params: Type.Object({}),
		result: Type.Object({ connectors: Type.Array(ConnectorInfo) }),
	},
	/** Starts signing in to an app; steps arrive as `connectors.auth`. */
	"connectors.connect": {
		/**
		 * `forCloud` (docs/spec/30 §4.1, K4): a sign-in of your cloud's own, for its agents. The browser step is the same;
		 * the tokens go to your Cloudflare Worker and are never kept on this Mac.
		 */
		params: Type.Object({ connector: Type.String(), forCloud: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ loginId: Type.String() }),
	},
	/**
	 * On a Piopio Server: keeps a sign-in the paired Mac made for it (Linear, Atlassian), as this engine's own account
	 * (docs/spec/56 FA-1). The Mac's `connectors.connect` with `forCloud` sends it here when its cloud is a server.
	 */
	"connectors.adopt": {
		params: Type.Object({ connector: Type.String(), state: Type.Unknown() }),
		result: Type.Object({ account: Type.Object({ id: Type.String(), label: Type.String() }) }),
	},
	/** The apps connected for your cloud's agents (K4): what each is and how many tools it has; never its tokens. */
	"connectors.cloudApps": {
		params: Type.Object({}),
		result: Type.Object({ apps: Type.Array(Type.Object({ id: Type.String(), connector: Type.String(), name: Type.String(), account: Type.String(), tools: Type.Number() })) }),
	},
	/** Disconnects an app from your cloud: its tokens there are deleted. */
	"connectors.cloudRemove": { params: Type.Object({ id: Type.String() }), result: Type.Object({}) },
	"connectors.cancel": {
		params: Type.Object({ loginId: Type.String() }),
		result: Type.Object({}),
	},
	"connectors.disconnect": {
		params: Type.Object({ accountId: Type.String() }),
		result: Type.Object({}),
	},
	/** Use in chats, what each tool may do (by tool name), and a developer's own OAuth client (the secret goes to the Keychain). */
	"connectors.configure": {
		params: Type.Object({
			connector: Type.String(),
			chats: Type.Optional(Type.Boolean()),
			dontAsk: Type.Optional(Type.Array(Type.String())),
			permissions: Type.Optional(Type.Record(Type.String(), ConnectorPermission)),
			clientId: Type.Optional(Type.String()),
			clientSecret: Type.Optional(Type.String()),
		}),
		result: Type.Object({}),
	},
	/** An account's calendars, each on or off for Piopio (off: never read). */
	"connectors.calendars": {
		params: Type.Object({ accountId: Type.String() }),
		result: Type.Object({ calendars: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), primary: Type.Boolean(), color: Type.Optional(Type.String()), enabled: Type.Boolean() })) }),
	},
	"connectors.setCalendar": {
		params: Type.Object({ accountId: Type.String(), calendarId: Type.String(), enabled: Type.Boolean() }),
		result: Type.Object({}),
	},
	/** Checks a key against the provider's model list without saving it. `ok: null`: can't be checked up front. */
	"providers.verifyKey": {
		params: Type.Object({ provider: Type.String(), key: Type.String() }),
		result: Type.Object({ ok: Type.Union([Type.Boolean(), Type.Null()]), message: Type.Optional(Type.String()), models: Type.Optional(Type.Integer()) }),
	},
	/** Connects a provider with an API key directly (the Add provider sheet), replacing any key it had. */
	"providers.saveKey": {
		params: Type.Object({ provider: Type.String(), key: Type.String() }),
		result: Type.Object({}),
	},
	/** Every model a connected provider offers, and whether it shows in the picker. */
	"providers.models": {
		params: Type.Object({ provider: Type.String() }),
		result: Type.Object({ models: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), contextWindow: Type.Number(), hidden: Type.Boolean(), embedding: Type.Optional(Type.Boolean()) })) }),
	},
	/** Hides or shows models of a provider in the picker. */
	"providers.setHidden": {
		params: Type.Object({ provider: Type.String(), hidden: Type.Array(Type.String()) }),
		result: Type.Object({}),
	},
	/** Disconnects one provider; the others stay as they are. */
	"providers.logout": {
		params: Type.Object({ provider: Type.String() }),
		result: Type.Object({}),
	},
	"projects.list": {
		params: Type.Object({}),
		result: Type.Object({ projects: Type.Array(ProjectInfo) }),
	},
	/** Adds a folder (idempotent by real path) and imports its pi sessions. `lens`: also show it there. */
	/**
	 * New project (18 CF4): a folder in ~/Piopio named after it, with AGENTS.md (`instructions`, what every conversation
	 * there is told) and NOTES.md (what they keep for each other). Starts in Auto-edit.
	 */
	"projects.create": {
		params: Type.Object({ name: Type.String({ minLength: 1 }), instructions: Type.Optional(Type.String()) }),
		result: Type.Object({ project: ProjectInfo }),
	},
	/**
	 * Turn into an agent (18 phase 3): a draft for the Agent start page from a conversation's active branch: a name,
	 * instructions and, when the conversation said when, a schedule (a cron). Nothing is created.
	 */
	"sessions.agentDraft": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({ name: Type.String(), instructions: Type.String(), schedule: Type.Union([Type.String(), Type.Null()]) }),
	},
	"projects.add": {
		params: Type.Object({ path: Type.String(), lens: Type.Optional(ProjectLens) }),
		result: Type.Object({ project: ProjectInfo }),
	},
	/** Default approval mode for the project's new sessions, and rule removal. */
	"projects.configure": {
		params: Type.Object({
			id: Type.String(),
			approvalMode: Type.Optional(ApprovalMode),
			removeRule: Type.Optional(Type.String()),
			trust: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
			/** Links a folder (absolute), or changes whether it can be edited when it's already linked (18 §18). */
			linkFolder: Type.Optional(Type.Object({ path: Type.String(), edit: Type.Boolean() })),
			/** Unlinks a folder (its path as `folders` lists it). Nothing on disk changes. */
			unlinkFolder: Type.Optional(Type.String()),
			prEvents: Type.Optional(PrEvents),
			/** The check after the agent's edits (05-build "Diagnostics"): a command, "" for off, null for automatic. */
			check: Type.Optional(Type.Union([Type.String(), Type.Null()])),
			/** Setup, run once in each new worktree (docs/spec/52 PJ1): one command line; "" or null takes it away. */
			setup: Type.Optional(Type.Union([Type.String(), Type.Null()])),
			/** Archive, run in a worktree before it's removed (52 PJ1): one command line; "" or null takes it away. */
			archive: Type.Optional(Type.Union([Type.String(), Type.Null()])),
			/** Its commands' network (docs/spec/39). Trusting the project also opens a filtered one, not one that's off. */
			network: Type.Optional(ProjectNetwork),
		}),
		result: Type.Object({ project: ProjectInfo }),
	},
	/** Build: files that differ from the session's first checkpoint (or the latest), with line counts. */
	"sessions.changes": {
		params: Type.Object({ ref: ContainerRef, since: ChangesSince }),
		result: Type.Object({
			base: Type.Optional(Type.String()),
			files: Type.Array(FileChange),
			/** Since "session", in a git repository: paths in `files` you had already changed and not committed when the session began. */
			before: Type.Optional(Type.Array(Type.String())),
		}),
	},
	/** Build: unified diff of one file since a checkpoint. */
	"sessions.diff": {
		params: Type.Object({ ref: ContainerRef, path: Type.String(), since: ChangesSince }),
		result: Type.Object({ patch: Type.String() }),
	},
	/**
	 * Build: puts files back as they were at a checkpoint (all, or `paths`). `dryRun` lists what would change.
	 * A real restore first checkpoints the current state, then tells the agent what changed.
	 */
	"sessions.restore": {
		params: Type.Object({ ref: ContainerRef, checkpointId: Type.String(), paths: Type.Optional(Type.Array(Type.String())), dryRun: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ files: Type.Array(FileChange) }),
	},
	/** Build, worktree sessions: merge the branch into its base (then remove the worktree), or discard both. */
	"sessions.finish": {
		params: Type.Object({ ref: ContainerRef, action: literals("merge", "discard") }),
		result: Type.Object({}),
	},
	/** Git in a project folder or a session's worktree (`cwd`). */
	"git.status": { params: Type.Object({ cwd: Type.String() }), result: GitStatus },
	"git.branches": { params: Type.Object({ cwd: Type.String() }), result: Type.Object({ branches: Type.Array(GitBranch) }) },
	/** The current branch's commits, newest first: since `since` (ISO), at most `limit` (default 20, up to 100). */
	"git.log": { params: Type.Object({ cwd: Type.String(), since: Type.Optional(Type.String()), limit: Type.Optional(Type.Integer()) }), result: Type.Object({ commits: Type.Array(GitCommit) }) },
	"git.checkout": { params: Type.Object({ cwd: Type.String(), branch: Type.String(), create: Type.Optional(Type.Boolean()), base: Type.Optional(Type.String()) }), result: Type.Object({}) },
	/** Commits `paths` (default: every change), new and deleted files included. */
	"git.commit": {
		params: Type.Object({ cwd: Type.String(), message: Type.String(), paths: Type.Optional(Type.Array(Type.String())), amend: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ commit: Type.String() }),
	},
	/** One file's uncommitted change against the last commit, staged or not; a new file shows as all added lines. */
	"git.diff": { params: Type.Object({ cwd: Type.String(), path: Type.String() }), result: Type.Object({ patch: Type.String() }) },
	/** A commit message for `paths`, written by the utility model from the diff. */
	"git.message": { params: Type.Object({ cwd: Type.String(), paths: Type.Optional(Type.Array(Type.String())) }), result: Type.Object({ message: Type.String() }) },
	"git.sync": { params: Type.Object({ cwd: Type.String(), action: literals("push", "pull", "fetch") }), result: Type.Object({ output: Type.String() }) },
	/** A branch name for a new session, from its prompt; with `cwd`, one that repository doesn't have yet. */
	"git.suggestBranch": { params: Type.Object({ prompt: Type.String(), cwd: Type.Optional(Type.String()) }), result: Type.Object({ branch: Type.String() }) },
	/** Build: what `/` offers besides Piopio's own commands: pi prompt templates, skills and extension commands. */
	"sessions.commands": {
		params: Type.Object({ ref: ContainerRef }),
		/** `source`: skills, the folder they were found in ("~/.agents/skills"), so the app can say where they come from. */
		result: Type.Object({ commands: Type.Array(Type.Object({ name: Type.String(), description: Type.String(), kind: literals("template", "skill", "extension"), hint: Type.Optional(Type.String()), source: Type.Optional(Type.String()) })) }),
	},
	/** Build: pi's session tree, as your messages (BR6). `depth` grows at each branch point; `current` = on the active path. */
	"sessions.tree": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({ nodes: Type.Array(Type.Object({ entryId: Type.String(), text: Type.String(), at: Type.String(), depth: Type.Integer(), current: Type.Boolean(), branches: Type.Integer() })) }),
	},
	/** Build: moves to another point of the tree. Going to one of your messages returns its text for the composer. */
	"sessions.navigate": {
		params: Type.Object({ ref: ContainerRef, entryId: Type.String() }),
		result: Type.Object({ editorText: Type.Optional(Type.String()) }),
	},
	/** Build: summarizes older messages to free context. */
	"sessions.compact": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({}) },
	/** Files and folders for @-mentions: fuzzy match on the path, .gitignore respected. */
	"projects.files": {
		params: Type.Object({ cwd: Type.String(), query: Type.String(), limit: Type.Optional(Type.Integer()) }),
		result: Type.Object({ files: Type.Array(Type.Object({ path: Type.String(), kind: PathKind })) }),
	},
	/** File browser (04-chat P3): the entries of a folder of the project (.gitignore respected in git repositories). */
	"projects.listDir": {
		params: Type.Object({ cwd: Type.String(), dir: Type.String() }),
		result: Type.Object({ entries: Type.Array(Type.Object({ name: Type.String(), path: Type.String(), kind: PathKind })) }),
	},
	/** File viewer (BR4): a file of a project or worktree. Text only; large files are cut. */
	"projects.readFile": {
		params: Type.Object({ cwd: Type.String(), path: Type.String() }),
		result: Type.Object({ content: Type.String(), size: Type.Integer(), truncated: Type.Boolean(), binary: Type.Boolean() }),
	},
	/** File viewer quick edit (BR4). */
	"projects.writeFile": { params: Type.Object({ cwd: Type.String(), path: Type.String(), content: Type.String() }), result: Type.Object({}) },
	/** MCP servers from pi's mcp.json files: global (~/.pi/agent/mcp.json), and the project's (.pi/mcp.json) when `cwd` is given. */
	/** The browser's sites (docs/spec/22 §4.4): those you always allow the model to act on, and those you blocked. */
	/** Outside agents (docs/spec/41 §7): whether it's on, its address and the grants. */
	/**
	 * `on: "cloud"` (41 MS3) asks your connected cloud's instead of this Mac's: your server's, served at its address with
	 * you approving here through the Mac Bridge.
	 */
	"outside.status": { params: Type.Object({ on: Type.Optional(OutsidePlace) }), result: OutsideStatus },
	/** Turns the server on or off; off closes it, and grants stay. */
	"outside.enable": { params: Type.Object({ enabled: Type.Boolean(), on: Type.Optional(OutsidePlace) }), result: OutsideStatus },
	/** Changes a grant's level, projects or memory. */
	"outside.grants.update": { params: Type.Object({ id: Type.String(), scope: OutsideScope, on: Type.Optional(OutsidePlace) }), result: OutsideGrant },
	/** Revokes a grant: its tokens stop at once; what it started stays. */
	"outside.grants.revoke": { params: Type.Object({ id: Type.String(), on: Type.Optional(OutsidePlace) }), result: Type.Object({}) },
	/** A grant's last calls, newest first. */
	"outside.grants.activity": { params: Type.Object({ id: Type.String(), on: Type.Optional(OutsidePlace) }), result: Type.Object({ calls: Type.Array(OutsideCall) }) },
	/**
	 * `piopio mcp` on this Mac (41 §6.1): a token for the command's own grant, named after the client that runs it. The
	 * first time, you approve it on the same sheet; later it's issued again while the grant lasts.
	 */
	"outside.local": { params: Type.Object({ client: Type.String() }), result: Type.Object({ url: Type.String(), token: Type.String() }) },
	"browser.sites": {
		params: Type.Object({}),
		result: Type.Object({ sites: Type.Array(Type.Object({ site: Type.String(), level: literals("allowed", "blocked") })) }),
	},
	/** Sets a site's level; "ask" removes it from both lists (the default: acting asks per conversation). */
	"browser.setSite": {
		params: Type.Object({ site: Type.String(), level: literals("allowed", "blocked", "ask") }),
		result: Type.Object({}),
	},
	/** Settings › Computer use (docs/spec/23 §5). */
	"computer.get": { params: Type.Object({}), result: ComputerSettings },
	"computer.set": {
		params: Type.Object({ enabled: Type.Optional(Type.Boolean()), browsersAct: Type.Optional(Type.Boolean()), steps: Type.Optional(Type.Integer({ minimum: 5, maximum: 500 })), keepPictures: Type.Optional(literals("conversation", "7d", "none")) }),
		result: ComputerSettings,
	},
	/** An app's level for every conversation; "none" removes it (then it asks). Apps on the never list refuse. */
	"computer.setApp": {
		params: Type.Object({ id: Type.String(), name: Type.String(), level: literals("see", "ask", "use", "full", "blocked", "none") }),
		result: ComputerSettings,
	},
	"mcp.list": {
		params: Type.Object({ on: Type.Optional(OnServer), cwd: Type.Optional(Type.String()) }),
		result: Type.Object({ servers: Type.Array(McpServerInfo), errors: Type.Array(Type.String()) }),
	},
	"mcp.add": {
		params: Type.Object({ on: Type.Optional(OnServer),
			scope: McpScope,
			cwd: Type.Optional(Type.String()),
			name: Type.String(),
			command: Type.Optional(Type.String()),
			args: Type.Optional(Type.Array(Type.String())),
			url: Type.Optional(Type.String()),
			env: Type.Optional(Type.Record(Type.String(), Type.String())),
			description: Type.Optional(Type.String()),
			/** Off for Build (pi's `enabled: false`). */
			enabled: Type.Optional(Type.Boolean()),
			/** Global servers: use in chats too. */
			chat: Type.Optional(Type.Boolean()),
		}),
		result: Type.Object({}),
	},
	/** Starts a server that isn't saved yet and lists its tools (the Add server sheet). */
	"mcp.probe": {
		params: Type.Object({ on: Type.Optional(OnServer), command: Type.Optional(Type.String()), args: Type.Optional(Type.Array(Type.String())), url: Type.Optional(Type.String()), env: Type.Optional(Type.Record(Type.String(), Type.String())) }),
		result: McpProbe,
	},
	/** A configured server's status: its last probe, or a new one (`refresh`: Restart). */
	"mcp.status": {
		params: Type.Object({ on: Type.Optional(OnServer), scope: McpScope, cwd: Type.Optional(Type.String()), name: Type.String(), refresh: Type.Optional(Type.Boolean()) }),
		result: McpProbe,
	},
	/** A global server in chats, or not. */
	"mcp.setChat": { params: Type.Object({ on: Type.Optional(OnServer), name: Type.String(), chat: Type.Boolean() }), result: Type.Object({}) },
	/** One of a server's tools on or off. */
	"mcp.setTool": {
		params: Type.Object({ on: Type.Optional(OnServer), scope: McpScope, cwd: Type.Optional(Type.String()), name: Type.String(), tool: Type.String(), enabled: Type.Boolean() }),
		result: Type.Object({}),
	},
	/** Servers configured in other apps (Claude Desktop, Cursor, VS Code, Windsurf) that aren't here yet. */
	"mcp.detect": {
		params: Type.Object({}),
		result: Type.Object({
			found: Type.Array(
				Type.Object({
					app: Type.String(),
					path: Type.String(),
					servers: Type.Array(Type.Object({ name: Type.String(), command: Type.Optional(Type.String()), args: Type.Optional(Type.Array(Type.String())), url: Type.Optional(Type.String()), env: Type.Optional(Type.Record(Type.String(), Type.String())) })),
				}),
			),
		}),
	},
	"mcp.remove": { params: Type.Object({ on: Type.Optional(OnServer), scope: McpScope, cwd: Type.Optional(Type.String()), name: Type.String() }), result: Type.Object({}) },
	"mcp.setEnabled": {
		params: Type.Object({ on: Type.Optional(OnServer), scope: McpScope, cwd: Type.Optional(Type.String()), name: Type.String(), enabled: Type.Boolean() }),
		result: Type.Object({}),
	},
	/**
	 * Build: back to just before one of your messages (docs/design chat v3, 14b). `files` also puts the project's
	 * files back as they were then; the message's text comes back for the composer. `dryRun` only says what changes.
	 */
	"sessions.rewind": {
		params: Type.Object({ ref: ContainerRef, itemId: Type.String(), files: Type.Boolean(), dryRun: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ files: Type.Array(FileChange), turns: Type.Integer(), editorText: Type.Optional(Type.String()) }),
	},
	/** Answers a pending prompt (approval, question, confirm, select, input). */
	/** Asks an agent to review this session's changes, or the pull request `pr` (05-build "Review by an agent"). */
	"sessions.review": {
		params: Type.Object({ ref: ContainerRef, pr: Type.Optional(Type.Integer()) }),
		result: Type.Object({ ref: ContainerRef }),
	},
	"sessions.reviewFinding": {
		params: Type.Object({ ref: ContainerRef, id: Type.String(), state: literals("open", "fixing", "dismissed") }),
		result: Type.Object({}),
	},
	"sessions.respond": {
		params: Type.Object({ ref: ContainerRef, promptId: Type.String(), response: PromptResponse }),
		result: Type.Object({}),
	},
	/** A background command's output from `since` (0: what's kept), and where the next read starts (05-build §9 TM4). */
	"sessions.processOutput": {
		params: Type.Object({ ref: ContainerRef, id: Type.String(), since: Type.Optional(Type.Number()) }),
		result: Type.Object({ text: Type.String(), next: Type.Number(), process: BackgroundProcess }),
	},
	"sessions.processStop": {
		params: Type.Object({ ref: ContainerRef, id: Type.String() }),
		result: Type.Object({ process: BackgroundProcess }),
	},
	"settings.get": { params: Type.Object({}), result: EngineSettings },
	"settings.set": {
		params: Type.Object({ experimental: Type.Optional(Type.Object({ factories: Type.Optional(Type.Boolean()) })), afterRestart: Type.Optional(AfterRestart), models: Type.Optional(Type.Object({ utility: Type.Optional(UtilityChoice), images: Type.Optional(Type.Union([Type.Literal("off"), ModelRef])), next: Type.Optional(Type.Array(ModelRef)), askBeforeCredits: Type.Optional(Type.Boolean()), automations: Type.Optional(ModelRef) })), build: EngineSettings.properties.build, chat: Type.Optional(Type.Partial(EngineSettings.properties.chat)), aboutMe: Type.Optional(Type.Partial(EngineSettings.properties.aboutMe)), memory: Type.Optional(Type.Partial(EngineSettings.properties.memory)) }),
		result: EngineSettings,
	},
	/** The "About me" memory and its history, newest first. */
	"aboutMe.get": {
		params: Type.Object({}),
		result: Type.Object({
			text: Type.String(),
			revisions: Type.Array(Type.Object({ id: Type.String(), at: Type.String(), by: Type.Object({ kind: literals("organizer", "topic", "user") }), summary: Type.String(), added: Type.Array(Type.String()), removed: Type.Array(Type.String()) })),
			/** The provider it lives in, and whether that provider can list what it stored (07 §6.2 MM3). */
			provider: Type.String(),
			limited: Type.Boolean(),
		}),
	},
	"aboutMe.set": { params: Type.Object({ text: Type.String() }), result: Type.Object({}) },
	/** Adds and removes facts, as one change you made. The result is what did change: a fact already there isn't added. */
	"aboutMe.change": {
		params: Type.Object({ add: Type.Array(Type.String()), remove: Type.Array(Type.String()) }),
		result: Type.Object({ added: Type.Array(Type.String()), removed: Type.Array(Type.String()) }),
	},
	/** Takes one change back (a revision of the history). */
	"aboutMe.undo": { params: Type.Object({ revisionId: Type.String() }), result: Type.Object({}) },
	/** The tools of an MCP server or URL, for the memory provider's mapping editor. */
	"memory.tools": {
		params: Type.Object({ server: Type.Optional(Type.String()), url: Type.Optional(Type.String()) }),
		result: Type.Object({ tools: Type.Array(Type.Object({ name: Type.String(), description: Type.Optional(Type.String()) })) }),
	},
	/** Settings › Memory: every bank of the built-in provider, what it holds, and whose it is. */
	"memory.banks": {
		params: Type.Object({}),
		result: Type.Object({
			banks: Type.Array(
				Type.Object({
					bank: Type.String(),
					/** "About me", or the agent's partition: "Owner", "Shared", "María". */
					label: Type.String(),
					/** "about-me", "agent", "project" (a project without a folder), or "other" (its owner was deleted). */
					area: Type.String(),
					agent: Type.Optional(Type.Object({ id: Type.String(), name: Type.String(), avatar: Type.Optional(Type.String()), learns: Type.Boolean() })),
					records: Type.Integer(),
					facts: Type.Integer(),
					messages: Type.Integer(),
					ended: Type.Integer(),
					updatedAt: Type.Optional(Type.String()),
				}),
			),
			/** Agents that use memory, with or without records yet (for the learning switches). */
			agents: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), avatar: Type.Optional(Type.String()), learns: Type.Boolean(), provider: Type.String() })),
			bytes: Type.Integer(),
		}),
	},
	/** A bank's changes, newest first. */
	"memory.history": {
		params: Type.Object({ provider: Type.String(), bank: Type.String(), limit: Type.Optional(Type.Number()) }),
		result: Type.Object({ events: Type.Array(Type.Object({ id: Type.String(), at: Type.String(), action: Type.String(), recordId: Type.String(), text: Type.String(), by: Type.String() })) }),
	},
	/** Writes everything the built-in provider holds to `folder` as memory.json and memory.md. */
	"memory.export": { params: Type.Object({ folder: Type.String() }), result: Type.Object({ files: Type.Array(Type.String()), records: Type.Integer() }) },
	/** Deletes one bank, or every bank with "*". */
	"memory.wipe": { params: Type.Object({ bank: Type.String() }), result: Type.Object({ records: Type.Integer() }) },
	/** Embeds again what has no vector from the current model (in the background); how many records wait. */
	"memory.reindex": { params: Type.Object({}), result: Type.Object({ pending: Type.Integer() }) },
	/** An agent learns facts by itself, or only stores what was said (its definition's memory.learn). */
	"memory.setLearning": { params: Type.Object({ ref: ContainerRef, learn: Type.Boolean() }), result: Type.Object({}) },
	/** The built-in provider's semantic search: on or why not, the embedding model and how much is indexed. */
	"memory.status": {
		params: Type.Object({}),
		result: Type.Object({
			semantic: Type.Boolean(),
			/** Why semantic search is off: "off" (words only, the default), "no_key", or "failing" (with `error`). */
			reason: Type.Optional(Type.String()),
			error: Type.Optional(Type.String()),
			model: Type.Optional(Type.String()),
			/** Who computes the embeddings: "OpenRouter", "OpenAI API", or a server's address. */
			via: Type.Optional(Type.String()),
			records: Type.Integer(),
			indexed: Type.Integer(),
		}),
	},
	/** Try a provider: what it recalls for a query in a bank. */
	"memory.recall": {
		params: Type.Object({ provider: Type.String(), bank: Type.String(), query: Type.String() }),
		result: Type.Object({ hits: Type.Array(Type.Object({ id: Type.String(), text: Type.String(), score: Type.Number(), at: Type.Optional(Type.String()) })) }),
	},
	/** pi packages (Settings › Extensions). */
	"packages.list": { params: Type.Object({}), result: Type.Object({ packages: Type.Array(PiPackage) }) },
	"packages.install": { params: Type.Object({ source: Type.String() }), result: Type.Object({}) },
	"packages.remove": { params: Type.Object({ source: Type.String() }), result: Type.Object({}) },
	"packages.update": { params: Type.Object({ source: Type.Optional(Type.String()) }), result: Type.Object({}) },
	"packages.preview": { params: Type.Object({ source: Type.String() }), result: PackagePreview },
	/** One resource (by its path, as `packages.list` gives it) on or off. */
	"packages.setResource": {
		params: Type.Object({ source: Type.String(), kind: PackageResourceKind, path: Type.String(), enabled: Type.Boolean() }),
		result: Type.Object({}),
	},
	"packages.setEnabled": {
		params: Type.Object({ source: Type.String(), enabled: Type.Boolean(), kinds: Type.Optional(Type.Array(PackageResourceKind)) }),
		result: Type.Object({}),
	},
	/** Agents (06-agents §2, §11). */
	"agents.templates": {
		params: Type.Object({}),
		/** `instructions` may contain "{owner}"; `schedule` is the first schedule's cron, when the template has one. */
		result: Type.Object({ templates: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), avatar: Type.String(), description: Type.String(), instructions: Type.String(), schedule: Type.Optional(Type.String()) })) }),
	},
	"agents.create": {
		/** `instructions` replaces the template's; `schedule` (a cron, or null for none) replaces its first schedule. */
		params: Type.Object({ name: Type.String(), template: Type.Optional(Type.String()), avatar: Type.Optional(Type.String()), model: Type.Optional(ModelRef), owner: Type.Optional(Type.String()), instructions: Type.Optional(Type.String()), schedule: Type.Optional(Type.Union([Type.String(), Type.Null()])) }),
		result: Type.Object({ ref: ContainerRef }),
	},
	/** The definition as saved, its validation and its history (git log). */
	"agents.get": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({
			definition: Type.Unknown(),
			instructions: Type.String(),
			folder: Type.String(),
			errors: Type.Array(DefinitionError),
			history: Type.Array(Type.Object({ commit: Type.String(), at: Type.String(), message: Type.String() })),
			/** What its conversations with Piopio spent this month in each of its projects, by project id (docs/spec/65 PA13). */
			projectSpend: Type.Optional(Type.Record(Type.String(), Type.Number())),
		}),
	},
	/** Validates, then writes and commits. With errors, nothing is saved. */
	"agents.save": {
		params: Type.Object({ ref: ContainerRef, definition: Type.Unknown(), instructions: Type.String(), message: Type.Optional(Type.String()) }),
		result: Type.Object({ errors: Type.Array(DefinitionError), saved: Type.Boolean() }),
	},
	/** Everyone the agent talks with: the owner and contacts, with the last message. */
	"agents.conversations": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({
			/** People, the channels it answers in (`person:place:…`, read-only), then other agents it has talked with (`agent:<id>`, read-only). */
			people: Type.Array(Type.Object({ contactId: Type.String(), name: Type.String(), role: literals("owner", "contact", "place", "agent"), conversationId: Type.String(), started: Type.Boolean(), lastAt: Type.Optional(Type.String()), preview: Type.Optional(Type.String()) })),
		}),
	},
	/** A trace (AA5): every message between agents it holds, as a tree (`parent`), with what answering cost. */
	"agents.trace": {
		params: Type.Object({ traceId: Type.String() }),
		result: Type.Object({
			traceId: Type.String(),
			costUsd: Type.Number(),
			hops: Type.Array(
				Type.Object({
					id: Type.String(),
					parent: Type.Optional(Type.String()),
					hop: Type.Integer(),
					mode: AgentMsgMode,
					from: Type.Object({ id: Type.String(), name: Type.String() }),
					to: Type.Object({ id: Type.String(), name: Type.String() }),
					text: Type.String(),
					reply: Type.Optional(Type.String()),
					at: Type.String(),
					status: AgentMsgStatus,
					costUsd: Type.Optional(Type.Number()),
					error: Type.Optional(Type.String()),
				}),
			),
		}),
	},
	/**
	 * Home's agenda (docs/spec/21 D2): today's timeline (runs, what's next, event routines) across
	 * agents and projects, and what happened since `since` (your last visit), one line per agent or project.
	 */
	"home.agenda": {
		params: Type.Object({ since: Type.Optional(Type.String()) }),
		result: Type.Object({
			today: Type.Array(Type.Object({ at: Type.Optional(Type.String()), label: Type.String(), source: Type.Object({ kind: literals("agent", "project", "piopio"), id: Type.String(), name: Type.String() }), automation: Type.Optional(Type.String({ description: "The automation it belongs to (docs/spec/27)" })), state: literals("done", "failed", "skipped", "running", "upcoming", "event"), tomorrow: Type.Optional(Type.Boolean({ description: "Upcoming after midnight, within the next 24 hours" })) })),
			away: Type.Array(Type.Object({ at: Type.String(), source: Type.Object({ kind: literals("agent", "project", "piopio"), id: Type.String(), name: Type.String() }), automation: Type.Optional(Type.String({ description: "The automation it belongs to (docs/spec/27)" })), text: Type.String(), costUsd: Type.Optional(Type.Number()), quiet: Type.Boolean(), failed: Type.Optional(Type.Boolean()) })),
			held: Type.Integer({ description: "Messages held by quiet hours or limits, across agents" }),
		}),
	},
	/** GitHub (docs/spec/05-build G4): signed in or not, how (`gh` or a token you added), and as whom. */
	"github.status": { params: Type.Object({}), result: GitHubStatus },
	/** A personal access token, checked, then kept in the app's Keychain. */
	"github.setToken": { params: Type.Object({ token: Type.String({ minLength: 1 }) }), result: Type.Object({ login: Type.String() }) },
	"github.signOut": { params: Type.Object({}), result: Type.Object({}) },
	/** Starts signing in with GitHub by device code (G4); its steps arrive as `github.auth` with this `loginId`. */
	"github.signIn": { params: Type.Object({}), result: Type.Object({ loginId: Type.String() }) },
	"github.cancelSignIn": { params: Type.Object({ loginId: Type.String() }), result: Type.Object({}) },
	/** Your repositories, most recently updated first (G5). */
	"github.repos": { params: Type.Object({}), result: Type.Object({ repos: Type.Array(Type.Object({ fullName: Type.String(), description: Type.Optional(Type.String()), private: Type.Boolean(), cloneUrl: Type.String(), updatedAt: Type.String(), defaultBranch: Type.String() })) }) },
	/** The open issues of the GitHub repository a project's origin points to, most recently updated first (roadmap PAR7). */
	"github.issues": {
		params: Type.Object({ cwd: Type.String() }),
		result: Type.Object({ repo: Type.String(), issues: Type.Array(Type.Object({ number: Type.Integer(), title: Type.String(), author: Type.String(), url: Type.String(), labels: Type.Array(Type.String()), comments: Type.Integer(), updatedAt: Type.String() })) }),
	},
	/**
	 * Work on an issue (roadmap PAR7): a Build conversation in a worktree of the project, on `issue/<number>-<title>`,
	 * whose first message is the issue with its comments, framed as text from outside. Its pull request says "Fixes #n".
	 */
	"sessions.fromIssue": { params: Type.Object({ cwd: Type.String(), number: Type.Integer({ minimum: 1 }) }), result: Type.Object({ ref: ContainerRef }) },
	/** Clones owner/name (or a URL) into ~/Piopio/<name> or `path`, and adds it as a project (G5). */
	"github.clone": { params: Type.Object({ repo: Type.String(), path: Type.Optional(Type.String()) }), result: Type.Object({ project: ProjectInfo }) },
	/** A title and body for this conversation's pull request, from what it did and its diff (G6), and the branches. */
	"sessions.pr.draft": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({ title: Type.String(), body: Type.String(), head: Type.String(), base: Type.String() }) },
	/** Pushes the conversation's branch and opens its pull request, linked to it (G6). */
	"sessions.pr.create": { params: Type.Object({ ref: ContainerRef, title: Type.String(), body: Type.String(), base: Type.Optional(Type.String()), draft: Type.Optional(Type.Boolean()) }), result: Type.Object({ pr: PrStatus }) },
	/** Its pull request now: state, checks and comments (G7). */
	"sessions.pr.get": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({ pr: PrStatus }) },
	/** Hands the review comments, or the failing checks' logs, to the conversation as a follow-up (G7, G8). */
	"sessions.pr.address": { params: Type.Object({ ref: ContainerRef, what: literals("comments", "ci") }), result: Type.Object({}) },
	/**
	 * A coordinator's thread that failed, stopped halfway or hasn't started (docs/spec/61 §5.9): `continue` goes on from
	 * where it was, and its report reaches the coordinator; `leave` stops asking you about it, or keeps it from starting.
	 */
	"sessions.side.resolve": { params: Type.Object({ ref: ContainerRef, action: literals("continue", "leave") }), result: Type.Object({}) },
	/** A side conversation by hand (docs/spec/24 §6, `/side <what>`): your words are its brief. */
	"sessions.side.start": { params: Type.Object({ ref: ContainerRef, brief: Type.String({ minLength: 1 }), title: Type.Optional(Type.String()) }), result: Type.Object({ ref: ContainerRef }) },
	/** Automations (docs/spec/27): every one, or those a runner or a project has. */
	"automations.list": {
		params: Type.Object({ runsAs: Type.Optional(Type.String()), project: Type.Optional(Type.String()) }),
		result: Type.Object({ automations: Type.Array(Automation) }),
	},
	/** One, its latest runs, and the card's words. Opening it clears its “New” badge. */
	"automations.get": {
		params: Type.Object({ id: Type.String() }),
		result: Type.Object({ automation: Automation, runs: Type.Array(AutomationRun), summary: AutomationSummary }),
	},
	"automations.add": { params: Type.Intersect([AutomationChange, Type.Object({ prompt: Type.String() })]), result: Type.Object({ automation: Automation }) },
	"automations.update": { params: Type.Intersect([Type.Object({ id: Type.String() }), AutomationChange]), result: Type.Object({ automation: Automation }) },
	"automations.remove": { params: Type.Object({ id: Type.String() }), result: Type.Object({}) },
	/** Redo after Undo (a creation card): one removed since the engine started comes back as it was. */
	"automations.restore": { params: Type.Object({ id: Type.String() }), result: Type.Object({ automation: Automation }) },
	/** Run now: a run even while it's paused. */
	"automations.run": { params: Type.Object({ id: Type.String() }), result: Type.Object({ run: AutomationRun }) },
	"automations.runs": { params: Type.Object({ id: Type.Optional(Type.String()), limit: Type.Optional(Type.Number()) }), result: Type.Object({ runs: Type.Array(AutomationRun) }) },
	/** What changed when schedules, watches and routines became automations (docs/spec/27 §6): shown until dismissed. */
	"automations.migrationReport": { params: Type.Object({}), result: Type.Object({ report: Type.Optional(Type.String({ description: "Markdown" })) }) },
	"automations.dismissMigrationReport": { params: Type.Object({}), result: Type.Object({}) },
	/** The conversation's comments on what you see (docs/spec/71), with each send as its message. */
	"comments.list": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({ comments: Type.Array(CommentInfo), batches: Type.Array(CommentBatch) }) },
	/**
	 * Sends comments on one surface together (71 CV4): they're kept, and become one message with a crop of each spot,
	 * and `page`, a JPEG of the whole view. Queued like a message while a turn runs.
	 */
	"comments.send": {
		params: Type.Object({ ref: ContainerRef, surface: CommentSurface, comments: Type.Array(CommentDraft, { minItems: 1 }), note: Type.Optional(Type.String()), page: Type.Optional(Type.String()) }),
		result: Type.Object({ ids: Type.Array(Type.String()), disposition: Type.Union([Type.Literal("started"), Type.Literal("queued")]) }),
	},
	/** How a comment's spot looks after Piopio's done answer at `answer` (a JPEG, base64), taken by the app (71 RS5). */
	"comments.after": { params: Type.Object({ ref: ContainerRef, id: Type.String(), answer: Type.String(), data: Type.String() }), result: Type.Object({}) },
	/**
	 * What you have open to comment on, in the View tab or the Browser's preview (`open`), or that you closed it: Piopio
	 * asks on a pin only there (71 RS4). Not kept: a restart forgets it until the app says it again.
	 */
	"comments.viewing": { params: Type.Object({ ref: ContainerRef, surface: CommentSurface, open: Type.Boolean() }), result: Type.Object({}) },
	/** Resolve or reopen comments: only you do (71 RS3). */
	"comments.resolve": { params: Type.Object({ ref: ContainerRef, ids: Type.Array(Type.String()), resolved: Type.Boolean() }), result: Type.Object({}) },
	"comments.delete": { params: Type.Object({ ref: ContainerRef, id: Type.String() }), result: Type.Object({}) },
	/** The Library (docs/spec/35 §4): everything not removed, newest first, and the pins in their order. */
	"library.list": { params: Type.Object({}), result: Type.Object({ items: Type.Array(LibraryItem), pins: Type.Array(Type.String()), removed: Type.Array(LibraryItem, { description: "What you removed, to put back" }) }) },
	/** Put back an item you removed. */
	"library.restore": { params: Type.Object({ id: Type.String() }), result: Type.Object({}) },
	/** Save… on a visual's card wrote it here: the visual has a file now (same item, conversation and pin). */
	"library.saved": { params: Type.Object({ callId: Type.String(), path: Type.String() }), result: Type.Object({ item: Type.Optional(LibraryItem) }) },
	/** Pin puts it on the shelf and under Library in the sidebar (first); unpin takes it off. */
	"library.pin": { params: Type.Object({ id: Type.String(), pinned: Type.Boolean() }), result: Type.Object({}) },
	/** The pins in a new order. */
	"library.reorder": { params: Type.Object({ ids: Type.Array(Type.String()) }), result: Type.Object({}) },
	/** Remove from Library: hidden from then on; the file isn't touched. */
	"library.remove": { params: Type.Object({ id: Type.String() }), result: Type.Object({}) },
	/** Add to Library: any file, by hand. */
	"library.add": { params: Type.Object({ path: Type.String() }), result: Type.Object({ item: LibraryItem }) },
	/** A visual in the Library: its title and HTML, to draw its picture and show it large. */
	"library.visual": { params: Type.Object({ id: Type.String() }), result: Type.Object({ title: Type.String(), html: Type.String() }) },
	/** An app (docs/spec/35 §14): its page, sources and data, its files read again; watched until apps.close. */
	"apps.open": { params: Type.Object({ path: Type.String() }), result: Type.Object({ app: AppView }) },
	/** Reads every source now. */
	"apps.refresh": { params: Type.Object({ path: Type.String() }), result: Type.Object({ app: AppView }) },
	"apps.close": { params: Type.Object({ path: Type.String() }), result: Type.Object({}) },
	/** Allows the sources the manifest lists now. */
	"apps.allow": { params: Type.Object({ path: Type.String() }), result: Type.Object({ app: AppView }) },
	/** Stop reading: the app's sources aren't allowed any more, and what it read from calendars is forgotten (docs/spec/35 §16). */
	"apps.revoke": { params: Type.Object({ path: Type.String() }), result: Type.Object({ app: AppView }) },
	/** The conversation about an app (docs/spec/35 §15), made the first time. */
	"apps.conversation": { params: Type.Object({ path: Type.String() }), result: Type.Object({ ref: ContainerRef }) },
	/** Reads the app's sources on a timer too, or stops (null): an automation with no model, listed in Automations (docs/spec/35 §3.3). */
	"apps.schedule": { params: Type.Object({ path: Type.String(), every: Type.Union([AppEvery, Type.Null()]) }), result: Type.Object({ app: AppView }) },
	/** Undo the conversation's latest change to the page; its data files stay as they are. CONFLICT when the page changed outside Piopio since, unless `force`. */
	"apps.undo": { params: Type.Object({ path: Type.String(), force: Type.Optional(Type.Boolean()) }), result: Type.Object({ app: AppView }) },
	/** Locate…: where a missing file is now. */
	"library.relocate": { params: Type.Object({ id: Type.String(), path: Type.String() }), result: Type.Object({ item: LibraryItem }) },
	/** Runs: schedules, heartbeat, reminders, triggers and manual runs, newest first (06 §6, Runs tab). Open one with `conversationId: "run:<id>"`. */
	"agents.runs": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({
			runs: Type.Array(
				Type.Object({
					id: Type.String(),
					kind: literals("schedule", "heartbeat", "reminder", "trigger", "manual", "automation"),
					source: Type.String(),
					prompt: Type.String(),
					firedAt: Type.String(),
					status: literals("running", "done", "failed", "skipped"),
					summary: Type.Optional(Type.String()),
					sent: Type.Integer(),
					costUsd: Type.Optional(Type.Number()),
				}),
			),
			/** Messages held by quiet hours or the daily limit. */
			outbox: Type.Array(Type.Object({ id: Type.String(), to: Type.String(), text: Type.String(), notBefore: Type.String(), reason: literals("quiet", "limit", "paused") })),
			/** The schedules and reminders, with their next time. */
			upcoming: Type.Array(Type.Object({ id: Type.String(), kind: literals("schedule", "heartbeat", "reminder", "watch"), label: Type.String(), next: Type.Optional(Type.String()), cron: Type.Optional(Type.String({ description: "A repeating one's cron" })) })),
		}),
	},
	/** Run now: a schedule from the definition (its prompt), or any prompt. */
	"agents.runNow": {
		params: Type.Object({ ref: ContainerRef, scheduleId: Type.Optional(Type.String()), prompt: Type.Optional(Type.String()), trial: Type.Optional(Type.Boolean({ description: "A trial run right after it's set up (docs/spec/21 D4)" })) }),
		result: Type.Object({ runId: Type.String() }),
	},
	/** The agent's webhook triggers, with the local URLs to call (HMAC-signed path). */
	"agents.triggers": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({ triggers: Type.Array(Type.Object({ id: Type.String(), url: Type.String() })) }),
	},
	/** Answers an approval: approve (as asked, or with `args`), or deny; `always` stops asking for this kind of call. */
	"agents.decide": {
		params: Type.Object({ ref: ContainerRef, approvalId: Type.String(), approve: Type.Boolean(), args: Type.Optional(Type.Unknown()), ask: Type.Optional(ApprovalAsk), always: Type.Optional(Type.Boolean()), reason: Type.Optional(Type.String()) }),
		result: Type.Object({ status: ApprovalStatus }),
	},
	/** Reverses a change a result card shows (within 24 hours). */
	"agents.undo": {
		params: Type.Object({ ref: ContainerRef, undoId: Type.String() }),
		result: Type.Object({}),
	},
	/** The kill switch (AS4): paused, the agent runs nothing and sends nothing until it's resumed. */
	"agents.pause": {
		params: Type.Object({ ref: ContainerRef, paused: Type.Boolean() }),
		result: Type.Object({}),
	},
	/** The Inbox across agents, newest first (06 §12, docs/design 4d). `count` is what waits for you. */
	"inbox.list": {
		params: Type.Object({}),
		result: Type.Object({
			count: Type.Integer(),
			items: Type.Array(
				Type.Object({
					id: Type.String(),
					agent: ContainerRef,
					agentName: Type.String(),
					avatar: Type.Optional(Type.String()),
					/** `problem`: an unattended run reported something wrong with its task or setup (`report_problem`, roadmap HL2). */
					kind: literals("approval", "message", "run_failed", "budget", "paused", "problem"),
					at: Type.String(),
					title: Type.String(),
					body: Type.String(),
					needsYou: Type.Boolean(),
					read: Type.Boolean(),
					/** The conversation it's about, to open (`person:<id>` or `run:<id>`). */
					conversationId: Type.Optional(Type.String()),
					approval: Type.Optional(ApprovalItem),
				}),
			),
		}),
	},
	/**
	 * The Watchdog's notes about your conversations (docs/spec/17 §4): stuck, repeating itself, in Needs you until dismissed
	 * or the conversation moves on; and `reported`, a problem the run itself reported (`report_problem`, roadmap HL2), until
	 * dismissed.
	 */
	"watchdog.list": {
		params: Type.Object({}),
		result: Type.Object({ notes: Type.Array(Type.Object({ id: Type.String(), ref: ContainerRef, title: Type.String(), rule: literals("silent", "looping", "waiting", "reported"), text: Type.String(), at: Type.String() })) }),
	},
	"watchdog.dismiss": { params: Type.Object({ id: Type.String() }), result: Type.Object({}) },
	"inbox.read": {
		params: Type.Object({ items: Type.Array(Type.Object({ agentId: Type.String(), id: Type.String() })) }),
		result: Type.Object({}),
	},
	/**
	 * Where an agent runs (docs/spec/30 §3.2, K1): up to your cloud, or back to this Mac. Its definition, instructions,
	 * memory, time automations and reminders move; `lines` says what moved and what couldn't (events need the Mac).
	 */
	"agents.move": {
		params: Type.Object({ ref: ContainerRef, to: literals("cloud", "local") }),
		result: Type.Object({ lines: Type.Array(Type.String()) }),
	},
	/**
	 * Before `agents.move` (docs/spec/30 §3.2): what the agent depends on and how each part fares where it's going, so
	 * the question says it before anything moves. Up: its memory, model, automations, channels, the web, connected
	 * apps, Apple apps, browser, files and computer use. Back: what comes back with it.
	 */
	"agents.moveReview": {
		params: Type.Object({ ref: ContainerRef, to: literals("cloud", "local") }),
		result: Type.Object({ checks: Type.Array(MoveCheck) }),
	},
	/** The cloud engine (docs/spec/30 K1): the Mac's engine sends an agent up as data, with no Worker redeploy. */
	"agents.deploy": {
		params: Type.Object({
			ref: ContainerRef,
			definition: Type.Unknown(),
			instructions: Type.String(),
			memory: Type.Optional(Type.Array(CloudMemory)),
			reminders: Type.Optional(Type.Array(Type.Unknown())),
			telegram: Type.Optional(Type.Object({ token: Type.String() })),
			/** Its Slack app's two keys. */
			slack: Type.Optional(Type.Object({ bot: Type.String(), app: Type.String(), /** How far it was read: what comes on the way isn't lost. */ cursor: Type.Optional(Type.String()) })),
			/** The revision the Mac's copy is from: refused (CONFLICT) when the agent changed itself up there since. */
			baseRevision: Type.Optional(Type.Integer()),
		}),
		result: Type.Object({ deployedAt: Type.String(), lines: Type.Array(Type.String()), revision: Type.Optional(Type.Integer()) }),
	},
	/**
	 * A Piopio Server (docs/spec/33 §6.1): the Mac gives it the keys its agents use (a model provider's), at pairing and on
	 * Update, so they never drift from the Mac's. Only names it may hold: a model provider's key. A null value removes one.
	 */
	"server.secrets": {
		params: Type.Object({ secrets: Type.Array(Type.Object({ name: Type.String(), value: Type.Union([Type.String(), Type.Null()]) })) }),
		result: Type.Object({ names: Type.Array(Type.String()) }),
	},
	/** On a server, Private only (docs/spec/33 §5): `join` the tailnet (its address), then `close` the public door; `open` again. */
	"server.private": { params: Type.Object({ step: literals("join", "close", "open"), authKey: Type.Optional(Type.String()) }), result: Type.Object({ address: Type.Optional(Type.String()) }) },
	/** The cloud engine: the definition as it is up there, with the change that made it (the agent's own, or the Mac's). */
	"agents.definition": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({ definition: Type.Unknown(), instructions: Type.String(), revision: Type.Integer(), changedBy: literals("mac", "cloud"), message: Type.Optional(Type.String()) }),
	},
	/** The cloud engine: everything an agent has, to bring it back to the Mac (read only; `agents.retire` ends it there). */
	"agents.export": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({
			definition: Type.Unknown(),
			instructions: Type.String(),
			memory: Type.Array(CloudMemory),
			reminders: Type.Array(Type.Unknown()),
			telegram: Type.Optional(Type.Object({ token: Type.String() })),
			/** Its Slack app's two keys. */
			slack: Type.Optional(Type.Object({ bot: Type.String(), app: Type.String(), cursor: Type.Optional(Type.String()) })),
			/** Each person's conversation there; a Worker from before 2026-12-14 sends none (the Mac keeps it as text). */
			conversations: Type.Optional(Type.Array(CarriedConversation)),
		}),
	},
	/** The cloud engine: paused, this month's spend and budget, Inbox items waiting, and what fires next (the catalog's `agent.status`). */
	"agents.status": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({
			paused: Type.Boolean(),
			spendUsd: Type.Number(),
			budgetUsd: Type.Optional(Type.Number()),
			inbox: Type.Number(),
			nextRun: Type.Optional(Type.String()),
			/** A cloud agent's definition revision: newer than the Mac's copy when it changed itself up there. */
			definitionRevision: Type.Optional(Type.Integer()),
		}),
	},
	/** The cloud engine: the agent stops there and its data is deleted (after `agents.export` was saved on the Mac). */
	"agents.retire": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({}) },
	/** Your cloud (Settings › This Mac & cloud, docs/spec/30 K1): connected or not, and what's up there. */
	"cloud.status": { params: Type.Object({}), result: CloudStatus },
	/**
	 * Connect with a Cloudflare API token: Piopio deploys its Worker to your account, makes the owner token itself and
	 * gives it your OpenRouter key. With several accounts and no `accountId`, it returns `accounts` to pick from.
	 */
	/**
	 * Without `apiToken`: with the sign-in `cloud.signIn` made (docs/spec/30 §3.3), as the token it stands for. Several
	 * accounts and none picked: they come back to choose from.
	 */
	"cloud.setup": {
		params: Type.Object({ apiToken: Type.Optional(Type.String()), accountId: Type.Optional(Type.String()) }),
		result: Type.Object({ status: Type.Optional(CloudStatus), accounts: Type.Optional(Type.Array(Type.Object({ id: Type.String(), name: Type.String() }))) }),
	},
	/** The Worker again from this Piopio, with your current OpenRouter key (a cloud Piopio deployed itself). */
	"cloud.update": { params: Type.Object({}), result: CloudStatus },
	/**
	 * Your own server's data to a file on this Mac (docs/spec/33 §18), encrypted here with `password` (at least 8
	 * characters; it never leaves the Mac). The server pauses while it's copied, then restarts.
	 */
	"cloud.backup": { params: Type.Object({ path: Type.String(), password: Type.String() }), result: Type.Object({ path: Type.String(), bytes: Type.Integer() }) },
	/** Your own server's data from such a file: what it had is kept aside there; it stays paired, with its keys. */
	"cloud.restore": { params: Type.Object({ path: Type.String(), password: Type.String() }), result: CloudStatus },
	/**
	 * Live View (docs/spec/30 §4.2, 33 §19): the browser of a conversation away from this Mac (an agent in your cloud or
	 * on your server, a chat or Build session on your server), streamed as `browser.liveFrame` notifications to this
	 * client until `browser.liveStop` (or `browser.liveEnded`). With no tab yet, a blank one in its profile.
	 */
	"browser.liveStart": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({ liveId: Type.String(), url: Type.Optional(Type.String()) }) },
	/** What you do in a Live View: positions are fractions of the frame; `problem` when it wasn't done (an address refused). */
	"browser.liveInput": { params: Type.Object({ liveId: Type.String(), event: LiveInput }), result: Type.Object({ problem: Type.Optional(Type.String()) }) },
	"browser.liveStop": { params: Type.Object({ liveId: Type.String() }), result: Type.Object({}) },
	/** Connects to a Worker already deployed: its address and owner token (checked before anything is saved). */
	"cloud.connect": { params: Type.Object({ url: Type.String(), token: Type.String() }), result: CloudStatus },
	/** Whether this Piopio can sign in to Cloudflare in the browser (its OAuth client is registered). */
	"cloud.signInOffered": { params: Type.Object({}), result: Type.Object({ offered: Type.Boolean() }) },
	/**
	 * Sign in to Cloudflare in the browser (docs/spec/30 §3.3): answers once you've allowed Piopio there (the page to open
	 * comes as `cloud.auth`), with the accounts it can reach; its tokens stay in the Keychain for `cloud.setup`.
	 */
	"cloud.signIn": { params: Type.Object({}), result: Type.Object({ accounts: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })) }) },
	"cloud.cancelSignIn": { params: Type.Object({}), result: Type.Object({}) },
	/** The last setup of your cloud, going or ended without being dismissed (`cloud.operation` says each change). */
	"cloud.operation": { params: Type.Object({}), result: Type.Object({ operation: Type.Optional(CloudOperation) }) },
	/** Stops the setup going on: what it made so far is taken away where it can be (a rented machine is deleted). */
	"cloud.cancel": { params: Type.Object({}), result: Type.Object({}) },
	/** Forgets an ended setup (done, failed, cancelled or interrupted) once you've read it. Not with something left. */
	"cloud.dismiss": { params: Type.Object({}), result: Type.Object({}) },
	/** Takes away what an ended setup left (`left`): deletes the rented machine, or uninstalls over SSH; says if it can't. */
	"cloud.removeLeft": { params: Type.Object({}), result: Type.Object({}) },
	/**
	 * Pairs with a Piopio Server (docs/spec/33 §4.2): its address and the code it printed. The server gives this Mac its
	 * owner token for the code (once); a certificate no authority signed is pinned; this Mac's model key goes to it.
	 */
	"cloud.pair": { params: Type.Object({ url: Type.String(), code: Type.String() }), result: CloudStatus },
	/** Rent one (docs/spec/33 §4.1): the sizes and places a provider token can rent, with their monthly price, and the recommended one. */
	"cloud.rentOptions": {
		params: Type.Object({ provider: literals("hetzner"), apiToken: Type.String() }),
		result: Type.Object({
			options: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), cores: Type.Number(), memoryGB: Type.Number(), diskGB: Type.Number(), monthlyEur: Type.Optional(Type.Number()), locations: Type.Array(Type.String()) })),
			recommended: Type.Optional(Type.Object({ serverType: Type.String(), location: Type.String() })),
			locations: Type.Array(Type.Object({ id: Type.String(), label: Type.String() })),
		}),
	},
	/**
	 * Rents a server and pairs with it (docs/spec/33 §4.1): about three minutes. A machine that doesn't come up is
	 * deleted again, so nothing is billed for it.
	 */
	"cloud.rent": { params: Type.Object({ provider: literals("hetzner"), apiToken: Type.String(), serverType: Type.String(), location: Type.String() }), result: CloudStatus },
	/**
	 * The one command that starts a server by hand (docs/spec/33 §4 path C), for the address the Mac will reach it at:
	 * this Piopio's image and version, ready to paste, nothing to edit.
	 */
	"cloud.serverCommand": {
		params: Type.Object({ address: Type.String() }),
		result: Type.Object({ command: Type.String() }),
	},
	/**
	 * Over SSH, step 1 (docs/spec/33 §4 path B): signs in to `address` (user@host, or an alias in your SSH config) with
	 * your SSH keys and says what installing would do (`notes`), whether Docker must be installed first (ask the user),
	 * or why it can't (`problem`).
	 */
	"cloud.sshCheck": {
		params: Type.Object({ address: Type.String() }),
		result: Type.Object({ name: Type.String(), system: Type.Optional(literals("linux", "mac")), arch: Type.String(), ready: Type.Boolean(), needsDocker: Type.Boolean(), problem: Type.Optional(Type.String()), notes: Type.Array(Type.String()) }),
	},
	/**
	 * Over SSH, step 2: installs a Piopio Server there (Docker's image on Linux, natively with a launch agent on a Mac)
	 * with a code this Mac made, and pairs with it on `port` (default 8443). `installDocker` only after the user said yes.
	 */
	"cloud.sshInstall": { params: Type.Object({ address: Type.String(), port: Type.Optional(Type.Number()), installDocker: Type.Optional(Type.Boolean()) }), result: CloudStatus },
	/** Deletes the server Piopio rented (the bill stops) or uninstalls the one it installed over SSH, and forgets it. Refused while agents or conversations are there. */
	"cloud.remove": { params: Type.Object({}), result: Type.Object({}) },
	/**
	 * Private only (docs/spec/33 §5): your server joins your tailnet (Tailscale; `authKey` when it isn't on one yet),
	 * this Mac checks it reaches it there, then the server closes its public door (and a rented one's firewall opens
	 * nothing). `on: false` opens it again.
	 */
	"cloud.private": { params: Type.Object({ on: Type.Boolean(), authKey: Type.Optional(Type.String()) }), result: CloudStatus },
	/** Your server's own GitHub sign-in (docs/spec/33 PS3), for Build sessions there: as `github.status`, on the server. */
	"cloud.githubStatus": { params: Type.Object({}), result: GitHubStatus },
	/** Signs your server in to GitHub by device code; the steps arrive as `github.auth` notifications, as on the Mac. */
	"cloud.githubSignIn": { params: Type.Object({}), result: Type.Object({ loginId: Type.String() }) },
	"cloud.githubCancelSignIn": { params: Type.Object({ loginId: Type.String() }), result: Type.Object({}) },
	"cloud.githubSignOut": { params: Type.Object({}), result: Type.Object({}) },
	/**
	 * Forgets the cloud on this Mac. Refused while agents or conversations are there (bring them back first). `CONFLICT`:
	 * they are, but it doesn't answer, so they can't come back; the message says what's lost, and `leaveBehind`
	 * disconnects all the same. One that answers refuses with it too.
	 */
	"cloud.disconnect": { params: Type.Object({ leaveBehind: Type.Optional(Type.Boolean()) }), result: Type.Object({}) },
	/** The agent's memory: its provider and partitions, each a bank (06 §8). */
	"agents.memory": {
		params: Type.Object({ ref: ContainerRef }),
		result: Type.Object({ provider: Type.String(), partitions: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), bank: Type.String() })) }),
	},
	/** Its kept files (06 §14): what it has, newest first. */
	"agents.files": { params: Type.Object({ ref: ContainerRef }), result: Type.Object({ files: Type.Array(AgentFile), folder: Type.String() }) },
	/** Files added from the app (Files › Add…), kept as a sent one is. */
	"agents.files.add": { params: Type.Object({ ref: ContainerRef, attachments: Type.Array(Attachment) }), result: Type.Object({ files: Type.Array(AgentFile) }) },
	/** What a file is, or a new name. */
	"agents.files.note": { params: Type.Object({ ref: ContainerRef, name: Type.String(), note: Type.Optional(Type.String()), rename: Type.Optional(Type.String()) }), result: AgentFile },
	"agents.files.delete": { params: Type.Object({ ref: ContainerRef, name: Type.String() }), result: Type.Object({}) },
	/** A memory provider's records (the memory views). */
	"memory.list": {
		params: Type.Object({
			provider: Type.String(),
			bank: Type.String(),
			cursor: Type.Optional(Type.String()),
			kinds: Type.Optional(Type.Array(Type.String())),
			/** Replaced and ended facts too (the history of learned facts, M2). */
			includeEnded: Type.Optional(Type.Boolean()),
			/** Search instead of listing: the best matches, current records only. */
			query: Type.Optional(Type.String()),
		}),
		result: Type.Object({
			records: Type.Array(
				Type.Object({
					id: Type.String(),
					text: Type.String(),
					kind: Type.String(),
					createdBy: Type.String(),
					at: Type.String(),
					pinned: Type.Optional(Type.Boolean()),
					source: Type.Optional(Type.Object({ ref: Type.Optional(Type.String()), itemId: Type.Optional(Type.String()), title: Type.Optional(Type.String()) })),
					replaces: Type.Optional(Type.String()),
					replacedBy: Type.Optional(Type.String()),
					endedAt: Type.Optional(Type.String()),
				}),
			),
			cursor: Type.Optional(Type.String()),
			limited: Type.Boolean(),
		}),
	},
	/** A fact written by you; with `replaces`, it updates that fact and keeps it as history. */
	"memory.add": { params: Type.Object({ provider: Type.String(), bank: Type.String(), text: Type.String(), replaces: Type.Optional(Type.String()) }), result: Type.Object({}) },
	"memory.forget": { params: Type.Object({ provider: Type.String(), bank: Type.String(), id: Type.String() }), result: Type.Object({}) },
	"memory.update": { params: Type.Object({ provider: Type.String(), bank: Type.String(), id: Type.String(), text: Type.Optional(Type.String()), pinned: Type.Optional(Type.Boolean()) }), result: Type.Object({}) },
	/** Forgets a project. Its session files stay where pi keeps them. */
	"projects.remove": {
		params: Type.Object({ id: Type.String() }),
		result: Type.Object({}),
	},
	/**
	 * A project's coordinator (docs/spec/61), one per project: a conversation that starts threads for what you ask and
	 * follows them. `remove` makes it and its threads ordinary conversations: working ones go on, queued ones go
	 * (`unstarted`), and its record is deleted. `get`: that record.
	 */
	"projects.coordinator.add": {
		/** `model`: the one it starts on; a coding agent's, or none, takes one of Piopio's own agent's. */
		params: Type.Object({ project: Type.String(), model: Type.Optional(ModelRef), askFirst: Type.Optional(Type.Boolean()) }),
		result: Type.Object({ ref: ContainerRef }),
	},
	/** `askFirst`: a thread waits for your Start on a card instead of starting. */
	"projects.coordinator.configure": {
		params: Type.Object({ project: Type.String(), askFirst: Type.Optional(Type.Boolean()) }),
		result: Type.Object({}),
	},
	"projects.coordinator.remove": {
		params: Type.Object({ project: Type.String() }),
		result: Type.Object({ unstarted: Type.Integer() }),
	},
	/**
	 * Moves a conversation of the project into its coordinator, as a thread whose request is your first message there,
	 * or a thread out of it, an ordinary conversation again (docs/spec/61 CO-2). The coordinator isn't woken: its next
	 * turn's record says so.
	 */
	"projects.coordinator.moveIn": {
		params: Type.Object({ project: Type.String(), ref: ContainerRef }),
		result: Type.Object({}),
	},
	"projects.coordinator.moveOut": {
		params: Type.Object({ project: Type.String(), ref: ContainerRef }),
		result: Type.Object({}),
	},
	"projects.coordinator.get": {
		params: Type.Object({ project: Type.String() }),
		result: Type.Object({ ref: ContainerRef, askFirst: Type.Boolean(), requests: Type.Array(CoordinatorRequest) }),
	},
	/** The client changed a secret (e.g. a new API key): drop cached copies. */
	"secrets.changed": {
		params: Type.Object({ name: Type.String() }),
		result: Type.Object({}),
	},
} satisfies Record<string, { params: TSchema; result: TSchema }>;

export type MethodName = keyof typeof methods;

/**
 * How long a client waits for an answer, so an engine that's stuck doesn't leave a call (and the screen behind it)
 * waiting for good. The methods that do their work before answering (an install, a clone, a deploy, the network) get
 * the long limit; a sign-in answers at once and goes on in the background, so it isn't one of them. The Mac app's
 * EngineClient uses these (ProtocolContractTests checks it against protocol.schema.json), and the engine logs a call
 * outside the list that took more than half the short limit: if it's slow by nature, it belongs here.
 */
export const CALL_TIMEOUT_MS = 60_000;
export const SLOW_CALL_TIMEOUT_MS = 30 * 60_000;
export const SLOW_METHODS = [
	"sessions.moveToCloud",
	"sessions.moveToMac",
	"sessions.moveReview",
	"cloud.private",
	"server.private",
	"sessions.adopt",
	"factories.activate",
	"factories.intake",
	"factories.intake.pick",
	"factories.lightsOut",
	"factories.update",
	"factories.move",
	"factories.move.review",
	"factories.preview",
	"factories.scenarios.try",
	"factories.scenarios.write",
	"factories.boards",
	"factories.tracker",
	"factories.trial",
	"factories.startHere",
	"sessions.adoptBuild",
	"sessions.startOnCloud",
	"sessions.startFromRepo",
	"sessions.pack",
	"agents.deploy",
	"agents.export",
	"agents.retire",
	"agents.runNow",
	"apps.refresh",
	"automations.run",
	"channels.slackSignIn",
	"channels.slackCode",
	"channels.slackSignOut",
	"channels.slackMake",
	"channels.slackKeys",
	"cloud.connect",
	"cloud.disconnect",
	"cloud.pair",
	"cloud.rent",
	"cloud.removeLeft",
	"cloud.signIn",
	"cloud.sshCheck",
	"cloud.sshInstall",
	"cloud.remove",
	"cloud.setup",
	"cloud.update",
	"cloud.backup",
	"cloud.restore",
	"endpoints.check",
	"endpoints.detect",
	"git.commit",
	"git.sync",
	"github.clone",
	"github.issues",
	"github.repos",
	"sessions.fromIssue",
	"mcp.probe",
	"memory.export",
	"models.ping",
	"onboarding.facts",
	"onboarding.scan",
	// Waits for your answer on the consent sheet the first time.
	"outside.local",
	"packages.install",
	"packages.preview",
	"packages.update",
	"providers.models",
	"providers.verifyKey",
	"sessions.export",
	"stats.export",
] as const satisfies readonly MethodName[];
export type Params<M extends MethodName> = Static<(typeof methods)[M]["params"]>;
export type Result<M extends MethodName> = Static<(typeof methods)[M]["result"]>;

// ── Reverse requests (engine → client) ──────────────────────────────────────

export const reverseMethods = {
	/**
	 * A client wants to use Piopio from outside (docs/spec/41 §6.1): the app asks you on a sheet, never the web page.
	 * `redirect` is where its sign-in returns (a host, or an app's scheme); `requested`, the level it asks for. Only for
	 * clients offering `app.consent`. A sign-in to your server or Worker (41 MS3) comes to this Mac through the Mac Bridge.
	 */
	"app.consent": {
		params: Type.Object({
			client: Type.String(),
			redirect: Type.String(),
			requested: OutsideAccess,
			projects: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })),
			agents: Type.Optional(Type.Array(Type.Object({ id: Type.String(), name: Type.String() }))),
			/** Whose MCP server it signs in to (41 MS3): this Mac (default), your own server, or your Cloudflare Worker. */
			where: Type.Optional(literals("mac", "server", "worker")),
		}),
		result: Type.Object({ decision: literals("allow", "deny"), scope: Type.Optional(OutsideScope) }),
	},
	"secrets.get": {
		params: Type.Object({ name: Type.String(), purpose: Type.String() }),
		result: Type.Object({ value: Type.Union([Type.String(), Type.Null()]) }),
	},
	/** Stores a secret in the client's Keychain (provider sign-ins, refreshed tokens). Only for clients offering `secrets.set`. */
	"secrets.set": {
		params: Type.Object({ name: Type.String(), value: Type.String() }),
		result: Type.Object({}),
	},
	"secrets.delete": {
		params: Type.Object({ name: Type.String() }),
		result: Type.Object({}),
	},
	/**
	 * A tool only the Mac app can run with the user's permissions: Apple apps for agents (06-agents §4.1), the browser
	 * for conversations and Build (22-browser §8). The app checks `groups` (and `shortcuts`) again. `agent` asks for an
	 * agent; `ref` for a conversation or Build session (the browser keeps tabs per `ref`). `undo` is the call that
	 * reverses a change (§4.2); `images` are screenshots the model sees.
	 */
	"app.tool": {
		params: Type.Object({
			name: Type.String(),
			args: Type.Unknown(),
			agent: Type.Optional(Type.Object({ id: Type.String(), name: Type.String() })),
			ref: Type.Optional(ContainerRef),
			/** Browser: the sites (registrable domains) the model may act on now (22 §4.1). */
			sites: Type.Optional(Type.Array(Type.String())),
			/**
			 * Browser, a Build session in a project (22 §6): the project preview. `profile` names the project's own empty
			 * profile (its folder); `local` the local addresses ("localhost:5173") its pages may open.
			 */
			preview: Type.Optional(Type.Object({ profile: Type.String(), local: Type.Array(Type.String()) })),
			/**
			 * Browser, an agent (22 §7, W3): the profile its tabs use, `agent:<id>` for its own empty one. Unset: your
			 * profile, with your sign-ins.
			 */
			profile: Type.Optional(Type.String()),
			/**
			 * Computer use (23 §4.2, 48): the levels this call may use, by bundle id (the engine's grants, with terminals and
			 * browsers already capped), the apps it must never touch, and `approved`, an app the user just allowed for this
			 * one call (This time, an action in an "ask" app, or the pointer). The app refuses anything else and answers
			 * `needsApp`.
			 */
			computer: Type.Optional(Type.Object({ apps: Type.Array(Type.Object({ id: Type.String(), level: ComputerLevel })), never: Type.Array(Type.String()), approved: Type.Optional(Type.String()) })),
			groups: Type.Array(Type.String()),
			shortcuts: Type.Array(Type.String()),
		}),
		result: Type.Object({
			ok: Type.Boolean(),
			/** What the model reads. */
			output: Type.String(),
			images: Type.Optional(Type.Array(Type.Object({ mimeType: Type.String(), data: Type.String() }))),
			/** Browser: nothing was done; acting needs the user's permission for this site first. */
			needsSite: Type.Optional(Type.String()),
			/**
			 * Computer use: nothing was done; the app named needs the user first. `see` or `use`: a grant; `each`: this action
			 * (the app is at "ask"); `full`: the real pointer for this step; `away`: the Mac is locked (23 CU1: nobody's
			 * there to watch), so an agent waits for the owner.
			 */
			needsApp: Type.Optional(
				Type.Object({
					id: Type.String(),
					name: Type.String(),
					need: literals("see", "use", "each", "full", "away"),
					/** The action in words, for the question ("press “Delete 212 Items” in a sheet"). */
					detail: Type.Optional(Type.String()),
				}),
			),
			card: Type.Optional(Type.Object({ kind: literals("reminder", "event", "contact", "note", "music", "shortcut"), title: Type.String(), detail: Type.Optional(Type.String()) })),
			undo: Type.Optional(Type.Object({ name: Type.String(), args: Type.Unknown(), title: Type.String() })),
		}),
	},
} satisfies Record<string, { params: TSchema; result: TSchema }>;

export type ReverseMethodName = keyof typeof reverseMethods;
export type ReverseParams<M extends ReverseMethodName> = Static<(typeof reverseMethods)[M]["params"]>;
export type ReverseResult<M extends ReverseMethodName> = Static<(typeof reverseMethods)[M]["result"]>;

// ── Notifications (engine → client) ─────────────────────────────────────────

export const notifications = {
	...factoryNotifications,
	...decisionNotifications,
	...phoneNotifications,
	...channelNotifications,
	"session.events": SessionEventsNotification,
	"catalog.changed": CatalogChanged,
	/** A conversation started, stopped or began waiting on you (`sessions.live`'s changes). */
	"session.live": Type.Object({ ref: ContainerRef, status: SessionStatus }),
	"projects.changed": ProjectsChanged,
	/** A session needs you (it's waiting on a prompt) or told you something (notify_user). Sent to every client. */
	"session.attention": Type.Object({ ref: ContainerRef, title: Type.String(), kind: literals("waiting", "notify"), message: Type.String() }),
	/** The Watchdog's notes changed (docs/spec/17 §4): list them again. */
	"watchdog.changed": Type.Object({}),
	/** Piopio's monthly budget changed level or held a run (34 OV3): read `stats.budgets` again. `notify`: say it once (80%, 100%). */
	"budget.changed": Type.Object({ notify: Type.Optional(Type.String()) }),
	/** The Inbox changed; `count` is what waits for you (badges). `approval` is set when an agent asks (notifications). */
	/** A step of a provider sign-in started with `providers.login`. */
	"providers.auth": Type.Object({ loginId: Type.String(), provider: Type.String(), event: ProviderAuthEvent }),
	/** A step of signing in to an app started with `connectors.connect`. */
	"connectors.auth": Type.Object({ loginId: Type.String(), connector: Type.String(), event: ProviderAuthEvent }),
	/** A step of signing in to Cloudflare (`cloud.signIn`): the page to open, or where it is. */
	"cloud.auth": Type.Object({ event: ProviderAuthEvent }),
	/** Setting up your cloud moved on (a step, its end): the operation as it is now. */
	"cloud.operation": Type.Object({ operation: CloudOperation }),
	/** A step of signing in with GitHub started with `github.signIn`. */
	"github.auth": Type.Object({ loginId: Type.String(), event: ProviderAuthEvent }),
	/** A frame of a Live View (`browser.liveStart`): a JPEG, base64, and the page's size in CSS pixels. */
	"browser.liveFrame": Type.Object({ liveId: Type.String(), data: Type.String(), width: Type.Number(), height: Type.Number(), url: Type.Optional(Type.String()) }),
	/** A Live View ended there (the browser closed, the cloud went away). */
	"browser.liveEnded": Type.Object({ liveId: Type.String(), reason: Type.Optional(Type.String()) }),
	/** Connected apps changed (accounts, settings, needs sign-in): list them again. */
	"connectors.changed": Type.Object({}),
	/** Providers or their models changed (connected, disconnected, needs attention): list them again. */
	"providers.changed": Type.Object({}),
	/** What a coding agent says of its plan changed (docs/spec/67): its `ProviderInfo.agent.plan` as it is now. */
	"providers.plan": Type.Object({ provider: Type.String(), plan: AgentPlan }),
	/** One source of an `onboarding.scan`, as soon as it answered (docs/spec/54 §4.1); `problem` when it didn't. */
	"onboarding.found": Type.Object({
		scanId: Type.String(),
		source: OnboardingSource,
		agents: Type.Optional(Type.Array(ProviderInfo)),
		providers: Type.Optional(Type.Array(ProviderInfo)),
		local: Type.Optional(Type.Array(LocalServerFound)),
		github: Type.Optional(GitHubStatus),
		problem: Type.Optional(Type.String()),
	}),
	/** An automation or one of its runs changed (docs/spec/27): list them again. */
	"automations.changed": Type.Object({}),
	/** The Library changed (docs/spec/35): list it again. */
	"library.changed": Type.Object({}),
	/** A conversation's comments changed (sent, answered, resolved; docs/spec/71): `comments.list` again. */
	"comments.changed": Type.Object({ ref: ContainerRef }),
	/** An open app's new data, after one of its files changed. */
	"apps.data": Type.Object({ app: AppView }),
	"inbox.changed": Type.Object({ count: Type.Integer(), approval: Type.Optional(Type.Object({ agent: ContainerRef, agentName: Type.String(), approvalId: Type.String(), title: Type.String() })) }),
} satisfies Record<string, TSchema>;

// ── JSON-RPC envelope ───────────────────────────────────────────────────────

export type JsonRpcId = string | number;
export type JsonRpcRequest = { jsonrpc: "2.0"; id: JsonRpcId; method: string; params?: unknown };
export type JsonRpcNotification = { jsonrpc: "2.0"; method: string; params?: unknown };
export type JsonRpcResponse =
	| { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
	| { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: { code: ErrorCode } } };
export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

/** Secret names the engine may request. */
export const SECRET_OPENROUTER = "provider.openrouter.apiKey";
