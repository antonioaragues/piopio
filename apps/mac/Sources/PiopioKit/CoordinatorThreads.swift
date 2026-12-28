import Foundation

/// Where a coordinator's thread goes in the Threads panel (docs/spec/61 §4.2).
public enum ThreadGroup: String, CaseIterable, Sendable {
    /// It asks something, failed, or stopped halfway.
    case needsYou = "Needs you"
    /// Not working, with changes (or nobody could count them) on a branch nobody merged or discarded.
    case ready = "Ready to review"
    case working = "Working"
    /// Merged, discarded, or ended with nothing to merge.
    case done = "Done"
}

extension SessionSummary {
    /// Its group, or nil when it isn't a side conversation.
    public var threadGroup: ThreadGroup? {
        guard let side else { return nil }
        switch side.state {
        case .needsYou, .failed: return .needsYou
        case .queued, .working: return .working
        // Not counted isn't none: its branch may have work nobody has seen.
        case .done, .stopped: return worktree != nil && worktree?.finished == nil && side.files != 0 ? .ready : .done
        }
    }
}

/// A coordinator's threads and proposals, as its panel and its row in the sidebar count them.
public struct CoordinatorThreads: Sendable {
    public let proposals: [SessionSummary.SideProposal]
    private let groups: [ThreadGroup: [SessionSummary]]

    public init(threads: [SessionSummary], proposals: [SessionSummary.SideProposal] = [], now: Date = Date()) {
        // The date alone is enough: a proposal lasts a week.
        self.proposals = proposals.filter { p in
            guard let end = ISO8601DateFormatter.withFractions.date(from: p.expiresAt) ?? ISO8601DateFormatter().date(from: p.expiresAt) else { return true }
            return end > now
        }
        var groups = Dictionary(grouping: threads.filter { $0.threadGroup != nil }) { $0.threadGroup! }
        for (group, list) in groups {
            // Oldest first, so nothing moves while you read; what ended, latest first.
            groups[group] = list.sorted { group == .done ? $0.updatedAt > $1.updatedAt : $0.createdAt < $1.createdAt }
        }
        self.groups = groups
    }

    public subscript(_ group: ThreadGroup) -> [SessionSummary] { groups[group] ?? [] }

    /// The threads with a change to this file (its path in the project) that nobody merged or discarded, oldest first.
    public func changing(_ path: String) -> [SessionSummary] {
        groups.values.joined().filter { $0.worktree != nil && $0.worktree?.finished == nil && $0.side?.paths?.contains(path) == true }.sorted { $0.createdAt < $1.createdAt }
    }

    /// How many wait for your answer, proposals included.
    public var waiting: Int { self[.needsYou].count + proposals.count }
    public var isWorking: Bool { self[.working].contains { $0.side?.state == .working } }
    public var isEmpty: Bool { groups.isEmpty && proposals.isEmpty }
}

/// A thread's brief as you read it: without the note Piopio adds for the thread itself (the engine's THREAD_NOTE).
public func threadBrief(_ text: String) -> String {
    text.components(separatedBy: "\n\n").filter { !$0.hasPrefix("(You're a thread of this project's coordinator") }.joined(separator: "\n\n")
}
