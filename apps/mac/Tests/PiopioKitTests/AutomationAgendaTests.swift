import Foundation
import PiopioKit
import Testing

struct AutomationAgendaTests {
    private static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }
    /// Saturday 26 December 2026, 10:00 UTC.
    private static let now = Date(timeIntervalSince1970: 1_798_279_200)

    private func make(_ id: String, on: String = "time", inHours: Double? = nil, enabled: Bool = true, status: String? = nil) throws -> Automation {
        var json: [String: Any] = [
            "id": id, "name": id, "on": on, "runsAs": "piopio", "prompt": "", "result": "chat", "approval": "wait", "enabled": enabled,
            "by": "you", "createdAt": "2026-12-01T00:00:00.000Z", "runCount": 0, "label": "", "runnerName": "Piopio", "resultLabel": "",
        ]
        if let inHours { json["next"] = (Self.now.timeIntervalSince1970 + inHours * 3600) * 1000 }
        if let status { json["lastStatus"] = status }
        return try JSONDecoder().decode(Automation.self, from: JSONSerialization.data(withJSONObject: json))
    }

    @Test func itReadsAsAnAgenda() throws {
        let list = [
            try make("paused", inHours: 1, enabled: false),
            try make("folder", on: "folder"),
            try make("tomorrow", inHours: 24),
            try make("later", inHours: 5),
            try make("soon", inHours: 1),
            try make("running", inHours: 30, status: "running"),
            try make("asks", inHours: 2, status: "waiting"),
            try make("once, done"),
        ]
        let groups = AutomationAgenda.groups(list, now: Self.now, calendar: Self.calendar)
        let today = Self.calendar.startOfDay(for: Self.now)
        #expect(groups.map(\.kind) == [.waiting, .day(today), .day(today.addingTimeInterval(86_400)), .event, .unscheduled, .paused])
        #expect(groups.map { $0.automations.map(\.id) } == [["asks"], ["running", "soon", "later"], ["tomorrow"], ["folder"], ["once, done"], ["paused"]])
    }

    @Test func anOverdueOneIsToday() throws {
        let groups = AutomationAgenda.groups([try make("late", inHours: -30)], now: Self.now, calendar: Self.calendar)
        #expect(groups.map(\.kind) == [.day(Self.calendar.startOfDay(for: Self.now))])
    }

    @Test func nextIsTheFirstThatRunsOnItsOwn() throws {
        #expect(AutomationAgenda.next([try make("off", inHours: 1, enabled: false), try make("b", inHours: 9), try make("a", inHours: 3), try make("mail", on: "email")])?.id == "a")
        #expect(AutomationAgenda.next([try make("mail", on: "email")]) == nil)
    }

    @Test func theHourIsSaidOnce() {
        #expect(AutomationAgenda.days("Every Monday at 09:00") == "Every Monday")
        #expect(AutomationAgenda.days("Once, Sat 21 Oct, 09:00") == "Once, Sat 21 Oct")
        #expect(AutomationAgenda.days("Every 30 minutes between 09:00 and 18:00") == "Every 30 minutes between 09:00 and 18:00")
    }
}
