/// The coding agents a `task` can go to (docs/spec/60), as the app names them: `ExternalAgent` in the engine's coding-agents.ts.
public enum TaskAgents {
    public static let names = ["claude": "Claude Code", "codex": "Codex", "antigravity": "Antigravity"]

    /// Who a `task` call hands its work to, or nil for a subagent of Piopio's own.
    public static func name(_ call: ToolItem) -> String? {
        call.args["agent"]?.stringValue.flatMap { names[$0] }
    }

    /// One the composer's `@` can hand work to (HW3): `@codex`.
    public struct Choice: Hashable, Sendable {
        /// What's written after the @, the engine's name for it.
        public let id: String
        public let name: String
        /// The plan it runs on ("ChatGPT Plus plan"); nil when it's signed out.
        public let plan: String?
        public let signedIn: Bool
    }

    /// The model list's provider for each: `AGENT_PROVIDERS` in the engine.
    static let providers = [("claude", "claude-code"), ("codex", "codex-cli"), ("antigravity", "antigravity-cli")]

    /// Those installed here whose name starts with `query`, without the one running the conversation; signed-out ones last.
    public static func choices(_ query: String, providers all: [ProviderInfo], running: String?) -> [Choice] {
        let q = query.lowercased()
        let found = providers.compactMap { id, provider -> Choice? in
            guard provider != running, let name = names[id], id.hasPrefix(q) || name.lowercased().hasPrefix(q),
                  let info = all.first(where: { $0.id == provider }), let agent = info.agent, agent.path != nil else { return nil }
            return Choice(id: id, name: name, plan: agent.signedIn ? info.billing : nil, signedIn: agent.signedIn)
        }
        return found.filter(\.signedIn) + found.filter { !$0.signedIn }
    }

    /// Whether `@name` means a coding agent in Build, so one of your own agents with that name is written `@agent:Name`.
    public static func isReserved(_ name: String) -> Bool {
        let n = name.trimmingCharacters(in: .whitespaces).lowercased()
        return names.contains { $0.key == n || $0.value.lowercased() == n }
    }
}
