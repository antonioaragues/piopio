import Testing
@testable import PiopioKit

// The exit codes are a contract with packages/engine/src/secrets.ts (HELPER_EXIT); its tests run a fake helper on them.

@Test func theHelperAnswersWithTheValueOrSaysThereIsNone() {
    let store = ["provider.openrouter.apiKey": "sk-test"]
    let found = SecretsHelper.answer(["get", "provider.openrouter.apiKey"], usable: true, confined: false) { store[$0] }
    #expect(found.exit == .found && found.value == "sk-test")
    let missing = SecretsHelper.answer(["get", "connector.google.x"], usable: true, confined: false) { store[$0] }
    #expect(missing.exit == .missing && missing.value == nil)
    #expect(SecretsHelper.answer(["status"], usable: true, confined: false) { _ in nil }.exit == .found)
}

@Test func withoutAnAccessGroupTheHelperReadsNothing() {
    var asked = false
    let answer = SecretsHelper.answer(["get", "provider.openrouter.apiKey"], usable: false, confined: false) { _ in asked = true; return "x" }
    #expect(answer.exit == .unavailable && answer.value == nil && !asked)
    #expect(SecretsHelper.answer(["status"], usable: false, confined: false) { _ in nil }.exit == .unavailable)
}

@Test func theHelperOnlyReads() {
    for arguments in [[], ["set", "a", "b"], ["get"], ["get", "a", "b"], ["delete", "a"]] {
        #expect(SecretsHelper.answer(arguments, usable: true, confined: false) { _ in "x" }.exit == .usage)
    }
    #expect(SecretsHelper.Exit.found.rawValue == 0 && SecretsHelper.Exit.missing.rawValue == 1 && SecretsHelper.Exit.unavailable.rawValue == 2)
}

@Test func fromInsideASandboxTheHelperReadsNothing() {
    var asked = false
    let answer = SecretsHelper.answer(["get", "provider.openrouter.apiKey"], usable: true, confined: true) { _ in asked = true; return "x" }
    #expect(answer.exit == .refused && answer.value == nil && !asked)
    #expect(SecretsHelper.answer(["status"], usable: true, confined: true) { _ in nil }.exit == .refused)
    #expect(SecretsHelper.Exit.refused.rawValue == 3)
}

@Test func thisTestProcessIsNotSandboxed() {
    #expect(!ProcessSandbox.isConfined)
}
