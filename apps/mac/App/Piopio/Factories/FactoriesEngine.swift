import Foundation
import PiopioKit

/// Factories (docs/spec/56): the engine's `factories.*` methods for the app. The list is kept on the controller
/// (`factories`, read again on `factory.changed`); a factory's queue and jobs, and a job, are read by the page that
/// shows them, again whenever `factoriesGeneration` moves.
extension EngineController {
    func loadFactories() async {
        guard let list = try? await client?.call("factories.list", FactoriesListParams(), as: FactoriesListResult.self) else { return }
        setFactories(list.factories, playbooks: list.playbooks)
    }

    /// Factories are an experiment you turn on in Settings › General (docs/spec/56 SF43). Off: nothing of them shows.
    var factoriesOn: Bool { settings?.experimental?.factories == true }

    /// Decisions waiting for you across every factory: the sidebar's count (SF24).
    var factoriesWaiting: Int { factories.reduce(0) { $0 + $1.waiting } }

    /// The factory a page belongs to: its own, one of its jobs', or a conversation of one.
    func factory(of item: SidebarItem) -> Factory? {
        let id: String? = switch item {
        case .factory(let id): id
        case .factoryJob(let job): factoryOfJob[job] ?? buildSessions.first { $0.factory?.job == job }?.factory?.factory
        case .session(let id): buildSessions.first { $0.ref.id == id }?.factory?.factory
        default: nil
        }
        return id.flatMap { id in factories.first { $0.id == id } }
    }

    func factory(_ id: String) async -> FactoriesGetResult? {
        let detail = try? await client?.call("factories.get", FactoriesGetParams(id: id), as: FactoriesGetResult.self)
        if let detail { rememberFactoryJobs(detail.jobs) }
        return detail
    }

    func factoryJob(_ id: String) async -> FactoryJob? {
        let job = try? await client?.call("factories.job", FactoriesJobParams(id: id), as: FactoriesJobResult.self).job
        if let job { rememberFactoryJobs([job]) }
        return job
    }

    /// A file of the job's folder: `job.md`, `review.md`, an evidence output.
    func factoryFile(job: String, name: String) async -> String? {
        try? await client?.call("factories.file", FactoriesFileParams(job: job, name: name), as: FactoriesFileResult.self).text
    }

    func factoryDiff(job: String, path: String? = nil) async throws -> String {
        try await connected().call("factories.diff", FactoriesDiffParams(job: job, path: path), as: FactoriesDiffResult.self).diff
    }

    @discardableResult
    func createFactory(project: String, playbook: String? = nil) async throws -> Factory {
        let made = try await connected().call("factories.create", FactoriesCreateParams(project: project, playbook: playbook), as: FactoriesCreateResult.self).factory
        await loadFactories()
        return made
    }

    /// What matches its GitHub source now, with `label` or its own; or what the rules say of a pasted issue (SF20).
    func previewFactory(_ id: String, label: String? = nil, linear: FactoryTrackerSource? = nil, jira: FactoryTrackerSource? = nil, sample: String? = nil) async throws -> FactoriesPreviewResult {
        try await connected().call("factories.preview", FactoriesPreviewParams(id: id, label: label, sample: sample, linear: linear, jira: jira), as: FactoriesPreviewResult.self)
    }

    /// Turns a draft on (SF19); of what matches already, only `issues` start (or every eligible open one when `allOpen`
    /// is true), and `trial`: what its trial made joins the line (SF21). Returns those that couldn't.
    func activateFactory(_ id: String, issues: Set<String> = [], allOpen: Bool = false, trial: Bool = false) async throws -> [FactoriesActivateResult.Left] {
        let picked = FactoryIssues.split(issues)
        let left = try await connected().call("factories.activate", FactoriesActivateParams(id: id, issues: allOpen ? nil : picked.numbers, refs: allOpen || picked.refs.isEmpty ? nil : picked.refs, allOpen: allOpen ? true : nil, trial: trial ? true : nil), as: FactoriesActivateResult.self).left
        await loadFactories()
        return left
    }

