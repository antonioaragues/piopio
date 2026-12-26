import Foundation
import Testing

@testable import PiopioKit

private func evidence(_ requirement: String, _ result: FactoryEvidence.Result, exit: Int = 0, command: String = "npm test", failedOnBase: Bool? = nil) -> FactoryEvidence {
    FactoryEvidence(requirement: requirement, how: "", command: command, commit: "d1cbbec0", exit: exit, failedOnBase: failedOnBase, result: result, output: "", attempts: 1)
}

@Test func whatIsNotProvedComesApartFromWhatIs() {
    let glance = ShipGlance([evidence("project", .passed)] + (1...10).map { evidence("\($0)", $0 == 7 ? .unverified : .passed, failedOnBase: $0 == 7 ? false : nil) })
    #expect(glance.look.map(\.requirement) == ["7"])
    #expect(ShipGlance.heading(glance.look[0]) == "Not proved: its check passes on the base too")
    #expect(glance.proved.map(\.requirement) == ["1", "2", "3", "4", "5", "6", "8", "9", "10", "project"])
    #expect(glance.provedLine == "9 of 10 proved, and the project's check passes")
    #expect(glance.commit == "d1cbbec0")
}

@Test func whatFailedComesFirst() {
    let glance = ShipGlance([evidence("1", .notCovered), evidence("2", .unverified, command: ""), evidence("3", .failed, exit: 1), evidence("project", .failed, exit: 1)])
    #expect(glance.look.map(\.requirement) == ["3", "project", "2", "1"])
    #expect(glance.look.map(ShipGlance.heading) == ["Failed: its check exits 1", "The project's check failed", "Not proved: no command checks it", "Can't be checked here: run it yourself"])
    #expect(glance.provedLine == nil)
}

@Test func theProvedLineFitsWhatThereIs() {
    #expect(ShipGlance([evidence("1", .passed), evidence("2", .passed)]).provedLine == "All 2 proved")
    #expect(ShipGlance([evidence("1", .passed)]).provedLine == "Its one requirement is proved")
    #expect(ShipGlance([evidence("project", .passed)]).provedLine == "The project's check passes")
}

@Test func codeIsBackticksCommitsAndPaths() {
    #expect(CodeSpans.split("Compares data/municipios.js with `git show HEAD:`. After c9fe16c, HEAD") == [
        .init("Compares "), .init("data/municipios.js", code: true), .init(" with "), .init("git show HEAD:", code: true), .init(". After "), .init("c9fe16c", code: true), .init(", HEAD"),
    ])
    // Words, numbers, a pair of words and a web address stay prose.
    for plain in ["The defaced page of 20261227", "yes/no, and/or.", "See https://example.com/docs/page.html now", "An odd ` backtick"] {
        #expect(CodeSpans.split(plain).allSatisfy { !$0.code }, "\(plain)")
    }
}
