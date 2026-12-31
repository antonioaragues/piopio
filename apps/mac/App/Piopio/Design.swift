import PiopioKit
import PiopioTranscript
import SwiftUI

// SwiftUI side of the design system (docs/design/grey: grey ink, one black action per view, hairlines, no decoration).

/// The window around the content card, where the sidebar is (docs/design/card-layout): the theme's side colour, or,
/// with Translucent Sidebar on (docs/design/j3-ideas, glass "A"), the Mac's sidebar material with that colour over it,
/// as in Finder. Reduce Transparency in System Settings brings back the plain colour. The content card stays solid.
struct SideBackground: View {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        // Under the title bar too, as `.background(Color.dsSide)` was: a view in `.background { }` stops at the safe
        // area, and the strip above showed the system's window colour, not the theme's.
        Group {
            if Look.shared.choice.translucentSidebar && !reduceTransparency {
                ZStack {
                    BehindWindowMaterial()
                    Color.dsSide.opacity(0.55)
                }
            } else {
                Color.dsSide
            }
        }
        .ignoresSafeArea()
    }
}

/// Sheets in the theme's colours: SwiftUI gives a sheet the system's window colour, which shows round its content in
/// any theme but Piopio. Painted when one opens and again when the look changes.
@MainActor
enum ThemedSheets {
    private static var observers: [Any] = []

    static func install() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        // Posted on the main queue: the window is read there.
        observers.append(center.addObserver(forName: NSWindow.willBeginSheetNotification, object: nil, queue: .main) { note in
            nonisolated(unsafe) let window = note.object as? NSWindow
            MainActor.assumeIsolated { window?.attachedSheet.map(paint) }
        })
        observers.append(center.addObserver(forName: NSWindow.didBecomeKeyNotification, object: nil, queue: .main) { note in
            nonisolated(unsafe) let window = note.object as? NSWindow
            MainActor.assumeIsolated { if let window, window.sheetParent != nil { paint(window) } }
        })
        observers.append(center.addObserver(forName: Look.didChange, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { NSApp.windows.filter { $0.sheetParent != nil }.forEach(paint) }
        })
    }

    private static func paint(_ sheet: NSWindow) { sheet.backgroundColor = DS.win }
}

/// What's behind the window, blurred (`NSVisualEffectView`, `.behindWindow`): SwiftUI's materials only blur what's in
/// the window.
private struct BehindWindowMaterial: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = .sidebar
        view.blendingMode = .behindWindow
        view.state = .followsWindowActiveState
        return view
    }

    func updateNSView(_ view: NSVisualEffectView, context: Context) {}
}

