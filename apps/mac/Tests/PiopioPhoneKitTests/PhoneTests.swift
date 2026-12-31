import Foundation
import PiopioKit
import Testing
@testable import PiopioPhoneKit

private func decision(_ id: String = "d", body: String = "npm test", answers: [DecisionAnswer], at: String = "2026-01-01") -> Decision {
    Decision(id: id, source: .init(kind: .conversation, ref: "x", title: "X", place: .mac), kind: .approval, title: "Run a command?", line: body, content: .init(type: .command, body: body), hash: "h", answers: answers, at: at)
}
private let deny = DecisionAnswer(id: "deny", label: "Deny", role: .deny, note: .optional, phone: true)
private let allow = DecisionAnswer(id: "allow", label: "Allow", role: .allow, phone: true)
private let always = DecisionAnswer(id: "always", label: "Always allow npm", role: .allow, phone: false)

@Test func alwaysAllowIsNeverOfferedOnThePhone() {
    let card = DecisionCard(decision(answers: [allow, always, deny]))
    #expect(card.answers.map(\.id) == ["deny", "allow"])
    #expect(card.isAllowDeny && card.fitsInARow)
    #expect(card.macOnly == "Always allow is offered on the Mac only")
    #expect(card.written?.id == "deny")
}

@Test func homeAnswersInPlaceOnlyWhatItShowsWhole() {
    #expect(!DecisionCard(decision(body: (1...40).map { "line \($0)" }.joined(separator: "\n"), answers: [deny, allow])).fitsInARow)
    #expect(!DecisionCard(decision(body: String(repeating: "x", count: 141), answers: [deny, allow])).fitsInARow)
    var gate = allow; gate.needsOpen = ["report"]
    let card = DecisionCard(decision(answers: [deny, gate]))
    #expect(!card.fitsInARow)
    #expect(card.unopened(gate, opened: []) == ["report"])
    #expect(card.unopened(gate, opened: ["report"]).isEmpty)
    #expect(DecisionCard(decision(answers: [always])).macOnly == "Answer this on your Mac.")
}

@Test func homeSortsWhatYouHave() async throws {
    let demo = await DemoClient(pace: .zero).home()
    let list = HomeList(sessions: demo.sessions, projects: demo.projects, decisions: demo.decisions.reversed(), live: demo.live)
    #expect(list.needsYou.map(\.source.title) == ["Discount codes at checkout", "Trip planner"])
    #expect(list.running.map(\.title) == ["Faster search results"])
    #expect(list.projects.map(\.sessions.count) == [2, 1])
    #expect(list.agents.map(\.title) == ["Reading list", "Trip planner"])
    #expect(list.chats.map(\.title) == ["Three days in Lisbon", "Why my bread is dense"])
    // The same at any time of day.
    let midnight = ISO8601DateFormatter().date(from: "2026-12-24T00:00:00Z")!
    for hour in 0..<24 {
        let demo = await DemoClient(pace: .zero, now: midnight.addingTimeInterval(Double(hour) * 3600)).home()
        let list = HomeList(sessions: demo.sessions, projects: demo.projects, decisions: demo.decisions, live: demo.live)
        #expect(list.chats.map(\.title) == ["Three days in Lisbon", "Why my bread is dense"], "at \(hour):00")
    }
}

@Test func aProjectsCoordinatorComesFirstWithItsThreadsApart() {
    let at = "2026-12-31T10:00:00.000Z"
    var project = ProjectInfo(id: "p", path: "/app", name: "app", addedAt: at, piConfig: false, approvalMode: .autoEdit, rules: [], trust: .trusted, needsTrust: false, lenses: [.build])
    project.coordinator = .init(ref: ContainerRef(kind: .build, id: "c"), askFirst: false)
    func build(_ id: String, side: SessionSummary.Side.State? = nil) -> SessionSummary {
        SessionSummary(ref: ContainerRef(kind: .build, id: id), title: id, createdAt: at, updatedAt: at, cwd: "/app", projectPath: "/app", worktree: side == nil ? nil : WorktreeInfo(branch: "side/\(id)", base: "main"),
                       side: side.map { .init(parent: .init(id: "c", title: "Coordinator"), how: .coordinator, state: $0, files: 2) })
    }
    let list = HomeList(sessions: [build("c"), build("mine"), build("asks", side: .needsYou), build("ready", side: .done)], projects: [project], decisions: [], live: [:])
    let p = list.projects[0]
    #expect(p.coordinator?.ref.id == "c")
    #expect(p.sessions.map(\.title) == ["mine"])
    #expect(p.grouped[.needsYou].map(\.title) == ["asks"])
    #expect(p.grouped[.ready].map(\.title) == ["ready"])
    #expect(p.grouped.waiting == 1)
    #expect(list.project(coordinatedBy: "c")?.id == "p")
    #expect(list.project(coordinatedBy: "mine") == nil)
}

