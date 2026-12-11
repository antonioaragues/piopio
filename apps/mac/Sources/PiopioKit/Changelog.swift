import Foundation

/// CHANGELOG.md, bundled in the app: one section per version, newest first, each headed "## <version> · <date>"
/// (the date is optional). scripts/release.sh reads the same headings for an update's notes.
public struct Changelog: Sendable, Equatable {
    public struct Release: Sendable, Equatable, Identifiable {
        public var version: String
        public var date: String?
        /// The section's Markdown, without its heading.
        public var notes: String
        public var id: String { version }
    }

    /// Newest first, as written.
    public var releases: [Release]

    public init(markdown: String) {
        var releases: [Release] = []
        var lines: [Substring] = []
        func close() {
            guard !releases.isEmpty else { return }
            releases[releases.count - 1].notes = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            lines = []
        }
        for line in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("## ") {
                close()
                let heading = line.dropFirst(3).split(separator: "·", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                releases.append(Release(version: heading[0], date: heading.count > 1 && !heading[1].isEmpty ? heading[1] : nil, notes: ""))
            } else if !releases.isEmpty {
                lines.append(line)
            }
        }
        close()
        self.releases = releases
    }

    /// What's new for someone who last ran `previous` and now runs `current`: the releases after one, up to the other.
    public func since(_ previous: String, upTo current: String) -> [Release] {
        releases.filter { Self.compare($0.version, previous) == .orderedDescending && Self.compare($0.version, current) != .orderedDescending }
    }

    /// Compares "0.10.2" and "0.9" number by number.
    public static func compare(_ a: String, _ b: String) -> ComparisonResult {
        let x = a.split(separator: ".").map { Int($0) ?? 0 }, y = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) {
            let l = i < x.count ? x[i] : 0, r = i < y.count ? y[i] : 0
            if l != r { return l < r ? .orderedAscending : .orderedDescending }
        }
        return .orderedSame
    }
}
