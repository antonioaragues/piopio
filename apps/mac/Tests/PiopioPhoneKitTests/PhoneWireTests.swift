import CryptoKit
import Foundation
import PiopioKit
import Testing
@testable import PiopioPhoneKit

/// The same lines and seals as packages/protocol/test/phone.test.ts: what one side signs, the other checks.
@Test func signsAndSealsWhatTheMacChecks() {
    let secret = Data(repeating: 7, count: 32)
    #expect(PhoneWire.request(phone: "ph_1", mac: "mac_1", epoch: "e1", nonce: "n1", at: 1_766_300_000_000, call: #"{"method":"sessions.list","params":{}}"#) == "piopio-phone-v1\nph_1\nmac_1\ne1\nn1\n1766300000000\n{\"method\":\"sessions.list\",\"params\":{}}")
    #expect(PhoneWire.hmac(secret, PhoneWire.seal(code: "c1", publicKey: "BKey", name: "Ana’s iPhone")) == "o4TtccMtm27zFladeSx8IFxULSA021fzrJgJK-4OL0o")
    #expect(PhoneWire.hmac(secret, PhoneWire.accepted(code: "c1", phone: "ph_1", mac: "mac_1")) == "OCPU6Jig8d0mf59I151SYg1MUvHgGb1X1p_Ui_tYCf0")
}

private func link(_ change: (inout [String: Any]) -> Void = { _ in }) throws -> String {
    var d: [String: Any] = ["v": 1, "u": "https://cloud.example", "c": "code", "s": Data(repeating: 1, count: 32).base64URL, "m": "mac", "n": "Ana’s Mac"]
    change(&d)
    return "piopio://pair?d=" + (try JSONSerialization.data(withJSONObject: d)).base64URL
}

@Test func readsOnlyPiopiosOwnCodeAndOnlyAnEncryptedCloud() throws {
    let code = try PairingCode(link())
    #expect(code.macName == "Ana’s Mac" && code.host == "cloud.example")
    #expect(throws: EngineError.self) { try PairingCode("https://example.com/pair?d=abc") }
    #expect(throws: EngineError.self) { try PairingCode(link { $0["u"] = "http://cloud.example" }) }
    #expect(throws: EngineError.self) { try PairingCode(link { $0["s"] = "AAAA" }) }
    #expect(throws: EngineError.self) { try PairingCode(link { $0["v"] = 2 }) }
    #expect(try PairingCode(link { $0["u"] = "http://127.0.0.1:8787" }).host == "127.0.0.1")
}

@Test func aKeyComesBackFromWhatIsKeptAndSignsTheSame() throws {
    let key = try PhoneKey(), again = try PhoneKey(stored: key.stored)
    #expect(again.publicKey == key.publicKey)
    let point = try P256.Signing.PublicKey(x963Representation: #require(Data(base64URL: key.publicKey)))
    #expect(point.isValidSignature(try P256.Signing.ECDSASignature(rawRepresentation: #require(Data(base64URL: again.sign("hello")))), for: Data("hello".utf8)))
}

@Test func whatANewerMacSendsDoesntBreakTheList() throws {
    func json(_ text: String) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) }
    let known = #"{"kind":"user","id":"u1","at":"2026-01-01T00:00:00Z","text":"hi"}"#
    let events = Lenient.events(try json(#"[{"type":"item.added","item":{"kind":"hologram","id":"h1","at":"2026-01-01T00:00:00Z"}},{"type":"never.seen"},{"type":"item.added","item":\#(known)}]"#))
    let items = events.compactMap { if case .itemAdded(let item, _) = $0 { item.id } else { nil } }
    #expect(items == ["h1", "u1"])
    let list = Lenient.decisions(try json(#"[{"id":"d1","source":{"kind":"satellite","ref":"r","title":"Orbit","place":"mac"},"kind":"vote","title":"Vote?","line":"x","content":{"type":"ballot","body":"b"},"hash":"h","answers":[{"id":"y"}],"at":"2026-01-01"}]"#))
    #expect(list.map(\.title) == ["Vote?"])
    #expect(DecisionCard(try #require(list.first)).macOnly == "Answer this on your Mac.")
}
