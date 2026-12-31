import Foundation
import Testing
@testable import PiopioKit

/// A factory's issues from Linear and Jira (docs/spec/56 SF31, SF32): what they're called, and what its sheet saves.
@Suite struct FactoryIssuesTests {
    private let choices = FactoriesTrackerResult(
        workspace: "Shop", canWrite: true, teams: [.init(id: "t1", name: "Engineering"), .init(id: "t2", name: "Design")],
        states: [.init(id: "s1", name: "Todo", type: "unstarted"), .init(id: "s2", name: "In Progress", type: "started"), .init(id: "s3", name: "In Review", type: "started"), .init(id: "s4", name: "Done", type: "completed")],
        labels: ["bug", "factory"], people: [.init(id: "u1", name: "Ana")]
    )

    @Test func names() {
        let e = FactoryIntakeEntry(tracker: .linear, key: "ENG-7", number: 7, title: "x", url: "", author: "Ana", trusted: true, state: .backlog, seenAt: "", updatedAt: "")
        #expect(e.name == "ENG-7" && e.ref == "linear:ENG-7")
        #expect(FactoryIssues.name(7, nil) == "#7")
        #expect(FactoryIssues.open(nil) == "Open on GitHub" && FactoryIssues.open(.linear) == "Open in Linear" && FactoryIssues.open(.jira) == "Open in Jira")
        #expect(FactoryIssues.priority(1) == "Urgent" && FactoryIssues.priority(1, .jira) == "Highest")
        let split = FactoryIssues.split(["linear:ENG-7", "#12", "#3"])
        #expect(split.numbers == [3, 12] && split.refs == ["linear:ENG-7"])
    }

    @Test func aNewSourceSuggestsTheTeamsStatesAndWritesNothingUnlessYouSaySo() throws {
        var d = TrackerDraft()
        d.team = "t1"
        d.label = "factory"
        d.suggest(choices)
        #expect([d.started, d.review, d.done] == ["s2", "s3", "s4"])
        let off = try d.source(choices, account: nil).get()
        #expect(off.move == nil && off.comment == nil)
        #expect(off.row == "Engineering · labeled `factory` · nothing is written there")
        d.moves = true
        d.estimate = "5"
        let on = try d.source(choices, account: "a").get()
        #expect(on.move?.review?.name == "In Review" && on.maxEstimate == 5 && on.account == "a")
        #expect(on.row == "Engineering · labeled `factory` · moves the issue as the job goes")
        #expect(TrackerDraft(on) == d)
    }

    @Test func whatsMissingIsSaid() {
        func problem(_ change: (inout TrackerDraft) -> Void) -> String? {
            var d = TrackerDraft()
            d.team = "t1"
            d.label = "factory"
            change(&d)
            if case .failure(let p) = d.source(choices, account: nil) { return p.text }
            return nil
        }
        #expect(problem { _ in } == nil)
        #expect(problem { $0.team = "gone" } == "Pick a team.")
        #expect(problem { $0.label = "" }?.hasPrefix("Pick a label") == true)
        #expect(problem { $0.label = ""; $0.assignee = "u1" } == nil)
        #expect(problem { $0.estimate = "big" } == "The largest estimate is a number above 0.")
        #expect(problem { $0.moves = true }?.hasPrefix("Pick a state") == true)
    }

    @Test func jiraHasProjectsAndDoesntListItsLabels() throws {
        let c = FactoriesTrackerResult(workspace: "a@example.com", canWrite: true, teams: [.init(id: "s/APP", name: "App")], states: [], labels: [], people: [])
        var d = TrackerDraft()
        guard case .failure(let p) = d.source(c, account: nil, tracker: .jira) else { Issue.record("no project was picked"); return }
        #expect(p.text == "Pick a project.")
        d.team = "s/APP"
        d.label = " factory "
        #expect(try d.source(c, account: nil, tracker: .jira).get().label == "factory")
    }

    @Test func jirasOwnQueryTakesThePlaceOfLabelStatusAndPerson() throws {
        let c = FactoriesTrackerResult(workspace: "a@example.com", canWrite: true, teams: [.init(id: "s/APP", name: "App")], states: [], labels: [], people: [])
        var d = TrackerDraft()
        d.team = "s/APP"
        d.label = "factory"
        d.ownQuery = true
        guard case .failure(let p) = d.source(c, account: nil, tracker: .jira) else { Issue.record("an empty query was taken"); return }
        #expect(p.text.hasPrefix("Type the JQL"))
        d.jql = "  project = APP AND sprint in openSprints()\n"
        let s = try d.source(c, account: nil, tracker: .jira).get()
        #expect(s.jql == "project = APP AND sprint in openSprints()" && s.label == nil)
        #expect(s.row == "App · JQL `project = APP AND sprint in openSprints()` · nothing is written there")
        #expect(TrackerDraft(s).ownQuery && TrackerDraft(s).jql == s.jql)
        // Linear has no JQL: the choice isn't there, and a draft that had it still asks for a label.
        #expect(try d.source(c, account: nil, tracker: .linear).get().jql == nil)
    }

    @Test func anotherTeamsStatesGo() {
        var d = TrackerDraft()
        d.started = "other"
        d.state = "other"
        d.suggest(choices)
        #expect(d.started == "s2" && d.state == "")
    }
}
