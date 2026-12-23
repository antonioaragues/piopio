import AppKit
import PiopioKit
import SwiftUI

/// The start step's button, shared with OnboardingView, which draws it.
@MainActor @Observable final class OnboardingStartState {
    var starting = false
    var canStart = false
    var go: (() -> Void)?
}

/// Where to start (docs/spec/54 §3.6): a box already filled in with a first thing to ask, and three to choose from,
/// the ones that go with your picks first. Start sends it and opens the conversation.
struct OnboardingFirst: View {
    let model: OnboardingModel
    let state: OnboardingStartState
    let done: (SidebarItem?) -> Void
    @State private var picked: OnboardingStart?
    @State private var text = ""
    @State private var projectId: String?
    @State private var files: [PendingAttachment] = []
    @State private var trusts = false
    @State private var error: String?
    @State private var templates: [AgentTemplate] = []

    private var engine: EngineController { model.engine }
    private var briefing: AgentTemplate? { model.briefingModel == nil ? nil : templates.first { $0.id == "daily-briefing" } }
    private var offered: [OnboardingStart] { OnboardingStart.offered(for: model.wants, briefing: briefing != nil) }
    private var current: OnboardingStart { picked.flatMap { offered.contains($0) ? $0 : nil } ?? offered[0] }
    private var project: ProjectInfo? { model.projects.first { $0.id == projectId } ?? model.projects.first }

    /// The coding agent that would refuse to work in this project, by name: they wait for trust (docs/spec/39 §6).
    private var blockedAgent: String? {
        guard current == .explain, let project, project.network == .filtered, let ref = model.conversation, model.isCodingAgent(ref) else { return nil }
        return engine.model(ref)?.providerName ?? "This coding agent"
    }

    private var canStart: Bool {
        (current == .briefing || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) && (blockedAgent == nil || trusts)
    }

    var body: some View {
        Group {
            if model.conversation == nil { nothing } else { ready }
        }
        .task {
            templates = await engine.agentTemplates()
            fill()
        }
    }

    /// Not now, and nothing was connected: said here, not when a message fails.
    private var nothing: some View {
        NestTitle(title: "I still need something to think with", line: "Choose it now, or look around first. I’ll remind you when you write to me.")
    }

    // MARK: Ready

