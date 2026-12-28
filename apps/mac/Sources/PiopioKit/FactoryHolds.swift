import Foundation

/// The words for a line that stopped or waits by itself, and for jobs that change the same files (docs/spec/56 SF16,
/// SF23). Code goes between backticks, for `Text.withCode`.
public enum FactoryHolds {
    public struct Words: Equatable, Sendable {
        public let title: String
        public let note: String
    }

    /// Why it's on hold, and when it goes on.
    public static func words(_ h: FactoryHold, now: Date = Date(), calendar: Calendar = .current) -> Words {
        switch h.what {
        case .main:
            let names = (h.checks ?? []).map { "`\($0.name)`" }
            let what = names.isEmpty ? "A check" : names.count > 3 ? "\(names.prefix(2).joined(separator: ", ")) and \(names.count - 2) more" : list(names)
            return Words(title: "On hold: \(h.branch ?? "main") is failing on GitHub", note: "\(what) failed on `\((h.commit ?? "").prefix(7))`. New jobs start when it passes.")
        case .budget:
            return Words(title: "On hold: today's \(usd(h.usd ?? 0)) is spent", note: "New jobs start at midnight.")
        case .plan:
            let who = h.who ?? "model"
            let title = h.credits == true ? "On hold: \(who) is out of credits" : "On hold: your \(who) plan reached its limit"
            guard let until = h.until else { return Words(title: title, note: h.credits == true ? "It tries again every hour, and the line goes on once there are more." : "It tries again every hour, and the line goes on once there's room.") }
            return Words(title: title, note: "It resets \(when(Date(timeIntervalSince1970: until / 1000), now: now, calendar: calendar)), and the line goes on then.")
        }
    }

    /// Three jobs in a row that failed alike.
    public static func words(_ f: FactoryFailures) -> Words {
        Words(title: "The line stopped: three jobs in a row failed at \(f.name)", note: "All with the same error: `\(f.error.replacingOccurrences(of: "`", with: "'"))` · \(list(f.jobs.map { $0.issue.map { "#\($0)" } ?? "“\($0.title)”" }))")
    }

    /// "Also changed by #415 Dark receipts", its files and where that job is.
    public static func words(_ s: FactoryJob.SameFile) -> Words {
        let first = s.files.first.map { "`\(($0 as NSString).lastPathComponent)`" } ?? ""
        let more = s.files.count > 1 ? " and \(s.files.count - 1) more" : ""
        return Words(title: "Also changed by \(s.issue.map { "#\($0) " } ?? "")\(s.title)", note: "\(first)\(more) · \(place(s)). Whichever merges second has to be updated and checked again.")
    }

    /// The link to that job.
    public static func open(_ s: FactoryJob.SameFile) -> String { s.issue.map { "Open #\($0)" } ?? "Open It" }

    private static func place(_ s: FactoryJob.SameFile) -> String {
        switch s.status {
        case .waitingYou: "waits for you at \(s.station)"
        case .waitingCi: "waiting for CI"
        default: "still at \(s.station)"
        }
    }

    private static func when(_ date: Date, now: Date, calendar: Calendar) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.dateFormat = "HH:mm"
        let time = f.string(from: date)
        if calendar.isDate(date, inSameDayAs: now) { return "at \(time)" }
        f.dateFormat = "EEE d MMM"
        return "on \(f.string(from: date)) at \(time)"
    }

    private static func usd(_ v: Double) -> String { v.rounded() == v ? "$\(Int(v))" : String(format: "$%.2f", v) }

    private static func list(_ parts: [String]) -> String {
        parts.count < 2 ? parts.joined() : "\(parts.dropLast().joined(separator: ", ")) and \(parts.last!)"
    }
}
