import Foundation

/// What the sidebar's lists show (docs/design/sidebar-filter): the filter centred on the hairline under the pages. Its
/// defaults are the sidebar as it always was, so it only says something once you change one. It is the sidebar's view
/// alone: nothing is hidden anywhere else, and the areas (Settings › General) still decide what exists at all.
public struct SidebarFilter: Equatable, Sendable {
    /// Which rows show by what they're doing.
    public enum Status: String, CaseIterable, Sendable {
        case everything
        /// Waiting for your answer: the yolk dot.
        case needsYou
        /// Running now: the grey ring.
        case working
    }

    /// How recent a project's conversations must be to show; older ones fold into "N earlier conversations".
    public enum Updated: String, CaseIterable, Sendable {
        case threeDays, week
        /// Every row: nothing folds, and no list stops at a few.
        case anyTime
    }

    public var showsAgents = true
    public var showsProjects = true
    public var showsChats = true
    public var status = Status.everything
    public var updated = Updated.threeDays

    public init() {}

    public static let standard = SidebarFilter()

    public var isStandard: Bool { self == .standard }

    /// What differs from the usual sidebar, in its order, as a few words each: for VoiceOver and the icon's help.
    public var changes: [String] {
        var out: [String] = []
        if !showsAgents { out.append("Agents hidden") }
        if !showsProjects { out.append("Projects hidden") }
        if !showsChats { out.append("Conversations hidden") }
        switch status {
        case .everything: break
        case .needsYou: out.append("Only what needs you")
        case .working: out.append("Only what's working")
        }
        switch updated {
        case .threeDays: break
        case .week: out.append("From the last week")
        case .anyTime: out.append("From any time")
        }
        return out
    }

    /// How many filters are on: the number on the icon.
    public var count: Int { changes.count }

    /// How long a conversation stays live in its project's list, or nil for always.
    public var window: TimeInterval? {
        switch updated {
        case .threeDays: 3 * 86_400
        case .week: 7 * 86_400
        case .anyTime: nil
        }
    }

    /// Whether a row doing this shows.
    public func shows(waiting: Bool, working: Bool) -> Bool {
        switch status {
        case .everything: true
        case .needsYou: waiting
        case .working: working
        }
    }

    /// As stored: the names of what differs from the usual, comma separated. Unknown names are ignored.
    public init(raw: String) {
        let names = Set(raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) })
        showsAgents = !names.contains("noAgents")
        showsProjects = !names.contains("noProjects")
        showsChats = !names.contains("noChats")
        status = names.contains("needs") ? .needsYou : names.contains("working") ? .working : .everything
        updated = names.contains("any") ? .anyTime : names.contains("week") ? .week : .threeDays
    }

    public var raw: String {
        [!showsAgents ? "noAgents" : nil, !showsProjects ? "noProjects" : nil, !showsChats ? "noChats" : nil,
         status == .needsYou ? "needs" : status == .working ? "working" : nil,
         updated == .week ? "week" : updated == .anyTime ? "any" : nil]
            .compactMap { $0 }.joined(separator: ",")
    }

    /// Filtering by name: every word of the query is somewhere in the title, whatever the case or accents.
    public static func matches(_ title: String, query: String) -> Bool {
        let words = fold(query).split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return true }
        let t = fold(title)
        return words.allSatisfy { t.contains($0) }
    }

    private static func fold(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }
}