extension Color {
    static var dsWin: Color { Color(nsColor: DS.win) }
    static var dsSide: Color { Color(nsColor: DS.side) }
    static var dsTrack: Color { Color(nsColor: DS.track) }
    static var dsSeg: Color { Color(nsColor: DS.seg) }
    static var dsCard: Color { Color(nsColor: DS.card) }
    static var dsChip: Color { Color(nsColor: DS.chip) }
    static var dsBubble: Color { Color(nsColor: DS.bubble) }
    /// Fields on the window (outside the content card).
    static var dsField: Color { Color(nsColor: DS.field) }
    static var dsCardField: Color { Color(nsColor: DS.cardField) }
    static var dsPill: Color { Color(nsColor: DS.pill) }
    static var dsFg: Color { Color(nsColor: DS.fg) }
    static var dsFg2: Color { Color(nsColor: DS.fg2) }
    static var dsFg3: Color { Color(nsColor: DS.fg3) }
    static var dsLine: Color { Color(nsColor: DS.line) }
    static var dsInv: Color { Color(nsColor: DS.inv) }
    static var dsInvFg: Color { Color(nsColor: DS.invfg) }
    static var dsGreen: Color { Color(nsColor: DS.green) }
    /// Warnings read in ink, not amber (docs/design/grey principle 3).
    static var dsAmber: Color { Color(nsColor: DS.fg2) }
    static var dsRed: Color { Color(nsColor: DS.red) }
    /// What waits for your answer (docs/design/waiting).
    static var dsWaiting: Color { Color(nsColor: DS.waiting) }
    static var dsWaitingInk: Color { Color(nsColor: DS.waitingInk) }
    static var dsWaitingTint: Color { Color(nsColor: DS.waitingTint) }
    static var dsWaitingLine: Color { Color(nsColor: DS.waitingLine) }
    static var dsWaitingText: Color { Color(nsColor: DS.waitingText) }
    static var dsWaitingWell: Color { Color(nsColor: DS.waitingWell) }
    /// Changed or uncommitted (the Inspector's timeline and Files' "M").
    static var dsWarn: Color { Color(nsColor: DS.amber) }
    /// Read by the agent (Files' "R").
    static let dsRead = Color(nsColor: NSColor(name: nil) { a in
        a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(srgbRed: 0.48, green: 0.65, blue: 0.90, alpha: 1) : NSColor(srgbRed: 0.25, green: 0.44, blue: 0.72, alpha: 1)
    })
    /// Links and the caret: the theme's colour (Grey follows the system accent). Use it, not `Color.accentColor`.
    static var dsLink: Color { Color(nsColor: DS.accent) }
    static var dsAccentSoft: Color { Color(nsColor: DS.accentSoft) }
    static var dsAccentLine: Color { Color(nsColor: DS.accentLine) }
    static var dsYolkSoft: Color { Color(nsColor: DS.yolkSoft) }
    /// Temporary chats (docs/spec/14 M4): a muted ochre for its dashed bubble, the corner button and the strip, never for anything else.
    static let dsTemporary = Color(nsColor: NSColor(name: nil) { a in
        a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(srgbRed: 0.85, green: 0.77, blue: 0.54, alpha: 1) : NSColor(srgbRed: 0.48, green: 0.42, blue: 0.23, alpha: 1)
    })
    static let dsTemporaryTint = Color(nsColor: NSColor(name: nil) { a in
        a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(srgbRed: 0.85, green: 0.77, blue: 0.54, alpha: 0.12) : NSColor(srgbRed: 0.965, green: 0.937, blue: 0.851, alpha: 1)
    })
}

extension Text {
    /// Text an agent or a brief wrote, its code in mono and nothing in it a link (docs/spec/57 §7).
    static func withCode(_ text: String, size: CGFloat = 13) -> Text {
        CodeSpans.split(text).reduce(Text(verbatim: "")) { $0 + Text(verbatim: $1.text).font($1.code ? .system(size: size - 1, design: .monospaced) : .system(size: size)) }
    }
}

/// A temporary chat's mark (docs/spec/14 M4): the conversation bubble, dashed. SF Symbols has no dashed bubble, so
/// this is the very `bubble.left` a chat shows, at the same size and weight and laid out the same, with gaps masked
/// out of it: put side by side or on top of each other, the two only differ by the gaps.
struct TemporaryChatIcon: View {
    var size: CGFloat
    var weight: Font.Weight = .regular

    var body: some View {
        Image(systemName: "bubble.left")
            .font(.system(size: size, weight: weight))
            .mask {
                GeometryReader { g in
                    TemporaryBubble.bands(width: g.size.width, height: g.size.height, size: size)
                        .reduce(into: Path(CGRect(origin: .zero, size: g.size))) { $0.addRect($1) }
                        .fill(style: FillStyle(eoFill: true))
                }
            }
            .accessibilityLabel("Temporary chat")
    }
}

/// The same mark as an image, for menus (an NSMenu item's icon must be an image): `bubble.left` with the same gaps cut.
extension Image {
    @MainActor static func temporaryChat(size: CGFloat) -> Image {
        Image(nsImage: TemporaryBubble.image(size: size)).renderingMode(.template)
    }
}

