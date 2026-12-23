import SwiftUI

extension Path {
    /// An SVG path's `d`: M L H V C S Q A Z, absolute or relative. Arcs are circles (rx = ry), all the onboarding's
    /// drawings use. For paths written in the app: something it doesn't know ends the path there.
    init(svg d: String) {
        self.init()
        var tokens: [(command: Character, numbers: [Double])] = []
        var number = ""
        func flush() {
            if let value = Double(number) { tokens[tokens.count - 1].numbers.append(value) }
            number = ""
        }
        for ch in d {
            if ch.isLetter {
                if !tokens.isEmpty { flush() }
                tokens.append((ch, []))
            } else if ch == " " || ch == "," {
                flush()
            } else if ch == "-" || (ch == "." && number.contains(".")) {
                flush()
                number = String(ch)
            } else {
                number.append(ch)
            }
        }
        if !tokens.isEmpty { flush() }

        var at = CGPoint.zero, start = CGPoint.zero, control: CGPoint?
        for (command, numbers) in tokens {
            let relative = command.isLowercase
            var n = numbers[...]
            func point() -> CGPoint {
                let x = n.removeFirst(), y = n.removeFirst()
                return relative ? CGPoint(x: at.x + x, y: at.y + y) : CGPoint(x: x, y: y)
            }
            switch command.uppercased() {
            case "M":
                guard n.count >= 2 else { return }
                at = point(); start = at
                move(to: at)
                while n.count >= 2 { at = point(); addLine(to: at) }
            case "L":
                while n.count >= 2 { at = point(); addLine(to: at) }
            case "H":
                for x in n { at.x = relative ? at.x + x : x; addLine(to: at) }
            case "V":
                for y in n { at.y = relative ? at.y + y : y; addLine(to: at) }
            case "C":
                while n.count >= 6 { let a = point(), b = point(), end = point(); addCurve(to: end, control1: a, control2: b); control = b; at = end }
                continue
            case "S":
                while n.count >= 4 {
                    let a = control.map { CGPoint(x: 2 * at.x - $0.x, y: 2 * at.y - $0.y) } ?? at
                    let b = point(), end = point()
                    addCurve(to: end, control1: a, control2: b); control = b; at = end
                }
                continue
            case "Q":
                while n.count >= 4 { let a = point(), end = point(); addQuadCurve(to: end, control: a); at = end }
            case "A":
                while n.count >= 7 {
                    let r = n.removeFirst()
                    n.removeFirst(2)
                    let large = n.removeFirst() != 0, sweep = n.removeFirst() != 0
                    let end = point()
                    addCircleArc(from: at, to: end, radius: r, large: large, sweep: sweep)
                    at = end
                }
            case "Z":
                closeSubpath(); at = start
            default: return
            }
            control = nil
        }
    }

    private mutating func addCircleArc(from a: CGPoint, to b: CGPoint, radius: Double, large: Bool, sweep: Bool) {
        let dx = b.x - a.x, dy = b.y - a.y, d = hypot(dx, dy)
        guard d > 0 else { return }
        let r = max(radius, d / 2), h = (r * r - d * d / 4).squareRoot()
        let side = large == sweep ? -1.0 : 1.0
        let center = CGPoint(x: (a.x + b.x) / 2 - side * h * dy / d, y: (a.y + b.y) / 2 + side * h * dx / d)
        addArc(center: center, radius: r, startAngle: .radians(atan2(a.y - center.y, a.x - center.x)), endAngle: .radians(atan2(b.y - center.y, b.x - center.x)), clockwise: !sweep)
    }
}
