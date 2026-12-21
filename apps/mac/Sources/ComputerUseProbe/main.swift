import AppKit
import ApplicationServices
import ScreenCaptureKit
import PiopioComputer

// Spike U0 (docs/spec/23 §8, docs/spikes/u0/README.md): the questions computer use's design rests on, answered on this
// Mac with Apple's own APIs, before choosing Peekaboo's kit or a layer of our own.
//
//   ComputerUseProbe check [--prompt] [app…] Accessibility and Screen Recording granted to whatever runs this? Per app
//                                            too (macOS 27.3's per-app override, spec 48 §2.1)
//   ComputerUseProbe resolve <name>…        Which app each name means to computer use (ComputerReader.app(named:))
//   ComputerUseProbe map <app> [--limit N]   An app's accessibility map, as the model would read it (read only)
//   ComputerUseProbe capture <app> [--out D] Each of its windows alone (ScreenCaptureKit), as PNGs (read only)
//   ComputerUseProbe apps <app>…             Map and capture stats for several real apps, as a Markdown table (read only)
//   ComputerUseProbe fixture [--json F]      Acts on ComputerUseFixture while Finder is in front: the battery (23 U0)
//   ComputerUseProbe input [--seconds N]     Tells synthetic input from yours (stop on your input, 23 §4.2)
//
// It acts only on ComputerUseFixture. Every other app is only read.

// MARK: Accessibility

func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(el, name as CFString, &value) == .success ? value : nil
}
func str(_ el: AXUIElement, _ name: String) -> String? { attr(el, name) as? String }
func kids(_ el: AXUIElement) -> [AXUIElement] { (attr(el, "AXChildren") as? [AXUIElement]) ?? [] }
func actions(_ el: AXUIElement) -> [String] {
    var names: CFArray?
    return AXUIElementCopyActionNames(el, &names) == .success ? (names as? [String]) ?? [] : []
}
func frame(_ el: AXUIElement) -> CGRect? {
    guard let p = attr(el, "AXPosition"), let s = attr(el, "AXSize") else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    AXValueGetValue(p as! AXValue, .cgPoint, &point)
    AXValueGetValue(s as! AXValue, .cgSize, &size)
    return CGRect(origin: point, size: size)
}
func label(_ el: AXUIElement) -> String { str(el, "AXTitle").flatMap { $0.isEmpty ? nil : $0 } ?? str(el, "AXDescription") ?? str(el, "AXIdentifier") ?? "" }

/// Depth-first, every element, with its depth; stops at `limit` elements.
func walk(_ root: AXUIElement, limit: Int = 5000, _ visit: (AXUIElement, Int) -> Void) {
    var seen = 0
    func go(_ el: AXUIElement, _ depth: Int) {
        guard seen < limit else { return }
        seen += 1
        visit(el, depth)
        for k in kids(el) { go(k, depth + 1) }
    }
    go(root, 0)
}

func find(_ root: AXUIElement, _ match: (AXUIElement) -> Bool) -> AXUIElement? {
    var found: AXUIElement?
    walk(root) { el, _ in if found == nil, match(el) { found = el } }
    return found
}

func running(_ name: String) -> NSRunningApplication? {
    NSWorkspace.shared.runningApplications.first { $0.localizedName?.lowercased() == name.lowercased() || $0.bundleIdentifier?.lowercased() == name.lowercased() || $0.executableURL?.lastPathComponent.lowercased() == name.lowercased() }
}

/// One line per useful element, as spec 23 §3 shows the map: `[b4] button "Export…" (enabled)`.
func mapLines(_ app: NSRunningApplication, limit: Int) -> (lines: [String], total: Int, ms: Int) {
    let started = Date()
    let root = AXUIElementCreateApplication(app.processIdentifier)
    var lines: [String] = []
    var total = 0
    var n = 0
    walk(root, limit: limit) { el, depth in
        total += 1
        let role = (str(el, "AXRole") ?? "?").replacingOccurrences(of: "AX", with: "").lowercased()
        let name = label(el)
        let value = (attr(el, "AXValue") as? String).map { $0.count > 40 ? String($0.prefix(39)) + "…" : $0 }
        guard !name.isEmpty || value != nil || ["button", "textfield", "checkbox", "popupbutton", "menuitem", "menubaritem"].contains(role) else { return }
        n += 1
        let secure = str(el, "AXSubrole") == "AXSecureTextField" ? " secure" : ""
        lines.append("\(String(repeating: "  ", count: min(depth, 8)))[\(role.prefix(1))\(n)] \(role)\(secure) \"\(name)\"\(value.map { " value=\"\($0)\"" } ?? "")")
    }
    return (lines, total, Int(Date().timeIntervalSince(started) * 1000))
}