enum TemporaryBubble {
    /// Gaps like SF Symbols' own dashed shapes (rectangle.dashed): short, mid-edge, the corners and the tail whole. Bands
    /// across the stroke, placed on bubble.left's outline as fractions of its frame (266 × 237 at 200 pt; SwiftUI and
    /// AppKit give it the same frame): one down each side, two along the top, one on the bottom right of the tail.
    static func bands(width w: CGFloat, height h: CGFloat, size: CGFloat) -> [CGRect] {
        let gap = max(1.5, size * 0.09)
        return [
            CGRect(x: 0, y: h * 91 / 237 - gap / 2, width: w * 72 / 266, height: gap),
            CGRect(x: w * 196 / 266, y: h * 91 / 237 - gap / 2, width: w * 70 / 266, height: gap),
            CGRect(x: w * 104 / 266 - gap / 2, y: 0, width: gap, height: h * 60 / 237),
            CGRect(x: w * 164 / 266 - gap / 2, y: 0, width: gap, height: h * 60 / 237),
            CGRect(x: w * 160 / 266 - gap / 2, y: h * 120 / 237, width: gap, height: h * 60 / 237),
        ]
    }

    @MainActor private static var cache: [CGFloat: NSImage] = [:]

    @MainActor static func image(size: CGFloat) -> NSImage {
        if let hit = cache[size] { return hit }
        guard let symbol = NSImage(systemSymbolName: "bubble.left", accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: size, weight: .regular)) else { return NSImage() }
        let bands = Self.bands(width: symbol.size.width, height: symbol.size.height, size: size)
        let image = NSImage(size: symbol.size, flipped: true) { rect in
            symbol.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            NSColor.black.setFill()
            for band in bands { band.fill(using: .destinationOut) }
            return true
        }
        image.alignmentRect = symbol.alignmentRect
        image.isTemplate = true
        image.accessibilityDescription = "Temporary chat"
        cache[size] = image
        return image
    }
}

/// The app icon's chick, cropped round (docs/design v2 · brand moments), with an optional yolkSoft ring.
struct Chick: View {
    var size: CGFloat = 52
    var ring: CGFloat = 0
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let image = NSImage(named: scheme == .dark ? "ChickDark" : "Chick") ?? NSApp.applicationIconImage ?? NSImage()
        Image(nsImage: image)
            .resizable()
            .interpolation(.high)
            .aspectRatio(contentMode: .fill)
            .frame(width: size, height: size)
            .clipShape(Circle())
            .background(Circle().fill(Color.dsYolkSoft).padding(-ring))
    }
}

/// A project's mark in lists: a 16pt outline glyph in fg2 (no colored tiles in the grey design).
struct InitialTile: View {
    let name: String
    var size: CGFloat = 18
    var symbol = "folder"

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.78))
            .foregroundStyle(Color.dsFg2)
            .frame(width: size, height: size)
    }

    /// Letter tiles in Settings are grey too.
    static func color(for name: String) -> Color { .dsFg3 }
}

/// A floating surface (menus, the search box, suggestion lists): field fill, a hairline, a soft shadow, radius 12.
struct GlassPanel: ViewModifier {
    var radius: CGFloat = DS.Radius.panel
    var material: Material = .regularMaterial

    func body(content: Content) -> some View {
        content
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
            .shadow(color: .black.opacity(0.10), radius: 14, y: 6)
    }
}

/// A side panel flush to the window edge (inspectors, info panels, Settings' list): no float, a 0.5pt hairline on
/// the side that faces the content.
struct SidePanel: ViewModifier {
    var edge: HorizontalEdge = .leading
    var background: Color = .dsWin

    func body(content: Content) -> some View {
        content
            .frame(maxHeight: .infinity, alignment: .top)
            .background(background)
            .overlay(alignment: edge == .leading ? .leading : .trailing) { Rectangle().fill(Color.dsLine).frame(width: 0.5) }
    }
}

