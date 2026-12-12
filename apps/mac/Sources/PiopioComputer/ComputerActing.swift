import CoreGraphics
import Foundation

// What acting needs that isn't Accessibility (docs/spec/23 §3, §4.3, U2): shortcuts as key codes, the destructive net's
// words, the words for a step, and "what changed" after an action. Plain values, so they can be tested.

/// "cmd+shift+s", "Return", "Tab Tab" as key presses: each chord a key code and its modifier flags.
public enum ComputerKeys {
    public struct Chord: Equatable, Sendable {
        public let code: CGKeyCode
        public let flags: CGEventFlags
        public static func == (a: Chord, b: Chord) -> Bool { a.code == b.code && a.flags.rawValue == b.flags.rawValue }
    }

    static let named: [String: CGKeyCode] = [
        "return": 36, "enter": 36, "tab": 48, "space": 49, "backspace": 51, "delete": 51, "escape": 53, "esc": 53,
        "forwarddelete": 117, "left": 123, "right": 124, "down": 125, "up": 126, "arrowleft": 123, "arrowright": 124,
        "arrowdown": 125, "arrowup": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
        "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    ]
    /// The US layout's positions (what CGEvent key codes are).
    static let characters: [Character: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14,
        "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27,
        "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41,
        "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
    ]
    static let modifiers: [String: CGEventFlags] = [
        "cmd": .maskCommand, "command": .maskCommand, "⌘": .maskCommand, "shift": .maskShift, "⇧": .maskShift,
        "alt": .maskAlternate, "option": .maskAlternate, "opt": .maskAlternate, "⌥": .maskAlternate,
        "ctrl": .maskControl, "control": .maskControl, "⌃": .maskControl, "fn": .maskSecondaryFn,
    ]

    /// Chords in order, or the first piece it doesn't know.
    public static func parse(_ keys: String) -> Result<[Chord], ParseError> {
        var out: [Chord] = []
        for piece in keys.split(whereSeparator: \.isWhitespace) {
            var flags: CGEventFlags = []
            var code: CGKeyCode?
            for raw in piece.split(separator: "+").map({ $0.lowercased() }) {
                // The Mac's own way of writing them: "⌘⇧S".
                var rest = Substring(raw)
                while let first = rest.first, rest.count > 1, let m = modifiers[String(first)] { flags.insert(m); rest = rest.dropFirst() }
                let part = String(rest)
                if let m = modifiers[part] { flags.insert(m); continue }
                if let n = named[part] { code = n; continue }
                if part.count == 1, let c = characters[Character(part)] { code = c; continue }
                return .failure(ParseError(piece: String(piece)))
            }
            guard let code else { return .failure(ParseError(piece: String(piece))) }
            out.append(Chord(code: code, flags: flags))
        }
        return out.isEmpty ? .failure(ParseError(piece: keys)) : .success(out)
    }

    public struct ParseError: Error, Equatable { public let piece: String }
}

/// The destructive net (23 §4.3): labels that ask before a press, whatever the app's level. A net with holes (icons
/// without labels, custom controls), not a guarantee.
public enum ComputerSafety {
    static let words = [
        // Spec 23 §4.3's list, and a few more of the same kind. Not "OK"/"Aceptar", "Replace" or "Order": they're on
        // every dialog and in harmless menus, and a net that always asks gets ignored.
        "delete", "erase", "send", "pay", "buy", "purchase", "empty", "format", "reset", "sign out", "log out", "discard", "overwrite", "publish",
        "eliminar", "borrar", "suprimir", "enviar", "pagar", "comprar", "vaciar", "formatear", "restablecer", "cerrar sesión", "descartar", "sobrescribir", "publicar",
    ]

    /// Whether a control's label starts a risky action ("Delete 212 Items", "Enviar", "Empty Trash").
    public static func risky(_ label: String) -> Bool {
        let l = label.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).trimmingCharacters(in: .whitespacesAndNewlines)
        // "Delete all…" only opens a confirmation; the sheet's own button is what the net stops at.
        guard !l.isEmpty, !l.hasSuffix("…"), !l.hasSuffix("...") else { return false }
        return words.contains { w in
            let f = w.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            return l == f || l.hasPrefix(f + " ") || l.hasPrefix(f + "…") || l.hasPrefix(f + "...") || l.contains(" " + f + " ") || l.hasSuffix(" " + f)
        }
    }

    /// The words of a risky menu path: its last item.
    public static func risky(path: [String]) -> Bool { path.last.map(risky) ?? false }
}

