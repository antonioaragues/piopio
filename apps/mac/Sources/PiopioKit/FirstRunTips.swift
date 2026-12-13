/// The one-time tips of a new user's first conversations (docs/spec/54 §4.4, OB5): each shows the first time its
/// thing happens, once, until you close it; Hide tips turns them all off. People who used Piopio before onboarding
/// never see them (they're only turned on when onboarding shows).
public enum FirstRunTip: String, CaseIterable, Sendable {
    /// Something waits on your OK in the tray.
    case approval
    /// A run's step line ("Read 2 files, ran 1 command ›").
    case processLine
    /// The permissions chip in a project's conversation.
    case modes
    /// The sidebar got its first project or agent.
    case sidebar

    /// Which shows first when several could: what's waiting on you, then what just happened.
    static let order: [FirstRunTip] = [.approval, .processLine, .modes, .sidebar]
}

/// Whether tips are on and which were seen, stored as plain strings (`UserDefaults`: tipsActive, tipsOff, tipsSeen).
public struct FirstRunTipsState: Equatable, Sendable {
    /// Turned on when onboarding showed (a new user).
    public var active: Bool
    /// Hide tips.
    public var off: Bool
    public var seen: Set<FirstRunTip>

    public init(active: Bool = false, off: Bool = false, seen: Set<FirstRunTip> = []) {
        self.active = active; self.off = off; self.seen = seen
    }

    public init(active: Bool, off: Bool, stored: String?) {
        self.init(active: active, off: off, seen: Set((stored ?? "").split(separator: ",").compactMap { FirstRunTip(rawValue: String($0)) }))
    }

    /// "approval,processLine": the seen tips in their order.
    public var storedSeen: String { FirstRunTip.order.filter(seen.contains).map(\.rawValue).joined(separator: ",") }

    /// Every tip has shown and been closed.
    public var finished: Bool { seen.count == FirstRunTip.allCases.count }

    /// Tips still to show.
    public var showing: Bool { active && !off && !finished }

    /// The tip to show now, among those whose thing is happening: the first in order not seen yet.
    public func next(_ happening: Set<FirstRunTip>) -> FirstRunTip? {
        guard showing else { return nil }
        return FirstRunTip.order.first { happening.contains($0) && !seen.contains($0) }
    }
}
