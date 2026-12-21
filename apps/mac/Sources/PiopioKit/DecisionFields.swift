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
    /// "ana@example.com, luis@example.com", "Fri 9 Jan, 10:00 – 11:00", or the text.
    public var words: String { words() }

    func words(locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        if let when { return when.words(locale: locale, timeZone: timeZone) }
        if let people { return people.isEmpty ? "Nobody" : people.joined(separator: ", ") }
        return text ?? ""
    }
}

extension DecisionFieldValue.When {
    func words(locale: Locale, timeZone: TimeZone) -> String {
        func format(_ template: String, _ zone: TimeZone) -> DateFormatter {
            let f = DateFormatter()
            f.locale = locale
            f.timeZone = zone
            f.setLocalizedDateFormatFromTemplate(template)
            return f
        }
        if allDay == true {
            // Whole days are dates with no time zone, and the end is the day after the last one.
            let utc = TimeZone(identifier: "UTC")!, day = format("EEEdMMM", utc)
            guard let from = Self.date("\(start.prefix(10))T12:00:00Z"), let end = Self.date("\(end.prefix(10))T12:00:00Z") else { return "\(start) – \(self.end)" }
            let last = end.addingTimeInterval(-86_400)
            return last > from ? "\(day.string(from: from)) – \(day.string(from: last)), all day" : "\(day.string(from: from)), all day"
        }
        guard let from = Self.date(start), let to = Self.date(end) else { return "\(start) – \(end)" }
        let day = format("EEEdMMM", timeZone), time = format("jmm", timeZone)
        let same = day.string(from: from) == day.string(from: to)
        return "\(day.string(from: from)), \(time.string(from: from)) – \(same ? "" : "\(day.string(from: to)), ")\(time.string(from: to))"
    }

    private static func date(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        if let d = f.date(from: iso) { return d }
        f.formatOptions.insert(.withFractionalSeconds)
        return f.date(from: iso)
    }
}
