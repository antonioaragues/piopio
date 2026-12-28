import Foundation
@testable import PiopioKit
import Testing

/// How a factory did, in words (docs/spec/56 SF52, SF53).
struct FactoryFiguresWordsTests {
    private let none = FactoryPeriod(ended: 0, shipped: 0, youMs: 0, usd: 0, firstTime: 0, reverted: 0)
    private let month = FactoryPeriod(ended: 14, shipped: 11, youMs: 11 * 6 * 60_000, usd: 14.3, firstTime: 7, reverted: 1)

    private func figures(_ now: FactoryPeriod, _ before: FactoryPeriod, returns: [FactoryFigures.Return] = [], unshipped: FactoryFigures.Unshipped = .init(ended: .init(), n: 0, usd: 0)) -> FactoryFigures {
        FactoryFigures(now: now, before: before, returns: returns, unshipped: unshipped)
    }

    @Test func besideTheFourWeeksBefore() {
        let f = figures(month, FactoryPeriod(ended: 9, shipped: 8, youMs: 8 * 75 * 60_000, usd: 16, firstTime: 4, reverted: 0))
        #expect(FactoryFiguresWords.note(f) == "14 jobs ended · compared with the 4 weeks before")
        #expect(FactoryFiguresWords.tiles(f).map(\.value) == ["11", "6 min", "7 of 11", "$1.30", "1"])
        #expect(FactoryFiguresWords.tiles(f).map(\.before) == ["8 before", "1 h 15 min before", "4 of 8 before", "$2.00 before", "0 before"])
        #expect(FactoryFiguresWords.tiles(f).map(\.bad) == [false, false, false, false, true])
    }

    @Test func withLittleOrNothing() {
        let one = figures(FactoryPeriod(ended: 1, shipped: 0, youMs: 0, usd: 0, firstTime: 0, reverted: 0), none)
        #expect(FactoryFiguresWords.note(one) == "1 job ended")
        #expect(FactoryFiguresWords.tiles(one).map(\.value) == ["0", "–", "–", "–", "0"])
        #expect(FactoryFiguresWords.tiles(one).allSatisfy { $0.before == nil })
        #expect(FactoryFiguresWords.returns(one) == nil && FactoryFiguresWords.unshipped(one) == nil)
        #expect(FactoryFiguresWords.isEmpty(figures(none, none)) && !FactoryFiguresWords.isEmpty(one))
    }

    @Test func whyJobsWentBackAndWhatDidntShip() {
        let f = figures(month, none, returns: [.init(who: "Check", n: 3), .init(who: "You", you: true, n: 2), .init(who: "Review", n: 1)], unshipped: .init(ended: .init(cancelled: 2, failed: 1), n: 3, usd: 4.8))
        #expect(FactoryFiguresWords.returns(f)! == ("Why jobs went back · 6 times", "Check 3 · Your Send Back 2 · Review 1"))
        #expect(FactoryFiguresWords.unshipped(f)! == ("Didn't ship · 3 jobs, $4.80", "2 cancelled · 1 failed"))
    }

    @Test func aMergeThatWasUndone() {
        let words = { (r: FactoryJob.Reverted) in FactoryFiguresWords.reverted(r, pr: 437, endedAt: "2026-03-02T10:00:00.000Z") }
        #expect(words(.init(at: "2026-03-04T11:00:00.000Z", sha: "abcdef012345", pr: 445)) == "Reverted 2 days after merging · PR #437, reverted by #445")
        #expect(words(.init(at: "2026-03-02T13:30:00.000Z", sha: "abcdef012345")) == "Reverted 3 hours after merging · PR #437, reverted in abcdef0")
        #expect(words(.init(at: "2026-03-04T11:00:00.000Z", byYou: true)) == "Reverted · you marked it · PR #437")
    }
}
