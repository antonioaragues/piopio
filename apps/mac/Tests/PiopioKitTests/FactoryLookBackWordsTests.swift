@testable import PiopioKit
import Testing

/// What a factory proposes from what you put right, in words (docs/spec/56 SF55).
struct FactoryLookBackWordsTests {
    private func one(_ kind: FactorySuggestion.Kind, why: String = "", step: String? = nil, body: String? = nil, command: String? = nil, main: FactorySuggestion.Tried.Main? = nil) -> FactorySuggestion {
        FactorySuggestion(id: "L1", at: "", kind: kind, text: "Totals add up", why: why, from: [], step: step, body: body, command: command, tried: main.map { .init(reverted: .failed, main: $0) })
    }

    @Test func theCard() {
        #expect(FactoryLookBackWords.title(FactoryLookBack(at: "", jobs: 9, usd: 0.06, list: [one(.rule), one(.test), one(.scenario)])) == "Looked back at 9 jobs · 3 suggestions")
        #expect(FactoryLookBackWords.title(FactoryLookBack(at: "", jobs: 1, usd: 0, list: [one(.rule)])) == "Looked back at 1 job · 1 suggestion")
        #expect(FactoryLookBackWords.kind(one(.instructions, step: "Specify")) == "What Specify is told")
        #expect(FactoryLookBackWords.why(one(.rule, why: "You changed it twice."), base: "main") == "You changed it twice.")
        #expect(FactoryLookBackWords.why(one(.rule), base: "main") == nil)
    }

    @Test func aScenarioSaysHowItsCheckWent() {
        #expect(FactoryLookBackWords.why(one(.scenario, command: "x", main: .passed), base: "main") == "It fails on the code that was undone and passes on main today.")
        #expect(FactoryLookBackWords.why(one(.scenario), base: "main") == "It has no check yet that fails on the code that was undone.")
        #expect(FactoryLookBackWords.save(one(.scenario)) == nil)
        #expect(FactoryLookBackWords.save(one(.scenario, command: "x")) == "Save")
        #expect(FactoryLookBackWords.save(one(.test)) == "Add to Queue")
    }

    @Test func aTestIsEditedAsItsTitleAndText() {
        let text = FactoryLookBackWords.text(one(.test, body: "To the cent.\nThree lines."))
        #expect(text == "Totals add up\n\nTo the cent.\nThree lines.")
        #expect(FactoryLookBackWords.item(text) == ("Totals add up", "To the cent.\nThree lines."))
        #expect(FactoryLookBackWords.item(" One line ") == ("One line", ""))
    }
}
