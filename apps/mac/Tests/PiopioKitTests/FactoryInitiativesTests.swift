import Foundation
@testable import PiopioKit
import Testing

/// Initiatives, in words (docs/spec/56 SF50).
struct FactoryInitiativesTests {
    private let parts = [
        FactoryPart(n: 1, title: "Users", after: [], state: .merged, job: "j-1", status: .shipped, station: "Ship", pr: 431),
        FactoryPart(n: 2, title: "Screens", after: [], state: .underWay, job: "j-2", status: .waitingYou, station: "Specify"),
        FactoryPart(n: 3, title: "Sign-up", after: [1], state: .underWay, job: "j-3", status: .waitingCi, station: "Ship", pr: 433),
        FactoryPart(n: 4, title: "Sign-in", after: [1], state: .ended, job: "j-4", status: .cancelled, station: "Implement"),
        FactoryPart(n: 5, title: "Join", after: [1, 2, 3, 4], tests: [1, 2], state: .waiting),
    ]

    @Test func whereEachJobIs() {
        #expect(parts.map { FactoryInitiatives.state($0, in: parts) } == ["merged · #431", "Specify · waits for you", "waiting for CI · #433", "cancelled", "waits for 2, 3 and 4"])
        #expect(parts.map(FactoryInitiatives.asks) == [false, true, false, false, false])
        #expect(FactoryInitiatives.progress(parts) == "1 of 5 merged")
        #expect(FactoryInitiatives.waitFor(4, in: parts) == "Job 5 waits for it. The rest goes on.")
        #expect(FactoryInitiatives.waitFor(1, in: parts.dropLast()) == "Nothing waits for it. The rest goes on.")
    }

    @Test func thePlan() {
        #expect(FactoryInitiatives.order(parts[0]) == "starts first")
        #expect(FactoryInitiatives.order(parts[4]) == "after 1, 2, 3 and 4")
        #expect(FactoryInitiatives.tests(parts[4]) == "Writes the checks of 1 and 2")
        #expect(FactoryInitiatives.tests(parts[0]) == nil)
        #expect(FactoryInitiatives.most(5, job: 3, day: 15) == "At most $15: 5 jobs of $3. The factory's day still ends at $15.")
    }
}
