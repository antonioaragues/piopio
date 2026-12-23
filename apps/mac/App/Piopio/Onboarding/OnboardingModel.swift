import Foundation
import PiopioKit
import SwiftUI

/// What onboarding found on this Mac and what you chose in it (docs/spec/54 §3, §4). Each step saves its own choices
/// with its button (`applyPlans`, `applyWork`, `applyKnow`); Not now saves nothing. A key you paste, or a sign-in, is saved when
/// it's done, as in Settings.
@MainActor @Observable final class OnboardingModel {
    enum Ping: Equatable { case checking, ok(Int), failed(String) }

    let engine: EngineController

    // The scan (54 §4.1)
    private(set) var scanning = false
    /// The first look hasn't finished; the later ones, while you install something, go unannounced.
    private(set) var firstLook = true
    private(set) var heard: Set<OnboardingSource> = []
    /// The coding agents, found or not.
    private(set) var agents: [ProviderInfo] = []
    /// Model servers answering on this Mac that aren't added yet.
    private(set) var local: [LocalServerFound] = []
    private(set) var suggested: ModelRef?
    private var scanId = ""

    // The checks and your choices
    /// The test message's state per provider id (54 §4.2).
    private(set) var pings: [String: Ping] = [:]
    /// Rows you switched off: provider ids, and local servers' addresses.
    var off: Set<String> = []
    /// The model you picked with Change; nil goes by OB3's order.
    var chosen: ModelRef?
    /// Providers whose key was pasted here: tested like a sign-in.
    private var pasted: Set<String> = []
    private(set) var folders: [CodeFolders.Folder] = []
    var ticked: Set<String> = []

    /// Tools set up in other apps on this Mac (MCP servers in Claude Desktop, Cursor…), each once.
    private(set) var tools: [Tool] = []
    var tickedTools: Set<String> = []
    /// "I know what's inside, and I trust it": never ticked for you.
    var trusts = false

    struct Tool: Identifiable, Hashable {
        let app: String
        let server: McpDetectResult.Found.Server
        var id: String { server.name }
    }

    // What you'd like a hand with
    private(set) var wants: Set<OnboardingWant> = []
    /// The one you chose last: Piopio dresses for it.
    private(set) var lastWant: OnboardingWant?

    // Something to think with, when there's nothing (or you want another)
    enum Way: Int, CaseIterable { case chatgpt, claude, openrouter, local }
    var way: Way = .chatgpt
    /// "Use another account or a key…" opened the ways while there's something already.
    var addingAnother = false
    /// You went to install or sign in somewhere else: look again every few seconds.
    var waiting = false

    // What other assistants know about you (54 §3.7)
    /// Claude Code's notes, and what you pasted before them.
    private(set) var facts: [OnboardingFact] = []
    var keptFacts: Set<String> = []
    private(set) var lookedForNotes = false
    /// "Bring what Claude or ChatGPT know…" opened the question while there are facts already.
    var asking = false
    var asked = OnboardingAssistant.claude
    var answer = ""
    private(set) var reading = false
    /// Saved here, by fact, as About me has it, so leaving one out after going back takes it out again.
    private(set) var remembered: [String: String] = [:]
    private var turnedOnAboutMe = false
    /// How many show at first; no more of Claude Code's notes are kept without you asking.
    static let fewFacts = 6

    private(set) var saving = false
    private(set) var plansApplied = false
    /// The model new conversations start with, and the one agents run on (a pi model: agents can't run on a coding agent).
    private(set) var conversationModel: ModelRef?
    private(set) var agentModel: ModelRef?
    /// Added here, by folder, so taking the tick away after going back takes it out again.
    private var added: [String: String] = [:]
    private var addedTools: Set<String> = []
    private var trustedHere: Set<String> = []
    /// Made with "Start a new project", or chosen at the end.
    private var made: [String] = []
    var error: String?

    /// PIOPIO_DEMO_SCAN (captures): "none" finds nothing, "demo" makes up the folders and tools.
    private let demo = DebugAutomation.enabled ? ProcessInfo.processInfo.environment["PIOPIO_DEMO_SCAN"] : nil

    init(engine: EngineController) { self.engine = engine }

    func toggle(_ want: OnboardingWant) {
        if wants.remove(want) == nil {
            wants.insert(want)
            lastWant = want
        } else if lastWant == want {
            lastWant = OnboardingWant.allCases.last(where: wants.contains)
        }
    }

    // MARK: Scanning

