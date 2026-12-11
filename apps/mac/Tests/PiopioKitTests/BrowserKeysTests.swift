import Testing
@testable import PiopioKit

@Test func pasteIsNeverPressedInAnyForm() {
    for spec in ["cmd+v", "Cmd+V", "meta+v", "command+v", "cmd+shift+v", "alt+shift+cmd+v", "shift+meta+V"] { #expect(BrowserKeys.isPaste(spec), "\(spec)") }
    for spec in ["v", "shift+v", "ctrl+v", "cmd+a", "cmd+c", "Enter"] { #expect(!BrowserKeys.isPaste(spec), "\(spec)") }
}

@Test func aSecretFieldTakesOnlyKeysThatMove() {
    for spec in ["Tab", "shift+Tab", "Enter", "Return", "Escape", "ArrowDown", "PageDown", "Home", "End"] { #expect(BrowserKeys.movesOnly(spec), "\(spec)") }
    for spec in ["a", "A", "Space", "Backspace", "Delete", "cmd+a", "cmd+v", "alt+ArrowLeft", "ctrl+Tab", "1", "+"] { #expect(!BrowserKeys.movesOnly(spec), "\(spec)") }
}
