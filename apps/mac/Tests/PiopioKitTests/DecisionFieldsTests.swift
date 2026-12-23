import Foundation
import Testing
@testable import PiopioKit

// What waits is shown whole before a yes (docs/spec/59 WC1, WC3).

private func decision(_ body: String, fields: [DecisionField]? = nil) -> Decision {
    Decision(id: "agent:a:1", source: .init(kind: .agent, ref: "a", title: "Helper", place: .mac), kind: .approval, title: "Send this email to ana@example.com?", line: "Offer",
             content: .init(type: .text, body: body, fields: fields), hash: "h", answers: [], at: "2026-12-21T10:00:00Z")
}

@Test func aNotificationAnswersOnlyWhatItShowsWhole() {
    #expect(decision("To: ana@example.com\nSubject: Hi\n\nSee you at 8.").fitsNotification)
    #expect(!decision("To: ana@example.com\nSubject: Offer\n\n" + String(repeating: "Terms. ", count: 40)).fitsNotification)
    #expect(!decision("a\nb\nc\nd\ne").fitsNotification)
}

@Test func anEmailIsReviewedAndACommandIsNot() {
    #expect(decision("To: x", fields: [DecisionField(id: "to", label: "To", kind: .people, value: .init(people: ["x"]))]).isReviewed)
    #expect(!decision("ls").isReviewed)
    #expect(!decision("ls", fields: []).isReviewed)
}

@Test func fieldsSayTheirValuesInWords() {
    let uk = Locale(identifier: "en_GB"), madrid = TimeZone(identifier: "Europe/Madrid")!
    let now = ISO8601DateFormatter().date(from: "2027-01-02T10:00:00Z")!
    func when(_ start: String, _ end: String, _ allDay: Bool? = nil) -> String {
        DecisionFieldValue(when: .init(start: start, end: end, allDay: allDay)).words(locale: uk, timeZone: madrid, now: now)
    }
    #expect(DecisionFieldValue(people: ["ana@example.com", "luis@example.com"]).words == "ana@example.com, luis@example.com")
    #expect(DecisionFieldValue(people: []).words == "Nobody")
    #expect(when("2027-01-08T10:00:00+01:00", "2027-01-08T11:00:00+01:00") == "Fri 8 Jan, 10:00 – 11:00")
    #expect(when("2027-01-08T23:00:00.000Z", "2027-01-09T00:30:00Z") == "Sat 9 Jan, 00:00 – 01:30")
    #expect(when("2027-01-08", "2027-01-09", true) == "Fri 8 Jan, all day")
    #expect(when("2027-01-08", "2027-01-11", true) == "Fri 8 Jan – Sun 10 Jan, all day")
    // Another year is said, on each day that isn't in this one.
    #expect(when("2028-08-02T10:00:00+02:00", "2028-08-02T12:00:00+02:00") == "Wed, 2 Aug 2028, 10:00 – 12:00")
    #expect(when("2028-08-02", "2028-08-03", true) == "Wed, 2 Aug 2028, all day")
    #expect(when("2027-12-31T22:00:00+01:00", "2028-01-01T02:00:00+01:00") == "Fri 31 Dec, 22:00 – Sat, 1 Jan 2028, 02:00")
    #expect(when("soon", "later") == "soon – later")
}

@Test func anEventMovedKeepsHowLongItLasts() {
    let madrid = TimeZone(identifier: "Europe/Madrid")!
    let at = { (s: String) in ISO8601DateFormatter().date(from: s)! }
    let hour = DecisionFieldValue.When(start: "2027-01-08T10:00:00Z", end: "2027-01-08T11:30:00Z", allDay: false)
    #expect(hour.starting(at("2027-01-11T09:00:00Z"), timeZone: madrid) == .init(start: "2027-01-11T10:00:00+01:00", end: "2027-01-11T11:30:00+01:00", allDay: false))
    #expect(hour.ending(at("2027-01-08T12:00:00Z"), timeZone: madrid) == .init(start: "2027-01-08T11:00:00+01:00", end: "2027-01-08T13:00:00+01:00", allDay: false))
    // Whole days: the picker shows the last one, and the event ends the day after.
    let days = DecisionFieldValue.When(start: "2027-01-08", end: "2027-01-10", allDay: true)
    let shown = days.dates(timeZone: madrid)!
    #expect(shown.end.timeIntervalSince(shown.start) == 86_400)
    #expect(days.starting(at("2027-01-19T23:00:00Z"), timeZone: madrid) == .init(start: "2027-01-20", end: "2027-01-22", allDay: true))
    #expect(days.ending(shown.start, timeZone: madrid) == .init(start: "2027-01-08", end: "2027-01-09", allDay: true))
    #expect(DecisionFieldValue.When(start: "soon", end: "later").dates() == nil)
}

@Test func peopleAreReadAsTyped() {
    #expect(DecisionFieldValue.people(typed: " Ana Ruiz <ana@example.com>, luis@example.com;\n").people == ["Ana Ruiz <ana@example.com>", "luis@example.com"])
    #expect(DecisionFieldValue.people(typed: "").people == [])
}

@Test func aRecipientPiopioChangedSaysWhoItWas() {
    func to(_ by: DecisionField.ChangedBy?) -> DecisionField {
        DecisionField(id: "to", label: "To", kind: .people, value: .init(people: ["luis@example.com"]), editable: true, changedBy: by, asked: .init(people: ["ana@example.com"]))
    }
    #expect(to(.piopio).changedByPiopio == "Changed by Piopio · was ana@example.com")
    #expect(to(.you).changedByPiopio == nil)
    #expect(to(nil).changedByPiopio == nil)
}

@Test func whatWaitsGoesWithTheMessage() throws {
    let ref = ContainerRef(kind: .thread, id: "thr_1")
    let sent = SubmitParams(ref: ref, text: "Move it", about: [AboutWaiting(id: "agent:a:1", title: "Helper asks")])
    #expect(sent.input.about?.first?.id == "agent:a:1")
    #expect(SubmitParams(ref: ref, text: "Hi").input.about == nil)
}
