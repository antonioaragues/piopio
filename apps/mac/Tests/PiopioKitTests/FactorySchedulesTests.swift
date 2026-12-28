import Foundation
@testable import PiopioKit
import Testing

/// A factory's schedule in words, and the sheet that edits it (docs/spec/56 SF46).
struct FactorySchedulesTests {
    private let madrid = TimeZone(identifier: "Europe/Madrid")!
    private let monday = FactorySchedule(every: .week, day: 1, at: "09:00", what: "Update it", tz: "Europe/Madrid")

    @Test func words() {
        #expect(FactorySchedules.words(monday, here: madrid) == "every Monday at 09:00")
        #expect(FactorySchedules.words(monday, here: TimeZone(identifier: "UTC")!) == "every Monday at 09:00 (Madrid time)")
        #expect(FactorySchedules.words(FactorySchedule(every: .month, day: 3, at: "08:30", what: "x"), here: madrid) == "every month on day 3 at 08:30")
        #expect(FactorySchedules.words(FactorySchedule(every: .weekday, at: "08:30", what: "x"), here: madrid) == "every weekday at 08:30")
        #expect(FactorySchedules.skipped(.month) == "If the last one is still under way, that month is skipped.")
    }

    @Test func next() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = madrid
        let now = ISO8601DateFormatter().date(from: "2027-01-04T07:00:00Z")!
        let at = now.addingTimeInterval(3600)
        #expect(FactorySchedules.next(at.timeIntervalSince1970 * 1000, now: now, calendar: calendar) == "next today")
        #expect(FactorySchedules.next(at.timeIntervalSince1970 * 1000, now: now.addingTimeInterval(-7 * 86_400), calendar: calendar) == "next on 4 January")
    }

    @Test func draft() {
        var d = ScheduleDraft(monday)
        #expect(d.schedule == monday)
        // Other words keep its time zone; another time is this Mac's.
        d.what = " Tidy up "
        #expect(d.schedule?.what == "Tidy up")
        #expect(d.schedule?.tz == "Europe/Madrid")
        d.every = .month
        #expect(d.schedule == FactorySchedule(every: .month, day: 1, at: "09:00", what: "Tidy up"))
        d.every = .day
        d.hour = 7
        d.minute = 5
        #expect(d.schedule == FactorySchedule(every: .day, at: "07:05", what: "Tidy up"))
        d.what = " "
        #expect(d.schedule == nil)
        #expect(ScheduleDraft().schedule == nil)
        #expect(monday.same(as: FactorySchedule(every: .week, day: 1, at: "09:00", what: "Update it")))
        #expect(!monday.same(as: nil))
    }
}
