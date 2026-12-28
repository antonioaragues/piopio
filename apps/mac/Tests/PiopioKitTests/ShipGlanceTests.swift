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

@Test func whatACommandRanIsTheRunnersOwnCount() {
    func ran(_ requirement: String, _ result: FactoryEvidence.Result, _ counts: FactoryEvidence.Counts?) -> String? {
        var e = evidence(requirement, result)
        e.counts = counts
        return e.ran
    }
    #expect(ran("1", .passed, .init(passed: 3, failed: 0, skipped: 1)) == "3 passed · 1 skipped")
    #expect(ran("1", .unverified, .init(passed: 0, failed: 0, skipped: 0)) == "no test ran")
    #expect(ran("1", .failed, .init(passed: 2, failed: 1, skipped: 0)) == "1 failed · 2 passed")
    #expect(ran("reproduction", .passed, .init(passed: 0, failed: 1, skipped: 0)) == "1 failed, as it should")
    // Not a test runner, or one that prints no totals: nothing is claimed.
    #expect(ran("1", .passed, nil) == nil)
}

@Test func aTestSaidTwiceIsNamedOnce() {
    var e = evidence("1", .failed, exit: 1)
    e.tests = [.init(name: "breaks", result: .failed), .init(name: "adds", result: .passed), .init(name: "breaks", result: .failed)]
    #expect(e.named.map(\.name) == ["breaks", "adds"])
    e.attempts = 2
    #expect(e.run == "On d1cbbec · exit 1 · run twice")
}

@Test func triageIsSkippedForWhatIsYoursAndCheckIsNotTickedWithoutProof() {
    let station = { (kind: FactoryStationKind) in FactoryStation(id: kind.rawValue, name: "", kind: kind, does: "", instructions: "", allows: [], code: false) }
    var j = job(look: nil)
    #expect(j.skipped(station(.triage)))
    #expect(!j.skipped(station(.specify)))
    j.item.issue = .init(repo: "o/shop", number: 1, url: "", author: "ana", trusted: true, labels: [], updatedAt: "", commentsLeftOut: 0)
    #expect(!j.skipped(station(.triage)))
    j.item.requeueOf = "j0"
    #expect(j.skipped(station(.triage)))

    j.evidence = [evidence("1", .passed), evidence("project", .passed), evidence("reproduction", .unverified)]
    #expect(!j.unproved(station(.check)))
    j.evidence.append(evidence("2", .unverified))
    #expect(j.unproved(station(.check)))
    #expect(!j.unproved(station(.review)))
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

private func job(look: FactoryLook?, tests: [String] = [], diff: [FactoryJob.Diff] = []) -> FactoryJob {
    FactoryJob(
        id: "j", factory: "f", item: FactoryItem(id: "i", title: "", body: "", source: .queue, addedAt: ""), status: .waitingYou, station: "ship", stations: [], steps: [], evidence: [],
        testsChanged: tests, diff: diff, look: look, returns: 0, ops: [],
        limits: FactoryLimits(atOnce: 1, perJobUsd: 1, perDayUsd: 1, jobMinutes: 1, jobTurns: 1, waitingForYou: 1, rounds: 1, returns: 1, outputCap: 1), usd: 0, turns: 0, workMs: 0, youMs: 0, createdAt: "", updatedAt: "")
}

@Test func whyAJobIsWorthACloserLook() {
    let look = FactoryLook(lines: 642, reasons: [
        .init(what: .ci, paths: [".github/workflows/test.yml", "package.json"]), .init(what: .dependency, paths: ["package.json"], names: ["start-server-and-test"]),
        .init(what: .yours, paths: ["a", "b", "c", "d", "e"]), .init(what: .size, paths: []),
    ])
    #expect(look.reasons.map { CloserLook.detail($0, look, files: 14) } == [
        "`.github/workflows/test.yml`, `package.json`", "`start-server-and-test` in `package.json`", "`a`, `b`, `c` and 2 more", "642 lines in 14 files. Send Back can ask for parts",
    ])
    #expect(CloserLook.paths(look) == [".github/workflows/test.yml", "package.json", "a", "b", "c", "d", "e"])
    #expect(CloserLook.paths(FactoryLook(lines: 642, reasons: [.init(what: .size, paths: [])])).isEmpty)
}

@Test func anOrdinaryChangeGetsAFewQuietWords() {
    #expect(CloserLook.quiet(job(look: FactoryLook(lines: 47, reasons: []))) == "small, nothing sensitive")
    // Longer, with something in it, with tests changed, or from before anyone looked: nothing is claimed.
    #expect(CloserLook.quiet(job(look: FactoryLook(lines: 101, reasons: []))) == nil)
    #expect(CloserLook.quiet(job(look: FactoryLook(lines: 4, reasons: [.init(what: .key, paths: [".env"])]))) == nil)
    #expect(CloserLook.quiet(job(look: FactoryLook(lines: 4, reasons: []), tests: ["a.test.ts"])) == nil)
    #expect(CloserLook.quiet(job(look: nil)) == nil)
}

@Test func existingTestsThatLostLines() {
    let diff = [FactoryJob.Diff(path: "a.test.ts", added: 3, removed: 15), .init(path: "b.test.ts", added: 1, removed: 0), .init(path: "a.ts", added: 0, removed: 90)]
    #expect(CloserLook.fewerTestLines(job(look: nil, tests: ["a.test.ts", "b.test.ts"], diff: diff)) == "11 fewer lines")
    #expect(CloserLook.fewerTestLines(job(look: nil, tests: ["b.test.ts"], diff: diff)) == nil)
}

@Test func aPickedPathAsTheProjectNamesIt() {
    let folder = URL(filePath: "/work/shop", directoryHint: .isDirectory)
    #expect(CloserLook.path(of: URL(filePath: "/work/shop/src/billing", directoryHint: .isDirectory), in: folder) == "src/billing/")
    #expect(CloserLook.path(of: URL(filePath: "/work/shop/Makefile", directoryHint: .notDirectory), in: folder) == "Makefile")
    #expect(CloserLook.path(of: folder, in: folder) == nil)
    #expect(CloserLook.path(of: URL(filePath: "/work/shop-old/a", directoryHint: .notDirectory), in: folder) == nil)
}
