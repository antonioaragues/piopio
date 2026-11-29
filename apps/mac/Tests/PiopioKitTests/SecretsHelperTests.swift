import Testing
@testable import PiopioKit

// The exit codes are a contract with packages/engine/src/secrets.ts (HELPER_EXIT); its tests run a fake helper on them.

@Test func theHelperAnswersWithTheValueOrSaysThereIsNone() {
    let store = ["provider.openrouter.apiKey": "sk-test"]
    let found = SecretsHelper.answer(["get", "provider.openrouter.apiKey"], usable: true) { store[$0] }
    #expect(found.exit == .found && found.value == "sk-test")
    let missing = SecretsHelper.answer(["get", "connector.google.x"], usable: true) { store[$0] }
    #expect(missing.exit == .missing && missing.value == nil)
    #expect(SecretsHelper.answer(["status"], usable: true) { _ in nil }.exit == .found)
}

@Test func withoutAnAccessGroupTheHelperReadsNothing() {
    var asked = false
    let answer = SecretsHelper.answer(["get", "provider.openrouter.apiKey"], usable: false) { _ in asked = true; return "x" }
    #expect(answer.exit == .unavailable && answer.value == nil && !asked)
    #expect(SecretsHelper.answer(["status"], usable: false) { _ in nil }.exit == .unavailable)
}

@Test func theHelperOnlyReads() {
    for arguments in [[], ["set", "a", "b"], ["get"], ["get", "a", "b"], ["delete", "a"]] {
        #expect(SecretsHelper.answer(arguments, usable: true) { _ in "x" }.exit == .usage)
    }
    #expect(SecretsHelper.Exit.found.rawValue == 0 && SecretsHelper.Exit.missing.rawValue == 1 && SecretsHelper.Exit.unavailable.rawValue == 2)
}
