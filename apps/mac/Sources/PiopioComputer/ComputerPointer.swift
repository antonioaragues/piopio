import AppKit
import ApplicationServices

// Full control's pointer (docs/spec/23 CU5, U3): real mouse events at screen points, for what an app won't take from
// the background (canvases, custom controls, drags). The caller (the app's full control step) brings the app forward
// first, shows the border, and puts things back after; this only moves and clicks.
//
// Invariants:
// - It stops at once when the user moves the mouse or presses Esc: before every event it checks that the pointer is
//   where it left it and that Esc isn't down, and it lets go of a held button before giving up.
// - Points are converted from the window's picture (ComputerMap's coordinates) by `screenPoint`, nowhere else.

public enum ComputerPointerError: Error, CustomStringConvertible {
    case tookOver
    public var description: String { "You took over (the mouse moved or Esc was pressed), so Piopio stopped and let go of the pointer." }
}

public final class ComputerPointer: @unchecked Sendable {
    public static let shared = ComputerPointer()
    public init() {}

    /// A point in a window's picture (ComputerMap: window points × scale, from its top left) as a screen point
    /// (top-left origin, as CGEvent takes it).
    public static func screenPoint(x: Double, y: Double, window: CGRect) -> CGPoint {
        let k = ComputerMap.scale(for: window)
        return CGPoint(x: window.minX + CGFloat(x) / k, y: window.minY + CGFloat(y) / k)
    }

    /// Where the pointer is, top-left origin.
    static var location: CGPoint { CGEvent(source: nil)?.location ?? .zero }

    /// The pointer moved away from where Piopio put it, or Esc is down: the user is taking over.
    static func tookOver(expected: CGPoint) -> Bool {
        let now = location
        if abs(now.x - expected.x) > 3 || abs(now.y - expected.y) > 3 { return true }
        return CGEventSource.keyState(.hidSystemState, key: 53)
    }

    private func post(_ type: CGEventType, at p: CGPoint, button: CGMouseButton, clicks: Int = 1) {
        guard let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: button) else { return }
        e.setIntegerValueField(.mouseEventClickState, value: Int64(clicks))
        e.post(tap: .cghidEventTap)
    }

    /// Moves to `p` in a few steps (so apps see a real movement), checking for the user between steps.
    private func move(from start: CGPoint, to p: CGPoint, dragging: CGMouseButton? = nil) throws {
        let steps = 8
        var last = start
        for i in 1...steps {
            guard !Self.tookOver(expected: last) else { throw ComputerPointerError.tookOver }
            let t = CGFloat(i) / CGFloat(steps)
            let q = CGPoint(x: start.x + (p.x - start.x) * t, y: start.y + (p.y - start.y) * t)
            post(dragging == nil ? .mouseMoved : .leftMouseDragged, at: q, button: dragging ?? .left)
            last = q
            usleep(12_000)
        }
    }

    /// Clicks at a screen point: `count` 2 is a double click; `right` a secondary click.
    public func click(at p: CGPoint, right: Bool = false, count: Int = 1) throws {
        try move(from: Self.location, to: p)
        let (down, up): (CGEventType, CGEventType) = right ? (.rightMouseDown, .rightMouseUp) : (.leftMouseDown, .leftMouseUp)
        for n in 1...max(1, min(count, 3)) {
            guard !Self.tookOver(expected: p) else { throw ComputerPointerError.tookOver }
            post(down, at: p, button: right ? .right : .left, clicks: n)
            usleep(30_000)
            post(up, at: p, button: right ? .right : .left, clicks: n)
            usleep(60_000)
        }
    }

    /// Drags from one screen point to another with the left button held, letting go if the user takes over.
    public func drag(from a: CGPoint, to b: CGPoint) throws {
        try move(from: Self.location, to: a)
        guard !Self.tookOver(expected: a) else { throw ComputerPointerError.tookOver }
        post(.leftMouseDown, at: a, button: .left)
        usleep(80_000)
        do {
            try move(from: a, to: b, dragging: .left)
        } catch {
            post(.leftMouseUp, at: Self.location, button: .left)
            throw error
        }
        usleep(60_000)
        post(.leftMouseUp, at: b, button: .left)
    }

    /// Puts the pointer back where it was, without a click.
    public func put(at p: CGPoint) { post(.mouseMoved, at: p, button: .left) }

    public static var here: CGPoint { location }
}
