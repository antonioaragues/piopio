import Foundation

// What a decision or a card would send or write, field by field (docs/spec/59 WC1–WC3).

extension Decision {
    /// The notification's Review button: it opens the decision on Home.
    public static let reviewAction = "piopio.review"

    /// An email, an event or a message: reviewed whole before it's answered, never from a closed row.
    public var isReviewed: Bool { !(content.fields ?? []).isEmpty }

    /// Whether its whole content fits in a notification, so it may carry answer buttons (57 PP8): short, and few lines,
    /// since a notification cuts what doesn't fit without saying so.
    public var fitsNotification: Bool {
        content.body.count <= 180 && content.body.split(separator: "\n", omittingEmptySubsequences: false).count <= 4
    }
}

extension DecisionFieldValue {
    /// "ana@example.com, luis@example.com", "Fri 9 Jan, 10:00 – 11:00" (with its year when it isn't this one), or the text.
    public var words: String { words() }

    func words(locale: Locale = .current, timeZone: TimeZone = .current, now: Date = .now) -> String {
        if let when { return when.words(locale: locale, timeZone: timeZone, now: now) }
        if let people { return people.isEmpty ? "Nobody" : people.joined(separator: ", ") }
        return text ?? ""
    }
}

extension DecisionFieldValue.When {
    func words(locale: Locale, timeZone: TimeZone, now: Date) -> String {
        func format(_ template: String, _ zone: TimeZone) -> DateFormatter {
            let f = DateFormatter()
            f.locale = locale
            f.timeZone = zone
            f.setLocalizedDateFormatFromTemplate(template)
            return f
        }
        // The year only when it isn't this one: without it, nobody can tell which year they approve.
        func day(_ date: Date, _ zone: TimeZone) -> String {
            let calendar = Self.calendar(zone)
            return format(calendar.component(.year, from: date) == calendar.component(.year, from: now) ? "EEEdMMM" : "EEEdMMMyyyy", zone).string(from: date)
        }
        if allDay == true {
            // Whole days are dates with no time zone, and the end is the day after the last one.
            let utc = TimeZone(identifier: "UTC")!
            guard let from = Self.date("\(start.prefix(10))T12:00:00Z"), let end = Self.date("\(end.prefix(10))T12:00:00Z") else { return "\(start) – \(self.end)" }
            let last = end.addingTimeInterval(-86_400)
            return last > from ? "\(day(from, utc)) – \(day(last, utc)), all day" : "\(day(from, utc)), all day"
        }
        guard let from = Self.date(start), let to = Self.date(end) else { return "\(start) – \(end)" }
        let time = format("jmm", timeZone), first = day(from, timeZone), last = day(to, timeZone)
        return "\(first), \(time.string(from: from)) – \(first == last ? "" : "\(last), ")\(time.string(from: to))"
    }

    private static func date(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        if let d = f.date(from: iso) { return d }
        f.formatOptions.insert(.withFractionalSeconds)
        return f.date(from: iso)
    }
}

// Changing them before allowing (59 WC4): what's typed, as the engine takes it.

extension DecisionFieldValue {
    /// "Ana Ruiz <ana@example.com>, luis@example.com" as people; the engine checks each address.
    public static func people(typed: String) -> DecisionFieldValue {
        DecisionFieldValue(people: typed.split(whereSeparator: { ",;\n".contains($0) }).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
    }
}

extension DecisionFieldValue.When {
    /// The start and the end for the pickers; whole days show their last day, not the one after it. Nil when either can't be read.
    public func dates(timeZone: TimeZone = .current) -> (start: Date, end: Date)? {
        guard allDay == true else {
            guard let from = Self.date(start), let to = Self.date(end) else { return nil }
            return (from, to)
        }
        let day = Self.dayFormat(timeZone)
        guard let from = day.date(from: String(start.prefix(10))), let to = day.date(from: String(end.prefix(10))) else { return nil }
        return (from, max(from, Self.calendar(timeZone).date(byAdding: .day, value: -1, to: to) ?? from))
    }

    /// The same event starting then: it lasts as long as it did.
    public func starting(_ date: Date, timeZone: TimeZone = .current) -> Self {
        guard let now = dates(timeZone: timeZone) else { return self }
        guard allDay == true else { return with(date, date.addingTimeInterval(now.end.timeIntervalSince(now.start)), timeZone) }
        let days = Self.calendar(timeZone).dateComponents([.day], from: now.start, to: now.end).day ?? 0
        return with(date, Self.calendar(timeZone).date(byAdding: .day, value: days, to: date) ?? date, timeZone)
    }

    /// The same event ending then (on whole days, its last day).
    public func ending(_ date: Date, timeZone: TimeZone = .current) -> Self {
        guard let now = dates(timeZone: timeZone) else { return self }
        return with(now.start, date, timeZone)
    }

    private func with(_ from: Date, _ to: Date, _ timeZone: TimeZone) -> Self {
        if allDay == true {
            let day = Self.dayFormat(timeZone)
            return Self(start: day.string(from: from), end: day.string(from: Self.calendar(timeZone).date(byAdding: .day, value: 1, to: to) ?? to), allDay: true)
        }
        let iso = ISO8601DateFormatter()
        iso.timeZone = timeZone
        return Self(start: iso.string(from: from), end: iso.string(from: to), allDay: allDay)
    }

    private static func calendar(_ timeZone: TimeZone) -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = timeZone
        return c
    }

    private static func dayFormat(_ timeZone: TimeZone) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = timeZone
        f.dateFormat = "yyyy-MM-dd"
        return f
    }
}

extension DecisionField {
    /// A change of Piopio's stands out, with what it was before (59 WC11): "Changed by Piopio · was ana@example.com".
    /// A long text only gets its mark: what it said is a click on Undo away.
    public var changedByPiopio: String? {
        guard changedBy == .piopio, kind != .text else { return nil }
        guard let asked else { return "Changed by Piopio" }
        return "Changed by Piopio · was \(asked.words.isEmpty ? "empty" : asked.words)"
    }
}
