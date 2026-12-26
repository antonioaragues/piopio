import AppKit
import Observation
import PiopioKit
import PiopioTranscript
import SwiftUI

// Git in Build (docs/spec/05-build §8 G1–G3, BP5; docs/design 2a toolbar, 7a new session sheet).

/// Git state of a folder (the project, or a session's worktree), refreshed on demand.
@Observable @MainActor
final class GitModel {
    let cwd: String
    private(set) var status: GitStatus?
    private(set) var branches: [GitBranch] = []
    private(set) var busy: String?
    /// The last git error or result, shown under the header for a few seconds.
    var notice: (text: String, failed: Bool)?
    @ObservationIgnored private weak var engine: EngineController?

    init(cwd: String, engine: EngineController) {
        self.cwd = cwd
        self.engine = engine
    }

    var changedCount: Int { status?.files.count ?? 0 }

    func refresh() async {
        guard let client = engine?.client else { return }
        status = try? await client.call("git.status", CwdParams(cwd: cwd), as: GitStatus.self)
        if status?.repo == true {
            branches = (try? await client.call("git.branches", CwdParams(cwd: cwd), as: GitBranchesResult.self).branches) ?? []
        }
    }

    func checkout(_ branch: String, create: Bool = false) async {
        await run("Switching to \(branch)…", success: "On \(branch)") {
            _ = try await $0.call("git.checkout", GitCheckoutParams(cwd: self.cwd, branch: branch, create: create), as: Empty.self)
        }
    }

    func sync(_ action: GitSyncParams.Action) async {
        let names: [GitSyncParams.Action: (String, String)] = [.push: ("Pushing…", "Pushed"), .pull: ("Pulling…", "Up to date"), .fetch: ("Fetching…", "Fetched")]
        await run(names[action]!.0, success: names[action]!.1) {
            _ = try await $0.call("git.sync", GitSyncParams(cwd: self.cwd, action: action), as: GitSyncResult.self)
        }
    }

    func commit(_ message: String, paths: [String]?, amend: Bool, push: Bool) async -> Bool {
        var ok = false
        await run("Committing…", success: push ? nil : "Committed") {
            _ = try await $0.call("git.commit", GitCommitParams(cwd: self.cwd, message: message, paths: paths, amend: amend ? true : nil), as: GitCommitResult.self)
            ok = true
        }
        if ok, push { await sync(.push) }
        return ok
    }

    /// One file's uncommitted change against the last commit: what a commit would take of it.
    func diff(_ path: String) async -> String {
        guard let client = engine?.client else { return "" }
        return (try? await client.call("git.diff", GitDiffParams(cwd: cwd, path: path), as: DiffResult.self).patch) ?? ""
    }

    /// A commit message for `paths`, written by the utility model from the diff.
    func generateMessage(paths: [String]?) async throws -> String {
        guard let client = engine?.client else { return "" }
        return try await client.call("git.message", GitMessageParams(cwd: cwd, paths: paths), as: GitMessageResult.self).message
    }

    private func run(_ label: String, success: String?, _ work: @escaping (EngineClient) async throws -> Void) async {
        guard let client = engine?.client else { return }
        busy = label
        do {
            try await work(client)
            if let success { show(success, failed: false) }
        } catch {
            show(String(describing: error), failed: true)
        }
        busy = nil
        await refresh()
    }

    private func show(_ text: String, failed: Bool) {
        notice = (text, failed)
        Task {
            try? await Task.sleep(for: .seconds(failed ? 8 : 3))
            if notice?.text == text { notice = nil }
        }
    }
}

/// The branch pill (G1): branch, ahead/behind and changes; switch or create branches, sync, commit,
/// and finish a worktree (merge into its base or discard).
struct GitMenu: View {
    let git: GitModel
    let engine: EngineController
    let summary: SessionSummary
    @Binding var committing: Bool
    /// In Summary's branch row, which already names the branch: only a chevron.
    var inRow = false
    @State private var newBranch = false
    @State private var branchName = ""
    @State private var finishing: FinishParams.Action?

