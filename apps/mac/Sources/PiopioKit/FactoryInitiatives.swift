import Foundation

/// An initiative and its jobs, in words (docs/spec/56 SF50): its plan, its row on the Line and its page say the same.
public enum FactoryInitiatives {
    /// When a planned job starts: "starts first", "after 1", "after 2, 3 and 4".
    public static func order(_ p: FactoryPart) -> String { p.after.isEmpty ? "starts first" : "after \(list(p.after))" }

    /// The whole's checks it writes: "Writes the checks of 1 and 2".
    public static func tests(_ p: FactoryPart) -> String? {
        guard let tests = p.tests, !tests.isEmpty else { return nil }
        return "Writes the \(tests.count == 1 ? "check" : "checks") of \(list(tests))"
    }

    /// Where a job is: "merged · #431", "waits for 3 and 4", "Implement · working".
    public static func state(_ p: FactoryPart, in parts: [FactoryPart]) -> String {
        let pr = p.pr.map { " · #\($0)" } ?? ""
        switch p.state {
        case .merged: return "merged\(pr)"
        case .dropped: return "left out"
        case .ended: return p.status == .failed ? "failed" : p.status == .declined ? "declined" : "cancelled"
        case .ready: return "starts next"
        case .queued: return "in the queue again"
        case .waiting:
            let left = p.after.filter { n in !parts.contains { $0.n == n && ($0.state == .merged || $0.state == .dropped) } }
            return left.isEmpty ? order(p) : "waits for \(list(left))"
        case .underWay:
            let station = p.station ?? ""
            return switch p.status {
            case .waitingYou, .waitingAccept: "\(station) · waits for you"
            case .waitingCi: "waiting for CI\(pr)"
            case .queued: "\(station) · waits for its turn"
            default: "\(station) · working"
            }
        }
    }

    public static func asks(_ p: FactoryPart) -> Bool { p.state == .underWay && (p.status == .waitingYou || p.status == .waitingAccept) }

    /// "2 of 5 merged", "4 of 4 merged · 1 left out".
    public static func progress(_ parts: [FactoryPart]) -> String {
        let out = parts.count { $0.state == .dropped }
        return "\(parts.count { $0.state == .merged }) of \(parts.count - out) merged\(out > 0 ? " · \(out) left out" : "")"
    }

    /// "At most $15: 5 jobs of $3. The factory's day still ends at $15."
    public static func most(_ parts: Int, job: Double, day: Double) -> String {
        "At most \(usd(Double(parts) * job)): \(parts) jobs of \(usd(job)). The factory's day still ends at \(usd(day))."
    }

    /// Under a job that ended without merging: "Jobs 3 and 4 wait for it. The rest goes on."
    public static func waitFor(_ n: Int, in parts: [FactoryPart]) -> String {
        let waits = parts.filter { $0.state == .waiting && $0.after.contains(n) }.map(\.n)
        let who = waits.isEmpty ? "Nothing waits for it." : waits.count == 1 ? "Job \(waits[0]) waits for it." : "Jobs \(list(waits)) wait for it."
        return "\(who) The rest goes on."
    }

    private static func list(_ n: [Int]) -> String {
        let s = n.map(String.init)
        return s.count < 2 ? s.joined() : "\(s.dropLast().joined(separator: ", ")) and \(s.last!)"
    }

    private static func usd(_ v: Double) -> String { v.rounded() == v ? "$\(Int(v))" : String(format: "$%.2f", v) }
}
