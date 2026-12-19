import Foundation
import PiopioKit

/// How a turn that a stop cut is told (docs/spec/58 PU2), the same in the composer and on Home: what stopped, when, the
/// tool that got no result, and the messages kept.
enum InterruptionText {
    static func title(_ cut: Interruption) -> String {
        cut.running ? "Piopio stopped in the middle of this" : "Piopio stopped before sending your queued messages"
    }

    /// "it quit at 14:32 · “npm test” got no result · 1 queued message kept". One that didn't go on by itself (PU5) says
    /// why: "“git push” may already have happened", "stopped again after going on by itself".
    static func detail(_ cut: Interruption) -> String {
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
        let fractions = ISO8601DateFormatter()
        fractions.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = fractions.date(from: cut.at) ?? ISO8601DateFormatter().date(from: cut.at)
        let time = date.map { " \(cut.reason == .quit ? "at" : "around") \($0.formatted(date: Calendar.current.isDateInToday($0) ? .omitted : .abbreviated, time: .shortened))" } ?? ""
        return cut.reason == .quit ? "it quit\(time)" : "it stopped unexpectedly\(time)"
    }
}
