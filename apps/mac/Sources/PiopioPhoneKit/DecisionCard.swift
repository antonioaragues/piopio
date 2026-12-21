import Foundation
import PiopioKit

/// How the phone offers a decision (docs/spec/57 PP5–PP8): which answers, and what must happen first.
public struct DecisionCard: Sendable {
    public let decision: Decision
    public init(_ decision: Decision) { self.decision = decision }

    /// The answers a phone may give, refusals first, as the Mac's cards have them.
    public var answers: [DecisionAnswer] {
        let given = decision.answers.filter(\.phone)
        return given.filter { $0.role == .deny } + given.filter { $0.role == .other } + given.filter { $0.role == .allow }
    }
    /// The ones that are a button; the rest need words first.
    public var buttons: [DecisionAnswer] { answers.filter { $0.note != .required } }
    /// The answer that carries what you write: one that needs words, or a refusal that takes them ("tell it what to do instead").
    public var written: DecisionAnswer? { answers.first { $0.note == .required } ?? answers.first { $0.role == .deny && $0.note == .optional } }

    /// Allow and Deny side by side; anything else is a list.
    public var isAllowDeny: Bool { buttons.count == 2 && buttons[0].role == .deny && buttons[1].role == .allow }

    /// Home may answer in place only when the row shows everything (PP8): a short whole content, and nothing to open first.
    public var fitsInARow: Bool {
        let body = decision.content.body
        return isAllowDeny && answers.count == 2 && answers.allSatisfy { ($0.needsOpen ?? []).isEmpty }
            && body.count <= 140 && body.split(separator: "\n", omittingEmptySubsequences: false).count <= 3
    }

    /// What must still be opened before `answer` can be given (a gate's evidence).
    public func unopened(_ answer: DecisionAnswer, opened: Set<String>) -> [String] {
        (answer.needsOpen ?? []).filter { !opened.contains($0) }
    }

    /// What the Mac offers and the phone doesn't, said where the button would be.
    public var macOnly: String? {
        let kept = decision.answers.filter { !$0.phone }
        if answers.isEmpty { return "Answer this on your Mac." }
        if kept.contains(where: { $0.id == "always" }) { return "Always allow is offered on the Mac only" }
        return kept.first.map { "“\($0.label)” is offered on the Mac only" }
    }

    /// After an answer: what to say, or nil when it was simply taken.
    public static func notice(for result: DecisionAnswerResult.Result) -> String? {
        switch result {
        case .taken: nil
        case .already: "This was already answered."
        case .changed: "This changed while you were reading it. Nothing ran. Here's what it asks now."
        case .expired: "This expired. Nothing ran."
        }
    }
}
