import Foundation
import Testing
@testable import PiopioTranscript

// Your own themes (docs/design/themes, "Your own themes"): files that read, files that don't, and what's worked out.

private func parse(_ json: String, file: String = "mine.json") -> Result<Theme, ThemeFile.Problem> {
    ThemeFile.parse(Data(json.utf8), file: URL(fileURLWithPath: "/tmp/themes/\(file)"))
}

private func theme(_ json: String, file: String = "mine.json") -> Theme? {
    if case .success(let t) = parse(json, file: file) { return t }
    return nil
}

private func problem(_ json: String) -> String? {
    if case .failure(let p) = parse(json) { return p.message }
    return nil
}

@Test func twoColoursAreATheme() throws {
    let t = try #require(theme(##"{ "name": "Mine", "light": { "window": "#FCFCFB", "text": "#1F1F1E" }, "dark": { "window": "#1E1E1D", "text": "#ECECEA" } }"##))
    #expect(t.id == "user:mine" && t.name == "Mine" && t.isYours)
    #expect(t.note == "mine.json")
    #expect(!t.darkOnly && !t.lightOnly)
    // Piopio's grey from its own two colours: within a step of what it is.
    let light = t.palette(dark: false), dark = t.palette(dark: true)
    func near(_ a: RGBA, _ hex: UInt32) -> Bool {
        let b = RGBA(hex)
        return abs(a.r - b.r) < 0.05 && abs(a.g - b.g) < 0.05 && abs(a.b - b.b) < 0.05
    }
    #expect(near(light.side, 0xF4F4F2) && near(light.bubble, 0xEDEDEC) && near(light.fg2, 0x6B6B67) && near(light.fg3, 0x9B9B96))
    #expect(near(dark.side, 0x191918), "\(dark.side.hex)")
    #expect(near(dark.card, 0x252524), "\(dark.card.hex)")
    #expect(near(dark.fg2, 0xA6A6A1), "\(dark.fg2.hex)")
    #expect(near(dark.fg3, 0x77776F), "\(dark.fg3.hex)")
    #expect(light.link == nil, "no link: the Mac's accent")
    #expect(light.waiting.hex == "#FFD75E", "no waiting: yolk")
    #expect(t.warning == nil)
}

@Test func whatYouWriteWinsOverWhatsWorkedOut() throws {
    let t = try #require(theme(##"{ "light": { "window": "#FDF6E3", "text": "#073642", "sidebar": "#EEE8D5", "link": "#268BD2", "waiting": "#b58900", "faint": "#93a" } }"##, file: "solarized.json"))
    let p = t.palette(dark: false)
    #expect(p.side.hex == "#EEE8D5" && p.link?.hex == "#268BD2" && p.waiting.hex == "#B58900")
    #expect(p.fg3.hex == "#9933AA", "#RGB reads as #RRGGBB")
    #expect(t.name == "solarized", "no name: the file's")
}

@Test func oneModeKeepsTheThemeThatWay() throws {
    let dark = try #require(theme(##"{ "dark": { "window": "#000000", "text": "#FFFFFF" } }"##))
    #expect(dark.darkOnly && !dark.lightOnly)
    let light = try #require(theme(##"{ "light": { "window": "#FFFFFF", "text": "#000000" } }"##))
    #expect(light.lightOnly && !light.darkOnly)
    #expect(light.palette(dark: true) == light.palette(dark: false), "a light-only theme is light in dark mode too")
}

@Test func aFileThatIsntAThemeSaysWhy() {
    #expect(problem("{ \"light\": { \"window\": \"#fff\", }") != nil)
    #expect(problem("{ \"light\": {\n \"window\": \"#fff\"\n \"text\": \"#000\" } }")?.contains("line") == true, "says the line")
    #expect(problem(##"[1, 2]"##)?.contains("isn't a theme") == true)
    #expect(problem(##"{ "name": "x" }"##)?.contains("light") == true)
    #expect(problem(##"{ "light": { "text": "#000" } }"##)?.contains("window") == true)
    #expect(problem(##"{ "light": { "window": "#fff" } }"##)?.contains("text") == true)
    #expect(problem(##"{ "light": { "window": "#fff", "text": "#000", "sidebar": "grey" } }"##)?.contains("\u{201C}sidebar\u{201D}") == true)
    #expect(problem(##"{ "light": { "window": "#fff", "text": "#000", "sidbar": "#eee" } }"##)?.contains("sidbar") == true, "a typo is named")
    #expect(problem(##"{ "colours": {} }"##)?.contains("colours") == true)
}

@Test func textThatWontReadIsWarnedAboutAndStillWorks() throws {
    let t = try #require(theme(##"{ "dark": { "window": "#1F2A22", "text": "#D8E3D3", "faint": "#2E3A30" } }"##))
    #expect(t.warning == "Faint text is hard to read")
    let grey = try #require(theme(##"{ "light": { "window": "#FFFFFF", "text": "#BBBBBB" } }"##))
    #expect(grey.warning == "Text is hard to read")
}

@Test func aNewThemeIsACopyThatReadsBackTheSame() throws {
    for source in [Themes.grey, Themes.paper, Themes.midnight] {
        let data = ThemeFile.json(for: source, name: "My theme")
        let copy = try #require(theme(String(decoding: data, as: UTF8.self), file: "My theme.json"))
        #expect(copy.name == "My theme" && copy.darkOnly == source.darkOnly)
        for dark in source.darkOnly ? [true] : [false, true] {
            let a = source.palette(dark: dark), b = copy.palette(dark: dark)
            #expect(a.win.hex == b.win.hex && a.fg.hex == b.fg.hex && a.side.hex == b.side.hex && a.fg3.hex == b.fg3.hex)
            #expect(a.link?.hex == b.link?.hex && a.waiting.hex == b.waiting.hex)
        }
    }
}

@Test func theFolderListsThemesAndBrokenFilesByName() throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: "themes-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    try Data(##"{ "light": { "window": "#fff", "text": "#000" } }"##.utf8).write(to: folder.appending(path: "b.json"))
    try Data("not json".utf8).write(to: folder.appending(path: "a.json"))
    try Data("ignored".utf8).write(to: folder.appending(path: "notes.txt"))
    let first = try ThemeFile.create(from: Themes.grey, in: folder)
    let second = try ThemeFile.create(from: Themes.grey, in: folder)
    #expect(first.lastPathComponent == "My theme.json" && second.lastPathComponent == "My theme 2.json")
    let entries = ThemeFile.load(from: folder)
    #expect(Array(entries.map(\.id).prefix(2)) == ["broken:a.json", "user:b"])
    #expect(Set(entries.map(\.id).dropFirst(2)) == ["user:My theme", "user:My theme 2"])
    #expect(Themes.named("user:b", yours: entries).id == "user:b")
    #expect(Themes.named("user:gone", yours: entries) == Themes.grey)
}
