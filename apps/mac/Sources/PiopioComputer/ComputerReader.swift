import AppKit
import ApplicationServices
import ScreenCaptureKit

// Reading a real app (docs/spec/23 §7, U0's "our own layer over Apple's APIs"): its windows through Accessibility,
// turned into `ComputerNode`s, and one window's picture through ScreenCaptureKit. It never acts: acting is U2.
//
// Invariants:
// - A secure field's value is never read (`AXSecureTextField`: its AXValue isn't asked for).
// - Reads are bounded: `maxElements` per window, `maxDepth`, and a messaging timeout per app, so a hung app can't
//   hang the conversation.
// - Chromium and Electron apps build their tree only when asked (`AXManualAccessibility`), set once per process.

public struct ComputerTarget: Sendable, Equatable {
    public let pid: pid_t
    public let bundleID: String
    public let name: String
    public init(pid: pid_t, bundleID: String, name: String) { self.pid = pid; self.bundleID = bundleID; self.name = name }
}

public struct ComputerWindow: Sendable {
    public let title: String
    public let frame: CGRect
    public let root: ComputerNode
    public let main: Bool
}

public enum ComputerReaderError: Error, CustomStringConvertible {
    case notTrusted, notAllowed(String), notRunning(String), noWindow(String), locked, unreadable(String)
    public var description: String {
        switch self {
        case .notTrusted: "Piopio doesn't have the Accessibility permission, so it can't read other apps. The user can allow it in System Settings › Privacy & Security › Accessibility (Settings › Tools › Computer use has a button)."
        // macOS 27.3 and later (spec 48 §2.1): the one permission became one per app. ThreadModel's BlockedPermission
        // keys on "hasn't allowed Piopio to control".
        // U0b (2026-12-17): macOS shows a window only for an app set to Ask First ("Allow until tomorrow"); an app not
        // in Piopio's list shows none, so the steps are spelled out.
        case .notAllowed(let name): "macOS hasn't allowed Piopio to control \(name) yet, so it can't read or use it. If macOS is showing the user a question about Piopio and \(name), they answer it there. Otherwise they allow it in System Settings › Privacy & Security › System & App Protection Override: Piopio (or + › Recently Requested › Piopio) › Choose Apps › add \(name) › Always. Tell them this, and try again once they say it's allowed."
        case .notRunning(let name): "\(name) isn't running. Ask the user to open it."
        case .noWindow(let name): "\(name) has no window open."
        case .locked: "The Mac is locked, so nothing can be read now. It goes on when the user unlocks it."
        case .unreadable(let name): "\(name) didn't answer (it may be busy). Try again in a moment."
        }
    }
}

public final class ComputerReader: @unchecked Sendable {
    public static let shared = ComputerReader()

    public var maxElements = 2500
    public var maxDepth = 40
    private var manualAccessibility: Set<pid_t> = []
    private let lock = NSLock()

    public init() {}

    // MARK: Permissions and state

    /// Before macOS 27.3: the Accessibility permission, for every app. From 27.3: allowed to control at least one app
    /// (Apple's header). Use `trusted(for:)` before reading or acting in an app.
    public static var trusted: Bool { AXIsProcessTrusted() }
    public static var canCapture: Bool { CGPreflightScreenCaptureAccess() }

    /// macOS 27.3 grants control app by app: System & App Protection Override, each app Always or Ask First (spec 48
    /// §2.1, U0b). The keys are looked up at runtime: Xcode's 27.2 SDK doesn't declare them, and passing the target key
    /// to 27.2 crashes (seen 2026-12-12), so where the symbol is missing the old single permission applies.
    public static let perApp: Bool = targetKey != nil

    private static func constant(_ name: String) -> String? {
        guard #available(macOS 27.3, *),
              let p = dlsym(dlopen("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices", RTLD_NOW), name)
        else { return nil }
        return p.assumingMemoryBound(to: CFString.self).pointee as String
    }
    private static let targetKey = constant("kAXTrustedCheckOptionTargetBundleIdentifier")
    /// "All applications", whose value Apple says not to rely on.
    private static let allApps = constant("kAXTrustedCheckTargetAllApplications")

    /// Whether Piopio may control this app now. Advisory, as Apple says: an app can still refuse a request
    /// (kAXErrorAPIDisabled). Not cached: the user can change it at any time.
    public static func trusted(for bundleID: String) -> Bool {
        guard let targetKey else { return AXIsProcessTrusted() }
        return AXIsProcessTrustedWithOptions([targetKey: bundleID] as CFDictionary)
    }

