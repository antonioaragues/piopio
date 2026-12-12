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
