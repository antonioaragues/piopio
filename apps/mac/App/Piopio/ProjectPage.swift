import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// A project's settings (docs/spec/18 §19 CF51, design docs/design/project-settings/index.html): a sheet, opened from the
// settings button on the project's sidebar row, its context menu, or "Write them" on a new project's page. There's no
// project page: the row folds its conversations, + starts one.
//
// Its sections are listed on the left, as in Settings, one on the right at a time: General (permissions for new
// conversations, pull request news, folders), Instructions (AGENTS.md) and Memory (NOTES.md) in their editors, Code (the
// check and the worktree scripts), Permissions, Hooks and Automations. Changes apply as they're made; Done closes.

extension Notification.Name {
    /// Opens a project's settings. Object: the project's id, or "<id>|<section>" ("|memory", "|permissions") to open there.
    static let projectSettings = Notification.Name("piopio.projectSettings")
}

/// The sections of a project's settings, in the order they're listed.
enum ProjectSection: String, CaseIterable, Identifiable {
    case general, instructions, memory, code, permissions, hooks, automations

    var id: String { rawValue }
    var title: String { rawValue.capitalized }

    var symbol: String {
        switch self {
        case .general: "slider.horizontal.3"
        case .instructions: "doc.text"
        case .memory: "brain"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .permissions: "checkmark.shield"
        case .hooks: "bolt"
        case .automations: "clock.arrow.circlepath"
        }
    }

    /// The file this section edits, if it is one.
    var file: ProjectFile? { ProjectFile(rawValue: rawValue) }
}

/// What the settings sheet opens on.
struct ProjectSheet: Identifiable {
    let projectId: String
    var section: ProjectSection
    var id: String { projectId }

    /// "<project id>" or "<id>|<section>".
    init?(note object: Any?) {
        guard let raw = object as? String else { return nil }
        let parts = raw.split(separator: "|", maxSplits: 1).map(String.init)
        guard let id = parts.first else { return nil }
        projectId = id
        section = parts.count > 1 ? ProjectSection(rawValue: parts[1]) ?? .general : .general
    }
}

/// The two files a project's conversations read: AGENTS.md (or CLAUDE.md, when that's the one it has) and NOTES.md.
enum ProjectFile: String {
    case instructions, memory

    var title: String { self == .instructions ? "Instructions" : "Memory" }

    func name(_ project: ProjectInfo) -> String { self == .instructions ? (project.contextFile ?? "AGENTS.md") : "NOTES.md" }
    func url(_ project: ProjectInfo) -> URL { URL(fileURLWithPath: project.path).appendingPathComponent(name(project)) }
    func starter(_ project: ProjectInfo) -> String { self == .instructions ? "# \(project.name)\n\n" : "# Notes\n\n" }

    /// What the empty file says in its editor.
    var placeholder: String {
        self == .instructions
            ? "Nothing yet. Write what every conversation here should know before it starts: what it's about, what matters, how to answer."
            : "Nothing yet. Conversations add a line here when something should be kept, and you can write too."
    }

    /// How much of NOTES.md each turn reads (runtimes/build.ts, MAX_NOTES).
    static let memoryLimit = 6_000
}

/// Opens a file in the editor from Settings › Open files in, or the default app for it.
@MainActor func openInEditor(_ url: URL) {
    if let editor = Editor.preferred { editor.open(url.path) } else { NSWorkspace.shared.open(url) }
}

// MARK: The sheet

struct ProjectSettingsSheet: View {
    let engine: EngineController
    let sheet: ProjectSheet
    @Binding var item: SidebarItem
    let close: () -> Void
    @State private var section: ProjectSection
    /// The files opened here: kept while the sheet is up, so going to another section never drops what you typed.
    @State private var drafts: [ProjectFile: ProjectFileDraft] = [:]
    @State private var error: String?
    @State private var dropping = false
    @State private var confirmRemove = false

