import AppKit
import Observation
import OSLog
import PiopioKit
import PiopioTranscript
import ServiceManagement

/// Owns the Local Engine: starts it (or attaches to a running one), answers its secret requests from the
/// Keychain, mirrors the session catalog, and fans out session events to open threads.
@Observable @MainActor
final class EngineController {
    enum Status: Equatable { case starting, ready, failed(String) }

    private(set) var status: Status = .starting
    private(set) var threads: [SessionSummary] = [] { didSet { indexSides() } }
    /// Agents (docs/spec/06-agents).
    private(set) var agents: [SessionSummary] = []
    /// Automations (docs/spec/27): what starts on its own, run as Piopio or one of your agents. Bumps
    /// `automationsGeneration` on every change, so open pages read their runs again.
    private(set) var automations: [Automation] = []
    private(set) var automationsGeneration = 0
    /// Factories (docs/spec/56): lines a project keeps running. Bumps `factoriesGeneration` on every change to one of
    /// them, its queue or its jobs, so an open factory or job page reads itself again.
    private(set) var factories: [Factory] = []
    private(set) var factoriesGeneration = 0
    /// Decisions (docs/spec/57 PP6): what waits for you in one shape; a factory's gates first (56 SF29).
    private(set) var decisions: [Decision] = []

    func setDecisions(_ list: [Decision]) { decisions = list }
    /// Answered on Home, each with what became of it (docs/spec/59 WC14, WC15): Home's, for this visit.
    var answered: [AnsweredLine] = []
    /// What you're asking about in Home's box (docs/spec/59 §2.2), oldest first; not kept when Piopio quits.
    var asking: [AskingItem] = []
    /// Results that came before their line did.
    var earlyResults: [String: DecisionProgress] = [:]

    /// The playbooks a new factory can use (Issue to PR, and your copies).
    private(set) var factoryPlaybooks: [FactoryPlaybook] = []

    /// factories.list's answer (Factories/FactoriesEngine.swift reads it).
    func setFactories(_ list: [Factory], playbooks: [FactoryPlaybook]) {
        factories = list
        factoryPlaybooks = playbooks
        factoriesGeneration += 1
    }
    /// The factory of each job read so far, so the sidebar knows whose page a job's is.
    private(set) var factoryOfJob: [String: String] = [:]
    func rememberFactoryJobs(_ jobs: [FactoryJob]) {
        for job in jobs where factoryOfJob[job.id] != job.factory { factoryOfJob[job.id] = job.factory }
    }
    /// The Library (docs/spec/35 §4): what Piopio and your agents made, newest first, and the pins in their order.
    private(set) var library: [LibraryEntry] = []
    private(set) var libraryPins: [String] = []
    private(set) var libraryLoaded = false
    /// What you removed from the Library, newest first, to put back.
    private(set) var libraryRemoved: [LibraryEntry] = []
    /// The Library couldn't be read (the page offers Retry).
    private(set) var libraryFailed = false
    /// An item the Library should select when it shows (from a pin, ⌘K or Show in Library); the page clears it.
    var libraryFocus: String?
    /// Open apps' latest data, by path, as their files change (docs/spec/35 §14).
    var appUpdates: [String: AppView] = [:]
    /// Which migration report is showing ("work" or "automations").
    /// The Watchdog's notes about your conversations (docs/spec/17 §4): in Needs you.
    private(set) var watchdogNotes: [WatchdogNote] = []
    /// Piopio's monthly budget (docs/spec/34 OV3): its state, and the automation runs it holds for your yes.
    private(set) var piopioBudget: PiopioBudget?
    /// Build: folders added as projects, and their sessions (newest first).
    private(set) var projects: [ProjectInfo] = []
    private(set) var buildSessions: [SessionSummary] = [] { didSet { indexSides() } }
    private(set) var models: [ModelInfo] = []
    private(set) var defaultModel: ModelRef?
    private(set) var hasKey = ProcessInfo.processInfo.environment["PIOPIO_FAUX"] == "1" ? false : Keychain.exists(secretOpenRouter)
    /// Model providers and how each is connected (docs/spec/10-model-providers).
    private(set) var providers: [ProviderInfo] = []
    /// The sign-in in progress (Settings › Models shows it as a sheet).
    var login: ProviderLogin?
    /// Connected apps (docs/spec/12-connectors) and the app sign-in in progress.
    private(set) var connectors: [ConnectorInfo] = []
    var connectorLogin: ConnectorLogin?
    /// Connecting an app for your cloud's agents (docs/spec/30 §4.1, K4), shown in Settings › Cloud.
    var cloudAppLogin: ConnectorLogin?
    /// Signing in with GitHub by device code, while it runs (G4).
    var gitHubLogin: GitHubSignIn?
    /// Your server's own GitHub sign-in by device code (docs/spec/33 PS3), shown in Settings › Cloud.
    var serverGitHubLogin: GitHubSignIn?
    /// The engine has worked in this run (so a failure now is a crash, shown as a banner).
    private(set) var wasReady = false
    /// Latest session status per open thread (sidebar status dots).
    var liveStatus: [String: SessionStatus] = [:]
    var isLost: Bool { if case .failed = status { wasReady && !isMaintaining } else { false } }
    /// Scripted echo model instead of OpenRouter (`PIOPIO_FAUX=1`), for development.
    let faux = DebugAutomation.enabled && ProcessInfo.processInfo.environment["PIOPIO_FAUX"] == "1"

    @ObservationIgnored private let scriptedSecrets = ScriptedSecrets()
    @ObservationIgnored private(set) var client: EngineClient?
    @ObservationIgnored private var process: Process?
    /// Spend, read again every few minutes while connected: one at a time (each connection used to add its own).
    @ObservationIgnored private var usagePoller: Task<Void, Never>?
    @ObservationIgnored private var openThreads: [String: ThreadModel] = [:]
    /// Bumped when open conversations are dropped (`forget`: a move to or from the cloud, a delete). `thread(_:)` reads
    /// it, so a page showing a dropped one asks again and gets the new one; without it the page kept the closed model,
    /// whose messages still went to the agent but whose answers never came back (a move back, 2026-12-14).
    private var threadsDropped = 0
    /// `openThreads`' keys, the most recently used last. Each open conversation holds its whole transcript and a live
    /// subscription; past `keptThreads`, the oldest that nothing needs (`ThreadModel.canLetGo`) are let go.
    @ObservationIgnored private var threadOrder: [String] = []
    static let keptThreads = 12
    @ObservationIgnored private var handlers: [String: ([SessionEvent]) -> Void] = [:]
    @ObservationIgnored private var orphans: [String: [[SessionEvent]]] = [:]

    var searchTarget: SearchResult?

    let home = EngineClient.defaultHome()
    private var socket: URL { home.appending(path: "engine.sock") }

    /// Until providers are read it can't tell, and says no: a start shows the app before they're in (start()), and
    /// "add a key" shouldn't flash for someone who has one.
    var needsKey: Bool { providersLoaded && !faux && !hasKey && !providers.contains(where: \.isConnected) }
    /// Providers have been read from this engine at least once.
    private(set) var providersLoaded = false

    private(set) var isMaintaining = false
    private(set) var dataGeneration = 0

    /// The only backup/restore entry point: stop writers, perform a verified operation, then reconnect.
    private func offlineData<T: Sendable>(_ operation: @escaping @Sendable (URL) throws -> T) async throws -> T {
        guard !isMaintaining else { throw EngineError(code: "BUSY", message: "A data operation is already running.") }
        try await flushDrafts()
        isMaintaining = true
        stopping = true
        let background = runsInBackground
        defer { isMaintaining = false }
        do {
            if let client {
                _ = try await client.call("engine.shutdown", Empty(), as: Empty.self)
            }
            if background { try await Self.agent.unregister(); agentTick += 1 }
            await client?.close(); client = nil
            for _ in 0..<200 {
                if !FileManager.default.fileExists(atPath: socket.path), process?.isRunning != true { break }
                try await Task.sleep(for: .milliseconds(100))
            }
            guard !FileManager.default.fileExists(atPath: socket.path), process?.isRunning != true else {
                throw EngineError(code: "BUSY", message: "The engine is still stopping. Your data has not been changed.")
            }
            try await Task.sleep(for: .milliseconds(150))
            process = nil
            handlers = [:]; orphans = [:]; openThreads = [:]; threadOrder = []; liveStatus = [:]
            let folder = home
            let result = try await Task.detached { try operation(folder) }.value
            if background { try Self.agent.register(); agentTick += 1 }
            stopping = false
            dataGeneration += 1
            await start()
            return result
        } catch {
            if background, Self.agent.status == .notRegistered { try? Self.agent.register(); agentTick += 1 }
            stopping = false
            dataGeneration += 1
            await start()
            throw error
        }
    }

    /// An encrypted backup of Piopio's data at `target`, opened only with `password` (BackupArchive).
    func createBackup(at target: URL, password: String) async throws {
        let values = BackupArchive.restorablePreferences(UserDefaults.standard.persistentDomain(forName: Bundle.main.bundleIdentifier ?? "app.piopio.Piopio") ?? [:])
        let preferences = try PropertyListSerialization.data(fromPropertyList: values, format: .binary, options: 0)
        try await offlineData { home in _ = try BackupArchive.create(home: home, at: target, password: password, preferences: preferences) }
    }

    /// Leaves the previous data folder alongside the restored one for recovery. `password` opens an encrypted backup;
    /// a folder backup from before 2026-11-29 needs none.
    func restoreBackup(from archive: URL, password: String?, restorePreferences: Bool = true) async throws -> URL {
        let opened = try await Task.detached { () throws -> BackupArchive.Opened in
            let opened = try BackupArchive.open(archive, password: password)
            do { _ = try BackupArchive.inspect(opened.folder) } catch { opened.close(); throw error }
            return opened
        }.value
        defer { opened.close() }
        let folder = opened.folder
        let preferencesURL = folder.appending(path: "preferences.plist")
        let preferences = FileManager.default.fileExists(atPath: preferencesURL.path) ? try Data(contentsOf: preferencesURL) : nil
        let previous = try await offlineData { home in
            let fm = FileManager.default
            let stage = home.deletingLastPathComponent().appending(path: ".piopio-restore-\(UUID().uuidString)")
            let previous = home.deletingLastPathComponent().appending(path: "Piopio-before-restore-\(UUID().uuidString)")
            defer { try? fm.removeItem(at: stage) }
            try BackupArchive.restore(folder, to: stage)
            try fm.moveItem(at: home, to: previous)
            do {
                try fm.moveItem(at: stage, to: home)
                try BackupArchive.rebase(home: home, from: stage)
            } catch {
                try? fm.removeItem(at: home)
                try fm.moveItem(at: previous, to: home)
                throw error
            }
            return previous
        }
        // Piopio's own preferences only, never its engine or update feed (BackupArchive.restorablePreferences, M-4).
        if restorePreferences, let preferences, let restored = try PropertyListSerialization.propertyList(from: preferences, options: [], format: nil) as? [String: Any] {
            // This Mac's other keys (Sparkle's state, window frames, a dev engine) stay as they are.
            let domain = Bundle.main.bundleIdentifier ?? "app.piopio.Piopio"
            var values = (UserDefaults.standard.persistentDomain(forName: domain) ?? [:]).filter { !BackupArchive.isPiopioPreference($0.key) }
            values.merge(BackupArchive.restorablePreferences(restored)) { _, restored in restored }
            values["sidebarItem"] = "home"
            UserDefaults.standard.setPersistentDomain(values, forName: domain)
        }
        return previous
    }

    func flushDrafts() async throws {
        for thread in Array(openThreads.values) { try await thread.flushDraft() }
    }

    // MARK: Lifecycle

    /// Show in Library (docs/spec/35 §4.2), posted by a file card, the file viewer or Build's files; listened to once.
    @ObservationIgnored private var showsInLibrary: NSObjectProtocol?
    @ObservationIgnored private var visualSaves: NSObjectProtocol?

