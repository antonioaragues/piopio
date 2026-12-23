import PiopioKit
import PiopioTranscript
import SwiftUI

/// The main window (docs/design/grey 9a): a sidebar flush to the window edge (Search, Home, Needs you, Projects,
/// Agents, Conversations) that collapses, and the content for what it selects. The item's type decides the view.
struct RootView: View {
    let engine: EngineController
    @AppStorage("sidebarItem") private var itemRaw = "home"
    @AppStorage("sidebarWidth") private var sidebarWidth = 236.0
    /// You dragged the sidebar's edge: your width wins over the one that follows the window.
    @AppStorage("sidebarWidthSet") private var sidebarWidthSet = false
    @AppStorage("sidebarCollapsed") private var sidebarCollapsed = false
    /// The agent you had open last: the sidebar's Agents row opens it.
    @AppStorage("lastAgent") private var lastAgent = ""
    @State private var fullScreen = false
    /// The page on screen lays out its own content cards (a conversation beside a flat panel).
    @State private var pageOwnsCard = false
    @State private var availableWidth = 1280.0
    /// Hidden because the window got too narrow for it (not your choice): it comes back when the window widens.
    @State private var sidebarAutoHidden = false
    /// Below this the sidebar steps aside so the conversation keeps a readable width.
    static let narrowWindow = 860.0
    private var sidebarHidden: Bool { sidebarCollapsed || sidebarAutoHidden }
    @State private var sidebarDragStart: Double?
    @State private var showOnboarding = false
    /// Where onboarding opens: hello on first run, the plans from Run setup again (docs/spec/54 OB7).
    @State private var onboardingStart: OnboardingView.Step = .hello
    /// The conversation that asked for New project (Continue in › New Project…): it continues in the new folder.
    @State private var continuing: ContainerRef?
    /// Shared by the start pages' card and the conversations' composer (the move into place when starting).
    @Namespace private var composerSpace
    @State private var palette: CommandPalette.Mode?
    @State private var paletteQuery = ""
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openSettings) private var openSettings

    private var item: SidebarItem { SidebarItem(raw: itemRaw) }
    /// The project settings sheet, when open.
    @State private var projectSheet: ProjectSheet?
    /// Until you drag it, the sidebar follows the window: 236 pt, up to 300 in a wide one, so long titles get room
    /// (ux-ui audit 2026-12-12). A width saved before this counts as yours.
    private var shownSidebarWidth: Double {
        sidebarWidthSet || sidebarWidth != 236 ? sidebarWidth : min(300, max(236, availableWidth * 0.2))
    }

    private var itemBinding: Binding<SidebarItem> { Binding(get: { SidebarItem(raw: itemRaw) }, set: { itemRaw = $0.raw }) }

    var body: some View {
        HStack(spacing: 0) {
            if !sidebarHidden {
            // On the window itself, with no line: the content card beside it does the separating.
            MainSidebar(engine: engine, item: itemBinding)
                .frame(width: min(shownSidebarWidth, max(200, availableWidth * 0.28)))
                .frame(maxHeight: .infinity, alignment: .top)
                .overlay(alignment: .trailing) {
                    Rectangle().fill(Color.clear).frame(width: 7).contentShape(Rectangle())
                        .gesture(DragGesture().onChanged { value in
                            if sidebarDragStart == nil { sidebarDragStart = shownSidebarWidth }
                            sidebarWidthSet = true
                            sidebarWidth = min(340, max(200, (sidebarDragStart ?? sidebarWidth) + value.translation.width))
                        }.onEnded { _ in sidebarDragStart = nil })
                        .accessibilityLabel("Sidebar width").accessibilityValue("\(Int(shownSidebarWidth)) points")
                        .accessibilityAdjustableAction { direction in sidebarWidthSet = true; sidebarWidth = min(340, max(200, shownSidebarWidth + (direction == .increment ? 20 : -20))) }
                        .help("Drag to resize the sidebar")
                }
                .transition(.move(edge: .leading))
            }
            // The content (docs/design/card-layout): a card over the window, 8pt from its edges (the sidebar gives the
            // air on the left). Conversations and the agents' column lay out their own cards beside flat panels.
            VStack(spacing: 0) {
                if engine.isLost { EngineBanner(engine: engine).padding(.bottom, CardLayout.margin) }
                if let hidden = hiddenArea { HiddenAreaBar(area: hidden) }
                Group {
                    if engine.isMaintaining { ProgressView("Saving or restoring Piopio data…").frame(maxWidth: .infinity, maxHeight: .infinity) }
                    else {
                        content.id(engine.dataGeneration)
                            .environment(\.composerSpace, composerSpace)
                            .environment(\.startBack, { back() })
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentCard(!pageOwnsCard)
                .onPreferenceChange(OwnsContentCardKey.self) { pageOwnsCard = $0 }
            }
            .padding([.top, .bottom, .trailing], CardLayout.margin)
            .padding(.leading, sidebarHidden ? CardLayout.margin : 0)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Color.dsSide)
        .overlay(alignment: .topLeading) {
            // Where the sidebar has them (docs/design/history-nav A); in full screen there are no traffic lights to make room for.
            if sidebarHidden { TopBarControls().frame(height: Shell.barHeight).padding(.leading, Shell.controlsLeading(fullScreen: fullScreen)) }
        }
        .background { TrafficLightsPosition() }
        .modifier(ShellEvents(fullScreen: $fullScreen, toggleSidebar: toggleSidebar))
        .environment(\.sidebarControl, SidebarControl(collapsed: sidebarHidden, fullScreen: fullScreen, toggle: toggleSidebar))
        .onGeometryChange(for: Double.self) { $0.size.width } action: { width in
            // Crossing the line hides or brings back the sidebar; a toggle in between is yours and stays.
            let wasNarrow = availableWidth < Self.narrowWindow, narrow = width < Self.narrowWindow
            availableWidth = width
            guard narrow != wasNarrow else { return }
            withAnimation(.easeOut(duration: 0.18)) { sidebarAutoHidden = narrow }
        }
        .ignoresSafeArea(.container, edges: .top)
        .overlay(alignment: .top) {
            if let mode = palette, engine.status == .ready {
                ZStack(alignment: .top) {
                    Color.black.opacity(0.08).ignoresSafeArea().onTapGesture { palette = nil }
                    CommandPalette(engine: engine, thread: selectedThread, conversation: shownConversation, close: { palette = nil }, newThread: newChat, openThread: open(_:item:), openResult: openSearch, mode: mode, query: paletteQuery)
                        .padding(.top, 96)
                }
            }
        }
        .modifier(FileViewerSheet())
        .modifier(VisualViewerSheet())
        // The conversation start page (docs/spec/18 §4, §16): ⌘N and compose open it with no project; a project's +
        // (and ⌘O) open it with that project chosen.
        .onReceive(NotificationCenter.default.publisher(for: .newThread)) { _ in newChat() }
        .onReceive(NotificationCenter.default.publisher(for: .newChat)) { _ in newChat() }
        .onReceive(NotificationCenter.default.publisher(for: .newBuildSession)) { note in
            guard let id = note.object as? String, engine.projects.contains(where: { $0.id == id }) else { return }
            startConversation(target: "project:" + id)
        }
        .onReceive(NotificationCenter.default.publisher(for: .openProject)) { note in openFolder(note.object as? URL) }
        .modifier(ProjectSettingsHost(engine: engine, item: itemBinding, sheet: $projectSheet))
        .modifier(CloneHost(engine: engine, item: itemBinding))
        .modifier(MigrationReportHost(engine: engine))
        // The conversation start page's box follows the page (also from a link or a saved selection): a project's has that
        // project chosen, the plain one no project.
        .onChange(of: itemRaw, initial: true) { _, raw in
            let target = UserDefaults.standard.string(forKey: "homeTarget") ?? "chat"
            switch SidebarItem(raw: raw) {
            case .project(let id): openProject(id)
            case .newSession(let id): UserDefaults.standard.set("project:" + id, forKey: "homeTarget")
            // ⌘N and compose start with no project: a project (or, before docs/spec/26, a team) left chosen doesn't stick.
            case .start(.chat) where target.hasPrefix("project:") || target.hasPrefix("team:"): UserDefaults.standard.set("chat", forKey: "homeTarget")
            default: break
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .selectBuildSession)) { note in
            if let id = note.object as? String { itemRaw = SidebarItem.session(id).raw }
        }
        .modifier(StartSheets(engine: engine, item: itemBinding, continuing: $continuing))
        .modifier(OutsideConsentSheets(engine: engine))
        .onReceive(NotificationCenter.default.publisher(for: .selectThread)) { note in
            guard let id = note.object as? String else { return }
            itemRaw = (engine.item(for: id) ?? .chat(id)).raw
        }
        .onReceive(NotificationCenter.default.publisher(for: .selectItem)) { note in
            if let raw = note.object as? String { itemRaw = raw }
        }
        .onReceive(NotificationCenter.default.publisher(for: .showPalette)) { note in
            paletteQuery = (note.object as? String) ?? ""
            palette = (note.object as? Bool) == true || note.object is String ? .messages : .all
        }
        .onChange(of: itemRaw) { old, new in
            engine.selectedThreadId = item.engineId
            PageNavigator.shared.moved(from: old, to: new)
        }
        .onAppear {
            engine.selectedThreadId = item.engineId
            PageNavigator.shared.engine = engine
            PageNavigator.shared.start(at: itemRaw)
            WindowOpener.shared.openMain = { [openWindow] in openWindow(id: "main") }
            WindowOpener.shared.openSettings = { [openSettings] in openSettings() }
            WindowOpener.shared.openAbout = { [openWindow] in openWindow(id: AboutView.windowID) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .setMode)) { note in
            // Older entry points (automation, links) name a mode: the closest place in the one sidebar.
            guard let m = note.object as? AppMode else { return }
            switch m {
            case .build: itemRaw = SidebarItem.index(.projects).raw
            case .chat: itemRaw = SidebarItem.home.raw
            case .agents:
                if let id = UserDefaults.standard.string(forKey: "agentSelection") ?? UserDefaults.standard.string(forKey: "lastAgent"), engine.agents.contains(where: { $0.ref.id == id }) { itemRaw = SidebarItem.agent(id).raw } else { itemRaw = SidebarItem.index(.agents).raw }
            }
        }
        .onChange(of: engine.status) { _, status in
            guard status == .ready, !showOnboarding else { return }
            // First run only (docs/spec/15): people who used Piopio before areas existed keep everything and get a tip.
            let forced = ProcessInfo.processInfo.environment["PIOPIO_DEMO_WELCOME"] == "1"
            switch WelcomeGate.decide(done: Areas.welcomeDone, hasHistory: hasHistory, forced: forced) {
            case .show:
                showOnboarding = true
                FirstRunTipsStore.shared.activate()
            case .existingUser:
                Areas.welcomeDone = true
                Areas.shared.showsTip = true
            case .done: break
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .runSetupAgain)) { _ in
            WindowOpener.shared.showMain()
            onboardingStart = .plans
            showOnboarding = true
        }
        // What's under onboarding takes no keys (Home's box had the focus) and isn't read out.
        .disabled(showOnboarding)
        .accessibilityHidden(showOnboarding)
        .overlay {
            if showOnboarding {
                OnboardingView(engine: engine, startAt: onboardingStart) { target in
                    onboardingStart = .hello
                    Areas.welcomeDone = true
                    withAnimation(.easeOut(duration: 0.25)) { showOnboarding = false }
                    if let target { itemRaw = target.raw }
                }
                .transition(.opacity)
                .ignoresSafeArea()
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch engine.status {
        case .starting:
            VStack(spacing: 10) {
                ProgressView().controlSize(.small)
                Text("Starting the local engine…").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed(let message) where !engine.wasReady:
            EmptyState(label: "Local engine", title: "The engine didn't start", message: message) {
                HStack {
                    Button("Try Again") { Task { await engine.start() } }.buttonStyle(PillStyle(kind: .primary))
                    Button("Show Logs") { engine.revealLogs() }.buttonStyle(PillStyle())
                }
            }
        default:
            page
        }
    }

    @ViewBuilder private var page: some View {
        switch item {
        case .home:
            HomeView(engine: engine, item: itemBinding)
        case .index(.projects) where engine.projects.isEmpty && !Areas.shared.contains(.build):
            HatchEmpty(title: "Chat about a folder", message: "Add a folder and ask about what's in it: notes, documents, a project. Chats read its files; they don't run commands.") {
                Button("Add a Folder…") { BuildActions.addFolderToChat(engine: engine) { itemRaw = SidebarItem.session($0).raw } }.buttonStyle(PillStyle(kind: .primary))
            }
        case .index(.projects) where engine.projects(in: .build).isEmpty:
            BuildFirstRun(engine: engine, item: itemBinding)
        case .index(.projects):
            ProjectsIndex(engine: engine, item: itemBinding)
        case .project:
            // Redirected at once (below): its New conversation page, board or settings.
            ConversationStart(engine: engine, item: itemBinding)
        case .board(let id):
            ProjectBoardPage(engine: engine, projectId: id, item: itemBinding)
        case .automations(let filter):
            AutomationsPage(engine: engine, filter: filter, item: itemBinding)
        case .automation(let id):
            AutomationPage(engine: engine, id: id, item: itemBinding)
                .id(id)
        case .factories:
            FactoriesPage(engine: engine, item: itemBinding)
        case .factory(let id):
            FactoryPage(engine: engine, id: id, item: itemBinding).id(id)
        case .factoryJob(let id):
            FactoryJobPage(engine: engine, id: id, item: itemBinding).id(id)
        case .library:
            LibraryPage(engine: engine, item: itemBinding)
        case .app(let path):
            AppPage(engine: engine, path: path).id(path)
        case .overview(let agent):
            OverviewPage(engine: engine, agent: agent, item: itemBinding).id(agent ?? "")
        case .whatsNew(let version):
            if let release = WhatsNew.shared.release(version) {
                WhatsNewPage(version: version, content: release.content, date: release.date.map(WhatsNew.date), earlier: WhatsNew.shared.earlier(than: version), back: back)
                    .id(version)
            } else {
                missing
            }
        case .update:
            if let info = AppUpdater.shared.pending?.info {
                WhatsNewPage(version: info.version, content: info.notes, preInstall: true, back: back)
            } else {
                // Installed or gone (Sparkle's window took it): back to where you were.
                Color.clear.onAppear { back() }
            }
        case .index(.agents) where engine.agents.isEmpty:
            AgentsFirstRun(engine: engine, item: itemBinding)
        case .index(.chats) where engine.threads.isEmpty:
            ChatFirstRun(engine: engine, item: itemBinding)
        case .index(let section):
            SectionIndex(engine: engine, section: section, item: itemBinding)
        case .session(let id):
            if let summary = engine.buildSessions.first(where: { $0.ref.id == id }) {
                BuildSessionView(engine: engine, session: engine.thread(summary.ref), summary: summary, chatLens: summary.profile == .chat)
                    .id(id)
            } else {
                missing
            }
        case .chat(let id):
            // A conversation about an app opens the app, with the conversation beside it (docs/spec/35 §15).
            if let summary = engine.threads.first(where: { $0.ref.id == id }), let app = summary.app, FileManager.default.fileExists(atPath: app) {
                AppPage(engine: engine, path: app).id(app)
            } else if let summary = engine.threads.first(where: { $0.ref.id == id }) {
                ThreadView(engine: engine, thread: engine.thread(summary.ref), summary: summary)
                    .id(id)
            } else {
                missing
            }
        case .agent(let id):
            if let summary = engine.agents.first(where: { $0.ref.id == id }) {
                // Your agents are in the sidebar (docs/spec/18 §21): the page fills the card.
                AgentPage(engine: engine, summary: summary, selection: agentSelection).id(id)
                .onAppear { lastAgent = id }
                .onChange(of: id) { _, now in lastAgent = now }
            } else {
                missing
            }
        // One case for both, so choosing another project in the box keeps the page (and what's typed).
        case .start(.chat), .newSession:
            ConversationStart(engine: engine, item: itemBinding)
        case .start(.project):
            NewProjectPage(engine: engine, continuing: continuing) { project in
                let from = continuing
                continuing = nil
                guard let project else { back(); return }
                if let from {
                    // Back to that conversation; it moves on to the new folder's once that has started.
                    itemRaw = (engine.item(for: from.id) ?? .chat(from.id)).raw
                    ContinueInMenu<EmptyView>.continueIn(engine, from, project)
                }
                // Its first conversation: the start page with the new project chosen.
                else { startConversation(target: "project:" + project.id) }
            }
        case .start(let kind):
            StartView(engine: engine, kind: kind, item: itemBinding)
        }
    }

    /// Back from a page you pass through (What's New, the update, a start page): where you were before it, as ‹ does.
    private func back() {
        if !PageNavigator.shared.goBack() { itemRaw = SidebarItem.home.raw }
    }

    /// The open item's area when it's hidden (opened from a notification, a link or an automation).
    private var hiddenArea: Area? {
        guard engine.status == .ready, !Areas.shared.set.shows(item, engine: engine) else { return nil }
        return Area(item: item, engine: engine)
    }

    /// Anything that says this Mac used Piopio before: a model, or something made.
    private var hasHistory: Bool {
        !engine.needsKey || !engine.projects.isEmpty || !engine.threads.isEmpty || !engine.agents.isEmpty
    }

    /// The item is gone (deleted elsewhere) or not in the catalog yet.
    private var missing: some View {
        HomeView(engine: engine, item: itemBinding)
    }

    /// The selection as older views take it: a thread id or a "space/topic" key.
    private var chatSelection: Binding<String?> {
        Binding(get: { item.engineId }, set: { id in itemRaw = (id.flatMap(engine.item(for:)) ?? .home).raw })
    }

    private var agentSelection: Binding<String?> {
        Binding(get: { if case .agent(let id) = item { id } else { nil } }, set: { id in itemRaw = (id.map { SidebarItem.agent($0) } ?? .home).raw })
    }

    /// The conversation on screen, for the palette's Copy and Export (docs/design/export 4c). An agent's is your chat.
    private var shownConversation: (ref: ContainerRef, noun: String)? {
        switch item {
        case .chat(let id): (ContainerRef(kind: .thread, id: id), "Chat")
        case .session(let id): (ContainerRef(kind: .build, id: id), "Session")
        case .agent(let id): (ContainerRef(kind: .agent, id: id), "Agent Chat")
        default: nil
        }
    }

    private var selectedThread: ThreadModel? {
        guard case .chat(let id) = item, let summary = engine.threads.first(where: { $0.ref.id == id }) else { return nil }
        return engine.thread(summary.ref)
    }

    private func openSearch(_ hit: SearchResult) {
        engine.searchTarget = hit
        switch hit.ref.kind {
        case .thread: itemRaw = SidebarItem.chat(hit.ref.id).raw
        case .build: itemRaw = SidebarItem.session(hit.ref.id).raw
        case .agent: itemRaw = SidebarItem.agent(hit.ref.id).raw
        }
        if let found = hit.itemId { engine.thread(hit.ref).reveal(found) }
    }

    private func open(_ threadId: String, item found: String?) {
        itemRaw = (engine.item(for: threadId) ?? .chat(threadId)).raw
        guard let found, let summary = engine.threads.first(where: { $0.ref.id == threadId }) else { return }
        engine.thread(summary.ref).reveal(found)
    }

    private func toggleSidebar() {
        withAnimation(.easeOut(duration: 0.18)) {
            // The toggle does what you see: shows a hidden sidebar (also one the narrow window hid), hides a shown one.
            if sidebarHidden { sidebarCollapsed = false; sidebarAutoHidden = false } else { sidebarCollapsed = true }
        }
    }

    /// ⌘O and Open Folder: adds the folder as a project (once) and opens its new conversation page.
    private func openFolder(_ given: URL?) {
        var url = given
        if url == nil {
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.allowsMultipleSelection = false
            panel.prompt = "Open"
            if panel.runModal() == .OK { url = panel.url }
        }
        guard let url else { return }
        Task {
            guard let project = await engine.addProject(url) else { return }
            startConversation(target: "project:" + project.id)
        }
    }

    /// No project page (docs/spec/18 §19): a project opens its New conversation page, or what "projectTab" asked for
    /// (Review on Home: the board; Project Settings: the sheet over its page).
    private func openProject(_ id: String) {
        let asked = UserDefaults.standard.string(forKey: "projectTab")
        UserDefaults.standard.removeObject(forKey: "projectTab")
        if asked == "settings" { projectSheet = ProjectSheet(note: id) }
        let next: SidebarItem = asked == "board" ? .board(id) : .newSession(id)
        itemRaw = next.raw
    }

    /// A new conversation with no project, with the cursor in its box.
    private func newChat() { startConversation(target: "chat") }

    /// The conversation start page with `target` chosen in its box ("chat", "project:<id>").
    private func startConversation(target: String) {
        UserDefaults.standard.set(target, forKey: "homeTarget")
        let page: SidebarItem = target.hasPrefix("project:") ? .newSession(String(target.dropFirst(8))) : .start(.chat)
        if itemRaw != page.raw { itemRaw = page.raw }
        DispatchQueue.main.async { NotificationCenter.default.post(name: .focusHome, object: nil) }
    }
}

extension Notification.Name {
    static let selectThread = Notification.Name("piopio.selectThread")
    static let setMode = Notification.Name("piopio.setMode")
    /// Object: a folder URL to add, or nil to ask for one.
    static let openProject = Notification.Name("piopio.openProject")
    static let selectBuildSession = Notification.Name("piopio.selectBuildSession")
    /// An agent's run, from its line in the chat (object: "run:<id>").
    static let openAgentRun = Notification.Name("piopio.openAgentRun")
    /// Object: an approval id to show, or nil.
    static let openInbox = Notification.Name("piopio.openInbox")
    /// Object: a trace id between agents.
    static let openTrace = Notification.Name("piopio.openTrace")
    /// Settings › General › Run setup again: onboarding, at the plans (docs/spec/54 OB7).
    static let runSetupAgain = Notification.Name("piopio.runSetupAgain")
    /// View › Toggle Sidebar (⌃⌘S).
    static let toggleSidebar = Notification.Name("piopio.toggleSidebar")
}

/// View › Toggle Sidebar, Back and Forward, and whether the window is in full screen (no traffic lights to make room for).
private struct ShellEvents: ViewModifier {
    @Binding var fullScreen: Bool
    let toggleSidebar: () -> Void

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .toggleSidebar)) { _ in toggleSidebar() }
            // Back and forward (docs/design/history-nav): View › Back/Forward, the mouse's side buttons and a swipe.
            .onReceive(NotificationCenter.default.publisher(for: .goBack)) { _ in PageNavigator.shared.goBack() }
            .onReceive(NotificationCenter.default.publisher(for: .goForward)) { _ in PageNavigator.shared.goForward() }
            .background { HistoryEvents() }
            .onReceive(NotificationCenter.default.publisher(for: NSWindow.didEnterFullScreenNotification)) { _ in fullScreen = true }
            .onReceive(NotificationCenter.default.publisher(for: NSWindow.didExitFullScreenNotification)) { _ in fullScreen = false }
    }
}

// MARK: Banner (8d: what happened → what's safe → one action)

struct EngineBanner: View {
    let engine: EngineController

    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(Color.dsFg2).frame(width: 7, height: 7)
            Text("**Local engine stopped unexpectedly.** Your threads are saved; reconnecting brings them back.")
                .font(.system(size: 12.5))
                .foregroundStyle(Color.dsFg)
            Spacer()
            Button("Restart") { Task { await engine.start() } }.buttonStyle(PillStyle(kind: .strong, compact: true))
            Button("Logs") { engine.revealLogs() }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color.dsFg2.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.dsFg2.opacity(0.35), lineWidth: 0.5))
    }
}

