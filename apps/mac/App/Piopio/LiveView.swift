import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// Live View (docs/spec/33 §19, 30 §4.2): the browser of an agent in your cloud or on your server, beside its chat as
/// the Mac's own browser is. Frames arrive as the page changes (`browser.liveFrame`); what you do on the picture (click,
/// scroll, type, paste) goes to that browser, so you can sign it in or take over. Passwords you type go to the site,
/// not to the agent.
@MainActor @Observable
final class LiveViews {
    static let shared = LiveViews()
    /// The newest frame of each Live View, and the address it shows.
    private(set) var frames: [String: (image: NSImage, width: Double, height: Double)] = [:]
    private(set) var urls: [String: String] = [:]
    private(set) var endedReasons: [String: String] = [:]

    func frame(_ f: BrowserLiveFrameNotification) {
        guard let data = Data(base64Encoded: f.data), let image = NSImage(data: data) else { return }
        frames[f.liveId] = (image, f.width, f.height)
        if let url = f.url { urls[f.liveId] = url }
    }

    func ended(_ e: BrowserLiveEndedNotification) {
        endedReasons[e.liveId] = e.reason ?? "The browser there closed."
    }

    func forget(_ liveId: String) {
        frames[liveId] = nil
        urls[liveId] = nil
        endedReasons[liveId] = nil
    }
}

struct LiveViewPanel: View {
    let engine: EngineController
    let ref: ContainerRef
    /// Where it runs, in the panel's words ("your cloud", "your server").
    let place: String
    var onClose: (() -> Void)?
    @State private var liveId: String?
    @State private var address = ""
    @State private var problem: String?
    @State private var attempt = 0

    var body: some View {
        let views = LiveViews.shared
        VStack(spacing: 0) {
            toolbar
            if let problem {
                Text(problem).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12).padding(.bottom, 6).frame(maxWidth: .infinity, alignment: .leading)
            }
            if let liveId, let ended = views.endedReasons[liveId] {
                VStack(spacing: 8) {
                    Text(ended).font(.system(size: 12)).foregroundStyle(Color.dsFg2).multilineTextAlignment(.center)
                    Button("Watch Again") { attempt += 1 }.buttonStyle(PillStyle(compact: true))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity).padding(24)
            } else if let liveId, let frame = views.frames[liveId] {
                LiveSurface(image: frame.image) { event in send(event) }
                    .overlay { RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Color(nsColor: DS.cardEdge), lineWidth: 1).allowsHitTesting(false) }
                    .padding([.horizontal, .bottom], 8)
            } else {
                VStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Text("Opening its browser in \(place)…").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity).padding(24)
            }
            Text("What you type here goes to the site, not to the agent.").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                .padding(.bottom, 8)
        }
        .task(id: attempt) { await start() }
        .onChange(of: liveId.flatMap { views.urls[$0] }) { _, url in if let url { address = url } }
        .onDisappear { stop() }
    }

    private var toolbar: some View {
        HStack(spacing: 4) {
            Button { send(.back) } label: { Image(systemName: "chevron.left") }
                .buttonStyle(IconButtonStyle()).disabled(liveId == nil).help("Back")
            Button { send(.reload) } label: { Image(systemName: "arrow.clockwise") }
                .buttonStyle(IconButtonStyle()).disabled(liveId == nil).help("Reload")
            HStack(spacing: 7) {
                Image(systemName: "cloud").font(.system(size: 10)).foregroundStyle(Color.dsFg3)
                TextField("Address", text: $address)
                    .textFieldStyle(.plain).font(.system(size: 12))
                    .onSubmit { open() }
            }
            .padding(.horizontal, 10).frame(height: 30)
            .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
            .padding(.horizontal, 4)
            .help("Its browser runs in \(place): sign it in here, or watch it work")
            if let onClose {
                Button(action: onClose) { Image(systemName: "xmark").font(.system(size: 12)) }
                    .buttonStyle(IconButtonStyle()).help("Stop watching").accessibilityLabel("Close Live View")
            }
        }
        .padding(.leading, 10).padding(.trailing, 8)
        .frame(height: 48)
    }

    private func start() async {
        stop()
        problem = nil
        do {
            let started = try await engine.liveStart(ref)
            liveId = started.liveId
            if let url = started.url { address = url }
        } catch {
            problem = (error as? EngineError)?.message ?? error.localizedDescription
        }
    }

    private func stop() {
        guard let id = liveId else { return }
        liveId = nil
        LiveViews.shared.forget(id)
        Task { await engine.liveStop(id) }
    }

    private func open() {
        var text = address.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        if !text.contains("://") { text = "https://\(text)" }
        send(.open(text))
    }

    private func send(_ event: LiveInput) {
        guard let id = liveId else { return }
        Task {
            do {
                let r = try await engine.liveInput(id, event)
                problem = r.problem
            } catch {
                problem = (error as? EngineError)?.message ?? error.localizedDescription
            }
        }
    }
}