/// Waits for the store to catch up with the example's events.
@MainActor private func until(_ done: () -> Bool) async throws {
    for _ in 0..<400 where !done() { try await Task.sleep(for: .milliseconds(5)) }
    #expect(done())
}

@MainActor private func lastAnswer(_ store: PhoneStore, _ ref: ContainerRef) -> AssistantItem? {
    guard case .assistant(let a)? = store.transcripts[ref.key]?.items.last else { return nil }
    return a
}

@MainActor @Test func allowRunsTheCommandAndTheConversationGoesOn() async throws {
    let store = PhoneStore(client: DemoClient(pace: .zero))
    await store.start()
    let d = try #require(store.home.needsYou.first), ref = try #require(store.summary(for: d)?.ref)
    await store.open(ref)
    #expect(await store.answer(d, allow))
    #expect(!store.decisions.contains { $0.id == d.id })
    try await until { store.live[ref.key] == .idle }
    #expect(lastAnswer(store, ref)?.text == DemoData.afterAllow)
    #expect(await !store.answer(d, allow)) // a second answer isn't taken
    #expect(store.notice == "This was already answered.")
}

@MainActor @Test func anAnswerToSomethingElseRunsNothing() async throws {
    let store = PhoneStore(client: DemoClient(pace: .zero))
    await store.start()
    var shown = try #require(store.home.needsYou.first)
    let real = shown
    shown.hash = "tampered"; shown.content.body = "ls"
    #expect(await !store.answer(shown, allow))
    #expect(store.decisions.contains(real))
    #expect(store.notice?.contains("Nothing ran") == true)
    #expect(await !store.answer(real, always))
}

@MainActor @Test func aSleepingMacTakesNothingAndTheCloudStillDoes() async throws {
    let store = PhoneStore(client: DemoClient(macAwake: false, pace: .zero))
    await store.start()
    let trip = ContainerRef(kind: .thread, id: "thr_trip"), bread = ContainerRef(kind: .thread, id: "thr_bread")
    #expect(await !store.answer(store.home.needsYou[0], allow))
    #expect(await !store.send("Hello", to: trip))
    #expect(store.notice == "Not sent: your Mac is asleep")
    await store.open(bread)
    #expect(await store.send("And the crust?", to: bread))
    try await until { store.live[bread.key] == .idle }
    #expect(lastAnswer(store, bread)?.text == DemoData.reply)
}

@MainActor @Test func messagesWaitTheirTurnWhileItWorks() async throws {
    let store = PhoneStore(client: DemoClient(pace: .zero))
    await store.start()
    let ref = store.home.running[0].ref
    await store.open(ref)
    #expect(await store.send("Also update the README", to: ref))
    try await until { store.transcripts[ref.key]?.state.queue.count == 1 }
    await store.removeQueued(store.transcripts[ref.key]!.state.queue[0].id, in: ref)
    try await until { store.transcripts[ref.key]?.state.queue.isEmpty == true }
    await store.stopRun(ref)
    try await until { store.live[ref.key] == .idle }
    #expect(store.home.running.isEmpty)
}

/// A cloud that can't be reached until `reached`; then the Mac is asleep.
private actor FarCloud: PhoneClient {
    nonisolated let events: AsyncStream<PhoneEvent>
    private let out: AsyncStream<PhoneEvent>.Continuation
    private var there = false
    private let asleep = MacPresence(awake: false, lastSeen: nil)

    init() { (events, out) = AsyncStream.makeStream() }

    func reached() { there = true; out.yield(.mac(asleep)) }
    func home() throws -> PhoneHome {
        guard there else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "no connection") }
        return PhoneHome(sessions: [], projects: [], decisions: [], live: [:], mac: asleep, cloud: "Your server", cloudAlone: false)
    }
    private func no() -> EngineError { EngineError(code: "ENGINE_UNAVAILABLE", message: "no connection") }
    func open(_ ref: ContainerRef) throws -> Snapshot { throw no() }
    func submit(_ message: SubmitParams) throws { throw no() }
    func stop(_ ref: ContainerRef) throws { throw no() }
    func removeQueued(_ ref: ContainerRef, id: String) throws { throw no() }
    func newChat(on place: Place) throws -> SessionSummary { throw no() }
    func answer(_ answer: DecisionsAnswerParams) throws -> DecisionAnswerResult { throw no() }
}

@MainActor @Test func aCloudOutOfReachIsSaidAndHomeLoadsOnceItAnswers() async throws {
    let cloud = FarCloud(), store = PhoneStore(client: cloud)
    await store.start()
    #expect(store.unreached && !store.loaded && store.notice == nil)
    await cloud.reached()
    for _ in 0..<200 where !store.loaded { try await Task.sleep(for: .milliseconds(10)) }
    #expect(store.loaded && !store.unreached && store.cloud == "Your server")
}