    /// Looks around (as onboarding opens, and again while you set something up elsewhere); each source fills in as it
    /// answers.
    func scan() async {
        let id = UUID().uuidString
        scanId = id
        scanning = true
        heard = []
        engine.onboardingFound = { [weak self] found in
            guard let self, found.scanId == self.scanId else { return }
            self.take(found)
        }
        if demo == "none" {
            heard = Set(OnboardingSource.allCases)
            scanning = false
            firstLook = false
            return
        }
        if folders.isEmpty { await loadFolders() }
        if tools.isEmpty { await loadTools() }
        do {
            let result = try await engine.scanForOnboarding(scanId: id)
            guard scanId == id else { return }
            agents = result.agents
            local = result.local
            suggested = result.suggested
            heard = Set(OnboardingSource.allCases)
        } catch {
            self.error = (error as? EngineError)?.message ?? error.localizedDescription
        }
        scanning = false
        firstLook = false
        checkNew()
    }

    private func take(_ found: OnboardingFoundNotification) {
        heard.insert(found.source)
        if let agents = found.agents { self.agents = agents }
        if let local = found.local { self.local = local }
        checkNew()
    }

    /// Looks again after something changed outside Piopio (an install, a sign-in in Terminal).
    func lookAgain() async {
        guard !scanning else { return }
        await engine.loadProviders()
        try? await engine.loadModels()
        await scan()
    }

    private func loadTools() async {
        if demo == "demo" {
            tools = [Tool(app: "Claude Desktop", server: .init(name: "Notion", url: "https://example.com/mcp"))]
        } else if let found = try? await engine.client?.call("mcp.detect", Empty(), as: McpDetectResult.self).found {
            var seen = Set<String>()
            tools = found.flatMap { app in app.servers.map { Tool(app: app.app, server: $0) } }.filter { seen.insert($0.id).inserted }
        }
        tickedTools = Set(tools.map(\.id))
    }

    private func loadFolders() async {
        if demo == "demo" {
            let day = 86_400.0
            folders = [("storefront", 1.0, true, "T3 Code"), ("piano-notes", 3, true, nil), ("client-export", 40, false, nil)].map {
                CodeFolders.Folder(url: URL(fileURLWithPath: "/Users/you/Code/\($0.0)"), modified: Date(timeIntervalSinceNow: -$0.1 * day), git: $0.2, usedWithPi: false, app: $0.3)
            }
            ticked = CodeFolders.ticked(folders)
            return
        }
        let known = Set(engine.projects.map { URL(fileURLWithPath: $0.path).standardizedFileURL.path })
        let found = await Task.detached { CodeFolders.scan(limit: 12).folders }.value
        let apps = (try? await engine.client?.call("onboarding.projects", Empty(), as: OnboardingProjectsResult.self))?.projects ?? []
        folders = CodeFolders.adding(apps.map { ($0.path, $0.app) }, to: found).filter { !known.contains($0.url.standardizedFileURL.path) }
        ticked = CodeFolders.ticked(folders)
    }

    /// A folder you dropped: at the top, ticked.
    func add(_ url: URL) {
        let id = url.path
        if !folders.contains(where: { $0.id == id }) {
            let git = FileManager.default.fileExists(atPath: url.appendingPathComponent(".git").path)
            folders.insert(CodeFolders.Folder(url: url, modified: Date(), git: git, usedWithPi: false), at: 0)
        }
        ticked.insert(id)
    }

    // MARK: Rows

    private static let agentOrder = ["claude-code", "codex-cli", "antigravity-cli"]
    private func ordered(_ list: [ProviderInfo]) -> [ProviderInfo] {
        list.sorted { (Self.agentOrder.firstIndex(of: $0.id) ?? 9) < (Self.agentOrder.firstIndex(of: $1.id) ?? 9) }
    }

    /// Coding agents signed in: they can answer.
    var readyAgents: [ProviderInfo] { ordered(agents.filter { $0.status == .connected }) }
    /// Installed but signed out.
    var signedOutAgents: [ProviderInfo] { ordered(agents.filter { $0.status == .needsAttention }) }
    /// Not on this Mac.
    var missingAgents: [ProviderInfo] { ordered(agents.filter { $0.status == .notConnected }) }

    /// Providers already connected (sign-ins, keys, endpoints), in OB3's order: sign-ins, keys, this Mac, elsewhere.
    var providers: [ProviderInfo] {
        let list = engine.providers.filter { !$0.isAgent && $0.isConnected && $0.id != "faux" }
        func rank(_ p: ProviderInfo) -> Int {
            if let e = p.endpoint { return e.local ? 2 : 3 }
            return p.connectedWith == .oauth ? 0 : 1
        }
        return list.enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    }

