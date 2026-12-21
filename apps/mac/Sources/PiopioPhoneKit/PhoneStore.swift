import Foundation
import Observation
import PiopioKit

/// The phone's state: Home, the conversations you've opened, and what became of your answers.
@MainActor @Observable
public final class PhoneStore {
    public private(set) var loaded = false
    /// The cloud didn't answer and there's nothing to show yet; it keeps trying.
    public private(set) var unreached = false
    public private(set) var sessions: [SessionSummary] = []
    public private(set) var projects: [ProjectInfo] = []
    public private(set) var decisions: [Decision] = []
    public private(set) var live: [String: SessionStatus] = [:]
    public private(set) var mac = MacPresence(awake: false, lastSeen: nil)
    public private(set) var cloud = ""
    public private(set) var cloudAlone = true
    /// Removed on the Mac: the app forgets the pairing.
    public private(set) var removed = false
    /// What the cloud's items need to answer, and where a new chat may go.
    public var newChatPlaces: [Place] { cloudAlone ? [.cloud, .mac] : [.mac] }
    /// Conversations opened here, by `ref.key`.
    public private(set) var transcripts: [String: Transcript] = [:]
    /// Decisions whose answer is on its way.
    public private(set) var answering: Set<String> = []
    /// The last thing that went wrong or needs saying, for the banner.
    public var notice: String?

    @ObservationIgnored private let client: any PhoneClient
    @ObservationIgnored private var reading: Task<Void, Never>?
    /// The conversation on screen.
    @ObservationIgnored private var showing: ContainerRef?

    public init(client: any PhoneClient) { self.client = client }

    public var home: HomeList { HomeList(sessions: sessions, projects: projects, decisions: decisions, live: live) }

    public func start() async {
        guard reading == nil else { return }
        // Listening first: a client that reaches your cloud later says so here.
        defer { listen() }
        do { take(try await client.home()) } catch { if awayFor(error) { unreached = true } else { notice = "Couldn't reach your cloud: \(words(error))" } }
        // A conversation opened before there was a connection.
        if let showing, transcripts[showing.key] == nil { await open(showing) }
    }

    private func take(_ home: PhoneHome) {
        sessions = home.sessions; projects = home.projects; decisions = home.decisions; live = home.live; mac = home.mac; cloud = home.cloud; cloudAlone = home.cloudAlone
        loaded = true
        unreached = false
    }

    /// After a drop: Home again, and the conversation on screen from its snapshot.
    private func refresh() async {
        if let home = try? await client.home() { take(home) }
        if let showing { _ = try? await client.open(showing) }
    }

    private func listen() {
        guard reading == nil else { return }
        reading = Task { [weak self, events = client.events] in
            for await event in events { self?.apply(event) }
        }
    }

    public func stop() { reading?.cancel(); reading = nil }

    public func apply(_ event: PhoneEvent) {
        switch event {
        case .session(let ref, let events):
            if transcripts[ref.key] == nil, case .resnapshot(let s)? = events.first { transcripts[ref.key] = Transcript(snapshot: s) }
            transcripts[ref.key]?.apply(SessionEvent.coalesced(events))
        case .catalog(let change):
            let gone = Set(change.removed.map(\.key)).union(change.upserted.map(\.id))
            sessions = sessions.filter { !gone.contains($0.id) } + change.upserted
        case .live(let key, let status): live[key] = status
        case .decisions(let change):
            let gone = Set(change.gone).union(change.added.map(\.id))
            decisions = decisions.filter { !gone.contains($0.id) } + change.added
        case .projects(let now): projects = now
        case .mac(let presence):
            mac = presence
            // Reached at last, with the Mac asleep (awake, `.refresh` comes too).
            if unreached, !presence.offline, !presence.awake { Task { await refresh() } }
        case .refresh: Task { await refresh() }
        case .removed: removed = true
        }
    }

    // MARK: Conversations

    public func summary(_ ref: ContainerRef) -> SessionSummary? { sessions.first { $0.id == ref.key } }
    public func decisions(for ref: ContainerRef) -> [Decision] { home.needsYou.filter { $0.source.ref == ref.id } }
    public func summary(for decision: Decision) -> SessionSummary? { sessions.first { $0.ref.id == decision.source.ref && $0.ref.conversationId == nil } }
    /// Whether it answers now: cloud items always, the Mac's while it's awake.
    public func reachable(_ place: Place) -> Bool { mac.awake || place == .cloud && cloudAlone }

    public func open(_ ref: ContainerRef) async {
        showing = ref
        do {
            // The client's events may have made it already, and moved on.
            let s = try await client.open(ref)
            if transcripts[ref.key] == nil { transcripts[ref.key] = Transcript(snapshot: s) }
        }
        catch {
            // Without a connection its banner says so, and it's read once there is one.
            if transcripts[ref.key] == nil, !awayFor(error) { notice = sentence(error) }
        }
    }

    /// Sends a message; false (and the text stays with you) when it didn't go.
    public func send(_ text: String, to ref: ContainerRef, steer: Bool = false) async -> Bool {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return false }
        return await attempt { try await self.client.submit(SubmitParams(ref: ref, text: text, whenBusy: steer ? .steer : .followUp, clientRequestId: UUID().uuidString)) }
    }

    public func stopRun(_ ref: ContainerRef) async { _ = await attempt { try await self.client.stop(ref) } }
    public func removeQueued(_ id: String, in ref: ContainerRef) async { _ = await attempt { try await self.client.removeQueued(ref, id: id) } }

    public func newChat(on place: Place) async -> ContainerRef? {
        do {
            let s = try await client.newChat(on: place)
            apply(.catalog(CatalogChanged(upserted: [s], removed: [])))
            return s.ref
        } catch { notice = sentence(error); return nil }
    }

    // MARK: Decisions

    /// Answers what was shown: `decision` is the one on screen, and its hash goes with the answer (PP7).
    @discardableResult
    public func answer(_ decision: Decision, _ answer: DecisionAnswer, note: String? = nil) async -> Bool {
        guard answer.phone, reachable(decision.source.place), answering.insert(decision.id).inserted else { return false }
        defer { answering.remove(decision.id) }
        do {
            let r = try await client.answer(DecisionsAnswerParams(decision: decision.id, answer: answer.id, hash: decision.hash, note: note))
            notice = DecisionCard.notice(for: r.result)
            if r.result == .changed, let now = r.decision {
                decisions = decisions.map { $0.id == now.id ? now : $0 }
            } else { decisions.removeAll { $0.id == decision.id } }
            return r.result == .taken
        } catch {
            notice = "Not sent: \(words(error))"
            return false
        }
    }

    private func attempt(_ work: () async throws -> Void) async -> Bool {
        do { try await work(); return true } catch { notice = "Not sent: \(words(error))"; return false }
    }
}

/// The engine's own words for what went wrong, when it has some.
/// The way there is down for now, and the client comes back by itself.
private func awayFor(_ error: any Error) -> Bool { ["ENGINE_UNAVAILABLE", "MAC_AWAY"].contains((error as? EngineError)?.code) }
private func sentence(_ error: any Error) -> String { let w = words(error); return w.prefix(1).uppercased() + w.dropFirst() + (w.hasSuffix(".") ? "" : ".") }
private func words(_ error: any Error) -> String { (error as? EngineError)?.message ?? error.localizedDescription }
