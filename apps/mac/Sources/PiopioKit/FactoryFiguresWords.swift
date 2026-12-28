import Foundation

/// How a factory did, in words (docs/spec/56 SF52, SF53): the figures on top of History, and a merge that was undone.
public enum FactoryFiguresWords {
    public struct Tile: Equatable, Identifiable {
        public let name: String
        public let value: String
        /// The four weeks before; none when nothing ended then.
        public let before: String?
        /// Something was reverted.
        public var bad = false
        public var id: String { name }
    }

    /// Nothing to show while no job ended in either period.
    public static func isEmpty(_ f: FactoryFigures) -> Bool { f.now.ended == 0 && f.before.ended == 0 }

    /// "14 jobs ended · compared with the 4 weeks before".
    public static func note(_ f: FactoryFigures) -> String {
        let ended = f.now.ended == 0 ? "No job ended" : f.now.ended == 1 ? "1 job ended" : "\(f.now.ended) jobs ended"
        return f.before.ended == 0 ? ended : "\(ended) · compared with the 4 weeks before"
    }

    public static func tiles(_ f: FactoryFigures) -> [Tile] {
        func tile(_ name: String, bad: Bool = false, _ value: (FactoryPeriod) -> String) -> Tile {
            Tile(name: name, value: value(f.now), before: f.before.ended == 0 ? nil : "\(value(f.before)) before", bad: bad)
        }
        func each(_ p: FactoryPeriod, _ words: (Double) -> String) -> String { p.shipped == 0 ? "–" : words(Double(p.shipped)) }
        return [
            tile("Shipped") { "\($0.shipped)" },
            tile("Your time per shipped job") { p in each(p) { time(p.youMs / $0) } },
            tile("Right first time") { p in each(p) { _ in "\(p.firstTime) of \(p.shipped)" } },
            tile("Cost per shipped job") { p in each(p) { usd(p.usd / $0) } },
            tile("Reverted", bad: f.now.reverted > 0) { "\($0.reverted)" },
        ]
    }

    /// "Why jobs went back · 6 times", and "Check 3 · Your Send Back 2 · Review 1".
    public static func returns(_ f: FactoryFigures) -> (title: String, detail: String)? {
        let n = f.returns.reduce(0) { $0 + $1.n }
        guard n > 0 else { return nil }
        return ("Why jobs went back · \(n == 1 ? "once" : "\(n) times")", f.returns.map { "\($0.you == true ? "Your Send Back" : $0.who) \($0.n)" }.joined(separator: " · "))
    }

    /// "Didn't ship · 3 jobs, $4.80", and "2 cancelled · 1 failed".
    public static func unshipped(_ f: FactoryFigures) -> (title: String, detail: String)? {
        let u = f.unshipped
        guard u.n > 0 else { return nil }
        let ended = [(u.ended.cancelled, "cancelled"), (u.ended.failed, "failed"), (u.ended.declined, "declined")].compactMap { n, word in n.map { "\($0) \(word)" } }
        return ("Didn't ship · \(u.n == 1 ? "1 job" : "\(u.n) jobs"), \(usd(u.usd))", ended.joined(separator: " · "))
    }

    /// "Reverted 2 days after merging · PR #437, reverted by #445".
    public static func reverted(_ job: FactoryJob) -> String? {
        job.reverted.map { reverted($0, pr: job.pr?.number, endedAt: job.endedAt) }
    }

    static func reverted(_ r: FactoryJob.Reverted, pr number: Int?, endedAt: String?) -> String {
        let pr = number.map { "PR #\($0)" }
        if r.byYou == true { return ["Reverted · you marked it", pr].compactMap { $0 }.joined(separator: " · ") }
        let by = r.pr.map { "reverted by #\($0)" } ?? r.sha.map { "reverted in \($0.prefix(7))" }
        return ["Reverted\(after(endedAt, r.at))", [pr, by].compactMap { $0 }.joined(separator: ", ")].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private static func after(_ merged: String?, _ undone: String) -> String {
        guard let from = merged.flatMap(date), let to = date(undone), to >= from else { return "" }
        let hours = Int(to.timeIntervalSince(from) / 3600)
        if hours < 1 { return " within an hour of merging" }
        if hours < 24 { return " \(hours == 1 ? "1 hour" : "\(hours) hours") after merging" }
        return " \(hours / 24 == 1 ? "1 day" : "\(hours / 24) days") after merging"
    }

    private static func date(_ iso: String) -> Date? {
        (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(iso)) ?? (try? Date.ISO8601FormatStyle().parse(iso))
    }

    static func time(_ ms: Double) -> String {
        let minutes = Int((ms / 60_000).rounded())
        if minutes < 1 { return ms > 0 ? "<1 min" : "0 min" }
        return minutes < 60 ? "\(minutes) min" : minutes % 60 == 0 ? "\(minutes / 60) h" : "\(minutes / 60) h \(minutes % 60) min"
    }

    static func usd(_ v: Double) -> String { v > 0 && v < 0.01 ? "<$0.01" : String(format: "$%.2f", v) }
}
