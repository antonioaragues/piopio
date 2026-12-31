import Testing
@testable import PiopioTranscript

// Themes (docs/design/themes): Grey stays what Piopio was, and every theme stays readable.

private func contrast(_ a: RGBA, _ b: RGBA) -> Double {
    let (x, y) = (a.luminance, b.luminance)
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)
}

/// Both modes of every theme (the light of one that's always dark is its dark).
private var palettes: [(name: String, palette: Palette, dark: Bool)] {
    Themes.all.flatMap { t in (t.darkOnly ? [true] : [false, true]).map { (t.name, t.palette(dark: $0), $0) } }
}

@Test func greyKeepsTheColoursPiopioHad() {
    let light = Themes.grey.palette(dark: false), dark = Themes.grey.palette(dark: true)
    #expect(light.win.hex == "#FCFCFB" && dark.win.hex == "#1E1E1D")
    #expect(light.side.hex == "#F4F4F2" && dark.side.hex == "#191918")
    #expect(light.field.hex == "#E9E9E6" && dark.cardField.hex == "#2A2A28")
    #expect(light.fg3.hex == "#9B9B96" && dark.fg3.hex == "#77776F")
    #expect(light.link == nil && dark.link == nil) // the system accent, as before
    #expect(light.edge == 1 && light.fill == 1)
    // The yolk docs/design/waiting tuned by hand.
    let yolk = LookChoice().waitingTones(dark: false)
    #expect(yolk.base.hex == "#FFD75E" && yolk.tones.tint.hex == "#FFF4CF" && yolk.tones.text.hex == "#6A5C30")
    #expect(LookChoice().waitingTones(dark: true).tones.tint.hex == "#3D3621")
}

@Test func pickingTheThemesOwnColourKeepsItsTunedTones() {
    let grey = LookChoice(waiting: .yolk).waitingTones(dark: false)
    #expect(grey.tones.tint.hex == "#FFF4CF")
    let sky = LookChoice(waiting: .sky).waitingTones(dark: false)
    #expect(sky.base.hex == "#6CC3FF")
    #expect(sky.tones.tint != grey.tones.tint)
}

@Test func everyThemeReadsWell() {
    for (name, p, dark) in palettes {
        let mode = dark ? "dark" : "light"
        #expect(contrast(p.fg, p.win) >= 7, "\(name) \(mode): the answer's text")
        #expect(contrast(p.fg2, p.win) >= 4.5, "\(name) \(mode): secondary text")
        #expect(contrast(p.fg2, p.side) >= 4.5, "\(name) \(mode): secondary text in the sidebar")
        #expect(contrast(p.invfg, p.inv) >= 7, "\(name) \(mode): the black action")
        if let link = p.link { #expect(contrast(link, p.win) >= 4.5, "\(name) \(mode): links") }
    }
}

@Test func highContrastMakesProcessTextReadable() {
    for dark in [false, true] {
        let p = Themes.highContrast.palette(dark: dark)
        #expect(contrast(p.fg3, p.win) >= 4.5)
        #expect(p.edge >= 3)
    }
}

@Test func whatWaitsForYouReadsInEveryColourAndTheme() {
    for theme in Themes.all {
        for waiting in WaitingColor.allCases {
            for dark in theme.darkOnly ? [true] : [false, true] {
                let choice = LookChoice(theme: theme, waiting: waiting)
                let w = choice.waitingTones(dark: dark)
                let p = theme.palette(dark: dark)
                let label = "\(theme.name) \(waiting.title) \(dark ? "dark" : "light")"
                #expect(contrast(w.tones.text, w.tones.tint) >= 4.5, "\(label): text on the tray")
                #expect(contrast(p.fg, w.tones.tint) >= 7, "\(label): the question on the tray")
                #expect(w.tones.tint != p.win, "\(label): the tray stands out from the page")
            }
        }
    }
}

@Test func alwaysDarkThemesHaveNoLightAndUnknownNamesAreGrey() {
    #expect(Themes.nocturne.darkOnly && Themes.midnight.darkOnly)
    #expect(Themes.midnight.palette(dark: false) == Themes.midnight.dark)
    #expect(Themes.all.filter { !$0.darkOnly }.allSatisfy { $0.light != nil })
    #expect(Themes.named("dracula") == Themes.grey)
    #expect(Themes.named(nil) == Themes.grey)
    #expect(Set(Themes.all.map(\.id)).count == Themes.all.count)
}

@Test func textSizesGrowFromTheDefault() {
    #expect(TextSize.standard.scale == 1)
    #expect(TextSize.allCases.map(\.scale) == TextSize.allCases.map(\.scale).sorted())
    #expect(14 * TextSize.larger.scale <= 17)
}
