import Foundation

// The Automations page as an agenda (docs/spec/27 §4, docs/design/sections), apart from the view so it can be tested.

/// What waits for you, then what's on by when it comes: day by day, then what starts when something happens. What you
/// paused goes last.
public enum AutomationAgenda {
    public struct Group: Identifiable, Equatable, Sendable {
        public enum Kind: Hashable, Sendable { case waiting, day(Date), event, unscheduled, paused }
        public let kind: Kind
        public var automations: [Automation]
        public var id: Kind { kind }
    }

    public static func groups(_ list: [Automation], now: Date = Date(), calendar: Calendar = .current) -> [Group] {
        var waiting: [Automation] = [], events: [Automation] = [], loose: [Automation] = [], paused: [Automation] = []
        var days: [Date: [Automation]] = [:]
        for a in list {
            if a.lastStatus == .waiting { waiting.append(a) }
            else if !a.enabled { paused.append(a) }
            else if a.lastStatus == .running { days[calendar.startOfDay(for: now), default: []].append(a) }
            else if a.on != .time { events.append(a) }
            // One that's overdue runs as soon as it can: today.
            else if let at = date(a) { days[calendar.startOfDay(for: max(at, now)), default: []].append(a) }
            else { loose.append(a) }
        }
        let when = { (a: Automation) in a.lastStatus == .running ? Date.distantPast : date(a) ?? .distantFuture }
        var out: [Group] = []
        let add = { (kind: Group.Kind, list: [Automation]) in if !list.isEmpty { out.append(Group(kind: kind, automations: list)) } }
        add(.waiting, waiting)
        for day in days.keys.sorted() { add(.day(day), days[day]!.sorted { when($0) < when($1) }) }
        add(.event, events)
        add(.unscheduled, loose)
        add(.paused, paused)
        return out
    }

    /// The one that runs next on its own.
    public static func next(_ list: [Automation]) -> Automation? {
        list.filter { $0.enabled && $0.on == .time && $0.next != nil }.min { $0.next! < $1.next! }
    }

    /// Its when, without the hour the row already says: "Every Monday at 09:00" is "Every Monday".
    public static func days(_ label: String) -> String {
        label.replacingOccurrences(of: #"(,| at) \d{1,2}:\d{2}$"#, with: "", options: .regularExpression)
    }

    public static func date(_ a: Automation) -> Date? { a.next.map { Date(timeIntervalSince1970: $0 / 1000) } }
}
