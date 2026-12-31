import AppKit
import CoreImage
import PiopioKit
import PiopioSimulator
import PiopioTranscript
import SwiftUI

// Comments on a device's screen (docs/spec/71 C5): the same pins, bubble and tray as on a page (CommentCanvas), on the
// Simulator panel's live screen. An iPhone simulator's screen is pixels: what's under a pin is read with text
// recognition (the words a tap there would hit, as simulator_tap says). An Android device says its layout
// (uiautomator): a pin holds the element, its words, its id and its kind. Each pin finds its element again as the app
// changes.

/// The comment layer of a simulator's screen. Points are the screen's, as it shows in the panel (`size`).
@MainActor @Observable final class ScreenCommentLayer: CommentPage {
    private(set) var on = false
    var hover: CommentLayer.Hover? { nil }
    private(set) var dragging: CGRect?
    private(set) var places: [String: CommentLayer.Place?] = [:]
    private(set) var ready = false
    /// The device has its own keys: only the button comments.
    var takesC: Bool { false }

    @ObservationIgnored var onPick: ((CommentLayer.Pick) -> Void)?
    @ObservationIgnored var onEscape: (() -> Void)?
    @ObservationIgnored var onToggle: (() -> Void)?

    /// Where the screen comes from: an Xcode simulator's surface, or an Android device by adb, with its screen's size in
    /// pixels as it shows (turned).
    enum Source {
        case simulator(PSScreen)
        case android(serial: String, size: CGSize)

        var id: String {
            switch self {
            case .simulator(let s): "sim:\(ObjectIdentifier(s).hashValue)"
            case .android(let serial, let size): "android:\(serial):\(Int(size.width))x\(Int(size.height))"
            }
        }
    }

    @ObservationIgnored private(set) var source: Source?
    @ObservationIgnored private var anchors: [String: CommentAnchor] = [:]
    @ObservationIgnored private var boxes: [ScreenAnchors.Box] = []
    /// The screen's size in the panel: fractions of the screen become points with it.
    @ObservationIgnored var size: CGSize = .zero {
        didSet { if size != oldValue { place() } }
    }

    func show(_ source: Source) {
        guard source.id != self.source?.id else { return }
        self.source = source
        boxes = []
        ready = false
        place()
    }

    func setOn(_ value: Bool) {
        on = value
        if !value { dragging = nil }
    }

    func track(_ anchors: [String: CommentAnchor]) {
        guard anchors != self.anchors else { return }
        self.anchors = anchors
        place()
    }

    /// Reads what's on the screen as it is now, off the main thread, and places the pins by it.
    func read() async {
        switch source {
        case .simulator(let screen)?:
            let box = Box(screen)
            boxes = await Task.detached { () -> [ScreenAnchors.Box] in
                box.screen.textBoxes().compactMap { d in
                    guard let text = d["text"] as? String, let x = d["x"] as? Double, let y = d["y"] as? Double, let w = d["width"] as? Double, let h = d["height"] as? Double else { return nil }
                    return ScreenAnchors.Box(text: text, rect: CGRect(x: x, y: y, width: w, height: h))
                }
            }.value
        case .android(let serial, let size)?:
            // The layout as the device says it; a dump that fails (the screen changing as it's taken) keeps the last.
            let dump = await AndroidTools.adb(serial, ["exec-out", "uiautomator", "dump", "/dev/tty"])
            guard dump.status == 0, dump.output.contains("<hierarchy") else { return }
            boxes = AndroidLayout.boxes(dump.output, size: size)
        case nil:
            return
        }
        ready = true
        place()
    }

    /// While the panel shows: the screen again every two seconds (three for Android, whose dump takes longer), while
    /// there are pins or you comment.
    func keepReading() async {
        while !Task.isCancelled {
            if on || !anchors.isEmpty { await read() }
            if case .android? = source { try? await Task.sleep(for: .seconds(3)) } else { try? await Task.sleep(for: .seconds(2)) }
        }
    }

    private func place() {
        var next: [String: CommentLayer.Place?] = [:]
        for (key, a) in anchors {
            // Words not read yet aren't missing: the pin waits for the first reading.
            guard ready || a.name == nil, let p = ScreenAnchors.place(a, boxes: boxes) else { next[key] = .some(nil); continue }
            let area = a.width.flatMap { w in a.height.map { CGSize(width: w * size.width, height: $0 * size.height) } } ?? .zero
            next[key] = CommentLayer.Place(point: CGPoint(x: p.x * size.width, y: p.y * size.height), size: area)
        }
        if next != places { places = next }
    }

    // MARK: Your clicks, in comment mode

    func drag(from: CGPoint, to: CGPoint) {
        let r = CGRect(x: min(from.x, to.x), y: min(from.y, to.y), width: abs(to.x - from.x), height: abs(to.y - from.y))
        dragging = r.width > 8 || r.height > 8 ? r : nil
    }

