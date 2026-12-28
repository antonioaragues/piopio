import Foundation
@testable import PiopioKit
import Testing

/// Lights out in words (docs/spec/56 SF56).
struct FactoryLightsOutWordsTests {
    private func result(_ merges: Int, required: [String] = ["test"], trusted: Bool = true, error: String? = nil) -> FactoriesLightsOutResult {
        FactoriesLightsOutResult(merges: merges, of: 10, trusted: trusted, required: required, branch: "main", error: error)
    }

    @Test func whatItNeeds() {
        let not = FactoryLightsOutWords.needs(result(6, required: []))
        #expect(not.map(\.text) == ["6 of its last 10 merges done, none reverted", "GitHub requires no check on main.", "You trust the project"])
        #expect(not.map(\.done) == [false, false, true])
        #expect(FactoryLightsOutWords.ready(result(10)))
        #expect(!FactoryLightsOutWords.ready(result(10, trusted: false)))
        #expect(FactoryLightsOutWords.needs(result(10, required: ["test", "lint"]))[1].text == "GitHub requires test and lint on main")
        // One that can't be read isn't one that requires something.
        #expect(!FactoryLightsOutWords.ready(result(10, error: "Offline.")))
    }
}