/// The start pages and the trace sheet, with their notifications (kept apart so the root view
/// type-checks quickly).
private struct StartSheets: ViewModifier {
    let engine: EngineController
    @Binding var item: SidebarItem
    @Binding var continuing: ContainerRef?
    @State private var trace: TraceTarget?

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .openTrace)) { note in
                if let id = note.object as? String { trace = TraceTarget(id: id) }
            }
            .sheet(item: $trace) { TraceSheet(engine: engine, traceId: $0.id) }
            .onReceive(NotificationCenter.default.publisher(for: .openInbox)) { note in
                item = .home
                if let id = note.object as? String { UserDefaults.standard.set(id, forKey: "inboxFocus") }
            }
            // Every New Agent opens the start page: a template, your words, or nothing, which makes an empty agent
            // that asks what it's for (docs/spec/21 D4).
            .onReceive(NotificationCenter.default.publisher(for: .newAgent)) { _ in item = .start(.agent) }
            // New project is named in the sidebar (docs/spec/18 §17); its object, when a conversation asked, is that
            // conversation. The page stays for when the Projects section is hidden.
            .onReceive(NotificationCenter.default.publisher(for: .newProject)) { note in
                let from = note.object as? ContainerRef
                if Areas.shared.set.showsProjects {
                    UserDefaults.standard.set(false, forKey: "sidebarCollapsed")
                    ProjectNaming.shared.begin(continuing: from)
                } else {
                    continuing = from
                    item = .start(.project)
                }
            }
            // File › Turn Conversation into Agent…: the open conversation (docs/spec/18 phase 3).
            .onReceive(NotificationCenter.default.publisher(for: .turnIntoAgent)) { _ in
                let ref: ContainerRef? = switch item {
                case .chat(let id): ContainerRef(kind: .thread, id: id)
                case .session(let id): ContainerRef(kind: .build, id: id)
                default: nil
                }
                if let ref { run { try await engine.turnIntoAgent(ref) } }
            }
    }
}


