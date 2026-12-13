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
