import Foundation
import PiopioKit

/// How a turn that a stop cut is told (docs/spec/58 PU2), the same in the composer and on Home: what stopped, when, the
/// tool that got no result, and the messages kept. Offline (PU10) is a model Piopio couldn't reach (the network, or the
/// provider busy or down), which it waits out.
enum InterruptionText {
    /// How long Offline keeps checking (the engine's GIVE_UP_MS).
    static let offlineChecksFor: TimeInterval = 60 * 60

    /// The question (docs/spec/58 §16): "Continue where it left off?", or what it waits for: "Waiting for OpenRouter".
    static func title(_ cut: Interruption, provider: String? = nil) -> String {
        cut.reason == .offline ? "Waiting for \(provider ?? "the model")" : "Continue where it left off?"
    }

    /// The notice's button: Offline goes on by itself, so its button tries now.
    static func continueTitle(_ cut: Interruption) -> String { cut.reason == .offline ? "Try Now" : "Continue" }

    /// "it quit at 14:32 · “npm test” got no result · 1 queued message kept". One that didn't go on by itself (PU5) says
    /// why: "“git push” may already have happened", "stopped again after going on by itself".
    static func detail(_ cut: Interruption) -> String {
        if cut.reason == .offline {
            // "since 14:32 · goes on when it's back", until it stops checking (§19).
            let since = date(cut.at)
            let checking = since.map { Date().timeIntervalSince($0) < offlineChecksFor } ?? true
            return "since\(since.map { " \(short($0))" } ?? " a moment ago") · \(checking ? "goes on when it's back" : "stopped checking")"
        }
        var parts = [when(cut)]
        if (cut.continued ?? 0) > 0 { parts.append("stopped again after going on by itself") }
        if let tool = cut.tool.map({ $0.replacingOccurrences(of: "`", with: "") }) {
            parts.append(cut.outside == true ? "“\(tool)” may already have happened" : "“\(tool)” got no result")
        }
        if let n = cut.queued, n > 0 { parts.append(n == 1 ? "1 queued message kept" : "\(n) queued messages kept") }
        return parts.joined(separator: " · ")
    }

    /// "it quit at 14:32", "it stopped unexpectedly around 14:32" (a crash or a power loss: the time is the last thing
    /// it did, so "around").
    static func when(_ cut: Interruption) -> String {
        let time = date(cut.at).map { " \(cut.reason == .quit ? "at" : "around") \(short($0))" } ?? ""
        return cut.reason == .quit ? "it quit\(time)" : "it stopped unexpectedly\(time)"
    }

    /// The engine's timestamps, with or without fractions.
    private static func date(_ iso: String) -> Date? {
        let fractions = ISO8601DateFormatter()
        fractions.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractions.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    /// "14:32" today, "19 Dec, 14:32" another day.
    private static func short(_ date: Date) -> String {
        date.formatted(date: Calendar.current.isDateInToday(date) ? .omitted : .abbreviated, time: .shortened)
    }
}
