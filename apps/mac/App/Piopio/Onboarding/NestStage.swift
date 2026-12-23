import PiopioKit
import SwiftUI

/// What the nest has in it and what time it is there (docs/design/onboarding, El nido).
struct NestScene: Equatable {
    /// 0 (dawn) to 6 (day): the sky's colour and how high the sun is.
    var hour = 0
    /// It hasn't hatched all the way yet.
    var inEgg = false
    /// The plans you bring: the first card, and one behind it.
    var plan = false
    var secondPlan = false
    var folder = false
    var tool = false
    /// What it'll remember about you.
    var note = false
    /// What Piopio says.
    var says: String?
    /// The scene of "You ask. I do it.": 0 the question, 1 the work, 2 the yes.
    var how: Int?
}

/// The right half of onboarding: Piopio in its nest, with what you bring falling into it. Drawn in the design's
/// 580 × 760 box, which covers the pane and stays on its bottom edge.
struct NestStage: View {
    let scene: NestScene
    let chick: Piopio
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    private static let box = CGSize(width: 580, height: 760)
    private static let sky: [UInt32] = [0xFBDFA0, 0xFBE7B8, 0xF8EDCF, 0xEDF0DF, 0xE0EDEA, 0xD6E9F3, 0xCBE4F7]
    /// The same day with the room dark: dusk colours, so the pane doesn't glare beside a dark window.
    private static let darkSky: [UInt32] = [0x4A3A22, 0x463C28, 0x3F3B2E, 0x363C35, 0x2D3B3D, 0x283A48, 0x243A52]
    private static let sun: [Double] = [590, 500, 415, 330, 250, 175, 105]