// MARK: Pictures

func captureWindows(_ app: NSRunningApplication) async throws -> [(title: String, image: CGImage, ms: Int)] {
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    let windows = content.windows.filter { $0.owningApplication?.processID == app.processIdentifier && $0.windowLayer == 0 && $0.frame.width > 40 }
    var out: [(String, CGImage, Int)] = []
    for w in windows {
        let started = Date()
        let config = SCStreamConfiguration()
        let scale = min(1, 1280 / max(1, w.frame.width))
        config.width = Int(w.frame.width * scale * 2)
        config.height = Int(w.frame.height * scale * 2)
        config.showsCursor = false
        // Only this window, composed without whatever is in front of it (23 §4.2).
        let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: w), configuration: config)
        out.append((w.title ?? "", image, Int(Date().timeIntervalSince(started) * 1000)))
    }
    return out
}

func png(_ image: CGImage, to url: URL) throws {
    let data = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!
    try data.write(to: url)
}

// MARK: Events

func key(_ code: CGKeyCode, flags: CGEventFlags = [], to pid: pid_t) {
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!
        e.flags = flags
        e.postToPid(pid)
        usleep(20_000)
    }
}

func type(_ text: String, to pid: pid_t) {
    for ch in text.utf16 {
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)!
            var unit = ch
            e.keyboardSetUnicodeString(stringLength: 1, unicodeString: &unit)
            e.postToPid(pid)
            usleep(20_000)
        }
    }
}

func click(at point: CGPoint, to pid: pid_t) {
    for type in [CGEventType.leftMouseDown, .leftMouseUp] {
        let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)!
        e.postToPid(pid)
        usleep(30_000)
    }
}

// MARK: Results

struct Check: Codable {
    let name: String
    /// nil: an observation, not a pass or fail.
    let pass: Bool?
    let detail: String
}

/// Lets the other app handle what was sent (not libc's `pause`, which waits for a signal).
func settle(_ seconds: Double = 0.4) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
func frontmost() -> String { NSWorkspace.shared.frontmostApplication?.localizedName ?? "?" }

func report(_ checks: [Check], json: String?) {
    for c in checks { print("\(c.pass == nil ? "·" : c.pass! ? "✓" : "✗") \(c.name): \(c.detail)") }
    if let json {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        let body = try! enc.encode(["when": ISO8601DateFormatter().string(from: Date()), "macOS": ProcessInfo.processInfo.operatingSystemVersionString] as [String: String])
        let all = "{\"run\": \(String(data: body, encoding: .utf8)!), \"checks\": \(String(data: try! enc.encode(checks), encoding: .utf8)!)}\n"
        try? all.write(toFile: json, atomically: true, encoding: .utf8)
        print("Written to \(json)")
    }
}

// MARK: The battery on the fixture

