import Foundation
import CoreGraphics

// Computer use's map and gate (docs/spec/23 §3, §4), with no Accessibility calls: what the model reads and what it may
// do, decided from plain values so it can be tested. ComputerReader.swift turns a real app into these values.
//
// Invariants:
// - A secure field's value never reaches a map line (it isn't even read: `ComputerNode.secure` nodes carry no value).
// - Refs are stable for an element while it lives (`ComputerRefs`), so a ref the model read still names the same
//   control on its next call; a ref that's gone answers "look again".
// - Coordinates are in the window's picture: window points × `ComputerMap.scale(for:)`, from the window's top left.

/// One element of an app's window, as read from Accessibility. `@unchecked`: `key` holds an AXUIElement, an
/// immutable CF reference that Accessibility allows from any thread.
public struct ComputerNode: @unchecked Sendable {
    public var role: String
    public var subrole: String?
    public var title: String
    public var value: String?
    public var enabled: Bool
    public var focused: Bool
    public var selected: Bool
    /// In screen points (top-left origin, as Accessibility gives them).
    public var frame: CGRect?
    public var actions: [String]
    public var children: [ComputerNode]
    /// A text area's paragraph styles in words (ComputerStyles), when the app tells them.
    public var styles: String?
    /// The identity the ref table keys on (a hash of the AXUIElement in the app; tests use any unique value).
    public var key: AnyHashable

    public init(role: String, subrole: String? = nil, title: String = "", value: String? = nil, enabled: Bool = true, focused: Bool = false, selected: Bool = false, frame: CGRect? = nil, actions: [String] = [], children: [ComputerNode] = [], key: AnyHashable) {
        self.role = role
        self.subrole = subrole
        self.title = title
        self.value = value
        self.enabled = enabled
        self.focused = focused
        self.selected = selected
        self.frame = frame
        self.actions = actions
        self.children = children
        self.key = key
    }

    public var secure: Bool { subrole == "AXSecureTextField" }
}

/// Refs per app: `b4` for the fourth button seen, stable while the element lives.
public final class ComputerRefs: @unchecked Sendable {
    private var byKey: [AnyHashable: String] = [:]
    private var counters: [Character: Int] = [:]
    private let lock = NSLock()

    public init() {}

    public func ref(for key: AnyHashable, role: String) -> String {
        lock.lock()
        defer { lock.unlock() }
        if let r = byKey[key] { return r }
        let letter = ComputerMap.letter(role)
        let n = (counters[letter] ?? 0) + 1
        counters[letter] = n
        let r = "\(letter)\(n)"
        byKey[key] = r
        return r
    }

    /// Whether this table ever gave out `ref` (refs from before a restart weren't).
    public func issued(_ ref: String) -> Bool {
        let clean = ref.trimmingCharacters(in: CharacterSet(charactersIn: "[] "))
        lock.lock()
        defer { lock.unlock() }
        return byKey.values.contains(clean)
    }

    /// The key a ref was given, for acting on it (U2).
    public func key(for ref: String) -> AnyHashable? {
        lock.lock()
        defer { lock.unlock() }
        return byKey.first { $0.value == ref }?.key
    }
}