    var body: some View {
        GeometryReader { geo in
            let s = max(geo.size.width / Self.box.width, geo.size.height / Self.box.height)
            let origin = CGPoint(x: (geo.size.width - Self.box.width * s) / 2, y: geo.size.height - Self.box.height * s)
            let hour = min(max(scene.hour, 0), 6)
            ZStack(alignment: .topLeading) {
                Rectangle().fill(Color(hex: scheme == .dark ? Self.darkSky[hour] : Self.sky[hour]))
                    .animation(.easeInOut(duration: 0.8), value: hour)
                Circle().fill(Color(hex: hour < 2 ? 0xF29A4A : hour < 4 ? 0xF7B544 : 0xFFD75E))
                    .frame(width: 116 * s, height: 116 * s)
                    .position(x: origin.x + 440 * s, y: origin.y + Self.sun[hour] * s)
                    .animation(motion(0.8), value: hour)
                layer(s, origin, NestDrawing.sky).opacity(scheme == .dark ? 0.16 : 0.75)
                layer(s, origin, NestDrawing.branch)
                item(scene.secondPlan, s, origin, NestDrawing.secondPlan)
                item(scene.plan, s, origin, NestDrawing.plan)
                item(scene.folder, s, origin, NestDrawing.folder)
                item(scene.tool, s, origin, NestDrawing.tool)
                layer(s, origin, NestDrawing.back)
                PiopioPerch(model: chick, size: 252 * s)
                    .position(x: origin.x + 290 * s, y: origin.y + (478 + (scene.inEgg ? -6 : 26)) * s)
                    .animation(motion(0.7), value: scene.inEgg)
                item(scene.note, s, origin, NestDrawing.note)
                layer(s, origin, NestDrawing.egg)
                    .opacity(scene.inEgg ? 1 : 0)
                    .animation(.easeOut(duration: 0.4), value: scene.inEgg)
                layer(s, origin, NestDrawing.front)
                if let how = scene.how {
                    HowCard(index: how, width: min(300, geo.size.width - 40))
                        .offset(x: max(20, geo.size.width * 0.09), y: max(48, origin.y + 120 * s))
                        .id(how)
                        .transition(appear)
                        .accessibilityHidden(true)
                }
                if let says = scene.says {
                    Text(says)
                        .font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsInvFg)
                        .padding(.horizontal, 15).padding(.vertical, 9)
                        .background(Color.dsInv, in: UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 18, bottomTrailingRadius: 5, topTrailingRadius: 18, style: .continuous))
                        .offset(x: max(20, geo.size.width * 0.1), y: origin.y + 300 * s)
                        .id(says)
                        .transition(appear)
                        .accessibilityLabel("Piopio says: \(says)")
                }
            }
            .animation(.easeOut(duration: 0.35), value: scene.how)
            .animation(.easeOut(duration: 0.35), value: scene.says)
        }
        .clipped()
    }

    private var appear: AnyTransition {
        .asymmetric(insertion: reduceMotion ? .opacity : .offset(y: 10).combined(with: .opacity), removal: .opacity)
    }

    /// The design's settle: a little past, then back. Nothing moves with Reduce Motion.
    private func motion(_ duration: Double) -> Animation? {
        reduceMotion ? nil : .spring(duration: duration, bounce: 0.25)
    }

    private func layer(_ s: Double, _ origin: CGPoint, _ draw: @escaping (inout GraphicsContext) -> Void) -> some View {
        Canvas { context, _ in
            context.translateBy(x: origin.x, y: origin.y)
            context.scaleBy(x: s, y: s)
            draw(&context)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// Something you bring: it drops into the nest, and is lifted out when you take it back.
    private func item(_ shown: Bool, _ s: Double, _ origin: CGPoint, _ draw: @escaping (inout GraphicsContext) -> Void) -> some View {
        layer(s, origin, draw)
            .offset(y: reduceMotion ? 30 * s : (shown ? 30 : -120) * s)
            .animation(motion(0.7), value: shown)
            .opacity(shown ? 1 : 0)
            .animation(.easeOut(duration: 0.3), value: shown)
    }
}

/// The drawings, in the 580 × 760 box; the paths are the approved design's.
private enum NestDrawing {
    static func round(_ w: Double) -> StrokeStyle { StrokeStyle(lineWidth: w, lineCap: .round) }
    static func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double) -> Path { Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: r) }

    static func turn(_ c: inout GraphicsContext, _ degrees: Double, _ x: Double, _ y: Double) {
        c.translateBy(x: x, y: y)
        c.rotate(by: .degrees(degrees))
        c.translateBy(x: -x, y: -y)
    }

    static func sky(_ c: inout GraphicsContext) {
        for d in ["M70 178h96a20 20 0 0 0 0-40 14 14 0 0 0-8 2 34 34 0 0 0-64-6 24 24 0 0 0-24 44z",
                  "M392 262h72a15 15 0 0 0 0-30h-6a26 26 0 0 0-49-3 17 17 0 0 0-17 33z"] {
            c.fill(Path(svg: d), with: .color(.white))
        }
    }

    static func branch(_ c: inout GraphicsContext) {
        c.fill(Path(svg: "M-10 640C120 618 220 652 330 640S520 612 600 626v26C520 640 440 664 330 668S120 648-10 670z"), with: .color(Color(hex: 0x8B6849)))
        // The branch goes on past the box when the pane is wider than it.
        c.fill(rect(-400, 641, 392, 28, 0), with: .color(Color(hex: 0x8B6849)))
        c.fill(rect(598, 626, 400, 26, 0), with: .color(Color(hex: 0x8B6849)))
        c.fill(Path(svg: "M66 634c-6-30 10-48 40-52 2 30-12 48-40 52z"), with: .color(Color(hex: 0x7FB58A)))
        c.fill(Path(svg: "M500 624c0-32 18-48 48-48-2 32-18 48-48 48z"), with: .color(Color(hex: 0x7FB58A)))
        c.fill(Path(svg: "M528 636c22-20 44-20 62 0-22 18-44 18-62 0z"), with: .color(Color(hex: 0x6AA277)))
    }

    static func secondPlan(_ c: inout GraphicsContext) {
        turn(&c, -20, 160, 500)
        c.fill(rect(112, 424, 96, 130, 12), with: .color(Color(hex: c.environment.colorScheme == .dark ? 0x66787A : 0x2F3B3A)))
        c.fill(rect(126, 442, 40, 8, 4), with: .color(.white.opacity(0.85)))
        c.fill(rect(126, 458, 26, 6, 3), with: .color(.white.opacity(0.45)))
    }

    static func plan(_ c: inout GraphicsContext) {
        turn(&c, -9, 190, 490)
        c.fill(rect(142, 404, 96, 140, 12), with: .color(Color(hex: 0xD9805F)))
        c.fill(rect(156, 422, 46, 8, 4), with: .color(.white.opacity(0.95)))
        c.fill(rect(156, 438, 30, 6, 3), with: .color(.white.opacity(0.6)))
    }

    static func folder(_ c: inout GraphicsContext) {
        turn(&c, 10, 412, 480)
        c.fill(Path(svg: "M352 424a10 10 0 0 1 10-10h32l12 14h52a10 10 0 0 1 10 10v100H352z"), with: .color(Color(hex: 0x5B93D6)))
        c.fill(Path(svg: "M352 446h116v92H352z"), with: .color(Color(hex: 0x7DAEE6)))
    }

    static func tool(_ c: inout GraphicsContext) {
        turn(&c, 24, 440, 500)
        c.fill(rect(452, 452, 14, 92, 7), with: .color(Color(hex: 0x6B6B67)))
        c.fill(Path(svg: "M441 440a19 19 0 0 1 12-17v17h12v-17a19 19 0 0 1 0 36h-12a19 19 0 0 1-12-19z"), with: .color(Color(hex: 0x8F8F8A)))
    }

    static func note(_ c: inout GraphicsContext) {
        c.translateBy(x: 52, y: -6)
        turn(&c, -6, 330, 560)
        c.fill(rect(296, 506, 92, 84, 8), with: .color(.white))
        c.fill(rect(296, 506, 13, 84, 6), with: .color(Color(hex: 0x6DB287)))
        c.stroke(Path(svg: "M320 528h52M320 543h44M320 558h50"), with: .color(Color(hex: 0xC9C9C4)), style: round(4))
    }

    static func back(_ c: inout GraphicsContext) {
        c.fill(Path(svg: "M118 560c0 78 74 108 172 108s172-30 172-108c-40 22-304 22-344 0z"), with: .color(Color(hex: 0x7A5A3D)))
    }

    static func egg(_ c: inout GraphicsContext) {
        c.fill(Path(svg: "M196 508l24 18 23-20 24 21 23-21 24 21 23-20 23 19 24-18c4 66-32 106-94 106s-98-40-94-106z"), with: .color(Color(hex: 0xFFFDF6)))
        c.stroke(Path(svg: "M224 566Q238 592 268 600"), with: .color(Color(hex: 0xEDE4CC)), style: round(6))
    }

    static func front(_ c: inout GraphicsContext) {
        c.fill(Path(svg: "M112 562c14 20 90 30 178 30s164-10 178-30c8 74-60 118-178 118S104 636 112 562z"), with: .color(Color(hex: 0xA67C55)))
        c.stroke(Path(svg: "M122 588c60 26 250 34 334-2M134 622c70 24 230 30 312-4M176 654c60 14 160 16 226-2"), with: .color(Color(hex: 0x8B6544)), style: round(7))
        c.stroke(Path(svg: "M118 574c80 34 260 28 346-4M126 606c90 18 210 36 326-6M152 640c80 20 190 18 276-6"), with: .color(Color(hex: 0xC39A6E)), style: round(7))
        c.stroke(Path(svg: "M106 556l40 26M474 552l-44 32"), with: .color(Color(hex: 0xA67C55)), style: round(7))
    }
}