/// A content card (docs/design/card-layout): the chat, the Browser and every page float over the window in a card,
/// radius 10, fill `win`, a 1pt ring and a hairline shadow. `enabled: false` keeps the same view tree with no card
/// (pages that lay out their own cards, beside flat panels).
struct ContentCard: ViewModifier {
    var enabled = true

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: enabled ? DS.Radius.contentCard : 0, style: .continuous)
        content
            .clipShape(shape)
            .background {
                shape.fill(enabled ? Color.dsWin : .clear)
                    .shadow(color: .black.opacity(enabled ? 0.05 : 0), radius: 1.5, y: 1)
            }
            .overlay { shape.inset(by: -0.5).stroke(enabled ? Color(nsColor: DS.cardEdge) : .clear, lineWidth: 1).allowsHitTesting(false) }
    }
}

/// Pages that put their own content cards on the window (a conversation and its side panel, the agents' column):
/// the root view then doesn't wrap them in one.
struct OwnsContentCardKey: PreferenceKey {
    static let defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

/// The gap between the window's edge and its cards, and between two cards.
enum CardLayout {
    static let margin: CGFloat = 8
}

/// A column's free edge (docs/design/card-layout): drag it, or adjust it with VoiceOver, to resize the column between
/// `range`. Every resizable column uses this one (the sidebar too); each keeps its own width in `preferred`.
struct ColumnResizeHandle: View {
    /// What the column is, for VoiceOver and the tooltip: "Browser", "Files", "Subagent", "Sidebar".
    let name: String
    /// The width the column has now.
    let width: Double
    let range: ClosedRange<Double>
    @Binding var preferred: Double
    /// The column's edge the handle is on: leading for a column on the right, trailing for the sidebar.
    var edge: HorizontalEdge = .leading
    @State private var dragStart: Double?

    var body: some View {
        Rectangle().fill(Color.clear).frame(width: 7).contentShape(Rectangle())
            .pointerStyle(.columnResize)
            .gesture(DragGesture(coordinateSpace: .global).onChanged { value in
                if dragStart == nil { dragStart = width }
                let moved = edge == .leading ? -value.translation.width : value.translation.width
                preferred = fit((dragStart ?? width) + moved)
            }.onEnded { _ in dragStart = nil })
            .accessibilityLabel("\(name) width").accessibilityValue("\(Int(width)) points")
            .accessibilityAdjustableAction { direction in preferred = fit(width + (direction == .increment ? 40 : -40)) }
            .help("Drag to resize the \(name.lowercased())")
            .offset(x: edge == .leading ? -7 : 0)
    }

    private func fit(_ value: Double) -> Double { min(range.upperBound, max(range.lowerBound, value)) }
}

extension View {
    func contentCard(_ enabled: Bool = true) -> some View { modifier(ContentCard(enabled: enabled)) }

    /// Says this page lays out its own content cards.
    func ownsContentCard() -> some View { preference(key: OwnsContentCardKey.self, value: true) }

    /// A group of Settings rows in a box (docs/spec/45, the user 2026-12-01: "every setting in its little box"; it was
    /// hairlines above and below, grey 10e). Rows pad 14 inside it; hover fills stay inside its corners.
    func settingsRows() -> some View {
        let shape = RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous)
        return self
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.dsCard, in: shape)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Color.dsLine, lineWidth: 0.5))
    }

    func sidePanel(_ edge: HorizontalEdge = .leading, background: Color = .dsWin) -> some View {
        modifier(SidePanel(edge: edge, background: background))
    }

    func glassPanel(radius: CGFloat = DS.Radius.panel, material: Material = .regularMaterial) -> some View {
        modifier(GlassPanel(radius: radius, material: material))
    }
}