    init(engine: EngineController, sheet: ProjectSheet, item: Binding<SidebarItem>, close: @escaping () -> Void) {
        self.engine = engine
        self.sheet = sheet
        _item = item
        self.close = close
        _section = State(initialValue: sheet.section)
    }

    private var project: ProjectInfo? { engine.projects.first { $0.id == sheet.projectId } }

    var body: some View {
        Group {
            if let project {
                settings(project).frame(width: 780, height: 560)
            } else {
                VStack(spacing: 12) {
                    Text("This project is gone.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    Button("Close", action: close).buttonStyle(PillStyle())
                }
                .frame(width: 400, height: 160)
            }
        }
        .background(Color.dsWin)
    }

    private func settings(_ project: ProjectInfo) -> some View {
        HStack(spacing: 0) {
            index(project)
            Rectangle().fill(Color.dsLine).frame(width: 0.5)
            VStack(spacing: 0) {
                if let file = section.file {
                    if let draft = drafts[file] {
                        ProjectFileEditor(project: project, file: file, draft: draft).id(file)
                    } else {
                        Color.clear.onAppear { drafts[file] = ProjectFileDraft(url: file.url(project)) }
                    }
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 24) {
                            Text(section.title).font(.system(size: 17, weight: .semibold)).accessibilityAddTraits(.isHeader)
                            page(project)
                        }
                        .padding(.horizontal, 28).padding(.vertical, 20)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .id(section)
                    // Rows between hairlines, with no box around them (the design's).
                    .environment(\.flatRows, true)
                }
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 14) {
                    if let file = section.file, let draft = drafts[file] {
                        ProjectFileStatus(file: file, draft: draft)
                    } else {
                        if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2) }
                        Spacer()
                    }
                    // Return types in a file, so there it's ⌘↩.
                    Button("Done", action: finish).buttonStyle(PillStyle(kind: .primary))
                        .keyboardShortcut(section.file == nil ? .defaultAction : KeyboardShortcut(.return, modifiers: .command))
                }
                .padding(.horizontal, 20).padding(.vertical, 12)
            }
            .frame(maxWidth: .infinity)
        }
        .onExitCommand(perform: finish)
        .alert("Remove “\(project.name)” from Piopio?", isPresented: $confirmRemove) {
            Button("Remove", role: .destructive) {
                close()
                if case .newSession(let id) = item, id == project.id { item = .home }
                Task { await engine.removeProject(project) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its folder and files stay where they are, and you can open it again with Open Folder.")
        }
    }

    /// Saves and closes; a file that changed under your edits is shown instead, to choose what to keep.
    private func finish() {
        drafts.values.forEach { $0.saveNow() }
        if let file = drafts.first(where: { $0.value.conflict != nil })?.key, let there = ProjectSection(rawValue: file.rawValue) {
            section = there
        } else {
            close()
        }
    }

    /// The project's name, where it is, and the sections.
    private func index(_ project: ProjectInfo) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            VStack(alignment: .leading, spacing: 1) {
                Text(project.name).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                Button { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: project.path)]) } label: {
                    Text(Self.tilde(project.path)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Reveal in Finder: \(project.path)")
                .accessibilityLabel("Reveal in Finder")
            }
            .padding(.horizontal, 8).padding(.bottom, 14)
            ForEach(ProjectSection.allCases) { s in
                Button { section = s } label: {
                    HStack(spacing: 8) {
                        Image(systemName: s.symbol).font(.system(size: 12)).foregroundStyle(section == s ? Color.dsFg : Color.dsFg2).frame(width: 18)
                        Text(s.title).font(.system(size: 13)).foregroundStyle(section == s ? Color.dsFg : Color.dsFg2)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8).frame(height: 29)
                    .background(section == s ? Color.dsAccentSoft : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(section == s ? .isSelected : [])
            }
            Spacer()
            Button("Remove from Piopio…") { confirmRemove = true }
                .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                .padding(.horizontal, 8)
        }
        .padding(.horizontal, 10).padding(.top, 18).padding(.bottom, 18)
        .frame(width: 204)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Color.dsSide)
    }

    @ViewBuilder private func page(_ project: ProjectInfo) -> some View {
        switch section {
        case .general:
            conversations(project)
            folders(project)
        case .instructions, .memory: EmptyView()
        case .code: code(project)
        case .permissions: permissions(project)
        // Its .pi/extensions hooks (PAR6), run once it's trusted; Claude Code's offered for import.
        case .hooks: HooksCard(engine: engine, project: project.path, titled: false)
        case .automations:
            ProjectAutomationsLink(engine: engine, project: project)
            if project.branch != nil, engine.factoriesOn {
                VStack(alignment: .leading, spacing: 6) {
                    heading("Factories")
                    ProjectFactoriesLink(engine: engine, project: project)
                }
            }
        }
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2).accessibilityAddTraits(.isHeader)
    }

    /// A row's choice: its value as text, its options in a menu.
    private func choice<Content: View>(_ value: String, @ViewBuilder _ options: () -> Content) -> some View {
        Menu(content: options) { Text(value).font(.system(size: 13)) }
            .menuStyle(.button).buttonStyle(ChipStyle()).menuIndicator(.hidden).fixedSize()
    }

    /// An option in that menu, ticked when it's the one.
    private func option(_ title: String, _ detail: String? = nil, on: Bool, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            if on { Label(title, systemImage: "checkmark") } else { Text(title) }
            if let detail { Text(detail) }
        }
    }

    static func tilde(_ path: String) -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return path.hasPrefix(home) ? "~" + path.dropFirst(home.count) : path
    }

    // MARK: General

    private func conversations(_ project: ProjectInfo) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            heading("Conversations")
            ListCard {
                SettingRow(title: "New conversations start in", subtitle: project.approvalMode.line.prefix(1).uppercased() + project.approvalMode.line.dropFirst()) {
                    choice(project.approvalMode.title) {
                        ForEach(ApprovalMode.allCases) { m in
                            let locked = m == .fullAuto && !project.allowsFullAccess
                            option(m.title, locked ? project.fullAccessLocked : m.summary, on: m == project.approvalMode) {
                                Task { await engine.setApprovalMode(m, for: project); await engine.loadProjects() }
                            }
                            .disabled(locked)
                        }
                    }
                }
                // What a conversation hears about its pull request (docs/spec/17 §5).
                SettingRow(title: "Pull request news", subtitle: "Comments, failing checks and merges", last: true) {
                    let now = project.prEvents ?? .tell
                    choice(Self.prTitle(now)) {
                        ForEach([PrEvents.tell, .act, .off], id: \.self) { v in
                            option(Self.prTitle(v), on: v == now) { Task { await engine.setPrEvents(v, for: project) } }
                        }
                    }
                }
            }
        }
    }

    static func prTitle(_ events: PrEvents) -> String {
        switch events {
        case .tell: "Tell me"
        case .act: "The conversation works on it"
        case .off: "Only in the conversation's panel"
        }
    }

    // MARK: Folders

    private func folders(_ project: ProjectInfo) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            heading("Folders its conversations can use")
            ListCard {
                folderRow(name: project.name, path: project.path, symbol: "folder", access: "Its own")
                ForEach(project.folders ?? [], id: \.path) { f in
                    RowDivider(inset: 14)
                    folderRow(name: URL(fileURLWithPath: f.path).lastPathComponent, path: f.path, symbol: "link",
                              access: f.missing == true ? "Missing" : f.edit ? "Can edit" : "Read only", linked: f, project: project)
                }
                RowDivider(inset: 14)
                Button { addFolders(project) } label: {
                    HStack(spacing: 9) {
                        Image(systemName: "plus").font(.system(size: 11, weight: .medium)).frame(width: 16)
                        Text("Add folder…").font(.system(size: 13))
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(Color.dsFg2).padding(.horizontal, 14).frame(minHeight: 40).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Or drop folders here")
            }
            .overlay {
                RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).fill(dropping ? Color.accentColor.opacity(0.08) : .clear)
                    .strokeBorder(dropping ? Color.accentColor.opacity(0.6) : .clear, lineWidth: 1)
                    .padding(.horizontal, -14).allowsHitTesting(false)
            }
        }
        .dropDestination(for: URL.self) { urls, _ in
            link(urls, project)
            return !urls.isEmpty
        } isTargeted: { dropping = $0 }
    }

    private func folderRow(name: String, path: String, symbol: String, access: String, linked: ProjectInfo.LinkedFolder? = nil, project: ProjectInfo? = nil) -> some View {
        HStack(spacing: 9) {
            Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 16)
            Text(name).font(.system(size: 13)).lineLimit(1)
            Text(Self.tilde(path)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 8)
            if let linked, let project {
                Menu {
                    Button { setEdit(linked, false, project) } label: {
                        if !linked.edit { Label("Read only", systemImage: "checkmark") } else { Text("Read only") }
                        Text("Conversations read it; Piopio asks before changing anything there")
                    }
                    Button { setEdit(linked, true, project) } label: {
                        if linked.edit { Label("Can edit", systemImage: "checkmark") } else { Text("Can edit") }
                        Text("Changed under the project's permissions, like its own folder")
                    }
                    Divider()
                    Button("Reveal in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)]) }
                    Button("Unlink") { Task { await engine.unlinkFolder(linked.path, from: project) } }
                } label: { Text(access).font(.system(size: 12)) }
                    .menuStyle(.button).buttonStyle(ChipStyle()).menuIndicator(.hidden).fixedSize()
                    .foregroundStyle(linked.edit ? Color.dsFg2 : Color.dsFg2)
                    .accessibilityLabel("\(name): \(access)")
            } else {
                Text(access).font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.trailing, 6)
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 40)
        .help(path)
    }

    private func addFolders(_ project: ProjectInfo) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = true
        panel.prompt = "Link"
        panel.message = "Folders to link to \(project.name). They start as read only."
        guard panel.runModal() == .OK else { return }
        link(panel.urls, project)
    }

    private func link(_ urls: [URL], _ project: ProjectInfo) {
        let dirs = urls.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
        guard !dirs.isEmpty else { error = "Only folders can be linked."; return }
        Task {
            error = nil
            for url in dirs {
                do { try await engine.linkFolder(url, edit: false, to: project) }
                catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
            }
        }
    }

    private func setEdit(_ f: ProjectInfo.LinkedFolder, _ edit: Bool, _ project: ProjectInfo) {
        guard f.edit != edit else { return }
        Task {
            do { try await engine.linkFolder(URL(fileURLWithPath: f.path), edit: edit, to: project) }
            catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }

    // MARK: Code

    /// Project scripts (docs/spec/52 PJ1): the check, Setup in each new worktree, Archive before one goes.
    @ViewBuilder private func code(_ project: ProjectInfo) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            heading("While it works")
            ListCard { CheckAfterEditsRow(engine: engine, project: project) }
        }
        VStack(alignment: .leading, spacing: 2) {
            heading("Worktrees")
            ListCard {
                ProjectScriptRow(engine: engine, project: project, kind: .setup)
                ProjectScriptRow(engine: engine, project: project, kind: .archive)
            }
        }
    }

    // MARK: Permissions

    /// Trust, the commands' network and the always-allowed rules (docs/spec/45 SA1).
    @ViewBuilder private func permissions(_ project: ProjectInfo) -> some View {
        ListCard {
            if project.trustMatters || project.trust != .undecided {
                SettingRow(title: "Trust this project", subtitle: Self.trustSubtitle(project)) {
                    choice(project.trust == .trusted ? "Trusted" : project.trust == .untrusted ? "Not trusted" : "Not decided") {
                        option("Trusted", on: project.trust == .trusted) { Task { await engine.setTrust(true, for: project) } }
                        option("Not trusted", on: project.trust == .untrusted) { Task { await engine.setTrust(false, for: project) } }
                    }
                    .accessibilityLabel("Trust this project")
                }
            }
            // docs/spec/39: Filtered for a project you added or cloned until you trust it; Off only by hand.
            SettingRow(title: "Commands' network", subtitle: Self.networkSubtitle(project.network ?? .open), last: true) {
                NeutralSegmented(selection: Binding(get: { project.network ?? .open }, set: { value in Task { await engine.setNetwork(value, for: project) } }), options: [(.open, "Open"), (.filtered, "Filtered"), (.off, "Off")])
                    .accessibilityLabel("Commands' network")
                    .fixedSize()
            }
        }
        VStack(alignment: .leading, spacing: 2) {
            heading("Always allowed")
            if project.rules.isEmpty {
                FinePrint("Nothing yet. “Always for …” on an approval card adds a rule here.").padding(.top, 4)
            } else {
                ListCard {
                    ForEach(project.rules) { rule in
                        ruleRow(rule, project)
                        if rule.id != project.rules.last?.id { RowDivider(inset: 14) }
                    }
                }
            }
        }
    }

    private func ruleRow(_ rule: ApprovalRule, _ project: ProjectInfo) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(rule.pattern).font(.system(size: 12.5, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                Text(Self.ruleKind(rule.kind)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            Spacer(minLength: 16)
            Button("Remove") { Task { await engine.removeRule(rule, from: project) } }
                .buttonStyle(ChipStyle())
                .help("Remove this rule: it will ask again")
                .accessibilityLabel("Remove \(rule.pattern)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    static func ruleKind(_ kind: ApprovalRuleKind) -> String {
        switch kind {
        case .command: "Command, with any arguments"
        case .tool: "Tool"
        case .host: "Site its commands may reach"
        case .path: "Path"
        }
    }

    /// What trusting it changes here: its own setup loads, its commands' network opens, or both (docs/spec/39).
    static func trustSubtitle(_ project: ProjectInfo) -> String {
        let setup = "its .pi and Claude Code setup loads", network = "its commands reach any site, and Full auto is available"
        switch (project.needsTrust, project.network == .filtered) {
        case (true, true): return "Trusted: \(setup), \(network)"
        case (false, true): return "Trusted: \(network)"
        case (true, false): return "Trusted: \(setup) (extensions, hooks, MCP servers, prompts and skills)"
        case (false, false): return "Whether its .pi and Claude Code setup loads"
        }
    }

    /// What each choice of the commands' network means (docs/spec/39).
    static func networkSubtitle(_ network: ProjectNetwork) -> String {
        switch network {
        case .open: return "Commands reach any site"
        case .filtered: return "Only package registries, GitHub and the sites you allow; others ask"
        case .off: return "Only this Mac (localhost); trusting the project doesn't turn it on. Claude Code, Codex and Antigravity aren't covered"
        }
    }
}

/// The project's check after the agent's edits (docs/spec/05-build "Diagnostics", roadmap PAR5): what was detected, a
/// command of the user's, or off. When the agent edited files, the check runs before it answers, and the errors in those
/// files go back to it.
struct CheckAfterEditsRow: View {
    let engine: EngineController
    let project: ProjectInfo
    var last = true
    @State private var editing = false
    @State private var draft = ""

    private var check: ProjectInfo.Check { project.check ?? .init(command: nil, source: .auto) }

    var body: some View {
        SettingRow(title: "Check after edits", subtitle: line, last: last) {
            Menu {
                Button { Task { await engine.setCheck(nil, for: project) } } label: {
                    if check.source == .auto { Label("Automatic", systemImage: "checkmark") } else { Text("Automatic") }
                    Text(check.source == .auto ? (check.command ?? "Nothing found in this project") : "The project's type checker or compiler")
                }
                Button {
                    draft = check.command ?? ""
                    editing = true
                } label: {
                    if check.source == .set { Label("Command…", systemImage: "checkmark") } else { Text("Command…") }
                    Text("A command of your own")
                }
                Button { Task { await engine.setCheck("", for: project) } } label: {
                    if check.source == .off { Label("Off", systemImage: "checkmark") } else { Text("Off") }
                }
            } label: { Text(title).font(.system(size: 13)) }
                .menuStyle(.button).buttonStyle(ChipStyle()).menuIndicator(.hidden).fixedSize()
        }
        .alert("Check after edits", isPresented: $editing) {
            TextField("pnpm run typecheck", text: $draft)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let command = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                Task { await engine.setCheck(command.isEmpty ? nil : command, for: project) }
            }
        } message: {
            Text("Runs in the project folder when the agent has edited files, before it answers. New errors go back to it (in the files it changed, or in others its changes broke), twice at most.")
        }
    }

    private var title: String {
        switch check.source {
        case .auto: return check.command == nil ? "Automatic · none found" : "Automatic"
        case .set: return "Command"
        case .off: return "Off"
        }
    }

    private var line: String {
        switch check.source {
        // A detected check runs the repository's own scripts, so the engine waits for trust (projects.ts checkFor).
        case .auto where project.network == .filtered && check.command != nil: return "Runs \(check.command!) once you trust this project"
        case .auto, .set: return check.command.map { "Runs \($0)" } ?? "Nothing to run: set a command"
        case .off: return "The agent sees errors only when it runs a build"
        }
    }
}

/// A project script (docs/spec/52 PJ1): Setup runs once in each new worktree, after its heavy folders came over as
/// clones (`node_modules` and the like); Archive runs in one before it's removed, with 2 minutes to finish. One command
/// line each; neither runs before the project is trusted, and both run in its sandbox and network (PJ3).
struct ProjectScriptRow: View {
    enum Kind { case setup, archive }

    let engine: EngineController
    let project: ProjectInfo
    let kind: Kind
    @State private var editing = false
    @State private var draft = ""

    private var command: String? { kind == .setup ? project.scripts?.setup : project.scripts?.archive }
    private var name: String { kind == .setup ? "Setup" : "Archive" }

    var body: some View {
        SettingRow(title: name, subtitle: line, last: kind == .archive) {
            Menu {
                Button {
                    draft = command ?? ""
                    editing = true
                } label: {
                    if command != nil { Label("Command…", systemImage: "checkmark") } else { Text("Command…") }
                    Text(kind == .setup ? "Runs once in each new worktree" : "Runs in a worktree before it's removed")
                }
                Button { Task { await engine.setScript(kind == .setup ? "setup" : "archive", nil, for: project) } } label: {
                    if command == nil { Label("None", systemImage: "checkmark") } else { Text("None") }
                }
            } label: { Text(command == nil ? "None" : "Command").font(.system(size: 13)) }
                .menuStyle(.button).buttonStyle(ChipStyle()).menuIndicator(.hidden).fixedSize()
        }
        .alert(name, isPresented: $editing) {
            TextField(kind == .setup ? "pnpm install --offline" : "docker compose down", text: $draft)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let line = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                Task { await engine.setScript(kind == .setup ? "setup" : "archive", line.isEmpty ? nil : line, for: project) }
            }
        } message: {
            Text(kind == .setup
                ? "One command line, run in each new worktree after node_modules, .build, Pods, .venv and target are copied from the project as clones. The conversation's first message waits for it, 10 minutes at most. It runs in the sandbox, like the agent's commands."
                : "One command line, run in a worktree before it's removed (Discard, Merge into base), with 2 minutes to finish: stop its containers, drop its database. It runs in the sandbox, like the agent's commands.")
        }
    }

    private var line: String {
        guard let command else {
            return kind == .setup ? "Nothing runs in a new worktree; the heavy folders still come over as clones" : "Nothing runs before a worktree is removed"
        }
        // Scripts are the project's own code: the engine waits for trust (docs/spec/52 PJ3, projects.ts scriptsFor).
        if project.scriptsWaitForTrust == true { return "Runs \(command) once you trust this project" }
        return "Runs \(command)"
    }
}

