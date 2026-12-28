import Foundation

/// Lights out (docs/spec/56 SF56), in words: what it needs before you can turn it on, and how a job's merge is told.
public enum FactoryLightsOutWords {
    public struct Need: Sendable, Hashable, Identifiable {
        public enum What: Sendable { case merges, checks, trust }
        public let what: What
        public let text: String
        public let done: Bool
        public var id: What { what }
    }

    /// The three things it needs, done or not.
    public static func needs(_ n: FactoriesLightsOutResult) -> [Need] {
        let merges = n.merges >= n.of
        let checks: String = if let error = n.error { "GitHub couldn’t say what \(n.branch) requires: \(error)" }
            else if n.required.isEmpty { "GitHub requires no check on \(n.branch)." }
            else { "GitHub requires \(n.required.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))) on \(n.branch)" }
        return [
            Need(what: .merges, text: merges ? "Its last \(n.of) merges done, none reverted" : "\(n.merges) of its last \(n.of) merges done, none reverted", done: merges),
            Need(what: .checks, text: checks, done: n.error == nil && !n.required.isEmpty),
            Need(what: .trust, text: n.trusted ? "You trust the project" : "You don’t trust the project yet: do it in the project’s settings", done: n.trusted),
        ]
    }

    public static func ready(_ n: FactoriesLightsOutResult) -> Bool { needs(n).allSatisfy(\.done) }

    /// Who merged a shipped job: "merged on its own", "merged by you", "merged by ana on GitHub".
    public static func merged(_ job: FactoryJob) -> String {
        if job.mergedItself == true { return "merged on its own" }
        // Merged from Piopio is by you; a merge GitHub reports names who made it.
        if job.merged != nil || job.ops.contains(where: { $0.what == .merge && $0.result?.hasPrefix("merged") == true }) { return "merged by you" }
        return "merged \(job.mergedBy.map { "by \($0) on GitHub" } ?? "on GitHub")"
    }

    /// The strip after a revert, until you've seen it.
    public static func off(_ f: Factory) -> FactoryHolds.Words? {
        guard let l = f.lightsOff, l.seen != true else { return nil }
        return FactoryHolds.Words(title: "Back to Hands-off · a merge was reverted", note: "\(l.pr.map { "PR #\($0)" } ?? "“\(l.title)”") was undone. It asks you before each merge again, and Lights out needs 10 more merges.")
    }
}
