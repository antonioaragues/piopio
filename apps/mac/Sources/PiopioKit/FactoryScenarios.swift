import Foundation

/// A factory's scenarios (docs/spec/56 SF11, SF49), in words: checks you keep that the agents writing the code never see.
public enum FactoryScenarios {
    /// Under its name in Setup: "fails on main · shipping 490 · a failure is shown, and sends nothing back".
    public static func note(_ s: FactoryScenario, base: String) -> String {
        let tried = s.tried.map { t in
            let how = switch t.result { case .passed: "passes on \(base)"; case .failed: "fails on \(base)"; case .unverified: "ran nothing on \(base)" }
            return [how, t.result == .passed ? nil : t.observed].compactMap { $0 }.joined(separator: " · ")
        }
        return [tried ?? "not tried on \(base)", s.critical == true ? nil : "a failure is shown, and sends nothing back"].compactMap { $0 }.joined(separator: " · ")
    }

    /// In the sheet, once it was run: "It fails on main", and what it saw.
    public static func result(_ t: FactoryScenarioTry, base: String) -> (title: String, note: String) {
        let title = switch t.result { case .passed: "It passes on \(base)"; case .failed: "It fails on \(base)"; case .unverified: "It ran nothing on \(base)" }
        let seconds = t.ms < 10_000 ? String(format: "%.1f s", t.ms / 1000) : "\(Int((t.ms / 1000).rounded())) s"
        // Without its "Observed:" line, the last thing it said says why.
        let last = t.output.split(separator: "\n").last.map { String($0.trimmingCharacters(in: .whitespaces).prefix(200)) } ?? ""
        return (title, [t.observed.map { "Observed: \($0)" } ?? (t.result == .passed || last.isEmpty ? nil : last), seconds].compactMap { $0 }.joined(separator: " · "))
    }

    /// Under its name in a job's evidence.
    public static func evidence(_ e: FactoryEvidence) -> String {
        guard let s = e.scenario else { return "" }
        let critical = s.critical == true
        let saw = "observed: \(s.observed ?? "nothing it could say")"
        return switch e.result {
        case .passed: [critical ? "critical" : nil, s.caught == true ? "failed before, and was sent back" : e.attempts > 1 ? "passed on the second try" : nil].compactMap { $0 }.joined(separator: " · ").nonEmpty ?? "passes"
        case .failed: critical ? "expected: \(e.how) · \(saw)" : "\(saw) · not critical, so it's yours to weigh"
        case .unverified, .notCovered: [critical ? "critical" : nil, e.why ?? "it proves nothing here"].compactMap { $0 }.joined(separator: " · ")
        }
    }

    /// "2 of 3 pass", or nothing without any.
    public static func passing(_ evidence: [FactoryEvidence]) -> String? {
        let all = evidence.filter { $0.scenario != nil }
        return all.isEmpty ? nil : "\(all.count { $0.result == .passed }) of \(all.count) pass"
    }

    /// How a row is marked: one that isn't critical is never a failure of the job's.
    public static func mark(_ e: FactoryEvidence) -> FactoryEvidence.Result { e.result == .failed && e.scenario != nil && e.scenario?.critical != true ? .unverified : e.result }

    /// What sent the job back to Implement the last time Check ran.
    public static func sentBack(_ evidence: [FactoryEvidence]) -> [FactoryEvidence] { evidence.filter { $0.result == .failed && $0.scenario?.told != nil } }

    /// Where evidence goes in its list: the reproduction, the brief's requirements, the project's check, then yours.
    static func order(_ e: FactoryEvidence) -> (Int, Int) {
        if e.scenario != nil { return (2, Int(e.requirement.dropFirst()) ?? 0) }
        return (e.requirement == "project" ? 1 : 0, Int(e.requirement) ?? 0)
    }

    public static func sorted(_ evidence: [FactoryEvidence]) -> [FactoryEvidence] { evidence.sorted { order($0) < order($1) } }
}

private extension String { var nonEmpty: String? { isEmpty ? nil : self } }
