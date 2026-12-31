import Foundation

/// What an issue is called, whichever place it comes from (docs/spec/56 SF31): "#412" on GitHub, "ENG-123" in Linear or Jira.
/// `ref` is which one it is among all of a factory's, as the engine's `refs` take it.
public enum FactoryIssues {
    /// Where issues come from besides GitHub, in the order they're shown.
    public static let trackers: [FactoryTracker] = [.linear, .jira]

    /// The app whose sign-in reads it, among the connectors: Jira's is Atlassian's.
    public static func connector(_ tracker: FactoryTracker) -> String { tracker == .jira ? "atlassian" : "linear" }

    public static func name(_ number: Int, _ key: String?) -> String { key ?? "#\(number)" }

    static func ref(_ tracker: FactoryTracker?, _ number: Int, _ key: String?) -> String {
        tracker.map { "\($0.rawValue):\(name(number, key))" } ?? "#\(number)"
    }

    /// "GitHub", "Linear", "Jira".
    public static func place(_ tracker: FactoryTracker?) -> String {
        switch tracker {
        case .linear: "Linear"
        case .jira: "Jira"
        case nil: "GitHub"
        }
    }

    /// "in Linear", "on GitHub".
    public static func at(_ tracker: FactoryTracker?) -> String { "\(tracker == nil ? "on" : "in") \(place(tracker))" }

    /// Whose people are yours there (SF33): "your workspace".
    public static func home(_ tracker: FactoryTracker?) -> String {
        switch tracker {
        case .linear: "your workspace"
        case .jira: "your Jira site"
        case nil: "the repository"
        }
    }

    /// What a source narrows down: Linear's teams, Jira's projects.
    public static func team(_ tracker: FactoryTracker) -> String { tracker == .jira ? "project" : "team" }

    /// "Open on GitHub", "Open in Linear".
    public static func open(_ tracker: FactoryTracker?) -> String { "Open \(at(tracker))" }

    /// Refs as the engine takes them: GitHub's by number, a tracker's as they are.
    public static func split(_ refs: some Sequence<String>) -> (numbers: [Int], refs: [String]) {
        let all = refs.sorted()
        return (all.compactMap { $0.hasPrefix("#") ? Int($0.dropFirst()) : nil }.sorted(), all.filter { !$0.hasPrefix("#") })
    }

    /// The tracker's own words for a priority; nothing for none.
    public static func priority(_ p: Int?, _ tracker: FactoryTracker? = .linear) -> String? {
        switch p {
        case 1: tracker == .jira ? "Highest" : "Urgent"
        case 2: "High"
        case 3: "Medium"
        case 4: "Low"
        default: nil
        }
    }
}

public extension FactoryItem.Issue {
    var name: String { FactoryIssues.name(number, key) }
}
public extension FactoryIntakeEntry {
    var name: String { FactoryIssues.name(number, key) }
    var ref: String { FactoryIssues.ref(tracker, number, key) }
}
public extension FactoryMatch {
    var name: String { FactoryIssues.name(number, key) }
    var ref: String { FactoryIssues.ref(tracker, number, key) }
}
public extension FactoryTrial {
    var name: String? { issue.map { FactoryIssues.name($0, key) } }
    var ref: String? { issue.map { FactoryIssues.ref(tracker, $0, key) } }
}
public extension Factory.Last {
    var name: String { issue.map { FactoryIssues.name($0, key) } ?? "“\(title)”" }
}
public extension FactoryJob.SameFile {
    var name: String? { issue.map { FactoryIssues.name($0, key) } }
}
public extension FactoryFailures.Job {
    var name: String { issue.map { FactoryIssues.name($0, key) } ?? "“\(title)”" }
}
public extension FactoriesActivateResult.Left {
    var name: String { FactoryIssues.name(number, key) }
}

public extension Factory {
    /// The source it has in a tracker, as it's sent back to change it.
    func source(_ tracker: FactoryTracker) -> FactoryTrackerSource? {
        (tracker == .jira ? sources?.jira : sources?.linear).map(FactoryTrackerSource.init)
    }
}

public extension FactoryTrackerSource {
    /// The source a factory has, as it's sent back to change it.
    init(_ s: FactoryTrackerOn) {
        self.init(
            account: s.account, team: .init(id: s.team.id, name: s.team.name), label: s.label,
            state: s.state.map { .init(id: $0.id, name: $0.name) }, assignee: s.assignee.map { .init(id: $0.id, name: $0.name) }, jql: s.jql, maxEstimate: s.maxEstimate,
            move: s.move.map { m in .init(started: m.started.map { .init(id: $0.id, name: $0.name) }, review: m.review.map { .init(id: $0.id, name: $0.name) }, done: m.done.map { .init(id: $0.id, name: $0.name) }) },
            comment: s.comment
        )
    }

    /// "Engineering, labeled factory, in Todo": what it takes.
    var filter: String { jql.map { "JQL: \($0)" } ?? [team.name, label.map { "labeled \($0)" }, state.map { "in \($0.name)" }, assignee.map { "assigned to \($0.name)" }].compactMap { $0 }.joined(separator: ", ") }