    /// What a trial of this draft needs, runs and may spend (SF21).
    func factoryTrialPlan(_ id: String) async throws -> FactoryTrialPlan {
        try await connected().call("factories.trial.plan", FactoriesTrialPlanParams(id: id), as: FactoriesTrialPlanResult.self).plan
    }

    /// Try one issue: a real run of an open issue, or of a pasted text, that publishes nothing.
    func tryFactory(_ id: String, issue: String? = nil, text: String? = nil) async throws -> FactoryJob {
        let picked = FactoryIssues.split(issue.map { [$0] } ?? [])
        let job = try await connected().call("factories.trial", FactoriesTrialParams(id: id, issue: picked.numbers.first, ref: picked.refs.first, text: text), as: FactoriesTrialResult.self).job
        await loadFactories()
        return job
    }

    /// What changed since the finished trial, in words; nothing when it can go straight to Ship.
    func factoryTrialChanged(_ id: String) async throws -> [String] {
        try await connected().call("factories.trial.changed", FactoriesTrialChangedParams(id: id), as: FactoriesTrialChangedResult.self).changed
    }

    func discardFactory(_ id: String) async throws {
        _ = try await connected().call("factories.discard", FactoriesDiscardParams(id: id), as: Empty.self)
        await loadFactories()
    }

    @discardableResult
    func updateFactory(_ params: FactoriesUpdateParams) async throws -> Factory {
        let changed = try await connected().call("factories.update", params, as: FactoriesUpdateResult.self).factory
        await loadFactories()
        return changed
    }

    /// Where the run that found an item is read (SF48): Piopio's conversation, the agent's page with its run, or the
    /// automation when the conversation is gone.
    func runPage(_ a: FactoryItem.Automation) -> SidebarItem {
        guard let conversation = a.conversation else { return .automation(a.id) }
        if let agent = a.agent {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { NotificationCenter.default.post(name: .openAgentRun, object: conversation) }
            return .agent(agent)
        }
        return item(for: conversation) ?? .automation(a.id)
    }

    /// Its line, to edit it (SF45).
    func factoryLine(_ id: String) async throws -> FactoriesLineResult {
        try await connected().call("factories.line", FactoriesLineParams(id: id), as: FactoriesLineResult.self)
    }

    /// The rules a line breaks, each with its step's place.
    func checkFactoryLine(_ stations: [FactoryStationDraft]) async throws -> [FactoriesLineCheckResult.Problem] {
        try await connected().call("factories.line.check", FactoriesLineCheckParams(stations: stations), as: FactoriesLineCheckResult.self).problems
    }

    /// Saves the line for new jobs, here and in the factories in `also`.
    func setFactoryLine(_ id: String, name: String, stations: [FactoryStationDraft], also: [String]) async throws {
        _ = try await connected().call("factories.line.set", FactoriesLineSetParams(id: id, name: name, stations: stations, also: also.isEmpty ? nil : also), as: FactoriesLineSetResult.self)
        await loadFactories()
    }

    /// Run Again: the project's check once on the base commit (SF30).
    func checkFactoryBase(_ id: String) async throws {
        _ = try await connected().call("factories.checkBase", FactoriesCheckBaseParams(id: id), as: FactoriesCheckBaseResult.self)
        await loadFactories()
    }

    /// The branch its jobs start from, as its scenarios and check name it.
    func factoryBase(_ f: Factory) -> String { projects.first { $0.id == f.project }?.branch ?? "main" }

    /// Scenarios (SF49): a model writes the check, Piopio tries it on the base, and it's kept once you save it.
    func writeFactoryScenario(_ id: String, happens: String, expected: String) async throws -> FactoriesScenariosWriteResult {
        try await connected().call("factories.scenarios.write", FactoriesScenariosWriteParams(id: id, happens: happens, expected: expected))
    }

    func tryFactoryScenario(_ id: String, command: String) async throws -> FactoryScenarioTry {
        try await connected().call("factories.scenarios.try", FactoriesScenariosTryParams(id: id, command: command), as: FactoriesScenariosTryResult.self).tried
    }

