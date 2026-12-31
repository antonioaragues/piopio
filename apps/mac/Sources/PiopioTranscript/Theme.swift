import AppKit
import Observation
import Synchronization

// Themes (docs/design/themes): the colours behind every `DS` token, in light and dark, plus the colour of what waits
// for you and the size of the conversation's text. Grey is Piopio as it was; the others only change colours, never
// layout. `Look` holds the choice, and `DS` reads its colours from it.

/// A colour with its alpha, so themes can be written as hex and mixed.
public struct RGBA: Sendable, Equatable {
    public var r, g, b, a: Double

    public init(_ hex: UInt32, alpha: Double = 1) {
        r = Double((hex >> 16) & 0xFF) / 255
        g = Double((hex >> 8) & 0xFF) / 255
        b = Double(hex & 0xFF) / 255
        a = alpha
    }

    init(r: Double, g: Double, b: Double, a: Double) { (self.r, self.g, self.b, self.a) = (r, g, b, a) }

    /// `t` of the way from this colour to `other` (alpha kept).
    public func mix(_ other: RGBA, _ t: Double) -> RGBA {
        RGBA(r: r + (other.r - r) * t, g: g + (other.g - g) * t, b: b + (other.b - b) * t, a: a)
    }

    public func alpha(_ a: Double) -> RGBA { RGBA(r: r, g: g, b: b, a: a) }

    /// The hex of its colour, without alpha ("#FFD75E").
    public var hex: String {
        String(format: "#%02X%02X%02X", Int((r * 255).rounded()), Int((g * 255).rounded()), Int((b * 255).rounded()))
    }

    public var ns: NSColor { NSColor(srgbRed: r, green: g, blue: b, alpha: a) }

    /// WCAG relative luminance, for the contrast checks in the tests.
    public var luminance: Double {
        func lin(_ c: Double) -> Double { c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }

    public static let black = RGBA(0x000000)
    public static let white = RGBA(0xFFFFFF)
}

/// One theme in one mode (light or dark).
public struct Palette: Sendable, Equatable {
    /// The content card (chat, pages); the window under the cards (sidebar, side panels); the cards that need you and
    /// the composer; a user message; a segmented control's selected segment and white pills.
    public var win, side, card, bubble, seg: RGBA
    /// Fields on the window, and inside a card.
    public var field, cardField: RGBA
    /// Text: the answer, secondary, process; the one black action and its text.
    public var fg, fg2, fg3, inv, invfg: RGBA
    /// Hairlines, hover fills and tracks are this ink at each token's alpha.
    public var ink: RGBA
    /// How much stronger than Grey the hairlines and edges are (High contrast: 3), and the quiet fills.
    public var edge: Double
    public var fill: Double
    /// Links and the caret; nil follows the system accent (Grey).
    public var link: RGBA?
    /// What waits for you: the theme's own colour.
    public var waiting: RGBA
    /// Hand-tuned tones for `waiting` (Grey's yolk); nil derives them (`WaitingTones.derived`).
    public var waitingTones: WaitingTones?

    public init(win: UInt32, side: UInt32, card: UInt32, bubble: UInt32, seg: UInt32, field: UInt32? = nil, cardField: UInt32? = nil,
                fg: UInt32, fg2: UInt32, fg3: UInt32, inv: UInt32, invfg: UInt32, ink: UInt32, edge: Double = 1, fill: Double = 1,
                link: UInt32?, waiting: UInt32, waitingTones: WaitingTones? = nil, dark: Bool) {
        self.win = RGBA(win); self.side = RGBA(side); self.card = RGBA(card); self.bubble = RGBA(bubble); self.seg = RGBA(seg)
        self.fg = RGBA(fg); self.fg2 = RGBA(fg2); self.fg3 = RGBA(fg3); self.inv = RGBA(inv); self.invfg = RGBA(invfg)
        self.ink = RGBA(ink); self.edge = edge; self.fill = fill
        self.link = link.map { RGBA($0) }
        self.waiting = RGBA(waiting)
        self.waitingTones = waitingTones
        // A step from the window towards the text: they read without a line (Grey's values, mixed).
        self.field = field.map { RGBA($0) } ?? self.side.mix(self.fg, dark ? 0.06 : 0.065)
        self.cardField = cardField.map { RGBA($0) } ?? self.win.mix(self.fg, dark ? 0.06 : 0.045)
    }
}

/// The tones of what waits for you, around its colour: the tray's tint and edge, its secondary text and its inset.
public struct WaitingTones: Sendable, Equatable {
    public var tint, line, text, well: RGBA

