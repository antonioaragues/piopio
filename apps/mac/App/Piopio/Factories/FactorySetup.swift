import PiopioKit
import PiopioTranscript
import SwiftUI

/// Setup (docs/spec/56 §5.2, `D-Setup`): one sentence that says the whole line, each value a button that opens its row;
/// then boxed rows (45's settings boxes) in two columns: the line and its stations (with what each kind allows), the
/// check on the base, the limits, where it runs, and what always asks. Save applies to new jobs; a job that started
/// keeps its own copy, except tighter limits (SF1).
struct FactorySetupView: View {
    let engine: EngineController
    let factory: Factory
    /// What a draft needs before Activate (SF19): said here, and Activate stays disabled.
    let missing: [FactoryMissing]
    /// Nothing from a server that doesn't run them yet.
    let scenarios: [FactoryScenario]?
    /// Nothing from a server that can't follow them yet.
    let rules: FactoryRules?
    /// Its engine can approve briefs by itself (SF51): not a server's that needs an update.
    let canBeHandsOff: Bool
    /// Compact inspector layout (single column inside the factory's right side panel).
    var compact = false
    var onOpenHistory: (() -> Void)? = nil
    var onToggleStop: (() -> Void)? = nil
    @Binding var item: SidebarItem
    /// The part to open on (“limits”, “line”), taken once.
    @Binding var row: String?
    /// The draft was turned on: the selected issues that couldn't start.
    let activated: ([FactoriesActivateResult.Left]) -> Void
    @State private var activating = false
    @State private var trying = false
    @State private var asked = TryOneRequest.shared
    @State private var previewing = false
    @State private var limits = LimitsDraft()
    /// GitHub issues as a source (SF4 a): on or off, and the label they carry.
    @State private var issuesOn = false
    @State private var label = "factory"
    /// The Projects board those issues move on (SF34), and the boards GitHub has for the repository.
    @State private var boardDraft = BoardDraft()
    @State private var boards: [FactoriesBoardsResult.Board]?
    @State private var boardsError: String?
    @State private var readingBoards = false
    /// For one on your server: the apps it's connected to there (Settings › Cloud › Apps for your server).
    @State private var serverApps: [ConnectorsCloudAppsResult.App]?
    /// Linear and Jira as sources (SF32): which are on, and each one's settings, kept while it's off.
    @State private var trackersOn: Set<FactoryTracker> = []
    @State private var trackers: [FactoryTracker: FactoryTrackerSource] = [:]
    @State private var trackerSheet: TrackerSheet?
    @State private var signingIn: ConnectorInfo?
    /// Work on a schedule (SF46): on or off, and what it is, kept while it's off.
    @State private var scheduleOn = false
    @State private var schedule: FactorySchedule?
    @State private var scheduling = false
    /// Work from automations (SF48): on or off, and which, kept while it's off.
    @State private var automationsOn = false
    @State private var automations: [FactoryAutomation] = []
    @State private var choosing = false
    @State private var keepAwake = false
    /// When it asks you (SF15).
    @State private var preset: Factory.Preset = .handsOff
    private var handsOff: Bool { preset != .supervised }
    /// Advanced setup (stations, base check, scenarios, review rules, closer-look paths, fine limits) starts folded.
    @State private var showAdvanced = false
    @State private var showHandsOffWhy = false
    /// What Lights out needs (SF56); nothing until it's read, or from a server that doesn't know it.
    @State private var lights: FactoriesLightsOutResult?
    @State private var lightsUnknown = false
    @State private var turningOn = false
    /// What to look at closely before a merge (SF44): your paths, and the lines as you type them.
    @State private var lookPaths: [String] = []
    @State private var lookLines = ""
    @State private var runtimes: [String: String] = [:]
    @State private var saving = false
    @State private var error: String?
    /// Edit the Line… (SF45).
    @State private var editing = false
    /// Move…, or Bring Back to This Mac… (SF42).
    @State private var moving = false
    /// The row a word of the sentence opened, lit for a moment.
    @State private var lit: String?
    /// A test you're about to mark as can't run in the sandbox.
    @State private var marking = ""
    /// The page's width: two columns from 900 points.
    @State private var width: CGFloat = 1000

    /// The limits as you type them; compared with the factory's to know whether Save does anything.
    struct LimitsDraft: Equatable {
        var atOnce = 2
        var perJobUsd = ""
        var perDayUsd = ""
        var jobMinutes = ""
        var jobTurns = ""
        var waitingForYou = ""
        var outputCap = ""

        init() {}
        init(_ l: FactoryLimits) {
            atOnce = l.atOnce
            perJobUsd = Self.money(l.perJobUsd)
            perDayUsd = Self.money(l.perDayUsd)
            jobMinutes = "\(l.jobMinutes)"
            jobTurns = "\(l.jobTurns)"
            waitingForYou = "\(l.waitingForYou)"
            outputCap = "\(l.outputCap)"
        }

        static func money(_ v: Double) -> String { v.rounded() == v ? "\(Int(v))" : String(format: "%.2f", v) }
    }

    private var stations: [FactoryStation] { factory.playbook.stations }
    private var changed: Bool {
        limits != LimitsDraft(factory.limits) || keepAwake != (factory.keepAwake ?? false) || preset != factory.preset || lookChanged || runtimes != Self.runtimes(factory)
            || FactoryIssues.trackers.contains { wanted($0) != factory.source($0) } || scheduleChanged || automationsChanged
            || issuesOn != (factory.sources?.github != nil) || (issuesOn && label.trimmingCharacters(in: .whitespaces) != (factory.sources?.github?.label ?? ""))
            || (issuesOn && boardChanged)
    }

    static func runtimes(_ f: Factory) -> [String: String] {
        Dictionary(uniqueKeysWithValues: f.playbook.stations.compactMap { s in s.runtime.map { (s.id, $0) } })
    }

    private static let advancedRows: Set<String> = ["line", "look", "rules", "base", "scenarios", "advanced"]