public enum ComputerChanges {
    /// What an action changed in the map: lines that weren't there before (new controls, new values), and how many
    /// went away. Refs are stable per element, so a control whose value changed shows as a new line.
    public static func diff(before: [String], after: [String], limit: Int = 40) -> (added: [String], removed: Int) {
        let trim = { (s: String) in s.trimmingCharacters(in: .whitespaces) }
        let old = Set(before.map(trim)), new = Set(after.map(trim))
        let added = after.map(trim).filter { !old.contains($0) }
        return (Array(added.prefix(limit)), before.map(trim).filter { !new.contains($0) }.count)
    }

    /// The answer after an action: what it did, then what changed (or that nothing visibly did).
    public static func report(_ did: String, before: [String], after: [String]) -> String {
        let d = diff(before: before, after: after)
        if d.added.isEmpty && d.removed == 0 { return "\(did). Nothing changed in the window's map (look again, or ask for a picture, if you expected a change)." }
        var s = "\(did). Changed:"
        s += "\n" + d.added.joined(separator: "\n")
        if d.removed > 0 { s += "\n(\(d.removed) line\(d.removed == 1 ? "" : "s") gone from the map)" }
        return s
    }
}

/// Keys, tokens and private keys in what an app shows (a note's preview, a settings field) are hidden before the model
/// reads them (the Notes test, 2026-12-12: a note holding an API key reached the model in the note list's preview).
/// Known prefixes, JWTs, PEM blocks, and long random-looking words. A net, not a guarantee: pictures aren't filtered.
public enum ComputerSecrets {
    public static let mark = "[hidden: looks like a key]"
    static let patterns: [NSRegularExpression] = [
        #"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)"#,
        #"\b(sk|rk|pk)[-_](live|test|ant|or|proj)?[-_]?[A-Za-z0-9_\-]{16,}"#,
        #"\b(ghp|gho|ghu|ghs|ghr|github_pat|glpat|hf|fal|r8|xai|gsk|pplx|npm|pypi|shpat|sq0atp)[-_][A-Za-z0-9_\-]{12,}"#,
        #"\bxox[abprs]-[A-Za-z0-9-]{10,}"#,
        #"\bAKIA[0-9A-Z]{16}\b"#,
        #"\bAIza[0-9A-Za-z_\-]{30,}"#,
        #"\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}"#,
    ].map { try! NSRegularExpression(pattern: $0) }
    /// A long word of letters and digits with no spaces or dots: an opaque token more often than not.
    static let opaque = try! NSRegularExpression(pattern: #"\b(?=[A-Za-z0-9_\-]*[0-9])(?=[A-Za-z0-9_\-]*[A-Za-z])[A-Za-z0-9_\-]{32,}\b"#)

    public static func redact(_ s: String) -> String {
        guard s.count >= 12 else { return s }
        var out = s
        for p in patterns + [opaque] {
            out = p.stringByReplacingMatches(in: out, range: NSRange(out.startIndex..., in: out), withTemplate: mark)
        }
        return out
    }
}

/// A text's paragraphs by style, in words: "line 1 “Piopio test”: 22 pt bold · lines 2–4: 13 pt regular". Read from the
/// app's own fonts, so a check doesn't depend on the model's eyes (the Notes test, 2026-12-12: the picture showed the
/// whole note as title and the model let it pass).
public enum ComputerStyles {
    public struct Paragraph: Equatable, Sendable {
        public let text: String
        public let size: Double
        public let bold: Bool
        public init(text: String, size: Double, bold: Bool) { self.text = text; self.size = size; self.bold = bold }
    }

    public static func describe(_ paragraphs: [Paragraph]) -> String? {
        let numbered = paragraphs.enumerated().filter { !$0.element.text.trimmingCharacters(in: .whitespaces).isEmpty }
        guard !numbered.isEmpty else { return nil }
        var groups: [(first: Int, last: Int, p: Paragraph)] = []
        for (i, p) in numbered {
            if let g = groups.last, g.p.size == p.size, g.p.bold == p.bold { groups[groups.count - 1].last = i } else { groups.append((i, i, p)) }
        }
        func style(_ p: Paragraph) -> String { "\(p.size == p.size.rounded() ? String(Int(p.size)) : String(format: "%.1f", p.size)) pt \(p.bold ? "bold" : "regular")" }
        return groups.prefix(8).map { g in
            let lines = g.first == g.last ? "line \(g.first + 1) “\(g.p.text.count > 24 ? String(g.p.text.prefix(23)) + "…" : g.p.text)”" : "lines \(g.first + 1)–\(g.last + 1)"
            return "\(lines): \(style(g.p))"
        }.joined(separator: " · ") + (groups.count > 8 ? " · …" : "")
    }
}