    public init(tint: RGBA, line: RGBA, text: RGBA, well: RGBA) { (self.tint, self.line, self.text, self.well) = (tint, line, text, well) }

    /// From any colour, on a palette: the tint is the colour washed into the window, the edge a darker shade (light) or
    /// the colour itself (dark), faint; the text leans from the colour towards ink.
    public static func derived(_ base: RGBA, on p: Palette, dark: Bool) -> WaitingTones {
        dark
            ? WaitingTones(tint: p.win.mix(base, 0.16), line: base.alpha(0.20), text: p.fg.mix(base, 0.35).mix(p.win, 0.12), well: RGBA.black.alpha(0.22))
            : WaitingTones(tint: p.win.mix(base, 0.28), line: base.mix(.black, 0.53).alpha(0.16), text: base.mix(.black, 0.6).mix(p.fg, 0.3), well: RGBA.white.alpha(0.75))
    }
}

public struct Theme: Identifiable, Sendable, Equatable {
    public let id: String
    public let name: String
    /// A few words under its tile.
    public let note: String
    /// Nil for a theme that's always dark (Nocturne, Midnight).
    public let light: Palette?
    public let dark: Palette
    /// Your own theme's file (`ThemeFile`); nil for Piopio's.
    public var file: URL? = nil
    /// Text in it that won't read well, said on its tile.
    public var warning: String? = nil
    /// A theme of yours with only a light mode: it stays light (`dark` holds the same palette).
    public var lightOnly = false

    public var darkOnly: Bool { light == nil }
    public var isYours: Bool { file != nil }
    public func palette(dark isDark: Bool) -> Palette { lightOnly ? (light ?? dark) : isDark ? dark : (light ?? dark) }
}

/// The colour of what waits for you: the theme's own, or one you pick.
public enum WaitingColor: String, CaseIterable, Identifiable, Sendable {
    case theme, yolk, sky, rose, mint, tangerine
    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .theme: "The theme’s"
        case .yolk: "Yolk"
        case .sky: "Sky"
        case .rose: "Rose"
        case .mint: "Mint"
        case .tangerine: "Tangerine"
        }
    }

    /// Nil: the theme's.
    public var color: RGBA? {
        switch self {
        case .theme: nil
        case .yolk: RGBA(0xFFD75E)
        case .sky: RGBA(0x6CC3FF)
        case .rose: RGBA(0xFF92CF)
        case .mint: RGBA(0x5ED6A0)
        case .tangerine: RGBA(0xFFA24C)
        }
    }
}

/// The size of answers and your messages. The rest of the app keeps its sizes (a type scale comes later).
public enum TextSize: String, CaseIterable, Identifiable, Sendable {
    case small, standard, large, larger
    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .small: "Small"
        case .standard: "Default"
        case .large: "Large"
        case .larger: "Larger"
        }
    }

    public var scale: CGFloat {
        switch self {
        case .small: 0.93
        case .standard: 1
        case .large: 1.1
        case .larger: 1.2
        }
    }
}

public enum Themes {
    /// Grey's yolk, as docs/design/waiting tuned it by hand.
    private static let greyTonesLight = WaitingTones(tint: RGBA(0xFFF4CF), line: RGBA(0x785800, alpha: 0.16), text: RGBA(0x6A5C30), well: RGBA.white.alpha(0.75))
    private static let greyTonesDark = WaitingTones(tint: RGBA(0x3D3621), line: RGBA(0xFFD75E, alpha: 0.20), text: RGBA(0xCDBF93), well: RGBA.black.alpha(0.22))

