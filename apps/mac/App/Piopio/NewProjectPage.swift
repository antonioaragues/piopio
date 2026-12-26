import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// New project (docs/spec/18 CF4): a project is always a folder. Given a name, Piopio makes one in ~/Piopio with an
// AGENTS.md (what every conversation there is told) and a NOTES.md (what they keep for each other); or you open a
// folder you already have. A page with one question in the main window, like the conversation's.

extension Notification.Name {
    /// Opens the New project page. Object: the conversation to continue in the new folder (Continue in › New Project…).
    static let newProject = Notification.Name("piopio.newProject")
    /// File › Turn Conversation into Agent… (the open conversation).
    static let turnIntoAgent = Notification.Name("piopio.turnIntoAgent")
    /// Clone from GitHub… (the Projects + menu): the clone sheet, then the new project.
    static let cloneRepository = Notification.Name("piopio.cloneRepository")
}

/// Projects made this run without instructions: their first page offers to write them (docs/spec/18 §17).
@MainActor @Observable final class FreshProjects {
    static let shared = FreshProjects()
    var ids: Set<String> = []
    /// Captures (PIOPIO_DEMO_NAME_PROJECT): the page starts an empty one with this name ("" only shows its fields).
    var demoName: String?
}

/// New project (docs/design/waiting): which folder? Drop one, choose it, or pick one used lately on this Mac; or start
/// an empty one, or clone. `done` gets the project, or nil for Back (Esc).
struct NewProjectPage: View {
    let engine: EngineController
    /// The conversation that asked, to continue in the new folder.
    let continuing: ContainerRef?
    let done: (ProjectInfo?) -> Void
    @State private var name = ""
    @State private var instructions = ""
    @State private var error: String?
    @State private var saving = false
    @State private var cloning = false
    @State private var startingEmpty = false
    @State private var recent: [RecentFolder] = []
    @State private var dropping = false
    /// What the pi CLI worked on, to bring in while there are no projects.
    @State private var pi: (folders: [URL], sessions: Int)?
    @FocusState private var focus: StartField?

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var folderName: String { trimmed.isEmpty ? "Name" : trimmed.replacingOccurrences(of: "/", with: "-") }

    /// "“Trip to Lisbon” continues there once it's made."
    private var continues: String? {
        guard let continuing, let title = engine.threads.first(where: { $0.ref == continuing })?.title ?? engine.buildSessions.first(where: { $0.ref == continuing })?.title else { return nil }
        return "“\(title)” continues there."
    }

    var body: some View {
        Group { if startingEmpty { naming } else { which } }
            .disabled(saving)
            .onAppear {
                if let demo = FreshProjects.shared.demoName {
                    FreshProjects.shared.demoName = nil
                    name = demo; startingEmpty = true
                    if !demo.isEmpty { Task { try? await Task.sleep(for: .seconds(1)); create() } }
                }
            }
    }

    // MARK: Which folder

