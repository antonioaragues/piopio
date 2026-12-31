import PiopioKit
import Testing
@testable import PiopioTranscript

@Test func aDictatedMessageSaysSoInItsRow() {
    var r = ItemRenderer()
    r.dictated = ["u1"]
    #expect(r.userActions(UserItem(id: "u1", at: "2026-12-31T17:40:00.000Z", text: "Arregla el bug")).dictated)
    #expect(!r.userActions(UserItem(id: "u2", at: "2026-12-31T17:41:00.000Z", text: "Typed")).dictated)
}