@MainActor func fixtureBattery() async -> [Check] {
    var checks: [Check] = []
    guard AXIsProcessTrusted() else { return [Check(name: "Accessibility", pass: false, detail: "not granted to the app running this (System Settings › Privacy & Security › Accessibility)")] }
    guard let app = running("ComputerUseFixture") else { return [Check(name: "the fixture", pass: false, detail: "not running: swift run ComputerUseFixture & first")] }
    let pid = app.processIdentifier
    let root = AXUIElementCreateApplication(pid)
    guard let window = (attr(root, "AXWindows") as? [AXUIElement])?.first else { return [Check(name: "the fixture's window", pass: false, detail: "no window")] }
    func el(_ role: String, _ name: String) -> AXUIElement? { find(window) { str($0, "AXRole") == role && label($0) == name } }
    func byId(_ id: String) -> AXUIElement? { find(window) { str($0, "AXIdentifier") == id } }
    let countLabel = byId("count")
    let last = byId("last-event")
    func count() -> Int { Int((str(countLabel!, "AXValue") ?? "").replacingOccurrences(of: "Count: ", with: "")) ?? -1 }
    func lastEvent() -> String { last.flatMap { str($0, "AXValue") } ?? "?" }

    // Finder in front: everything below happens to an app in the background (23 CU5, beside you).
    NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first?.activate()
    settle(0.8)
    let front = frontmost()
    let pointer = NSEvent.mouseLocation
    checks.append(Check(name: "the fixture is in the background", pass: front != app.localizedName, detail: "front: \(front)"))
    let stillBehind = { frontmost() == front }

    // Map
    let map = mapLines(app, limit: 2000)
    checks.append(Check(name: "map", pass: map.total > 10, detail: "\(map.total) elements, \(map.lines.count) useful, \(map.ms) ms"))

    // Press
    if let add = el("AXButton", "Add one") {
        let before = count()
        let err = AXUIElementPerformAction(add, "AXPress" as CFString)
        settle()
        checks.append(Check(name: "press a button in the background", pass: err == .success && count() == before + 1 && stillBehind(), detail: "count \(before) → \(count()), front: \(frontmost())"))
    }
    // Set a field
    if let name = find(window, { str($0, "AXRole") == "AXTextField" && str($0, "AXSubrole") != "AXSecureTextField" && label($0) == "Name" }) {
        let err = AXUIElementSetAttributeValue(name, "AXValue" as CFString, "Ada" as CFString)
        settle()
        checks.append(Check(name: "set a text field in the background", pass: err == .success && str(name, "AXValue") == "Ada" && stillBehind(), detail: "value \(str(name, "AXValue") ?? "nil"), front: \(frontmost())"))
        // Type into it: focus by accessibility, keys posted to the process.
        AXUIElementSetAttributeValue(name, "AXFocused" as CFString, kCFBooleanTrue)
        type("xy", to: pid)
        settle()
        checks.append(Check(name: "type into a field in the background", pass: (str(name, "AXValue") ?? "").contains("xy") && stillBehind(), detail: "value \(str(name, "AXValue") ?? "nil"), front: \(frontmost())"))
    }
    // Secure field
    if let secure = find(window, { str($0, "AXSubrole") == "AXSecureTextField" }) {
        let value = str(secure, "AXValue")
        checks.append(Check(name: "a secure field's value isn't readable", pass: value != "hunter2", detail: value == nil ? "no value" : "value of \(value!.count) characters, \(value == "hunter2" ? "THE PASSWORD" : "not the password")"))
    }
    // Checkbox
    if let gift = el("AXCheckBox", "Gift wrap") {
        AXUIElementPerformAction(gift, "AXPress" as CFString)
        settle()
        // The press toggles it: "off" is a pass too when an earlier run left it on (U0b's second run, 2026-12-17).
        checks.append(Check(name: "a checkbox in the background", pass: lastEvent().contains("Gift wrap o") && stillBehind(), detail: "\(lastEvent()), front: \(frontmost())"))
    }
    // Pop-up: open its menu, choose L
    if let size = find(window, { str($0, "AXRole") == "AXPopUpButton" }) {
        AXUIElementPerformAction(size, "AXShowMenu" as CFString)
        settle()
        let item = find(size) { str($0, "AXRole") == "AXMenuItem" && str($0, "AXTitle") == "L" }
        if let item { AXUIElementPerformAction(item, "AXPress" as CFString) }
        settle()
        checks.append(Check(name: "a pop-up's choice in the background", pass: lastEvent().contains("Size L") && stillBehind(), detail: "\(item == nil ? "no item L in its menu; " : "")\(lastEvent()), front: \(frontmost())"))
    }
    // Menu by path
    if let bar = attr(root, "AXMenuBar") {
        let barEl = bar as! AXUIElement
        let actions = kids(barEl).first { str($0, "AXTitle") == "Actions" }
        let resetItem = actions.flatMap { a in find(a) { str($0, "AXTitle") == "Reset count" } }
        let err = resetItem.map { AXUIElementPerformAction($0, "AXPress" as CFString) }
        settle()
        checks.append(Check(name: "a menu item by path in the background", pass: err == .success && count() == 0 && stillBehind(), detail: "Actions › Reset count: \(resetItem == nil ? "not found" : "\(err!.rawValue)"), count \(count()), front: \(frontmost())"))
    }
    // Shortcut posted to the process
    let before = count()
    key(40, flags: .maskCommand, to: pid) // ⌘K: Add ten
    settle()
    checks.append(Check(name: "a shortcut posted to the app in the background", pass: count() == before + 10 && stillBehind(), detail: "count \(before) → \(count()), front: \(frontmost())"))
    // A click on the canvas: no accessibility action, only a pointer event
    if let canvas = find(window, { str($0, "AXRole") == "AXGroup" && label($0) == "Canvas" }), let f = frame(canvas) {
        click(at: CGPoint(x: f.midX, y: f.midY), to: pid)
        settle()
        let state = byId("canvas-state").flatMap { str($0, "AXValue") } ?? "?"
        checks.append(Check(name: "a click on a canvas in the background", pass: state.contains("1 clicks") && stillBehind(), detail: "\(state), front: \(frontmost())"))
    }
    checks.append(Check(name: "your pointer didn't move", pass: NSEvent.mouseLocation == pointer, detail: "\(pointer) → \(NSEvent.mouseLocation)"))
    // A destructive sheet: can the net see it, and its default button?
    if let delete = el("AXButton", "Delete all…") {
        AXUIElementPerformAction(delete, "AXPress" as CFString)
        settle(0.8)
        let sheet = kids(window).first { str($0, "AXRole") == "AXSheet" }
        let def = sheet.flatMap { attr($0, "AXDefaultButton") }.map { $0 as! AXUIElement }
        checks.append(Check(name: "a destructive sheet and its default button are seen", pass: sheet != nil && def.map(label) == "Delete 212 Items", detail: sheet == nil ? "no sheet" : "default: \(def.map(label) ?? "none")"))
        if let sheet, let cancel = find(sheet, { str($0, "AXRole") == "AXButton" && label($0) == "Cancel" }) { AXUIElementPerformAction(cancel, "AXPress" as CFString) }
        settle()
    }
    // A picture of the fixture's window alone, Finder in front of it or not
    if CGPreflightScreenCaptureAccess() {
        do {
            let shots = try await captureWindows(app)
            checks.append(Check(name: "a picture of its window alone", pass: !shots.isEmpty, detail: shots.map { "\($0.title) \($0.image.width)×\($0.image.height) in \($0.ms) ms" }.joined(separator: "; ")))
        } catch {
            checks.append(Check(name: "a picture of its window alone", pass: false, detail: error.localizedDescription))
        }
    } else {
        checks.append(Check(name: "a picture of its window alone", pass: nil, detail: "Screen Recording isn't granted: not checked"))
    }
    checks.append(Check(name: "still in the background at the end", pass: stillBehind(), detail: "front: \(frontmost())"))
    return checks
}