// MARK: The editor

/// AGENTS.md or NOTES.md while the sheet is open. It saves half a second after you stop typing and when you leave; the
/// file is made by its first words, never by looking at it. A change on disk reloads it with nothing typed; with your
/// edits pending it's a `conflict`, to combine them with the new lines (conversations add lines to memory) or keep yours.
@MainActor @Observable final class ProjectFileDraft {
    let url: URL
    var text: String
    /// The file as last read or written here.
    private(set) var base: String
    /// The file when it was opened (Undo all).
    let original: String
    /// What's on disk when it changed under your edits.
    private(set) var conflict: String?
    private(set) var status = ""
    @ObservationIgnored private var saveTask: Task<Void, Never>?

    init(url: URL) {
        self.url = url
        let now = Self.read(url)
        text = now
        base = now
        original = now
    }

    private static func read(_ url: URL) -> String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }

    /// The two sides put together, when their lines don't clash.
    var merged: String? { conflict.flatMap { LineMerge.merge(base: base, theirs: $0, mine: text) } }

    func scheduleSave() {
        guard conflict == nil, text != base else { return }
        status = "Saving…"
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled else { return }
            saveNow()
        }
    }

    func saveNow() {
        saveTask?.cancel()
        guard conflict == nil else { return }
        guard text != base else {
            if !status.isEmpty { status = "Saved" }
            return
        }
        let disk = Self.read(url)
        guard disk == base else { return clash(disk) }
        do {
            try text.write(to: url, atomically: true, encoding: .utf8)
            base = text
            status = "Saved"
        } catch {
            status = "Couldn't save: \(error.localizedDescription)"
        }
    }

    func poll() {
        guard conflict == nil else { return }
        let disk = Self.read(url)
        guard disk != base else { return }
        if text == base {
            base = disk
            text = disk
        } else {
            clash(disk)
        }
    }

    func reload() {
        guard let disk = conflict else { return }
        base = disk
        text = disk
        conflict = nil
        status = "Saved"
    }

    func keep(_ result: String) {
        guard let disk = conflict else { return }
        base = disk
        conflict = nil
        text = result
        saveNow()
    }

    private func clash(_ disk: String) {
        conflict = disk
        status = "Not saved: the file changed"
    }
}