    public static let grey = Theme(
        // Shown as Piopio; the id stays "grey", which is what's saved.
        id: "grey", name: "Piopio", note: "As it comes",
        light: Palette(win: 0xFCFCFB, side: 0xF4F4F2, card: 0xFFFFFF, bubble: 0xEDEDEC, seg: 0xFFFFFF, field: 0xE9E9E6, cardField: 0xF1F1EF,
                       fg: 0x1F1F1E, fg2: 0x6B6B67, fg3: 0x9B9B96, inv: 0x1F1F1E, invfg: 0xFFFFFF, ink: 0x000000,
                       link: nil, waiting: 0xFFD75E, waitingTones: greyTonesLight, dark: false),
        dark: Palette(win: 0x1E1E1D, side: 0x191918, card: 0x252524, bubble: 0x2B2B29, seg: 0x3A3A38, field: 0x252524, cardField: 0x2A2A28,
                      fg: 0xECECEA, fg2: 0xA6A6A1, fg3: 0x77776F, inv: 0xECECEA, invfg: 0x1E1E1D, ink: 0xFFFFFF,
                      link: nil, waiting: 0xFFD75E, waitingTones: greyTonesDark, dark: true))

    public static let paper = Theme(
        id: "paper", name: "Paper", note: "Warm, like a page",
        light: Palette(win: 0xFBF8F1, side: 0xF1ECE0, card: 0xFFFDF8, bubble: 0xECE4D4, seg: 0xFFFDF8,
                       fg: 0x2A251D, fg2: 0x6B6253, fg3: 0x988E7C, inv: 0x2A251D, invfg: 0xFFFDF8, ink: 0x3C2800, edge: 1.25, fill: 1.15,
                       link: 0x9A4A1C, waiting: 0xFFC94D, dark: false),
        dark: Palette(win: 0x22201B, side: 0x1B1915, card: 0x2B2822, bubble: 0x34302A, seg: 0x3D3931,
                      fg: 0xEDE6D8, fg2: 0xB0A793, fg3: 0x857C6A, inv: 0xEDE6D8, invfg: 0x22201B, ink: 0xFFF0D2, edge: 1.1,
                      link: 0xE3A06B, waiting: 0xFFC94D, dark: true))

    public static let slate = Theme(
        id: "slate", name: "Slate", note: "Cool blue-grey",
        light: Palette(win: 0xFAFBFC, side: 0xEEF1F5, card: 0xFFFFFF, bubble: 0xE5EAF0, seg: 0xFFFFFF,
                       fg: 0x1B2027, fg2: 0x5B6472, fg3: 0x8A93A0, inv: 0x1B2027, invfg: 0xFFFFFF, ink: 0x142846, edge: 1.1,
                       link: 0x1F66C1, waiting: 0xFFD75E, dark: false),
        dark: Palette(win: 0x1A1D22, side: 0x14171B, card: 0x22262C, bubble: 0x2A2F36, seg: 0x353B44,
                      fg: 0xE6EAF0, fg2: 0xA0A8B4, fg3: 0x6F7884, inv: 0xE6EAF0, invfg: 0x1A1D22, ink: 0xC8DCFF, edge: 1.1,
                      link: 0x6CB2FF, waiting: 0xFFD75E, dark: true))

    public static let ember = Theme(
        id: "ember", name: "Ember", note: "Retro, earthy",
        light: Palette(win: 0xFBF4E4, side: 0xF2E8D1, card: 0xFFFAEE, bubble: 0xEADDC2, seg: 0xFFFAEE,
                       fg: 0x3A3128, fg2: 0x6E604E, fg3: 0x978770, inv: 0x3A3128, invfg: 0xFFFAEE, ink: 0x503200, edge: 1.35, fill: 1.15,
                       link: 0x2C7A74, waiting: 0xF6A623, dark: false),
        dark: Palette(win: 0x282521, side: 0x201E1B, card: 0x322E29, bubble: 0x3B3630, seg: 0x48423A,
                      fg: 0xEBDDC0, fg2: 0xB8A88A, fg3: 0x8B7E67, inv: 0xEBDDC0, invfg: 0x282521, ink: 0xFFE6BE, edge: 1.1,
                      link: 0x86C9BF, waiting: 0xF6A623, dark: true))

    /// Dark and purple, after the editor themes people like at night. Always dark.
    public static let nocturne = Theme(
        id: "nocturne", name: "Nocturne", note: "Always dark", light: nil,
        dark: Palette(win: 0x262438, side: 0x1D1B2A, card: 0x2E2B42, bubble: 0x36324D, seg: 0x433E5E,
                      fg: 0xF3F0FA, fg2: 0xB9B2D3, fg3: 0x8C85AB, inv: 0xF3F0FA, invfg: 0x262438, ink: 0xDCC8FF, edge: 1.33, fill: 1.15,
                      link: 0xC4A1FF, waiting: 0xFF92CF, dark: true))

