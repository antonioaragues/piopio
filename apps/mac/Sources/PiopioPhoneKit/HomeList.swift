import Foundation
import PiopioKit

/// Home's one list (docs/spec/57 PP9): what needs you, what's running, and then the Mac's sidebar.
public struct HomeList: Sendable {
    public struct Project: Sendable, Hashable, Identifiable {
        public var info: ProjectInfo
        /// Its conversations, without its coordinator and the coordinator's threads (docs/spec/61 CO14).
        public var sessions: [SessionSummary]
        /// Its coordinator, first on the project's page, and the threads it follows.
        public var coordinator: SessionSummary?
        public var threads: [SessionSummary] = []
        public var id: String { info.id }

        /// The threads in the Mac panel's groups, with the coordinator's proposals.
        public var grouped: CoordinatorThreads { CoordinatorThreads(threads: threads, proposals: coordinator?.sideProposals ?? []) }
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
        self.projects = projects.map { p in
            let all = listed.filter { ($0.projectPath ?? $0.cwd) == p.path }
            guard let ref = p.coordinator?.ref, let coordinator = all.first(where: { $0.ref.id == ref.id }) else { return Project(info: p, sessions: all) }
            let threads = all.filter { $0.side?.parent.id == ref.id }
            return Project(info: p, sessions: all.filter { $0.ref.id != ref.id && $0.side?.parent.id != ref.id }, coordinator: coordinator, threads: threads)
        }
        agents = listed.filter { $0.ref.kind == .agent && $0.ref.conversationId == nil }.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        let paths = Set(projects.map(\.path))
        chats = listed.filter { s in s.ref.kind == .thread && !(s.projectPath ?? s.cwd).map(paths.contains(_:)).orFalse }
    }

    /// The project a conversation coordinates, if it's a coordinator.
    public func project(coordinatedBy id: String) -> Project? { projects.first { $0.coordinator?.ref.id == id } }

    public var isEmpty: Bool { needsYou.isEmpty && running.isEmpty && projects.isEmpty && agents.isEmpty && chats.isEmpty }
}

private extension Optional where Wrapped == Bool {
    var orFalse: Bool { self ?? false }
}
