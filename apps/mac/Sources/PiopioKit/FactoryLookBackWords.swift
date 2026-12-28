import Foundation

/// What a factory proposes from what you put right (docs/spec/56 SF55), in words.
public enum FactoryLookBackWords {
    /// "Looked back at 9 jobs · 3 suggestions".
    public static func title(_ b: FactoryLookBack) -> String {
        "Looked back at \(b.jobs == 1 ? "1 job" : "\(b.jobs) jobs") · \(b.list.count == 1 ? "1 suggestion" : "\(b.list.count) suggestions")"
    }

    /// Over a suggestion: what it is, and what saving it does.
    public static func kind(_ s: FactorySuggestion, file: String = "AGENTS.md") -> String {
        switch s.kind {
        case .rule: "A rule for Review · tells you"
        case .lesson: "A lesson for the project, in \(file)"
        case .instructions: "What \(s.step ?? "a step") is told"
        case .test: "A test, as a new item in the queue"
        case .scenario: "A scenario · since its merge was undone"
        }
    }

    /// Under it: how a scenario's check went, or what you did in a few words.
    public static func why(_ s: FactorySuggestion, base: String) -> String? {
        guard s.kind == .scenario else { return s.why.isEmpty ? nil : s.why }
        guard let t = s.tried else { return "It has no check yet that fails on the code that was undone." }
        let today = switch t.main { case .passed: "passes"; case .failed: "fails too"; case .unverified: "runs nothing" }
        return "It fails on the code that was undone and \(today) on \(base) today."
    }

    /// After a job's name in its sources: "your send back", "your brief", "reverted".
    public static func did(_ w: FactorySuggestion.From.What) -> String {
        switch w {
        case .brief: "your brief"
        case .note: "your note"
        case .sendBack: "your send back"
        case .comment: "your comment on its pull request"
        case .reverted: "reverted"
        }
    }

    /// The button that keeps it as it is, or none for a scenario with no check to run.
    public static func save(_ s: FactorySuggestion) -> String? {
        s.kind == .test ? "Add to Queue" : s.kind == .scenario && s.command == nil ? nil : "Save"
    }

    /// A test as text to edit, its title first, and back.
    public static func text(_ s: FactorySuggestion) -> String { [s.text, s.body].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n\n") }
    public static func item(_ text: String) -> (title: String, body: String) {
        let lines = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
        return (lines.first.map(String.init) ?? "", lines.count > 1 ? lines[1].trimmingCharacters(in: .whitespacesAndNewlines) : "")
    }
}