    /// Pure black, for OLED screens. Always dark.
    public static let midnight = Theme(
        id: "midnight", name: "Midnight", note: "Pure black, for OLED", light: nil,
        dark: Palette(win: 0x000000, side: 0x000000, card: 0x121212, bubble: 0x1C1C1C, seg: 0x2A2A2A, field: 0x161616, cardField: 0x161616,
                      fg: 0xE6E6E6, fg2: 0x9C9C9C, fg3: 0x707070, inv: 0xE6E6E6, invfg: 0x000000, ink: 0xFFFFFF, edge: 1.55, fill: 1.15,
                      link: 0x5EA8FF, waiting: 0xFFD75E, dark: true))

    /// Every grey readable: fg3 reaches 4.5:1 on the window, and hairlines are three times as strong.
    public static let highContrast = Theme(
        id: "contrast", name: "High contrast", note: "Every grey readable",
        light: Palette(win: 0xFFFFFF, side: 0xEFEFEF, card: 0xFFFFFF, bubble: 0xE4E4E4, seg: 0xFFFFFF,
                       fg: 0x000000, fg2: 0x383838, fg3: 0x5C5C5C, inv: 0x000000, invfg: 0xFFFFFF, ink: 0x000000, edge: 3, fill: 1.6,
                       link: 0x0047B3, waiting: 0xFFCC33, dark: false),
        dark: Palette(win: 0x000000, side: 0x0E0E0E, card: 0x161616, bubble: 0x262626, seg: 0x3A3A3A,
                      fg: 0xFFFFFF, fg2: 0xD2D2D2, fg3: 0xA8A8A8, inv: 0xFFFFFF, invfg: 0x000000, ink: 0xFFFFFF, edge: 3.3, fill: 1.7,
                      link: 0x7DBBFF, waiting: 0xFFD75E, dark: true))

    /// In the order Settings shows them.
    public static let all: [Theme] = [grey, paper, slate, ember, nocturne, midnight, highContrast]

    /// Piopio's theme with this id, or one of yours; Piopio's grey when there's none (a file that went or broke).
    public static func named(_ id: String?, yours: [ThemeFile.Entry] = []) -> Theme {
        if let theme = all.first(where: { $0.id == id }) { return theme }
        for case .theme(let theme) in yours where theme.id == id { return theme }
        return grey
    }
}

/// What you chose in Settings › Appearance (light or dark is the app's own `AppAppearance`).
public struct LookChoice: Sendable, Equatable {
    public var theme: Theme
    public var waiting: WaitingColor
    public var textSize: TextSize
    /// The window around the content card, where the sidebar is, shows the desktop through, blurred, as Finder's
    /// sidebar does (docs/design/j3-ideas, glass "A"). Off by default.
    public var translucentSidebar: Bool

    public init(theme: Theme = Themes.grey, waiting: WaitingColor = .theme, textSize: TextSize = .standard, translucentSidebar: Bool = false) {
        (self.theme, self.waiting, self.textSize, self.translucentSidebar) = (theme, waiting, textSize, translucentSidebar)
    }

    static let themeKey = "theme", waitingKey = "waitingColor", textSizeKey = "textSize", translucentKey = "translucentSidebar"

    public static var saved: LookChoice { saved(yours: []) }

    static func saved(yours: [ThemeFile.Entry]) -> LookChoice {
        let d = UserDefaults.standard
        return LookChoice(theme: Themes.named(d.string(forKey: themeKey), yours: yours),
                          waiting: d.string(forKey: waitingKey).flatMap(WaitingColor.init(rawValue:)) ?? .theme,
                          textSize: d.string(forKey: textSizeKey).flatMap(TextSize.init(rawValue:)) ?? .standard,
                          translucentSidebar: d.bool(forKey: translucentKey))
    }

    func save() {
        let d = UserDefaults.standard
        d.set(theme.id, forKey: Self.themeKey)
        d.set(waiting.rawValue, forKey: Self.waitingKey)
        d.set(textSize.rawValue, forKey: Self.textSizeKey)
        d.set(translucentSidebar, forKey: Self.translucentKey)
    }

