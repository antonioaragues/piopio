import AppKit
import PiopioComputer
import PiopioKit
import SwiftUI

// One step of full control (docs/spec/23 CU5, §4.2, §5, U3): Piopio takes the real pointer for one action.
//   1. Only one conversation at a time holds it (exclusive across the Mac).
//   2. A border round every screen, and the pill says it has the pointer.
//   3. The app comes forward (its window raised), the step runs, and Piopio stops at once if you move the mouse or
//      press Esc (ComputerPointer).
//   4. Afterwards the app you were in comes back and, if you didn't take over, the pointer goes back where it was.

enum FullControlError: Error, CustomStringConvertible {
    case busy
    var description: String { "Another conversation is using the pointer right now. Try again in a moment." }
}

@MainActor final class ComputerFullControl {
    static let shared = ComputerFullControl()
    private var busy = false
    private var borders: [NSWindow] = []

    func run<T: Sendable>(_ app: ComputerTarget, ref: JSONValue, step: @escaping @Sendable () throws -> T) async throws -> T {
        guard !busy else { throw FullControlError.busy }
        busy = true
        defer { busy = false }
        let previous = NSWorkspace.shared.frontmostApplication
        let pointer = ComputerPointer.here
        showBorder()
        ComputerPill.shared.acting(app: app.name, bundleID: app.bundleID, ref: ref, pointer: true)
        bringForward(app)
        try? await Task.sleep(for: .milliseconds(350))
        do {
            let result = try await Task.detached { try step() }.value
            try? await Task.sleep(for: .milliseconds(250))
            hideBorder()
            if let previous, previous.processIdentifier != app.pid { previous.activate() }
            ComputerPointer.shared.put(at: pointer)
            return result
        } catch {
            // You took over (or the step failed): leave the pointer and the apps as they are now.
            hideBorder()
            throw error
        }
    }

    private func bringForward(_ app: ComputerTarget) {
        NSRunningApplication(processIdentifier: app.pid)?.activate()
        let root = AXUIElementCreateApplication(app.pid)
        var window: CFTypeRef?
        if AXUIElementCopyAttributeValue(root, kAXMainWindowAttribute as CFString, &window) == .success, let w = window {
            AXUIElementPerformAction(w as! AXUIElement, kAXRaiseAction as CFString)
        }
    }

    private func showBorder() {
        hideBorder()
        for screen in NSScreen.screens {
            let w = NSWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
            w.level = .statusBar
            w.isOpaque = false
            w.backgroundColor = .clear
            w.ignoresMouseEvents = true
            w.hasShadow = false
            w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
            w.contentView = NSHostingView(rootView: Rectangle().strokeBorder(Color(red: 0.96, green: 0.77, blue: 0.26), lineWidth: 4).ignoresSafeArea())
            w.setFrame(screen.frame, display: true)
            w.orderFrontRegardless()
            borders.append(w)
        }
    }

    private func hideBorder() {
        borders.forEach { $0.orderOut(nil) }
        borders = []
    }
}
