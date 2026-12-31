import Foundation
import PiopioKit

/// The project's side of the transcriber's words (docs/spec/42 §5): its top-level names, then file names a few levels
/// down, and every file it walked for spoken file names ("sessions punto ts"). Read once per conversation, off the main
/// thread, never past a few thousand files.
enum DictationVocabulary {
    static func files(in cwd: String, depth: Int = 4, limit: Int = 4000) -> (names: [String], files: [String]) {
        let root = URL(fileURLWithPath: cwd)
        let fm = FileManager.default
        let top = DictationText.projectNames((try? fm.contentsOfDirectory(atPath: cwd)) ?? [])
        let skip: Set<String> = ["node_modules", "build", "dist", "target", "Pods", "DerivedData", "vendor", "out", ".build"]
        var files: [String] = []
        var names = top
        guard let walk = fm.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles, .skipsPackageDescendants])
        else { return (top, []) }
        for case let url as URL in walk {
            if walk.level > depth { walk.skipDescendants(); continue }
            let name = url.lastPathComponent
            if (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
                if skip.contains(name) { walk.skipDescendants() }
                continue
            }
            files.append(String(url.path.dropFirst(root.path.count + 1)))
            if walk.level <= 3, names.count < 200 { names.append(name) }
            if files.count >= limit { break }
        }
        return (names, files)
    }
}
