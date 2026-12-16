import CoreGraphics
import Testing
@testable import PiopioComputer

@Test func shortcutsBecomeKeyCodes() throws {
    let save = try ComputerKeys.parse("cmd+shift+s").get()
    #expect(save == [ComputerKeys.Chord(code: 1, flags: [.maskCommand, .maskShift])])
    #expect(try ComputerKeys.parse("Return Tab").get().map(\.code) == [36, 48])
    #expect(try ComputerKeys.parse("⌘K").get() == [ComputerKeys.Chord(code: 40, flags: .maskCommand)])
    #expect(try ComputerKeys.parse("⌘⇧S").get() == save)
    #expect(try ComputerKeys.parse("cmd+k").get() == [ComputerKeys.Chord(code: 40, flags: .maskCommand)])
    #expect(try ComputerKeys.parse("Escape").get().first?.code == 53)
    if case .failure(let e) = ComputerKeys.parse("cmd+launchrockets") { #expect(e.piece == "cmd+launchrockets") } else { Issue.record("should fail") }
    if case .success = ComputerKeys.parse("cmd+shift") { Issue.record("modifiers alone aren't a key") }
}

/// 23 §4.3: what asks before a press, in English and Spanish, and what doesn't.
@Test func theNetCatchesRiskyLabelsButNotEveryDialog() {
    for label in ["Delete", "Delete 212 Items", "Empty Trash", "Send", "Enviar", "Eliminar nota", "Cerrar sesión", "Buy now", "Move to Trash and Delete"] {
        #expect(ComputerSafety.risky(label), "\(label) should ask")
    }
    for label in ["OK", "Aceptar", "Cancel", "Add one", "Export…", "Replace All", "Order by Date", "Sender", "Deleted items", "Delete all…", "Eliminar...", ""] {
        #expect(!ComputerSafety.risky(label), "\(label) shouldn't ask")
    }
    #expect(ComputerSafety.risky(path: ["Edit", "Delete"]))
    #expect(!ComputerSafety.risky(path: ["File", "Delete…"]))
    #expect(!ComputerSafety.risky(path: ["File", "Export To", "PDF…"]))
}

@Test func afterAnActionItSaysWhatChanged() {
    let before = ["[x1] window \"Fixture\"", "  [s1] text value=\"Count: 0\"", "  [b1] button \"Add one\""]
    let after = ["[x1] window \"Fixture\"", "  [s1] text value=\"Count: 1\"", "  [b1] button \"Add one\""]
    #expect(ComputerChanges.report("Pressed “Add one”", before: before, after: after) == "Pressed “Add one”. Changed:\n[s1] text value=\"Count: 1\"\n(1 line gone from the map)")
    #expect(ComputerChanges.report("Pressed “Add one”", before: before, after: before).contains("Nothing changed"))
}

/// What reached the model from a note's preview on 2026-12-12, and others like it, comes out hidden.
@Test func keysAndTokensAreHiddenFromTheMap() {
    let samples = [
        "Fal.ai key: fal_s8Hn2kLq9Zp3Xw7Vb4Nc1Md6",
        "token ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
        "AKIAIOSFODNN7EXAMPLE",
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
        "secret 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc",
    ]
    for s in samples {
        let r = ComputerSecrets.redact(s)
        #expect(r.contains(ComputerSecrets.mark), "\(s) should be hidden")
        #expect(!r.contains("s8Hn2k") && !r.contains("A1b2C3") && !r.contains("IOSFODNN") && !r.contains("dozjgN") && !r.contains("9f8e7d6c"))
    }
    for s in ["Piopio test", "Madrid, Saturday 12 December: clear and cold", "https://example.com/docs/getting-started", "Meeting at 10:30 with Ana", "Invoice A-311 for €1,240"] {
        #expect(ComputerSecrets.redact(s) == s, "\(s) should stay")
    }
    let window = CGRect(x: 0, y: 0, width: 400, height: 400)
    let line = ComputerMap.line(ComputerNode(role: "AXStaticText", value: samples[0], key: AnyHashable(1)), ref: "s7", window: window, depth: 0)
    #expect(line.contains("Fal.ai key: [hidden: looks like a key]"))
}

@Test func paragraphStylesReadAsWords() {
    typealias P = ComputerStyles.Paragraph
    let allTitle = [P(text: "Piopio new 2", size: 22, bold: true), P(text: "Madrid, Saturday", size: 22, bold: true), P(text: "", size: 22, bold: true), P(text: "No rain", size: 22, bold: true)]
    #expect(ComputerStyles.describe(allTitle) == "lines 1–4: 22 pt bold")
    let right = [P(text: "Piopio new 2", size: 22, bold: true), P(text: "Madrid, Saturday", size: 13, bold: false), P(text: "No rain", size: 13, bold: false)]
    #expect(ComputerStyles.describe(right) == "line 1 “Piopio new 2”: 22 pt bold · lines 2–3: 13 pt regular")
    #expect(ComputerStyles.describe([]) == nil)
}

/// Full control's clicks land where the model pointed in the window's picture (ComputerMap's coordinates).
@Test func picturePointsBecomeScreenPoints() {
    // A 2560-point-wide window is pictured at 1280: a point in the picture is half its distance in the window.
    let wide = CGRect(x: 100, y: 50, width: 2560, height: 1440)
    #expect(ComputerPointer.screenPoint(x: 640, y: 100, window: wide) == CGPoint(x: 1380, y: 250))
    let small = CGRect(x: 200, y: 200, width: 400, height: 552)
    #expect(ComputerPointer.screenPoint(x: 196, y: 330, window: small) == CGPoint(x: 396, y: 530))
}

/// macOS 27.3 (spec 48 §2.1, U0b): the refusal names the app and where it's allowed, and keeps the phrase the app's
/// composer notice keys on (ThreadModel.swift, BlockedPermission) to offer Open System Settings.
@Test func macOSRefusingAnAppSaysWhereToAllowIt() {
    let text = ComputerReaderError.notAllowed("Notas").description
    #expect(text.contains("hasn't allowed Piopio to control Notas"))
    #expect(text.contains("System & App Protection Override"))
    // Before 27.3 the one permission keeps its own phrase.
    #expect(ComputerReaderError.notTrusted.description.contains("doesn't have the Accessibility permission"))
}

/// On this Mac's macOS the per-app key is either there (27.3 and later) or not, and asking about one app never
/// crashes (27.2 crashed with the key, 2026-12-12). Every-app permission implies each app's.
@Test func perAppTrustAnswersWithoutCrashing() {
    let one = ComputerReader.trusted(for: "com.apple.Notes")
    if ComputerReader.trustedForAll { #expect(one) }
    if !ComputerReader.perApp { #expect(one == ComputerReader.trusted) }
}
