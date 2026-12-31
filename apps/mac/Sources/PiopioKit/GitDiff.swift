import Foundation

/// A `git diff` as files of lines, for a pull request's diff shown inline (a factory's review deck).
public enum GitDiff {
    public struct File: Identifiable, Hashable, Sendable {
        public let path: String
        public let added: Int
        public let removed: Int
        public let lines: [Line]
        public var id: String { path }
    }

    public struct Line: Identifiable, Hashable, Sendable {
        public enum Kind: Sendable { case context, add, remove, hunk }
        public let idx: Int
        public let kind: Kind
        public let text: String
        public var id: Int { idx }
    }

    /// Each file's lines and counts. A file's header (`index`, `---`, `+++`, new or deleted) is skipped before its first
    /// hunk only: inside one, a removed "-- x" or an added "++ y" is a line like any other.
    public static func parse(_ raw: String) -> [File] {
        var files: [File] = []
        var path: String?
        var lines: [Line] = []
        var added = 0, removed = 0
        var inHunk = false

        func flush() {
            if let path { files.append(File(path: path, added: added, removed: removed, lines: lines)) }
            path = nil
            lines = []
            added = 0
            removed = 0
            inHunk = false
        }

        for line in raw.components(separatedBy: "\n") {
            if line.hasPrefix("diff --git ") {
                flush()
                if let last = line.split(separator: " ").last {
                    let s = String(last)
                    path = s.hasPrefix("b/") ? String(s.dropFirst(2)) : s
                }
                continue
            }
            guard path != nil else { continue }
            if line.hasPrefix("@@") {
                inHunk = true
                lines.append(Line(idx: lines.count, kind: .hunk, text: line))
                continue
            }
            guard inHunk else { continue }
            if line.hasPrefix("+") {
                added += 1
                lines.append(Line(idx: lines.count, kind: .add, text: line))
            } else if line.hasPrefix("-") {
                removed += 1
                lines.append(Line(idx: lines.count, kind: .remove, text: line))
            } else if line.hasPrefix(" ") {
                lines.append(Line(idx: lines.count, kind: .context, text: line))
            }
        }
        flush()
        return files
    }
}