    /// Something on this Mac can answer, or could once added.
    var foundAny: Bool { demo != "none" && (!answering.isEmpty || !local.isEmpty) }

    /// The first look is still going and nothing has turned up yet.
    var lookingFirst: Bool { firstLook && !foundAny }

    /// Showing the ways to get something to think with, not what was found.
    var showsWays: Bool { !lookingFirst && (!foundAny || addingAnother) }

    /// The ways left to offer: not what you already have.
    var ways: [Way] {
        Way.allCases.filter { way in
            guard foundAny else { return true }
            return switch way {
            case .chatgpt: !providers.contains { $0.id == "openai" }
            case .claude: !readyAgents.contains { $0.id == "claude-code" }
            case .openrouter: !providers.contains { $0.id == "openrouter" }
            case .local: local.isEmpty && !providers.contains { $0.endpoint?.local == true }
            }
        }
    }

    var claude: ProviderInfo? { agents.first { $0.id == "claude-code" } }

    /// How many can answer: one more ends "Use another account or a key…".
    var answeringCount: Int { answering.count + local.count }

    /// Every row that can answer, in OB3's order (the default model and the start step's menu follow it).
    private var answering: [ProviderInfo] { readyAgents + providers }

    /// What a provider's row tests and offers: the suggestion when it's this provider's, else its first model.
    func model(of provider: String) -> ModelRef? {
        if let suggested, suggested.provider == provider { return suggested }
        return engine.models.first { $0.provider == provider }.map { ModelRef(provider: $0.provider, id: $0.id) }
    }

    func isOn(_ id: String) -> Bool {
        if case .failed = pings[id] { return false }
        return !off.contains(id)
    }

    func setOn(_ id: String, _ on: Bool) {
        if on { off.remove(id) } else { off.insert(id) }
    }

    /// Sign-ins, coding agents and this Mac's servers are free to ask (OB2); a key only when it was pasted here.
    private func testable(_ p: ProviderInfo) -> Bool {
        p.isAgent || p.connectedWith == .oauth || p.endpoint?.local == true || pasted.contains(p.id)
    }

    /// Tests every row that can be tested and hasn't been.
    func checkNew() {
        for p in answering where testable(p) && pings[p.id] == nil && p.status == .connected {
            guard let ref = model(of: p.id) else { continue }
            check(p.id, ref)
        }
    }

    func retry(_ id: String) {
        guard let ref = model(of: id) else { return }
        check(id, ref)
    }

    private func check(_ id: String, _ ref: ModelRef) {
        pings[id] = .checking
        Task {
            let result = await engine.ping(ref)
            pings[id] = result.map { $0.ok ? .ok($0.ms) : .failed($0.error ?? "It didn't answer.") } ?? .failed("The engine didn't answer.")
        }
    }

    /// A key you pasted was saved: its provider is tested once it's listed.
    func pastedKey(for provider: String) async {
        pasted.insert(provider)
        await engine.loadProviders()
        try? await engine.loadModels()
        checkNew()
    }

    // MARK: The model

    /// The model new conversations will use: the one you picked, else OB3's first among the rows that are on.
    var defaultModel: ModelRef? {
        let on = answering.filter { isOn($0.id) }
        if let chosen, on.contains(where: { $0.id == chosen.provider }) { return chosen }
        if let suggested, on.contains(where: { $0.id == suggested.provider }) { return suggested }
        for p in on { if let ref = model(of: p.id) { return ref } }
        return nil
    }

    /// One choice per row that's on, for the start step's menu.
    var choices: [ModelRef] { answering.filter { isOn($0.id) }.compactMap { model(of: $0.id) } }

    /// Local servers to add with the step's button.
    var localOn: [LocalServerFound] { local.filter { isOn($0.baseUrl) } }

    /// Something can answer once you continue.
    var canContinue: Bool { defaultModel != nil || !localOn.isEmpty }

    func provider(_ id: String) -> ProviderInfo? { answering.first { $0.id == id } }

    func name(of ref: ModelRef) -> String { engine.model(ref)?.name ?? ref.id }

    /// The first pi model that's on (agents run on pi-durable, never on a coding agent).
    var piModel: ModelRef? {
        for p in providers where isOn(p.id) { if let ref = model(of: p.id) { return ref } }
        return nil
    }

    /// What new conversations run on: your choice here, or (Not now) a model that was already connected.
    var conversation: ModelRef? {
        if let chosen, engine.model(chosen) != nil { return chosen }
        if plansApplied { return defaultModel ?? conversationModel }
        guard let ref = engine.preferredModel, engine.model(ref) != nil else { return nil }
        return ref
    }