/// The file as a section of the sheet: plain markdown in a monospaced font.
struct ProjectFileEditor: View {
    let project: ProjectInfo
    let file: ProjectFile
    @Bindable var draft: ProjectFileDraft

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(file.title).font(.system(size: 17, weight: .semibold)).accessibilityAddTraits(.isHeader)
                Text(file.name(project)).font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.dsFg2)
                Spacer()
                Button(action: open) {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.up.forward.square").font(.system(size: 12))
                        Text("Open in \(Editor.preferred?.name ?? "default app")")
                    }
                }
                .buttonStyle(ChipStyle())
                .keyboardShortcut("o", modifiers: .command)
            }
            .padding(.leading, 28).padding(.trailing, 22).padding(.top, 20).padding(.bottom, 12)
            if draft.conflict != nil { conflictBar }
            TextEditor(text: $draft.text)
                .font(.system(size: 12.5, design: .monospaced))
                .lineSpacing(4)
                .scrollContentBackground(.hidden)
                .accessibilityLabel(file.title)
                .overlay(alignment: .topLeading) {
                    if draft.text.isEmpty {
                        Text(file.placeholder).font(.system(size: 12.5, design: .monospaced)).lineSpacing(4).foregroundStyle(Color.dsFg3)
                            .padding(.horizontal, 5).allowsHitTesting(false)
                    }
                }
                .padding(.leading, 23).padding(.trailing, 8).padding(.vertical, 6)
        }
        .onAppear { draft.poll() }
        .onChange(of: draft.text) { draft.scheduleSave() }
        .onDisappear { draft.saveNow() }
        .task {
            // Watch the file: conversations add to memory, and you may have it open elsewhere.
            for await _ in FileWatch.changes([draft.url]) { draft.poll() }
        }
    }

    private func open() {
        draft.saveNow()
        guard draft.conflict == nil else { return }
        if !FileManager.default.fileExists(atPath: draft.url.path) { try? file.starter(project).write(to: draft.url, atomically: true, encoding: .utf8) }
        openInEditor(draft.url)
    }

    private var conflictBar: some View {
        HStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle").font(.system(size: 12))
            Text("\(file.name(project)) changed while you were editing.").font(.system(size: 12))
                .help("A conversation changed it, or another app")
            Spacer(minLength: 8)
            if let merged = draft.merged {
                Button("Use theirs and mine") { draft.keep(merged) }.buttonStyle(PillStyle(compact: true))
            } else {
                Button("Reload") { draft.reload() }.buttonStyle(PillStyle(compact: true))
            }
            Button("Keep mine") { draft.keep(draft.text) }.buttonStyle(PillStyle(compact: true))
        }
        .foregroundStyle(Color.dsWarn)
        .padding(.horizontal, 28).padding(.vertical, 9)
        .background(Color.dsWarn.opacity(0.1))
    }
}