    var body: some View {
        Menu {
            if let status = git.status, status.repo {
                Button("Commit…") { committing = true }.disabled(status.files.isEmpty)
                Divider()
                Button("Push") { Task { await git.sync(.push) } }
                Button("Pull") { Task { await git.sync(.pull) } }.disabled(status.upstream == nil)
                Button("Fetch") { Task { await git.sync(.fetch) } }
                // G6: its branch as a pull request, linked to this conversation.
                if summary.pr == nil {
                    Button("Create Pull Request…") { NotificationCenter.default.post(name: .createPullRequest, object: summary.ref.id) }
                } else if let url = summary.pr.flatMap({ URL(string: $0.url) }) {
                    Button("Open Pull Request #\(summary.pr!.number)") { NSWorkspace.shared.open(url) }
                }
                Button("Work on an Issue…") { NotificationCenter.default.post(name: .workOnIssue, object: summary.ref.id) }
                if summary.worktree == nil || summary.worktree?.finished != nil {
                    Divider()
                    Menu("Switch Branch") {
                        ForEach(git.branches) { branch in
                            Button(branch.current ? "\(branch.name)  ✓" : branch.name) { Task { await git.checkout(branch.name) } }
                                .disabled(branch.current)
                        }
                    }
                    Button("New Branch…") { branchName = ""; newBranch = true }
                }
                if let worktree = summary.worktree, worktree.finished == nil {
                    Divider()
                    Button("Merge into \(worktree.base)…") { finishing = .merge }
                    Button("Discard Worktree…") { finishing = .discard }
                }
            } else {
                Text("Not a git repository")
            }
        } label: {
            // The branch is in the subtitle; here only the icon and what's waiting to sync.
            if inRow {
                HStack(spacing: 4) {
                    if git.busy != nil { ProgressView().controlSize(.mini) }
                    Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                }
                .accessibilityLabel("Git: commit, push, pull, branches")
            } else {
            HStack(spacing: 5) {
                Image(systemName: summary.worktree != nil ? "square.split.2x1" : "arrow.triangle.branch").font(.system(size: 13))
                if let s = git.status, s.ahead > 0 { Text("↑\(s.ahead)").font(.system(size: 12)) }
                if let s = git.status, s.behind > 0 { Text("↓\(s.behind)").font(.system(size: 12)) }
                if git.busy != nil { ProgressView().controlSize(.mini) }
            }
            }
        }
        .menuStyle(.button)
        .buttonStyle(PillStyle(kind: .toolbar))
        .menuIndicator(.hidden)
        .fixedSize()
        .help(git.busy ?? helpText)
        .alert("New Branch", isPresented: $newBranch) {
            TextField("Branch name", text: $branchName)
            Button("Create") { Task { await git.checkout(branchName.trimmingCharacters(in: .whitespaces), create: true) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("From \(git.status?.branch ?? "the current commit"). Uncommitted changes come along.")
        }
        .alert(finishing == .merge ? (summary.parent != nil ? "Merge its changes?" : "Merge into \(summary.worktree?.base ?? "")?") : "Discard this worktree?", isPresented: Binding(get: { finishing != nil }, set: { if !$0 { finishing = nil } })) {
            Button(finishing == .merge ? "Merge" : "Discard", role: finishing == .discard ? .destructive : nil) {
                if let action = finishing { Task { await finish(action) } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            if finishing == .merge, summary.parent != nil {
                Text("Brings its changes into the folder of the conversation that asked for them, then removes the worktree and its branch.")
            } else if finishing == .merge {
                Text("Merges \(summary.worktree?.branch ?? "") into \(summary.worktree?.base ?? "") in the project, then removes the worktree and its branch. Commit the worktree's changes first.")
            } else {
                Text("Removes the worktree and the branch \(summary.worktree?.branch ?? ""), with any work that isn't merged. This can't be undone.")
            }
        }
    }

    private var helpText: String {
        guard let s = git.status, s.repo else { return "This folder isn't a git repository" }
        var parts = [s.upstream.map { "Tracking \($0)" } ?? "No upstream yet: Push creates it"]
        if s.ahead > 0 { parts.append("\(s.ahead) to push") }
        if s.behind > 0 { parts.append("\(s.behind) to pull") }
        return parts.joined(separator: " · ")
    }

    private func finish(_ action: FinishParams.Action) async {
        do {
            try await engine.finish(summary.ref, action)
        } catch {
            git.notice = (String(describing: error), true)
        }
    }
}

// MARK: Commit (G2)

/// Only what this session changed starts selected (ux-ui audit 2026-12-12): the working tree can hold edits from before
/// the session, from you, or from another session in the same checkout, and a commit shouldn't take them by default.
/// They're listed after, unchecked, to add on purpose. A file the session changed that already had your uncommitted
/// edits gets a group of its own, unchecked too, with its diff one click away: committing it takes both.
struct CommitSheet: View {
    let git: GitModel
    /// The session the sheet was opened from: its changes since it started pick what starts selected.
    var session: ThreadModel?
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<String> = []
    /// Paths (as Git lists them) this session changed; nil until read.
    @State private var mine: Set<String>?
    /// Of those, the ones that already had your uncommitted edits when the session began.
    @State private var mixed: Set<String> = []
    /// The file whose Review diff is open.
    @State private var reviewing: String?
    @State private var message = ""
    @State private var amend = false
    @State private var generating = false
    @State private var error: String?

    private var files: [GitFile] { git.status?.files ?? [] }
    private var ours: [GitFile] { files.filter { mine?.contains($0.path) == true && !mixed.contains($0.path) } }
    private var both: [GitFile] { files.filter { mixed.contains($0.path) } }
    private var others: [GitFile] { files.filter { mine?.contains($0.path) != true } }
    private var paths: [String]? { selected.count == files.count ? nil : Array(selected) }

    var body: some View {
        Group {
            // Review diff takes the sheet's place, and Back returns to it as you left it.
            if let reviewing { CommitFileDiff(git: git, path: reviewing) { self.reviewing = nil } } else { form }
        }
        .padding(20)
        .frame(width: 520)
        .task {
            await git.refresh()
            let changes = await session?.changeSet(since: .session)
            // Git lists paths from the repository's root, a session from its folder (maybe a subfolder of it).
            func among(_ list: [String]) -> (String) -> Bool { { path in list.contains { path == $0 || path.hasSuffix("/" + $0) } } }
            let ours = files.map(\.path).filter(among(changes?.files.map(\.path) ?? []))
            mixed = Set(ours.filter(among(changes?.before ?? [])))
            mine = Set(ours)
            selected = Set(ours).subtracting(mixed)
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Commit to \(git.status?.branch ?? "HEAD")").font(.system(size: 15, weight: .semibold))
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    if mine == nil {
                        ForEach(files) { fileToggle($0) }
                    } else {
                        if !ours.isEmpty {
                            groupTitle("Changed in this session")
                            ForEach(ours) { fileToggle($0) }
                        }
                        if !both.isEmpty {
                            groupTitle("Changed before and during this session")
                                .padding(.top, ours.isEmpty ? 0 : 8)
                            ForEach(both) { mixedToggle($0) }
                        }
                        if !others.isEmpty {
                            let first = ours.isEmpty && both.isEmpty
                            groupTitle(first ? "Not changed in this session · choose what to commit" : "Not changed in this session")
                                .padding(.top, first ? 0 : 8)
                            ForEach(others) { fileToggle($0) }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxHeight: 180)
            .padding(10)
            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.row))
            ZStack(alignment: .topLeading) {
                if message.isEmpty {
                    Text("Commit message").foregroundStyle(Color.dsFg3).padding(.top, 8).padding(.leading, 9).allowsHitTesting(false)
                }
                TextEditor(text: $message)
                    .font(.system(size: 13))
                    .scrollContentBackground(.hidden)
                    .padding(4)
            }
            .frame(height: 100)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.row))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.row).strokeBorder(Color.dsLine, lineWidth: 0.5))
            HStack {
                Button { Task { await generate() } } label: {
                    HStack(spacing: 5) {
                        if generating { ProgressView().controlSize(.mini) }
                        Text("Generate")
                    }
                }
                .buttonStyle(PillStyle())
                .disabled(selected.isEmpty || generating)
                .help("Writes a message from the diff of the selected files")
                Toggle("Amend last commit", isOn: $amend).toggleStyle(.checkbox).font(.system(size: 12))
                Spacer()
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(git.status?.upstream == nil ? "Commit & Publish" : "Commit & Push") { Task { await commit(push: true) } }
                    .buttonStyle(PillStyle())
                    .disabled(!canCommit)
                Button("Commit \(selected.count == 1 ? "1 file" : "\(selected.count) files")") { Task { await commit(push: false) } }
                    .buttonStyle(PillStyle(kind: .primary))
                    .keyboardShortcut(.defaultAction)
                    .disabled(!canCommit)
            }
        }
    }

    private func groupTitle(_ title: String) -> some View {
        Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2).padding(.bottom, 2)
    }

    private func fileToggle(_ file: GitFile) -> some View {
        Toggle(isOn: Binding(get: { selected.contains(file.path) }, set: { on in if on { selected.insert(file.path) } else { selected.remove(file.path) } })) {
            HStack(spacing: 6) {
                Text(letter(file.status)).font(.system(size: 11.5, weight: .semibold, design: .monospaced)).foregroundStyle(color(file.status)).frame(width: 14)
                Text(file.path).font(.system(size: 12, design: .monospaced)).lineLimit(1).truncationMode(.middle)
            }
        }
        .toggleStyle(.checkbox)
    }

    /// A file you and the session both changed: unchecked, saying so, with what a commit would take from it.
    private func mixedToggle(_ file: GitFile) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            fileToggle(file)
            HStack(spacing: 4) {
                Text("has your earlier edits too ·").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                SummaryLink("Review diff") { reviewing = file.path }
            }
            .padding(.leading, 42)
            .padding(.bottom, 3)
        }
    }

    private var canCommit: Bool { !selected.isEmpty && (!message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || amend) && git.busy == nil }

    private func generate() async {
        generating = true
        error = nil
        do { message = try await git.generateMessage(paths: paths) } catch { self.error = String(describing: error) }
        generating = false
    }

    private func commit(push: Bool) async {
        if await git.commit(message, paths: paths, amend: amend, push: push) { dismiss() } else { error = git.notice?.text }
    }

    private func letter(_ s: GitFile.Status) -> String {
        switch s {
        case .added, .untracked: "A"
        case .modified: "M"
        case .deleted: "D"
        case .renamed: "R"
        case .conflicted: "U"
        }
    }

    private func color(_ s: GitFile.Status) -> Color {
        switch s {
        case .added, .untracked: .dsFg3
        case .modified, .renamed: .dsAmber
        case .deleted, .conflicted: .dsFg2
        }
    }
}

// MARK: New session (7a)

/// Review diff: everything a commit would take from one file, your earlier edits and the session's together.
private struct CommitFileDiff: View {
    let git: GitModel
    let path: String
    let back: () -> Void
    @State private var rows: [UnifiedDiff.Row]?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Button(action: back) { Image(systemName: "chevron.left").font(.system(size: 12, weight: .semibold)) }
                    .buttonStyle(.plain).foregroundStyle(Color.dsFg2)
                    .keyboardShortcut(.cancelAction)
                    .help("Back to the files (Esc)").accessibilityLabel("Back")
                Text(path).font(.system(size: 13, weight: .semibold, design: .monospaced)).lineLimit(1).truncationMode(.middle)
            }
            Text("Against the last commit: your earlier edits and this session's. Committing the file takes all of it.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            Group {
                if let rows {
                    DiffRowsView(rows: rows, empty: "No changes against the last commit.")
                } else {
                    ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(height: 300)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.row))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.row).strokeBorder(Color.dsLine, lineWidth: 0.5))
            HStack {
                Spacer()
                Button("Back", action: back).buttonStyle(PillStyle())
            }
        }
        .task { rows = UnifiedDiff(await git.diff(path)).rows }
    }
}
