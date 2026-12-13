import AppKit
import Foundation

/// Token spans for lightweight syntax highlighting (a stand-in for tree-sitter in the spike).
public enum CodeToken { case keyword, string, comment, number }

public nonisolated enum Highlighter {
    private static let keywords: Set<String> = [
        "let", "var", "func", "struct", "class", "enum", "return", "if", "else", "for", "in", "where", "try", "await", "async",
        "import", "export", "const", "function", "def", "lambda", "true", "false", "nil", "null", "self", "case", "switch", "as", "default",
    ]

    /// UTF-16 ranges, so they apply directly to NSString / NSAttributedString.
    public static func tokens(_ code: String) -> [(NSRange, CodeToken)] {
        var out: [(NSRange, CodeToken)] = []
        let s = code.utf16
        var i = s.startIndex
        var offset = 0
        func peek(_ k: Int = 0) -> UInt16? {
            guard let j = s.index(i, offsetBy: k, limitedBy: s.endIndex), j < s.endIndex else { return nil }
            return s[j]
        }
        while i < s.endIndex {
            let c = s[i]
            let start = offset
            if (c == 0x2F && peek(1) == 0x2F) || c == 0x23 { // "//" or "#"
                while i < s.endIndex, s[i] != 0x0A { i = s.index(after: i); offset += 1 }
                out.append((NSRange(location: start, length: offset - start), .comment))
                continue
            }
            if c == 0x22 || c == 0x27 { // quotes
                let q = c
                i = s.index(after: i); offset += 1
                while i < s.endIndex, s[i] != q, s[i] != 0x0A {
                    if s[i] == 0x5C, s.index(after: i) < s.endIndex { i = s.index(after: i); offset += 1 }
                    i = s.index(after: i); offset += 1
                }
                if i < s.endIndex, s[i] == q { i = s.index(after: i); offset += 1 }
                out.append((NSRange(location: start, length: offset - start), .string))
                continue
            }
            if isIdentStart(c) {
                var word: [UInt16] = []
                while i < s.endIndex, isIdent(s[i]) { word.append(s[i]); i = s.index(after: i); offset += 1 }
                if keywords.contains(String(decoding: word, as: UTF16.self)) {
                    out.append((NSRange(location: start, length: offset - start), .keyword))
                }
                continue
            }
            if c >= 0x30 && c <= 0x39 {
                while i < s.endIndex, s[i] >= 0x30 && s[i] <= 0x39 || s[i] == 0x2E { i = s.index(after: i); offset += 1 }
                out.append((NSRange(location: start, length: offset - start), .number))
                continue
            }
            i = s.index(after: i); offset += 1
        }
        return out
    }

    private static func isIdentStart(_ c: UInt16) -> Bool { (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c == 0x5F }
    private static func isIdent(_ c: UInt16) -> Bool { isIdentStart(c) || (c >= 0x30 && c <= 0x39) }

    public static func color(_ t: CodeToken) -> NSColor {
        switch t {
        case .keyword: .systemPink
        case .string: .systemGreen
        case .comment: .secondaryLabelColor
        case .number: .systemOrange
        }
    }
}

extension NSFont {
    /// Thread-safe trait conversion (NSFontManager is main-thread only).
    public func adding(_ traits: NSFontDescriptor.SymbolicTraits) -> NSFont {
        NSFont(descriptor: fontDescriptor.withSymbolicTraits(fontDescriptor.symbolicTraits.union(traits)), size: pointSize) ?? self
    }
}

public nonisolated enum Inline {
    /// Inline markdown (bold, italic, code spans, links) → AttributedString. Falls back to plain text. Links keep web
    /// and mail addresses only (`ContentLink`). The app's one Markdown parser: CI refuses `AttributedString(markdown:)`
    /// anywhere else (packages/engine/test/security-rules.test.ts), since SwiftUI's Text opens any link it's given.
    public static func attributed(_ markdown: String) -> AttributedString {
        ContentLink.filtered((try? AttributedString(markdown: markdown, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)))
            ?? AttributedString(markdown))
    }

    /// Same, with AppKit fonts/colors resolved for TextKit. `lineBreaks` keeps each "\n" as a line break inside the
    /// paragraph (U+2028), swapped in after parsing: Markdown doesn't count U+2028 as whitespace, so swapped in before,
    /// a `**` closing a line after punctuation ("**1. Title (2 Dec)**") stops closing and shows its asterisks.
    public static func ns(_ markdown: String, font: NSFont, color: NSColor = DS.fg, lineBreaks: Bool = false) -> NSMutableAttributedString {
        let a = attributed(markdown)
        let out = NSMutableAttributedString()
        for run in a.runs {
            let text = String(a[run.range].characters)
            var f = font
            var attrs: [NSAttributedString.Key: Any] = [.foregroundColor: color]
            if let intent = run.inlinePresentationIntent {
                if intent.contains(.stronglyEmphasized) { f = f.adding(.bold) }
                if intent.contains(.emphasized) { f = f.adding(.italic) }
                if intent.contains(.code) {
                    f = .monospacedSystemFont(ofSize: font.pointSize * 0.9, weight: .regular)
                    attrs[.backgroundColor] = DS.chip
                }
            }
            // Web and mail addresses only (ContentLink): an answer can't make a control or open a local file.
            if let link = run.link, ContentLink.allows(link) {
                attrs[.link] = link
                attrs[.foregroundColor] = DS.accent
                attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
                attrs[.underlineColor] = DS.accentLine
            }
            attrs[.font] = f
            out.append(NSAttributedString(string: lineBreaks ? text.replacingOccurrences(of: "\n", with: "\u{2028}") : text, attributes: attrs))
        }
        return out
    }
}