/// The frame, aspect-fit, taking the mouse, the wheel and the keyboard: positions as fractions of the picture.
private struct LiveSurface: NSViewRepresentable {
    let image: NSImage
    let send: (LiveInput) -> Void

    func makeNSView(context: Context) -> SurfaceView {
        let view = SurfaceView()
        view.send = send
        view.image = image
        return view
    }

    func updateNSView(_ view: SurfaceView, context: Context) {
        view.send = send
        view.image = image
    }

    final class SurfaceView: NSView {
        var send: ((LiveInput) -> Void)?
        var image: NSImage? { didSet { needsDisplay = true } }
        private var tracking: NSTrackingArea?
        private var lastMove = Date.distantPast

        override var acceptsFirstResponder: Bool { true }
        override var isFlipped: Bool { true }

        /// Where the picture sits in the view (aspect-fit).
        private var pictureRect: NSRect {
            guard let size = image?.size, size.width > 0, size.height > 0 else { return bounds }
            let scale = min(bounds.width / size.width, bounds.height / size.height)
            let w = size.width * scale, h = size.height * scale
            return NSRect(x: (bounds.width - w) / 2, y: (bounds.height - h) / 2, width: w, height: h)
        }

        override func draw(_ dirtyRect: NSRect) {
            image?.draw(in: pictureRect)
        }

        override func updateTrackingAreas() {
            super.updateTrackingAreas()
            if let tracking { removeTrackingArea(tracking) }
            let area = NSTrackingArea(rect: bounds, options: [.mouseMoved, .activeInKeyWindow, .inVisibleRect], owner: self)
            addTrackingArea(area)
            tracking = area
        }

        private func fraction(_ event: NSEvent) -> (Double, Double)? {
            let p = convert(event.locationInWindow, from: nil)
            let r = pictureRect
            guard r.contains(p) else { return nil }
            return (Double((p.x - r.minX) / r.width), Double((p.y - r.minY) / r.height))
        }

        private func mouse(_ type: LiveInput.Kind, _ event: NSEvent, button: LiveInput.Button) {
            guard let (x, y) = fraction(event) else { return }
            send?(.mouse(type: type, x: x, y: y, button: type == .move ? nil : button, clickCount: type == .move ? nil : event.clickCount))
        }

        override func mouseDown(with event: NSEvent) {
            window?.makeFirstResponder(self)
            mouse(.down, event, button: .left)
        }
        override func mouseUp(with event: NSEvent) { mouse(.up, event, button: .left) }
        override func rightMouseDown(with event: NSEvent) { mouse(.down, event, button: .right) }
        override func rightMouseUp(with event: NSEvent) { mouse(.up, event, button: .right) }
        override func mouseDragged(with event: NSEvent) { mouse(.move, event, button: .left) }
        override func mouseMoved(with event: NSEvent) {
            // Hover matters to some pages (menus); a few a second is enough.
            guard Date().timeIntervalSince(lastMove) > 0.1 else { return }
            lastMove = Date()
            mouse(.move, event, button: .left)
        }

        override func scrollWheel(with event: NSEvent) {
            guard let (x, y) = fraction(event) else { return }
            let factor = event.hasPreciseScrollingDeltas ? 1.0 : 40.0
            send?(.wheel(x: x, y: y, dx: Double(-event.scrollingDeltaX) * factor, dy: Double(-event.scrollingDeltaY) * factor))
        }

        override func keyDown(with event: NSEvent) {
            let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            // Paste: this Mac's clipboard, typed there (a password from your password manager, say).
            if mods.contains(.command), event.charactersIgnoringModifiers?.lowercased() == "v" {
                if let text = NSPasteboard.general.string(forType: .string) { send?(.text(text)) }
                return
            }
            if let name = Self.named[event.keyCode] {
                send?(.key(Self.combo(mods, name)))
                return
            }
            if mods.contains(.command) || mods.contains(.control), let key = event.charactersIgnoringModifiers, !key.isEmpty {
                send?(.key(Self.combo(mods, key)))
                return
            }
            if let text = event.characters, !text.isEmpty { send?(.text(text)) }
        }

        /// Keys with names (the browser's own: `browser_key`'s), by macOS key code.
        private static let named: [UInt16: String] = [36: "Enter", 76: "Enter", 48: "Tab", 53: "Escape", 51: "Backspace", 117: "Delete", 125: "ArrowDown", 126: "ArrowUp", 123: "ArrowLeft", 124: "ArrowRight", 121: "PageDown", 116: "PageUp", 115: "Home", 119: "End"]

        private static func combo(_ mods: NSEvent.ModifierFlags, _ key: String) -> String {
            // The browser there runs on Linux: ⌘ does what Control does there (⌘A selects all).
            var parts: [String] = []
            if mods.contains(.command) || mods.contains(.control) { parts.append("ctrl") }
            if mods.contains(.option) { parts.append("alt") }
            if mods.contains(.shift) { parts.append("shift") }
            return (parts + [key]).joined(separator: "+")
        }
    }
}
