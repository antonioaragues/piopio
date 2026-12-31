import Foundation

// What the sidebar's lists show and what they fold (docs/spec/18 §24), apart from the views so it can be tested.

/// Which projects show their conversations: the one you're in, and those you unfolded yourself. The rest are one line.
public struct ProjectFolds: Equatable, Sendable {
    /// Unfolded by you: they stay so until you fold them.
    public private(set) var byHand: Set<String>
    /// The project you were in last. It keeps its conversations in view while you're on another kind of page.
    public private(set) var current: String?

    public init(byHand: Set<String> = [], current: String? = nil) {
        self.byHand = byHand
        self.current = current
    }

    public func isOpen(_ id: String) -> Bool { current == id || byHand.contains(id) }

    /// You opened something in this project: it unfolds, and the one that was open only for being current folds.
    public mutating func enter(_ id: String) { current = id }

    /// You clicked its row.
    public mutating func toggle(_ id: String) {
        if isOpen(id) {
            byHand.remove(id)
            if current == id { current = nil }
        } else {
            byHand.insert(id)
        }
    }

    /// As stored: the current project's id on the first line (empty: none), then those unfolded by hand.
    public init(raw: String) {
        let lines = raw.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        self.init(byHand: Set(lines.dropFirst().filter { !$0.isEmpty }), current: lines.first.flatMap { $0.isEmpty ? nil : $0 })
    }

    public var raw: String { ([current ?? ""] + byHand.sorted()).joined(separator: "\n") }
}

/// A list cut to its first rows, never hiding one that matters now.
public enum Shortlist {
    /// The first `limit` items in their order. Those that `must` show always do, and take the others' places first, so
    /// there are more than `limit` only when more than that must show.
    public static func pick<T>(_ items: [T], limit: Int, must: (T) -> Bool) -> (shown: [T], hidden: [T]) {
        var free = max(0, limit - items.filter(must).count)
        var shown: [T] = [], hidden: [T] = []
        for item in items {
            if must(item) { shown.append(item) }
            else if free > 0 { shown.append(item); free -= 1 }
            else { hidden.append(item) }
        }
        return (shown, hidden)
    }
}

/// A factory's row in its project, and the conversations of its jobs (docs/spec/56 §5.1).
public enum FactoryRow {
    /// Under the name: what it is, and what it's doing. What waits for you is the row's count.
    public static func line(_ state: Factory.State, working: Int) -> String {
        if state == .stopped { return "Factory · stopped" }
        return working > 0 ? "Factory · \(working) working" : "Factory"
    }

    /// The project's factories, in an order that doesn't move with their work. Not the drafts: they do nothing yet.
    public static func shown(_ factories: [Factory], project: String) -> [Factory] {
        factories.filter { $0.project == project && $0.state != .draft }.sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
    }

    /// A job's conversations at one of its stations, oldest first: Review has one for each time it read the change.
    public static func conversations(_ sessions: [SessionSummary], job: String, station: String) -> [SessionSummary] {
        sessions.filter { $0.factory?.job == job && $0.factory?.station == station }.sorted { $0.createdAt < $1.createdAt }
    }

    /// The job's name, from its conversation's title: "Implement · Dark mode" at Implement is "Dark mode".
    public static func job(title: String, station: String) -> String {
        let lead = "\(station) · "
        return title.hasPrefix(lead) ? String(title.dropFirst(lead.count)) : title
    }
}

/// A message as one plain line, for a row's preview: no Markdown marks, no line breaks.
public enum PreviewLine {
    public static func plain(_ text: String) -> String {
        var s = text.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        s = s.replacingOccurrences(of: #"(?m)^\s*(#{1,6}|[-*+>]|\d+\.)\s+"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"\*\*|__|`+"#, with: "", options: .regularExpression)
        return s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}

/// How long ago a row last changed, as the sidebar says it at the row's right (docs/design/j3-ideas): "now", "12m",
/// "3h", "2d", "5w", "4mo", "2y". Only for a row that isn't running, waiting on you or failed: those show their mark.
public enum RowAgo {
    public static func short(since date: Date, now: Date = Date()) -> String {
        let s = max(0, now.timeIntervalSince(date))
        let day = 86_400.0
        switch s {
        case ..<60: return "now"
        case ..<3600: return "\(Int(s / 60))m"
        case ..<day: return "\(Int(s / 3600))h"
        case ..<(7 * day): return "\(Int(s / day))d"
        case ..<(30 * day): return "\(Int(s / (7 * day)))w"
        case ..<(365 * day): return "\(Int(s / (30 * day)))mo"
        default: return "\(Int(s / (365 * day)))y"
        }
    }
}

/// The lines that hang side conversations from the one they came from (docs/design/j3-ideas), worked out from the
/// depths of a list in the order it's drawn (each row right after its parent and its parent's earlier children).
public enum SidebarTree {
    public struct Shape: Equatable, Sendable {
        /// No later row at the same depth under the same parent: its line stops at its elbow.
        public var last: Bool
        /// For each level above it (1 ..< depth), whether that level's line goes on past this row.
        public var through: [Bool]
        public init(last: Bool, through: [Bool]) {
            self.last = last
            self.through = through
        }
    }

    public static func shapes(_ depths: [Int]) -> [Shape] {
        func goesOn(after i: Int, at level: Int) -> Bool {
            for d in depths[(i + 1)...] {
                if d < level { return false }
                if d == level { return true }
            }
            return false
        }
        return depths.indices.map { i in
            let depth = depths[i]
            guard depth > 0 else { return Shape(last: true, through: []) }
            return Shape(last: !goesOn(after: i, at: depth), through: (1 ..< depth).map { goesOn(after: i, at: $0) })
        }
    }
}
