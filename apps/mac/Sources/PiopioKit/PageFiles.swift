#if os(macOS) // Only the Mac app has this; the phone (docs/spec/57) builds without it.
import Foundation

/// What an HTML file drawn as a page (the file viewer's `HTMLFile`) may reach on disk: the folder it may read, and of
/// the files the page names (its CSS, scripts and images), the ones the viewer watches to reload it. The page is
/// whatever the agent or a download wrote, so the names are its own say: only files in that folder count, and only so
/// many, or a page naming every file on the Mac would have each one watched (security audit 2026-12-11, M-3).
public enum PageFiles {
    /// The most files watched for one page.
    public static let maxWatched = 50

    /// The folder the page may read: its own, unless that's a home folder or above (a page in ~/Downloads may read
    /// ~/Downloads, never all of ~), where it gets only itself. `file` resolved (symlinks).
    public static func readable(for file: URL, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> URL {
        let folder = file.deletingLastPathComponent()
        if folder.pathComponents.count <= home.resolvingSymlinksInPath().pathComponents.count { return file }
        return folder
    }

    /// Whether `url` is a file the page at `page` may load or go to: the page itself, or a file in its readable folder.
    public static func allows(_ url: URL, page: URL, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> Bool {
        guard url.isFileURL else { return false }
        let root = readable(for: page, home: home).standardizedFileURL.resolvingSymlinksInPath()
        let target = url.standardizedFileURL.resolvingSymlinksInPath()
        if target.path == root.path { return true }
        return target.path.hasPrefix(root.path.hasSuffix("/") ? root.path : root.path + "/")
    }

    /// Of `urls` the page named, the files to watch: in its folder, once each, at most `maxWatched`.
    public static func watchable(_ urls: [URL], page: URL, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> [URL] {
        var seen = Set<String>()
        var out: [URL] = []
        for url in urls where allows(url, page: page, home: home) {
            let clean = url.standardizedFileURL
            guard seen.insert(clean.path).inserted else { continue }
            out.append(clean)
            if out.count == maxWatched { break }
        }
        return out
    }
}
#endif