/// Buttons (docs/design/grey): one black action per view (`.primary`: inv, radius 8); everything else is
/// plain text in fg2 (`.secondary`) or a ghost button that gets a grey fill on hover (`.toolbar`, radius 6).
/// "Jump to latest" over the thread: an opaque pill with a hairline and a soft shadow, so it reads over the text
/// scrolling under it.
/// A 30pt circle over the composer while you read further up (docs/design/j3-ideas): the arrow, or three pulsing dots
/// while an answer is coming in below, and how many of your messages are queued.
struct JumpToLatestButton: View {
    var answering = false
    var queued = 0
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            ZStack {
                if answering { PulsingDots() } else {
                    Image(systemName: "arrow.down").font(.system(size: 12, weight: .semibold))
                }
            }
            .foregroundStyle(hovering ? Color.dsFg : Color.dsFg2)
            .frame(width: 30, height: 30)
            .background(Color.dsPill, in: Circle())
            .overlay(Circle().strokeBorder(Color(nsColor: DS.glassEdge), lineWidth: 1))
            .shadow(color: .black.opacity(0.18), radius: 8, y: 2)
            .overlay(alignment: .topTrailing) {
                if queued > 0 {
                    Text("\(queued)").font(.system(size: 10.5, weight: .semibold)).monospacedDigit()
                        .foregroundStyle(Color.dsInvFg)
                        .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
                        .background(Color.dsInv, in: Capsule())
                        .offset(x: 9, y: -5)
                }
            }
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(answering ? "Jump to latest: it's still answering" : "Jump to latest")
        .accessibilityLabel("Jump to latest")
        .accessibilityValue([answering ? "Still answering" : nil, queued > 0 ? "\(queued) queued" : nil].compactMap(\.self).joined(separator: ", "))
    }
}

/// Three grey dots that brighten in turn; still with Reduce Motion.
private struct PulsingDots: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(paused: reduceMotion)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            HStack(spacing: 3) {
                ForEach(0 ..< 3, id: \.self) { i in
                    let phase = (t / 1.2 - Double(i) * 0.17).truncatingRemainder(dividingBy: 1)
                    Circle().frame(width: 4, height: 4)
                        .opacity(reduceMotion ? 0.7 : 0.35 + 0.65 * (0.5 - 0.5 * cos(phase * 2 * .pi)))
                }
            }
        }
        .accessibilityHidden(true)
    }
}

/// The app's text buttons (docs/design/grey, "Button shapes"): radius 8, never a capsule. `primary` is the view's one black
/// action, `secondary` plain text, and `outline` a hairline for actions in a list's rows or on a page of their own.
struct PillStyle: ButtonStyle {
    enum Kind { case toolbar, secondary, outline, primary }
    var kind: Kind = .secondary
    var compact = false

    func makeBody(configuration: Configuration) -> some View {
        PillBody(configuration: configuration, kind: kind, compact: compact)
    }
}

private struct PillBody: View {
    let configuration: ButtonStyleConfiguration
    let kind: PillStyle.Kind
    let compact: Bool
    @Environment(\.isEnabled) private var isEnabled
    @State private var hovering = false

    var body: some View {
        configuration.label
            .font(.system(size: compact ? 12 : 13, weight: solid ? .medium : .regular))
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, boxed ? (compact ? 11 : 13) : (kind == .toolbar ? 7 : 4))
            .frame(height: boxed ? (compact ? 26 : 28) : (compact ? 24 : 28))
            .foregroundStyle(foreground)
            .background(background, in: shape)
            .background(kind == .outline ? Color.dsCard : .clear, in: shape)
            .overlay { if kind == .outline { shape.strokeBorder(Color.dsLine, lineWidth: 1) } }
            .opacity(isEnabled ? (configuration.isPressed ? 0.7 : 1) : 0.4)
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }

    private var solid: Bool { kind == .primary }
    /// Has a shape at rest (a fill or a hairline), so it takes the button's radius and padding.
    private var boxed: Bool { solid || kind == .outline }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: boxed ? DS.Radius.button : DS.Radius.selector, style: .continuous) }

    private var foreground: Color {
        switch kind {
        case .primary: .dsInvFg
        case .outline: .dsFg
        case .toolbar: hovering ? .dsFg : .dsFg2
        case .secondary: hovering ? .dsFg : .dsFg2
        }
    }

    private var background: Color {
        switch kind {
        case .primary: .dsInv
        case .toolbar, .outline: hovering && isEnabled ? .dsChip : .clear
        case .secondary: .clear
        }
    }
}