/// The file's half of the sheet's foot: whether it's saved, how much of memory is read, Undo all.
struct ProjectFileStatus: View {
    let file: ProjectFile
    let draft: ProjectFileDraft

    var body: some View {
        Text(draft.status).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
        Spacer()
        if file == .memory, !draft.text.isEmpty { meter }
        if draft.text != draft.original {
            Button("Undo all") { draft.text = draft.original }
                .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                .help("Put back what was there when you opened it")
        }
    }

    /// "410 of ~6,000 characters read every turn", and a 3 pt bar; amber past the limit.
    private var meter: some View {
        let count = draft.text.count
        let over = count > ProjectFile.memoryLimit
        return HStack(spacing: 8) {
            Text("\(count.formatted()) of ~\(ProjectFile.memoryLimit.formatted()) characters\(over ? ": the end isn't read" : " read every turn")")
                .font(.system(size: 12)).foregroundStyle(over ? Color.dsWarn : Color.dsFg2).fixedSize()
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.dsChip)
                    Capsule().fill(over ? Color.dsWarn : Color.dsFg2).frame(width: g.size.width * min(1, Double(count) / Double(ProjectFile.memoryLimit)))
                }
            }
            .frame(width: 60, height: 3)
        }
        .help("Each turn reads the first ~\(ProjectFile.memoryLimit.formatted()) characters; the rest stays in the file.")
    }
}

