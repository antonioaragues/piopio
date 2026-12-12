import Foundation
import Testing
@testable import PiopioTranscript

// Security audit 2026-12-11 (H-2): a link in an answer, a table or a plan could be one of the transcript's own controls
// (`piopio-action:`), or open a local app (`file:`), with one click.
@Test func markdownKeepsWebAndMailLinksOnly() {
    let text = Inline.attributed("[a](https://example.com) [b](mailto:x@example.com) [c](piopio-action://reply?text=hi) [d](file:///Applications/Calculator.app) [e](javascript:alert(1)) [f](shortcuts://run)")
    let links = text.runs.compactMap(\.link).map(\.absoluteString)
    #expect(links == ["https://example.com", "mailto:x@example.com"])
    #expect(String(text.characters).contains("c d e f"))
}

@Test func theRenderersOwnControlsAreNotContentLinks() {
    #expect(!ContentLink.allows(TranscriptAction.reply(text: "hi").url))
    #expect(ContentLink.allows(URL(string: "HTTPS://example.com")!))
}
