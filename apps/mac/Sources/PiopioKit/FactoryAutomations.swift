import Foundation

/// A factory's work from automations (docs/spec/56 SF48), in words.
public enum FactoryAutomations {
    /// The ones that can find something: an app's refresh asks no model.
    public static func able(_ all: [Automation]) -> [Automation] { all.filter { $0.runsAs != "app" } }

    /// Under its name in the sheet: "every day at 03:00", "when its URL is called · each one waits for your Accept".
    public static func note(_ a: Automation, chosen: Bool) -> String {
        [a.label.prefix(1).lowercased() + a.label.dropFirst(), a.enabled ? nil : "paused", chosen && a.on != .time ? "each one waits for your Accept" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    /// Their names for Setup's row: "Nightly tests · Error report". Ones that are gone aren't named.
    public static func names(_ chosen: [FactoryAutomation], in all: [Automation]) -> [String] { chosen.compactMap { c in all.first { $0.id == c.id }?.name } }

    /// What the sheet chose (`true`: starts without asking), in the list's order; only one that starts at a time may.
    public static func chosen(_ all: [Automation], _ picked: [String: Bool]) -> [FactoryAutomation] {
        all.compactMap { a in picked[a.id].map { FactoryAutomation(id: a.id, auto: $0 && a.on == .time ? true : nil) } }
    }

    /// The factories that take what this automation finds; a draft takes nothing yet.
    public static func takers(of id: String, in factories: [Factory]) -> [Factory] {
        factories.filter { $0.state != .draft && $0.sources?.automations?.contains { $0.id == id } == true }
    }

    /// "From Error report, which reads what others send. What it found:"
    public static func found(_ a: FactoryItem.Automation) -> String { "From \(a.name)\(a.outside ? ", which reads what others send" : ""). What it found:" }
}
