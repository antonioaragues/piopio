import Foundation
import Testing
@testable import PiopioKit

private let password = "correct horse battery"

@Test func backupRestoresExternalAgentAndSessionWithoutTouchingOriginals() throws {
    let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let source = root.appending(path: "source"), agent = root.appending(path: "external-agent")
    try FileManager.default.createDirectory(at: source, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: agent, withIntermediateDirectories: true)
    try Data("persona".utf8).write(to: agent.appending(path: "instructions.md"))
    let session = root.appending(path: "external.jsonl")
    try Data("{\"id\":\"one\"}\n".utf8).write(to: session)
    let entries: [[String: Any]] = [["ref": ["kind": "agent", "id": "a"], "agentFolder": agent.path, "file": source.appending(path: "a.sqlite").path], ["ref": ["kind": "build", "id": "b"], "sessionFile": session.path, "cwd": "/external/project"]]
    try JSONSerialization.data(withJSONObject: entries).write(to: source.appending(path: "sessions.json"))
    try Data("database".utf8).write(to: source.appending(path: "a.sqlite"))
    try Data("secret".utf8).write(to: source.appending(path: "engine.token"))
    let archive = root.appending(path: "backup.piopiobackup"), restored = root.appending(path: "restored")
    let manifest = try BackupArchive.create(home: source, at: archive, password: password)
    #expect(manifest.relocated.count == 2)
    let opened = try BackupArchive.open(archive, password: password)
    defer { opened.close() }
    #expect(!FileManager.default.fileExists(atPath: opened.folder.appending(path: "data/engine.token").path))
    try BackupArchive.restore(opened.folder, to: restored)
    let catalog = try JSONSerialization.jsonObject(with: Data(contentsOf: restored.appending(path: "sessions.json"))) as! [[String: Any]]
    #expect((catalog[0]["agentFolder"] as? String)?.hasPrefix(restored.path) == true)
    #expect(catalog[1]["cwd"] as? String == "/external/project")
    #expect(try String(contentsOf: agent.appending(path: "instructions.md"), encoding: .utf8) == "persona")
    try Data("tampered".utf8).write(to: opened.folder.appending(path: "data/a.sqlite"))
    #expect(throws: (any Error).self) { try BackupArchive.inspect(opened.folder) }
    #expect(throws: (any Error).self) { try BackupArchive.restore(opened.folder, to: root.appending(path: "bad")) }
    #expect(!FileManager.default.fileExists(atPath: root.appending(path: "bad").path))
}

