import Foundation
@testable import PiopioKit
import Testing

struct FactoryHoldsTests {
    private var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    @Test func mainFailingNamesTheChecksAndTheCommit() {
        let one = FactoryHold(what: .main, branch: "main", commit: "3ef5a458aa", checks: [.init(name: "test")])
        #expect(FactoryHolds.words(one) == .init(title: "On hold: main is failing on GitHub", note: "`test` failed on `3ef5a45`. New jobs start when it passes."))
        let many = FactoryHold(what: .main, branch: "main", commit: "3ef5a458aa", checks: ["a", "b", "c", "d"].map { .init(name: $0) })
        #expect(FactoryHolds.words(many).note.hasPrefix("`a`, `b` and 2 more failed on"))
    }

    @Test func aSpentDayAndAPlanSayWhenItGoesOn() {
        #expect(FactoryHolds.words(FactoryHold(what: .budget, usd: 15)) == .init(title: "On hold: today's $15 is spent", note: "New jobs start at midnight."))
        let now = Date(timeIntervalSince1970: 1_798_459_200) // 2026-12-28 12:00 UTC
        let today = FactoryHold(what: .plan, who: "Claude", until: 1_798_466_400_000)
        #expect(FactoryHolds.words(today, now: now, calendar: calendar) == .init(title: "On hold: your Claude plan reached its limit", note: "It resets at 14:00, and the line goes on then."))
        let later = FactoryHold(what: .plan, who: "Claude", until: 1_798_639_200_000)
        #expect(FactoryHolds.words(later, now: now, calendar: calendar).note == "It resets on Wed 30 Dec at 14:00, and the line goes on then.")
        #expect(FactoryHolds.words(FactoryHold(what: .plan, who: "OpenRouter", credits: true)).title == "On hold: OpenRouter is out of credits")
    }

    @Test func threeFailuresNameTheirJobs() {
        let f = FactoryFailures(station: "check", name: "Check", error: "Cannot find module 'vite'", jobs: [.init(id: "1", title: "A", issue: 409), .init(id: "2", title: "B", issue: 410), .init(id: "3", title: "Typed")])
        #expect(FactoryHolds.words(f) == .init(title: "The line stopped: three jobs in a row failed at Check", note: "All with the same error: `Cannot find module 'vite'` · #409, #410 and “Typed”"))
    }

    @Test func anotherJobWithTheSameFiles() {
        let s = FactoryJob.SameFile(job: "j", factory: "f", title: "Dark receipts", issue: 415, files: ["app/ReceiptView.swift", "app/Theme.swift"], station: "Implement", status: .working)
        #expect(FactoryHolds.words(s) == .init(title: "Also changed by #415 Dark receipts", note: "`ReceiptView.swift` and 1 more · still at Implement. Whichever merges second has to be updated and checked again."))
        #expect(FactoryHolds.open(s) == "Open #415")
    }
}
