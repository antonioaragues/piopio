#if os(macOS) // Only the Mac app has this; the phone (docs/spec/57) builds without it.
import Foundation

/// Where your code is (docs/spec/54 §5): git repos directly inside the usual code folders (all of them, merged, newest
/// first) and the folders the pi CLI has sessions for (`~/.pi/agent/sessions/<dir>/*.jsonl`, whose first line names its
/// cwd). Read on the Mac only: folder names, dates and that first line, never a file's contents.
/// Used by onboarding's Connect screen, the Build empty state and the recent folders in Home and the sidebar.
public enum CodeFolders {
    /// The folders in your home that usually hold code, in the order they're looked at.
    public static let usual = ["Proyectos", "Projects", "Developer", "Code", "code", "src", "dev", "repos"]

    public struct Folder: Hashable, Sendable, Identifiable {
        public let url: URL
        /// The latest change seen: the folder's own date or its git index's, whichever is newer.
        public let modified: Date
        /// A git repository (has `.git`).
        public let git: Bool
        /// The pi CLI has sessions here.
        public let usedWithPi: Bool
        /// The app that has it as a project (T3 Code, Orca).
        public var app: String?
        public var id: String { url.path }
        public init(url: URL, modified: Date, git: Bool, usedWithPi: Bool, app: String? = nil) { self.url = url; self.modified = modified; self.git = git; self.usedWithPi = usedWithPi; self.app = app }
    }

    public struct Scan: Sendable {
        /// Repos and pi's folders, each once, newest first, at most the limit asked for.
        public var folders: [Folder]
        /// The usual folders that had a repo ("~/Code"), in `usual` order.
        public var places: [String]
        /// Every folder pi has sessions for, and how many sessions in all (Build's "Import N sessions from ~/.pi").
        public var piFolders: [URL]
        public var piSessions: Int
    }

    public static func scan(home: URL = FileManager.default.homeDirectoryForCurrentUser, limit: Int = 12, fileManager fm: FileManager = .default) -> Scan {
        let (piFolders, piSessions) = piSessionFolders(home: home, fileManager: fm)
        let piPaths = Set(piFolders.map(\.standardizedFileURL.path))
        var seenPlaces: [NSObjectProtocol] = []
        var seen = Set<String>()
        var places: [String] = []
        var folders: [Folder] = []
        for name in usual {
            let dir = home.appendingPathComponent(name)
            // ~/Code and ~/code are one folder on a case-insensitive disk: look at it once.
            guard let identity = (try? dir.resourceValues(forKeys: [.fileResourceIdentifierKey]))?.fileResourceIdentifier,
                  !seenPlaces.contains(where: { $0.isEqual(identity) }) else { continue }
            seenPlaces.append(identity)
            guard let kids = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey], options: .skipsHiddenFiles) else { continue }
            let repos = kids.filter { fm.fileExists(atPath: $0.appendingPathComponent(".git").path) }
            guard !repos.isEmpty else { continue }
            places.append("~/" + name)
            for url in repos where seen.insert(url.standardizedFileURL.path).inserted {
                folders.append(Folder(url: url, modified: modified(url, fileManager: fm), git: true, usedWithPi: piPaths.contains(url.standardizedFileURL.path)))
            }
        }
        for url in piFolders where seen.insert(url.standardizedFileURL.path).inserted {
            folders.append(Folder(url: url, modified: modified(url, fileManager: fm), git: fm.fileExists(atPath: url.appendingPathComponent(".git").path), usedWithPi: true))
        }
        folders.sort { $0.modified > $1.modified }
        return Scan(folders: Array(folders.prefix(limit)), places: places, piFolders: piFolders, piSessions: piSessions)
    }

    /// The folders found with other apps' projects in: one that's in both says whose it is. Newest first.
    public static func adding(_ projects: [(path: String, app: String)], to folders: [Folder], fileManager fm: FileManager = .default) -> [Folder] {
        var all = folders
        for project in projects {
            let url = URL(fileURLWithPath: project.path)
            if let i = all.firstIndex(where: { $0.url.standardizedFileURL.path == url.standardizedFileURL.path }) {
                if all[i].app == nil { all[i].app = project.app }
            } else {
                all.append(Folder(url: url, modified: modified(url, fileManager: fm), git: fm.fileExists(atPath: url.appendingPathComponent(".git").path), usedWithPi: false, app: project.app))
            }
        }
        return all.sorted { $0.modified > $1.modified }
    }

    /// The folders onboarding ticks at first (54 OB4): up to `recent` changed in the last `days`, plus every one used with pi.
    public static func ticked(_ folders: [Folder], now: Date = Date(), recent: Int = 4, days: Int = 30) -> Set<String> {
        let since = now.addingTimeInterval(-Double(days) * 86_400)
        let fresh = folders.filter { $0.modified >= since }.sorted { $0.modified > $1.modified }.prefix(recent)
        return Set(fresh.map(\.id)).union(folders.filter(\.usedWithPi).map(\.id))
    }

    private static func modified(_ url: URL, fileManager fm: FileManager) -> Date {
        let date = { (u: URL) in (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
        return max(date(url), date(url.appendingPathComponent(".git/index")))
    }

    private static func piSessionFolders(home: URL, fileManager fm: FileManager) -> ([URL], Int) {
        var folders: [URL] = [], count = 0
        let sessions = home.appendingPathComponent(".pi/agent/sessions")
        for dir in (try? fm.contentsOfDirectory(at: sessions, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? [] {
            let files = ((try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension == "jsonl" }
            guard let first = files.first, let handle = try? FileHandle(forReadingFrom: first) else { continue }
            let head = (try? handle.read(upToCount: 4096)) ?? Data()
            try? handle.close()
            let line = head.split(separator: UInt8(ascii: "\n")).first.map { Data($0) } ?? head
            guard let json = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let cwd = json["cwd"] as? String,
                  fm.fileExists(atPath: cwd) else { continue }
            folders.append(URL(fileURLWithPath: cwd))
            count += files.count
        }
        return (folders, count)
    }
}
#endif
