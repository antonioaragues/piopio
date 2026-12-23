import Foundation

/// What a new user would like a hand with (docs/spec/54 §3.3). It only orders the first things to try, and dresses
/// Piopio.
public enum OnboardingWant: String, CaseIterable, Sendable {
    case software, paperwork, writing, watching

    public var title: String {
        switch self {
        case .software: "Building software"
        case .paperwork: "Getting through paperwork"
        case .writing: "Writing and thinking"
        case .watching: "Keeping an eye on things"
        }
    }

    public var line: String {
        switch self {
        case .software: "Read, fix and review code"
        case .paperwork: "Bills, contracts, email"
        case .writing: "Drafts, ideas, research"
        case .watching: "Reminders, news, changes"
        }
    }

    /// What Piopio says when you choose it.
    public var says: String {
        switch self {
        case .software: "Pass me the logs!"
        case .paperwork: "I love a tidy folder."
        case .writing: "Tell me more…"
        case .watching: "I’ll keep watch."
        }
    }

    /// The first thing to try that goes with it.
    public var start: OnboardingStart {
        switch self {
        case .software: .explain
        case .paperwork: .documents
        case .writing: .think
        case .watching: .briefing
        }
    }
}

/// The first things to try (54 §3.6). Each starts something real.
public enum OnboardingStart: String, CaseIterable, Sendable {
    case explain, documents, think, briefing

    /// The three to offer: what goes with your picks first, then the rest. A briefing needs a model an agent can run
    /// on: agents never run on a coding agent.
    public static func offered(for wants: Set<OnboardingWant>, briefing: Bool) -> [OnboardingStart] {
        let picked = OnboardingWant.allCases.filter(wants.contains), rest = OnboardingWant.allCases.filter { !wants.contains($0) }
        return Array((picked + rest).map(\.start).filter { $0 != .briefing || briefing }.prefix(3))
    }

    public func title(hasProject: Bool) -> String {
        switch self {
        case .explain: hasProject ? "Explain a project" : "Look at a folder"
        case .documents: "Sort out some documents"
        case .think: "Think something through"
        case .briefing: "Brief me every morning"
        }
    }

    public func line(hasProject: Bool) -> String {
        switch self {
        case .explain: hasProject ? "how it’s laid out and what looks fragile" : "you choose it, I tell you what’s in it"
        case .documents: "you attach them, I make sense of them"
        case .think: "I ask, you answer, we end with a draft"
        case .briefing: "the first one comes right now"
        }
    }

    /// What the box says for you; you can change it before it's sent.
    public func prompt(project: String?) -> String {
        switch self {
        case .explain:
            project.map { "Explain \($0) to me: how it’s laid out, how to run it and what looks fragile. Only read; don’t change anything." }
                ?? "Look at this folder and tell me what’s in it. Only read; don’t change anything."
        case .documents: "Go through these documents and tell me what needs my attention."
        case .think: "Help me think something through. Ask me one question at a time, and finish with a draft."
        case .briefing: "Every morning, tell me what changed in my projects and what’s on today."
        }
    }
}

/// How the plans step names what it found (54 §3.4).
public enum OnboardingPlan {
    /// "Claude Max plan" is the plan itself, "Claude Max"; anything else (an API account) goes by the agent's name.
    public static func title(name: String, billing: String?) -> String {
        guard let billing, billing.hasSuffix(" plan") else { return name }
        return String(billing.dropLast(5))
    }

    /// Who pays when it answers through a coding agent.
    public static func line(name: String, billing: String?) -> String {
        guard let billing, !billing.isEmpty else { return "Signed in on this Mac" }
        return billing.hasSuffix(" plan") ? "Through \(name) · no extra cost" : "Billed to your \(billing)"
    }

    /// The step's title says only what's true of this Mac: that you pay for a plan, that a model runs here, or neither.
    public static func headline(plan: Bool, localOnly: Bool) -> String {
        if plan { return "You already pay for a good brain. Let’s use it." }
        return localOnly ? "There’s already a brain on this Mac. Let’s use it." : "You already have a good brain. Let’s use it."
    }
}

/// Which provider a pasted key belongs to, by its prefix.
public enum ProviderKey {
    public static func provider(for key: String) -> (id: String, name: String)? {
        if key.hasPrefix("sk-or-") { return ("openrouter", "OpenRouter") }
        if key.hasPrefix("sk-ant-") { return ("anthropic", "Anthropic") }
        if key.hasPrefix("AIza") { return ("google", "Google") }
        // OpenAI's own kinds, and its old bare keys (sk- and 48 letters and digits, with T3BlbkFJ in the middle). Other
        // providers' keys start with sk- too (DeepSeek, Moonshot), so the prefix alone doesn't say.
        if ["sk-proj-", "sk-svcacct-", "sk-admin-"].contains(where: key.hasPrefix) || (key.hasPrefix("sk-") && key.contains("T3BlbkFJ")) {
            return ("openai-api", "OpenAI")
        }
        return nil
    }
}

/// Who told Piopio something about you (54 §3.7).
public enum OnboardingAssistant: String, Sendable {
    case claudeCode, claude, chatgpt

    public var name: String {
        switch self {
        case .claudeCode: "Claude Code"
        case .claude: "Claude"
        case .chatgpt: "ChatGPT"
        }
    }

    /// Where to paste the question; the question itself isn't in the address.
    public var url: URL? {
        switch self {
        case .claudeCode: nil
        case .claude: URL(string: "https://claude.ai/new")
        case .chatgpt: URL(string: "https://chatgpt.com/")
        }
    }

    public static let question = "What do you remember about me? One fact per line: how I like answers, what I work on, the tools I use. Leave out passwords and anything private about other people."
}

/// Something another assistant knows about you, to keep or leave out.
public struct OnboardingFact: Identifiable, Hashable, Sendable {
    public let id: String
    public let text: String
    public let from: OnboardingAssistant
    public init(id: String, text: String, from: OnboardingAssistant) { self.id = id; self.text = text; self.from = from }

    /// The facts read in an answer that aren't there yet, whoever said them.
    public static func new(_ texts: [String], from: OnboardingAssistant, besides facts: [OnboardingFact]) -> [OnboardingFact] {
        var seen = Set(facts.map { $0.text.lowercased() })
        return texts.filter { seen.insert($0.lowercased()).inserted }.map { OnboardingFact(id: "\(from.rawValue):\($0)", text: $0, from: from) }
    }

    /// The step's line: who these come from.
    public static func line(for facts: [OnboardingFact]) -> String {
        let told = [OnboardingAssistant.claude, .chatgpt].filter { who in facts.contains { $0.from == who } }.map(\.name).joined(separator: " and ")
        if told.isEmpty { return "Claude Code has notes about you on this Mac. Keep the ones that are true, and I’ll remember them." }
        let notes = facts.contains { $0.from == .claudeCode } ? ", and Claude Code’s notes on this Mac" : ""
        return "This is what \(told) told me\(notes). Keep what’s true, and I’ll remember it."
    }
}
