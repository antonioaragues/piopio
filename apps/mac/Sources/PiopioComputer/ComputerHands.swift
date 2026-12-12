import AppKit
import ApplicationServices

// Acting in an app beside you (docs/spec/23 CU5, U2): Accessibility actions and events posted to that app's process.
// It never moves the pointer, never brings the app forward and never touches the clipboard (U0: 14 of 15 cases work
// this way; pointer-only clicks are U3's full control).
//
// Invariants:
// - Nothing is typed into, or set on, a secure field: `ComputerActionError.secure` instead (a hand-off).
// - A ref acts only on the app it was read from (the element's pid is checked).
// - Each method only acts; the caller checks grants, the never list and the destructive net first (ComputerCenter).

public enum ComputerActionError: Error, CustomStringConvertible {
    case staleRef(String), wrongApp(String), secure, notFound(String), failed(String), keys(String), disabled(String)
    public var description: String {
        switch self {
        case .staleRef(let r): "[\(r)] is gone (the window changed). Look again with computer_see."
        case .wrongApp(let r): "[\(r)] belongs to another app. Use refs from this app's map."
        case .secure: "That's a password field. Piopio never types or reads passwords: ask the user to fill it in, then go on."
        case .notFound(let what): "Couldn't find \(what)."
        case .failed(let what): what
        case .keys(let piece): "Don't know the key “\(piece)”. Use names like Return, Tab, Escape, Up, cmd+s."
        case .disabled(let path): "“\(path)” is disabled now."
        }
    }
}

public final class ComputerHands: @unchecked Sendable {
    public static let shared = ComputerHands()
    public init() {}

    // MARK: Refs