/// A plain-text selector (docs/design/grey principle 6): no chevron; a grey fill on hover, radius 6, 3×6 padding.
struct SelectorStyle: ButtonStyle {
    var active = false
    func makeBody(configuration: Configuration) -> some View { SelectorBody(configuration: configuration, active: active) }
}

private struct SelectorBody: View {
    let configuration: ButtonStyleConfiguration
    let active: Bool
    @State private var hovering = false
    var body: some View {
        configuration.label
            .lineLimit(1)
            .padding(.horizontal, 6).padding(.vertical, 3)
            .background(hovering || active || configuration.isPressed ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.selector, style: .continuous))
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}

/// A 28pt icon-only ghost button for toolbars (radius 6, grey fill on hover or while on).
struct IconButtonStyle: ButtonStyle {
    var on = false
    var size: CGFloat = 28
    func makeBody(configuration: Configuration) -> some View { IconButtonBody(configuration: configuration, on: on, size: size) }
}

private struct IconButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let on: Bool
    let size: CGFloat
    @State private var hovering = false
    var body: some View {
        configuration.label
            .font(.system(size: 13))
            .foregroundStyle(on || hovering ? Color.dsFg : Color.dsFg2)
            .frame(width: size, height: size)
            .background(on || hovering || configuration.isPressed ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.selector, style: .continuous))
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}

/// A toolbar view icon (docs/design/session-panel): it shows or hides a view, and is lit while that view shows.
/// Build sessions, chats and agents all put their views first, then a divider and ···.
struct ToolbarIcon: View {
    let symbol: String
    let label: String
    var on = false
    var help: String?
    let action: () -> Void

    var body: some View {
        Button(action: action) { Image(systemName: symbol) }
            .buttonStyle(IconButtonStyle(on: on))
            .accessibilityLabel(label)
            .accessibilityAddTraits(on ? .isSelected : [])
            .help(help ?? label)
    }
}

/// The hairline between a toolbar's views and its actions.
struct ToolbarDivider: View {
    var body: some View { Rectangle().fill(Color.dsLine).frame(width: 0.5, height: 18).padding(.horizontal, 4).accessibilityHidden(true) }
}

/// The one segmented control (docs/design/grey): a `track` fill, the selected segment on `seg` with a hairline. It fills
/// the width it's given; `.fixedSize()` makes it as wide as its words. `count` puts a badge beside an option.
struct NeutralSegmented<Value: Hashable>: View {
    @Binding var selection: Value
    let options: [(value: Value, title: String)]
    var count: (Value) -> Int = { _ in 0 }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.value) { option in
                Button { selection = option.value } label: {
                    HStack(spacing: 6) {
                        Text(option.title).font(.system(size: 12, weight: selection == option.value ? .medium : .regular)).lineLimit(1)
                            .foregroundStyle(selection == option.value ? Color.dsFg : Color.dsFg2)
                        if count(option.value) > 0 { WaitingCount(count(option.value)) }
                    }
                        .padding(.horizontal, 8)
                        .frame(maxWidth: .infinity).frame(height: 22)
                        .background(selection == option.value ? Color.dsSeg : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(selection == option.value ? Color.dsLine : .clear, lineWidth: 0.5))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selection == option.value ? .isSelected : [])
            }
        }
        .padding(2)
        .background(Color.dsTrack, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .accessibilityElement(children: .contain)
    }
}

/// The one filter chip: inverse when chosen, the field grey otherwise.
struct FilterChip<Label: View>: View {
    let on: Bool
    /// Less room before a tile than before words.
    var leading: CGFloat = 11
    let action: () -> Void
    @ViewBuilder var label: Label

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) { label }
                .font(.system(size: 12)).foregroundStyle(on ? Color.dsInvFg : Color.dsFg).lineLimit(1)
                .padding(.leading, leading).padding(.trailing, 11).frame(height: 26)
                .background(Capsule().fill(on ? Color.dsInv : Color.dsChip))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