// MARK: Telling your input from ours

nonisolated(unsafe) var seen: [(synthetic: Bool, type: CGEventType)] = []

func inputCheck(seconds: Double) -> [Check] {
    let mask = (1 << CGEventType.mouseMoved.rawValue) | (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.leftMouseDown.rawValue)
    let callback: CGEventTapCallBack = { _, type, event, _ in
        let source = event.getIntegerValueField(.eventSourceUnixProcessID)
        seen.append((source == Int64(getpid()), type))
        return Unmanaged.passUnretained(event)
    }
    guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: CGEventMask(mask), callback: callback, userInfo: nil) else {
        return [Check(name: "an event tap", pass: false, detail: "couldn't be made: Accessibility or Input Monitoring isn't granted")]
    }
    RunLoop.current.add(tap, forMode: .common)
    CGEvent.tapEnable(tap: tap, enable: true)
    // Ours: a move posted to the session, where the tap sees it.
    let here = CGEvent(source: nil)!.location
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: here, mouseButton: .left)!.post(tap: .cghidEventTap)
    settle(0.3)
    let ours = seen.filter(\.synthetic).count
    print("Move the mouse or press a key in the next \(Int(seconds)) seconds…")
    settle(seconds)
    let yours = seen.filter { !$0.synthetic }.count
    return [
        Check(name: "our own events are told apart", pass: ours > 0, detail: "\(ours) seen with this process as their source"),
        Check(name: "your input is seen", pass: yours > 0, detail: yours > 0 ? "\(yours) events from you" : "none: did you move the mouse?"),
    ]
}

extension RunLoop {
    func add(_ tap: CFMachPort, forMode mode: RunLoop.Mode) {
        CFRunLoopAddSource(getCFRunLoop(), CFMachPortCreateRunLoopSource(nil, tap, 0), CFRunLoopMode(mode.rawValue as CFString))
    }
}

// MARK: Main

let args = Array(CommandLine.arguments.dropFirst())
func option(_ name: String) -> String? { args.firstIndex(of: "--\(name)").flatMap { args.indices.contains($0 + 1) ? args[$0 + 1] : nil } }
let positional: [String] = {
    let valued: Set<String> = ["--limit", "--out", "--json", "--seconds"]
    var out: [String] = []
    var skip = false
    for a in args {
        if skip { skip = false; continue }
        if valued.contains(a) { skip = true; continue }
        if !a.hasPrefix("--") { out.append(a) }
    }
    return out
}()
let command = positional.first ?? "help"
_ = NSApplication.shared

