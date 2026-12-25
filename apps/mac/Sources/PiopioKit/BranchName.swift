import Foundation

/// A new branch's name, checked as you type it (docs/spec/18 CF11): git would refuse it only after you send.
public enum BranchName {
    /// What's wrong with it, or nil when it can be created. `existing`: the branches the repository has.
    public static func problem(_ name: String, existing: [String]) -> String? {
        if name.isEmpty { return "Write a name, or use the suggested one" }
        if name.contains(where: \.isWhitespace) { return "A branch name can't have spaces" }
        let parts = name.split(separator: "/", omittingEmptySubsequences: false)
        let refused = name.hasPrefix("-") || name.hasSuffix(".") || name == "@" || name.contains("..") || name.contains("@{")
            || name.contains(where: { "~^:?*[\\".contains($0) }) || name.unicodeScalars.contains { $0.value < 32 || $0.value == 127 }
            || parts.contains { $0.isEmpty || $0.hasPrefix(".") || $0.hasSuffix(".lock") }
        if refused { return "Git doesn't allow that name" }
        // A Mac's disk takes "Map" and "map" for the same branch.
        if let same = existing.first(where: { $0.lowercased() == name.lowercased() }) { return "\(same) already exists" }
        // Git keeps "a/b" inside a folder "a", so it can't have both.
        let lower = name.lowercased()
        if let clash = existing.first(where: { lower.hasPrefix($0.lowercased() + "/") || $0.lowercased().hasPrefix(lower + "/") }) { return "Git can't have it beside \(clash)" }
        return nil
    }
}
