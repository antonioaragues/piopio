import Foundation
import PiopioKit

/// What the phone asks of your cloud (docs/spec/57 §5.4). One conformer talks to an example (`DemoClient`); the
/// gateway's comes with pairing. Only what a phone may ask is here: no settings, no approval mode, no "always".
public protocol PhoneClient: Sendable {
    /// Everything that changes, in order. Read once, by the store.
    var events: AsyncStream<PhoneEvent> { get }
    func home() async throws -> PhoneHome
    func open(_ ref: ContainerRef) async throws -> Snapshot
    func submit(_ message: SubmitParams) async throws
    func stop(_ ref: ContainerRef) async throws
    func removeQueued(_ ref: ContainerRef, id: String) async throws
    /// A new chat (PP11): in your cloud, or on the Mac while it's awake.
    func newChat(on place: Place) async throws -> SessionSummary
    func answer(_ answer: DecisionsAnswerParams) async throws -> DecisionAnswerResult
}

public typealias Place = Decision.Source.Place

public enum PhoneEvent: Sendable {
    case session(ContainerRef, [SessionEvent])
    case catalog(CatalogChanged)
    case live(String, SessionStatus)
    case decisions(DecisionsChangedNotification)
    case projects([ProjectInfo])
    case mac(MacPresence)
    /// Back after a drop, or the Mac woke: read again what may have changed meanwhile.
    case refresh
    /// This phone isn't paired any more (removed on the Mac).
    case removed
}

/// Whether the Mac answers now, and when it last did.
public struct MacPresence: Sendable, Hashable {
    public var awake: Bool
    /// Nil when this phone never saw it.
    public var lastSeen: Date?
    /// This phone doesn't reach your cloud, so it can't say how the Mac is.
    public var offline: Bool
    /// The Mac and this app don't fit (PP15): what to update.
    public var update: String?
    public init(awake: Bool, lastSeen: Date?, offline: Bool = false, update: String? = nil) { self.awake = awake; self.lastSeen = lastSeen; self.offline = offline; self.update = update }
}

/// What Home starts from.
public struct PhoneHome: Sendable {
    public var sessions: [SessionSummary]
    public var projects: [ProjectInfo]
    public var decisions: [Decision]
    /// By conversation (`ref.key`): what each is doing now.
    public var live: [String: SessionStatus]
    public var mac: MacPresence
    /// Your cloud's name ("Cloudflare", "Your server").
    public var cloud: String
    /// Whether what's in your cloud answers with the Mac asleep, and new chats can start there.
    public var cloudAlone: Bool
    public init(sessions: [SessionSummary], projects: [ProjectInfo], decisions: [Decision], live: [String: SessionStatus], mac: MacPresence, cloud: String, cloudAlone: Bool = true) {
        self.sessions = sessions; self.projects = projects; self.decisions = decisions; self.live = live; self.mac = mac; self.cloud = cloud; self.cloudAlone = cloudAlone
    }
}

extension SessionSummary {
    /// Where it runs: an agent says it itself, a conversation when it isn't on the Mac.
    public var place: Place { agent.map { $0.location == .cloud ? .cloud : .mac } ?? (location == .cloud ? .cloud : .mac) }
}

extension Place {
    public var label: String { self == .mac ? "Your Mac" : "Cloud" }
}
