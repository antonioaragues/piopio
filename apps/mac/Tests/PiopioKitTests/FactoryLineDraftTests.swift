import Foundation
import Testing

@testable import PiopioKit

private func station(_ kind: FactoryStationKind, _ name: String? = nil, id: String? = nil, _ text: String = "x", reproduces: Bool? = nil) -> FactoryStation {
    FactoryStation(id: id ?? kind.rawValue, name: name ?? kind.rawValue.capitalized, kind: kind, does: "", instructions: text, reproduces: reproduces, allows: [], code: false)
}

private let parts = [station(.triage), station(.research), station(.design), station(.implement), station(.check), station(.review)]
private let reproduce = station(.implement, "Reproduce", id: "reproduce", "a test", reproduces: true)

private func issueToPr() -> FactoryLineDraft {
    FactoryLineDraft(FactoriesLineResult(name: "Mine", builtIn: true, stations: [station(.specify), station(.implement), station(.check), station(.review), station(.ship)], add: parts, others: []))
}

private func bugFixer(fix: String = "fix it") -> FactoryLineDraft {
    FactoryLineDraft(FactoriesLineResult(name: "Mine", builtIn: true, stations: [station(.triage), station(.specify, nil, "bug brief"), reproduce, station(.implement, "Fix", id: "fix", fix), station(.check), station(.review), station(.ship)], add: [reproduce] + parts, paired: .init(specify: .init(reproduce: "bug brief", general: "brief"), fix: .init(reproduce: "fix it", general: "implement")), others: []))
}

private func names(_ d: FactoryLineDraft) -> [String] { d.steps.map(\.station.name) }

@Test func aNewStepGoesWhereItsKindUsuallyDoes() {
    var d = issueToPr()
    for p in parts { d.add(p) }
    #expect(names(d) == ["Triage", "Research", "Specify", "Design", "Implement", "Implement 2", "Check 2", "Check", "Review", "Review 2", "Ship"])
    // New ones have no id: the engine gives them one.
    #expect(d.stations.map { $0.id == nil } == [true, true, false, true, false, true, true, false, false, true, false])
    #expect(!d.addable.contains { $0.kind == .triage })
}

@Test func shipStaysLastAndSpecifyCantBeTakenOut() {
    var d = issueToPr()
    let ship = d.steps[4], review = d.steps[3], specify = d.steps[0]
    d.move(ship.id, onto: specify.id)
    #expect(names(d).last == "Ship")
    d.move(review.id, onto: ship.id)
    #expect(names(d) == ["Specify", "Implement", "Check", "Review", "Ship"])
    #expect(!d.canMove(review, by: 1) && d.canMove(review, by: -1) && !d.canMove(specify, by: -1) && !d.canMove(ship, by: -1))
    d.move(specify.id, onto: review.id)
    #expect(names(d) == ["Implement", "Check", "Review", "Specify", "Ship"])
    d.remove(specify.id)
    d.remove(ship.id)
    #expect(d.steps.count == 5)
}

@Test func withoutReproduceTheStepsThatCountOnItGoBackToGeneralInstructions() {
    var d = bugFixer()
    #expect(d.withoutReproduce.map { "\($0.step.station.name) \($0.edited)" } == ["Specify false", "Fix false"])
    #expect(!d.addable.contains { $0.reproduces == true })
    d.remove(d.steps[2].id)
    #expect(d.steps.first { $0.kind == .specify }?.station.instructions == "brief")
    #expect(d.steps.first { $0.kind == .implement }?.station.instructions == "implement")
    d.add(d.addable[0])
    #expect(names(d) == ["Triage", "Specify", "Reproduce", "Fix", "Check", "Review", "Ship"])
    #expect(d.steps[1].station.instructions == "bug brief" && d.steps[3].station.instructions == "fix it")
}

@Test func instructionsYouEditedStay() {
    var d = bugFixer(fix: "my way")
    #expect(d.withoutReproduce.map(\.edited) == [false, true])
    d.remove(d.steps[2].id)
    #expect(d.steps.first { $0.kind == .implement }?.station.instructions == "my way")
}
