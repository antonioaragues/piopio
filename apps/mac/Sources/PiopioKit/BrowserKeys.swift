/// Which keys Piopio's browser presses for the model (`browser_key`, docs/spec/22 §4.1). Never paste: it would put the
/// user's clipboard in the page. In a password, code or payment field only keys that move focus or the caret, or
/// submit: no text, no deleting what the user typed, no shortcuts beyond Shift.
public enum BrowserKeys {
    /// Paste in any of its forms (⌘V, ⇧⌘V, ⌥⇧⌘V…), as a key spec writes it ("cmd+v", "Meta+Shift+V").
    public static func isPaste(_ spec: String) -> Bool {
        let p = parts(spec)
        return p.last == "v" && p.dropLast().contains { ["cmd", "command", "meta"].contains($0) }
    }

    /// A key a secret field may get from Piopio.
    public static func movesOnly(_ spec: String) -> Bool {
        let p = parts(spec)
        guard let key = p.last, p.dropLast().allSatisfy({ $0 == "shift" }) else { return false }
        return ["tab", "enter", "return", "escape", "esc", "arrowup", "arrowdown", "arrowleft", "arrowright", "pageup", "pagedown", "home", "end"].contains(key)
    }

    /// "cmd+shift+v" → ["cmd", "shift", "v"], lowercase.
    static func parts(_ spec: String) -> [String] {
        spec.lowercased().split(separator: "+", omittingEmptySubsequences: false).map(String.init)
    }
}
