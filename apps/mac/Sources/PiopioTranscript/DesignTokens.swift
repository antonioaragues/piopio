import AppKit

/// Piopio design tokens (docs/design/README.md · "Design tokens"), light and dark. Surfaces, text, lines, what waits
/// for you and links come from the chosen theme (`Look`, docs/design/themes); status colours are the same in every theme.
/// AppKit colors so both the TextKit transcript and SwiftUI (`Color(nsColor:)`) share them.
public enum DS {
    /// The reading column's widest (docs/design/card-layout): answers, the composer and the trays above it.
    public static let column: CGFloat = 720

    // MARK: Surfaces and text (docs/design/grey: grey ink, hairlines, no decoration; docs/design/card-layout: the
    // content floats in a card over the window)
    /// The content card's fill (chat, browser, every page), and the content of windows without cards.
    public static var win: NSColor { Look.shared.colors.win }
    /// The window under the cards: the sidebar and the flat side panels (Summary, Files, Inspector) sit on it.
    public static var side: NSColor { Look.shared.colors.side }
    /// A content card's edge: a 1pt ring (the window and the card are close, so the ring carries the separation).
    public static var cardEdge: NSColor { Look.shared.colors.cardEdge }
    /// The composer's edge: a little stronger, since it floats over the card.
    public static var composerEdge: NSColor { Look.shared.colors.composerEdge }
    /// Fields on the window (the Files filter): a step darker than the window, so they read without a line.
    public static var field: NSColor { Look.shared.colors.field }
    /// Fields inside a card (the Browser's address).
    public static var cardField: NSColor { Look.shared.colors.cardField }
    /// Fields and the cards that need you (approvals, questions), and the composer.
    public static var card: NSColor { Look.shared.colors.card }
    /// Hover and selected rows, hover selectors, quiet fills.
    public static var chip: NSColor { Look.shared.colors.chip }
    public static var bubble: NSColor { Look.shared.colors.bubble }
    /// Inline code in an answer (docs/design/code-blocks, A): a step lighter than `chip`, so a paragraph full of
    /// commands and paths doesn't look spotted.
    public static var codeChip: NSColor { Look.shared.colors.codeChip }
    /// A segmented control's track and its selected segment.
    public static var track: NSColor { Look.shared.colors.track }
    public static var seg: NSColor { Look.shared.colors.seg }
    public static var pill: NSColor { Look.shared.colors.seg }
    public static var glassEdge: NSColor { Look.shared.colors.glassEdge }
    public static var fg: NSColor { Look.shared.colors.fg }
    public static var fg2: NSColor { Look.shared.colors.fg2 }
    public static var fg3: NSColor { Look.shared.colors.fg3 }
    public static var line: NSColor { Look.shared.colors.line }
    public static var inv: NSColor { Look.shared.colors.inv }
    public static var invfg: NSColor { Look.shared.colors.invfg }

    // MARK: Waiting on you (docs/design/waiting): the one status with a colour of its own, yolk.
    /// The dot and the counts.
    public static var waiting: NSColor { Look.shared.colors.waiting }
    /// The dot's edge: ink in light mode, where yolk alone is too pale on white; the dot's own colour in dark.
    public static var waitingEdge: NSColor { Look.shared.colors.waitingEdge }
    /// Text on `waiting`, in both modes.
    public static let waitingInk = rgb(0x1F1F1E)
    /// Behind what asks: the composer's tray, a chat's card, Home's open row.
    public static var waitingTint: NSColor { Look.shared.colors.waitingTint }
    public static var waitingLine: NSColor { Look.shared.colors.waitingLine }
    /// Secondary text on `waitingTint`.
    public static var waitingText: NSColor { Look.shared.colors.waitingText }
    /// What it would do or send, inset on `waitingTint`.
    public static var waitingWell: NSColor { Look.shared.colors.waitingWell }

    // MARK: Status. Chrome uses none of these: `waiting` is the only status color. Green and red are for code (diff +/−)
    // and the few places that must say "failed".
    public static let green = dynamic(rgb(0x3A8A55), rgb(0x6CC28A))
    public static let amber = dynamic(rgb(0xB7791F), rgb(0xE0A955))
    public static let red = dynamic(rgb(0xC2493F), rgb(0xEF7D72))
    public static let addbg = dynamic(rgb(0xEEF5EF), rgb(0x233026))
    public static let delbg = dynamic(rgb(0xFAEEEC), rgb(0x3A2624))


    // MARK: Brand: the grey design has no brand color; kept neutral for old call sites
    public static var yolk: NSColor { fg3 }
    public static var yolkSoft: NSColor { chip }

    // MARK: Links and the caret: the theme's colour (Grey follows the system accent)
    public static var accent: NSColor { Look.shared.colors.accent }
    /// Selected rows: grey, not tinted (blue is only for links and the caret).
    public static var accentSoft: NSColor { chip }
    public static var accentLine: NSColor { Look.shared.colors.accentLine }

    // MARK: Type (SF Pro / SF Mono)
    /// Settings › Appearance › Text size: answers and your messages (`TextSize`).
    public static var textScale: CGFloat { Look.shared.colors.textScale }
    /// Quick Chat's answers and tables; a conversation's answers are `answerSize`. Both follow `textScale`.
    public static var transcriptSize: CGFloat { 13.5 * textScale }
    public static let transcriptLineHeight: CGFloat = 1.45
    /// A conversation's answers and your messages in it (docs/design/reading-type): bigger than Quick Chat's, with a
    /// little less leading, so a paragraph reads as text rather than as interface.
    public static var answerSize: CGFloat { 15 * textScale }
    public static let answerLineHeight: CGFloat = 1.4

    // MARK: Radii
    public enum Radius {
        public static let window: CGFloat = 12
        public static let composer: CGFloat = 14
        /// The content cards (chat, browser, pages) over the window.
        public static let contentCard: CGFloat = 10
        public static let quickChat: CGFloat = 14
        public static let panel: CGFloat = 12
        public static let card: CGFloat = 12
        public static let code: CGFloat = 10
        public static let button: CGFloat = 8
        public static let row: CGFloat = 7
        public static let selector: CGFloat = 6
        public static let badge: CGFloat = 5
    }

    // MARK: Helpers
    static func rgb(_ hex: UInt32) -> NSColor {
        NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }

    static func dynamic(_ light: NSColor, _ dark: NSColor) -> NSColor {
        NSColor(name: nil) { isDark($0) ? dark : light }
    }

    static func isDark(_ appearance: NSAppearance) -> Bool {
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    }
}