    /// What an agent would run on, if anything can.
    var briefingModel: ModelRef? { agentModel ?? piModel }

    // MARK: Saving (54 §4.3)

    private func message(_ error: Error) -> String { (error as? EngineError)?.message ?? error.localizedDescription }

    /// "Think with these": this Mac's servers become endpoints, what's off leaves the model picker, and new
    /// conversations get their model.
    func applyPlans() async {
        saving = true
        defer { saving = false }
        error = nil
        var savedLocal: [String] = []
        for server in localOn {
            do {
                savedLocal.append(try await engine.saveEndpoint(EndpointSaveParams(id: nil, name: server.name, baseUrl: server.baseUrl, key: nil)))
                // It's one of the providers now: coming back to this step mustn't add it twice.
                local.removeAll { $0.baseUrl == server.baseUrl }
            } catch { self.error = "Couldn’t add \(server.name): \(message(error))" }
        }
        // A provider switched off leaves the model picker (its models hidden); one switched on comes back.
        for p in providers where p.endpoint == nil || p.endpoint?.local == true {
            let all = await engine.providerModels(p.id)
            let hide = isOn(p.id) ? [] : all.map(\.id)
            if Set(all.filter(\.hidden).map(\.id)) != Set(hide) { await engine.setHidden(p.id, hidden: hide) }
        }
        try? await engine.loadModels()
        let firstLocal = savedLocal.first.flatMap { id in engine.models.first { $0.provider == id } }.map { ModelRef(provider: $0.provider, id: $0.id) }
        conversationModel = defaultModel ?? firstLocal
        agentModel = piModel ?? firstLocal
        plansApplied = true
        if let model = conversationModel { use(model) }
    }

    /// New conversations use this one. A coding agent can't run an agent: agents get the first pi model, unless you
    /// already chose theirs.
    func use(_ model: ModelRef) {
        engine.setModel(model, for: .chat)
        if isCodingAgent(model), UserDefaults.standard.string(forKey: EngineController.ModelRole.agent.rawValue) == nil, let briefingModel {
            engine.setModel(briefingModel, for: .agent)
        }
    }

    func isCodingAgent(_ ref: ModelRef) -> Bool { engine.model(ref)?.agent == true || provider(ref.provider)?.isAgent == true }

    /// Not now: what you had stays as it was.
    func skipPlans() {
        plansApplied = false
        chosen = nil
        conversationModel = nil
        agentModel = nil
    }

    var tickedCount: Int { folders.filter { ticked.contains($0.id) }.count + tools.filter { tickedTools.contains($0.id) }.count }

    /// "Bring these": the ticked folders become projects, trusted only if you said so, and the ticked tools are copied
    /// to Piopio. What an earlier Bring these added and is no longer ticked goes away again. False when something
    /// couldn't be added (`error` says what).
    func applyWork() async -> Bool {
        saving = true
        defer { saving = false }
        error = nil
        for (folder, id) in added where !ticked.contains(folder) {
            if let project = engine.projects.first(where: { $0.id == id }) { await engine.removeProject(project) }
            added[folder] = nil
        }
        for folder in folders where ticked.contains(folder.id) && added[folder.id] == nil {
            if let project = await engine.addProject(folder.url, lens: .build) { added[folder.id] = project.id } else { error = "Couldn’t add \(folder.url.lastPathComponent). Is it still there?" }
        }
        await engine.loadProjects()
        for project in projects where added.values.contains(project.id) {
            if trusts, project.trustMatters {
                await engine.setTrust(true, for: project)
                trustedHere.insert(project.id)
            } else if !trusts, trustedHere.remove(project.id) != nil {
                await engine.undoTrust(for: project)
            }
        }
        for tool in tools {
            let on = tickedTools.contains(tool.id)
            guard on != addedTools.contains(tool.id) else { continue }
            do {
                let s = tool.server
                if on {
                    // Chats too: whoever brings one from another app expects it wherever they ask.
                    _ = try await engine.client?.call("mcp.add", McpAddParams(scope: .global, name: s.name, command: s.command, args: s.args, url: s.url, env: s.env, chat: true), as: Empty.self)
                    addedTools.insert(tool.id)
                } else {
                    _ = try await engine.client?.call("mcp.remove", McpNameParams(scope: .global, name: s.name), as: Empty.self)
                    addedTools.remove(tool.id)
                }
            } catch { self.error = "Couldn’t \(on ? "add" : "remove") \(tool.server.name): \(message(error))" }
        }
        await engine.loadProjects()
        return error == nil
    }

