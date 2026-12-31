import Foundation

/// How the composer names a model's thinking levels (docs/design/model-picker A2): the Thinking row and its submenu
/// list the levels the model offers (`ModelInfo.thinking`), lowest first, never a fixed Off / Low / Medium / High.
public enum ThinkingWords {
    /// Every level, lowest first, as pi orders them.
    public static let order = ["off", "minimal", "low", "medium", "high", "xhigh", "max"]

    /// "Off", "Minimal", "Low", "Medium", "High", "Extra high", "Max"; nil for the default (the agent decides).
    public static func title(_ level: String?) -> String? {
        switch level {
        case nil, "default": nil
        case "off": "Off"
        case "minimal": "Minimal"
        case "low": "Low"
        case "medium": "Medium"
        case "high": "High"
        case "xhigh": "Extra high"
        case "max": "Max"
        case let other?: other.prefix(1).uppercased() + other.dropFirst()
        }
    }

    /// A word beside the two ends of the list: what the lowest and the highest mean.
    public static func hint(_ level: String, in levels: [String]) -> String? {
        guard levels.count > 2 else { return nil }
        if level == levels.first { return level == "off" ? "answers straight away" : "quickest" }
        if level == levels.last { return "slowest, most thorough" }
        return nil
    }

    /// The level the model would use for `level`: itself when offered, else the next one up, else the next one down
    /// (as pi clamps it). nil for the default, or when the model offers none.
    public static func clamp(_ level: String?, to levels: [String]) -> String? {
        guard let level, level != "default", !levels.isEmpty else { return nil }
        if levels.contains(level) { return level }
        guard let i = order.firstIndex(of: level) else { return nil }
        if let up = order[i...].first(where: levels.contains) { return up }
        return order[..<i].last(where: levels.contains)
    }

    /// ⌘T: the next level up, back to the first after the last (from the default, the first).
    public static func next(after level: String?, in levels: [String]) -> String? {
        guard !levels.isEmpty else { return nil }
        guard let current = clamp(level, to: levels), let i = levels.firstIndex(of: current) else { return levels[0] }
        return levels[(i + 1) % levels.count]
    }
}
