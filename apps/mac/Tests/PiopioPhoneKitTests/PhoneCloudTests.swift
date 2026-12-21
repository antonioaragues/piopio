import Foundation
import PiopioKit
import Testing
@testable import PiopioPhoneKit

private let stage = ProcessInfo.processInfo.environment["PIOPIO_PHONE_STAGE"].map { URL(filePath: $0) }

/// The app's own client and store through a real Piopio Server (its own certificate, pinned) to a real Mac engine: the
/// stage of packages/engine/test/phone-stage.test.ts, which scripts/phone-e2e.sh starts.
@MainActor @Test(.enabled(if: stage != nil), .timeLimit(.minutes(1))) func aPhonePairsFollowsAnswersAndIsRemoved() async throws {
    func stageDoes(_ what: String) async throws -> JSONValue {
        let did = stage!.appending(path: "did")
        try? FileManager.default.removeItem(at: did)
        try Data(what.utf8).write(to: stage!.appending(path: "do"), options: .atomic)
        while !FileManager.default.fileExists(atPath: did.path()) { try await Task.sleep(for: .milliseconds(30)) }
        let answer = try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: did))
        if let e = answer["error"]?.stringValue { throw EngineError(code: "STAGE", message: e) }
        return answer["ok"] ?? .null
    }
    func until(_ what: String, _ ok: @MainActor () -> Bool) async throws {
        for _ in 0..<400 { if ok() { return }; try await Task.sleep(for: .milliseconds(25)) }
        Issue.record("never: \(what)")
        throw CancellationError()
    }
    let ready = try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: stage!.appending(path: "ready.json")))
    let chat = ContainerRef(kind: .thread, id: try #require(ready["chat"]?.stringValue)), build = ContainerRef(kind: .build, id: try #require(ready["build"]?.stringValue))
    let text = try #require(ready["code"]?.stringValue)

    // Another certificate than the code's: it never gets as far as saying hello.
    let said = try #require(Data(base64URL: String(text.split(separator: "=", maxSplits: 1)[1])))
    var parts = try #require(try JSONSerialization.jsonObject(with: said) as? [String: Any])
    parts["f"] = String(repeating: "0", count: 64)
    let wrong = try PairingCode("piopio://pair?d=" + JSONSerialization.data(withJSONObject: parts).base64URL)
    await #expect(throws: EngineError.self) { try await PhoneIdentity.pair(wrong, name: "Ana’s iPhone") }

    let me = try await PhoneIdentity.pair(PairingCode(text), name: "Ana’s iPhone")
    // The code is spent.
    await #expect(throws: EngineError.self) { try await PhoneIdentity.pair(PairingCode(text), name: "Another") }
    let client = try CloudClient(me), store = PhoneStore(client: client)
    // Opened before there's a connection (the app starts on a conversation): it's there once there is one, and no alert.
    await store.open(chat)
    #expect(store.notice == nil)
    await store.start()
    #expect(store.transcripts[chat.key] != nil)
    #expect(store.loaded && store.mac.awake && !store.mac.offline, "\(store.notice ?? "")")
    #expect(store.newChatPlaces == [.mac])
    #expect(Set(store.sessions.map(\.id)).isSuperset(of: [chat.id, build.id]))
    #expect(store.home.projects.first?.sessions.map(\.id) == [build.id])

    // Reads, writes, and sees the answer come.
    await store.open(chat)
    let before = try #require(store.transcripts[chat.key]).items.count
    #expect(before >= 2)
    #expect(await store.send("Overnight or same day?", to: chat))
    try await until("the answer came") { (store.transcripts[chat.key]?.items.count ?? 0) >= before + 2 && store.live[chat.key] != .running }

    // A decision comes by itself; the phone allows it.
    await store.open(build)
    _ = try await stageDoes("ask")
    try await until("the decision came") { store.decisions.count == 1 }
    let d = try #require(store.decisions.first)
    #expect(d.content.body == "touch opening-hours.txt")
    await store.answer(d, try #require(DecisionCard(d).buttons.first { $0.role == .allow }))
    try await until("it was taken") { store.decisions.isEmpty }
    #expect(store.notice == nil)

    // The Mac sleeps: it says so, writing doesn't go, and it all comes back by itself.
    _ = try await stageDoes("asleep")
    try await until("asleep") { !store.mac.awake }
    #expect(!store.mac.offline && store.mac.lastSeen != nil)
    #expect(!(await store.send("Anyone there?", to: chat)))
    store.notice = nil
    _ = try await stageDoes("awake")
    try await until("awake") { store.mac.awake }
    await store.open(chat)
    let items = store.transcripts[chat.key]?.items.count ?? 0
    #expect(await store.send("Back again", to: chat))
    try await until("it goes on after the Mac slept") { (store.transcripts[chat.key]?.items.count ?? 0) >= items + 2 }

    // A new chat, on the Mac.
    let new = try #require(await store.newChat(on: .mac))
    try await until("the new chat is listed") { store.summary(new) != nil }

    _ = try await stageDoes("remove")
    try await until("removed") { store.removed }
    await client.close()
}