/// The scenes of "You ask. I do it. You have the last word.": made-up bills, in the app's own shapes.
private struct HowCard: View {
    let index: Int
    let width: CGFloat

    var body: some View {
        Group {
            switch index {
            case 0:
                Text("These bills are a mess. Rename them by date and tell me what I spent on power.")
                    .font(.system(size: 16)).fixedSize(horizontal: false, vertical: true)
            case 1:
                VStack(alignment: .leading, spacing: 8) {
                    Text("Power, this year").font(.system(size: 15, weight: .semibold))
                    HStack(alignment: .bottom, spacing: 7) {
                        ForEach(Array([0.88, 0.76, 0.52, 0.38, 0.44, 0.97].enumerated()), id: \.offset) { i, h in
                            RoundedRectangle(cornerRadius: 4).fill(Color(hex: i == 5 ? 0xE08A3C : 0xF5C542)).frame(height: 74 * h)
                        }
                    }
                    .frame(height: 74, alignment: .bottom)
                    Text("Read 12 bills in Documents › House").foregroundStyle(Color.dsFg2)
                }
            default:
                VStack(alignment: .leading, spacing: 0) {
                    Text("Rename 12 files?").font(.system(size: 15, weight: .semibold))
                    Text("scan_0043.pdf\n→ 2026-03 Power.pdf").font(.system(size: 12.5, design: .monospaced)).foregroundStyle(Color.dsFg2)
                        .padding(.top, 8).padding(.bottom, 14)
                    HStack(spacing: 8) {
                        Text("Allow").fontWeight(.semibold).foregroundStyle(Color.dsInvFg).padding(.horizontal, 16).padding(.vertical, 6)
                            .background(Color.dsInv, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        Text("Deny").padding(.horizontal, 16).padding(.vertical, 6)
                            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
            }
        }
        .font(.system(size: 14)).foregroundStyle(Color.dsFg)
        .padding(.horizontal, 18).padding(.vertical, 16)
        .frame(width: width, alignment: .leading)
        .background(Color.dsCard, in: UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: index == 0 ? 5 : 18, bottomTrailingRadius: 18, topTrailingRadius: 18, style: .continuous))
        .shadow(color: Color(hex: 0x503C14, opacity: 0.14), radius: 12, y: 8)
    }
}
