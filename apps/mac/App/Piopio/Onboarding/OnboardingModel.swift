import Foundation
import PiopioKit
import SwiftUI

/// What onboarding found on this Mac and what you chose on Connect (docs/spec/54 §3.2, §4), and what Launch needs.
/// Nothing is saved before Use these (`apply`), except a key you paste and a GitHub sign-in, which are saved when
/// they're done, as in Settings.
@MainActor @Observable final class OnboardingModel {
    enum Ping: Equatable { case checking, ok(Int), failed(String) }

    let engine: EngineController

    // The scan (54 §4.1)
    private(set) var scanning = false
    private(set) var heard: Set<OnboardingSource> = []
    /// The coding agents, found or not.
    private(set) var agents: [ProviderInfo] = []
    /// Model servers answering on this Mac that aren't added yet.
    private(set) var local: [LocalServerFound] = []
    var github: GitHubStatus?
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

    // After Use these
    private(set) var saving = false
    private(set) var applied = false
    /// The projects Use these added (or that were already there), newest first.
    private(set) var projects: [ProjectInfo] = []
    /// The model new conversations start with, and the one agents run on (a pi model: agents can't run on a coding agent).
    private(set) var conversationModel: ModelRef?
    private(set) var agentModel: ModelRef?
    var error: String?

    init(engine: EngineController) { self.engine = engine }

    // MARK: Scanning

    /// Looks around again (on Meet, and after Check again); each source fills in as it answers.
    func scan() async {
        let id = UUID().uuidString
        scanId = id
        scanning = true
        heard = []
        engine.onboardingFound = { [weak self] found in
            guard let self, found.scanId == self.scanId else { return }
            self.take(found)
        }
        if folders.isEmpty { await loadFolders() }
        do {
            let result = try await engine.scanForOnboarding(scanId: id)
            guard scanId == id else { return }
            agents = result.agents
            local = result.local
            github = result.github
            suggested = result.suggested
            heard = Set(OnboardingSource.allCases)
        } catch {
            self.error = (error as? EngineError)?.message ?? error.localizedDescription
        }
        scanning = false
        checkNew()
    }

    private func take(_ found: OnboardingFoundNotification) {
        heard.insert(found.source)
        if let agents = found.agents { self.agents = agents }
        if let local = found.local { self.local = local }
        if let github = found.github { self.github = github }
        checkNew()
    }

    private func loadFolders() async {
        let known = Set(engine.projects.map { URL(fileURLWithPath: $0.path).standardizedFileURL.path })
        let found = await Task.detached { CodeFolders.scan(limit: 12).folders }.value
        folders = found.filter { !known.contains($0.url.standardizedFileURL.path) }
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

    /// Found something: say how many, for Meet's footer.
    var foundCount: Int {
        readyAgents.count + providers.count + local.count + (github?.connected == true ? 1 : 0) + folders.count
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

    /// Every row that can answer, in OB3's order (the summary's default and Change follow it).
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

    // MARK: The summary

    /// The model new conversations will use: the one you picked, else OB3's first among the rows that are on.
    var defaultModel: ModelRef? {
        let on = answering.filter { isOn($0.id) }
        if let chosen, on.contains(where: { $0.id == chosen.provider }) { return chosen }
        if let suggested, on.contains(where: { $0.id == suggested.provider }) { return suggested }
        for p in on { if let ref = model(of: p.id) { return ref } }
        return nil
    }

    /// One choice per row that's on, for Change.
    var choices: [ModelRef] { answering.filter { isOn($0.id) }.compactMap { model(of: $0.id) } }

    /// Local servers to add on Use these.
    var localOn: [LocalServerFound] { local.filter { isOn($0.baseUrl) } }

    /// Something can answer once you continue.
    var canContinue: Bool { defaultModel != nil || !localOn.isEmpty }

    func provider(_ id: String) -> ProviderInfo? { answering.first { $0.id == id } }

    func name(of ref: ModelRef) -> String { engine.model(ref)?.name ?? ref.id }

    /// "your Max plan, no extra cost", "free, on this Mac", "billed to your OpenRouter key".
    func cost(of ref: ModelRef) -> String {
        guard let p = provider(ref.provider) else { return "" }
        if p.isAgent || p.connectedWith == .oauth { return "on your plan" }
        if p.endpoint?.local == true { return "free, on this Mac" }
        return "billed to your \(p.name) key"
    }

    /// The first pi model that's on (agents run on pi-durable, never on a coding agent).
    var piModel: ModelRef? {
        for p in providers where isOn(p.id) { if let ref = model(of: p.id) { return ref } }
        return nil
    }

    var tickedCount: Int { folders.filter { ticked.contains($0.id) }.count }

    // MARK: Use these (54 §4.3)

    func apply() async {
        saving = true
        defer { saving = false }
        error = nil
        // This Mac's servers become endpoints.
        var savedLocal: [String] = []
        for server in localOn {
            do { savedLocal.append(try await engine.saveEndpoint(EndpointSaveParams(id: nil, name: server.name, baseUrl: server.baseUrl, key: nil))) } catch { self.error = "Couldn't add \(server.name): \((error as? EngineError)?.message ?? error.localizedDescription)" }
        }
        // A provider switched off leaves the model picker (its models hidden); one switched on comes back.
        for p in providers where p.endpoint == nil || p.endpoint?.local == true {
            let all = await engine.providerModels(p.id)
            let hide = isOn(p.id) ? [] : all.map(\.id)
            if Set(all.filter(\.hidden).map(\.id)) != Set(hide) { await engine.setHidden(p.id, hidden: hide) }
        }
        // The folders you ticked become projects, newest first.
        var added: [ProjectInfo] = []
        for folder in folders where ticked.contains(folder.id) {
            if let project = await engine.addProject(folder.url, lens: .build) { added.append(project) }
        }
        projects = added
        try? await engine.loadModels()
        let firstLocal = savedLocal.first.flatMap { id in engine.models.first { $0.provider == id } }.map { ModelRef(provider: $0.provider, id: $0.id) }
        conversationModel = defaultModel ?? firstLocal
        agentModel = piModel ?? firstLocal
        if let model = conversationModel { engine.setModel(model, for: .chat) }
        // A coding agent can't run an agent: agents get the first pi model, unless you already chose theirs.
        if let model = conversationModel, provider(model.provider)?.isAgent == true, UserDefaults.standard.string(forKey: EngineController.ModelRole.agent.rawValue) == nil, let agentModel {
            engine.setModel(agentModel, for: .agent)
        }
        applied = true
    }

    /// Set up later: nothing is saved; Launch says so.
    func skipConnect() {
        projects = []
        conversationModel = nil
        agentModel = nil
        applied = false
    }

    func stop() { engine.onboardingFound = nil }
}
