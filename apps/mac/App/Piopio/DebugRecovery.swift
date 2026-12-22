import AppKit
import PiopioKit

/// Opt-in end-to-end recovery check. It requires an explicit scratch home and the scripted model.
@MainActor enum DebugRecovery {
    static func run(_ engine: EngineController, report: URL) async {
        var checks: [String] = []
        func require(_ condition: Bool, _ message: String) throws {
            guard condition else { throw EngineError(code: "INVALID", message: message) }
            checks.append(message)
        }
        do {
            guard engine.faux, ProcessInfo.processInfo.environment["PIOPIO_HOME"] != nil else { throw EngineError(code: "INVALID", message: "Recovery smoke requires PIOPIO_FAUX=1 and a scratch PIOPIO_HOME.") }
            guard let chat = await engine.createThread() else { throw EngineError(code: "INTERNAL", message: "create chat") }
            let thread = engine.thread(chat)
            await thread.open()
            thread.composerText = "Recovery message"
            thread.composerAttachments = (0..<11).map { PendingAttachment(name: "image\($0).png", attachment: .image(name: "image\($0).png", mimeType: "image/png", data: "AAAA")) }
            let failed = await thread.send(thread.composerText, attachments: thread.composerAttachments.map(\.attachment))
            try require(!failed && thread.composerText == "Recovery message" && thread.composerAttachments.count == 11, "Failed send preserves text and attachments")
            thread.composerAttachments = [PendingAttachment(name: "note.txt", attachment: .text(name: "note.txt", mimeType: nil, text: "Recovery attachment"))]
            try await thread.flushDraft()
            try require(DraftStore(home: engine.home).load("thread:\(chat.key)")?.attachments.count == 1, "Draft and attachment persist to disk")
            // A draft that can't be read when its model is made (the Mac locked) isn't deleted, and comes back on open.
            guard let other = await engine.createThread() else { throw EngineError(code: "INTERNAL", message: "create chat") }
            let store = DraftStore(home: engine.home), key = "thread:\(other.key)"
            try store.save(ComposerDraft(text: "Written before the lock"), for: key)
            try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: store.url(key).path)
            let unread = engine.thread(other)
            try await unread.flushDraft()
            try require(unread.composerText.isEmpty && FileManager.default.fileExists(atPath: store.url(key).path), "A draft that can't be read isn't deleted")
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: store.url(key).path)
            await unread.open()
            try require(unread.composerText == "Written before the lock", "A draft that couldn't be read comes back when the conversation opens")
            unread.composerText = ""; try await unread.flushDraft()
            let sent = await thread.send(thread.composerText, attachments: thread.composerAttachments.map(\.attachment))
            try require(sent && thread.composerText.isEmpty && thread.composerAttachments.isEmpty, "Acknowledged send clears the draft")
            _ = try await settled(engine, ref: chat)
            thread.composerText = "Keep another draft"
            let direct = await thread.send("A separate entry point")
            try require(direct && thread.composerText == "Keep another draft", "Sending from another entry point preserves an existing draft")
            thread.composerText = ""; try await thread.flushDraft()
            _ = try await settled(engine, ref: chat)
            let made = try await engine.createProject(name: "Recovery project")
            guard let inProject = await engine.createBuildSession(in: made), let client = engine.client else { throw EngineError(code: "INTERNAL", message: "create project conversation") }
            _ = try await client.call("sessions.submit", SubmitParams(ref: inProject, text: "Project recovery marker"), as: SubmitResult.self)
            _ = try await settled(engine, ref: inProject)
            let agent = try await engine.createAgent(name: "Recovery agent", template: "personal-assistant", avatar: "🐥")
            let agentThread = engine.thread(agent); await agentThread.open()
            _ = await agentThread.send("Agent recovery marker")
            _ = try await settled(engine, ref: agent)
            let projectFolder = engine.home.deletingLastPathComponent().appending(path: "project")
            try FileManager.default.createDirectory(at: projectFolder, withIntermediateDirectories: true)
            try Data("Keep external project files".utf8).write(to: projectFolder.appending(path: "keep.txt"))
            guard let project = await engine.addProject(projectFolder), let build = await engine.createBuildSession(in: project) else { throw EngineError(code: "INTERNAL", message: "create Build session") }
            let buildThread = engine.thread(build); await buildThread.open()
            _ = await buildThread.send("Build recovery marker")
            _ = try await settled(engine, ref: build)
            let archive = engine.home.deletingLastPathComponent().appending(path: "recovery.piopiobackup")
            let password = "recovery check password"
            try await engine.createBackup(at: archive, password: password)
            try require(engine.status == .ready, "Engine reconnects after offline backup")
            try require(BackupArchive.isEncrypted(archive), "The backup is one encrypted file")
            do { _ = try BackupArchive.open(archive, password: "not it"); try require(false, "A wrong password opens nothing") } catch BackupArchive.Failure.wrongPassword { try require(true, "A wrong password opens nothing") }
            let previous = try await engine.restoreBackup(from: archive, password: password, restorePreferences: false)
            try require(FileManager.default.fileExists(atPath: previous.path), "Restore retains the previous data folder")
            for ref in [chat, inProject, agent, build] {
                guard let client = engine.client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "restore reconnect") }
                let snapshot = try await client.call("sessions.open", RefParams(ref: ref), as: Snapshot.self)
                try require(!snapshot.items.isEmpty, "Restores \(ref.kind.rawValue) history")
            }
            try await engine.refreshCatalog()
            try require(engine.buildSessions.count == 2, "Restored Build history is not duplicated by CLI discovery")
            try require(try String(contentsOf: projectFolder.appending(path: "keep.txt"), encoding: .utf8) == "Keep external project files", "Restore preserves external project files")
            guard let client = engine.client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "search reconnect") }
            let hits = try await client.call("catalog.search", SearchParams(query: "Project recovery marker", kind: .build), as: SearchResults.self)
            try require(hits.results.contains { $0.ref.id == inProject.id }, "Search finds a restored project conversation")
            try JSONSerialization.data(withJSONObject: ["ok": true, "checks": checks], options: [.prettyPrinted, .sortedKeys]).write(to: report, options: .atomic)
        } catch {
            try? JSONSerialization.data(withJSONObject: ["ok": false, "error": error.localizedDescription, "checks": checks], options: [.prettyPrinted, .sortedKeys]).write(to: report, options: .atomic)
        }
        DebugAutomation.quit()
    }
    private static func settled(_ engine: EngineController, ref: ContainerRef) async throws -> Snapshot {
        for _ in 0..<200 {
            guard let client = engine.client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "disconnected") }
            let snapshot = try await client.call("sessions.open", RefParams(ref: ref), as: Snapshot.self)
            let finished = snapshot.items.contains { item in
                if case .assistant(let a) = item { return a.status == .done }; return false
            }
            if snapshot.state.status == .idle && finished { return snapshot }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw EngineError(code: "BUSY", message: "Timed out waiting for \(ref.kind.rawValue)")
    }
}
