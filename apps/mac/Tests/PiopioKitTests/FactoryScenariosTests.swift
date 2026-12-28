import Foundation
@testable import PiopioKit
import Testing

/// Scenarios, in words (docs/spec/56 SF49).
struct FactoryScenariosTests {
    private func evidence(_ id: String, _ result: FactoryEvidence.Result, _ scenario: FactoryEvidence.Scenario? = nil, attempts: Int = 1) -> FactoryEvidence {
        FactoryEvidence(requirement: id, how: "Shipping is free from 50 €", command: "x", commit: "c", exit: result == .failed ? 1 : 0, scenario: scenario, result: result, output: "", attempts: attempts)
    }

    @Test func inSetupAndTheSheet() {
        let tried = FactoryScenarioTry(commit: "c", at: "", result: .failed, observed: "shipping 490", ms: 412, output: "")
        let s = FactoryScenario(id: "S1", name: "n", happens: "h", expected: "e", command: "x", critical: true, tried: tried)
        #expect(FactoryScenarios.note(s, base: "main") == "fails on main · shipping 490")
        #expect(FactoryScenarios.note(FactoryScenario(id: "S2", name: "n", happens: "h", expected: "e", command: "x"), base: "main") == "not tried on main · a failure is shown, and sends nothing back")
        #expect(FactoryScenarios.result(tried, base: "main") == ("It fails on main", "Observed: shipping 490 · 0.4 s"))
        #expect(FactoryScenarios.result(FactoryScenarioTry(commit: "c", at: "", result: .failed, ms: 12_300, output: "a\nCannot find module\n"), base: "main").note == "Cannot find module · 12 s")
    }

    @Test func inAJob() {
        let caught = evidence("S1", .passed, .init(name: "A", critical: true, observed: "shipping 0", caught: true))
        let shown = evidence("S10", .failed, .init(name: "B", observed: "stopped after 30 s"))
        let back = evidence("S2", .failed, .init(name: "C", critical: true, observed: "shipping 490", told: "A scenario failed."))
        #expect(FactoryScenarios.evidence(caught) == "critical · failed before, and was sent back")
        #expect(FactoryScenarios.evidence(evidence("S1", .passed, .init(name: "A"))) == "passes")
        #expect(FactoryScenarios.evidence(shown) == "observed: stopped after 30 s · not critical, so it's yours to weigh")
        #expect(FactoryScenarios.evidence(back) == "expected: Shipping is free from 50 € · observed: shipping 490")
        #expect(FactoryScenarios.mark(shown) == .unverified && FactoryScenarios.mark(back) == .failed)
        #expect(FactoryScenarios.sentBack([caught, shown, back]).map(\.requirement) == ["S2"])
        let all = FactoryScenarios.sorted([shown, back, evidence("project", .passed), caught, evidence("1", .passed)])
        #expect(all.map(\.requirement) == ["1", "project", "S1", "S2", "S10"])
        #expect(FactoryScenarios.passing(all) == "1 of 3 pass" && FactoryScenarios.passing([]) == nil)
        let glance = ShipGlance(all)
        #expect(glance.provedLine == "Its one requirement is proved, and the project's check passes · 1 of 3 scenarios pass")
        #expect(glance.look.map(\.requirement) == ["S2", "S10"])
        #expect(glance.look.map(ShipGlance.heading) == ["A scenario fails", "A scenario that isn't critical fails"])
    }
}
