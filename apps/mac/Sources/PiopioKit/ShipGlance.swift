import Foundation

/// A finished factory job at a glance, for its card on Home (docs/spec/56 SF29): what wants your eyes apart from what's
/// proved, so the one requirement that isn't doesn't hide among nine that are.
public struct ShipGlance: Sendable {
    /// Evidence that isn't proof: what failed first, then what nothing proves, then what can't run here.
    public let look: [FactoryEvidence]
    /// What passed, in the brief's order; the project's check last.
    public let proved: [FactoryEvidence]
    /// The commit the evidence is about.
    public let commit: String?
    private let requirements: Int

    public init(_ evidence: [FactoryEvidence]) {
        let order = { (e: FactoryEvidence) in (e.requirement == "project" ? 1 : 0, Int(e.requirement) ?? 0) }
        let weight = { (e: FactoryEvidence) in e.result == .failed ? 0 : e.result == .unverified ? 1 : 2 }
        proved = evidence.filter { $0.result == .passed }.sorted { order($0) < order($1) }
        look = evidence.filter { $0.result != .passed }.sorted { weight($0) == weight($1) ? order($0) < order($1) : weight($0) < weight($1) }
        commit = evidence.first { $0.requirement != "reproduction" }?.commit
        requirements = evidence.count { Int($0.requirement) != nil }
    }

    /// "9 of 10 proved, and the project's check passes". Nothing when nothing passed.
    public var provedLine: String? {
        guard !proved.isEmpty else { return nil }
        let passed = proved.count { Int($0.requirement) != nil }
        let check = proved.contains { $0.requirement == "project" }
        if requirements == 0 { return check ? "The project's check passes" : "A test showed the bug before the fix" }
        let line = passed == requirements ? (requirements == 1 ? "Its one requirement is proved" : "All \(requirements) proved") : "\(passed) of \(requirements) proved"
        return check ? "\(line), and the project's check passes" : line
    }

    /// Why a piece of evidence wants a look, as a short heading.
    public static func heading(_ e: FactoryEvidence) -> String {
        switch (e.requirement, e.result) {
        case ("reproduction", _): "No test was proved to show the bug"
        case ("project", .failed): "The project's check failed"
        case ("project", .unverified): "The project's check proves nothing here"
        case ("project", _): "The project's check can't run here"
        case (_, .failed): "Failed: its check exits \(e.exit)"
        case (_, .notCovered): "Can't be checked here: run it yourself"
        case (_, _) where e.command.isEmpty: "Not proved: no command checks it"
        case (_, _) where e.failedOnBase == false: "Not proved: its check passes on the base too"
        default: "Not proved"
        }
    }
}

/// Text someone else wrote, split into prose and code, to draw the code in mono. Only that: nothing in it becomes a link
/// or a button (docs/spec/57 §7). Code is what's between backticks, a commit, or a file's path.
public enum CodeSpans {
    public struct Span: Equatable, Sendable {
        public let text: String
        public let code: Bool
        public init(_ text: String, code: Bool = false) { self.text = text; self.code = code }
    }

    public static func split(_ text: String) -> [Span] {
        var out: [Span] = []
        func add(_ s: Substring, code: Bool) {
            guard !s.isEmpty else { return }
            if let last = out.last, last.code == code, !code { out[out.count - 1] = Span(last.text + s) } else { out.append(Span(String(s), code: code)) }
        }
        var at = text.startIndex
        // A commit has a digit and a letter: "defaced" and "20261227" aren't one.
        let code = /`([^`\n]+)`|\b(?=[a-f]*[0-9])(?=[0-9]*[a-f])[0-9a-f]{7,40}\b|(?:[\w.@-]+\/)+[\w-][\w.-]*\.[A-Za-z]\w{0,5}\b/
        for match in text.matches(of: code) {
            add(text[at..<match.range.lowerBound], code: false)
            // A web address stays as written.
            let web = text[..<match.range.lowerBound].hasSuffix("://")
            add(match.1 ?? text[match.range], code: !web)
            at = match.range.upperBound
        }
        add(text[at...], code: false)
        return out
    }
}
