import Foundation

/// What a session did, apart from everything else that happened in its folder (the Inspector's This session). In a
/// checkout it shares, what differs since it started also holds your commits, a pull and other sessions' work, so only
/// what can be told to be its own counts: files it wrote or edited with its tools, and its commits. A file only a
/// command changed isn't recognised until the session commits it.
public enum SessionWork {
    /// The commits this session made, of `commits`: one that Git reported in a command it ran ("[main 03514bf8] …"),
    /// one made while a `git commit` of its own ran and Git reported none (quiet, or in a script), or one of nothing but
    /// files it edited (Commit… in the app). Others may commit while such a command runs, so with several made meanwhile
    /// only those with a file it edited are its. `folder`: where the session's folder is in the repository (`folder(of:)`).
    public static func commits(_ commits: [GitCommit], items: [TimelineItem], edited: [String], folder: String) -> [GitCommit] {
        guard !commits.isEmpty else { return [] }
        var hashes: [String] = [], windows: [ClosedRange<Date>] = []
        func tool(_ t: ToolItem) {
            guard t.tool == "bash" else { return }
            let printed = t.output.map(reported) ?? []
            hashes += printed
            // Git keeps whole seconds, so a commit can read as made just before the command that made it.
            if printed.isEmpty, let command = t.args["command"]?.stringValue, command.contains("git"), command.contains("commit"), t.status != .denied,
               let ms = t.durationMs, let start = ISODate.parse(t.at) {
                windows.append(start.addingTimeInterval(-1)...start.addingTimeInterval(max(0, ms) / 1000 + 1))
            }
        }
        for item in items {
            switch item {
            case .tool(let t): tool(t)
            case .steps(let s): s.tools.forEach(tool)
            default: break
            }
        }
        let mine = Set(edited.map { folder + $0 })
        let made = commits.map { ISODate.parse($0.at) }
        var quiet = Set<String>()
        for window in windows {
            let during = zip(commits, made).filter { $0.1.map(window.contains) ?? false }.map(\.0)
            quiet.formUnion((during.count == 1 ? during : during.filter { ($0.files ?? []).contains { mine.contains($0.path) } }).map(\.hash))
        }
        return commits.filter { commit in
            if quiet.contains(commit.hash) || hashes.contains(where: { commit.hash.hasPrefix($0) }) { return true }
            let files = commit.files ?? []
            return !files.isEmpty && files.allSatisfy { mine.contains($0.path) }
        }
    }

    /// Of what differs since the session started, its own: what it edited, and what its commits hold.
    public static func files(_ files: [FileChange], edited: [String], commits: [GitCommit], folder: String) -> [FileChange] {
        let edited = Set(edited), committed = Set(commits.flatMap { ($0.files ?? []).map(\.path) })
        return files.filter { edited.contains($0.path) || committed.contains(folder + $0.path) }
    }

    /// Where `cwd` is in its repository: "" at the root, "app/" in its app folder. Git names files from the root, a
    /// session from its folder.
    public static func folder(of cwd: String, isRoot: (String) -> Bool = { FileManager.default.fileExists(atPath: $0 + "/.git") }) -> String {
        var root = cwd
        while !isRoot(root) {
            let up = (root as NSString).deletingLastPathComponent
            guard up != root, !up.isEmpty else { return "" }
            root = up
        }
        return root == cwd ? "" : String(cwd.dropFirst(root.count + 1)) + "/"
    }

    /// The hashes `git commit` prints: "[main 03514bf8] Subject", "[main (root-commit) 03514bf] …", "[detached HEAD 03514bf] …".
    static func reported(in output: String) -> [String] {
        output.matches(of: #/(?m)^\[[^\]\n]* ([0-9a-f]{7,40})\] /#).map { String($0.1) }
    }
}