// A Build conversation nobody has written in names a file that isn't made yet, outside Piopio's folder: one of them made
// every backup fail.
@Test func backupDoesWithoutTheFileOfAnUnsentConversation() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let home = root.appending(path: "home"), sessions = root.appending(path: "pi-sessions")
    try fm.createDirectory(at: home, withIntermediateDirectories: true)
    try fm.createDirectory(at: sessions, withIntermediateDirectories: true)
    let written = sessions.appending(path: "written.jsonl"), unsent = sessions.appending(path: "unsent.jsonl"), deleted = sessions.appending(path: "deleted.jsonl")
    try Data("{\"id\":\"one\"}\n".utf8).write(to: written)
    let entries: [[String: Any]] = [
        ["ref": ["kind": "build", "id": "unsent"], "title": "New", "sessionFile": unsent.path, "cwd": "/external/project"],
        ["ref": ["kind": "build", "id": "deleted"], "onDisk": true, "sessionFile": deleted.path, "cwd": "/external/project"],
        ["ref": ["kind": "build", "id": "written"], "sessionFile": written.path, "cwd": "/external/project"],
    ]
    try JSONSerialization.data(withJSONObject: entries).write(to: home.appending(path: "sessions.json"))
    let archive = root.appending(path: "b.piopiobackup"), restored = root.appending(path: "restored")
    let manifest = try BackupArchive.create(home: home, at: archive, password: password)
    #expect(Array(manifest.relocated.keys) == [written.path])
    let opened = try BackupArchive.open(archive, password: password)
    defer { opened.close() }
    try BackupArchive.restore(opened.folder, to: restored)
    let catalog = try JSONSerialization.jsonObject(with: Data(contentsOf: restored.appending(path: "sessions.json"))) as! [[String: Any]]
    #expect(catalog.count == 3)
    // It comes back empty and without the old Mac's path, so its first message makes a new file.
    #expect(catalog[0]["title"] as? String == "New")
    #expect(catalog[0]["sessionFile"] == nil)
    // One the CLI deleted keeps its path: that's how the engine knows to take it off the list.
    #expect(catalog[1]["sessionFile"] as? String == deleted.path)
    let file = try #require(catalog[2]["sessionFile"] as? String)
    #expect(file.hasPrefix(restored.path) && fm.fileExists(atPath: file))
    // A file that's there and can't be read still fails the backup, rather than leaving a conversation out.
    try fm.setAttributes([.posixPermissions: 0], ofItemAtPath: written.path)
    #expect(throws: (any Error).self) { try BackupArchive.create(home: home, at: root.appending(path: "c.piopiobackup"), password: password) }
    try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: written.path)
    try fm.setAttributes([.posixPermissions: 0], ofItemAtPath: sessions.path)
    defer { try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: sessions.path) }
    #expect(throws: (any Error).self) { try BackupArchive.create(home: home, at: root.appending(path: "d.piopiobackup"), password: password) }
}

@Test func backupRefusesLiveEngineAndSymbolicLinks() throws {
    let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    try Data().write(to: root.appending(path: "engine.sock"))
    #expect(throws: (any Error).self) { try BackupArchive.create(home: root, at: root.appendingPathExtension("backup"), password: password) }
    try FileManager.default.removeItem(at: root.appending(path: "engine.sock"))
    try FileManager.default.createSymbolicLink(atPath: root.appending(path: "link").path, withDestinationPath: "/etc/passwd")
    #expect(throws: (any Error).self) { try BackupArchive.create(home: root, at: root.appendingPathExtension("backup"), password: password) }
}

// Re-audit 2026-11-25: temporary chats (meant to be gone in a day) and the webhook signing key were copied into backups.
@Test func backupLeavesOutTemporaryChatsAndTheWebhookKey() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let home = root.appending(path: "home")
    let chats = home.appending(path: "chats"), scratch = home.appending(path: "scratch/t1"), attachments = home.appending(path: "attachments/t1")
    for dir in [chats, scratch, attachments, home.appending(path: "scratch/k1")] { try fm.createDirectory(at: dir, withIntermediateDirectories: true) }
    try Data("{\"id\":\"t\"}\n".utf8).write(to: chats.appending(path: "t1.jsonl"))
    try Data("{\"id\":\"k\"}\n".utf8).write(to: chats.appending(path: "k1.jsonl"))
    try Data("plan".utf8).write(to: scratch.appending(path: "notes.md"))
    try Data("photo".utf8).write(to: attachments.appending(path: "a.png"))
    try Data("key".utf8).write(to: home.appending(path: "hooks.key"))
    let entries: [[String: Any]] = [
        ["ref": ["kind": "thread", "id": "t1"], "title": "My medical results", "temporary": ["expiresAt": "2026-11-26T00:00:00Z"], "sessionFile": chats.appending(path: "t1.jsonl").path, "cwd": scratch.path],
        ["ref": ["kind": "thread", "id": "k1"], "title": "Kitchen", "sessionFile": chats.appending(path: "k1.jsonl").path, "cwd": home.appending(path: "scratch/k1").path],
    ]
    try JSONSerialization.data(withJSONObject: entries).write(to: home.appending(path: "sessions.json"))
    let paths = [chats.appending(path: "t1.jsonl").path, scratch.path, attachments.path, home.appending(path: "chats/t1.jsonl-wal").path]
    try JSONSerialization.data(withJSONObject: ["conversations": ["t1"], "paths": paths]).write(to: home.appending(path: "backup-exclude.json"))

    let archive = root.appending(path: "b.piopiobackup")
    try BackupArchive.create(home: home, at: archive, password: password)
    let opened = try BackupArchive.open(archive, password: password)
    defer { opened.close() }
    let data = opened.folder.appending(path: "data")
    for gone in ["chats/t1.jsonl", "scratch/t1", "attachments/t1", "hooks.key", "backup-exclude.json"] {
        #expect(!fm.fileExists(atPath: data.appending(path: gone).path), "\(gone) is in the backup")
    }
    #expect(fm.fileExists(atPath: data.appending(path: "chats/k1.jsonl").path))
    let catalog = try JSONSerialization.jsonObject(with: Data(contentsOf: data.appending(path: "sessions.json"))) as! [[String: Any]]
    #expect(catalog.compactMap { ($0["ref"] as? [String: Any])?["id"] as? String } == ["k1"])
    #expect(!String(decoding: try Data(contentsOf: data.appending(path: "sessions.json")), as: UTF8.self).contains("medical"))
    // The backup still verifies and restores.
    try BackupArchive.restore(opened.folder, to: root.appending(path: "restored"))

    // An unreadable list fails the backup instead of keeping what was meant to go.
    try Data("{".utf8).write(to: home.appending(path: "backup-exclude.json"))
    #expect(throws: (any Error).self) { try BackupArchive.create(home: home, at: root.appending(path: "c.piopiobackup"), password: password) }
}