    /// Scrolls to a part and lights it for a moment, opening Advanced first when needed.
    private func show(_ row: String, _ proxy: ScrollViewProxy) {
        if Self.advancedRows.contains(row), !showAdvanced {
            withAnimation(.snappy(duration: 0.2)) { showAdvanced = true }
            Task {
                try? await Task.sleep(for: .milliseconds(120))
                withAnimation { proxy.scrollTo(row, anchor: .center) }
                lit = row
                try? await Task.sleep(for: .seconds(1.2))
                if lit == row { lit = nil }
            }
            return
        }
        withAnimation { proxy.scrollTo(row, anchor: .center) }
        lit = row
        Task { try? await Task.sleep(for: .seconds(1.2)); if lit == row { lit = nil } }
    }

    var body: some View {
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: compact ? 16 : 18) {
                if compact {
                    HStack {
                        Text("Settings").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                        Spacer()
                        if changed {
                            Button(saving ? "Saving…" : "Save") { save() }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(saving)
                                .keyboardShortcut("s", modifiers: .command)
                        }
                    }
                } else {
                    HStack(alignment: .center, spacing: 12) {
                        PageHeading(factory.playbook.name).lineLimit(1)
                        Spacer(minLength: 12)
                        if factory.state == .draft {
                            if changed {
                                Button(saving ? "Saving…" : "Save Draft") { save() }.buttonStyle(PillStyle(kind: .toolbar, compact: true)).disabled(saving)
                                    .keyboardShortcut("s", modifiers: .command)
                            }
                            Button("Try One Issue…") { if changed { save { trying = true } } else { trying = true } }
                                .buttonStyle(PillStyle(kind: .toolbar)).disabled(saving || factory.trial.map(FactoryWords.ongoing) == true)
                                .help(factory.trial.map(FactoryWords.ongoing) == true ? "It has a trial already: finish it, or discard it first" : "A real run of one issue on \(factory.place == .server ? "your server" : "this Mac"), which publishes nothing")
                            Button("Activate…") { if changed { save { activating = true } } else { activating = true } }
                                .buttonStyle(PillStyle(kind: .primary)).disabled(saving || !missing.isEmpty)
                                .help(missing.isEmpty ? "See what it will do and what it may cost, then turn it on" : missing.map(\.text).joined(separator: "\n"))
                        } else if changed {
                            Text("New jobs get your changes").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                            Button("Revert") { reset() }.buttonStyle(PillStyle(compact: true)).disabled(saving)
                            Button(saving ? "Saving…" : "Save") { save() }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(saving)
                                .keyboardShortcut("s", modifiers: .command)
                        }
                    }
                    sentence { show($0, proxy) }
                }
                if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                // A draft's last trial; once it's on, only one that's still going (SF21).
                if let t = factory.trial, factory.state == .draft || FactoryWords.ongoing(t) { FactoryTrialRow(trial: t) { item = .factoryJob(t.job) } }
                if factory.state == .draft, !missing.isEmpty { missingBox }
                // Essential settings first; stations, checks, scenarios, rules and fine limits folded under Advanced.
                Group {
                    if !compact && width >= 900 {
                        HStack(alignment: .top, spacing: 24) {
                            VStack(alignment: .leading, spacing: 22) { sourcesBox; asksBox }.frame(maxWidth: .infinity)
                            VStack(alignment: .leading, spacing: 22) { limitsBox; placeBox }.frame(width: min(440, width * 0.42))
                        }
                    } else {
                        VStack(alignment: .leading, spacing: compact ? 18 : 22) { sourcesBox; asksBox; limitsBox; placeBox }
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                advancedSection
                if compact {
                    Divider()
                    HStack {
                        if let onOpenHistory {
                            Button("History", action: onOpenHistory).buttonStyle(.link).font(.system(size: 12.5))
                        }
                        Spacer()
                        if let onToggleStop {
                            Button(factory.state == .stopped ? "Resume" : "Stop the Line", action: onToggleStop)
                                .buttonStyle(.plain)
                                .font(.system(size: 12.5))
                                .foregroundStyle(factory.state == .stopped ? Color.dsLink : Color.dsRed)
                        }
                    }
                    .padding(.top, 2)
                }
            }
            .onChange(of: row, initial: true) { _, wanted in
                guard let wanted else { return }
                row = nil
                // Once the page has its width: before that nothing has a place to scroll to.
                Task { try? await Task.sleep(for: .milliseconds(150)); show(wanted, proxy) }
            }
            // Captures: PIOPIO_DEMO_FACTORY_TAB=setup and PIOPIO_DEMO_FACTORY_ROW=look scrolls to what's worth a closer look; `asks`, to when it asks.
            .task {
                guard DebugAutomation.enabled, let to = ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_ROW"], ["look", "asks", "rules"].contains(to) else { return }
                if Self.advancedRows.contains(to) { showAdvanced = true }
                try? await Task.sleep(for: .seconds(1))
                proxy.scrollTo(to, anchor: .center)
            }
        }
        .onAppear(perform: reset)
        .onChange(of: factory) { _, _ in if !changed { reset() } }
        // A revert turned Lights out off while this was open: what's here isn't a change of yours.
        .onChange(of: factory.preset) { _, now in preset = now }
        .task(id: factory.updatedAt) { await loadLights() }
        .sheet(isPresented: $turningOn) {
            FactoryLightsOutSheet(engine: engine, factory: factory, branch: lights?.branch ?? "main") { on in
                turningOn = false
                if on { preset = .lightsOut }
            }
        }
        .sheet(isPresented: $previewing) { FactoryPreviewSheet(engine: engine, factory: factory, source: .label(wantedLabel)) { previewing = false } }
        .sheet(item: $trackerSheet) { sheet in
            FactoryTrackerSheet(engine: engine, factory: factory, tracker: sheet.id, source: trackers[sheet.id]) { s in
                trackerSheet = nil
                if let s { trackers[sheet.id] = s; trackersOn.insert(sheet.id) }
            }
        }
        .sheet(isPresented: $scheduling) {
            FactoryScheduleSheet(source: schedule) { s in
                scheduling = false
                if let s { schedule = s; scheduleOn = true }
            }
        }
        .sheet(isPresented: $choosing) {
            FactoryAutomationsSheet(automations: FactoryAutomations.able(engine.automations), chosen: automations) { picked in
                choosing = false
                if let picked { automations = picked; automationsOn = !picked.isEmpty }
            }
        }
        .sheet(item: $signingIn) { c in
            ConnectStep(engine: engine, connector: c, back: nil) { account in
                signingIn = nil
                guard account != nil, let t = FactoryIssues.trackers.first(where: { FactoryIssues.connector($0) == c.id }), trackers[t] == nil else { return }
                // One sheet at a time: this one goes first.
                Task { try? await Task.sleep(for: .milliseconds(400)); trackerSheet = .init(id: t) }
            }
            .frame(width: 480)
        }
        .task { await engine.loadConnectors() }
        .task { if factory.place == .server { serverApps = try? await engine.cloudApps() } }
        .task { if engine.automations.isEmpty { await engine.loadAutomations() } }
        .sheet(isPresented: $activating) {
            FactoryActivateSheet(engine: engine, factory: factory) { left in
                activating = false
                if let left { activated(left) }
            }
        }
        .sheet(isPresented: $trying) {
            FactoryTrialSheet(engine: engine, factory: factory) { job in
                trying = false
                if let job { item = .factoryJob(job.id) }
            }
        }
        .onChange(of: asked.factory, initial: true) { if factory.state == .draft, asked.take(factory.id) { trying = true } }
        // Captures: PIOPIO_DEMO_FACTORY_TAB=lights, activate, preview, try, line, schedule, automations, linear or jira opens that sheet.
        .onAppear {
            guard DebugAutomation.enabled, let tab = ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] else { return }
            if tab == "lights" { turningOn = true } else if tab == "activate" { activating = true } else if tab == "preview" { previewing = true } else if tab == "try" { trying = true } else if tab == "line" { editing = true } else if tab == "schedule" { scheduling = true } else if tab == "automations" { choosing = true } else if let t = FactoryTracker(rawValue: tab) { trackerSheet = .init(id: t) }
        }
        .sheet(isPresented: $moving) { FactoryMoveSheet(engine: engine, factory: factory, to: factory.place == .server ? .mac : .server) { moving = false } }
        .onAppear { if FactoryMoveDemo.kind == "sheet" || FactoryMoveDemo.kind == "back" { moving = true } }
        .sheet(isPresented: $editing) { FactoryLineSheet(engine: engine, factory: factory) { editing = false } }
    }

    private func reset() {
        limits = LimitsDraft(factory.limits)
        keepAwake = factory.keepAwake ?? false
        preset = factory.preset
        lookPaths = factory.look?.paths ?? []
        lookLines = factory.look.map { "\($0.lines)" } ?? ""
        runtimes = Self.runtimes(factory)
        issuesOn = factory.sources?.github != nil
        label = factory.sources?.github?.label ?? factory.playbook.label ?? "factory"
        boardDraft = BoardDraft(factory.sources?.github?.board)
        if boardDraft.on, boards == nil { Task { await readBoards() } }
        scheduleOn = factory.sources?.schedule != nil
        if let saved = factory.sources?.schedule { schedule = FactorySchedule(saved) } else if schedule == nil { schedule = factory.playbook.schedule }
        automationsOn = factory.sources?.automations != nil
        if let saved = factory.sources?.automations { automations = saved }
        for t in FactoryIssues.trackers {
            let saved = factory.source(t)
            if let saved { trackers[t] = saved; trackersOn.insert(t) } else { trackersOn.remove(t) }
        }
    }

    // MARK: What's missing (SF19, SF36)

    private var missingBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Before you can activate it").font(.system(size: 13, weight: .semibold))
            VStack(spacing: 0) {
                ForEach(Array(missing.enumerated()), id: \.offset) { i, m in
                    if i > 0 { Divider() }
                    row(mark: "!", FactoryWords.lacks(m.what), m.text)
                }
            }
            .settingsRows()
        }
    }

    // MARK: The sentence

    /// "your queue, issues labeled factory and Linear's Engineering".
    private static func takes(_ f: Factory) -> String {
        let from = ["your queue", f.sources?.schedule.map { _ in "a schedule" }, f.sources?.github.map { "issues labeled \($0.label)" }].compactMap { $0 } + FactoryIssues.trackers.compactMap { t in f.source(t).map { "\(FactoryIssues.place(t))'s \($0.team.name)" } } + [f.sources?.automations.map { $0.count == 1 ? "an automation" : "\($0.count) automations" }].compactMap { $0 }
        return from.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
    }

    /// "Takes work from your queue in piopio · Hands-off · up to $3/job, $15/day · on this Mac."
    private func sentence(open: @escaping (String) -> Void) -> some View {
        let l = factory.limits
        let words: [(String, String?)] = [
            ("Takes work from", nil), (Self.takes(factory), "sources"), ("in \(factory.projectName),", nil),
            (FactoryWords.preset(factory.preset), "asks"), ("·", nil),
            ("up to \(FactoryWords.usd(l.perJobUsd))/job and \(FactoryWords.usd(l.perDayUsd))/day", "limits"), ("·", nil),
            (factory.place == .server ? "on your server." : "on this Mac.", "place"),
        ]
        return Flow(spacing: 4, lineSpacing: 6) {
            ForEach(Array(words.enumerated()), id: \.offset) { _, w in
                if let row = w.1 {
                    Button { open(row) } label: {
                        Text(w.0).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg)
                            .padding(.horizontal, 5).padding(.vertical, 1)
                            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                    }
                    .buttonStyle(.plain)
                } else {
                    Text(w.0).font(.system(size: 15)).foregroundStyle(Color.dsFg)
                }
            }
        }
    }

    // MARK: Advanced

    private var advancedSummary: String {
        var parts = ["\(stations.count) steps"]
        if let s = scenarios, !s.isEmpty {
            parts.append("\(s.count) \(s.count == 1 ? "scenario" : "scenarios")")
        }
        if let r = rules {
            let count = r.list.count + r.file.count
            if count > 0 { parts.append("\(count) review \(count == 1 ? "rule" : "rules")") }
        }
        parts.append("base check")
        parts.append("fine limits")
        return parts.joined(separator: " · ")
    }

    private var advancedSection: some View {
        VStack(alignment: .leading, spacing: 18) {
            Divider().padding(.top, 4)
            Button { withAnimation(.snappy(duration: 0.2)) { showAdvanced.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.dsFg3)
                        .rotationEffect(.degrees(showAdvanced ? 90 : 0))
                    Text("Advanced").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                    if !showAdvanced {
                        Text("· \(advancedSummary)").font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                    }
                    Spacer()
                }
                .contentShape(Rectangle())
                .padding(.vertical, 4)
            }
            .buttonStyle(.plain)
            .id("advanced")
            if showAdvanced {
                if !compact && width >= 900 {
                    HStack(alignment: .top, spacing: 24) {
                        VStack(alignment: .leading, spacing: 22) { line; baseCheck; scenariosBox; rulesBox }.frame(maxWidth: .infinity)
                        VStack(alignment: .leading, spacing: 22) { fineLimitsBox; lookBox }.frame(width: min(440, width * 0.42))
                    }
                } else {
                    VStack(alignment: .leading, spacing: compact ? 18 : 22) { line; baseCheck; scenariosBox; rulesBox; fineLimitsBox; lookBox }
                }
            }
        }
    }

    // MARK: The line

    private var line: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("The line").font(.system(size: 13, weight: .semibold))
                Spacer()
                Button("Edit the Line…") { editing = true }.buttonStyle(.link).font(.system(size: 13))
                    .help("Add, move or take out steps, and change what each is told")
            }
            VStack(spacing: 0) {
                HStack {
                    Text("Playbook · \(factory.playbook.name)\(factory.playbook.builtIn ? ", built in" : "")").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Spacer()
                    Text("\(stations.count) stations").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                ForEach(Array(stations.enumerated()), id: \.element.id) { i, s in
                    Divider()
                    stationRow(i + 1, s)
                }
            }
            .settingsRows()
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "line" ? Color.dsLink : .clear, lineWidth: 1.5))
            .id("line")
            Text("The chips are what each station's kind allows: only Implement edits\(stations.contains { $0.reproduces == true } ? " (Reproduce and Fix are Implement)" : ""), only Ship pushes. Check, Review and CI share \(factory.limits.returns) automatic sends back to \(FactoryWords.fixer(stations)).")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func stationRow(_ n: Int, _ s: FactoryStation) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Text("\(n)").font(.system(size: 13)).foregroundStyle(Color.dsFg3).frame(width: 14)
            VStack(alignment: .leading, spacing: 3) {
                Text(s.name).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                HStack(spacing: 5) {
                    Text(s.does).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    ForEach(s.allows, id: \.self) { CapabilityChip(capability: $0) }
                }
            }
            Spacer(minLength: 8)
            runtime(s)
            if s.gate == true {
                FactoryAsksChip(words: (s.kind == .specify && handsOff) || (s.kind == .ship && preset == .lightsOut) ? "May ask" : "Asks you")
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }

    /// What runs the station: a model (within what its kind allows), the project's check for Check, nothing for Ship.
    @ViewBuilder private func runtime(_ s: FactoryStation) -> some View {
        if s.kind == .check {
            Text(projectCheck ?? "no check set").font(.system(size: 12, design: projectCheck == nil ? .default : .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle).frame(maxWidth: 160, alignment: .trailing)
                .help(projectCheck.map { "The project's check: \($0)" } ?? "Set the project's check in its settings: Check runs it on every job")
        } else if !s.code {
            let current = runtimes[s.id]
            Menu {
                Button("The project's Build model") { runtimes[s.id] = nil }
                Divider()
                ForEach(engine.models.filter { factory.place == .server ? FactoryWords.onServer($0) : !$0.isAgent }, id: \.self) { m in
                    Button(m.name) { runtimes[s.id] = "\(m.provider)/\(m.id)" }
                }
            } label: {
                Text(current.map { r in engine.models.first { "\($0.provider)/\($0.id)" == r }?.name ?? r } ?? "Build model")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .help("What runs this station. Claude Code and Codex can't yet: their commands aren't confined to Piopio's sandbox.")
        }
    }

    private var projectCheck: String? {
        // There, it's the one your server ran on the base: its project has settings of its own.
        if factory.place == .server, let command = factory.baseCheck?.command, !command.isEmpty { return command }
        return engine.projects.first { $0.id == factory.project }?.check?.command
    }

    @ViewBuilder private var scenariosBox: some View { if let scenarios { FactoryScenariosBox(engine: engine, factory: factory, scenarios: scenarios) } }

    /// Not until the page has read them.
    @ViewBuilder private var rulesBox: some View { if rules != nil || !canBeHandsOff { FactoryRulesBox(engine: engine, factory: factory, rules: rules) } }

    // MARK: The check on the base (SF30)

    private var baseCheck: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("The check, on the base").font(.system(size: 13, weight: .semibold))
                Spacer()
                if factory.checkingBase {
                    ProgressView().controlSize(.mini)
                    Text("Running…").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                } else if factory.state != .draft {
                    Button("Run Again") { act { try await engine.checkFactoryBase(factory.id) } }.buttonStyle(.link).font(.system(size: 13))
                        .help("Run the project's check once on the base commit, in its own worktree and the sandbox")
                }
            }
            VStack(alignment: .leading, spacing: 0) {
                if let base = factory.baseCheck {
                    baseResult(base)
                    ForEach(base.notCovered, id: \.test) { n in
                        Divider()
                        notCoveredRow(n)
                    }
                    if base.result == .passed || base.result == .failed {
                        Divider()
                        markRow
                    }
                } else {
                    row(mark: "—", factory.checkingBase ? "Running the project's check on the base…" : factory.state == .draft ? "Runs when you activate it" : "Not run yet", "The line starts its first job after it: what fails on the base isn't blamed on a job.")
                }
            }
            .settingsRows()
        }
    }

    @ViewBuilder private func baseResult(_ base: FactoryBaseCheck) -> some View {
        let at = "\(String(base.commit.prefix(7)))"
        switch base.result {
        case .passed: row(mark: "✓", "It passes on \(at)", base.command)
        case .failed: row(mark: "!", "It fails on \(at): \(base.notCovered.filter { $0.why == .base }.count == 1 ? "1 test is" : "\(base.notCovered.filter { $0.why == .base }.count) tests are") broken on the base", "\(base.command) · a job isn't blamed for them, or passed because of them")
        case .unavailable: row(mark: "!", "No useful result on \(at.isEmpty ? "the base" : at), so the line doesn't start", "\(base.why ?? "") Fix it on the base, then Run Again.".trimmingCharacters(in: .whitespaces))
        case .none: row(mark: "—", "The project has no check", "Each requirement's command still runs on every job. Set one in the project's settings to have the project checked too.")
        }
    }

    private func notCoveredRow(_ n: FactoryBaseCheck.NotCovered) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("!").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.dsWarn).frame(width: 14)
            VStack(alignment: .leading, spacing: 2) {
                Text(n.test).font(.system(size: 13, design: .monospaced)).lineLimit(1).truncationMode(.middle)
                Text([n.why == .sandbox ? "Can't run in the sandbox · you marked it" : "Broken on the base", n.note].compactMap { $0 }.joined(separator: " · ")).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            Spacer()
            Menu {
                if n.why != .sandbox { Button("Can't Run in the Sandbox") { act { try await engine.markFactoryTest(factory.id, test: n.test, why: .sandbox, note: "a sandbox inside a sandbox") } } }
                if n.why != .base { Button("Broken on the Base") { act { try await engine.markFactoryTest(factory.id, test: n.test, why: .base) } } }
                Divider()
                Button("Take the Mark Away") { act { try await engine.markFactoryTest(factory.id, test: n.test, why: nil) } }
            } label: { Image(systemName: "ellipsis").foregroundStyle(Color.dsFg2) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }

    /// Marks a test that can't run inside Piopio's sandbox (Piopio's own sandbox tests: a sandbox inside a sandbox).
    private var markRow: some View {
        HStack(spacing: 8) {
            TextField("", text: $marking, prompt: Text("A test that can't run in the sandbox…").foregroundStyle(Color.dsFg3))
                .textFieldStyle(.plain).font(.system(size: 13))
                .onSubmit(mark)
            Button("Mark") { mark() }.buttonStyle(PillStyle(kind: .toolbar)).disabled(marking.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
    }

    private func mark() {
        let test = marking.trimmingCharacters(in: .whitespaces)
        guard !test.isEmpty else { return }
        marking = ""
        act { try await engine.markFactoryTest(factory.id, test: test, why: .sandbox) }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
        }
    }

    private func row(mark: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(mark).font(.system(size: 13, weight: .bold)).foregroundStyle(mark == "✓" ? Color.dsGreen : mark == "!" ? Color.dsWarn : Color.dsFg3).frame(width: 14)
            VStack(alignment: .leading, spacing: 2) {
                Text(LocalizedStringKey(title)).font(.system(size: 13))
                if !detail.isEmpty { Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer()
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
    }

    // MARK: Where work comes from (SF4, SF5, SF19)

    private var sourcesBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Where work comes from").font(.system(size: 13, weight: .semibold))
                Spacer()
                if issuesOn, !wantedLabel.isEmpty {
                    Button("Preview Matches") { previewing = true }.buttonStyle(.link).font(.system(size: 13))
                        .help("The open issues it would take now, and what it would do with each. Free: no model reads them")
                }
            }
            VStack(spacing: 0) {
                limitRow("The queue", note: "what you type, send from a conversation, or a spec's phase") { Text("Always").font(.system(size: 12)).foregroundStyle(Color.dsFg3).fixedSize() }
                Divider()
                scheduleRow
                Divider()
                limitRow("GitHub issues", note: issuesOn ? "open ones labeled \(label.isEmpty ? "…" : label), every page; an issue from outside the repository waits for your Accept" : "open ones with a label you pick") {
                    HStack(spacing: 8) {
                        if issuesOn { field($label, width: 90) }
                        Toggle("", isOn: $issuesOn).toggleStyle(.switch).controlSize(.small).labelsHidden()
                    }
                }
                if issuesOn {
                    Divider()
                    limitRow("Move it on a Projects board", note: "only an issue that's already on the board, and never back to an earlier column") {
                        Toggle("", isOn: Binding { boardDraft.on } set: { on in
                            boardDraft.on = on
                            if on, boards == nil { Task { await readBoards() } }
                        })
                        .toggleStyle(.switch).controlSize(.small).labelsHidden().accessibilityLabel("Move it on a Projects board")
                    }
                    if boardDraft.on { boardRows }
                }
                ForEach(FactoryIssues.trackers, id: \.self) { t in
                    Divider()
                    trackerRow(t)
                }
                Divider()
                automationsRow
            }
            .settingsRows()
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "sources" ? Color.dsLink : .clear, lineWidth: 1.5))
            .id("sources")
            if (issuesOn && factory.sources?.github == nil || FactoryIssues.trackers.contains { wanted($0) != nil && factory.source($0) == nil }) && factory.state != .draft {
                Text("Issues that match now are only listed: each starts when you pick it. Only new ones start by themselves.")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var boardChanged: Bool { boardDraft != BoardDraft(factory.sources?.github?.board) }

    /// The board, its field, and the option for each moment; or why GitHub's boards can't be read.
    @ViewBuilder private var boardRows: some View {
        if readingBoards {
            boardRow("Reading GitHub's boards…") { ProgressView().controlSize(.small) }
        } else if let boardsError {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text.withCode(boardsError, size: 12).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
                Spacer()
                Button("Look Again") { Task { await readBoards() } }.buttonStyle(.link).font(.system(size: 12))
            }
            .padding(.leading, 30).padding(.trailing, 16).padding(.vertical, 9)
        } else if let boards {
            if boards.isEmpty {
                boardRow("This repository has no open Projects board linked to it") { Button("Look Again") { Task { await readBoards() } }.buttonStyle(.link).font(.system(size: 12)) }
            } else {
                let options = boards.first { $0.id == boardDraft.project }.flatMap { b in b.fields.first { $0.id == boardDraft.field } }?.options.map { ($0.id, $0.name) } ?? []
                let fieldName = boards.first { $0.id == boardDraft.project }.flatMap { b in b.fields.first { $0.id == boardDraft.field } }?.name
                Divider()
                boardRow("Board", note: fieldName.map { "field: \($0)" } ?? "it has no single-select field, such as Status") {
                    boardMenu(Binding { boardDraft.project } set: { boardDraft.project = $0; boardDraft.suggest(boards) }, boards.map { ($0.id, $0.name) }, label: "Board", any: nil)
                }
                Divider()
                boardRow("When it starts") { boardMenu($boardDraft.started, options, label: "When it starts") }
                Divider()
                boardRow("When its pull request opens") { boardMenu($boardDraft.review, options, label: "When its pull request opens") }
                Divider()
                boardRow("When it's merged") { boardMenu($boardDraft.done, options, label: "When it's merged") }
            }
        }
    }

    private func boardRow<Value: View>(_ title: String, note: String = "", @ViewBuilder value: () -> Value) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
            }
            Spacer()
            value()
        }
        .padding(.leading, 30).padding(.trailing, 16).padding(.vertical, 9)
    }

    private func boardMenu(_ selection: Binding<String>, _ options: [(String, String)], label: String, any: String? = "Don't move it") -> some View {
        Picker(label, selection: selection) {
            if let any { Text(any).tag("") }
            ForEach(options, id: \.0) { Text($0.1).tag($0.0) }
        }
        .labelsHidden().pickerStyle(.menu).fixedSize()
    }

    private func readBoards() async {
        readingBoards = true
        defer { readingBoards = false }
        do {
            let found = try await engine.factoryBoards(factory.id)
            boards = found
            boardsError = nil
            boardDraft.suggest(found)
        } catch {
            boardsError = error.localizedDescription
        }
    }

    private var scheduleChanged: Bool {
        guard let saved = factory.sources?.schedule.map(FactorySchedule.init) else { return scheduleOn }
        return !scheduleOn || !saved.same(as: schedule)
    }

    /// Work on a schedule (SF46): "every Monday at 09:00 · next on 4 January".
    private var scheduleRow: some View {
        limitRow("On a schedule", note: scheduleOn ? [schedule.map { FactorySchedules.words($0) }, scheduleChanged || factory.state != .active ? nil : factory.sources?.schedule.map { FactorySchedules.next($0.next) }].compactMap { $0 }.joined(separator: " · ") : "the same work every day, week or month") {
            HStack(spacing: 8) {
                if scheduleOn { Button("Edit…") { scheduling = true }.buttonStyle(.link).font(.system(size: 13)).accessibilityLabel("Edit the schedule") }
                Toggle("", isOn: Binding { scheduleOn } set: { on in if on, schedule == nil { scheduling = true } else { scheduleOn = on } })
                    .toggleStyle(.switch).controlSize(.small).labelsHidden().accessibilityLabel("On a schedule")
            }
        }
    }

    private var automationsChanged: Bool { (automationsOn ? automations : []) != (factory.sources?.automations ?? []) }

    /// Work from automations (SF48): "Nightly tests · Error report". They run on this Mac.
    @ViewBuilder private var automationsRow: some View {
        if factory.place == .server {
            limitRow("Automations", note: "they run on this Mac, so not for one on your server") { EmptyView() }
        } else {
            let names = FactoryAutomations.names(automations, in: engine.automations)
            limitRow("Automations", note: automationsOn ? (names.isEmpty ? "the ones you chose are gone" : names.joined(separator: " · ")) : "what the ones you choose find") {
                HStack(spacing: 8) {
                    if automationsOn { Button("Edit…") { choosing = true }.buttonStyle(.link).font(.system(size: 13)).accessibilityLabel("Edit the automations") }
                    Toggle("", isOn: Binding { automationsOn } set: { on in if on, automations.isEmpty { choosing = true } else { automationsOn = on } })
                        .toggleStyle(.switch).controlSize(.small).labelsHidden().accessibilityLabel("Automations")
                }
            }
        }
    }

    /// Linear or Jira (SF32): through the user's own sign-in, one of the connectors.
    @ViewBuilder private func trackerRow(_ t: FactoryTracker) -> some View {
        let name = FactoryIssues.place(t)
        let on = trackersOn.contains(t)
        let connector = engine.connectors.first { $0.id == FactoryIssues.connector(t) }
        let account = connector?.accounts.first { trackers[t]?.account == nil || $0.id == trackers[t]?.account }
        let onServer = factory.place == .server
        let there = serverApps?.contains { $0.connector == FactoryIssues.connector(t) } ?? false
        if onServer, !there, !on {
            limitRow(name, note: serverApps == nil ? "Reading your server's apps…" : "Connect \(t == .jira ? "Atlassian" : name) for your server to use its issues") {
                Button("Cloud Settings…") { openSettings(.cloud) }.buttonStyle(PillStyle(kind: .toolbar)).disabled(serverApps == nil)
            }
        } else if !onServer, account == nil || account?.problem != nil {
            limitRow(name, note: on ? "your sign-in ended" : "Sign in to use its issues") {
                HStack(spacing: 8) {
                    Button("Sign In…") { signingIn = connector }.buttonStyle(PillStyle(kind: .toolbar)).disabled(connector == nil).accessibilityLabel("Sign in to \(name)")
                    if on { trackerSwitch(t) }
                }
            }
        } else {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(.system(size: 13))
                    Text.withCode(on ? (trackers[t]?.row ?? "") : "issues of a \(FactoryIssues.team(t)), with a label, a state or a person you pick", size: 12).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if on { Button("Edit…") { trackerSheet = .init(id: t) }.buttonStyle(.link).font(.system(size: 13)).accessibilityLabel("Edit \(name)'s issues") }
                trackerSwitch(t)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
        }
    }

    /// Turned on for the first time, it asks which issues.
    private func trackerSwitch(_ t: FactoryTracker) -> some View {
        Toggle("", isOn: Binding { trackersOn.contains(t) } set: { on in
            if on, trackers[t] == nil { trackerSheet = .init(id: t) } else if on { trackersOn.insert(t) } else { trackersOn.remove(t) }
        })
        .toggleStyle(.switch).controlSize(.small).labelsHidden().accessibilityLabel("\(FactoryIssues.place(t))'s issues")
    }

    // MARK: Limits (SF17, SF27, SF28)

    private var limitsBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Limits").font(.system(size: 13, weight: .semibold))
            VStack(spacing: 0) {
                limitRow("Jobs at once", note: "a job waiting for you doesn't hold a place") {
                    NeutralSegmented(selection: $limits.atOnce, options: [(1, "1"), (2, "2")]).fixedSize()
                }
                Divider()
                limitRow("Budget per job") { field($limits.perJobUsd, prefix: "$") }
                Divider()
                limitRow("Budget per day", note: "resets at midnight · counts toward Piopio's monthly budget") { field($limits.perDayUsd, prefix: "$") }
            }
            .settingsRows()
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "limits" ? Color.dsLink : .clear, lineWidth: 1.5))
            .id("limits")
        }
    }

    private var fineLimitsBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Fine-grained limits").font(.system(size: 13, weight: .semibold))
            VStack(spacing: 0) {
                limitRow("Work per job", note: "holds on a plan, where dollars don't") {
                    HStack(spacing: 4) {
                        field($limits.jobMinutes, width: 36)
                        Text("min ·").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
                        field($limits.jobTurns, width: 40)
                        Text("turns").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
                    }
                }
                Divider()
                limitRow("Decisions waiting before it starts nothing new") { field($limits.waitingForYou, width: 36) }
                Divider()
                limitRow("Output per model request", note: "capped, and reserved at the model's price before it's sent") {
                    HStack(spacing: 4) {
                        field($limits.outputCap, width: 64)
                        Text("tokens").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
                    }
                }
            }
            .settingsRows()
        }
    }

    private func limitRow<Value: View>(_ title: String, note: String = "", @ViewBuilder value: () -> Value) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13))
                if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
            Spacer()
            value()
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }

    private func field(_ text: Binding<String>, prefix: String = "", width: CGFloat = 56) -> some View {
        HStack(spacing: 1) {
            if !prefix.isEmpty { Text(prefix).font(.system(size: 13)).foregroundStyle(Color.dsFg2) }
            TextField("", text: text).textFieldStyle(.plain).font(.system(size: 13)).monospacedDigit().multilineTextAlignment(.trailing)
                .frame(width: width)
        }
        .padding(.horizontal, 6).frame(height: 24)
        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    // MARK: Where it runs (SF18) and what always asks (SF15)

    private var placeBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Where it runs").font(.system(size: 13, weight: .semibold))
            VStack(spacing: 0) {
                if factory.place == .server {
                    limitRow("On your server", note: "It works with this Mac closed. Its decisions wait on Home.") {
                        if canMove { Button("Bring Back to This Mac…") { moving = true }.buttonStyle(PillStyle(kind: .toolbar)).fixedSize() }
                    }
                } else {
                    limitRow("This Mac, while it's awake") {
                        if canMove { Button("Move…") { moving = true }.buttonStyle(PillStyle(kind: .toolbar)).fixedSize().help("Move it to your server, where it works with this Mac closed") }
                    }
                    Divider()
                    limitRow("Keep this Mac awake while jobs run", note: "Only while a job is working") { Toggle("", isOn: $keepAwake).toggleStyle(.switch).controlSize(.small).labelsHidden() }
                }
            }
            .settingsRows()
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "place" ? Color.dsLink : .clear, lineWidth: 1.5))
            .id("place")
        }
    }

    /// Not while it's moving, or while its server doesn't answer: the strip above says what can be done.
    private var canMove: Bool { (factory.move == nil || factory.move?.state == .failed) && factory.away == nil }

    private var asksBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Asks you").font(.system(size: 13, weight: .semibold))
            VStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 4) {
                    asksRow("Only before merging", "And when something is unclear or sensitive.", on: preset == .handsOff) { preset = .handsOff }
                    Button { withAnimation(.snappy(duration: 0.18)) { showHandsOffWhy.toggle() } } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                                .rotationEffect(.degrees(showHandsOffWhy ? 90 : 0))
                            Text("When does it pause earlier?").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                        }
                    }
                    .buttonStyle(.plain)
                    .padding(.leading, 40).padding(.bottom, showHandsOffWhy ? 4 : 10)
                    if showHandsOffWhy {
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(Self.asksAnyway, id: \.self) { reason in
                                HStack(alignment: .firstTextBaseline, spacing: 6) {
                                    Text("•").accessibilityHidden(true)
                                    Text(reason).fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        .padding(.leading, 40).padding(.trailing, 16).padding(.bottom, 12)
                    }
                }
                .disabled(!canBeHandsOff)
                .opacity(canBeHandsOff ? 1 : 0.5)
                Divider().padding(.leading, 40)
                asksRow("The brief, and before merging", "Approve each brief before coding.", on: preset == .supervised) { preset = .supervised }
                Divider().padding(.leading, 40)
                lightsRow
            }
            .settingsRows()
            .accessibilityElement(children: .contain)
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "asks" ? Color.dsLink : .clear, lineWidth: 1.5))
            .id("asks")
            Text(asksNote).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var asksNote: String {
        if !canBeHandsOff { return "Your server needs an update for Hands-off. Choose Update in Settings › Cloud." }
        return preset == .lightsOut ? "New jobs work this way. If a merge is reverted, it goes back to Hands-off." : "New jobs work this way. Nothing merges without you."
    }

    // MARK: Lights out (SF56)

    private var lightsReady: Bool { factory.preset == .lightsOut || lights.map(FactoryLightsOutWords.ready) == true }

    private var lightsRow: some View {
        VStack(alignment: .leading, spacing: 6) {
            asksRow("Never: it merges by itself", "Unless there is a reason to ask you.", on: preset == .lightsOut) {
                if factory.preset == .lightsOut { preset = .lightsOut } else { turningOn = true }
            }
            .disabled(!lightsReady)
            if factory.preset != .lightsOut, !lightsReady {
                VStack(alignment: .leading, spacing: 5) {
                    if let lights {
                        Text("Not yet:")
                        ForEach(FactoryLightsOutWords.needs(lights)) { need in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Image(systemName: need.done ? "checkmark" : "circle").font(.system(size: 10, weight: .semibold)).foregroundStyle(need.done ? Color.dsGreen : Color.dsFg3).frame(width: 12)
                                    .accessibilityLabel(need.done ? "Done" : "Missing")
                                Text(need.text).fixedSize(horizontal: false, vertical: true)
                                if need.what == .checks, !need.done, let url = lights.url.flatMap(FactoryWords.link) {
                                    Button("Open GitHub") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 12)).fixedSize()
                                }
                            }
                        }
                    } else if lightsUnknown {
                        Text(factory.place == .server ? "Your server doesn't say what it needs. If it's an older version, choose Update in Settings › Cloud." : "Piopio couldn't read what it needs.")
                    } else {
                        ProgressView().controlSize(.small)
                    }
                }
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                .padding(.leading, 40).padding(.trailing, 16).padding(.bottom, 12)
            }
        }
    }

    private func loadLights() async {
        do { lights = try await engine.factoryLightsOut(factory.id); lightsUnknown = false } catch { if !Task.isCancelled { lights = nil; lightsUnknown = true } }
    }

    /// What Hands-off still asks about (SF51), as the engine decides it.
    private static let asksAnyway = [
        "Something critical has no command that proves it",
        "It needs an answer, or it's too big for one job",
        "It will change CI, stored data, agents’ instructions, a file that may hold a key, or one of your paths",
        "Someone outside the repository wrote it",
    ]

    private func asksRow(_ name: String, _ note: String, on: Bool, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: on ? "largecircle.fill.circle" : "circle").font(.system(size: 14)).foregroundStyle(on ? Color.dsLink : Color.dsFg3).frame(width: 14)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                    Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16).padding(.top, 11).padding(.bottom, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: Worth a closer look (SF44)

    private var lookChanged: Bool { factory.look.map { lookPaths != $0.paths || lookLines.trimmingCharacters(in: .whitespaces) != "\($0.lines)" } ?? false }

    /// Nothing from a server's engine that has none of this yet.
    @ViewBuilder private var lookBox: some View {
        if factory.look != nil {
            VStack(alignment: .leading, spacing: 8) {
                Text("Worth a closer look").font(.system(size: 13, weight: .semibold))
                VStack(spacing: 0) {
                    limitRow("CI, agents’ instructions, stored data, keys and new dependencies", note: "in every factory") { Text("Always").font(.system(size: 12)).foregroundStyle(Color.dsFg3).fixedSize() }
                    Divider()
                    VStack(spacing: 0) {
                        limitRow("Your paths", note: "folders or files you want to read yourself") {
                            Button("Add…", action: addPaths).buttonStyle(PillStyle(kind: .toolbar)).disabled(folder == nil)
                                .help(folder == nil ? "\(factory.projectName) isn't on this Mac" : "Pick folders or files of \(factory.projectName)")
                        }
                        if !lookPaths.isEmpty {
                            FlowLayout(spacing: 6) { ForEach(lookPaths, id: \.self, content: pathChip) }
                                .padding(.horizontal, 16).padding(.bottom, 12)
                        }
                    }
                    Divider()
                    limitRow("A lot to read at once", note: "lines added and removed, without lock files or generated code") {
                        HStack(spacing: 4) {
                            field($lookLines, width: 44)
                            Text("lines").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
                        }
                    }
                }
                .settingsRows()
                .id("look")
                Text("The card tells you before you merge. It doesn’t stop the job.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func pathChip(_ path: String) -> some View {
        HStack(spacing: 5) {
            Text(path).font(.system(size: 12, design: .monospaced)).lineLimit(1).truncationMode(.middle)
            Button { lookPaths.removeAll { $0 == path } } label: { Image(systemName: "xmark").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg2).contentShape(Rectangle()) }
                .buttonStyle(.plain).accessibilityLabel("Remove \(path)").help("Remove \(path)")
        }
        .padding(.horizontal, 8).frame(height: 24)
        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    private var folder: URL? { engine.projects.first { $0.id == factory.project }.map { URL(filePath: $0.path, directoryHint: .isDirectory) } }

    private func addPaths() {
        guard let folder else { return }
        let panel = NSOpenPanel()
        panel.directoryURL = folder
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = true
        panel.showsHiddenFiles = true
        panel.prompt = "Add"
        panel.message = "Pick folders or files of \(factory.projectName)."
        guard panel.runModal() == .OK else { return }
        let picked = panel.urls.map { CloserLook.path(of: $0, in: folder) }
        for case let path? in picked where !lookPaths.contains(path) { lookPaths.append(path) }
        error = picked.contains(nil) ? "Pick something inside \(factory.projectName)." : nil
    }

    // MARK: Save

    private var wantedLabel: String { label.trimmingCharacters(in: .whitespaces) }

    private struct TrackerSheet: Identifiable { let id: FactoryTracker }

    private func wanted(_ t: FactoryTracker) -> FactoryTrackerSource? { trackersOn.contains(t) ? trackers[t] : nil }
    private func change(_ t: FactoryTracker) -> Nullable<FactoryTrackerSource>? { wanted(t) == factory.source(t) ? nil : wanted(t).map { .value($0) } ?? .null }

    /// The source's change, if any: on with a label, off, or as it was.
    private var githubChange: Nullable<FactoriesUpdateParams.Github>? {
        if !issuesOn { return factory.sources?.github == nil ? nil : .null }
        guard boardChanged, case .success(let board) = boardDraft.board(boards) else { return factory.sources?.github?.label == wantedLabel ? nil : .value(.init(label: wantedLabel)) }
        return .value(.init(label: wantedLabel, board: board.map { .value($0) } ?? .null))
    }

    private func save(then: (() -> Void)? = nil) {
        func number(_ s: String) -> Double? { Double(s.replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces)) }
        guard let perJob = number(limits.perJobUsd), let perDay = number(limits.perDayUsd), let minutes = number(limits.jobMinutes), let turns = number(limits.jobTurns), let waiting = number(limits.waitingForYou), let cap = number(limits.outputCap) else {
            error = "Each limit is a number."
            return
        }
        if issuesOn, boardChanged, case .failure(let p) = boardDraft.board(boards) { error = p.text; return }
        let lines = number(lookLines)
        if lookChanged, lines == nil { error = "A lot to read at once is a number of lines."; return }
        let look = lookChanged ? lines.map { FactoryLookAt(paths: lookPaths, lines: Int($0)) } : nil
        let bind = stations.filter { !$0.code }.map { FactoriesUpdateParams.Bind(station: $0.id, runtime: runtimes[$0.id]) }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await engine.updateFactory(FactoriesUpdateParams(
                    id: factory.id,
                    limits: .init(atOnce: limits.atOnce, perJobUsd: perJob, perDayUsd: perDay, jobMinutes: Int(minutes), jobTurns: Int(turns), waitingForYou: Int(waiting), outputCap: Int(cap)),
                    bind: bind,
                    keepAwake: keepAwake,
                    // Lights out is turned on in its sheet, never by Save.
                    preset: preset == factory.preset ? nil : preset == .handsOff ? .handsOff : preset == .supervised ? .supervised : nil,
                    look: look,
                    github: githubChange,
                    linear: change(.linear),
                    jira: change(.jira),
                    schedule: scheduleChanged ? (scheduleOn ? schedule.map { .value($0) } : nil) ?? .null : nil,
                    automations: automationsChanged ? (automationsOn ? automations : []) : nil
                ))
                error = nil
                then?()
            } catch { self.error = error.localizedDescription }
        }
    }
}
