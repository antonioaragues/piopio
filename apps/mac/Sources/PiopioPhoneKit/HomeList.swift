import Foundation
import PiopioKit

/// Home's one list (docs/spec/57 PP9): what needs you, what's running, and then the Mac's sidebar.
public struct HomeList: Sendable {
    public struct Project: Sendable, Hashable, Identifiable {
        public var info: ProjectInfo
        public var sessions: [SessionSummary]
        public var id: String { info.id }
    }

    /// Oldest first: who has waited longest.
    public var needsYou: [Decision]
    public var running: [SessionSummary]
    public var projects: [Project]
    public var agents: [SessionSummary]
    public var chats: [SessionSummary]

    public init(sessions: [SessionSummary], projects: [ProjectInfo], decisions: [Decision], live: [String: SessionStatus]) {
        needsYou = decisions.sorted { ($0.at, $0.id) < ($1.at, $1.id) }
        let listed = sessions.filter(\.listedOnPhone).sorted { ($0.updatedAt, $0.id) > ($1.updatedAt, $1.id) }
        running = listed.filter { live[$0.id] == .running }
        self.projects = projects.map { p in Project(info: p, sessions: listed.filter { ($0.projectPath ?? $0.cwd) == p.path }) }
        agents = listed.filter { $0.ref.kind == .agent && $0.ref.conversationId == nil }.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        let paths = Set(projects.map(\.path))
        chats = listed.filter { s in s.ref.kind == .thread && !(s.projectPath ?? s.cwd).map(paths.contains(_:)).orFalse }
    }

    public var isEmpty: Bool { needsYou.isEmpty && running.isEmpty && projects.isEmpty && agents.isEmpty && chats.isEmpty }
}

private extension Optional where Wrapped == Bool {
    var orFalse: Bool { self ?? false }
}