    /// The colour of what waits for you, and its tones, in one mode.
    public func waitingTones(dark: Bool) -> (base: RGBA, tones: WaitingTones) {
        let p = theme.palette(dark: dark)
        let base = waiting.color ?? p.waiting
        // Hand-tuned tones only for the theme's own colour.
        if base == p.waiting, let tones = p.waitingTones { return (base, tones) }
        return (base, WaitingTones.derived(base, on: p, dark: dark))
    }
}

/// One choice's colours in one mode, solid (what a token resolves to when it's drawn).
final class ResolvedColors: Sendable {
    let win, side, cardEdge, composerEdge, field, cardField, card, chip, bubble, codeChip, track, seg, glassEdge: NSColor
    let fg, fg2, fg3, line, inv, invfg: NSColor
    let waiting, waitingEdge, waitingTint, waitingLine, waitingText, waitingWell: NSColor
    /// Nil: the system accent.
    let link: NSColor?

    init(_ choice: LookChoice, dark: Bool) {
        let p = choice.theme.palette(dark: dark)
        let w = choice.waitingTones(dark: dark)
        /// The palette's ink at Grey's alpha for this token, times the theme's edge or fill.
        func overlay(_ light: Double, _ darkAlpha: Double, _ k: Double) -> NSColor { p.ink.alpha(min(1, (dark ? darkAlpha : light) * k)).ns }
        win = p.win.ns; side = p.side.ns; card = p.card.ns; bubble = p.bubble.ns; seg = p.seg.ns
        field = p.field.ns; cardField = p.cardField.ns
        fg = p.fg.ns; fg2 = p.fg2.ns; fg3 = p.fg3.ns; inv = p.inv.ns; invfg = p.invfg.ns
        cardEdge = overlay(0.06, 0.07, p.edge)
        composerEdge = overlay(0.09, 0.10, p.edge)
        glassEdge = overlay(0.08, 0.09, p.edge)
        line = overlay(0.08, 0.09, p.edge)
        chip = overlay(0.06, 0.07, p.fill)
        codeChip = overlay(0.045, 0.055, p.fill)
        track = overlay(0.05, 0.06, p.fill)
        waiting = w.base.ns
        // Ink around the dot in light mode, where a pale colour alone is lost on white; the colour itself in dark.
        waitingEdge = dark ? w.base.ns : p.fg.ns
        waitingTint = w.tones.tint.ns; waitingLine = w.tones.line.ns; waitingText = w.tones.text.ns; waitingWell = w.tones.well.ns
        link = p.link?.ns
    }
}

/// The `DS` colours of one choice. Each token is a dynamic colour that resolves against the look current when it's
/// drawn, so one kept from before (a cached attribute, a layer) takes the new theme the next time it draws. They're new
/// objects for every choice all the same, so SwiftUI, which compares colours, sees them change.
final class LookColors: Sendable {
    let light, dark: ResolvedColors
    let textScale: CGFloat
    let win, side, cardEdge, composerEdge, field, cardField, card, chip, bubble, codeChip, track, seg, glassEdge: NSColor
    let fg, fg2, fg3, line, inv, invfg: NSColor
    let waiting, waitingEdge, waitingTint, waitingLine, waitingText, waitingWell: NSColor
    let accent, accentLine: NSColor

    init(_ choice: LookChoice) {
        light = ResolvedColors(choice, dark: false)
        dark = ResolvedColors(choice, dark: true)
        textScale = choice.textSize.scale
        func token(_ k: KeyPath<ResolvedColors, NSColor>) -> NSColor {
            NSColor(name: nil) { Look.shared.resolved(dark: DS.isDark($0))[keyPath: k] }
        }
        win = token(\.win); side = token(\.side); cardEdge = token(\.cardEdge); composerEdge = token(\.composerEdge)
        field = token(\.field); cardField = token(\.cardField); card = token(\.card); chip = token(\.chip); bubble = token(\.bubble)
        codeChip = token(\.codeChip); track = token(\.track); seg = token(\.seg); glassEdge = token(\.glassEdge)
        fg = token(\.fg); fg2 = token(\.fg2); fg3 = token(\.fg3); line = token(\.line); inv = token(\.inv); invfg = token(\.invfg)
        waiting = token(\.waiting); waitingEdge = token(\.waitingEdge); waitingTint = token(\.waitingTint)
        waitingLine = token(\.waitingLine); waitingText = token(\.waitingText); waitingWell = token(\.waitingWell)
        accent = NSColor(name: nil) { a in Look.shared.resolved(dark: DS.isDark(a)).link ?? NSColor.controlAccentColor }
        accentLine = NSColor(name: nil) { a in
            let dark = DS.isDark(a)
            return (Look.shared.resolved(dark: dark).link ?? NSColor.controlAccentColor).withAlphaComponent(dark ? 0.60 : 0.45)
        }
    }
}

