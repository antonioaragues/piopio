import Foundation
import PiopioKit

/// The one-time tips (docs/spec/54 §4.4), kept in `UserDefaults`; the composer shows the current one as its notice,
/// the chick's line with a ✕ (seen) and Hide tips. Turned on only when onboarding shows, so people who used Piopio
/// before never see them. `PIOPIO_DEMO_TIPS=approval|processLine|modes|sidebar` shows that one whatever happens.
@MainActor @Observable final class FirstRunTipsStore {
    static let shared = FirstRunTipsStore()

    private(set) var state: FirstRunTipsState
    private let forced: FirstRunTip?

    private init() {
        let defaults = UserDefaults.standard
        forced = ProcessInfo.processInfo.environment["PIOPIO_DEMO_TIPS"].flatMap(FirstRunTip.init(rawValue:))
        state = forced != nil
            ? FirstRunTipsState(active: true)
            : FirstRunTipsState(active: defaults.bool(forKey: "tipsActive"), off: defaults.bool(forKey: "tipsOff"), stored: defaults.string(forKey: "tipsSeen"))
    }

    /// Tips may still show: worth looking at what's happening.
    var showing: Bool { state.showing }

    /// The tip to show among what's happening.
    func next(_ happening: Set<FirstRunTip>) -> FirstRunTip? {
        state.next(forced.map { happening.union([$0]) } ?? happening)
    }

    /// Onboarding showed: a new user gets the tips.
    func activate() {
        state.active = true
        save()
    }

    func close(_ tip: FirstRunTip) {
        state.seen.insert(tip)
        save()
    }

    func hide() {
        state.off = true
        save()
    }

    private func save() {
        guard forced == nil else { return }
        let defaults = UserDefaults.standard
        defaults.set(state.active, forKey: "tipsActive")
        defaults.set(state.off, forKey: "tipsOff")
        defaults.set(state.storedSeen, forKey: "tipsSeen")
    }

    /// The composer's notice for a tip: what it is in the title, what to do in the detail.
    func notice(_ tip: FirstRunTip) -> ComposerNotice {
        let (title, detail): (String, String) = switch tip {
        case .approval: ("Piopio asks before it changes anything", "⌘↩ allows; typing below says why not")
        case .processLine: ("That grey line is everything it did", "click it any time to see each step")
        case .modes: ("You choose how much it may do", "Read only, Plan, Ask, Auto-edit or Full auto, in the chip below; ⇧⇥ switches")
        case .sidebar: ("Your projects and agents are in the sidebar", "add more with New, at its top")
        }
        return ComposerNotice(
            id: "tip-\(tip.rawValue)", tone: .info, symbol: "square.dashed", title: title, detail: detail,
            secondary: .init(title: "Hide tips") { self.hide() },
            dismiss: { self.close(tip) })
    }
}
