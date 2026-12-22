#if os(macOS) // Only the Mac app has this; the phone (docs/spec/57) builds without it.
import AppleArchive
import CryptoKit
import Foundation
import System

/// A verified archive of Piopio's data folder, encrypted with a password you choose (re-audit 2026-11-25: it was a
/// plain folder anyone with the file could read). The caller must stop the engine before creating or restoring one.
/// External project folders and Keychain secrets are never copied or overwritten.
///
/// On disk it's one file in Apple Encrypted Archive format (`aea`: scrypt from the password, AES-CTR and HMAC),
/// holding the folder this builds: `manifest.json` with a SHA-256 of every file, `data/`, `preferences.plist`. Nothing
/// of it can be read without the password, not even the file names (agents, projects, conversation ids). A backup made
/// before 2026-11-29 is that folder unencrypted; it still restores.
public enum BackupArchive {
    /// The shortest password a backup takes.
    public static let minimumPassword = 8
    public struct Manifest: Codable, Sendable {
        public let version: Int
        public let createdAt: Date
        public let originalHome: String
        public var files: [String: String]
        public var relocated: [String: String]
    }
    public enum Failure: LocalizedError {
        case invalid(String)
        case wrongPassword
        public var errorDescription: String? {
            switch self {
            case .invalid(let message): message
            case .wrongPassword: "That password doesn't open this backup, or the backup is damaged."
            }
        }
    }
    private static var fm: FileManager { FileManager() }

    // MARK: What a restore takes (security audit 2026-12-11, M-4)

    /// The most a backup may unpack to, and the most entries it may hold: checked entry by entry as it's decrypted,
    /// before each is written, so a crafted file can't fill the disk or plant a link before `inspect` sees it.
    public static let maxRestoreBytes: UInt64 = 64 * 1024 * 1024 * 1024
    public static let maxRestoreEntries = 1_000_000
    /// Preferences a restore never takes, though Piopio wrote them: the engine Piopio runs (a dev setting).
    static let neverRestored: Set<String> = ["customEnginePath"]

    /// Of a backup's preferences, the ones a restore puts back: Piopio's own (their keys start with a lowercase letter;
    /// AppKit's, Sparkle's `SU…` and WebKit's start with a capital or are reverse-DNS), never `neverRestored`, and
    /// only property-list values. A backup is a file someone may hand you: its preferences can't point Piopio at
    /// another engine or update feed. The app's test checks every key it uses passes.
    public static func restorablePreferences(_ values: [String: Any]) -> [String: Any] {
        values.filter { key, value in isPiopioPreference(key) && PropertyListSerialization.propertyList(value, isValidFor: .binary) }
    }

    public static func isPiopioPreference(_ key: String) -> Bool {
        guard let first = key.unicodeScalars.first, ("a"..."z").contains(first) else { return false }
        return !neverRestored.contains(key) && !key.hasPrefix("com.") && !key.hasPrefix("org.")
    }

    /// Counts what an extraction writes and turns away what a backup never holds: anything but files and folders
    /// (links, devices, pipes), a path out of the folder, too much.
    final class ExtractionCheck: @unchecked Sendable {
        private(set) var refused: String?
        private var bytes: UInt64 = 0
        private var entries = 0
        private let typeKey = ArchiveHeader.FieldKey("TYP")
        private let dataKey = ArchiveHeader.FieldKey("DAT")

