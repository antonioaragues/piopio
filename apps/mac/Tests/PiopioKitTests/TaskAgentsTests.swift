import Foundation
import Testing
@testable import PiopioKit

private func provider(_ id: String, path: String? = "/bin/x", signedIn: Bool = true, billing: String? = nil) throws -> ProviderInfo {
    var agent: [String: Any] = ["signedIn": signedIn, "install": "i", "signIn": "s"]
    if let path { agent["path"] = path }
    var o: [String: Any] = ["id": id, "name": id, "methods": [], "status": "connected", "featured": false, "models": 1, "kind": "agent", "agent": agent]
    if let billing { o["billing"] = billing }
    return try JSONDecoder().decode(ProviderInfo.self, from: JSONSerialization.data(withJSONObject: o))
}

@Test func theComposerOffersTheOtherInstalledAgentsWithTheirPlan() throws {
    let all = [try provider("claude-code", billing: "Claude Pro plan"), try provider("codex-cli", signedIn: false), try provider("antigravity-cli", billing: "Google AI plan")]
    // Not the one running the conversation; the signed-out one last, without a plan.
    #expect(TaskAgents.choices("", providers: all, running: "claude-code").map(\.id) == ["antigravity", "codex"])
    let everyone = TaskAgents.choices("", providers: all, running: "openrouter")
    #expect(everyone.map(\.id) == ["claude", "antigravity", "codex"])
    #expect(everyone.map(\.plan) == ["Claude Pro plan", "Google AI plan", nil])
    #expect(everyone.map(\.signedIn) == [true, true, false])
    #expect(TaskAgents.choices("CO", providers: all, running: nil).map(\.id) == ["codex"])
    #expect(TaskAgents.choices("dex", providers: all, running: nil).isEmpty)
}

@Test func anAgentThatIsntInstalledIsntOffered() throws {
    #expect(TaskAgents.choices("", providers: [try provider("codex-cli", path: nil)], running: nil).isEmpty)
    #expect(TaskAgents.choices("", providers: [], running: nil).isEmpty)
}

@Test func theCodingAgentsNamesAreReserved() {
    for name in ["Codex", "claude", "Claude Code", " antigravity "] { #expect(TaskAgents.isReserved(name)) }
    for name in ["Rita", "Claude reviewer", "Codexa"] { #expect(!TaskAgents.isReserved(name)) }
}