    /// Setup's row: "Engineering · labeled `factory` · moves the issue as the job goes".
    var row: String {
        if let jql { return ["\(team.name) · JQL `\(jql)`", writes ?? "nothing is written there"].joined(separator: " · ") }
        return ([team.name, label.map { "labeled `\($0)`" }, state.map { "in \($0.name)" }, assignee.map { "assigned to \($0.name)" }].compactMap { $0 } + [writes ?? "nothing is written there"]).joined(separator: " · ")
    }

    /// What it does there as a job goes, if anything.
    var writes: String? {
        switch (move != nil, comment == true) {
        case (true, true): "moves the issue and keeps a comment as the job goes"
        case (true, false): "moves the issue as the job goes"
        case (false, true): "keeps a comment as the job goes"
        case (false, false): nil
        }
    }
}

/// The “Issues from Linear” and “Issues from Jira” sheets as you fill it in: ids for its menus, "" for Any.
public struct TrackerDraft: Equatable, Sendable {
    public var team = ""
    public var label = ""
    public var state = ""
    public var assignee = ""
    public var estimate = ""
    public var moves = false
    public var started = ""
    public var review = ""
    public var done = ""
    public var comment = false
    /// Jira: a query of your own in place of the label, the status and the person.
    public var ownQuery = false
    public var jql = ""

    public init() {}

    public init(_ s: FactoryTrackerSource) {
        team = s.team.id
        label = s.label ?? ""
        state = s.state?.id ?? ""
        assignee = s.assignee?.id ?? ""
        estimate = s.maxEstimate.map { $0.rounded() == $0 ? "\(Int($0))" : "\($0)" } ?? ""
        moves = s.move != nil
        started = s.move?.started?.id ?? ""
        review = s.move?.review?.id ?? ""
        done = s.move?.done?.id ?? ""
        comment = s.comment ?? false
        ownQuery = s.jql != nil
        jql = s.jql ?? ""
    }

    /// What a team's workflow suggests for what's still empty; a state of another team's goes.
    public mutating func suggest(_ c: FactoriesTrackerResult) {
        let there = Set(c.states.map(\.id))
        for path in [\Self.state, \.started, \.review, \.done] where !there.contains(self[keyPath: path]) { self[keyPath: path] = "" }
        guard started.isEmpty, review.isEmpty, done.isEmpty else { return }
        let going = c.states.filter { $0.type == "started" }
        let looked = going.first { $0.name.localizedCaseInsensitiveContains("review") }
        started = going.first { $0.id != looked?.id }?.id ?? ""
        review = looked?.id ?? ""
        done = c.states.first { $0.type == "completed" }?.id ?? ""
    }

    /// The source to save, or what's missing in words.
    public func source(_ c: FactoriesTrackerResult, account: String?, tracker: FactoryTracker = .linear) -> Result<FactoryTrackerSource, Problem> {
        guard let t = c.teams.first(where: { $0.id == team }) else { return .failure(Problem("Pick a \(FactoryIssues.team(tracker)).")) }
        let own = tracker == .jira && ownQuery
        let query = jql.trimmingCharacters(in: .whitespacesAndNewlines)
        if own, query.isEmpty { return .failure(Problem("Type the JQL, or pick a label, a status or a person instead.")) }
        let label = own ? "" : label.trimmingCharacters(in: .whitespaces)
        let state = own ? nil : c.states.first { $0.id == state }
        let person = own ? nil : c.people.first { $0.id == assignee }
        if !own, label.isEmpty, state == nil, person == nil { return .failure(Problem("Pick a label, a state or a person: without one it would take every issue of the \(FactoryIssues.team(tracker)).")) }
        let size = estimate.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        let most = Double(size)
        if !size.isEmpty, most == nil || most! <= 0 { return .failure(Problem("The largest estimate is a number above 0.")) }
        func at(_ id: String) -> FactoriesTrackerResult.State? { c.states.first { $0.id == id } }
        var move: FactoryTrackerSource.Move?
        if moves {
            let m = FactoryTrackerSource.Move(started: at(started).map { .init(id: $0.id, name: $0.name) }, review: at(review).map { .init(id: $0.id, name: $0.name) }, done: at(done).map { .init(id: $0.id, name: $0.name) })
            if m.started == nil, m.review == nil, m.done == nil { return .failure(Problem("Pick a state to move it to, or turn that off.")) }
            move = m
        }
        return .success(FactoryTrackerSource(account: account, team: .init(id: t.id, name: t.name), label: label.isEmpty ? nil : label, state: state.map { .init(id: $0.id, name: $0.name) }, assignee: person.map { .init(id: $0.id, name: $0.name) }, jql: own ? query : nil, maxEstimate: most, move: move, comment: comment ? true : nil))
    }

    public struct Problem: Error, Equatable, Sendable {
        public let text: String
        init(_ text: String) { self.text = text }
    }
}
