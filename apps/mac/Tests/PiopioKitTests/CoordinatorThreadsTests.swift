import Foundation
import PiopioKit
import Testing

// The Threads panel's groups (docs/spec/61 §4.2).
struct CoordinatorThreadsTests {
    private func thread(_ id: String, _ state: SessionSummary.Side.State, files: Int? = nil, paths: [String]? = nil, worktree: WorktreeInfo? = WorktreeInfo(branch: "side/x", base: "main"), at: String = "2026-12-25T10:00:00.000Z") -> SessionSummary {
        SessionSummary(ref: ContainerRef(kind: .build, id: id), title: id, createdAt: at, updatedAt: at, worktree: worktree,
                       side: .init(parent: .init(id: "c", title: "Coordinator"), how: .coordinator, state: state, files: files, paths: paths))
    }

    @Test func eachThreadHasOneGroup() {
        #expect(thread("a", .needsYou).threadGroup == .needsYou)
        #expect(thread("a", .failed, files: 2).threadGroup == .needsYou)
        #expect(thread("a", .queued).threadGroup == .working)
        #expect(thread("a", .working).threadGroup == .working)
        #expect(thread("a", .done, files: 2).threadGroup == .ready)
        #expect(thread("a", .stopped, files: 1).threadGroup == .ready)
        #expect(thread("a", .done, files: 0).threadGroup == .done)
        // Nobody could count them: that isn't nothing to merge.
        #expect(thread("a", .done).threadGroup == .ready)
        #expect(thread("a", .stopped).threadGroup == .ready)
        #expect(thread("a", .done, worktree: nil).threadGroup == .done)
        #expect(thread("a", .done, files: 2, worktree: nil).threadGroup == .done)
        #expect(thread("a", .done, files: 2, worktree: WorktreeInfo(branch: "side/x", base: "main", finished: .merged)).threadGroup == .done)
    }

    @Test func proposalsCountAsWaitingUntilTheyExpire() {
        let now = ISO8601DateFormatter().date(from: "2026-12-25T10:00:00Z")!
        let threads = CoordinatorThreads(threads: [thread("a", .needsYou), thread("b", .queued)], proposals: [
            .init(id: "p", title: "Tidy", why: "Spotted", expiresAt: "2026-12-30T10:00:00.000Z"),
            .init(id: "q", title: "Old", why: "Spotted", expiresAt: "2026-12-20T10:00:00.000Z"),
        ], now: now)
        #expect(threads.proposals.map(\.id) == ["p"])
        #expect(threads.waiting == 2)
        #expect(!threads.isWorking)
    }

    @Test func whatWaitsKeepsItsPlaceAndWhatEndedComesLatestFirst() {
        let early = "2026-12-25T09:00:00.000Z", late = "2026-12-25T11:00:00.000Z"
        let threads = CoordinatorThreads(threads: [thread("late", .done, files: 0, at: late), thread("early", .done, files: 0, at: early), thread("w2", .working, at: late), thread("w1", .working, at: early)])
        #expect(threads[.done].map(\.title) == ["late", "early"])
        #expect(threads[.working].map(\.title) == ["w1", "w2"])
        #expect(threads[.ready].isEmpty)
    }

    @Test func aFileLeadsToTheThreadsThatChangedItAndArentMerged() {
        let early = "2026-12-25T09:00:00.000Z"
        let threads = CoordinatorThreads(threads: [
            thread("b", .done, files: 1, paths: ["help.md"]), thread("a", .stopped, files: 2, paths: ["help.md", "src/a.ts"], at: early),
            thread("merged", .done, files: 1, paths: ["help.md"], worktree: WorktreeInfo(branch: "side/y", base: "main", finished: .merged)),
        ])
        #expect(threads.changing("help.md").map(\.title) == ["a", "b"])
        #expect(threads.changing("src/a.ts").map(\.title) == ["a"])
        #expect(threads.changing("a.ts").isEmpty)
    }

    @Test func aBriefIsReadWithoutPiopiosNote() {
        #expect(threadBrief("Fix it.\n\nIn app.ts\n\n(You're a thread of this project's coordinator, “Coordinator” (b1), which reads your answer. End it.)\n\nAnd this") == "Fix it.\n\nIn app.ts\n\nAnd this")
    }

    @Test func theThreadsCostIsAddedUpForItsLine() {
        var a = thread("a", .done, files: 0), b = thread("b", .working)
        a.side?.costUsd = 0.25
        b.side?.costUsd = 1.5
        let threads = CoordinatorThreads(threads: [a, b, thread("c", .queued)])
        #expect(threads.costUsd == 1.75)
        #expect(threads.count == 3)
    }

    @Test func onlyAnOrdinaryBuildConversationOfTheProjectMovesIntoItsCoordinator() {
        var project = ProjectInfo(id: "p", path: "/app", name: "app", addedAt: "2026-12-01T09:00:00Z", piConfig: false, approvalMode: .autoEdit, rules: [], trust: .trusted, needsTrust: false, lenses: [.build])
        let at = "2026-12-31T10:00:00.000Z"
        func build(_ id: String, cwd: String = "/app", kind: ContainerKind = .build, provider: String = "openrouter") -> SessionSummary {
            SessionSummary(ref: ContainerRef(kind: kind, id: id), title: id, createdAt: at, updatedAt: at, cwd: cwd, model: ModelRef(provider: provider, id: "m"))
        }
        #expect(!build("s").canMove(into: project))
        project.coordinator = .init(ref: ContainerRef(kind: .build, id: "c"), askFirst: false)
        #expect(build("s").canMove(into: project))
        #expect(!build("c").canMove(into: project))
        #expect(!build("s", cwd: "/other").canMove(into: project))
        #expect(!build("s", kind: .thread).canMove(into: project))
        #expect(!build("s", provider: "claude-code").canMove(into: project))
        #expect(!thread("t", .done).canMove(into: project))
        var cloud = build("s")
        cloud.location = .cloud
        #expect(!cloud.canMove(into: project))
    }
}
