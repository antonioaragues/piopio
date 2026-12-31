import Foundation
import Testing
@testable import PiopioKit

@Test func aDictatedMessageIsMarkedWhenItComesBack() {
    let store = DictatedMessages(defaults: nil)
    let now = Date()
    store.expect("c1", text: "  Arregla el bug\n", now: now)
    // Someone else's or an older message with other words isn't it.
    #expect(!store.arrived("c1", id: "u0", text: "Hola", now: now))
    #expect(store.arrived("c1", id: "u1", text: "Arregla el bug", now: now.addingTimeInterval(1)))
    #expect(store.ids(for: "c1") == ["u1"])
    // Seen again (a resnapshot): still marked, and only once expected.
    #expect(store.arrived("c1", id: "u1", text: "Arregla el bug", now: now.addingTimeInterval(5)))
    #expect(!store.arrived("c1", id: "u2", text: "Arregla el bug", now: now.addingTimeInterval(6)))
    // Another conversation knows nothing of it.
    #expect(store.ids(for: "c2").isEmpty)
}

@Test func aMessageThatNeverCameBackIsForgotten() {
    let store = DictatedMessages(defaults: nil)
    let now = Date()
    store.expect("c1", text: "mira el test", now: now)
    #expect(!store.arrived("c1", id: "u1", text: "mira el test", now: now.addingTimeInterval(DictatedMessages.window + 1)))
    store.expect("c1", text: "otra cosa", now: now)
    store.forget("c1", text: "otra cosa")
    #expect(!store.arrived("c1", id: "u2", text: "otra cosa", now: now))
}

@Test func dictatedMessagesAreKeptBetweenLaunches() {
    let defaults = UserDefaults(suiteName: "DictatedMessagesTests-\(UUID().uuidString)")!
    let first = DictatedMessages(defaults: defaults)
    first.expect("c1", text: "hola", now: Date())
    first.arrived("c1", id: "u1", text: "hola")
    #expect(DictatedMessages(defaults: defaults).ids(for: "c1") == ["u1"])
}
