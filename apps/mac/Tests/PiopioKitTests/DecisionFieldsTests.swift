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
    func when(_ start: String, _ end: String, _ allDay: Bool? = nil) -> String {
        DecisionFieldValue(when: .init(start: start, end: end, allDay: allDay)).words(locale: uk, timeZone: madrid)
    }
    #expect(DecisionFieldValue(people: ["ana@example.com", "luis@example.com"]).words == "ana@example.com, luis@example.com")
    #expect(DecisionFieldValue(people: []).words == "Nobody")
    #expect(when("2027-01-08T10:00:00+01:00", "2027-01-08T11:00:00+01:00") == "Fri 8 Jan, 10:00 – 11:00")
    #expect(when("2027-01-08T23:00:00.000Z", "2027-01-09T00:30:00Z") == "Sat 9 Jan, 00:00 – 01:30")
    #expect(when("2027-01-08", "2027-01-09", true) == "Fri 8 Jan, all day")
    #expect(when("2027-01-08", "2027-01-11", true) == "Fri 8 Jan – Sun 10 Jan, all day")
    #expect(when("soon", "later") == "soon – later")
}
