import Foundation
@testable import PiopioKit
import Testing

/// A factory's work from automations, in words (docs/spec/56 SF48).
struct FactoryAutomationsTests {
    private func automation(_ id: String, _ on: AutomationTrigger, _ label: String, runsAs: String = "piopio", enabled: Bool = true) -> Automation {
        Automation(id: id, name: id, on: on, runsAs: runsAs, prompt: "", result: .conversation, approval: .wait, enabled: enabled, by: "you", createdAt: "", runCount: 0, label: label, runnerName: "", resultLabel: "")
    }

    @Test func words() {
        let night = automation("Nightly tests", .time, "Every day at 03:00")
        let errors = automation("Error report", .webhook, "When its URL is called", enabled: false)
        let all = FactoryAutomations.able([night, errors, automation("Refresh", .time, "Every hour", runsAs: "app")])
        #expect(all.map(\.id) == ["Nightly tests", "Error report"])
        #expect(FactoryAutomations.note(night, chosen: true) == "every day at 03:00")
        #expect(FactoryAutomations.note(errors, chosen: true) == "when its URL is called · paused · each one waits for your Accept")
        let chosen = FactoryAutomations.chosen(all, ["Error report": true, "Nightly tests": true, "gone": false])
        #expect(chosen == [FactoryAutomation(id: "Nightly tests", auto: true), FactoryAutomation(id: "Error report")])
        #expect(FactoryAutomations.names(chosen + [FactoryAutomation(id: "gone")], in: all) == ["Nightly tests", "Error report"])
        #expect(FactoryAutomations.found(.init(id: "e", name: "Error report", run: "r", outside: true)) == "From Error report, which reads what others send. What it found:")
        #expect(FactoryAutomations.found(.init(id: "n", name: "Nightly tests", run: "r", outside: false)) == "From Nightly tests. What it found:")
    }
}