        func admit(_ header: ArchiveHeader, path: FilePath) -> Bool {
            entries += 1
            let type: UInt32? = if case .uint(_, let value)? = header.field(forKey: typeKey) { UInt32(truncatingIfNeeded: value) } else { nil }
            if case .blob(_, let size, _)? = header.field(forKey: dataKey) { bytes += size }
            if type != ArchiveHeader.EntryType.regularFile.rawValue && type != ArchiveHeader.EntryType.directory.rawValue {
                refused = "This backup holds something other than files and folders (\(path.string)), which Piopio's backups never do."
            } else if path.isAbsolute || path.components.contains(where: { $0.kind == .parentDirectory }) {
                refused = "This backup holds a path outside its folder (\(path.string))."
            } else if entries > BackupArchive.maxRestoreEntries || bytes > BackupArchive.maxRestoreBytes {
                refused = "This backup is larger than any Piopio makes."
            }
            return refused == nil
        }
    }
    /// Never copied: what the engine makes again (its token, socket and lock, logs, the search index), the key that
    /// signs webhook trigger URLs (whoever has it can fire your automations: a restore makes a new one, so those URLs
    /// change), and the engine's list of what a backup leaves out (applied below, not kept).
    private static let excluded: Set<String> = ["engine.sock", "engine.token", "engine.lock", "logs", "search.db", "search.db-wal", "search.db-shm", "hooks.key", exclusionsFile]
    /// Written by the engine with its catalog (Sessions.saveBackupExclusions): temporary chats, meant to be gone in a
    /// day (docs/spec/14 M4). Their catalog entries are left out of the backup, and every file the engine would delete
    /// with them. The engine decides what's theirs, so this file and the engine's delete can't disagree.
    static let exclusionsFile = "backup-exclude.json"
    struct Exclusions: Decodable { var conversations: [String]; var paths: [String] }
    private static func exclusions(_ home: URL) throws -> Exclusions {
        let file = home.appending(path: exclusionsFile)
        guard fm.fileExists(atPath: file.path) else { return Exclusions(conversations: [], paths: []) }
        // Unreadable, it fails the backup rather than keeping what the user was told would be gone.
        do { return try JSONDecoder().decode(Exclusions.self, from: Data(contentsOf: file)) } catch { throw Failure.invalid("Piopio's list of what a backup leaves out can't be read (\(exclusionsFile)). Open Piopio once to write it again, then back up.") }
    }
    private static func entryId(_ entry: [String: Any]) -> String? { (entry["ref"] as? [String: Any])?["id"] as? String }
    private static func directory(_ url: URL) throws {
        try fm.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    }
    private static func inside(_ url: URL, _ root: URL) -> Bool {
        let p = url.standardizedFileURL.path, r = root.standardizedFileURL.path
        return p == r || p.hasPrefix(r + "/")
    }
    /// Not there, as opposed to there and out of reach (`fileExists` says no to both).
    private static func isMissing(_ path: String) -> Bool {
        var info = stat()
        return lstat(path, &info) != 0 && errno == ENOENT
    }
    private static func checkStopped(_ home: URL) throws {
        guard !fm.fileExists(atPath: home.appending(path: "engine.sock").path) else { throw Failure.invalid("Stop the engine before working with a backup.") }
    }
    private static func copyTree(_ source: URL, _ target: URL, top: Bool = false) throws {
        let values = try source.resourceValues(forKeys: [.isSymbolicLinkKey, .isDirectoryKey, .isRegularFileKey])
        guard values.isSymbolicLink != true else { throw Failure.invalid("Backup contains a symbolic link: \(source.lastPathComponent). Copy its target into Piopio first.") }
        if values.isDirectory == true {
            try directory(target)
            for child in try fm.contentsOfDirectory(at: source, includingPropertiesForKeys: nil) {
                if top && excluded.contains(child.lastPathComponent) { continue }
                try copyTree(child, target.appending(path: child.lastPathComponent))
            }
        } else if values.isRegularFile == true {
            try directory(target.deletingLastPathComponent())
            try fm.copyItem(at: source, to: target)
            try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: target.path)
        } else { throw Failure.invalid("Unsupported file in backup: \(source.lastPathComponent)") }
    }
    private static func relativePath(_ file: URL, in root: URL) -> String {
        let base = root.resolvingSymlinksInPath().standardizedFileURL.path
        let path = file.resolvingSymlinksInPath().standardizedFileURL.path
        return String(path.dropFirst(base.count + 1))
    }
    private static func regularFiles(_ root: URL) throws -> [URL] {
        guard let walker = fm.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey]) else { return [] }
        var result: [URL] = []
        for case let file as URL in walker {
            let v = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
            guard v.isSymbolicLink != true else { throw Failure.invalid("Symbolic links are not allowed in backup archives.") }
            if v.isRegularFile == true { result.append(file) }
        }
        return result
    }
    private static func digest(_ file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hash = SHA256()
        while let data = try handle.read(upToCount: 1024 * 1024), !data.isEmpty { hash.update(data: data) }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }
    /// Writes the encrypted backup to `target`, then opens it again with the password and verifies every file.
    @discardableResult public static func create(home: URL, at target: URL, password: String, preferences: Data? = nil) throws -> Manifest {
        guard password.count >= minimumPassword else { throw Failure.invalid("Choose a password of at least \(minimumPassword) characters.") }
        try checkStopped(home)
        guard !inside(target.resolvingSymlinksInPath(), home.resolvingSymlinksInPath()), !fm.fileExists(atPath: target.path) else { throw Failure.invalid("Choose a new backup file outside Piopio's data folder.") }
        let stage = target.deletingLastPathComponent().appending(path: ".piopio-backup-\(UUID().uuidString)")
        defer { try? fm.removeItem(at: stage) }
        try directory(stage)
        let data = stage.appending(path: "data")
        let leftOut = try exclusions(home)
        try copyTree(home, data, top: true)
        for path in leftOut.paths {
            let file = URL(fileURLWithPath: path)
            guard inside(file, home) else { continue }
            let relative = String(file.standardizedFileURL.path.dropFirst(home.standardizedFileURL.path.count + 1))
            let staged = data.appending(path: relative)
            if fm.fileExists(atPath: staged.path) { try fm.removeItem(at: staged) }
        }
        var manifest = Manifest(version: 1, createdAt: .now, originalHome: home.path, files: [:], relocated: [:])
        let catalog = home.appending(path: "sessions.json")
        if fm.fileExists(atPath: catalog.path) {
            let all = try JSONSerialization.jsonObject(with: Data(contentsOf: catalog)) as? [[String: Any]] ?? []
            let gone = Set(leftOut.conversations)
            var entries = all.filter { entryId($0).map { !gone.contains($0) } ?? true }
            var changed = entries.count != all.count
            for (index, entry) in entries.enumerated() {
                for key in ["agentFolder", "sessionFile", "file"] {
                    guard let path = entry[key] as? String else { continue }
                    let source = URL(fileURLWithPath: path)
                    guard !inside(source, home) else { continue }
                    // A conversation nobody has written in names its file before it's made: it comes back without one,
                    // so its first message makes it. One found on disk (`onDisk`) and deleted since keeps the name,
                    // which is how the engine takes it off the list.
                    if key == "sessionFile", isMissing(path) {
                        if entry["onDisk"] as? Bool != true { entries[index][key] = nil; changed = true }
                        continue
                    }
                    let relative = "recovered/\(index)/\(key)/\(source.lastPathComponent)"
                    let destination = data.appending(path: relative)
                    if key == "sessionFile" {
                        // A CLI may also write this file. Never archive an incomplete JSONL record.
                        let bytes = try Data(contentsOf: source)
                        for line in bytes.split(separator: 10) where !line.isEmpty { _ = try JSONSerialization.jsonObject(with: Data(line)) }
                        try directory(destination.deletingLastPathComponent())
                        try bytes.write(to: destination, options: .atomic)
                    } else {
                        try copyTree(source, destination)
                        if key == "file" {
                            for suffix in ["-wal", "-shm"] where fm.fileExists(atPath: path + suffix) {
                                try copyTree(URL(fileURLWithPath: path + suffix), URL(fileURLWithPath: destination.path + suffix))
                            }
                        }
                    }
                    manifest.relocated[path] = relative
                }
            }
            if changed {
                try JSONSerialization.data(withJSONObject: entries, options: [.prettyPrinted, .sortedKeys]).write(to: data.appending(path: "sessions.json"), options: .atomic)
            }
        }
        if let preferences { try preferences.write(to: stage.appending(path: "preferences.plist"), options: .atomic) }
        for file in try regularFiles(stage) {
            let relative = relativePath(file, in: stage)
            manifest.files[relative] = try digest(file)
        }
        try JSONEncoder().encode(manifest).write(to: stage.appending(path: "manifest.json"), options: .atomic)
        let sealing = target.deletingLastPathComponent().appending(path: ".piopio-backup-\(UUID().uuidString).aea")
        defer { try? fm.removeItem(at: sealing) }
        try seal(stage, into: sealing, password: password)
        let opened = try open(sealing, password: password)
        defer { opened.close() }
        _ = try inspect(opened.folder)
        try fm.moveItem(at: sealing, to: target)
        return manifest
    }

    /// Whether `archive` is an encrypted backup (one file), not a folder from before 2026-11-29.
    public static func isEncrypted(_ archive: URL) -> Bool {
        var folder: ObjCBool = false
        return fm.fileExists(atPath: archive.path, isDirectory: &folder) && !folder.boolValue
    }

    /// A backup's folder, to inspect and restore from: decrypted into a temporary folder (gone with `close()`), or the
    /// folder itself for an unencrypted one.
    public struct Opened: Sendable {
        public let folder: URL
        let temporary: Bool
        public func close() { if temporary { try? FileManager().removeItem(at: folder) } }
    }

    public static func open(_ archive: URL, password: String?) throws -> Opened {
        guard isEncrypted(archive) else { return Opened(folder: archive, temporary: false) }
        guard let password, !password.isEmpty else { throw Failure.wrongPassword }
        let folder = fm.temporaryDirectory.appending(path: "piopio-backup-\(UUID().uuidString)")
        try fm.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        do {
            try unseal(archive, into: folder, password: password)
            return Opened(folder: folder, temporary: true)
        } catch {
            try? fm.removeItem(at: folder)
            throw error
        }
    }

    // MARK: Apple Encrypted Archive

    /// What each entry keeps: its type, path, link, contents, mode, flags and times (not its owner).
    private static var fields: ArchiveHeader.FieldKeySet { ArchiveHeader.FieldKeySet("TYP,PAT,LNK,DEV,DAT,MOD,FLG,MTM,BTM,CTM")! }

    static func seal(_ folder: URL, into file: URL, password: String) throws {
        let context = ArchiveEncryptionContext(profile: .hkdf_sha256_aesctr_hmac__scrypt__none, compressionAlgorithm: .lzfse)
        try context.setPassword(password)
        guard let output = ArchiveByteStream.fileStream(path: FilePath(file.path), mode: .writeOnly, options: [.create, .truncate], permissions: FilePermissions(rawValue: 0o600)),
              let encrypted = ArchiveByteStream.encryptionStream(writingTo: output, encryptionContext: context),
              let encoder = ArchiveStream.encodeStream(writingTo: encrypted)
        else { throw Failure.invalid("Couldn't write the backup.") }
        do {
            try encoder.writeDirectoryContents(archiveFrom: FilePath(folder.path), keySet: fields)
            try encoder.close()
            try encrypted.close()
            try output.close()
        } catch {
            try? encoder.close(); try? encrypted.close(); try? output.close()
            throw error
        }
    }

    private static func unseal(_ file: URL, into folder: URL, password: String) throws {
        guard let input = ArchiveByteStream.fileStream(path: FilePath(file.path), mode: .readOnly, options: [], permissions: FilePermissions(rawValue: 0o600)) else { throw Failure.invalid("Couldn't read the backup.") }
        defer { try? input.close() }
        guard let context = ArchiveEncryptionContext(from: input) else { throw Failure.invalid("This file isn't a Piopio backup.") }
        do { try context.setPassword(password) } catch { throw Failure.wrongPassword }
        guard let decrypted = ArchiveByteStream.decryptionStream(readingFrom: input, encryptionContext: context) else { throw Failure.wrongPassword }
        defer { try? decrypted.close() }
        // Each entry is checked before it's written (M-4): `inspect` comes after, and by then a link would be there.
        let check = ExtractionCheck()
        let filter: ArchiveHeader.EntryFilter = { message, path, data in
            guard message == .extractBegin, case .header(let header)? = data else { return .ok }
            return check.admit(header, path: path) ? .ok : .cancel
        }
        guard let decoder = ArchiveStream.decodeStream(readingFrom: decrypted),
              let extractor = ArchiveStream.extractStream(extractingTo: FilePath(folder.path), selectUsing: filter, flags: [.ignoreOperationNotPermitted])
        else { throw Failure.wrongPassword }
        defer { try? decoder.close(); try? extractor.close() }
        do { _ = try ArchiveStream.process(readingFrom: decoder, writingTo: extractor) } catch {
            if let refused = check.refused { throw Failure.invalid(refused) }
            throw Failure.wrongPassword
        }
        if let refused = check.refused { throw Failure.invalid(refused) }
    }
    public static func inspect(_ archive: URL) throws -> Manifest {
        let manifest = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: archive.appending(path: "manifest.json")))
        guard manifest.version == 1 else { throw Failure.invalid("This backup version is not supported.") }
        let files = try regularFiles(archive)
        let actual = Set(files.map { relativePath($0, in: archive) }.filter { $0 != "manifest.json" })
        guard actual == Set(manifest.files.keys), manifest.files.keys.contains("data/sessions.json") || !manifest.files.isEmpty else { throw Failure.invalid("The backup is incomplete or contains unexpected files. Missing: \(Set(manifest.files.keys).subtracting(actual).sorted()); unexpected: \(actual.subtracting(manifest.files.keys).sorted())") }
        for (relative, checksum) in manifest.files {
            let file = archive.appending(path: relative)
            guard !relative.hasPrefix("/"), inside(file, archive), try digest(file) == checksum else { throw Failure.invalid("Backup verification failed for \(relative).") }
        }
        for relative in manifest.relocated.values {
            guard !relative.hasPrefix("/"), inside(archive.appending(path: "data").appending(path: relative), archive.appending(path: "data")) else { throw Failure.invalid("Invalid relocated file path.") }
        }
        return manifest
    }
    /// Restores into a new folder. The app swaps it into place only after verification succeeds.
    public static func restore(_ archive: URL, to target: URL) throws {
        let manifest = try inspect(archive)
        guard !fm.fileExists(atPath: target.path), !inside(target, archive) else { throw Failure.invalid("Restore needs a new folder outside the backup.") }
        do {
            try copyTree(archive.appending(path: "data"), target)
            func relocated(_ string: String) -> String {
                if let relative = manifest.relocated[string] { return target.appending(path: relative).path }
                if string == manifest.originalHome { return target.path }
                if string.hasPrefix(manifest.originalHome + "/") { return target.path + string.dropFirst(manifest.originalHome.count) }
                return string
            }
            func remap(_ object: Any) -> Any {
                if let dict = object as? [String: Any] { return dict.mapValues { remap($0) } }
                if let array = object as? [Any] { return array.map { remap($0) } }
                if let string = object as? String { return relocated(string) }
                return object
            }
            for name in ["sessions.json", "projects.json"] {
                let file = target.appending(path: name)
                if fm.fileExists(atPath: file.path) {
                    let object = try JSONSerialization.jsonObject(with: Data(contentsOf: file))
                    var mapped = remap(object)
                    if name == "sessions.json", var entries = mapped as? [[String: Any]], let originals = object as? [[String: Any]] {
                        for index in entries.indices {
                            if let original = originals[index]["sessionFile"] as? String, manifest.relocated[original] != nil {
                                entries[index]["restoredFromSessionFile"] = originals[index]["restoredFromSessionFile"] ?? original
                            }
                        }
                        mapped = entries
                    }
                    try JSONSerialization.data(withJSONObject: mapped, options: [.prettyPrinted, .sortedKeys]).write(to: file, options: .atomic)
                }
            }
        } catch { try? fm.removeItem(at: target); throw error }
    }
    /// Rebase the staged catalog after moving a verified restore to its final home.
    public static func rebase(home: URL, from old: URL) throws {
        for name in ["sessions.json", "projects.json"] {
            let file = home.appending(path: name)
            guard fm.fileExists(atPath: file.path) else { continue }
            let text = try String(contentsOf: file, encoding: .utf8)
            // JSON serialization escapes slashes on some OS releases; normalize through an object first.
            let object = try JSONSerialization.jsonObject(with: Data(text.utf8))
            func visit(_ value: Any) -> Any {
                if let d = value as? [String: Any] { return d.mapValues { visit($0) } }
                if let a = value as? [Any] { return a.map { visit($0) } }
                if let s = value as? String, s == old.path || s.hasPrefix(old.path + "/") { return home.path + s.dropFirst(old.path.count) }
                return value
            }
            try JSONSerialization.data(withJSONObject: visit(object), options: [.prettyPrinted, .sortedKeys]).write(to: file, options: .atomic)
        }
    }
}
#endif