    func setFactoryScenario(_ id: String, scenario: String?, name: String?, happens: String, expected: String, command: String, critical: Bool) async throws {
        _ = try await connected().call("factories.scenarios.set", FactoriesScenariosSetParams(id: id, scenario: scenario, name: name, happens: happens, expected: expected, command: command, critical: critical), as: FactoriesScenariosSetResult.self)
        await loadFactories()
    }

    func removeFactoryScenario(_ id: String, _ scenario: String) async throws {
        _ = try await connected().call("factories.scenarios.remove", FactoriesScenariosRemoveParams(id: id, scenario: scenario), as: Empty.self)
        await loadFactories()
    }

    /// Saves a suggestion of Look back (SF55), as it is or as you left it. Returns the file a lesson went into.
    @discardableResult
    func saveFactorySuggestion(_ id: String, _ suggestion: String, text: String? = nil, body: String? = nil, sends: Bool? = nil, scenario: FactoriesLookbackSaveParams.Scenario? = nil) async throws -> String? {
        let done = try await connected().call("factories.lookback.save", FactoriesLookbackSaveParams(id: id, suggestion: suggestion, text: text, body: body, sends: sends, scenario: scenario), as: FactoriesLookbackSaveResult.self)
        await loadFactories()
        return done.file
    }

    func dismissFactorySuggestion(_ id: String, _ suggestion: String) async throws {
        _ = try await connected().call("factories.lookback.dismiss", FactoriesLookbackDismissParams(id: id, suggestion: suggestion), as: Empty.self)
        await loadFactories()
    }

    /// Your rules for Review (SF54), for every factory of the project.
    func setFactoryRule(_ id: String, rule: String?, text: String, sends: Bool) async throws {
        _ = try await connected().call("factories.rules.set", FactoriesRulesSetParams(id: id, rule: rule, text: text, sends: sends), as: FactoriesRulesSetResult.self)
        await loadFactories()
    }

    func removeFactoryRule(_ id: String, _ rule: String) async throws {
        _ = try await connected().call("factories.rules.remove", FactoriesRulesRemoveParams(id: id, rule: rule), as: Empty.self)
        await loadFactories()
    }

    /// What Lights out needs before it can be turned on (SF56). A server's engine from before it has no answer.
    func factoryLightsOut(_ id: String) async throws -> FactoriesLightsOutResult {
        try await connected().call("factories.lightsOut", FactoriesLightsOutParams(id: id), as: FactoriesLightsOutResult.self)
    }

    /// You saw that a revert took it back to Hands-off.
    func sawFactoryLightsOff(_ id: String) async throws {
        _ = try await connected().call("factories.lightsOut.seen", FactoriesLightsOutSeenParams(id: id), as: Empty.self)
        await loadFactories()
    }

    /// You say its merge was undone by hand, or that it wasn't (SF52).
    func markFactoryJob(_ job: String, reverted: Bool) async throws {
        _ = try await connected().call("factories.reverted", FactoriesRevertedParams(job: job, reverted: reverted), as: FactoriesRevertedResult.self)
        await loadFactories()
    }

    /// Marks a test as not covered here (it can't run in the sandbox, or it's broken on the base); nil takes the mark away.
    func markFactoryTest(_ id: String, test: String, why: FactoriesNotCoveredParams.Why?, note: String? = nil) async throws {
        _ = try await connected().call("factories.notCovered", FactoriesNotCoveredParams(id: id, test: test, why: why, note: note), as: FactoriesNotCoveredResult.self)
        await loadFactories()
    }

    func stopFactory(_ id: String) async throws {
        _ = try await connected().call("factories.stop", FactoriesStopParams(id: id), as: FactoriesStopResult.self)
        await loadFactories()
    }

    func resumeFactory(_ id: String) async throws {
        _ = try await connected().call("factories.resume", FactoriesResumeParams(id: id), as: FactoriesResumeResult.self)
        await loadFactories()
    }

    /// Jobs start, and can be merged, though the base branch fails on GitHub (SF16).
    func startFactoryAnyway(_ id: String) async throws {
        _ = try await connected().call("factories.startAnyway", FactoriesStartAnywayParams(id: id), as: FactoriesStartAnywayResult.self)
        await loadFactories()
    }

