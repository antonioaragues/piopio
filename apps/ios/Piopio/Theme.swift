import PiopioKit
import PiopioPhoneKit
import SwiftUI

// The Mac's grey ink (docs/design/grey) on iOS: the same values as PiopioTranscript's DesignTokens.

extension Color {
    /// SwiftUI asks for the color from its own thread while something animates, so the closure can't be the main actor's
    /// (this target's default): it stopped the app.
    nonisolated private static func ink(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { @Sendable t in
            let v = t.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
        })
    }
    /// A conversation's page.
    static let page = ink(0xFCFCFB, 0x1E1E1D)
    /// Under the cards: Home.
    static let ground = ink(0xF4F4F2, 0x191918)
    static let card = ink(0xFFFFFF, 0x252524)
    static let bubble = ink(0xEDEDEC, 0x2B2B29)
    static let code = ink(0xF4F4F2, 0x2A2A28)
    static let fg = ink(0x1F1F1E, 0xECECEA)
    /// A step darker than the Mac's fg2: it's read outdoors.
    static let fg2 = ink(0x5F5F5B, 0xA6A6A1)
    static let inverse = ink(0xFFFFFF, 0x1E1E1D)
    static let line = Color.primary.opacity(0.09)
    static let chip = Color.primary.opacity(0.07)
    static let added = ink(0x2F7D4A, 0x6CC28A)
    static let removed = ink(0xB3261E, 0xEF7D72)
    /// Only links and the "needs you" dot.
    static let needsYou = Color.blue
}

/// One black action per view; everything else is quiet.
struct InkButton: ButtonStyle {
    var primary = false
    var height: CGFloat = 46
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(primary ? .semibold : .regular))
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16).padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: height)
            .foregroundStyle(primary ? Color.inverse : .fg)
            .background(primary ? AnyShapeStyle(Color.fg) : AnyShapeStyle(Color.chip), in: .rect(cornerRadius: 12))
            .opacity(enabled ? (configuration.isPressed ? 0.7 : 1) : 0.4)
            .contentShape(.rect)
    }
}

/// An agent's tile: its initial on a soft tint of its own colour, the same one as on the Mac.
struct AgentTile: View {
    let id: String
    let name: String
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let (r, g, b) = AgentPalette.rgb[AgentPalette.index(id)]
        let hue = Color(red: r, green: g, blue: b)
        Text(name.prefix(1).uppercased())
            .font(.footnote.weight(.bold))
            .foregroundStyle(scheme == .dark ? hue.mix(with: .white, by: 0.3) : hue.mix(with: .black, by: 0.5))
            .frame(width: 28, height: 28)
            .background(hue.opacity(scheme == .dark ? 0.28 : 0.35), in: .rect(cornerRadius: 8))
            .accessibilityHidden(true)
    }
}

/// The grey ring of something running; still when motion is reduced.
struct RunningRing: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var turning = false

    var body: some View {
        Circle().trim(from: 0, to: 0.75).stroke(Color.fg2, style: StrokeStyle(lineWidth: 2, lineCap: .round))
            .frame(width: 13, height: 13)
            .rotationEffect(.degrees(turning ? 360 : 0))
            .animation(still ? nil : .linear(duration: 1.1).repeatForever(autoreverses: false), value: turning)
            .onAppear { turning = !still }
            .accessibilityLabel("Running")
    }
}

struct NeedsYouDot: View {
    var body: some View { Circle().fill(Color.needsYou).frame(width: 7, height: 7).accessibilityHidden(true) }
}

/// Rows in one white card with hairlines between them.
struct RowCard<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) {
            Group(subviews: content) { rows in
                ForEach(rows) { row in
                    row
                    if row.id != rows.last?.id { Divider().padding(.leading, 14) }
                }
            }
        }
        .background(Color.card, in: .rect(cornerRadius: 14))
    }
}

extension Date {
    /// The engine's timestamps, for a list: the hour today, else the day.
    init?(engine: String) {
        guard let d = (try? Date(engine, strategy: .iso8601.time(includingFractionalSeconds: true))) ?? (try? Date(engine, strategy: .iso8601)) else { return nil }
        self = d
    }
    var short: String { Calendar.current.isDateInToday(self) ? formatted(date: .omitted, time: .shortened) : formatted(.dateTime.month(.abbreviated).day()) }
}

extension MacPresence {
    /// How your Mac is, in a line.
    var words: String {
        if update != nil { return "Needs an update" }
        if offline { return "Can’t reach your cloud" }
        if awake { return "Your Mac, awake" }
        return lastSeen.map { "Your Mac, asleep since \($0.short)" } ?? "Your Mac, asleep"
    }
    var symbol: String { update != nil ? "arrow.down.circle" : offline ? "wifi.slash" : awake ? "desktopcomputer" : "moon" }
}

extension ApprovalMode {
    var label: String {
        switch self {
        case .readOnly: "Read only"
        case .ask: "Ask"
        case .autoEdit: "Auto-edit"
        case .fullAuto: "Full auto"
        }
    }
}
