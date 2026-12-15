import AppKit
import Foundation
import PiopioKit
import Testing
@testable import PiopioTranscript

// A bold title on its own line, ending in punctuation, over the text it heads: a model's usual news summary. The line
// break became U+2028 before parsing, which Markdown doesn't count as whitespace, so the closing `**` didn't close.
@Test func boldLineEndingInPunctuationStaysBoldOverALineBreak() {
    let text = "**1. New platform (2 Dec)**\nIt has **three parts**, one of them **CCM**."
    guard case .paragraph(let paragraph) = MarkdownStream(text: text).blocks.first else { Issue.record("not a paragraph"); return }
    let out = ItemRenderer().render(.paragraph(paragraph))
    #expect(!out.string.contains("*"))
    #expect(out.string.contains("\u{2028}"))
    let title = (out.string as NSString).range(of: "1. New platform (2 Dec)")
    let font = out.attribute(.font, at: title.location, effectiveRange: nil) as? NSFont
    #expect(font?.fontDescriptor.symbolicTraits.contains(.bold) == true)
}

// docs/design/code-blocks: inline code never breaks across lines ("--remove" split into "--" and "remove"), and the
// glue that holds it together comes off again when it's copied.
@Test func inlineCodeIsGluedAndCopiesClean() {
    for text in ["--remove", "dist/Capture.app", "./scripts/stop.sh && ./scripts/start.sh", "a b"] {
        let glued = ItemRenderer.glued(text)
        #expect(!glued.contains(" "))
        #expect(ItemRenderer.unglued("\u{2009}\u{2060}" + glued + "\u{2009}") == text)
    }
    #expect(ItemRenderer.glued("remove") == "remove") // letters keep their natural joins
}

@Test func shellCommentsLineUpInAColumn() {
    let code = "./status.sh     # running?\ntail -f log   # what it does\n# a whole-line comment\necho \"a # b\"  # quoted hash"
    let lines = ItemRenderer.alignedComments(code).components(separatedBy: "\n")
    #expect(lines[0] == "./status.sh   # running?")
    #expect(lines[1] == "tail -f log   # what it does")
    #expect(lines[2] == "# a whole-line comment")
    #expect(lines[3] == "echo \"a # b\"  # quoted hash")
    // One comment alone, or code too wide to line up: left as written.
    #expect(ItemRenderer.alignedComments("ls   # list") == "ls   # list")
}