    private var which: some View {
        AskPage {
            AskTitle("Which folder shall we work in?")
            if let continues { Text(continues).font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.top, -14).padding(.bottom, 22) }
            dropZone
            StartError(text: error).padding(.top, error == nil ? 0 : 12)
            if !recent.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    StartRowsLabel("Lately on this Mac")
                    ForEach(recent) { f in
                        StartRow(symbol: "folder", title: f.url.lastPathComponent, detail: f.branch == nil ? "folder" : "code",
                                 trailing: RelativeDateTimeFormatter().localizedString(for: f.modified, relativeTo: .now), help: f.path) { open(f.url) }
                    }
                }
                .padding(.top, 26)
            }
            HStack(spacing: 4) {
                Text("Nothing yet?")
                TextLink("Start an empty one", help: "A folder in ~/Piopio") { error = nil; startingEmpty = true }
                if continuing == nil {
                    Text("or")
                    TextLink("clone from GitHub", help: "A repository, into a folder in ~/Piopio") { cloning = true }
                }
            }
            .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            .padding(.top, 20).padding(.leading, 12)
            if engine.projects.isEmpty, let pi, pi.sessions > 0 {
                HStack(spacing: 4) {
                    Text("Using the pi CLI?")
                    TextLink("Import \(pi.sessions) session\(pi.sessions == 1 ? "" : "s")", help: "Its folders in ~/.pi become projects, with their sessions") { importPi(pi.folders) }
                }
                .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                .padding(.top, 8).padding(.leading, 12)
            }
        }
        .task {
            let known = Set(engine.projects.map(\.path))
            recent = Array(await Task.detached { RecentFolder.scan().filter { !known.contains($0.url.path) } }.value.prefix(3))
            guard engine.projects.isEmpty else { return }
            let scan = await Task.detached { CodeFolders.scan(limit: .max) }.value
            pi = (scan.piFolders, scan.piSessions)
        }
        .sheet(isPresented: $cloning) { CloneSheet(engine: engine) { project in cloning = false; if let project { done(project) } } }
        .onExitCommand { done(nil) }
    }

    private var dropZone: some View {
        HStack(spacing: 18) {
            Image(systemName: "folder.fill").font(.system(size: 34)).foregroundStyle(Color.dsFg3.opacity(0.55)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Drop a folder here").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text("Bills, a book, some code. It stays where it is.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            Spacer(minLength: 12)
            MainAction(title: "Choose a Folder…", busy: saving, enabled: true, action: chooseFolder)
        }
        .padding(.horizontal, 24).padding(.vertical, 24)
        .background(dropping ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(dropping ? Color.dsFg2 : Color.dsFg3, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])))
        .contentShape(Rectangle())
        .dropDestination(for: URL.self) { urls, _ in
            guard let folder = urls.first(where: { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }) else {
                error = "That isn't a folder. Drop the folder it's in."
                return false
            }
            open(folder)
            return true
        } isTargeted: { dropping = $0 }
    }

    // MARK: An empty one

    private var naming: some View {
        AskPage {
            AskTitle("What are we starting?")
            fieldLabel("Its name")
            TextField("", text: $name, prompt: Text("Garden").foregroundStyle(Color.dsFg3))
                .textFieldStyle(.plain).font(.system(size: 20, weight: .semibold))
                .focused($focus, equals: .name)
                .onSubmit { focus = .text }
                .accessibilityLabel("Its name")
                .padding(.horizontal, 14).frame(height: 46)
                .modifier(NamingField())
            fieldLabel("Anything I should always know? You can leave it for later.").padding(.top, 18)
            TextField("", text: $instructions, prompt: Text("North-facing, clay soil. Answer in Spanish.").foregroundStyle(Color.dsFg3), axis: .vertical)
                .textFieldStyle(.plain).font(.system(size: 15)).lineLimit(3...10).lineSpacing(3)
                .focused($focus, equals: .text)
                .accessibilityLabel("Anything I should always know?")
                .padding(.horizontal, 14).padding(.vertical, 12)
                .modifier(NamingField())
                .help("Kept in the folder's AGENTS.md, which every conversation there reads")
            StartError(text: error).padding(.top, error == nil ? 0 : 12)
            HStack(spacing: 14) {
                Text("I'll make the folder ~/Piopio/\(folderName)").font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 12)
                Button("Back") { error = nil; startingEmpty = false }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                MainAction(title: "Create Project ⌘↩", busy: saving, enabled: !trimmed.isEmpty, action: create)
            }
            .padding(.top, 18)
        }
        .onAppear { focus = .name }
        .onExitCommand { startingEmpty = false }
    }

    private func fieldLabel(_ text: String) -> some View {
        Text(text).font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.bottom, 6)
    }

    private func create() {
        guard !trimmed.isEmpty, !saving else { return }
        let projectName = trimmed
        let text = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
        saving = true
        error = nil
        Task {
            defer { saving = false }
            do {
                let project = try await engine.createProject(name: projectName, instructions: text.isEmpty ? nil : text)
                if text.isEmpty { FreshProjects.shared.ids.insert(project.id) }
                done(project)
            }
            catch { self.error = ((error as? EngineError)?.message ?? error.localizedDescription) + " Nothing was made." }
        }
    }

    /// Every folder the pi CLI has sessions for becomes a project; its sessions show under each.
    private func importPi(_ folders: [URL]) {
        Task {
            for url in folders { _ = await engine.addProject(url, lens: .build) }
            NotificationCenter.default.post(name: .selectItem, object: SidebarItem.index(.projects).raw)
        }
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "Open"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        open(url)
    }

    private func open(_ url: URL) {
        guard !saving else { return }
        saving = true
        error = nil
        Task {
            defer { saving = false }
            if let project = await engine.addProject(url) { done(project) } else { error = "Couldn't open that folder." }
        }
    }
}

private struct NamingField: ViewModifier {
    func body(content: Content) -> some View {
        content
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
    }
}