/// A project's settings (docs/spec/18 §19): a sheet over whatever is open, from the row's button, its context menu or
/// "Write them".
/// What changed when teams became projects' ways of working (docs/spec/26 §8): shown once the engine is ready, until
/// you close it.
private struct MigrationReportHost: ViewModifier {
    let engine: EngineController
    @State private var report: String?

    func body(content: Content) -> some View {
        content
            .task(id: engine.status == .ready) {
                guard engine.status == .ready, report == nil else { return }
                report = await engine.migrationReport()
            }
            .sheet(isPresented: Binding(get: { report != nil }, set: { if !$0 { close() } })) {
                VStack(alignment: .leading, spacing: 14) {
                    ScrollView {
                        Text(Self.markdown(report ?? "")).font(.system(size: 13)).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    HStack {
                        Spacer()
                        Button("Got it", action: close).buttonStyle(PillStyle(kind: .strong)).keyboardShortcut(.defaultAction)
                    }
                }
                .padding(24)
                .frame(width: 560, height: 480)
                .background(Color.dsWin)
            }
    }

    private func close() {
        report = nil
        Task { await engine.dismissMigrationReport() }
    }

    /// The report's Markdown, with its heading as a bold first line (inline Markdown has no headings).
    static func markdown(_ text: String) -> AttributedString {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map { $0.hasPrefix("# ") ? "**\($0.dropFirst(2))**" : String($0) }
        return Inline.attributed(lines.joined(separator: "\n"))
    }
}

private struct ProjectSettingsHost: ViewModifier {
    let engine: EngineController
    @Binding var item: SidebarItem
    @Binding var sheet: ProjectSheet?

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .projectSettings)) { note in sheet = ProjectSheet(note: note.object) }
            .sheet(item: $sheet) { s in
                ProjectSettingsSheet(engine: engine, sheet: s, item: $item) { sheet = nil }
            }
            .modifier(CloudMoveHost(engine: engine))
    }
}
