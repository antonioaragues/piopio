/// The coding agents a `task` can go to (docs/spec/60), as the app names them: `ExternalAgent` in the engine's coding-agents.ts.
public enum TaskAgents {
    public static let names = ["claude": "Claude Code", "codex": "Codex", "antigravity": "Antigravity"]

    /// Who a `task` call hands its work to, or nil for a subagent of Piopio's own.
    public static func name(_ call: ToolItem) -> String? {
        call.args["agent"]?.stringValue.flatMap { names[$0] }
    }
}
