import Foundation

/// Which way an Android device's screen is turned, as the Simulator panel draws it (docs/spec/68 §4.16): the display's
/// own rotation, not the settings, which can say landscape from an earlier test while the screen is upright (a device
/// that turns by itself, or an app that only shows upright).
public enum AndroidTurn {
    /// Quarter turns counterclockwise (Surface.ROTATION_*), from `dumpsys window displays`: `mCurrentRotation=ROTATION_90`,
    /// or a bare number on older systems. Nil when it isn't there.
    public static func parse(_ dumpsys: String) -> Int? {
        guard let m = dumpsys.firstMatch(of: /mCurrentRotation=(?:ROTATION_)?(\d+)/), let n = Int(m.1) else { return nil }
        switch n {
        case 0...3: return n
        case 90, 180, 270: return n / 90
        default: return nil
        }
    }

    /// When the panel reads it: at once for a new device or after the agent's `simulator_rotate`, then every few seconds
    /// (a boot, the device turning by itself), one read at a time, and not just after the panel turned it, so a read
    /// from before the turn doesn't undo it on screen.
    public struct Pace: Sendable {
        public var every: TimeInterval
        public var hold: TimeInterval
        private var key: String?
        private var readAt: Date?
        private var turnedAt: Date?
        private var reading = false
        private var pending = false

        public init(every: TimeInterval = 3, hold: TimeInterval = 3) {
            self.every = every
            self.hold = hold
        }

        /// Whether to read now, for this device (`serial`) and the agent's last rotate step (`step`); a yes counts as
        /// a read started.
        public mutating func due(serial: String, step: String, now: Date) -> Bool {
            let key = "\(serial) \(step)"
            if key != self.key { self.key = key; pending = true }
            // One at a time, unless adb never answered.
            if reading, let r = readAt, now.timeIntervalSince(r) < 20 { return false }
            if let t = turnedAt, now.timeIntervalSince(t) < hold { return false }
            guard pending || readAt.map({ now.timeIntervalSince($0) >= every }) ?? true else { return false }
            pending = false
            readAt = now
            reading = true
            return true
        }

        /// The panel turned the device itself.
        public mutating func turned(now: Date) { turnedAt = now }

        /// A read started at `startedAt` came back: whether to show what it found (not if the panel turned the device
        /// since it started).
        public mutating func finished(startedAt: Date) -> Bool {
            reading = false
            guard let t = turnedAt else { return true }
            return startedAt > t
        }
    }
}
