import AppKit
import SwiftUI

extension Color {
    /// The nest's soft yellow, for what's chosen (the app's own `dsYolkSoft` went grey with the grey design).
    static let nestYolk = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            ? NSColor(srgbRed: 0.24, green: 0.21, blue: 0.13, alpha: 1)
            : NSColor(srgbRed: 1, green: 0.957, blue: 0.812, alpha: 1)
    })
    /// The soft green of a fact you keep, as its notebook's spine.
    static let nestSage = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            ? NSColor(srgbRed: 0.14, green: 0.24, blue: 0.18, alpha: 1)
            : NSColor(srgbRed: 0.894, green: 0.949, blue: 0.91, alpha: 1)
    })
}

extension EnvironmentValues {
    /// The step's pane is narrow (a small window): smaller titles.
    @Entry var nestNarrow = false
}

/// A step's title, its lines about as long as each other, and what's under it.
struct NestTitle: View {
    let title: String
    var line: String?
    @Environment(\.nestNarrow) private var narrow

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            BalancedLines {
                Text(title).font(.system(size: narrow ? 32 : 40, weight: .bold)).tracking(narrow ? -0.9 : -1.2).lineHeight(.multiple(factor: 1.08))
            }
            .accessibilityAddTraits(.isHeader)
            if let line { Text(line).font(.system(size: 16)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
        }
    }
}

/// Lays one text out in the narrowest width that keeps its number of lines, so no word is left alone on the last.
private struct BalancedLines: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
        guard let text = subviews.first else { return .zero }
        let width = proposal.width ?? .infinity
        let full = text.sizeThatFits(.init(width: width, height: nil))
        guard width.isFinite else { return full }
        var low = full.width / 2, high = full.width
        for _ in 0..<8 {
            let middle = (low + high) / 2
            let size = text.sizeThatFits(.init(width: middle, height: nil))
            if size.height <= full.height + 0.5, size.width <= middle + 0.5 { high = middle } else { low = middle }
        }
        return CGSize(width: min(width, high.rounded(.up) + 1), height: full.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) {
        subviews.first?.place(at: bounds.origin, proposal: .init(width: bounds.width, height: nil))
    }
}

/// The step's one black button.
struct NestButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsInvFg)
            .lineLimit(1).fixedSize()
            .padding(.horizontal, 22).frame(height: 44)
            .background(Color.dsInv, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .opacity(isEnabled ? (configuration.isPressed ? 0.75 : 1) : 0.4)
            .contentShape(Rectangle())
    }
}

/// Quiet words beside it, or an underlined link in a step.
struct NestLinkStyle: ButtonStyle {
    var size: CGFloat = 15
    var underlined = false
    @State private var hovering = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: size))
            .underline(underlined)
            .foregroundStyle(underlined || hovering ? Color.dsFg : Color.dsFg2)
            .lineLimit(1).fixedSize()
            .padding(.vertical, underlined ? 2 : 12)
            .opacity(configuration.isPressed ? 0.6 : 1)
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}

/// A box you choose: soft yolk with a black edge when it's chosen.
struct NestChoice: ViewModifier {
    let on: Bool
    var radius: CGFloat = 16

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .background(on ? Color.nestYolk : Color.dsChip.opacity(0.7), in: shape)
            .overlay(shape.strokeBorder(on ? Color.dsInv : .clear, lineWidth: 2))
            .contentShape(shape)
    }
}

/// A square tick in the design's size.
struct NestTick: View {
    let on: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 7, style: .continuous)
        shape.fill(on ? Color.dsInv : .clear)
            .overlay(shape.strokeBorder(on ? Color.dsInv : Color.dsFg3, lineWidth: 2))
            .overlay { if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.dsInvFg) } }
            .frame(width: 22, height: 22)
    }
}

/// A row with a tick, all of it clickable; VoiceOver reads it as a checkbox.
struct NestTickStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(alignment: .center, spacing: 14) {
                NestTick(on: configuration.isOn)
                configuration.label.frame(maxWidth: .infinity, alignment: .leading)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(configuration.isOn ? "On" : "Off")
    }
}

/// The design's switch: black when it's on, also while another app is in front (the system's turns grey then, and reads
/// as off).
struct NestSwitchStyle: ToggleStyle {
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            Capsule().fill(configuration.isOn ? Color.dsInv : Color.dsFg3)
                .frame(width: 40, height: 24)
                .overlay(alignment: configuration.isOn ? .trailing : .leading) {
                    Circle().fill(configuration.isOn ? Color.dsInvFg : .white).padding(3)
                }
                .animation(reduceMotion ? nil : .spring(duration: 0.25), value: configuration.isOn)
                .opacity(isEnabled ? 1 : 0.4)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation { Toggle(isOn: configuration.$isOn) { configuration.label } }
    }
}

/// "I know what's inside, and I trust it", on soft yolk.
struct NestTrust: View {
    let title: String
    let line: String
    @Binding var on: Bool

    var body: some View {
        Toggle(isOn: $on) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text(line).font(.system(size: 13.5)).foregroundStyle(Color.dsFg2)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .toggleStyle(NestTickStyle())
        .padding(.horizontal, 16).padding(.vertical, 14)
        .background(Color.nestYolk, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

struct NestLine: View {
    var body: some View { Rectangle().fill(Color.dsLine).frame(height: 1) }
}

struct NestError: View {
    let text: String?
    var body: some View {
        if let text { Text(text).font(.system(size: 13)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
    }
}
