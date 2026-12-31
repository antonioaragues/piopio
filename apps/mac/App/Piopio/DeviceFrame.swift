import SwiftUI

/// A phone's frame around the Simulator panel's screen (docs/spec/68 §4.12): an iPhone's with its Dynamic Island, a
/// Pixel's with its camera hole, an iPad's and an Android tablet's with a wider bezel; none for a TV. It is drawn around
/// the screen without changing its size: the bezel behind it, reaching outside, and the rounded corners and the cutout
/// over it, letting clicks through. So the screen's touches, its comments' pins and the agent's marks keep the screen's
/// own frame, and whoever places it leaves `DeviceFrame.margin` around it.
struct DeviceFrame: ViewModifier {
    enum Kind: Equatable { case iPhone, iPad, pixel, androidTablet }

    /// None for a TV: nothing is drawn, and the screen keeps its identity when the kind is known later.
    let kind: Kind?
    /// Quarter turns counterclockwise, as the panel's `turn`: the frame turns with the device.
    let turn: Int

    /// Room the frame needs around the screen, at the widest screen the panel shows.
    static let margin: CGFloat = 18

    /// The frame for a device, or none (Apple TV, Android TV). An Android device is a tablet when its screen is wide.
    static func kind(for device: PanelDevice, screen: CGSize?) -> Kind? {
        if device.platform == "tvOS" { return nil }
        if device.isAndroid {
            if device.name.range(of: #"\bTV\b"#, options: [.regularExpression, .caseInsensitive]) != nil { return nil }
            if let s = screen, s.width > 0, s.height > 0, min(s.width, s.height) / max(s.width, s.height) > 0.62 { return .androidTablet }
            return .pixel
        }
        return device.name.hasPrefix("iPad") ? .iPad : .iPhone
    }

    /// Sizes as fractions of the screen's short side, side buttons as spans of its long side (from the top, upright).
    private struct Shape {
        var corner: CGFloat
        var bezel: CGFloat
        var island: CGSize? = nil
        var hole: CGFloat? = nil
        var cutoutTop: CGFloat = 0
        var left: [ClosedRange<CGFloat>] = []
        var right: [ClosedRange<CGFloat>] = []
        var top: [ClosedRange<CGFloat>] = []
    }

    private var shape: Shape? {
        switch kind {
        case nil:
            return nil
        case .iPhone:
            return Shape(corner: 0.135, bezel: 0.032, island: CGSize(width: 0.31, height: 0.092), cutoutTop: 0.027,
                         left: [0.175...0.21, 0.25...0.31, 0.33...0.39], right: [0.27...0.37])
        case .pixel:
            return Shape(corner: 0.09, bezel: 0.038, hole: 0.034, cutoutTop: 0.03, right: [0.22...0.28, 0.31...0.43])
        case .iPad:
            return Shape(corner: 0.055, bezel: 0.05, right: [0.1...0.16, 0.18...0.24], top: [0.78...0.88])
        case .androidTablet:
            return Shape(corner: 0.045, bezel: 0.05, right: [0.1...0.15, 0.18...0.26])
        }
    }

    private static let bezelColor = Color(white: 0.07)
    private static let rimColor = Color(white: 0.42)
    private static let buttonColor = Color(white: 0.38)

    func body(content: Content) -> some View {
        content
            // The screen itself rounded: painting its corners over would leave their tips outside the bezel.
            .clipShape(ScreenCorners(ratio: shape?.corner ?? 0))
            .overlay { if let shape { GeometryReader { geo in screenCover(geo.size, shape) }.allowsHitTesting(false) } }
            .background { if let shape { GeometryReader { geo in bezel(geo.size, shape) }.allowsHitTesting(false) } }
    }

    /// The bezel in points for a screen this size: never thinner than a line, never past the margin.
    private func metrics(_ size: CGSize, _ shape: Shape) -> (short: CGFloat, corner: CGFloat, bezel: CGFloat) {
        let short = min(size.width, size.height)
        return (short, short * shape.corner, min(max(short * shape.bezel, 5), Self.margin - 5))
    }

    /// Behind the screen and around it: the rim, the bezel and the side buttons, turned with the device.
    private func bezel(_ size: CGSize, _ shape: Shape) -> some View {
        let m = metrics(size, shape)
        let reach = Self.margin
        return Canvas { context, canvas in
            context.translateBy(x: canvas.width / 2, y: canvas.height / 2)
            context.rotate(by: .degrees(-90 * Double(turn % 4)))
            // Upright from here: the screen's short side across, its long side down, centred on the origin.
            let w = m.short, h = max(size.width, size.height)
            let screen = CGRect(x: -w / 2, y: -h / 2, width: w, height: h)
            let outer = screen.insetBy(dx: -m.bezel, dy: -m.bezel)
            let thick: CGFloat = 3, out: CGFloat = 2
            for span in shape.left {
                context.fill(Path(roundedRect: CGRect(x: outer.minX - out, y: screen.minY + span.lowerBound * h, width: thick, height: (span.upperBound - span.lowerBound) * h), cornerRadius: 1.5), with: .color(Self.buttonColor))
            }
            for span in shape.right {
                context.fill(Path(roundedRect: CGRect(x: outer.maxX + out - thick, y: screen.minY + span.lowerBound * h, width: thick, height: (span.upperBound - span.lowerBound) * h), cornerRadius: 1.5), with: .color(Self.buttonColor))
            }
            for span in shape.top {
                context.fill(Path(roundedRect: CGRect(x: screen.minX + span.lowerBound * w, y: outer.minY - out, width: (span.upperBound - span.lowerBound) * w, height: thick), cornerRadius: 1.5), with: .color(Self.buttonColor))
            }
            let outerCorner = m.corner + m.bezel
            context.fill(Path(roundedRect: outer, cornerRadius: outerCorner, style: .continuous), with: .color(Self.rimColor))
            context.fill(Path(roundedRect: outer.insetBy(dx: 1.5, dy: 1.5), cornerRadius: outerCorner - 1.5, style: .continuous), with: .color(Self.bezelColor))
        }
        .padding(-reach)
    }

    /// Over the screen: the island or the camera hole.
    private func screenCover(_ size: CGSize, _ shape: Shape) -> some View {
        let m = metrics(size, shape)
        return Canvas { context, canvas in
            context.translateBy(x: canvas.width / 2, y: canvas.height / 2)
            context.rotate(by: .degrees(-90 * Double(turn % 4)))
            let w = m.short, h = max(size.width, size.height)
            let top = -h / 2 + shape.cutoutTop * w
            if let island = shape.island {
                let r = CGRect(x: -island.width * w / 2, y: top, width: island.width * w, height: island.height * w)
                context.fill(Path(roundedRect: r, cornerRadius: r.height / 2), with: .color(.black))
            }
            if let hole = shape.hole {
                context.fill(Path(ellipseIn: CGRect(x: -hole * w / 2, y: top, width: hole * w, height: hole * w)), with: .color(.black))
            }
        }
    }
}

/// A screen's rounded corners, a fraction of its short side, so they keep their shape at any size.
private struct ScreenCorners: SwiftUI.Shape {
    let ratio: CGFloat
    func path(in rect: CGRect) -> Path {
        Path(roundedRect: rect, cornerRadius: min(rect.width, rect.height) * ratio, style: .continuous)
    }
}

extension View {
    /// The device's frame around its screen, when it has one (`DeviceFrame`).
    func deviceFrame(_ kind: DeviceFrame.Kind?, turn: Int) -> some View { modifier(DeviceFrame(kind: kind, turn: turn)) }
}