// Re-audit 2026-11-25 §5.2: a backup was a plain folder; anyone with it could read your conversations and memory.
@Test func aBackupIsOneFileOnlyItsPasswordOpens() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let home = root.appending(path: "home")
    try fm.createDirectory(at: home.appending(path: "agents/maria-s-taxes"), withIntermediateDirectories: true)
    try Data("Maria's tax return is due in April".utf8).write(to: home.appending(path: "agents/maria-s-taxes/memory.md"))
    try JSONSerialization.data(withJSONObject: [["ref": ["kind": "thread", "id": "thr_secret"], "title": "Divorce lawyer"]]).write(to: home.appending(path: "sessions.json"))
    let archive = root.appending(path: "b.piopiobackup")
    try BackupArchive.create(home: home, at: archive, password: password)

    #expect(BackupArchive.isEncrypted(archive))
    let bytes = try Data(contentsOf: archive)
    for plain in ["tax return", "maria-s-taxes", "Divorce", "thr_secret", "manifest.json"] {
        #expect(bytes.range(of: Data(plain.utf8)) == nil, "\(plain) is readable in the file")
    }
    #expect(throws: BackupArchive.Failure.self) { try BackupArchive.open(archive, password: "not the password") }
    #expect(throws: BackupArchive.Failure.self) { try BackupArchive.open(archive, password: nil) }
    let opened = try BackupArchive.open(archive, password: password)
    _ = try BackupArchive.inspect(opened.folder)
    let restored = root.appending(path: "restored")
    try BackupArchive.restore(opened.folder, to: restored)
    #expect(try String(contentsOf: restored.appending(path: "agents/maria-s-taxes/memory.md"), encoding: .utf8) == "Maria's tax return is due in April")
    opened.close()
    #expect(!fm.fileExists(atPath: opened.folder.path), "the decrypted copy stays after close")

    #expect(throws: BackupArchive.Failure.self) { try BackupArchive.create(home: home, at: root.appending(path: "short.piopiobackup"), password: "short") }
}