    /// The element a ref names, checked: still alive, in this app.
    public func element(_ ref: String, refs: ComputerRefs, app: ComputerTarget) throws -> AXUIElement {
        let clean = ref.trimmingCharacters(in: CharacterSet(charactersIn: "[] "))
        guard let key = refs.key(for: clean) else { throw ComputerActionError.staleRef(clean) }
        let obj = key.base as AnyObject
        guard CFGetTypeID(obj) == AXUIElementGetTypeID() else { throw ComputerActionError.staleRef(clean) }
        let el = obj as! AXUIElement
        var pid: pid_t = 0
        AXUIElementGetPid(el, &pid)
        guard pid == app.pid else { throw ComputerActionError.wrongApp(clean) }
        var role: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &role) == .success else { throw ComputerActionError.staleRef(clean) }
        return el
    }

    public static func label(_ el: AXUIElement) -> String {
        ComputerReader.string(el, kAXTitleAttribute).flatMap { $0.isEmpty ? nil : $0 } ?? ComputerReader.string(el, kAXDescriptionAttribute) ?? ""
    }

    static func secure(_ el: AXUIElement) -> Bool { ComputerReader.string(el, kAXSubroleAttribute) == "AXSecureTextField" }

    /// A press the destructive net should stop at (23 §4.3): a risky label, or the default button of a sheet.
    public static func risky(_ el: AXUIElement) -> Bool {
        if ComputerSafety.risky(label(el)) { return true }
        var node: AXUIElement? = el
        for _ in 0..<12 {
            guard let n = node, let parent = ComputerReader.attr(n, kAXParentAttribute) else { break }
            let p = parent as! AXUIElement
            if ComputerReader.string(p, kAXRoleAttribute) == "AXSheet" {
                if let def = ComputerReader.attr(p, kAXDefaultButtonAttribute) { return CFEqual(def, el) }
                return false
            }
            node = p
        }
        return false
    }

    // MARK: Actions

    /// Presses a control (the accessibility action; rows and cells are selected instead).
    public func press(_ el: AXUIElement) throws -> String {
        let name = Self.label(el)
        let names = ComputerReader.actions(el)
        let role = ComputerReader.string(el, kAXRoleAttribute) ?? ""
        let action = names.contains(kAXPressAction) ? kAXPressAction : names.contains(kAXPickAction) ? kAXPickAction : names.contains(kAXConfirmAction) ? kAXConfirmAction : nil
        if let action {
            let err = AXUIElementPerformAction(el, action as CFString)
            guard err == .success else { throw ComputerActionError.failed("The press didn't go through (\(err.rawValue)). It may need the pointer (computer_click).") }
        } else if role == "AXRow" || role == "AXCell" {
            AXUIElementSetAttributeValue(el, kAXSelectedAttribute as CFString, kCFBooleanTrue)
        } else {
            throw ComputerActionError.failed("“\(name)” can't be pressed from the background. It may need the pointer (computer_click).")
        }
        return name.isEmpty ? "Pressed it" : "Pressed “\(name)”"
    }

    /// Sets a field's text, a checkbox, a slider or a pop-up's choice.
    public func set(_ el: AXUIElement, _ value: Any) throws -> String {
        guard !Self.secure(el) else { throw ComputerActionError.secure }
        let role = ComputerReader.string(el, kAXRoleAttribute) ?? ""
        let name = Self.label(el)
        switch role {
        case "AXCheckBox", "AXRadioButton", "AXSwitch":
            let want: Bool = switch value {
            case let b as Bool: b
            case let n as Double: n != 0
            case let s as String: ["true", "on", "yes", "1", "checked", "sí", "si"].contains(s.lowercased())
            default: true
            }
            let now = ((ComputerReader.attr(el, kAXValueAttribute) as? NSNumber)?.intValue ?? 0) != 0
            if now != want { _ = try press(el) }
            return "\(want ? "Checked" : "Unchecked") “\(name)”"
        case "AXPopUpButton", "AXComboBox", "AXMenuButton":
            let choice = "\(value)"
            guard AXUIElementPerformAction(el, kAXPressAction as CFString) == .success else { throw ComputerActionError.failed("Couldn't open “\(name)”.") }
            Thread.sleep(forTimeInterval: 0.25)
            let menu = (ComputerReader.attr(el, kAXChildrenAttribute) as? [AXUIElement])?.first { ComputerReader.string($0, kAXRoleAttribute) == "AXMenu" }
            let items = menu.flatMap { ComputerReader.attr($0, kAXChildrenAttribute) as? [AXUIElement] } ?? []
            if let item = items.first(where: { Self.same(Self.label($0), choice) }) {
                AXUIElementPerformAction(item, kAXPressAction as CFString)
                return "Chose “\(Self.label(item))” in “\(name)”"
            }
            if let menu { AXUIElementPerformAction(menu, kAXCancelAction as CFString) }
            throw ComputerActionError.notFound("“\(choice)” in “\(name)”: its choices are \(items.map { "“\(Self.label($0))”" }.filter { $0 != "“”" }.joined(separator: ", "))")
        case "AXSlider", "AXIncrementor":
            guard let n = (value as? Double) ?? Double("\(value)") else { throw ComputerActionError.failed("“\(name)” takes a number.") }
            let err = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, NSNumber(value: n))
            guard err == .success else { throw ComputerActionError.failed("Couldn't set “\(name)” (\(err.rawValue)).") }
            return "Set “\(name)” to \(n)"
        default:
            let text = "\(value)"
            let err = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, text as CFString)
            guard err == .success else { throw ComputerActionError.failed("Couldn't set “\(name)” (\(err.rawValue)). Try pressing it, then computer_type.") }
            var said = "Set “\(name.isEmpty ? "the field" : name)” to “\(text.count > 60 ? String(text.prefix(59)) + "…" : text)”"
            // A rich text's paragraphs may all take the first one's style (Notes makes them all title): say so plainly.
            if role == "AXTextArea", text.contains("\n") {
                Thread.sleep(forTimeInterval: 0.2)
                if let styles = ComputerReader.styles(el) { said += ". Styles now: \(styles)" }
            }
            return said
        }
    }

    /// Selects text in a text area: the first occurrence of `text`, or whole lines `from`…`to` (1-based).
    public func select(_ el: AXUIElement, text: String?, from: Int?, to: Int?) throws -> String {
        guard !Self.secure(el) else { throw ComputerActionError.secure }
        let value = (ComputerReader.valueText(ComputerReader.attr(el, kAXValueAttribute)) ?? "") as NSString
        var range: NSRange
        var said: String
        if let text, !text.isEmpty {
            range = value.range(of: text, options: [.caseInsensitive])
            guard range.location != NSNotFound else { throw ComputerActionError.notFound("“\(text)” in that text") }
            said = "“\(text.count > 40 ? String(text.prefix(39)) + "…" : text)”"
        } else if let from {
            let last = max(from, to ?? from)
            var starts: [Int] = [0]
            for i in 0..<value.length where value.character(at: i) == 10 { starts.append(i + 1) }
            guard from >= 1, from <= starts.count else { throw ComputerActionError.notFound("line \(from): the text has \(starts.count) lines") }
            let end = last < starts.count ? starts[last] - 1 : value.length
            range = NSRange(location: starts[from - 1], length: max(0, end - starts[from - 1]))
            said = from == last ? "line \(from)" : "lines \(from)–\(min(last, starts.count))"
        } else {
            throw ComputerActionError.failed("Say what to select: `text`, or lines `from` and `to`.")
        }
        AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        var cf = CFRange(location: range.location, length: range.length)
        guard let ax = AXValueCreate(.cfRange, &cf), AXUIElementSetAttributeValue(el, kAXSelectedTextRangeAttribute as CFString, ax) == .success else {
            throw ComputerActionError.failed("Couldn't select in that text.")
        }
        return "Selected \(said)"
    }

    /// Chooses a menu item by its path, from the app's menu bar, without bringing the app forward.
    public func menu(_ app: ComputerTarget, path: [String]) throws -> String {
        let root = AXUIElementCreateApplication(app.pid)
        guard let bar = ComputerReader.attr(root, kAXMenuBarAttribute) else { throw ComputerActionError.notFound("\(app.name)'s menu bar") }
        var current = bar as! AXUIElement
        for (i, title) in path.enumerated() {
            var children = (ComputerReader.attr(current, kAXChildrenAttribute) as? [AXUIElement]) ?? []
            // A menu bar item and a menu item with a submenu hold an AXMenu: look inside it.
            if children.count == 1, ComputerReader.string(children[0], kAXRoleAttribute) == "AXMenu" {
                children = (ComputerReader.attr(children[0], kAXChildrenAttribute) as? [AXUIElement]) ?? []
            }
            guard let next = children.first(where: { Self.same(Self.label($0), title) }) else {
                let have = children.map(Self.label).filter { !$0.isEmpty }.prefix(25).map { "“\($0)”" }.joined(separator: ", ")
                throw ComputerActionError.notFound("“\(title)” in \(i == 0 ? "\(app.name)'s menu bar" : "“\(path[i - 1])”"). There: \(have)")
            }
            if i == path.count - 1 {
                if (ComputerReader.attr(next, kAXEnabledAttribute) as? Bool) == false { throw ComputerActionError.disabled(path.joined(separator: " › ")) }
                let err = AXUIElementPerformAction(next, kAXPressAction as CFString)
                guard err == .success else { throw ComputerActionError.failed("The menu item didn't go through (\(err.rawValue)).") }
            }
            current = next
        }
        return "Chose \(path.joined(separator: " › "))"
    }

    /// Types into the app's focused field, as key events to its process (the clipboard is never used). A line break is
    /// a real Return key (a "\n" character typed as text isn't one in most apps).
    public func type(_ app: ComputerTarget, _ text: String) throws -> String {
        let root = AXUIElementCreateApplication(app.pid)
        let focused = ComputerReader.attr(root, kAXFocusedUIElementAttribute).map { $0 as! AXUIElement }
        if let focused, Self.secure(focused) { throw ComputerActionError.secure }
        Self.post(text, to: app.pid)
        let into = focused.map { el -> String in
            let name = Self.label(el)
            return name.isEmpty ? " into the focused \(ComputerMap.word(ComputerReader.string(el, kAXRoleAttribute) ?? "", subrole: nil))" : " into “\(name)”"
        } ?? ""
        return "Typed “\(text.count > 60 ? String(text.prefix(59)) + "…" : text)”\(into)"
    }

    /// Text as key events to a process: characters as Unicode, each line break as a Return key.
    static func post(_ text: String, to pid: pid_t) {
        for (i, line) in text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n").enumerated() {
            if i > 0 {
                for down in [true, false] { CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: down)?.postToPid(pid) }
                usleep(20_000)
            }
            for ch in line.utf16 {
                for down in [true, false] {
                    guard let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { continue }
                    var unit = ch
                    e.keyboardSetUnicodeString(stringLength: 1, unicodeString: &unit)
                    e.postToPid(pid)
                }
                usleep(6_000)
            }
        }
    }

    /// Sends keys or shortcuts to the app's process.
    public func keys(_ app: ComputerTarget, _ keys: String) throws -> String {
        let chords: [ComputerKeys.Chord]
        switch ComputerKeys.parse(keys) {
        case .success(let c): chords = c
        case .failure(let e): throw ComputerActionError.keys(e.piece)
        }
        for c in chords {
            for down in [true, false] {
                guard let e = CGEvent(keyboardEventSource: nil, virtualKey: c.code, keyDown: down) else { continue }
                e.flags = c.flags
                e.postToPid(app.pid)
                usleep(15_000)
            }
        }
        return "Pressed \(keys)"
    }

    /// Scrolls a scroll area (the one holding `el`, or the main window's first) by `by` lines, through its scroll bar.
    public func scroll(_ app: ComputerTarget, around el: AXUIElement?, by: Double) throws -> String {
        let root = AXUIElementCreateApplication(app.pid)
        let window = ComputerReader.attr(root, kAXMainWindowAttribute).map { $0 as! AXUIElement } ?? root
        func area(_ start: AXUIElement) -> AXUIElement? {
            var node: AXUIElement? = start
            for _ in 0..<15 {
                guard let n = node else { return nil }
                if ComputerReader.string(n, kAXRoleAttribute) == "AXScrollArea" { return n }
                node = ComputerReader.attr(n, kAXParentAttribute).map { $0 as! AXUIElement }
            }
            return nil
        }
        func firstArea(_ n: AXUIElement, depth: Int = 0) -> AXUIElement? {
            if ComputerReader.string(n, kAXRoleAttribute) == "AXScrollArea" { return n }
            guard depth < 12 else { return nil }
            for c in (ComputerReader.attr(n, kAXChildrenAttribute) as? [AXUIElement]) ?? [] { if let f = firstArea(c, depth: depth + 1) { return f } }
            return nil
        }
        guard let target = el.flatMap(area) ?? firstArea(window) else { throw ComputerActionError.notFound("something to scroll") }
        guard let bar = ComputerReader.attr(target, kAXVerticalScrollBarAttribute), let now = ComputerReader.attr(bar as! AXUIElement, kAXValueAttribute) as? NSNumber else {
            throw ComputerActionError.failed("That view has no scroll bar to move from the background.")
        }
        let next = min(1, max(0, now.doubleValue + by * 0.05))
        AXUIElementSetAttributeValue(bar as! AXUIElement, kAXValueAttribute as CFString, NSNumber(value: next))
        return next == now.doubleValue ? "Already at the \(by > 0 ? "end" : "top")" : "Scrolled \(by > 0 ? "down" : "up")"
    }

    /// Launches an app, or shows it, without bringing it in front of the user's work.
    public static func open(bundleID: String) async throws -> String {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else { throw ComputerActionError.notFound("the app \(bundleID)") }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = false
        let app = try await NSWorkspace.shared.openApplication(at: url, configuration: config)
        return "Opened \(app.localizedName ?? bundleID)"
    }

    /// An installed app's bundle id by its name in any language ("Calendar", "Calendario"), for opening one not running.
    public static func installed(named raw: String) -> (id: String, name: String)? {
        let q = raw.lowercased()
        let dirs = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "\(NSHomeDirectory())/Applications"]
        for dir in dirs {
            for file in (try? FileManager.default.contentsOfDirectory(atPath: dir)) ?? [] where file.hasSuffix(".app") {
                let url = URL(fileURLWithPath: dir).appending(path: file)
                guard let bundle = Bundle(url: url), let id = bundle.bundleIdentifier else { continue }
                let names = [url.deletingPathExtension().lastPathComponent, FileManager.default.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: ""), bundle.infoDictionary?["CFBundleName"] as? String].compactMap { $0 }
                if id.lowercased() == q || names.contains(where: { $0.lowercased() == q }) { return (id, names[1]) }
            }
        }
        return nil
    }

    /// Menu titles and choices compared loosely: case, accents and a trailing "…" don't matter.
    static func same(_ a: String, _ b: String) -> Bool {
        func norm(_ s: String) -> String {
            s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).replacingOccurrences(of: "…", with: "").replacingOccurrences(of: "...", with: "").trimmingCharacters(in: .whitespaces)
        }
        return !a.isEmpty && norm(a) == norm(b)
    }
}
