import Foundation
import PiopioKit

/// The phone's way to your Mac, through your cloud's gateway (docs/spec/57 PP2, PP3): one socket, every request signed
/// with this phone's key, and the conversation on screen followed as it goes. It comes back by itself after a drop, and
/// says so (`.refresh`), so the store reads again what it may have missed.
public actor CloudClient: PhoneClient {
    public nonisolated let events: AsyncStream<PhoneEvent>
    private let out: AsyncStream<PhoneEvent>.Continuation
    private let me: PhoneIdentity
    private let key: PhoneKey
    private let session: URLSession
    private var socket: URLSessionWebSocketTask?
    private var running: Task<Void, Never>?
    /// The gateway's last word on the Mac; nil until it says it on this socket.
    private var mac: MacState?
    private var next = 1
    private var waiting: [Int: CheckedContinuation<JSONValue, any Error>] = [:]
    private var arrivals: [CheckedContinuation<Void, Never>] = []
    private var following: (id: String, ref: ContainerRef)?
    /// Events of a subscription whose answer hasn't arrived yet.
    private var early: [String: [SessionEvent]] = [:]
    private var opening = 0
    private var attempt = 0
    private var pause: Task<Void, Never>?
    private static let seenKey = "macLastSeen"

    private struct MacState: Decodable { let awake: Bool; let epoch: String?; let `protocol`: Int?; let oldestPhone: Int?; let cloud: String? }
    private struct Call<P: Encodable>: Encodable { let method: String; let params: P }
    private struct Signed: Encodable { let id: Int; let call, nonce: String; let at: Int; let epoch, signature: String }

    public init(_ identity: PhoneIdentity) throws {
        me = identity
        key = try PhoneKey(stored: identity.key)
        (events, out) = AsyncStream.makeStream()
        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        session = URLSession(configuration: config, delegate: PinnedTrust(pin: identity.pin), delegateQueue: nil)
    }

    // MARK: The socket

    /// The app came to the front: iOS closed the socket in the background, or a wait to try again is under way.
    public func wake() {
        attempt = 0
        pause?.cancel()
        // A dead socket can look open: one that doesn't answer a ping is replaced.
        guard let socket else { return }
        let late = Task { try? await Task.sleep(for: .seconds(5)); if !Task.isCancelled { socket.cancel() } }
        socket.sendPing { error in late.cancel(); if error != nil { socket.cancel() } }
    }

    public func close() {
        running?.cancel(); running = nil
        pause?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
        session.invalidateAndCancel()
        dropped()
        out.finish()
    }

    private func start() {
        guard running == nil else { return }
        running = Task { [weak self] in
            var again = false
            while !Task.isCancelled {
                guard let self else { return }
                guard await self.connection(again: again) else { return }
                again = true
                await self.rest()
            }
        }
    }

    private func rest() async {
        let wait = [1, 2, 5, 10, 30][min(attempt, 4)]
        attempt += 1
        let p = Task { _ = try? await Task.sleep(for: .seconds(wait)) }
        pause = p
        await p.value
    }

    /// One socket, from opening to its end; false when this phone was removed.
    private func connection(again: Bool) async -> Bool {
        var parts = URLComponents(url: me.cloud.appending(path: "v1/phone/ws"), resolvingAgainstBaseURL: false)!
        parts.scheme = parts.scheme == "http" ? "ws" : "wss"
        var request = URLRequest(url: parts.url!, timeoutInterval: 15)
        request.setValue("Bearer \(me.token)", forHTTPHeaderField: "Authorization")
        let ws = session.webSocketTask(with: request)
        ws.maximumMessageSize = 64 * 1024 * 1024
        socket = ws
        ws.resume()
        var refresh = again
        while let message = try? await ws.receive() {
            attempt = 0
            guard case .string(let text) = message, let v = try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) else { continue }
            if v["method"]?.stringValue == "gateway.mac" { heard(v["params"], refresh: refresh); refresh = true } else { read(v) }
        }
        if mac?.awake == true { seen() }
        let removed = (ws.response as? HTTPURLResponse)?.statusCode == 401 || ws.closeCode.rawValue == 4401
        socket = nil
        dropped()
        out.yield(removed ? .removed : .mac(presence))
        return !removed && !Task.isCancelled
    }

    private func dropped() {
        mac = nil; following = nil; early = [:]
        for w in waiting.values { w.resume(throwing: EngineError(code: "ENGINE_UNAVAILABLE", message: "the connection to your cloud dropped")) }
        waiting = [:]
        for a in arrivals { a.resume() }
        arrivals = []
    }

    private func heard(_ params: JSONValue?, refresh: Bool) {
        guard let params, let state = try? Lenient.decode(MacState.self, from: params) else { return }
        let before = mac
        mac = state
        // Its engine keeps nothing of the last connection: what was open is asked for again.
        following = nil; early = [:]
        if state.awake || before?.awake == true { seen() }
        out.yield(.mac(presence))
        for a in arrivals { a.resume() }
        arrivals = []
        if state.awake, refresh || before?.awake == false { out.yield(.refresh) }
    }

    private var update: String? {
        guard let mac, mac.awake else { return nil }
        if (mac.oldestPhone ?? 1) > PhoneWire.version { return "Update Piopio on this iPhone: your Mac has a newer one." }
        if (mac.protocol ?? 1) < PhoneWire.oldestMac { return "Update Piopio on your Mac: this iPhone has a newer one." }
        return nil
    }

    private var presence: MacPresence {
        MacPresence(awake: mac?.awake == true && update == nil, lastSeen: UserDefaults.standard.object(forKey: Self.seenKey) as? Date, offline: mac == nil, update: update)
    }

    private func seen() { UserDefaults.standard.set(Date(), forKey: Self.seenKey) }

    // MARK: What comes

    private func read(_ v: JSONValue) {
        if case .number(let id)? = v["id"] {
            guard let w = waiting.removeValue(forKey: Int(id)) else { return }
            if let e = v["error"] { w.resume(throwing: EngineError(code: e["code"]?.stringValue ?? "INTERNAL", message: e["message"]?.stringValue ?? "Your Mac couldn't do it.")) } else { w.resume(returning: v["result"] ?? .null) }
            return
        }
        guard let p = v["params"] else { return }
        switch v["method"]?.stringValue {
        case "session.events":
            guard let id = p["subscriptionId"]?.stringValue else { return }
            let events = Lenient.events(p["events"] ?? .null)
            if id == following?.id, let ref = following?.ref { out.yield(.session(ref, events)) } else if opening > 0 { early[id, default: []] += events }
        case "session.live":
            if let n = try? Lenient.decode(SessionLiveNotification.self, from: p) { out.yield(.live(n.ref.key, n.status)) }
        case "catalog.changed":
            out.yield(.catalog(CatalogChanged(upserted: Lenient.list(SessionSummary.self, p["upserted"]), removed: Lenient.list(ContainerRef.self, p["removed"]))))
        case "projects.changed": out.yield(.projects(Lenient.list(ProjectInfo.self, p["projects"])))
        case "decisions.changed":
            out.yield(.decisions(DecisionsChangedNotification(count: 0, added: Lenient.decisions(p["added"]), gone: Lenient.list(String.self, p["gone"]))))
        default: break
        }
    }

    // MARK: What's asked

    private func ask<P: Encodable & Sendable>(_ method: String, _ params: P) async throws -> JSONValue {
        do { return try await send(method, params) } catch let e as EngineError where e.code == "STALE" {
            // Piopio restarted on the Mac as this went: the gateway says its new run, and it's signed for that one.
            try? await Task.sleep(for: .seconds(1))
            return try await send(method, params)
        }
    }

    private func send<P: Encodable & Sendable>(_ method: String, _ params: P) async throws -> JSONValue {
        guard let socket, let mac else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "this iPhone isn't reaching your cloud") }
        if let update { throw EngineError(code: "INVALID", message: update) }
        guard mac.awake, let epoch = mac.epoch else { throw EngineError(code: "MAC_AWAY", message: "your Mac is asleep") }
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        let call = String(decoding: try encoder.encode(Call(method: method, params: params)), as: UTF8.self)
        let id = next, nonce = Data((0..<18).map { _ in UInt8.random(in: .min ... .max) }).base64URL, at = Int(Date().timeIntervalSince1970 * 1000)
        next += 1
        let signature = try key.sign(PhoneWire.request(phone: me.id, mac: me.mac, epoch: epoch, nonce: nonce, at: at, call: call))
        let text = String(decoding: try encoder.encode(Signed(id: id, call: call, nonce: nonce, at: at, epoch: epoch, signature: signature)), as: UTF8.self)
        return try await withCheckedThrowingContinuation { c in
            waiting[id] = c
            Task {
                do { try await socket.send(.string(text)) } catch { self.fail(id, "it didn't leave this iPhone") }
                try? await Task.sleep(for: .seconds(60))
                self.fail(id, "your Mac didn't answer")
            }
        }
    }

    private func fail(_ id: Int, _ why: String) { waiting.removeValue(forKey: id)?.resume(throwing: EngineError(code: "TIMEOUT", message: why)) }

    public func home() async throws -> PhoneHome {
        start()
        if mac == nil { await withCheckedContinuation { arrivals.append($0) } }
        guard let mac else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "check this iPhone's connection; it keeps trying") }
        let cloud = mac.cloud ?? "Your cloud"
        // With the Mac away there's nothing to read yet; it's read as soon as it's back.
        guard mac.awake, update == nil else { return PhoneHome(sessions: [], projects: [], decisions: [], live: [:], mac: presence, cloud: cloud, cloudAlone: false) }
        async let sessions = ask("sessions.list", Empty()), projects = ask("projects.list", Empty()), decisions = ask("decisions.list", Empty()), live = ask("sessions.live", Empty())
        let now = Lenient.list(SessionLiveNotification.self, try await live["live"])
        return PhoneHome(sessions: Lenient.list(SessionSummary.self, try await sessions["sessions"]), projects: Lenient.list(ProjectInfo.self, try await projects["projects"]), decisions: Lenient.decisions(try await decisions["decisions"]),
                         live: Dictionary(now.map { ($0.ref.key, $0.status) }) { $1 }, mac: presence, cloud: cloud, cloudAlone: false)
    }

    /// Follows `ref` from now on, in place of the one before.
    public func open(_ ref: ContainerRef) async throws -> Snapshot {
        opening += 1
        defer { opening -= 1; if opening == 0 { early = [:] } }
        let r = try await ask("sessions.subscribe", SubscribeParams(ref: ref, fold: true))
        guard let id = r["subscriptionId"]?.stringValue, let s = r["snapshot"] else { throw EngineError(code: "INTERNAL", message: "Your Mac's answer wasn't understood.") }
        let snapshot = try Lenient.snapshot(s)
        let last = following
        following = (id, ref)
        out.yield(.session(ref, [.resnapshot(snapshot)]))
        if let missed = early.removeValue(forKey: id) { out.yield(.session(ref, missed)) }
        if let last { Task { _ = try? await self.ask("sessions.unsubscribe", UnsubscribeParams(subscriptionId: last.id)) } }
        return snapshot
    }

    public func submit(_ message: SubmitParams) async throws { _ = try await ask("sessions.submit", message) }
    public func stop(_ ref: ContainerRef) async throws { _ = try await ask("sessions.abort", RefParams(ref: ref)) }
    public func removeQueued(_ ref: ContainerRef, id: String) async throws { _ = try await ask("sessions.queue.remove", QueueRemoveParams(ref: ref, queueId: id)) }
    public func answer(_ answer: DecisionsAnswerParams) async throws -> DecisionAnswerResult { try Lenient.decode(DecisionAnswerResult.self, from: try await ask("decisions.answer", answer)) }

    public func newChat(on place: Place) async throws -> SessionSummary {
        guard place == .mac else { throw EngineError(code: "INVALID", message: "chats in your cloud can't be started from the phone yet") }
        guard let ref = try await ask("sessions.create", CreateSessionParams(kind: .thread))["ref"].flatMap({ try? Lenient.decode(ContainerRef.self, from: $0) }) else { throw EngineError(code: "INTERNAL", message: "Your Mac's answer wasn't understood.") }
        let now = Date().ISO8601Format()
        return SessionSummary(ref: ref, title: "New chat", createdAt: now, updatedAt: now)
    }
}
