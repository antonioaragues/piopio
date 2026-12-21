import Testing
@testable import PiopioKit

private let scout = CloudDiagram.Agent(id: "a", name: "Scout")
private let ledger = CloudDiagram.Agent(id: "b", name: "Ledger")
private let nico = CloudDiagram.Agent(id: "c", name: "Nico")

private func server(reachable: Bool? = true, error: String? = nil, bridge: CloudStatus.Bridge? = .connected, agents: [CloudDiagram.Agent] = [scout, ledger]) -> CloudStatus {
    CloudStatus(connected: true, reachable: reachable, error: error, kind: .server, bridge: bridge,
                agents: agents.map { .init(id: $0.id, name: $0.name, deployedAt: "2026-12-02T10:00:00Z") })
}

private func diagram(_ cloud: CloudStatus, here: [CloudDiagram.Agent] = [nico], moved: [CloudDiagram.Agent] = [], apps: Int = 0, github: Bool = false, off: Bool = false) -> CloudDiagram {
    CloudDiagram(cloud: cloud, here: here, moved: moved, apps: apps, github: github, macOff: off)
}

@Test func diagramNow() {
    let d = diagram(server(), github: true)
    #expect(d.place?.link == .on)
    #expect(d.place?.macApps == .on)
    #expect(d.place?.uses.map(\.kind) == [.model, .github])
    #expect(d.rest == "Scout and Ledger run on your server, also with this Mac off. They can use this Mac’s Calendar, Reminders and Contacts while it’s awake.")
}

@Test func diagramWithThisMacOff() {
    let d = diagram(server(), off: true)
    #expect(d.lead == "Scout and Ledger keep working.")
    #expect(d.rest == "Nico waits for this Mac, and so does anything that needs its Calendar, Reminders or Contacts.")
    #expect(d.place?.link == .waits)
    #expect(d.place?.macApps == .waits)
    // The place itself goes on.
    #expect(d.place?.uses.allSatisfy { $0.wire == .on } == true)
    #expect(diagram(server(bridge: nil, agents: [scout]), here: [], off: true).lead == "Scout keeps working.")
    #expect(diagram(server(bridge: nil, agents: [scout]), here: [], off: true).rest == "")
}

/// The status lists no agents when the place can't be asked: the diagram names the ones this Mac moved, and never says
/// they work or that there are none.
@Test func diagramOutOfReachClaimsNothing() {
    let d = diagram(server(reachable: false, error: "timed out", agents: []), moved: [scout], apps: 2, github: true)
    #expect(d.place?.state == .unreachable)
    #expect(d.place?.agents == [scout])
    #expect(d.place?.link == .broken)
    #expect(d.place?.macApps == .waits)
    #expect(d.place?.uses.contains { $0.wire == .on } == false)
    #expect(d.rest == "Scout may still be working there.")
    #expect(diagram(server(reachable: false, agents: []), moved: [scout], off: true).rest.contains("can’t say what would keep working"))
}

/// A server that answers without a model key: its agents can't work, so nothing promises they keep going.
@Test func diagramNeedsSetup() {
    for off in [false, true] {
        let d = diagram(server(error: "It has no OpenRouter key"), off: off)
        #expect(d.place?.state == .needsSetup)
        #expect(d.place?.uses.first?.wire == .waits)
        #expect(!d.lead.contains("keep working"))
    }
}

@Test func diagramWithoutACloudOrAgents() {
    let none = CloudStatus(connected: false, agents: [])
    #expect(diagram(none).place == nil)
    #expect(diagram(none).rest == "Nico runs on this Mac, only while it’s awake.")
    #expect(diagram(none, here: [scout, nico], off: true).rest == "Scout and Nico start again when this Mac wakes.")
    #expect(diagram(server(agents: [])).rest.hasPrefix("Your server is ready."))
    #expect(diagram(server(agents: []), off: true).lead == "Everything waits.")
}

@Test func diagramDrawsOnlyWhatIsSignedIn() {
    let worker = CloudStatus(connected: true, reachable: true, kind: .worker, agents: [])
    #expect(diagram(worker).place?.uses.map(\.title) == ["OpenRouter"])
    #expect(diagram(worker, apps: 1).place?.uses.map(\.title) == ["OpenRouter", "1 app"])
    #expect(diagram(worker, apps: 3, github: true).place?.uses.map(\.title) == ["OpenRouter", "3 apps", "GitHub"])
    #expect(diagram(worker).place?.macApps == nil)
}

@Test func diagramNamesAFewAgents() {
    let four = [scout, ledger, nico, CloudDiagram.Agent(id: "d", name: "Rita")]
    #expect(CloudDiagram.names(four) == "Scout, Ledger and 2 more")
    #expect(CloudDiagram.names(Array(four.prefix(3))) == "Scout, Ledger and Nico")
    #expect(CloudDiagram.shown(four).named.count == 2)
    #expect(CloudDiagram.shown(four).more == 2)
    #expect(CloudDiagram.shown(Array(four.prefix(3))).more == 0)
}
