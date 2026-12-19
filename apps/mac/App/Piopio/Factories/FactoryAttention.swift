import AppKit
import CoreGraphics
import PiopioKit
import SwiftUI

/// Your minutes on a factory job (docs/spec/56 §4 `youMs`): the time its gate, its brief or its diff is on screen while
/// you're at the Mac. With reverts, failed jobs and cost per shipped job, it's how a factory is judged, so it counts
/// conservatively:
/// - only while Piopio is the app in front and you've used the keyboard or mouse in the last 90 seconds;
/// - when several jobs are on screen at once (three briefs on the Line), the time is shared between them;
/// - at most a minute between two looks, reported to the engine every half minute and when the last one goes away.
@MainActor
final class FactoryAttention {
    static let shared = FactoryAttention()

    /// Jobs on screen now, and how many views show each.
    private var shown: [String: Int] = [:]
    /// Time counted and not reported yet, by job, in ms.
    private var pending: [String: Double] = [:]
    private var last = Date()
    private var timer: Timer?
    /// The idle time after which you're not counted as looking.
    private static let idleSeconds: Double = 90

    private var engine: EngineController? { Notifier.shared.engine }

    func show(_ job: String) {
        tick()
        shown[job, default: 0] += 1
        if timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { _ in
                MainActor.assumeIsolated {
                    FactoryAttention.shared.tick()
                    FactoryAttention.shared.flush()
                }
            }
        }
    }

    func hide(_ job: String) {
        tick()
        let n = (shown[job] ?? 1) - 1
        shown[job] = n > 0 ? n : nil
        if shown.isEmpty {
            timer?.invalidate()
            timer = nil
            flush()
        }
    }

    /// Adds the time since the last look to the jobs on screen, shared, when you were there.
    private func tick() {
        let now = Date()
        let elapsed = min(now.timeIntervalSince(last), 60) * 1000
        last = now
        guard elapsed > 0, !shown.isEmpty, present() else { return }
        let share = elapsed / Double(shown.count)
        for job in shown.keys { pending[job, default: 0] += share }
    }

    private func present() -> Bool {
        guard NSApp.isActive, NSApp.keyWindow != nil else { return false }
        let anyInput = CGEventType(rawValue: ~UInt32(0))!
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput) < Self.idleSeconds
    }

    private func flush() {
        let ms = pending.filter { $0.value >= 1 }.mapValues { $0.rounded() }
        pending = [:]
        guard !ms.isEmpty, let engine else { return }
        Task { await engine.reportFactorySeen(ms) }
    }
}

extension EngineController {
    /// Your time with these jobs in front of you since the last report (56 §4 `youMs`).
    func reportFactorySeen(_ ms: [String: Double]) async {
        _ = try? await client?.call("factories.seen", FactoriesSeenParams(ms: ms), as: Empty.self)
    }
}

extension View {
    /// Counts your time with `job` in front of you while `on` holds and this view is on screen (56 §4 `youMs`).
    func factoryAttention(_ job: String?, while on: Bool) -> some View {
        modifier(FactoryAttentionModifier(job: on ? job : nil))
    }
}

private struct FactoryAttentionModifier: ViewModifier {
    let job: String?
    @State private var counting: String?

    func body(content: Content) -> some View {
        content
            .onAppear { set(job) }
            .onDisappear { set(nil) }
            .onChange(of: job) { _, now in set(now) }
    }

    private func set(_ next: String?) {
        guard counting != next else { return }
        if let current = counting { FactoryAttention.shared.hide(current) }
        if let next { FactoryAttention.shared.show(next) }
        counting = next
    }
}

/// "6 min", "under a minute": your time on a job.
enum FactoryYou {
    static func words(_ ms: Double) -> String? {
        guard ms >= 1_000 else { return nil }
        return ms < 60_000 ? "under a minute" : "\(Int((ms / 60_000).rounded())) min"
    }
}