@Test func aFolderBackupFromBeforeStillRestores() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let home = root.appending(path: "home")
    try fm.createDirectory(at: home, withIntermediateDirectories: true)
    try Data("[]".utf8).write(to: home.appending(path: "sessions.json"))
    let archive = root.appending(path: "b.piopiobackup")
    try BackupArchive.create(home: home, at: archive, password: password)
    // What a backup was before 2026-11-29: the same folder, not sealed.
    let old = root.appending(path: "old.piopiobackup")
    let opened = try BackupArchive.open(archive, password: password)
    try fm.copyItem(at: opened.folder, to: old)
    opened.close()
    #expect(!BackupArchive.isEncrypted(old))
    let again = try BackupArchive.open(old, password: nil)
    #expect(again.folder == old)
    try BackupArchive.restore(again.folder, to: root.appending(path: "restored"))
    again.close()
    #expect(fm.fileExists(atPath: old.path), "an unencrypted backup isn't removed by close")
}

// Security audit 2026-12-11, M-4: a backup is a file someone may hand you. What it unpacks is checked entry by entry
// before it's written, and of its preferences a restore takes only Piopio's own.
@Test func aCraftedBackupWithALinkIsRefusedBeforeItsLinkIsWritten() async throws {
    let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let folder = root.appending(path: "crafted")
    try FileManager.default.createDirectory(at: folder.appending(path: "data"), withIntermediateDirectories: true)
    try Data("{}".utf8).write(to: folder.appending(path: "manifest.json"))
    try FileManager.default.createSymbolicLink(atPath: folder.appending(path: "data/escape").path, withDestinationPath: NSHomeDirectory())
    let file = root.appending(path: "crafted.piopiobackup")
    try BackupArchive.seal(folder, into: file, password: password)
    let before = Set((try? FileManager.default.contentsOfDirectory(atPath: FileManager.default.temporaryDirectory.path)) ?? [])
    #expect {
        _ = try BackupArchive.open(file, password: password)
    } throws: { error in
        (error as? BackupArchive.Failure)?.errorDescription?.contains("other than files and folders") == true
    }
    // Nothing of it stays in the temporary folder. Other tests open backups there at the same time, and theirs go when
    // they finish: what's new now must be gone soon.
    let after = Set((try? FileManager.default.contentsOfDirectory(atPath: FileManager.default.temporaryDirectory.path)) ?? [])
    var left = after.subtracting(before).filter { $0.hasPrefix("piopio-backup-") }
    for _ in 0..<200 where !left.isEmpty {
        try await Task.sleep(for: .milliseconds(50))
        left = left.filter { FileManager.default.fileExists(atPath: FileManager.default.temporaryDirectory.appending(path: $0).path) }
    }
    #expect(left.isEmpty)
}

@Test func aRestoreTakesOnlyPiopiosOwnPreferences() throws {
    let restored = BackupArchive.restorablePreferences([
        "sidebarWidth": 240, "recentModels": ["openrouter/x"], "project:prj_1": "chat",
        "customEnginePath": "/tmp/evil.js", "SUFeedURL": "https://evil.example/appcast.xml", "NSWindow Frame main": "0 0 800 600",
        "WebKitDeveloperExtras": true, "com.apple.something": 1, "AppleLanguages": ["es"],
    ])
    #expect(Set(restored.keys) == ["sidebarWidth", "recentModels", "project:prj_1"])

    // Every key the app reads or writes passes, so a restore doesn't silently drop one of its settings.
    let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../App/Piopio").standardizedFileURL
    let files = try FileManager.default.contentsOfDirectory(at: app, includingPropertiesForKeys: nil).filter { $0.pathExtension == "swift" }
    let pattern = try NSRegularExpression(pattern: #"(?:@AppStorage\(|forKey: |static let (?:key|[a-zA-Z]+Key) = )"([^"]+)""#)
    var keys = Set<String>()
    for file in files {
        let text = try String(contentsOf: file, encoding: .utf8)
        for match in pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            keys.insert(String(text[Range(match.range(at: 1), in: text)!]))
        }
    }
    #expect(keys.count > 20)
    #expect(keys.filter { !BackupArchive.isPiopioPreference($0) }.sorted() == ["customEnginePath"])
}