    func start() async {
        LibraryMembership.contains = { [weak self] path in self?.library.contains { $0.path == path } ?? false }
        if showsInLibrary == nil {
            showsInLibrary = NotificationCenter.default.addObserver(forName: .showInLibrary, object: nil, queue: .main) { [weak self] note in
                guard let path = note.object as? String else { return }
                MainActor.assumeIsolated { Task { try? await self?.showInLibrary(path) } }
            }
            // A visual saved from its card: the Library links the file to it.
            visualSaves = NotificationCenter.default.addObserver(forName: .visualSaved, object: nil, queue: .main) { [weak self] note in
                guard let callId = note.userInfo?["callId"] as? String, let path = note.userInfo?["path"] as? String else { return }
                MainActor.assumeIsolated {
                    Task {
                        _ = try? await self?.client?.call("library.saved", LibrarySavedParams(callId: callId, path: path), as: LibrarySavedResult.self)
                        await self?.loadLibrary()
                    }
                }
            }
        }
        status = .starting
        // Timed step by step, for the log (category "startup").
        let laps = StartupLaps(first: !wasReady)
        do {
            // Only yours (the engine tightens the folders it makes as well, but this one often comes first).
            try FileManager.default.createDirectory(at: home.appending(path: "logs"), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            var hello = try await connect()
            laps.lap("connect")
            if hello == nil {
                // In background mode launchd owns the engine: wait for it instead of starting a second one.
                if runsInBackground {
                    if Self.agent.status == .requiresApproval {
                        throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Allow Piopio in System Settings › General › Login Items, or turn off background mode in Settings › This Mac.")
                    }
                } else {
                    try launchEngine()
                    laps.lap("launch")
                }
                // Soon at first, then every 100 ms: a quick engine is seen as soon as it listens, and the wait is still
                // 10 s. A try that finds no socket costs a file check.
                var waited = Duration.zero, delay = Duration.milliseconds(10)
                while hello == nil, waited < .seconds(10) {
                    try await Task.sleep(for: delay)
                    waited += delay
                    delay = min(delay * 2, .milliseconds(100))
                    hello = try await connect()
                    laps.tries += 1
                }
                laps.lap("hello")
                guard hello != nil else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine did not start. See \(home.path)/logs/engine.log") }
            }
            // After an app update, a background engine still runs the old version: restart it once.
            if let hello, runsInBackground, let bundled = Self.bundledEngineVersion, hello.version != bundled, !restartedStale {
                restartedStale = true
                let old = client
                client = nil
                await old?.close()
                restartBackgroundEngine()
                return
            }
            engineVersion = hello?.version
            try await refreshCatalog()
            laps.lap("catalog")
            try await loadModels()
            laps.lap("models")
            // A first run's welcome decides on whether a model is connected (RootView), so it waits for providers.
            // Otherwise nothing on screen waits for them or for connectors: they come in after ready (Claude Code's
            // check alone can take a while).
            let providersFirst = !Areas.welcomeDone
            if providersFirst { await loadProviders(); laps.lap("providers") }
            status = .ready
            laps.ready()
            wasReady = true
            let engineKind = runsInBackground ? "background" : "child"
            Task {
                if !providersFirst { await loadProviders(); laps.lap("providers") }
                await loadConnectors()
                laps.lap("connectors")
                laps.log(engine: engineKind)
            }
            // Chats open on screen across a restart or a dropped connection subscribe again on this one: their views
            // stay where they are, so they wouldn't ask by themselves (2026-11-20: after Restart, sending worked and
            // nothing came back).
            // What was running on the engine before isn't running on this one: each open chat says again as it reattaches
            // (ux-ui audit 2026-12-12, check 3: the sidebar kept a spinner after a crash).
            liveStatus = [:]
            for thread in Array(openThreads.values) { Task { await thread.reattach() } }
        } catch {
            status = .failed(String(describing: error))
        }
    }

    func revealLogs() {
        NSWorkspace.shared.activateFileViewerSelecting([home.appending(path: "logs/engine.log")])
    }

    /// Closes the connection; an engine this app started stops with it (a background engine keeps running).
    func stop() {
        stopping = true
        Task { await client?.close() }
        process?.terminate()
        process = nil
    }

    @ObservationIgnored private var stopping = false
    @ObservationIgnored private var restartedStale = false
    private(set) var engineVersion: String?

    // MARK: Background mode

    /// The LaunchAgent that runs the engine after the app quits (docs/spec/02-architecture §3.3).
    static let agent = SMAppService.agent(plistName: "app.piopio.engine.plist")
    private var agentTick = 0

    /// Background mode needs the launcher and engine inside the app (release builds).
    var canRunInBackground: Bool { Self.launcher != nil }
    var runsInBackground: Bool {
        _ = agentTick
        return canRunInBackground && [.enabled, .requiresApproval].contains(Self.agent.status)
    }

    /// Moves the engine between this app (a child process) and launchd. Open threads reconnect.
    func setRunsInBackground(_ on: Bool) async {
        guard on != runsInBackground else { return }
        stopping = true
        await client?.close()
        client = nil
        do {
            if on {
                // One engine per data folder: the child must be gone before launchd starts its own.
                if let p = process {
                    p.terminate()
                    for _ in 0..<50 where p.isRunning { try? await Task.sleep(for: .milliseconds(100)) }
                    process = nil
                }
                try Self.agent.register()
                if Self.agent.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            } else {
                try await Self.agent.unregister()
            }
        } catch {
            status = .failed("Background mode: \(error.localizedDescription)")
        }
        agentTick += 1
        stopping = false
        await start()
    }

    /// Restarts the launchd-managed engine (Restart button, version mismatch).
    private func restartBackgroundEngine() {
        Task {
            // `kickstart -k` waits for the old engine to stop: off the main thread, so the window keeps drawing meanwhile.
            await Task.detached {
                let kickstart = Process()
                kickstart.executableURL = URL(fileURLWithPath: "/bin/launchctl")
                kickstart.arguments = ["kickstart", "-k", "gui/\(getuid())/app.piopio.engine"]
                try? kickstart.run()
                kickstart.waitUntilExit()
            }.value
            try? await Task.sleep(for: .milliseconds(400))
            await start()
        }
    }

    /// Starts over after the engine connection drops; open threads subscribe again once it's back (in `start`).
    private func connectionLost(_ lost: EngineClient) {
        guard !stopping, client === lost else { return }
        client = nil
        handlers = [:]
        orphans = [:]
        let drafts = Array(openThreads.values)
        for t in drafts { t.close() }
        if let p = process, !p.isRunning { process = nil }
        Task {
            for thread in drafts { try? await thread.flushDraft() }
            await start()
        }
    }

    /// Connects to a running engine. Returns nil when nothing is listening.
    /// Apps' cards in conversations (docs/spec/35 §17) get their page and data here. An app shown in a card stays
    /// watched while Piopio runs, so its card follows its data.
    private func serveAppCards() {
        AppCardSource.load = { [weak self] path in
            guard let self, let app = try? await self.openApp(path) else { return nil }
            if !self.appCardsOpen.contains(app.path) { self.appCardsOpen.insert(app.path) } else { await self.closeApp(app.path) }
            return AppCardContent(path: app.path, html: app.html, title: app.title, payload: AppPage.payload(app), subtitle: AppPage.updated(app))
        }
    }

    @ObservationIgnored private var appCardsOpen: Set<String> = []

    /// Pin an app in the Library (from its card): listed if it wasn't, then pinned.
    func pinApp(_ path: String) async throws {
        if library.first(where: { $0.path == path }) == nil { await loadLibrary() }
        let id: String
        if let listed = library.first(where: { $0.path == path }) { id = listed.id } else { id = try await addToLibrary(path).id }
        try await pinLibrary(id, true)
    }

    private func connect() async throws -> HelloResult? {
        serveAppCards()
        guard FileManager.default.fileExists(atPath: socket.path) else { return nil }
        let client = EngineClient(socketPath: socket.path)
        let scripted = faux, temporarySecrets = scriptedSecrets
        // The computer use pill's Stop (docs/spec/23 §5): no more actions for that conversation, and its turn stops.
        ComputerPill.shared.onStop = { ref in
            guard let id = ref["id"]?.stringValue else { return }
            Task {
                await ComputerCenter.shared.stop(id)
                if let data = try? JSONEncoder().encode(ref), let container = try? JSONDecoder().decode(ContainerRef.self, from: data) {
                    _ = try? await client.call("sessions.abort", RefParams(ref: container), as: Empty.self)
                }
            }
        }
        await client.setReverseHandler { [weak self] method, params in
            // A client wants to use Piopio from outside (docs/spec/41 §6.1): you answer on a sheet.
            if method == "app.consent" {
                let result: AppConsentResult
                if let data = try? JSONEncoder().encode(params), let request = try? JSONDecoder().decode(AppConsentParams.self, from: data) {
                    result = await self?.askOutside(request) ?? AppConsentResult(decision: .deny)
                } else {
                    result = AppConsentResult(decision: .deny)
                }
                return try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(result))
            }
            // Apple app tools for agents (06-agents §4.1), run with this app's permissions.
            // The browser's tools for conversations and Build sessions (docs/spec/22).
            if method == "app.tool", params["groups"]?.arrayValue?.contains(where: { $0.stringValue == "browser" }) == true {
                return await BrowserCenter.shared.handle(params)
            }
            // Computer use: reading other apps (docs/spec/23 U1).
            if method == "app.tool", params["groups"]?.arrayValue?.contains(where: { $0.stringValue == "computer" }) == true {
                return await ComputerCenter.shared.handle(params)
            }
            // Visuals the model just made, drawn and checked before anyone looks (docs/spec/25 §3.2).
            if method == "app.tool", params["groups"]?.arrayValue?.contains(where: { $0.stringValue == "visuals" }) == true {
                return await VisualChecker.handle(params)
            }
            if method == "app.tool" { return await AppleTools.shared.handle(params) }
            // Provider sign-ins and refreshed tokens (docs/spec/10 §10): the Keychain is the store.
            if method == "secrets.set", let name = params["name"]?.stringValue, let value = params["value"]?.stringValue {
                if scripted { await temporarySecrets.set(name, value: value) } else { try? Keychain.write(name, value: value) }
                return .object([:])
            }
            if method == "secrets.delete", let name = params["name"]?.stringValue {
                if scripted { await temporarySecrets.set(name, value: nil) } else { Keychain.delete(name) }
                return .object([:])
            }
            guard method == "secrets.get", let name = params["name"]?.stringValue else { return .object(["value": .null]) }
            let value: String?
            if scripted { value = await temporarySecrets.get(name) } else { value = Keychain.read(name) }
            return .object(["value": value.map(JSONValue.string) ?? .null])
        }
        let hello: HelloResult
        do {
            hello = try await client.connectAndHello(client: "Piopio.app", tokenFile: home.appending(path: "engine.token"), services: ["app.tool", "secrets.set", "browser", "visuals", "app.consent", "computer", "computer.act"])
        } catch {
            await client.close()
            return nil
        }
        self.client = client
        Task { [weak self] in
            for await batch in client.sessionEvents { self?.dispatch(batch) }
            // The stream ends when the connection drops (engine crash, sleep, kill): reconnect.
            self?.connectionLost(client)
        }
        Task { [weak self] in
            for await change in client.catalogChanges { self?.applyCatalog(change) }
        }
        Task { [weak self] in
            for await projects in client.projectChanges { self?.projects = projects }
        }
        Task { [weak self] in
            for await change in client.attention { self?.attention(change) }
        }
        Task { [weak self] in
            for await change in client.inboxChanges {
                guard let self else { return }
                self.inboxCount = change.count
                // An agent's approval is a decision now (docs/spec/57 PP6): decisions.changed notifies it.
                await self.loadInbox()
            }
        }
        Task { [weak self] in await self?.loadInbox() }
        Task { [weak self] in await self?.loadWatchdog(); await self?.loadAutomations(); await self?.loadFactories(); await self?.loadDecisions(); await self?.loadLibrary(); await self?.loadBudget() }
        Task { [weak self] in
            for await note in client.providerEvents {
                guard let self else { return }
                switch note {
                case .changed:
                    await self.loadProviders()
                    try? await self.loadModels()
                case .plan(let change):
                    // What Claude Code says of its plan, as it changes during a conversation (docs/spec/67 QP3).
                    if let i = self.providers.firstIndex(where: { $0.id == change.provider }), self.providers[i].agent != nil {
                        self.providers[i].agent?.plan = change.plan
                    }
                case .auth(let auth):
                    if self.login?.loginId == auth.loginId { self.login?.apply(auth.event) }
                case .connectorsChanged:
                    await self.loadConnectors()
                case .watchdogChanged:
                    await self.loadWatchdog()
                case .cloudAuth(let event):
                    // Signing in to Cloudflare: its page, in your browser.
                    if case .authUrl(let address, _) = event, let url = URL(string: address), url.scheme == "https", ContentLink.allows(url) { NSWorkspace.shared.open(url) }
                case .channelsChanged(let agent):
                    // Only what something showed already.
                    if self.channels[agent] != nil { await self.loadChannels(agent) }
                case .phonesChanged(let change):
                    self.phones = change.phones
                    if let added = change.added { self.phoneAdded = added }
                case .cloudOperation(let operation):
                    self.cloudOperation = operation
                    // It ended while Settings may be closed: what it made is read again (the cloud, its agents).
                    if operation.state != .running { await self.loadCloud() }
                case .budgetChanged(let change):
                    if let text = change.notify { Notifier.shared.budget(text) }
                    await self.loadBudget()
                case .automationsChanged:
                    await self.loadAutomations()
                case .factoryChanged:
                    await self.loadFactories()
                case .decisionsChanged(let change):
                    await self.loadDecisions()
                    // Not for a conversation you're looking at: its own card is in front of you.
                    let looking = NSApp.isActive ? self.selectedThreadId : nil
                    Notifier.shared.decisions(added: change.added.filter { !($0.source.kind == .conversation && $0.source.ref == looking) }, gone: change.gone)
                    if let r = change.reminded { Notifier.shared.reminder(r.decisions, days: r.days) }
                case .decisionFinished(let end):
                    self.finish(end.id, end.progress)
                case .libraryChanged:
                    await self.loadLibrary()
                case .commentsChanged(let ref):
                    await ViewCenter.shared.load(ref, engine: self)
                case .appData(let app):
                    self.appUpdates[app.path] = app
                    NotificationCenter.default.post(name: AppCardSource.changed, object: AppCardContent(path: app.path, html: app.html, title: app.title, payload: AppPage.payload(app), subtitle: AppPage.updated(app)))
                case .connectorAuth(let auth):
                    if self.connectorLogin?.loginId == auth.loginId { self.connectorLogin?.apply(auth.event) }
                    if self.cloudAppLogin?.loginId == auth.loginId { self.cloudAppLogin?.apply(auth.event) }
                    if auth.event == .done { await self.loadConnectors() }
                case .onboardingFound(let found):
                    self.onboardingFound?(found)
                case .gitHubAuth(let auth):
                    if self.gitHubLogin?.loginId == auth.loginId { self.gitHubLogin?.apply(auth.event) }
                    if self.serverGitHubLogin?.loginId == auth.loginId { self.serverGitHubLogin?.apply(auth.event) }
                case .liveFrame(let frame):
                    LiveViews.shared.frame(frame)
                case .liveEnded(let ended):
                    LiveViews.shared.ended(ended)
                }
            }
        }
        // Spend (sidebar footer, Home): now, then every few minutes. A new connection replaces the last one's poller.
        usagePoller?.cancel()
        usagePoller = Task { [weak self] in
            while !Task.isCancelled {
                do {
                    // Held only while reading, not while waiting, so the controller can go.
                    guard let self, self.client != nil else { return }
                    await self.loadUsage()
                }
                try? await Task.sleep(for: .seconds(180))
            }
        }
        return hello
    }

