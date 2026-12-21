import Foundation
import PiopioKit

/// An example cloud on the phone itself: what the app shows without pairing (App Review and a first look, docs/spec/57
/// PP18), and what its screens are built against. Everything here is made up. It speaks the engine's own types and
/// events, so the screens can't tell it from a real one.
public actor DemoClient: PhoneClient {
    public nonisolated let events: AsyncStream<PhoneEvent>
    private let out: AsyncStream<PhoneEvent>.Continuation
    private var chats: [String: Transcript] = [:]
    private var sessions: [SessionSummary]
    private var decisions: [Decision]
    private var live: [String: SessionStatus]
    private var mac: MacPresence
    private var runs: [String: Task<Void, Never>] = [:]
    private let pace: Duration
    private var made = 0

    /// `pace`: between two words of an answer; zero in tests.
    public init(macAwake: Bool = true, pace: Duration = .milliseconds(45), now: Date = Date()) {
        (events, out) = AsyncStream.makeStream()
        self.pace = pace
        mac = MacPresence(awake: macAwake, lastSeen: macAwake ? now : now.addingTimeInterval(-3 * 3600))
        let d = DemoData(now: now)
        sessions = d.sessions; decisions = d.decisions; live = d.live
        for s in d.snapshots { chats[s.ref.key] = Transcript(snapshot: s) }
    }

    public func home() -> PhoneHome {
        PhoneHome(sessions: sessions, projects: DemoData.projects, decisions: decisions, live: live, mac: mac, cloud: "Example cloud")
    }

    public func open(_ ref: ContainerRef) throws -> Snapshot {
        let t = chats[ref.key] ?? Transcript(snapshot: Snapshot(ref: ref, items: [], state: DemoData.state(.idle)))
        chats[ref.key] = t
        return Snapshot(ref: t.ref, items: t.items, state: t.state)
    }

    public func submit(_ m: SubmitParams) throws {
        try reach(m.ref)
        let text = m.input.text
        if live[m.ref.key] == .running, m.whenBusy != .steer {
            var state = chats[m.ref.key]?.state ?? DemoData.state(.running)
            state.queue.append(QueuedInput(id: id("q"), mode: .followUp, text: text))
            return emit(m.ref, [.state(state)])
        }
        emit(m.ref, [.itemAdded(item: .user(UserItem(id: id("u"), at: stamp(), text: text)))])
        touch(m.ref, title: text)
        if live[m.ref.key] != .running { reply(m.ref, DemoData.reply) }
    }

    public func stop(_ ref: ContainerRef) throws {
        try reach(ref)
        runs.removeValue(forKey: ref.key)?.cancel()
        for item in chats[ref.key]?.items ?? [] {
            if case .assistant(var a) = item, a.status == .streaming { a.status = .aborted; emit(ref, [.itemUpdated(.assistant(a))]) }
            if case .steps(var s) = item, s.tools.contains(where: { $0.status == .running }) {
                for i in s.tools.indices where s.tools[i].status == .running { s.tools[i].status = .interrupted }
                emit(ref, [.itemUpdated(.steps(s))])
            }
        }
        setStatus(ref, .idle)
    }

    public func removeQueued(_ ref: ContainerRef, id: String) {
        guard var state = chats[ref.key]?.state else { return }
        state.queue.removeAll { $0.id == id }
        emit(ref, [.state(state)])
    }

    public func newChat(on place: Place) throws -> SessionSummary {
        if place == .mac, !mac.awake { throw EngineError(code: "MAC_AWAY", message: "your Mac is asleep") }
        let s = SessionSummary(location: place == .cloud ? .cloud : nil, ref: ContainerRef(kind: .thread, id: id("thr_new")), title: "New chat", createdAt: stamp(), updatedAt: stamp())
        sessions.append(s)
        return s
    }

    public func answer(_ p: DecisionsAnswerParams) throws -> DecisionAnswerResult {
        guard let d = decisions.first(where: { $0.id == p.decision }) else { return DecisionAnswerResult(result: .already) }
        guard let answer = d.answers.first(where: { $0.id == p.answer && $0.phone }) else { throw EngineError(code: "NOT_ALLOWED", message: "that answer is given on the Mac") }
        if d.source.place == .mac, !mac.awake { throw EngineError(code: "MAC_AWAY", message: "your Mac is asleep") }
        guard d.hash == p.hash else { return DecisionAnswerResult(result: .changed, decision: d) }
        decisions.removeAll { $0.id == d.id }
        out.yield(.decisions(DecisionsChangedNotification(count: decisions.count, added: [], gone: [d.id])))
        if let s = sessions.first(where: { $0.ref.id == d.source.ref }) { settle(s.ref, answer, note: p.note) }
        return DecisionAnswerResult(result: .taken)
    }

    /// The Mac falls asleep or wakes (the example's switch).
    public func setMac(awake: Bool) {
        mac = MacPresence(awake: awake, lastSeen: Date())
        out.yield(.mac(mac))
    }

    // MARK: Acting

    /// The step that waited runs (or doesn't), and the conversation goes on.
    private func settle(_ ref: ContainerRef, _ answer: DecisionAnswer, note: String?) {
        let allowed = answer.role != .deny
        for item in chats[ref.key]?.items ?? [] {
            guard case .steps(var s) = item, let i = s.tools.lastIndex(where: { $0.status == .pendingApproval }) else { continue }
            s.tools[i].status = allowed ? .done : .denied
            if allowed { s.tools[i].output = DemoData.testOutput }
            emit(ref, [.itemUpdated(.steps(s))])
        }
        if let note, !note.isEmpty { emit(ref, [.itemAdded(item: .user(UserItem(id: id("u"), at: stamp(), text: note)))]) }
        else if answer.role == .other { emit(ref, [.itemAdded(item: .user(UserItem(id: id("u"), at: stamp(), text: answer.label)))]) }
        reply(ref, answer.role == .other ? DemoData.chosen(answer.label) : allowed ? DemoData.afterAllow : DemoData.afterDeny)
    }

    private func reply(_ ref: ContainerRef, _ text: String) {
        setStatus(ref, .running)
        runs[ref.key]?.cancel()
        runs[ref.key] = Task { [pace] in
            let id = self.id("a"), at = self.stamp()
            self.emit(ref, [.itemAdded(item: .assistant(AssistantItem(id: id, at: at, parts: [.text("")], status: .streaming)))])
            for word in text.split(separator: " ", omittingEmptySubsequences: false).enumerated().map({ $0.offset == 0 ? String($0.element) : " " + $0.element }) {
                if pace > .zero { try? await Task.sleep(for: pace) }
                if Task.isCancelled { return }
                self.emit(ref, [.itemDelta(itemId: id, partIndex: 0, partType: .text, textDelta: word)])
            }
            self.emit(ref, [.itemUpdated(.assistant(AssistantItem(id: id, at: at, parts: [.text(text)], status: .done)))])
            self.finish(ref)
        }
    }

    /// The turn ended: the next queued message goes, or the conversation rests.
    private func finish(_ ref: ContainerRef) {
        guard var state = chats[ref.key]?.state, !state.queue.isEmpty else { return setStatus(ref, .idle) }
        let next = state.queue.removeFirst()
        emit(ref, [.state(state), .itemAdded(item: .user(UserItem(id: id("u"), at: stamp(), text: next.text ?? "")))])
        reply(ref, DemoData.reply)
    }

    private func reach(_ ref: ContainerRef) throws {
        if sessions.first(where: { $0.id == ref.key })?.place == .mac, !mac.awake { throw EngineError(code: "MAC_AWAY", message: "your Mac is asleep") }
    }

    private func setStatus(_ ref: ContainerRef, _ status: SessionStatus) {
        live[ref.key] = status
        var state = chats[ref.key]?.state ?? DemoData.state(status)
        state.status = status
        emit(ref, [.state(state)])
        out.yield(.live(ref.key, status))
    }

    private func touch(_ ref: ContainerRef, title: String) {
        guard let i = sessions.firstIndex(where: { $0.id == ref.key }) else { return }
        sessions[i].updatedAt = stamp()
        if sessions[i].title == "New chat" { sessions[i].title = String(title.prefix(40)) }
        out.yield(.catalog(CatalogChanged(upserted: [sessions[i]], removed: [])))
    }

    private func emit(_ ref: ContainerRef, _ events: [SessionEvent]) {
        if chats[ref.key] == nil { chats[ref.key] = Transcript(snapshot: Snapshot(ref: ref, items: [], state: DemoData.state(.idle))) }
        chats[ref.key]?.apply(events)
        out.yield(.session(ref, events))
    }

    private func id(_ prefix: String) -> String { made += 1; return "\(prefix)_\(made)" }
    private func stamp() -> String { DemoData.stamp(Date()) }
}
