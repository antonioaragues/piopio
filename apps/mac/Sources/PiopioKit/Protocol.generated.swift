// Generated from the engine's protocol (packages/protocol/src/index.ts) by packages/protocol/src/swift.ts.
// Don't edit: run `corepack pnpm schema` from the repository root. Helpers go in Protocol.swift.
// See docs/spec/03-engine-protocol.md, "Swift types".

import Foundation

/// A field that may be absent, null or a value: absent leaves it as it is, null clears it.
public enum Nullable<Wrapped: Codable & Sendable & Hashable>: Codable, Sendable, Hashable {
    case null
    case value(Wrapped)
    public init(_ value: Wrapped?) { self = value.map(Nullable.value) ?? .null }
    public var value: Wrapped? { if case .value(let v) = self { v } else { nil } }
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        self = c.decodeNil() ? .null : .value(try c.decode(Wrapped.self))
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self { case .null: try c.encodeNil(); case .value(let v): try c.encode(v) }
    }
}

/// The params of `aboutMe.change`.
/// Adds and removes facts, as one change you made. The result is what did change: a fact already there isn't added.
public struct AboutMeChangeParams: Codable, Sendable, Hashable {
    public var add: [String]
    public var remove: [String]
    public init(add: [String], remove: [String]) { self.add = add; self.remove = remove }
}

/// The result of `aboutMe.change`.
/// Adds and removes facts, as one change you made. The result is what did change: a fact already there isn't added.
public struct AboutMeChangeResult: Codable, Sendable, Hashable {
    public var added: [String]
    public var removed: [String]
    public init(added: [String], removed: [String]) { self.added = added; self.removed = removed }
}

public struct AboutWaiting: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var title: String
    public var text: String?
    public init(id: String, title: String, text: String? = nil) { self.id = id; self.title = title; self.text = text }
}

public struct ActivityDay: Codable, Sendable, Hashable {
    public var day: String
    public var count: Double
    public init(day: String, count: Double) { self.day = day; self.count = count }
}

public struct ActivityGroup: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var title: String
    public var rows: [ActivityRow]
    public init(id: String, title: String, rows: [ActivityRow]) { self.id = id; self.title = title; self.rows = rows }
}

/// The params of `stats.activity`.
/// Overview › Activity (34 §7): what got done in the range, against the range before, and a year of days.
public struct ActivityParams: Codable, Sendable, Hashable {
    public var range: SpendRange
    public init(range: SpendRange) { self.range = range }
}

public struct ActivityResult: Codable, Sendable, Hashable {
    public var range: SpendRange
    public var from: String
    public var to: String
    public var groups: [ActivityGroup]
    /// A year of days (34 §7, OV5): from the day Piopio started or a year ago, how much happened each local day.
    public var year: [ActivityDay]
    public var backfilling: Bool?
    public init(range: SpendRange, from: String, to: String, groups: [ActivityGroup], year: [ActivityDay], backfilling: Bool? = nil) { self.range = range; self.from = from; self.to = to; self.groups = groups; self.year = year; self.backfilling = backfilling }
}

/// Overview › Activity (34 §7): one number, the same for the range before, and what it counts.
public struct ActivityRow: Codable, Sendable, Hashable, Identifiable {
    public enum Unit: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case count, ms, files
        public var description: String { rawValue }
    }
    public var id: String
    public var label: String
    public var value: Double
    /// The range before, of the same length (absent when Piopio didn't exist yet).
    public var previous: Double?
    /// count (default) · ms: a duration · files.
    public var unit: Unit?
    /// A word on what it is ("Morning briefing failed most", "read_file, bash, edit").
    public var detail: String?
    public init(id: String, label: String, value: Double, previous: Double? = nil, unit: Unit? = nil, detail: String? = nil) { self.id = id; self.label = label; self.value = value; self.previous = previous; self.unit = unit; self.detail = detail }
}

/// The params of `sessions.pr.address`.
/// Hands the review comments, or the failing checks' logs, to the conversation as a follow-up (G7, G8).
public struct AddressPrParams: Codable, Sendable, Hashable {
    public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case comments, ci
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var what: What
    public init(ref: ContainerRef, what: What) { self.ref = ref; self.what = what }
}

/// After a restart (docs/spec/58 §16): what your own conversations that a stop cut do. "ask" (the default) asks in the
/// conversation, on Home and in a notification; "continue" goes on by itself. Work nobody watches always goes on.
public enum AfterRestart: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case ask, `continue`
    public var description: String { rawValue }
}

public struct AgentChannels: Codable, Sendable, Hashable {
    public enum Preferred: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case inapp, telegram, slack
        public var description: String { rawValue }
    }
    public var channels: [ChannelStatus]
    public var preferred: Preferred
    public var workspaces: [SlackWorkspace]
    public var waiting: String?
    public var noSlack: Bool?
    public init(channels: [ChannelStatus], preferred: Preferred, workspaces: [SlackWorkspace], waiting: String? = nil, noSlack: Bool? = nil) { self.channels = channels; self.preferred = preferred; self.workspaces = workspaces; self.waiting = waiting; self.noSlack = noSlack }
}

/// The params of `agents.decide`.
/// Answers an approval: approve (as asked, or with `args`), or deny; `always` stops asking for this kind of call.
public struct AgentDecideParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var approvalId: String
    public var approve: Bool
    public var args: JSONValue?
    public var ask: ApprovalAsk?
    public var always: Bool?
    public var reason: String?
    public init(ref: ContainerRef, approvalId: String, approve: Bool, args: JSONValue? = nil, ask: ApprovalAsk? = nil, always: Bool? = nil, reason: String? = nil) { self.ref = ref; self.approvalId = approvalId; self.approve = approve; self.args = args; self.ask = ask; self.always = always; self.reason = reason }
}

/// The result of `sessions.agentDraft`.
/// Turn into an agent (18 phase 3): a draft for the Agent start page from a conversation's active branch: a name,
/// instructions and, when the conversation said when, a schedule (a cron). Nothing is created.
public struct AgentDraftResult: Codable, Sendable, Hashable {
    public var name: String
    public var instructions: String
    public var schedule: String?
    public init(name: String, instructions: String, schedule: String?) { self.name = name; self.instructions = instructions; self.schedule = schedule }
    private enum CodingKeys: String, CodingKey { case name, instructions, schedule }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.name, forKey: .name)
        try c.encode(self.instructions, forKey: .instructions)
        try c.encode(self.schedule, forKey: .schedule)
    }
}

/// A file an agent keeps (06 §14).
public struct AgentFile: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case image, pdf, text, other
        public var description: String { rawValue }
    }
    public var name: String
    public var note: String?
    public var kind: Kind
    public var size: Double
    public var addedAt: String
    public var path: String
    public var readable: Bool
    public init(name: String, note: String? = nil, kind: Kind, size: Double, addedAt: String, path: String, readable: Bool) { self.name = name; self.note = note; self.kind = kind; self.size = size; self.addedAt = addedAt; self.path = path; self.readable = readable }
}

/// The params of `agents.files.note`.
/// What a file is, or a new name.
public struct AgentFileParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var name: String
    public var note: String?
    public var rename: String?
    public init(ref: ContainerRef, name: String, note: String? = nil, rename: String? = nil) { self.ref = ref; self.name = name; self.note = note; self.rename = rename }
}

/// The params of `agents.files.add`.
/// Files added from the app (Files › Add…), kept as a sent one is.
public struct AgentFilesAddParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var attachments: [Attachment]
    public init(ref: ContainerRef, attachments: [Attachment]) { self.ref = ref; self.attachments = attachments }
}

/// The result of `agents.files.add`.
/// Files added from the app (Files › Add…), kept as a sent one is.
public struct AgentFilesAdded: Codable, Sendable, Hashable {
    public var files: [AgentFile]
    public init(files: [AgentFile]) { self.files = files }
}

/// The result of `agents.files`.
/// Its kept files (06 §14): what it has, newest first.
public struct AgentFilesResult: Codable, Sendable, Hashable {
    public var files: [AgentFile]
    public var folder: String
    public init(files: [AgentFile], folder: String) { self.files = files; self.folder = folder }
}

/// The result of `agents.get`.
/// The definition as saved, its validation and its history (git log).
public struct AgentGetResult: Codable, Sendable, Hashable {
    public struct Commit: Codable, Sendable, Hashable {
        public var commit: String
        public var at: String
        public var message: String
        public init(commit: String, at: String, message: String) { self.commit = commit; self.at = at; self.message = message }
    }
    public var definition: JSONValue
    public var instructions: String
    public var folder: String
    public var errors: [DefinitionError]
    public var history: [Commit]
    /// What its conversations with Piopio spent this month in each of its projects, by project id (docs/spec/65 PA13).
    public var projectSpend: [String: Double]?
    public init(definition: JSONValue, instructions: String, folder: String, errors: [DefinitionError], history: [Commit], projectSpend: [String: Double]? = nil) { self.definition = definition; self.instructions = instructions; self.folder = folder; self.errors = errors; self.history = history; self.projectSpend = projectSpend }
}

/// An agent in the catalog (06-agents §12): enough for the sidebar and the header.
public struct AgentInfo: Codable, Sendable, Hashable {
    public enum Location: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case local, cloud
        public var description: String { rawValue }
    }
    public struct Contact: Codable, Sendable, Hashable, Identifiable {
        public enum Role: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case owner, contact
            public var description: String { rawValue }
        }
        public var id: String
        public var name: String
        public var role: Role
        public init(id: String, name: String, role: Role) { self.id = id; self.name = name; self.role = role }
    }
    public struct Status: Codable, Sendable, Hashable {
        public var paused: Bool
        public var spendUsd: Double
        public var budgetUsd: Double?
        public var inbox: Int
        public var nextRun: String?
        public init(paused: Bool, spendUsd: Double, budgetUsd: Double? = nil, inbox: Int, nextRun: String? = nil) { self.paused = paused; self.spendUsd = spendUsd; self.budgetUsd = budgetUsd; self.inbox = inbox; self.nextRun = nextRun }
    }
    public var slug: String
    public var avatar: String?
    public var description: String?
    public var folder: String
    public var location: Location
    public var model: String
    public var contacts: [Contact]
    /// The definition on disk doesn't validate (the agent keeps running its last good version).
    public var invalid: Bool?
    /// Some tool calls wait for the owner (`policies.requireApproval`): the header's "Asks first".
    public var asksFirst: Bool?
    /// Just made, still learning its job by talking (docs/spec/21 D4): shown as a draft.
    public var draft: Bool?
    /// While the engine runs it: paused (AS4), this month's spend against the budget (AS3), Inbox items waiting.
    public var status: Status?
    public init(slug: String, avatar: String? = nil, description: String? = nil, folder: String, location: Location, model: String, contacts: [Contact], invalid: Bool? = nil, asksFirst: Bool? = nil, draft: Bool? = nil, status: Status? = nil) { self.slug = slug; self.avatar = avatar; self.description = description; self.folder = folder; self.location = location; self.model = model; self.contacts = contacts; self.invalid = invalid; self.asksFirst = asksFirst; self.draft = draft; self.status = status }
}

/// The result of `agents.memory`.
/// The agent's memory: its provider and partitions, each a bank (06 §8).
public struct AgentMemoryResult: Codable, Sendable, Hashable {
    public struct Partition: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var label: String
        public var bank: String
        public init(id: String, label: String, bank: String) { self.id = id; self.label = label; self.bank = bank }
    }
    public var provider: String
    public var partitions: [Partition]
    public init(provider: String, partitions: [Partition]) { self.provider = provider; self.partitions = partitions }
}

/// The params of `agents.move` and `agents.moveReview`.
public struct AgentMoveParams: Codable, Sendable, Hashable {
    public enum To: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case cloud, local
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var to: To
    public init(ref: ContainerRef, to: To) { self.ref = ref; self.to = to }
}

/// The result of `agents.move`.
/// Where an agent runs (docs/spec/30 §3.2, K1): up to your cloud, or back to this Mac. Its definition, instructions,
/// memory, time automations and reminders move; `lines` says what moved and what couldn't (events need the Mac).
public struct AgentMoveResult: Codable, Sendable, Hashable {
    public var lines: [String]
    public init(lines: [String]) { self.lines = lines }
}

/// The result of `agents.moveReview`.
/// Before `agents.move` (docs/spec/30 §3.2): what the agent depends on and how each part fares where it's going, so
/// the question says it before anything moves. Up: its memory, model, automations, channels, the web, connected
/// apps, Apple apps, browser, files and computer use. Back: what comes back with it.
public struct AgentMoveReview: Codable, Sendable, Hashable {
    public var checks: [MoveCheck]
    public init(checks: [MoveCheck]) { self.checks = checks }
}

/// A message between two of the owner's agents (06-agents §7 AA5): sent (`out`, with the answer once it comes) or received (`in`).
public struct AgentMsgItem: Codable, Sendable, Hashable, Identifiable {
    public struct Agent: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public enum Direction: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case `in`, out
        public var description: String { rawValue }
    }
    public var id: String
    public var at: String
    public var fromAgent: Agent
    public var toAgent: Agent
    public var text: String
    public var direction: Direction
    public var mode: AgentMsgMode
    public var status: AgentMsgStatus?
    public var reply: String?
    /// Opens the trace view (`agents.trace`).
    public var traceId: String?
    public init(id: String, at: String, fromAgent: Agent, toAgent: Agent, text: String, direction: Direction, mode: AgentMsgMode, status: AgentMsgStatus? = nil, reply: String? = nil, traceId: String? = nil) { self.id = id; self.at = at; self.fromAgent = fromAgent; self.toAgent = toAgent; self.text = text; self.direction = direction; self.mode = mode; self.status = status; self.reply = reply; self.traceId = traceId }
    private enum CodingKeys: String, CodingKey { case id, at, fromAgent, toAgent, text, direction, mode, status, reply, traceId, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.fromAgent = try c.decode(Agent.self, forKey: .fromAgent)
        self.toAgent = try c.decode(Agent.self, forKey: .toAgent)
        self.text = try c.decode(String.self, forKey: .text)
        self.direction = try c.decode(Direction.self, forKey: .direction)
        self.mode = try c.decode(AgentMsgMode.self, forKey: .mode)
        self.status = try c.decodeIfPresent(AgentMsgStatus.self, forKey: .status)
        self.reply = try c.decodeIfPresent(String.self, forKey: .reply)
        self.traceId = try c.decodeIfPresent(String.self, forKey: .traceId)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("agent_msg", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.fromAgent, forKey: .fromAgent)
        try c.encode(self.toAgent, forKey: .toAgent)
        try c.encode(self.text, forKey: .text)
        try c.encode(self.direction, forKey: .direction)
        try c.encode(self.mode, forKey: .mode)
        try c.encodeIfPresent(self.status, forKey: .status)
        try c.encodeIfPresent(self.reply, forKey: .reply)
        try c.encodeIfPresent(self.traceId, forKey: .traceId)
    }
}

/// A message between agents: a question, news, or an answer.
public enum AgentMsgMode: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case ask, tell, reply
    public var description: String { rawValue }
}

/// Where a message between agents stands.
public enum AgentMsgStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case waiting, replied, noReply = "no_reply", sent, failed
    public var description: String { rawValue }
}

/// The params of `agents.pause`.
/// The kill switch (AS4): paused, the agent runs nothing and sends nothing until it's resumed.
public struct AgentPauseParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var paused: Bool
    public init(ref: ContainerRef, paused: Bool) { self.ref = ref; self.paused = paused }
}

/// The result of `agents.conversations`.
/// Everyone the agent talks with: the owner and contacts, with the last message.
public struct AgentPeopleResult: Codable, Sendable, Hashable {
    /// People, the channels it answers in (`person:place:…`, read-only), then other agents it has talked with (`agent:<id>`, read-only).
    public var people: [AgentPerson]
    public init(people: [AgentPerson]) { self.people = people }
}

public struct AgentPerson: Codable, Sendable, Hashable {
    public enum Role: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case owner, contact, place, agent
        public var description: String { rawValue }
    }
    public var contactId: String
    public var name: String
    public var role: Role
    public var conversationId: String
    public var started: Bool
    public var lastAt: String?
    public var preview: String?
    public init(contactId: String, name: String, role: Role, conversationId: String, started: Bool, lastAt: String? = nil, preview: String? = nil) { self.contactId = contactId; self.name = name; self.role = role; self.conversationId = conversationId; self.started = started; self.lastAt = lastAt; self.preview = preview }
}

/// What a coding agent last said of its plan (docs/spec/67), and when.
public struct AgentPlan: Codable, Sendable, Hashable {
    public var windows: [PlanWindow]
    public var checkedAt: String
    public init(windows: [PlanWindow], checkedAt: String) { self.windows = windows; self.checkedAt = checkedAt }
}

/// The params of `agents.runNow`.
/// Run now: a schedule from the definition (its prompt), or any prompt.
public struct AgentRunNowParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var scheduleId: String?
    public var prompt: String?
    /// A trial run right after it's set up (docs/spec/21 D4)
    public var trial: Bool?
    public init(ref: ContainerRef, scheduleId: String? = nil, prompt: String? = nil, trial: Bool? = nil) { self.ref = ref; self.scheduleId = scheduleId; self.prompt = prompt; self.trial = trial }
}

/// The result of `agents.runNow`.
/// Run now: a schedule from the definition (its prompt), or any prompt.
public struct AgentRunNowResult: Codable, Sendable, Hashable {
    public var runId: String
    public init(runId: String) { self.runId = runId }
}

/// The result of `agents.runs`.
/// Runs: schedules, heartbeat, reminders, triggers and manual runs, newest first (06 §6, Runs tab). Open one with `conversationId: "run:<id>"`.
public struct AgentRunsResult: Codable, Sendable, Hashable {
    public struct Run: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case schedule, heartbeat, reminder, trigger, manual, automation
            public var description: String { rawValue }
        }
        public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case running, done, failed, skipped
            public var description: String { rawValue }
        }
        public var id: String
        public var kind: Kind
        public var source: String
        public var prompt: String
        public var firedAt: String
        public var status: Status
        public var summary: String?
        public var sent: Int
        public var costUsd: Double?
        public init(id: String, kind: Kind, source: String, prompt: String, firedAt: String, status: Status, summary: String? = nil, sent: Int, costUsd: Double? = nil) { self.id = id; self.kind = kind; self.source = source; self.prompt = prompt; self.firedAt = firedAt; self.status = status; self.summary = summary; self.sent = sent; self.costUsd = costUsd }
    }
    public struct Held: Codable, Sendable, Hashable, Identifiable {
        public enum Reason: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case quiet, limit, paused
            public var description: String { rawValue }
        }
        public var id: String
        public var to: String
        public var text: String
        public var notBefore: String
        public var reason: Reason
        public init(id: String, to: String, text: String, notBefore: String, reason: Reason) { self.id = id; self.to = to; self.text = text; self.notBefore = notBefore; self.reason = reason }
    }
    public struct Upcoming: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case schedule, heartbeat, reminder, watch
            public var description: String { rawValue }
        }
        public var id: String
        public var kind: Kind
        public var label: String
        public var next: String?
        /// A repeating one's cron
        public var cron: String?
        public init(id: String, kind: Kind, label: String, next: String? = nil, cron: String? = nil) { self.id = id; self.kind = kind; self.label = label; self.next = next; self.cron = cron }
    }
    public var runs: [Run]
    /// Messages held by quiet hours or the daily limit.
    public var outbox: [Held]
    /// The schedules and reminders, with their next time.
    public var upcoming: [Upcoming]
    public init(runs: [Run], outbox: [Held], upcoming: [Upcoming]) { self.runs = runs; self.outbox = outbox; self.upcoming = upcoming }
}

/// The params of `agents.save`.
/// Validates, then writes and commits. With errors, nothing is saved.
public struct AgentSaveParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var definition: JSONValue
    public var instructions: String
    public var message: String?
    public init(ref: ContainerRef, definition: JSONValue, instructions: String, message: String? = nil) { self.ref = ref; self.definition = definition; self.instructions = instructions; self.message = message }
}

/// The result of `agents.save`.
/// Validates, then writes and commits. With errors, nothing is saved.
public struct AgentSaveResult: Codable, Sendable, Hashable {
    public var errors: [DefinitionError]
    public var saved: Bool
    public init(errors: [DefinitionError], saved: Bool) { self.errors = errors; self.saved = saved }
}

public struct AgentTemplate: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var avatar: String
    public var description: String
    public var instructions: String
    public var schedule: String?
    public init(id: String, name: String, avatar: String, description: String, instructions: String, schedule: String? = nil) { self.id = id; self.name = name; self.avatar = avatar; self.description = description; self.instructions = instructions; self.schedule = schedule }
}

/// The result of `agents.templates`.
/// Agents (06-agents §2, §11).
/// `instructions` may contain "{owner}"; `schedule` is the first schedule's cron, when the template has one.
public struct AgentTemplatesResult: Codable, Sendable, Hashable {
    public var templates: [AgentTemplate]
    public init(templates: [AgentTemplate]) { self.templates = templates }
}

/// The result of `agents.trace`.
/// A trace (AA5): every message between agents it holds, as a tree (`parent`), with what answering cost.
public struct AgentTrace: Codable, Sendable, Hashable {
    public struct Hop: Codable, Sendable, Hashable, Identifiable {
        public struct From: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public struct To: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public var id: String
        public var parent: String?
        public var hop: Int
        public var mode: AgentMsgMode
        public var from: From
        public var to: To
        public var text: String
        public var reply: String?
        public var at: String
        public var status: AgentMsgStatus
        public var costUsd: Double?
        public var error: String?
        public init(id: String, parent: String? = nil, hop: Int, mode: AgentMsgMode, from: From, to: To, text: String, reply: String? = nil, at: String, status: AgentMsgStatus, costUsd: Double? = nil, error: String? = nil) { self.id = id; self.parent = parent; self.hop = hop; self.mode = mode; self.from = from; self.to = to; self.text = text; self.reply = reply; self.at = at; self.status = status; self.costUsd = costUsd; self.error = error }
    }
    public var traceId: String
    public var costUsd: Double
    public var hops: [Hop]
    public init(traceId: String, costUsd: Double, hops: [Hop]) { self.traceId = traceId; self.costUsd = costUsd; self.hops = hops }
}

/// The params of `agents.undo`.
/// Reverses a change a result card shows (within 24 hours).
public struct AgentUndoParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var undoId: String
    public init(ref: ContainerRef, undoId: String) { self.ref = ref; self.undoId = undoId }
}

/// The result of `agents.decide`.
/// Answers an approval: approve (as asked, or with `args`), or deny; `always` stops asking for this kind of call.
public struct AgentsDecideResult: Codable, Sendable, Hashable {
    public var status: ApprovalStatus
    public init(status: ApprovalStatus) { self.status = status }
}

/// The params of `agents.definition`.
/// The cloud engine: the definition as it is up there, with the change that made it (the agent's own, or the Mac's).
public struct AgentsDefinitionParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The result of `agents.definition`.
/// The cloud engine: the definition as it is up there, with the change that made it (the agent's own, or the Mac's).
public struct AgentsDefinitionResult: Codable, Sendable, Hashable {
    public enum ChangedBy: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case mac, cloud
        public var description: String { rawValue }
    }
    public var definition: JSONValue
    public var instructions: String
    public var revision: Int
    public var changedBy: ChangedBy
    public var message: String?
    public init(definition: JSONValue, instructions: String, revision: Int, changedBy: ChangedBy, message: String? = nil) { self.definition = definition; self.instructions = instructions; self.revision = revision; self.changedBy = changedBy; self.message = message }
}

/// The params of `agents.deploy`.
/// The cloud engine (docs/spec/30 K1): the Mac's engine sends an agent up as data, with no Worker redeploy.
public struct AgentsDeployParams: Codable, Sendable, Hashable {
    public struct Telegram: Codable, Sendable, Hashable {
        public var token: String
        public init(token: String) { self.token = token }
    }
    public struct Slack: Codable, Sendable, Hashable {
        public var bot: String
        public var app: String
        public var cursor: String?
        public init(bot: String, app: String, cursor: String? = nil) { self.bot = bot; self.app = app; self.cursor = cursor }
    }
    public var ref: ContainerRef
    public var definition: JSONValue
    public var instructions: String
    public var memory: [CloudMemory]?
    public var reminders: [JSONValue]?
    public var telegram: Telegram?
    /// Its Slack app's two keys.
    public var slack: Slack?
    /// The revision the Mac's copy is from: refused (CONFLICT) when the agent changed itself up there since.
    public var baseRevision: Int?
    public init(ref: ContainerRef, definition: JSONValue, instructions: String, memory: [CloudMemory]? = nil, reminders: [JSONValue]? = nil, telegram: Telegram? = nil, slack: Slack? = nil, baseRevision: Int? = nil) { self.ref = ref; self.definition = definition; self.instructions = instructions; self.memory = memory; self.reminders = reminders; self.telegram = telegram; self.slack = slack; self.baseRevision = baseRevision }
}

/// The result of `agents.deploy`.
/// The cloud engine (docs/spec/30 K1): the Mac's engine sends an agent up as data, with no Worker redeploy.
public struct AgentsDeployResult: Codable, Sendable, Hashable {
    public var deployedAt: String
    public var lines: [String]
    public var revision: Int?
    public init(deployedAt: String, lines: [String], revision: Int? = nil) { self.deployedAt = deployedAt; self.lines = lines; self.revision = revision }
}

/// The params of `agents.export`.
/// The cloud engine: everything an agent has, to bring it back to the Mac (read only; `agents.retire` ends it there).
public struct AgentsExportParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The result of `agents.export`.
/// The cloud engine: everything an agent has, to bring it back to the Mac (read only; `agents.retire` ends it there).
public struct AgentsExportResult: Codable, Sendable, Hashable {
    public struct Telegram: Codable, Sendable, Hashable {
        public var token: String
        public init(token: String) { self.token = token }
    }
    public struct Slack: Codable, Sendable, Hashable {
        public var bot: String
        public var app: String
        public var cursor: String?
        public init(bot: String, app: String, cursor: String? = nil) { self.bot = bot; self.app = app; self.cursor = cursor }
    }
    public var definition: JSONValue
    public var instructions: String
    public var memory: [CloudMemory]
    public var reminders: [JSONValue]
    public var telegram: Telegram?
    /// Its Slack app's two keys.
    public var slack: Slack?
    /// Each person's conversation there; a Worker from before 2026-12-14 sends none (the Mac keeps it as text).
    public var conversations: [CarriedConversation]?
    public init(definition: JSONValue, instructions: String, memory: [CloudMemory], reminders: [JSONValue], telegram: Telegram? = nil, slack: Slack? = nil, conversations: [CarriedConversation]? = nil) { self.definition = definition; self.instructions = instructions; self.memory = memory; self.reminders = reminders; self.telegram = telegram; self.slack = slack; self.conversations = conversations }
}

/// The params of `agents.files.delete`.
public struct AgentsFilesDeleteParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var name: String
    public init(ref: ContainerRef, name: String) { self.ref = ref; self.name = name }
}

/// The params of `agents.retire`.
/// The cloud engine: the agent stops there and its data is deleted (after `agents.export` was saved on the Mac).
public struct AgentsRetireParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The params of `agents.status`.
/// The cloud engine: paused, this month's spend and budget, Inbox items waiting, and what fires next (the catalog's `agent.status`).
public struct AgentsStatusParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The result of `agents.status`.
/// The cloud engine: paused, this month's spend and budget, Inbox items waiting, and what fires next (the catalog's `agent.status`).
public struct AgentsStatusResult: Codable, Sendable, Hashable {
    public var paused: Bool
    public var spendUsd: Double
    public var budgetUsd: Double?
    public var inbox: Double
    public var nextRun: String?
    /// A cloud agent's definition revision: newer than the Mac's copy when it changed itself up there.
    public var definitionRevision: Int?
    public init(paused: Bool, spendUsd: Double, budgetUsd: Double? = nil, inbox: Double, nextRun: String? = nil, definitionRevision: Int? = nil) { self.paused = paused; self.spendUsd = spendUsd; self.budgetUsd = budgetUsd; self.inbox = inbox; self.nextRun = nextRun; self.definitionRevision = definitionRevision }
}

/// The params of `agents.triggers`.
/// The agent's webhook triggers, with the local URLs to call (HMAC-signed path).
public struct AgentsTriggersParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The result of `agents.triggers`.
/// The agent's webhook triggers, with the local URLs to call (HMAC-signed path).
public struct AgentsTriggersResult: Codable, Sendable, Hashable {
    public struct Trigger: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var url: String
        public init(id: String, url: String) { self.id = id; self.url = url }
    }
    public var triggers: [Trigger]
    public init(triggers: [Trigger]) { self.triggers = triggers }
}

public struct AnswerPlace: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var `private`: Bool?
    public var since: String
    public init(id: String, name: String, private: Bool? = nil, since: String) { self.id = id; self.name = name; self.`private` = `private`; self.since = since }
}

/// The params of `app.consent`.
/// A client wants to use Piopio from outside (docs/spec/41 §6.1): the app asks you on a sheet, never the web page.
/// `redirect` is where its sign-in returns (a host, or an app's scheme); `requested`, the level it asks for. Only for
/// clients offering `app.consent`. A sign-in to your server or Worker (41 MS3) comes to this Mac through the Mac Bridge.
public struct AppConsentParams: Codable, Sendable, Hashable {
    public struct Project: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Agent: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public enum Where: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case mac, server, worker
        public var description: String { rawValue }
    }
    public var client: String
    public var redirect: String
    public var requested: OutsideAccess
    public var projects: [Project]
    public var agents: [Agent]?
    /// Whose MCP server it signs in to (41 MS3): this Mac (default), your own server, or your Cloudflare Worker.
    public var `where`: Where?
    public init(client: String, redirect: String, requested: OutsideAccess, projects: [Project], agents: [Agent]? = nil, where: Where? = nil) { self.client = client; self.redirect = redirect; self.requested = requested; self.projects = projects; self.agents = agents; self.`where` = `where` }
}

/// The result of `app.consent`.
/// A client wants to use Piopio from outside (docs/spec/41 §6.1): the app asks you on a sheet, never the web page.
/// `redirect` is where its sign-in returns (a host, or an app's scheme); `requested`, the level it asks for. Only for
/// clients offering `app.consent`. A sign-in to your server or Worker (41 MS3) comes to this Mac through the Mac Bridge.
public struct AppConsentResult: Codable, Sendable, Hashable {
    public enum Decision: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case allow, deny
        public var description: String { rawValue }
    }
    public var decision: Decision
    public var scope: OutsideScope?
    public init(decision: Decision, scope: OutsideScope? = nil) { self.decision = decision; self.scope = scope }
}

/// The result of `apps.conversation`.
/// The conversation about an app (docs/spec/35 §15), made the first time.
public struct AppConversationResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// How often an app reads its sources on its own (docs/spec/35 §3.3): at least every 15 minutes; once a day is at 08:00.
public enum AppEvery: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case fifteenMinutes = "15m", thirtyMinutes = "30m", hourly = "1h", threeHours = "3h", sixHours = "6h", daily = "1d"
    public var description: String { rawValue }
}

/// Used by `apps.open`, `apps.refresh`, `apps.allow`, `apps.revoke`, `apps.undo` and `apps.data`.
public struct AppResult: Codable, Sendable, Hashable {
    public var app: AppView
    public init(app: AppView) { self.app = app }
}

/// One source of an app (docs/spec/35 §14): a file, its last read, and why it failed.
public struct AppSourceStatus: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case file, calendar, piopio, tool, script
        public var description: String { rawValue }
    }
    public struct Account: Codable, Sendable, Hashable, Identifiable {
        public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case ok, failed, gone
            public var description: String { rawValue }
        }
        public var id: String
        public var label: String
        public var state: State
        public var error: String?
        public var readAt: String?
        public var failedAt: String?
        public init(id: String, label: String, state: State, error: String? = nil, readAt: String? = nil, failedAt: String? = nil) { self.id = id; self.label = label; self.state = state; self.error = error; self.readAt = readAt; self.failedAt = failedAt }
    }
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case ok, failed, waiting
        public var description: String { rawValue }
    }
    public var name: String
    /// piopio: Piopio's own numbers (34's `stats.*`, automation runs, agents), read with no model. tool: a connected app's
    /// read tool with fixed arguments; script: a script beside the app that calls read tools (docs/spec/35 L4).
    public var kind: Kind
    /// As the manifest says it: relative to the app's file, or absolute; a calendar or piopio source in words.
    public var file: String
    /// A file source's path, or a script source's script ("" for a calendar, piopio or tool source).
    public var path: String
    public var columns: [String]?
    /// A calendar source (docs/spec/35 §16): each account and how its last read went; "gone" when it's disconnected.
    public var accounts: [Account]?
    /// ok: read now; failed: the latest read failed (the page has the last good data); waiting: not allowed yet.
    public var state: State
    public var error: String?
    public var readAt: String?
    public var failedAt: String?
    public init(name: String, kind: Kind, file: String, path: String, columns: [String]? = nil, accounts: [Account]? = nil, state: State, error: String? = nil, readAt: String? = nil, failedAt: String? = nil) { self.name = name; self.kind = kind; self.file = file; self.path = path; self.columns = columns; self.accounts = accounts; self.state = state; self.error = error; self.readAt = readAt; self.failedAt = failedAt }
}

/// The params of `app.tool`.
/// A tool only the Mac app can run with the user's permissions: Apple apps for agents (06-agents §4.1), the browser
/// for conversations and Build (22-browser §8). The app checks `groups` (and `shortcuts`) again. `agent` asks for an
/// agent; `ref` for a conversation or Build session (the browser keeps tabs per `ref`). `undo` is the call that
/// reverses a change (§4.2); `images` are screenshots the model sees.
public struct AppToolParams: Codable, Sendable, Hashable {
    public struct Agent: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Preview: Codable, Sendable, Hashable {
        public var profile: String
        public var local: [String]
        public init(profile: String, local: [String]) { self.profile = profile; self.local = local }
    }
    public struct Computer: Codable, Sendable, Hashable {
        public struct App: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var level: ComputerLevel
            public init(id: String, level: ComputerLevel) { self.id = id; self.level = level }
        }
        public var apps: [App]
        public var never: [String]
        public var approved: String?
        public init(apps: [App], never: [String], approved: String? = nil) { self.apps = apps; self.never = never; self.approved = approved }
    }
    public var name: String
    public var args: JSONValue
    public var agent: Agent?
    public var ref: ContainerRef?
    /// Browser: the sites (registrable domains) the model may act on now (22 §4.1).
    public var sites: [String]?
    /// Browser, a Build session in a project (22 §6): the project preview. `profile` names the project's own empty
    /// profile (its folder); `local` the local addresses ("localhost:5173") its pages may open.
    public var preview: Preview?
    /// Browser, an agent (22 §7, W3): the profile its tabs use, `agent:<id>` for its own empty one. Unset: your
    /// profile, with your sign-ins.
    public var profile: String?
    /// Computer use (23 §4.2, 48): the levels this call may use, by bundle id (the engine's grants, with terminals and
    /// browsers already capped), the apps it must never touch, and `approved`, an app the user just allowed for this
    /// one call (This time, an action in an "ask" app, or the pointer). The app refuses anything else and answers
    /// `needsApp`.
    public var computer: Computer?
    public var groups: [String]
    public var shortcuts: [String]
    public init(name: String, args: JSONValue, agent: Agent? = nil, ref: ContainerRef? = nil, sites: [String]? = nil, preview: Preview? = nil, profile: String? = nil, computer: Computer? = nil, groups: [String], shortcuts: [String]) { self.name = name; self.args = args; self.agent = agent; self.ref = ref; self.sites = sites; self.preview = preview; self.profile = profile; self.computer = computer; self.groups = groups; self.shortcuts = shortcuts }
}

/// The result of `app.tool`.
/// A tool only the Mac app can run with the user's permissions: Apple apps for agents (06-agents §4.1), the browser
/// for conversations and Build (22-browser §8). The app checks `groups` (and `shortcuts`) again. `agent` asks for an
/// agent; `ref` for a conversation or Build session (the browser keeps tabs per `ref`). `undo` is the call that
/// reverses a change (§4.2); `images` are screenshots the model sees.
public struct AppToolResult: Codable, Sendable, Hashable {
    public struct Image: Codable, Sendable, Hashable {
        public var mimeType: String
        public var data: String
        public init(mimeType: String, data: String) { self.mimeType = mimeType; self.data = data }
    }
    public struct NeedsApp: Codable, Sendable, Hashable, Identifiable {
        public enum Need: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case see, use, each, full, away
            public var description: String { rawValue }
        }
        public var id: String
        public var name: String
        public var need: Need
        /// The action in words, for the question ("press “Delete 212 Items” in a sheet").
        public var detail: String?
        public init(id: String, name: String, need: Need, detail: String? = nil) { self.id = id; self.name = name; self.need = need; self.detail = detail }
    }
    public struct Card: Codable, Sendable, Hashable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case reminder, event, contact, note, music, shortcut
            public var description: String { rawValue }
        }
        public var kind: Kind
        public var title: String
        public var detail: String?
        public init(kind: Kind, title: String, detail: String? = nil) { self.kind = kind; self.title = title; self.detail = detail }
    }
    public struct Undo: Codable, Sendable, Hashable {
        public var name: String
        public var args: JSONValue
        public var title: String
        public init(name: String, args: JSONValue, title: String) { self.name = name; self.args = args; self.title = title }
    }
    public var ok: Bool
    /// What the model reads.
    public var output: String
    public var images: [Image]?
    /// Browser: nothing was done; acting needs the user's permission for this site first.
    public var needsSite: String?
    /// Computer use: nothing was done; the app named needs the user first. `see` or `use`: a grant; `each`: this action
    /// (the app is at "ask"); `full`: the real pointer for this step; `away`: the Mac is locked (23 CU1: nobody's
    /// there to watch), so an agent waits for the owner.
    public var needsApp: NeedsApp?
    public var card: Card?
    public var undo: Undo?
    public init(ok: Bool, output: String, images: [Image]? = nil, needsSite: String? = nil, needsApp: NeedsApp? = nil, card: Card? = nil, undo: Undo? = nil) { self.ok = ok; self.output = output; self.images = images; self.needsSite = needsSite; self.needsApp = needsApp; self.card = card; self.undo = undo }
}

public struct AppUndo: Codable, Sendable, Hashable {
    public var label: String
    public var at: String
    public init(label: String, at: String) { self.label = label; self.at = at }
}

/// The params of `apps.undo`.
/// Undo the conversation's latest change to the page; its data files stay as they are. CONFLICT when the page changed outside Piopio since, unless `force`.
public struct AppUndoParams: Codable, Sendable, Hashable {
    public var path: String
    public var force: Bool?
    public init(path: String, force: Bool? = nil) { self.path = path; self.force = force }
}

/// An app as it is now: its page, each source's state, and the data `piopio.onData` gets.
public struct AppView: Codable, Sendable, Hashable {
    public var path: String
    public var title: String
    public var html: String
    public var sources: [AppSourceStatus]
    public var data: [String: JSONValue]
    public var stale: [String]
    /// False when the manifest lists sources not allowed yet: the page draws what was read before.
    public var allowed: Bool
    public var updatedAt: String?
    /// The latest change the app's conversation made that Undo would take back.
    public var undo: AppUndo?
    /// The conversation about it (a chat's id), once there is one.
    public var conversation: String?
    /// Read on a timer too (docs/spec/35 §3.3): an automation with no model, "Refresh <title>". Absent: when you open it.
    public var every: AppEvery?
    public init(path: String, title: String, html: String, sources: [AppSourceStatus], data: [String: JSONValue], stale: [String], allowed: Bool, updatedAt: String? = nil, undo: AppUndo? = nil, conversation: String? = nil, every: AppEvery? = nil) { self.path = path; self.title = title; self.html = html; self.sources = sources; self.data = data; self.stale = stale; self.allowed = allowed; self.updatedAt = updatedAt; self.undo = undo; self.conversation = conversation; self.every = every }
}

/// How a card asks, in words (docs/design/approvals, design 2): one sentence with the names in **bold**, what it will
/// write quoted under it, and the action's own verb on the button. Without it the card asks with the item's title.
public struct ApprovalAsk: Codable, Sendable, Hashable {
    public struct Row: Codable, Sendable, Hashable {
        public var label: String
        public var value: String
        public init(label: String, value: String) { self.label = label; self.value = value }
    }
    /// "Save a draft to **ana@example.com** in **Outlook**?"
    public var question: String
    /// Once done, in the past tense: "Saved a draft to **ana@example.com** in Outlook".
    public var done: String
    /// Not done: "Didn't save the draft to **ana@example.com**".
    public var notDone: String
    /// The black button: "Save draft".
    public var verb: String
    /// The quote's bold first line (an email's subject, an event's title).
    public var heading: String?
    /// The quote's text (the start of an email's body, an event's time).
    public var text: String?
    /// Facts as label and value (an app's Reads / Refreshes / Saved in).
    public var rows: [Row]?
    /// A Mac app's bundle id (computer use): its icon on the card and on the answered receipt, which offers Change.
    public var appId: String?
    /// Grey, under the quote: where it happens ("m.ruiz@outlook.com").
    public var context: String?
    /// What would be sent or written, whole, field by field (docs/spec/59 WC1); gone from an agent's once it's answered.
    public var fields: [DecisionField]?
    /// Why part of it can't be changed before allowing it (docs/spec/59 WC4).
    public var locked: String?
    public init(question: String, done: String, notDone: String, verb: String, heading: String? = nil, text: String? = nil, rows: [Row]? = nil, appId: String? = nil, context: String? = nil, fields: [DecisionField]? = nil, locked: String? = nil) { self.question = question; self.done = done; self.notDone = notDone; self.verb = verb; self.heading = heading; self.text = text; self.rows = rows; self.appId = appId; self.context = context; self.fields = fields; self.locked = locked }
}

/// An agent's tool call waiting for the owner (06-agents §9 AS1), or how it was answered.
public struct ApprovalItem: Codable, Sendable, Hashable, Identifiable {
    public enum Source: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case connector
        public var description: String { rawValue }
    }
    public var id: String
    public var at: String
    public var approvalId: String
    public var tool: String
    /// "Send to María: “…”".
    public var title: String
    public var args: JSONValue
    public var status: ApprovalStatus
    public var editedArgs: JSONValue?
    public var reason: String?
    public var expiresAt: String
    /// What "Always allow" would allow, in words ("" when it can't be offered: sending, deleting).
    public var always: String
    /// "connector": a connected app's change in a chat (Allow / Deny, no editing; answered as a decision). Else an agent's.
    public var source: Source?
    /// The card's sentence, quote and verb; absent, it asks with `title`.
    public var ask: ApprovalAsk?
    public init(id: String, at: String, approvalId: String, tool: String, title: String, args: JSONValue, status: ApprovalStatus, editedArgs: JSONValue? = nil, reason: String? = nil, expiresAt: String, always: String, source: Source? = nil, ask: ApprovalAsk? = nil) { self.id = id; self.at = at; self.approvalId = approvalId; self.tool = tool; self.title = title; self.args = args; self.status = status; self.editedArgs = editedArgs; self.reason = reason; self.expiresAt = expiresAt; self.always = always; self.source = source; self.ask = ask }
    private enum CodingKeys: String, CodingKey { case id, at, approvalId, tool, title, args, status, editedArgs, reason, expiresAt, always, source, ask, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.approvalId = try c.decode(String.self, forKey: .approvalId)
        self.tool = try c.decode(String.self, forKey: .tool)
        self.title = try c.decode(String.self, forKey: .title)
        self.args = try c.decode(JSONValue.self, forKey: .args)
        self.status = try c.decode(ApprovalStatus.self, forKey: .status)
        self.editedArgs = try c.decodeIfPresent(JSONValue.self, forKey: .editedArgs)
        self.reason = try c.decodeIfPresent(String.self, forKey: .reason)
        self.expiresAt = try c.decode(String.self, forKey: .expiresAt)
        self.always = try c.decode(String.self, forKey: .always)
        self.source = try c.decodeIfPresent(Source.self, forKey: .source)
        self.ask = try c.decodeIfPresent(ApprovalAsk.self, forKey: .ask)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("approval", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.approvalId, forKey: .approvalId)
        try c.encode(self.tool, forKey: .tool)
        try c.encode(self.title, forKey: .title)
        try c.encode(self.args, forKey: .args)
        try c.encode(self.status, forKey: .status)
        try c.encodeIfPresent(self.editedArgs, forKey: .editedArgs)
        try c.encodeIfPresent(self.reason, forKey: .reason)
        try c.encode(self.expiresAt, forKey: .expiresAt)
        try c.encode(self.always, forKey: .always)
        try c.encodeIfPresent(self.source, forKey: .source)
        try c.encodeIfPresent(self.ask, forKey: .ask)
    }
}

/// Build approval modes (docs/spec/05-build §6).
/// How much a Build session may do on its own (05-build §6). `read_only`: reads and the web; no edits or commands (18 §4).
public enum ApprovalMode: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case readOnly = "read_only", ask, autoEdit = "auto_edit", fullAuto = "full_auto"
    public var description: String { rawValue }
}

/// "Always allow" rules, per project (AP2): a bash command prefix, a tool name, or a path glob.
/// "host": a site a filtered project's commands may reach (docs/spec/39), "example.com" or "*.example.com".
public struct ApprovalRule: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var kind: ApprovalRuleKind
    public var pattern: String
    public var createdAt: String
    public init(id: String, kind: ApprovalRuleKind, pattern: String, createdAt: String) { self.id = id; self.kind = kind; self.pattern = pattern; self.createdAt = createdAt }
}

/// What an "Always allow" rule matches: a bash command prefix, a tool, a path glob, or a site (docs/spec/39).
public enum ApprovalRuleKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case command, tool, path, host
    public var description: String { rawValue }
}

/// Where an agent's approval stands.
public enum ApprovalStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case pending, approved, denied, expired, cancelled
    public var description: String { rawValue }
}

/// The params of `apps.schedule`.
/// Reads the app's sources on a timer too, or stops (null): an automation with no model, listed in Automations (docs/spec/35 §3.3).
public struct AppsScheduleParams: Codable, Sendable, Hashable {
    public var path: String
    public var every: AppEvery?
    public init(path: String, every: AppEvery?) { self.path = path; self.every = every }
    private enum CodingKeys: String, CodingKey { case path, every }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.path, forKey: .path)
        try c.encode(self.every, forKey: .every)
    }
}

/// The result of `apps.schedule`.
/// Reads the app's sources on a timer too, or stops (null): an automation with no model, listed in Automations (docs/spec/35 §3.3).
public struct AppsScheduleResult: Codable, Sendable, Hashable {
    public var app: AppView
    public init(app: AppView) { self.app = app }
}

public struct AssistantItem: Codable, Sendable, Hashable, Identifiable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case streaming, done, error, aborted
        public var description: String { rawValue }
    }
    public struct Outbound: Codable, Sendable, Hashable {
        public var from: String
        /// Quick replies offered with it (a new agent's greeting)
        public var suggestions: [String]?
        public init(from: String, suggestions: [String]? = nil) { self.from = from; self.suggestions = suggestions }
    }
    public var id: String
    public var at: String
    public var parts: [AssistantPart]
    public var model: String?
    public var usage: Usage?
    public var status: Status
    public var error: String?
    public var errorKind: ErrorKind?
    /// The provider's raw error, for "show details".
    public var errorDetail: String?
    /// An agent's message sent on its own (send_message), and where from: a run id or a person's conversation.
    public var outbound: Outbound?
    /// How long it thought before answering or acting (measured live, and kept with the session where the runner can).
    public var thinkingMs: Double?
    /// Its thinking shows in the activity line above it (a `steps` item), not on its own (docs/design/activity).
    public var thoughtInLine: Bool?
    public init(id: String, at: String, parts: [AssistantPart], model: String? = nil, usage: Usage? = nil, status: Status, error: String? = nil, errorKind: ErrorKind? = nil, errorDetail: String? = nil, outbound: Outbound? = nil, thinkingMs: Double? = nil, thoughtInLine: Bool? = nil) { self.id = id; self.at = at; self.parts = parts; self.model = model; self.usage = usage; self.status = status; self.error = error; self.errorKind = errorKind; self.errorDetail = errorDetail; self.outbound = outbound; self.thinkingMs = thinkingMs; self.thoughtInLine = thoughtInLine }
    private enum CodingKeys: String, CodingKey { case id, at, parts, model, usage, status, error, errorKind, errorDetail, outbound, thinkingMs, thoughtInLine, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.parts = try c.decode([AssistantPart].self, forKey: .parts)
        self.model = try c.decodeIfPresent(String.self, forKey: .model)
        self.usage = try c.decodeIfPresent(Usage.self, forKey: .usage)
        self.status = try c.decode(Status.self, forKey: .status)
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
        self.errorKind = try c.decodeIfPresent(ErrorKind.self, forKey: .errorKind)
        self.errorDetail = try c.decodeIfPresent(String.self, forKey: .errorDetail)
        self.outbound = try c.decodeIfPresent(Outbound.self, forKey: .outbound)
        self.thinkingMs = try c.decodeIfPresent(Double.self, forKey: .thinkingMs)
        self.thoughtInLine = try c.decodeIfPresent(Bool.self, forKey: .thoughtInLine)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("assistant", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.parts, forKey: .parts)
        try c.encodeIfPresent(self.model, forKey: .model)
        try c.encodeIfPresent(self.usage, forKey: .usage)
        try c.encode(self.status, forKey: .status)
        try c.encodeIfPresent(self.error, forKey: .error)
        try c.encodeIfPresent(self.errorKind, forKey: .errorKind)
        try c.encodeIfPresent(self.errorDetail, forKey: .errorDetail)
        try c.encodeIfPresent(self.outbound, forKey: .outbound)
        try c.encodeIfPresent(self.thinkingMs, forKey: .thinkingMs)
        try c.encodeIfPresent(self.thoughtInLine, forKey: .thoughtInLine)
    }
}

public enum AssistantPart: Codable, Sendable, Hashable {
    case text(String)
    case thinking(text: String, redacted: Bool? = nil)
    private enum CodingKeys: String, CodingKey { case type, text, redacted }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .type)
        switch tag {
        case "text": self = .text(try c.decode(String.self, forKey: .text))
        case "thinking": self = .thinking(text: try c.decode(String.self, forKey: .text), redacted: try c.decodeIfPresent(Bool.self, forKey: .redacted))
        default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "Unknown type \(tag)")
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .text(let text): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("text", forKey: .type); try c.encode(text, forKey: .text)
        case .thinking(let text, let redacted): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("thinking", forKey: .type); try c.encode(text, forKey: .text); try c.encodeIfPresent(redacted, forKey: .redacted)
        }
    }
}

/// A file to send. Clients prepare it: images as base64 (already downscaled), documents as extracted text. `path` is the
/// original on this Mac, which the engine copies so the file can be shown again; it never reaches the model.
public enum Attachment: Codable, Sendable, Hashable {
    case image(name: String, mimeType: String, data: String, path: String? = nil)
    case text(name: String, mimeType: String? = nil, text: String, path: String? = nil)
    private enum CodingKeys: String, CodingKey { case kind, name, mimeType, data, path, text }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .kind)
        switch tag {
        case "image": self = .image(name: try c.decode(String.self, forKey: .name), mimeType: try c.decode(String.self, forKey: .mimeType), data: try c.decode(String.self, forKey: .data), path: try c.decodeIfPresent(String.self, forKey: .path))
        case "text": self = .text(name: try c.decode(String.self, forKey: .name), mimeType: try c.decodeIfPresent(String.self, forKey: .mimeType), text: try c.decode(String.self, forKey: .text), path: try c.decodeIfPresent(String.self, forKey: .path))
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "Unknown kind \(tag)")
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .image(let name, let mimeType, let data, let path): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("image", forKey: .kind); try c.encode(name, forKey: .name); try c.encode(mimeType, forKey: .mimeType); try c.encode(data, forKey: .data); try c.encodeIfPresent(path, forKey: .path)
        case .text(let name, let mimeType, let text, let path): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("text", forKey: .kind); try c.encode(name, forKey: .name); try c.encodeIfPresent(mimeType, forKey: .mimeType); try c.encode(text, forKey: .text); try c.encodeIfPresent(path, forKey: .path)
        }
    }
}

/// A file sent with a message, as the transcript shows it.
public struct AttachmentInfo: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case image, text
        public var description: String { rawValue }
    }
    public var name: String
    public var kind: Kind
    public var mimeType: String?
    public var size: Double?
    /// Where Piopio keeps a copy, relative to `<home>/attachments/<container id>/` (to show it again).
    public var stored: String?
    public init(name: String, kind: Kind, mimeType: String? = nil, size: Double? = nil, stored: String? = nil) { self.name = name; self.kind = kind; self.mimeType = mimeType; self.size = size; self.stored = stored }
}

/// How a provider is connected: an API key, or signing in.
public enum AuthMethod: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case apiKey = "api_key", oauth
    public var description: String { rawValue }
}

/// An automation (docs/spec/27): work that starts when nobody started it. A trigger (a time, an email, a file in a
/// folder, a URL), who runs it (Piopio or an agent), the prompt, a project (Piopio only), where the result goes, and
/// what it may do while you're away.
public struct Automation: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var on: AutomationTrigger
    public var cron: String?
    /// time, once: epoch ms
    public var at: Double?
    public var tz: String?
    public var folder: String?
    public var from: String?
    public var subject: String?
    /// “piopio”, or an agent's id
    public var runsAs: String
    /// A project's id; only when Piopio runs it
    public var project: String?
    public var prompt: String
    public var result: AutomationDelivery
    /// An agent's contact the result is for (default its owner)
    public var deliverTo: String?
    public var approval: AutomationApproval
    public var budgetPerRunUsd: Double?
    public var enabled: Bool
    /// “you”, “piopio”, or the agent that made it
    public var by: String
    public var createdAt: String
    /// time: the next run, epoch ms
    public var next: Double?
    public var lastRun: String?
    /// When the last run was due, if it ran more than 5 minutes late (the Mac asleep, Piopio closed).
    public var lastDue: String?
    public var runCount: Int
    /// Not opened since it was made (the list's “New” badge)
    public var fresh: Bool?
    public var aliases: [String]?
    /// Words for the app.
    /// “Every Monday at 09:00”, “When a file appears in ~/Inbox”
    public var label: String
    /// “Piopio”, “Piopio in shop”, “Rita”
    public var runnerName: String
    /// “Rita’s chat”, “Telegram”, “A conversation in shop”, “Only if it needs you”
    public var resultLabel: String
    /// webhook: where to POST
    public var url: String?
    public var lastStatus: AutomationRunStatus?
    public var lastSummary: String?
    public init(id: String, name: String, on: AutomationTrigger, cron: String? = nil, at: Double? = nil, tz: String? = nil, folder: String? = nil, from: String? = nil, subject: String? = nil, runsAs: String, project: String? = nil, prompt: String, result: AutomationDelivery, deliverTo: String? = nil, approval: AutomationApproval, budgetPerRunUsd: Double? = nil, enabled: Bool, by: String, createdAt: String, next: Double? = nil, lastRun: String? = nil, lastDue: String? = nil, runCount: Int, fresh: Bool? = nil, aliases: [String]? = nil, label: String, runnerName: String, resultLabel: String, url: String? = nil, lastStatus: AutomationRunStatus? = nil, lastSummary: String? = nil) { self.id = id; self.name = name; self.on = on; self.cron = cron; self.at = at; self.tz = tz; self.folder = folder; self.from = from; self.subject = subject; self.runsAs = runsAs; self.project = project; self.prompt = prompt; self.result = result; self.deliverTo = deliverTo; self.approval = approval; self.budgetPerRunUsd = budgetPerRunUsd; self.enabled = enabled; self.by = by; self.createdAt = createdAt; self.next = next; self.lastRun = lastRun; self.lastDue = lastDue; self.runCount = runCount; self.fresh = fresh; self.aliases = aliases; self.label = label; self.runnerName = runnerName; self.resultLabel = resultLabel; self.url = url; self.lastStatus = lastStatus; self.lastSummary = lastSummary }
}

/// What an automation's run does with a tool call that needs you while you're away: wait for you, or skip it.
public enum AutomationApproval: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case wait, skip
    public var description: String { rawValue }
}

/// What `automations.add` and `automations.update` take: the trigger in words (`when`), the rest as the record.
public struct AutomationChange: Codable, Sendable, Hashable {
    public var name: String?
    public var on: AutomationTrigger?
    /// time: a 5-field cron, or a local date-time once
    public var when: String?
    public var folder: String?
    public var from: String?
    public var subject: String?
    public var runsAs: String?
    public var project: Nullable<String>?
    public var prompt: String?
    public var result: AutomationDelivery?
    public var approval: AutomationApproval?
    public var budgetPerRunUsd: Nullable<Double>?
    public var enabled: Bool?
    public init(name: String? = nil, on: AutomationTrigger? = nil, when: String? = nil, folder: String? = nil, from: String? = nil, subject: String? = nil, runsAs: String? = nil, project: Nullable<String>? = nil, prompt: String? = nil, result: AutomationDelivery? = nil, approval: AutomationApproval? = nil, budgetPerRunUsd: Nullable<Double>? = nil, enabled: Bool? = nil) { self.name = name; self.on = on; self.when = when; self.folder = folder; self.from = from; self.subject = subject; self.runsAs = runsAs; self.project = project; self.prompt = prompt; self.result = result; self.approval = approval; self.budgetPerRunUsd = budgetPerRunUsd; self.enabled = enabled }
}

/// Where an automation's result goes (docs/spec/27).
public enum AutomationDelivery: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case chat, telegram, slack, conversation, quiet
    public var description: String { rawValue }
}

/// The result of `automations.get`.
/// One, its latest runs, and the card's words. Opening it clears its “New” badge.
public struct AutomationDetail: Codable, Sendable, Hashable {
    public var automation: Automation
    public var runs: [AutomationRun]
    public var summary: AutomationSummary
    public init(automation: Automation, runs: [AutomationRun], summary: AutomationSummary) { self.automation = automation; self.runs = runs; self.summary = summary }
}

/// The params of `automations.get`, `automations.remove`, `automations.restore` and `automations.run`.
public struct AutomationIdParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `automations.add`, `automations.update` and `automations.restore`.
public struct AutomationResult: Codable, Sendable, Hashable {
    public var automation: Automation
    public init(automation: Automation) { self.automation = automation }
}

public struct AutomationRun: Codable, Sendable, Hashable, Identifiable {
    public enum Cause: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case time, event, now
        public var description: String { rawValue }
    }
    public var id: String
    public var automation: String
    public var firedAt: String
    public var cause: Cause
    public var status: AutomationRunStatus
    public var summary: String?
    public var costUsd: Double?
    /// A Piopio run's conversation (a session id), or an agent's run (`run:<id>`, opened in that agent).
    public var conversation: String?
    public var agent: String?
    public var agentRun: String?
    public init(id: String, automation: String, firedAt: String, cause: Cause, status: AutomationRunStatus, summary: String? = nil, costUsd: Double? = nil, conversation: String? = nil, agent: String? = nil, agentRun: String? = nil) { self.id = id; self.automation = automation; self.firedAt = firedAt; self.cause = cause; self.status = status; self.summary = summary; self.costUsd = costUsd; self.conversation = conversation; self.agent = agent; self.agentRun = agentRun }
}

/// The result of `automations.run`.
/// Run now: a run even while it's paused.
public struct AutomationRunResult: Codable, Sendable, Hashable {
    public var run: AutomationRun
    public init(run: AutomationRun) { self.run = run }
}

/// How an automation's run went.
/// `interrupted`: a stop cut the run's conversation (docs/spec/58 PU8); it goes on by itself, or waits for Continue.
public enum AutomationRunStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case running, done, quiet, waiting, skipped, failed, interrupted
    public var description: String { rawValue }
}

/// An automation as its card shows it (docs/spec/27 §4): when, who runs it, what it does, where the result goes.
public struct AutomationSummary: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    /// “Every Monday at 09:00”, “When an email from the bank arrives”
    public var when: String
    /// “Rita”, “Piopio in shop”
    public var runsAs: String
    public var does: String
    /// “Rita’s chat”, “Telegram”, “A conversation in shop”, “Only if it needs you”
    public var tellsYou: String
    /// “This Mac, only while it's awake”
    public var runsOn: String
    /// webhook: where to POST
    public var url: String?
    /// time: the next run, epoch ms
    public var next: Double?
    public init(id: String, name: String, when: String, runsAs: String, does: String, tellsYou: String, runsOn: String, url: String? = nil, next: Double? = nil) { self.id = id; self.name = name; self.when = when; self.runsAs = runsAs; self.does = does; self.tellsYou = tellsYou; self.runsOn = runsOn; self.url = url; self.next = next }
}

/// What starts an automation (docs/spec/27).
public enum AutomationTrigger: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case time, folder, email, webhook
    public var description: String { rawValue }
}

/// The params of `automations.add`.
public struct AutomationsAddParams: Codable, Sendable, Hashable {
    public var automationChange: AutomationChange
    public var prompt: String
    public init(automationChange: AutomationChange, prompt: String) { self.automationChange = automationChange; self.prompt = prompt }
    private enum CodingKeys: String, CodingKey { case prompt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.automationChange = try AutomationChange(from: decoder)
        self.prompt = try c.decode(String.self, forKey: .prompt)
    }
    public func encode(to encoder: Encoder) throws {
        try self.automationChange.encode(to: encoder)
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.prompt, forKey: .prompt)
    }
}

/// The params of `automations.list`.
/// Automations (docs/spec/27): every one, or those a runner or a project has.
public struct AutomationsParams: Codable, Sendable, Hashable {
    public var runsAs: String?
    public var project: String?
    public init(runsAs: String? = nil, project: String? = nil) { self.runsAs = runsAs; self.project = project }
}

/// The result of `automations.list`.
/// Automations (docs/spec/27): every one, or those a runner or a project has.
public struct AutomationsResult: Codable, Sendable, Hashable {
    public var automations: [Automation]
    public init(automations: [Automation]) { self.automations = automations }
}

/// The params of `automations.runs`.
public struct AutomationsRunsParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String?
    public var limit: Double?
    public init(id: String? = nil, limit: Double? = nil) { self.id = id; self.limit = limit }
}

/// The result of `automations.runs`.
public struct AutomationsRunsResult: Codable, Sendable, Hashable {
    public var runs: [AutomationRun]
    public init(runs: [AutomationRun]) { self.runs = runs }
}

/// The params of `automations.update`.
public struct AutomationsUpdateParams: Codable, Sendable, Hashable, Identifiable {
    public var automationChange: AutomationChange
    public var id: String
    public init(automationChange: AutomationChange, id: String) { self.automationChange = automationChange; self.id = id }
    private enum CodingKeys: String, CodingKey { case id }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.automationChange = try AutomationChange(from: decoder)
        self.id = try c.decode(String.self, forKey: .id)
    }
    public func encode(to encoder: Encoder) throws {
        try self.automationChange.encode(to: encoder)
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.id, forKey: .id)
    }
}

/// A command the agent started with bash `background: true` (docs/spec/05-build §9 TM4).
public struct BackgroundProcess: Codable, Sendable, Hashable, Identifiable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case running, exited, stopped
        public var description: String { rawValue }
    }
    public enum Script: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case setup, archive
        public var description: String { rawValue }
    }
    public var id: String
    public var command: String
    public var description: String?
    public var cwd: String
    public var status: Status
    public var exitCode: Int?
    public var startedAt: String
    public var endedAt: String?
    /// Local addresses it printed (a dev server's).
    public var urls: [String]
    /// A project script the engine started in a worktree (docs/spec/52 PJ7): the terminal shows "Setup · worktree".
    public var script: Script?
    public init(id: String, command: String, description: String? = nil, cwd: String, status: Status, exitCode: Int? = nil, startedAt: String, endedAt: String? = nil, urls: [String], script: Script? = nil) { self.id = id; self.command = command; self.description = description; self.cwd = cwd; self.status = status; self.exitCode = exitCode; self.startedAt = startedAt; self.endedAt = endedAt; self.urls = urls; self.script = script }
}

/// Where a user message sits among alternative versions (edits/regenerations) at the same point.
public struct BranchInfo: Codable, Sendable, Hashable {
    public var index: Int
    public var count: Int
    /// Branch ids to pass to `sessions.switchBranch` for the neighbouring versions.
    public var previous: String?
    public var next: String?
    public init(index: Int, count: Int, previous: String? = nil, next: String? = nil) { self.index = index; self.count = count; self.previous = previous; self.next = next }
}

/// The notification of `browser.liveEnded`.
/// A Live View ended there (the browser closed, the cloud went away).
public struct BrowserLiveEndedNotification: Codable, Sendable, Hashable {
    public var liveId: String
    public var reason: String?
    public init(liveId: String, reason: String? = nil) { self.liveId = liveId; self.reason = reason }
}

/// The notification of `browser.liveFrame`.
/// A frame of a Live View (`browser.liveStart`): a JPEG, base64, and the page's size in CSS pixels.
public struct BrowserLiveFrameNotification: Codable, Sendable, Hashable {
    public var liveId: String
    public var data: String
    public var width: Double
    public var height: Double
    public var url: String?
    public init(liveId: String, data: String, width: Double, height: Double, url: String? = nil) { self.liveId = liveId; self.data = data; self.width = width; self.height = height; self.url = url }
}

/// The params of `browser.liveInput`.
/// What you do in a Live View: positions are fractions of the frame; `problem` when it wasn't done (an address refused).
public struct BrowserLiveInputParams: Codable, Sendable, Hashable {
    public var liveId: String
    public var event: LiveInput
    public init(liveId: String, event: LiveInput) { self.liveId = liveId; self.event = event }
}

/// The result of `browser.liveInput`.
/// What you do in a Live View: positions are fractions of the frame; `problem` when it wasn't done (an address refused).
public struct BrowserLiveInputResult: Codable, Sendable, Hashable {
    public var problem: String?
    public init(problem: String? = nil) { self.problem = problem }
}

/// The params of `browser.liveStart`.
/// Live View (docs/spec/30 §4.2, 33 §19): the browser of a conversation away from this Mac (an agent in your cloud or
/// on your server, a chat or Build session on your server), streamed as `browser.liveFrame` notifications to this
/// client until `browser.liveStop` (or `browser.liveEnded`). With no tab yet, a blank one in its profile.
public struct BrowserLiveStartParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The result of `browser.liveStart`.
/// Live View (docs/spec/30 §4.2, 33 §19): the browser of a conversation away from this Mac (an agent in your cloud or
/// on your server, a chat or Build session on your server), streamed as `browser.liveFrame` notifications to this
/// client until `browser.liveStop` (or `browser.liveEnded`). With no tab yet, a blank one in its profile.
public struct BrowserLiveStartResult: Codable, Sendable, Hashable {
    public var liveId: String
    public var url: String?
    public init(liveId: String, url: String? = nil) { self.liveId = liveId; self.url = url }
}

/// The params of `browser.liveStop`.
public struct BrowserLiveStopParams: Codable, Sendable, Hashable {
    public var liveId: String
    public init(liveId: String) { self.liveId = liveId }
}

/// The result of `browser.sites`.
public struct BrowserSitesResult: Codable, Sendable, Hashable {
    public struct Site: Codable, Sendable, Hashable {
        public enum Level: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case allowed, blocked
            public var description: String { rawValue }
        }
        public var site: String
        public var level: Level
        public init(site: String, level: Level) { self.site = site; self.level = level }
    }
    public var sites: [Site]
    public init(sites: [Site]) { self.sites = sites }
}

public struct Budget: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case agent, automation
        public var description: String { rawValue }
    }
    public enum Period: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case month, run
        public var description: String { rawValue }
    }
    /// "agent:<id>", "automation:<id>".
    public var id: String
    public var kind: Kind
    public var name: String
    public var spentUsd: Double
    public var limitUsd: Double
    /// An agent's budget is per month; an automation's per run (its latest run's spend).
    public var period: Period
    /// When a monthly budget starts again (the 1st, local).
    public var resets: String?
    public var ref: ContainerRef?
    /// An automation's id, to open its page.
    public var automation: String?
    public init(id: String, kind: Kind, name: String, spentUsd: Double, limitUsd: Double, period: Period, resets: String? = nil, ref: ContainerRef? = nil, automation: String? = nil) { self.id = id; self.kind = kind; self.name = name; self.spentUsd = spentUsd; self.limitUsd = limitUsd; self.period = period; self.resets = resets; self.ref = ref; self.automation = automation }
}

/// The notification of `budget.changed`.
/// Piopio's monthly budget changed level or held a run (34 OV3): read `stats.budgets` again. `notify`: say it once (80%, 100%).
public struct BudgetChanged: Codable, Sendable, Hashable {
    public var notify: String?
    public init(notify: String? = nil) { self.notify = notify }
}

/// The params of `stats.budget.release`.
/// Your yes at 100%: run one held automation run, or let background work go on for the rest of this month (and run what's held).
public struct BudgetReleaseParams: Codable, Sendable, Hashable {
    public var run: String?
    public var month: Bool?
    public init(run: String? = nil, month: Bool? = nil) { self.run = run; self.month = month }
}

/// The params of `stats.budget.set`.
/// Sets (or, with null, turns off) Piopio's monthly budget.
public struct BudgetSetParams: Codable, Sendable, Hashable {
    public var monthUsd: Double?
    public init(monthUsd: Double?) { self.monthUsd = monthUsd }
    private enum CodingKeys: String, CodingKey { case monthUsd }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.monthUsd, forKey: .monthUsd)
    }
}

/// The result of `stats.budgets`.
/// Every budget Piopio has (34 §5.4): an agent's month, an automation's run.
public struct Budgets: Codable, Sendable, Hashable {
    public var budgets: [Budget]
    public var piopio: PiopioBudget
    public init(budgets: [Budget], piopio: PiopioBudget) { self.budgets = budgets; self.piopio = piopio }
}

/// One person's conversation with an agent elsewhere, oldest first.
public struct CarriedConversation: Codable, Sendable, Hashable {
    public var contactId: String
    public var entries: [CarriedEntry]
    public init(contactId: String, entries: [CarriedEntry]) { self.contactId = contactId; self.entries = entries }
}

/// An entry of an agent's conversation on its way back to the Mac (docs/spec/30 §3.2): written there as it is.
public struct CarriedEntry: Codable, Sendable, Hashable {
    public var kind: String
    public var data: JSONValue?
    public var model: [JSONValue]?
    public init(kind: String, data: JSONValue? = nil, model: [JSONValue]? = nil) { self.kind = kind; self.data = data; self.model = model }
}

public struct CatalogChanged: Codable, Sendable, Hashable {
    public var upserted: [SessionSummary]
    public var removed: [ContainerRef]
    public init(upserted: [SessionSummary], removed: [ContainerRef]) { self.upserted = upserted; self.removed = removed }
}

/// The params of `sessions.changes`.
/// Build: files that differ from the session's first checkpoint (or the latest), with line counts.
public struct ChangesParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var since: ChangesSince
    public init(ref: ContainerRef, since: ChangesSince) { self.ref = ref; self.since = since }
}

/// The result of `sessions.changes`.
/// Build: files that differ from the session's first checkpoint (or the latest), with line counts.
public struct ChangesResult: Codable, Sendable, Hashable {
    public var base: String?
    public var files: [FileChange]
    /// Since "session", in a git repository: paths in `files` you had already changed and not committed when the session began.
    public var before: [String]?
    public init(base: String? = nil, files: [FileChange], before: [String]? = nil) { self.base = base; self.files = files; self.before = before }
}

/// Compared with the session's first checkpoint, or its latest one (the last turn).
public enum ChangesSince: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case session, turn
    public var description: String { rawValue }
}

public enum ChannelKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case telegram, slack
    public var description: String { rawValue }
}

public struct ChannelStatus: Codable, Sendable, Hashable, Identifiable {
    public struct Broken: Codable, Sendable, Hashable {
        public var at: String
        public var why: String
        public init(at: String, why: String) { self.at = at; self.why = why }
    }
    public var id: ChannelKind
    public var name: String
    public var connected: Bool
    public var paired: Bool
    public var place: String?
    public var team: String?
    public var approve: Bool
    public var broken: Broken?
    public var refused: [RefusedPerson]
    public var places: [AnswerPlace]?
    public var refusedPlaces: [RefusedPlace]?
    public init(id: ChannelKind, name: String, connected: Bool, paired: Bool, place: String? = nil, team: String? = nil, approve: Bool, broken: Broken? = nil, refused: [RefusedPerson], places: [AnswerPlace]? = nil, refusedPlaces: [RefusedPlace]? = nil) { self.id = id; self.name = name; self.connected = connected; self.paired = paired; self.place = place; self.team = team; self.approve = approve; self.broken = broken; self.refused = refused; self.places = places; self.refusedPlaces = refusedPlaces }
}

/// The params of `channels.answerIn`.
public struct ChannelsAnswerInParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public var channel: ChannelKind
    public var place: String
    public var on: Bool
    public init(agent: String, channel: ChannelKind, place: String, on: Bool) { self.agent = agent; self.channel = channel; self.place = place; self.on = on }
}

/// The params of `channels.approve`.
public struct ChannelsApproveParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public var channel: ChannelKind
    public var on: Bool
    public init(agent: String, channel: ChannelKind, on: Bool) { self.agent = agent; self.channel = channel; self.on = on }
}

/// The notification of `channels.changed`.
public struct ChannelsChangedNotification: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public init(agent: String) { self.agent = agent }
}

/// The params of `channels.disconnect`.
public struct ChannelsDisconnectParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public var channel: ChannelKind
    public init(agent: String, channel: ChannelKind) { self.agent = agent; self.channel = channel }
}

/// The params of `channels.letIn`.
public struct ChannelsLetInParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public var channel: ChannelKind
    public var person: String
    public init(agent: String, channel: ChannelKind, person: String) { self.agent = agent; self.channel = channel; self.person = person }
}

/// The params of `channels.prefer`.
public struct ChannelsPreferParams: Codable, Sendable, Hashable {
    public enum Channel: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case inapp, telegram, slack
        public var description: String { rawValue }
    }
    /// The agent's id
    public var agent: String
    public var channel: Channel
    public init(agent: String, channel: Channel) { self.agent = agent; self.channel = channel }
}

/// The params of `channels.slackCancel`.
public struct ChannelsSlackCancelParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public init(agent: String) { self.agent = agent }
}

/// The params of `channels.slackCode`.
public struct ChannelsSlackCodeParams: Codable, Sendable, Hashable {
    public var code: String
    public init(code: String) { self.code = code }
}

/// The params of `channels.slackKeys`.
public struct ChannelsSlackKeysParams: Codable, Sendable, Hashable {
    public struct Keys: Codable, Sendable, Hashable {
        public var bot: String
        public var app: String
        public init(bot: String, app: String) { self.bot = bot; self.app = app }
    }
    /// The agent's id
    public var agent: String
    public var keys: Keys?
    public var owner: String?
    public init(agent: String, keys: Keys? = nil, owner: String? = nil) { self.agent = agent; self.keys = keys; self.owner = owner }
}

/// The result of `channels.slackKeys`.
public struct ChannelsSlackKeysResult: Codable, Sendable, Hashable {
    public var workspace: String
    public var code: String?
    public var until: String?
    public init(workspace: String, code: String? = nil, until: String? = nil) { self.workspace = workspace; self.code = code; self.until = until }
}

/// The params of `channels.slackMake`.
public struct ChannelsSlackMakeParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public var team: String
    public init(agent: String, team: String) { self.agent = agent; self.team = team }
}

/// The result of `channels.slackMake`.
public struct ChannelsSlackMakeResult: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case connected, waiting
        public var description: String { rawValue }
    }
    public var state: State
    public var workspace: String
    public init(state: State, workspace: String) { self.state = state; self.workspace = workspace }
}

/// The params of `channels.slackPage`.
public struct ChannelsSlackPageParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public init(agent: String) { self.agent = agent }
}

/// The result of `channels.slackPage`.
public struct ChannelsSlackPageResult: Codable, Sendable, Hashable {
    public var url: String
    public init(url: String) { self.url = url }
}

/// The result of `channels.slackSignIn`.
public struct ChannelsSlackSignInResult: Codable, Sendable, Hashable {
    public var line: String
    public init(line: String) { self.line = line }
}

/// The params of `channels.slackSignOut`.
public struct ChannelsSlackSignOutParams: Codable, Sendable, Hashable {
    public var team: String
    public init(team: String) { self.team = team }
}

/// The params of `channels.status`.
public struct ChannelsStatusParams: Codable, Sendable, Hashable {
    /// The agent's id
    public var agent: String
    public init(agent: String) { self.agent = agent }
}

/// A snapshot of the working tree before a turn changed files (Build, docs/spec/05-build §7).
public struct CheckpointItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var at: String
    public var checkpointId: String
    /// "Session start", "Before turn 3", "Before restore".
    public var label: String
    /// Files that changed since the previous checkpoint.
    public var files: Int?
    public init(id: String, at: String, checkpointId: String, label: String, files: Int? = nil) { self.id = id; self.at = at; self.checkpointId = checkpointId; self.label = label; self.files = files }
    private enum CodingKeys: String, CodingKey { case id, at, checkpointId, label, files, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.checkpointId = try c.decode(String.self, forKey: .checkpointId)
        self.label = try c.decode(String.self, forKey: .label)
        self.files = try c.decodeIfPresent(Int.self, forKey: .files)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("checkpoint", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.checkpointId, forKey: .checkpointId)
        try c.encode(self.label, forKey: .label)
        try c.encodeIfPresent(self.files, forKey: .files)
    }
}

/// The notification of `cloud.auth`.
/// A step of signing in to Cloudflare (`cloud.signIn`): the page to open, or where it is.
public struct CloudAuthNotification: Codable, Sendable, Hashable {
    public var event: ProviderAuthEvent
    public init(event: ProviderAuthEvent) { self.event = event }
}

/// The params of `cloud.backup`.
/// Your own server's data to a file on this Mac (docs/spec/33 §18), encrypted here with `password` (at least 8
/// characters; it never leaves the Mac). The server pauses while it's copied, then restarts.
public struct CloudBackupParams: Codable, Sendable, Hashable {
    public var path: String
    public var password: String
    public init(path: String, password: String) { self.path = path; self.password = password }
}

/// The result of `cloud.backup`.
/// Your own server's data to a file on this Mac (docs/spec/33 §18), encrypted here with `password` (at least 8
/// characters; it never leaves the Mac). The server pauses while it's copied, then restarts.
public struct CloudBackupResult: Codable, Sendable, Hashable {
    public var path: String
    public var bytes: Int
    public init(path: String, bytes: Int) { self.path = path; self.bytes = bytes }
}

/// The params of `cloud.connect`.
/// Connects to a Worker already deployed: its address and owner token (checked before anything is saved).
public struct CloudConnectParams: Codable, Sendable, Hashable {
    public var url: String
    public var token: String
    public init(url: String, token: String) { self.url = url; self.token = token }
}

/// The params of `cloud.disconnect`.
/// Forgets the cloud on this Mac. Refused while agents or conversations are there (bring them back first). `CONFLICT`:
/// they are, but it doesn't answer, so they can't come back; the message says what's lost, and `leaveBehind`
/// disconnects all the same. One that answers refuses with it too.
public struct CloudDisconnectParams: Codable, Sendable, Hashable {
    public var leaveBehind: Bool?
    public init(leaveBehind: Bool? = nil) { self.leaveBehind = leaveBehind }
}

/// The params of `cloud.githubCancelSignIn`.
public struct CloudGithubCancelSignInParams: Codable, Sendable, Hashable {
    public var loginId: String
    public init(loginId: String) { self.loginId = loginId }
}

/// The result of `cloud.githubSignIn`.
/// Signs your server in to GitHub by device code; the steps arrive as `github.auth` notifications, as on the Mac.
public struct CloudGithubSignInResult: Codable, Sendable, Hashable {
    public var loginId: String
    public init(loginId: String) { self.loginId = loginId }
}

/// A memory record on its way between the Mac and the cloud: its partition (the bank is `<agent>/<partition>`).
public struct CloudMemory: Codable, Sendable, Hashable {
    public enum CreatedBy: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case agent, user, extraction
        public var description: String { rawValue }
    }
    public var partition: String
    public var text: String
    public var kind: String
    public var createdBy: CreatedBy
    public var at: String
    public var tags: [String]?
    public var pinned: Bool?
    public init(partition: String, text: String, kind: String, createdBy: CreatedBy, at: String, tags: [String]? = nil, pinned: Bool? = nil) { self.partition = partition; self.text = text; self.kind = kind; self.createdBy = createdBy; self.at = at; self.tags = tags; self.pinned = pinned }
}

/// A conversation on its way to your cloud (docs/spec/55 §4.4): `waiting` for its answer to end, `moving`, or `failed`
/// (`problem` says why; it stays until it's dismissed or moved). `next`: what it's asked once it's there; after a
/// failure, what wasn't sent.
public struct CloudMove: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case waiting, moving, failed
        public var description: String { rawValue }
    }
    public var state: State
    public var problem: String?
    public var next: String?
    public init(state: State, problem: String? = nil, next: String? = nil) { self.state = state; self.problem = problem; self.next = next }
}

/// Setting up your cloud as it goes (docs/spec/30 §3.3, 33 §4): kept by the engine, so it goes on with Settings closed
/// or the app quit, and is still known after the engine stopped halfway (`interrupted`). `steps` in order; `left` is what
/// it made that may still be there (a rented machine, an install over SSH) after it failed, was cancelled or interrupted:
/// Remove takes it away. Never secrets.
public struct CloudOperation: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case setup, rent, ssh
        public var description: String { rawValue }
    }
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case running, done, failed, cancelled, interrupted
        public var description: String { rawValue }
    }
    public struct Step: Codable, Sendable, Hashable, Identifiable {
        public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case pending, active, done, failed
            public var description: String { rawValue }
        }
        public var id: String
        public var label: String
        public var state: State
        public init(id: String, label: String, state: State) { self.id = id; self.label = label; self.state = state }
    }
    public struct Left: Codable, Sendable, Hashable {
        public enum Provider: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case hetzner, ssh
            public var description: String { rawValue }
        }
        public var provider: Provider
        public var name: String
        public init(provider: Provider, name: String) { self.provider = provider; self.name = name }
    }
    public var id: String
    public var kind: Kind
    public var title: String
    public var state: State
    public var steps: [Step]
    /// What's happening now, in a line (the step's detail).
    public var detail: String?
    public var error: String?
    public var left: Left?
    public var startedAt: String
    public var endedAt: String?
    public init(id: String, kind: Kind, title: String, state: State, steps: [Step], detail: String? = nil, error: String? = nil, left: Left? = nil, startedAt: String, endedAt: String? = nil) { self.id = id; self.kind = kind; self.title = title; self.state = state; self.steps = steps; self.detail = detail; self.error = error; self.left = left; self.startedAt = startedAt; self.endedAt = endedAt }
}

/// The notification of `cloud.operation`.
/// The last setup of your cloud, going or ended without being dismissed (`cloud.operation` says each change).
/// Setting up your cloud moved on (a step, its end): the operation as it is now.
public struct CloudOperationNotification: Codable, Sendable, Hashable {
    public var operation: CloudOperation
    public init(operation: CloudOperation) { self.operation = operation }
}

/// The result of `cloud.operation`.
/// The last setup of your cloud, going or ended without being dismissed (`cloud.operation` says each change).
public struct CloudOperationResult: Codable, Sendable, Hashable {
    public var operation: CloudOperation?
    public init(operation: CloudOperation? = nil) { self.operation = operation }
}

/// The params of `cloud.pair`.
/// Pairs with a Piopio Server (docs/spec/33 §4.2): its address and the code it printed. The server gives this Mac its
/// owner token for the code (once); a certificate no authority signed is pinned; this Mac's model key goes to it.
public struct CloudPairParams: Codable, Sendable, Hashable {
    public var url: String
    public var code: String
    public init(url: String, code: String) { self.url = url; self.code = code }
}

/// The params of `cloud.private`.
/// Private only (docs/spec/33 §5): your server joins your tailnet (Tailscale; `authKey` when it isn't on one yet),
/// this Mac checks it reaches it there, then the server closes its public door (and a rented one's firewall opens
/// nothing). `on: false` opens it again.
public struct CloudPrivateParams: Codable, Sendable, Hashable {
    public var on: Bool
    public var authKey: String?
    public init(on: Bool, authKey: String? = nil) { self.on = on; self.authKey = authKey }
}

/// The params of `cloud.rentOptions`.
/// Rent one (docs/spec/33 §4.1): the sizes and places a provider token can rent, with their monthly price, and the recommended one.
public struct CloudRentOptionsParams: Codable, Sendable, Hashable {
    public enum Provider: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case hetzner
        public var description: String { rawValue }
    }
    public var provider: Provider
    public var apiToken: String
    public init(provider: Provider, apiToken: String) { self.provider = provider; self.apiToken = apiToken }
}

/// The result of `cloud.rentOptions`.
/// Rent one (docs/spec/33 §4.1): the sizes and places a provider token can rent, with their monthly price, and the recommended one.
public struct CloudRentOptionsResult: Codable, Sendable, Hashable {
    public struct Option: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var label: String
        public var cores: Double
        public var memoryGB: Double
        public var diskGB: Double
        public var monthlyEur: Double?
        public var locations: [String]
        public init(id: String, label: String, cores: Double, memoryGB: Double, diskGB: Double, monthlyEur: Double? = nil, locations: [String]) { self.id = id; self.label = label; self.cores = cores; self.memoryGB = memoryGB; self.diskGB = diskGB; self.monthlyEur = monthlyEur; self.locations = locations }
    }
    public struct Recommended: Codable, Sendable, Hashable {
        public var serverType: String
        public var location: String
        public init(serverType: String, location: String) { self.serverType = serverType; self.location = location }
    }
    public struct Location: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var label: String
        public init(id: String, label: String) { self.id = id; self.label = label }
    }
    public var options: [Option]
    public var recommended: Recommended?
    public var locations: [Location]
    public init(options: [Option], recommended: Recommended? = nil, locations: [Location]) { self.options = options; self.recommended = recommended; self.locations = locations }
}

/// The params of `cloud.rent`.
/// Rents a server and pairs with it (docs/spec/33 §4.1): about three minutes. A machine that doesn't come up is
/// deleted again, so nothing is billed for it.
public struct CloudRentParams: Codable, Sendable, Hashable {
    public enum Provider: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case hetzner
        public var description: String { rawValue }
    }
    public var provider: Provider
    public var apiToken: String
    public var serverType: String
    public var location: String
    public init(provider: Provider, apiToken: String, serverType: String, location: String) { self.provider = provider; self.apiToken = apiToken; self.serverType = serverType; self.location = location }
}

/// The params of `cloud.restore`.
/// Your own server's data from such a file: what it had is kept aside there; it stays paired, with its keys.
public struct CloudRestoreParams: Codable, Sendable, Hashable {
    public var path: String
    public var password: String
    public init(path: String, password: String) { self.path = path; self.password = password }
}

/// The params of `cloud.serverCommand`.
/// The one command that starts a server by hand (docs/spec/33 §4 path C), for the address the Mac will reach it at:
/// this Piopio's image and version, ready to paste, nothing to edit.
public struct CloudServerCommandParams: Codable, Sendable, Hashable {
    public var address: String
    public init(address: String) { self.address = address }
}

/// The result of `cloud.serverCommand`.
/// The one command that starts a server by hand (docs/spec/33 §4 path C), for the address the Mac will reach it at:
/// this Piopio's image and version, ready to paste, nothing to edit.
public struct CloudServerCommandResult: Codable, Sendable, Hashable {
    public var command: String
    public init(command: String) { self.command = command }
}

/// The params of `cloud.setup`.
/// Connect with a Cloudflare API token: Piopio deploys its Worker to your account, makes the owner token itself and
/// gives it your OpenRouter key. With several accounts and no `accountId`, it returns `accounts` to pick from.
/// Without `apiToken`: with the sign-in `cloud.signIn` made (docs/spec/30 §3.3), as the token it stands for. Several
/// accounts and none picked: they come back to choose from.
public struct CloudSetupParams: Codable, Sendable, Hashable {
    public var apiToken: String?
    public var accountId: String?
    public init(apiToken: String? = nil, accountId: String? = nil) { self.apiToken = apiToken; self.accountId = accountId }
}

/// The result of `cloud.setup`.
/// Connect with a Cloudflare API token: Piopio deploys its Worker to your account, makes the owner token itself and
/// gives it your OpenRouter key. With several accounts and no `accountId`, it returns `accounts` to pick from.
/// Without `apiToken`: with the sign-in `cloud.signIn` made (docs/spec/30 §3.3), as the token it stands for. Several
/// accounts and none picked: they come back to choose from.
public struct CloudSetupResult: Codable, Sendable, Hashable {
    public struct Account: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public var status: CloudStatus?
    public var accounts: [Account]?
    public init(status: CloudStatus? = nil, accounts: [Account]? = nil) { self.status = status; self.accounts = accounts }
}

/// The result of `cloud.signInOffered`.
/// Whether this Piopio can sign in to Cloudflare in the browser (its OAuth client is registered).
public struct CloudSignInOfferedResult: Codable, Sendable, Hashable {
    public var offered: Bool
    public init(offered: Bool) { self.offered = offered }
}

/// The result of `cloud.signIn`.
/// Sign in to Cloudflare in the browser (docs/spec/30 §3.3): answers once you've allowed Piopio there (the page to open
/// comes as `cloud.auth`), with the accounts it can reach; its tokens stay in the Keychain for `cloud.setup`.
public struct CloudSignInResult: Codable, Sendable, Hashable {
    public struct Account: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public var accounts: [Account]
    public init(accounts: [Account]) { self.accounts = accounts }
}

/// The params of `cloud.sshCheck`.
/// Over SSH, step 1 (docs/spec/33 §4 path B): signs in to `address` (user@host, or an alias in your SSH config) with
/// your SSH keys and says what installing would do (`notes`), whether Docker must be installed first (ask the user),
/// or why it can't (`problem`).
public struct CloudSshCheckParams: Codable, Sendable, Hashable {
    public var address: String
    public init(address: String) { self.address = address }
}

/// The result of `cloud.sshCheck`.
/// Over SSH, step 1 (docs/spec/33 §4 path B): signs in to `address` (user@host, or an alias in your SSH config) with
/// your SSH keys and says what installing would do (`notes`), whether Docker must be installed first (ask the user),
/// or why it can't (`problem`).
public struct CloudSshCheckResult: Codable, Sendable, Hashable {
    public enum System: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case linux, mac
        public var description: String { rawValue }
    }
    public var name: String
    public var system: System?
    public var arch: String
    public var ready: Bool
    public var needsDocker: Bool
    public var problem: String?
    public var notes: [String]
    public init(name: String, system: System? = nil, arch: String, ready: Bool, needsDocker: Bool, problem: String? = nil, notes: [String]) { self.name = name; self.system = system; self.arch = arch; self.ready = ready; self.needsDocker = needsDocker; self.problem = problem; self.notes = notes }
}

/// The params of `cloud.sshInstall`.
/// Over SSH, step 2: installs a Piopio Server there (Docker's image on Linux, natively with a launch agent on a Mac)
/// with a code this Mac made, and pairs with it on `port` (default 8443). `installDocker` only after the user said yes.
public struct CloudSshInstallParams: Codable, Sendable, Hashable {
    public var address: String
    public var port: Double?
    public var installDocker: Bool?
    public init(address: String, port: Double? = nil, installDocker: Bool? = nil) { self.address = address; self.port = port; self.installDocker = installDocker }
}

/// Your cloud as the Mac sees it (docs/spec/30 K1).
public struct CloudStatus: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case worker, server
        public var description: String { rawValue }
    }
    public struct Machine: Codable, Sendable, Hashable {
        public enum Provider: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case hetzner, ssh
            public var description: String { rawValue }
        }
        public enum System: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case linux, mac
            public var description: String { rawValue }
        }
        public var provider: Provider
        public var name: String
        public var location: String?
        public var serverType: String?
        public var monthlyEur: Double?
        public var system: System?
        public init(provider: Provider, name: String, location: String? = nil, serverType: String? = nil, monthlyEur: Double? = nil, system: System? = nil) { self.provider = provider; self.name = name; self.location = location; self.serverType = serverType; self.monthlyEur = monthlyEur; self.system = system }
    }
    public enum Bridge: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case connected, connecting, off
        public var description: String { rawValue }
    }
    public struct Factories: Codable, Sendable, Hashable {
        public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case ready, update, no
            public var description: String { rawValue }
        }
        public var state: State
        public var why: String?
        public init(state: State, why: String? = nil) { self.state = state; self.why = why }
    }
    public struct Private: Codable, Sendable, Hashable {
        public var address: String
        public init(address: String) { self.address = address }
    }
    public struct Agent: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var avatar: String?
        public var deployedAt: String
        public init(id: String, name: String, avatar: String? = nil, deployedAt: String) { self.id = id; self.name = name; self.avatar = avatar; self.deployedAt = deployedAt }
    }
    public var connected: Bool
    public var url: String?
    /// It answered `/v1/health` just now (false: offline, or the token stopped working; see `error`). `error` with it
    /// reachable says what it still needs to run agents (a server without this Mac's model key).
    public var reachable: Bool?
    public var version: String?
    public var error: String?
    public var connectedAt: String?
    /// Piopio deployed it with your Cloudflare token, so it can update it (`cloud.update`).
    public var managed: Bool?
    /// A Worker Piopio deployed, from another version than this Piopio: `cloud.update` would change it. Absent: not known.
    public var updateAvailable: Bool?
    /// Which kind of cloud: your Cloudflare Worker, or a Piopio Server (docs/spec/33). Absent: a Worker.
    public var kind: Kind?
    /// A server's certificate this Mac pinned when it paired (SHA-256), when no public authority signed it.
    public var fingerprint: String?
    /// A server Piopio made: rented for you (docs/spec/33 §4.1: where, what size, what it costs a month; Remove deletes
    /// it) or installed over SSH on a machine you have (§4 path B: `name` is user@host; Update installs this Piopio's
    /// server again, Remove uninstalls it).
    public var machine: Machine?
    /// The Mac Bridge (docs/spec/30 §5, K5), with a Cloudflare cloud: whether this Mac is reachable from it now, so cloud
    /// agents can use its Apple apps.
    public var bridge: Bridge?
    /// Whether factories can run on your server (docs/spec/56 §17): `update` when it's older than them, `no` with why. Absent: a Worker, or not known.
    public var factories: Factories?
    /// Private only (docs/spec/33 §5): your server is reachable on your tailnet only, at this address.
    public var `private`: Private?
    /// The agents the Worker's registry lists.
    public var agents: [Agent]
    public init(connected: Bool, url: String? = nil, reachable: Bool? = nil, version: String? = nil, error: String? = nil, connectedAt: String? = nil, managed: Bool? = nil, updateAvailable: Bool? = nil, kind: Kind? = nil, fingerprint: String? = nil, machine: Machine? = nil, bridge: Bridge? = nil, factories: Factories? = nil, private: Private? = nil, agents: [Agent]) { self.connected = connected; self.url = url; self.reachable = reachable; self.version = version; self.error = error; self.connectedAt = connectedAt; self.managed = managed; self.updateAvailable = updateAvailable; self.kind = kind; self.fingerprint = fingerprint; self.machine = machine; self.bridge = bridge; self.factories = factories; self.`private` = `private`; self.agents = agents }
}

/// The result of `sessions.commands`.
/// Build: what `/` offers besides Piopio's own commands: pi prompt templates, skills and extension commands.
/// `source`: skills, the folder they were found in ("~/.agents/skills"), so the app can say where they come from.
public struct CommandsResult: Codable, Sendable, Hashable {
    public var commands: [SessionCommand]
    public init(commands: [SessionCommand]) { self.commands = commands }
}

/// Where a comment is (71 CV2, CV3): the element under it, as the page's isolated script read it, and the point within
/// it. Piopio finds the element again by `selector`, then by `role`, `name` and `text`; `x` and `y` are where in it, from
/// 0 to 1. An area is `width` × `height` page pixels from that point.
public struct CommentAnchor: Codable, Sendable, Hashable {
    public struct Frame: Codable, Sendable, Hashable {
        public var x: Double
        public var y: Double
        public var width: Double
        public var height: Double
        public init(x: Double, y: Double, width: Double, height: Double) { self.x = x; self.y = y; self.width = width; self.height = height }
    }
    public var selector: String?
    public var tag: String?
    public var role: String?
    public var name: String?
    public var text: String?
    public var x: Double
    public var y: Double
    public var width: Double?
    public var height: Double?
    /// The element's outer HTML, at most 2 KB, for the model.
    public var html: String?
    /// The computed styles that decide how it looks ("font: 600 22px; margin: 0 0 16px"), for the model.
    public var styles: String?
    /// On a simulator's screen (71 C5): the box of the words under the pin (`name`), as fractions of the screen, read from
    /// the screen with text recognition. There `x` and `y` are fractions of the screen too, and an area's `width` and
    /// `height`.
    public var frame: Frame?
    public init(selector: String? = nil, tag: String? = nil, role: String? = nil, name: String? = nil, text: String? = nil, x: Double, y: Double, width: Double? = nil, height: Double? = nil, html: String? = nil, styles: String? = nil, frame: Frame? = nil) { self.selector = selector; self.tag = tag; self.role = role; self.name = name; self.text = text; self.x = x; self.y = y; self.width = width; self.height = height; self.html = html; self.styles = styles; self.frame = frame }
}

/// One send: the message it became, word for word, so the transcript can draw the user message that starts with it as comments (71 §3, step 5).
public struct CommentBatch: Codable, Sendable, Hashable {
    public var text: String
    public var surface: CommentSurface
    public var ids: [String]
    public var at: String
    /// The whole view as it was sent, kept on this Mac: Before shows it (71 DS3).
    public var picture: String?
    public init(text: String, surface: CommentSurface, ids: [String], at: String, picture: String? = nil) { self.text = text; self.surface = surface; self.ids = ids; self.at = at; self.picture = picture }
}

/// A comment to send: new (with `anchor`), or your reply in the thread of `id`. `crop` is a JPEG of its spot, base64.
public struct CommentDraft: Codable, Sendable, Hashable, Identifiable {
    public var id: String?
    public var text: String
    public var anchor: CommentAnchor?
    public var crop: String?
    public init(id: String? = nil, text: String, anchor: CommentAnchor? = nil, crop: String? = nil) { self.id = id; self.text = text; self.anchor = anchor; self.crop = crop }
}

/// A comment that was sent (drafts stay in the app). `id` is what the model answers to: "c3", numbered per conversation.
public struct CommentInfo: Codable, Sendable, Hashable, Identifiable {
    public struct After: Codable, Sendable, Hashable {
        public var path: String
        public var answer: String
        public init(path: String, answer: String) { self.path = path; self.answer = answer }
    }
    public var id: String
    public var n: Int
    public var surface: CommentSurface
    public var anchor: CommentAnchor
    public var thread: [CommentNote]
    /// sent until Piopio answers; then the status of its last answer (71 RS1).
    public var status: CommentStatus
    /// Only you resolve (71 RS3).
    public var resolved: Bool
    public var at: String
    /// The crop sent with it, kept on this Mac: how its spot looked (71 RS5).
    public var before: String?
    /// How its spot looked after Piopio's done answer at `answer` (that note's `at`), taken by the app (71 RS5).
    public var after: After?
    public init(id: String, n: Int, surface: CommentSurface, anchor: CommentAnchor, thread: [CommentNote], status: CommentStatus, resolved: Bool, at: String, before: String? = nil, after: After? = nil) { self.id = id; self.n = n; self.surface = surface; self.anchor = anchor; self.thread = thread; self.status = status; self.resolved = resolved; self.at = at; self.before = before; self.after = after }
}

/// One line of a comment's thread: yours, or Piopio's answer with the status it gave.
public struct CommentNote: Codable, Sendable, Hashable {
    public enum By: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case you, piopio
        public var description: String { rawValue }
    }
    public var by: By
    public var text: String
    public var at: String
    public var status: CommentStatus?
    public init(by: By, text: String, at: String, status: CommentStatus? = nil) { self.by = by; self.text = text; self.at = at; self.status = status }
}

public enum CommentStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case sent, done, question, notDone = "not_done"
    public var description: String { rawValue }
}

/// What a comment is on: a visual of the conversation (by its title, as 25 §3.4 replaces them), an HTML file, or a page
/// of your app in the Browser's project preview (71 DS4).
public struct CommentSurface: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case visual, file, page, screen
        public var description: String { rawValue }
    }
    /// `screen`: a simulator's screen in the Simulator panel (71 C5), the app as it shows there.
    public var kind: Kind
    /// A visual's title, trimmed and lowercased; a file's absolute path; a page's local address and path, without the
    /// query ("localhost:5173/invoices"). Comments on the same key are one surface.
    public var key: String
    /// What the message and the View tab call it: the visual's title or the file's name.
    public var title: String
    public var path: String?
    public init(kind: Kind, key: String, title: String, path: String? = nil) { self.kind = kind; self.key = key; self.title = title; self.path = path }
}

/// The params of `comments.after`.
/// How a comment's spot looks after Piopio's done answer at `answer` (a JPEG, base64), taken by the app (71 RS5).
public struct CommentsAfterParams: Codable, Sendable, Hashable, Identifiable {
    public var ref: ContainerRef
    public var id: String
    public var answer: String
    public var data: String
    public init(ref: ContainerRef, id: String, answer: String, data: String) { self.ref = ref; self.id = id; self.answer = answer; self.data = data }
}

/// The notification of `comments.changed`.
/// A conversation's comments changed (sent, answered, resolved; docs/spec/71): `comments.list` again.
public struct CommentsChangedNotification: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The params of `comments.delete`.
public struct CommentsDeleteParams: Codable, Sendable, Hashable, Identifiable {
    public var ref: ContainerRef
    public var id: String
    public init(ref: ContainerRef, id: String) { self.ref = ref; self.id = id }
}

/// The params of `comments.list`.
/// The conversation's comments on what you see (docs/spec/71), with each send as its message.
public struct CommentsListParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The result of `comments.list`.
/// The conversation's comments on what you see (docs/spec/71), with each send as its message.
public struct CommentsListResult: Codable, Sendable, Hashable {
    public var comments: [CommentInfo]
    public var batches: [CommentBatch]
    public init(comments: [CommentInfo], batches: [CommentBatch]) { self.comments = comments; self.batches = batches }
}

/// The params of `comments.resolve`.
/// Resolve or reopen comments: only you do (71 RS3).
public struct CommentsResolveParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var ids: [String]
    public var resolved: Bool
    public init(ref: ContainerRef, ids: [String], resolved: Bool) { self.ref = ref; self.ids = ids; self.resolved = resolved }
}

/// The params of `comments.send`.
/// Sends comments on one surface together (71 CV4): they're kept, and become one message with a crop of each spot,
/// and `page`, a JPEG of the whole view. Queued like a message while a turn runs.
public struct CommentsSendParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var surface: CommentSurface
    public var comments: [CommentDraft]
    public var note: String?
    public var page: String?
    public init(ref: ContainerRef, surface: CommentSurface, comments: [CommentDraft], note: String? = nil, page: String? = nil) { self.ref = ref; self.surface = surface; self.comments = comments; self.note = note; self.page = page }
}

/// The result of `comments.send`.
/// Sends comments on one surface together (71 CV4): they're kept, and become one message with a crop of each spot,
/// and `page`, a JPEG of the whole view. Queued like a message while a turn runs.
public struct CommentsSendResult: Codable, Sendable, Hashable {
    public enum Disposition: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case started, queued
        public var description: String { rawValue }
    }
    public var ids: [String]
    public var disposition: Disposition
    public init(ids: [String], disposition: Disposition) { self.ids = ids; self.disposition = disposition }
}

/// The params of `comments.viewing`.
/// What you have open to comment on, in the View tab or the Browser's preview (`open`), or that you closed it: Piopio
/// asks on a pin only there (71 RS4). Not kept: a restart forgets it until the app says it again.
public struct CommentsViewingParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var surface: CommentSurface
    public var `open`: Bool
    public init(ref: ContainerRef, surface: CommentSurface, open: Bool) { self.ref = ref; self.surface = surface; self.`open` = `open` }
}

public struct CompactionItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var at: String
    public var summary: String
    /// What making the summary cost (a model request of its own), when the runner reports it: the usage ledger counts it.
    public var usage: Usage?
    public init(id: String, at: String, summary: String, usage: Usage? = nil) { self.id = id; self.at = at; self.summary = summary; self.usage = usage }
    private enum CodingKeys: String, CodingKey { case id, at, summary, usage, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.summary = try c.decode(String.self, forKey: .summary)
        self.usage = try c.decodeIfPresent(Usage.self, forKey: .usage)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("compaction", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.summary, forKey: .summary)
        try c.encodeIfPresent(self.usage, forKey: .usage)
    }
}

/// An app by its bundle id, with the name the user knows it by.
public struct ComputerApp: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public init(id: String, name: String) { self.id = id; self.name = name }
}

/// Computer use (docs/spec/23 §4.4, 48): what the model may do in one Mac app. `see`: read its windows; `ask`: read, and
/// each action asks; `use`: act beside you; `full`: also take the real pointer without asking again; `blocked`: nothing.
public enum ComputerLevel: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case see, ask, use, full, blocked
    public var description: String { rawValue }
}

/// The params of `computer.setApp`.
/// An app's level for every conversation; "none" removes it (then it asks). Apps on the never list refuse.
public struct ComputerSetAppParams: Codable, Sendable, Hashable, Identifiable {
    public enum Level: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case see, ask, use, full, blocked, none
        public var description: String { rawValue }
    }
    public var id: String
    public var name: String
    public var level: Level
    public init(id: String, name: String, level: Level) { self.id = id; self.name = name; self.level = level }
}

/// The params of `computer.set`.
public struct ComputerSetParams: Codable, Sendable, Hashable {
    public enum KeepPictures: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case conversation, sevenDays = "7d", none
        public var description: String { rawValue }
    }
    public var enabled: Bool?
    public var browsersAct: Bool?
    public var steps: Int?
    public var keepPictures: KeepPictures?
    public init(enabled: Bool? = nil, browsersAct: Bool? = nil, steps: Int? = nil, keepPictures: KeepPictures? = nil) { self.enabled = enabled; self.browsersAct = browsersAct; self.steps = steps; self.keepPictures = keepPictures }
}

/// Settings › Computer use (23 §5): off until you turn it on (CU8).
public struct ComputerSettings: Codable, Sendable, Hashable {
    public struct App: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var level: ComputerLevel
        public init(id: String, name: String, level: ComputerLevel) { self.id = id; self.name = name; self.level = level }
    }
    public enum KeepPictures: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case conversation, sevenDays = "7d", none
        public var description: String { rawValue }
    }
    public var enabled: Bool
    /// Apps you've given a level (always), by bundle id.
    public var apps: [App]
    /// Never, whatever you allow (23 §4.2): shown, not editable.
    public var never: [ComputerApp]
    /// Terminals: every action asks, whatever the level.
    public var askEveryTime: [ComputerApp]
    /// Browsers are look-only unless this is on (CU6).
    public var browsers: [ComputerApp]
    public var browsersAct: Bool
    /// Actions in one turn before it checks in (default 50).
    public var steps: Int
    /// Pictures of the windows it saw: with the conversation (default), 7 days, or not kept.
    public var keepPictures: KeepPictures
    public init(enabled: Bool, apps: [App], never: [ComputerApp], askEveryTime: [ComputerApp], browsers: [ComputerApp], browsersAct: Bool, steps: Int, keepPictures: KeepPictures) { self.enabled = enabled; self.apps = apps; self.never = never; self.askEveryTime = askEveryTime; self.browsers = browsers; self.browsersAct = browsersAct; self.steps = steps; self.keepPictures = keepPictures }
}

/// The params of `sessions.configure`.
/// `toolsOff` replaces the conversation's list (see SessionSummary.toolsOff).
public struct ConfigureParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var model: ModelRef?
    public var thinking: String?
    public var web: Bool?
    public var approvalMode: ApprovalMode?
    public var planMode: Bool?
    public var toolsOff: [String]?
    public init(ref: ContainerRef, model: ModelRef? = nil, thinking: String? = nil, web: Bool? = nil, approvalMode: ApprovalMode? = nil, planMode: Bool? = nil, toolsOff: [String]? = nil) { self.ref = ref; self.model = model; self.thinking = thinking; self.web = web; self.approvalMode = approvalMode; self.planMode = planMode; self.toolsOff = toolsOff }
}

/// The params of `connectors.disconnect` and `connectors.calendars`.
public struct ConnectorAccountParams: Codable, Sendable, Hashable {
    public var accountId: String
    public init(accountId: String) { self.accountId = accountId }
}

/// The notification of `connectors.auth`.
/// A step of signing in to an app started with `connectors.connect`.
public struct ConnectorAuthNotification: Codable, Sendable, Hashable {
    public var loginId: String
    public var connector: String
    public var event: ProviderAuthEvent
    public init(loginId: String, connector: String, event: ProviderAuthEvent) { self.loginId = loginId; self.connector = connector; self.event = event }
}

/// The result of `connectors.calendars`.
/// An account's calendars, each on or off for Piopio (off: never read).
public struct ConnectorCalendarsResult: Codable, Sendable, Hashable {
    public struct Calendar: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var primary: Bool
        public var color: String?
        public var enabled: Bool
        public init(id: String, name: String, primary: Bool, color: String? = nil, enabled: Bool) { self.id = id; self.name = name; self.primary = primary; self.color = color; self.enabled = enabled }
    }
    public var calendars: [Calendar]
    public init(calendars: [Calendar]) { self.calendars = calendars }
}

/// The params of `connectors.configure`.
/// Use in chats, what each tool may do (by tool name), and a developer's own OAuth client (the secret goes to the Keychain).
public struct ConnectorConfigureParams: Codable, Sendable, Hashable {
    public var connector: String
    public var chats: Bool?
    public var dontAsk: [String]?
    public var permissions: [String: ConnectorPermission]?
    public var clientId: String?
    public var clientSecret: String?
    public init(connector: String, chats: Bool? = nil, dontAsk: [String]? = nil, permissions: [String: ConnectorPermission]? = nil, clientId: String? = nil, clientSecret: String? = nil) { self.connector = connector; self.chats = chats; self.dontAsk = dontAsk; self.permissions = permissions; self.clientId = clientId; self.clientSecret = clientSecret }
}

/// A connected app (docs/spec/12-connectors): what it is, its accounts and settings.
public struct ConnectorInfo: Codable, Sendable, Hashable, Identifiable {
    public struct Account: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var label: String
        public var addedAt: String
        public var problem: String?
        public init(id: String, label: String, addedAt: String, problem: String? = nil) { self.id = id; self.label = label; self.addedAt = addedAt; self.problem = problem }
    }
    public struct Capability: Codable, Sendable, Hashable, Identifiable {
        public enum Access: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case read, write, send, destructive
            public var description: String { rawValue }
        }
        public var id: String
        public var label: String
        public var tools: [String]
        public var access: Access
        public var permission: ConnectorPermission
        /// The permissions it can take: sending and deleting can't run on their own.
        public var choices: [ConnectorPermission]
        public var note: String?
        public init(id: String, label: String, tools: [String], access: Access, permission: ConnectorPermission, choices: [ConnectorPermission], note: String? = nil) { self.id = id; self.label = label; self.tools = tools; self.access = access; self.permission = permission; self.choices = choices; self.note = note }
    }
    public var id: String
    public var name: String
    public var category: String
    public var description: String
    /// An OAuth client is set up (Piopio's own, or yours).
    public var ready: Bool
    /// You set your own OAuth client (Settings shows its fields filled).
    public var ownClient: Bool
    public var needsSecret: Bool
    public var setupHelp: String
    public var connecting: Bool
    /// Its tools are offered in chats and Build (agents always get them).
    public var chats: Bool
    public var accounts: [Account]
    /// What it can do, grouped as Settings shows it: each capability's tools and whether it runs, asks first or is off.
    public var capabilities: [Capability]
    public init(id: String, name: String, category: String, description: String, ready: Bool, ownClient: Bool, needsSecret: Bool, setupHelp: String, connecting: Bool, chats: Bool, accounts: [Account], capabilities: [Capability]) { self.id = id; self.name = name; self.category = category; self.description = description; self.ready = ready; self.ownClient = ownClient; self.needsSecret = needsSecret; self.setupHelp = setupHelp; self.connecting = connecting; self.chats = chats; self.accounts = accounts; self.capabilities = capabilities }
}

/// The params of `connectors.connect`.
/// Starts signing in to an app; steps arrive as `connectors.auth`.
/// `forCloud` (docs/spec/30 §4.1, K4): a sign-in of your cloud's own, for its agents. The browser step is the same;
/// the tokens go to your Cloudflare Worker and are never kept on this Mac.
public struct ConnectorParams: Codable, Sendable, Hashable {
    public var connector: String
    public var forCloud: Bool?
    public init(connector: String, forCloud: Bool? = nil) { self.connector = connector; self.forCloud = forCloud }
}

public enum ConnectorPermission: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case runs, ask, off
    public var description: String { rawValue }
}

/// The params of `connectors.setCalendar`.
public struct ConnectorSetCalendarParams: Codable, Sendable, Hashable {
    public var accountId: String
    public var calendarId: String
    public var enabled: Bool
    public init(accountId: String, calendarId: String, enabled: Bool) { self.accountId = accountId; self.calendarId = calendarId; self.enabled = enabled }
}

/// The params of `connectors.adopt`.
/// On a Piopio Server: keeps a sign-in the paired Mac made for it (Linear, Atlassian), as this engine's own account
/// (docs/spec/56 FA-1). The Mac's `connectors.connect` with `forCloud` sends it here when its cloud is a server.
public struct ConnectorsAdoptParams: Codable, Sendable, Hashable {
    public var connector: String
    public var state: JSONValue
    public init(connector: String, state: JSONValue) { self.connector = connector; self.state = state }
}

/// The result of `connectors.adopt`.
/// On a Piopio Server: keeps a sign-in the paired Mac made for it (Linear, Atlassian), as this engine's own account
/// (docs/spec/56 FA-1). The Mac's `connectors.connect` with `forCloud` sends it here when its cloud is a server.
public struct ConnectorsAdoptResult: Codable, Sendable, Hashable {
    public struct Account: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var label: String
        public init(id: String, label: String) { self.id = id; self.label = label }
    }
    public var account: Account
    public init(account: Account) { self.account = account }
}

/// The result of `connectors.cloudApps`.
/// The apps connected for your cloud's agents (K4): what each is and how many tools it has; never its tokens.
public struct ConnectorsCloudAppsResult: Codable, Sendable, Hashable {
    public struct App: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var connector: String
        public var name: String
        public var account: String
        public var tools: Double
        public init(id: String, connector: String, name: String, account: String, tools: Double) { self.id = id; self.connector = connector; self.name = name; self.account = account; self.tools = tools }
    }
    public var apps: [App]
    public init(apps: [App]) { self.apps = apps }
}

/// The params of `connectors.cloudRemove`.
/// Disconnects an app from your cloud: its tokens there are deleted.
public struct ConnectorsCloudRemoveParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `connectors.list`.
/// Connected apps (docs/spec/12-connectors).
public struct ConnectorsListResult: Codable, Sendable, Hashable {
    public var connectors: [ConnectorInfo]
    public init(connectors: [ConnectorInfo]) { self.connectors = connectors }
}

public enum ContainerKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case build, thread, agent
    public var description: String { rawValue }
}

public struct ContainerRef: Codable, Sendable, Hashable, Identifiable {
    public var kind: ContainerKind
    public var id: String
    public var conversationId: String?
    public init(kind: ContainerKind, id: String, conversationId: String? = nil) { self.kind = kind; self.id = id; self.conversationId = conversationId }
}

/// The params of `sessions.continueIn`.
/// Continue a chat in a project folder (18 §5): a new conversation there that starts with the chat's active branch
/// (text, one line per tool call, images). The chat stays, linked to it. Nothing is sent to the model yet.
public struct ContinueInParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var cwd: String
    public var approvalMode: ApprovalMode?
    public init(ref: ContainerRef, cwd: String, approvalMode: ApprovalMode? = nil) { self.ref = ref; self.cwd = cwd; self.approvalMode = approvalMode }
}

/// What you asked a coordinator for (docs/spec/61 §5.2), in your words, with the threads that work on it.
public struct CoordinatorRequest: Codable, Sendable, Hashable, Identifiable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case `open`, done, dropped
        public var description: String { rawValue }
    }
    public var id: String
    public var words: String
    public var at: String
    public var state: State
    public var closedAt: String?
    /// Its threads' conversation ids, oldest first.
    public var threads: [String]
    public var decisions: [String]
    public init(id: String, words: String, at: String, state: State, closedAt: String? = nil, threads: [String], decisions: [String]) { self.id = id; self.words = words; self.at = at; self.state = state; self.closedAt = closedAt; self.threads = threads; self.decisions = decisions }
}

/// The params of `agents.create`.
/// `instructions` replaces the template's; `schedule` (a cron, or null for none) replaces its first schedule.
public struct CreateAgentParams: Codable, Sendable, Hashable {
    public var name: String
    public var template: String?
    public var avatar: String?
    public var model: ModelRef?
    public var owner: String?
    public var instructions: String?
    public var schedule: Nullable<String>?
    public init(name: String, template: String? = nil, avatar: String? = nil, model: ModelRef? = nil, owner: String? = nil, instructions: String? = nil, schedule: Nullable<String>? = nil) { self.name = name; self.template = template; self.avatar = avatar; self.model = model; self.owner = owner; self.instructions = instructions; self.schedule = schedule }
}

/// The params of `sessions.pr.create`.
/// Pushes the conversation's branch and opens its pull request, linked to it (G6).
public struct CreatePrParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var title: String
    public var body: String
    public var base: String?
    public var draft: Bool?
    public init(ref: ContainerRef, title: String, body: String, base: String? = nil, draft: Bool? = nil) { self.ref = ref; self.title = title; self.body = body; self.base = base; self.draft = draft }
}

/// The params of `sessions.create`.
public struct CreateSessionParams: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case thread, build
        public var description: String { rawValue }
    }
    public var kind: Kind
    public var cwd: String?
    /// Build: branch or worktree to work on (default: the project as it is).
    public var workOn: WorkOn?
    /// Project sessions: "build" (coding tools) or "chat" (knowledge assistant: no bash, web tools).
    public var profile: SessionProfile?
    public var approvalMode: ApprovalMode?
    public var planMode: Bool?
    public var model: ModelRef?
    public var thinking: String?
    public var title: String?
    /// A temporary chat (docs/spec/14 M4): a thread with no project, never searched or added to the Library, with
    /// no About me and no earlier conversations, deleted 24 hours after its last message unless kept.
    public var temporary: Bool?
    public init(kind: Kind, cwd: String? = nil, workOn: WorkOn? = nil, profile: SessionProfile? = nil, approvalMode: ApprovalMode? = nil, planMode: Bool? = nil, model: ModelRef? = nil, thinking: String? = nil, title: String? = nil, temporary: Bool? = nil) { self.kind = kind; self.cwd = cwd; self.workOn = workOn; self.profile = profile; self.approvalMode = approvalMode; self.planMode = planMode; self.model = model; self.thinking = thinking; self.title = title; self.temporary = temporary }
}

/// The result of `sessions.continueIn`, `sessions.create`, `sessions.fork`, `sessions.review`, `agents.create` and `sessions.side.start`.
public struct CreateSessionResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// A custom subagent (roadmap PAR12): one of pi's agent files, a task's `agent` by its name.
public struct CustomSubagentInfo: Codable, Sendable, Hashable {
    public enum Where: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case yours, project
        public var description: String { rawValue }
    }
    public var name: String
    /// What it's for: what the conversation reads to decide to hand it work.
    public var description: String
    /// The only tools it gets (within its parent's); absent, all of them.
    public var tools: [String]?
    /// Its model as the file says it (`provider/id` or an id); absent, the conversation's.
    public var model: String?
    /// Its file.
    public var path: String
    /// yours: ~/.pi/agent/agents; project: a trusted project's .pi/agents.
    public var `where`: Where
    public init(name: String, description: String, tools: [String]? = nil, model: String? = nil, path: String, where: Where) { self.name = name; self.description = description; self.tools = tools; self.model = model; self.path = path; self.`where` = `where` }
}

/// The params of `git.status` and `git.branches`.
public struct CwdParams: Codable, Sendable, Hashable {
    public var cwd: String
    public init(cwd: String) { self.cwd = cwd }
}

public struct Decision: Codable, Sendable, Hashable, Identifiable {
    public struct Source: Codable, Sendable, Hashable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case conversation, agent, factory
            public var description: String { rawValue }
        }
        public enum Place: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case mac, cloud
            public var description: String { rawValue }
        }
        public var kind: Kind
        public var ref: String
        public var title: String
        public var place: Place
        public init(kind: Kind, ref: String, title: String, place: Place) { self.kind = kind; self.ref = ref; self.title = title; self.place = place }
    }
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case approval, question, plan, confirm, select, input, gate
        public var description: String { rawValue }
    }
    public struct Content: Codable, Sendable, Hashable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case command, text, steps, choices, evidence
            public var description: String { rawValue }
        }
        public struct Revision: Codable, Sendable, Hashable {
            public enum By: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
                case you, piopio
                public var description: String { rawValue }
            }
            public var by: By
            public var at: String
            public var conversation: String?
            public init(by: By, at: String, conversation: String? = nil) { self.by = by; self.at = at; self.conversation = conversation }
        }
        public var type: Kind
        public var body: String
        public var `where`: String?
        public var fields: [DecisionField]?
        public var locked: String?
        public var revision: Revision?
        public init(type: Kind, body: String, where: String? = nil, fields: [DecisionField]? = nil, locked: String? = nil, revision: Revision? = nil) { self.type = type; self.body = body; self.`where` = `where`; self.fields = fields; self.locked = locked; self.revision = revision }
    }
    public var id: String
    public var source: Source
    public var kind: Kind
    public var title: String
    public var line: String
    public var content: Content
    public var hash: String
    public var answers: [DecisionAnswer]
    public var at: String
    public var expiresAt: String?
    public init(id: String, source: Source, kind: Kind, title: String, line: String, content: Content, hash: String, answers: [DecisionAnswer], at: String, expiresAt: String? = nil) { self.id = id; self.source = source; self.kind = kind; self.title = title; self.line = line; self.content = content; self.hash = hash; self.answers = answers; self.at = at; self.expiresAt = expiresAt }
}

public struct DecisionAnswer: Codable, Sendable, Hashable, Identifiable {
    public enum Role: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case allow, deny, other
        public var description: String { rawValue }
    }
    public enum Note: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case optional, required
        public var description: String { rawValue }
    }
    public var id: String
    public var label: String
    public var role: Role
    public var note: Note?
    public var phone: Bool
    public var needsOpen: [String]?
    public init(id: String, label: String, role: Role, note: Note? = nil, phone: Bool, needsOpen: [String]? = nil) { self.id = id; self.label = label; self.role = role; self.note = note; self.phone = phone; self.needsOpen = needsOpen }
}

public struct DecisionAnswerResult: Codable, Sendable, Hashable {
    public enum Result: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case taken, already, changed, expired
        public var description: String { rawValue }
    }
    public struct Ref: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case build, thread, agent
            public var description: String { rawValue }
        }
        public var kind: Kind
        public var id: String
        public var conversationId: String?
        public init(kind: Kind, id: String, conversationId: String? = nil) { self.kind = kind; self.id = id; self.conversationId = conversationId }
    }
    public var result: Result
    public var decision: Decision?
    public var ref: Ref?
    public var askAlways: Bool?
    public var progress: DecisionProgress?
    public init(result: Result, decision: Decision? = nil, ref: Ref? = nil, askAlways: Bool? = nil, progress: DecisionProgress? = nil) { self.result = result; self.decision = decision; self.ref = ref; self.askAlways = askAlways; self.progress = progress }
}

public struct DecisionField: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case line, text, people, when
        public var description: String { rawValue }
    }
    public enum ChangedBy: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case you, piopio
        public var description: String { rawValue }
    }
    public var id: String
    public var label: String
    public var kind: Kind
    public var value: DecisionFieldValue
    public var was: DecisionFieldValue?
    public var editable: Bool?
    public var changedBy: ChangedBy?
    public var asked: DecisionFieldValue?
    public init(id: String, label: String, kind: Kind, value: DecisionFieldValue, was: DecisionFieldValue? = nil, editable: Bool? = nil, changedBy: ChangedBy? = nil, asked: DecisionFieldValue? = nil) { self.id = id; self.label = label; self.kind = kind; self.value = value; self.was = was; self.editable = editable; self.changedBy = changedBy; self.asked = asked }
}

public struct DecisionFieldEdit: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var value: DecisionFieldValue
    public init(id: String, value: DecisionFieldValue) { self.id = id; self.value = value }
}

public struct DecisionFieldValue: Codable, Sendable, Hashable {
    public struct When: Codable, Sendable, Hashable {
        public var start: String
        public var end: String
        public var allDay: Bool?
        public init(start: String, end: String, allDay: Bool? = nil) { self.start = start; self.end = end; self.allDay = allDay }
    }
    public var text: String?
    public var people: [String]?
    public var when: When?
    public init(text: String? = nil, people: [String]? = nil, when: When? = nil) { self.text = text; self.people = people; self.when = when }
}

public struct DecisionProgress: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case doing, done, failed, unknown, declined
        public var description: String { rawValue }
    }
    public var state: State
    public var line: String
    public init(state: State, line: String) { self.state = state; self.line = line }
}

/// The params of `decisions.answer`.
public struct DecisionsAnswerParams: Codable, Sendable, Hashable {
    public struct Plan: Codable, Sendable, Hashable {
        public var summary: String
        public var steps: [String]
        public init(summary: String, steps: [String]) { self.summary = summary; self.steps = steps }
    }
    public var decision: String
    public var answer: String
    public var hash: String
    public var note: String?
    public var plan: Plan?
    public var args: JSONValue?
    public init(decision: String, answer: String, hash: String, note: String? = nil, plan: Plan? = nil, args: JSONValue? = nil) { self.decision = decision; self.answer = answer; self.hash = hash; self.note = note; self.plan = plan; self.args = args }
}

/// The notification of `decisions.changed`.
public struct DecisionsChangedNotification: Codable, Sendable, Hashable {
    public struct Reminded: Codable, Sendable, Hashable {
        public var decisions: [Decision]
        public var days: Int
        public init(decisions: [Decision], days: Int) { self.decisions = decisions; self.days = days }
    }
    public var count: Int
    public var added: [Decision]
    public var gone: [String]
    public var reminded: Reminded?
    public init(count: Int, added: [Decision], gone: [String], reminded: Reminded? = nil) { self.count = count; self.added = added; self.gone = gone; self.reminded = reminded }
}

/// The notification of `decisions.finished`.
public struct DecisionsFinishedNotification: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var progress: DecisionProgress
    public init(id: String, progress: DecisionProgress) { self.id = id; self.progress = progress }
}

/// The params of `decisions.get`.
public struct DecisionsGetParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `decisions.get`.
public struct DecisionsGetResult: Codable, Sendable, Hashable {
    public var decision: Decision?
    public init(decision: Decision? = nil) { self.decision = decision }
}

/// The result of `decisions.list`.
public struct DecisionsListResult: Codable, Sendable, Hashable {
    public var decisions: [Decision]
    public init(decisions: [Decision]) { self.decisions = decisions }
}

/// The params of `decisions.revise`.
public struct DecisionsReviseParams: Codable, Sendable, Hashable {
    public var decision: String
    public var hash: String
    public var fields: [DecisionFieldEdit]?
    public init(decision: String, hash: String, fields: [DecisionFieldEdit]?) { self.decision = decision; self.hash = hash; self.fields = fields }
    private enum CodingKeys: String, CodingKey { case decision, hash, fields }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.decision, forKey: .decision)
        try c.encode(self.hash, forKey: .hash)
        try c.encode(self.fields, forKey: .fields)
    }
}

public struct DefinitionError: Codable, Sendable, Hashable {
    public var path: String
    public var message: String
    public init(path: String, message: String) { self.path = path; self.message = message }
}

/// The params of `sessions.diff`.
/// Build: unified diff of one file since a checkpoint.
public struct DiffParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var path: String
    public var since: ChangesSince
    public init(ref: ContainerRef, path: String, since: ChangesSince) { self.ref = ref; self.path = path; self.since = since }
}

/// The result of `sessions.diff` and `git.diff`.
public struct DiffResult: Codable, Sendable, Hashable {
    public var patch: String
    public init(patch: String) { self.patch = patch }
}

public struct DirEntry: Codable, Sendable, Hashable {
    public var name: String
    public var path: String
    public var kind: PathKind
    public init(name: String, path: String, kind: PathKind) { self.name = name; self.path = path; self.kind = kind }
}

/// The result of `sessions.dismissInterruption`.
/// An Interrupted conversation stays as it is: the messages that were queued come back, unsent, for the composer (PU6).
public struct DismissInterruptionResult: Codable, Sendable, Hashable {
    public var queued: [String]
    public init(queued: [String]) { self.queued = queued }
}

/// The params of `sessions.edit`.
/// Re-asks from a user message with new text, as a new branch (threads).
public struct EditParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var itemId: String
    public var text: String
    public var clientRequestId: String?
    public init(ref: ContainerRef, itemId: String, text: String, clientRequestId: String? = nil) { self.ref = ref; self.itemId = itemId; self.text = text; self.clientRequestId = clientRequestId }
}

public struct Empty: Codable, Sendable, Hashable {
    public init() {}
}

/// The params of `endpoints.check`.
/// Asks an OpenAI-compatible server for its models, without saving anything.
public struct EndpointCheckParams: Codable, Sendable, Hashable, Identifiable {
    public var baseUrl: String
    public var key: String?
    public var id: String?
    public var format: EndpointFormat?
    public var headers: [String: String]?
    public init(baseUrl: String, key: String? = nil, id: String? = nil, format: EndpointFormat? = nil, headers: [String: String]? = nil) { self.baseUrl = baseUrl; self.key = key; self.id = id; self.format = format; self.headers = headers }
}

/// The result of `endpoints.check`.
/// Asks an OpenAI-compatible server for its models, without saving anything.
public struct EndpointCheckResult: Codable, Sendable, Hashable {
    public struct Model: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var contextWindow: Double?
        public var embedding: Bool?
        public init(id: String, contextWindow: Double? = nil, embedding: Bool? = nil) { self.id = id; self.contextWindow = contextWindow; self.embedding = embedding }
    }
    public enum Error: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case refused, auth, notFound = "not_found", empty, tls, invalid, other
        public var description: String { rawValue }
    }
    public var ok: Bool
    /// The address that answered (with /v1 added when needed).
    public var baseUrl: String?
    public var models: [Model]
    public var message: String?
    /// What went wrong, for the right help (design m5).
    public var error: Error?
    public var latencyMs: Double?
    public init(ok: Bool, baseUrl: String? = nil, models: [Model], message: String? = nil, error: Error? = nil, latencyMs: Double? = nil) { self.ok = ok; self.baseUrl = baseUrl; self.models = models; self.message = message; self.error = error; self.latencyMs = latencyMs }
}

/// The API a custom endpoint speaks.
public enum EndpointFormat: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case openai, anthropic
    public var description: String { rawValue }
}

/// The params of `endpoints.remove`.
public struct EndpointIdParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The params of `endpoints.save`.
/// Adds or updates (`id`) a custom endpoint after checking it (`force`: save even if it doesn't answer). No `key` on update keeps the stored one.
public struct EndpointSaveParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String?
    public var name: String
    public var baseUrl: String
    public var key: String?
    public var format: EndpointFormat?
    public var headers: [String: String]?
    public var contextWindow: Double?
    /// Model ids to keep out of the picker (embeddings are hidden by default).
    public var hidden: [String]?
    public var force: Bool?
    public init(id: String? = nil, name: String, baseUrl: String, key: String? = nil, format: EndpointFormat? = nil, headers: [String: String]? = nil, contextWindow: Double? = nil, hidden: [String]? = nil, force: Bool? = nil) { self.id = id; self.name = name; self.baseUrl = baseUrl; self.key = key; self.format = format; self.headers = headers; self.contextWindow = contextWindow; self.hidden = hidden; self.force = force }
}

/// The result of `endpoints.save`.
/// Adds or updates (`id`) a custom endpoint after checking it (`force`: save even if it doesn't answer). No `key` on update keeps the stored one.
public struct EndpointSaveResult: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `endpoints.detect`.
/// Ollama and LM Studio answering on this Mac, and not added yet.
public struct EndpointsDetectResult: Codable, Sendable, Hashable {
    public struct Found: Codable, Sendable, Hashable {
        public var name: String
        public var baseUrl: String
        public var models: Int
        public var preset: String
        public init(name: String, baseUrl: String, models: Int, preset: String) { self.name = name; self.baseUrl = baseUrl; self.models = models; self.preset = preset }
    }
    public var found: [Found]
    public init(found: [Found]) { self.found = found }
}

/// What a host serves (docs/spec/30 §8, K4: tools say where they run): its runtimes and models, and `tools`, the groups
/// of tools its conversations get there: `web`, `apps` (connected apps), `browser`, `files`, `mac-apps` (Calendar,
/// Notes… on the Mac), `computer`. Absent `tools`: an engine from before K4.
public struct EngineCapabilities: Codable, Sendable, Hashable {
    public enum Tool: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case web, apps, browser, files, macApps = "mac-apps", computer, slack
        public var description: String { rawValue }
    }
    /// A server: whether factories can run there (docs/spec/56 SF41). Absent from one that needs an update for them.
    public struct Factories: Codable, Sendable, Hashable {
        public var ready: Bool
        public var why: String?
        public init(ready: Bool, why: String? = nil) { self.ready = ready; self.why = why }
    }
    public var runtimes: [ContainerKind]
    public var models: [String]
    public var tools: [Tool]?
    /// A server: whether factories can run there (docs/spec/56 SF41). Absent from one that needs an update for them.
    public var factories: Factories?
    public init(runtimes: [ContainerKind], models: [String], tools: [Tool]? = nil, factories: Factories? = nil) { self.runtimes = runtimes; self.models = models; self.tools = tools; self.factories = factories }
}

/// Engine-wide settings (07-shared §5, §7).
public struct EngineSettings: Codable, Sendable, Hashable {
    public struct Models: Codable, Sendable, Hashable {
        public enum Images: Codable, Sendable, Hashable {
            case off
            case modelRef(ModelRef)
            public init(from decoder: Decoder) throws {
                if let text = try? decoder.singleValueContainer().decode(String.self) {
                    switch text {
                    case "off": self = .off; return
                    default: throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Unknown value \(text)"))
                    }
                }
                self = .modelRef(try ModelRef(from: decoder))
            }
            public func encode(to encoder: Encoder) throws {
                switch self {
                case .off: var c = encoder.singleValueContainer(); try c.encode("off")
                case .modelRef(let v): try v.encode(to: encoder)
                }
            }
        }
        /// Titles, summaries, suggested replies, commit messages, learned facts.
        public var utility: UtilityChoice?
        /// make_image (docs/spec/44 IG4): this model, or "off". Unset: Nano Banana 2 when its provider is connected.
        public var images: Images?
        /// When one runs out (docs/spec/62): what goes on, in order. Empty or unset: nothing does.
        public var next: [ModelRef]?
        /// Ask before going on with one that costs money. Unset: ask.
        public var askBeforeCredits: Bool?
        /// What automations that run as Piopio start with. Unset: what new conversations use.
        public var automations: ModelRef?
        public init(utility: UtilityChoice? = nil, images: Images? = nil, next: [ModelRef]? = nil, askBeforeCredits: Bool? = nil, automations: ModelRef? = nil) { self.utility = utility; self.images = images; self.next = next; self.askBeforeCredits = askBeforeCredits; self.automations = automations }
    }
    public struct Chat: Codable, Sendable, Hashable {
        /// Before per-server choices: every global server that's on is used in chats too.
        public var mcp: Bool
        /// The global MCP servers chats use (Settings › MCP servers, per server). Absent: `mcp` decides.
        public var mcpServers: [String]?
        /// After an answer, suggest a few next messages (docs/design v2 "You could also").
        public var followUps: Bool?
        /// Side conversations (docs/spec/24 §6): when you bring up something unrelated, ask (default), start one, or do nothing.
        public var sideOnUnrelated: SideOnUnrelated?
        /// Piopio proposes follow-ups it notices as cards you start (default on).
        public var sidePropose: Bool?
        /// A side conversation's report wakes the conversation it came from (default on).
        public var sideWake: Bool?
        public init(mcp: Bool, mcpServers: [String]? = nil, followUps: Bool? = nil, sideOnUnrelated: SideOnUnrelated? = nil, sidePropose: Bool? = nil, sideWake: Bool? = nil) { self.mcp = mcp; self.mcpServers = mcpServers; self.followUps = followUps; self.sideOnUnrelated = sideOnUnrelated; self.sidePropose = sidePropose; self.sideWake = sideWake }
    }
    public struct Build: Codable, Sendable, Hashable {
        /// Shell commands run in macOS's sandbox and write only inside the project (default on; Full access runs them as before).
        public var sandbox: Bool?
        /// Auto-edit: before asking you about a command, the session's model judges it and runs the clearly safe ones (default off).
        public var autoReview: Bool?
        public init(sandbox: Bool? = nil, autoReview: Bool? = nil) { self.sandbox = sandbox; self.autoReview = autoReview }
    }
    public struct Experimental: Codable, Sendable, Hashable {
        /// Factories (docs/spec/56 SF43). Off: nothing of them runs or shows, and what there is stays.
        public var factories: Bool?
        public init(factories: Bool? = nil) { self.factories = factories }
    }
    public struct AboutMe: Codable, Sendable, Hashable {
        /// Shown to the agents.
        public var enabled: Bool
        /// Chats propose facts on the /learn card (`propose_learnings`); nothing is saved until you save it. Agents never add.
        public var capture: Bool
        public var inThreads: Bool
        /// Agents read it too (Settings › Chat, "Share with … + Agents").
        public var inAgents: Bool?
        /// Where About me lives: "builtin", or an MCP memory provider's id.
        public var provider: String
        public init(enabled: Bool, capture: Bool, inThreads: Bool, inAgents: Bool? = nil, provider: String) { self.enabled = enabled; self.capture = capture; self.inThreads = inThreads; self.inAgents = inAgents; self.provider = provider }
    }
    public struct Memory: Codable, Sendable, Hashable {
        public struct Embeddings: Codable, Sendable, Hashable {
            public var baseUrl: String
            public var model: String
            public var dims: Double
            public var provider: String?
            public init(baseUrl: String, model: String, dims: Double, provider: String? = nil) { self.baseUrl = baseUrl; self.model = model; self.dims = dims; self.provider = provider }
        }
        /// MCP memory providers (07-shared §6.2).
        public var providers: [McpMemoryProvider]
        /// Search memory by meaning (docs/spec/14-memory M1): memories are embedded through OpenRouter (or the OpenAI API
        /// key). Off by default: search matches words and nothing leaves the Mac. Unset with `embeddings`: on.
        public var semantic: Bool?
        /// Older name for `semantic: false` (read, no longer written).
        public var localOnly: Bool?
        /// Past conversations (docs/spec/14 M4, Q1): a conversation may search and read your earlier ones
        /// (`search_conversations`, `read_conversation`). On unless false.
        public var pastChats: Bool?
        /// Another embedding endpoint than the default (OpenRouter, then the OpenAI API key): an OpenAI-compatible server.
        public var embeddings: Embeddings?
        public init(providers: [McpMemoryProvider], semantic: Bool? = nil, localOnly: Bool? = nil, pastChats: Bool? = nil, embeddings: Embeddings? = nil) { self.providers = providers; self.semantic = semantic; self.localOnly = localOnly; self.pastChats = pastChats; self.embeddings = embeddings }
    }
    /// Your conversations a stop cut: ask first, or go on by themselves (docs/spec/58 §16). Unset: ask.
    public var afterRestart: AfterRestart?
    /// Background model work (07-shared §1.3). Unset: automatic.
    public var models: Models?
    public var chat: Chat
    /// Build sessions (docs/research/deepseek-harness.md). Absent fields: their defaults.
    public var build: Build?
    /// What's still changing, each off until you turn it on (Settings › General).
    public var experimental: Experimental?
    public var aboutMe: AboutMe
    public var memory: Memory
    public init(afterRestart: AfterRestart? = nil, models: Models? = nil, chat: Chat, build: Build? = nil, experimental: Experimental? = nil, aboutMe: AboutMe, memory: Memory) { self.afterRestart = afterRestart; self.models = models; self.chat = chat; self.build = build; self.experimental = experimental; self.aboutMe = aboutMe; self.memory = memory }
}

/// The result of `engine.status`.
public struct EngineStatusResult: Codable, Sendable, Hashable {
    public var uptimeMs: Double
    public var openSessions: Int
    public var subscriptions: Int
    public var runtime: String
    public var memoryMB: Double
    public var dataPath: String
    /// The pi the engine runs (pi-coding-agent's version); absent from engines that don't say.
    public var piVersion: String?
    public init(uptimeMs: Double, openSessions: Int, subscriptions: Int, runtime: String, memoryMB: Double, dataPath: String, piVersion: String? = nil) { self.uptimeMs = uptimeMs; self.openSessions = openSessions; self.subscriptions = subscriptions; self.runtime = runtime; self.memoryMB = memoryMB; self.dataPath = dataPath; self.piVersion = piVersion }
}

/// Why a model request failed, so clients can offer the right fix.
public enum ErrorKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case auth, credits, model, rateLimit = "rate_limit", provider, network, context, other
    public var description: String { rawValue }
}

/// The params of `sessions.export`.
public struct ExportParams: Codable, Sendable, Hashable {
    public enum Format: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case markdown, html, jsonl
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var format: Format
    public init(ref: ContainerRef, format: Format) { self.ref = ref; self.format = format }
}

/// The result of `sessions.export`.
/// `visuals`: the ones the export shows, by tool call, so the app can draw them without the conversation open.
public struct ExportResult: Codable, Sendable, Hashable {
    public struct Visual: Codable, Sendable, Hashable {
        public var callId: String
        public var title: String
        public var html: String
        public init(callId: String, title: String, html: String) { self.callId = callId; self.title = title; self.html = html }
    }
    public var filename: String
    public var mimeType: String
    public var content: String
    public var visuals: [Visual]?
    public init(filename: String, mimeType: String, content: String, visuals: [Visual]? = nil) { self.filename = filename; self.mimeType = mimeType; self.content = content; self.visuals = visuals }
}

/// The params of `usage.extras`.
public struct ExtraCostParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef?
    public init(ref: ContainerRef? = nil) { self.ref = ref }
}

/// The result of `usage.extras`.
public struct ExtraCostSummary: Codable, Sendable, Hashable {
    public struct Breakdown: Codable, Sendable, Hashable {
        public var kind: String
        public var calls: Int
        public var knownUsd: Double
        public var unknownCalls: Int
        public init(kind: String, calls: Int, knownUsd: Double, unknownCalls: Int) { self.kind = kind; self.calls = calls; self.knownUsd = knownUsd; self.unknownCalls = unknownCalls }
    }
    public var scope: String
    public var knownUsd: Double
    public var unknownCalls: Int
    public var calls: Int
    public var breakdown: [Breakdown]
    public init(scope: String, knownUsd: Double, unknownCalls: Int, calls: Int, breakdown: [Breakdown]) { self.scope = scope; self.knownUsd = knownUsd; self.unknownCalls = unknownCalls; self.calls = calls; self.breakdown = breakdown }
}

/// The params of `factories.activate`.
public struct FactoriesActivateParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var issues: [Int]?
    public var refs: [String]?
    public var allOpen: Bool?
    public var trial: Bool?
    public init(id: String, issues: [Int]? = nil, refs: [String]? = nil, allOpen: Bool? = nil, trial: Bool? = nil) { self.id = id; self.issues = issues; self.refs = refs; self.allOpen = allOpen; self.trial = trial }
}

/// The result of `factories.activate`.
public struct FactoriesActivateResult: Codable, Sendable, Hashable {
    public struct Left: Codable, Sendable, Hashable {
        public var number: Int
        public var tracker: FactoryTracker?
        public var key: String?
        public var why: String
        public init(number: Int, tracker: FactoryTracker? = nil, key: String? = nil, why: String) { self.number = number; self.tracker = tracker; self.key = key; self.why = why }
    }
    public var factory: Factory
    public var left: [Left]
    public var carried: FactoryJob?
    public init(factory: Factory, left: [Left], carried: FactoryJob? = nil) { self.factory = factory; self.left = left; self.carried = carried }
}

/// The params of `factories.adopt`.
public struct FactoriesAdoptParams: Codable, Sendable, Hashable, Identifiable {
    public struct Project: Codable, Sendable, Hashable {
        public enum Network: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case filtered, off
            public var description: String { rawValue }
        }
        public var check: String?
        public var setup: String?
        public var archive: String?
        public var network: Network?
        public var hosts: [String]?
        public init(check: String? = nil, setup: String? = nil, archive: String? = nil, network: Network? = nil, hosts: [String]? = nil) { self.check = check; self.setup = setup; self.archive = archive; self.network = network; self.hosts = hosts }
    }
    public var id: String
    public var turn: Int
    public var pack: FactoryPack?
    public var repo: String?
    public var trust: Bool?
    public var project: Project?
    public init(id: String, turn: Int, pack: FactoryPack? = nil, repo: String? = nil, trust: Bool? = nil, project: Project? = nil) { self.id = id; self.turn = turn; self.pack = pack; self.repo = repo; self.trust = trust; self.project = project }
}

/// The result of `factories.adopt`.
public struct FactoriesAdoptResult: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case unknown, arriving, ready, refused
        public var description: String { rawValue }
    }
    public var state: State
    public var why: String?
    public init(state: State, why: String? = nil) { self.state = state; self.why = why }
}

/// The params of `factories.boards`.
public struct FactoriesBoardsParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.boards`.
public struct FactoriesBoardsResult: Codable, Sendable, Hashable {
    public struct Board: Codable, Sendable, Hashable, Identifiable {
        public struct Field: Codable, Sendable, Hashable, Identifiable {
            public struct Option: Codable, Sendable, Hashable, Identifiable {
                public var id: String
                public var name: String
                public init(id: String, name: String) { self.id = id; self.name = name }
            }
            public var id: String
            public var name: String
            public var options: [Option]
            public init(id: String, name: String, options: [Option]) { self.id = id; self.name = name; self.options = options }
        }
        public var id: String
        public var name: String
        public var fields: [Field]
        public init(id: String, name: String, fields: [Field]) { self.id = id; self.name = name; self.fields = fields }
    }
    public var boards: [Board]
    public init(boards: [Board]) { self.boards = boards }
}

/// The params of `factories.cancel`.
public struct FactoriesCancelParams: Codable, Sendable, Hashable {
    public var job: String
    public var why: String?
    public init(job: String, why: String? = nil) { self.job = job; self.why = why }
}

/// The result of `factories.cancel`.
public struct FactoriesCancelResult: Codable, Sendable, Hashable {
    public var job: FactoryJob
    public init(job: FactoryJob) { self.job = job }
}

/// The params of `factories.checkBase`.
public struct FactoriesCheckBaseParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.checkBase`.
public struct FactoriesCheckBaseResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.conversation`.
public struct FactoriesConversationParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var conversation: String
    public init(id: String, conversation: String) { self.id = id; self.conversation = conversation }
}

/// The result of `factories.conversation`.
public struct FactoriesConversationResult: Codable, Sendable, Hashable {
    public var pack: JSONValue?
    public init(pack: JSONValue? = nil) { self.pack = pack }
}

/// The params of `factories.create`.
public struct FactoriesCreateParams: Codable, Sendable, Hashable {
    public var project: String
    public var playbook: String?
    public var name: String?
    public init(project: String, playbook: String? = nil, name: String? = nil) { self.project = project; self.playbook = playbook; self.name = name }
}

/// The result of `factories.create`.
public struct FactoriesCreateResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.diff`.
public struct FactoriesDiffParams: Codable, Sendable, Hashable {
    public var job: String
    public var path: String?
    public init(job: String, path: String? = nil) { self.job = job; self.path = path }
}

/// The result of `factories.diff`.
public struct FactoriesDiffResult: Codable, Sendable, Hashable {
    public var diff: String
    public init(diff: String) { self.diff = diff }
}

/// The params of `factories.discard`.
public struct FactoriesDiscardParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The params of `factories.events`.
public struct FactoriesEventsParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var tracker: FactoryTracker
    public init(id: String, tracker: FactoryTracker) { self.id = id; self.tracker = tracker }
}

/// The result of `factories.events`.
public struct FactoriesEventsResult: Codable, Sendable, Hashable {
    public var path: String
    public var secret: String
    public init(path: String, secret: String) { self.path = path; self.secret = secret }
}

/// The params of `factories.file`.
public struct FactoriesFileParams: Codable, Sendable, Hashable {
    public var job: String
    public var name: String
    public init(job: String, name: String) { self.job = job; self.name = name }
}

/// The result of `factories.file`.
public struct FactoriesFileResult: Codable, Sendable, Hashable {
    public var text: String?
    public init(text: String? = nil) { self.text = text }
}

/// The params of `factories.files`.
public struct FactoriesFilesParams: Codable, Sendable, Hashable {
    public var job: String
    public init(job: String) { self.job = job }
}

/// The result of `factories.files`.
public struct FactoriesFilesResult: Codable, Sendable, Hashable {
    public struct File: Codable, Sendable, Hashable {
        public var name: String
        /// base64
        public var data: String
        public init(name: String, data: String) { self.name = name; self.data = data }
    }
    public var files: [File]
    public init(files: [File]) { self.files = files }
}

/// The params of `factories.gate`.
public struct FactoriesGateParams: Codable, Sendable, Hashable {
    public var job: String
    public var gate: String
    public var answer: String
    public var text: String?
    public var head: String?
    public init(job: String, gate: String, answer: String, text: String? = nil, head: String? = nil) { self.job = job; self.gate = gate; self.answer = answer; self.text = text; self.head = head }
}

/// The result of `factories.gate`.
public struct FactoriesGateResult: Codable, Sendable, Hashable {
    public var job: FactoryJob
    public init(job: FactoryJob) { self.job = job }
}

/// The params of `factories.get`.
public struct FactoriesGetParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.get`.
public struct FactoriesGetResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public var queue: [FactoryItem]
    public var jobs: [FactoryJob]
    public var missing: [FactoryMissing]?
    public var scenarios: [FactoryScenario]?
    public var figures: FactoryFigures?
    public var rules: FactoryRules?
    public var lookBack: FactoryLookBack?
    public init(factory: Factory, queue: [FactoryItem], jobs: [FactoryJob], missing: [FactoryMissing]? = nil, scenarios: [FactoryScenario]? = nil, figures: FactoryFigures? = nil, rules: FactoryRules? = nil, lookBack: FactoryLookBack? = nil) { self.factory = factory; self.queue = queue; self.jobs = jobs; self.missing = missing; self.scenarios = scenarios; self.figures = figures; self.rules = rules; self.lookBack = lookBack }
}

/// The params of `factories.intake`.
public struct FactoriesIntakeParams: Codable, Sendable, Hashable {
    public var factory: String
    public var look: Bool?
    public init(factory: String, look: Bool? = nil) { self.factory = factory; self.look = look }
}

/// The params of `factories.intake.pick`.
public struct FactoriesIntakePickParams: Codable, Sendable, Hashable {
    public var factory: String
    public var number: Int?
    public var ref: String?
    public init(factory: String, number: Int? = nil, ref: String? = nil) { self.factory = factory; self.number = number; self.ref = ref }
}

/// The result of `factories.intake.pick`.
public struct FactoriesIntakePickResult: Codable, Sendable, Hashable {
    public var entry: FactoryIntakeEntry
    public init(entry: FactoryIntakeEntry) { self.entry = entry }
}

/// The result of `factories.intake`.
public struct FactoriesIntakeResult: Codable, Sendable, Hashable {
    public var intake: FactoryIntake?
    public var trackers: [FactoryIntake]?
    public var unwritten: String?
    public init(intake: FactoryIntake? = nil, trackers: [FactoryIntake]? = nil, unwritten: String? = nil) { self.intake = intake; self.trackers = trackers; self.unwritten = unwritten }
}

/// The params of `factories.items.add`.
public struct FactoriesItemsAddParams: Codable, Sendable, Hashable {
    public struct Spec: Codable, Sendable, Hashable {
        public var file: String
        public var phase: String
        public init(file: String, phase: String) { self.file = file; self.phase = phase }
    }
    public var factory: String
    public var title: String
    public var body: String?
    public var spec: Spec?
    public var conversation: String?
    public init(factory: String, title: String, body: String? = nil, spec: Spec? = nil, conversation: String? = nil) { self.factory = factory; self.title = title; self.body = body; self.spec = spec; self.conversation = conversation }
}

/// The result of `factories.items.add`.
public struct FactoriesItemsAddResult: Codable, Sendable, Hashable {
    public var item: FactoryItem
    public init(item: FactoryItem) { self.item = item }
}

/// The params of `factories.items.move`.
public struct FactoriesItemsMoveParams: Codable, Sendable, Hashable {
    public var factory: String
    public var item: String
    public var index: Int
    public init(factory: String, item: String, index: Int) { self.factory = factory; self.item = item; self.index = index }
}

/// The params of `factories.items.remove`.
public struct FactoriesItemsRemoveParams: Codable, Sendable, Hashable {
    public var factory: String
    public var item: String
    public init(factory: String, item: String) { self.factory = factory; self.item = item }
}

/// The params of `factories.job`.
public struct FactoriesJobParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.job`.
public struct FactoriesJobResult: Codable, Sendable, Hashable {
    public var job: FactoryJob
    public init(job: FactoryJob) { self.job = job }
}

/// The params of `factories.jobs`.
public struct FactoriesJobsParams: Codable, Sendable, Hashable {
    public var factory: String
    public init(factory: String) { self.factory = factory }
}

/// The result of `factories.jobs`.
public struct FactoriesJobsResult: Codable, Sendable, Hashable {
    public var jobs: [FactoryJob]
    public init(jobs: [FactoryJob]) { self.jobs = jobs }
}

/// The params of `factories.lightsOut`.
public struct FactoriesLightsOutParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.lightsOut`.
public struct FactoriesLightsOutResult: Codable, Sendable, Hashable {
    public var merges: Int
    public var of: Int
    public var trusted: Bool
    public var required: [String]
    public var branch: String
    /// Where that branch's checks are set on GitHub
    public var url: String?
    public var error: String?
    public init(merges: Int, of: Int, trusted: Bool, required: [String], branch: String, url: String? = nil, error: String? = nil) { self.merges = merges; self.of = of; self.trusted = trusted; self.required = required; self.branch = branch; self.url = url; self.error = error }
}

/// The params of `factories.lightsOut.seen`.
public struct FactoriesLightsOutSeenParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The params of `factories.line.check`.
public struct FactoriesLineCheckParams: Codable, Sendable, Hashable {
    public var stations: [FactoryStationDraft]
    public init(stations: [FactoryStationDraft]) { self.stations = stations }
}

/// The result of `factories.line.check`.
public struct FactoriesLineCheckResult: Codable, Sendable, Hashable {
    public struct Problem: Codable, Sendable, Hashable {
        public var at: Int?
        public var text: String
        public init(at: Int? = nil, text: String) { self.at = at; self.text = text }
    }
    public var problems: [Problem]
    public init(problems: [Problem]) { self.problems = problems }
}

/// The params of `factories.line`.
public struct FactoriesLineParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.line`.
public struct FactoriesLineResult: Codable, Sendable, Hashable {
    public struct Paired: Codable, Sendable, Hashable {
        public var specify: FactoryPairedText
        public var fix: FactoryPairedText
        public init(specify: FactoryPairedText, fix: FactoryPairedText) { self.specify = specify; self.fix = fix }
    }
    public struct Other: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public var name: String
    public var builtIn: Bool
    public var stations: [FactoryStation]
    public var add: [FactoryStation]
    public var paired: Paired?
    public var others: [Other]
    public init(name: String, builtIn: Bool, stations: [FactoryStation], add: [FactoryStation], paired: Paired? = nil, others: [Other]) { self.name = name; self.builtIn = builtIn; self.stations = stations; self.add = add; self.paired = paired; self.others = others }
}

/// The params of `factories.line.set`.
public struct FactoriesLineSetParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var stations: [FactoryStationDraft]
    public var also: [String]?
    public init(id: String, name: String, stations: [FactoryStationDraft], also: [String]? = nil) { self.id = id; self.name = name; self.stations = stations; self.also = also }
}

/// The result of `factories.line.set`.
public struct FactoriesLineSetResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.list`.
public struct FactoriesListParams: Codable, Sendable, Hashable {
    public var project: String?
    public init(project: String? = nil) { self.project = project }
}

/// The result of `factories.list`.
public struct FactoriesListResult: Codable, Sendable, Hashable {
    public var factories: [Factory]
    public var playbooks: [FactoryPlaybook]
    public init(factories: [Factory], playbooks: [FactoryPlaybook]) { self.factories = factories; self.playbooks = playbooks }
}

/// The params of `factories.lookback.dismiss`.
public struct FactoriesLookbackDismissParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var suggestion: String
    public var saved: Bool?
    public init(id: String, suggestion: String, saved: Bool? = nil) { self.id = id; self.suggestion = suggestion; self.saved = saved }
}

/// The params of `factories.lookback.save`.
public struct FactoriesLookbackSaveParams: Codable, Sendable, Hashable, Identifiable {
    public struct Scenario: Codable, Sendable, Hashable {
        public var happens: String
        public var expected: String
        public var command: String
        public var critical: Bool?
        public init(happens: String, expected: String, command: String, critical: Bool? = nil) { self.happens = happens; self.expected = expected; self.command = command; self.critical = critical }
    }
    public var id: String
    public var suggestion: String
    public var text: String?
    public var body: String?
    public var sends: Bool?
    public var scenario: Scenario?
    public init(id: String, suggestion: String, text: String? = nil, body: String? = nil, sends: Bool? = nil, scenario: Scenario? = nil) { self.id = id; self.suggestion = suggestion; self.text = text; self.body = body; self.sends = sends; self.scenario = scenario }
}

/// The result of `factories.lookback.save`.
public struct FactoriesLookbackSaveResult: Codable, Sendable, Hashable {
    public var file: String?
    public var give: JSONValue?
    public init(file: String? = nil, give: JSONValue? = nil) { self.file = file; self.give = give }
}

/// The params of `factories.move.cancel`.
public struct FactoriesMoveCancelParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.move.cancel`.
public struct FactoriesMoveCancelResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.move`.
public struct FactoriesMoveParams: Codable, Sendable, Hashable, Identifiable {
    public enum Jobs: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case wait, cancel
        public var description: String { rawValue }
    }
    public struct Bind: Codable, Sendable, Hashable {
        public var station: String
        public var runtime: String
        public init(station: String, runtime: String) { self.station = station; self.runtime = runtime }
    }
    public var id: String
    public var to: FactoryPlace
    public var jobs: Jobs?
    public var trust: Bool?
    public var bind: [Bind]?
    public init(id: String, to: FactoryPlace, jobs: Jobs? = nil, trust: Bool? = nil, bind: [Bind]? = nil) { self.id = id; self.to = to; self.jobs = jobs; self.trust = trust; self.bind = bind }
}

/// The result of `factories.move`.
public struct FactoriesMoveResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.move.review`.
public struct FactoriesMoveReviewParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var to: FactoryPlace
    public init(id: String, to: FactoryPlace) { self.id = id; self.to = to }
}

/// The result of `factories.move.review`.
public struct FactoriesMoveReviewResult: Codable, Sendable, Hashable {
    public var review: FactoryMoveReview
    public init(review: FactoryMoveReview) { self.review = review }
}

/// The params of `factories.notCovered`.
public struct FactoriesNotCoveredParams: Codable, Sendable, Hashable, Identifiable {
    public enum Why: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case sandbox, base
        public var description: String { rawValue }
    }
    public var id: String
    public var test: String
    public var why: Why?
    public var note: String?
    public init(id: String, test: String, why: Why?, note: String? = nil) { self.id = id; self.test = test; self.why = why; self.note = note }
    private enum CodingKeys: String, CodingKey { case id, test, why, note }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.test, forKey: .test)
        try c.encode(self.why, forKey: .why)
        try c.encodeIfPresent(self.note, forKey: .note)
    }
}

/// The result of `factories.notCovered`.
public struct FactoriesNotCoveredResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.preview`.
public struct FactoriesPreviewParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var label: String?
    public var sample: String?
    public var linear: FactoryTrackerSource?
    public var jira: FactoryTrackerSource?
    public init(id: String, label: String? = nil, sample: String? = nil, linear: FactoryTrackerSource? = nil, jira: FactoryTrackerSource? = nil) { self.id = id; self.label = label; self.sample = sample; self.linear = linear; self.jira = jira }
}

/// The result of `factories.preview`.
public struct FactoriesPreviewResult: Codable, Sendable, Hashable {
    public struct Sample: Codable, Sendable, Hashable {
        public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case eligible, needsAcceptance = "needs_acceptance", skipped
            public var description: String { rawValue }
        }
        public var title: String
        public var status: Status
        public var why: String?
        public init(title: String, status: Status, why: String? = nil) { self.title = title; self.status = status; self.why = why }
    }
    public var label: String?
    public var matches: [FactoryMatch]
    public var lookedAt: String
    public var error: String?
    public var sample: Sample?
    public init(label: String? = nil, matches: [FactoryMatch], lookedAt: String, error: String? = nil, sample: Sample? = nil) { self.label = label; self.matches = matches; self.lookedAt = lookedAt; self.error = error; self.sample = sample }
}

/// The params of `factories.release`.
public struct FactoriesReleaseParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var turn: Int
    public var cancel: Bool?
    public init(id: String, turn: Int, cancel: Bool? = nil) { self.id = id; self.turn = turn; self.cancel = cancel }
}

/// The result of `factories.release`.
public struct FactoriesReleaseResult: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case waiting, ready
        public var description: String { rawValue }
    }
    public var state: State
    public var jobs: Int?
    public var pack: FactoryPack?
    public init(state: State, jobs: Int? = nil, pack: FactoryPack? = nil) { self.state = state; self.jobs = jobs; self.pack = pack }
}

/// The params of `factories.requeue`.
public struct FactoriesRequeueParams: Codable, Sendable, Hashable {
    public var job: String
    public var cancel: Bool?
    public init(job: String, cancel: Bool? = nil) { self.job = job; self.cancel = cancel }
}

/// The result of `factories.requeue`.
public struct FactoriesRequeueResult: Codable, Sendable, Hashable {
    public var item: FactoryItem
    public init(item: FactoryItem) { self.item = item }
}

/// The params of `factories.resume`.
public struct FactoriesResumeParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.resume`.
public struct FactoriesResumeResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.retire`.
public struct FactoriesRetireParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var turn: Int
    public init(id: String, turn: Int) { self.id = id; self.turn = turn }
}

/// The params of `factories.reverted`.
public struct FactoriesRevertedParams: Codable, Sendable, Hashable {
    public var job: String
    public var reverted: Bool
    public init(job: String, reverted: Bool) { self.job = job; self.reverted = reverted }
}

/// The result of `factories.reverted`.
public struct FactoriesRevertedResult: Codable, Sendable, Hashable {
    public var job: FactoryJob
    public init(job: FactoryJob) { self.job = job }
}

/// The params of `factories.room`.
public struct FactoriesRoomParams: Codable, Sendable, Hashable {
    public var repo: String
    public init(repo: String) { self.repo = repo }
}

/// The result of `factories.room`.
public struct FactoriesRoomResult: Codable, Sendable, Hashable {
    public var why: String?
    public var gitHub: Bool
    public var trusted: Bool
    public var models: [String]
    /// It runs scenarios (SF11): a server from before them would lose them
    public var scenarios: Bool?
    /// Its Review follows your rules (SF54)
    public var rules: Bool?
    /// Linear and Jira, each where the server is signed in: a factory that takes their issues can move there
    public var trackers: [FactoryTracker]?
    public init(why: String? = nil, gitHub: Bool, trusted: Bool, models: [String], scenarios: Bool? = nil, rules: Bool? = nil, trackers: [FactoryTracker]? = nil) { self.why = why; self.gitHub = gitHub; self.trusted = trusted; self.models = models; self.scenarios = scenarios; self.rules = rules; self.trackers = trackers }
}

/// The params of `factories.rules.remove`.
public struct FactoriesRulesRemoveParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var rule: String
    public init(id: String, rule: String) { self.id = id; self.rule = rule }
}

/// The params of `factories.rules.set`.
public struct FactoriesRulesSetParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var rule: String?
    public var text: String
    public var sends: Bool?
    public init(id: String, rule: String? = nil, text: String, sends: Bool? = nil) { self.id = id; self.rule = rule; self.text = text; self.sends = sends }
}

/// The result of `factories.rules.set`.
public struct FactoriesRulesSetResult: Codable, Sendable, Hashable {
    public var rule: FactoryRule
    public init(rule: FactoryRule) { self.rule = rule }
}

/// The params of `factories.rules.take`.
public struct FactoriesRulesTakeParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var rules: JSONValue
    public init(id: String, rules: JSONValue) { self.id = id; self.rules = rules }
}

/// The params of `factories.scenarios.remove`.
public struct FactoriesScenariosRemoveParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var scenario: String
    public init(id: String, scenario: String) { self.id = id; self.scenario = scenario }
}

/// The params of `factories.scenarios.set`.
public struct FactoriesScenariosSetParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var scenario: String?
    public var name: String?
    public var happens: String
    public var expected: String
    public var command: String
    public var critical: Bool
    public init(id: String, scenario: String? = nil, name: String? = nil, happens: String, expected: String, command: String, critical: Bool) { self.id = id; self.scenario = scenario; self.name = name; self.happens = happens; self.expected = expected; self.command = command; self.critical = critical }
}

/// The result of `factories.scenarios.set`.
public struct FactoriesScenariosSetResult: Codable, Sendable, Hashable {
    public var scenario: FactoryScenario
    public init(scenario: FactoryScenario) { self.scenario = scenario }
}

/// The params of `factories.scenarios.try`.
public struct FactoriesScenariosTryParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var command: String
    public init(id: String, command: String) { self.id = id; self.command = command }
}

/// The result of `factories.scenarios.try`.
public struct FactoriesScenariosTryResult: Codable, Sendable, Hashable {
    public var tried: FactoryScenarioTry
    public init(tried: FactoryScenarioTry) { self.tried = tried }
}

/// The params of `factories.scenarios.write`.
public struct FactoriesScenariosWriteParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var happens: String
    public var expected: String
    public init(id: String, happens: String, expected: String) { self.id = id; self.happens = happens; self.expected = expected }
}

/// The result of `factories.scenarios.write`.
public struct FactoriesScenariosWriteResult: Codable, Sendable, Hashable {
    public var name: String?
    public var command: String
    public init(name: String? = nil, command: String) { self.name = name; self.command = command }
}

/// The params of `factories.seen`.
public struct FactoriesSeenParams: Codable, Sendable, Hashable {
    public var ms: [String: Double]
    public init(ms: [String: Double]) { self.ms = ms }
}

/// The params of `factories.startAnyway`.
public struct FactoriesStartAnywayParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.startAnyway`.
public struct FactoriesStartAnywayResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.startHere`.
public struct FactoriesStartHereParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.startHere`.
public struct FactoriesStartHereResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.start`.
public struct FactoriesStartParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var turn: Int
    public init(id: String, turn: Int) { self.id = id; self.turn = turn }
}

/// The params of `factories.stop`.
public struct FactoriesStopParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var why: String?
    public init(id: String, why: String? = nil) { self.id = id; self.why = why }
}

/// The result of `factories.stop`.
public struct FactoriesStopResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

/// The params of `factories.tracker`.
public struct FactoriesTrackerParams: Codable, Sendable, Hashable {
    public var tracker: FactoryTracker
    public var team: String?
    public var account: String?
    public var factory: String?
    public init(tracker: FactoryTracker, team: String? = nil, account: String? = nil, factory: String? = nil) { self.tracker = tracker; self.team = team; self.account = account; self.factory = factory }
}

/// The result of `factories.tracker`.
public struct FactoriesTrackerResult: Codable, Sendable, Hashable {
    public struct Team: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct State: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        /// Linear's own: backlog, unstarted, started, completed, canceled
        public var type: String
        public init(id: String, name: String, type: String) { self.id = id; self.name = name; self.type = type }
    }
    public struct People: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public var workspace: String
    public var canWrite: Bool
    public var teams: [Team]
    public var states: [State]
    public var labels: [String]
    public var people: [People]
    public var estimates: Bool?
    public init(workspace: String, canWrite: Bool, teams: [Team], states: [State], labels: [String], people: [People], estimates: Bool? = nil) { self.workspace = workspace; self.canWrite = canWrite; self.teams = teams; self.states = states; self.labels = labels; self.people = people; self.estimates = estimates }
}

/// The params of `factories.trial.changed`.
public struct FactoriesTrialChangedParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.trial.changed`.
public struct FactoriesTrialChangedResult: Codable, Sendable, Hashable {
    public var changed: [String]
    public init(changed: [String]) { self.changed = changed }
}

/// The params of `factories.trial`.
public struct FactoriesTrialParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var issue: Int?
    public var ref: String?
    public var text: String?
    public init(id: String, issue: Int? = nil, ref: String? = nil, text: String? = nil) { self.id = id; self.issue = issue; self.ref = ref; self.text = text }
}

/// The params of `factories.trial.plan`.
public struct FactoriesTrialPlanParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `factories.trial.plan`.
public struct FactoriesTrialPlanResult: Codable, Sendable, Hashable {
    public var plan: FactoryTrialPlan
    public init(plan: FactoryTrialPlan) { self.plan = plan }
}

/// The result of `factories.trial`.
public struct FactoriesTrialResult: Codable, Sendable, Hashable {
    public var job: FactoryJob
    public init(job: FactoryJob) { self.job = job }
}

/// The params of `factories.update`.
public struct FactoriesUpdateParams: Codable, Sendable, Hashable, Identifiable {
    public struct Limits: Codable, Sendable, Hashable {
        public var atOnce: Int?
        public var perJobUsd: Double?
        public var perDayUsd: Double?
        public var jobMinutes: Int?
        public var jobTurns: Int?
        public var waitingForYou: Int?
        public var rounds: Int?
        public var returns: Int?
        public var outputCap: Int?
        public init(atOnce: Int? = nil, perJobUsd: Double? = nil, perDayUsd: Double? = nil, jobMinutes: Int? = nil, jobTurns: Int? = nil, waitingForYou: Int? = nil, rounds: Int? = nil, returns: Int? = nil, outputCap: Int? = nil) { self.atOnce = atOnce; self.perJobUsd = perJobUsd; self.perDayUsd = perDayUsd; self.jobMinutes = jobMinutes; self.jobTurns = jobTurns; self.waitingForYou = waitingForYou; self.rounds = rounds; self.returns = returns; self.outputCap = outputCap }
    }
    public struct Bind: Codable, Sendable, Hashable {
        public var station: String
        public var runtime: String?
        public var outputCap: Int?
        public init(station: String, runtime: String? = nil, outputCap: Int? = nil) { self.station = station; self.runtime = runtime; self.outputCap = outputCap }
    }
    public enum Preset: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case supervised, handsOff = "hands_off", lightsOut = "lights_out"
        public var description: String { rawValue }
    }
    public struct Github: Codable, Sendable, Hashable {
        public var label: String
        public var board: Nullable<FactoryBoard>?
        public init(label: String, board: Nullable<FactoryBoard>? = nil) { self.label = label; self.board = board }
    }
    public struct Instructions: Codable, Sendable, Hashable {
        public var station: String
        public var text: String
        public init(station: String, text: String) { self.station = station; self.text = text }
    }
    public var id: String
    public var name: String?
    public var limits: Limits?
    public var bind: [Bind]?
    public var keepAwake: Bool?
    public var preset: Preset?
    public var look: FactoryLookAt?
    public var github: Nullable<Github>?
    public var linear: Nullable<FactoryTrackerSource>?
    public var jira: Nullable<FactoryTrackerSource>?
    public var schedule: Nullable<FactorySchedule>?
    public var automations: [FactoryAutomation]?
    public var instructions: Instructions?
    public init(id: String, name: String? = nil, limits: Limits? = nil, bind: [Bind]? = nil, keepAwake: Bool? = nil, preset: Preset? = nil, look: FactoryLookAt? = nil, github: Nullable<Github>? = nil, linear: Nullable<FactoryTrackerSource>? = nil, jira: Nullable<FactoryTrackerSource>? = nil, schedule: Nullable<FactorySchedule>? = nil, automations: [FactoryAutomation]? = nil, instructions: Instructions? = nil) { self.id = id; self.name = name; self.limits = limits; self.bind = bind; self.keepAwake = keepAwake; self.preset = preset; self.look = look; self.github = github; self.linear = linear; self.jira = jira; self.schedule = schedule; self.automations = automations; self.instructions = instructions }
}

/// The result of `factories.update`.
public struct FactoriesUpdateResult: Codable, Sendable, Hashable {
    public var factory: Factory
    public init(factory: Factory) { self.factory = factory }
}

public struct Factory: Codable, Sendable, Hashable, Identifiable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case draft, active, stopped
        public var description: String { rawValue }
    }
    public enum Preset: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case supervised, handsOff = "hands_off", lightsOut = "lights_out"
        public var description: String { rawValue }
    }
    public struct Away: Codable, Sendable, Hashable {
        public enum Why: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case unreachable, gone
            public var description: String { rawValue }
        }
        public var since: String
        public var why: Why
        public var text: String
        public init(since: String, why: Why, text: String) { self.since = since; self.why = why; self.text = text }
    }
    public struct LightsOff: Codable, Sendable, Hashable {
        public var at: String
        public var job: String
        public var title: String
        public var pr: Int?
        public var seen: Bool?
        public init(at: String, job: String, title: String, pr: Int? = nil, seen: Bool? = nil) { self.at = at; self.job = job; self.title = title; self.pr = pr; self.seen = seen }
    }
    public struct Sources: Codable, Sendable, Hashable {
        public struct Github: Codable, Sendable, Hashable {
            public var label: String
            public var since: String
            public var board: FactoryBoard?
            public init(label: String, since: String, board: FactoryBoard? = nil) { self.label = label; self.since = since; self.board = board }
        }
        public var github: Github?
        public var linear: FactoryTrackerOn?
        public var jira: FactoryTrackerOn?
        public var schedule: FactoryScheduleOn?
        public var automations: [FactoryAutomation]?
        public init(github: Github? = nil, linear: FactoryTrackerOn? = nil, jira: FactoryTrackerOn? = nil, schedule: FactoryScheduleOn? = nil, automations: [FactoryAutomation]? = nil) { self.github = github; self.linear = linear; self.jira = jira; self.schedule = schedule; self.automations = automations }
    }
    public struct StationJob: Codable, Sendable, Hashable {
        public var station: String
        public var waiting: Int
        public var working: Int
        public var held: Int
        public init(station: String, waiting: Int, working: Int, held: Int) { self.station = station; self.waiting = waiting; self.working = working; self.held = held }
    }
    public struct Last: Codable, Sendable, Hashable {
        public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case shipped, declined, cancelled, failed, station
            public var description: String { rawValue }
        }
        public var job: String
        public var title: String
        public var issue: Int?
        public var key: String?
        public var what: What
        public var summary: String?
        public var at: String
        public init(job: String, title: String, issue: Int? = nil, key: String? = nil, what: What, summary: String? = nil, at: String) { self.job = job; self.title = title; self.issue = issue; self.key = key; self.what = what; self.summary = summary; self.at = at }
    }
    public var id: String
    public var project: String
    public var projectName: String
    public var name: String
    public var playbook: FactoryPlaybook
    public var state: State
    public var stoppedWhy: String?
    public var stoppedAt: String?
    public var failures: FactoryFailures?
    public var hold: FactoryHold?
    public var startedAnyway: Bool?
    public var preset: Preset
    public var place: FactoryPlace
    public var turn: Int?
    public var move: FactoryMove?
    public var away: Away?
    public var limits: FactoryLimits
    public var keepAwake: Bool?
    public var lightsOff: LightsOff?
    public var look: FactoryLookAt?
    public var sources: Sources?
    public var baseCheck: FactoryBaseCheck?
    public var checkingBase: Bool
    public var waiting: Int
    public var working: Int
    public var queued: Int
    public var whyNotStart: String?
    public var stationJobs: [StationJob]
    public var last: Last?
    public var trial: FactoryTrial?
    public var shippedThisWeek: Int
    public var spentTodayUsd: Double
    public var nextResetAt: Double
    public var createdAt: String
    public var updatedAt: String
    public init(id: String, project: String, projectName: String, name: String, playbook: FactoryPlaybook, state: State, stoppedWhy: String? = nil, stoppedAt: String? = nil, failures: FactoryFailures? = nil, hold: FactoryHold? = nil, startedAnyway: Bool? = nil, preset: Preset, place: FactoryPlace, turn: Int? = nil, move: FactoryMove? = nil, away: Away? = nil, limits: FactoryLimits, keepAwake: Bool? = nil, lightsOff: LightsOff? = nil, look: FactoryLookAt? = nil, sources: Sources? = nil, baseCheck: FactoryBaseCheck? = nil, checkingBase: Bool, waiting: Int, working: Int, queued: Int, whyNotStart: String? = nil, stationJobs: [StationJob], last: Last? = nil, trial: FactoryTrial? = nil, shippedThisWeek: Int, spentTodayUsd: Double, nextResetAt: Double, createdAt: String, updatedAt: String) { self.id = id; self.project = project; self.projectName = projectName; self.name = name; self.playbook = playbook; self.state = state; self.stoppedWhy = stoppedWhy; self.stoppedAt = stoppedAt; self.failures = failures; self.hold = hold; self.startedAnyway = startedAnyway; self.preset = preset; self.place = place; self.turn = turn; self.move = move; self.away = away; self.limits = limits; self.keepAwake = keepAwake; self.lightsOff = lightsOff; self.look = look; self.sources = sources; self.baseCheck = baseCheck; self.checkingBase = checkingBase; self.waiting = waiting; self.working = working; self.queued = queued; self.whyNotStart = whyNotStart; self.stationJobs = stationJobs; self.last = last; self.trial = trial; self.shippedThisWeek = shippedThisWeek; self.spentTodayUsd = spentTodayUsd; self.nextResetAt = nextResetAt; self.createdAt = createdAt; self.updatedAt = updatedAt }
}

public struct FactoryAutomation: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var auto: Bool?
    public init(id: String, auto: Bool? = nil) { self.id = id; self.auto = auto }
}

public struct FactoryBaseCheck: Codable, Sendable, Hashable {
    public enum Result: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case passed, failed, unavailable, none
        public var description: String { rawValue }
    }
    public struct NotCovered: Codable, Sendable, Hashable {
        public enum Why: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case base, sandbox
            public var description: String { rawValue }
        }
        public var test: String
        public var why: Why
        public var note: String?
        public init(test: String, why: Why, note: String? = nil) { self.test = test; self.why = why; self.note = note }
    }
    public var commit: String
    public var at: String
    public var command: String
    public var result: Result
    /// Why it's unavailable, in a line
    public var why: String?
    public var ms: Double?
    public var notCovered: [NotCovered]
    public init(commit: String, at: String, command: String, result: Result, why: String? = nil, ms: Double? = nil, notCovered: [NotCovered]) { self.commit = commit; self.at = at; self.command = command; self.result = result; self.why = why; self.ms = ms; self.notCovered = notCovered }
}

public struct FactoryBoard: Codable, Sendable, Hashable {
    public struct Project: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Field: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Move: Codable, Sendable, Hashable {
        public struct Started: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public struct Review: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public struct Done: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public var started: Started?
        public var review: Review?
        public var done: Done?
        public init(started: Started? = nil, review: Review? = nil, done: Done? = nil) { self.started = started; self.review = review; self.done = done }
    }
    public var project: Project
    public var field: Field
    public var move: Move
    public init(project: Project, field: Field, move: Move) { self.project = project; self.field = field; self.move = move }
}

public enum FactoryCapability: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case read, edit, bash, push
    public var description: String { rawValue }
}

/// The notification of `factory.changed`.
public struct FactoryChangedNotification: Codable, Sendable, Hashable {
    public var factory: String
    public init(factory: String) { self.factory = factory }
}

public struct FactoryDraft: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var project: String
    public var playbook: String
    public var stations: [String]
    public var label: String?
    public var matches: Int?
    public var schedule: String?
    public var atOnce: Int
    public var perJobUsd: Double
    public var perDayUsd: Double
    public init(id: String, name: String, project: String, playbook: String, stations: [String], label: String? = nil, matches: Int? = nil, schedule: String? = nil, atOnce: Int, perJobUsd: Double, perDayUsd: Double) { self.id = id; self.name = name; self.project = project; self.playbook = playbook; self.stations = stations; self.label = label; self.matches = matches; self.schedule = schedule; self.atOnce = atOnce; self.perJobUsd = perJobUsd; self.perDayUsd = perDayUsd }
}

public struct FactoryEvidence: Codable, Sendable, Hashable {
    public struct Test: Codable, Sendable, Hashable {
        public enum Result: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case passed, failed, skipped
            public var description: String { rawValue }
        }
        public var name: String
        public var result: Result
        public init(name: String, result: Result) { self.name = name; self.result = result }
    }
    public struct Counts: Codable, Sendable, Hashable {
        public var passed: Int
        public var failed: Int
        public var skipped: Int
        public init(passed: Int, failed: Int, skipped: Int) { self.passed = passed; self.failed = failed; self.skipped = skipped }
    }
    public struct Scenario: Codable, Sendable, Hashable {
        public var name: String
        public var critical: Bool?
        public var observed: String?
        /// What Implement was told of this failure
        public var told: String?
        /// It failed earlier in this job, and was sent back
        public var caught: Bool?
        public init(name: String, critical: Bool? = nil, observed: String? = nil, told: String? = nil, caught: Bool? = nil) { self.name = name; self.critical = critical; self.observed = observed; self.told = told; self.caught = caught }
    }
    public enum Result: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case passed, failed, unverified, notCovered = "not_covered"
        public var description: String { rawValue }
    }
    /// The brief's number, or “project” for the project's check, “reproduction” for the test that failed before the fix, or a scenario's ID (“S1”)
    public var requirement: String
    public var how: String
    public var command: String
    public var commit: String
    public var exit: Int
    public var tests: [Test]?
    public var counts: Counts?
    public var failedOnBase: Bool?
    public var scenario: Scenario?
    public var result: Result
    public var excused: [String]?
    public var why: String?
    public var output: String
    public var attempts: Int
    public init(requirement: String, how: String, command: String, commit: String, exit: Int, tests: [Test]? = nil, counts: Counts? = nil, failedOnBase: Bool? = nil, scenario: Scenario? = nil, result: Result, excused: [String]? = nil, why: String? = nil, output: String, attempts: Int) { self.requirement = requirement; self.how = how; self.command = command; self.commit = commit; self.exit = exit; self.tests = tests; self.counts = counts; self.failedOnBase = failedOnBase; self.scenario = scenario; self.result = result; self.excused = excused; self.why = why; self.output = output; self.attempts = attempts }
}

public struct FactoryFailures: Codable, Sendable, Hashable {
    public struct Job: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public var issue: Int?
        public var key: String?
        public init(id: String, title: String, issue: Int? = nil, key: String? = nil) { self.id = id; self.title = title; self.issue = issue; self.key = key }
    }
    public var station: String
    public var name: String
    public var error: String
    public var jobs: [Job]
    public init(station: String, name: String, error: String, jobs: [Job]) { self.station = station; self.name = name; self.error = error; self.jobs = jobs }
}

public struct FactoryFigures: Codable, Sendable, Hashable {
    public struct Return: Codable, Sendable, Hashable {
        public var who: String
        public var you: Bool?
        public var n: Int
        public init(who: String, you: Bool? = nil, n: Int) { self.who = who; self.you = you; self.n = n }
    }
    public struct Unshipped: Codable, Sendable, Hashable {
        public struct Ended: Codable, Sendable, Hashable {
            public var declined: Int?
            public var cancelled: Int?
            public var failed: Int?
            public init(declined: Int? = nil, cancelled: Int? = nil, failed: Int? = nil) { self.declined = declined; self.cancelled = cancelled; self.failed = failed }
        }
        public var ended: Ended
        public var n: Int
        public var usd: Double
        public init(ended: Ended, n: Int, usd: Double) { self.ended = ended; self.n = n; self.usd = usd }
    }
    public var now: FactoryPeriod
    public var before: FactoryPeriod
    public var returns: [Return]
    public var unshipped: Unshipped
    public init(now: FactoryPeriod, before: FactoryPeriod, returns: [Return], unshipped: Unshipped) { self.now = now; self.before = before; self.returns = returns; self.unshipped = unshipped }
}

public struct FactoryGate: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case brief, note, ship, returnsUsed = "returns_used", limit, unsure, accept, clarify, split, reproduce, trial, itemEnded = "item_ended", plan, part, whole
        public var description: String { rawValue }
    }
    public var id: String
    public var station: String
    public var kind: Kind
    /// “The brief is ready · 4 requirements”
    public var title: String
    public var head: String?
    public var question: String?
    public var options: [String]?
    public var parts: [String]?
    public var problems: [String]?
    public var because: [String]?
    public var part: Int?
    /// What Implement answered last, when a check kept failing; a note's first sentence
    public var said: String?
    public var hash: String
    public var answers: [String]
    public var at: String
    public init(id: String, station: String, kind: Kind, title: String, head: String? = nil, question: String? = nil, options: [String]? = nil, parts: [String]? = nil, problems: [String]? = nil, because: [String]? = nil, part: Int? = nil, said: String? = nil, hash: String, answers: [String], at: String) { self.id = id; self.station = station; self.kind = kind; self.title = title; self.head = head; self.question = question; self.options = options; self.parts = parts; self.problems = problems; self.because = because; self.part = part; self.said = said; self.hash = hash; self.answers = answers; self.at = at }
}

public struct FactoryHold: Codable, Sendable, Hashable {
    public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case main, budget, plan
        public var description: String { rawValue }
    }
    public struct Check: Codable, Sendable, Hashable {
        public var name: String
        public var url: String?
        public init(name: String, url: String? = nil) { self.name = name; self.url = url }
    }
    public var what: What
    public var branch: String?
    public var commit: String?
    public var checks: [Check]?
    public var url: String?
    public var usd: Double?
    public var who: String?
    public var credits: Bool?
    public var until: Double?
    public init(what: What, branch: String? = nil, commit: String? = nil, checks: [Check]? = nil, url: String? = nil, usd: Double? = nil, who: String? = nil, credits: Bool? = nil, until: Double? = nil) { self.what = what; self.branch = branch; self.commit = commit; self.checks = checks; self.url = url; self.usd = usd; self.who = who; self.credits = credits; self.until = until }
}

public struct FactoryIntake: Codable, Sendable, Hashable {
    public var tracker: FactoryTracker?
    public var label: String
    public var since: String
    public var primed: Bool
    public var lookedAt: String?
    public var error: String?
    public var signIn: Bool?
    public var entries: [FactoryIntakeEntry]
    public init(tracker: FactoryTracker? = nil, label: String, since: String, primed: Bool, lookedAt: String? = nil, error: String? = nil, signIn: Bool? = nil, entries: [FactoryIntakeEntry]) { self.tracker = tracker; self.label = label; self.since = since; self.primed = primed; self.lookedAt = lookedAt; self.error = error; self.signIn = signIn; self.entries = entries }
}

public struct FactoryIntakeEntry: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case backlog, skipped, taken, declined, asked
        public var description: String { rawValue }
    }
    public var tracker: FactoryTracker?
    public var key: String?
    public var number: Int
    public var title: String
    public var url: String
    public var author: String
    public var trusted: Bool
    public var state: State
    public var why: String?
    public var job: String?
    public var closed: Bool?
    public var seenAt: String
    public var updatedAt: String
    public init(tracker: FactoryTracker? = nil, key: String? = nil, number: Int, title: String, url: String, author: String, trusted: Bool, state: State, why: String? = nil, job: String? = nil, closed: Bool? = nil, seenAt: String, updatedAt: String) { self.tracker = tracker; self.key = key; self.number = number; self.title = title; self.url = url; self.author = author; self.trusted = trusted; self.state = state; self.why = why; self.job = job; self.closed = closed; self.seenAt = seenAt; self.updatedAt = updatedAt }
}

public struct FactoryItem: Codable, Sendable, Hashable, Identifiable {
    public enum Source: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case queue, initiative, schedule, automation, conversation, spec, github, linear, jira
        public var description: String { rawValue }
    }
    public struct Spec: Codable, Sendable, Hashable {
        public var file: String
        public var phase: String
        public init(file: String, phase: String) { self.file = file; self.phase = phase }
    }
    public struct Automation: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var run: String
        public var conversation: String?
        public var agent: String?
        public var outside: Bool
        public init(id: String, name: String, run: String, conversation: String? = nil, agent: String? = nil, outside: Bool) { self.id = id; self.name = name; self.run = run; self.conversation = conversation; self.agent = agent; self.outside = outside }
    }
    public struct Part: Codable, Sendable, Hashable {
        public var of: String
        public var n: Int
        public init(of: String, n: Int) { self.of = of; self.n = n }
    }
    public struct Issue: Codable, Sendable, Hashable {
        public var repo: String
        public var number: Int
        public var url: String
        public var author: String
        public var trusted: Bool
        public var labels: [String]
        public var updatedAt: String
        public var commentsLeftOut: Int
        public var tracker: FactoryTracker?
        public var key: String?
        public var priority: Int?
        public var imagesLeftOut: Int?
        public var account: String?
        public init(repo: String, number: Int, url: String, author: String, trusted: Bool, labels: [String], updatedAt: String, commentsLeftOut: Int, tracker: FactoryTracker? = nil, key: String? = nil, priority: Int? = nil, imagesLeftOut: Int? = nil, account: String? = nil) { self.repo = repo; self.number = number; self.url = url; self.author = author; self.trusted = trusted; self.labels = labels; self.updatedAt = updatedAt; self.commentsLeftOut = commentsLeftOut; self.tracker = tracker; self.key = key; self.priority = priority; self.imagesLeftOut = imagesLeftOut; self.account = account }
    }
    public var id: String
    public var title: String
    public var body: String
    public var source: Source
    public var spec: Spec?
    public var conversation: String?
    public var automation: Automation?
    public var part: Part?
    public var addedAt: String
    public var requeueOf: String?
    public var issue: Issue?
    public init(id: String, title: String, body: String, source: Source, spec: Spec? = nil, conversation: String? = nil, automation: Automation? = nil, part: Part? = nil, addedAt: String, requeueOf: String? = nil, issue: Issue? = nil) { self.id = id; self.title = title; self.body = body; self.source = source; self.spec = spec; self.conversation = conversation; self.automation = automation; self.part = part; self.addedAt = addedAt; self.requeueOf = requeueOf; self.issue = issue }
}

public struct FactoryJob: Codable, Sendable, Hashable, Identifiable {
    public struct Carried: Codable, Sendable, Hashable {
        public var at: String
        public var head: String
        public var again: [String]?
        public init(at: String, head: String, again: [String]? = nil) { self.at = at; self.head = head; self.again = again }
    }
    public struct Initiative: Codable, Sendable, Hashable {
        public var approved: Bool
        public var parts: [FactoryPart]
        public var usd: Double
        public var youMs: Double
        public var mostUsd: Double
        public init(approved: Bool, parts: [FactoryPart], usd: Double, youMs: Double, mostUsd: Double) { self.approved = approved; self.parts = parts; self.usd = usd; self.youMs = youMs; self.mostUsd = mostUsd }
    }
    public struct PartOf: Codable, Sendable, Hashable {
        public var job: String
        public var title: String
        public var n: Int
        public var of: Int
        public init(job: String, title: String, n: Int, of: Int) { self.job = job; self.title = title; self.n = n; self.of = of }
    }
    public struct Brief: Codable, Sendable, Hashable {
        public var path: String
        public var approvedAt: String?
        public var byItself: Bool?
        public var requirements: Int
        public init(path: String, approvedAt: String? = nil, byItself: Bool? = nil, requirements: Int) { self.path = path; self.approvedAt = approvedAt; self.byItself = byItself; self.requirements = requirements }
    }
    public struct Note: Codable, Sendable, Hashable {
        public var station: String
        public var path: String
        public var at: String
        public var approvedAt: String?
        public init(station: String, path: String, at: String, approvedAt: String? = nil) { self.station = station; self.path = path; self.at = at; self.approvedAt = approvedAt }
    }
    public struct Reproduction: Codable, Sendable, Hashable {
        public var commit: String
        public var files: [String]
        public init(commit: String, files: [String]) { self.commit = commit; self.files = files }
    }
    public struct Answer: Codable, Sendable, Hashable {
        public var question: String
        public var answer: String
        public init(question: String, answer: String) { self.question = question; self.answer = answer }
    }
    public struct Diff: Codable, Sendable, Hashable {
        public var path: String
        public var added: Int
        public var removed: Int
        public init(path: String, added: Int, removed: Int) { self.path = path; self.added = added; self.removed = removed }
    }
    public struct SameFile: Codable, Sendable, Hashable {
        public var job: String
        public var factory: String
        public var title: String
        public var issue: Int?
        public var key: String?
        public var files: [String]
        public var station: String
        public var status: FactoryJobStatus
        public init(job: String, factory: String, title: String, issue: Int? = nil, key: String? = nil, files: [String], station: String, status: FactoryJobStatus) { self.job = job; self.factory = factory; self.title = title; self.issue = issue; self.key = key; self.files = files; self.station = station; self.status = status }
    }
    public struct Pr: Codable, Sendable, Hashable {
        public var number: Int
        public var url: String
        public var head: String
        public var draft: Bool
        public init(number: Int, url: String, head: String, draft: Bool) { self.number = number; self.url = url; self.head = head; self.draft = draft }
    }
    public struct Ci: Codable, Sendable, Hashable {
        public enum Summary: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case pending, passing, failing, none
            public var description: String { rawValue }
        }
        public struct Check: Codable, Sendable, Hashable {
            public var name: String
            public var conclusion: String?
            public var url: String?
            public init(name: String, conclusion: String? = nil, url: String? = nil) { self.name = name; self.conclusion = conclusion; self.url = url }
        }
        public var head: String
        public var summary: Summary
        public var checks: [Check]
        public var since: String
        public var at: String
        public init(head: String, summary: Summary, checks: [Check], since: String, at: String) { self.head = head; self.summary = summary; self.checks = checks; self.since = since; self.at = at }
    }
    public struct PrComment: Codable, Sendable, Hashable {
        public var author: String
        public var body: String
        public var at: String
        public var url: String?
        public var path: String?
        public init(author: String, body: String, at: String, url: String? = nil, path: String? = nil) { self.author = author; self.body = body; self.at = at; self.url = url; self.path = path }
    }
    public struct BaseMoved: Codable, Sendable, Hashable {
        public var head: String
        public var commits: Int
        public init(head: String, commits: Int) { self.head = head; self.commits = commits }
    }
    public struct Merged: Codable, Sendable, Hashable {
        public var sha: String
        public var method: String
        public init(sha: String, method: String) { self.sha = sha; self.method = method }
    }
    public struct Reverted: Codable, Sendable, Hashable {
        public var at: String
        public var sha: String?
        public var pr: Int?
        public var byYou: Bool?
        public init(at: String, sha: String? = nil, pr: Int? = nil, byYou: Bool? = nil) { self.at = at; self.sha = sha; self.pr = pr; self.byYou = byYou }
    }
    public struct Base: Codable, Sendable, Hashable {
        public var branch: String
        public var commit: String
        public init(branch: String, commit: String) { self.branch = branch; self.commit = commit }
    }
    public struct Op: Codable, Sendable, Hashable, Identifiable {
        public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case push, pr, close, ready, merge, comment
            public var description: String { rawValue }
        }
        public var id: String
        public var what: What
        public var at: String
        public var result: String?
        public var doneAt: String?
        public init(id: String, what: What, at: String, result: String? = nil, doneAt: String? = nil) { self.id = id; self.what = what; self.at = at; self.result = result; self.doneAt = doneAt }
    }
    public var id: String
    public var factory: String
    public var item: FactoryItem
    public var trial: Bool?
    public var earlierDraft: Bool?
    public var carried: Carried?
    public var initiative: Initiative?
    public var partOf: PartOf?
    public var status: FactoryJobStatus
    public var station: String
    public var stations: [FactoryStation]
    public var steps: [FactoryStep]
    public var branch: String?
    public var worktree: String?
    public var brief: Brief?
    public var notes: [Note]?
    public var nothing: Bool?
    public var evidence: [FactoryEvidence]
    public var testsChanged: [String]
    public var reproduction: Reproduction?
    public var answers: [Answer]?
    public var diff: [Diff]?
    public var look: FactoryLook?
    public var sameFiles: [SameFile]?
    public var mainFailing: FactoryMainFailing?
    public var returns: Int
    public var pr: Pr?
    public var ci: Ci?
    public var prComments: [PrComment]?
    public var baseMoved: BaseMoved?
    public var reviewStands: String?
    public var merged: Merged?
    public var rules: [FactoryJobRule]?
    public var remarks: [String: [String]]?
    public var mergedItself: Bool?
    public var reverted: Reverted?
    public var mergedBy: String?
    public var itemChanged: String?
    public var itemEnded: String?
    public var itemKept: Bool?
    public var base: Base?
    public var ops: [Op]
    public var gate: FactoryGate?
    public var limits: FactoryLimits
    public var usd: Double
    public var turns: Int
    public var workMs: Double
    public var youMs: Double
    public var why: String?
    public var remindedAt: String?
    public var createdAt: String
    public var updatedAt: String
    public var endedAt: String?
    public init(id: String, factory: String, item: FactoryItem, trial: Bool? = nil, earlierDraft: Bool? = nil, carried: Carried? = nil, initiative: Initiative? = nil, partOf: PartOf? = nil, status: FactoryJobStatus, station: String, stations: [FactoryStation], steps: [FactoryStep], branch: String? = nil, worktree: String? = nil, brief: Brief? = nil, notes: [Note]? = nil, nothing: Bool? = nil, evidence: [FactoryEvidence], testsChanged: [String], reproduction: Reproduction? = nil, answers: [Answer]? = nil, diff: [Diff]? = nil, look: FactoryLook? = nil, sameFiles: [SameFile]? = nil, mainFailing: FactoryMainFailing? = nil, returns: Int, pr: Pr? = nil, ci: Ci? = nil, prComments: [PrComment]? = nil, baseMoved: BaseMoved? = nil, reviewStands: String? = nil, merged: Merged? = nil, rules: [FactoryJobRule]? = nil, remarks: [String: [String]]? = nil, mergedItself: Bool? = nil, reverted: Reverted? = nil, mergedBy: String? = nil, itemChanged: String? = nil, itemEnded: String? = nil, itemKept: Bool? = nil, base: Base? = nil, ops: [Op], gate: FactoryGate? = nil, limits: FactoryLimits, usd: Double, turns: Int, workMs: Double, youMs: Double, why: String? = nil, remindedAt: String? = nil, createdAt: String, updatedAt: String, endedAt: String? = nil) { self.id = id; self.factory = factory; self.item = item; self.trial = trial; self.earlierDraft = earlierDraft; self.carried = carried; self.initiative = initiative; self.partOf = partOf; self.status = status; self.station = station; self.stations = stations; self.steps = steps; self.branch = branch; self.worktree = worktree; self.brief = brief; self.notes = notes; self.nothing = nothing; self.evidence = evidence; self.testsChanged = testsChanged; self.reproduction = reproduction; self.answers = answers; self.diff = diff; self.look = look; self.sameFiles = sameFiles; self.mainFailing = mainFailing; self.returns = returns; self.pr = pr; self.ci = ci; self.prComments = prComments; self.baseMoved = baseMoved; self.reviewStands = reviewStands; self.merged = merged; self.rules = rules; self.remarks = remarks; self.mergedItself = mergedItself; self.reverted = reverted; self.mergedBy = mergedBy; self.itemChanged = itemChanged; self.itemEnded = itemEnded; self.itemKept = itemKept; self.base = base; self.ops = ops; self.gate = gate; self.limits = limits; self.usd = usd; self.turns = turns; self.workMs = workMs; self.youMs = youMs; self.why = why; self.remindedAt = remindedAt; self.createdAt = createdAt; self.updatedAt = updatedAt; self.endedAt = endedAt }
}

public struct FactoryJobRule: Codable, Sendable, Hashable, Identifiable {
    public enum Result: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case holds, broken, unsaid
        public var description: String { rawValue }
    }
    public var id: String
    public var text: String
    public var sends: Bool?
    public var file: Bool?
    public var result: Result
    public var path: String?
    public var line: Int?
    public var what: String?
    public var caught: Bool?
    public init(id: String, text: String, sends: Bool? = nil, file: Bool? = nil, result: Result, path: String? = nil, line: Int? = nil, what: String? = nil, caught: Bool? = nil) { self.id = id; self.text = text; self.sends = sends; self.file = file; self.result = result; self.path = path; self.line = line; self.what = what; self.caught = caught }
}

public enum FactoryJobStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case waitingAccept = "waiting_accept", queued, working, waitingYou = "waiting_you", waitingCi = "waiting_ci", waitingJobs = "waiting_jobs", unverified, shipped, declined, cancelled, failed
    public var description: String { rawValue }
}

public struct FactoryLimits: Codable, Sendable, Hashable {
    public var atOnce: Int
    public var perJobUsd: Double
    public var perDayUsd: Double
    public var jobMinutes: Int
    public var jobTurns: Int
    public var waitingForYou: Int
    public var rounds: Int
    public var returns: Int
    public var outputCap: Int
    public init(atOnce: Int, perJobUsd: Double, perDayUsd: Double, jobMinutes: Int, jobTurns: Int, waitingForYou: Int, rounds: Int, returns: Int, outputCap: Int) { self.atOnce = atOnce; self.perJobUsd = perJobUsd; self.perDayUsd = perDayUsd; self.jobMinutes = jobMinutes; self.jobTurns = jobTurns; self.waitingForYou = waitingForYou; self.rounds = rounds; self.returns = returns; self.outputCap = outputCap }
}

public struct FactoryLook: Codable, Sendable, Hashable {
    public var lines: Int
    public var reasons: [FactoryLookReason]
    public init(lines: Int, reasons: [FactoryLookReason]) { self.lines = lines; self.reasons = reasons }
}

public struct FactoryLookAt: Codable, Sendable, Hashable {
    public var paths: [String]
    public var lines: Int
    public init(paths: [String], lines: Int) { self.paths = paths; self.lines = lines }
}

public struct FactoryLookBack: Codable, Sendable, Hashable {
    public var at: String
    public var jobs: Int
    public var usd: Double
    public var list: [FactorySuggestion]
    public init(at: String, jobs: Int, usd: Double, list: [FactorySuggestion]) { self.at = at; self.jobs = jobs; self.usd = usd; self.list = list }
}

public struct FactoryLookReason: Codable, Sendable, Hashable {
    public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case ci, agents, data, key, dependency, yours, size
        public var description: String { rawValue }
    }
    public var what: What
    public var paths: [String]
    public var names: [String]?
    public init(what: What, paths: [String], names: [String]? = nil) { self.what = what; self.paths = paths; self.names = names }
}

public struct FactoryMainFailing: Codable, Sendable, Hashable {
    public struct Check: Codable, Sendable, Hashable {
        public var name: String
        public var url: String?
        public init(name: String, url: String? = nil) { self.name = name; self.url = url }
    }
    public var branch: String
    public var commit: String
    public var checks: [Check]
    public var url: String?
    public init(branch: String, commit: String, checks: [Check], url: String? = nil) { self.branch = branch; self.commit = commit; self.checks = checks; self.url = url }
    private enum CodingKeys: String, CodingKey { case branch, commit, checks, url, what }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.branch = try c.decode(String.self, forKey: .branch)
        self.commit = try c.decode(String.self, forKey: .commit)
        self.checks = try c.decode([Check].self, forKey: .checks)
        self.url = try c.decodeIfPresent(String.self, forKey: .url)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("main", forKey: .what)
        try c.encode(self.branch, forKey: .branch)
        try c.encode(self.commit, forKey: .commit)
        try c.encode(self.checks, forKey: .checks)
        try c.encodeIfPresent(self.url, forKey: .url)
    }
}

public struct FactoryMatch: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case eligible, needsAcceptance = "needs_acceptance", skipped
        public var description: String { rawValue }
    }
    public var tracker: FactoryTracker?
    public var key: String?
    public var number: Int
    public var title: String
    public var url: String
    public var author: String
    public var status: Status
    public var why: String?
    public var updatedAt: String
    public init(tracker: FactoryTracker? = nil, key: String? = nil, number: Int, title: String, url: String, author: String, status: Status, why: String? = nil, updatedAt: String) { self.tracker = tracker; self.key = key; self.number = number; self.title = title; self.url = url; self.author = author; self.status = status; self.why = why; self.updatedAt = updatedAt }
}

public struct FactoryMissing: Codable, Sendable, Hashable {
    public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case project, trust, origin, github, playbook, packages, linear, jira
        public var description: String { rawValue }
    }
    public var what: What
    public var text: String
    public init(what: What, text: String) { self.what = what; self.text = text }
}

public struct FactoryMove: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case waiting, moving, unanswered, failed
        public var description: String { rawValue }
    }
    public var to: FactoryPlace
    public var state: State
    public var jobs: Int?
    public var problem: String?
    public var at: String
    public init(to: FactoryPlace, state: State, jobs: Int? = nil, problem: String? = nil, at: String) { self.to = to; self.state = state; self.jobs = jobs; self.problem = problem; self.at = at }
}

public struct FactoryMoveModel: Codable, Sendable, Hashable {
    public var station: String
    public var name: String
    public var model: String
    public var there: Bool
    public init(station: String, name: String, model: String, there: Bool) { self.station = station; self.name = name; self.model = model; self.there = there }
}

public struct FactoryMoveReview: Codable, Sendable, Hashable {
    public struct Need: Codable, Sendable, Hashable {
        public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case server, update, workshop, origin, github, trust, model, project, automations, linear, jira
            public var description: String { rawValue }
        }
        public var what: What
        public var text: String
        public init(what: What, text: String) { self.what = what; self.text = text }
    }
    public struct Job: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public var status: FactoryJobStatus
        public init(id: String, title: String, status: FactoryJobStatus) { self.id = id; self.title = title; self.status = status }
    }
    public var to: FactoryPlace
    public var goes: [String]
    public var needs: [Need]
    public var jobs: [Job]
    public var models: [FactoryMoveModel]
    public var offered: [String]
    public init(to: FactoryPlace, goes: [String], needs: [Need], jobs: [Job], models: [FactoryMoveModel], offered: [String]) { self.to = to; self.goes = goes; self.needs = needs; self.jobs = jobs; self.models = models; self.offered = offered }
}

public struct FactoryPack: Codable, Sendable, Hashable {
    public var factory: [String: JSONValue]
    public var queue: [JSONValue]
    public var intake: JSONValue?
    public var jobs: [JSONValue]
    public var playbook: JSONValue?
    public var lookBack: JSONValue?
    public var rules: JSONValue?
    public var scenarios: JSONValue?
    public var conversations: [String]?
    public init(factory: [String: JSONValue], queue: [JSONValue], intake: JSONValue? = nil, jobs: [JSONValue], playbook: JSONValue? = nil, lookBack: JSONValue? = nil, rules: JSONValue? = nil, scenarios: JSONValue? = nil, conversations: [String]? = nil) { self.factory = factory; self.queue = queue; self.intake = intake; self.jobs = jobs; self.playbook = playbook; self.lookBack = lookBack; self.rules = rules; self.scenarios = scenarios; self.conversations = conversations }
}

public struct FactoryPairedText: Codable, Sendable, Hashable {
    public var reproduce: String
    public var general: String
    public init(reproduce: String, general: String) { self.reproduce = reproduce; self.general = general }
}

public struct FactoryPart: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case waiting, ready, queued, underWay = "under_way", merged, ended, dropped
        public var description: String { rawValue }
    }
    public var n: Int
    public var title: String
    public var text: String?
    public var after: [Int]
    public var tests: [Int]?
    public var state: State
    public var dropped: Bool?
    /// You added it when the whole didn't work
    public var fix: Bool?
    public var job: String?
    public var status: FactoryJobStatus?
    /// Its job's station, by name
    public var station: String?
    public var pr: Int?
    public init(n: Int, title: String, text: String? = nil, after: [Int], tests: [Int]? = nil, state: State, dropped: Bool? = nil, fix: Bool? = nil, job: String? = nil, status: FactoryJobStatus? = nil, station: String? = nil, pr: Int? = nil) { self.n = n; self.title = title; self.text = text; self.after = after; self.tests = tests; self.state = state; self.dropped = dropped; self.fix = fix; self.job = job; self.status = status; self.station = station; self.pr = pr }
}

public struct FactoryPeriod: Codable, Sendable, Hashable {
    public var ended: Int
    public var shipped: Int
    /// Your time on the shipped ones, all together
    public var youMs: Double
    /// What the shipped ones cost, all together
    public var usd: Double
    /// Shipped with nothing sent back
    public var firstTime: Int
    public var reverted: Int
    public init(ended: Int, shipped: Int, youMs: Double, usd: Double, firstTime: Int, reverted: Int) { self.ended = ended; self.shipped = shipped; self.youMs = youMs; self.usd = usd; self.firstTime = firstTime; self.reverted = reverted }
}

public enum FactoryPlace: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case mac, server
    public var description: String { rawValue }
}

public struct FactoryPlaybook: Codable, Sendable, Hashable {
    /// builtin:<name>, or the library skill's name
    public var ref: String
    public var name: String
    public var description: String
    public var builtIn: Bool
    public var label: String?
    public var schedule: FactorySchedule?
    public var stations: [FactoryStation]
    public init(ref: String, name: String, description: String, builtIn: Bool, label: String? = nil, schedule: FactorySchedule? = nil, stations: [FactoryStation]) { self.ref = ref; self.name = name; self.description = description; self.builtIn = builtIn; self.label = label; self.schedule = schedule; self.stations = stations }
}

public struct FactoryRule: Codable, Sendable, Hashable, Identifiable {
    /// “R1”
    public var id: String
    public var text: String
    /// Breaking it sends the job back; without it, you're told at Ship
    public var sends: Bool?
    public var at: String
    /// Look back proposed it, from this many jobs
    public var from: Int?
    /// In how many jobs it caught something
    public var caught: Int?
    public init(id: String, text: String, sends: Bool? = nil, at: String, from: Int? = nil, caught: Int? = nil) { self.id = id; self.text = text; self.sends = sends; self.at = at; self.from = from; self.caught = caught }
}

public struct FactoryRules: Codable, Sendable, Hashable {
    public var list: [FactoryRule]
    public var file: [String]
    public init(list: [FactoryRule], file: [String]) { self.list = list; self.file = file }
}

public struct FactoryScenario: Codable, Sendable, Hashable, Identifiable {
    /// “S1”
    public var id: String
    public var name: String
    public var happens: String
    /// What an agent is told if it fails, with what was seen
    public var expected: String
    public var command: String
    public var critical: Bool?
    public var tried: FactoryScenarioTry?
    public init(id: String, name: String, happens: String, expected: String, command: String, critical: Bool? = nil, tried: FactoryScenarioTry? = nil) { self.id = id; self.name = name; self.happens = happens; self.expected = expected; self.command = command; self.critical = critical; self.tried = tried }
}

public struct FactoryScenarioTry: Codable, Sendable, Hashable {
    public enum Result: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case passed, failed, unverified
        public var description: String { rawValue }
    }
    public var commit: String
    public var at: String
    public var result: Result
    public var observed: String?
    public var ms: Double
    public var output: String
    public init(commit: String, at: String, result: Result, observed: String? = nil, ms: Double, output: String) { self.commit = commit; self.at = at; self.result = result; self.observed = observed; self.ms = ms; self.output = output }
}

public struct FactorySchedule: Codable, Sendable, Hashable {
    public enum Every: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case day, weekday, week, month
        public var description: String { rawValue }
    }
    public var every: Every
    /// Of the week (0, Sunday, to 6) or of the month (1 to 28)
    public var day: Int?
    /// HH:MM, in `tz`
    public var at: String
    /// What goes in the queue each time
    public var what: String
    public var tz: String?
    public init(every: Every, day: Int? = nil, at: String, what: String, tz: String? = nil) { self.every = every; self.day = day; self.at = at; self.what = what; self.tz = tz }
}

public struct FactoryScheduleOn: Codable, Sendable, Hashable {
    public enum Every: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case day, weekday, week, month
        public var description: String { rawValue }
    }
    public var every: Every
    /// Of the week (0, Sunday, to 6) or of the month (1 to 28)
    public var day: Int?
    /// HH:MM, in `tz`
    public var at: String
    /// What goes in the queue each time
    public var what: String
    public var tz: String
    public var since: String
    public var next: Double
    public var skipped: String?
    public init(every: Every, day: Int? = nil, at: String, what: String, tz: String, since: String, next: Double, skipped: String? = nil) { self.every = every; self.day = day; self.at = at; self.what = what; self.tz = tz; self.since = since; self.next = next; self.skipped = skipped }
}

public struct FactoryStation: Codable, Sendable, Hashable, Identifiable {
    public enum Gathers: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case outdated, untested, merged
        public var description: String { rawValue }
    }
    public enum Only: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case tests, docs
        public var description: String { rawValue }
    }
    public var id: String
    public var name: String
    public var kind: FactoryStationKind
    /// A few words for Setup's row: “Writes the brief”
    public var does: String
    public var instructions: String
    /// It asks you before the job goes on (Setup's “Asks you”)
    public var gate: Bool?
    public var reproduces: Bool?
    public var gathers: Gathers?
    public var only: Only?
    public var allows: [FactoryCapability]
    public var code: Bool
    /// A model id or a coding agent; none: the project's Build role
    public var runtime: String?
    public var outputCap: Int?
    public init(id: String, name: String, kind: FactoryStationKind, does: String, instructions: String, gate: Bool? = nil, reproduces: Bool? = nil, gathers: Gathers? = nil, only: Only? = nil, allows: [FactoryCapability], code: Bool, runtime: String? = nil, outputCap: Int? = nil) { self.id = id; self.name = name; self.kind = kind; self.does = does; self.instructions = instructions; self.gate = gate; self.reproduces = reproduces; self.gathers = gathers; self.only = only; self.allows = allows; self.code = code; self.runtime = runtime; self.outputCap = outputCap }
}

public struct FactoryStationDraft: Codable, Sendable, Hashable, Identifiable {
    public var id: String?
    public var name: String
    public var kind: FactoryStationKind
    public var does: String?
    public var instructions: String
    public var gate: Bool?
    public var reproduces: Bool?
    public init(id: String? = nil, name: String, kind: FactoryStationKind, does: String? = nil, instructions: String, gate: Bool? = nil, reproduces: Bool? = nil) { self.id = id; self.name = name; self.kind = kind; self.does = does; self.instructions = instructions; self.gate = gate; self.reproduces = reproduces }
}

public enum FactoryStationKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case triage, research, specify, design, implement, check, review, ship
    public var description: String { rawValue }
}

public struct FactoryStep: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case working, done, sentBack = "sent_back", failed, stopped
        public var description: String { rawValue }
    }
    public var station: String
    public var startedAt: String
    public var endedAt: String?
    public var status: Status
    public var summary: String?
    public var conversation: String?
    public var usd: Double?
    public var turns: Int?
    public var ms: Double?
    public var trial: Bool?
    public init(station: String, startedAt: String, endedAt: String? = nil, status: Status, summary: String? = nil, conversation: String? = nil, usd: Double? = nil, turns: Int? = nil, ms: Double? = nil, trial: Bool? = nil) { self.station = station; self.startedAt = startedAt; self.endedAt = endedAt; self.status = status; self.summary = summary; self.conversation = conversation; self.usd = usd; self.turns = turns; self.ms = ms; self.trial = trial }
}

public struct FactorySuggestion: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case rule, lesson, instructions, test, scenario
        public var description: String { rawValue }
    }
    public struct From: Codable, Sendable, Hashable {
        public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case brief, note, sendBack = "send_back", comment, reverted
            public var description: String { rawValue }
        }
        public var job: String
        public var what: What
        public init(job: String, what: What) { self.job = job; self.what = what }
    }
    public struct Tried: Codable, Sendable, Hashable {
        public enum Reverted: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case passed, failed, unverified
            public var description: String { rawValue }
        }
        public enum Main: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case passed, failed, unverified
            public var description: String { rawValue }
        }
        public var reverted: Reverted
        public var main: Main
        public init(reverted: Reverted, main: Main) { self.reverted = reverted; self.main = main }
    }
    /// “L1”
    public var id: String
    public var at: String
    public var kind: Kind
    /// The rule, the lesson, what the step is told, or the test's or the scenario's name
    public var text: String
    public var why: String
    public var from: [From]
    /// instructions: the step's name
    public var step: String?
    /// test: what the job is asked
    public var body: String?
    public var happens: String?
    public var expected: String?
    public var command: String?
    public var tried: Tried?
    public init(id: String, at: String, kind: Kind, text: String, why: String, from: [From], step: String? = nil, body: String? = nil, happens: String? = nil, expected: String? = nil, command: String? = nil, tried: Tried? = nil) { self.id = id; self.at = at; self.kind = kind; self.text = text; self.why = why; self.from = from; self.step = step; self.body = body; self.happens = happens; self.expected = expected; self.command = command; self.tried = tried }
}

public enum FactoryTracker: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case linear, jira
    public var description: String { rawValue }
}

public struct FactoryTrackerOn: Codable, Sendable, Hashable {
    public struct Team: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct State: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Assignee: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Move: Codable, Sendable, Hashable {
        public struct Started: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public struct Review: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public struct Done: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public var started: Started?
        public var review: Review?
        public var done: Done?
        public init(started: Started? = nil, review: Review? = nil, done: Done? = nil) { self.started = started; self.review = review; self.done = done }
    }
    public var account: String?
    public var team: Team
    public var label: String?
    public var state: State?
    public var assignee: Assignee?
    public var jql: String?
    public var maxEstimate: Double?
    public var move: Move?
    public var comment: Bool?
    public var since: String
    public init(account: String? = nil, team: Team, label: String? = nil, state: State? = nil, assignee: Assignee? = nil, jql: String? = nil, maxEstimate: Double? = nil, move: Move? = nil, comment: Bool? = nil, since: String) { self.account = account; self.team = team; self.label = label; self.state = state; self.assignee = assignee; self.jql = jql; self.maxEstimate = maxEstimate; self.move = move; self.comment = comment; self.since = since }
}

public struct FactoryTrackerSource: Codable, Sendable, Hashable {
    public struct Team: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct State: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Assignee: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public struct Move: Codable, Sendable, Hashable {
        public struct Started: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public struct Review: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public struct Done: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public var started: Started?
        public var review: Review?
        public var done: Done?
        public init(started: Started? = nil, review: Review? = nil, done: Done? = nil) { self.started = started; self.review = review; self.done = done }
    }
    public var account: String?
    public var team: Team
    public var label: String?
    public var state: State?
    public var assignee: Assignee?
    public var jql: String?
    public var maxEstimate: Double?
    public var move: Move?
    public var comment: Bool?
    public init(account: String? = nil, team: Team, label: String? = nil, state: State? = nil, assignee: Assignee? = nil, jql: String? = nil, maxEstimate: Double? = nil, move: Move? = nil, comment: Bool? = nil) { self.account = account; self.team = team; self.label = label; self.state = state; self.assignee = assignee; self.jql = jql; self.maxEstimate = maxEstimate; self.move = move; self.comment = comment }
}

public struct FactoryTrial: Codable, Sendable, Hashable {
    public var job: String
    public var title: String
    public var issue: Int?
    public var tracker: FactoryTracker?
    public var key: String?
    public var status: FactoryJobStatus
    public var done: Bool
    public var earlier: Bool
    public var usd: Double
    public var why: String?
    public var at: String
    public init(job: String, title: String, issue: Int? = nil, tracker: FactoryTracker? = nil, key: String? = nil, status: FactoryJobStatus, done: Bool, earlier: Bool, usd: Double, why: String? = nil, at: String) { self.job = job; self.title = title; self.issue = issue; self.tracker = tracker; self.key = key; self.status = status; self.done = done; self.earlier = earlier; self.usd = usd; self.why = why; self.at = at }
}

public struct FactoryTrialNeed: Codable, Sendable, Hashable {
    public enum What: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case project, trust, origin, github, playbook, packages, linear, jira, sandbox, runtime, budget
        public var description: String { rawValue }
    }
    public var what: What
    public var text: String
    public init(what: What, text: String) { self.what = what; self.text = text }
}

public struct FactoryTrialPlan: Codable, Sendable, Hashable {
    public struct Model: Codable, Sendable, Hashable {
        public var station: String
        public var model: String
        public init(station: String, model: String) { self.station = station; self.model = model }
    }
    public var needs: [FactoryTrialNeed]
    public var notes: [String]
    public var check: String?
    public var setup: String?
    /// The most it can spend: a job's cap, or what's left of the day's
    public var mostUsd: Double
    public var minutes: Int
    public var models: [Model]
    public init(needs: [FactoryTrialNeed], notes: [String], check: String? = nil, setup: String? = nil, mostUsd: Double, minutes: Int, models: [Model]) { self.needs = needs; self.notes = notes; self.check = check; self.setup = setup; self.mostUsd = mostUsd; self.minutes = minutes; self.models = models }
}

/// A file that differs from a checkpoint.
public struct FileChange: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case added, modified, deleted
        public var description: String { rawValue }
    }
    public var path: String
    public var status: Status
    public var added: Int
    public var removed: Int
    public var binary: Bool?
    public init(path: String, status: Status, added: Int, removed: Int, binary: Bool? = nil) { self.path = path; self.status = status; self.added = added; self.removed = removed; self.binary = binary }
}

public struct FileMatch: Codable, Sendable, Hashable {
    public var path: String
    public var kind: PathKind
    public init(path: String, kind: PathKind) { self.path = path; self.kind = kind }
}

/// The params of `projects.files`.
/// Files and folders for @-mentions: fuzzy match on the path, .gitignore respected.
public struct FilesParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var query: String
    public var limit: Int?
    public init(cwd: String, query: String, limit: Int? = nil) { self.cwd = cwd; self.query = query; self.limit = limit }
}

/// The result of `projects.files`.
/// Files and folders for @-mentions: fuzzy match on the path, .gitignore respected.
public struct FilesResult: Codable, Sendable, Hashable {
    public var files: [FileMatch]
    public init(files: [FileMatch]) { self.files = files }
}

/// The params of `sessions.finish`.
/// Build, worktree sessions: merge the branch into its base (then remove the worktree), or discard both.
public struct FinishParams: Codable, Sendable, Hashable {
    public enum Action: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case merge, discard
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var action: Action
    public init(ref: ContainerRef, action: Action) { self.ref = ref; self.action = action }
}

public struct GitBranch: Codable, Sendable, Hashable {
    public var name: String
    public var upstream: String?
    public var lastCommitAt: String?
    public var current: Bool
    public init(name: String, upstream: String? = nil, lastCommitAt: String? = nil, current: Bool) { self.name = name; self.upstream = upstream; self.lastCommitAt = lastCommitAt; self.current = current }
}

/// The result of `git.branches`.
public struct GitBranchesResult: Codable, Sendable, Hashable {
    public var branches: [GitBranch]
    public init(branches: [GitBranch]) { self.branches = branches }
}

/// The params of `git.checkout`.
public struct GitCheckoutParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var branch: String
    public var create: Bool?
    public var base: String?
    public init(cwd: String, branch: String, create: Bool? = nil, base: String? = nil) { self.cwd = cwd; self.branch = branch; self.create = create; self.base = base }
}

/// A commit on the current branch (a session's results: what was committed since it started), with the files it touched.
public struct GitCommit: Codable, Sendable, Hashable {
    public var hash: String
    public var subject: String
    public var at: String
    public var files: [GitCommitFile]?
    public init(hash: String, subject: String, at: String, files: [GitCommitFile]? = nil) { self.hash = hash; self.subject = subject; self.at = at; self.files = files }
}

public struct GitCommitFile: Codable, Sendable, Hashable {
    public var path: String
    public var added: Int
    public var removed: Int
    public init(path: String, added: Int, removed: Int) { self.path = path; self.added = added; self.removed = removed }
}

/// The params of `git.commit`.
/// Commits `paths` (default: every change), new and deleted files included.
public struct GitCommitParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var message: String
    public var paths: [String]?
    public var amend: Bool?
    public init(cwd: String, message: String, paths: [String]? = nil, amend: Bool? = nil) { self.cwd = cwd; self.message = message; self.paths = paths; self.amend = amend }
}

/// The result of `git.commit`.
/// Commits `paths` (default: every change), new and deleted files included.
public struct GitCommitResult: Codable, Sendable, Hashable {
    public var commit: String
    public init(commit: String) { self.commit = commit }
}

/// The params of `git.diff`.
/// One file's uncommitted change against the last commit, staged or not; a new file shows as all added lines.
public struct GitDiffParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var path: String
    public init(cwd: String, path: String) { self.cwd = cwd; self.path = path }
}

public struct GitFile: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case added, modified, deleted, renamed, conflicted, untracked
        public var description: String { rawValue }
    }
    public var path: String
    public var status: Status
    public var staged: Bool
    public var from: String?
    /// Lines added and removed against HEAD (untracked: the file's lines); absent for binary files.
    public var added: Int?
    public var removed: Int?
    public init(path: String, status: Status, staged: Bool, from: String? = nil, added: Int? = nil, removed: Int? = nil) { self.path = path; self.status = status; self.staged = staged; self.from = from; self.added = added; self.removed = removed }
}

/// The notification of `github.auth`.
/// A step of signing in with GitHub started with `github.signIn`.
public struct GitHubAuthNotification: Codable, Sendable, Hashable {
    public var loginId: String
    public var event: ProviderAuthEvent
    public init(loginId: String, event: ProviderAuthEvent) { self.loginId = loginId; self.event = event }
}

/// The params of `github.clone`.
/// Clones owner/name (or a URL) into ~/Piopio/<name> or `path`, and adds it as a project (G5).
public struct GitHubCloneParams: Codable, Sendable, Hashable {
    public var repo: String
    public var path: String?
    public init(repo: String, path: String? = nil) { self.repo = repo; self.path = path }
}

/// The result of `github.clone`.
/// Clones owner/name (or a URL) into ~/Piopio/<name> or `path`, and adds it as a project (G5).
public struct GitHubCloneResult: Codable, Sendable, Hashable {
    public var project: ProjectInfo
    public init(project: ProjectInfo) { self.project = project }
}

/// The params of `github.issues`.
/// The open issues of the GitHub repository a project's origin points to, most recently updated first (roadmap PAR7).
public struct GitHubIssuesParams: Codable, Sendable, Hashable {
    public var cwd: String
    public init(cwd: String) { self.cwd = cwd }
}

/// The result of `github.issues`.
/// The open issues of the GitHub repository a project's origin points to, most recently updated first (roadmap PAR7).
public struct GitHubIssuesResult: Codable, Sendable, Hashable {
    public struct Issue: Codable, Sendable, Hashable {
        public var number: Int
        public var title: String
        public var author: String
        public var url: String
        public var labels: [String]
        public var comments: Int
        public var updatedAt: String
        public init(number: Int, title: String, author: String, url: String, labels: [String], comments: Int, updatedAt: String) { self.number = number; self.title = title; self.author = author; self.url = url; self.labels = labels; self.comments = comments; self.updatedAt = updatedAt }
    }
    public var repo: String
    public var issues: [Issue]
    public init(repo: String, issues: [Issue]) { self.repo = repo; self.issues = issues }
}

/// The result of `github.setToken`.
/// A personal access token, checked, then kept in the app's Keychain.
public struct GitHubLogin: Codable, Sendable, Hashable {
    public var login: String
    public init(login: String) { self.login = login }
}

public struct GitHubRepo: Codable, Sendable, Hashable {
    public var fullName: String
    public var description: String?
    public var `private`: Bool
    public var cloneUrl: String
    public var updatedAt: String
    public var defaultBranch: String
    public init(fullName: String, description: String? = nil, private: Bool, cloneUrl: String, updatedAt: String, defaultBranch: String) { self.fullName = fullName; self.description = description; self.`private` = `private`; self.cloneUrl = cloneUrl; self.updatedAt = updatedAt; self.defaultBranch = defaultBranch }
}

/// The result of `github.repos`.
/// Your repositories, most recently updated first (G5).
public struct GitHubReposResult: Codable, Sendable, Hashable {
    public var repos: [GitHubRepo]
    public init(repos: [GitHubRepo]) { self.repos = repos }
}

/// The result of `github.signIn`.
/// Starts signing in with GitHub by device code (G4); its steps arrive as `github.auth` with this `loginId`.
public struct GitHubSignInResult: Codable, Sendable, Hashable {
    public var loginId: String
    public init(loginId: String) { self.loginId = loginId }
}

/// GitHub (docs/spec/05-build G4): signed in or not, how (`gh` or a token you added), and as whom.
public struct GitHubStatus: Codable, Sendable, Hashable {
    public enum Via: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case gh, token
        public var description: String { rawValue }
    }
    public var connected: Bool
    public var via: Via?
    public var login: String?
    public var error: String?
    public init(connected: Bool, via: Via? = nil, login: String? = nil, error: String? = nil) { self.connected = connected; self.via = via; self.login = login; self.error = error }
}

/// The params of `github.setToken`.
/// A personal access token, checked, then kept in the app's Keychain.
public struct GitHubTokenParams: Codable, Sendable, Hashable {
    public var token: String
    public init(token: String) { self.token = token }
}

/// The params of `git.log`.
/// The current branch's commits, newest first: since `since` (ISO), at most `limit` (default 20, up to 100).
public struct GitLogParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var since: String?
    public var limit: Int?
    public init(cwd: String, since: String? = nil, limit: Int? = nil) { self.cwd = cwd; self.since = since; self.limit = limit }
}

/// The result of `git.log`.
/// The current branch's commits, newest first: since `since` (ISO), at most `limit` (default 20, up to 100).
public struct GitLogResult: Codable, Sendable, Hashable {
    public var commits: [GitCommit]
    public init(commits: [GitCommit]) { self.commits = commits }
}

/// The params of `git.message`.
/// A commit message for `paths`, written by the utility model from the diff.
public struct GitMessageParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var paths: [String]?
    public init(cwd: String, paths: [String]? = nil) { self.cwd = cwd; self.paths = paths }
}

/// The result of `git.message`.
/// A commit message for `paths`, written by the utility model from the diff.
public struct GitMessageResult: Codable, Sendable, Hashable {
    public var message: String
    public init(message: String) { self.message = message }
}

public struct GitStatus: Codable, Sendable, Hashable {
    public var repo: Bool
    public var branch: String?
    public var detached: Bool?
    public var upstream: String?
    public var ahead: Int
    public var behind: Int
    public var files: [GitFile]
    public init(repo: Bool, branch: String? = nil, detached: Bool? = nil, upstream: String? = nil, ahead: Int, behind: Int, files: [GitFile]) { self.repo = repo; self.branch = branch; self.detached = detached; self.upstream = upstream; self.ahead = ahead; self.behind = behind; self.files = files }
}

/// The params of `git.sync`.
public struct GitSyncParams: Codable, Sendable, Hashable {
    public enum Action: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case push, pull, fetch
        public var description: String { rawValue }
    }
    public var cwd: String
    public var action: Action
    public init(cwd: String, action: Action) { self.cwd = cwd; self.action = action }
}

/// The result of `git.sync`.
public struct GitSyncResult: Codable, Sendable, Hashable {
    public var output: String
    public init(output: String) { self.output = output }
}

/// The params of `engine.hello`.
public struct HelloParams: Codable, Sendable, Hashable {
    public var token: String
    public var client: String
    public var protocolVersion: String
    /// Reverse requests this client answers besides `secrets.get` (§3.12): `app.tool`, `secrets.set` (also `secrets.delete`); `browser` when its `app.tool` runs the browser tools (22-browser); `computer` when it runs computer use's (23).
    public var services: [String]?
    public init(token: String, client: String, protocolVersion: String, services: [String]? = nil) { self.token = token; self.client = client; self.protocolVersion = protocolVersion; self.services = services }
}

/// The result of `engine.hello`.
public struct HelloResult: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case local, cloud
        public var description: String { rawValue }
    }
    public var engineId: String
    public var kind: Kind
    public var version: String
    public var protocolVersion: String
    public var capabilities: EngineCapabilities
    public init(engineId: String, kind: Kind, version: String, protocolVersion: String, capabilities: EngineCapabilities) { self.engineId = engineId; self.kind = kind; self.version = version; self.protocolVersion = protocolVersion; self.capabilities = capabilities }
}

/// The result of `home.agenda`.
/// Home's agenda (docs/spec/21 D2): today's timeline (runs, what's next, event routines) across
/// agents and projects, and what happened since `since` (your last visit), one line per agent or project.
public struct HomeAgenda: Codable, Sendable, Hashable {
    public struct Today: Codable, Sendable, Hashable {
        public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case done, failed, skipped, running, upcoming, event
            public var description: String { rawValue }
        }
        public var at: String?
        public var label: String
        public var source: HomeAgenda.Source
        /// The automation it belongs to (docs/spec/27)
        public var automation: String?
        public var state: State
        /// Upcoming after midnight, within the next 24 hours
        public var tomorrow: Bool?
        public init(at: String? = nil, label: String, source: HomeAgenda.Source, automation: String? = nil, state: State, tomorrow: Bool? = nil) { self.at = at; self.label = label; self.source = source; self.automation = automation; self.state = state; self.tomorrow = tomorrow }
    }
    public struct Source: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case agent, project, piopio
            public var description: String { rawValue }
        }
        public var kind: Kind
        public var id: String
        public var name: String
        public init(kind: Kind, id: String, name: String) { self.kind = kind; self.id = id; self.name = name }
    }
    public struct Away: Codable, Sendable, Hashable {
        public var at: String
        public var source: HomeAgenda.Source
        /// The automation it belongs to (docs/spec/27)
        public var automation: String?
        public var text: String
        public var costUsd: Double?
        public var quiet: Bool
        public var failed: Bool?
        public init(at: String, source: HomeAgenda.Source, automation: String? = nil, text: String, costUsd: Double? = nil, quiet: Bool, failed: Bool? = nil) { self.at = at; self.source = source; self.automation = automation; self.text = text; self.costUsd = costUsd; self.quiet = quiet; self.failed = failed }
    }
    public var today: [Today]
    public var away: [Away]
    /// Messages held by quiet hours or limits, across agents
    public var held: Int
    public init(today: [Today], away: [Away], held: Int) { self.today = today; self.away = away; self.held = held }
}

/// The params of `home.agenda`.
/// Home's agenda (docs/spec/21 D2): today's timeline (runs, what's next, event routines) across
/// agents and projects, and what happened since `since` (your last visit), one line per agent or project.
public struct HomeAgendaParams: Codable, Sendable, Hashable {
    public var since: String?
    public init(since: String? = nil) { self.since = since }
}

/// The params of `hooks.importClaude`.
/// Writes a project's Claude Code hooks as pi extensions in its .pi/extensions.
public struct HookImportParams: Codable, Sendable, Hashable {
    public var project: String
    public init(project: String) { self.project = project }
}

/// The result of `hooks.importClaude`.
/// Writes a project's Claude Code hooks as pi extensions in its .pi/extensions.
public struct HookImportResult: Codable, Sendable, Hashable {
    public var paths: [String]
    public init(paths: [String]) { self.paths = paths }
}

public struct HookInfo: Codable, Sendable, Hashable {
    public enum Where: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case yours, project
        public var description: String { rawValue }
    }
    public var path: String
    public var name: String
    public var on: Bool
    /// yours: ~/.pi/agent/extensions; project: the project's .pi/extensions (they run once it's trusted).
    public var `where`: Where
    /// Piopio's own, unchanged: editable as a sentence. Absent: changed by hand, so it's code.
    public var spec: HookSpec?
    public var sentence: String
    public init(path: String, name: String, on: Bool, where: Where, spec: HookSpec? = nil, sentence: String) { self.path = path; self.name = name; self.on = on; self.`where` = `where`; self.spec = spec; self.sentence = sentence }
}

/// The result of `hooks.save` and `hooks.toggle`.
public struct HookPathResult: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The params of `hooks.save`.
/// A new hook (no `path`) or a change to one Piopio wrote; `project`: in that project's .pi/extensions.
public struct HookSaveParams: Codable, Sendable, Hashable {
    public var path: String?
    public var project: String?
    public var spec: HookSpec
    public init(path: String? = nil, project: String? = nil, spec: HookSpec) { self.path = path; self.project = project; self.spec = spec }
}

/// One of your hooks (PAR6): what Piopio writes as a pi extension file from a sentence.
public struct HookSpec: Codable, Sendable, Hashable {
    public enum When: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case before, after, end
        public var description: String { rawValue }
    }
    public enum Tool: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case edit, write, bash, any
        public var description: String { rawValue }
    }
    public var when: When
    public var tools: [Tool]?
    public var files: String?
    public var command: String?
    public var run: String?
    public var stop: String?
    public init(when: When, tools: [Tool]? = nil, files: String? = nil, command: String? = nil, run: String? = nil, stop: String? = nil) { self.when = when; self.tools = tools; self.files = files; self.command = command; self.run = run; self.stop = stop }
}

/// The params of `hooks.toggle`.
public struct HookToggleParams: Codable, Sendable, Hashable {
    public var path: String
    public var on: Bool
    public init(path: String, on: Bool) { self.path = path; self.on = on }
}

/// The params of `hooks.try`.
/// Runs a hook's command once, on a file it would match when there is one.
public struct HookTryParams: Codable, Sendable, Hashable {
    public var spec: HookSpec
    public var project: String?
    public init(spec: HookSpec, project: String? = nil) { self.spec = spec; self.project = project }
}

/// The result of `hooks.try`.
/// Runs a hook's command once, on a file it would match when there is one.
public struct HookTryResult: Codable, Sendable, Hashable {
    public var code: Int
    public var output: String
    public var ms: Double
    public var file: String?
    public init(code: Int, output: String, ms: Double, file: String? = nil) { self.code = code; self.output = output; self.ms = ms; self.file = file }
}

/// The params of `hooks.delete`.
/// Moves a hook's file to the Trash; `undo` brings it back (`trash.restore`).
public struct HooksDeleteParams: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The params of `hooks.list`.
/// Your hooks (PAR6), and a project's with `project`; `claude`: that project's Claude Code hooks, to import.
public struct HooksListParams: Codable, Sendable, Hashable {
    public var project: String?
    public init(project: String? = nil) { self.project = project }
}

/// The result of `hooks.list`.
/// Your hooks (PAR6), and a project's with `project`; `claude`: that project's Claude Code hooks, to import.
public struct HooksResult: Codable, Sendable, Hashable {
    public struct Claude: Codable, Sendable, Hashable {
        public var spec: HookSpec
        public var sentence: String
        public init(spec: HookSpec, sentence: String) { self.spec = spec; self.sentence = sentence }
    }
    public var hooks: [HookInfo]
    public var claude: [Claude]
    public init(hooks: [HookInfo], claude: [Claude]) { self.hooks = hooks; self.claude = claude }
}

/// The params of `watchdog.dismiss`.
public struct IdParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The notification of `inbox.changed`.
public struct InboxChanged: Codable, Sendable, Hashable {
    public struct Approval: Codable, Sendable, Hashable {
        public var agent: ContainerRef
        public var agentName: String
        public var approvalId: String
        public var title: String
        public init(agent: ContainerRef, agentName: String, approvalId: String, title: String) { self.agent = agent; self.agentName = agentName; self.approvalId = approvalId; self.title = title }
    }
    public var count: Int
    public var approval: Approval?
    public init(count: Int, approval: Approval? = nil) { self.count = count; self.approval = approval }
}

public struct InboxItem: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case approval, message, runFailed = "run_failed", budget, paused, problem
        public var description: String { rawValue }
    }
    public var id: String
    public var agent: ContainerRef
    public var agentName: String
    public var avatar: String?
    /// `problem`: an unattended run reported something wrong with its task or setup (`report_problem`, roadmap HL2).
    public var kind: Kind
    public var at: String
    public var title: String
    public var body: String
    public var needsYou: Bool
    public var read: Bool
    /// The conversation it's about, to open (`person:<id>` or `run:<id>`).
    public var conversationId: String?
    public var approval: ApprovalItem?
    public init(id: String, agent: ContainerRef, agentName: String, avatar: String? = nil, kind: Kind, at: String, title: String, body: String, needsYou: Bool, read: Bool, conversationId: String? = nil, approval: ApprovalItem? = nil) { self.id = id; self.agent = agent; self.agentName = agentName; self.avatar = avatar; self.kind = kind; self.at = at; self.title = title; self.body = body; self.needsYou = needsYou; self.read = read; self.conversationId = conversationId; self.approval = approval }
}

/// The result of `inbox.list`.
/// The Inbox across agents, newest first (06 §12, docs/design 4d). `count` is what waits for you.
public struct InboxListResult: Codable, Sendable, Hashable {
    public var count: Int
    public var items: [InboxItem]
    public init(count: Int, items: [InboxItem]) { self.count = count; self.items = items }
}

/// The params of `inbox.read`.
public struct InboxReadParams: Codable, Sendable, Hashable {
    public struct Item: Codable, Sendable, Hashable, Identifiable {
        public var agentId: String
        public var id: String
        public init(agentId: String, id: String) { self.agentId = agentId; self.id = id }
    }
    public var items: [Item]
    public init(items: [Item]) { self.items = items }
}

/// A turn that a stop cut (docs/spec/58 PU2): when, how the engine stopped (`quit`: cleanly; `crash`: a crash or a
/// power loss), whether a turn was running or only messages waited, the tool running then (`outside`: it acts outside
/// the Mac and was running, so it may have happened), how many queued messages were kept, and how many times in a row it
/// already went on by itself (`continued`). Until you Continue or Dismiss it, or send something. Most go on by themselves
/// at the next start (PU4); those that don't wait for you (PU5).
public struct Interruption: Codable, Sendable, Hashable {
    public enum Reason: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case quit, crash, offline, limit
        public var description: String { rawValue }
    }
    public var at: String
    /// `offline`: pi's retries ran out on the network or the provider (PU10); it goes on when the network is back.
    /// `limit`: a plan or credits ran out and the list in Settings has nothing it may use yet (docs/spec/62): with `next`
    /// it asks before going on with it, otherwise it waits until `until`.
    public var reason: Reason
    public var startedAt: String
    public var running: Bool
    public var tool: String?
    public var outside: Bool?
    public var queued: Int?
    public var continued: Int?
    /// `limit`: what ran out ("Codex"), or what it waits for.
    public var out: String?
    /// `limit`: what would go on, and what pays for it ("Sonnet 5.6 with OpenRouter credits"). Your yes is needed.
    public var next: String?
    /// `limit`: when the first one is back, if the provider said.
    public var until: String?
    public init(at: String, reason: Reason, startedAt: String, running: Bool, tool: String? = nil, outside: Bool? = nil, queued: Int? = nil, continued: Int? = nil, out: String? = nil, next: String? = nil, until: String? = nil) { self.at = at; self.reason = reason; self.startedAt = startedAt; self.running = running; self.tool = tool; self.outside = outside; self.queued = queued; self.continued = continued; self.out = out; self.next = next; self.until = until }
}

/// The params of `sessions.regenerate` and `sessions.fork`.
public struct ItemParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var itemId: String
    public init(ref: ContainerRef, itemId: String) { self.ref = ref; self.itemId = itemId }
}

/// The params of `learn.answer`.
/// Not now (folds it), Dismiss, or Undo a save (it's back to waiting).
public struct LearnAnswerParams: Codable, Sendable, Hashable {
    public enum Choice: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case later, dismiss, undo
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var callId: String
    public var choice: Choice
    public init(ref: ContainerRef, callId: String, choice: Choice) { self.ref = ref; self.callId = callId; self.choice = choice }
}

/// One thing /learn proposes to keep (docs/spec/14 M5): a project rule (under a section of AGENTS.md) or a fact about you.
public struct LearnItem: Codable, Sendable, Hashable {
    public enum Destination: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case project, aboutMe = "about_me", skill
        public var description: String { rawValue }
    }
    /// project: a rule for the instructions file; about_me: a fact; skill: how to do a kind of job (40 SH0).
    public var to: Destination
    /// A rule or fact as it's written; for a skill, its "used when" (the description the model routes on).
    public var text: String
    public var why: String?
    public var section: String?
    /// skill: its name (lowercase-with-hyphens).
    public var name: String?
    /// skill: its instructions (Markdown: the steps, what to check).
    public var body: String?
    /// skill: add to this existing skill of yours instead of making a new one.
    public var addTo: String?
    /// skill: kept for this project only (its .pi/skills), not every project.
    public var projectOnly: Bool?
    public init(to: Destination, text: String, why: String? = nil, section: String? = nil, name: String? = nil, body: String? = nil, addTo: String? = nil, projectOnly: Bool? = nil) { self.to = to; self.text = text; self.why = why; self.section = section; self.name = name; self.body = body; self.addTo = addTo; self.projectOnly = projectOnly }
}

/// The params of `learn.save`.
/// Saves a /learn card (docs/spec/14 M5): its items, or the ones you edited; writes the instructions file and About me.
public struct LearnSaveParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var callId: String
    public var items: [LearnItem]?
    public init(ref: ContainerRef, callId: String, items: [LearnItem]? = nil) { self.ref = ref; self.callId = callId; self.items = items }
}

/// The result of `learn.save`.
/// Saves a /learn card (docs/spec/14 M5): its items, or the ones you edited; writes the instructions file and About me.
public struct LearnSaveResult: Codable, Sendable, Hashable {
    public var file: String?
    public var project: Int
    public var aboutMe: Int
    public var skills: [String]
    public init(file: String? = nil, project: Int, aboutMe: Int, skills: [String]) { self.file = file; self.project = project; self.aboutMe = aboutMe; self.skills = skills }
}

public struct LearnState: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case pending, later, saved, dismissed
        public var description: String { rawValue }
    }
    public var status: Status
    public var file: String?
    public var aboutMe: Int?
    public var skills: [String]?
    public init(status: Status, file: String? = nil, aboutMe: Int? = nil, skills: [String]? = nil) { self.status = status; self.file = file; self.aboutMe = aboutMe; self.skills = skills }
}

/// One thing Piopio or an agent made (docs/spec/35 §4): a file where it lives, or a visual still in its conversation.
/// The Library lists them; it never moves or copies a file.
public struct LibraryEntry: Codable, Sendable, Hashable, Identifiable {
    public enum How: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case presented, written, visual, added
        public var description: String { rawValue }
    }
    public struct Origin: Codable, Sendable, Hashable {
        public var ref: ContainerRef
        public var title: String
        public var project: String?
        public init(ref: ContainerRef, title: String, project: String? = nil) { self.ref = ref; self.title = title; self.project = project }
    }
    public struct Visual: Codable, Sendable, Hashable {
        public var callId: String
        public var version: String?
        public init(callId: String, version: String? = nil) { self.callId = callId; self.version = version }
    }
    public var id: String
    public var kind: LibraryKind
    public var name: String
    /// An app's own name, from its page's manifest: shown before the file's name.
    public var title: String?
    /// The file; absent for a visual that was never saved.
    public var path: String?
    /// What it is, in a line: the note it was handed over with.
    public var note: String?
    /// When it was made (handed over, written, shown or added).
    public var at: String
    /// "Piopio", an agent's name, or "You" for a file added by hand.
    public var by: String
    public var how: How
    /// The conversation that made it: open it from the Library. `project` is the project's folder.
    public var origin: Origin?
    /// A visual: its tool call in that conversation, and a hash of its HTML (a new one means a new picture).
    public var visual: Visual?
    /// The file isn't where it was: Locate… or Remove.
    public var missing: Bool?
    public var size: Int?
    public var changedAt: String?
    public var pinned: Bool?
    public init(id: String, kind: LibraryKind, name: String, title: String? = nil, path: String? = nil, note: String? = nil, at: String, by: String, how: How, origin: Origin? = nil, visual: Visual? = nil, missing: Bool? = nil, size: Int? = nil, changedAt: String? = nil, pinned: Bool? = nil) { self.id = id; self.kind = kind; self.name = name; self.title = title; self.path = path; self.note = note; self.at = at; self.by = by; self.how = how; self.origin = origin; self.visual = visual; self.missing = missing; self.size = size; self.changedAt = changedAt; self.pinned = pinned }
}

/// The result of `library.add` and `library.relocate`.
public struct LibraryEntryResult: Codable, Sendable, Hashable {
    public var item: LibraryEntry
    public init(item: LibraryEntry) { self.item = item }
}

/// The params of `library.restore`, `library.remove` and `library.visual`.
public struct LibraryIdParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The params of `library.reorder`.
/// The pins in a new order.
public struct LibraryIdsParams: Codable, Sendable, Hashable {
    public var ids: [String]
    public init(ids: [String]) { self.ids = ids }
}

/// What a Library item is (docs/spec/35 §4.2): by its file's extension, or a visual in a conversation.
public enum LibraryKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case app, document, page, visual, image, data, slides, file
    public var description: String { rawValue }
}

/// The result of `library.list`.
/// The Library (docs/spec/35 §4): everything not removed, newest first, and the pins in their order.
public struct LibraryList: Codable, Sendable, Hashable {
    public var items: [LibraryEntry]
    public var pins: [String]
    /// What you removed, to put back
    public var removed: [LibraryEntry]
    public init(items: [LibraryEntry], pins: [String], removed: [LibraryEntry]) { self.items = items; self.pins = pins; self.removed = removed }
}

/// The params of `library.add`, `apps.open`, `apps.refresh`, `apps.close`, `apps.allow`, `apps.revoke` and `apps.conversation`.
public struct LibraryPathParams: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The params of `library.pin`.
/// Pin puts it on the shelf and under Library in the sidebar (first); unpin takes it off.
public struct LibraryPinParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var pinned: Bool
    public init(id: String, pinned: Bool) { self.id = id; self.pinned = pinned }
}

/// The params of `library.relocate`.
/// Locate…: where a missing file is now.
public struct LibraryRelocateParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var path: String
    public init(id: String, path: String) { self.id = id; self.path = path }
}

/// The params of `library.saved`.
/// Save… on a visual's card wrote it here: the visual has a file now (same item, conversation and pin).
public struct LibrarySavedParams: Codable, Sendable, Hashable {
    public var callId: String
    public var path: String
    public init(callId: String, path: String) { self.callId = callId; self.path = path }
}

/// The result of `library.saved`.
/// Save… on a visual's card wrote it here: the visual has a file now (same item, conversation and pin).
public struct LibrarySavedResult: Codable, Sendable, Hashable {
    public var item: LibraryEntry?
    public init(item: LibraryEntry? = nil) { self.item = item }
}

/// The result of `library.visual`.
/// A visual in the Library: its title and HTML, to draw its picture and show it large.
public struct LibraryVisual: Codable, Sendable, Hashable {
    public var title: String
    public var html: String
    public init(title: String, html: String) { self.title = title; self.html = html }
}

/// The params of `projects.listDir`.
/// File browser (04-chat P3): the entries of a folder of the project (.gitignore respected in git repositories).
public struct ListDirParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var dir: String
    public init(cwd: String, dir: String) { self.cwd = cwd; self.dir = dir }
}

/// The result of `projects.listDir`.
/// File browser (04-chat P3): the entries of a folder of the project (.gitignore respected in git repositories).
public struct ListDirResult: Codable, Sendable, Hashable {
    public var entries: [DirEntry]
    public init(entries: [DirEntry]) { self.entries = entries }
}

/// The params of `sessions.list`.
public struct ListSessionsParams: Codable, Sendable, Hashable {
    public var kind: ContainerKind?
    public init(kind: ContainerKind? = nil) { self.kind = kind }
}

/// The result of `sessions.list`.
public struct ListSessionsResult: Codable, Sendable, Hashable {
    public var sessions: [SessionSummary]
    public init(sessions: [SessionSummary]) { self.sessions = sessions }
}

/// What you do in a Live View (`browser.liveInput`): positions are fractions of the frame (0–1); `key` as browser_key takes it.
public enum LiveInput: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case down, up, move
        public var description: String { rawValue }
    }
    public enum Button: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case left, right
        public var description: String { rawValue }
    }
    case mouse(type: Kind, x: Double, y: Double, button: Button? = nil, clickCount: Int? = nil)
    case wheel(x: Double, y: Double, dx: Double, dy: Double)
    case key(String)
    case text(String)
    case `open`(String)
    case back
    case reload
    private enum CodingKeys: String, CodingKey { case kind, type, x, y, button, clickCount, dx, dy, key, text, url }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .kind)
        switch tag {
        case "mouse": self = .mouse(type: try c.decode(Kind.self, forKey: .type), x: try c.decode(Double.self, forKey: .x), y: try c.decode(Double.self, forKey: .y), button: try c.decodeIfPresent(Button.self, forKey: .button), clickCount: try c.decodeIfPresent(Int.self, forKey: .clickCount))
        case "wheel": self = .wheel(x: try c.decode(Double.self, forKey: .x), y: try c.decode(Double.self, forKey: .y), dx: try c.decode(Double.self, forKey: .dx), dy: try c.decode(Double.self, forKey: .dy))
        case "key": self = .key(try c.decode(String.self, forKey: .key))
        case "text": self = .text(try c.decode(String.self, forKey: .text))
        case "open": self = .`open`(try c.decode(String.self, forKey: .url))
        case "back": self = .back
        case "reload": self = .reload
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "Unknown kind \(tag)")
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .mouse(let type, let x, let y, let button, let clickCount): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("mouse", forKey: .kind); try c.encode(type, forKey: .type); try c.encode(x, forKey: .x); try c.encode(y, forKey: .y); try c.encodeIfPresent(button, forKey: .button); try c.encodeIfPresent(clickCount, forKey: .clickCount)
        case .wheel(let x, let y, let dx, let dy): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("wheel", forKey: .kind); try c.encode(x, forKey: .x); try c.encode(y, forKey: .y); try c.encode(dx, forKey: .dx); try c.encode(dy, forKey: .dy)
        case .key(let key): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("key", forKey: .kind); try c.encode(key, forKey: .key)
        case .text(let text): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("text", forKey: .kind); try c.encode(text, forKey: .text)
        case .`open`(let url): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("open", forKey: .kind); try c.encode(url, forKey: .url)
        case .back: var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("back", forKey: .kind)
        case .reload: var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("reload", forKey: .kind)
        }
    }
}

/// A model server answering on this Mac and not added yet (Ollama, LM Studio…).
public struct LocalServerFound: Codable, Sendable, Hashable {
    public var name: String
    public var baseUrl: String
    public var models: Int
    public var preset: String
    public init(name: String, baseUrl: String, models: Int, preset: String) { self.name = name; self.baseUrl = baseUrl; self.models = models; self.preset = preset }
}

/// The params of `providers.cancelLogin`, `connectors.cancel` and `github.cancelSignIn`.
public struct LoginIdParams: Codable, Sendable, Hashable {
    public var loginId: String
    public init(loginId: String) { self.loginId = loginId }
}

/// The params of `mcp.add`.
public struct McpAddParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var scope: McpScope
    public var cwd: String?
    public var name: String
    public var command: String?
    public var args: [String]?
    public var url: String?
    public var env: [String: String]?
    public var description: String?
    /// Off for Build (pi's `enabled: false`).
    public var enabled: Bool?
    /// Global servers: use in chats too.
    public var chat: Bool?
    public init(on: OnServer? = nil, scope: McpScope, cwd: String? = nil, name: String, command: String? = nil, args: [String]? = nil, url: String? = nil, env: [String: String]? = nil, description: String? = nil, enabled: Bool? = nil, chat: Bool? = nil) { self.on = on; self.scope = scope; self.cwd = cwd; self.name = name; self.command = command; self.args = args; self.url = url; self.env = env; self.description = description; self.enabled = enabled; self.chat = chat }
}

/// The result of `mcp.detect`.
/// Servers configured in other apps (Claude Desktop, Cursor, VS Code, Windsurf) that aren't here yet.
public struct McpDetectResult: Codable, Sendable, Hashable {
    public struct Found: Codable, Sendable, Hashable {
        public struct Server: Codable, Sendable, Hashable {
            public var name: String
            public var command: String?
            public var args: [String]?
            public var url: String?
            public var env: [String: String]?
            public init(name: String, command: String? = nil, args: [String]? = nil, url: String? = nil, env: [String: String]? = nil) { self.name = name; self.command = command; self.args = args; self.url = url; self.env = env }
        }
        public var app: String
        public var path: String
        public var servers: [Server]
        public init(app: String, path: String, servers: [Server]) { self.app = app; self.path = path; self.servers = servers }
    }
    public var found: [Found]
    public init(found: [Found]) { self.found = found }
}

/// The params of `mcp.list`.
public struct McpListParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var cwd: String?
    public init(on: OnServer? = nil, cwd: String? = nil) { self.on = on; self.cwd = cwd }
}

/// The result of `mcp.list`.
public struct McpListResult: Codable, Sendable, Hashable {
    public var servers: [McpServerInfo]
    public var errors: [String]
    public init(servers: [McpServerInfo], errors: [String]) { self.servers = servers; self.errors = errors }
}

/// One operation of an MCP memory provider: the tool, and its arguments with {placeholders} (07-shared §6.2 MM1).
public struct McpMemoryMapping: Codable, Sendable, Hashable {
    public var tool: String
    public var args: [String: JSONValue]
    public init(tool: String, args: [String: JSONValue]) { self.tool = tool; self.args = args }
}

/// A memory system reached through its MCP server: a server from mcp.json, or a URL.
public struct McpMemoryProvider: Codable, Sendable, Hashable, Identifiable {
    public struct Tools: Codable, Sendable, Hashable {
        public var recall: McpMemoryMapping
        public var retain: McpMemoryMapping?
        public var list: McpMemoryMapping?
        public var forget: McpMemoryMapping?
        public var reflect: McpMemoryMapping?
        public init(recall: McpMemoryMapping, retain: McpMemoryMapping? = nil, list: McpMemoryMapping? = nil, forget: McpMemoryMapping? = nil, reflect: McpMemoryMapping? = nil) { self.recall = recall; self.retain = retain; self.list = list; self.forget = forget; self.reflect = reflect }
    }
    public var id: String
    public var name: String
    public var server: String?
    public var url: String?
    public var tools: Tools
    public init(id: String, name: String, server: String? = nil, url: String? = nil, tools: Tools) { self.id = id; self.name = name; self.server = server; self.url = url; self.tools = tools }
}

/// The params of `mcp.remove`.
public struct McpNameParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var scope: McpScope
    public var cwd: String?
    public var name: String
    public init(on: OnServer? = nil, scope: McpScope, cwd: String? = nil, name: String) { self.on = on; self.scope = scope; self.cwd = cwd; self.name = name }
}

/// A server started to see it works: its tools and how long it took, or what went wrong (with its stderr).
public struct McpProbe: Codable, Sendable, Hashable {
    public struct Tool: Codable, Sendable, Hashable {
        public var name: String
        public var description: String?
        public init(name: String, description: String? = nil) { self.name = name; self.description = description }
    }
    public var ok: Bool
    public var ms: Double?
    public var tools: [Tool]
    public var error: String?
    public var log: String?
    public init(ok: Bool, ms: Double? = nil, tools: [Tool], error: String? = nil, log: String? = nil) { self.ok = ok; self.ms = ms; self.tools = tools; self.error = error; self.log = log }
}

/// The params of `mcp.probe`.
/// Starts a server that isn't saved yet and lists its tools (the Add server sheet).
public struct McpProbeParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var command: String?
    public var args: [String]?
    public var url: String?
    public var env: [String: String]?
    public init(on: OnServer? = nil, command: String? = nil, args: [String]? = nil, url: String? = nil, env: [String: String]? = nil) { self.on = on; self.command = command; self.args = args; self.url = url; self.env = env }
}

/// Where an MCP server is configured: your global mcp.json, or a project's.
public enum McpScope: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case global, project
    public var description: String { rawValue }
}

/// An MCP server as configured in a pi mcp.json (docs: pi-coding-agent docs/mcp.md).
public struct McpServerInfo: Codable, Sendable, Hashable {
    public enum Transport: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case stdio, http
        public var description: String { rawValue }
    }
    public var name: String
    public var scope: McpScope
    public var transport: Transport
    public var command: String?
    public var args: [String]?
    public var url: String?
    public var enabled: Bool
    public var description: String?
    /// A project entry that only overrides a global server's `enabled`/exposure.
    public var override: Bool?
    /// Names of its environment variables (values stay in the file).
    public var env: [String]?
    /// Tools turned off (pi's `toolExposure`: "hidden").
    public var hiddenTools: [String]?
    /// Global servers: chats use it too.
    public var chat: Bool?
    public init(name: String, scope: McpScope, transport: Transport, command: String? = nil, args: [String]? = nil, url: String? = nil, enabled: Bool, description: String? = nil, override: Bool? = nil, env: [String]? = nil, hiddenTools: [String]? = nil, chat: Bool? = nil) { self.name = name; self.scope = scope; self.transport = transport; self.command = command; self.args = args; self.url = url; self.enabled = enabled; self.description = description; self.override = override; self.env = env; self.hiddenTools = hiddenTools; self.chat = chat }
}

/// The params of `mcp.setChat`.
/// A global server in chats, or not.
public struct McpSetChatParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var name: String
    public var chat: Bool
    public init(on: OnServer? = nil, name: String, chat: Bool) { self.on = on; self.name = name; self.chat = chat }
}

/// The params of `mcp.setEnabled`.
public struct McpSetEnabledParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var scope: McpScope
    public var cwd: String?
    public var name: String
    public var enabled: Bool
    public init(on: OnServer? = nil, scope: McpScope, cwd: String? = nil, name: String, enabled: Bool) { self.on = on; self.scope = scope; self.cwd = cwd; self.name = name; self.enabled = enabled }
}

/// The params of `mcp.setTool`.
/// One of a server's tools on or off.
public struct McpSetToolParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var scope: McpScope
    public var cwd: String?
    public var name: String
    public var tool: String
    public var enabled: Bool
    public init(on: OnServer? = nil, scope: McpScope, cwd: String? = nil, name: String, tool: String, enabled: Bool) { self.on = on; self.scope = scope; self.cwd = cwd; self.name = name; self.tool = tool; self.enabled = enabled }
}

/// The params of `mcp.status`.
/// A configured server's status: its last probe, or a new one (`refresh`: Restart).
public struct McpStatusParams: Codable, Sendable, Hashable {
    public var on: OnServer?
    public var scope: McpScope
    public var cwd: String?
    public var name: String
    public var refresh: Bool?
    public init(on: OnServer? = nil, scope: McpScope, cwd: String? = nil, name: String, refresh: Bool? = nil) { self.on = on; self.scope = scope; self.cwd = cwd; self.name = name; self.refresh = refresh }
}

/// The params of `memory.add`.
/// A fact written by you; with `replaces`, it updates that fact and keeps it as history.
public struct MemoryAddParams: Codable, Sendable, Hashable {
    public var provider: String
    public var bank: String
    public var text: String
    public var replaces: String?
    public init(provider: String, bank: String, text: String, replaces: String? = nil) { self.provider = provider; self.bank = bank; self.text = text; self.replaces = replaces }
}

/// The result of `memory.banks`.
/// Settings › Memory: every bank of the built-in provider, what it holds, and whose it is.
public struct MemoryBanksResult: Codable, Sendable, Hashable {
    public struct Bank: Codable, Sendable, Hashable {
        public struct Agent: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public var avatar: String?
            public var learns: Bool
            public init(id: String, name: String, avatar: String? = nil, learns: Bool) { self.id = id; self.name = name; self.avatar = avatar; self.learns = learns }
        }
        public var bank: String
        /// "About me", or the agent's partition: "Owner", "Shared", "María".
        public var label: String
        /// "about-me", "agent", "project" (a project without a folder), or "other" (its owner was deleted).
        public var area: String
        public var agent: Agent?
        public var records: Int
        public var facts: Int
        public var messages: Int
        public var ended: Int
        public var updatedAt: String?
        public init(bank: String, label: String, area: String, agent: Agent? = nil, records: Int, facts: Int, messages: Int, ended: Int, updatedAt: String? = nil) { self.bank = bank; self.label = label; self.area = area; self.agent = agent; self.records = records; self.facts = facts; self.messages = messages; self.ended = ended; self.updatedAt = updatedAt }
    }
    public struct Agent: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var avatar: String?
        public var learns: Bool
        public var provider: String
        public init(id: String, name: String, avatar: String? = nil, learns: Bool, provider: String) { self.id = id; self.name = name; self.avatar = avatar; self.learns = learns; self.provider = provider }
    }
    public var banks: [Bank]
    /// Agents that use memory, with or without records yet (for the learning switches).
    public var agents: [Agent]
    public var bytes: Int
    public init(banks: [Bank], agents: [Agent], bytes: Int) { self.banks = banks; self.agents = agents; self.bytes = bytes }
}

/// The result of `memory.wipe`.
/// Deletes one bank, or every bank with "*".
public struct MemoryCountResult: Codable, Sendable, Hashable {
    public var records: Int
    public init(records: Int) { self.records = records }
}

/// The params of `memory.export`.
/// Writes everything the built-in provider holds to `folder` as memory.json and memory.md.
public struct MemoryExportParams: Codable, Sendable, Hashable {
    public var folder: String
    public init(folder: String) { self.folder = folder }
}

/// The result of `memory.export`.
/// Writes everything the built-in provider holds to `folder` as memory.json and memory.md.
public struct MemoryExportResult: Codable, Sendable, Hashable {
    public var files: [String]
    public var records: Int
    public init(files: [String], records: Int) { self.files = files; self.records = records }
}

/// The params of `memory.history`.
/// A bank's changes, newest first.
public struct MemoryHistoryParams: Codable, Sendable, Hashable {
    public var provider: String
    public var bank: String
    public var limit: Double?
    public init(provider: String, bank: String, limit: Double? = nil) { self.provider = provider; self.bank = bank; self.limit = limit }
}

/// The result of `memory.history`.
/// A bank's changes, newest first.
public struct MemoryHistoryResult: Codable, Sendable, Hashable {
    public struct Event: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var at: String
        public var action: String
        public var recordId: String
        public var text: String
        public var by: String
        public init(id: String, at: String, action: String, recordId: String, text: String, by: String) { self.id = id; self.at = at; self.action = action; self.recordId = recordId; self.text = text; self.by = by }
    }
    public var events: [Event]
    public init(events: [Event]) { self.events = events }
}

/// The params of `memory.forget`.
public struct MemoryIdParams: Codable, Sendable, Hashable, Identifiable {
    public var provider: String
    public var bank: String
    public var id: String
    public init(provider: String, bank: String, id: String) { self.provider = provider; self.bank = bank; self.id = id }
}

/// The params of `memory.setLearning`.
/// An agent learns facts by itself, or only stores what was said (its definition's memory.learn).
public struct MemoryLearningParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var learn: Bool
    public init(ref: ContainerRef, learn: Bool) { self.ref = ref; self.learn = learn }
}

/// The params of `memory.list`.
/// A memory provider's records (the memory views).
public struct MemoryListParams: Codable, Sendable, Hashable {
    public var provider: String
    public var bank: String
    public var cursor: String?
    public var kinds: [String]?
    /// Replaced and ended facts too (the history of learned facts, M2).
    public var includeEnded: Bool?
    /// Search instead of listing: the best matches, current records only.
    public var query: String?
    public init(provider: String, bank: String, cursor: String? = nil, kinds: [String]? = nil, includeEnded: Bool? = nil, query: String? = nil) { self.provider = provider; self.bank = bank; self.cursor = cursor; self.kinds = kinds; self.includeEnded = includeEnded; self.query = query }
}

/// The result of `memory.list`.
/// A memory provider's records (the memory views).
public struct MemoryListResult: Codable, Sendable, Hashable {
    public var records: [MemoryRecordInfo]
    public var cursor: String?
    public var limited: Bool
    public init(records: [MemoryRecordInfo], cursor: String? = nil, limited: Bool) { self.records = records; self.cursor = cursor; self.limited = limited }
}

/// The params of `memory.recall`.
/// Try a provider: what it recalls for a query in a bank.
public struct MemoryRecallParams: Codable, Sendable, Hashable {
    public var provider: String
    public var bank: String
    public var query: String
    public init(provider: String, bank: String, query: String) { self.provider = provider; self.bank = bank; self.query = query }
}

/// The result of `memory.recall`.
/// Try a provider: what it recalls for a query in a bank.
public struct MemoryRecallResult: Codable, Sendable, Hashable {
    public struct Hit: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var text: String
        public var score: Double
        public var at: String?
        public init(id: String, text: String, score: Double, at: String? = nil) { self.id = id; self.text = text; self.score = score; self.at = at }
    }
    public var hits: [Hit]
    public init(hits: [Hit]) { self.hits = hits }
}

public struct MemoryRecordInfo: Codable, Sendable, Hashable, Identifiable {
    public struct Source: Codable, Sendable, Hashable {
        public var ref: String?
        public var itemId: String?
        public var title: String?
        public init(ref: String? = nil, itemId: String? = nil, title: String? = nil) { self.ref = ref; self.itemId = itemId; self.title = title }
    }
    public var id: String
    public var text: String
    public var kind: String
    public var createdBy: String
    public var at: String
    public var pinned: Bool?
    public var source: Source?
    public var replaces: String?
    public var replacedBy: String?
    public var endedAt: String?
    public init(id: String, text: String, kind: String, createdBy: String, at: String, pinned: Bool? = nil, source: Source? = nil, replaces: String? = nil, replacedBy: String? = nil, endedAt: String? = nil) { self.id = id; self.text = text; self.kind = kind; self.createdBy = createdBy; self.at = at; self.pinned = pinned; self.source = source; self.replaces = replaces; self.replacedBy = replacedBy; self.endedAt = endedAt }
}

/// The result of `memory.reindex`.
/// Embeds again what has no vector from the current model (in the background); how many records wait.
public struct MemoryReindexResult: Codable, Sendable, Hashable {
    public var pending: Int
    public init(pending: Int) { self.pending = pending }
}

/// The result of `aboutMe.get`.
/// The "About me" memory and its history, newest first.
public struct MemoryResult: Codable, Sendable, Hashable {
    public var text: String
    public var revisions: [MemoryRevision]
    /// The provider it lives in, and whether that provider can list what it stored (07 §6.2 MM3).
    public var provider: String
    public var limited: Bool
    public init(text: String, revisions: [MemoryRevision], provider: String, limited: Bool) { self.text = text; self.revisions = revisions; self.provider = provider; self.limited = limited }
}

public struct MemoryRevision: Codable, Sendable, Hashable, Identifiable {
    public struct Author: Codable, Sendable, Hashable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case organizer, topic, user
            public var description: String { rawValue }
        }
        public var kind: Kind
        public init(kind: Kind) { self.kind = kind }
    }
    public var id: String
    public var at: String
    public var by: Author
    public var summary: String
    public var added: [String]
    public var removed: [String]
    public init(id: String, at: String, by: Author, summary: String, added: [String], removed: [String]) { self.id = id; self.at = at; self.by = by; self.summary = summary; self.added = added; self.removed = removed }
}

/// The result of `memory.status`.
/// The built-in provider's semantic search: on or why not, the embedding model and how much is indexed.
public struct MemoryStatus: Codable, Sendable, Hashable {
    public var semantic: Bool
    /// Why semantic search is off: "off" (words only, the default), "no_key", or "failing" (with `error`).
    public var reason: String?
    public var error: String?
    public var model: String?
    /// Who computes the embeddings: "OpenRouter", "OpenAI API", or a server's address.
    public var via: String?
    public var records: Int
    public var indexed: Int
    public init(semantic: Bool, reason: String? = nil, error: String? = nil, model: String? = nil, via: String? = nil, records: Int, indexed: Int) { self.semantic = semantic; self.reason = reason; self.error = error; self.model = model; self.via = via; self.records = records; self.indexed = indexed }
}

/// The params of `memory.tools`.
/// The tools of an MCP server or URL, for the memory provider's mapping editor.
public struct MemoryToolsParams: Codable, Sendable, Hashable {
    public var server: String?
    public var url: String?
    public init(server: String? = nil, url: String? = nil) { self.server = server; self.url = url }
}

/// The result of `memory.tools`.
/// The tools of an MCP server or URL, for the memory provider's mapping editor.
public struct MemoryToolsResult: Codable, Sendable, Hashable {
    public struct Tool: Codable, Sendable, Hashable {
        public var name: String
        public var description: String?
        public init(name: String, description: String? = nil) { self.name = name; self.description = description }
    }
    public var tools: [Tool]
    public init(tools: [Tool]) { self.tools = tools }
}

/// The params of `memory.update`.
public struct MemoryUpdateParams: Codable, Sendable, Hashable, Identifiable {
    public var provider: String
    public var bank: String
    public var id: String
    public var text: String?
    public var pinned: Bool?
    public init(provider: String, bank: String, id: String, text: String? = nil, pinned: Bool? = nil) { self.provider = provider; self.bank = bank; self.id = id; self.text = text; self.pinned = pinned }
}

/// The params of `memory.wipe`.
/// Deletes one bank, or every bank with "*".
public struct MemoryWipeParams: Codable, Sendable, Hashable {
    public var bank: String
    public init(bank: String) { self.bank = bank }
}

/// The result of `automations.migrationReport`.
/// What changed when schedules, watches and routines became automations (docs/spec/27 §6): shown until dismissed.
public struct MigrationReport: Codable, Sendable, Hashable {
    /// Markdown
    public var report: String?
    public init(report: String? = nil) { self.report = report }
}

public struct ModelInfo: Codable, Sendable, Hashable, Identifiable {
    public struct Pricing: Codable, Sendable, Hashable {
        public var input: Double
        public var output: Double
        public var cacheRead: Double
        public var cacheWrite: Double
        public init(input: Double, output: Double, cacheRead: Double, cacheWrite: Double) { self.input = input; self.output = output; self.cacheRead = cacheRead; self.cacheWrite = cacheWrite }
    }
    public struct Supports: Codable, Sendable, Hashable {
        public var vision: Bool
        public var reasoning: Bool
        public init(vision: Bool, reasoning: Bool) { self.vision = vision; self.reasoning = reasoning }
    }
    public var provider: String
    public var id: String
    public var name: String
    public var contextWindow: Double
    public var maxOutputTokens: Double
    /// USD per million tokens.
    public var pricing: Pricing
    public var supports: Supports
    /// The thinking levels it offers, lowest first ("off", "minimal", "low", "medium", "high", "xhigh", "max"), as the
    /// composer's Thinking submenu lists them (docs/design/model-picker A2). Absent or empty: nothing to set.
    public var thinking: [String]?
    /// The provider's display name ("OpenAI", "OpenAI API", "OpenRouter").
    public var providerName: String?
    /// Who bills for it: "ChatGPT subscription", "OpenRouter credits", "OpenAI API billing" (docs/spec/10 FR2).
    public var billing: String?
    /// A model inside a coding agent (Claude Code), which runs the whole conversation (docs/spec/31).
    public var agent: Bool?
    public init(provider: String, id: String, name: String, contextWindow: Double, maxOutputTokens: Double, pricing: Pricing, supports: Supports, thinking: [String]? = nil, providerName: String? = nil, billing: String? = nil, agent: Bool? = nil) { self.provider = provider; self.id = id; self.name = name; self.contextWindow = contextWindow; self.maxOutputTokens = maxOutputTokens; self.pricing = pricing; self.supports = supports; self.thinking = thinking; self.providerName = providerName; self.billing = billing; self.agent = agent }
}

public struct ModelRef: Codable, Sendable, Hashable, Identifiable {
    public var provider: String
    public var id: String
    public init(provider: String, id: String) { self.provider = provider; self.id = id }
}

/// The result of `models.images`.
/// Checks a provider key without saving it (welcome, settings).
/// Whether Apple's on-device model can run on this Mac now (07-shared §1.3), and why not.
/// Settings › Models › Images (docs/spec/44 IG4): the image models of the connected providers, the default (Nano Banana
/// 2), and the price per million tokens where the catalog has it (some are sold per image: their price shows after).
public struct ModelsImagesResult: Codable, Sendable, Hashable {
    public struct Model: Codable, Sendable, Hashable, Identifiable {
        public var provider: String
        public var id: String
        public var name: String
        public var editsImages: Bool
        public var outputPerMillionUsd: Double?
        public init(provider: String, id: String, name: String, editsImages: Bool, outputPerMillionUsd: Double? = nil) { self.provider = provider; self.id = id; self.name = name; self.editsImages = editsImages; self.outputPerMillionUsd = outputPerMillionUsd }
    }
    public var models: [Model]
    public var defaultModel: ModelRef
    public init(models: [Model], defaultModel: ModelRef) { self.models = models; self.defaultModel = defaultModel }
}

/// The params of `models.list`.
public struct ModelsListParams: Codable, Sendable, Hashable {
    public var refresh: Bool?
    public init(refresh: Bool? = nil) { self.refresh = refresh }
}

/// The result of `models.list`.
public struct ModelsListResult: Codable, Sendable, Hashable {
    public var models: [ModelInfo]
    public var defaultModel: ModelRef
    public init(models: [ModelInfo], defaultModel: ModelRef) { self.models = models; self.defaultModel = defaultModel }
}

/// The params of `models.ping`.
/// A one-word test message to a model (docs/spec/54 §4.2): "connected" means it answered. Never throws for the model's
/// own failure: `ok` is false and `error` says why (a plan limit, an unknown model). A row in the usage ledger, as any request.
public struct ModelsPingParams: Codable, Sendable, Hashable {
    public var model: ModelRef
    public init(model: ModelRef) { self.model = model }
}

/// The result of `models.ping`.
/// A one-word test message to a model (docs/spec/54 §4.2): "connected" means it answered. Never throws for the model's
/// own failure: `ok` is false and `error` says why (a plan limit, an unknown model). A row in the usage ledger, as any request.
public struct ModelsPingResult: Codable, Sendable, Hashable {
    public var ok: Bool
    public var ms: Int
    public var error: String?
    public init(ok: Bool, ms: Int, error: String? = nil) { self.ok = ok; self.ms = ms; self.error = error }
}

/// One part of an agent and how it fares when it moves (docs/spec/30 §3.2): `ready` goes with it; `setup` works there
/// once set up (`connect`: the app to connect for your cloud); `mac` works there through your Mac while it's on;
/// `limited` doesn't work there (it stays on this Mac, or there it does without).
public struct MoveCheck: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case ready, setup, mac, limited
        public var description: String { rawValue }
    }
    public var status: Status
    public var text: String
    public var connect: String?
    public init(status: Status, text: String, connect: String? = nil) { self.status = status; self.text = text; self.connect = connect }
}

/// The params of `sessions.navigate`.
/// Build: moves to another point of the tree. Going to one of your messages returns its text for the composer.
public struct NavigateParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var entryId: String
    public init(ref: ContainerRef, entryId: String) { self.ref = ref; self.entryId = entryId }
}

/// The result of `sessions.navigate`.
/// Build: moves to another point of the tree. Going to one of your messages returns its text for the composer.
public struct NavigateResult: Codable, Sendable, Hashable {
    public var editorText: String?
    public init(editorText: String? = nil) { self.editorText = editorText }
}

/// The result of `models.onDevice`.
public struct OnDeviceStatus: Codable, Sendable, Hashable {
    public var available: Bool
    public var reason: String?
    public init(available: Bool, reason: String? = nil) { self.available = available; self.reason = reason }
}

/// Where a setting lives when it isn't this Mac: your server (docs/spec/33 PS3, MS3). The Mac's engine sends a call with
/// `on: "server"` to the server as it is, so its MCP servers are set up from this Mac's Settings.
public enum OnServer: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case server
    public var description: String { rawValue }
}

/// The params of `onboarding.facts`.
/// The facts in an answer pasted from Claude or ChatGPT, read with `model`; by its lines without one, or when it
/// fails (`problem`). Saves nothing.
public struct OnboardingFactsParams: Codable, Sendable, Hashable {
    public var text: String
    public var model: ModelRef?
    public init(text: String, model: ModelRef? = nil) { self.text = text; self.model = model }
}

/// The result of `onboarding.facts`.
/// The facts in an answer pasted from Claude or ChatGPT, read with `model`; by its lines without one, or when it
/// fails (`problem`). Saves nothing.
public struct OnboardingFactsResult: Codable, Sendable, Hashable {
    public var facts: [String]
    public var problem: String?
    public init(facts: [String], problem: String? = nil) { self.facts = facts; self.problem = problem }
}

/// The notification of `onboarding.found`.
/// One source of an `onboarding.scan`, as soon as it answered (docs/spec/54 §4.1); `problem` when it didn't.
public struct OnboardingFoundNotification: Codable, Sendable, Hashable {
    public var scanId: String
    public var source: OnboardingSource
    public var agents: [ProviderInfo]?
    public var providers: [ProviderInfo]?
    public var local: [LocalServerFound]?
    public var github: GitHubStatus?
    public var problem: String?
    public init(scanId: String, source: OnboardingSource, agents: [ProviderInfo]? = nil, providers: [ProviderInfo]? = nil, local: [LocalServerFound]? = nil, github: GitHubStatus? = nil, problem: String? = nil) { self.scanId = scanId; self.source = source; self.agents = agents; self.providers = providers; self.local = local; self.github = github; self.problem = problem }
}

/// The result of `onboarding.notes`.
/// Claude Code's notes about you on this Mac, a line each (docs/spec/54 §3.7). Read only, and sent nowhere.
public struct OnboardingNotesResult: Codable, Sendable, Hashable {
    public struct Note: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var text: String
        public init(id: String, text: String) { self.id = id; self.text = text }
    }
    public var notes: [Note]
    public init(notes: [Note]) { self.notes = notes }
}

/// A source that didn't answer in time, or failed.
public struct OnboardingProblem: Codable, Sendable, Hashable {
    public var source: OnboardingSource
    public var message: String
    public init(source: OnboardingSource, message: String) { self.source = source; self.message = message }
}

/// The result of `onboarding.projects`.
/// The projects you have in T3 Code and Orca on this Mac (docs/spec/54 §3.5): where each one is, nothing else.
public struct OnboardingProjectsResult: Codable, Sendable, Hashable {
    public struct Project: Codable, Sendable, Hashable {
        public var path: String
        public var app: String
        public init(path: String, app: String) { self.path = path; self.app = app }
    }
    public var projects: [Project]
    public init(projects: [Project]) { self.projects = projects }
}

/// The params of `onboarding.scan`.
/// Onboarding's Connect screen (docs/spec/54 §4.1): what this Mac already has, looked for at once. Each source arrives
/// as an `onboarding.found` with this `scanId` as soon as it answers; the result is all of them. Reads only: it saves
/// nothing and sends nothing off the Mac but GitHub's own check of a token it found.
/// - `agents`: the coding agents (Claude Code, Codex, Antigravity CLI), found or not, with sign-in and plan.
/// - `providers`: model providers already connected (pi sign-ins, keys, endpoints), not the agents.
/// - `local`: model servers answering on this Mac that aren't added yet.
/// - `suggested`: the model for new conversations by 54 OB3, among what can answer now.
public struct OnboardingScanParams: Codable, Sendable, Hashable {
    public var scanId: String
    public init(scanId: String) { self.scanId = scanId }
}

/// The result of `onboarding.scan`.
/// Onboarding's Connect screen (docs/spec/54 §4.1): what this Mac already has, looked for at once. Each source arrives
/// as an `onboarding.found` with this `scanId` as soon as it answers; the result is all of them. Reads only: it saves
/// nothing and sends nothing off the Mac but GitHub's own check of a token it found.
/// - `agents`: the coding agents (Claude Code, Codex, Antigravity CLI), found or not, with sign-in and plan.
/// - `providers`: model providers already connected (pi sign-ins, keys, endpoints), not the agents.
/// - `local`: model servers answering on this Mac that aren't added yet.
/// - `suggested`: the model for new conversations by 54 OB3, among what can answer now.
public struct OnboardingScanResult: Codable, Sendable, Hashable {
    public var agents: [ProviderInfo]
    public var providers: [ProviderInfo]
    public var local: [LocalServerFound]
    public var github: GitHubStatus
    public var suggested: ModelRef?
    public var problems: [OnboardingProblem]
    public init(agents: [ProviderInfo], providers: [ProviderInfo], local: [LocalServerFound], github: GitHubStatus, suggested: ModelRef? = nil, problems: [OnboardingProblem]) { self.agents = agents; self.providers = providers; self.local = local; self.github = github; self.suggested = suggested; self.problems = problems }
}

/// What onboarding looks for on this Mac (docs/spec/54 §4.1).
public enum OnboardingSource: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case agents, providers, local, github
    public var description: String { rawValue }
}

/// What a client may do (41 §5): read only; Supervised, its own conversations, at most Ask; Full.
public enum OutsideAccess: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case readOnly = "read_only", supervised, full
    public var description: String { rawValue }
}

/// One call a client made (41 §7, Activity): kept 30 days, the last 50 shown.
public struct OutsideCall: Codable, Sendable, Hashable {
    public var at: String
    public var tool: String
    public var conversation: String?
    public var error: Bool?
    public init(at: String, tool: String, conversation: String? = nil, error: Bool? = nil) { self.at = at; self.tool = tool; self.conversation = conversation; self.error = error }
}

/// The params of `outside.enable`.
/// Turns the server on or off; off closes it, and grants stay.
public struct OutsideEnableParams: Codable, Sendable, Hashable {
    public var enabled: Bool
    public var on: OutsidePlace?
    public init(enabled: Bool, on: OutsidePlace? = nil) { self.enabled = enabled; self.on = on }
}

/// One client's access (41 §5): it stops working 30 days after it was last used, and stays listed until removed.
public struct OutsideGrant: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    /// The client's own name ("Claude Code"), as it registered.
    public var client: String
    public var scope: OutsideScope
    public var createdAt: String
    public var lastUsedAt: String?
    public var expiresAt: String
    public var expired: Bool
    public init(id: String, client: String, scope: OutsideScope, createdAt: String, lastUsedAt: String? = nil, expiresAt: String, expired: Bool) { self.id = id; self.client = client; self.scope = scope; self.createdAt = createdAt; self.lastUsedAt = lastUsedAt; self.expiresAt = expiresAt; self.expired = expired }
}

/// The params of `outside.grants.activity`.
/// A grant's last calls, newest first.
public struct OutsideGrantsActivityParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var on: OutsidePlace?
    public init(id: String, on: OutsidePlace? = nil) { self.id = id; self.on = on }
}

/// The result of `outside.grants.activity`.
/// A grant's last calls, newest first.
public struct OutsideGrantsActivityResult: Codable, Sendable, Hashable {
    public var calls: [OutsideCall]
    public init(calls: [OutsideCall]) { self.calls = calls }
}

/// The params of `outside.grants.revoke`.
/// Revokes a grant: its tokens stop at once; what it started stays.
public struct OutsideGrantsRevokeParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var on: OutsidePlace?
    public init(id: String, on: OutsidePlace? = nil) { self.id = id; self.on = on }
}

/// The params of `outside.grants.update`.
/// Changes a grant's level, projects or memory.
public struct OutsideGrantsUpdateParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var scope: OutsideScope
    public var on: OutsidePlace?
    public init(id: String, scope: OutsideScope, on: OutsidePlace? = nil) { self.id = id; self.scope = scope; self.on = on }
}

/// The params of `outside.local`.
/// `piopio mcp` on this Mac (41 §6.1): a token for the command's own grant, named after the client that runs it. The
/// first time, you approve it on the same sheet; later it's issued again while the grant lasts.
public struct OutsideLocalParams: Codable, Sendable, Hashable {
    public var client: String
    public init(client: String) { self.client = client }
}

/// The result of `outside.local`.
/// `piopio mcp` on this Mac (41 §6.1): a token for the command's own grant, named after the client that runs it. The
/// first time, you approve it on the same sheet; later it's issued again while the grant lasts.
public struct OutsideLocalResult: Codable, Sendable, Hashable {
    public var url: String
    public var token: String
    public init(url: String, token: String) { self.url = url; self.token = token }
}

/// Whose MCP server a call is about (41 MS3): this Mac's (the default) or your connected cloud's.
public enum OutsidePlace: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case mac, cloud
    public var description: String { rawValue }
}

/// What a grant allows besides its level: projects (all, or these ids), loose chats, and the memory it may read.
public struct OutsideScope: Codable, Sendable, Hashable {
    public struct Memory: Codable, Sendable, Hashable {
        public var aboutMe: Bool
        public var notes: Bool
        public init(aboutMe: Bool, notes: Bool) { self.aboutMe = aboutMe; self.notes = notes }
    }
    public var access: OutsideAccess
    /// Every project, now and later; otherwise those in `projects` (ids).
    public var allProjects: Bool
    public var projects: [String]
    /// Chats without a project (off by default).
    public var loose: Bool
    public var memory: Memory
    /// What conversations it starts may spend in a month (34), in USD; none: no limit of its own.
    public var budgetUsd: Double?
    /// Your agents it may ask (ids); none by default. Their memory isn't readable from outside.
    public var agents: [String]?
    public init(access: OutsideAccess, allProjects: Bool, projects: [String], loose: Bool, memory: Memory, budgetUsd: Double? = nil, agents: [String]? = nil) { self.access = access; self.allProjects = allProjects; self.projects = projects; self.loose = loose; self.memory = memory; self.budgetUsd = budgetUsd; self.agents = agents }
}

/// Settings › Outside agents: off by default; the address while it's on; who has access.
public struct OutsideStatus: Codable, Sendable, Hashable {
    public enum Certificate: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case trusted, pinned
        public var description: String { rawValue }
    }
    public var enabled: Bool
    /// `http://127.0.0.1:47321/mcp`, while it listens.
    public var url: String?
    /// Why it isn't listening although it's on.
    public var problem: String?
    public var grants: [OutsideGrant]
    /// Your cloud's (41 MS3): "pinned" when your server's certificate is its own, trusted only by Piopio, so hosted clients
    /// (ChatGPT, Claude.ai) can't connect until it has one they trust; "trusted" when a public authority signed it.
    public var certificate: Certificate?
    public init(enabled: Bool, url: String? = nil, problem: String? = nil, grants: [OutsideGrant], certificate: Certificate? = nil) { self.enabled = enabled; self.url = url; self.problem = problem; self.grants = grants; self.certificate = certificate }
}

/// The params of `outside.status`.
/// MCP servers from pi's mcp.json files: global (~/.pi/agent/mcp.json), and the project's (.pi/mcp.json) when `cwd` is given.
/// The browser's sites (docs/spec/22 §4.4): those you always allow the model to act on, and those you blocked.
/// Outside agents (docs/spec/41 §7): whether it's on, its address and the grants.
/// `on: "cloud"` (41 MS3) asks your connected cloud's instead of this Mac's: your server's, served at its address with
/// you approving here through the Mac Bridge.
public struct OutsideStatusParams: Codable, Sendable, Hashable {
    public var on: OutsidePlace?
    public init(on: OutsidePlace? = nil) { self.on = on }
}

/// The params of `packages.setEnabled`.
public struct PackageEnableParams: Codable, Sendable, Hashable {
    public var source: String
    public var enabled: Bool
    public var kinds: [PackageResourceKind]?
    public init(source: String, enabled: Bool, kinds: [PackageResourceKind]? = nil) { self.source = source; self.enabled = enabled; self.kinds = kinds }
}

/// Where a pi package comes from.
public enum PackageKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case npm, git, local
    public var description: String { rawValue }
}

/// The params of `packages.install`, `packages.remove` and `packages.preview`.
public struct PackageParams: Codable, Sendable, Hashable {
    public var source: String
    public init(source: String) { self.source = source }
}

/// What a package would add, before installing it (Settings › Extensions, Install sheet).
public struct PackagePreview: Codable, Sendable, Hashable {
    public var ok: Bool
    public var kind: PackageKind
    public var name: String?
    public var version: String?
    public var description: String?
    public var author: String?
    public var extensions: [String]
    public var skills: [String]
    public var prompts: [String]
    public var themes: [String]
    /// Whether the lists above are known (a git repository off GitHub isn't read before installing).
    public var contentsKnown: Bool
    public var error: String?
    public init(ok: Bool, kind: PackageKind, name: String? = nil, version: String? = nil, description: String? = nil, author: String? = nil, extensions: [String], skills: [String], prompts: [String], themes: [String], contentsKnown: Bool, error: String? = nil) { self.ok = ok; self.kind = kind; self.name = name; self.version = version; self.description = description; self.author = author; self.extensions = extensions; self.skills = skills; self.prompts = prompts; self.themes = themes; self.contentsKnown = contentsKnown; self.error = error }
}

/// What a pi package brings, by kind.
public enum PackageResourceKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case extensions, skills, prompts, themes
    public var description: String { rawValue }
}

/// The params of `packages.setResource`.
/// One resource (by its path, as `packages.list` gives it) on or off.
public struct PackageResourceParams: Codable, Sendable, Hashable {
    public var source: String
    public var kind: PackageResourceKind
    public var path: String
    public var enabled: Bool
    public init(source: String, kind: PackageResourceKind, path: String, enabled: Bool) { self.source = source; self.kind = kind; self.path = path; self.enabled = enabled }
}

/// The result of `packages.list`.
/// pi packages (Settings › Extensions).
public struct PackagesResult: Codable, Sendable, Hashable {
    public var packages: [PiPackage]
    public init(packages: [PiPackage]) { self.packages = packages }
}

/// The params of `packages.update`.
public struct PackagesUpdateParams: Codable, Sendable, Hashable {
    public var source: String?
    public init(source: String? = nil) { self.source = source }
}

public struct PastConversation: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case thread, build
        public var description: String { rawValue }
    }
    public var id: String
    public var title: String
    public var kind: Kind
    public init(id: String, title: String, kind: Kind) { self.id = id; self.title = title; self.kind = kind }
}

/// A path that's a file or a folder.
public enum PathKind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case file, folder
    public var description: String { rawValue }
}

/// Something the session waits on you for: a tool approval, an agent's question (`ask_user`), or an
/// extension's confirm/select/input. Lives in the session state until answered, so it survives reconnects.
public struct PendingPrompt: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case approval, question, confirm, select, input, plan
        public var description: String { rawValue }
    }
    public struct SuggestedRule: Codable, Sendable, Hashable {
        public var kind: ApprovalRuleKind
        public var pattern: String
        public init(kind: ApprovalRuleKind, pattern: String) { self.kind = kind; self.pattern = pattern }
    }
    public var id: String
    public var kind: Kind
    public var title: String
    public var message: String?
    /// Monospace detail: the command, or the path.
    public var detail: String?
    /// Approvals: the tool and its call (the tool card shows "waiting for approval").
    public var tool: String?
    public var callId: String?
    /// Why it asks even though the mode would allow it (deny-list, outside the project).
    public var reason: String?
    /// Approvals: the rule "Always allow" would add; absent when it can't be made a rule (deny-list).
    public var rule: SuggestedRule?
    /// Commands in a filtered project (docs/spec/39 §4): the new sites the command names. Allowing it allows them too, in this conversation.
    public var sites: [String]?
    /// Questions and selects: the choices offered.
    public var options: [String]?
    public var placeholder: String?
    /// Plans (propose_plan): the steps. Approve = decision "allow"; keep planning = "deny" with a note.
    public var steps: [String]?
    public var at: String
    public init(id: String, kind: Kind, title: String, message: String? = nil, detail: String? = nil, tool: String? = nil, callId: String? = nil, reason: String? = nil, rule: SuggestedRule? = nil, sites: [String]? = nil, options: [String]? = nil, placeholder: String? = nil, steps: [String]? = nil, at: String) { self.id = id; self.kind = kind; self.title = title; self.message = message; self.detail = detail; self.tool = tool; self.callId = callId; self.reason = reason; self.rule = rule; self.sites = sites; self.options = options; self.placeholder = placeholder; self.steps = steps; self.at = at }
}

public struct PhoneInfo: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var addedAt: String
    public var lastSeen: String?
    public var connected: Bool
    public init(id: String, name: String, addedAt: String, lastSeen: String? = nil, connected: Bool) { self.id = id; self.name = name; self.addedAt = addedAt; self.lastSeen = lastSeen; self.connected = connected }
}

/// The notification of `phones.changed`.
public struct PhonesChangedNotification: Codable, Sendable, Hashable {
    public var phones: [PhoneInfo]
    public var added: String?
    public init(phones: [PhoneInfo], added: String? = nil) { self.phones = phones; self.added = added }
}

/// The result of `phones.list`.
public struct PhonesListResult: Codable, Sendable, Hashable {
    public var phones: [PhoneInfo]
    public init(phones: [PhoneInfo]) { self.phones = phones }
}

/// The result of `phones.pair`.
public struct PhonesPairResult: Codable, Sendable, Hashable {
    public var code: String
    public var expiresAt: String
    public init(code: String, expiresAt: String) { self.code = code; self.expiresAt = expiresAt }
}

/// The params of `phones.remove`.
public struct PhonesRemoveParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// The result of `phones.remove`.
public struct PhonesRemoveResult: Codable, Sendable, Hashable {
    public var cloud: Bool
    public init(cloud: Bool) { self.cloud = cloud }
}

/// A pi package (07-shared §6.1): what it brings, and what of it is on.
public struct PiPackage: Codable, Sendable, Hashable {
    public struct Resources: Codable, Sendable, Hashable {
        public struct Resource: Codable, Sendable, Hashable {
            public var path: String
            public var enabled: Bool
            public init(path: String, enabled: Bool) { self.path = path; self.enabled = enabled }
        }
        public var extensions: [Resource]
        public var skills: [Resource]
        public var prompts: [Resource]
        public var themes: [Resource]
        public init(extensions: [Resource], skills: [Resource], prompts: [Resource], themes: [Resource]) { self.extensions = extensions; self.skills = skills; self.prompts = prompts; self.themes = themes }
    }
    public var source: String
    public var kind: PackageKind
    /// From its package.json, once installed.
    public var name: String?
    public var version: String?
    public var description: String?
    /// A newer version on npm (unpinned npm packages).
    public var latest: String?
    public var installedPath: String?
    public var installed: Bool
    /// Some of it is on.
    public var enabled: Bool
    /// Kinds of resources turned off.
    public var off: [PackageResourceKind]
    public var resources: Resources
    public init(source: String, kind: PackageKind, name: String? = nil, version: String? = nil, description: String? = nil, latest: String? = nil, installedPath: String? = nil, installed: Bool, enabled: Bool, off: [PackageResourceKind], resources: Resources) { self.source = source; self.kind = kind; self.name = name; self.version = version; self.description = description; self.latest = latest; self.installedPath = installedPath; self.installed = installed; self.enabled = enabled; self.off = off; self.resources = resources }
}

/// Piopio this month (docs/spec/34 §5.4, OV3): one budget over everything the ledger counts on this Mac, off until set.
/// At 80% it notifies once; at 100% background work (automations) waits for your yes; your conversations keep going.
public struct PiopioBudget: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case off, ok, near, over, allowed
        public var description: String { rawValue }
    }
    public struct Held: Codable, Sendable, Hashable {
        public var run: String
        public var automation: String
        public var name: String
        public var at: String
        public init(run: String, automation: String, name: String, at: String) { self.run = run; self.automation = automation; self.name = name; self.at = at }
    }
    /// "2026-11": the month it's measured in (local).
    public var month: String
    public var limitUsd: Double?
    public var spentUsd: Double
    public var resets: String
    /// off: no budget · ok · near: past 80% · over: at 100%, background work waits · allowed: over, and you said go on this month.
    public var state: State
    /// Automation runs waiting because of it, oldest first.
    public var held: [Held]
    public init(month: String, limitUsd: Double? = nil, spentUsd: Double, resets: String, state: State, held: [Held]) { self.month = month; self.limitUsd = limitUsd; self.spentUsd = spentUsd; self.resets = resets; self.state = state; self.held = held }
}

/// One window of a coding agent's plan and how much of it is used (docs/spec/67 QP4): the 5-hour session, the week, or
/// the week for one model ("Opus").
public struct PlanWindow: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case session, weekly, weeklyModel = "weekly_model", monthly
        public var description: String { rawValue }
    }
    /// `monthly`: a plan whose main window is a month (Codex's Free and Go: docs/spec/70 CX8).
    public var kind: Kind
    /// For `weekly_model`: the model's name, as the agent gives it.
    public var model: String?
    /// How much is used, 0–100.
    public var percent: Double
    /// When it starts again (ISO 8601).
    public var resetsAt: String?
    public init(kind: Kind, model: String? = nil, percent: Double, resetsAt: String? = nil) { self.kind = kind; self.model = model; self.percent = percent; self.resetsAt = resetsAt }
}

/// A pull request's checks, summed up.
public enum PrChecks: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case pending, passing, failing, none
    public var description: String { rawValue }
}

/// The result of `sessions.pr.draft`.
/// A title and body for this conversation's pull request, from what it did and its diff (G6), and the branches.
public struct PrDraft: Codable, Sendable, Hashable {
    public var title: String
    public var body: String
    public var head: String
    public var base: String
    public init(title: String, body: String, head: String, base: String) { self.title = title; self.body = body; self.head = head; self.base = base }
}

/// What a conversation hears about its pull request (docs/spec/17 §5): nothing, a notification, or a follow-up it works on.
public enum PrEvents: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case off, tell, act
    public var description: String { rawValue }
}

/// The result of `sessions.pr.create` and `sessions.pr.get`.
public struct PrResult: Codable, Sendable, Hashable {
    public var pr: PrStatus
    public init(pr: PrStatus) { self.pr = pr }
}

/// A pull request's state.
public enum PrState: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case `open`, closed, merged
    public var description: String { rawValue }
}

/// A pull request as Piopio sees it (docs/spec/05-build G7): state, checks and the comments on it.
public struct PrStatus: Codable, Sendable, Hashable {
    public struct Check: Codable, Sendable, Hashable {
        public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case queued, inProgress = "in_progress", completed
            public var description: String { rawValue }
        }
        public var name: String
        public var status: Status
        public var conclusion: String?
        public var url: String?
        public var jobId: Double?
        public init(name: String, status: Status, conclusion: String? = nil, url: String? = nil, jobId: Double? = nil) { self.name = name; self.status = status; self.conclusion = conclusion; self.url = url; self.jobId = jobId }
    }
    public struct Comment: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case review, comment, verdict
            public var description: String { rawValue }
        }
        public var id: String
        public var author: String
        public var bot: Bool
        /// Written by the repository's owner, a member or a collaborator: someone Piopio may act for
        public var trusted: Bool?
        public var body: String
        public var at: String
        public var url: String?
        public var path: String?
        public var line: Int?
        public var kind: Kind
        public init(id: String, author: String, bot: Bool, trusted: Bool? = nil, body: String, at: String, url: String? = nil, path: String? = nil, line: Int? = nil, kind: Kind) { self.id = id; self.author = author; self.bot = bot; self.trusted = trusted; self.body = body; self.at = at; self.url = url; self.path = path; self.line = line; self.kind = kind }
    }
    public var repo: String
    public var number: Int
    public var url: String
    public var title: String
    public var state: PrState
    public var draft: Bool
    public var head: String
    public var base: String
    public var headSha: String
    public var summary: PrChecks
    public var checks: [Check]
    public var comments: [Comment]
    public init(repo: String, number: Int, url: String, title: String, state: PrState, draft: Bool, head: String, base: String, headSha: String, summary: PrChecks, checks: [Check], comments: [Comment]) { self.repo = repo; self.number = number; self.url = url; self.title = title; self.state = state; self.draft = draft; self.head = head; self.base = base; self.headSha = headSha; self.summary = summary; self.checks = checks; self.comments = comments }
}

public struct PresentedFile: Codable, Sendable, Hashable {
    public var path: String
    public var name: String
    public var description: String?
    public var size: Int?
    public var missing: Bool?
    public init(path: String, name: String, description: String? = nil, size: Int? = nil, missing: Bool? = nil) { self.path = path; self.name = name; self.description = description; self.size = size; self.missing = missing }
}

/// The params of `sessions.processOutput`.
/// A background command's output from `since` (0: what's kept), and where the next read starts (05-build §9 TM4).
public struct ProcessOutputParams: Codable, Sendable, Hashable, Identifiable {
    public var ref: ContainerRef
    public var id: String
    public var since: Double?
    public init(ref: ContainerRef, id: String, since: Double? = nil) { self.ref = ref; self.id = id; self.since = since }
}

/// The result of `sessions.processOutput`.
/// A background command's output from `since` (0: what's kept), and where the next read starts (05-build §9 TM4).
public struct ProcessOutputResult: Codable, Sendable, Hashable {
    public var text: String
    public var next: Double
    public var process: BackgroundProcess
    public init(text: String, next: Double, process: BackgroundProcess) { self.text = text; self.next = next; self.process = process }
}

/// The params of `sessions.processStop`.
public struct ProcessStopParams: Codable, Sendable, Hashable, Identifiable {
    public var ref: ContainerRef
    public var id: String
    public init(ref: ContainerRef, id: String) { self.ref = ref; self.id = id }
}

/// A project (docs/spec/18 §3, CF4): a folder on the Mac. One the user opened (05-build BP1), or one New project made in
/// ~/Piopio with an AGENTS.md and a NOTES.md.
public struct ProjectInfo: Codable, Sendable, Hashable, Identifiable {
    public struct Check: Codable, Sendable, Hashable {
        public enum Source: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case auto, set, off
            public var description: String { rawValue }
        }
        public var command: String?
        public var source: Source
        public init(command: String? = nil, source: Source) { self.command = command; self.source = source }
    }
    public struct Scripts: Codable, Sendable, Hashable {
        public var setup: String?
        public var archive: String?
        public init(setup: String? = nil, archive: String? = nil) { self.setup = setup; self.archive = archive }
    }
    public enum Trust: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case trusted, untrusted, undecided
        public var description: String { rawValue }
    }
    public struct Coordinator: Codable, Sendable, Hashable {
        public var ref: ContainerRef
        public var askFirst: Bool
        public init(ref: ContainerRef, askFirst: Bool) { self.ref = ref; self.askFirst = askFirst }
    }
    public struct LinkedFolder: Codable, Sendable, Hashable {
        public var path: String
        public var edit: Bool
        public var missing: Bool?
        public init(path: String, edit: Bool, missing: Bool? = nil) { self.path = path; self.edit = edit; self.missing = missing }
    }
    public var id: String
    public var path: String
    public var name: String
    public var addedAt: String
    /// Current git branch; absent outside a git repo.
    public var branch: String?
    /// AGENTS.md or CLAUDE.md, when present.
    public var contextFile: String?
    /// The folder has a pi project config (`.pi/`).
    public var piConfig: Bool
    /// Approval mode new sessions start with (default: auto_edit).
    public var approvalMode: ApprovalMode
    /// What a conversation hears about its pull request (docs/spec/17 §5): off, tell (a notification, default) or act (a follow-up it works on).
    public var prEvents: PrEvents?
    public var rules: [ApprovalRule]
    /// pi project trust (shared with the pi CLI, ~/.pi/agent/trust.json): whether the project's own .pi
    /// extensions, MCP servers, settings, prompts and skills load. `needsTrust`: the project has such resources.
    /// The check after the agent's edits (05-build "Diagnostics"): the command, and whether you set it, it was detected, or it's off.
    public var check: Check?
    /// The project's scripts (docs/spec/52 PJ1), one command line each: Setup runs once when a worktree is made, Archive
    /// before one is removed. Neither runs before the project is trusted; both run in its sandbox and network.
    public var scripts: Scripts?
    /// It has scripts that don't run yet: it isn't trusted, in pi's trust store or Claude Code's (52 PJ3).
    public var scriptsWaitForTrust: Bool?
    public var trust: Trust
    public var needsTrust: Bool
    /// Its commands' network (docs/spec/39): open, filtered (only package registries, GitHub and the sites allowed;
    /// others ask), or off (only this Mac). Projects added or cloned start filtered until they're trusted; off is set
    /// by hand and stays until it's changed.
    public var network: ProjectNetwork?
    /// Where the project shows (04-chat P1): Build, Chat, or both. Detected when added; "Show in…" changes it.
    public var lenses: [ProjectLens]
    /// Its coordinator (docs/spec/61): the conversation that starts threads for what you ask here, and whether it asks first.
    public var coordinator: Coordinator?
    /// The folder no longer exists.
    public var missing: Bool?
    /// Other folders on the Mac linked to the project (docs/spec/18 §18): every conversation here is told about them and
    /// @ finds their files. `edit`: they follow the project's permissions like its own folder; otherwise read only.
    public var folders: [LinkedFolder]?
    public init(id: String, path: String, name: String, addedAt: String, branch: String? = nil, contextFile: String? = nil, piConfig: Bool, approvalMode: ApprovalMode, prEvents: PrEvents? = nil, rules: [ApprovalRule], check: Check? = nil, scripts: Scripts? = nil, scriptsWaitForTrust: Bool? = nil, trust: Trust, needsTrust: Bool, network: ProjectNetwork? = nil, lenses: [ProjectLens], coordinator: Coordinator? = nil, missing: Bool? = nil, folders: [LinkedFolder]? = nil) { self.id = id; self.path = path; self.name = name; self.addedAt = addedAt; self.branch = branch; self.contextFile = contextFile; self.piConfig = piConfig; self.approvalMode = approvalMode; self.prEvents = prEvents; self.rules = rules; self.check = check; self.scripts = scripts; self.scriptsWaitForTrust = scriptsWaitForTrust; self.trust = trust; self.needsTrust = needsTrust; self.network = network; self.lenses = lenses; self.coordinator = coordinator; self.missing = missing; self.folders = folders }
}

/// Where a project shows (04-chat P1): Build, Chat, or both.
public enum ProjectLens: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case build, chat
    public var description: String { rawValue }
}

/// A project's commands' network (docs/spec/39): open, filtered, or off (only this Mac).
public enum ProjectNetwork: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case `open`, filtered, off
    public var description: String { rawValue }
}

/// The params of `projects.add`.
public struct ProjectsAddParams: Codable, Sendable, Hashable {
    public var path: String
    public var lens: ProjectLens?
    public init(path: String, lens: ProjectLens? = nil) { self.path = path; self.lens = lens }
}

/// The result of `projects.create`, `projects.add` and `projects.configure`.
public struct ProjectsAddResult: Codable, Sendable, Hashable {
    public var project: ProjectInfo
    public init(project: ProjectInfo) { self.project = project }
}

public struct ProjectsChanged: Codable, Sendable, Hashable {
    public var projects: [ProjectInfo]
    public init(projects: [ProjectInfo]) { self.projects = projects }
}

/// The params of `projects.configure`.
/// Default approval mode for the project's new sessions, and rule removal.
public struct ProjectsConfigureParams: Codable, Sendable, Hashable, Identifiable {
    public struct LinkFolder: Codable, Sendable, Hashable {
        public var path: String
        public var edit: Bool
        public init(path: String, edit: Bool) { self.path = path; self.edit = edit }
    }
    public var id: String
    public var approvalMode: ApprovalMode?
    public var removeRule: String?
    public var trust: Nullable<Bool>?
    /// Links a folder (absolute), or changes whether it can be edited when it's already linked (18 §18).
    public var linkFolder: LinkFolder?
    /// Unlinks a folder (its path as `folders` lists it). Nothing on disk changes.
    public var unlinkFolder: String?
    public var prEvents: PrEvents?
    /// The check after the agent's edits (05-build "Diagnostics"): a command, "" for off, null for automatic.
    public var check: Nullable<String>?
    /// Setup, run once in each new worktree (docs/spec/52 PJ1): one command line; "" or null takes it away.
    public var setup: Nullable<String>?
    /// Archive, run in a worktree before it's removed (52 PJ1): one command line; "" or null takes it away.
    public var archive: Nullable<String>?
    /// Its commands' network (docs/spec/39). Trusting the project also opens a filtered one, not one that's off.
    public var network: ProjectNetwork?
    public init(id: String, approvalMode: ApprovalMode? = nil, removeRule: String? = nil, trust: Nullable<Bool>? = nil, linkFolder: LinkFolder? = nil, unlinkFolder: String? = nil, prEvents: PrEvents? = nil, check: Nullable<String>? = nil, setup: Nullable<String>? = nil, archive: Nullable<String>? = nil, network: ProjectNetwork? = nil) { self.id = id; self.approvalMode = approvalMode; self.removeRule = removeRule; self.trust = trust; self.linkFolder = linkFolder; self.unlinkFolder = unlinkFolder; self.prEvents = prEvents; self.check = check; self.setup = setup; self.archive = archive; self.network = network }
}

/// The params of `projects.coordinator.add`.
/// A project's coordinator (docs/spec/61), one per project: a conversation that starts threads for what you ask and
/// follows them. `remove` makes it and its threads ordinary conversations: working ones go on, queued ones go
/// (`unstarted`), and its record is deleted. `get`: that record.
/// `model`: the one it starts on; a coding agent's, or none, takes one of Piopio's own agent's.
public struct ProjectsCoordinatorAddParams: Codable, Sendable, Hashable {
    public var project: String
    public var model: ModelRef?
    public var askFirst: Bool?
    public init(project: String, model: ModelRef? = nil, askFirst: Bool? = nil) { self.project = project; self.model = model; self.askFirst = askFirst }
}

/// The result of `projects.coordinator.add`.
/// A project's coordinator (docs/spec/61), one per project: a conversation that starts threads for what you ask and
/// follows them. `remove` makes it and its threads ordinary conversations: working ones go on, queued ones go
/// (`unstarted`), and its record is deleted. `get`: that record.
public struct ProjectsCoordinatorAddResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The params of `projects.coordinator.configure`.
/// `askFirst`: a thread waits for your Start on a card instead of starting.
public struct ProjectsCoordinatorConfigureParams: Codable, Sendable, Hashable {
    public var project: String
    public var askFirst: Bool?
    public init(project: String, askFirst: Bool? = nil) { self.project = project; self.askFirst = askFirst }
}

/// The params of `projects.coordinator.get`.
public struct ProjectsCoordinatorGetParams: Codable, Sendable, Hashable {
    public var project: String
    public init(project: String) { self.project = project }
}

/// The result of `projects.coordinator.get`.
public struct ProjectsCoordinatorGetResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var askFirst: Bool
    public var requests: [CoordinatorRequest]
    public init(ref: ContainerRef, askFirst: Bool, requests: [CoordinatorRequest]) { self.ref = ref; self.askFirst = askFirst; self.requests = requests }
}

/// The params of `projects.coordinator.moveIn`.
/// Moves a conversation of the project into its coordinator, as a thread whose request is your first message there,
/// or a thread out of it, an ordinary conversation again (docs/spec/61 CO-2). The coordinator isn't woken: its next
/// turn's record says so.
public struct ProjectsCoordinatorMoveInParams: Codable, Sendable, Hashable {
    public var project: String
    public var ref: ContainerRef
    public init(project: String, ref: ContainerRef) { self.project = project; self.ref = ref }
}

/// The params of `projects.coordinator.moveOut`.
public struct ProjectsCoordinatorMoveOutParams: Codable, Sendable, Hashable {
    public var project: String
    public var ref: ContainerRef
    public init(project: String, ref: ContainerRef) { self.project = project; self.ref = ref }
}

/// The params of `projects.coordinator.remove`.
public struct ProjectsCoordinatorRemoveParams: Codable, Sendable, Hashable {
    public var project: String
    public init(project: String) { self.project = project }
}

/// The result of `projects.coordinator.remove`.
public struct ProjectsCoordinatorRemoveResult: Codable, Sendable, Hashable {
    public var unstarted: Int
    public init(unstarted: Int) { self.unstarted = unstarted }
}

/// The params of `projects.create`.
/// Adds a folder (idempotent by real path) and imports its pi sessions. `lens`: also show it there.
/// New project (18 CF4): a folder in ~/Piopio named after it, with AGENTS.md (`instructions`, what every conversation
/// there is told) and NOTES.md (what they keep for each other). Starts in Auto-edit.
public struct ProjectsCreateParams: Codable, Sendable, Hashable {
    public var name: String
    public var instructions: String?
    public init(name: String, instructions: String? = nil) { self.name = name; self.instructions = instructions }
}

/// The result of `projects.list`.
public struct ProjectsListResult: Codable, Sendable, Hashable {
    public var projects: [ProjectInfo]
    public init(projects: [ProjectInfo]) { self.projects = projects }
}

/// The params of `projects.remove`.
/// Forgets a project. Its session files stay where pi keeps them.
public struct ProjectsRemoveParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

public struct PromptResponse: Codable, Sendable, Hashable {
    public enum Decision: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case allow, always, deny
        public var description: String { rawValue }
    }
    /// Approvals. "always" also adds the prompt's rule.
    public var decision: Decision?
    /// Approvals with `sites`, allowed: the project keeps the sites as rules. Absent: this conversation only.
    public var alwaysSites: Bool?
    /// Deny: a note for the agent. Questions/inputs: the answer.
    public var text: String?
    /// Selects and questions with options: the chosen option.
    public var choice: String?
    /// Confirms.
    public var confirmed: Bool?
    /// Plans: the user's edited version, approved with decision "allow".
    public var summary: String?
    public var steps: [String]?
    public init(decision: Decision? = nil, alwaysSites: Bool? = nil, text: String? = nil, choice: String? = nil, confirmed: Bool? = nil, summary: String? = nil, steps: [String]? = nil) { self.decision = decision; self.alwaysSites = alwaysSites; self.text = text; self.choice = choice; self.confirmed = confirmed; self.summary = summary; self.steps = steps }
}

/// The params of `providers.answer`.
/// Answers a sign-in prompt (`value`), or cancels it (no value).
public struct ProviderAnswerParams: Codable, Sendable, Hashable {
    public var loginId: String
    public var promptId: String
    public var value: String?
    public init(loginId: String, promptId: String, value: String? = nil) { self.loginId = loginId; self.promptId = promptId; self.value = value }
}

/// One step of a provider sign-in (pi's AuthInteraction, docs/spec/10 §10). `prompt` waits for `providers.answer`.
public enum ProviderAuthEvent: Codable, Sendable, Hashable {
    public struct Link: Codable, Sendable, Hashable {
        public var url: String
        public var label: String?
        public init(url: String, label: String? = nil) { self.url = url; self.label = label }
    }
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case text, secret, select, manualCode = "manual_code"
        public var description: String { rawValue }
    }
    public struct Option: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var label: String
        public var description: String?
        public init(id: String, label: String, description: String? = nil) { self.id = id; self.label = label; self.description = description }
    }
    case authUrl(url: String, instructions: String? = nil)
    case deviceCode(userCode: String, verificationUri: String, expiresInSeconds: Double? = nil)
    case progress(String)
    case info(message: String, links: [Link]? = nil)
    case prompt(promptId: String, kind: Kind, message: String, placeholder: String? = nil, options: [Option]? = nil)
    case promptClosed(String)
    case done
    case failed(String)
    private enum CodingKeys: String, CodingKey { case type, url, instructions, userCode, verificationUri, expiresInSeconds, message, links, promptId, kind, placeholder, options }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .type)
        switch tag {
        case "auth_url": self = .authUrl(url: try c.decode(String.self, forKey: .url), instructions: try c.decodeIfPresent(String.self, forKey: .instructions))
        case "device_code": self = .deviceCode(userCode: try c.decode(String.self, forKey: .userCode), verificationUri: try c.decode(String.self, forKey: .verificationUri), expiresInSeconds: try c.decodeIfPresent(Double.self, forKey: .expiresInSeconds))
        case "progress": self = .progress(try c.decode(String.self, forKey: .message))
        case "info": self = .info(message: try c.decode(String.self, forKey: .message), links: try c.decodeIfPresent([Link].self, forKey: .links))
        case "prompt": self = .prompt(promptId: try c.decode(String.self, forKey: .promptId), kind: try c.decode(Kind.self, forKey: .kind), message: try c.decode(String.self, forKey: .message), placeholder: try c.decodeIfPresent(String.self, forKey: .placeholder), options: try c.decodeIfPresent([Option].self, forKey: .options))
        case "prompt_closed": self = .promptClosed(try c.decode(String.self, forKey: .promptId))
        case "done": self = .done
        case "failed": self = .failed(try c.decode(String.self, forKey: .message))
        default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "Unknown type \(tag)")
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .authUrl(let url, let instructions): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("auth_url", forKey: .type); try c.encode(url, forKey: .url); try c.encodeIfPresent(instructions, forKey: .instructions)
        case .deviceCode(let userCode, let verificationUri, let expiresInSeconds): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("device_code", forKey: .type); try c.encode(userCode, forKey: .userCode); try c.encode(verificationUri, forKey: .verificationUri); try c.encodeIfPresent(expiresInSeconds, forKey: .expiresInSeconds)
        case .progress(let message): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("progress", forKey: .type); try c.encode(message, forKey: .message)
        case .info(let message, let links): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("info", forKey: .type); try c.encode(message, forKey: .message); try c.encodeIfPresent(links, forKey: .links)
        case .prompt(let promptId, let kind, let message, let placeholder, let options): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("prompt", forKey: .type); try c.encode(promptId, forKey: .promptId); try c.encode(kind, forKey: .kind); try c.encode(message, forKey: .message); try c.encodeIfPresent(placeholder, forKey: .placeholder); try c.encodeIfPresent(options, forKey: .options)
        case .promptClosed(let promptId): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("prompt_closed", forKey: .type); try c.encode(promptId, forKey: .promptId)
        case .done: var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("done", forKey: .type)
        case .failed(let message): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("failed", forKey: .type); try c.encode(message, forKey: .message)
        }
    }
}

/// The notification of `providers.auth`.
/// The Inbox changed; `count` is what waits for you (badges). `approval` is set when an agent asks (notifications).
/// A step of a provider sign-in started with `providers.login`.
public struct ProviderAuthNotification: Codable, Sendable, Hashable {
    public var loginId: String
    public var provider: String
    public var event: ProviderAuthEvent
    public init(loginId: String, provider: String, event: ProviderAuthEvent) { self.loginId = loginId; self.provider = provider; self.event = event }
}

/// The params of `providers.setHidden`.
/// Hides or shows models of a provider in the picker.
public struct ProviderHiddenParams: Codable, Sendable, Hashable {
    public var provider: String
    public var hidden: [String]
    public init(provider: String, hidden: [String]) { self.provider = provider; self.hidden = hidden }
}

/// A model provider and how it's connected (docs/spec/10-model-providers FR1).
public struct ProviderInfo: Codable, Sendable, Hashable, Identifiable {
    public struct Method: Codable, Sendable, Hashable {
        public var type: AuthMethod
        public var label: String
        public var subscription: Bool?
        public init(type: AuthMethod, label: String, subscription: Bool? = nil) { self.type = type; self.label = label; self.subscription = subscription }
    }
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case notConnected = "not_connected", connecting, connected, needsAttention = "needs_attention"
        public var description: String { rawValue }
    }
    public struct Endpoint: Codable, Sendable, Hashable {
        public var baseUrl: String
        public var local: Bool
        public var keyless: Bool
        public var format: EndpointFormat?
        public var headers: [String: String]?
        public var contextWindow: Double?
        public init(baseUrl: String, local: Bool, keyless: Bool, format: EndpointFormat? = nil, headers: [String: String]? = nil, contextWindow: Double? = nil) { self.baseUrl = baseUrl; self.local = local; self.keyless = keyless; self.format = format; self.headers = headers; self.contextWindow = contextWindow }
    }
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case cloud, subscription, platform, custom, agent
        public var description: String { rawValue }
    }
    public struct Agent: Codable, Sendable, Hashable {
        public var path: String?
        public var version: String?
        public var signedIn: Bool
        public var install: String
        public var signIn: String
        /// How much of its plan is used, as the agent itself last said (docs/spec/67): Claude Code only. Absent when it
        /// couldn't say; empty windows on an API key, which has none.
        public var plan: AgentPlan?
        public init(path: String? = nil, version: String? = nil, signedIn: Bool, install: String, signIn: String, plan: AgentPlan? = nil) { self.path = path; self.version = version; self.signedIn = signedIn; self.install = install; self.signIn = signIn; self.plan = plan }
    }
    public var id: String
    public var name: String
    /// Ways to connect it: an API key, or signing in (OAuth); `subscription` when sign-in uses a paid plan.
    public var methods: [Method]
    public var status: Status
    public var connectedWith: AuthMethod?
    public var billing: String?
    /// Why it needs attention ("Sign-in expired").
    public var message: String?
    /// Shown first in Settings (OpenRouter, ChatGPT, OpenAI API).
    public var featured: Bool
    public var models: Int
    /// A custom endpoint added by address (LiteLLM, Ollama, LM Studio…).
    public var endpoint: Endpoint?
    /// Catalog (Add provider sheet): cloud API, subscription or cloud platform; "agent": a coding agent on this Mac (docs/spec/31).
    public var kind: Kind?
    /// A coding agent: where it is, its version, whether it's signed in, and the commands to install it and sign in.
    public var agent: Agent?
    /// The "Popular" card's one line.
    public var popular: String?
    /// Where to create a key.
    public var keyPage: String?
    /// Model families it serves ("claude", "gpt"…), for search.
    public var families: [String]?
    /// The stored key, masked ("sk-or-v1-755…a30").
    public var keyHint: String?
    /// Models you hid from the picker.
    public var hiddenModels: Int?
    /// A few model names, for the connect sheet's preview.
    public var sampleModels: [String]?
    public init(id: String, name: String, methods: [Method], status: Status, connectedWith: AuthMethod? = nil, billing: String? = nil, message: String? = nil, featured: Bool, models: Int, endpoint: Endpoint? = nil, kind: Kind? = nil, agent: Agent? = nil, popular: String? = nil, keyPage: String? = nil, families: [String]? = nil, keyHint: String? = nil, hiddenModels: Int? = nil, sampleModels: [String]? = nil) { self.id = id; self.name = name; self.methods = methods; self.status = status; self.connectedWith = connectedWith; self.billing = billing; self.message = message; self.featured = featured; self.models = models; self.endpoint = endpoint; self.kind = kind; self.agent = agent; self.popular = popular; self.keyPage = keyPage; self.families = families; self.keyHint = keyHint; self.hiddenModels = hiddenModels; self.sampleModels = sampleModels }
}

/// The params of `providers.verifyKey` and `providers.saveKey`.
public struct ProviderKeyParams: Codable, Sendable, Hashable {
    public var provider: String
    public var key: String
    public init(provider: String, key: String) { self.provider = provider; self.key = key }
}

/// The params of `providers.login`.
/// Starts connecting a provider; its steps arrive as `providers.auth` notifications with this `loginId`.
public struct ProviderLoginParams: Codable, Sendable, Hashable {
    public var provider: String
    public var method: AuthMethod
    public init(provider: String, method: AuthMethod) { self.provider = provider; self.method = method }
}

/// The result of `providers.login` and `connectors.connect`.
public struct ProviderLoginResult: Codable, Sendable, Hashable {
    public var loginId: String
    public init(loginId: String) { self.loginId = loginId }
}

/// The result of `providers.models`.
/// Every model a connected provider offers, and whether it shows in the picker.
public struct ProviderModelsResult: Codable, Sendable, Hashable {
    public struct Model: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var contextWindow: Double
        public var hidden: Bool
        public var embedding: Bool?
        public init(id: String, name: String, contextWindow: Double, hidden: Bool, embedding: Bool? = nil) { self.id = id; self.name = name; self.contextWindow = contextWindow; self.hidden = hidden; self.embedding = embedding }
    }
    public var models: [Model]
    public init(models: [Model]) { self.models = models }
}

/// The params of `providers.models` and `providers.logout`.
public struct ProviderParams: Codable, Sendable, Hashable {
    public var provider: String
    public init(provider: String) { self.provider = provider }
}

/// The result of `providers.verifyKey`.
/// Checks a key against the provider's model list without saving it. `ok: null`: can't be checked up front.
public struct ProviderVerifyResult: Codable, Sendable, Hashable {
    public var ok: Bool?
    public var message: String?
    public var models: Int?
    public init(ok: Bool?, message: String? = nil, models: Int? = nil) { self.ok = ok; self.message = message; self.models = models }
    private enum CodingKeys: String, CodingKey { case ok, message, models }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.ok, forKey: .ok)
        try c.encodeIfPresent(self.message, forKey: .message)
        try c.encodeIfPresent(self.models, forKey: .models)
    }
}

/// The result of `providers.list`.
/// Every model provider pi knows, and how each is connected (docs/spec/10 FR1).
public struct ProvidersListResult: Codable, Sendable, Hashable {
    public var providers: [ProviderInfo]
    public init(providers: [ProviderInfo]) { self.providers = providers }
}

/// The notification of `providers.plan`.
/// What a coding agent says of its plan changed (docs/spec/67): its `ProviderInfo.agent.plan` as it is now.
public struct ProvidersPlanNotification: Codable, Sendable, Hashable {
    public var provider: String
    public var plan: AgentPlan
    public init(provider: String, plan: AgentPlan) { self.provider = provider; self.plan = plan }
}

/// The params of `sessions.queue.remove` and `sessions.queue.steer`.
public struct QueueRemoveParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var queueId: String
    public init(ref: ContainerRef, queueId: String) { self.ref = ref; self.queueId = queueId }
}

public struct QueuedInput: Codable, Sendable, Hashable, Identifiable {
    public enum Mode: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case steer, followUp
        public var description: String { rawValue }
    }
    public var id: String
    public var mode: Mode
    public var text: String?
    /// A report from a side conversation, a thread or a background task, not your words: this shows in place of `text`, and it can't be edited or removed
    public var note: String?
    /// Why a message sent to go now waits for the turn to end after all (docs/spec/67 MT6, MT8): "commands go after the turn", "Codex reads it when its turn ends"
    public var waits: String?
    /// A message waiting for the turn to end that can go within it instead: Send now (`sessions.queue.steer`, docs/design/j3-ideas)
    public var now: Bool?
    public init(id: String, mode: Mode, text: String? = nil, note: String? = nil, waits: String? = nil, now: Bool? = nil) { self.id = id; self.mode = mode; self.text = text; self.note = note; self.waits = waits; self.now = now }
}

/// The params of `projects.readFile`.
/// File viewer (BR4): a file of a project or worktree. Text only; large files are cut.
public struct ReadFileParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var path: String
    public init(cwd: String, path: String) { self.cwd = cwd; self.path = path }
}

/// The result of `projects.readFile`.
/// File viewer (BR4): a file of a project or worktree. Text only; large files are cut.
public struct ReadFileResult: Codable, Sendable, Hashable {
    public var content: String
    public var size: Int
    public var truncated: Bool
    public var binary: Bool
    public init(content: String, size: Int, truncated: Bool, binary: Bool) { self.content = content; self.size = size; self.truncated = truncated; self.binary = binary }
}

/// The params of `sessions.keep`, `sessions.open`, `sessions.abort`, `sessions.continue`, `sessions.dismissInterruption`, `sessions.moveReview`, `sessions.delete`, `sessions.agentDraft`, `sessions.commands`, `sessions.tree`, `sessions.compact`, `agents.get`, `agents.conversations`, `sessions.pr.draft`, `sessions.pr.get`, `agents.runs`, `agents.memory` and `agents.files`.
public struct RefParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

public struct RefusedPerson: Codable, Sendable, Hashable {
    public var person: String
    public var name: String
    public init(person: String, name: String) { self.person = person; self.name = name }
}

public struct RefusedPlace: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public init(id: String, name: String) { self.id = id; self.name = name }
}

/// The params of `sessions.rename`.
public struct RenameParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var title: String
    public init(ref: ContainerRef, title: String) { self.ref = ref; self.title = title }
}

/// The params of `sessions.respond`.
public struct RespondParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var promptId: String
    public var response: PromptResponse
    public init(ref: ContainerRef, promptId: String, response: PromptResponse) { self.ref = ref; self.promptId = promptId; self.response = response }
}

/// The params of `sessions.restore`.
/// Build: puts files back as they were at a checkpoint (all, or `paths`). `dryRun` lists what would change.
/// A real restore first checkpoints the current state, then tells the agent what changed.
public struct RestoreParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var checkpointId: String
    public var paths: [String]?
    public var dryRun: Bool?
    public init(ref: ContainerRef, checkpointId: String, paths: [String]? = nil, dryRun: Bool? = nil) { self.ref = ref; self.checkpointId = checkpointId; self.paths = paths; self.dryRun = dryRun }
}

/// The result of `sessions.restore`.
/// Build: puts files back as they were at a checkpoint (all, or `paths`). `dryRun` lists what would change.
/// A real restore first checkpoints the current state, then tells the agent what changed.
public struct RestoreResult: Codable, Sendable, Hashable {
    public var files: [FileChange]
    public init(files: [FileChange]) { self.files = files }
}

/// What an agent's tool changed, with Undo while it can be undone (06-agents §4.2 RC1–RC2).
public struct ResultItem: Codable, Sendable, Hashable, Identifiable {
    public struct Card: Codable, Sendable, Hashable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case reminder, message, memory, event, contact, note, music, shortcut, setup, automation, file
            public var description: String { rawValue }
        }
        public var kind: Kind
        public var title: String
        public var detail: String?
        /// A reminder's: in whose time, where it runs, who it's for ("Madrid time · Runs on this Mac, while it's awake · For you").
        public var meta: String?
        /// An automation made or changed (docs/spec/27 §4): what its card shows.
        public var automation: AutomationSummary?
        public init(kind: Kind, title: String, detail: String? = nil, meta: String? = nil, automation: AutomationSummary? = nil) { self.kind = kind; self.title = title; self.detail = detail; self.meta = meta; self.automation = automation }
    }
    public struct Undo: Codable, Sendable, Hashable, Identifiable {
        public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case available, undone, failed, expired
            public var description: String { rawValue }
        }
        public var id: String
        public var status: Status
        public var until: String
        public init(id: String, status: Status, until: String) { self.id = id; self.status = status; self.until = until }
    }
    public var id: String
    public var at: String
    public var callId: String
    public var card: Card
    public var undo: Undo?
    public init(id: String, at: String, callId: String, card: Card, undo: Undo? = nil) { self.id = id; self.at = at; self.callId = callId; self.card = card; self.undo = undo }
    private enum CodingKeys: String, CodingKey { case id, at, callId, card, undo, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.callId = try c.decode(String.self, forKey: .callId)
        self.card = try c.decode(Card.self, forKey: .card)
        self.undo = try c.decodeIfPresent(Undo.self, forKey: .undo)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("result", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.callId, forKey: .callId)
        try c.encode(self.card, forKey: .card)
        try c.encodeIfPresent(self.undo, forKey: .undo)
    }
}

/// A finding of a review by an agent (docs/spec/05-build "Review by an agent").
public struct ReviewFinding: Codable, Sendable, Hashable, Identifiable {
    public enum Severity: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case bug, risk, nit
        public var description: String { rawValue }
    }
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case `open`, fixing, fixed, dismissed
        public var description: String { rawValue }
    }
    public var id: String
    public var severity: Severity
    public var file: String
    public var line: Int?
    public var title: String
    public var detail: String
    public var suggestion: String?
    /// Sent to the session to fix, or set aside.
    /// "fixed": the turn Fix started finished (a stopped or failed one puts it back to "open").
    public var state: State
    public init(id: String, severity: Severity, file: String, line: Int? = nil, title: String, detail: String, suggestion: String? = nil, state: State) { self.id = id; self.severity = severity; self.file = file; self.line = line; self.title = title; self.detail = detail; self.suggestion = suggestion; self.state = state }
}

/// The params of `sessions.reviewFinding`.
public struct ReviewFindingParams: Codable, Sendable, Hashable, Identifiable {
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case `open`, fixing, dismissed
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var id: String
    public var state: State
    public init(ref: ContainerRef, id: String, state: State) { self.ref = ref; self.id = id; self.state = state }
}

/// A review of a session's changes or a pull request, and what it found.
public struct ReviewInfo: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case running, done, failed
        public var description: String { rawValue }
    }
    /// The review's own session.
    public var reviewer: ContainerRef
    /// "This session's changes", "Branch fix-export against main", "PR #42 · Fix export".
    public var target: String
    public var status: Status
    public var summary: String?
    public var findings: [ReviewFinding]
    public var at: String
    public init(reviewer: ContainerRef, target: String, status: Status, summary: String? = nil, findings: [ReviewFinding], at: String) { self.reviewer = reviewer; self.target = target; self.status = status; self.summary = summary; self.findings = findings; self.at = at }
}

/// The params of `sessions.review`.
/// Answers a pending prompt (approval, question, confirm, select, input).
/// Asks an agent to review this session's changes, or the pull request `pr` (05-build "Review by an agent").
public struct ReviewParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var pr: Int?
    public init(ref: ContainerRef, pr: Int? = nil) { self.ref = ref; self.pr = pr }
}

/// The params of `aboutMe.undo`.
/// Takes one change back (a revision of the history).
public struct RevisionIdParams: Codable, Sendable, Hashable {
    public var revisionId: String
    public init(revisionId: String) { self.revisionId = revisionId }
}

/// The params of `sessions.rewind`.
/// Build: back to just before one of your messages (docs/design chat v3, 14b). `files` also puts the project's
/// files back as they were then; the message's text comes back for the composer. `dryRun` only says what changes.
public struct RewindParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var itemId: String
    public var files: Bool
    public var dryRun: Bool?
    public init(ref: ContainerRef, itemId: String, files: Bool, dryRun: Bool? = nil) { self.ref = ref; self.itemId = itemId; self.files = files; self.dryRun = dryRun }
}

/// The result of `sessions.rewind`.
/// Build: back to just before one of your messages (docs/design chat v3, 14b). `files` also puts the project's
/// files back as they were then; the message's text comes back for the composer. `dryRun` only says what changes.
public struct RewindResult: Codable, Sendable, Hashable {
    public var files: [FileChange]
    public var turns: Int
    public var editorText: String?
    public init(files: [FileChange], turns: Int, editorText: String? = nil) { self.files = files; self.turns = turns; self.editorText = editorText }
}

/// The params of `catalog.search`.
/// Full-text search over session titles and messages (active branches). Snippets mark matches with \u0002…\u0003.
public struct SearchParams: Codable, Sendable, Hashable {
    public var query: String
    public var limit: Int?
    public var kind: ContainerKind?
    public init(query: String, limit: Int? = nil, kind: ContainerKind? = nil) { self.query = query; self.limit = limit; self.kind = kind }
}

public struct SearchResult: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case title, user, assistant
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var title: String
    public var itemId: String?
    public var kind: Kind
    public var snippet: String
    public var at: String
    public init(ref: ContainerRef, title: String, itemId: String? = nil, kind: Kind, snippet: String, at: String) { self.ref = ref; self.title = title; self.itemId = itemId; self.kind = kind; self.snippet = snippet; self.at = at }
}

/// The result of `catalog.search`.
/// Full-text search over session titles and messages (active branches). Snippets mark matches with \u0002…\u0003.
public struct SearchResults: Codable, Sendable, Hashable {
    public var results: [SearchResult]
    public init(results: [SearchResult]) { self.results = results }
}

/// The params of `secrets.changed`.
/// The client changed a secret (e.g. a new API key): drop cached copies.
public struct SecretChangedParams: Codable, Sendable, Hashable {
    public var name: String
    public init(name: String) { self.name = name }
}

/// The params of `secrets.delete`.
public struct SecretsDeleteParams: Codable, Sendable, Hashable {
    public var name: String
    public init(name: String) { self.name = name }
}

/// The params of `secrets.get`.
public struct SecretsGetParams: Codable, Sendable, Hashable {
    public var name: String
    public var purpose: String
    public init(name: String, purpose: String) { self.name = name; self.purpose = purpose }
}

/// The result of `secrets.get`.
public struct SecretsGetResult: Codable, Sendable, Hashable {
    public var value: String?
    public init(value: String?) { self.value = value }
    private enum CodingKeys: String, CodingKey { case value }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(self.value, forKey: .value)
    }
}

/// The params of `secrets.set`.
/// Stores a secret in the client's Keychain (provider sign-ins, refreshed tokens). Only for clients offering `secrets.set`.
public struct SecretsSetParams: Codable, Sendable, Hashable {
    public var name: String
    public var value: String
    public init(name: String, value: String) { self.name = name; self.value = value }
}

/// The params of `server.private`.
/// On a server, Private only (docs/spec/33 §5): `join` the tailnet (its address), then `close` the public door; `open` again.
public struct ServerPrivateParams: Codable, Sendable, Hashable {
    public enum Step: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case join, close, `open`
        public var description: String { rawValue }
    }
    public var step: Step
    public var authKey: String?
    public init(step: Step, authKey: String? = nil) { self.step = step; self.authKey = authKey }
}

/// The result of `server.private`.
/// On a server, Private only (docs/spec/33 §5): `join` the tailnet (its address), then `close` the public door; `open` again.
public struct ServerPrivateResult: Codable, Sendable, Hashable {
    public var address: String?
    public init(address: String? = nil) { self.address = address }
}

/// The params of `server.secrets`.
/// A Piopio Server (docs/spec/33 §6.1): the Mac gives it the keys its agents use (a model provider's), at pairing and on
/// Update, so they never drift from the Mac's. Only names it may hold: a model provider's key. A null value removes one.
public struct ServerSecretsParams: Codable, Sendable, Hashable {
    public struct Secret: Codable, Sendable, Hashable {
        public var name: String
        public var value: String?
        public init(name: String, value: String?) { self.name = name; self.value = value }
        private enum CodingKeys: String, CodingKey { case name, value }
        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(self.name, forKey: .name)
            try c.encode(self.value, forKey: .value)
        }
    }
    public var secrets: [Secret]
    public init(secrets: [Secret]) { self.secrets = secrets }
}

/// The result of `server.secrets`.
/// A Piopio Server (docs/spec/33 §6.1): the Mac gives it the keys its agents use (a model provider's), at pairing and on
/// Update, so they never drift from the Mac's. Only names it may hold: a model provider's key. A null value removes one.
public struct ServerSecretsResult: Codable, Sendable, Hashable {
    public var names: [String]
    public init(names: [String]) { self.names = names }
}

/// The notification of `session.attention`.
/// A session needs you (it's waiting on a prompt) or told you something (notify_user). Sent to every client.
public struct SessionAttention: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case waiting, notify
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var title: String
    public var kind: Kind
    public var message: String
    public init(ref: ContainerRef, title: String, kind: Kind, message: String) { self.ref = ref; self.title = title; self.kind = kind; self.message = message }
}

public struct SessionCommand: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case template, skill, `extension`
        public var description: String { rawValue }
    }
    public var name: String
    public var description: String
    public var kind: Kind
    public var hint: String?
    public var source: String?
    public init(name: String, description: String, kind: Kind, hint: String? = nil, source: String? = nil) { self.name = name; self.description = description; self.kind = kind; self.hint = hint; self.source = source }
}

public enum SessionEvent: Codable, Sendable, Hashable {
    public enum PartType: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case text, thinking
        public var description: String { rawValue }
    }
    /// Appended, or inserted before the item `before` when set (checkpoints go before the change they precede).
    case itemAdded(item: TimelineItem, before: String? = nil)
    case itemDelta(itemId: String, partIndex: Int, partType: PartType, textDelta: String)
    case itemUpdated(TimelineItem)
    case itemRemoved(String)
    /// A provisional item (e.g. a streaming answer) got its durable id. Same position.
    case itemReplaced(oldId: String, item: TimelineItem)
    case state(SessionState)
    case resnapshot(Snapshot)
    /// A type this app doesn't know (a newer engine's).
    case unknown(String)
    private enum CodingKeys: String, CodingKey { case type, item, before, itemId, partIndex, partType, textDelta, oldId, state, snapshot }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .type)
        switch tag {
        case "item.added": self = .itemAdded(item: try c.decode(TimelineItem.self, forKey: .item), before: try c.decodeIfPresent(String.self, forKey: .before))
        case "item.delta": self = .itemDelta(itemId: try c.decode(String.self, forKey: .itemId), partIndex: try c.decode(Int.self, forKey: .partIndex), partType: try c.decode(PartType.self, forKey: .partType), textDelta: try c.decode(String.self, forKey: .textDelta))
        case "item.updated": self = .itemUpdated(try c.decode(TimelineItem.self, forKey: .item))
        case "item.removed": self = .itemRemoved(try c.decode(String.self, forKey: .itemId))
        case "item.replaced": self = .itemReplaced(oldId: try c.decode(String.self, forKey: .oldId), item: try c.decode(TimelineItem.self, forKey: .item))
        case "state": self = .state(try c.decode(SessionState.self, forKey: .state))
        case "resnapshot": self = .resnapshot(try c.decode(Snapshot.self, forKey: .snapshot))
        default: self = .unknown(tag)
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .itemAdded(let item, let before): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("item.added", forKey: .type); try c.encode(item, forKey: .item); try c.encodeIfPresent(before, forKey: .before)
        case .itemDelta(let itemId, let partIndex, let partType, let textDelta): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("item.delta", forKey: .type); try c.encode(itemId, forKey: .itemId); try c.encode(partIndex, forKey: .partIndex); try c.encode(partType, forKey: .partType); try c.encode(textDelta, forKey: .textDelta)
        case .itemUpdated(let item): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("item.updated", forKey: .type); try c.encode(item, forKey: .item)
        case .itemRemoved(let itemId): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("item.removed", forKey: .type); try c.encode(itemId, forKey: .itemId)
        case .itemReplaced(let oldId, let item): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("item.replaced", forKey: .type); try c.encode(oldId, forKey: .oldId); try c.encode(item, forKey: .item)
        case .state(let state): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("state", forKey: .type); try c.encode(state, forKey: .state)
        case .resnapshot(let snapshot): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("resnapshot", forKey: .type); try c.encode(snapshot, forKey: .snapshot)
        case .unknown(let tag): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode(tag, forKey: .type)
        }
    }
}

public struct SessionEventsNotification: Codable, Sendable, Hashable {
    public var subscriptionId: String
    public var seq: Int
    public var events: [SessionEvent]
    public init(subscriptionId: String, seq: Int, events: [SessionEvent]) { self.subscriptionId = subscriptionId; self.seq = seq; self.events = events }
}

/// The notification of `session.live`.
/// A conversation started, stopped or began waiting on you (`sessions.live`'s changes).
public struct SessionLiveNotification: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var status: SessionStatus
    public init(ref: ContainerRef, status: SessionStatus) { self.ref = ref; self.status = status }
}

/// The result of `sessions.moveReview`.
/// Before `sessions.moveToCloud` (docs/spec/55 §4.4): what goes and what doesn't, and for a Build session where its
/// work is pushed. Nothing moves. `busy`: it's answering, so it would move when that ends.
public struct SessionMoveReview: Codable, Sendable, Hashable {
    public struct Git: Codable, Sendable, Hashable {
        public enum Visibility: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case `public`, `private`
            public var description: String { rawValue }
        }
        public var repo: String
        /// Who can read it; absent when GitHub didn't say.
        public var visibility: Visibility?
        public var branch: String
        /// Uncommitted files that go, at most 200 (`count`: all of them).
        public var files: [String]
        public var count: Int
        /// Uncommitted files that look like secrets: they stay on this Mac.
        public var kept: [String]
        /// Files that look like secrets in commits GitHub doesn't have: pushing publishes them.
        public var committed: [String]
        public init(repo: String, visibility: Visibility? = nil, branch: String, files: [String], count: Int, kept: [String], committed: [String]) { self.repo = repo; self.visibility = visibility; self.branch = branch; self.files = files; self.count = count; self.kept = kept; self.committed = committed }
    }
    public var busy: Bool
    public var checks: [MoveCheck]
    public var git: Git?
    public init(busy: Bool, checks: [MoveCheck], git: Git? = nil) { self.busy = busy; self.checks = checks; self.git = git }
}

/// A chat or Build session on its way between a Mac and its server (docs/spec/33 PS3): its catalog entry without the
/// machine's paths, and its files (base64): its pi session, earlier parts', a chat's folder and its attachments. A
/// Build session's files go by git, on its branch; `kept` are the ones coming back that look like secrets, which don't.
public struct SessionPack: Codable, Sendable, Hashable {
    public struct File: Codable, Sendable, Hashable {
        public enum Role: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case session, segment, folder, attachment, kept
            public var description: String { rawValue }
        }
        public var role: Role
        public var name: String
        public var index: Int?
        public var data: String
        public init(role: Role, name: String, index: Int? = nil, data: String) { self.role = role; self.name = name; self.index = index; self.data = data }
    }
    public var entry: [String: JSONValue]
    public var files: [File]
    public init(entry: [String: JSONValue], files: [File]) { self.entry = entry; self.files = files }
}

/// A project session's profile (04-chat P2): "build" (coding tools) or "chat" (a knowledge assistant: no bash, web tools).
public enum SessionProfile: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case build, chat
    public var description: String { rawValue }
}

public struct SessionState: Codable, Sendable, Hashable {
    public struct Tools: Codable, Sendable, Hashable {
        public var web: Bool
        public init(web: Bool) { self.web = web }
    }
    public struct Handoff: Codable, Sendable, Hashable {
        public var from: ModelRef
        public init(from: ModelRef) { self.from = from }
    }
    public struct AgentSandbox: Codable, Sendable, Hashable {
        public var on: Bool
        public var by: String
        public init(on: Bool, by: String) { self.on = on; self.by = by }
    }
    public struct Context: Codable, Sendable, Hashable {
        public struct Breakdown: Codable, Sendable, Hashable {
            public enum Source: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
                case request, session
                public var description: String { rawValue }
            }
            public struct Group: Codable, Sendable, Hashable {
                public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
                    case instructions, tools, conversation, toolUse, attachments, summaries
                    public var description: String { rawValue }
                }
                public struct Part: Codable, Sendable, Hashable {
                    public var label: String
                    public var tokens: Double
                    public init(label: String, tokens: Double) { self.label = label; self.tokens = tokens }
                }
                public var kind: Kind
                public var tokens: Double
                public var parts: [Part]
                public init(kind: Kind, tokens: Double, parts: [Part]) { self.kind = kind; self.tokens = tokens; self.parts = parts }
            }
            public var source: Source
            public var groups: [Group]
            public init(source: Source, groups: [Group]) { self.source = source; self.groups = groups }
        }
        public var tokens: Double?
        public var window: Double
        public var breakdown: Breakdown?
        public init(tokens: Double?, window: Double, breakdown: Breakdown? = nil) { self.tokens = tokens; self.window = window; self.breakdown = breakdown }
        private enum CodingKeys: String, CodingKey { case tokens, window, breakdown }
        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(self.tokens, forKey: .tokens)
            try c.encode(self.window, forKey: .window)
            try c.encodeIfPresent(self.breakdown, forKey: .breakdown)
        }
    }
    public var status: SessionStatus
    public var queue: [QueuedInput]
    public var model: ModelRef?
    public var thinking: String?
    /// Optional tool sets enabled for this session.
    public var tools: Tools?
    public var usage: Usage
    /// Build: approval mode and what the session is waiting on you for.
    public var approvalMode: ApprovalMode?
    public var prompts: [PendingPrompt]?
    /// Build: the agent's current checklist, and whether plan mode is on.
    public var todos: [Todo]?
    public var planMode: Bool?
    /// The conversation just changed who runs it (docs/spec/31 CA7) and hasn't sent anything since: who ran it before, for
    /// the composer's Undo.
    public var handoff: Handoff?
    /// Build: commands the agent left running (docs/spec/05-build §9 TM4).
    public var processes: [BackgroundProcess]?
    /// A conversation on a coding agent (docs/spec/31 CA13): whether the agent's own sandbox guards its commands and
    /// edits now, and whose it is ("Claude Code"), for the toolbar.
    public var agentSandbox: AgentSandbox?
    /// How full the model's context is (Build). `tokens` is null right after a compaction.
    public var context: Context?
    public init(status: SessionStatus, queue: [QueuedInput], model: ModelRef? = nil, thinking: String? = nil, tools: Tools? = nil, usage: Usage, approvalMode: ApprovalMode? = nil, prompts: [PendingPrompt]? = nil, todos: [Todo]? = nil, planMode: Bool? = nil, handoff: Handoff? = nil, processes: [BackgroundProcess]? = nil, agentSandbox: AgentSandbox? = nil, context: Context? = nil) { self.status = status; self.queue = queue; self.model = model; self.thinking = thinking; self.tools = tools; self.usage = usage; self.approvalMode = approvalMode; self.prompts = prompts; self.todos = todos; self.planMode = planMode; self.handoff = handoff; self.processes = processes; self.agentSandbox = agentSandbox; self.context = context }
}

public enum SessionStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case idle, running, waitingApproval = "waiting_approval", error
    public var description: String { rawValue }
}

public struct SessionSummary: Codable, Sendable, Hashable {
    public enum Location: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case cloud
        public var description: String { rawValue }
    }
    public struct Temporary: Codable, Sendable, Hashable {
        public var expiresAt: String
        public init(expiresAt: String) { self.expiresAt = expiresAt }
    }
    public struct StartedBy: Codable, Sendable, Hashable {
        public var client: String
        public var grantId: String
        public var access: OutsideAccess
        public init(client: String, grantId: String, access: OutsideAccess) { self.client = client; self.grantId = grantId; self.access = access }
    }
    public struct Factory: Codable, Sendable, Hashable {
        public var factory: String
        public var job: String
        public var station: String
        public init(factory: String, job: String, station: String) { self.factory = factory; self.job = job; self.station = station }
    }
    public struct AdoptedWorktree: Codable, Sendable, Hashable {
        public var from: String
        public var at: String
        public init(from: String, at: String) { self.from = from; self.at = at }
    }
    public struct Parent: Codable, Sendable, Hashable, Identifiable {
        public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case queued, working, done, failed, stopped
            public var description: String { rawValue }
        }
        public var id: String
        public var callId: String
        public var state: State?
        public var line: String?
        /// When its latest turn started (docs/spec/37)
        public var startedAt: String?
        /// When its latest turn ended
        public var endedAt: String?
        /// What the subagent has cost so far
        public var costUsd: Double?
        /// While queued: what it will be told when it starts
        public var brief: String?
        /// The Watchdog's note while it looks stuck or repeats itself
        public var alert: String?
        /// A custom subagent's name, when the task went to one (roadmap PAR12), or the coding agent's (Claude Code, docs/spec/31 CA14)
        public var agent: String?
        /// A task that changes files in its own worktree (docs/spec/60 HW7): how many it has changed, as of its latest turn
        public var files: Int?
        public init(id: String, callId: String, state: State? = nil, line: String? = nil, startedAt: String? = nil, endedAt: String? = nil, costUsd: Double? = nil, brief: String? = nil, alert: String? = nil, agent: String? = nil, files: Int? = nil) { self.id = id; self.callId = callId; self.state = state; self.line = line; self.startedAt = startedAt; self.endedAt = endedAt; self.costUsd = costUsd; self.brief = brief; self.alert = alert; self.agent = agent; self.files = files }
    }
    public struct Helper: Codable, Sendable, Hashable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case build, review
            public var description: String { rawValue }
        }
        public var project: String
        public var kind: Kind
        public var taskId: String
        public init(project: String, kind: Kind, taskId: String) { self.project = project; self.kind = kind; self.taskId = taskId }
    }
    public struct Side: Codable, Sendable, Hashable {
        public enum How: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case asked, manual, offered, proposed, handoff, coordinator
            public var description: String { rawValue }
        }
        public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case queued, working, needsYou = "needs_you", done, failed, stopped
            public var description: String { rawValue }
        }
        public var parent: SessionSummary.Link
        public var how: How
        public var state: State
        public var line: String?
        /// A coordinator's thread that isn't working: how many files differ on its branch, not merged yet (docs/spec/61 §5.9)
        public var files: Int?
        /// Those files, relative to the project, at most 100: a link to one opens this change
        public var paths: [String]?
        /// The coordinator says it checked that work, and how
        public var checked: String?
        /// A coordinator's thread still queued: what it will be asked
        public var brief: String?
        /// What it had cost when its latest turn ended: its coordinator's cost line adds its threads' (docs/spec/61 §6)
        public var costUsd: Double?
        /// The tool call that started it (side_start, side_handoff, an offer's or a proposal's), for its line in the parent's transcript
        public var from: String?
        public init(parent: SessionSummary.Link, how: How, state: State, line: String? = nil, files: Int? = nil, paths: [String]? = nil, checked: String? = nil, brief: String? = nil, costUsd: Double? = nil, from: String? = nil) { self.parent = parent; self.how = how; self.state = state; self.line = line; self.files = files; self.paths = paths; self.checked = checked; self.brief = brief; self.costUsd = costUsd; self.from = from }
    }
    public struct Link: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public init(id: String, title: String) { self.id = id; self.title = title }
    }
    public struct SideProposal: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public var why: String
        public var project: String?
        public var expiresAt: String
        public init(id: String, title: String, why: String, project: String? = nil, expiresAt: String) { self.id = id; self.title = title; self.why = why; self.project = project; self.expiresAt = expiresAt }
    }
    public struct PR: Codable, Sendable, Hashable {
        public var repo: String
        public var number: Int
        public var url: String
        public var title: String
        public var head: String
        public var base: String
        public var state: PrState
        public var checks: PrChecks?
        public init(repo: String, number: Int, url: String, title: String, head: String, base: String, state: PrState, checks: PrChecks? = nil) { self.repo = repo; self.number = number; self.url = url; self.title = title; self.head = head; self.base = base; self.state = state; self.checks = checks }
    }
    /// It's on its way to your cloud, or a move there failed.
    public var move: CloudMove?
    /// A turn the last stop cut (docs/spec/58): the conversation is Interrupted.
    public var interrupted: Interruption?
    /// Where it runs when it isn't this Mac: on your server (docs/spec/33 PS3), which the Mac's engine relays to.
    public var location: Location?
    /// A temporary chat (docs/spec/14 M4): when it's deleted, 24 hours after its last message, unless kept.
    public var temporary: Temporary?
    /// Started by an outside agent (docs/spec/41 §7): the sidebar says "from <client>", the transcript its level.
    public var startedBy: StartedBy?
    /// Its /learn cards (docs/spec/14 M5), by tool call: "pending" until answered, "later" once you wrote again without
    /// answering (or chose Not now), "saved" (and where), "dismissed".
    public var learned: [String: LearnState]?
    /// A conversation about an app (docs/spec/35 §15): the app's file.
    public var app: String?
    /// A factory job's station (docs/spec/56 §5.1): reached from its job's page, not from your lists.
    public var factory: Factory?
    public var ref: ContainerRef
    public var title: String
    public var createdAt: String
    public var updatedAt: String
    public var cwd: String?
    public var model: ModelRef?
    /// Build: the project folder (differs from `cwd` for worktree sessions).
    public var projectPath: String?
    /// Build: the latest review by an agent of this session's changes (or, for a review of a pull request, its own).
    public var review: ReviewInfo?
    public var worktree: WorktreeInfo?
    /// Its agent made the worktree it now follows, from its own terminal (docs/design/j3-ideas): where it was before,
    /// until you keep it or go back there (`sessions.worktree.adopted`).
    public var adoptedWorktree: AdoptedWorktree?
    /// Project sessions: the profile they were created with (04-chat P2).
    public var profile: SessionProfile?
    /// A subagent's session: the parent session and the `task` call that started it; its state (queued while 3 others
    /// of its parent run, docs/spec/17 §3) and, while it works, a line on what it's doing.
    public var parent: Parent?
    /// A helper's session, from when projects had a board (docs/spec/26, removed 2026-12-25). None are made now; old ones stay out of your lists.
    public var helper: Helper?
    /// A side conversation (docs/spec/24): the conversation it was started from, how (asked in words, or by hand with
    /// /side), its state (queued while 4 others of its parent run), and while it works, a line on what it's doing.
    public var side: Side?
    /// Side conversations Piopio proposed from here (docs/spec/24 §3): each a card you may start, until it expires.
    public var sideProposals: [SideProposal]?
    /// Its pull request (docs/spec/05-build G6–G7): the conversation that created it owns it.
    public var pr: PR?
    /// A chat continued in a project folder (18 §5): the new conversation, and in it, where it came from.
    public var continuedIn: Link?
    public var continuedFrom: Link?
    /// Agents. Refs to a person's conversation carry `conversationId: "person:<contactId>"`.
    public var agent: AgentInfo?
    /// Threads and sessions: next messages the utility model suggests after the latest answer (until you write).
    public var followUps: [String]?
    /// Tools turned off in this conversation only (docs/design/session-panel, step 3): "connector:<id>" for a connected
    /// app, "mcp:<server>" for an MCP server. Settings decides what's on; this can only take things away.
    public var toolsOff: [String]?
    public init(move: CloudMove? = nil, interrupted: Interruption? = nil, location: Location? = nil, temporary: Temporary? = nil, startedBy: StartedBy? = nil, learned: [String: LearnState]? = nil, app: String? = nil, factory: Factory? = nil, ref: ContainerRef, title: String, createdAt: String, updatedAt: String, cwd: String? = nil, model: ModelRef? = nil, projectPath: String? = nil, review: ReviewInfo? = nil, worktree: WorktreeInfo? = nil, adoptedWorktree: AdoptedWorktree? = nil, profile: SessionProfile? = nil, parent: Parent? = nil, helper: Helper? = nil, side: Side? = nil, sideProposals: [SideProposal]? = nil, pr: PR? = nil, continuedIn: Link? = nil, continuedFrom: Link? = nil, agent: AgentInfo? = nil, followUps: [String]? = nil, toolsOff: [String]? = nil) { self.move = move; self.interrupted = interrupted; self.location = location; self.temporary = temporary; self.startedBy = startedBy; self.learned = learned; self.app = app; self.factory = factory; self.ref = ref; self.title = title; self.createdAt = createdAt; self.updatedAt = updatedAt; self.cwd = cwd; self.model = model; self.projectPath = projectPath; self.review = review; self.worktree = worktree; self.adoptedWorktree = adoptedWorktree; self.profile = profile; self.parent = parent; self.helper = helper; self.side = side; self.sideProposals = sideProposals; self.pr = pr; self.continuedIn = continuedIn; self.continuedFrom = continuedFrom; self.agent = agent; self.followUps = followUps; self.toolsOff = toolsOff }
}

/// The params of `sessions.adoptBuild`.
/// On a server: a Build session a Mac moves here (docs/spec/33 PS3): its pack, and the GitHub repository and branch
/// the Mac pushed its work to. The server fetches it into a worktree of its own, with its own GitHub sign-in.
public struct SessionsAdoptBuildParams: Codable, Sendable, Hashable {
    public var pack: SessionPack
    public var repo: String
    public var branch: String
    public var base: String
    public init(pack: SessionPack, repo: String, branch: String, base: String) { self.pack = pack; self.repo = repo; self.branch = branch; self.base = base }
}

/// The result of `sessions.adoptBuild`.
/// On a server: a Build session a Mac moves here (docs/spec/33 PS3): its pack, and the GitHub repository and branch
/// the Mac pushed its work to. The server fetches it into a worktree of its own, with its own GitHub sign-in.
public struct SessionsAdoptBuildResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The params of `sessions.adopt`.
/// On a server: takes in a chat a Mac moves here (its pack, from `sessions.moveToCloud`).
public struct SessionsAdoptParams: Codable, Sendable, Hashable {
    public var pack: SessionPack
    public init(pack: SessionPack) { self.pack = pack }
}

/// The result of `sessions.adopt`.
/// On a server: takes in a chat a Mac moves here (its pack, from `sessions.moveToCloud`).
public struct SessionsAdoptResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The params of `sessions.cancelMove`.
/// Takes back a move that waits for the answer to end, or dismisses one that failed.
public struct SessionsCancelMoveParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The params of `sessions.fromIssue`.
/// Work on an issue (roadmap PAR7): a Build conversation in a worktree of the project, on `issue/<number>-<title>`,
/// whose first message is the issue with its comments, framed as text from outside. Its pull request says "Fixes #n".
public struct SessionsFromIssueParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var number: Int
    public init(cwd: String, number: Int) { self.cwd = cwd; self.number = number }
}

/// The result of `sessions.fromIssue`.
/// Work on an issue (roadmap PAR7): a Build conversation in a worktree of the project, on `issue/<number>-<title>`,
/// whose first message is the issue with its comments, framed as text from outside. Its pull request says "Fixes #n".
public struct SessionsFromIssueResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The result of `sessions.live`.
/// What each conversation is doing now, for a list that shows it without opening them; the idle ones aren't here.
public struct SessionsLiveResult: Codable, Sendable, Hashable {
    public struct Live: Codable, Sendable, Hashable {
        public var ref: ContainerRef
        public var status: SessionStatus
        public init(ref: ContainerRef, status: SessionStatus) { self.ref = ref; self.status = status }
    }
    public var live: [Live]
    public init(live: [Live]) { self.live = live }
}

/// The params of `sessions.moveToCloud`.
/// Moves a chat or Build session to your server (docs/spec/33 PS3): its history and attachments go there (a chat's
/// folder too; a Build session's work by git, pushed to its branch on GitHub), and this Mac relays to it from then on
/// (`location: "cloud"`). Refused for what only runs here (a coding agent, an app, a temporary chat), and while it
/// runs, unless `whenIdle`: then it answers at once and moves when the answer ends (`SessionSummary.move`). `next` is
/// sent to it there. Changed files that look like secrets never go to GitHub; ones already in a commit that isn't
/// there yet refuse the move (`SECRETS`) unless each is in `pushSecrets`.
public struct SessionsMoveToCloudParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var next: String?
    public var whenIdle: Bool?
    public var pushSecrets: [String]?
    public init(ref: ContainerRef, next: String? = nil, whenIdle: Bool? = nil, pushSecrets: [String]? = nil) { self.ref = ref; self.next = next; self.whenIdle = whenIdle; self.pushSecrets = pushSecrets }
}

/// The params of `sessions.moveToMac`.
/// Brings a chat or Build session back from your server, with what it did there (a Build session's in a worktree). Refused while it runs, and (`SECRETS`) when a commit made there has a file that looks like a secret, unless `pushCommitted`.
public struct SessionsMoveToMacParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var pushCommitted: Bool?
    public init(ref: ContainerRef, pushCommitted: Bool? = nil) { self.ref = ref; self.pushCommitted = pushCommitted }
}

/// The params of `sessions.pack`.
/// On a server: a chat or Build session packed to go back to the Mac (it stays here until `sessions.retire`). A Build
/// session's work is pushed to its branch first (`git`).
public struct SessionsPackParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var pushCommitted: Bool?
    public init(ref: ContainerRef, pushCommitted: Bool? = nil) { self.ref = ref; self.pushCommitted = pushCommitted }
}

/// The result of `sessions.pack`.
/// On a server: a chat or Build session packed to go back to the Mac (it stays here until `sessions.retire`). A Build
/// session's work is pushed to its branch first (`git`).
public struct SessionsPackResult: Codable, Sendable, Hashable {
    public struct Git: Codable, Sendable, Hashable {
        public var repo: String
        public var branch: String
        public var base: String
        public init(repo: String, branch: String, base: String) { self.repo = repo; self.branch = branch; self.base = base }
    }
    public var pack: SessionPack
    public var git: Git?
    public init(pack: SessionPack, git: Git? = nil) { self.pack = pack; self.git = git }
}

/// The result of `sessions.processStop`.
public struct SessionsProcessStopResult: Codable, Sendable, Hashable {
    public var process: BackgroundProcess
    public init(process: BackgroundProcess) { self.process = process }
}

/// The params of `sessions.retire`.
/// On a server: forgets a chat that went back to the Mac, with its files.
public struct SessionsRetireParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public init(ref: ContainerRef) { self.ref = ref }
}

/// The params of `sessions.side.resolve`.
/// A coordinator's thread that failed, stopped halfway or hasn't started (docs/spec/61 §5.9): `continue` goes on from
/// where it was, and its report reaches the coordinator; `leave` stops asking you about it, or keeps it from starting.
public struct SessionsSideResolveParams: Codable, Sendable, Hashable {
    public enum Action: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case `continue`, leave
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var action: Action
    public init(ref: ContainerRef, action: Action) { self.ref = ref; self.action = action }
}

/// The params of `sessions.startFromRepo`.
/// On a server: a new Build session in its clone of `repo` (cloned the first time), as `sessions.startOnCloud` asks.
public struct SessionsStartFromRepoParams: Codable, Sendable, Hashable {
    public var repo: String
    public var base: String?
    public var title: String?
    public var model: ModelRef?
    public var thinking: String?
    public var approvalMode: ApprovalMode?
    public var planMode: Bool?
    public init(repo: String, base: String? = nil, title: String? = nil, model: ModelRef? = nil, thinking: String? = nil, approvalMode: ApprovalMode? = nil, planMode: Bool? = nil) { self.repo = repo; self.base = base; self.title = title; self.model = model; self.thinking = thinking; self.approvalMode = approvalMode; self.planMode = planMode }
}

/// The result of `sessions.startFromRepo`.
/// On a server: a new Build session in its clone of `repo` (cloned the first time), as `sessions.startOnCloud` asks.
public struct SessionsStartFromRepoResult: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var branch: String
    public var base: String
    public init(ref: ContainerRef, branch: String, base: String) { self.ref = ref; self.branch = branch; self.base = base }
}

/// The params of `sessions.startOnCloud`.
/// Starts a Build session on your server from a project's GitHub repository (roadmap PAR10): at its branch on GitHub
/// (`base`, default the repository's default branch), on a new branch of its own there, with nothing pushed from this
/// Mac. It stays under the project here (`location: "cloud"`) and comes back with `sessions.moveToMac`.
public struct SessionsStartOnCloudParams: Codable, Sendable, Hashable {
    public var project: String
    public var base: String?
    public var title: String?
    public var model: ModelRef?
    public var thinking: String?
    public var approvalMode: ApprovalMode?
    public var planMode: Bool?
    public init(project: String, base: String? = nil, title: String? = nil, model: ModelRef? = nil, thinking: String? = nil, approvalMode: ApprovalMode? = nil, planMode: Bool? = nil) { self.project = project; self.base = base; self.title = title; self.model = model; self.thinking = thinking; self.approvalMode = approvalMode; self.planMode = planMode }
}

/// The params of `browser.setSite`.
/// Sets a site's level; "ask" removes it from both lists (the default: acting asks per conversation).
public struct SetSiteParams: Codable, Sendable, Hashable {
    public enum Level: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case allowed, blocked, ask
        public var description: String { rawValue }
    }
    public var site: String
    public var level: Level
    public init(site: String, level: Level) { self.site = site; self.level = level }
}

/// The params of `settings.set`.
public struct SettingsPatch: Codable, Sendable, Hashable {
    public struct Experimental: Codable, Sendable, Hashable {
        public var factories: Bool?
        public init(factories: Bool? = nil) { self.factories = factories }
    }
    public struct Models: Codable, Sendable, Hashable {
        public enum Images: Codable, Sendable, Hashable {
            case off
            case modelRef(ModelRef)
            public init(from decoder: Decoder) throws {
                if let text = try? decoder.singleValueContainer().decode(String.self) {
                    switch text {
                    case "off": self = .off; return
                    default: throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Unknown value \(text)"))
                    }
                }
                self = .modelRef(try ModelRef(from: decoder))
            }
            public func encode(to encoder: Encoder) throws {
                switch self {
                case .off: var c = encoder.singleValueContainer(); try c.encode("off")
                case .modelRef(let v): try v.encode(to: encoder)
                }
            }
        }
        public var utility: UtilityChoice?
        public var images: Images?
        public var next: [ModelRef]?
        public var askBeforeCredits: Bool?
        public var automations: ModelRef?
        public init(utility: UtilityChoice? = nil, images: Images? = nil, next: [ModelRef]? = nil, askBeforeCredits: Bool? = nil, automations: ModelRef? = nil) { self.utility = utility; self.images = images; self.next = next; self.askBeforeCredits = askBeforeCredits; self.automations = automations }
    }
    public struct Build: Codable, Sendable, Hashable {
        public var sandbox: Bool?
        public var autoReview: Bool?
        public init(sandbox: Bool? = nil, autoReview: Bool? = nil) { self.sandbox = sandbox; self.autoReview = autoReview }
    }
    public struct Chat: Codable, Sendable, Hashable {
        public var mcp: Bool?
        public var mcpServers: [String]?
        public var followUps: Bool?
        public var sideOnUnrelated: SideOnUnrelated?
        public var sidePropose: Bool?
        public var sideWake: Bool?
        public init(mcp: Bool? = nil, mcpServers: [String]? = nil, followUps: Bool? = nil, sideOnUnrelated: SideOnUnrelated? = nil, sidePropose: Bool? = nil, sideWake: Bool? = nil) { self.mcp = mcp; self.mcpServers = mcpServers; self.followUps = followUps; self.sideOnUnrelated = sideOnUnrelated; self.sidePropose = sidePropose; self.sideWake = sideWake }
    }
    public struct AboutMe: Codable, Sendable, Hashable {
        public var enabled: Bool?
        public var capture: Bool?
        public var inThreads: Bool?
        public var inAgents: Bool?
        public var provider: String?
        public init(enabled: Bool? = nil, capture: Bool? = nil, inThreads: Bool? = nil, inAgents: Bool? = nil, provider: String? = nil) { self.enabled = enabled; self.capture = capture; self.inThreads = inThreads; self.inAgents = inAgents; self.provider = provider }
    }
    public struct Memory: Codable, Sendable, Hashable {
        public struct Embeddings: Codable, Sendable, Hashable {
            public var baseUrl: String
            public var model: String
            public var dims: Double
            public var provider: String?
            public init(baseUrl: String, model: String, dims: Double, provider: String? = nil) { self.baseUrl = baseUrl; self.model = model; self.dims = dims; self.provider = provider }
        }
        public var providers: [McpMemoryProvider]?
        public var semantic: Bool?
        public var localOnly: Bool?
        public var pastChats: Bool?
        public var embeddings: Embeddings?
        public init(providers: [McpMemoryProvider]? = nil, semantic: Bool? = nil, localOnly: Bool? = nil, pastChats: Bool? = nil, embeddings: Embeddings? = nil) { self.providers = providers; self.semantic = semantic; self.localOnly = localOnly; self.pastChats = pastChats; self.embeddings = embeddings }
    }
    public var experimental: Experimental?
    public var afterRestart: AfterRestart?
    public var models: Models?
    public var build: Build?
    public var chat: Chat?
    public var aboutMe: AboutMe?
    public var memory: Memory?
    public init(experimental: Experimental? = nil, afterRestart: AfterRestart? = nil, models: Models? = nil, build: Build? = nil, chat: Chat? = nil, aboutMe: AboutMe? = nil, memory: Memory? = nil) { self.experimental = experimental; self.afterRestart = afterRestart; self.models = models; self.build = build; self.chat = chat; self.aboutMe = aboutMe; self.memory = memory }
}

/// Overview › Setup (34 §6): a node of the map.
public struct SetupNode: Codable, Sendable, Hashable, Identifiable {
    public enum Column: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case you, piopio, uses
        public var description: String { rawValue }
    }
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case device, channel, place, provider, codingAgent = "coding_agent", connector, mcp, memory
        public var description: String { rawValue }
    }
    public enum State: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case ok, needsYou = "needs_you", unused, off
        public var description: String { rawValue }
    }
    public struct Open: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case agent, settings, automation, project, overview
            public var description: String { rawValue }
        }
        public var kind: Kind
        public var id: String?
        public var pane: String?
        public init(kind: Kind, id: String? = nil, pane: String? = nil) { self.kind = kind; self.id = id; self.pane = pane }
    }
    public struct Agent: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var avatar: String?
        public var state: SetupNode.State
        public var reason: String?
        public init(id: String, name: String, avatar: String? = nil, state: SetupNode.State, reason: String? = nil) { self.id = id; self.name = name; self.avatar = avatar; self.state = state; self.reason = reason }
    }
    public var id: String
    public var column: Column
    public var kind: Kind
    public var name: String
    /// One line of what matters: "3 agents · 4 automations", "first · Sonnet 5.5".
    public var line: String
    /// needs_you: the blue dot, and `reason` says why · unused: dashed (a cleanup candidate) · off.
    public var state: State
    public var reason: String?
    /// What a click opens.
    public var `open`: Open?
    /// Agents that live on this place (a place's own list, drawn inside it).
    public var agents: [Agent]?
    public init(id: String, column: Column, kind: Kind, name: String, line: String, state: State, reason: String? = nil, open: Open? = nil, agents: [Agent]? = nil) { self.id = id; self.column = column; self.kind = kind; self.name = name; self.line = line; self.state = state; self.reason = reason; self.`open` = `open`; self.agents = agents }
}

public struct SetupResult: Codable, Sendable, Hashable {
    public struct Edge: Codable, Sendable, Hashable {
        public var from: String
        public var to: String
        public init(from: String, to: String) { self.from = from; self.to = to }
    }
    public struct Row: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case agent, automation
            public var description: String { rawValue }
        }
        public enum RunsOn: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case mac, cloud
            public var description: String { rawValue }
        }
        public var kind: Kind
        public var id: String
        public var name: String
        public var runsOn: RunsOn
        public var model: String?
        /// "Telegram", "its chat", "a conversation", "quietly".
        public var reachesYouIn: String
        public var nextRun: String?
        public var monthUsd: Double
        public var paused: Bool?
        public init(kind: Kind, id: String, name: String, runsOn: RunsOn, model: String? = nil, reachesYouIn: String, nextRun: String? = nil, monthUsd: Double, paused: Bool? = nil) { self.kind = kind; self.id = id; self.name = name; self.runsOn = runsOn; self.model = model; self.reachesYouIn = reachesYouIn; self.nextRun = nextRun; self.monthUsd = monthUsd; self.paused = paused }
    }
    public var nodes: [SetupNode]
    /// From → to by node id, or "agent:<id>" for an agent inside a place.
    public var edges: [Edge]
    /// What runs where (34 §6.2).
    public var rows: [Row]
    public init(nodes: [SetupNode], edges: [Edge], rows: [Row]) { self.nodes = nodes; self.edges = edges; self.rows = rows }
}

/// Side conversations (docs/spec/24 §6): when you bring up something unrelated, ask (default), start one, or do nothing.
public enum SideOnUnrelated: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case ask, start, off
    public var description: String { rawValue }
}

/// A skill pi loads (backlog D9): where it lives, and whether Piopio may change it.
public struct SkillInfo: Codable, Sendable, Hashable {
    public enum Where: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case yours, project, package
        public var description: String { rawValue }
    }
    public var name: String
    public var description: String
    /// Its SKILL.md.
    public var path: String
    /// yours: ~/.pi/agent/skills or ~/.agents/skills; project: a project's .pi/skills or .agents/skills; package: a pi package's.
    public var `where`: Where
    /// Only through /skill:name (`disable-model-invocation`).
    public var manual: Bool
    public var editable: Bool
    /// package: its folder, as Settings › Extensions names it.
    public var source: String?
    public init(name: String, description: String, path: String, where: Where, manual: Bool, editable: Bool, source: String? = nil) { self.name = name; self.description = description; self.path = path; self.`where` = `where`; self.manual = manual; self.editable = editable; self.source = source }
}

/// The params of `skills.get`.
public struct SkillPathParams: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The result of `skills.get`.
public struct SkillResult: Codable, Sendable, Hashable {
    public var info: SkillInfo
    public var body: String
    public init(info: SkillInfo, body: String) { self.info = info; self.body = body }
}

/// The params of `skills.save`.
/// A new skill (no `path`) or a change to one of yours (`path`: its SKILL.md; a new name renames its folder).
public struct SkillSaveParams: Codable, Sendable, Hashable {
    public var path: String?
    public var project: String?
    public var name: String
    public var description: String
    public var body: String
    public var manual: Bool?
    public init(path: String? = nil, project: String? = nil, name: String, description: String, body: String, manual: Bool? = nil) { self.path = path; self.project = project; self.name = name; self.description = description; self.body = body; self.manual = manual }
}

/// The result of `skills.save`.
/// A new skill (no `path`) or a change to one of yours (`path`: its SKILL.md; a new name renames its folder).
public struct SkillSaveResult: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The params of `skills.delete`.
/// Moves one of your skills' folder to the Trash; `undo` brings it back (`trash.restore`).
public struct SkillsDeleteParams: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The params of `skills.list`.
/// Skills (backlog D9, PAR12): yours (every project), a project's, and packages' (read-only).
public struct SkillsListParams: Codable, Sendable, Hashable {
    public var project: String?
    public init(project: String? = nil) { self.project = project }
}

/// The result of `skills.list`.
/// Skills (backlog D9, PAR12): yours (every project), a project's, and packages' (read-only).
public struct SkillsResult: Codable, Sendable, Hashable {
    public var skills: [SkillInfo]
    public init(skills: [SkillInfo]) { self.skills = skills }
}

public struct SlackWorkspace: Codable, Sendable, Hashable {
    public var team: String
    public var workspace: String
    public var `as`: String
    public init(team: String, workspace: String, as: String) { self.team = team; self.workspace = workspace; self.`as` = `as` }
}

public struct Snapshot: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var items: [TimelineItem]
    public var state: SessionState
    public init(ref: ContainerRef, items: [TimelineItem], state: SessionState) { self.ref = ref; self.items = items; self.state = state }
}

public struct SpendDay: Codable, Sendable, Hashable {
    public struct Top: Codable, Sendable, Hashable {
        public var label: String
        public var usd: Double
        public init(label: String, usd: Double) { self.label = label; self.usd = usd }
    }
    /// "2026-11-23", or "2026-11" on 12 months.
    public var day: String
    public var macUsd: Double
    public var cloudUsd: Double
    public var calls: Int
    /// Requests that day with no price.
    public var unknownCalls: Int
    /// That day's top three spenders (the What grouping).
    public var top: [Top]
    public init(day: String, macUsd: Double, cloudUsd: Double, calls: Int, unknownCalls: Int, top: [Top]) { self.day = day; self.macUsd = macUsd; self.cloudUsd = cloudUsd; self.calls = calls; self.unknownCalls = unknownCalls; self.top = top }
}

/// The result of `stats.export`.
/// The ledger for a range as CSV, one row per request (34 §8.3). Refs and numbers only.
public struct SpendExport: Codable, Sendable, Hashable {
    public var csv: String
    public var rows: Int
    public init(csv: String, rows: Int) { self.csv = csv; self.rows = rows }
}

/// The params of `stats.export`.
/// The ledger for a range as CSV, one row per request (34 §8.3). Refs and numbers only.
public struct SpendExportParams: Codable, Sendable, Hashable {
    public var range: SpendRange
    public init(range: SpendRange) { self.range = range }
}

public struct SpendFilter: Codable, Sendable, Hashable {
    public var agent: String?
    public var automation: String?
    public var place: String?
    public init(agent: String? = nil, automation: String? = nil, place: String? = nil) { self.agent = agent; self.automation = automation; self.place = place }
}

public struct SpendGroup: Codable, Sendable, Hashable, Identifiable {
    /// Stable within a grouping: "conversations", "build", "piopio", "agent:<id>", "automation:<id>", a model, a provider, a project path, a place.
    public var id: String
    public var label: String
    /// Known USD (unknown prices excluded and counted in `unknownCalls`).
    public var usd: Double
    public var calls: Int
    public var unknownCalls: Int
    /// Billed to a subscription plan: shown as tokens, never as dollars (OV4).
    public var plan: Bool
    public var tokens: Double
    /// Of the range's known USD, 0…1.
    public var share: Double
    /// What it opens: an agent, a conversation.
    public var ref: ContainerRef?
    public init(id: String, label: String, usd: Double, calls: Int, unknownCalls: Int, plan: Bool, tokens: Double, share: Double, ref: ContainerRef? = nil) { self.id = id; self.label = label; self.usd = usd; self.calls = calls; self.unknownCalls = unknownCalls; self.plan = plan; self.tokens = tokens; self.share = share; self.ref = ref }
}

/// kind: what the money went on: conversations' model turns, images, web search, memory search, background work (docs/spec/44 IG9).
public enum SpendGroupBy: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case what, model, provider, project, `where`, kind
    public var description: String { rawValue }
}

public struct SpendItem: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var title: String
    public var usd: Double
    public var calls: Int
    public var unknownCalls: Int
    public var plan: Bool
    public var tokens: Double
    public var lastAt: String
    public init(ref: ContainerRef, title: String, usd: Double, calls: Int, unknownCalls: Int, plan: Bool, tokens: Double, lastAt: String) { self.ref = ref; self.title = title; self.usd = usd; self.calls = calls; self.unknownCalls = unknownCalls; self.plan = plan; self.tokens = tokens; self.lastAt = lastAt }
}

/// The result of `stats.items`.
/// What one grouped row counts (conversations, agents' conversations and runs), costliest first.
public struct SpendItems: Codable, Sendable, Hashable {
    public var items: [SpendItem]
    public init(items: [SpendItem]) { self.items = items }
}

/// The params of `stats.items`.
/// What one grouped row counts (conversations, agents' conversations and runs), costliest first.
public struct SpendItemsParams: Codable, Sendable, Hashable {
    public var range: SpendRange
    public var groupBy: SpendGroupBy
    public var group: String
    public init(range: SpendRange, groupBy: SpendGroupBy, group: String) { self.range = range; self.groupBy = groupBy; self.group = group }
}

/// The params of `stats.spend`.
/// Overview › Spend (docs/spec/34 §5, §8): Piopio's own estimate from the usage ledger, one row per request. Never
/// includes a provider's bill (`usage.summary`); unknown prices are counted, not added as $0.
public struct SpendParams: Codable, Sendable, Hashable {
    public var range: SpendRange
    public var groupBy: SpendGroupBy?
    /// Only what one agent, automation or place spent (an agent's "$0.31 this month" opens Spend filtered to it).
    public var filter: SpendFilter?
    public init(range: SpendRange, groupBy: SpendGroupBy? = nil, filter: SpendFilter? = nil) { self.range = range; self.groupBy = groupBy; self.filter = filter }
}

/// Days are local to the engine's Mac. "month" is this calendar month, "12m" the last twelve, by month.
public enum SpendRange: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case today, sevenDays = "7d", month, lastMonth = "last_month", twelveMonths = "12m"
    public var description: String { rawValue }
}

public struct SpendResult: Codable, Sendable, Hashable {
    public struct Tokens: Codable, Sendable, Hashable {
        public var input: Double
        public var output: Double
        public var cacheRead: Double
        public var cacheWrite: Double
        public init(input: Double, output: Double, cacheRead: Double, cacheWrite: Double) { self.input = input; self.output = output; self.cacheRead = cacheRead; self.cacheWrite = cacheWrite }
    }
    public var range: SpendRange
    /// The range's start and end (end is exclusive; for an open range, its natural end).
    public var from: String
    public var to: String
    public var knownUsd: Double
    public var calls: Int
    /// Requests with no price: counted, never shown as $0.
    public var unknownCalls: Int
    /// Requests billed to a subscription plan, and their tokens (shown instead of dollars).
    public var planCalls: Int
    public var planTokens: Double
    public var tokens: Tokens
    /// "About" this much by the month's end, straight-line from the days so far; only for "month" from day 5.
    public var forecastUsd: Double?
    public var days: [SpendDay]
    public var groupBy: SpendGroupBy
    public var groups: [SpendGroup]
    /// The oldest request in the ledger (what the numbers can't see before).
    public var since: String?
    /// Past conversations are still being read into the ledger.
    public var backfilling: Bool?
    /// At most three (OV7), only when the numbers support them.
    public var suggestions: [SpendSuggestion]
    /// Your cloud's usage is counted up to this time (it was unreachable since). Absent when current or no cloud.
    public var cloudAsOf: String?
    public init(range: SpendRange, from: String, to: String, knownUsd: Double, calls: Int, unknownCalls: Int, planCalls: Int, planTokens: Double, tokens: Tokens, forecastUsd: Double? = nil, days: [SpendDay], groupBy: SpendGroupBy, groups: [SpendGroup], since: String? = nil, backfilling: Bool? = nil, suggestions: [SpendSuggestion], cloudAsOf: String? = nil) { self.range = range; self.from = from; self.to = to; self.knownUsd = knownUsd; self.calls = calls; self.unknownCalls = unknownCalls; self.planCalls = planCalls; self.planTokens = planTokens; self.tokens = tokens; self.forecastUsd = forecastUsd; self.days = days; self.groupBy = groupBy; self.groups = groups; self.since = since; self.backfilling = backfilling; self.suggestions = suggestions; self.cloudAsOf = cloudAsOf }
}

/// Cheaper next time (34 §5.5, OV7): a saving with the number it's based on, and one thing to do about it.
public struct SpendSuggestion: Codable, Sendable, Hashable, Identifiable {
    public struct Action: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case automation, agent, onDevice = "on_device"
            public var description: String { rawValue }
        }
        public var kind: Kind
        /// The automation's or agent's id.
        public var id: String?
        public var label: String
        public init(kind: Kind, id: String? = nil, label: String) { self.kind = kind; self.id = id; self.label = label }
    }
    public var id: String
    /// "Morning briefing spent $4.10 on Opus 5.5; Haiku 5.5 would have been about $0.80".
    public var text: String
    /// The saving it's based on (USD this range); informational ones too.
    public var savingUsd: Double
    public var action: Action?
    public init(id: String, text: String, savingUsd: Double, action: Action? = nil) { self.id = id; self.text = text; self.savingUsd = savingUsd; self.action = action }
}

/// The params of `sessions.side.start`.
/// A side conversation by hand (docs/spec/24 §6, `/side <what>`): your words are its brief.
public struct StartSideParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var brief: String
    public var title: String?
    public init(ref: ContainerRef, brief: String, title: String? = nil) { self.ref = ref; self.brief = brief; self.title = title }
}

/// A turn's tool calls as one line, "Worked 18s · 2 steps" (06-agents §12 UI2): agents' conversations.
public struct StepsItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var at: String
    public var tools: [ToolItem]
    /// What the model thought in this turn's answers, folded into the same line (docs/design/activity).
    public var thinking: String?
    public var thinkingMs: Double?
    /// The answer still thinking, whose thought shows in this line as it streams: the line says "Thinking…".
    public var thinkingLive: String?
    public init(id: String, at: String, tools: [ToolItem], thinking: String? = nil, thinkingMs: Double? = nil, thinkingLive: String? = nil) { self.id = id; self.at = at; self.tools = tools; self.thinking = thinking; self.thinkingMs = thinkingMs; self.thinkingLive = thinkingLive }
    private enum CodingKeys: String, CodingKey { case id, at, tools, thinking, thinkingMs, thinkingLive, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.tools = try c.decode([ToolItem].self, forKey: .tools)
        self.thinking = try c.decodeIfPresent(String.self, forKey: .thinking)
        self.thinkingMs = try c.decodeIfPresent(Double.self, forKey: .thinkingMs)
        self.thinkingLive = try c.decodeIfPresent(String.self, forKey: .thinkingLive)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("steps", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.tools, forKey: .tools)
        try c.encodeIfPresent(self.thinking, forKey: .thinking)
        try c.encodeIfPresent(self.thinkingMs, forKey: .thinkingMs)
        try c.encodeIfPresent(self.thinkingLive, forKey: .thinkingLive)
    }
}

/// The params of `stats.storage.clean`.
/// Runs a Disk cleanup; says what it freed.
public struct StorageCleanParams: Codable, Sendable, Hashable {
    public enum Action: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case worktrees
        public var description: String { rawValue }
    }
    public var action: Action
    public init(action: Action) { self.action = action }
}

/// The result of `stats.storage.clean`.
/// Runs a Disk cleanup; says what it freed.
public struct StorageCleanResult: Codable, Sendable, Hashable {
    public var freedBytes: Double
    public var removed: Int
    public init(freedBytes: Double, removed: Int) { self.freedBytes = freedBytes; self.removed = removed }
}

/// Overview › Activity › Disk (34 §7.1): sizes inside the data folder, and what can be cleaned.
public struct StorageResult: Codable, Sendable, Hashable {
    public struct Item: Codable, Sendable, Hashable, Identifiable {
        public struct Action: Codable, Sendable, Hashable, Identifiable {
            public enum Id: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
                case worktrees
                public var description: String { rawValue }
            }
            public var id: Id
            public var label: String
            public var freesBytes: Double
            public var count: Int
            public init(id: Id, label: String, freesBytes: Double, count: Int) { self.id = id; self.label = label; self.freesBytes = freesBytes; self.count = count }
        }
        public var id: String
        public var label: String
        public var bytes: Double
        public var detail: String?
        /// A cleanup, with what it would free.
        public var action: Action?
        public init(id: String, label: String, bytes: Double, detail: String? = nil, action: Action? = nil) { self.id = id; self.label = label; self.bytes = bytes; self.detail = detail; self.action = action }
    }
    public var totalBytes: Double
    public var items: [Item]
    /// The data folder (shown, not opened).
    public var path: String
    public init(totalBytes: Double, items: [Item], path: String) { self.totalBytes = totalBytes; self.items = items; self.path = path }
}

/// The params of `subagents.get`.
public struct SubagentPathParams: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The result of `subagents.get`.
public struct SubagentResult: Codable, Sendable, Hashable {
    public var info: CustomSubagentInfo
    public var instructions: String
    public init(info: CustomSubagentInfo, instructions: String) { self.info = info; self.instructions = instructions }
}

/// The params of `subagents.save`.
/// A new subagent (no `path`) or a change to one (`path`: its file; a new name renames it). `project`: in its .pi/agents.
public struct SubagentSaveParams: Codable, Sendable, Hashable {
    public var path: String?
    public var project: String?
    public var name: String
    public var description: String
    public var tools: [String]?
    public var model: String?
    public var instructions: String
    public init(path: String? = nil, project: String? = nil, name: String, description: String, tools: [String]? = nil, model: String? = nil, instructions: String) { self.path = path; self.project = project; self.name = name; self.description = description; self.tools = tools; self.model = model; self.instructions = instructions }
}

/// The result of `subagents.save`.
/// A new subagent (no `path`) or a change to one (`path`: its file; a new name renames it). `project`: in its .pi/agents.
public struct SubagentSaveResult: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The params of `subagents.delete`.
/// Moves a subagent's file to the Trash; `undo` brings it back (`trash.restore`).
public struct SubagentsDeleteParams: Codable, Sendable, Hashable {
    public var path: String
    public init(path: String) { self.path = path }
}

/// The params of `subagents.list`.
/// Custom subagents (roadmap PAR12): yours, and a project's with `project` (only while it's trusted).
public struct SubagentsListParams: Codable, Sendable, Hashable {
    public var project: String?
    public init(project: String? = nil) { self.project = project }
}

/// The result of `subagents.list`.
/// Custom subagents (roadmap PAR12): yours, and a project's with `project` (only while it's trusted).
public struct SubagentsResult: Codable, Sendable, Hashable {
    public var subagents: [CustomSubagentInfo]
    public init(subagents: [CustomSubagentInfo]) { self.subagents = subagents }
}

/// The params of `sessions.submit`.
public struct SubmitParams: Codable, Sendable, Hashable {
    public struct Input: Codable, Sendable, Hashable {
        public var text: String
        public var attachments: [Attachment]?
        public var about: [AboutWaiting]?
        public init(text: String, attachments: [Attachment]? = nil, about: [AboutWaiting]? = nil) { self.text = text; self.attachments = attachments; self.about = about }
    }
    public enum WhenBusy: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case followUp, steer, reject
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    /// `about`: what waits on Home that the message is about; the conversation may change it, never answer it (docs/spec/59 WC9).
    public var input: Input
    public var whenBusy: WhenBusy?
    public var clientRequestId: String?
    public init(ref: ContainerRef, input: Input, whenBusy: WhenBusy? = nil, clientRequestId: String? = nil) { self.ref = ref; self.input = input; self.whenBusy = whenBusy; self.clientRequestId = clientRequestId }
}

/// The result of `sessions.submit`.
public struct SubmitResult: Codable, Sendable, Hashable {
    public enum Disposition: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case started, queued
        public var description: String { rawValue }
    }
    public var accepted: Bool
    public var disposition: Disposition
    public init(accepted: Bool, disposition: Disposition) { self.accepted = accepted; self.disposition = disposition }
}

/// The params of `sessions.subscribe`.
public struct SubscribeParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var fold: Bool?
    public init(ref: ContainerRef, fold: Bool? = nil) { self.ref = ref; self.fold = fold }
}

/// The result of `sessions.subscribe`.
public struct SubscribeResult: Codable, Sendable, Hashable {
    public var subscriptionId: String
    public var snapshot: Snapshot
    public init(subscriptionId: String, snapshot: Snapshot) { self.subscriptionId = subscriptionId; self.snapshot = snapshot }
}

/// The params of `git.suggestBranch`.
/// A branch name for a new session, from its prompt; with `cwd`, one that repository doesn't have yet.
public struct SuggestBranchParams: Codable, Sendable, Hashable {
    public var prompt: String
    public var cwd: String?
    public init(prompt: String, cwd: String? = nil) { self.prompt = prompt; self.cwd = cwd }
}

/// The result of `git.suggestBranch`.
/// A branch name for a new session, from its prompt; with `cwd`, one that repository doesn't have yet.
public struct SuggestBranchResult: Codable, Sendable, Hashable {
    public var branch: String
    public init(branch: String) { self.branch = branch }
}

/// The params of `sessions.switchBranch`.
public struct SwitchBranchParams: Codable, Sendable, Hashable {
    public var ref: ContainerRef
    public var branch: String
    public init(ref: ContainerRef, branch: String) { self.ref = ref; self.branch = branch }
}

public struct SystemItem: Codable, Sendable, Hashable, Identifiable {
    public enum Level: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case info, warn, error
        public var description: String { rawValue }
    }
    public struct Run: Codable, Sendable, Hashable, Identifiable {
        public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
            case running, done, failed, skipped
            public var description: String { rawValue }
        }
        /// The automation that started it (docs/spec/27 §4): “From <name>”
        public struct Origin: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var name: String
            public init(id: String, name: String) { self.id = id; self.name = name }
        }
        public var id: String
        public var status: Status
        public var sent: Int
        public var summary: String?
        public var costUsd: Double?
        /// The automation that started it (docs/spec/27 §4): “From <name>”
        public var automation: Origin?
        public init(id: String, status: Status, sent: Int, summary: String? = nil, costUsd: Double? = nil, automation: Origin? = nil) { self.id = id; self.status = status; self.sent = sent; self.summary = summary; self.costUsd = costUsd; self.automation = automation }
    }
    public var id: String
    public var at: String
    public var level: Level
    public var text: String
    /// The conversation moved to another runner here (docs/spec/62): "Now running in Claude Code · …".
    public var runnerSwitch: Bool?
    /// A run of the agent, shown in its owner's conversation as a divider (docs/spec/21 D3); opens as `run:<id>`.
    public var run: Run?
    public init(id: String, at: String, level: Level, text: String, runnerSwitch: Bool? = nil, run: Run? = nil) { self.id = id; self.at = at; self.level = level; self.text = text; self.runnerSwitch = runnerSwitch; self.run = run }
    private enum CodingKeys: String, CodingKey { case id, at, level, text, runnerSwitch, run, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.level = try c.decode(Level.self, forKey: .level)
        self.text = try c.decode(String.self, forKey: .text)
        self.runnerSwitch = try c.decodeIfPresent(Bool.self, forKey: .runnerSwitch)
        self.run = try c.decodeIfPresent(Run.self, forKey: .run)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("system", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.level, forKey: .level)
        try c.encode(self.text, forKey: .text)
        try c.encodeIfPresent(self.runnerSwitch, forKey: .runnerSwitch)
        try c.encodeIfPresent(self.run, forKey: .run)
    }
}

/// The params of `aboutMe.set`.
public struct TextParams: Codable, Sendable, Hashable {
    public var text: String
    public init(text: String) { self.text = text }
}

public enum TimelineItem: Codable, Sendable, Hashable {
    case user(UserItem)
    case assistant(AssistantItem)
    case tool(ToolItem)
    case system(SystemItem)
    case compaction(CompactionItem)
    case checkpoint(CheckpointItem)
    case steps(StepsItem)
    case approval(ApprovalItem)
    case result(ResultItem)
    case agentMsg(AgentMsgItem)
    private enum CodingKeys: String, CodingKey { case kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .kind)
        switch tag {
        case "user": self = .user(try UserItem(from: decoder))
        case "assistant": self = .assistant(try AssistantItem(from: decoder))
        case "tool": self = .tool(try ToolItem(from: decoder))
        case "system": self = .system(try SystemItem(from: decoder))
        case "compaction": self = .compaction(try CompactionItem(from: decoder))
        case "checkpoint": self = .checkpoint(try CheckpointItem(from: decoder))
        case "steps": self = .steps(try StepsItem(from: decoder))
        case "approval": self = .approval(try ApprovalItem(from: decoder))
        case "result": self = .result(try ResultItem(from: decoder))
        case "agent_msg": self = .agentMsg(try AgentMsgItem(from: decoder))
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "Unknown kind \(tag)")
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .user(let v): try v.encode(to: encoder)
        case .assistant(let v): try v.encode(to: encoder)
        case .tool(let v): try v.encode(to: encoder)
        case .system(let v): try v.encode(to: encoder)
        case .compaction(let v): try v.encode(to: encoder)
        case .checkpoint(let v): try v.encode(to: encoder)
        case .steps(let v): try v.encode(to: encoder)
        case .approval(let v): try v.encode(to: encoder)
        case .result(let v): try v.encode(to: encoder)
        case .agentMsg(let v): try v.encode(to: encoder)
        }
    }
}

/// An item of the agent's checklist (piopio-todos): its title in a few words, a sentence on what it covers, how far it is.
public struct Todo: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case pending, inProgress = "in_progress", waiting, done
        public var description: String { rawValue }
    }
    public var text: String
    public var detail: String?
    public var status: Status
    public init(text: String, detail: String? = nil, status: Status) { self.text = text; self.detail = detail; self.status = status }
}

public enum ToolDetails: Codable, Sendable, Hashable {
    public struct Ended: Codable, Sendable, Hashable {
        public var exitCode: Int?
        public var stopped: Bool?
        public init(exitCode: Int? = nil, stopped: Bool? = nil) { self.exitCode = exitCode; self.stopped = stopped }
    }
    public enum TaskStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case started, queued, done, error, stopped
        public var description: String { rawValue }
    }
    public struct Image: Codable, Sendable, Hashable {
        public var model: String
        public var costUsd: Double?
        public var from: [String]?
        public init(model: String, costUsd: Double? = nil, from: [String]? = nil) { self.model = model; self.costUsd = costUsd; self.from = from }
    }
    public enum Outcome: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case approved, changes, unanswered
        public var description: String { rawValue }
    }
    public struct Agent: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public init(id: String, name: String) { self.id = id; self.name = name }
    }
    public enum AgentStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case replied, noReply = "no_reply", failed
        public var description: String { rawValue }
    }
    case diff(path: String, diff: String)
    case file(path: String, language: String? = nil)
    case terminal(command: String, exitCode: Int? = nil, process: String? = nil, ended: Ended? = nil, leftRunning: Bool? = nil, movedForMessage: Bool? = nil)
    case json(JSONValue)
    /// The agent's checklist (piopio-todos).
    case todos([Todo])
    /// A subagent (piopio-subagents): its child session, once started, and the outcome.
    case task(sessionId: String? = nil, status: TaskStatus? = nil, costUsd: Double? = nil)
    /// Files the agent handed over (piopio-present): where they are, what they are, and which ones don't exist.
    case files(files: [PresentedFile], image: Image? = nil)
    /// Earlier conversations a turn searched or read (docs/spec/14 M4): which ones it found, to open from the card, and
    /// how many it couldn't see from this model (they ran only on models on this Mac).
    case conversations(conversations: [PastConversation], withheld: Int? = nil)
    /// What a conversation learned (docs/spec/14 M5, /learn): rules for the project's instructions file and facts for
    /// About me, each with why. Saving is the user's, from the card (`learn.save`); where it stands is the session's
    /// `learned`.
    case learn(file: String? = nil, items: [LearnItem])
    /// A proposed plan (piopio-plan): what it says, and how you answered (approved, with your edits, or sent back).
    case plan(summary: String, steps: [String], files: [String]? = nil, risks: [String]? = nil, outcome: Outcome? = nil, edited: Bool? = nil, note: String? = nil)
    /// One of your agents asked from a conversation (docs/spec/21 D6): who, whether an @mention brought it in, and how it went.
    case agent(agent: Agent, joined: Bool? = nil, status: AgentStatus? = nil)
    /// Piopio made or changed an automation (docs/spec/27 §4): its card, with Open in Automations and Undo.
    case automation(automation: AutomationSummary, changed: Bool? = nil)
    /// Piopio made a factory's draft (docs/spec/56 §5.4): its card, with Review Draft and Undo.
    case factory(FactoryDraft)
    private enum CodingKeys: String, CodingKey { case type, path, diff, language, command, exitCode, process, ended, leftRunning, movedForMessage, value, items, sessionId, status, costUsd, files, image, conversations, withheld, file, summary, steps, risks, outcome, edited, note, agent, joined, automation, changed, factory }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .type)
        switch tag {
        case "diff": self = .diff(path: try c.decode(String.self, forKey: .path), diff: try c.decode(String.self, forKey: .diff))
        case "file": self = .file(path: try c.decode(String.self, forKey: .path), language: try c.decodeIfPresent(String.self, forKey: .language))
        case "terminal": self = .terminal(command: try c.decode(String.self, forKey: .command), exitCode: try c.decodeIfPresent(Int.self, forKey: .exitCode), process: try c.decodeIfPresent(String.self, forKey: .process), ended: try c.decodeIfPresent(Ended.self, forKey: .ended), leftRunning: try c.decodeIfPresent(Bool.self, forKey: .leftRunning), movedForMessage: try c.decodeIfPresent(Bool.self, forKey: .movedForMessage))
        case "json": self = .json(try c.decode(JSONValue.self, forKey: .value))
        case "todos": self = .todos(try c.decode([Todo].self, forKey: .items))
        case "task": self = .task(sessionId: try c.decodeIfPresent(String.self, forKey: .sessionId), status: try c.decodeIfPresent(TaskStatus.self, forKey: .status), costUsd: try c.decodeIfPresent(Double.self, forKey: .costUsd))
        case "files": self = .files(files: try c.decode([PresentedFile].self, forKey: .files), image: try c.decodeIfPresent(Image.self, forKey: .image))
        case "conversations": self = .conversations(conversations: try c.decode([PastConversation].self, forKey: .conversations), withheld: try c.decodeIfPresent(Int.self, forKey: .withheld))
        case "learn": self = .learn(file: try c.decodeIfPresent(String.self, forKey: .file), items: try c.decode([LearnItem].self, forKey: .items))
        case "plan": self = .plan(summary: try c.decode(String.self, forKey: .summary), steps: try c.decode([String].self, forKey: .steps), files: try c.decodeIfPresent([String].self, forKey: .files), risks: try c.decodeIfPresent([String].self, forKey: .risks), outcome: try c.decodeIfPresent(Outcome.self, forKey: .outcome), edited: try c.decodeIfPresent(Bool.self, forKey: .edited), note: try c.decodeIfPresent(String.self, forKey: .note))
        case "agent": self = .agent(agent: try c.decode(Agent.self, forKey: .agent), joined: try c.decodeIfPresent(Bool.self, forKey: .joined), status: try c.decodeIfPresent(AgentStatus.self, forKey: .status))
        case "automation": self = .automation(automation: try c.decode(AutomationSummary.self, forKey: .automation), changed: try c.decodeIfPresent(Bool.self, forKey: .changed))
        case "factory": self = .factory(try c.decode(FactoryDraft.self, forKey: .factory))
        default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "Unknown type \(tag)")
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .diff(let path, let diff): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("diff", forKey: .type); try c.encode(path, forKey: .path); try c.encode(diff, forKey: .diff)
        case .file(let path, let language): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("file", forKey: .type); try c.encode(path, forKey: .path); try c.encodeIfPresent(language, forKey: .language)
        case .terminal(let command, let exitCode, let process, let ended, let leftRunning, let movedForMessage): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("terminal", forKey: .type); try c.encode(command, forKey: .command); try c.encodeIfPresent(exitCode, forKey: .exitCode); try c.encodeIfPresent(process, forKey: .process); try c.encodeIfPresent(ended, forKey: .ended); try c.encodeIfPresent(leftRunning, forKey: .leftRunning); try c.encodeIfPresent(movedForMessage, forKey: .movedForMessage)
        case .json(let value): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("json", forKey: .type); try c.encode(value, forKey: .value)
        case .todos(let items): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("todos", forKey: .type); try c.encode(items, forKey: .items)
        case .task(let sessionId, let status, let costUsd): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("task", forKey: .type); try c.encodeIfPresent(sessionId, forKey: .sessionId); try c.encodeIfPresent(status, forKey: .status); try c.encodeIfPresent(costUsd, forKey: .costUsd)
        case .files(let files, let image): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("files", forKey: .type); try c.encode(files, forKey: .files); try c.encodeIfPresent(image, forKey: .image)
        case .conversations(let conversations, let withheld): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("conversations", forKey: .type); try c.encode(conversations, forKey: .conversations); try c.encodeIfPresent(withheld, forKey: .withheld)
        case .learn(let file, let items): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("learn", forKey: .type); try c.encodeIfPresent(file, forKey: .file); try c.encode(items, forKey: .items)
        case .plan(let summary, let steps, let files, let risks, let outcome, let edited, let note): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("plan", forKey: .type); try c.encode(summary, forKey: .summary); try c.encode(steps, forKey: .steps); try c.encodeIfPresent(files, forKey: .files); try c.encodeIfPresent(risks, forKey: .risks); try c.encodeIfPresent(outcome, forKey: .outcome); try c.encodeIfPresent(edited, forKey: .edited); try c.encodeIfPresent(note, forKey: .note)
        case .agent(let agent, let joined, let status): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("agent", forKey: .type); try c.encode(agent, forKey: .agent); try c.encodeIfPresent(joined, forKey: .joined); try c.encodeIfPresent(status, forKey: .status)
        case .automation(let automation, let changed): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("automation", forKey: .type); try c.encode(automation, forKey: .automation); try c.encodeIfPresent(changed, forKey: .changed)
        case .factory(let factory): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("factory", forKey: .type); try c.encode(factory, forKey: .factory)
        }
    }
}

public struct ToolItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var at: String
    public var callId: String
    public var tool: String
    public var args: JSONValue
    public var status: ToolStatus
    public var output: String?
    public var details: ToolDetails?
    public var durationMs: Double?
    public var parentCallId: String?
    /// Auto review let this command run without asking you (Build, Auto-edit): its reason.
    public var review: String?
    /// Images the tool returned (a screenshot it read), kept like sent files so the transcript can show them.
    public var images: [AttachmentInfo]?
    public init(id: String, at: String, callId: String, tool: String, args: JSONValue, status: ToolStatus, output: String? = nil, details: ToolDetails? = nil, durationMs: Double? = nil, parentCallId: String? = nil, review: String? = nil, images: [AttachmentInfo]? = nil) { self.id = id; self.at = at; self.callId = callId; self.tool = tool; self.args = args; self.status = status; self.output = output; self.details = details; self.durationMs = durationMs; self.parentCallId = parentCallId; self.review = review; self.images = images }
    private enum CodingKeys: String, CodingKey { case id, at, callId, tool, args, status, output, details, durationMs, parentCallId, review, images, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.callId = try c.decode(String.self, forKey: .callId)
        self.tool = try c.decode(String.self, forKey: .tool)
        self.args = try c.decode(JSONValue.self, forKey: .args)
        self.status = try c.decode(ToolStatus.self, forKey: .status)
        self.output = try c.decodeIfPresent(String.self, forKey: .output)
        self.details = try c.decodeIfPresent(ToolDetails.self, forKey: .details)
        self.durationMs = try c.decodeIfPresent(Double.self, forKey: .durationMs)
        self.parentCallId = try c.decodeIfPresent(String.self, forKey: .parentCallId)
        self.review = try c.decodeIfPresent(String.self, forKey: .review)
        self.images = try c.decodeIfPresent([AttachmentInfo].self, forKey: .images)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("tool", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.callId, forKey: .callId)
        try c.encode(self.tool, forKey: .tool)
        try c.encode(self.args, forKey: .args)
        try c.encode(self.status, forKey: .status)
        try c.encodeIfPresent(self.output, forKey: .output)
        try c.encodeIfPresent(self.details, forKey: .details)
        try c.encodeIfPresent(self.durationMs, forKey: .durationMs)
        try c.encodeIfPresent(self.parentCallId, forKey: .parentCallId)
        try c.encodeIfPresent(self.review, forKey: .review)
        try c.encodeIfPresent(self.images, forKey: .images)
    }
}

public enum ToolStatus: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
    case pendingApproval = "pending_approval", running, done, error, interrupted, denied
    public var description: String { rawValue }
}

/// The params of `agents.trace`.
/// A trace (AA5): every message between agents it holds, as a tree (`parent`), with what answering cost.
public struct TraceParams: Codable, Sendable, Hashable {
    public var traceId: String
    public init(traceId: String) { self.traceId = traceId }
}

/// The params of `trash.restore`.
/// Undoes one of those: what it moved goes back where it was. For 10 minutes, while this engine runs.
public struct TrashRestoreParams: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public init(id: String) { self.id = id }
}

/// What went to the Trash can come back for a while: `trash.restore` with this id.
public struct Trashed: Codable, Sendable, Hashable {
    public var undo: String
    public init(undo: String) { self.undo = undo }
}

public struct TreeNode: Codable, Sendable, Hashable {
    public var entryId: String
    public var text: String
    public var at: String
    public var depth: Int
    public var current: Bool
    public var branches: Int
    public init(entryId: String, text: String, at: String, depth: Int, current: Bool, branches: Int) { self.entryId = entryId; self.text = text; self.at = at; self.depth = depth; self.current = current; self.branches = branches }
}

/// The result of `sessions.tree`.
/// Build: pi's session tree, as your messages (BR6). `depth` grows at each branch point; `current` = on the active path.
public struct TreeResult: Codable, Sendable, Hashable {
    public var nodes: [TreeNode]
    public init(nodes: [TreeNode]) { self.nodes = nodes }
}

/// The params of `sessions.unsubscribe`.
public struct UnsubscribeParams: Codable, Sendable, Hashable {
    public var subscriptionId: String
    public init(subscriptionId: String) { self.subscriptionId = subscriptionId }
}

public struct Usage: Codable, Sendable, Hashable {
    public var inputTokens: Double
    public var outputTokens: Double
    public var cacheReadTokens: Double
    public var cacheWriteTokens: Double
    public var costUsd: Double
    public init(inputTokens: Double, outputTokens: Double, cacheReadTokens: Double, cacheWriteTokens: Double, costUsd: Double) { self.inputTokens = inputTokens; self.outputTokens = outputTokens; self.cacheReadTokens = cacheReadTokens; self.cacheWriteTokens = cacheWriteTokens; self.costUsd = costUsd }
}

/// The params of `usage.summary`.
/// OpenRouter-key billing; includes other apps sharing that key. Cached a minute.
public struct UsageParams: Codable, Sendable, Hashable {
    public var refresh: Bool?
    public init(refresh: Bool? = nil) { self.refresh = refresh }
}

/// The result of `usage.summary`.
/// OpenRouter-key billing; includes other apps sharing that key. Cached a minute.
public struct UsageSummary: Codable, Sendable, Hashable {
    public var connected: Bool
    /// "sk-or-v1-755…a30".
    public var keyHint: String?
    public var todayUsd: Double?
    public var monthUsd: Double?
    public var totalUsd: Double?
    public init(connected: Bool, keyHint: String? = nil, todayUsd: Double? = nil, monthUsd: Double? = nil, totalUsd: Double? = nil) { self.connected = connected; self.keyHint = keyHint; self.todayUsd = todayUsd; self.monthUsd = monthUsd; self.totalUsd = totalUsd }
}

public struct UserItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var at: String
    public var text: String
    public var attachments: [AttachmentInfo]?
    public var branch: BranchInfo?
    /// The channel it was written on ("Slack"); none in Piopio.
    public var via: String?
    public init(id: String, at: String, text: String, attachments: [AttachmentInfo]? = nil, branch: BranchInfo? = nil, via: String? = nil) { self.id = id; self.at = at; self.text = text; self.attachments = attachments; self.branch = branch; self.via = via }
    private enum CodingKeys: String, CodingKey { case id, at, text, attachments, branch, via, kind }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.at = try c.decode(String.self, forKey: .at)
        self.text = try c.decode(String.self, forKey: .text)
        self.attachments = try c.decodeIfPresent([AttachmentInfo].self, forKey: .attachments)
        self.branch = try c.decodeIfPresent(BranchInfo.self, forKey: .branch)
        self.via = try c.decodeIfPresent(String.self, forKey: .via)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("user", forKey: .kind)
        try c.encode(self.id, forKey: .id)
        try c.encode(self.at, forKey: .at)
        try c.encode(self.text, forKey: .text)
        try c.encodeIfPresent(self.attachments, forKey: .attachments)
        try c.encodeIfPresent(self.branch, forKey: .branch)
        try c.encodeIfPresent(self.via, forKey: .via)
    }
}

/// Where background model work runs (07-shared §1.3): "auto" (the default) uses the provider each conversation already
/// uses; or Apple's on-device model, a model you picked, or nowhere.
public enum UtilityChoice: Codable, Sendable, Hashable {
    case auto
    case onDevice
    case off
    case model(ModelRef)
    public init(from decoder: Decoder) throws {
        if let text = try? decoder.singleValueContainer().decode(String.self) {
            switch text {
            case "auto": self = .auto; return
            case "on_device": self = .onDevice; return
            case "off": self = .off; return
            default: throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Unknown value \(text)"))
            }
        }
        self = .model(try ModelRef(from: decoder))
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .auto: var c = encoder.singleValueContainer(); try c.encode("auto")
        case .onDevice: var c = encoder.singleValueContainer(); try c.encode("on_device")
        case .off: var c = encoder.singleValueContainer(); try c.encode("off")
        case .model(let v): try v.encode(to: encoder)
        }
    }
}

/// The result of `watchdog.list`.
/// The Watchdog's notes about your conversations (docs/spec/17 §4): stuck, repeating itself, in Needs you until dismissed
/// or the conversation moves on; and `reported`, a problem the run itself reported (`report_problem`, roadmap HL2), until
/// dismissed.
public struct WatchdogListResult: Codable, Sendable, Hashable {
    public var notes: [WatchdogNote]
    public init(notes: [WatchdogNote]) { self.notes = notes }
}

public struct WatchdogNote: Codable, Sendable, Hashable, Identifiable {
    public enum Rule: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case silent, looping, waiting, reported
        public var description: String { rawValue }
    }
    public var id: String
    public var ref: ContainerRef
    public var title: String
    public var rule: Rule
    public var text: String
    public var at: String
    public init(id: String, ref: ContainerRef, title: String, rule: Rule, text: String, at: String) { self.id = id; self.ref = ref; self.title = title; self.rule = rule; self.text = text; self.at = at }
}

/// Where a new Build session works: the project as it is, a new branch in it, or a new worktree.
public enum WorkOn: Codable, Sendable, Hashable {
    case current
    case branch(branch: String, base: String? = nil)
    case worktree(branch: String, base: String? = nil)
    private enum CodingKeys: String, CodingKey { case kind, branch, base }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try c.decode(String.self, forKey: .kind)
        switch tag {
        case "current": self = .current
        case "branch": self = .branch(branch: try c.decode(String.self, forKey: .branch), base: try c.decodeIfPresent(String.self, forKey: .base))
        case "worktree": self = .worktree(branch: try c.decode(String.self, forKey: .branch), base: try c.decodeIfPresent(String.self, forKey: .base))
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "Unknown kind \(tag)")
        }
    }
    public func encode(to encoder: Encoder) throws {
        switch self {
        case .current: var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("current", forKey: .kind)
        case .branch(let branch, let base): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("branch", forKey: .kind); try c.encode(branch, forKey: .branch); try c.encodeIfPresent(base, forKey: .base)
        case .worktree(let branch, let base): var c = encoder.container(keyedBy: CodingKeys.self); try c.encode("worktree", forKey: .kind); try c.encode(branch, forKey: .branch); try c.encodeIfPresent(base, forKey: .base)
        }
    }
}

/// The params of `sessions.worktree.adopted`.
/// A worktree the agent made that the conversation now follows (`SessionSummary.adoptedWorktree`): `keep` stays
/// there, `stay` goes back to the folder it was in. The worktree itself is left as it is.
public struct WorktreeAdoptedParams: Codable, Sendable, Hashable {
    public enum Action: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case keep, stay
        public var description: String { rawValue }
    }
    public var ref: ContainerRef
    public var action: Action
    public init(ref: ContainerRef, action: Action) { self.ref = ref; self.action = action }
}

/// A Build session in its own worktree (docs/spec/05-build BP5).
public struct WorktreeInfo: Codable, Sendable, Hashable {
    public enum Finished: String, Codable, Sendable, Hashable, CaseIterable, CustomStringConvertible {
        case merged, discarded
        public var description: String { rawValue }
    }
    public var branch: String
    public var base: String
    /// Set once finished: merged into base, or discarded. The session then continues in the project folder.
    public var finished: Finished?
    public init(branch: String, base: String, finished: Finished? = nil) { self.branch = branch; self.base = base; self.finished = finished }
}

/// The params of `projects.writeFile`.
/// File viewer quick edit (BR4).
public struct WriteFileParams: Codable, Sendable, Hashable {
    public var cwd: String
    public var path: String
    public var content: String
    public init(cwd: String, path: String, content: String) { self.cwd = cwd; self.path = path; self.content = content }
}

/// Every method's params and result type, and every notification's, by name: what the app sends and reads.
public enum ProtocolTypes {
    /// The schema's named definitions (src/schema.ts).
    public static let definitions: [String: any (Codable & Sendable).Type] = [
        "CatalogChanged": CatalogChanged.self,
        "ContainerRef": ContainerRef.self,
        "ModelInfo": ModelInfo.self,
        "SessionEvent": SessionEvent.self,
        "SessionEventsNotification": SessionEventsNotification.self,
        "SessionState": SessionState.self,
        "SessionSummary": SessionSummary.self,
        "Snapshot": Snapshot.self,
        "TimelineItem": TimelineItem.self,
    ]
    /// What each method takes.
    public static let params: [String: any (Codable & Sendable).Type] = [
        "aboutMe.change": AboutMeChangeParams.self,
        "aboutMe.get": Empty.self,
        "aboutMe.set": TextParams.self,
        "aboutMe.undo": RevisionIdParams.self,
        "agents.conversations": RefParams.self,
        "agents.create": CreateAgentParams.self,
        "agents.decide": AgentDecideParams.self,
        "agents.definition": AgentsDefinitionParams.self,
        "agents.deploy": AgentsDeployParams.self,
        "agents.export": AgentsExportParams.self,
        "agents.files": RefParams.self,
        "agents.files.add": AgentFilesAddParams.self,
        "agents.files.delete": AgentsFilesDeleteParams.self,
        "agents.files.note": AgentFileParams.self,
        "agents.get": RefParams.self,
        "agents.memory": RefParams.self,
        "agents.move": AgentMoveParams.self,
        "agents.moveReview": AgentMoveParams.self,
        "agents.pause": AgentPauseParams.self,
        "agents.retire": AgentsRetireParams.self,
        "agents.runNow": AgentRunNowParams.self,
        "agents.runs": RefParams.self,
        "agents.save": AgentSaveParams.self,
        "agents.status": AgentsStatusParams.self,
        "agents.templates": Empty.self,
        "agents.trace": TraceParams.self,
        "agents.triggers": AgentsTriggersParams.self,
        "agents.undo": AgentUndoParams.self,
        "apps.allow": LibraryPathParams.self,
        "apps.close": LibraryPathParams.self,
        "apps.conversation": LibraryPathParams.self,
        "apps.open": LibraryPathParams.self,
        "apps.refresh": LibraryPathParams.self,
        "apps.revoke": LibraryPathParams.self,
        "apps.schedule": AppsScheduleParams.self,
        "apps.undo": AppUndoParams.self,
        "automations.add": AutomationsAddParams.self,
        "automations.dismissMigrationReport": Empty.self,
        "automations.get": AutomationIdParams.self,
        "automations.list": AutomationsParams.self,
        "automations.migrationReport": Empty.self,
        "automations.remove": AutomationIdParams.self,
        "automations.restore": AutomationIdParams.self,
        "automations.run": AutomationIdParams.self,
        "automations.runs": AutomationsRunsParams.self,
        "automations.update": AutomationsUpdateParams.self,
        "browser.liveInput": BrowserLiveInputParams.self,
        "browser.liveStart": BrowserLiveStartParams.self,
        "browser.liveStop": BrowserLiveStopParams.self,
        "browser.setSite": SetSiteParams.self,
        "browser.sites": Empty.self,
        "catalog.search": SearchParams.self,
        "channels.answerIn": ChannelsAnswerInParams.self,
        "channels.approve": ChannelsApproveParams.self,
        "channels.disconnect": ChannelsDisconnectParams.self,
        "channels.letIn": ChannelsLetInParams.self,
        "channels.prefer": ChannelsPreferParams.self,
        "channels.slackCancel": ChannelsSlackCancelParams.self,
        "channels.slackCode": ChannelsSlackCodeParams.self,
        "channels.slackKeys": ChannelsSlackKeysParams.self,
        "channels.slackMake": ChannelsSlackMakeParams.self,
        "channels.slackPage": ChannelsSlackPageParams.self,
        "channels.slackSignIn": Empty.self,
        "channels.slackSignOut": ChannelsSlackSignOutParams.self,
        "channels.status": ChannelsStatusParams.self,
        "cloud.backup": CloudBackupParams.self,
        "cloud.cancel": Empty.self,
        "cloud.cancelSignIn": Empty.self,
        "cloud.connect": CloudConnectParams.self,
        "cloud.disconnect": CloudDisconnectParams.self,
        "cloud.dismiss": Empty.self,
        "cloud.githubCancelSignIn": CloudGithubCancelSignInParams.self,
        "cloud.githubSignIn": Empty.self,
        "cloud.githubSignOut": Empty.self,
        "cloud.githubStatus": Empty.self,
        "cloud.operation": Empty.self,
        "cloud.pair": CloudPairParams.self,
        "cloud.private": CloudPrivateParams.self,
        "cloud.remove": Empty.self,
        "cloud.removeLeft": Empty.self,
        "cloud.rent": CloudRentParams.self,
        "cloud.rentOptions": CloudRentOptionsParams.self,
        "cloud.restore": CloudRestoreParams.self,
        "cloud.serverCommand": CloudServerCommandParams.self,
        "cloud.setup": CloudSetupParams.self,
        "cloud.signIn": Empty.self,
        "cloud.signInOffered": Empty.self,
        "cloud.sshCheck": CloudSshCheckParams.self,
        "cloud.sshInstall": CloudSshInstallParams.self,
        "cloud.status": Empty.self,
        "cloud.update": Empty.self,
        "comments.after": CommentsAfterParams.self,
        "comments.delete": CommentsDeleteParams.self,
        "comments.list": CommentsListParams.self,
        "comments.resolve": CommentsResolveParams.self,
        "comments.send": CommentsSendParams.self,
        "comments.viewing": CommentsViewingParams.self,
        "computer.get": Empty.self,
        "computer.set": ComputerSetParams.self,
        "computer.setApp": ComputerSetAppParams.self,
        "connectors.adopt": ConnectorsAdoptParams.self,
        "connectors.calendars": ConnectorAccountParams.self,
        "connectors.cancel": LoginIdParams.self,
        "connectors.cloudApps": Empty.self,
        "connectors.cloudRemove": ConnectorsCloudRemoveParams.self,
        "connectors.configure": ConnectorConfigureParams.self,
        "connectors.connect": ConnectorParams.self,
        "connectors.disconnect": ConnectorAccountParams.self,
        "connectors.list": Empty.self,
        "connectors.setCalendar": ConnectorSetCalendarParams.self,
        "decisions.answer": DecisionsAnswerParams.self,
        "decisions.get": DecisionsGetParams.self,
        "decisions.list": Empty.self,
        "decisions.revise": DecisionsReviseParams.self,
        "endpoints.check": EndpointCheckParams.self,
        "endpoints.detect": Empty.self,
        "endpoints.remove": EndpointIdParams.self,
        "endpoints.save": EndpointSaveParams.self,
        "engine.hello": HelloParams.self,
        "engine.shutdown": Empty.self,
        "engine.status": Empty.self,
        "factories.activate": FactoriesActivateParams.self,
        "factories.adopt": FactoriesAdoptParams.self,
        "factories.boards": FactoriesBoardsParams.self,
        "factories.cancel": FactoriesCancelParams.self,
        "factories.checkBase": FactoriesCheckBaseParams.self,
        "factories.conversation": FactoriesConversationParams.self,
        "factories.create": FactoriesCreateParams.self,
        "factories.diff": FactoriesDiffParams.self,
        "factories.discard": FactoriesDiscardParams.self,
        "factories.events": FactoriesEventsParams.self,
        "factories.file": FactoriesFileParams.self,
        "factories.files": FactoriesFilesParams.self,
        "factories.gate": FactoriesGateParams.self,
        "factories.get": FactoriesGetParams.self,
        "factories.intake": FactoriesIntakeParams.self,
        "factories.intake.pick": FactoriesIntakePickParams.self,
        "factories.items.add": FactoriesItemsAddParams.self,
        "factories.items.move": FactoriesItemsMoveParams.self,
        "factories.items.remove": FactoriesItemsRemoveParams.self,
        "factories.job": FactoriesJobParams.self,
        "factories.jobs": FactoriesJobsParams.self,
        "factories.lightsOut": FactoriesLightsOutParams.self,
        "factories.lightsOut.seen": FactoriesLightsOutSeenParams.self,
        "factories.line": FactoriesLineParams.self,
        "factories.line.check": FactoriesLineCheckParams.self,
        "factories.line.set": FactoriesLineSetParams.self,
        "factories.list": FactoriesListParams.self,
        "factories.lookback.dismiss": FactoriesLookbackDismissParams.self,
        "factories.lookback.save": FactoriesLookbackSaveParams.self,
        "factories.move": FactoriesMoveParams.self,
        "factories.move.cancel": FactoriesMoveCancelParams.self,
        "factories.move.review": FactoriesMoveReviewParams.self,
        "factories.notCovered": FactoriesNotCoveredParams.self,
        "factories.preview": FactoriesPreviewParams.self,
        "factories.release": FactoriesReleaseParams.self,
        "factories.requeue": FactoriesRequeueParams.self,
        "factories.resume": FactoriesResumeParams.self,
        "factories.retire": FactoriesRetireParams.self,
        "factories.reverted": FactoriesRevertedParams.self,
        "factories.room": FactoriesRoomParams.self,
        "factories.rules.remove": FactoriesRulesRemoveParams.self,
        "factories.rules.set": FactoriesRulesSetParams.self,
        "factories.rules.take": FactoriesRulesTakeParams.self,
        "factories.scenarios.remove": FactoriesScenariosRemoveParams.self,
        "factories.scenarios.set": FactoriesScenariosSetParams.self,
        "factories.scenarios.try": FactoriesScenariosTryParams.self,
        "factories.scenarios.write": FactoriesScenariosWriteParams.self,
        "factories.seen": FactoriesSeenParams.self,
        "factories.start": FactoriesStartParams.self,
        "factories.startAnyway": FactoriesStartAnywayParams.self,
        "factories.startHere": FactoriesStartHereParams.self,
        "factories.stop": FactoriesStopParams.self,
        "factories.tracker": FactoriesTrackerParams.self,
        "factories.trial": FactoriesTrialParams.self,
        "factories.trial.changed": FactoriesTrialChangedParams.self,
        "factories.trial.plan": FactoriesTrialPlanParams.self,
        "factories.update": FactoriesUpdateParams.self,
        "git.branches": CwdParams.self,
        "git.checkout": GitCheckoutParams.self,
        "git.commit": GitCommitParams.self,
        "git.diff": GitDiffParams.self,
        "git.log": GitLogParams.self,
        "git.message": GitMessageParams.self,
        "git.status": CwdParams.self,
        "git.suggestBranch": SuggestBranchParams.self,
        "git.sync": GitSyncParams.self,
        "github.cancelSignIn": LoginIdParams.self,
        "github.clone": GitHubCloneParams.self,
        "github.issues": GitHubIssuesParams.self,
        "github.repos": Empty.self,
        "github.setToken": GitHubTokenParams.self,
        "github.signIn": Empty.self,
        "github.signOut": Empty.self,
        "github.status": Empty.self,
        "home.agenda": HomeAgendaParams.self,
        "hooks.delete": HooksDeleteParams.self,
        "hooks.importClaude": HookImportParams.self,
        "hooks.list": HooksListParams.self,
        "hooks.save": HookSaveParams.self,
        "hooks.toggle": HookToggleParams.self,
        "hooks.try": HookTryParams.self,
        "inbox.list": Empty.self,
        "inbox.read": InboxReadParams.self,
        "learn.answer": LearnAnswerParams.self,
        "learn.save": LearnSaveParams.self,
        "library.add": LibraryPathParams.self,
        "library.list": Empty.self,
        "library.pin": LibraryPinParams.self,
        "library.relocate": LibraryRelocateParams.self,
        "library.remove": LibraryIdParams.self,
        "library.reorder": LibraryIdsParams.self,
        "library.restore": LibraryIdParams.self,
        "library.saved": LibrarySavedParams.self,
        "library.visual": LibraryIdParams.self,
        "mcp.add": McpAddParams.self,
        "mcp.detect": Empty.self,
        "mcp.list": McpListParams.self,
        "mcp.probe": McpProbeParams.self,
        "mcp.remove": McpNameParams.self,
        "mcp.setChat": McpSetChatParams.self,
        "mcp.setEnabled": McpSetEnabledParams.self,
        "mcp.setTool": McpSetToolParams.self,
        "mcp.status": McpStatusParams.self,
        "memory.add": MemoryAddParams.self,
        "memory.banks": Empty.self,
        "memory.export": MemoryExportParams.self,
        "memory.forget": MemoryIdParams.self,
        "memory.history": MemoryHistoryParams.self,
        "memory.list": MemoryListParams.self,
        "memory.recall": MemoryRecallParams.self,
        "memory.reindex": Empty.self,
        "memory.setLearning": MemoryLearningParams.self,
        "memory.status": Empty.self,
        "memory.tools": MemoryToolsParams.self,
        "memory.update": MemoryUpdateParams.self,
        "memory.wipe": MemoryWipeParams.self,
        "models.images": Empty.self,
        "models.list": ModelsListParams.self,
        "models.onDevice": Empty.self,
        "models.ping": ModelsPingParams.self,
        "onboarding.facts": OnboardingFactsParams.self,
        "onboarding.notes": Empty.self,
        "onboarding.projects": Empty.self,
        "onboarding.scan": OnboardingScanParams.self,
        "outside.enable": OutsideEnableParams.self,
        "outside.grants.activity": OutsideGrantsActivityParams.self,
        "outside.grants.revoke": OutsideGrantsRevokeParams.self,
        "outside.grants.update": OutsideGrantsUpdateParams.self,
        "outside.local": OutsideLocalParams.self,
        "outside.status": OutsideStatusParams.self,
        "packages.install": PackageParams.self,
        "packages.list": Empty.self,
        "packages.preview": PackageParams.self,
        "packages.remove": PackageParams.self,
        "packages.setEnabled": PackageEnableParams.self,
        "packages.setResource": PackageResourceParams.self,
        "packages.update": PackagesUpdateParams.self,
        "phones.cancelPair": Empty.self,
        "phones.list": Empty.self,
        "phones.pair": Empty.self,
        "phones.remove": PhonesRemoveParams.self,
        "projects.add": ProjectsAddParams.self,
        "projects.configure": ProjectsConfigureParams.self,
        "projects.coordinator.add": ProjectsCoordinatorAddParams.self,
        "projects.coordinator.configure": ProjectsCoordinatorConfigureParams.self,
        "projects.coordinator.get": ProjectsCoordinatorGetParams.self,
        "projects.coordinator.moveIn": ProjectsCoordinatorMoveInParams.self,
        "projects.coordinator.moveOut": ProjectsCoordinatorMoveOutParams.self,
        "projects.coordinator.remove": ProjectsCoordinatorRemoveParams.self,
        "projects.create": ProjectsCreateParams.self,
        "projects.files": FilesParams.self,
        "projects.list": Empty.self,
        "projects.listDir": ListDirParams.self,
        "projects.readFile": ReadFileParams.self,
        "projects.remove": ProjectsRemoveParams.self,
        "projects.writeFile": WriteFileParams.self,
        "providers.answer": ProviderAnswerParams.self,
        "providers.cancelLogin": LoginIdParams.self,
        "providers.list": Empty.self,
        "providers.login": ProviderLoginParams.self,
        "providers.logout": ProviderParams.self,
        "providers.models": ProviderParams.self,
        "providers.saveKey": ProviderKeyParams.self,
        "providers.setHidden": ProviderHiddenParams.self,
        "providers.verifyKey": ProviderKeyParams.self,
        "secrets.changed": SecretChangedParams.self,
        "server.private": ServerPrivateParams.self,
        "server.secrets": ServerSecretsParams.self,
        "sessions.abort": RefParams.self,
        "sessions.adopt": SessionsAdoptParams.self,
        "sessions.adoptBuild": SessionsAdoptBuildParams.self,
        "sessions.agentDraft": RefParams.self,
        "sessions.cancelMove": SessionsCancelMoveParams.self,
        "sessions.changes": ChangesParams.self,
        "sessions.commands": RefParams.self,
        "sessions.compact": RefParams.self,
        "sessions.configure": ConfigureParams.self,
        "sessions.continue": RefParams.self,
        "sessions.continueIn": ContinueInParams.self,
        "sessions.create": CreateSessionParams.self,
        "sessions.delete": RefParams.self,
        "sessions.diff": DiffParams.self,
        "sessions.dismissInterruption": RefParams.self,
        "sessions.edit": EditParams.self,
        "sessions.export": ExportParams.self,
        "sessions.finish": FinishParams.self,
        "sessions.fork": ItemParams.self,
        "sessions.fromIssue": SessionsFromIssueParams.self,
        "sessions.keep": RefParams.self,
        "sessions.list": ListSessionsParams.self,
        "sessions.live": Empty.self,
        "sessions.moveReview": RefParams.self,
        "sessions.moveToCloud": SessionsMoveToCloudParams.self,
        "sessions.moveToMac": SessionsMoveToMacParams.self,
        "sessions.navigate": NavigateParams.self,
        "sessions.open": RefParams.self,
        "sessions.pack": SessionsPackParams.self,
        "sessions.pr.address": AddressPrParams.self,
        "sessions.pr.create": CreatePrParams.self,
        "sessions.pr.draft": RefParams.self,
        "sessions.pr.get": RefParams.self,
        "sessions.processOutput": ProcessOutputParams.self,
        "sessions.processStop": ProcessStopParams.self,
        "sessions.queue.remove": QueueRemoveParams.self,
        "sessions.queue.steer": QueueRemoveParams.self,
        "sessions.regenerate": ItemParams.self,
        "sessions.rename": RenameParams.self,
        "sessions.respond": RespondParams.self,
        "sessions.restore": RestoreParams.self,
        "sessions.retire": SessionsRetireParams.self,
        "sessions.review": ReviewParams.self,
        "sessions.reviewFinding": ReviewFindingParams.self,
        "sessions.rewind": RewindParams.self,
        "sessions.side.resolve": SessionsSideResolveParams.self,
        "sessions.side.start": StartSideParams.self,
        "sessions.startFromRepo": SessionsStartFromRepoParams.self,
        "sessions.startOnCloud": SessionsStartOnCloudParams.self,
        "sessions.submit": SubmitParams.self,
        "sessions.subscribe": SubscribeParams.self,
        "sessions.switchBranch": SwitchBranchParams.self,
        "sessions.tree": RefParams.self,
        "sessions.unsubscribe": UnsubscribeParams.self,
        "sessions.worktree.adopted": WorktreeAdoptedParams.self,
        "settings.get": Empty.self,
        "settings.set": SettingsPatch.self,
        "skills.delete": SkillsDeleteParams.self,
        "skills.get": SkillPathParams.self,
        "skills.list": SkillsListParams.self,
        "skills.save": SkillSaveParams.self,
        "stats.activity": ActivityParams.self,
        "stats.budget.release": BudgetReleaseParams.self,
        "stats.budget.set": BudgetSetParams.self,
        "stats.budgets": Empty.self,
        "stats.export": SpendExportParams.self,
        "stats.items": SpendItemsParams.self,
        "stats.setup": Empty.self,
        "stats.spend": SpendParams.self,
        "stats.storage": Empty.self,
        "stats.storage.clean": StorageCleanParams.self,
        "subagents.delete": SubagentsDeleteParams.self,
        "subagents.get": SubagentPathParams.self,
        "subagents.list": SubagentsListParams.self,
        "subagents.save": SubagentSaveParams.self,
        "trash.restore": TrashRestoreParams.self,
        "usage.extras": ExtraCostParams.self,
        "usage.summary": UsageParams.self,
        "watchdog.dismiss": IdParams.self,
        "watchdog.list": Empty.self,
    ]
    /// What each method answers.
    public static let results: [String: any (Codable & Sendable).Type] = [
        "aboutMe.change": AboutMeChangeResult.self,
        "aboutMe.get": MemoryResult.self,
        "aboutMe.set": Empty.self,
        "aboutMe.undo": Empty.self,
        "agents.conversations": AgentPeopleResult.self,
        "agents.create": CreateSessionResult.self,
        "agents.decide": AgentsDecideResult.self,
        "agents.definition": AgentsDefinitionResult.self,
        "agents.deploy": AgentsDeployResult.self,
        "agents.export": AgentsExportResult.self,
        "agents.files": AgentFilesResult.self,
        "agents.files.add": AgentFilesAdded.self,
        "agents.files.delete": Empty.self,
        "agents.files.note": AgentFile.self,
        "agents.get": AgentGetResult.self,
        "agents.memory": AgentMemoryResult.self,
        "agents.move": AgentMoveResult.self,
        "agents.moveReview": AgentMoveReview.self,
        "agents.pause": Empty.self,
        "agents.retire": Empty.self,
        "agents.runNow": AgentRunNowResult.self,
        "agents.runs": AgentRunsResult.self,
        "agents.save": AgentSaveResult.self,
        "agents.status": AgentsStatusResult.self,
        "agents.templates": AgentTemplatesResult.self,
        "agents.trace": AgentTrace.self,
        "agents.triggers": AgentsTriggersResult.self,
        "agents.undo": Empty.self,
        "apps.allow": AppResult.self,
        "apps.close": Empty.self,
        "apps.conversation": AppConversationResult.self,
        "apps.open": AppResult.self,
        "apps.refresh": AppResult.self,
        "apps.revoke": AppResult.self,
        "apps.schedule": AppsScheduleResult.self,
        "apps.undo": AppResult.self,
        "automations.add": AutomationResult.self,
        "automations.dismissMigrationReport": Empty.self,
        "automations.get": AutomationDetail.self,
        "automations.list": AutomationsResult.self,
        "automations.migrationReport": MigrationReport.self,
        "automations.remove": Empty.self,
        "automations.restore": AutomationResult.self,
        "automations.run": AutomationRunResult.self,
        "automations.runs": AutomationsRunsResult.self,
        "automations.update": AutomationResult.self,
        "browser.liveInput": BrowserLiveInputResult.self,
        "browser.liveStart": BrowserLiveStartResult.self,
        "browser.liveStop": Empty.self,
        "browser.setSite": Empty.self,
        "browser.sites": BrowserSitesResult.self,
        "catalog.search": SearchResults.self,
        "channels.answerIn": Empty.self,
        "channels.approve": Empty.self,
        "channels.disconnect": Empty.self,
        "channels.letIn": Empty.self,
        "channels.prefer": Empty.self,
        "channels.slackCancel": Empty.self,
        "channels.slackCode": SlackWorkspace.self,
        "channels.slackKeys": ChannelsSlackKeysResult.self,
        "channels.slackMake": ChannelsSlackMakeResult.self,
        "channels.slackPage": ChannelsSlackPageResult.self,
        "channels.slackSignIn": ChannelsSlackSignInResult.self,
        "channels.slackSignOut": Empty.self,
        "channels.status": AgentChannels.self,
        "cloud.backup": CloudBackupResult.self,
        "cloud.cancel": Empty.self,
        "cloud.cancelSignIn": Empty.self,
        "cloud.connect": CloudStatus.self,
        "cloud.disconnect": Empty.self,
        "cloud.dismiss": Empty.self,
        "cloud.githubCancelSignIn": Empty.self,
        "cloud.githubSignIn": CloudGithubSignInResult.self,
        "cloud.githubSignOut": Empty.self,
        "cloud.githubStatus": GitHubStatus.self,
        "cloud.operation": CloudOperationResult.self,
        "cloud.pair": CloudStatus.self,
        "cloud.private": CloudStatus.self,
        "cloud.remove": Empty.self,
        "cloud.removeLeft": Empty.self,
        "cloud.rent": CloudStatus.self,
        "cloud.rentOptions": CloudRentOptionsResult.self,
        "cloud.restore": CloudStatus.self,
        "cloud.serverCommand": CloudServerCommandResult.self,
        "cloud.setup": CloudSetupResult.self,
        "cloud.signIn": CloudSignInResult.self,
        "cloud.signInOffered": CloudSignInOfferedResult.self,
        "cloud.sshCheck": CloudSshCheckResult.self,
        "cloud.sshInstall": CloudStatus.self,
        "cloud.status": CloudStatus.self,
        "cloud.update": CloudStatus.self,
        "comments.after": Empty.self,
        "comments.delete": Empty.self,
        "comments.list": CommentsListResult.self,
        "comments.resolve": Empty.self,
        "comments.send": CommentsSendResult.self,
        "comments.viewing": Empty.self,
        "computer.get": ComputerSettings.self,
        "computer.set": ComputerSettings.self,
        "computer.setApp": ComputerSettings.self,
        "connectors.adopt": ConnectorsAdoptResult.self,
        "connectors.calendars": ConnectorCalendarsResult.self,
        "connectors.cancel": Empty.self,
        "connectors.cloudApps": ConnectorsCloudAppsResult.self,
        "connectors.cloudRemove": Empty.self,
        "connectors.configure": Empty.self,
        "connectors.connect": ProviderLoginResult.self,
        "connectors.disconnect": Empty.self,
        "connectors.list": ConnectorsListResult.self,
        "connectors.setCalendar": Empty.self,
        "decisions.answer": DecisionAnswerResult.self,
        "decisions.get": DecisionsGetResult.self,
        "decisions.list": DecisionsListResult.self,
        "decisions.revise": DecisionAnswerResult.self,
        "endpoints.check": EndpointCheckResult.self,
        "endpoints.detect": EndpointsDetectResult.self,
        "endpoints.remove": Empty.self,
        "endpoints.save": EndpointSaveResult.self,
        "engine.hello": HelloResult.self,
        "engine.shutdown": Empty.self,
        "engine.status": EngineStatusResult.self,
        "factories.activate": FactoriesActivateResult.self,
        "factories.adopt": FactoriesAdoptResult.self,
        "factories.boards": FactoriesBoardsResult.self,
        "factories.cancel": FactoriesCancelResult.self,
        "factories.checkBase": FactoriesCheckBaseResult.self,
        "factories.conversation": FactoriesConversationResult.self,
        "factories.create": FactoriesCreateResult.self,
        "factories.diff": FactoriesDiffResult.self,
        "factories.discard": Empty.self,
        "factories.events": FactoriesEventsResult.self,
        "factories.file": FactoriesFileResult.self,
        "factories.files": FactoriesFilesResult.self,
        "factories.gate": FactoriesGateResult.self,
        "factories.get": FactoriesGetResult.self,
        "factories.intake": FactoriesIntakeResult.self,
        "factories.intake.pick": FactoriesIntakePickResult.self,
        "factories.items.add": FactoriesItemsAddResult.self,
        "factories.items.move": Empty.self,
        "factories.items.remove": Empty.self,
        "factories.job": FactoriesJobResult.self,
        "factories.jobs": FactoriesJobsResult.self,
        "factories.lightsOut": FactoriesLightsOutResult.self,
        "factories.lightsOut.seen": Empty.self,
        "factories.line": FactoriesLineResult.self,
        "factories.line.check": FactoriesLineCheckResult.self,
        "factories.line.set": FactoriesLineSetResult.self,
        "factories.list": FactoriesListResult.self,
        "factories.lookback.dismiss": Empty.self,
        "factories.lookback.save": FactoriesLookbackSaveResult.self,
        "factories.move": FactoriesMoveResult.self,
        "factories.move.cancel": FactoriesMoveCancelResult.self,
        "factories.move.review": FactoriesMoveReviewResult.self,
        "factories.notCovered": FactoriesNotCoveredResult.self,
        "factories.preview": FactoriesPreviewResult.self,
        "factories.release": FactoriesReleaseResult.self,
        "factories.requeue": FactoriesRequeueResult.self,
        "factories.resume": FactoriesResumeResult.self,
        "factories.retire": Empty.self,
        "factories.reverted": FactoriesRevertedResult.self,
        "factories.room": FactoriesRoomResult.self,
        "factories.rules.remove": Empty.self,
        "factories.rules.set": FactoriesRulesSetResult.self,
        "factories.rules.take": Empty.self,
        "factories.scenarios.remove": Empty.self,
        "factories.scenarios.set": FactoriesScenariosSetResult.self,
        "factories.scenarios.try": FactoriesScenariosTryResult.self,
        "factories.scenarios.write": FactoriesScenariosWriteResult.self,
        "factories.seen": Empty.self,
        "factories.start": Empty.self,
        "factories.startAnyway": FactoriesStartAnywayResult.self,
        "factories.startHere": FactoriesStartHereResult.self,
        "factories.stop": FactoriesStopResult.self,
        "factories.tracker": FactoriesTrackerResult.self,
        "factories.trial": FactoriesTrialResult.self,
        "factories.trial.changed": FactoriesTrialChangedResult.self,
        "factories.trial.plan": FactoriesTrialPlanResult.self,
        "factories.update": FactoriesUpdateResult.self,
        "git.branches": GitBranchesResult.self,
        "git.checkout": Empty.self,
        "git.commit": GitCommitResult.self,
        "git.diff": DiffResult.self,
        "git.log": GitLogResult.self,
        "git.message": GitMessageResult.self,
        "git.status": GitStatus.self,
        "git.suggestBranch": SuggestBranchResult.self,
        "git.sync": GitSyncResult.self,
        "github.cancelSignIn": Empty.self,
        "github.clone": GitHubCloneResult.self,
        "github.issues": GitHubIssuesResult.self,
        "github.repos": GitHubReposResult.self,
        "github.setToken": GitHubLogin.self,
        "github.signIn": GitHubSignInResult.self,
        "github.signOut": Empty.self,
        "github.status": GitHubStatus.self,
        "home.agenda": HomeAgenda.self,
        "hooks.delete": Trashed.self,
        "hooks.importClaude": HookImportResult.self,
        "hooks.list": HooksResult.self,
        "hooks.save": HookPathResult.self,
        "hooks.toggle": HookPathResult.self,
        "hooks.try": HookTryResult.self,
        "inbox.list": InboxListResult.self,
        "inbox.read": Empty.self,
        "learn.answer": Empty.self,
        "learn.save": LearnSaveResult.self,
        "library.add": LibraryEntryResult.self,
        "library.list": LibraryList.self,
        "library.pin": Empty.self,
        "library.relocate": LibraryEntryResult.self,
        "library.remove": Empty.self,
        "library.reorder": Empty.self,
        "library.restore": Empty.self,
        "library.saved": LibrarySavedResult.self,
        "library.visual": LibraryVisual.self,
        "mcp.add": Empty.self,
        "mcp.detect": McpDetectResult.self,
        "mcp.list": McpListResult.self,
        "mcp.probe": McpProbe.self,
        "mcp.remove": Empty.self,
        "mcp.setChat": Empty.self,
        "mcp.setEnabled": Empty.self,
        "mcp.setTool": Empty.self,
        "mcp.status": McpProbe.self,
        "memory.add": Empty.self,
        "memory.banks": MemoryBanksResult.self,
        "memory.export": MemoryExportResult.self,
        "memory.forget": Empty.self,
        "memory.history": MemoryHistoryResult.self,
        "memory.list": MemoryListResult.self,
        "memory.recall": MemoryRecallResult.self,
        "memory.reindex": MemoryReindexResult.self,
        "memory.setLearning": Empty.self,
        "memory.status": MemoryStatus.self,
        "memory.tools": MemoryToolsResult.self,
        "memory.update": Empty.self,
        "memory.wipe": MemoryCountResult.self,
        "models.images": ModelsImagesResult.self,
        "models.list": ModelsListResult.self,
        "models.onDevice": OnDeviceStatus.self,
        "models.ping": ModelsPingResult.self,
        "onboarding.facts": OnboardingFactsResult.self,
        "onboarding.notes": OnboardingNotesResult.self,
        "onboarding.projects": OnboardingProjectsResult.self,
        "onboarding.scan": OnboardingScanResult.self,
        "outside.enable": OutsideStatus.self,
        "outside.grants.activity": OutsideGrantsActivityResult.self,
        "outside.grants.revoke": Empty.self,
        "outside.grants.update": OutsideGrant.self,
        "outside.local": OutsideLocalResult.self,
        "outside.status": OutsideStatus.self,
        "packages.install": Empty.self,
        "packages.list": PackagesResult.self,
        "packages.preview": PackagePreview.self,
        "packages.remove": Empty.self,
        "packages.setEnabled": Empty.self,
        "packages.setResource": Empty.self,
        "packages.update": Empty.self,
        "phones.cancelPair": Empty.self,
        "phones.list": PhonesListResult.self,
        "phones.pair": PhonesPairResult.self,
        "phones.remove": PhonesRemoveResult.self,
        "projects.add": ProjectsAddResult.self,
        "projects.configure": ProjectsAddResult.self,
        "projects.coordinator.add": ProjectsCoordinatorAddResult.self,
        "projects.coordinator.configure": Empty.self,
        "projects.coordinator.get": ProjectsCoordinatorGetResult.self,
        "projects.coordinator.moveIn": Empty.self,
        "projects.coordinator.moveOut": Empty.self,
        "projects.coordinator.remove": ProjectsCoordinatorRemoveResult.self,
        "projects.create": ProjectsAddResult.self,
        "projects.files": FilesResult.self,
        "projects.list": ProjectsListResult.self,
        "projects.listDir": ListDirResult.self,
        "projects.readFile": ReadFileResult.self,
        "projects.remove": Empty.self,
        "projects.writeFile": Empty.self,
        "providers.answer": Empty.self,
        "providers.cancelLogin": Empty.self,
        "providers.list": ProvidersListResult.self,
        "providers.login": ProviderLoginResult.self,
        "providers.logout": Empty.self,
        "providers.models": ProviderModelsResult.self,
        "providers.saveKey": Empty.self,
        "providers.setHidden": Empty.self,
        "providers.verifyKey": ProviderVerifyResult.self,
        "secrets.changed": Empty.self,
        "server.private": ServerPrivateResult.self,
        "server.secrets": ServerSecretsResult.self,
        "sessions.abort": Empty.self,
        "sessions.adopt": SessionsAdoptResult.self,
        "sessions.adoptBuild": SessionsAdoptBuildResult.self,
        "sessions.agentDraft": AgentDraftResult.self,
        "sessions.cancelMove": Empty.self,
        "sessions.changes": ChangesResult.self,
        "sessions.commands": CommandsResult.self,
        "sessions.compact": Empty.self,
        "sessions.configure": Empty.self,
        "sessions.continue": Empty.self,
        "sessions.continueIn": CreateSessionResult.self,
        "sessions.create": CreateSessionResult.self,
        "sessions.delete": Empty.self,
        "sessions.diff": DiffResult.self,
        "sessions.dismissInterruption": DismissInterruptionResult.self,
        "sessions.edit": Empty.self,
        "sessions.export": ExportResult.self,
        "sessions.finish": Empty.self,
        "sessions.fork": CreateSessionResult.self,
        "sessions.fromIssue": SessionsFromIssueResult.self,
        "sessions.keep": Empty.self,
        "sessions.list": ListSessionsResult.self,
        "sessions.live": SessionsLiveResult.self,
        "sessions.moveReview": SessionMoveReview.self,
        "sessions.moveToCloud": SessionSummary.self,
        "sessions.moveToMac": SessionSummary.self,
        "sessions.navigate": NavigateResult.self,
        "sessions.open": Snapshot.self,
        "sessions.pack": SessionsPackResult.self,
        "sessions.pr.address": Empty.self,
        "sessions.pr.create": PrResult.self,
        "sessions.pr.draft": PrDraft.self,
        "sessions.pr.get": PrResult.self,
        "sessions.processOutput": ProcessOutputResult.self,
        "sessions.processStop": SessionsProcessStopResult.self,
        "sessions.queue.remove": Empty.self,
        "sessions.queue.steer": Empty.self,
        "sessions.regenerate": Empty.self,
        "sessions.rename": Empty.self,
        "sessions.respond": Empty.self,
        "sessions.restore": RestoreResult.self,
        "sessions.retire": Empty.self,
        "sessions.review": CreateSessionResult.self,
        "sessions.reviewFinding": Empty.self,
        "sessions.rewind": RewindResult.self,
        "sessions.side.resolve": Empty.self,
        "sessions.side.start": CreateSessionResult.self,
        "sessions.startFromRepo": SessionsStartFromRepoResult.self,
        "sessions.startOnCloud": SessionSummary.self,
        "sessions.submit": SubmitResult.self,
        "sessions.subscribe": SubscribeResult.self,
        "sessions.switchBranch": Empty.self,
        "sessions.tree": TreeResult.self,
        "sessions.unsubscribe": Empty.self,
        "sessions.worktree.adopted": Empty.self,
        "settings.get": EngineSettings.self,
        "settings.set": EngineSettings.self,
        "skills.delete": Trashed.self,
        "skills.get": SkillResult.self,
        "skills.list": SkillsResult.self,
        "skills.save": SkillSaveResult.self,
        "stats.activity": ActivityResult.self,
        "stats.budget.release": PiopioBudget.self,
        "stats.budget.set": PiopioBudget.self,
        "stats.budgets": Budgets.self,
        "stats.export": SpendExport.self,
        "stats.items": SpendItems.self,
        "stats.setup": SetupResult.self,
        "stats.spend": SpendResult.self,
        "stats.storage": StorageResult.self,
        "stats.storage.clean": StorageCleanResult.self,
        "subagents.delete": Trashed.self,
        "subagents.get": SubagentResult.self,
        "subagents.list": SubagentsResult.self,
        "subagents.save": SubagentSaveResult.self,
        "trash.restore": Empty.self,
        "usage.extras": ExtraCostSummary.self,
        "usage.summary": UsageSummary.self,
        "watchdog.dismiss": Empty.self,
        "watchdog.list": WatchdogListResult.self,
    ]
    /// What each notification carries.
    public static let notifications: [String: any (Codable & Sendable).Type] = [
        "apps.data": AppResult.self,
        "automations.changed": Empty.self,
        "browser.liveEnded": BrowserLiveEndedNotification.self,
        "browser.liveFrame": BrowserLiveFrameNotification.self,
        "budget.changed": BudgetChanged.self,
        "catalog.changed": CatalogChanged.self,
        "channels.changed": ChannelsChangedNotification.self,
        "cloud.auth": CloudAuthNotification.self,
        "cloud.operation": CloudOperationNotification.self,
        "comments.changed": CommentsChangedNotification.self,
        "connectors.auth": ConnectorAuthNotification.self,
        "connectors.changed": Empty.self,
        "decisions.changed": DecisionsChangedNotification.self,
        "decisions.finished": DecisionsFinishedNotification.self,
        "factory.changed": FactoryChangedNotification.self,
        "github.auth": GitHubAuthNotification.self,
        "inbox.changed": InboxChanged.self,
        "library.changed": Empty.self,
        "onboarding.found": OnboardingFoundNotification.self,
        "phones.changed": PhonesChangedNotification.self,
        "projects.changed": ProjectsChanged.self,
        "providers.auth": ProviderAuthNotification.self,
        "providers.changed": Empty.self,
        "providers.plan": ProvidersPlanNotification.self,
        "session.attention": SessionAttention.self,
        "session.events": SessionEventsNotification.self,
        "session.live": SessionLiveNotification.self,
        "watchdog.changed": Empty.self,
    ]
    /// What each request from the engine to the app carries.
    public static let reverseParams: [String: any (Codable & Sendable).Type] = [
        "app.consent": AppConsentParams.self,
        "app.tool": AppToolParams.self,
        "secrets.delete": SecretsDeleteParams.self,
        "secrets.get": SecretsGetParams.self,
        "secrets.set": SecretsSetParams.self,
    ]
    /// What the app answers each request from the engine with.
    public static let reverseResults: [String: any (Codable & Sendable).Type] = [
        "app.consent": AppConsentResult.self,
        "app.tool": AppToolResult.self,
        "secrets.delete": Empty.self,
        "secrets.get": SecretsGetResult.self,
        "secrets.set": Empty.self,
    ]
}