extension FilterChip where Label == Text {
    init(_ title: String, on: Bool, action: @escaping () -> Void) { self.init(on: on, action: action) { Text(title) } }
}

/// The grey shape of something that's loading, as big as `sample` in its font, so nothing moves when it arrives.
struct Ghost: View {
    let sample: String
    let size: CGFloat
    init(_ sample: String, size: CGFloat) { self.sample = sample; self.size = size }
    var body: some View {
        Text(sample).font(.system(size: size)).lineLimit(1).hidden()
            .overlay { RoundedRectangle(cornerRadius: 4, style: .continuous).fill(Color.dsTrack).padding(.vertical, size * 0.12) }
    }
}

extension View {
    /// A page's skeleton: it takes its place at once and shows after a moment, so a quick load doesn't flash.
    func skeleton() -> some View { modifier(Skeleton()) }
}

private struct Skeleton: ViewModifier {
    @State private var shown = false
    func body(content: Content) -> some View {
        content.opacity(shown ? 1 : 0).allowsHitTesting(false)
            .accessibilityElement(children: .ignore).accessibilityLabel("Loading")
            .task { try? await Task.sleep(for: .milliseconds(200)); if !Task.isCancelled { shown = true } }
    }
}

/// 12pt tertiary label, sentence case (section headings).
struct SectionLabel: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
    }
}

/// How many things wait for you (docs/design/waiting): ink on yolk.
struct WaitingCount: View {
    let count: Int
    var size: CGFloat = 11
    init(_ count: Int, size: CGFloat = 11) { self.count = count; self.size = size }

    var body: some View {
        Text("\(count)").font(.system(size: size, weight: .semibold)).monospacedDigit().foregroundStyle(Color.dsWaitingInk)
            .padding(.horizontal, size > 10 ? 6 : 4.5).frame(minWidth: size + 5, minHeight: size + 5)
            .background(Color.dsWaiting, in: Capsule())
    }
}

/// Status (docs/design/waiting): a yolk dot = waiting on you, a 10pt grey ring = running; nothing else gets a color.
struct StatusDot: View {
    enum Status { case waiting, running, done, idle, failed }
    let status: Status
    var size: CGFloat = 7

    var body: some View {
        switch status {
        case .running:
            RunningRing(size: size + 3)
        case .waiting:
            WaitingDot(size: min(size, 7))
        case .failed:
            Circle().strokeBorder(Color.dsFg3, lineWidth: 1).frame(width: size, height: size)
        case .done, .idle:
            Color.clear.frame(width: size, height: size)
        }
    }
}

enum AppMode: String, CaseIterable, Identifiable {
    case build, chat, agents
    var id: String { rawValue }
    var title: String { rawValue.capitalized }
    var index: Int { AppMode.allCases.firstIndex(of: self)! }
    var shortcut: KeyEquivalent { KeyEquivalent(Character("\(index + 1)")) }
}

