import AppKit
import PiopioComputer
import PiopioKit

// Computer use in the app (docs/spec/23 U1–U2): `app.tool` calls with the group `computer`. The engine sends the levels
// this call may use and the never list (computer-tools.ts); this checks them again against the app the model named
// (ComputerGate), then reads it (ComputerReader) or acts in it beside you (ComputerHands), or answers `needsApp` and
// does nothing.
//
// Before every action: the app's level, a locked Mac, the user's Stop, and the destructive net (a risky press asks
// for that one call, whatever the level, 23 §4.3). While acting, the pill shows (ComputerPill). Pointer actions
// (computer_click, _drag) are U3's full control and aren't here yet.

actor ComputerCenter {
    static let shared = ComputerCenter()


    private var refs: [pid_t: ComputerRefs] = [:]
    private let reader = ComputerReader.shared
    private let hands = ComputerHands.shared
    /// Conversations whose acting the user stopped (the pill's Stop), and when: their actions refuse for a while.
    private var stopped: [String: Date] = [:]
    /// macOS 27.3: when Piopio last asked macOS to let it control each app, so a model retrying doesn't stack prompts.
    private var askedMacOS: [String: Date] = [:]

    static let reading: Set<String> = ["computer_see", "computer_find", "computer_wait"]
    static let acting: Set<String> = ["computer_press", "computer_set", "computer_select", "computer_menu", "computer_type", "computer_key", "computer_scroll", "computer_open", "computer_click", "computer_drag"]
    /// Actions that need the real pointer (full control, U3).
    static let pointer: Set<String> = ["computer_click", "computer_drag"]

    /// The pill's Stop: this conversation's next actions refuse, so the step in flight is the last one.
    func stop(_ refID: String) { stopped[refID] = Date() }

    func handle(_ params: JSONValue) async -> JSONValue {
        let name = params["name"]?.stringValue ?? ""
        let args = params["args"] ?? .object([:])
        let c = params["computer"]
        var levels: [String: String] = [:]
        for a in c?["apps"]?.arrayValue ?? [] { if let id = a["id"]?.stringValue, let l = a["level"]?.stringValue { levels[id] = l } }
        let never = Set(c?["never"]?.arrayValue?.compactMap(\.stringValue) ?? [])
        let approved = c?["approved"]?.stringValue
        guard c != nil else { return Self.reply(false, "Computer use calls need the engine's grants.") }

        if name == "computer_apps" { return apps(levels: levels, never: never) }
        guard Self.reading.contains(name) || Self.acting.contains(name) else { return Self.reply(false, "Unknown computer tool \(name).") }
        guard let raw = args["app"]?.stringValue, !raw.isEmpty else { return Self.reply(false, "Say which app: its name as the Dock shows it.") }
        if name == "computer_open" { return await open(raw, params: params, levels: levels, never: never, approved: approved) }
        guard let app = ComputerReader.app(named: raw) else { return Self.reply(false, "\(raw) isn't running. Open it with computer_open, or check the name with computer_apps.") }
        if Self.acting.contains(name) { return await act(name, args, app, params: params, levels: levels, never: never, approved: approved) }
        switch ComputerGate.check(app.bundleID, name: app.name, need: .see, levels: levels, never: never, approved: approved, ownBundle: Bundle.main.bundleIdentifier) {
        case .refused(let why): return Self.reply(false, why)
        case .needs(let need):
            return .object(["ok": .bool(false), "output": .string("Seeing \(app.name) needs the user's permission."), "needsApp": .object(["id": .string(app.bundleID), "name": .string(app.name), "need": .string(need.rawValue)])])
        case .allowed: break
        }
        if let refused = macOSRefuses(app) { return refused }
        let refs = refs[app.pid] ?? ComputerRefs()
        self.refs[app.pid] = refs
        do {
            switch name {
            case "computer_see": return try await see(app, args, refs)
            case "computer_find": return try await find(app, args, refs)
            default: return try await wait(app, args)
            }
        } catch ComputerReaderError.locked {
            return Self.needs(app, .away, detail: "look at \(app.name) when you're back")
        } catch let error as ComputerReaderError {
            return Self.reply(false, error.description)
        } catch {
            return Self.reply(false, "Couldn't read \(app.name): \(error.localizedDescription)")
        }
    }

    // MARK: Acting (U2)

    private func act(_ name: String, _ args: JSONValue, _ app: ComputerTarget, params: JSONValue, levels: [String: String], never: Set<String>, approved: String?) async -> JSONValue {
        let refID = params["ref"]?["id"]?.stringValue ?? ""
        if let at = stopped[refID], Date().timeIntervalSince(at) < 30 {
            return Self.reply(false, "The user pressed Stop. Don't act in apps again until they ask you to go on.")
        }
        // 23 CU1: nobody's there to watch. A conversation says so; an agent waits for its owner (needsApp "away").
        if ComputerReader.locked { return Self.needs(app, .away, detail: "use \(app.name) when you're back") }
        // Permission first: an app this conversation may not use is asked about before anything else is looked up.
        let need: ComputerGate.Need = Self.pointer.contains(name) ? .full : .use
        let firstCheck = ComputerGate.check(app.bundleID, name: app.name, need: .use, levels: levels, never: never, approved: approved, ownBundle: Bundle.main.bundleIdentifier)
        if case .refused(let why) = firstCheck { return Self.reply(false, why) }
        if case .needs(.use) = firstCheck { return Self.needs(app, .use, detail: "use \(app.name)") }
        // Then macOS's own permission for that app (Piopio's grant comes first, spec 48 §2.1).
        if let refused = macOSRefuses(app) { return refused }
        let refs = refs[app.pid] ?? ComputerRefs()
        self.refs[app.pid] = refs
        let hands = hands, reader = reader
        // Refs this Piopio never gave (the model read them before a restart): read the window again, don't fail.
        if let ref = args["ref"]?.stringValue, !refs.issued(ref) {
            if let fresh = try? await Task.detached(operation: { try reader.windows(app) }).value.first {
                let map = ComputerMap.render(fresh.root, window: fresh.frame, refs: refs)
                return Self.reply(false, "\(ComputerUseText.freshLook) Here is \(app.name) now, with fresh refs; act again with these:\n\n" + map.lines.joined(separator: "\n"))
            }
        }

        // What the action is, in words, and whether the destructive net catches it.
        var element: AXUIElement?
        var detail: String
        var risky = false
        do {
            switch name {
            case "computer_select":
                let el = try hands.element(args["ref"]?.stringValue ?? "", refs: refs, app: app)
                element = el
                detail = args["text"]?.stringValue.map { "select “\(Self.clip($0))”" } ?? "select lines \(Int(args["from"]?.numberValue ?? 1))–\(Int(args["to"]?.numberValue ?? args["from"]?.numberValue ?? 1))"
            case "computer_press", "computer_set":
                let el = try hands.element(args["ref"]?.stringValue ?? "", refs: refs, app: app)
                element = el
                let label = ComputerHands.label(el)
                if name == "computer_press" {
                    detail = "press “\(label.isEmpty ? (args["ref"]?.stringValue ?? "it") : label)”"
                    risky = ComputerHands.risky(el)
                } else {
                    detail = "set “\(label)” to “\(Self.text(args["value"]))”"
                }
            case "computer_menu":
                let path = args["path"]?.arrayValue?.compactMap(\.stringValue) ?? []
                guard !path.isEmpty else { return Self.reply(false, "Give the menu path, like [\"File\", \"Export…\"].") }
                detail = "choose \(path.joined(separator: " › "))"
                risky = ComputerSafety.risky(path: path)
            case "computer_click":
                let x = Int(args["x"]?.numberValue ?? 0), y = Int(args["y"]?.numberValue ?? 0)
                detail = "\((args["count"]?.numberValue ?? 1) >= 2 ? "double-click" : args["button"]?.stringValue == "right" ? "right-click" : "click") at (\(x), \(y)) in its window"
            case "computer_drag":
                let f = args["from"], t = args["to"]
                detail = "drag from (\(Int(f?["x"]?.numberValue ?? 0)), \(Int(f?["y"]?.numberValue ?? 0))) to (\(Int(t?["x"]?.numberValue ?? 0)), \(Int(t?["y"]?.numberValue ?? 0)))"
            case "computer_type": detail = "type “\(Self.clip(args["text"]?.stringValue ?? ""))”"
            case "computer_key": detail = "press \(args["keys"]?.stringValue ?? "")"
            default: detail = "scroll"
            }
        } catch let error as ComputerActionError {
            return Self.reply(false, error.description)
        } catch {
            return Self.reply(false, error.localizedDescription)
        }

        switch ComputerGate.check(app.bundleID, name: app.name, need: need, levels: levels, never: never, approved: approved, ownBundle: Bundle.main.bundleIdentifier) {
        case .refused(let why): return Self.reply(false, why)
        case .needs(let need): return Self.needs(app, need, detail: detail)
        case .allowed: break
        }
        if Self.pointer.contains(name) { return await withPointer(name, args, app, ref: params["ref"] ?? .null, refs: refs) }
        // 23 §4.3: a risky press asks for this one call, whatever the level.
        if risky, approved != app.bundleID { return Self.needs(app, .each, detail: detail) }

        let ref = params["ref"] ?? .null
        await MainActor.run { ComputerPill.shared.acting(app: app.name, bundleID: app.bundleID, ref: ref) }
        do {
            let el = element
            let before = (try? await Task.detached { try reader.windows(app) }.value).map { ComputerMap.render($0[0].root, window: $0[0].frame, refs: refs).lines } ?? []
            let did: String = try await Task.detached {
                switch name {
                case "computer_press": return try hands.press(el!)
                case "computer_set": return try hands.set(el!, Self.any(args["value"]))
                case "computer_select": return try hands.select(el!, text: args["text"]?.stringValue, from: args["from"]?.numberValue.map(Int.init), to: args["to"]?.numberValue.map(Int.init))
                case "computer_menu": return try hands.menu(app, path: args["path"]?.arrayValue?.compactMap(\.stringValue) ?? [])
                case "computer_type": return try hands.type(app, args["text"]?.stringValue ?? "")
                case "computer_key": return try hands.keys(app, args["keys"]?.stringValue ?? "")
                default:
                    let around = try? args["ref"]?.stringValue.map { try hands.element($0, refs: refs, app: app) }
                    return try hands.scroll(app, around: around ?? nil, by: args["by"]?.numberValue ?? 5)
                }
            }.value
            // Let the app draw what the action did before reading it again.
            try? await Task.sleep(for: .milliseconds(400))
            let after = (try? await Task.detached { try reader.windows(app) }.value).map { ComputerMap.render($0[0].root, window: $0[0].frame, refs: refs).lines } ?? []
            return Self.reply(true, ComputerChanges.report(did, before: before, after: after))
        } catch ComputerActionError.disabled(let path) where name == "computer_menu" && NSRunningApplication(processIdentifier: app.pid)?.isActive != true {
            // An app in the background disables menu items that depend on its window (Notes' Formato › Cuerpo): the
            // same item with the app forward, as a full control step, asking first unless the level allows it.
            switch ComputerGate.check(app.bundleID, name: app.name, need: .full, levels: levels, never: never, approved: approved, ownBundle: Bundle.main.bundleIdentifier) {
            case .refused(let why): return Self.reply(false, why)
            case .needs(let need): return Self.needs(app, need, detail: "bring \(app.name) forward to choose \(path) (its menus work only in front)")
            case .allowed: break
            }
            let hands = hands
            let menuPath = args["path"]?.arrayValue?.compactMap(\.stringValue) ?? []
            do {
                let did = try await ComputerFullControl.shared.run(app, ref: params["ref"] ?? .null) { try hands.menu(app, path: menuPath) }
                return Self.reply(true, "\(did) (with \(app.name) brought forward for a moment).")
            } catch {
                return Self.reply(false, "\(error)")
            }
        } catch let error as ComputerActionError {
            return Self.reply(false, error.description)
        } catch {
            return Self.reply(false, "Couldn't do it in \(app.name): \(error.localizedDescription)")
        }
    }

    /// A click or drag with the real pointer (full control, U3): the app forward, the border, and a stop on your input.
    private func withPointer(_ name: String, _ args: JSONValue, _ app: ComputerTarget, ref: JSONValue, refs: ComputerRefs) async -> JSONValue {
        let reader = reader
        guard let window = try? await Task.detached(operation: { try reader.windows(app) }).value.first else { return Self.reply(false, ComputerReaderError.noWindow(app.name).description) }
        let frame = window.frame
        func point(_ v: JSONValue?) -> CGPoint { ComputerPointer.screenPoint(x: v?["x"]?.numberValue ?? 0, y: v?["y"]?.numberValue ?? 0, window: frame) }
        let before = ComputerMap.render(window.root, window: frame, refs: refs).lines
        let pointer = ComputerPointer.shared
        do {
            let did: String
            if name == "computer_click" {
                let at = point(args), right = args["button"]?.stringValue == "right", count = Int(args["count"]?.numberValue ?? 1)
                did = try await ComputerFullControl.shared.run(app, ref: ref) {
                    try pointer.click(at: at, right: right, count: count)
                    return "\(count >= 2 ? "Double-clicked" : right ? "Right-clicked" : "Clicked") at (\(Int(args["x"]?.numberValue ?? 0)), \(Int(args["y"]?.numberValue ?? 0)))"
                }
            } else {
                let a = point(args["from"]), b = point(args["to"])
                did = try await ComputerFullControl.shared.run(app, ref: ref) {
                    try pointer.drag(from: a, to: b)
                    return "Dragged"
                }
            }
            try? await Task.sleep(for: .milliseconds(300))
            let after = (try? await Task.detached { try reader.windows(app) }.value).map { ComputerMap.render($0[0].root, window: $0[0].frame, refs: refs).lines } ?? []
            return Self.reply(true, ComputerChanges.report(did, before: before, after: after))
        } catch ComputerPointerError.tookOver {
            // 23 §4.2: your input ends full control and pauses the run.
            if let id = ref["id"]?.stringValue { stopped[id] = Date() }
            await MainActor.run { ComputerPill.shared.onStop?(ref) }
            return Self.reply(false, ComputerPointerError.tookOver.description + " Wait for the user to ask you to go on.")
        } catch {
            return Self.reply(false, "\(error)")
        }
    }

    /// computer_open: launches an app (or says it's running) without bringing it forward. Opening needs "use".
    private func open(_ raw: String, params: JSONValue, levels: [String: String], never: Set<String>, approved: String?) async -> JSONValue {
        if let running = ComputerReader.app(named: raw) { return Self.reply(true, "\(running.name) is already open.") }
        guard let found = ComputerHands.installed(named: raw) else { return Self.reply(false, "No app called \(raw) is installed.") }
        let target = ComputerTarget(pid: 0, bundleID: found.id, name: found.name)
        switch ComputerGate.check(found.id, name: found.name, need: .use, levels: levels, never: never, approved: approved, ownBundle: Bundle.main.bundleIdentifier) {
        case .refused(let why): return Self.reply(false, why)
        case .needs(let need): return Self.needs(target, need, detail: "open \(found.name)")
        case .allowed: break
        }
        do {
            let did = try await ComputerHands.open(bundleID: found.id)
            try? await Task.sleep(for: .seconds(1))
            return Self.reply(true, "\(did), behind your other windows. Look at it with computer_see.")
        } catch {
            return Self.reply(false, "Couldn't open \(found.name): \(error.localizedDescription)")
        }
    }

    /// nil when macOS lets Piopio control this app. Otherwise the reason for the model, with the way to allow it. On
    /// macOS 27.3 (at most once a minute per app): one real request, which makes macOS ask for an app set to Ask
    /// First, and the per-app check, which lists Piopio under Recently Requested for one that isn't (U0b). Reached
    /// only once Piopio's own grant allowed the app: Piopio's card first, then macOS (spec 48 §2.1).
    private func macOSRefuses(_ app: ComputerTarget) -> JSONValue? {
        if ComputerReader.trusted(for: app.bundleID) { return nil }
        guard ComputerReader.perApp else { return Self.reply(false, ComputerReaderError.notTrusted.description) }
        if Date().timeIntervalSince(askedMacOS[app.bundleID] ?? .distantPast) > 60 {
            askedMacOS[app.bundleID] = Date()
            ComputerReader.requestTrust(for: app.bundleID)
            let reader = reader
            Task.detached { reader.knock(app) }
        }
        return Self.reply(false, ComputerReaderError.notAllowed(app.name).description)
    }

    static func needs(_ app: ComputerTarget, _ need: ComputerGate.Need, detail: String) -> JSONValue {
        .object(["ok": .bool(false), "output": .string("\(app.name) needs the user's permission first."), "needsApp": .object(["id": .string(app.bundleID), "name": .string(app.name), "need": .string(need.rawValue), "detail": .string(detail)])])
    }

    static func clip(_ s: String) -> String { s.count > 50 ? String(s.prefix(49)) + "…" : s }

    static func text(_ v: JSONValue?) -> String {
        switch v {
        case .string(let s)?: clip(s)
        case .number(let n)?: n == n.rounded() ? String(Int(n)) : String(n)
        case .bool(let b)?: b ? "on" : "off"
        default: ""
        }
    }

    static func any(_ v: JSONValue?) -> Any {
        switch v {
        case .string(let s)?: s
        case .number(let n)?: n
        case .bool(let b)?: b
        default: ""
        }
    }

    /// Running apps by name; window titles only for apps this conversation may see (23 CU4: nothing else of the screen).
    private func apps(levels: [String: String], never: Set<String>) -> JSONValue {
        let apps = ComputerReader.apps().filter { !never.contains($0.bundleID) }.sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
        var lines: [String] = []
        for a in apps {
            let level = levels[a.bundleID]
            var line = "- \(a.name)\(ComputerReader.englishName(a).map { " (also “\($0)”)" } ?? "") [\(a.bundleID)]"
            switch level {
            case nil: line += ": not allowed yet (the first look asks the user)"
            case "blocked": line += ": blocked"
            default:
                line += ": \(level!)"
                if ComputerReader.trusted(for: a.bundleID) {
                    let titles = reader.windowTitles(a).filter { !$0.isEmpty }.prefix(6)
                    if !titles.isEmpty { line += "; windows: " + titles.map { "“\($0)”" }.joined(separator: ", ") }
                } else if ComputerReader.perApp {
                    line += "; macOS hasn't allowed Piopio to control it yet (macOS asks the user the first time it's used)"
                }
            }
            lines.append(line)
        }
        if !ComputerReader.perApp, !ComputerReader.trusted { lines.append("\nPiopio doesn't have the Accessibility permission yet, so it can't read windows. The user can allow it in Settings › Tools › Computer use.") }
        return Self.reply(true, lines.isEmpty ? "No apps are open." : lines.joined(separator: "\n"))
    }

    private func see(_ app: ComputerTarget, _ args: JSONValue, _ refs: ComputerRefs) async throws -> JSONValue {
        let reader = reader
        let title = args["window"]?.stringValue
        let windows = try await Task.detached { try reader.windows(app, title: title) }.value
        let w = windows[0]
        let map = ComputerMap.render(w.root, window: w.frame, refs: refs)
        let k = ComputerMap.scale(for: w.frame)
        var text = "\(app.name) — “\(w.title.isEmpty ? "untitled" : w.title)”. Points @(x,y) are in this window's picture, \(Int((w.frame.width * k).rounded()))×\(Int((w.frame.height * k).rounded())) px."
        let others = windows.dropFirst().map { $0.title.isEmpty ? "untitled" : "“\($0.title)”" }
        if !others.isEmpty { text += "\nOther windows: \(others.joined(separator: ", ")) (pass `window` to read one)." }
        text += "\n\n" + (map.lines.isEmpty ? "(Nothing readable in this window. Ask for a picture with image: true.)" : map.lines.joined(separator: "\n"))
        if map.hidden > 0 { text += "\n… \(map.hidden) more not shown: use computer_find to reach them." }
        var images: [(String, String)] = []
        if args["image"]?.boolValue == true {
            if let png = try? await reader.picture(app, window: w) {
                images.append(("image/png", png.base64EncodedString()))
            } else if !ComputerReader.canCapture {
                text += "\n\nNo picture: Piopio doesn't have the Screen Recording permission. The map above is all there is."
            } else {
                text += "\n\nThe window's picture couldn't be taken this time."
            }
        }
        return Self.reply(true, text, images: images)
    }

    private func find(_ app: ComputerTarget, _ args: JSONValue, _ refs: ComputerRefs) async throws -> JSONValue {
        let reader = reader
        let text = args["text"]?.stringValue ?? ""
        guard !text.isEmpty else { return Self.reply(false, "Say what to find.") }
        let (windows, menu) = try await Task.detached { (try reader.windows(app), reader.menuBar(app)) }.value
        let found = ComputerMap.find(text, in: windows.map(\.root) + (menu.map { [$0] } ?? []), window: windows[0].frame, refs: refs)
        return Self.reply(true, found.isEmpty ? "Nothing in \(app.name) says “\(text)”." : found.joined(separator: "\n"))
    }

    private func wait(_ app: ComputerTarget, _ args: JSONValue) async throws -> JSONValue {
        let reader = reader
        let text = args["for"]?.stringValue ?? ""
        let gone = args["gone"]?.boolValue == true
        let timeout = min(60, max(1, args["timeout"]?.numberValue ?? 10))
        let until = Date().addingTimeInterval(timeout)
        repeat {
            let windows = (try? await Task.detached { try reader.windows(app) }.value) ?? []
            let present = windows.contains { $0.title.localizedCaseInsensitiveContains(text) } || ComputerMap.contains(text, in: windows.map(\.root))
            if present != gone { return Self.reply(true, gone ? "“\(text)” is gone from \(app.name)." : "“\(text)” is showing in \(app.name).") }
            try await Task.sleep(for: .milliseconds(500))
        } while Date() < until
        return Self.reply(false, "After \(Int(timeout))s, “\(text)” \(gone ? "is still" : "isn't") showing in \(app.name).")
    }

    static func reply(_ ok: Bool, _ output: String, images: [(String, String)] = []) -> JSONValue {
        var o: [String: JSONValue] = ["ok": .bool(ok), "output": .string(output)]
        if !images.isEmpty { o["images"] = .array(images.map { .object(["mimeType": .string($0.0), "data": .string($0.1)]) }) }
        return .object(o)
    }
}