    private func launchEngine() throws {
        let p = Process()
        if let custom = Self.customEngine {
            // Dev setting, Debug builds only: `defaults write app.piopio.Piopio customEnginePath /path/to/engine/dist/main.js`.
            guard let node = Self.nodeExecutable() else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Node.js ≥ 22.19 not found for the custom engine.") }
            p.executableURL = node
            p.arguments = [custom.path]
        } else if let launcher = Self.launcher {
            p.executableURL = launcher
        } else {
            guard let main = Self.engineMain() else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Engine not found. Build it with `pnpm build`.") }
            guard let node = Self.nodeExecutable() else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Node.js ≥ 22.19 not found (looked in /opt/homebrew/bin, /usr/local/bin).") }
            p.executableURL = node
            p.arguments = [main.path]
        }
        var env = ProcessInfo.processInfo.environment
        // A release engine takes nothing from whoever started the app that changes what it runs: no NODE_OPTIONS
        // (`--require` a script into the engine the app hands secrets to), no PIOPIO_* paths to other helpers (security
        // audit 2026-12-11, H-1). Debug and local test builds keep them for development (`DebugAutomation.enabled`).
        if !DebugAutomation.enabled {
            for key in env.keys where key.hasPrefix("NODE_") || key.hasPrefix("PIOPIO_") { env.removeValue(forKey: key) }
        }
        env["PIOPIO_HOME"] = home.path
        // Apple's on-device model for utility work (07-shared §1.3), next to the engine launcher.
        if env["PIOPIO_FM"] == nil, let fm = Bundle.main.url(forAuxiliaryExecutable: "piopio-fm") { env["PIOPIO_FM"] = fm.path }
        // Touching the iOS simulator (docs/spec/68 S3), next to the engine launcher.
        if env["PIOPIO_SIM"] == nil, let sim = Bundle.main.url(forAuxiliaryExecutable: "piopio-sim") { env["PIOPIO_SIM"] = sim.path }
        // Secrets for when this app has quit and the engine goes on (02-architecture §7), as the launcher sets it. Not
        // for scripted checks, which never read the user's Keychain (empty: the launcher leaves a set value alone).
        let secretsHelper = Bundle.main.bundleURL.appending(path: "Contents/Helpers/piopio-secrets.app/Contents/MacOS/piopio-secrets")
        if faux { env["PIOPIO_SECRETS_HELPER"] = "" } else if env["PIOPIO_SECRETS_HELPER"] == nil, FileManager.default.isExecutableFile(atPath: secretsHelper.path) {
            env["PIOPIO_SECRETS_HELPER"] = secretsHelper.path
        }
        p.environment = env
        let log = home.appending(path: "logs/engine.log")
        if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil, attributes: [.posixPermissions: 0o600]) }
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: log.path)
        // Append mode, as the launcher opens it: the engine rotates the log in place (packages/engine/src/logs.ts), and a
        // handle that only sought to the end once would go on writing at the old offset, past the new end.
        let fd = open(log.path, O_WRONLY | O_APPEND | O_CREAT, 0o600)
        if fd >= 0 {
            let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            p.standardError = handle
            p.standardOutput = handle
        }
        try p.run()
        process = p
    }

    /// Contents/MacOS/piopio-engine, present when the engine is bundled (release builds).
    private static var launcher: URL? {
        guard Bundle.main.url(forResource: "main", withExtension: "js", subdirectory: "engine") != nil else { return nil }
        return Bundle.main.url(forAuxiliaryExecutable: "piopio-engine")
    }

    private static var bundledEngineVersion: String? {
        launcher == nil ? nil : Bundle.main.object(forInfoDictionaryKey: "PiopioEngineVersion") as? String
    }

    /// Debug builds only: in a release, any program running as the user could set this and have Piopio run its script
    /// as the engine, which the app answers with Keychain secrets and Apple tools.
    private static var customEngine: URL? {
        #if !DEBUG
        return nil
        #else
        guard let path = UserDefaults.standard.string(forKey: "customEnginePath"), FileManager.default.fileExists(atPath: path) else { return nil }
        return URL(fileURLWithPath: path)
        #endif
    }

    /// The repo's engine in dev builds.
    private static func engineMain() -> URL? {
        if let path = Bundle.main.object(forInfoDictionaryKey: "PiopioEngineMain") as? String, FileManager.default.fileExists(atPath: path) {
            return URL(fileURLWithPath: path).standardizedFileURL
        }
        return nil
    }

    private static func nodeExecutable() -> URL? {
        let bundled = Bundle.main.bundleURL.appending(path: "Contents/Helpers/node")
        if FileManager.default.isExecutableFile(atPath: bundled.path) { return bundled }
        for path in ["/opt/homebrew/bin/node", "/usr/local/bin/node"] where FileManager.default.isExecutableFile(atPath: path) {
            return URL(fileURLWithPath: path)
        }
        return nil
    }

    // MARK: Catalog

    func loadProjects() async {
        if let list = try? await client?.call("projects.list", Empty(), as: ProjectsListResult.self).projects { projects = list }
    }

    func refreshCatalog() async throws {
        guard let client else { return }
        // At once: the engine answers each as it can, and none needs another's answer.
        async let threadList = client.call("sessions.list", ListSessionsParams(kind: .thread), as: ListSessionsResult.self)
        async let buildList = client.call("sessions.list", ListSessionsParams(kind: .build), as: ListSessionsResult.self)
        async let agentList = client.call("sessions.list", ListSessionsParams(kind: .agent), as: ListSessionsResult.self)
        async let projectList = client.call("projects.list", Empty(), as: ProjectsListResult.self)
        if settings == nil { await loadSettings() }
        threads = try await threadList.sessions
        buildSessions = try await buildList.sessions
        agents = try await agentList.sessions
        projects = try await projectList.projects
    }

    private func applyCatalog(_ change: CatalogChanged) {
        let removed = Set(change.removed.map(\.id))
        func merged(_ list: [SessionSummary], kind: ContainerKind) -> [SessionSummary] {
            var next = list.filter { !removed.contains($0.ref.id) }
            for s in change.upserted where s.ref.kind == kind {
                if let i = next.firstIndex(where: { $0.ref.id == s.ref.id }) { next[i] = s } else { next.append(s) }
            }
            return next.sorted { $0.updatedAt > $1.updatedAt }
        }
        threads = merged(threads, kind: .thread)
        buildSessions = merged(buildSessions, kind: .build)
        agents = merged(agents, kind: .agent)
        for id in removed { forget(id) }
        // Deleted: its browser tabs close, and an agent's own browser profile goes too.
        for ref in change.removed { BrowserCenter.shared.forget(ref) }
    }

    // MARK: Projects

    /// Adds a folder as a project; its pi sessions are imported by the engine.
    func addProject(_ url: URL, lens: ProjectLens? = nil) async -> ProjectInfo? {
        guard let client else { return nil }
        do {
            let project = try await client.call("projects.add", ProjectsAddParams(path: url.path, lens: lens), as: ProjectsAddResult.self).project
            try await refreshCatalog()
            return project
        } catch {
            return nil
        }
    }

    /// Projects shown in a mode (04-chat P1).
    func projects(in lens: ProjectLens) -> [ProjectInfo] {
        projects.filter { $0.lenses.contains(lens) }
    }

    func listDir(_ cwd: String, _ dir: String) async -> [DirEntry] {
        (try? await client?.call("projects.listDir", ListDirParams(cwd: cwd, dir: dir), as: ListDirResult.self).entries) ?? []
    }

    func removeProject(_ project: ProjectInfo) async {
        _ = try? await client?.call("projects.remove", ProjectsRemoveParams(id: project.id), as: Empty.self)
    }

    // MARK: Coordinators (docs/spec/61)

    /// Makes the project's coordinator, on the model new Build sessions use, and returns its conversation.
    func addCoordinator(to project: ProjectInfo, askFirst: Bool) async throws -> ContainerRef {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        let ref = try await client.call("projects.coordinator.add", ProjectsCoordinatorAddParams(project: project.id, model: model(for: .build), askFirst: askFirst), as: ProjectsCoordinatorAddResult.self).ref
        try? await refreshCatalog()
        return ref
    }

    /// Whether a thread waits for your Start before it runs.
    func setCoordinator(of project: ProjectInfo, askFirst: Bool) async {
        _ = try? await client?.call("projects.coordinator.configure", ProjectsCoordinatorConfigureParams(project: project.id, askFirst: askFirst), as: Empty.self)
    }

    /// It and its threads are ordinary conversations after this.
    func removeCoordinator(from project: ProjectInfo) async throws {
        _ = try await client?.call("projects.coordinator.remove", ProjectsCoordinatorRemoveParams(project: project.id), as: ProjectsCoordinatorRemoveResult.self)
        try? await refreshCatalog()
    }

    /// The project a conversation coordinates; nil for any other.
    func coordinated(by id: String) -> ProjectInfo? {
        projects.first { $0.coordinator?.ref.id == id }
    }

    /// A coordinator's threads and proposals, as its panel and its sidebar row show them.
    func threads(of coordinator: SessionSummary) -> CoordinatorThreads {
        CoordinatorThreads(threads: sides(of: coordinator.ref.id), proposals: coordinator.sideProposals ?? [])
    }

    /// A coordinator's threads, for its cost line (docs/spec/61 §6); nil for any other conversation or one with none yet.
    func coordinatorThreadsCost(_ id: String) -> (usd: Double, count: Int)? {
        guard coordinated(by: id) != nil else { return nil }
        let threads = CoordinatorThreads(threads: sides(of: id))
        return threads.count > 0 ? (threads.costUsd, threads.count) : nil
    }

    /// The coordinator Move to Coordinator would take this conversation into, if its project has one that can.
    func coordinatorToMove(into s: SessionSummary) -> ProjectInfo? {
        projects.first { s.canMove(into: $0) }
    }

    /// Moves a conversation of the project into its coordinator, as a thread (docs/spec/61 CO-2).
    func moveIntoCoordinator(_ s: SessionSummary, of project: ProjectInfo) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        _ = try await client.call("projects.coordinator.moveIn", ProjectsCoordinatorMoveInParams(project: project.id, ref: s.ref), as: Empty.self)
        try? await refreshCatalog()
    }

    /// A thread out of its coordinator: an ordinary conversation of the project again, back in the sidebar.
    func moveOutOfCoordinator(_ thread: SessionSummary) async throws {
        guard let client, let parent = thread.side?.parent.id, let project = coordinated(by: parent) else { return }
        _ = try await client.call("projects.coordinator.moveOut", ProjectsCoordinatorMoveOutParams(project: project.id, ref: thread.ref), as: Empty.self)
        try? await refreshCatalog()
    }

    /// The worktree its agent made: kept, or left for where the conversation was (docs/design/j3-ideas).
    func worktreeAdopted(_ ref: ContainerRef, _ action: WorktreeAdoptedParams.Action) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        _ = try await client.call("sessions.worktree.adopted", WorktreeAdoptedParams(ref: ref, action: action), as: Empty.self)
        try? await refreshCatalog()
    }

    /// A thread that failed, stopped halfway or hasn't started: goes on, or is left as it is.
    func resolveThread(_ ref: ContainerRef, _ action: SessionsSideResolveParams.Action) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        _ = try await client.call("sessions.side.resolve", SessionsSideResolveParams(ref: ref, action: action), as: Empty.self)
        try? await refreshCatalog()
    }

    /// A conversation its project's coordinator follows: reached from there, not from the sidebar (CO14).
    func isThread(_ s: SessionSummary) -> Bool {
        guard let parent = s.side?.parent.id else { return false }
        return coordinated(by: parent) != nil
    }

    func sessions(in project: ProjectInfo) -> [SessionSummary] {
        buildSessions.filter { ($0.projectPath ?? $0.cwd) == project.path }
    }

    func createBuildSession(in project: ProjectInfo, profile: SessionProfile = .build) async -> ContainerRef? {
        try? await createBuildSession(in: project, workOn: .current, mode: nil, model: nil, profile: profile)
    }

    /// A Build session on the project as it is, a new branch, or its own worktree (docs/design 7a).
    /// Without Build (the area is off), folders are Read only (docs/spec/18 §7). `planMode`: start in Plan.
    func createBuildSession(in project: ProjectInfo, workOn: WorkOn, mode: ApprovalMode?, model: ModelRef?, planMode: Bool = false, profile: SessionProfile = .build) async throws -> ContainerRef {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        let ref = try await client.call("sessions.create", CreateSessionParams(kind: .build, cwd: project.path, workOn: workOn, profile: profile, approvalMode: Areas.shared.contains(.build) ? mode : .readOnly, planMode: planMode ? true : nil, model: model ?? self.model(for: .build)), as: CreateSessionResult.self).ref
        try? await refreshCatalog()
        return ref
    }

    /// Worktree sessions: merge into the base branch, or discard.
    func finish(_ ref: ContainerRef, _ action: FinishParams.Action) async throws {
        guard let client else { return }
        _ = try await client.call("sessions.finish", FinishParams(ref: ref, action: action), as: Empty.self)
        try? await refreshCatalog()
        // It works in the project's folder now, and an open conversation keeps the folder it was made with: the page asks
        // for a new one, which opens. Only once it's done: one that couldn't finish stays as it was.
        try? await openThreads[ref.id]?.flushDraft()
        forget(ref.id)
    }

    /// A conversation with no folder; `temporary`: deleted 24 hours after its last message unless kept (docs/spec/14 M4).
    func createThread(model: ModelRef? = nil, temporary: Bool = false) async -> ContainerRef? {
        guard let client else { return nil }
        return try? await client.call("sessions.create", CreateSessionParams(kind: .thread, model: model ?? preferredModel, temporary: temporary ? true : nil), as: CreateSessionResult.self).ref
    }

    /// A temporary chat becomes a normal one.
    func keep(_ ref: ContainerRef) async throws {
        _ = try await client?.call("sessions.keep", RefParams(ref: ref), as: Empty.self)
        try? await refreshCatalog()
    }

    /// New project (docs/spec/18 CF4): a folder in ~/Piopio named after it, with AGENTS.md (`instructions`) and NOTES.md.
    func createProject(name: String, instructions: String? = nil) async throws -> ProjectInfo {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        let project = try await client.call("projects.create", ProjectsCreateParams(name: name, instructions: instructions), as: ProjectsAddResult.self).project
        await loadProjects()
        return project
    }

    func rename(_ ref: ContainerRef, to title: String) async {
        _ = try? await client?.call("sessions.rename", RenameParams(ref: ref, title: title), as: Empty.self)
    }

    func delete(_ ref: ContainerRef) async {
        forget(ref.id)
        _ = try? await client?.call("sessions.delete", RefParams(ref: ref), as: Empty.self)
    }

    /// What a default model is for (Settings › Models, docs/design v2 9a); each stored as "provider/id".
    enum ModelRole: String, CaseIterable, Identifiable {
        case build = "buildModel", chat = "defaultChatModel", quick = "quickChatModel", agent = "agentModel"
        var id: String { rawValue }
    }

    /// The model a new session of that kind starts with: the user's choice, else the chat default, else the engine's.
    func model(for role: ModelRole) -> ModelRef? {
        _ = preferenceTick
        // With PIOPIO_FAUX the scripted model is the only connected one: a choice saved by the real app
        // (UserDefaults outlive a scratch PIOPIO_HOME) would fail every send.
        if let raw = UserDefaults.standard.string(forKey: role.rawValue), let i = raw.firstIndex(of: "/"), !faux || raw[..<i] == "faux" {
            return ModelRef(provider: String(raw[..<i]), id: String(raw[raw.index(after: i)...]))
        }
        return role == .chat ? defaultModel : model(for: .chat)
    }

    func setModel(_ model: ModelRef, for role: ModelRole) {
        UserDefaults.standard.set("\(model.provider)/\(model.id)", forKey: role.rawValue)
        preferenceTick += 1
    }

    /// The model new conversations start with.
    var preferredModel: ModelRef? { model(for: .chat) }

    /// Quick Chat's model (a fast one by choice); defaults to the chat model.
    var quickChatModel: ModelRef? { model(for: .quick) }

    private var preferenceTick = 0

    /// Stops the engine this app started and starts it again.
    func restart() {
        let old = client
        client = nil
        Task { await old?.close() }
        if runsInBackground {
            restartBackgroundEngine()
            return
        }
        process?.terminate()
        process = nil
        Task {
            try? await Task.sleep(for: .milliseconds(400))
            await start()
        }
    }

    func model(_ ref: ModelRef?) -> ModelInfo? {
        guard let ref else { return nil }
        return models.first { $0.provider == ref.provider && $0.id == ref.id }
    }

    // MARK: Threads

    func thread(_ ref: ContainerRef) -> ThreadModel {
        _ = threadsDropped
        if threadOrder.last != ref.key {
            threadOrder.removeAll { $0 == ref.key }
            threadOrder.append(ref.key)
        }
        if let open = openThreads[ref.key] { return open }
        let t = ThreadModel(ref: ref, engine: self)
        openThreads[ref.key] = t
        letGoOfOldThreads()
        return t
    }

    /// The oldest conversations past `keptThreads` that nothing needs: their drafts saved, their subscriptions closed.
    private func letGoOfOldThreads() {
        threadOrder.removeAll { openThreads[$0] == nil }
        var extra = openThreads.count - Self.keptThreads
        for key in threadOrder where extra > 0 {
            guard let t = openThreads[key], t.canLetGo else { continue }
            openThreads[key] = nil
            extra -= 1
            t.close()
            Task { try? await t.flushDraft() }
        }
        threadOrder.removeAll { openThreads[$0] == nil }
    }

    /// Drops the open models of a session (and its agent conversations).
    private func forget(_ id: String) {
        let keys = openThreads.keys.filter { $0 == id || $0.hasPrefix(id + "/") }
        for key in keys {
            openThreads[key]?.close()
            openThreads[key] = nil
        }
        if !keys.isEmpty { threadsDropped += 1 }
    }

    /// An engine method without a result.
    func spaceCall(_ method: String, _ params: some Encodable & Sendable) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call(method, params, as: Empty.self)
    }

    /// Moves a hook, skill or subagent to the Trash; the id undoes it.
    func moveToTrash(_ method: String, _ params: some Encodable & Sendable) async throws -> String {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call(method, params, as: Trashed.self).undo
    }

    func restoreTrashed(_ id: String) async throws { try await spaceCall("trash.restore", TrashRestoreParams(id: id)) }

    // MARK: Agents

    // MARK: Onboarding (docs/spec/54)

    /// Hears each source of an `onboarding.scan` as it answers; set by the Connect screen while it shows.
    var onboardingFound: ((OnboardingFoundNotification) -> Void)?

    /// What this Mac already has (54 §4.1): every source, after each was heard through `onboardingFound`.
    func scanForOnboarding(scanId: String) async throws -> OnboardingScanResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("onboarding.scan", OnboardingScanParams(scanId: scanId), as: OnboardingScanResult.self)
    }

    /// A one-word test message (54 §4.2); nil only when the engine can't be asked.
    func ping(_ model: ModelRef) async -> ModelsPingResult? {
        try? await client?.call("models.ping", ModelsPingParams(model: model), as: ModelsPingResult.self)
    }

    // MARK: GitHub (docs/spec/05-build G4–G8)

    func gitHubStatus() async -> GitHubStatus? {
        try? await client?.call("github.status", Empty(), as: GitHubStatus.self)
    }

    func setGitHubToken(_ token: String) async throws -> String {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("github.setToken", GitHubTokenParams(token: token), as: GitHubLogin.self).login
    }

    /// Signing in with GitHub by device code (G4): the code shows in Settings › Connectors › GitHub, `gitHubLogin` follows it.
    func signInToGitHub() async {
        guard let client else { return }
        await cancelGitHubSignIn()
        let state = GitHubSignIn()
        gitHubLogin = state
        do {
            state.loginId = try await client.call("github.signIn", Empty(), as: GitHubSignInResult.self).loginId
        } catch {
            state.apply(.failed((error as? EngineError)?.message ?? error.localizedDescription))
        }
    }

    func cancelGitHubSignIn() async {
        if let id = gitHubLogin?.loginId, gitHubLogin?.finished == false { _ = try? await client?.call("github.cancelSignIn", LoginIdParams(loginId: id), as: Empty.self) }
        gitHubLogin = nil
    }

    func signOutOfGitHub() async {
        _ = try? await client?.call("github.signOut", Empty(), as: Empty.self)
    }

    func gitHubRepos() async throws -> [GitHubRepo] {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("github.repos", Empty(), as: GitHubReposResult.self).repos
    }

    /// The open issues of the project's GitHub repository (roadmap PAR7).
    func gitHubIssues(cwd: String) async throws -> GitHubIssuesResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("github.issues", GitHubIssuesParams(cwd: cwd), as: GitHubIssuesResult.self)
    }

    /// A Build conversation for that issue, in a worktree of its own (roadmap PAR7).
    func workOnIssue(cwd: String, number: Int) async throws -> ContainerRef {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("sessions.fromIssue", SessionsFromIssueParams(cwd: cwd, number: number), as: SessionsFromIssueResult.self).ref
    }

    /// Clones it into ~/Piopio and adds it as a project.
    func clone(_ repo: String) async throws -> ProjectInfo {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let project = try await client.call("github.clone", GitHubCloneParams(repo: repo), as: GitHubCloneResult.self).project
        await loadProjects()
        return project
    }

    // MARK: Your cloud (docs/spec/30 K1)

    /// The last status read (nil until Settings or an agent's panel asks). `cloudConnected` hides cloud choices until then.
    private(set) var cloud: CloudStatus?
    var cloudConnected: Bool { cloud?.connected == true }

    /// An agent whose Keep it always on found no cloud yet: it waits while Settings sets one up, and Settings offers to
    /// continue with it once connected, so the setup ends where it began.
    var alwaysOnWaiting: String?
    /// Asked of an agent's page: open its Keep it always on question now (from Settings, with the cloud connected).
    var alwaysOnRequest: String?

    /// Continue an agent's Keep it always on from Settings: its page, in front, asks the question.
    func continueAlwaysOn(_ id: String) {
        alwaysOnWaiting = nil
        alwaysOnRequest = id
        WindowOpener.shared.showMain()
        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.agent(id).raw)
    }

    @discardableResult
    func loadCloud() async -> CloudStatus? {
        if let demo = FactoryMoveDemo.cloud { cloud = demo; return demo }
        guard let client else { return cloud }
        if let status = try? await client.call("cloud.status", Empty(), as: CloudStatus.self) { cloud = status }
        if let result = try? await client.call("cloud.operation", Empty(), as: CloudOperationResult.self) { cloudOperation = result.operation }
        if let result = try? await client.call("cloud.signInOffered", Empty(), as: CloudSignInOfferedResult.self) { cloudSignInOffered = result.offered }
        return cloud
    }

    /// The phones paired with this Mac (docs/spec/57), and the one that paired last.
    private(set) var phones: [PhoneInfo] = []
    private(set) var phoneAdded: String?

    func listPhones() async throws -> [PhoneInfo] {
        phones = try await phoneCall("phones.list", Empty(), as: PhonesListResult.self).phones
        return phones
    }
    func pairPhone() async throws -> PhonesPairResult { phoneAdded = nil; return try await phoneCall("phones.pair", Empty(), as: PhonesPairResult.self) }
    func cancelPhonePairing() async { _ = try? await phoneCall("phones.cancelPair", Empty(), as: Empty.self) }
    /// Whether your cloud heard too; this Mac refuses it either way.
    func removePhone(_ id: String) async throws -> Bool { try await phoneCall("phones.remove", PhonesRemoveParams(id: id), as: PhonesRemoveResult.self).cloud }
    private func phoneCall<P: Encodable & Sendable, R: Decodable & Sendable>(_ method: String, _ params: P, as: R.Type) async throws -> R {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call(method, params, as: R.self)
    }

    /// Whether this copy can sign in to Cloudflare in the browser (its OAuth client is registered).
    private(set) var cloudSignInOffered = false

    /// Sign in to Cloudflare in the browser (the page opens as `cloud.auth` asks); the accounts it can reach.
    func signInCloudflare() async throws -> [CloudSetupResult.Account] {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let accounts = try await client.call("cloud.signIn", Empty(), as: CloudSignInResult.self).accounts
        NSApp.activate(ignoringOtherApps: true)
        return accounts.map { CloudSetupResult.Account(id: $0.id, name: $0.name) }
    }

    func cancelCloudflareSignIn() async {
        _ = try? await client?.call("cloud.cancelSignIn", Empty(), as: Empty.self)
    }

    /// Setting up your cloud as it goes (docs/spec/30 §3.3): kept by the engine, so Settings can close and the setup
    /// goes on; the last one stays until dismissed, with what it left (a rented machine) to remove.
    private(set) var cloudOperation: CloudOperation?

    /// Stops the setup going on; what it made is taken away where it can be.
    func cancelCloudOperation() async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("cloud.cancel", Empty(), as: Empty.self)
    }

    func dismissCloudOperation() async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("cloud.dismiss", Empty(), as: Empty.self)
        cloudOperation = nil
    }

    /// Takes away what an unfinished setup left: the rented machine, or the install over SSH.
    func removeCloudLeft() async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("cloud.removeLeft", Empty(), as: Empty.self)
        cloudOperation = nil
    }

    func connectCloud(url: String, token: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        cloud = try await client.call("cloud.connect", CloudConnectParams(url: url, token: token), as: CloudStatus.self)
    }

    /// Pair with a Piopio Server (docs/spec/33): its address and the code it printed.
    func pairServer(url: String, code: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        cloud = try await client.call("cloud.pair", CloudPairParams(url: url, code: code), as: CloudStatus.self)
        try? await refreshCatalog()
    }

    /// Rent one (docs/spec/33 §4.1): what a Hetzner token can rent, with prices.
    func rentOptions(apiToken: String) async throws -> CloudRentOptionsResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("cloud.rentOptions", CloudRentOptionsParams(provider: .hetzner, apiToken: apiToken), as: CloudRentOptionsResult.self)
    }

    /// Rents the server and pairs with it (a few minutes).
    func rentServer(apiToken: String, serverType: String, location: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        cloud = try await client.call("cloud.rent", CloudRentParams(provider: .hetzner, apiToken: apiToken, serverType: serverType, location: location), as: CloudStatus.self)
        try? await refreshCatalog()
    }

    /// The command that starts a server by hand at `address` (docs/spec/33 §4 path C), ready to paste.
    func serverCommand(address: String) async throws -> String {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("cloud.serverCommand", CloudServerCommandParams(address: address), as: CloudServerCommandResult.self).command
    }

    /// Over SSH (docs/spec/33 §4 path B): signs in with the user's SSH keys and says what installing there would do.
    func sshCheck(address: String) async throws -> CloudSshCheckResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("cloud.sshCheck", CloudSshCheckParams(address: address), as: CloudSshCheckResult.self)
    }

    /// Installs a Piopio Server over SSH and pairs with it (Docker only when the user said yes).
    func sshInstall(address: String, port: Int?, installDocker: Bool) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        cloud = try await client.call("cloud.sshInstall", CloudSshInstallParams(address: address, port: port.map(Double.init), installDocker: installDocker), as: CloudStatus.self)
        try? await refreshCatalog()
    }

    /// A Piopio Server is connected: chats and Build sessions can move there (docs/spec/33 PS3).
    var cloudIsServer: Bool { cloud?.connected == true && cloud?.kind == .server }

    /// Moves a chat or Build session to your cloud (docs/spec/55 §4.4), now or when its answer ends.
    func moveToCloud(_ ref: ContainerRef, next: String?, whenIdle: Bool, pushSecrets: [String]) async throws {
        _ = try await cloudCall("sessions.moveToCloud", SessionsMoveToCloudParams(ref: ref, next: next, whenIdle: whenIdle ? true : nil, pushSecrets: pushSecrets.isEmpty ? nil : pushSecrets), as: SessionSummary.self)
        try? await refreshCatalog()
    }

    /// `pushCommitted`: you agreed that files that look like secrets, in commits made there, go to GitHub.
    func moveToMac(_ ref: ContainerRef, pushCommitted: Bool = false) async throws {
        _ = try await cloudCall("sessions.moveToMac", SessionsMoveToMacParams(ref: ref, pushCommitted: pushCommitted ? true : nil), as: SessionSummary.self)
        try? await refreshCatalog()
    }

    func sessionMoveReview(_ ref: ContainerRef) async throws -> SessionMoveReview {
        try await cloudCall("sessions.moveReview", RefParams(ref: ref), as: SessionMoveReview.self)
    }

    func cancelMove(_ ref: ContainerRef) async {
        _ = try? await cloudCall("sessions.cancelMove", SessionsCancelMoveParams(ref: ref), as: Empty.self)
        try? await refreshCatalog()
    }

    /// The conversation whose Continue in Your Cloud sheet is open (CloudMoveHost).
    var cloudMoveQuestion: CloudMoveQuestion?

    private func cloudCall<P: Encodable & Sendable, R: Decodable & Sendable>(_ method: String, _ params: P, as: R.Type) async throws -> R {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Piopio's engine isn't running.") }
        return try await client.call(method, params, as: R.self)
    }

    /// A Build session that starts on your server from the project's GitHub repository (roadmap PAR10).
    func startOnCloud(_ project: ProjectInfo) async -> Result<ContainerRef, EngineError> {
        guard let client else { return .failure(EngineError(code: "ENGINE_UNAVAILABLE", message: "Piopio's engine isn't running.")) }
        do {
            let s = try await client.call("sessions.startOnCloud", SessionsStartOnCloudParams(project: project.path, model: model(for: .build), approvalMode: Areas.shared.contains(.build) ? nil : .readOnly), as: SessionSummary.self)
            try? await refreshCatalog()
            return .success(s.ref)
        } catch {
            return .failure((error as? EngineError) ?? EngineError(code: "INTERNAL", message: error.localizedDescription))
        }
    }

    /// Private only (docs/spec/33 §5): your server on your tailnet, or public again.
    func setCloudPrivate(_ on: Bool, authKey: String?) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        cloud = try await client.call("cloud.private", CloudPrivateParams(on: on, authKey: authKey), as: CloudStatus.self)
    }

    func serverGitHubStatus() async -> GitHubStatus? {
        try? await client?.call("cloud.githubStatus", Empty(), as: GitHubStatus.self)
    }

    /// Signs your server in to GitHub by device code: the code shows in Settings › Cloud, `serverGitHubLogin` follows it.
    func signInServerToGitHub() async {
        guard let client else { return }
        await cancelServerGitHubSignIn()
        let state = GitHubSignIn()
        serverGitHubLogin = state
        do {
            state.loginId = try await client.call("cloud.githubSignIn", Empty(), as: CloudGithubSignInResult.self).loginId
        } catch {
            state.apply(.failed((error as? EngineError)?.message ?? error.localizedDescription))
        }
    }

    func cancelServerGitHubSignIn() async {
        if let id = serverGitHubLogin?.loginId, serverGitHubLogin?.finished == false { _ = try? await client?.call("cloud.githubCancelSignIn", CloudGithubCancelSignInParams(loginId: id), as: Empty.self) }
        serverGitHubLogin = nil
    }

    func signOutServerGitHub() async {
        _ = try? await client?.call("cloud.githubSignOut", Empty(), as: Empty.self)
    }

    /// Deletes the server Piopio rented (the bill stops) or uninstalls the one it installed over SSH, and forgets it.
    func removeServer() async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("cloud.remove", Empty(), as: Empty.self)
        cloud = CloudStatus(connected: false, agents: [])
    }

    /// Connect with a Cloudflare token: Piopio deploys its Worker (accounts to pick from when there are several).
    func setupCloud(apiToken: String?, accountId: String? = nil) async throws -> [CloudSetupResult.Account]? {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let result = try await client.call("cloud.setup", CloudSetupParams(apiToken: apiToken, accountId: accountId), as: CloudSetupResult.self)
        if let status = result.status { cloud = status; try? await refreshCatalog() }
        return result.accounts
    }

    /// The Worker again from this Piopio, with the current OpenRouter key; your own server gets this Piopio's server.
    func updateCloud() async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        cloud = try await client.call("cloud.update", Empty(), as: CloudStatus.self)
    }

    /// Live View (docs/spec/33 §19): the browser of a conversation in your cloud or on your server, streamed here.
    func liveStart(_ ref: ContainerRef) async throws -> BrowserLiveStartResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("browser.liveStart", BrowserLiveStartParams(ref: ref), as: BrowserLiveStartResult.self)
    }

    func liveInput(_ liveId: String, _ event: LiveInput) async throws -> BrowserLiveInputResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("browser.liveInput", BrowserLiveInputParams(liveId: liveId, event: event), as: BrowserLiveInputResult.self)
    }

    func liveStop(_ liveId: String) async {
        _ = try? await client?.call("browser.liveStop", BrowserLiveStopParams(liveId: liveId), as: Empty.self)
    }

    /// Your own server's data to `target`, encrypted on this Mac with `password` (docs/spec/33 §18).
    func backupServer(to target: URL, password: String) async throws -> CloudBackupResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("cloud.backup", CloudBackupParams(path: target.path, password: password), as: CloudBackupResult.self)
    }

    /// Your own server's data from such a backup; it stays paired, and what it had is kept aside there.
    func restoreServer(from archive: URL, password: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        cloud = try await client.call("cloud.restore", CloudRestoreParams(path: archive.path, password: password), as: CloudStatus.self)
    }

    /// Refused while agents or conversations are there. `CONFLICT`: it doesn't answer, so they can't come back; the
    /// message says what's lost, and `leaveBehind` disconnects all the same.
    func disconnectCloud(leaveBehind: Bool = false) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("cloud.disconnect", CloudDisconnectParams(leaveBehind: leaveBehind ? true : nil), as: Empty.self)
        cloud = CloudStatus(connected: false, agents: [])
    }

    /// Before a move: what the agent uses and how each part fares where it's going (docs/spec/30 §3.2).
    func moveReview(_ ref: ContainerRef, to place: AgentMoveParams.To) async throws -> [MoveCheck] {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("agents.moveReview", AgentMoveParams(ref: ContainerRef(kind: .agent, id: ref.id), to: place), as: AgentMoveReview.self).checks
    }

    /// Moves an agent to the cloud or back ("cloud" / "local"); what moved, in lines.
    func moveAgent(_ ref: ContainerRef, to place: AgentMoveParams.To) async throws -> [String] {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let lines = try await client.call("agents.move", AgentMoveParams(ref: ContainerRef(kind: .agent, id: ref.id), to: place), as: AgentMoveResult.self).lines
        // Its open conversations followed the copy that stopped: new models subscribe to where it runs now.
        forget(ref.id)
        try? await refreshCatalog()
        await loadCloud()
        return lines
    }

    func prDraft(_ ref: ContainerRef) async throws -> PrDraft {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("sessions.pr.draft", RefParams(ref: ref), as: PrDraft.self)
    }

    @discardableResult
    func createPR(_ ref: ContainerRef, title: String, body: String, base: String?, draft: Bool) async throws -> PrStatus {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let pr = try await client.call("sessions.pr.create", CreatePrParams(ref: ref, title: title, body: body, base: base, draft: draft), as: PrResult.self).pr
        try? await refreshCatalog()
        return pr
    }

    func pullRequest(_ ref: ContainerRef) async throws -> PrStatus {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("sessions.pr.get", RefParams(ref: ref), as: PrResult.self).pr
    }

    /// Address comments ("comments") or Fix CI ("ci"): handed to the conversation.
    func addressPR(_ ref: ContainerRef, _ what: AddressPrParams.What) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("sessions.pr.address", AddressPrParams(ref: ref, what: what), as: Empty.self)
    }

    func setPrEvents(_ value: PrEvents, for project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, prEvents: value), as: ProjectsAddResult.self)
        await loadProjects()
    }

    /// The project's check after the agent's edits: a command, "" for off, nil for the detected one (05-build "Diagnostics").
    func setCheck(_ command: String?, for project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, check: Nullable(command)), as: ProjectsAddResult.self)
        await loadProjects()
    }

    /// A project's Setup or Archive script (docs/spec/52 PJ1); nil takes it away.
    func setScript(_ kind: String, _ command: String?, for project: ProjectInfo) async {
        let params = kind == "setup" ? ProjectsConfigureParams(id: project.id, setup: Nullable(command)) : ProjectsConfigureParams(id: project.id, archive: Nullable(command))
        _ = try? await client?.call("projects.configure", params, as: ProjectsAddResult.self)
        await loadProjects()
    }

    // MARK: Piopio's monthly budget (docs/spec/34 OV3)

    func loadBudget() async {
        if let b = try? await client?.call("stats.budgets", Empty(), as: Budgets.self).piopio { piopioBudget = b }
    }

    /// Sets the budget (or, with nil, turns it off).
    func setBudget(_ monthUsd: Double?) async throws {
        guard let client else { return }
        piopioBudget = try await client.call("stats.budget.set", BudgetSetParams(monthUsd: monthUsd), as: PiopioBudget.self)
    }

    /// Your yes at 100%: one held run, or background work for the rest of the month.
    func releaseBudget(run: String? = nil, month: Bool = false) async throws {
        guard let client else { return }
        piopioBudget = try await client.call("stats.budget.release", BudgetReleaseParams(run: run, month: month ? true : nil), as: PiopioBudget.self)
    }

    // MARK: The Watchdog (docs/spec/17 §4)

    func loadWatchdog() async {
        if let notes = try? await client?.call("watchdog.list", Empty(), as: WatchdogListResult.self).notes { watchdogNotes = notes }
    }

    func dismissWatchdog(_ note: WatchdogNote) async {
        _ = try? await client?.call("watchdog.dismiss", IdParams(id: note.id), as: Empty.self)
        await loadWatchdog()
    }

    // MARK: Side conversations (docs/spec/24)

    /// A side conversation by hand: `/side <what>`, with your words as its brief.
    @discardableResult
    func startSide(from ref: ContainerRef, brief: String) async throws -> ContainerRef {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let child = try await client.call("sessions.side.start", StartSideParams(ref: ref, brief: brief), as: CreateSessionResult.self).ref
        try? await refreshCatalog()
        return child
    }

    /// Your answer to a side card (docs/spec/24 §1), as its decision (57 PP6): "new", "here", "start" or "dismiss".
    /// Returns whether to offer Always start; the new conversation arrives with the catalog.
    @discardableResult
    func answerSide(_ ref: ContainerRef, id: String, choice: String) async throws -> DecisionAnswerResult {
        let result = try await answerDecision(id: "side:\(ref.id):\(id)", answer: choice)
        try? await refreshCatalog()
        return result
    }

    /// A conversation's side conversations, oldest first.
    func sides(of id: String) -> [SessionSummary] { sidesByParent[id] ?? [] }

    /// `sides(of:)` for every parent, made again when the lists change: the sidebar asks for each of its rows, and
    /// going through every session for each row cost the square of their number on every redraw.
    private(set) var sidesByParent: [String: [SessionSummary]] = [:]
    private func indexSides() {
        sidesByParent = Dictionary(grouping: (buildSessions + threads).filter { $0.side != nil }) { $0.side!.parent.id }
            .mapValues { $0.sorted { $0.createdAt < $1.createdAt } }
    }

    /// A model's display name from its "provider:id".
    func modelName(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let parts = raw.split(separator: ":", maxSplits: 1).map(String.init)
        let id = parts.count == 2 ? parts[1] : raw
        return models.first { $0.id == id && (parts.count < 2 || $0.provider == parts[0]) }?.name ?? id
    }

    /// Home's agenda (docs/spec/21 D2): `since` is your last visit.
    func homeAgenda(since: String?) async -> HomeAgenda? {
        try? await client?.call("home.agenda", HomeAgendaParams(since: since), as: HomeAgenda.self)
    }

    // MARK: Automations (docs/spec/27)

    func loadAutomations() async {
        if let list = try? await client?.call("automations.list", AutomationsParams(), as: AutomationsResult.self).automations {
            automations = list
            automationsGeneration += 1
        }
    }

    /// One automation, its latest runs and its card's words; opening it clears its "New" badge.
    func automation(_ id: String) async -> AutomationDetail? {
        try? await client?.call("automations.get", AutomationIdParams(id: id), as: AutomationDetail.self)
    }

    @discardableResult
    func addAutomation(_ change: AutomationChange) async throws -> Automation {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let made = try await client.call("automations.add", AutomationsAddParams(automationChange: change, prompt: change.prompt ?? ""), as: AutomationResult.self).automation
        await loadAutomations()
        return made
    }

    @discardableResult
    func updateAutomation(_ id: String, _ change: AutomationChange) async throws -> Automation {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let changed = try await client.call("automations.update", AutomationsUpdateParams(automationChange: change, id: id), as: AutomationResult.self).automation
        await loadAutomations()
        return changed
    }

    // MARK: Library (docs/spec/35 §4)

    func loadLibrary() async {
        guard let client else { return }
        do {
            let list = try await client.call("library.list", Empty(), as: LibraryList.self)
            library = list.items
            libraryPins = list.pins
            libraryRemoved = list.removed ?? []
            libraryLoaded = true
            libraryFailed = false
        } catch {
            libraryFailed = !libraryLoaded
        }
    }

    /// Put back an item you removed.
    func restoreLibraryItem(_ id: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("library.restore", LibraryIdParams(id: id), as: Empty.self)
        await loadLibrary()
    }

    /// The pinned items, in their order: the shelf, and under Library in the sidebar.
    var pinnedLibrary: [LibraryEntry] {
        let byId = Dictionary(library.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return libraryPins.compactMap { byId[$0] }
    }

    func pinLibrary(_ id: String, _ pinned: Bool) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("library.pin", LibraryPinParams(id: id, pinned: pinned), as: Empty.self)
        await loadLibrary()
    }

    /// A pin dropped on another: it takes that one's place (after it when moving right or down, before it otherwise).
    func movePin(_ id: String, onto target: String) async {
        guard id != target, let from = libraryPins.firstIndex(of: id), let to = libraryPins.firstIndex(of: target) else { return }
        var ids = libraryPins
        ids.remove(at: from)
        ids.insert(id, at: from < to ? min(to, ids.count) : to)
        try? await reorderLibraryPins(ids)
    }

    func reorderLibraryPins(_ ids: [String]) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        // Shown at once (the shelf and the sidebar animate it), before the engine confirms.
        libraryPins = ids
        _ = try await client.call("library.reorder", LibraryIdsParams(ids: ids), as: Empty.self)
        await loadLibrary()
    }

    /// Remove from Library: hidden; the file stays where it is.
    func removeFromLibrary(_ id: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("library.remove", LibraryIdParams(id: id), as: Empty.self)
        await loadLibrary()
    }

    @discardableResult
    // MARK: Comments on what you see (docs/spec/71)

    func commentsList(_ ref: ContainerRef) async throws -> CommentsListResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("comments.list", CommentsListParams(ref: ref), as: CommentsListResult.self)
    }

    func commentsSend(_ params: CommentsSendParams) async throws -> CommentsSendResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("comments.send", params, as: CommentsSendResult.self)
    }

    func commentsAfter(_ ref: ContainerRef, id: String, answer: String, jpeg: Data) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("comments.after", CommentsAfterParams(ref: ref, id: id, answer: answer, data: jpeg.base64EncodedString()), as: Empty.self)
    }

    /// What you have open to comment on, or that you closed it: Piopio asks on a pin only there (docs/spec/71 RS4).
    func commentsViewing(_ ref: ContainerRef, surface: CommentSurface, open: Bool) async {
        guard let client else { return }
        _ = try? await client.call("comments.viewing", CommentsViewingParams(ref: ref, surface: surface, open: open), as: Empty.self)
    }

    func commentsResolve(_ ref: ContainerRef, ids: [String], resolved: Bool) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("comments.resolve", CommentsResolveParams(ref: ref, ids: ids, resolved: resolved), as: Empty.self)
    }

    func commentsDelete(_ ref: ContainerRef, id: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("comments.delete", CommentsDeleteParams(ref: ref, id: id), as: Empty.self)
    }

    func addToLibrary(_ path: String) async throws -> LibraryEntry {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let item = try await client.call("library.add", LibraryPathParams(path: path), as: LibraryEntryResult.self).item
        await loadLibrary()
        return item
    }

    /// Show in Library: the file is listed if it wasn't (or comes back if you'd removed it), then the Library selects it.
    func showInLibrary(_ path: String) async throws {
        let item = try await addToLibrary(path)
        libraryFocus = item.id
        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.library.raw)
    }

    /// An app: its page, sources and data, its files read again; the engine watches it until `closeApp`.
    func openApp(_ path: String) async throws -> AppView {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("apps.open", LibraryPathParams(path: path), as: AppResult.self).app
    }

    func refreshApp(_ path: String) async throws -> AppView {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("apps.refresh", LibraryPathParams(path: path), as: AppResult.self).app
    }

    /// Allow: the sources the app's manifest lists now.
    func allowApp(_ path: String) async throws -> AppView {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("apps.allow", LibraryPathParams(path: path), as: AppResult.self).app
    }

    /// The conversation about an app, made the first time (in the app's project, or its own folder).
    func appConversation(_ path: String) async throws -> ContainerRef {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let ref = try await client.call("apps.conversation", LibraryPathParams(path: path), as: AppConversationResult.self).ref
        try? await refreshCatalog()
        return ref
    }

    /// Undo the conversation's latest change to the page (its data stays). CONFLICT: it changed outside Piopio since.
    func undoApp(_ path: String, force: Bool = false) async throws -> AppView {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("apps.undo", AppUndoParams(path: path, force: force), as: AppResult.self).app
    }

    /// Stop reading: the app's sources aren't allowed any more and what it read from calendars is forgotten.
    /// Reads the app's sources on a timer too, or stops (nil): an automation with no model (docs/spec/35 §3.3).
    func scheduleApp(_ path: String, every: AppEvery?) async throws -> AppView {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("apps.schedule", AppsScheduleParams(path: path, every: every), as: AppsScheduleResult.self).app
    }

    func revokeApp(_ path: String) async throws -> AppView {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("apps.revoke", LibraryPathParams(path: path), as: AppResult.self).app
    }

    func closeApp(_ path: String) async {
        _ = try? await client?.call("apps.close", LibraryPathParams(path: path), as: Empty.self)
        appUpdates[path] = nil
    }

    /// A visual in the Library: its title and HTML (kept beside the index), for its picture and to show it large.
    func libraryVisual(_ id: String) async -> LibraryVisual? {
        try? await client?.call("library.visual", LibraryIdParams(id: id), as: LibraryVisual.self)
    }

    /// Locate…: where a missing file is now.
    func relocateLibraryItem(_ id: String, to path: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("library.relocate", LibraryRelocateParams(id: id, path: path), as: LibraryEntryResult.self)
        await loadLibrary()
    }

    func removeAutomation(_ id: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("automations.remove", AutomationIdParams(id: id), as: Empty.self)
        await loadAutomations()
    }

    /// Redo after a card's Undo: it comes back as it was (while the engine still has it).
    @discardableResult
    func restoreAutomation(_ id: String) async throws -> Automation {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let back = try await client.call("automations.restore", AutomationIdParams(id: id), as: AutomationResult.self).automation
        await loadAutomations()
        return back
    }

    /// Run now, even while it's paused.
    func runAutomation(_ id: String) async throws -> AutomationRun {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let run = try await client.call("automations.run", AutomationIdParams(id: id), as: AutomationRunResult.self).run
        try? await refreshCatalog()
        await loadAutomations()
        return run
    }

    /// Who an automation runs as, as a name: "Piopio", or the agent's.
    func runnerName(_ runsAs: String) -> String {
        runsAs == "piopio" ? "Piopio" : (agents.first { $0.ref.id == runsAs }?.title ?? "An agent")
    }

    /// Whether an automation's runner is an agent in your cloud (docs/spec/30 K1): its time automations run up there as
    /// its own schedules; what the Mac still lists for it is parked, off, until it comes back.
    func runsInCloud(_ runsAs: String) -> Bool {
        agents.first { $0.ref.id == runsAs }?.agent?.location == .cloud
    }

    /// What changed when an agent's schedules became automations (docs/spec/27 §6), until you dismiss it.
    func migrationReport() async -> String? {
        try? await client?.call("automations.migrationReport", Empty(), as: MigrationReport.self).report
    }

    func dismissMigrationReport() async {
        _ = try? await client?.call("automations.dismissMigrationReport", Empty(), as: Empty.self)
    }

    func agentTemplates() async -> [AgentTemplate] {
        (try? await client?.call("agents.templates", Empty(), as: AgentTemplatesResult.self).templates) ?? []
    }

    func createAgent(name: String, template: String?, avatar: String, instructions: String? = nil, schedule: Nullable<String>? = nil) async throws -> ContainerRef {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let ref = try await client.call("agents.create", CreateAgentParams(name: name, template: template, avatar: avatar.isEmpty ? nil : avatar, model: model(for: .agent), owner: NSFullUserName().split(separator: " ").first.map(String.init), instructions: instructions, schedule: schedule), as: CreateSessionResult.self).ref
        try? await refreshCatalog()
        return ref
    }

    func agentDefinition(_ ref: ContainerRef) async -> AgentGetResult? {
        try? await client?.call("agents.get", RefParams(ref: ref), as: AgentGetResult.self)
    }

    func saveAgent(_ ref: ContainerRef, definition: JSONValue, instructions: String, message: String) async throws -> AgentSaveResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("agents.save", AgentSaveParams(ref: ref, definition: definition, instructions: instructions, message: message.isEmpty ? nil : message), as: AgentSaveResult.self)
    }

    func agentPeople(_ ref: ContainerRef) async -> [AgentPerson] {
        (try? await client?.call("agents.conversations", RefParams(ref: ref), as: AgentPeopleResult.self).people) ?? []
    }

    func agentRuns(_ ref: ContainerRef) async -> AgentRunsResult? {
        try? await client?.call("agents.runs", RefParams(ref: ref), as: AgentRunsResult.self)
    }

    func agentRunNow(_ ref: ContainerRef, scheduleId: String? = nil, prompt: String? = nil, trial: Bool = false) async throws -> String {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("agents.runNow", AgentRunNowParams(ref: ref, scheduleId: scheduleId, prompt: prompt, trial: trial), as: AgentRunNowResult.self).runId
    }

    // MARK: Approvals, Undo, pause and the Inbox (06-agents §4.2, §9, §12)

    /// What waits for you across agents: the sidebar's Inbox count, the Dock badge and the menu bar.
    private(set) var inboxCount = 0 {
        didSet { NSApp.dockTile.badgeLabel = inboxCount > 0 ? "\(inboxCount)" : nil }
    }
    private(set) var inbox: [InboxItem] = []

    func loadInbox() async {
        guard let result = try? await client?.call("inbox.list", Empty(), as: InboxListResult.self) else { return }
        inbox = result.items
        inboxCount = result.count
    }

    /// What the provider has billed (sidebar footer, Home, Settings › Models).
    private(set) var usage: UsageSummary?

    func loadUsage(refresh: Bool = false) async {
        if let u = try? await client?.call("usage.summary", UsageParams(refresh: refresh ? true : nil), as: UsageSummary.self) { usage = u }
    }

    /// Everything that waits for you (docs/design v2 "Needs you"): agents' Inbox items and Build sessions waiting on an approval.
    var needsYouCount: Int {
        // Approvals and questions are decisions (docs/spec/57 PP6): an agent's pending approval isn't counted twice.
        let agentApprovals = inbox.filter { $0.needsYou && $0.approval?.status == .pending }.count
        return max(0, inboxCount - agentApprovals) + watchdogNotes.count + (piopioBudget?.held.count ?? 0) + decisions.count
    }

    func markInboxRead(_ items: [InboxItem]) async {
        let unread = items.filter { !$0.read && $0.approval == nil }
        guard !unread.isEmpty else { return }
        _ = try? await client?.call("inbox.read", InboxReadParams(items: unread.map { .init(agentId: $0.agent.id, id: $0.id) }), as: Empty.self)
        await loadInbox()
    }

    /// An approval card's answer, as its decision (docs/spec/57 PP6): an agent's (allowed as asked, or with the
    /// arguments you changed), or a connected app's change in a chat (docs/spec/12-connectors).
    func decide(_ agent: ContainerRef, approvalId: String, approve: Bool, args: JSONValue? = nil, always: Bool = false, reason: String? = nil, seen: [DecisionField]? = nil) async throws {
        let id = agent.kind == .agent ? "agent:\(agent.id):\(approvalId)" : "conversation:\(agent.id):a:\(approvalId)"
        try await answerDecision(id: id, answer: always ? "always" : approve ? "allow" : "deny", note: reason, args: approve ? args : nil, seen: seen)
        if agent.kind == .agent { await loadInbox() }
    }

    func undo(_ agent: ContainerRef, undoId: String) async throws {
        try await spaceCall("agents.undo", AgentUndoParams(ref: ContainerRef(kind: .agent, id: agent.id), undoId: undoId))
    }

    func trace(_ traceId: String) async throws -> AgentTrace {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("agents.trace", TraceParams(traceId: traceId), as: AgentTrace.self)
    }

    func pause(_ agent: ContainerRef, paused: Bool) async throws {
        try await spaceCall("agents.pause", AgentPauseParams(ref: ContainerRef(kind: .agent, id: agent.id), paused: paused))
    }

    // MARK: Channels (docs/spec/63)

    /// Where each agent is reached, by its id: read when something shows it, and again when it changes.
    private(set) var channels: [String: AgentChannels] = [:]

    func loadChannels(_ agent: String) async {
        if let now = try? await client?.call("channels.status", ChannelsStatusParams(agent: agent), as: AgentChannels.self) { channels[agent] = now }
    }

    func channelCall<P: Encodable & Sendable, R: Decodable & Sendable>(_ method: String, _ params: P, as: R.Type) async throws -> R {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call(method, params, as: R.self)
    }

    func agentMemory(_ ref: ContainerRef) async -> AgentMemoryResult? {
        try? await client?.call("agents.memory", RefParams(ref: ref), as: AgentMemoryResult.self)
    }

    // MARK: An agent's files (docs/spec/06-agents §14)

    func agentFiles(_ ref: ContainerRef) async -> AgentFilesResult? {
        try? await client?.call("agents.files", RefParams(ref: ContainerRef(kind: .agent, id: ref.id)), as: AgentFilesResult.self)
    }

    func addAgentFiles(_ ref: ContainerRef, _ attachments: [Attachment]) async throws -> [AgentFile] {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("agents.files.add", AgentFilesAddParams(ref: ContainerRef(kind: .agent, id: ref.id), attachments: attachments), as: AgentFilesAdded.self).files
    }

    func noteAgentFile(_ ref: ContainerRef, name: String, note: String) async throws {
        try await spaceCall("agents.files.note", AgentFileParams(ref: ContainerRef(kind: .agent, id: ref.id), name: name, note: note))
    }

    func deleteAgentFile(_ ref: ContainerRef, name: String) async throws {
        try await spaceCall("agents.files.delete", AgentFileParams(ref: ContainerRef(kind: .agent, id: ref.id), name: name))
    }

    func memoryList(provider: String, bank: String) async -> MemoryListResult? {
        try? await client?.call("memory.list", MemoryListParams(provider: provider, bank: bank), as: MemoryListResult.self)
    }

    // MARK: Chat settings, About me, moving threads

    /// Engine-wide settings (Settings › Conversations, MCP in conversations).
    private(set) var settings: EngineSettings?

    // MARK: Outside agents (docs/spec/41)

    /// Clients waiting for your answer, oldest first; the sheet shows the first.
    var outsideConsents: [OutsideConsentRequest] = []
    @ObservationIgnored private var outsideAnswers: [UUID: CheckedContinuation<AppConsentResult, Never>] = [:]

    /// Asks you on a sheet, bringing Piopio forward: you just connected the client from another app.
    func askOutside(_ params: AppConsentParams) async -> AppConsentResult {
        await withCheckedContinuation { continuation in
            let request = OutsideConsentRequest(params: params)
            outsideAnswers[request.id] = continuation
            outsideConsents.append(request)
            NSApp.activate()
            NSApp.requestUserAttention(.criticalRequest)
        }
    }

    func answerOutside(_ id: UUID, _ result: AppConsentResult) {
        outsideConsents.removeAll { $0.id == id }
        outsideAnswers.removeValue(forKey: id)?.resume(returning: result)
    }

    /// `on: .cloud` (docs/spec/41 MS3): your server's outside agents, which this Mac's sheet approves.
    func outsideStatus(on: OutsidePlace? = nil) async -> OutsideStatus? {
        try? await client?.call("outside.status", OutsideStatusParams(on: on), as: OutsideStatus.self)
    }

    func enableOutside(_ enabled: Bool, on: OutsidePlace? = nil) async -> OutsideStatus? {
        try? await client?.call("outside.enable", OutsideEnableParams(enabled: enabled, on: on), as: OutsideStatus.self)
    }

    func updateOutsideGrant(_ id: String, _ scope: OutsideScope, on: OutsidePlace? = nil) async -> OutsideGrant? {
        try? await client?.call("outside.grants.update", OutsideGrantsUpdateParams(id: id, scope: scope, on: on), as: OutsideGrant.self)
    }

    func outsideActivity(_ id: String, on: OutsidePlace? = nil) async -> [OutsideCall] {
        (try? await client?.call("outside.grants.activity", OutsideGrantsActivityParams(id: id, on: on), as: OutsideGrantsActivityResult.self))?.calls ?? []
    }

    func revokeOutsideGrant(_ id: String, on: OutsidePlace? = nil) async {
        _ = try? await client?.call("outside.grants.revoke", OutsideGrantsRevokeParams(id: id, on: on), as: Empty.self)
    }

    func loadSettings() async {
        settings = try? await client?.call("settings.get", Empty(), as: EngineSettings.self)
    }

    func updateSettings(_ patch: SettingsPatch) async {
        if let next = try? await client?.call("settings.set", patch, as: EngineSettings.self) { settings = next }
    }

    /// Whether Apple's on-device model can run now (Settings › Models, Memory).
    /// Settings › Models › Images (docs/spec/44): the connected providers' image models, and the default.
    func imageModels() async -> ModelsImagesResult? {
        try? await client?.call("models.images", Empty(), as: ModelsImagesResult.self)
    }

    func onDeviceStatus() async -> OnDeviceStatus? {
        try? await client?.call("models.onDevice", Empty(), as: OnDeviceStatus.self)
    }

    func aboutMe() async -> MemoryResult? {
        try? await client?.call("aboutMe.get", Empty(), as: MemoryResult.self)
    }

    /// Turn into an agent (docs/spec/18 phase 3): fills the Agent start page with a draft from the conversation and
    /// opens it. Nothing is created until Create there.
    func turnIntoAgent(_ ref: ContainerRef) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        let draft = try await client.call("sessions.agentDraft", RefParams(ref: ref), as: AgentDraftResult.self)
        StartDrafts.shared.update(.agent) { d in
            d.name = draft.name
            d.text = draft.instructions
            d.schedule = draft.schedule ?? ""
            d.template = nil
        }
        // The start page, with the draft in it.
        NotificationCenter.default.post(name: .newAgent, object: nil)
    }

    /// A conversation continues in a project folder (docs/spec/18 §5): a new conversation there, with this one's text
    /// and images as context. This one stays, linked to it.
    func continueIn(_ ref: ContainerRef, project: ProjectInfo) async throws -> ContainerRef {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        let next = try await client.call("sessions.continueIn", ContinueInParams(ref: ref, cwd: project.path, approvalMode: Areas.shared.contains(.build) ? nil : .readOnly), as: CreateSessionResult.self).ref
        try? await refreshCatalog()
        return next
    }

    func subscribe(_ ref: ContainerRef, handler: @escaping ([SessionEvent]) -> Void) async throws -> SubscribeResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let sub = try await client.call("sessions.subscribe", SubscribeParams(ref: ref, fold: true), as: SubscribeResult.self)
        handlers[sub.subscriptionId] = handler
        // Events that raced ahead of the subscribe response.
        for events in orphans.removeValue(forKey: sub.subscriptionId) ?? [] { handler(events) }
        return sub
    }

    func unsubscribe(_ subscriptionId: String) {
        handlers[subscriptionId] = nil
        Task { _ = try? await client?.call("sessions.unsubscribe", UnsubscribeParams(subscriptionId: subscriptionId), as: Empty.self) }
    }

    private func dispatch(_ batch: SessionEventsNotification) {
        if let handler = handlers[batch.subscriptionId] {
            handler(batch.events)
        } else {
            orphans[batch.subscriptionId, default: []].append(batch.events)
        }
    }

    // MARK: Attention

    /// The thread shown in the main window (notifications skip it while the app is active).
    var selectedThreadId: String?

    func answerFinished(in thread: ThreadModel) {
        guard !(NSApp.isActive && selectedThreadId == thread.ref.key) else { return }
        guard case .assistant(let a)? = thread.document.lastItem else { return }
        let title = (threads + buildSessions).first { $0.ref.id == thread.ref.id }?.title ?? "Piopio"
        let failed = a.status == .error
        let body = failed ? (a.error ?? "The request failed.") : String(a.text.replacingOccurrences(of: "\n", with: " ").prefix(180))
        Notifier.shared.answer(ref: thread.ref, title: title, body: body, failed: failed)
    }

    /// A session told you something: notify unless you're looking at it. What it waits on you for (an approval, a
    /// question) is a decision, notified by decisions.changed (docs/spec/57 PP6).
    private func attention(_ change: SessionAttention) {
        guard change.kind != .waiting else { return }
        guard !(NSApp.isActive && selectedThreadId == change.ref.id) else { return }
        let body = change.kind == .waiting ? "Waiting for you · \(change.message)" : change.message
        Notifier.shared.answer(ref: change.ref, title: change.title, body: String(body.prefix(200)), failed: false, sound: change.kind == .waiting)
    }

    // MARK: Approval settings (per project)

    func setApprovalMode(_ mode: ApprovalMode, for project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, approvalMode: mode), as: ProjectsAddResult.self)
    }

    /// Links a folder on the Mac to the project, or changes whether it can be edited (docs/spec/18 §18).
    func linkFolder(_ url: URL, edit: Bool, to project: ProjectInfo) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        _ = try await client.call("projects.configure", ProjectsConfigureParams(id: project.id, linkFolder: .init(path: url.path, edit: edit)), as: ProjectsAddResult.self)
        await loadProjects()
    }

    /// Unlinks a folder from the project. Nothing on disk changes.
    func unlinkFolder(_ path: String, from project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, unlinkFolder: path), as: ProjectsAddResult.self)
        await loadProjects()
    }

    /// pi project trust (saved in ~/.pi/agent/trust.json, shared with the pi CLI).
    func setTrust(_ trusted: Bool, for project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, trust: .value(trusted)), as: ProjectsAddResult.self)
    }

    /// Takes back a trust just given in onboarding: no decision, and its commands' network filtered again.
    func undoTrust(for project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, trust: .null, network: .filtered), as: ProjectsAddResult.self)
    }

    /// The project's commands' network (docs/spec/39): open, only the sites allowed, or only this Mac.
    func setNetwork(_ network: ProjectNetwork, for project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, network: network), as: ProjectsAddResult.self)
    }

    func removeRule(_ rule: ApprovalRule, from project: ProjectInfo) async {
        _ = try? await client?.call("projects.configure", ProjectsConfigureParams(id: project.id, removeRule: rule.id), as: ProjectsAddResult.self)
    }

    /// Sessions working or waiting on you (quitting would stop them unless the engine runs in the background).
    var busySessions: [SessionSummary] {
        (threads + buildSessions).filter { [.running, .waitingApproval].contains(liveStatus[$0.ref.id]) }
    }

    /// Stops a conversation's turn: the quit alert's Stop Them and Quit (docs/spec/58 PU7).
    func abort(_ ref: ContainerRef) async {
        _ = try? await client?.call("sessions.abort", RefParams(ref: ref), as: Empty.self)
    }

    // MARK: Models and providers

    func loadModels() async throws {
        guard let client else { return }
        let list = try await client.call("models.list", ModelsListParams(), as: ModelsListResult.self)
        // A coding agent's models keep its own order (Opus first, docs/spec/31); the rest by name.
        models = list.models.filter { !$0.isAgent }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending } + list.models.filter(\.isAgent)
        ModelNames.set(models.map { ($0.provider, $0.id, ModelChip.short($0).replacingOccurrences(of: "Claude ", with: "")) })
        defaultModel = list.defaultModel
    }

    /// What a coding agent last said of its plan (docs/spec/67), from its Settings row.
    func agentPlan(_ provider: String) -> AgentPlan? {
        providers.first { $0.id == provider }?.agent?.plan
    }

    /// The plan notices you closed, by window (`PlanWords.Notice.key`): each stays closed until the next window.
    var closedPlanNotices: Set<String> = []

    func loadProviders() async {
        guard let client, let list = try? await client.call("providers.list", Empty(), as: ProvidersListResult.self) else { return }
        providers = list.providers
        providersLoaded = true
        if faux { hasKey = await scriptedSecrets.get(secretOpenRouter) != nil } else { hasKey = Keychain.exists(secretOpenRouter) }
    }

    /// Starts connecting a provider; the sign-in sheet follows `login`.
    func connect(_ provider: ProviderInfo, method: AuthMethod) async {
        guard let client else { return }
        let state = ProviderLogin(provider: provider, method: method)
        login = state
        do {
            state.loginId = try await client.call("providers.login", ProviderLoginParams(provider: provider.id, method: method), as: ProviderLoginResult.self).loginId
        } catch {
            state.apply(.failed((error as? EngineError)?.message ?? error.localizedDescription))
        }
    }

    func answerLogin(_ value: String?) async {
        guard let login, let loginId = login.loginId, case .prompt(let promptId, _, _, _, _)? = login.prompt else { return }
        login.prompt = nil
        _ = try? await client?.call("providers.answer", ProviderAnswerParams(loginId: loginId, promptId: promptId, value: value), as: Empty.self)
    }

    func cancelLogin() async {
        if let id = login?.loginId, login?.finished == false { _ = try? await client?.call("providers.cancelLogin", LoginIdParams(loginId: id), as: Empty.self) }
        login = nil
    }

    // MARK: Connected apps

    func loadConnectors() async {
        guard let client, let list = try? await client.call("connectors.list", Empty(), as: ConnectorsListResult.self) else { return }
        connectors = list.connectors
    }

    /// Starts signing in to an app; the browser opens, the sheet follows `connectorLogin`.
    func connect(_ connector: ConnectorInfo, inline: Bool = false) async {
        guard let client else { return }
        let state = ConnectorLogin(connector: connector, inline: inline)
        connectorLogin = state
        do {
            state.loginId = try await client.call("connectors.connect", ConnectorParams(connector: connector.id), as: ProviderLoginResult.self).loginId
        } catch {
            state.apply(.failed((error as? EngineError)?.message ?? error.localizedDescription))
        }
    }

    /// Connects an app for your cloud: its own sign-in in the browser; the tokens go to your Worker, never kept here.
    func connectForCloud(_ connector: ConnectorInfo) async {
        guard let client else { return }
        let state = ConnectorLogin(connector: connector)
        cloudAppLogin = state
        do {
            state.loginId = try await client.call("connectors.connect", ConnectorParams(connector: connector.id, forCloud: true), as: ProviderLoginResult.self).loginId
        } catch {
            state.apply(.failed((error as? EngineError)?.message ?? error.localizedDescription))
        }
    }

    func cancelCloudAppLogin() async {
        if let id = cloudAppLogin?.loginId, cloudAppLogin?.finished == false { _ = try? await client?.call("connectors.cancel", LoginIdParams(loginId: id), as: Empty.self) }
        cloudAppLogin = nil
    }

    func cloudApps() async throws -> [ConnectorsCloudAppsResult.App] {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return try await client.call("connectors.cloudApps", Empty(), as: ConnectorsCloudAppsResult.self).apps
    }

    func removeCloudApp(_ id: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        _ = try await client.call("connectors.cloudRemove", ConnectorsCloudRemoveParams(id: id), as: Empty.self)
    }

    func cancelConnectorLogin() async {
        if let id = connectorLogin?.loginId, connectorLogin?.finished == false { _ = try? await client?.call("connectors.cancel", LoginIdParams(loginId: id), as: Empty.self) }
        connectorLogin = nil
    }

    func disconnect(account: ConnectorInfo.Account) async {
        _ = try? await client?.call("connectors.disconnect", ConnectorAccountParams(accountId: account.id), as: Empty.self)
        await loadConnectors()
    }

    func configure(_ params: ConnectorConfigureParams) async throws {
        guard let client else { return }
        _ = try await client.call("connectors.configure", params, as: Empty.self)
        await loadConnectors()
    }

    /// One capability (all its tools) set to runs, asks first or off.
    func setPermission(_ permission: ConnectorPermission, for capability: ConnectorInfo.Capability, of connector: ConnectorInfo) async {
        try? await configure(ConnectorConfigureParams(connector: connector.id, permissions: Dictionary(uniqueKeysWithValues: capability.tools.map { ($0, permission) })))
    }

    func connectorCalendars(_ accountId: String) async throws -> [ConnectorCalendarsResult.Calendar] {
        guard let client else { return [] }
        return try await client.call("connectors.calendars", ConnectorAccountParams(accountId: accountId), as: ConnectorCalendarsResult.self).calendars
    }

    func setConnectorCalendar(_ accountId: String, _ calendarId: String, enabled: Bool) async {
        _ = try? await client?.call("connectors.setCalendar", ConnectorSetCalendarParams(accountId: accountId, calendarId: calendarId, enabled: enabled), as: Empty.self)
    }

    // Custom endpoints (LiteLLM, Ollama, LM Studio…)

    func checkEndpoint(_ baseUrl: String, key: String?, id: String?, format: EndpointFormat? = nil, headers: [String: String]? = nil) async -> EndpointCheckResult? {
        try? await client?.call("endpoints.check", EndpointCheckParams(baseUrl: baseUrl, key: key, id: id, format: format, headers: headers), as: EndpointCheckResult.self)
    }

    /// Adds or updates an endpoint; throws the engine's reason when the server doesn't answer as expected (unless `force`).
    @discardableResult
    func saveEndpoint(_ params: EndpointSaveParams) async throws -> String {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        let id = try await client.call("endpoints.save", params, as: EndpointSaveResult.self).id
        await loadProviders()
        try? await loadModels()
        return id
    }

    func saveEndpoint(id: String?, name: String, baseUrl: String, key: String?) async throws {
        try await saveEndpoint(EndpointSaveParams(id: id, name: name, baseUrl: baseUrl, key: key))
    }

    func removeEndpoint(_ provider: ProviderInfo) async {
        let roles = ModelRole.allCases.filter { model(for: $0)?.provider == provider.id }
        _ = try? await client?.call("endpoints.remove", EndpointIdParams(id: provider.id), as: Empty.self)
        await loadProviders()
        try? await loadModels()
        reassign(roles)
    }

    // Provider keys and model visibility (Settings › Models)

    func verifyKey(_ provider: String, key: String) async -> ProviderVerifyResult? {
        try? await client?.call("providers.verifyKey", ProviderKeyParams(provider: provider, key: key), as: ProviderVerifyResult.self)
    }

    func saveKey(_ provider: String, key: String) async throws {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
        _ = try await client.call("providers.saveKey", ProviderKeyParams(provider: provider, key: key), as: Empty.self)
        if provider == "openrouter" { hasKey = true }
        await loadProviders()
        try? await loadModels()
    }

    func providerModels(_ provider: String) async -> [ProviderModelsResult.Model] {
        (try? await client?.call("providers.models", ProviderParams(provider: provider), as: ProviderModelsResult.self).models) ?? []
    }

    func setHidden(_ provider: String, hidden: [String]) async {
        _ = try? await client?.call("providers.setHidden", ProviderHiddenParams(provider: provider, hidden: hidden), as: Empty.self)
        try? await loadModels()
        await loadProviders()
    }

    /// Defaults that used a removed provider move to the first model still available.
    private func reassign(_ roles: [ModelRole]) {
        guard let fallback = models.first(where: { $0.provider != "faux" }) ?? models.first else { return }
        for role in roles { setModel(fallback.ref, for: role) }
    }

    func detectEndpoints() async -> [EndpointsDetectResult.Found] {
        (try? await client?.call("endpoints.detect", Empty(), as: EndpointsDetectResult.self).found) ?? []
    }

    func disconnect(_ provider: ProviderInfo) async {
        let roles = ModelRole.allCases.filter { model(for: $0)?.provider == provider.id }
        defer { reassign(roles) }
        _ = try? await client?.call("providers.logout", ProviderParams(provider: provider.id), as: Empty.self)
        if provider.id == "openrouter" { hasKey = false }
        await loadProviders()
        try? await loadModels()
    }

    // MARK: Secrets

    func saveKey(_ key: String) async throws {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        if faux { await scriptedSecrets.set(secretOpenRouter, value: trimmed) } else { try Keychain.write(secretOpenRouter, value: trimmed) }
        hasKey = true
        _ = try? await client?.call("secrets.changed", SecretChangedParams(name: secretOpenRouter), as: Empty.self)
    }
}


