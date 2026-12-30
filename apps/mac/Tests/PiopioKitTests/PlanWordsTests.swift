import Foundation
import Testing
@testable import PiopioKit

// How Claude Code's plan reads in the app (docs/spec/67 QP5, docs/design/plan-and-steering).

private let madrid: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "Europe/Madrid")!
    return c
}()
private let es = Locale(identifier: "es_ES")
/// Wednesday 2026-12-30, 15:00 in Madrid.
private let now = ISODate.parse("2026-12-30T14:00:00Z")!
private let today = "2026-12-30T17:30:00Z" // 18:30 in Madrid
private let thursday = "2026-12-31T22:00:00Z" // Thu 23:00 in Madrid

private func plan(_ windows: [PlanWindow], checked: String = "2026-12-30T13:32:00Z") -> AgentPlan { AgentPlan(windows: windows, checkedAt: checked) }
private func session(_ p: Double, _ at: String = today) -> PlanWindow { PlanWindow(kind: .session, percent: p, resetsAt: at) }
private func week(_ p: Double) -> PlanWindow { PlanWindow(kind: .weekly, percent: p, resetsAt: thursday) }
private func opus(_ p: Double) -> PlanWindow { PlanWindow(kind: .weeklyModel, model: "Opus", percent: p, resetsAt: thursday) }

@Test func settingsShowsEveryWindowWithWhenItResets() {
    let rows = PlanWords.rows(plan([session(42), week(92), opus(100)]), now: now, calendar: madrid, locale: es)
    #expect(rows.map(\.label) == ["Session", "Week", "Opus week"])
    #expect(rows.map(\.level) == [.normal, .near, .full])
    #expect(rows[0].reset == "resets 18:30")
    #expect(rows[1].reset?.hasPrefix("resets ") == true && rows[1].reset?.hasSuffix(" 23:00") == true)
    #expect(rows[2].reset?.hasPrefix("back ") == true && rows[2].reset?.contains("at") == false)
    #expect(PlanWords.asOf(plan([]), agent: "Claude Code", now: now, calendar: madrid, locale: es) == "As Claude Code said at 14:32")
}

@Test func thePickerSaysTheFullestWindowForItsModelFromHalfway() {
    // Under 50%, nothing: the row is today's.
    #expect(PlanWords.picker(plan([session(42), week(18)]), model: "Opus 5.5", now: now, calendar: madrid, locale: es) == nil)
    #expect(PlanWords.picker(plan([session(92), week(61), opus(70)]), model: "Opus 5.5", now: now) == .init(text: "92% of the session", replaces: false, warn: false))
    // Opus's own week counts for Opus only.
    #expect(PlanWords.picker(plan([session(30), opus(80)]), model: "Opus 5.5", now: now) == .init(text: "80% of the Opus week", replaces: false, warn: false))
    #expect(PlanWords.picker(plan([session(30), opus(80)]), model: "Sonnet 5.5", now: now) == nil)
    // Used up: the whole line, in amber, with when it's back.
    #expect(PlanWords.picker(plan([session(100), week(64)]), model: "Sonnet 5.5", now: now, calendar: madrid, locale: es) == .init(text: "Session used up · back at 18:30", replaces: true, warn: true))
    // In the side menu, only the models a full window holds.
    #expect(PlanWords.held(plan([session(30), opus(100)]), model: "Opus 5.5", now: now, calendar: madrid, locale: es)?.hasPrefix("back ") == true)
    #expect(PlanWords.held(plan([session(30), opus(100)]), model: "Sonnet 5.5", now: now) == nil)
    // A reading older than an hour, or a window that already reset, says nothing.
    #expect(PlanWords.picker(plan([session(100)], checked: "2026-12-30T12:30:00Z"), model: "Opus", now: now) == nil)
    #expect(PlanWords.picker(plan([session(100, "2026-12-30T13:00:00Z")]), model: "Opus", now: now) == nil)
}

@Test func theNoticeComesFromNinetyUntilFullOncePerWindow() {
    let n = PlanWords.notice(plan([session(92.4), week(61)]), agent: "Claude Code", model: "Opus 5.5", now: now, calendar: madrid, locale: es)
    #expect(n?.title == "Claude Code’s session is 92% used")
    #expect(n?.detail == "it resets at 18:30")
    // Another window is another notice: a new key.
    let later = PlanWords.notice(plan([session(95, "2026-12-30T22:30:00Z")]), agent: "Claude Code", model: "Opus 5.5", now: now)
    #expect(later != nil && later?.key != n?.key)
    #expect(PlanWords.notice(plan([session(89)]), agent: "Claude Code", model: "Opus", now: now) == nil)
    // Full is the list's to handle (spec 62), not a notice's.
    #expect(PlanWords.notice(plan([session(100)]), agent: "Claude Code", model: "Opus", now: now) == nil)
    #expect(PlanWords.notice(plan([opus(93)]), agent: "Claude Code", model: "Opus 5.5", now: now)?.title == "Claude Code’s Opus week is 93% used")
}

@Test func overviewPutsTheWindowsOnOneLine() {
    let parts = PlanWords.overview(plan([session(92), week(18)]))
    #expect(parts.map(\.text) == ["Session 92%", "Week 18%"])
    #expect(parts.map(\.level) == [.near, .normal])
}

@Test func codexWindowsReadTheSameWayAndAFreePlanHasAMonth() {
    // docs/spec/70 CX8: Codex's session and week are Claude Code's words; Free and Go have a month.
    let month = PlanWindow(kind: .monthly, percent: 95, resetsAt: thursday)
    #expect(PlanWords.label(month) == "Month")
    #expect(PlanWords.notice(plan([month]), agent: "Codex", model: "6.2 Sol", now: now)?.title == "Codex’s month is 95% used")
    #expect(PlanWords.picker(plan([session(60)]), model: "6.2 Sol", now: now) == .init(text: "60% of the session", replaces: false, warn: false))
}

