import PiopioKit
import SwiftUI

/// What the one sidebar selects (docs/design v2): its type decides the content view. Replaces the Build · Chat ·
/// Agents modes and their separate selections. Stored as a string (`@AppStorage("sidebarItem")`).
enum SidebarItem: Hashable {
    case home
    /// A section's full list ("Projects · 6", "N more ›").
    case index(SidebarSection)
    /// A project (its id). There's no project page (docs/spec/18 §19): it opens the project's New conversation page, or
    /// its board or settings when asked through "projectTab".
    case project(String)
    /// A project's board (the project's id, docs/spec/26): the "Board" row under the project.
    case board(String)
    /// A Build session or a project chat session.
    case session(String)
    case agent(String)
    case chat(String)
    /// A start page (docs/design/start-pages): what a sidebar + opens. Nothing exists until you start.
    case start(StartKind)
    /// A new session in a project (its id): the composer alone, in place of the old sheet.
    case newSession(String)
    /// Automations (docs/spec/27): the list, filtered to a runner ("piopio" or an agent's id) or a project when given.
    case automations(String?)
    /// One automation (its id): the sentence, what it's told, while you're away, its runs.
    case automation(String)
    /// Factories (docs/spec/56): with one factory the row opens it; with none or several, this page.
    case factories
    /// A factory (its id): Line or Setup.
    case factory(String)
    /// A factory's job (its id): its stations as a timeline, ending in its gate.
    case factoryJob(String)
    /// The Library (docs/spec/35 §4): what Piopio and your agents made.
    case library
    /// An app (its file, docs/spec/35 §15): the page, and the conversation about it beside it.
    case app(String)
    /// Overview (docs/spec/34): what Piopio costs; filtered to one agent when given (its "$… this month" opens it).
    /// Not a sidebar row (OV1): the footer's cost line and ⌘K open it.
    case overview(String?)
    /// What's New for a version (docs/design/updates ③): the sidebar row after an update, and About Piopio's pages.
    case whatsNew(String)
    /// The downloaded update before it's installed (docs/design/updates ②): the chip's "See every change".
    case update

    var raw: String {
        switch self {
        case .home: "home"
        case .automations(let filter): filter.map { "automations:\($0)" } ?? "automations"
        case .automation(let id): "automation:\(id)"
        case .factories: "factories"
        case .factory(let id): "factory:\(id)"
        case .factoryJob(let id): "factoryjob:\(id)"
        case .library: "library"
        case .app(let path): "app:\(path)"
        case .overview(let agent): agent.map { "overview:\($0)" } ?? "overview"
        case .whatsNew(let version): "whatsnew:\(version)"
        case .update: "update"
        case .index(let s): "index:\(s.rawValue)"
        case .project(let id): "project:\(id)"
        case .board(let id): "board:\(id)"
        case .session(let id): "session:\(id)"
        case .agent(let id): "agent:\(id)"
        case .chat(let id): "chat:\(id)"
        case .start(let kind): "start:\(kind.rawValue)"
        case .newSession(let id): "newsession:\(id)"
        }
    }

    init(raw: String) {
        let parts = raw.split(separator: ":", maxSplits: 1).map(String.init)
        let value = parts.count > 1 ? parts[1] : ""
        switch parts.first {
        // Needs you was a page of its own; it is part of Home now (docs/spec/21 D2).
        case "needs": self = .home
        case "index": self = SidebarSection(rawValue: value).map { .index($0) } ?? .home
        case "project": self = .project(value)
        case "board": self = .board(value)
        case "session": self = .session(value)
        case "agent": self = .agent(value)
        case "chat": self = .chat(value)
        case "start": self = StartKind(rawValue: value).map { .start($0) } ?? .home
        case "newsession": self = .newSession(value)
        case "automations": self = .automations(value.isEmpty ? nil : value)
        case "automation": self = .automation(value)
        case "factories": self = .factories
        case "factory": self = value.isEmpty ? .factories : .factory(value)
        case "factoryjob": self = value.isEmpty ? .factories : .factoryJob(value)
        case "library": self = .library
        case "app": self = value.isEmpty ? .library : .app(value)
        case "overview": self = .overview(value.isEmpty ? nil : value)
        case "whatsnew": self = value.isEmpty ? .home : .whatsNew(value)
        case "update": self = .update
        default: self = .home
        }
    }

    /// A page you pass through: Back (Esc, Close, Done) returns to where you were before it, never to it.
    var isTransient: Bool {
        switch self {
        case .start, .newSession, .whatsNew, .update: true
        default: false
        }
    }

    /// The id the engine knows (a thread, session or agent), for "you're looking at it".
    var engineId: String? {
        switch self {
        case .session(let id), .agent(let id), .chat(let id): id
        default: nil
        }
    }
}

/// What a start page makes.
enum StartKind: String, CaseIterable, Hashable {
    case chat, agent, project
}

enum SidebarSection: String, CaseIterable, Identifiable {
    case pinned, projects, agents, chats
    var id: String { rawValue }
    /// "Chats" are "Conversations" (docs/spec/18 §6): the ones with no project.
    var title: String { self == .chats ? "Conversations" : rawValue.capitalized }
}

extension EngineController {
    /// Which kind of item an engine id is (conversations, sessions, agents, projects).
    func item(for id: String) -> SidebarItem? {
        if threads.contains(where: { $0.ref.id == id }) { return .chat(id) }
        if buildSessions.contains(where: { $0.ref.id == id }) { return .session(id) }
        if agents.contains(where: { $0.ref.id == id }) { return .agent(id) }
        if projects.contains(where: { $0.id == id }) { return .project(id) }
        return nil
    }

    /// The project a session belongs to.
    func project(of session: SessionSummary) -> ProjectInfo? {
        projects.first { $0.path == (session.projectPath ?? session.cwd) }
    }
}

extension Notification.Name {
    /// Object: a `SidebarItem.raw` string.
    static let selectItem = Notification.Name("piopio.selectItem")
}
