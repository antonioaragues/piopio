import Foundation

/// A factory's work on a schedule (docs/spec/56 SF46), in words and as its sheet edits it.
public enum FactorySchedules {
    public static let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    /// "every Monday at 09:00", with its time zone when it isn't this Mac's.
    public static func words(_ s: FactorySchedule, here: TimeZone = .current) -> String {
        let when = switch s.every {
        case .day: "every day"
        case .weekday: "every weekday"
        case .week: "every \(days[min(max(s.day ?? 1, 0), 6)])"
        case .month: "every month on day \(s.day ?? 1)"
        }
        let zone = s.tz.flatMap { $0 == here.identifier ? nil : " (\($0.split(separator: "/").last.map { $0.replacingOccurrences(of: "_", with: " ") } ?? $0) time)" } ?? ""
        return "\(when) at \(s.at)\(zone)"
    }

    /// "next on 4 January", or "next today".
    public static func next(_ ms: Double, now: Date = Date(), calendar: Calendar = .current) -> String {
        let date = Date(timeIntervalSince1970: ms / 1000)
        if calendar.isDate(date, inSameDayAs: now) { return "next today" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.timeZone = calendar.timeZone
        f.dateFormat = "d MMMM"
        return "next on \(f.string(from: date))"
    }

    /// What's said under the sheet: "that week is skipped".
    public static func skipped(_ every: FactorySchedule.Every) -> String {
        let time = switch every {
        case .day, .weekday: "day"
        case .week: "week"
        case .month: "month"
        }
        return "If the last one is still under way, that \(time) is skipped."
    }
}

public extension FactorySchedule {
    /// The schedule a factory has, as it's sent back to change it.
    init(_ s: FactoryScheduleOn) {
        self.init(every: Every(rawValue: s.every.rawValue) ?? .week, day: s.day, at: s.at, what: s.what, tz: s.tz)
    }

    /// The same work at the same times, whether or not both say their time zone.
    func same(as other: FactorySchedule?) -> Bool {
        guard let other else { return false }
        return every == other.every && day == other.day && at == other.at && what == other.what && (tz == nil || other.tz == nil || tz == other.tz)
    }
}

/// The “Work on a schedule” sheet as you fill it in.
public struct ScheduleDraft: Equatable, Sendable {
    public var every = FactorySchedule.Every.week
    public var weekday = 1
    public var monthday = 1
    public var hour = 9
    public var minute = 0
    public var what = ""
    private var tz: String?
    private var saved: FactorySchedule?

    public init() {}

    public init(_ s: FactorySchedule) {
        every = s.every
        if s.every == .week { weekday = s.day ?? 1 }
        if s.every == .month { monthday = s.day ?? 1 }
        let parts = s.at.split(separator: ":").compactMap { Int($0) }
        if parts.count == 2 { (hour, minute) = (parts[0], parts[1]) }
        what = s.what
        tz = s.tz
        saved = s
    }

    /// The schedule to save, or nothing while it doesn't say what to do. New times are this Mac's; a change of words
    /// keeps the time zone it had.
    public var schedule: FactorySchedule? {
        let what = what.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !what.isEmpty else { return nil }
        let new = FactorySchedule(every: every, day: every == .week ? weekday : every == .month ? monthday : nil, at: String(format: "%02d:%02d", hour, minute), what: what)
        guard let saved, saved.every == new.every, saved.day == new.day, saved.at == new.at else { return new }
        return FactorySchedule(every: new.every, day: new.day, at: new.at, what: what, tz: tz)
    }
}
