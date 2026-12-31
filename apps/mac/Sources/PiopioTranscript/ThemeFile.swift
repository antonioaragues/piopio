import Foundation
import PiopioKit

// Your own themes (docs/design/themes, "Your own themes"): one JSON file each in the Themes folder. Only `window` and
// `text` are needed in a mode; the rest is worked out from them the way Piopio's own grey is. A file that can't be read
// stays in the list with what's wrong, so a typo doesn't make a theme vanish.

public enum ThemeFile {
    /// `$PIOPIO_HOME/themes` or `~/Library/Application Support/Piopio/themes`.
    public static var folder: URL { EngineClient.defaultHome().appending(path: "themes", directoryHint: .isDirectory) }

    /// A file in the folder: a theme, or why it isn't one.
    public enum Entry: Sendable, Equatable, Identifiable {
        case theme(Theme)
        case broken(file: URL, problem: String)

        public var id: String {
            switch self {
            case .theme(let t): t.id
            case .broken(let file, _): "broken:" + file.lastPathComponent
            }
        }
    }

    /// The names a mode may have, in the order a new file writes them.
    public static let keys = ["window", "text", "sidebar", "card", "bubble", "secondary", "faint", "lines", "link", "waiting"]

    /// Every `.json` in the folder, by name. No folder: none.
    public static func load(from folder: URL = folder) -> [Entry] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension.lowercased() == "json" }
            .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
            .map { file in
                guard let data = try? Data(contentsOf: file) else { return .broken(file: file, problem: "Can't open the file") }
                switch parse(data, file: file) {
                case .success(let theme): return .theme(theme)
                case .failure(let problem): return .broken(file: file, problem: problem.message)
                }
            }
    }

    public struct Problem: Error, Equatable { public let message: String }

    /// One file's theme. Its id is `user:` and the file's name, which is what Settings saves.
    public static func parse(_ data: Data, file: URL) -> Result<Theme, Problem> {
        let object: Any
        do { object = try JSONSerialization.jsonObject(with: data) } catch {
            return .failure(Problem(message: jsonProblem(error)))
        }
        guard let root = object as? [String: Any] else { return .failure(Problem(message: "It isn't a theme: the file should be one { … }")) }
        if let unknown = root.keys.sorted().first(where: { !["name", "note", "light", "dark", "$schema"].contains($0) }) {
            return .failure(Problem(message: "\u{201C}\(unknown)\u{201D} isn't a theme's name, note, light or dark"))
        }
        let stem = file.deletingPathExtension().lastPathComponent
        let name = (root["name"] as? String).flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 } ?? stem
        do {
            let light = try root["light"].map { try palette($0, mode: "light", dark: false) }
            let dark = try root["dark"].map { try palette($0, mode: "dark", dark: true) }
            guard light != nil || dark != nil else { throw Problem(message: "It needs \u{201C}light\u{201D}, \u{201C}dark\u{201D} or both") }
            // Only a light one: it stays light, as Nocturne stays dark.
            let note = root["note"] as? String
            return .success(Theme(id: "user:" + stem, name: name, note: note ?? file.lastPathComponent, light: light,
                                  dark: dark ?? light!, file: file, warning: warning(light, dark), lightOnly: dark == nil))
        } catch let problem as Problem {
            return .failure(problem)
        } catch {
            return .failure(Problem(message: "Can't read it"))
        }
    }

    /// A mode's colours: `window` and `text`, then what's left out worked out from them (Piopio's grey comes out of
    /// its own two colours within a step of what it is).
    static func palette(_ value: Any, mode: String, dark: Bool) throws -> Palette {
        guard let dict = value as? [String: Any] else { throw Problem(message: "\u{201C}\(mode)\u{201D} should be { … } with its colours") }
        if let unknown = dict.keys.sorted().first(where: { !keys.contains($0) }) {
            throw Problem(message: "\u{201C}\(unknown)\u{201D} in \u{201C}\(mode)\u{201D} isn't one of the names: \(keys.joined(separator: ", "))")
        }
        func colour(_ key: String) throws -> RGBA? {
            guard let raw = dict[key] else { return nil }
            guard let text = raw as? String, let c = hexColour(text) else {
                throw Problem(message: "\u{201C}\(key)\u{201D} in \u{201C}\(mode)\u{201D} isn't a colour: write it as #RRGGBB")
            }
            return c
        }
        guard let window = try colour("window") else { throw Problem(message: "\u{201C}\(mode)\u{201D} needs a \u{201C}window\u{201D} colour") }
        guard let text = try colour("text") else { throw Problem(message: "\u{201C}\(mode)\u{201D} needs a \u{201C}text\u{201D} colour") }
        let side = try colour("sidebar") ?? (dark ? window.mix(.black, 0.18) : window.mix(text, 0.035))
        let card = try colour("card") ?? (dark ? window.mix(text, 0.04) : window.mix(.white, 0.6))
        let bubble = try colour("bubble") ?? window.mix(text, dark ? 0.06 : 0.065)
        let secondary = try colour("secondary") ?? text.mix(window, 0.35)
        let faint = try colour("faint") ?? text.mix(window, 0.55)
        let lines = try colour("lines") ?? text
        let link = try colour("link")
        let waiting = try colour("waiting") ?? RGBA(0xFFD75E)
        var p = Palette(win: 0, side: 0, card: 0, bubble: 0, seg: 0, fg: 0, fg2: 0, fg3: 0, inv: 0, invfg: 0, ink: 0, link: nil, waiting: 0, dark: dark)
        p.win = window; p.side = side; p.card = card; p.bubble = bubble
        p.seg = dark ? window.mix(text, 0.12) : card
        p.fg = text; p.fg2 = secondary; p.fg3 = faint; p.inv = text; p.invfg = window
        p.ink = lines; p.link = link; p.waiting = waiting
        p.field = side.mix(text, dark ? 0.06 : 0.065)
        p.cardField = window.mix(text, dark ? 0.06 : 0.045)
        return p
    }

    /// "#RGB" or "#RRGGBB".
    static func hexColour(_ s: String) -> RGBA? {
        var h = s.trimmingCharacters(in: .whitespaces)
        guard h.hasPrefix("#") else { return nil }
        h.removeFirst()
        if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
        guard h.count == 6, let v = UInt32(h, radix: 16) else { return nil }
        return RGBA(v)
    }

    /// Text that won't read well: the theme still works, its tile says so.
    static func warning(_ light: Palette?, _ dark: Palette?) -> String? {
        func contrast(_ a: RGBA, _ b: RGBA) -> Double {
            let (x, y) = (a.luminance, b.luminance)
            return (max(x, y) + 0.05) / (min(x, y) + 0.05)
        }
        for p in [light, dark].compactMap({ $0 }) {
            if contrast(p.fg, p.win) < 4.5 { return "Text is hard to read" }
            if contrast(p.fg2, p.win) < 4.5 { return "Secondary text is hard to read" }
            if contrast(p.fg3, p.win) < 2.5 { return "Faint text is hard to read" }
        }
        return nil
    }

    /// JSONSerialization says where: "around line 4, column 12".
    static func jsonProblem(_ error: Error) -> String {
        let text = ((error as NSError).userInfo[NSDebugDescriptionErrorKey] as? String) ?? ""
        if let line = text.firstMatch(of: /line (\d+)/)?.1 { return "Can't read line \(line): check its commas and quotes" }
        return "Can't read it: check its commas and quotes"
    }

    // MARK: A new file

    /// A theme as a file to edit: every colour written out, so changing one is the only thing to do.
    public static func json(for theme: Theme, name: String) -> Data {
        func mode(_ p: Palette) -> String {
            var pairs: [(String, String)] = [("window", p.win.hex), ("text", p.fg.hex), ("sidebar", p.side.hex), ("card", p.card.hex),
                                             ("bubble", p.bubble.hex), ("secondary", p.fg2.hex), ("faint", p.fg3.hex)]
            if let link = p.link { pairs.append(("link", link.hex)) }
            pairs.append(("waiting", p.waiting.hex))
            return "{\n" + pairs.map { "    \"\($0.0)\": \"\($0.1)\"" }.joined(separator: ",\n") + "\n  }"
        }
        var parts = ["  \"name\": \(quoted(name))", "  \"note\": \(quoted("From \(theme.name)"))"]
        if let light = theme.light { parts.append("  \"light\": " + mode(light)) }
        if !theme.lightOnly { parts.append("  \"dark\": " + mode(theme.dark)) }
        return Data(("{\n" + parts.joined(separator: ",\n") + "\n}\n").utf8)
    }

    private static func quoted(_ s: String) -> String {
        String(decoding: (try? JSONEncoder().encode(s)) ?? Data("\"\"".utf8), as: UTF8.self)
    }

    /// Writes a copy of a theme to edit ("My theme.json", "My theme 2.json"…) and returns its file.
    public static func create(from theme: Theme, in folder: URL = folder) throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var n = 1
        var name = "My theme"
        var file = folder.appending(path: name + ".json")
        while FileManager.default.fileExists(atPath: file.path) {
            n += 1
            name = "My theme \(n)"
            file = folder.appending(path: name + ".json")
        }
        try json(for: theme, name: name).write(to: file, options: .atomic)
        return file
    }
}