// MARK: Automations here

/// What starts work in a project on its own (docs/spec/27 AU10): automations Piopio runs here. They live in
/// Automations; the project's settings show them and lead there.
struct ProjectAutomationsLink: View {
    let engine: EngineController
    let project: ProjectInfo
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let mine = engine.automations.filter { $0.project == project.id }
        VStack(alignment: .leading, spacing: 10) {
            Text(mine.isEmpty
                 ? "Nothing starts work here on its own yet. Ask Piopio in a conversation here (“every Monday, a brief on our competitors”), or make one in Automations."
                 : "Each run is a new conversation with Piopio in this project. Ask Piopio to change them, or open one.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            ForEach(mine) { a in
                Button { select(.automation(a.id)) } label: {
                    HStack(spacing: 8) {
                        Text(a.name).font(.system(size: 13)).foregroundStyle(a.enabled ? Color.dsFg : Color.dsFg2).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(a.enabled ? a.label : "Paused").font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            Button(mine.isEmpty ? "Open Automations ›" : "\(mine.count) automation\(mine.count == 1 ? "" : "s") work here ›") { select(.automations(project.id)) }
                .buttonStyle(.plain).foregroundStyle(Color.accentColor).font(.system(size: 12))
        }
    }

    private func select(_ item: SidebarItem) {
        dismiss()
        NotificationCenter.default.post(name: .selectItem, object: item.raw)
    }
}