    /// A click (a pin) or a drag (an area): the words there, read now, and the rectangle to crop.
    func release(from: CGPoint, to: CGPoint, alt: Bool) async {
        dragging = nil
        guard size.width > 0, size.height > 0 else { return }
        await read()
        let r = CGRect(x: min(from.x, to.x), y: min(from.y, to.y), width: abs(to.x - from.x), height: abs(to.y - from.y))
        let fraction = { (p: CGPoint) in CGPoint(x: p.x / self.size.width, y: p.y / self.size.height) }
        let anchor: CommentAnchor
        let rect: CGRect
        let point: CGPoint
        if r.width > 8 || r.height > 8 {
            anchor = ScreenAnchors.anchor(at: fraction(r.origin), size: CGSize(width: r.width / size.width, height: r.height / size.height), boxes: boxes)
            rect = r
            point = r.origin
        } else {
            anchor = ScreenAnchors.anchor(at: fraction(to), boxes: boxes)
            point = to
            rect = anchor.frame.map { CGRect(x: $0.x * size.width, y: $0.y * size.height, width: $0.width * size.width, height: $0.height * size.height) } ?? .zero
        }
        onPick?(CommentLayer.Pick(anchor: anchor, rect: rect, point: point, alt: alt))
    }

    // MARK: Pictures

    func crop(_ pick: CommentLayer.Pick, number: Int) async -> Data? {
        guard let image = await seenImage(), size.width > 0 else { return nil }
        let frame = CommentLayer.cropRect(around: pick.rect, point: pick.point, in: size)
        let k = CGFloat(image.width) / size.width
        guard frame.width >= 4, frame.height >= 4, let part = image.cropping(to: CGRect(x: frame.minX * k, y: frame.minY * k, width: frame.width * k, height: frame.height * k)) else { return nil }
        let pin = CGPoint(x: pick.point.x - frame.minX, y: pick.point.y - frame.minY)
        return CommentLayer.jpeg(NSImage(cgImage: part, size: frame.size), maxWidth: 640, pin: number > 0 ? (pin, number, frame.size) : nil)
    }

    func picture() async -> Data? {
        guard let image = await seenImage() else { return nil }
        return CommentLayer.jpeg(NSImage(cgImage: image, size: CGSize(width: image.width, height: image.height)), maxWidth: 1280, pin: nil)
    }

    /// The screen as it's seen, turned with the device (as its text is read).
    private func seenImage() async -> CGImage? {
        if case .android(let serial, _)? = source {
            // screencap: the screen as it shows, already turned.
            guard let png = await AndroidTools.picture(serial), let image = NSImage(data: png) else { return nil }
            return image.cgImage(forProposedRect: nil, context: nil, hints: nil)
        }
        guard case .simulator(let screen)? = source, let surface = screen.surface() else { return nil }
        let orientation: CGImagePropertyOrientation = switch screen.orientation {
        case 2: .down
        case 3: .left
        case 4: .right
        default: .up
        }
        let image = CIImage(ioSurface: surface).oriented(orientation)
        return Self.context.createCGImage(image, from: image.extent)
    }

    private static let context = CIContext()

    private struct Box: @unchecked Sendable {
        let screen: PSScreen
        init(_ screen: PSScreen) { self.screen = screen }
    }
}

/// Over the screen, at its size: tells the layer how big the screen shows, and in comment mode takes the clicks and
/// drags (they don't reach the device) and shows a crosshair.
struct ScreenCommentInput: View {
    let layer: ScreenCommentLayer

    var body: some View {
        GeometryReader { geo in
            Group {
                if layer.on {
                    Color.clear
                        .contentShape(Rectangle())
                        .gesture(DragGesture(minimumDistance: 0)
                            .onChanged { v in layer.drag(from: v.startLocation, to: v.location) }
                            .onEnded { v in
                                let alt = NSEvent.modifierFlags.contains(.option)
                                Task { await layer.release(from: v.startLocation, to: v.location, alt: alt) }
                            })
                        .onHover { inside in if inside { NSCursor.crosshair.push() } else { NSCursor.pop() } }
                        .onExitCommand { layer.setOn(false) }
                } else {
                    Color.clear.allowsHitTesting(false)
                }
            }
            .onAppear { layer.size = geo.size }
            .onChange(of: geo.size) { _, new in layer.size = new }
        }
    }
}

/// A device's screen with comments (C5), or as it was when there's no conversation to send them to.
struct CommentableScreen<Screen: View>: View {
    let engine: EngineController?
    let thread: ThreadModel
    let device: PanelDevice
    let source: ScreenCommentLayer.Source
    let layer: ScreenCommentLayer
    @Binding var showList: Bool
    @ViewBuilder let content: () -> Screen

    static func surface(_ device: PanelDevice) -> CommentSurface {
        CommentSurface(kind: .screen, key: "sim:\(device.id)", title: device.name)
    }

    var body: some View {
        if let engine, device.platform != "tvOS" {
            CommentCanvas(engine: engine, thread: thread, surface: Self.surface(device), layer: layer, showList: $showList, trayWhenIdle: false, overflow: DeviceFrame.margin) {
                content().overlay { ScreenCommentInput(layer: layer) }
            }
            .onAppear { layer.show(source) }
            .onChange(of: source.id) { _, _ in layer.show(source) }
            .task(id: source.id) { await layer.keepReading() }
        } else {
            content()
        }
    }
}