/// The 5c empty-state pattern: small label, one-line title, one sentence, one or two ways to start.
struct EmptyState<Actions: View>: View {
    let label: String
    let title: String
    let message: String
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(spacing: 10) {
            Text(label).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            Text(title).font(.system(size: 20, weight: .bold)).foregroundStyle(Color.dsFg)
            Text(message).font(.system(size: 13)).foregroundStyle(Color.dsFg2).multilineTextAlignment(.center).frame(maxWidth: 360)
            actions.padding(.top, 12)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Overview's colours (docs/design/overview/Redesign.html, options A·A·A; spec 34 §16): colour carries data there and
/// nowhere else. A five-hue data palette (validated for colour blindness on the light and dark surfaces; always shown
/// with its label), one blue scale for amounts, and yolk for Piopio's own (its budget, its one remark). State stays
/// `StatusTone`: never a data colour for state, never a status colour for data.
enum DataColor {
    /// The data palette in its fixed order (identity follows the thing, not its rank).
    static let series: [Color] = [
        dynamic(0x2A78D6, 0x3987E5), dynamic(0x1BAF7A, 0x199E70), dynamic(0x6250D6, 0x9085E9),
        dynamic(0xEDA100, 0xC98500), dynamic(0xE87BA4, 0xD55181),
    ]
    /// Each hue's soft tint, for tiles behind a glyph.
    static let tints: [Color] = [
        dynamic(0xE3EEFB, 0x3987E5, darkAlpha: 0.2), dynamic(0xDCF4EA, 0x199E70, darkAlpha: 0.22), dynamic(0xE9E6FA, 0x9085E9, darkAlpha: 0.2),
        dynamic(0xFCEFD2, 0xC98500, darkAlpha: 0.22), dynamic(0xFBE7EF, 0xD55181, darkAlpha: 0.2),
    ]
    static func series(_ i: Int) -> Color { series[i % series.count] }
    static func tint(_ i: Int) -> Color { tints[i % tints.count] }
    /// Amounts, light to dark: 0 is the track (nothing), then four steps.
    static var seq: [Color] { [Color.dsTrack, dynamic(0xB7D3F6, 0x1C3F6B), dynamic(0x6DA7EC, 0x256ABF), dynamic(0x2A78D6, 0x3987E5), dynamic(0x184F95, 0x86B6EF)] }
    /// Piopio's own: its budget, its one remark per page.
    static let yolk = dynamic(0xF5C542, 0xF5C542)
    static let yolkSoft = dynamic(0xFFF4CF, 0xF5C542, darkAlpha: 0.16)

    /// The amount scale for a share of the peak (bars): the three darker steps, so a small bar still reads.
    static func amount(_ share: Double) -> Color { share > 0.66 ? seq[4] : share > 0.33 ? seq[3] : seq[2] }

    private static func dynamic(_ light: UInt32, _ dark: UInt32, darkAlpha: CGFloat = 1) -> Color {
        func rgb(_ hex: UInt32, _ alpha: CGFloat) -> NSColor {
            NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
        }
        return Color(nsColor: NSColor(name: nil) { a in a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? rgb(dark, darkAlpha) : rgb(light, 1) })
    }
}

/// A small "ⓘ" whose tooltip says what the line beside it doesn't (Overview moves its explanations here).
struct InfoMark: View {
    let text: String
    var body: some View {
        Image(systemName: "info.circle").font(.system(size: 11)).foregroundStyle(Color.dsFg3).help(text).accessibilityLabel(text)
    }
}

/// Home's status tiles (docs/design/home): a tinted 28pt tile with an 8pt dot. Yolk waits for your
/// answer (docs/design/waiting), red failed, green is ready. Tints are the dot at low strength in dark mode.
enum StatusTone {
    case waiting, failed, ready

    var dot: Color {
        switch self {
        case .waiting: Color(nsColor: DS.waiting)
        case .failed: Color(nsColor: Self.dynamic(0xDA534F, 0xEF7D72))
        case .ready: Color(nsColor: Self.dynamic(0x4FA866, 0x6CC28A))
        }
    }

    var tint: Color {
        switch self {
        case .waiting: Color(nsColor: DS.waitingTint)
        case .failed: Color(nsColor: Self.dynamic(0xFFE7E4, 0xEF7D72, darkAlpha: 0.18))
        case .ready: Color(nsColor: Self.dynamic(0xDCF7E1, 0x6CC28A, darkAlpha: 0.18))
        }
    }

    private static func dynamic(_ light: UInt32, _ dark: UInt32, darkAlpha: CGFloat = 1) -> NSColor {
        func rgb(_ hex: UInt32, _ alpha: CGFloat) -> NSColor {
            NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
        }
        return NSColor(name: nil) { a in a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? rgb(dark, darkAlpha) : rgb(light, 1) }
    }
}