    /// The user allowed "Control your entire Mac and all apps" (27.3), or Accessibility before it.
    public static var trustedForAll: Bool {
        guard let targetKey, let allApps else { return AXIsProcessTrusted() }
        return AXIsProcessTrustedWithOptions([targetKey: allApps] as CFDictionary)
    }

    /// Before 27.3, macOS's Accessibility prompt. From 27.3 nothing: Piopio never asks to control every app; it asks
    /// for each app with `requestTrust(for:)` once the user has allowed that app in Piopio.
    public static func requestTrust() {
        guard !perApp else { return }
        _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }

    /// macOS 27.3: asks macOS about this one app. U0b (2026-12-17): it shows no window; it lists Piopio under
    /// Recently Requested in the override's + menu, where the user adds it. Before 27.3, `requestTrust()`.
    public static func requestTrust(for bundleID: String) {
        guard let targetKey else { return requestTrust() }
        _ = AXIsProcessTrustedWithOptions([targetKey: bundleID, "AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }

    /// The screen is locked, or another user's session is in front (23 §4.2: locked means stop).
    public static var locked: Bool {
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
        if (session["CGSSessionScreenIsLocked"] as? Bool) == true { return true }
        return (session[kCGSessionOnConsoleKey as String] as? Bool) == false
    }

    /// macOS 27.3: one real request to the app. For an app set to Ask First, this is what makes macOS ask "Allow
    /// Piopio to control … temporarily?" (Allow until tomorrow): the trust check alone says no and asks nothing (U0b).
    public func knock(_ app: ComputerTarget) {
        _ = Self.attr(appElement(app), kAXWindowsAttribute)
    }

    // MARK: Apps

    /// Running apps with a Dock icon (regular apps), without Piopio itself.
    public static func apps() -> [ComputerTarget] {
        let own = Bundle.main.bundleIdentifier
        return NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular && $0.bundleIdentifier != nil && $0.bundleIdentifier != own }
            .map { ComputerTarget(pid: $0.processIdentifier, bundleID: $0.bundleIdentifier!, name: $0.localizedName ?? $0.bundleIdentifier!) }
    }

    /// An app by the name the model used: its name ("numbers", any case) or bundle id.
    public static func app(named raw: String) -> ComputerTarget? {
        let q = raw.trimmingCharacters(in: .whitespaces).lowercased()
        // Apps with a Dock icon only: helpers and extensions ("CalendarWidgetExtension") aren't what anyone means.
        let running = NSWorkspace.shared.runningApplications.filter { $0.bundleIdentifier != nil && $0.activationPolicy == .regular }
        // The name in the user's language ("Calendario"), or the one the model likely knows ("Calendar").
        let match = running.first { $0.bundleIdentifier!.lowercased() == q }
            ?? running.first { $0.localizedName?.lowercased() == q }
            ?? running.first { otherNames($0).contains { $0.lowercased() == q } }
        return match.map { ComputerTarget(pid: $0.processIdentifier, bundleID: $0.bundleIdentifier!, name: $0.localizedName ?? $0.bundleIdentifier!) }
    }

    /// An app's names besides the localized one: its file name ("Calendar.app") and its bundle's names.
    public static func otherNames(_ app: NSRunningApplication) -> [String] {
        var names: [String] = []
        if let url = app.bundleURL {
            names.append(url.deletingPathExtension().lastPathComponent)
            let info = Bundle(url: url)?.infoDictionary
            for key in ["CFBundleDisplayName", "CFBundleName"] { if let n = info?[key] as? String { names.append(n) } }
        }
        var seen = Set<String>()
        return names.filter { !$0.isEmpty && $0 != app.localizedName && seen.insert($0.lowercased()).inserted }
    }

    /// An app's other name for the model, if it has one ("Calendar" for "Calendario").
    public static func englishName(_ target: ComputerTarget) -> String? {
        NSRunningApplication(processIdentifier: target.pid).flatMap { otherNames($0).first }
    }

    /// Window titles of an app (cheap: no tree).
    public func windowTitles(_ app: ComputerTarget) -> [String] {
        let el = appElement(app)
        return ((Self.attr(el, kAXWindowsAttribute) as? [AXUIElement]) ?? []).map { Self.string($0, kAXTitleAttribute) ?? "" }
    }

    // MARK: Reading

    /// The app's windows (front first) with their trees; `title` picks one window.
    public func windows(_ app: ComputerTarget, title: String? = nil) throws -> [ComputerWindow] {
        guard Self.trusted(for: app.bundleID) else { throw Self.perApp ? ComputerReaderError.notAllowed(app.name) : .notTrusted }
        guard !Self.locked else { throw ComputerReaderError.locked }
        let el = appElement(app)
        guard let all = Self.attr(el, kAXWindowsAttribute) as? [AXUIElement] else { throw ComputerReaderError.unreadable(app.name) }
        let main = Self.attr(el, kAXMainWindowAttribute).map { $0 as! AXUIElement }
        var out: [ComputerWindow] = []
        for w in all {
            let t = Self.string(w, kAXTitleAttribute) ?? ""
            if let title, !t.localizedCaseInsensitiveContains(title) { continue }
            guard let frame = Self.frame(w) else { continue }
            var count = 0
            let root = node(w, depth: 0, count: &count)
            out.append(ComputerWindow(title: t, frame: frame, root: root, main: main.map { CFEqual($0, w) } ?? false))
        }
        if out.isEmpty { throw ComputerReaderError.noWindow(app.name) }
        return out.sorted { $0.main && !$1.main }
    }

    /// The app's menu bar as nodes (for computer_find and computer_menu).
    public func menuBar(_ app: ComputerTarget) -> ComputerNode? {
        let el = appElement(app)
        guard let bar = Self.attr(el, kAXMenuBarAttribute) else { return nil }
        var count = 0
        return node(bar as! AXUIElement, depth: 0, count: &count, menus: true)
    }

    private func appElement(_ app: ComputerTarget) -> AXUIElement {
        let el = AXUIElementCreateApplication(app.pid)
        AXUIElementSetMessagingTimeout(el, 1.5)
        lock.lock()
        let first = manualAccessibility.insert(app.pid).inserted
        lock.unlock()
        // Chromium and Electron apps (U0: Spotify's thin map) build their full tree only when a client asks.
        if first { AXUIElementSetAttributeValue(el, "AXManualAccessibility" as CFString, kCFBooleanTrue) }
        return el
    }

    private func node(_ el: AXUIElement, depth: Int, count: inout Int, menus: Bool = false) -> ComputerNode {
        count += 1
        let role = Self.string(el, kAXRoleAttribute) ?? "AXUnknown"
        let subrole = Self.string(el, kAXSubroleAttribute)
        let secure = subrole == "AXSecureTextField"
        let title = Self.string(el, kAXTitleAttribute).flatMap { $0.isEmpty ? nil : $0 } ?? Self.string(el, kAXDescriptionAttribute).flatMap { $0.isEmpty ? nil : $0 } ?? Self.string(el, kAXHelpAttribute) ?? ""
        // Never read a secure field's value (23 §4.2).
        let value: String? = secure ? nil : Self.valueText(Self.attr(el, kAXValueAttribute))
        var children: [ComputerNode] = []
        // Menus are read only when asked (menu bar), and closed menus aren't walked into from windows.
        if depth < maxDepth, count < maxElements, menus || role != "AXMenuBar" {
            for c in (Self.attr(el, kAXChildrenAttribute) as? [AXUIElement]) ?? [] {
                guard count < maxElements else { break }
                children.append(node(c, depth: depth + 1, count: &count, menus: menus))
            }
        }
        var node = ComputerNode(
            role: role, subrole: subrole, title: title, value: value,
            enabled: (Self.attr(el, kAXEnabledAttribute) as? Bool) ?? true,
            focused: (Self.attr(el, kAXFocusedAttribute) as? Bool) ?? false,
            selected: (Self.attr(el, kAXSelectedAttribute) as? Bool) ?? false,
            frame: Self.frame(el), actions: Self.actions(el), children: children, key: AnyHashable(el))
        if role == "AXTextArea", !secure, let v = value, v.contains("\n") || v.count > 0 { node.styles = Self.styles(el) }
        return node
    }

    /// A text area's paragraph styles from its attributed string (font size and weight of each paragraph's start).
    public static func styles(_ el: AXUIElement) -> String? {
        guard let count = attr(el, kAXNumberOfCharactersAttribute) as? Int, count > 0 else { return nil }
        var range = CFRange(location: 0, length: min(count, 8000))
        guard let axRange = AXValueCreate(.cfRange, &range) else { return nil }
        var out: CFTypeRef?
        guard AXUIElementCopyParameterizedAttributeValue(el, kAXAttributedStringForRangeParameterizedAttribute as CFString, axRange, &out) == .success,
              let attributed = out as? NSAttributedString else { return nil }
        let text = attributed.string as NSString
        var paragraphs: [ComputerStyles.Paragraph] = []
        var location = 0
        while location < text.length {
            let line = text.lineRange(for: NSRange(location: location, length: 0))
            let words = text.substring(with: line).trimmingCharacters(in: .newlines)
            // The first non-space character's font stands for the paragraph.
            var at = line.location
            while at < NSMaxRange(line) - 1, let c = Unicode.Scalar(text.character(at: at)), CharacterSet.whitespaces.contains(c) { at += 1 }
            let font = attributed.attribute(NSAttributedString.Key("AXFont"), at: min(at, attributed.length - 1), effectiveRange: nil) as? [String: Any]
            let size = (font?["AXFontSize"] as? NSNumber)?.doubleValue ?? 0
            let name = (font?["AXFontName"] as? String) ?? ""
            // The font's own weight when macOS knows the font (Notes' title font has no "Bold" in its name), its name else.
            let bold: Bool
            if let f = NSFont(name: name, size: CGFloat(max(size, 1))) {
                let weight = (f.fontDescriptor.object(forKey: .traits) as? [NSFontDescriptor.TraitKey: Any])?[.weight] as? CGFloat ?? 0
                bold = weight >= NSFont.Weight.semibold.rawValue || f.fontDescriptor.symbolicTraits.contains(.bold)
            } else {
                bold = ["Bold", "Semibold", "Heavy", "Black"].contains { name.localizedCaseInsensitiveContains($0) }
            }
            paragraphs.append(.init(text: words, size: size, bold: bold))
            location = NSMaxRange(line)
        }
        return ComputerStyles.describe(paragraphs)
    }

    // MARK: Pictures

    /// A picture of one window alone (nothing in front of it, 23 §4.2), at most 1280 px wide, with `cover` rects (in
    /// picture pixels) filled: secure fields. PNG data.
    public func picture(_ app: ComputerTarget, window: ComputerWindow) async throws -> Data? {
        guard Self.canCapture else { return nil }
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
        let candidates = content.windows.filter { $0.owningApplication?.processID == app.pid && $0.windowLayer == 0 }
        // AX and ScreenCaptureKit name windows differently: match by title, then by frame.
        let match = candidates.first { ($0.title ?? "") == window.title && !window.title.isEmpty }
            ?? candidates.min { distance($0.frame, window.frame) < distance($1.frame, window.frame) }
        guard let w = match else { return nil }
        let k = ComputerMap.scale(for: window.frame)
        let config = SCStreamConfiguration()
        config.width = Int((w.frame.width * k).rounded())
        config.height = Int((w.frame.height * k).rounded())
        config.showsCursor = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: w), configuration: config)
        let covers = ComputerMap.secureFrames(window.root, window: window.frame, pixelScale: CGFloat(image.width) / max(1, window.frame.width))
        return Self.png(image, covering: covers)
    }

