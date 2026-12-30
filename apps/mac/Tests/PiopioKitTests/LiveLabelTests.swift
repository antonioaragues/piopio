import Foundation
@testable import PiopioKit
import Testing

/// The live line's label holds a second, and the answer's text keeps a pace (docs/design/j3-ideas).
struct LiveLabelTests {
    private let t0 = Date(timeIntervalSince1970: 1_000)
    private func at(_ s: Double) -> Date { t0.addingTimeInterval(s) }

    @Test func aLabelStaysASecondThenShowsWhatIsOnNow() {
        let hold = LiveLabelHold()
        #expect(hold.label("Thinking…", for: "t", now: at(0)).label == "Thinking…")
        #expect(hold.label("Reading auth.ts", for: "t", now: at(1.2)).label == "Reading auth.ts")
        let held = hold.label("Reading session.ts", for: "t", now: at(1.5))
        #expect(held.label == "Reading auth.ts")
        #expect(abs((held.recheckIn ?? 0) - 0.7) < 0.001)
        _ = hold.label("Searching “redirect”", for: "t", now: at(1.65))
        // When the second is up, what it's on then: the search, not the file it read meanwhile.
        #expect(hold.label("Searching “redirect”", for: "t", now: at(2.2)).label == "Searching “redirect”")
    }

    @Test func aShortThoughtBetweenStepsDoesntShow() {
        let hold = LiveLabelHold()
        _ = hold.label("Reading auth.ts", for: "t", now: at(0))
        #expect(hold.label("Thinking…", for: "t", now: at(2)).label == "Reading auth.ts")
        #expect(hold.label("Editing auth.ts", for: "t", now: at(2.3)).label == "Editing auth.ts")
        _ = hold.label("Thinking…", for: "t", now: at(4))
        #expect(hold.label("Thinking…", for: "t", now: at(5.1)).label == "Thinking…")
    }

    @Test func eachTurnHasItsOwn() {
        let hold = LiveLabelHold()
        _ = hold.label("Reading a", for: "one", now: at(0))
        #expect(hold.label("Reading b", for: "two", now: at(0.1)).label == "Reading b")
        hold.forget("one")
        #expect(hold.label("Reading c", for: "one", now: at(0.2)).label == "Reading c")
    }

    @Test func textKeepsAPaceAndCatchesUp() {
        #expect(TextPace.take(waiting: 0) == 0)
        #expect(TextPace.take(waiting: 3) == 1)
        #expect(TextPace.take(waiting: 150) == 10)
        var waiting = 600, frames = 0
        while waiting > 0 { waiting -= TextPace.take(waiting: waiting); frames += 1 }
        #expect(frames < 100)
    }
}