/// Scripted UI checks never access or modify the user's Keychain.
private actor ScriptedSecrets {
    private var values: [String: String] = [:]
    func get(_ name: String) -> String? { values[name] }
    func set(_ name: String, value: String?) { values[name] = value }
}

/// One engine start, timed step by step: a line in the app's log (subsystem app.piopio, category "startup") for each
/// start that gets to ready. With the engine's own "Startup:" lines in engine.log, it shows where the wait goes.
@MainActor
private final class StartupLaps {
    private static let log = Logger(subsystem: "app.piopio", category: "startup")
    private let first: Bool
    private let began = ContinuousClock.now
    private var last = ContinuousClock.now
    private var laps: [(String, Duration)] = []
    /// When the app was shown as ready, and how many steps came before; the rest loaded behind.
    private var readyAt: Duration?
    private var readyIndex = 0
    private var readyAfterLaunch: Int?
    /// Connection attempts after launching (or waiting for) the engine: 10, 20, 40, 80, then 100 ms apart.
    var tries = 0

    init(first: Bool) { self.first = first }

    func lap(_ name: String) {
        let now = ContinuousClock.now
        laps.append((name, now - last))
        last = now
    }

    func ready() {
        readyAt = ContinuousClock.now - began
        readyIndex = laps.count
        // The first start also says how long after the app's own launch it was ready.
        if first { readyAfterLaunch = Self.sinceLaunch() }
    }

    func log(engine: String) {
        func ms(_ d: Duration) -> Int { Int(d.components.seconds * 1000 + d.components.attoseconds / 1_000_000_000_000_000) }
        func list(_ part: ArraySlice<(String, Duration)>) -> String { part.map { "\($0.0) \(ms($0.1))" }.joined(separator: ", ") }
        let steps = "\(list(laps[..<readyIndex])); then \(list(laps[readyIndex...]))"
        let ready = readyAt.map(ms) ?? -1
        let launch = readyAfterLaunch.map { ", \($0) ms after app launch" } ?? ""
        Self.log.notice("Engine ready in \(ready, privacy: .public) ms\(launch, privacy: .public), all loaded in \(ms(ContinuousClock.now - self.began), privacy: .public) ms (\(self.first ? "first" : "again", privacy: .public), \(engine, privacy: .public) engine, \(self.tries, privacy: .public) tries): \(steps, privacy: .public)")
    }

    /// Milliseconds since this process started, from the kernel's record of it.
    private static func sinceLaunch() -> Int? {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return nil }
        let start = info.kp_proc.p_un.__p_starttime
        let started = Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000
        return Int((Date().timeIntervalSince1970 - started) * 1000)
    }
}