    private func distance(_ a: CGRect, _ b: CGRect) -> CGFloat { abs(a.minX - b.minX) + abs(a.minY - b.minY) + abs(a.width - b.width) + abs(a.height - b.height) }

    static func png(_ image: CGImage, covering covers: [CGRect]) -> Data? {
        guard !covers.isEmpty else { return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) }
        let w = image.width, h = image.height
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        ctx.setFillColor(CGColor(gray: 0.55, alpha: 1))
        // Covers are top-left based; the context is bottom-left.
        for r in covers { ctx.fill(CGRect(x: r.minX, y: CGFloat(h) - r.maxY, width: r.width, height: r.height)) }
        guard let covered = ctx.makeImage() else { return nil }
        return NSBitmapImageRep(cgImage: covered).representation(using: .png, properties: [:])
    }

    // MARK: Accessibility helpers

    static func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(el, name as CFString, &value) == .success ? value : nil
    }

    static func string(_ el: AXUIElement, _ name: String) -> String? { attr(el, name) as? String }

    static func actions(_ el: AXUIElement) -> [String] {
        var names: CFArray?
        return AXUIElementCopyActionNames(el, &names) == .success ? (names as? [String]) ?? [] : []
    }

    static func frame(_ el: AXUIElement) -> CGRect? {
        guard let p = attr(el, kAXPositionAttribute), let s = attr(el, kAXSizeAttribute), CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
        var point = CGPoint.zero
        var size = CGSize.zero
        AXValueGetValue(p as! AXValue, .cgPoint, &point)
        AXValueGetValue(s as! AXValue, .cgSize, &size)
        return CGRect(origin: point, size: size)
    }

    /// A value as text: strings, numbers, and checkboxes' 0/1.
    static func valueText(_ v: AnyObject?) -> String? {
        switch v {
        case let s as String: s
        case let n as NSNumber: n.stringValue
        case let a as NSAttributedString: a.string
        default: nil
        }
    }
}
