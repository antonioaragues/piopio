import Foundation
@testable import PiopioKit
import Testing

/// The Simulator panel draws an Android device turned as its screen is, read again every few seconds (docs/spec/68 §4.16).
struct AndroidTurnTests {
    /// The panel's pace, with times in seconds from the start (#expect can't call a mutating method itself).
    private final class Panel {
        var pace = AndroidTurn.Pace(every: 3, hold: 3)
        private func at(_ s: Double) -> Date { Date(timeIntervalSince1970: 1_000 + s) }
        func due(_ serial: String, _ step: String = "", at s: Double) -> Bool { pace.due(serial: serial, step: step, now: at(s)) }
        func finished(startedAt s: Double) -> Bool { pace.finished(startedAt: at(s)) }
        func turned(at s: Double) { pace.turned(now: at(s)) }
    }

    @Test func readsTheDisplaysRotationNotTheSettings() {
        // As `dumpsys window displays | grep mCurrentRotation` gave it on the Piopio_Pixel emulator.
        #expect(AndroidTurn.parse("      mCurrentRotation=ROTATION_0\n") == 0)
        #expect(AndroidTurn.parse("      mCurrentRotation=ROTATION_90\n") == 1)
        #expect(AndroidTurn.parse("mCurrentRotation=ROTATION_180") == 2)
        #expect(AndroidTurn.parse("mCurrentRotation=ROTATION_270") == 3)
        #expect(AndroidTurn.parse("mCurrentRotation=3") == 3)
        #expect(AndroidTurn.parse("") == nil)
        #expect(AndroidTurn.parse("error: device offline") == nil)
    }

    @Test func readsAtOnceThenEveryFewSecondsOneAtATime() {
        let pace = Panel()
        #expect(pace.due("emulator-5554", at: 0))
        // Still reading: no second read.
        #expect(!pace.due("emulator-5554", at: 1))
        #expect(pace.finished(startedAt: 0))
        #expect(!pace.due("emulator-5554", at: 2))
        // A few seconds on it reads again, so a device that came up upright after a boot is drawn upright.
        #expect(pace.due("emulator-5554", at: 3))
        #expect(pace.finished(startedAt: 3))
    }

    @Test func theAgentsRotateOrAnotherDeviceIsReadAtOnce() {
        let pace = Panel()
        #expect(pace.due("emulator-5554", at: 0))
        #expect(pace.finished(startedAt: 0))
        #expect(pace.due("emulator-5554", "tool-1", at: 0.5))
        // A rotate that ends during a read is read right after it.
        #expect(!pace.due("emulator-5556", "tool-1", at: 0.8))
        #expect(pace.finished(startedAt: 0.5))
        #expect(pace.due("emulator-5556", "tool-1", at: 0.9))
    }

    @Test func thePanelsOwnTurnIsNotUndoneByAnOlderRead() {
        let pace = Panel()
        #expect(pace.due("emulator-5554", at: 0))
        pace.turned(at: 0.1)
        // Began before the turn: what it found is dropped.
        #expect(!pace.finished(startedAt: 0))
        // While the device turns, it isn't read.
        #expect(!pace.due("emulator-5554", at: 3))
        #expect(pace.due("emulator-5554", at: 3.2))
        #expect(pace.finished(startedAt: 3.2))
    }

    @Test func aReadThatNeverAnsweredIsTriedAgain() {
        let pace = Panel()
        #expect(pace.due("emulator-5554", at: 0))
        #expect(!pace.due("emulator-5554", at: 10))
        #expect(pace.due("emulator-5554", at: 21))
    }
}
