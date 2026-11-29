import PiopioKit
import SwiftUI

struct DataPane: View {
    let engine: EngineController
    @State private var busy = false
    @State private var message: String?
    @State private var failure: String?
    @State private var result: URL?
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Backup", summary: "A copy of Piopio you can restore, on this Mac or another one.")
            ListCard {
                SettingRow(title: "Back up Piopio", subtitle: "Conversations, projects, agents and their automations, Build history, drafts, memory and settings. Project folders and Keychain secrets stay where they are; agents in your cloud keep theirs there, and remote memory services need their own backup.", last: true) {
                    if busy { ProgressView().controlSize(.small) }
                    Button("Restore…", action: restore).buttonStyle(PillStyle(compact: true))
                    Button("Back Up…", action: backup).buttonStyle(PillStyle(kind: .primary, compact: true))
                }
                .disabled(busy || engine.isMaintaining)
            }
            VStack(alignment: .leading, spacing: 6) {
                FinePrint("The backup is one file, encrypted with a password you choose: nothing in it can be read without it, and it can't be recovered if you forget it. The engine stops briefly so its databases copy safely.")
                if let message { Text(message).font(.system(size: 12)).foregroundStyle(Color.dsFg2).textSelection(.enabled) }
                if let failure { Text(failure).font(.system(size: 12)).foregroundStyle(Color.dsWarn).textSelection(.enabled) }
                if let result {
                    Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([result]) }
                        .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                }
            }
            .padding(.top, 12)
        }
    }
    private func confirm(_ title: String, _ detail: String) -> Bool {
        let alert = NSAlert(); alert.messageText = title; alert.informativeText = detail
        alert.addButton(withTitle: "Continue"); alert.addButton(withTitle: "Cancel")
        return alert.runModal() == .alertFirstButtonReturn
    }
    /// The confirmation, with password fields: two when making a backup (typed twice), one when opening it. Nil: cancelled.
    private func askPassword(_ title: String, _ detail: String, twice: Bool) -> String? {
        var problem: String?
        while true {
            let alert = NSAlert(); alert.messageText = title
            alert.informativeText = problem.map { "\($0)\n\n\(detail)" } ?? detail
            let first = NSSecureTextField(frame: NSRect(x: 0, y: twice ? 30 : 0, width: 260, height: 24))
            first.placeholderString = twice ? "Password (at least \(BackupArchive.minimumPassword) characters)" : "Password"
            let second = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
            second.placeholderString = "The same password again"
            let fields = NSView(frame: NSRect(x: 0, y: 0, width: 260, height: twice ? 54 : 24))
            fields.addSubview(first)
            if twice { fields.addSubview(second) }
            alert.accessoryView = fields
            alert.window.initialFirstResponder = first
            alert.addButton(withTitle: "Continue"); alert.addButton(withTitle: "Cancel")
            guard alert.runModal() == .alertFirstButtonReturn else { return nil }
            let password = first.stringValue
            if twice, password.count < BackupArchive.minimumPassword { problem = "Use at least \(BackupArchive.minimumPassword) characters."; continue }
            if twice, password != second.stringValue { problem = "The two passwords aren't the same."; continue }
            if !twice, password.isEmpty { problem = "Type the backup's password."; continue }
            return password
        }
    }
    private func backup() {
        let panel = NSOpenPanel(); panel.canChooseDirectories = true; panel.canChooseFiles = false
        panel.prompt = "Choose backup location"
        guard panel.runModal() == .OK, let parent = panel.url else { return }
        guard let password = askPassword("Create a Piopio backup?", "Choose a password for it: you'll need it to restore, and nobody can open the backup or recover the password without it. Current work will stop and pending Build questions will be cancelled. Piopio restarts afterward and automations carry on. External pi CLI sessions should be idle while backing up their history.", twice: true) else { return }
        let stamp = Date.now.formatted(.iso8601).replacingOccurrences(of: ":", with: "-")
        let destination = parent.appending(path: "Piopio-\(stamp).piopiobackup")
        busy = true; failure = nil; message = nil
        Task {
            defer { busy = false }
            do { try await engine.createBackup(at: destination, password: password); result = destination; message = "Backup encrypted, verified and saved." }
            catch { failure = error.localizedDescription }
        }
    }
    private func restore() {
        // A backup is one file; one from before 2026-11-29 is a folder.
        let panel = NSOpenPanel(); panel.canChooseDirectories = true; panel.canChooseFiles = true
        panel.prompt = "Choose backup"
        guard panel.runModal() == .OK, let archive = panel.url else { return }
        let detail = "This replaces Piopio's data after verifying every file. Current work will stop. The previous data folder is kept for recovery, external project files and Keychain secrets stay unchanged, and agent schedules resume after restart. Backups from another Mac may need providers and project folders reconnected."
        var password: String?
        if BackupArchive.isEncrypted(archive) {
            guard let typed = askPassword("Restore Piopio from this backup?", "Type the password you chose for it. \(detail)", twice: false) else { return }
            password = typed
        } else {
            guard confirm("Restore Piopio from this backup?", detail) else { return }
        }
        busy = true; failure = nil; message = nil
        Task {
            defer { busy = false }
            do {
                result = try await engine.restoreBackup(from: archive, password: password)
                message = "Restored. Your previous data folder is available in Finder. Reopen Piopio to reload all interface preferences."
            } catch { failure = error.localizedDescription }
        }
    }
}