    // MARK: What they know about you

    /// The question shows, not the list: you asked for it, or there's nothing to go through.
    var asksThem: Bool { asking || facts.isEmpty }
    var hasAnswer: Bool { !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    var keptCount: Int { facts.filter { keptFacts.contains($0.id) }.count }

    /// Claude Code's notes, read as you get to the step. They go nowhere but this window.
    func loadNotes() async {
        guard !lookedForNotes else { return }
        var notes: [OnboardingFact] = []
        if demo == "demo" {
            notes = ["Likes short answers, in Spanish", "Uses pnpm, never npm", "Ask before every commit", "Reviews every design before it’s built"].map { OnboardingFact(id: $0, text: $0, from: .claudeCode) }
        } else if demo != "none", let found = try? await engine.client?.call("onboarding.notes", Empty(), as: OnboardingNotesResult.self).notes {
            notes = found.map { OnboardingFact(id: $0.id, text: $0.text, from: .claudeCode) }
        }
        guard !lookedForNotes else { return }
        facts = notes
        keptFacts = Set(notes.prefix(Self.fewFacts).map(\.id))
        lookedForNotes = true
    }

    func askAgain() {
        error = nil
        asking = true
    }

    /// "Read It": what you pasted becomes facts, above the ones there.
    func readAnswer() async {
        let text = String(answer.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60_000))
        guard !text.isEmpty, !reading else { return }
        reading = true
        defer { reading = false }
        error = nil
        do {
            guard let result = try await engine.client?.call("onboarding.facts", OnboardingFactsParams(text: text, model: conversation), as: OnboardingFactsResult.self) else { return }
            let new = OnboardingFact.new(result.facts, from: asked, besides: facts)
            guard !new.isEmpty else {
                error = result.facts.isEmpty ? "I didn’t find anything about you in that. Is it the whole answer?" : "I already have all of that."
                return
            }
            facts = new + facts
            keptFacts.formUnion(new.map(\.id))
            answer = ""
            asking = false
            if let problem = result.problem { error = "The model couldn’t read it (\(problem)), so these are its lines as they came." }
        } catch { self.error = message(error) }
    }

    /// "Remember 3": the facts you keep go to About me, on from now if it wasn't; the ones an earlier press saved and
    /// you now leave out come back out. False when it couldn't (`error` says why).
    func applyKnow() async -> Bool {
        let add = facts.filter { keptFacts.contains($0.id) && remembered[$0.id] == nil }
        let remove = remembered.filter { !keptFacts.contains($0.key) }
        guard !add.isEmpty || !remove.isEmpty else { return true }
        saving = true
        defer { saving = false }
        error = nil
        do {
            guard let client = engine.client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine isn't running.") }
            let result = try await client.call("aboutMe.change", AboutMeChangeParams(add: add.map(\.text), remove: Array(remove.values)), as: AboutMeChangeResult.self)
            for id in remove.keys { remembered[id] = nil }
            // One About me had already isn't ours to take out later.
            for fact in add where result.added.contains(fact.text) { remembered[fact.id] = fact.text }
            if engine.settings == nil { await engine.loadSettings() }
            if keptCount > 0, engine.settings?.aboutMe.enabled == false {
                await engine.updateSettings(SettingsPatch(aboutMe: .init(enabled: true)))
                turnedOnAboutMe = true
            } else if keptCount == 0, turnedOnAboutMe {
                await engine.updateSettings(SettingsPatch(aboutMe: .init(enabled: false)))
                turnedOnAboutMe = false
            }
            return true
        } catch {
            self.error = message(error)
            return false
        }
    }

    /// The projects to start in: what you just brought, then what was there.
    var projects: [ProjectInfo] {
        let mine = made + folders.compactMap { added[$0.id] }
        return mine.compactMap { id in engine.projects.first { $0.id == id } } + engine.projects.filter { !mine.contains($0.id) }
    }

    /// "Start a new project": its folder is made in ~/Piopio.
    func makeProject(named name: String) async -> Bool {
        do {
            made.insert(try await engine.createProject(name: name).id, at: 0)
            error = nil
            return true
        } catch {
            self.error = message(error)
            return false
        }
    }

    /// A folder chosen at the end, for "Look at a folder".
    func addProject(_ url: URL) async -> ProjectInfo? {
        guard let project = await engine.addProject(url, lens: .build) else { return nil }
        if !made.contains(project.id) { made.insert(project.id, at: 0) }
        return project
    }

    func stop() { engine.onboardingFound = nil }
}
