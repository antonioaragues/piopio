import AppKit
import PiopioComputer
import PiopioKit

// Computer use's reading tools in the app (docs/spec/23 U1): `app.tool` calls with the group `computer`. The engine
// sends the levels this call may use and the never list (computer-tools.ts); this checks them again against the app
// the model named (ComputerGate), reads it (ComputerReader) and answers, or answers `needsApp` and does nothing.
//
// Only reading for now: the acting tools (U2) aren't offered, because this app doesn't say `computer.act`.

actor ComputerCenter {
    static let shared = ComputerCenter()

    /// Until U1 ships (its first-run sheet, spec 23 §8, 48 §2.1), computer use is for development: the app says
    /// `computer` to the engine, and Settings shows the page, only in Debug builds or with PIOPIO_COMPUTER_USE=1.
    nonisolated static var available: Bool {
        #if DEBUG
        true
        #else
        ProcessInfo.processInfo.environment["PIOPIO_COMPUTER_USE"] == "1"
        #endif
    }

    private var refs: [pid_t: ComputerRefs] = [:]
    private let reader = ComputerReader.shared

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
        guard ["computer_see", "computer_find", "computer_wait"].contains(name) else {
            return Self.reply(false, "This version of Piopio can look at apps but not act in them yet.")
        }
        guard let raw = args["app"]?.stringValue, !raw.isEmpty else { return Self.reply(false, "Say which app: its name as the Dock shows it.") }
        guard let app = ComputerReader.app(named: raw) else { return Self.reply(false, "\(raw) isn't running. Ask the user to open it, or check the name with computer_apps.") }
        switch ComputerGate.check(app.bundleID, name: app.name, need: .see, levels: levels, never: never, approved: approved, ownBundle: Bundle.main.bundleIdentifier) {
        case .refused(let why): return Self.reply(false, why)
        case .needs(let need):
            return .object(["ok": .bool(false), "output": .string("Seeing \(app.name) needs the user's permission."), "needsApp": .object(["id": .string(app.bundleID), "name": .string(app.name), "need": .string(need.rawValue)])])
        case .allowed: break
        }
        let refs = refs[app.pid] ?? ComputerRefs()
        self.refs[app.pid] = refs
        do {
            switch name {
            case "computer_see": return try await see(app, args, refs)
            case "computer_find": return try await find(app, args, refs)
            default: return try await wait(app, args)
            }
        } catch let error as ComputerReaderError {
            return Self.reply(false, error.description)
        } catch {
            return Self.reply(false, "Couldn't read \(app.name): \(error.localizedDescription)")
        }
    }

    /// Running apps by name; window titles only for apps this conversation may see (23 CU4: nothing else of the screen).
    private func apps(levels: [String: String], never: Set<String>) -> JSONValue {
        let apps = ComputerReader.apps().filter { !never.contains($0.bundleID) }.sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
        let trusted = ComputerReader.trusted
        var lines: [String] = []
        for a in apps {
            let level = levels[a.bundleID]
            var line = "- \(a.name)\(ComputerReader.englishName(a).map { " (also “\($0)”)" } ?? "") [\(a.bundleID)]"
            switch level {
            case nil: line += ": not allowed yet (the first look asks the user)"
            case "blocked": line += ": blocked"
            default:
                line += ": \(level!)"
                if trusted {
                    let titles = reader.windowTitles(a).filter { !$0.isEmpty }.prefix(6)
                    if !titles.isEmpty { line += "; windows: " + titles.map { "“\($0)”" }.joined(separator: ", ") }
                }
            }
            lines.append(line)
        }
        if !trusted { lines.append("\nPiopio doesn't have the Accessibility permission yet, so it can't read windows. The user can allow it in Settings › Tools › Computer use.") }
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
