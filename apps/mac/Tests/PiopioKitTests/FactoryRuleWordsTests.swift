import Foundation
@testable import PiopioKit
import Testing

/// Your rules for Review, in words (docs/spec/56 SF54).
struct FactoryRuleWordsTests {
    private func rule(_ result: FactoryJobRule.Result, sends: Bool? = nil, file: Bool? = nil, path: String? = nil, line: Int? = nil, what: String? = nil, caught: Bool? = nil) -> FactoryJobRule {
        FactoryJobRule(id: "R1", text: "Prices use money()", sends: sends, file: file, result: result, path: path, line: line, what: what, caught: caught)
    }

    @Test func whatEachHasCaught() {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let words = { (caught: Int?, from: Int?) in FactoryRuleWords.record(FactoryRule(id: "R1", text: "x", at: "2027-01-04T10:00:00.000Z", from: from, caught: caught), calendar: utc) }
        #expect(words(3, 3) == "Caught 3 times · you saved it on 4 Jan, from 3 jobs")
        #expect(words(1, nil) == "Caught once · you wrote it")
        #expect(words(nil, 1) == "Nothing caught yet · you saved it on 4 Jan, from 1 job")
    }

    @Test func whatAJobSaysOfThem() {
        let tells = rule(.broken, path: "src/receipt.js", line: 42, what: "it writes “€12.00”")
        #expect(FactoryRuleWords.place(tells) == "receipt.js line 42: it writes “€12.00” · your rule")
        #expect(FactoryRuleWords.place(rule(.broken, file: true, what: "it's long")) == "it's long · from REVIEW.md")
        #expect(FactoryRuleWords.place(rule(.broken)) == "your rule")
        let sends = rule(.broken, sends: true)
        #expect(FactoryRuleWords.broken([tells, rule(.holds), sends]) == [sends, tells])
        #expect(FactoryRuleWords.rest([tells, rule(.holds), rule(.holds), rule(.holds, caught: true), rule(.holds, file: true)]) == "2 more of your rules hold · 1 was sent back for once, and fixed")
        #expect(FactoryRuleWords.rest([rule(.holds), rule(.unsaid)]) == "1 of your rules holds · Review said nothing of 1 rule")
        #expect(FactoryRuleWords.rest([rule(.holds, file: true)]) == nil)
    }
}
