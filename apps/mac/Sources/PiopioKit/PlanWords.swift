import Foundation

/// How a coding agent's plan reads where the app shows it (docs/spec/67 QP5, docs/design/plan-and-steering): Settings ›
/// Models, the model picker's agent row, the composer's notice and Overview. Only what the agent itself said
/// (`AgentPlan`), never a guess.
public enum PlanWords {
    /// How full a window is: amber from 90%, and when used up.
    public enum Level: Equatable, Sendable { case normal, near, full }

    /// One window as Settings shows it: "Session", 42, "resets 18:30".
    public struct Row: Equatable, Sendable {
        public let label: String
        public let percent: Double
        public let reset: String?
        public let level: Level
    }

    /// The picker and the notice don't use a reading older than this (the agent may have reset since).
    public static let freshFor: TimeInterval = 60 * 60

    public static func level(_ percent: Double) -> Level { percent >= 100 ? .full : percent >= 90 ? .near : .normal }

    /// "42%": whole percents, as the context notice says them.
    public static func percent(_ value: Double) -> String { "\(Int(min(100, max(0, value)).rounded(.down)))%" }

    /// "Session", "Week", "Opus week".
    public static func label(_ w: PlanWindow) -> String {
        switch w.kind {
        case .session: "Session"
        case .weekly: "Week"
        case .weeklyModel: "\(w.model ?? "Model") week"
        case .monthly: "Month"
        }
    }

    /// The window's name inside a sentence: "session", "week", "Opus week".
    static func noun(_ w: PlanWindow) -> String { w.kind == .weeklyModel ? label(w) : label(w).lowercased() }

    public static func date(_ w: PlanWindow) -> Date? { w.resetsAt.flatMap(ISODate.parse) }

    /// When it resets, as the clock reads it: "18:30" today, "Thu 23:00" another day (in this Mac's locale).
    public static func when(_ date: Date, now: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        let time = DateFormatter()
        time.locale = locale
        time.timeZone = calendar.timeZone
        time.setLocalizedDateFormatFromTemplate("jmm")
        if calendar.isDate(date, inSameDayAs: now) { return time.string(from: date) }
        let day = DateFormatter()
        day.locale = locale
        day.timeZone = calendar.timeZone
        day.setLocalizedDateFormatFromTemplate("EEE")
        return "\(day.string(from: date)) \(time.string(from: date))"
    }

    /// "resets 18:30", "back at 18:30" when used up, "back Thu 23:00" another day.
    public static func reset(_ w: PlanWindow, now: Date, calendar: Calendar = .current, locale: Locale = .current) -> String? {
        guard let at = date(w), at > now else { return nil }
        let clock = when(at, now: now, calendar: calendar, locale: locale)
        if level(w.percent) != .full { return "resets \(clock)" }
        return calendar.isDate(at, inSameDayAs: now) ? "back at \(clock)" : "back \(clock)"
    }

    /// Settings › Models: every window, in the agent's order.
    public static func rows(_ plan: AgentPlan, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> [Row] {
        plan.windows.map { Row(label: label($0), percent: $0.percent, reset: reset($0, now: now, calendar: calendar, locale: locale), level: level($0.percent)) }
    }

    /// "As Claude Code said at 14:32".
    public static func asOf(_ plan: AgentPlan, agent: String, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String? {
        guard let at = ISODate.parse(plan.checkedAt) else { return nil }
        let clock = when(at, now: now, calendar: calendar, locale: locale)
        return calendar.isDate(at, inSameDayAs: now) ? "As \(agent) said at \(clock)" : "As \(agent) said \(clock)"
    }

    public static func fresh(_ plan: AgentPlan, now: Date = Date()) -> Bool {
        guard let at = ISODate.parse(plan.checkedAt) else { return false }
        return now.timeIntervalSince(at) < freshFor
    }

    /// The windows that hold `model`: the session, the week, and its own week ("Opus week" for "Opus 5.5"). A window that
    /// already reset doesn't count.
    public static func counting(_ plan: AgentPlan, model: String, now: Date = Date()) -> [PlanWindow] {
        let name = model.lowercased()
        return plan.windows.filter { w in
            if let at = date(w), at <= now { return false }
            guard w.kind == .weeklyModel else { return true }
            guard let family = w.model?.lowercased().split(separator: " ").first else { return false }
            return name.contains(family)
        }
    }

    /// The fullest of them; a used-up one first, the whole plan before one model's week.
    static func fullest(_ windows: [PlanWindow]) -> PlanWindow? {
        windows.max { a, b in a.percent != b.percent ? a.percent < b.percent : (a.kind == .weeklyModel && b.kind != .weeklyModel) }
    }

    /// The picker's agent row: under 50% nothing; then "92% of the session" after the model and the plan; used up, the
    /// whole line ("Session used up · back at 18:30"), in amber.
    public struct PickerLine: Equatable, Sendable {
        public let text: String
        /// Replaces the line instead of following it.
        public let replaces: Bool
        public let warn: Bool
    }

    public static func picker(_ plan: AgentPlan, model: String, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> PickerLine? {
        guard fresh(plan, now: now), let top = fullest(counting(plan, model: model, now: now)), top.percent >= 50 else { return nil }
        if level(top.percent) == .full {
            let back = reset(top, now: now, calendar: calendar, locale: locale).map { " · \($0)" } ?? ""
            return PickerLine(text: "\(label(top)) used up\(back)", replaces: true, warn: true)
        }
        return PickerLine(text: "\(percent(top.percent)) of the \(noun(top))", replaces: false, warn: false)
    }

    /// One of the agent's models in the picker's side menu, when a full window holds it: "back at 18:30".
    public static func held(_ plan: AgentPlan, model: String, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String? {
        guard fresh(plan, now: now), let top = fullest(counting(plan, model: model, now: now)), level(top.percent) == .full else { return nil }
        return reset(top, now: now, calendar: calendar, locale: locale) ?? "used up"
    }

    /// The composer's notice (QP5): the fullest window of the model's between 90% and full. `key` tells one window
    /// from another, so a notice you closed stays closed until the next one.
    public struct Notice: Equatable, Sendable {
        public let key: String
        public let title: String
        public let detail: String?
    }

    public static func notice(_ plan: AgentPlan, agent: String, model: String, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> Notice? {
        guard fresh(plan, now: now), let top = fullest(counting(plan, model: model, now: now)), level(top.percent) == .near else { return nil }
        let detail = date(top).map { at in
            calendar.isDate(at, inSameDayAs: now) ? "it resets at \(when(at, now: now, calendar: calendar, locale: locale))" : "it resets \(when(at, now: now, calendar: calendar, locale: locale))"
        }
        return Notice(key: "\(top.kind.rawValue):\(top.model ?? ""):\(top.resetsAt ?? "")", title: "\(agent)’s \(noun(top)) is \(percent(top.percent)) used", detail: detail)
    }

    /// Overview's second line: "Session 42% · Week 18% · Opus week 30%", each part with its level.
    public static func overview(_ plan: AgentPlan) -> [(text: String, level: Level)] {
        plan.windows.map { ("\(label($0)) \(percent($0.percent))", level($0.percent)) }
    }
}