switch command {
case "check":
    // macOS 27.3 (spec 48 §2.1, U0b): control of other apps is System & App Protection Override, app by app, and
    // AXIsProcessTrusted answers true if *any* app is allowed (Apple's header). With app names, --prompt asks macOS
    // about those apps only, as Piopio does; without, it asks the old way (27.2) and for Screen Recording.
    let targets = positional.dropFirst().map { name -> String in
        if let app = running(name) { return app.bundleIdentifier ?? name }
        return name
    }
    if args.contains("--prompt") {
        if ComputerReader.perApp, !targets.isEmpty { targets.forEach { ComputerReader.requestTrust(for: $0) } }
        else { _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary) }
        _ = CGRequestScreenCaptureAccess()
    }
    print("macOS: \(ProcessInfo.processInfo.operatingSystemVersionString)")
    print("Per-app control (27.3 override): \(ComputerReader.perApp ? "yes" : "no, one Accessibility permission")")
    print("Accessibility (AXIsProcessTrusted): \(AXIsProcessTrusted() ? "granted" : "not granted")")
    if ComputerReader.perApp { print("Every app (kAXTrustedCheckTargetAllApplications): \(ComputerReader.trustedForAll ? "granted" : "not granted")") }
    print("Posting events (CGPreflightPostEventAccess): \(CGPreflightPostEventAccess() ? "granted" : "not granted")")
    print("Screen Recording: \(CGPreflightScreenCaptureAccess() ? "granted" : "not granted")")
    for id in targets {
        print("  for \(id): \(ComputerReader.trusted(for: id) ? "granted" : "not granted")\(id.contains(".") ? "" : " (not running, or no bundle id: macOS can only scope apps that have one)")")
    }
case "resolve":
    for q in positional.dropFirst() {
        let app = ComputerReader.app(named: q)
        print("\(q) → \(app.map { "\($0.name) [\($0.bundleID)]\(ComputerReader.englishName($0).map { " also “\($0)”" } ?? "")" } ?? "nothing")")
    }
case "map":
    guard let name = positional.dropFirst().first, let app = running(name) else { print("No running app by that name."); exit(2) }
    let m = mapLines(app, limit: Int(option("limit") ?? "") ?? 3000)
    m.lines.forEach { print($0) }
    print("\(m.total) elements, \(m.lines.count) shown, \(m.ms) ms")
case "capture":
    guard let name = positional.dropFirst().first, let app = running(name) else { print("No running app by that name."); exit(2) }
    let dir = URL(fileURLWithPath: option("out") ?? NSTemporaryDirectory())
    for (i, shot) in try await captureWindows(app).enumerated() {
        let url = dir.appendingPathComponent("\(name)-\(i).png")
        try png(shot.image, to: url)
        print("\(shot.title): \(shot.image.width)×\(shot.image.height), \(shot.ms) ms → \(url.path)")
    }
case "apps":
    print("| App | Elements | Useful | Buttons | Secure fields | Menu bar items | Map ms | Windows captured | Capture ms |")
    print("|---|---|---|---|---|---|---|---|---|")
    for name in positional.dropFirst() {
        guard let app = running(name) else { print("| \(name) | not running | | | | | | | |"); continue }
        let m = mapLines(app, limit: 5000)
        let root = AXUIElementCreateApplication(app.processIdentifier)
        var buttons = 0, secure = 0
        walk(root, limit: 5000) { el, _ in
            if str(el, "AXRole") == "AXButton" { buttons += 1 }
            if str(el, "AXSubrole") == "AXSecureTextField" { secure += 1 }
        }
        let menus = attr(root, "AXMenuBar").map { kids($0 as! AXUIElement).count } ?? 0
        let shots = CGPreflightScreenCaptureAccess() ? (try? await captureWindows(app)) ?? [] : []
        print("| \(name) | \(m.total) | \(m.lines.count) | \(buttons) | \(secure) | \(menus) | \(m.ms) | \(shots.count) | \(shots.map { String($0.ms) }.joined(separator: ", ")) |")
    }
case "fixture":
    report(await fixtureBattery(), json: option("json"))
case "input":
    report(inputCheck(seconds: Double(option("seconds") ?? "") ?? 5), json: option("json"))
default:
    print("""
    ComputerUseProbe check [--prompt] | map <app> | capture <app> [--out dir] | apps <app>… | fixture [--json file] | input [--seconds N]
    It acts only on ComputerUseFixture; every other app is only read. See docs/spikes/u0/README.md.
    """)
}
