import Foundation

/// What a turn's live line says, held so it can be read (docs/design/j3-ideas): a label stays at least a second
/// before the next replaces it, and a "Thinking…" between two steps shows only once it has lasted a second. When the
/// second is up it shows what the turn is on then, not the steps that came and went meanwhile.
public final class LiveLabelHold: @unchecked Sendable {
    public static let minimum: TimeInterval = 1
    public static let thinking = "Thinking…"

    private struct Entry {
        var shown: String
        var since: Date
        var wanted: String
        var wantedSince: Date
    }

    private let lock = NSLock()
    private var entries: [String: Entry] = [:]
    private var pending: Set<String> = []
    /// Called on the main queue when a held line should be drawn again: it may show what it waits for now.
    public var recheck: (@Sendable (String) -> Void)?

    public init() {}

    /// The label to draw for the turn `key` that wants `wanted` now, and when to look again if it's held.
    public func label(_ wanted: String, for key: String, now: Date = Date()) -> (label: String, recheckIn: TimeInterval?) {
        lock.lock()
        defer { lock.unlock() }
        guard var e = entries[key] else {
            entries[key] = Entry(shown: wanted, since: now, wanted: wanted, wantedSince: now)
            return (wanted, nil)
        }
        if e.wanted != wanted { e.wanted = wanted; e.wantedSince = now }
        guard wanted != e.shown else {
            entries[key] = e
            return (e.shown, nil)
        }
        var at = e.since.addingTimeInterval(Self.minimum)
        if wanted == Self.thinking { at = max(at, e.wantedSince.addingTimeInterval(Self.minimum)) }
        if now >= at {
            e.shown = wanted
            e.since = now
            entries[key] = e
            return (wanted, nil)
        }
        entries[key] = e
        return (e.shown, at.timeIntervalSince(now))
    }

    /// `label`, and a redraw of `key` when its hold ends.
    public func show(_ wanted: String, for key: String) -> String {
        let (label, wait) = label(wanted, for: key)
        if let wait { schedule(key, after: wait) }
        return label
    }

    /// The turn is over: the next one starts fresh.
    public func forget(_ key: String) {
        lock.lock()
        entries[key] = nil
        lock.unlock()
    }

    private func schedule(_ key: String, after wait: TimeInterval) {
        lock.lock()
        let first = pending.insert(key).inserted
        lock.unlock()
        guard first else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + wait + 0.01) { [weak self] in
            guard let self else { return }
            self.lock.lock()
            self.pending.remove(key)
            let recheck = self.recheck
            self.lock.unlock()
            recheck?(key)
        }
    }
}

/// How fast an answer's text is written out (docs/design/j3-ideas): at least a character a frame (about 60 a second),
/// and a fifteenth of what's waiting, so a burst is caught up within about a quarter of a second.
public enum TextPace {
    public static func take(waiting: Int) -> Int {
        guard waiting > 0 else { return 0 }
        return min(waiting, max(1, Int((Double(waiting) / 15).rounded(.up))))
    }
}