public enum ComputerMap {
    /// Roles that matter even without a label: the model can act on them.
    static let interactive: Set<String> = ["AXButton", "AXTextField", "AXTextArea", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXComboBox", "AXSlider", "AXMenuItem", "AXMenuBarItem", "AXLink", "AXTab", "AXDisclosureTriangle", "AXIncrementor", "AXSearchField", "AXRow", "AXCell", "AXSegmentedControl", "AXColorWell", "AXDateField"]
    /// Containers worth a line when they have a label (they say where a control is).
    static let landmarks: Set<String> = ["AXWindow", "AXSheet", "AXDialog", "AXGroup", "AXTabGroup", "AXTable", "AXOutline", "AXList", "AXScrollArea", "AXToolbar", "AXSplitGroup", "AXBrowser", "AXWebArea"]

    /// The words the model reads for a role: "button", "text field", "pop-up".
    public static func word(_ role: String, subrole: String?) -> String {
        if subrole == "AXSecureTextField" { return "secure field" }
        if subrole == "AXSearchField" { return "search field" }
        switch role {
        case "AXButton": return "button"
        case "AXTextField": return "text field"
        case "AXTextArea": return "text area"
        case "AXStaticText": return "text"
        case "AXCheckBox": return "checkbox"
        case "AXRadioButton": return "radio"
        case "AXPopUpButton": return "pop-up"
        case "AXMenuButton": return "menu button"
        case "AXComboBox": return "combo box"
        case "AXSlider": return "slider"
        case "AXMenuItem": return "menu item"
        case "AXMenuBarItem": return "menu"
        case "AXLink": return "link"
        case "AXTab", "AXRadioGroup": return "tab"
        case "AXImage": return "image"
        case "AXRow": return "row"
        case "AXCell": return "cell"
        case "AXTable": return "table"
        case "AXOutline": return "outline"
        case "AXList": return "list"
        case "AXSheet": return "sheet"
        case "AXWindow": return "window"
        case "AXToolbar": return "toolbar"
        case "AXGroup": return "group"
        default:
            let bare = role.hasPrefix("AX") ? String(role.dropFirst(2)) : role
            return bare.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1 $2", options: .regularExpression).lowercased()
        }
    }

    /// The ref's letter: b(utton), t(ext field), m(enu), c(heckbox), p(op-up), l(ink), r(ow), x (anything else).
    static func letter(_ role: String) -> Character {
        switch role {
        case "AXButton", "AXMenuButton", "AXDisclosureTriangle", "AXIncrementor", "AXColorWell": "b"
        case "AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXDateField": "t"
        case "AXMenuItem", "AXMenuBarItem", "AXMenu": "m"
        case "AXCheckBox", "AXRadioButton", "AXSwitch": "c"
        case "AXPopUpButton", "AXSegmentedControl", "AXTab", "AXSlider": "p"
        case "AXLink": "l"
        case "AXRow", "AXCell": "r"
        case "AXStaticText": "s"
        default: "x"
        }
    }

    /// Pictures are at most 1280 px wide (23 §3); coordinates follow the picture.
    public static func scale(for window: CGRect) -> CGFloat { min(1, 1280 / max(1, window.width)) }

    /// A long value as its start, its end and its length: a change anywhere in a document shows in the map, so "what
    /// changed" after typing isn't fooled by a text whose first words stayed the same.
    static func ends(_ s: String) -> String {
        let one = s.replacingOccurrences(of: "\n", with: " ⏎ ").trimmingCharacters(in: .whitespaces)
        guard one.count > 80 else { return "value=\"\(one)\"" }
        let lines = s.components(separatedBy: "\n").count
        return "value=\"\(one.prefix(48))…\(one.suffix(28))\" (\(s.count) characters\(lines > 1 ? ", \(lines) lines" : ""))"
    }

    static func clip(_ s: String, _ n: Int) -> String {
        let one = s.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
        return one.count > n ? String(one.prefix(n - 1)) + "…" : one
    }

    /// One line for a node: `[b4] button "Export…" @(640,120)`, with value and state.
    static func line(_ n: ComputerNode, ref: String, window: CGRect, depth: Int) -> String {
        var s = "\(String(repeating: "  ", count: min(depth, 6)))[\(ref)] \(word(n.role, subrole: n.subrole))"
        if !n.title.isEmpty { s += " \"\(clip(ComputerSecrets.redact(n.title), 80))\"" }
        // A secure field shows that it's there, never its value (23 §4.2).
        if !n.secure, let v = n.value, !v.isEmpty, v != n.title { s += " \(ends(ComputerSecrets.redact(v)))" }
        var state: [String] = []
        if !n.enabled { state.append("disabled") }
        if n.focused { state.append("focused") }
        if n.selected { state.append("selected") }
        if !state.isEmpty { s += " (\(state.joined(separator: ", ")))" }
        if let styles = n.styles { s += " styles: \(styles)" }
        // Points only for what's in the window's picture (a menu item lives elsewhere on screen).
        if let f = n.frame, f.width > 0, f.height > 0, f.intersects(window) {
            let k = scale(for: window)
            s += " @(\(Int(((f.midX - window.minX) * k).rounded())),\(Int(((f.midY - window.minY) * k).rounded())))"
        }
        return s
    }

    /// Whether a node earns a line: interactive roles always (when visible), text and landmarks when they say something.
    static func worthALine(_ n: ComputerNode) -> Bool {
        if interactive.contains(n.role) || n.secure { return true }
        if n.role == "AXStaticText" { return !(n.value ?? n.title).isEmpty }
        if landmarks.contains(n.role) || n.role == "AXImage" { return !n.title.isEmpty }
        return false
    }

    /// The window's map, pruned to what's inside the window (23 §3, U0: maps reached 5,000 elements). Static text that
    /// only repeats its parent's label is dropped. Returns the lines and how many weren't shown past `limit`.
    public static func render(_ root: ComputerNode, window: CGRect, refs: ComputerRefs, limit: Int = 300) -> (lines: [String], hidden: Int) {
        var lines: [String] = []
        var hidden = 0
        func visible(_ n: ComputerNode) -> Bool {
            guard let f = n.frame else { return true }
            if f.width <= 0 || f.height <= 0 { return n.role == "AXMenuItem" ? false : !n.children.isEmpty }
            return f.intersects(window.insetBy(dx: -1, dy: -1))
        }
        func go(_ n: ComputerNode, _ depth: Int, parentLabel: String) {
            guard visible(n) else { return }
            var next = depth
            if worthALine(n), !(n.role == "AXStaticText" && (n.value ?? n.title) == parentLabel) {
                if lines.count < limit {
                    lines.append(line(n, ref: refs.ref(for: n.key, role: n.role), window: window, depth: depth))
                } else {
                    hidden += 1
                }
                next += 1
            }
            for c in n.children { go(c, next, parentLabel: n.title) }
        }
        go(root, 0, parentLabel: "")
        return (lines, hidden)
    }

    /// Lines for nodes whose label or value contains `text` (case and accents ignored), across `roots`.
    public static func find(_ text: String, in roots: [ComputerNode], window: CGRect, refs: ComputerRefs, limit: Int = 40) -> [String] {
        let needle = text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        var out: [String] = []
        func go(_ n: ComputerNode) {
            guard out.count < limit else { return }
            let hay = [ComputerSecrets.redact(n.title), n.secure ? "" : ComputerSecrets.redact(n.value ?? "")].joined(separator: " ").folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            if !needle.isEmpty, hay.contains(needle), worthALine(n) || !n.title.isEmpty {
                out.append(line(n, ref: refs.ref(for: n.key, role: n.role), window: window, depth: 0))
            }
            n.children.forEach(go)
        }
        roots.forEach(go)
        return out
    }

    /// Whether any node's label or value contains `text` (for computer_wait).
    public static func contains(_ text: String, in roots: [ComputerNode]) -> Bool {
        !find(text, in: roots, window: .zero, refs: ComputerRefs(), limit: 1).isEmpty
    }

    /// Secure fields' frames in a window, in picture pixels, for covering them in its picture (23 §4.2).
    public static func secureFrames(_ root: ComputerNode, window: CGRect, pixelScale: CGFloat) -> [CGRect] {
        var out: [CGRect] = []
        func go(_ n: ComputerNode) {
            if n.secure, let f = n.frame { out.append(CGRect(x: (f.minX - window.minX) * pixelScale, y: (f.minY - window.minY) * pixelScale, width: f.width * pixelScale, height: f.height * pixelScale)) }
            n.children.forEach(go)
        }
        go(root)
        return out
    }
}

/// What a call may do in an app, from the levels the engine sent (23 §4.4). The engine owns the grants; this is the
/// app's check that it doesn't do more than they allow.
public enum ComputerGate {
    public enum Need: String, Sendable { case see, use, each, full, away }
    public enum Answer: Equatable, Sendable {
        case allowed
        /// The engine asks the user, then calls again.
        case needs(Need)
        /// Never, or blocked in Settings: no asking.
        case refused(String)
    }

    /// `levels` by bundle id, as sent; `approved` is an app the user just allowed for this one call.
    public static func check(_ id: String, name: String, need: Need, levels: [String: String], never: Set<String>, approved: String?, ownBundle: String?) -> Answer {
        if never.contains(id) || id == ownBundle { return .refused("\(name) is never available to computer use.") }
        let level = levels[id]
        if level == "blocked" { return .refused("\(name) is blocked in Settings › Computer use.") }
        // The user (or an agent's owner) just allowed this one call, whatever it needed.
        if approved == id { return .allowed }
        switch need {
        case .see:
            return level == nil ? .needs(.see) : .allowed
        case .use, .each:
            guard let level, level != "see" else { return .needs(.use) }
            if level == "ask", approved != id { return .needs(.each) }
            return .allowed
        case .full:
            guard let level, level != "see" else { return .needs(.use) }
            return level == "full" ? .allowed : .needs(.full)
        case .away:
            return .needs(.away)
        }
    }
}
