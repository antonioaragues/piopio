import Foundation

/// Your rules for Review (docs/spec/56 SF54), in words: in Setup, and in what a job says of them at Ship.
public enum FactoryRuleWords {
    /// Under a rule in Setup: "Caught 3 times · you saved it on 4 Jan, from 3 jobs", "Caught once · you wrote it".
    public static func record(_ r: FactoryRule, calendar: Calendar = .current) -> String {
        let n = r.caught ?? 0
        let caught = n == 0 ? "Nothing caught yet" : n == 1 ? "Caught once" : n == 2 ? "Caught twice" : "Caught \(n) times"
        guard let from = r.from else { return "\(caught) · you wrote it" }
        var day = Date.FormatStyle(locale: Locale(identifier: "en_GB")).day().month(.abbreviated)
        day.timeZone = calendar.timeZone
        let saved = (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(r.at)).map { " on \($0.formatted(day))" } ?? ""
        return "\(caught) · you saved it\(saved), from \(from == 1 ? "1 job" : "\(from) jobs")"
    }

    public static func does(sends: Bool) -> String { sends ? "Sends it back" : "Tells you" }

    /// The ones a finished job breaks, the ones that send it back first.
    public static func broken(_ rules: [FactoryJobRule]) -> [FactoryJobRule] {
        let all = rules.filter { $0.result == .broken }
        return all.filter { $0.sends == true } + all.filter { $0.sends != true }
    }

    /// Under a broken one: "receipt.js line 42: it writes “€12.00” · your rule".
    public static func place(_ r: FactoryJobRule) -> String {
        let file = r.path.map { "\(($0 as NSString).lastPathComponent)\(r.line.map { " line \($0)" } ?? "")" }
        let at = [file, r.what].compactMap { $0 }.joined(separator: ": ")
        return [at, r.file == true ? "from REVIEW.md" : "your rule"].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// Of the rest of yours: "2 more of your rules hold · 1 was sent back for once, and fixed".
    public static func rest(_ rules: [FactoryJobRule]) -> String? {
        let mine = rules.filter { $0.file != true }
        let caught = mine.count { $0.caught == true && $0.result == .holds }
        let hold = mine.count { $0.result == .holds } - caught
        let unsaid = mine.count { $0.result == .unsaid }
        let more = broken(rules).isEmpty ? "" : " more"
        let said = [
            hold == 0 ? nil : hold == 1 ? "1\(more) of your rules holds" : "\(hold)\(more) of your rules hold",
            caught == 0 ? nil : caught == 1 ? "1 was sent back for once, and fixed" : "\(caught) were sent back for once, and fixed",
            unsaid == 0 ? nil : "Review said nothing of \(unsaid == 1 ? "1 rule" : "\(unsaid) rules")",
        ].compactMap { $0 }
        return said.isEmpty ? nil : said.joined(separator: " · ")
    }
}
