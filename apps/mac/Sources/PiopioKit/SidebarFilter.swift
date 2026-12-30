import Foundation

/// What the sidebar's lists show (docs/design/sidebar-filter): the filter on the hairline under the pages. Its defaults are
/// the sidebar as it always was, so the filter only says something once you change one. It is the sidebar's view
/// alone: nothing is hidden anywhere else, and the areas (Settings › General) still decide what exists at all.
public struct SidebarFilter: Equatable, Sendable {
    public var showsAgents = true
    public var showsProjects = true
    public var showsChats = true
    /// A project's conversations quiet for 3 days show too, instead of folding into "N earlier".
    public var showsEarlier = false
    /// Every agent, project and conversation, instead of a few of each and "N more ›".
    public var fullLists = false
    /// Side conversations fold into a "2 side" chip on the conversation they came from.
    public var foldsSides = false

    public init() {}

    public static let standard = SidebarFilter()

    public var isStandard: Bool { self == .standard }

    /// What differs from the usual sidebar, in its order, as a few words each.
    public var changes: [String] {
        var out: [String] = []
        if !showsAgents { out.append("No agents") }
        if !showsProjects { out.append("No projects") }
        if !showsChats { out.append("No conversations") }
        if showsEarlier { out.append("Earlier shown") }
        if fullLists { out.append("Every row") }
        if foldsSides { out.append("Sides folded") }
        return out
    }

    /// The filter's own words, on the hairline: empty when nothing changed, two changes at most, then how many more.
    public var summary: String {
        let c = changes
        return c.count > 2 ? "\(c[0]) +\(c.count - 1)" : c.joined(separator: " · ")
    }

    /// Every section, every conversation, nothing folded.
    public static let everything: SidebarFilter = {
        var f = SidebarFilter()
        f.showsEarlier = true
        f.fullLists = true
        return f
    }()

    /// As stored: the names of what differs from the usual, comma separated. Unknown names are ignored.
    public init(raw: String) {
        let names = Set(raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) })
        showsAgents = !names.contains("noAgents")
        showsProjects = !names.contains("noProjects")
        showsChats = !names.contains("noChats")
        showsEarlier = names.contains("earlier")
        fullLists = names.contains("full")
        foldsSides = names.contains("foldSides")
    }

    public var raw: String {
        [!showsAgents ? "noAgents" : nil, !showsProjects ? "noProjects" : nil, !showsChats ? "noChats" : nil,
         showsEarlier ? "earlier" : nil, fullLists ? "full" : nil, foldsSides ? "foldSides" : nil]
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

/// Side conversations folded under the conversation they came from: which rows of a nested list stay, and how many
/// sides each parent holds (docs/spec/24 §6 nests them; the filter can fold them).
public enum SideFolds {
    /// `rows` as `MainSidebar.nested` gives them: each with its depth and the id of the conversation it came from. A
    /// side shows only while its parent shows and was unfolded.
    public static func visible<T>(_ rows: [(T, Int)], id: (T) -> String, parent: (T) -> String?, open: Set<String>) -> [(T, Int)] {
        var shown = Set<String>()
        var out: [(T, Int)] = []
        for (row, depth) in rows {
            let keep = depth == 0 || parent(row).map { shown.contains($0) && open.contains($0) } ?? true
            if keep { out.append((row, depth)); shown.insert(id(row)) }
        }
        return out
    }

    /// How many sides came from each conversation in `rows`, directly.
    public static func counts<T>(_ rows: [(T, Int)], parent: (T) -> String?) -> [String: Int] {
        var out: [String: Int] = [:]
        for (row, depth) in rows where depth > 0 { if let p = parent(row) { out[p, default: 0] += 1 } }
        return out
    }
}
