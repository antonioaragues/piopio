import AppKit
import PiopioKit
import Testing
@testable import PiopioTranscript

// docs/spec/58 §19: a failed answer the conversation waits out (the network, the provider, a passing rate limit) is a
// quiet line with Details; the composer's notice holds the actions. Anything else keeps its card with Retry.

private func failed(_ kind: ErrorKind, _ error: String) -> TimelineItem {
    .assistant(AssistantItem(id: "a1", at: "", parts: [], status: .error, error: error, errorKind: kind, errorDetail: "raw"))
}

@Test func aFailureTheConversationWaitsOutIsAQuietLine() {
    var r = ItemRenderer()
    r.waitsForModel = true
    for kind in [ErrorKind.network, .provider, .rateLimit] {
        let text = r.render(failed(kind, "Can't reach OpenRouter. Check your internet connection. Retried 3 times.")).string
        #expect(text.contains("Can't reach OpenRouter. Check your internet connection. Retried 3 times. · Details"))
        #expect(!text.contains("Retry ·") && !text.contains("Use another model") && !text.contains("Nothing was changed"))
    }
}

@Test func otherFailuresAndConversationsThatDontWaitKeepTheirCard() {
    var r = ItemRenderer()
    r.waitsForModel = true
    #expect(r.render(failed(.auth, "OpenRouter rejected the API key.")).string.contains("Open Settings"))
    r.waitsForModel = false
    #expect(r.render(failed(.network, "Can't reach OpenRouter.")).string.contains("Use another model"))
}