/// The current look. SwiftUI views that read a `DS` colour or `DS.textScale` in their body draw again when it changes
/// (Observation); AppKit views get `Look.didChange`.
public final class Look: Observable, @unchecked Sendable {
    public static let shared = Look()
    /// Posted on the main thread after the look changed: AppKit views draw again, transcripts render again.
    public static let didChange = Notification.Name("piopio.lookDidChange")

    private let registrar = ObservationRegistrar()
    private let state: Mutex<(choice: LookChoice, colors: LookColors, yours: [ThemeFile.Entry])>

    private init() {
        let yours = ThemeFile.load()
        let saved = LookChoice.saved(yours: yours)
        state = Mutex((saved, LookColors(saved), yours))
    }

    /// Observation's handle: nothing is stored here, reading it only says "this body depends on the look".
    private var revision: Int { 0 }

    public var choice: LookChoice {
        registrar.access(self, keyPath: \.revision)
        return state.withLock { $0.choice }
    }

    var colors: LookColors {
        registrar.access(self, keyPath: \.revision)
        return state.withLock { $0.colors }
    }

    /// Your themes, and the files in the Themes folder that aren't themes yet (`ThemeFile`).
    public var yours: [ThemeFile.Entry] {
        registrar.access(self, keyPath: \.revision)
        return state.withLock { $0.yours }
    }

    /// Reads the Themes folder again (a file saved, added or taken away). The theme in use takes its file's new
    /// colours; if its file went or broke, Piopio's grey stands in, and the saved choice waits for the file to be back.
    @MainActor public func reloadYours() {
        let yours = ThemeFile.load()
        let changed: Bool = state.withLock { s in
            guard s.yours != yours else { return false }
            s.yours = yours
            if s.choice.theme.isYours || UserDefaults.standard.string(forKey: LookChoice.themeKey)?.hasPrefix("user:") == true {
                var next = s.choice
                next.theme = Themes.named(UserDefaults.standard.string(forKey: LookChoice.themeKey), yours: yours)
                if next != s.choice { s.choice = next; s.colors = LookColors(next) }
            }
            return true
        }
        guard changed else { return }
        registrar.withMutation(of: self, keyPath: \.revision) {}
        NotificationCenter.default.post(name: Self.didChange, object: nil)
        for window in NSApp?.windows ?? [] { Self.redraw(window) }
    }

    /// What a token draws with now: read while drawing, so not observed.
    func resolved(dark: Bool) -> ResolvedColors {
        let colors = state.withLock { $0.colors }
        return dark ? colors.dark : colors.light
    }

    /// Saves a new choice and redraws the app with it. `save: false` only for captures, which mustn't change yours.
    @MainActor public func set(_ choice: LookChoice, save: Bool = true) {
        guard choice != state.withLock({ $0.choice }) else { return }
        if save { choice.save() }
        registrar.withMutation(of: self, keyPath: \.revision) {
            state.withLock { $0.choice = choice; $0.colors = LookColors(choice) }
        }
        NotificationCenter.default.post(name: Self.didChange, object: nil)
        for window in NSApp?.windows ?? [] { Self.redraw(window) }
    }

    /// Draws every view of a window again, and lets those that keep a resolved colour (a layer's border) take the new one.
    @MainActor private static func redraw(_ window: NSWindow) {
        func walk(_ view: NSView) {
            view.needsDisplay = true
            view.viewDidChangeEffectiveAppearance()
            view.subviews.forEach(walk)
        }
        if let frame = window.contentView?.superview ?? window.contentView { walk(frame) }
        window.invalidateShadow()
    }
}
