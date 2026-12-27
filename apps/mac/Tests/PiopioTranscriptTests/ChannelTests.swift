import AppKit
import PiopioKit
import Testing
@testable import PiopioTranscript

// docs/spec/63 §4.4: the chat says where you wrote something, and offers to connect Slack.

@Test func aMessageWrittenOnAChannelSaysWhereAndWhen() {
    let r = ItemRenderer()
    let there = r.render(.user(UserItem(id: "u1", at: "2026-12-27T09:42:00.000Z", text: "Anything new?", via: "Slack"))).string
    #expect(there.contains("Slack, "))
    #expect(there.contains("Anything new?"))
    #expect(!r.render(.user(UserItem(id: "u2", at: "2026-12-27T09:42:00.000Z", text: "Anything new?"))).string.contains("Slack"))
}

@Test func theAgentsOfferIsAButtonToConnectSlack() {
    let offer = ToolItem(id: "t1", at: "", callId: "c1", tool: "offer_channel", args: .object(["channel": .string("slack")]), status: .done)
    let shown = ItemRenderer().render(.tool(offer))
    var offers: [String] = []
    shown.enumerateAttributes(in: NSRange(location: 0, length: shown.length)) { attributes, _, _ in offers += attributes.values.map { "\($0)" }.filter { $0.contains("connect-slack") } }
    #expect(shown.string.contains("Connect Slack…") || !offers.isEmpty)
    var failed = offer
    failed.status = .error
    #expect(ItemRenderer().render(.tool(failed)).length == 0)
}
