import PiopioKit
import Testing

@Test func aTranscriptsStructureMovesWithItemsAndStateNotWithStreamedText() {
    let ref = ContainerRef(kind: .thread, id: "t")
    let state = SessionState(status: .running, queue: [], usage: Usage(inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0))
    var t = Transcript(snapshot: Snapshot(ref: ref, items: [], state: state))
    #expect(t.structure == 0)
    t.apply(SessionEvent.itemAdded(item: .assistant(AssistantItem(id: "a", at: "", parts: [.text("")], status: .streaming)), before: nil))
    #expect(t.structure == 1)
    t.apply(SessionEvent.itemDelta(itemId: "a", partIndex: 0, partType: .text, textDelta: "Hello"))
    #expect(t.structure == 1)
    t.apply(SessionEvent.state(state))
    #expect(t.structure == 2)
}
