import Foundation

/// A finished factory job at a glance, for its card on Home (docs/spec/56 SF29): what wants your eyes apart from what's
/// proved, so the one requirement that isn't doesn't hide among nine that are.
public struct ShipGlance: Sendable {
    /// Evidence that isn't proof: what failed first, then what nothing proves, then what can't run here.
    public let look: [FactoryEvidence]
    /// What passed, in the brief's order; then the project's check, and your scenarios last.
    public let proved: [FactoryEvidence]
    /// The commit the evidence is about.
    public let commit: String?
    private let requirements: Int
    private let scenarios: String?

    public init(_ evidence: [FactoryEvidence]) {
        let order = FactoryScenarios.order
        let weight = { (e: FactoryEvidence) in e.scenario != nil && e.scenario?.critical != true ? 3 : e.result == .failed ? 0 : e.result == .unverified ? 1 : 2 }
        proved = evidence.filter { $0.result == .passed }.sorted { order($0) < order($1) }
        look = evidence.filter { $0.result != .passed }.sorted { weight($0) == weight($1) ? order($0) < order($1) : weight($0) < weight($1) }
        commit = evidence.first { $0.requirement != "reproduction" }?.commit
        requirements = evidence.count { Int($0.requirement) != nil }
        scenarios = FactoryScenarios.passing(evidence).map { "\($0.replacing(" pass", with: "")) scenarios pass" }
    }

    /// "9 of 10 proved, and the project's check passes". Nothing when nothing passed.
    public var provedLine: String? {
        guard !proved.isEmpty else { return nil }
        let ours = proved.contains { $0.scenario == nil }
        return [ours ? provedOfTheJob : nil, scenarios].compactMap { $0 }.joined(separator: " · ")
    }

    private var provedOfTheJob: String {
        let passed = proved.count { Int($0.requirement) != nil }
        let check = proved.contains { $0.requirement == "project" }
        if requirements == 0 { return check ? "The project's check passes" : "A test showed the bug before the fix" }
        let line = passed == requirements ? (requirements == 1 ? "Its one requirement is proved" : "All \(requirements) proved") : "\(passed) of \(requirements) proved"
        return check ? "\(line), and the project's check passes" : line
    }

    /// Why a piece of evidence wants a look, as a short heading.
    public static func heading(_ e: FactoryEvidence) -> String {
        if let s = e.scenario {
            return e.result == .failed ? (s.critical == true ? "A scenario fails" : "A scenario that isn't critical fails") : "A scenario proves nothing here"
        }
        return switch (e.requirement, e.result) {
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

extension FactoryEvidence {
    /// What its command ran, by the runner's own totals: "3 passed · 1 skipped". The reproduction's test fails on purpose.
    public var ran: String? {
        guard let c = counts else { return nil }
        if requirement == "reproduction", result == .passed, c.failed > 0 { return "\(c.failed) failed, as \(c.failed == 1 ? "it" : "they") should" }
        let said = [c.failed > 0 ? "\(c.failed) failed" : nil, c.passed > 0 ? "\(c.passed) passed" : nil, c.skipped > 0 ? "\(c.skipped) skipped" : nil].compactMap { $0 }
        return said.isEmpty ? "no test ran" : said.joined(separator: " · ")
    }

    /// The tests it names, each once: a runner may say a failed one again at the end.
    public var named: [Test] {
        var seen: Set<String> = []
        return (tests ?? []).filter { seen.insert("\($0.result.rawValue) \($0.name)").inserted }
    }

    /// Where and how it ran: "On dcc246c · exit 1 · run twice".
    public var run: String {
        ["On \(commit.prefix(7))", "exit \(exit)", attempts == 2 ? "run twice" : attempts > 2 ? "run \(attempts) times" : nil].compactMap { $0 }.joined(separator: " · ")
    }
}

extension FactoryJob {
    /// A Triage that had nothing to decide (docs/spec/56 SF3): the item was yours already. It's drawn as skipped, not done.
    public func skipped(_ station: FactoryStation) -> Bool {
        station.kind == .triage && ((item.issue == nil && item.automation == nil) || item.requeueOf != nil)
    }

    /// A Check that left something without proof: it's drawn with "!", not with a tick.
    public func unproved(_ station: FactoryStation) -> Bool {
        station.kind == .check && evidence.contains { $0.requirement != "reproduction" && $0.result != .passed }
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

/// What's worth a closer look in a finished job (docs/spec/56 SF44), in words: the engine says what the diff touches,
/// and these are the same on Home's card and on the job's page.
public enum CloserLook {
    public static func title(_ what: FactoryLookReason.What) -> String {
        switch what {
        case .ci: "Changes what CI runs"
        case .agents: "Changes what agents are told"
        case .data: "Changes stored data"
        case .key: "May hold a key"
        case .dependency: "Adds a dependency"
        case .yours: "One of your paths"
        case .size: "A lot to read at once"
        }
    }

    /// Which files, or which dependencies and where; code between backticks. At most three, and how many more.
    public static func detail(_ reason: FactoryLookReason, _ look: FactoryLook, files: Int) -> String {
        if reason.what == .size { return "\(look.lines) lines in \(files == 1 ? "1 file" : "\(files) files"). Send Back can ask for parts" }
        let paths = short(reason.paths)
        return reason.names.map { "\(short($0)) in \(paths)" } ?? paths
    }

    private static func short(_ all: [String]) -> String {
        all.prefix(3).map { "`\($0)`" }.joined(separator: ", ") + (all.count > 3 ? " and \(all.count - 3) more" : "")
    }

    /// The files the reasons name, once each. Empty when it's only long.
    public static func paths(_ look: FactoryLook) -> [String] {
        look.reasons.flatMap(\.paths).reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }

    /// "12 fewer lines", when the existing tests a job changed lose more than they gain.
    public static func fewerTestLines(_ job: FactoryJob) -> String? {
        let fewer = (job.diff ?? []).filter { job.testsChanged.contains($0.path) }.reduce(0) { $0 + $1.removed - $1.added }
        return fewer > 0 ? "\(fewer) fewer line\(fewer == 1 ? "" : "s")" : nil
    }

    /// A few quiet words for an ordinary change. Nothing when there's something to look at, or nobody looked.
    public static func quiet(_ job: FactoryJob) -> String? {
        guard let look = job.look, look.reasons.isEmpty, look.lines <= 100, job.testsChanged.isEmpty else { return nil }
        return "small, nothing sensitive"
    }

    /// A folder or file you picked, as the project names it: "src/billing/". Nothing for the project itself or what's outside it.
    public static func path(of url: URL, in folder: URL) -> String? {
        let root = folder.resolvingSymlinksInPath().pathComponents
        let picked = url.resolvingSymlinksInPath()
        let parts = picked.pathComponents
        guard parts.count > root.count, Array(parts.prefix(root.count)) == root else { return nil }
        return parts.dropFirst(root.count).joined(separator: "/") + (url.hasDirectoryPath ? "/" : "")
    }
}
