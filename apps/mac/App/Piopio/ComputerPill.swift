import AppKit
import PiopioKit
import SwiftUI

// The pill (docs/spec/23 §5, Options.html): while Piopio acts in an app, a small dark bar at the top centre of the
// screen, on every Space, says so and has Stop. It shows with the first action and goes ~4 s after the last one.
// It never takes focus (a non-activating panel), so it doesn't pull you out of what you're doing.

@MainActor final class ComputerPill {
    static let shared = ComputerPill()

    private var panel: NSPanel?
    private var hide: Task<Void, Never>?
    private let model = Model()
    /// What Stop does: stop the conversation that's acting (set by EngineController).
    var onStop: ((_ ref: JSONValue) -> Void)?

    @Observable @MainActor final class Model {
        var app = ""
        var icon: NSImage?
        var steps = 0
        var ref: JSONValue = .null
        /// Full control: Piopio has the real pointer for this step.
        var pointer = false
    }

    /// An action is about to run in `app` for the conversation `ref`.
    func acting(app: String, bundleID: String, ref: JSONValue, pointer: Bool = false) {
        model.pointer = pointer
        if model.ref != ref || model.app != app { model.steps = 0 }
        model.app = app
        model.ref = ref
        model.icon = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID).map { NSWorkspace.shared.icon(forFile: $0.path) }
        model.steps += 1
        show()
        hide?.cancel()
        hide = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self?.panel?.orderOut(nil)
        }
    }

    func dismiss() {
        hide?.cancel()
        panel?.orderOut(nil)
    }

    private func show() {
        let panel = self.panel ?? make()
        self.panel = panel
        if let screen = NSScreen.main {
            let size = panel.contentView?.fittingSize ?? NSSize(width: 300, height: 34)
            panel.setContentSize(size)
            let frame = screen.visibleFrame
            panel.setFrameOrigin(NSPoint(x: frame.midX - size.width / 2, y: frame.maxY - size.height - 8))
        }
        panel.orderFrontRegardless()
    }

    private func make() -> NSPanel {
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 300, height: 34), styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.contentView = NSHostingView(rootView: PillView(model: model) { [weak self] in
            guard let self else { return }
            self.onStop?(self.model.ref)
            self.dismiss()
        })
        return panel
    }
}

private struct PillView: View {
    let model: ComputerPill.Model
    let stop: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            if let icon = model.icon { Image(nsImage: icon).resizable().frame(width: 16, height: 16) }
            Text(model.pointer ? "Piopio has the pointer in \(model.app) · move the mouse to stop" : "Piopio is using \(model.app)").font(.system(size: 12.5, weight: .medium))
            Text("\(model.steps)").font(.system(size: 12)).foregroundStyle(.white.opacity(0.6)).monospacedDigit()
            Button(action: stop) {
                Text("Stop").font(.system(size: 12, weight: .semibold)).padding(.horizontal, 10).padding(.vertical, 3)
                    .background(Capsule().fill(.white.opacity(0.18)))
            }
            .buttonStyle(.plain)
            .help("Stop this conversation")
        }
        .foregroundStyle(.white)
        .padding(.leading, 11).padding(.trailing, 5).padding(.vertical, 5)
        .background(Capsule().fill(Color(white: 0.12).opacity(0.92)))
        .overlay(Capsule().strokeBorder(Color(red: 0.96, green: 0.77, blue: 0.26), lineWidth: model.pointer ? 1.5 : 0))
        .fixedSize()
        .padding(6)
    }
}