    private var ready: some View {
        VStack(alignment: .leading, spacing: 22) {
            NestTitle(title: "I’m settled in.\nWhere do we start?")
            box
            if let blockedAgent, let project {
                NestTrust(title: "I know what’s inside \(project.name), and I trust it", line: "\(blockedAgent) only works in folders you trust.", on: $trusts)
            }
            VStack(spacing: 2) {
                ForEach(offered, id: \.self) { option in
                    Button { pick(option) } label: {
                        Text("\(Text(option.title(hasProject: project != nil)).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg)) · \(option.line(hasProject: project != nil))")
                            .font(.system(size: 14)).foregroundStyle(Color.dsFg2)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 14).padding(.vertical, 11)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(option == current ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(option == current ? .isSelected : [])
                }
            }
            .padding(.horizontal, -14)
            NestError(text: error)
        }
        .onAppear { fill(); arm() }
        .onChange(of: canStart) { _, _ in arm() }
        .onChange(of: current) { _, _ in arm() }
    }

    private var box: some View {
        VStack(alignment: .leading, spacing: 14) {
            if current == .briefing {
                // An agent gets its instructions from the Daily briefing template: nothing to edit here.
                Text(OnboardingStart.briefing.prompt(project: nil)).font(.system(size: 16)).frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
            } else {
                TextField("Ask me anything", text: $text, axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 16)).lineLimit(2...6)
                    .onSubmit { if canStart { start() } }
                    .accessibilityLabel("Your first message")
            }
            if current == .documents, !files.isEmpty {
                Text(files.count == 1 ? files[0].name : "\(files.count) documents attached").font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle)
            }
            HStack(spacing: 10) {
                place
                Spacer(minLength: 8)
                brain
            }
            .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
        }
        .padding(.horizontal, 18).padding(.top, 18).padding(.bottom, 14)
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
        .shadow(color: .black.opacity(0.07), radius: 14, y: 8)
    }

    /// Where it happens: the project, the documents, or a new agent.
    @ViewBuilder private var place: some View {
        switch current {
        case .explain:
            if let project {
                if model.projects.count > 1 {
                    Menu(project.name) {
                        ForEach(model.projects.prefix(12)) { p in Button(p.name) { projectId = p.id; trusts = false; fill() } }
                    }
                    .menuStyle(.borderlessButton).fixedSize().modifier(Chip())
                    .accessibilityLabel("Project: \(project.name)")
                } else {
                    Text(project.name).lineLimit(1).modifier(Chip())
                }
            } else {
                Text("A folder you choose").modifier(Chip())
            }
        case .documents:
            Button(files.isEmpty ? "Attach Documents…" : "Change…") { _ = attach() }.buttonStyle(.plain).modifier(Chip())
        case .think: Text("No project").modifier(Chip())
        case .briefing: Text("New agent").modifier(Chip())
        }
    }

    private struct Chip: ViewModifier {
        func body(content: Content) -> some View {
            content.foregroundStyle(Color.dsFg).padding(.horizontal, 9).padding(.vertical, 4)
                .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
    }

    /// What it runs on, and a menu to change it when there's more than one.
    @ViewBuilder private var brain: some View {
        if let ref = current == .briefing ? model.briefingModel : model.conversation {
            if current != .briefing, model.choices.count > 1 {
                Menu(model.name(of: ref)) {
                    ForEach(model.choices, id: \.self) { choice in
                        Button("\(model.name(of: choice)) · \(model.provider(choice.provider)?.name ?? choice.provider)") {
                            model.chosen = choice
                            model.use(choice)
                        }
                    }
                }
                .menuStyle(.borderlessButton).fixedSize()
                .accessibilityLabel("Model: \(model.name(of: ref))")
            } else {
                Text(model.name(of: ref)).lineLimit(1)
            }
        }
    }

    // MARK: Choosing

    private func pick(_ option: OnboardingStart) {
        picked = option
        error = nil
        fill()
    }

    private func fill() { text = current.prompt(project: project?.name) }

    private func arm() {
        state.canStart = canStart
        state.go = { start() }
    }

    /// Asks for documents; false when you cancel or none can be read.
    private func attach() -> Bool {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.prompt = "Attach"
        guard panel.runModal() == .OK else { return false }
        var unread: [String] = [], loaded: [PendingAttachment] = []
        for url in panel.urls { do { loaded.append(try AttachmentLoader.load(url)) } catch { unread.append(error.localizedDescription) } }
        files = loaded
        error = unread.isEmpty ? nil : unread.joined(separator: " ")
        return !loaded.isEmpty && unread.isEmpty
    }

    // MARK: Starting

    private func start() {
        guard !state.starting, canStart else { return }
        if current == .documents, files.isEmpty, !attach() { return }
        state.starting = true
        error = nil
        Task {
            defer { state.starting = false }
            do {
                if let target = try await run(current) { done(target) }
            } catch {
                self.error = "I couldn’t start it: \((error as? EngineError)?.message ?? error.localizedDescription)"
            }
        }
    }

    private func run(_ option: OnboardingStart) async throws -> SidebarItem? {
        guard let conversation = model.conversation else { return nil }
        switch option {
        case .explain:
            guard let project else { return try await lookAtFolder() }
            if blockedAgent != nil { await engine.setTrust(true, for: project) }
            let ref = try await engine.createBuildSession(in: project, workOn: .current, mode: .readOnly, model: conversation)
            await send(ref)
            return .session(ref.id)
        case .documents, .think:
            guard let ref = await engine.createThread(model: conversation) else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine didn’t start the conversation.") }
            await send(ref, files: option == .documents ? files : [])
            try? await engine.refreshCatalog()
            return .chat(ref.id)
        case .briefing:
            guard let briefing else { return nil }
            let ref = try await engine.createAgent(name: briefing.name, template: briefing.id, avatar: briefing.avatar)
            _ = try? await engine.agentRunNow(ref, trial: true)
            UserDefaults.standard.set("Chat", forKey: "agentTab")
            return .agent(ref.id)
        }
    }

    /// "Look at a folder": it becomes a project. When a coding agent would need your trust first, it stays here to ask.
    private func lookAtFolder() async throws -> SidebarItem? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "Look at It"
        guard panel.runModal() == .OK, let url = panel.url else { return nil }
        let words = text
        guard let added = await model.addProject(url) else { throw EngineError(code: "INVALID", message: "\(url.lastPathComponent) can’t be opened.") }
        await engine.loadProjects()
        projectId = added.id
        text = words
        guard blockedAgent == nil else { return nil }
        return try await run(.explain)
    }

    private func send(_ ref: ContainerRef, files: [PendingAttachment] = []) async {
        let thread = engine.thread(ref)
        await thread.open()
        _ = await thread.send(text, attachments: files.map(\.attachment))
    }
}
