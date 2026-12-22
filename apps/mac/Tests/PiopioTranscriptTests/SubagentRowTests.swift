import AppKit
import Testing
@testable import PiopioKit
@testable import PiopioTranscript

// A subagent in its parent's transcript (docs/spec/37): one live row, opened beside; its result rows aren't drawn.

private func rowModel(_ text: NSAttributedString) -> SubagentRowModel? {
    var found: SubagentRowModel?
    text.enumerateAttribute(.attachment, in: NSRange(location: 0, length: text.length)) { value, _, stop in
        if let a = value as? SubagentRowAttachment { found = a.model; stop.pointee = true }
    }
    return found
}

private func task(_ status: ToolStatus, session: String?, state: String?, agent: String? = nil) -> ToolItem {
    var args: [String: JSONValue] = ["description": .string("Security of the engine"), "prompt": .string("…")]
    if let agent { args["agent"] = .string(agent) }
    var details: [String: JSONValue] = ["type": .string("task")]
    if let session { details["sessionId"] = .string(session) }
    if let state { details["status"] = .string(state) }
    return ToolItem(id: "t1", at: "", callId: "c1", tool: "task", args: .object(args), status: status, details: .decoded(.object(details)))
}

@Test @MainActor func aSubagentIsOneLiveRow() {
    var renderer = ItemRenderer()
    // Starting: the call has no session yet.
    let starting = rowModel(renderer.render(.tool(task(.running, session: nil, state: nil))))
    #expect(starting?.state == "starting" && starting?.id == nil)
    // Started, before the sessions list knows it: working.
    #expect(rowModel(renderer.render(.tool(task(.done, session: "ses_1", state: "started"))))?.state == "working")

    // The sessions list says where it stands: its line while it works, how it ended after.
    renderer.subagents = [SubagentInfo(id: "ses_1", title: "Security of the engine", state: "working", line: "Reading oauth.ts")]
    let working = rowModel(renderer.render(.tool(task(.done, session: "ses_1", state: "started"))))
    #expect(working?.status == "Reading oauth.ts")
    #expect(working?.open == false)
    let start = Date(timeIntervalSince1970: 0)
    renderer.subagents = [SubagentInfo(id: "ses_1", title: "Security of the engine", state: "done", startedAt: start, endedAt: start.addingTimeInterval(112), costUsd: 0.031)]
    renderer.openSubagent = "ses_1"
    let done = rowModel(renderer.render(.tool(task(.done, session: "ses_1", state: "started"))))
    #expect(done?.status == "done · 1m 52s · $0.03")
    #expect(done?.open == true)
    #expect(SubagentInfo(id: "x", title: "", state: "queued").status == "queued · starts when one finishes")
    #expect(SubagentInfo(id: "x", title: "", state: "failed", startedAt: start, endedAt: start.addingTimeInterval(40)).status == "failed · 40s")

    // Another agent's is a row too, with who does it, and its plan where a cost would be (docs/spec/60 HW10).
    #expect(rowModel(renderer.render(.tool(task(.running, session: nil, state: nil, agent: "claude"))))?.title == "Claude Code · Security of the engine")
    renderer.subagents = [SubagentInfo(id: "ses_2", title: "Review the export", state: "done", startedAt: start, endedAt: start.addingTimeInterval(372), agent: "Codex", plan: "ChatGPT Plus plan")]
    let codex = rowModel(renderer.render(.tool(task(.done, session: "ses_2", state: "started", agent: "codex"))))
    #expect(codex?.title == "Codex · Review the export")
    #expect(codex?.status == "done · 6m 12s · ChatGPT Plus plan")
    // One that never started has only its card, with the reason.
    #expect(rowModel(renderer.render(.tool(task(.error, session: nil, state: nil, agent: "codex")))) == nil)
}

@Test @MainActor func aResultThatOnlySaysHowItEndedIsNotDrawn() {
    let renderer = ItemRenderer()
    let finished = renderer.render(.user(UserItem(id: "u1", at: "", text: "[Task] “Security of the engine” (ses_1) finished. It cost $0.03.\n\n> 5 findings")))
    #expect(finished.length == 0)
    // The Watchdog's note is on the row instead, in amber while it lasts.
    let stuck = renderer.render(.user(UserItem(id: "u2", at: "", text: "[Task] “Security of the engine” (ses_1) looks stuck: nothing new for 10 minutes.")))
    #expect(stuck.length == 0)
    let alerting = SubagentInfo(id: "ses_1", title: "Security", state: "working", line: "Reading a.ts", alert: "looks stuck: nothing new for 10 minutes")
    #expect(alerting.alerting && alerting.status == "looks stuck: nothing new for 10 minutes")
    #expect(!SubagentInfo(id: "ses_1", title: "Security", state: "done", alert: "looks stuck").alerting)
}

/// A subagent's first message is Piopio's brief, not a bubble of yours.
@Test @MainActor func aSubagentsBriefSaysItsFromPiopio() {
    var renderer = ItemRenderer()
    renderer.briefFrom = "Piopio"
    renderer.briefId = "u1"
    let brief = renderer.render(.user(UserItem(id: "u1", at: "", text: "Read the engine for security issues.")))
    #expect(brief.string.contains("From Piopio · the brief") || disclosureTitle(brief) == "From Piopio · the brief")
    let later = renderer.render(.user(UserItem(id: "u2", at: "", text: "And the README?")))
    #expect(disclosureTitle(later) == nil)
}

private func disclosureTitle(_ text: NSAttributedString) -> String? {
    var found: String?
    text.enumerateAttribute(.attachment, in: NSRange(location: 0, length: text.length)) { value, _, stop in
        if let a = value as? DisclosureAttachment { found = a.card.title; stop.pointee = true }
    }
    return found
}

/// One that changes files (docs/spec/60 HW7): how many, and Merge and Discard once it stops, until you choose.
@Test @MainActor func aTaskThatChangesFilesHasMergeAndDiscard() {
    var renderer = ItemRenderer()
    let start = Date(timeIntervalSince1970: 0)
    func row(_ state: String, files: Int?, finished: String? = nil, changes: Bool = true) -> SubagentRowModel? {
        renderer.subagents = [SubagentInfo(id: "ses_1", title: "Build the export", state: state, startedAt: start, endedAt: start.addingTimeInterval(372), agent: "Codex", plan: "ChatGPT Plus plan", changes: changes, files: files, finished: finished)]
        return rowModel(renderer.render(.tool(task(.done, session: "ses_1", state: "started", agent: "codex"))))
    }
    let done = row("done", files: 4)
    #expect(done?.status == "done · 6m 12s · 4 files · ChatGPT Plus plan")
    #expect(done?.merges == true && done?.discards == true)
    let working = row("working", files: 4)
    #expect(working?.merges == false && working?.discards == false)
    let nothing = row("failed", files: 0)
    #expect(nothing?.status == "failed · 6m 12s · no changes")
    #expect(nothing?.merges == false && nothing?.discards == true)
    let merged = row("done", files: 1, finished: "merged")
    #expect(merged?.status == "merged · 6m 12s · 1 file · ChatGPT Plus plan")
    #expect(merged?.merges == false && merged?.discards == false)
    #expect(row("done", files: nil, changes: false)?.discards == false)
}

@Test func waitingForAnotherAgentIsSaidInWords() {
    func wait(_ status: ToolStatus) -> ToolItem { ToolItem(id: "w", at: "", callId: "w", tool: "task_wait", args: .object([:]), status: status) }
    #expect(ToolWords.activityNow(StepsItem(id: "s", at: "", tools: [wait(.running)]), root: nil) == "Waiting for its answer…")
}