    /// An item for the queue (SF4 b); `spec`: a phase of a spec, whose Done when become the brief's first requirements.
    func addFactoryItem(factory: String, title: String, body: String? = nil, spec: FactoriesItemsAddParams.Spec? = nil) async throws {
        _ = try await connected().call("factories.items.add", FactoriesItemsAddParams(factory: factory, title: title, body: body, spec: spec), as: FactoriesItemsAddResult.self)
    }

    func removeFactoryItem(factory: String, item: String) async throws {
        _ = try await connected().call("factories.items.remove", FactoriesItemsRemoveParams(factory: factory, item: item), as: Empty.self)
    }

    func moveFactoryItem(factory: String, item: String, to index: Int) async throws {
        _ = try await connected().call("factories.items.move", FactoriesItemsMoveParams(factory: factory, item: item, index: index), as: Empty.self)
    }

    /// Your answer to a gate (SF29): for the gate shown, and the commit it was about.
    @discardableResult
    func answerFactoryGate(job: FactoryJob, answer: String, text: String? = nil) async throws -> FactoryJob {
        guard let gate = job.gate else { throw EngineError(code: "CONFLICT", message: "That was already answered.") }
        return try await connected().call("factories.gate", FactoriesGateParams(job: job.id, gate: gate.id, answer: answer, text: text, head: gate.head), as: FactoriesGateResult.self).job
    }

    func cancelFactoryJob(_ id: String) async throws {
        _ = try await connected().call("factories.cancel", FactoriesCancelParams(job: id), as: FactoriesCancelResult.self)
    }

    /// What the intake saw in each place it reads (SF4 a, SF32): the backlog, what it skipped and why, what it took. `look`: they're read first.
    func factoryIntake(_ factory: String, look: Bool? = nil) async throws -> FactoriesIntakeResult {
        try await connected().call("factories.intake", FactoriesIntakeParams(factory: factory, look: look), as: FactoriesIntakeResult.self)
    }

    /// Takes an issue from the backlog now, or one that was skipped, declined or asked about (Undo).
    func pickFactoryIssue(_ factory: String, _ e: FactoryIntakeEntry) async throws {
        _ = try await connected().call("factories.intake.pick", FactoriesIntakePickParams(factory: factory, number: e.tracker == nil ? e.number : nil, ref: e.tracker == nil ? nil : e.ref), as: FactoriesIntakePickResult.self)
    }

    /// What a tracker's source can be set to (SF32): its teams and people, and a team's states and labels.
    /// Where a factory on your server gets Linear's or Jira's events, and their secret (FA-5b).
    func factoryEvents(_ id: String, tracker: FactoryTracker) async throws -> FactoriesEventsResult {
        try await connected().call("factories.events", FactoriesEventsParams(id: id, tracker: tracker), as: FactoriesEventsResult.self)
    }

    /// The Projects boards linked to the factory's repository (SF34).
    func factoryBoards(_ id: String) async throws -> [FactoriesBoardsResult.Board] {
        try await connected().call("factories.boards", FactoriesBoardsParams(id: id), as: FactoriesBoardsResult.self).boards
    }

    /// `factory`: one on your server reads them with the server's own sign-in.
    func trackerChoices(_ tracker: FactoryTracker, team: String?, account: String?, factory: String? = nil) async throws -> FactoriesTrackerResult {
        try await connected().call("factories.tracker", FactoriesTrackerParams(tracker: tracker, team: team, account: account, factory: factory), as: FactoriesTrackerResult.self)
    }

    /// A fresh job from the item, an issue with its current text (SF22). `cancel`: one that's still going is cancelled first.
    func requeueFactoryJob(_ id: String, cancel: Bool? = nil) async throws {
        _ = try await connected().call("factories.requeue", FactoriesRequeueParams(job: id, cancel: cancel), as: FactoriesRequeueResult.self)
    }

    private func connected() throws -> EngineClient {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return client
    }
}
