import PiopioKit
import PiopioTranscript
import SwiftUI

/// A factory's page (modeled on `AgentPage`): its stream inside a content card, a resizable right-hand details panel on
/// the window canvas (`FactoryDetailsPanel`), and a full-page Setup view ("Line, rules and limits") when you open it
/// from the panel. Drafts open Setup directly until turned on.
struct FactoryPage: View {
    let engine: EngineController
    let id: String
    @Binding var item: SidebarItem
    @AppStorage("factoryDetails") private var showDetails = false
    @AppStorage("factoryDetailsWidth") private var panelPreferred = 288.0
    @State private var pageWidth: Double = 1200
    @State private var detailsAutoHidden = false
    @State private var showingSetup = false
    @State private var sheet: Subpage?
    /// The part of Setup a strip or details row sent you to.
    @State private var setupRow: String?
    @State private var detail: FactoriesGetResult?
    @State private var missing = false
    @State private var error: String?
    @State private var confirmStop = false
    @State private var confirmDiscard = false
    @State private var moving = false

    enum Subpage: String, Identifiable {
        case history, intake
        var id: String { rawValue }
    }

    private var panelMax: Double { max(260, min(420, pageWidth - 460)) }
    private var panelWidth: Double { min(max(260, panelPreferred), panelMax) }
    private var detailsShown: Bool { showDetails && !detailsAutoHidden && !showingSetup && detail?.factory.state != .draft }

    var body: some View {
        HStack(spacing: CardLayout.margin) {
            main.contentCard()
            if detailsShown, let f = detail?.factory, let detail {
                FactoryDetailsPanel(
                    engine: engine,
                    factory: f,
                    detail: detail,
                    edit: { section in
                        setupRow = section
                        withAnimation(.easeOut(duration: 0.15)) { showingSetup = true }
                    },
                    onOpenHistory: { sheet = .history },
                    onMove: { moving = true },
                    onToggleStop: {
                        if f.state == .stopped { act { try await engine.resumeFactory(f.id) } }
                        else { confirmStop = true }
                    }
                )
                .frame(width: panelWidth)
                .frame(maxHeight: .infinity, alignment: .top)
                .overlay(alignment: .leading) {
                    ColumnResizeHandle(name: "Factory details", width: panelWidth, range: 260...panelMax, preferred: $panelPreferred)
                }
                .transition(.move(edge: .trailing))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onGeometryChange(for: Double.self) { $0.size.width } action: { width in
            let narrow = width < 260 + CardLayout.margin + 440
            let wasNarrow = pageWidth < 260 + CardLayout.margin + 440
            pageWidth = width
            if narrow != wasNarrow { withAnimation(.easeOut(duration: 0.15)) { detailsAutoHidden = narrow } }
        }
        .ownsContentCard()
        .onDisappear { showingSetup = false }
        .task(id: engine.factoriesGeneration) { await load() }
        .onAppear {
            if DebugAutomation.enabled, let t = ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] {
                if t == "history" { sheet = .history }
                else if t == "intake" { sheet = .intake }
                else if t == "setup" || FactoryTracker(rawValue: t) != nil || ["schedule", "automations", "scenario", "rule", "lights"].contains(t) { showingSetup = true }
            }
        }
        .sheet(isPresented: $moving) {
            if let f = detail?.factory {
                FactoryMoveSheet(engine: engine, factory: f, to: f.place == .server ? .mac : .server) { moving = false }
            }
        }
        .sheet(item: $sheet) { page in
            if let detail {
                VStack(spacing: 0) {
                    HStack {
                        Text(page == .history ? "History · \(FactoryWords.short(detail.factory))" : "Intake · \(FactoryWords.short(detail.factory))")
                            .font(.system(size: 15, weight: .semibold))
                        Spacer()
                        Button("Done") { sheet = nil }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    }
                    .padding(.horizontal, 20).padding(.vertical, 14)
                    Divider()
                    ScrollView {
                        Group {
                            switch page {
                            case .history: FactoryHistoryView(engine: engine, detail: detail, item: $item)
                            case .intake: FactoryIntakeView(engine: engine, detail: detail, item: $item) {
                                sheet = nil
                                setupRow = "sources"
                                withAnimation(.easeOut(duration: 0.15)) { showingSetup = true }
                            }
                            }
                        }
                        .padding(20)
                    }
                }
                .frame(width: 740, height: 580)
                .background(Color.dsWin)
                .onChange(of: item) { _, _ in sheet = nil }
            }
        }
        .confirmationDialog("Discard this draft?", isPresented: $confirmDiscard) {
            Button("Discard Draft", role: .destructive) {
                Task {
                    do { try await engine.discardFactory(id); item = .factories } catch { self.error = error.localizedDescription }
                }
            }
        } message: {
            Text(detail?.factory.trial == nil ? "Its settings are deleted. Nothing ran, so there's nothing else to undo." : "Its settings and its trial are deleted: the brief, the evidence and the changes it made. Nothing was sent to GitHub.")
        }
        .confirmationDialog("Stop the line?", isPresented: $confirmStop) {
            Button("Stop the Line", role: .destructive) { act { try await engine.stopFactory(id) } }
        } message: {
            Text("No new job starts and nothing is sent to GitHub. A job that's working stops now and keeps its changes; Resume goes on from there.")
        }
    }

    @ViewBuilder private var main: some View {
        VStack(spacing: 0) {
            if let f = detail?.factory, let detail {
                if f.state == .draft {
                    PageHeader(FactoryWords.short(f), subtitle: FactoryWords.subtitle(f)) {
                        Button("Discard Draft") { confirmDiscard = true }.buttonStyle(PillStyle(kind: .toolbar))
                    }
                    .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
                    fullSetup(f, detail)
                } else if showingSetup {
                    setupBar(f)
                    fullSetup(f, detail)
                } else {
                    PageHeader(FactoryWords.short(f), subtitle: FactoryWords.subtitle(f)) {
                        if let summary = figuresSummary(detail) {
                            Button(summary) { sheet = .history }
                                .buttonStyle(.plain)
                                .font(.system(size: 12))
                                .foregroundStyle(Color.dsFg2)
                                .padding(.trailing, 4)
                                .help("Open factory history")
                        }
                        if f.state == .stopped {
                            Button("Resume") { act { try await engine.resumeFactory(f.id) } }.buttonStyle(PillStyle(kind: .toolbar))
                        } else {
                            Button("Stop the Line") { confirmStop = true }.buttonStyle(PillStyle(kind: .toolbar))
                                .help("No new job starts and nothing is sent to GitHub; work in flight stops at once and keeps its changes")
                        }
                        ToolbarIcon(
                            symbol: "sidebar.right",
                            label: "Details",
                            on: detailsShown,
                            help: detailsShown ? "Hide the details (⌘I)" : "Details: sources, preset, limits and full setup (⌘I)"
                        ) {
                            withAnimation(.easeOut(duration: 0.15)) {
                                showDetails = !detailsShown
                                detailsAutoHidden = false
                            }
                        }
                        .keyboardShortcut("i", modifiers: .command)
                    }
                    .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
                    strips(f, detail)
                    FactoryLineView(
                        engine: engine,
                        detail: detail,
                        item: $item,
                        onOpenHistory: { sheet = .history },
                        onOpenIntake: { sheet = .intake }
                    )
                }
            } else if missing {
                VStack(spacing: 10) {
                    Text("This factory is gone.").font(.system(size: 13, weight: .medium))
                    Button("Factories") { item = .factories }.buttonStyle(PillStyle())
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color.dsCard)
    }

    /// Back bar for full-page Setup, matching `AgentPage.setupBar`.
    private func setupBar(_ f: Factory) -> some View {
        PageHeader {
            HStack(spacing: 8) {
                Button {
                    withAnimation(.easeOut(duration: 0.15)) { showingSetup = false }
                } label: {
                    Label(FactoryWords.short(f), systemImage: "chevron.left").font(.system(size: 13))
                }
                .buttonStyle(.plain)
                .foregroundStyle(Color.dsFg2)
                .help("Back to the factory stream")
                .keyboardShortcut(.cancelAction)
                Text("Setup").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
            }
        } actions: { EmptyView() }
        .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    private func fullSetup(_ f: Factory, _ detail: FactoriesGetResult) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                FactorySetupView(
                    engine: engine,
                    factory: f,
                    missing: detail.missing ?? [],
                    scenarios: detail.scenarios,
                    rules: detail.rules,
                    canBeHandsOff: detail.figures != nil,
                    compact: false,
                    onOpenHistory: { sheet = .history },
                    onToggleStop: {
                        if f.state == .stopped { act { try await engine.resumeFactory(f.id) } }
                        else { confirmStop = true }
                    },
                    item: $item,
                    row: $setupRow
                ) { left in
                    error = FactoryWords.left(left)
                    showingSetup = false
                }
            }
            .padding(.horizontal, 40).padding(.top, 20).padding(.bottom, 48)
            .frame(maxWidth: 1060)
            .frame(maxWidth: .infinity)
        }
    }

    @ViewBuilder private func strips(_ f: Factory, _ detail: FactoriesGetResult) -> some View {
        let hasStrip = error != nil || f.move != nil || f.away != nil || f.hold != nil || f.failures != nil || FactoryLightsOutWords.off(f) != nil
        if hasStrip {
            VStack(alignment: .leading, spacing: 10) {
                if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                if f.move != nil || f.away != nil { FactoryPlaceStrip(engine: engine, factory: f, underWay: detail.jobs.filter { !FactoryWords.finished($0) }.count) }
                FactoryHoldStrip(engine: engine, factory: f, item: $item) { row in
                    setupRow = row
                    withAnimation(.easeOut(duration: 0.15)) { showingSetup = true }
                }
                if let off = FactoryLightsOutWords.off(f), let l = f.lightsOff {
                    FactoryStrip(symbol: "arrow.uturn.backward", title: off.title, note: off.note) {
                        Button("Open Job") { act { try await engine.sawFactoryLightsOff(f.id) }; item = .factoryJob(l.job) }.buttonStyle(PillStyle(kind: .outline))
                    }
                }
            }
            .padding(.horizontal, 36).padding(.top, 14)
            .frame(maxWidth: 740, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }

    private func figuresSummary(_ detail: FactoriesGetResult) -> String? {
        if let f = detail.figures, f.now.shipped > 0 {
            return "\(f.now.shipped) merged · \(f.now.reverted) reverted"
        }
        return detail.jobs.contains(where: FactoryWords.finished) ? "History" : nil
    }

    private func load() async {
        guard var got = await engine.factory(id) else { missing = true; detail = nil; return }
        got.factory = FactoryMoveDemo.shown(got.factory)
        detail = got
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
        }
    }
}

/// Everything about a factory, beside its stream (modeled on `AgentDetails`): the essential settings are shown and
/// editable right here on the window canvas (`Color.dsWin`) in `SetupGroup(card: true)` cards, saving immediately.
/// Everything else (line stations, review rules, scenarios, other trackers, fine-grained limits) opens the full-page
/// Setup view via **More settings**.
private struct FactoryDetailsPanel: View {
    let engine: EngineController
    let factory: Factory
    let detail: FactoriesGetResult
    let edit: (String?) -> Void
    let onOpenHistory: () -> Void
    let onMove: () -> Void
    let onToggleStop: () -> Void

    @State private var labelText = ""
    @State private var perJobText = ""
    @State private var perDayText = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focusedField: Field?

    private enum Field { case label, perJob, perDay }

    private var running: Bool { factory.state != .stopped }
    private var onServer: Bool { factory.place == .server }
    private var githubOn: Bool { factory.sources?.github != nil }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                identity
                if let error {
                    Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 4)
                }
                stateGroup
                takesGroup
                asksGroup
                limitsGroup
                footerGroup
            }
            .padding(.leading, 6).padding(.trailing, 14).padding(.top, 20).padding(.bottom, 20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .onAppear(perform: syncFields)
        .onChange(of: factory) { _, _ in syncFields() }
        .onChange(of: focusedField) { old, _ in
            if old == .label { commitLabel() }
            if old == .perJob || old == .perDay { commitBudgets() }
        }
    }

    private func syncFields() {
        let gh = factory.sources?.github?.label ?? "factory"
        if focusedField != .label { labelText = gh }
        if focusedField != .perJob { perJobText = Self.fmtUsd(factory.limits.perJobUsd) }
        if focusedField != .perDay { perDayText = Self.fmtUsd(factory.limits.perDayUsd) }
    }

    private static func fmtUsd(_ v: Double) -> String {
        v == floor(v) ? String(format: "%.0f", v) : String(format: "%.2f", v)
    }

    private var identity: some View {
        VStack(spacing: 4) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(Color.dsCard)
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                Image(systemName: "shippingbox")
                    .font(.system(size: 22, weight: .medium))
                    .foregroundStyle(running ? Color.dsFg : Color.dsFg3)
            }
            .frame(width: 52, height: 52)
            .padding(.bottom, 6)
            Text(FactoryWords.short(factory))
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Color.dsFg)
                .lineLimit(2)
            Text(factory.projectName)
                .font(.system(size: 12))
                .foregroundStyle(Color.dsFg2)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
    }

    private var stateGroup: some View {
        SetupGroup("", card: true) {
            row(
                running ? "Running" : "Stopped",
                running
                    ? (factory.working > 0 ? "Working on \(factory.working) \(factory.working == 1 ? "job" : "jobs")" : "Watches its sources and takes queued work")
                    : "Won't start new jobs or send to GitHub"
            ) {
                Toggle("Running", isOn: Binding(get: { running }, set: { _ in onToggleStop() }))
                    .toggleStyle(.switch).labelsHidden().controlSize(.mini)
                    .help(running ? "Stop the line" : "Resume the line")
            }
            row(
                onServer ? "Runs on your server" : "Runs on this Mac",
                onServer ? "Keeps going with your Mac off" : "Only while your Mac is awake"
            ) {
                if onServer || engine.cloud?.kind == .server {
                    Button("Move…", action: onMove)
                        .buttonStyle(.plain)
                        .font(.system(size: 12))
                        .foregroundStyle(Color.accentColor)
                }
            }
        }
    }

    private var takesGroup: some View {
        let extras: [String] = [
            factory.sources?.linear != nil ? "Linear" : nil,
            factory.sources?.jira != nil ? "Jira" : nil,
            factory.sources?.schedule != nil ? "Schedule" : nil,
            (factory.sources?.automations ?? []).isEmpty ? nil : "Automations",
        ].compactMap { $0 }

        return SetupGroup("Takes", card: true) {
            row("GitHub issues", githubOn ? "Open issues with this label" : "Off: queue only") {
                Toggle("GitHub issues", isOn: Binding(
                    get: { githubOn },
                    set: { on in toggleGithub(on) }
                ))
                .toggleStyle(.switch).labelsHidden().controlSize(.mini)
                .disabled(saving)
            }
            if githubOn {
                HStack(spacing: 10) {
                    Text("Label").font(.system(size: 13)).foregroundStyle(Color.dsFg)
                    Spacer(minLength: 8)
                    TextField("factory", text: $labelText)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12.5))
                        .multilineTextAlignment(.trailing)
                        .focused($focusedField, equals: .label)
                        .onSubmit { commitLabel() }
                        .padding(.horizontal, 8).frame(width: 112, height: 24)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .padding(.horizontal, 14).frame(minHeight: 40)
            }
            if !extras.isEmpty {
                link("Also takes", extras.joined(separator: ", ")) { edit("sources") }
            }
        }
    }

    private var asksGroup: some View {
        let subtitle: String = switch factory.preset {
        case .handsOff: "And when something is unclear"
        case .supervised: "Approve each brief before coding"
        case .lightsOut: "Unless there is a reason to ask you"
        }

        return SetupGroup("Asks you", card: true) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Menu {
                        Button {
                            setPreset(.handsOff)
                        } label: {
                            if factory.preset == .handsOff { Label("Only before merging", systemImage: "checkmark") }
                            else { Text("Only before merging") }
                        }
                        Button {
                            setPreset(.supervised)
                        } label: {
                            if factory.preset == .supervised { Label("The brief, and before merging", systemImage: "checkmark") }
                            else { Text("The brief, and before merging") }
                        }
                        Divider()
                        Button {
                            if factory.preset != .lightsOut { edit("asks") }
                        } label: {
                            if factory.preset == .lightsOut { Label("Never: it merges by itself", systemImage: "checkmark") }
                            else { Text("Never: it merges by itself…") }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Text(FactoryWords.asksWords(factory.preset))
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(Color.dsFg)
                                .lineLimit(1)
                            Spacer(minLength: 4)
                            Image(systemName: "chevron.up.chevron.down")
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(Color.dsFg3)
                        }
                        .contentShape(Rectangle())
                    }
                    .menuStyle(.button)
                    .buttonStyle(.plain)
                    .menuIndicator(.hidden)
                    .disabled(saving)
                }
                Text(subtitle).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
    }

    private var limitsGroup: some View {
        SetupGroup("Limits", card: true) {
            HStack(spacing: 10) {
                Text("Jobs at once").font(.system(size: 13)).foregroundStyle(Color.dsFg)
                Spacer(minLength: 8)
                HStack(spacing: 2) {
                    ForEach([1, 2], id: \.self) { n in
                        Button("\(n)") { setAtOnce(n) }
                            .buttonStyle(.plain)
                            .font(.system(size: 12, weight: factory.limits.atOnce == n ? .semibold : .regular))
                            .foregroundStyle(factory.limits.atOnce == n ? Color.dsFg : Color.dsFg2)
                            .frame(width: 26, height: 22)
                            .background(factory.limits.atOnce == n ? Color.dsCard : .clear, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                            .contentShape(Rectangle())
                    }
                }
                .padding(2)
                .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                .disabled(saving)
            }
            .padding(.horizontal, 14).frame(minHeight: 40)

            budgetRow("Per job", text: $perJobText, field: .perJob)
            budgetRow("Per day", text: $perDayText, field: .perDay)
        }
    }

    private func budgetRow(_ title: String, text: Binding<String>, field: Field) -> some View {
        HStack(spacing: 10) {
            Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg)
            Spacer(minLength: 8)
            HStack(spacing: 4) {
                Text("$").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                TextField("", text: text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12.5))
                    .monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .focused($focusedField, equals: field)
                    .onSubmit { commitBudgets() }
            }
            .padding(.horizontal, 8).frame(width: 78, height: 24)
            .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        }
        .padding(.horizontal, 14).frame(minHeight: 40)
    }

    private var footerGroup: some View {
        let historyText: String = {
            if let f = detail.figures, f.now.shipped > 0 { return "\(f.now.shipped) merged" }
            let done = detail.jobs.filter(FactoryWords.finished).count
            return done > 0 ? "\(done) finished" : "None yet"
        }()

        return SetupGroup("", card: true) {
            link("History", historyText, action: onOpenHistory)
            link("More settings", "") { edit(nil) }
                .help("Line stations, review rules, scenarios, trackers, schedules and fine-grained limits")
        }
    }

    // MARK: Live updates from the side panel

    private func toggleGithub(_ on: Bool) {
        let label = labelText.trimmingCharacters(in: .whitespaces)
        let gh: Nullable<FactoriesUpdateParams.Github> = on ? .value(.init(label: label.isEmpty ? "factory" : label)) : .null
        update(FactoriesUpdateParams(id: factory.id, github: gh))
    }

    private func commitLabel() {
        guard githubOn else { return }
        let trimmed = labelText.trimmingCharacters(in: .whitespaces)
        let wanted = trimmed.isEmpty ? "factory" : trimmed
        if wanted != trimmed { labelText = wanted }
        guard wanted != factory.sources?.github?.label else { return }
        update(FactoriesUpdateParams(id: factory.id, github: .value(.init(label: wanted))))
    }

    private func setPreset(_ next: FactoriesUpdateParams.Preset) {
        let current: FactoriesUpdateParams.Preset? = factory.preset == .handsOff ? .handsOff : factory.preset == .supervised ? .supervised : nil
        guard current != next else { return }
        update(FactoriesUpdateParams(id: factory.id, preset: next))
    }

    private func setAtOnce(_ n: Int) {
        guard n != factory.limits.atOnce else { return }
        let l = factory.limits
        update(FactoriesUpdateParams(
            id: factory.id,
            limits: .init(atOnce: n, perJobUsd: l.perJobUsd, perDayUsd: l.perDayUsd, jobMinutes: l.jobMinutes, jobTurns: l.jobTurns, waitingForYou: l.waitingForYou, outputCap: l.outputCap)
        ))
    }

    private func commitBudgets() {
        func parse(_ s: String) -> Double? { Double(s.replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces)) }
        guard let job = parse(perJobText), let day = parse(perDayText), job > 0, day > 0 else {
            syncFields()
            return
        }
        let l = factory.limits
        guard abs(job - l.perJobUsd) > 0.001 || abs(day - l.perDayUsd) > 0.001 else { return }
        update(FactoriesUpdateParams(
            id: factory.id,
            limits: .init(atOnce: l.atOnce, perJobUsd: job, perDayUsd: day, jobMinutes: l.jobMinutes, jobTurns: l.jobTurns, waitingForYou: l.waitingForYou, outputCap: l.outputCap)
        ))
    }

    private func update(_ params: FactoriesUpdateParams) {
        saving = true
        error = nil
        Task {
            defer { saving = false }
            do {
                _ = try await engine.updateFactory(params)
            } catch {
                self.error = (error as? EngineError)?.message ?? error.localizedDescription
                syncFields()
            }
        }
    }

    private func row<Control: View>(_ title: String, _ line: String?, @ViewBuilder control: () -> Control) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                if let line {
                    Text(line).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            control()
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48)
    }

    private func link(_ title: String, _ value: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                Spacer(minLength: 8)
                if !value.isEmpty {
                    Text(value).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.tail)
                }
                Image(systemName: "chevron.right").font(.system(size: 8.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 14).frame(minHeight: 38).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// One-sentence factory creator (aligned with Piopio's `AskPage` and Home composer): project selector sits inside the
/// composer's bottom bar (just like Home and Start), followed by quick starters or the live draft card.
struct NewFactoryView: View {
    let engine: EngineController
    var initialProject: String? = nil
    var initialPlaybook: String? = nil
    var inSheet = false
    let onCancel: (() -> Void)?
    let onActivated: (Factory) -> Void
    let onOpenJob: (String) -> Void

    @State private var project = ""
    @State private var promptText = ""
    @State private var tweakText = ""
    @State private var sentence = ""
    @State private var draft: Factory?
    @State private var missing: [FactoryMissing] = []
    @State private var openCount: Int?
    /// The open issues the card counted: Turn On starts these, not whatever matches by the time you press it.
    @State private var openRefs: Set<String> = []
    @State private var loadingPreview = false
    @State private var startWithOpen = true
    @State private var busy = false
    @State private var trying = false
    @State private var error: String?

    private var projects: [ProjectInfo] { engine.projects.filter { $0.branch != nil && $0.missing != true } }
    private var selectedProject: ProjectInfo? { projects.first { $0.id == project } }

    private struct Starter: Identifiable {
        let id: String
        let title: String
        let subtitle: String
        let prompt: String
    }

    private static let starters: [Starter] = [
        Starter(id: "issues", title: "Issues to PRs", subtitle: "Take issues with a GitHub label and open a pull request for each.", prompt: "Take GitHub issues labeled factory, implement them, run the tests and open a pull request for each."),
        Starter(id: "bugs", title: "Fix bugs, test first", subtitle: "Write a failing test that reproduces each bug before fixing it.", prompt: "Watch issues labeled bug: write a failing test first, fix the cause and open a pull request."),
        Starter(id: "weekly", title: "Weekly upkeep", subtitle: "Update outdated packages every Monday in one pull request.", prompt: "Every Monday, update outdated minor packages and open one pull request."),
    ]

    var body: some View {
        VStack(spacing: 0) {
            if inSheet { sheetHeader }
            Group {
                if projects.isEmpty {
                    AskPage {
                        AskTitle("Factories work in a git project")
                        Text("Add a git project first, then come back here to turn its issues into pull requests.")
                            .font(.system(size: 13.5)).foregroundStyle(Color.dsFg2)
                    }
                } else if let draft {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            draftStage(draft)
                            if let error {
                                Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(.horizontal, inSheet ? 28 : 40)
                        .padding(.top, inSheet ? 22 : 44)
                        .padding(.bottom, 24)
                        .frame(maxWidth: 640, alignment: .leading)
                        .frame(maxWidth: .infinity)
                    }
                } else if inSheet {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            Text("What should Piopio keep doing?")
                                .font(.system(size: 22, weight: .semibold)).tracking(-0.5)
                                .foregroundStyle(Color.dsFg)
                                .padding(.bottom, 16)
                            initialComposerAndStarters
                        }
                        .padding(.horizontal, 28).padding(.top, 24).padding(.bottom, 24)
                    }
                } else {
                    AskPage {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            PageHeading("Turn issues into pull requests")
                            TitleTag("Experimental")
                        }
                        .padding(.bottom, 20)
                        initialComposerAndStarters
                    }
                }
            }
            if draft != nil {
                VStack(spacing: 0) {
                    Rectangle().fill(Color.dsLine).frame(height: 0.5)
                    HStack(spacing: 8) {
                        TextField("", text: $tweakText, prompt: Text("Change the draft: \"only bugs\", \"label autopilot\", \"ask me before it starts\"…").foregroundStyle(Color.dsFg3))
                            .textFieldStyle(.plain).font(.system(size: 13))
                            .onSubmit(applyTweak)
                        SendButton(enabled: !tweakText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !busy, size: 28, action: applyTweak)
                    }
                    .padding(.leading, 14).padding(.trailing, 7).frame(height: 40)
                    .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                    .padding(.horizontal, inSheet ? 28 : 40).padding(.vertical, 12)
                    .frame(maxWidth: 640)
                    .frame(maxWidth: .infinity)
                }
                .background(Color.dsWin)
            }
        }
        .background(Color.dsWin)
        .onAppear {
            if let initial = initialProject, projects.contains(where: { $0.id == initial }) {
                project = initial
            } else if !projects.contains(where: { $0.id == project }) {
                project = projects.first?.id ?? ""
            }
            if let pb = initialPlaybook, draft == nil, !project.isEmpty {
                let starter = pb == "builtin:bug-fixer" ? Self.starters[1] : pb == "builtin:dependency-keeper" ? Self.starters[2] : Self.starters[0]
                submitSentence(starter.prompt, forcedPlaybook: pb)
            }
        }
        .sheet(isPresented: $trying) {
            if let draft {
                FactoryTrialSheet(engine: engine, factory: draft) { job in
                    trying = false
                    if let job { onOpenJob(job.id) }
                }
            }
        }
    }

    private var sheetHeader: some View {
        HStack(spacing: 10) {
            Text("New factory").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.dsFg)
            if draft != nil, let name = selectedProject?.name {
                Text("· \(name)").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            Spacer()
            if let onCancel {
                Button("Cancel") { discardAndCancel(onCancel) }.buttonStyle(PillStyle(compact: true)).keyboardShortcut(.cancelAction)
            }
        }
        .padding(.horizontal, 20)
        .frame(height: 46)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    /// Composer box (with the project selector inside its bottom row, matching Home and Start) + 3 starter cards.
    private var initialComposerAndStarters: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 12) {
                TextField("", text: $promptText, prompt: Text("Take GitHub issues labeled autopilot, implement them, run the tests and open a pull request for each…").foregroundStyle(Color.dsFg2), axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 15))
                    .lineLimit(2...5)
                    .onSubmit { submitSentence(promptText) }
                    .padding(.horizontal, 4)
                HStack(spacing: 8) {
                    projectChip
                    Spacer(minLength: 8)
                    if busy {
                        ProgressView().controlSize(.small)
                    } else {
                        SendButton(
                            enabled: !promptText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !project.isEmpty,
                            size: 30
                        ) { submitSentence(promptText) }
                        .accessibilityLabel("Continue")
                    }
                }
                .font(.system(size: 13))
            }
            .padding(.top, 16)
            .padding(.horizontal, 16)
            .padding(.bottom, 12)
            .askBoxCard()

            if let error {
                Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
            }

            VStack(alignment: .leading, spacing: 10) {
                Text("Or start from one of these").font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.leading, 4)
                HStack(alignment: .top, spacing: 12) {
                    ForEach(Self.starters) { s in
                        FactoryStarterCard(title: s.title, subtitle: s.subtitle) {
                            submitSentence(s.prompt)
                        }
                        .disabled(busy || project.isEmpty)
                    }
                }
            }
        }
    }

    /// Project picker pill inside the composer, matching Home's targetMenu pill.
    private var projectChip: some View {
        Menu {
            ForEach(projects) { p in
                Button {
                    project = p.id
                } label: {
                    if p.id == project {
                        Label(p.name, systemImage: "checkmark")
                    } else {
                        Text(p.name)
                    }
                }
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "folder").font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
                Text(selectedProject?.name ?? "Choose a project")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Color.dsFg)
                    .lineLimit(1)
                Image(systemName: "chevron.down").font(.system(size: 8.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 11).frame(height: 28)
            .background(Color.dsChip, in: Capsule())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Project this factory works in")
    }

    private func draftStage(_ f: Factory) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Spacer(minLength: 48)
                Text(sentence)
                    .font(.system(size: 13.5)).foregroundStyle(Color.dsFg)
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            Text(draftLead(f)).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            VStack(spacing: 0) {
                draftRow("Takes", takesWords(f), trailing: loadingPreview ? "Checking…" : openCount.map { "\($0) open" })
                Divider()
                draftRow("Does", doesWords(f), trailing: f.limits.atOnce == 1 ? "1 at a time" : "\(f.limits.atOnce) at once")
                Divider()
                draftRow("Asks you", FactoryWords.asksWords(f.preset), action: ("Change", { toggleDraftPreset(f) }))
                Divider()
                draftRow("Spends", "Up to \(FactoryWords.usd(f.limits.perJobUsd)) a job and \(FactoryWords.usd(f.limits.perDayUsd)) a day, \(f.place == .server ? "on your server" : "on this Mac")", action: ("Change", { cycleDraftBudget(f) }))
                if !missing.isEmpty {
                    Divider()
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(missing.enumerated()), id: \.offset) { _, m in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("!").font(.system(size: 12, weight: .bold)).foregroundStyle(Color.dsWarn)
                                Text(m.text).font(.system(size: 12)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.dsYolkSoft)
                }
                Divider()
                HStack(spacing: 10) {
                    if let n = openCount, n > 0 {
                        Toggle("Start with the \(n) open \(n == 1 ? "issue" : "issues")", isOn: $startWithOpen)
                            .toggleStyle(.checkbox)
                            .font(.system(size: 12.5))
                            .foregroundStyle(Color.dsFg2)
                    }
                    Spacer()
                    Button("Back") { discardDraft() }.buttonStyle(PillStyle())
                    Button("Try One Issue…") { trying = true }.buttonStyle(PillStyle(kind: .toolbar)).disabled(busy)
                    Button(busy ? "Turning On…" : "Turn On") { turnOn(f) }
                        .buttonStyle(PillStyle(kind: .primary))
                        .disabled(busy || !missing.isEmpty)
                }
                .padding(.horizontal, 16).padding(.vertical, 11)
            }
            .settingsRows()
        }
    }

    private func draftRow(_ label: String, _ value: String, trailing: String? = nil, action: (String, () -> Void)? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(label).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).frame(width: 68, alignment: .leading)
            Text(value).font(.system(size: 13)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if let trailing { Text(trailing).font(.system(size: 12)).foregroundStyle(Color.dsFg3).fixedSize() }
            if let action { Button(action.0, action: action.1).buttonStyle(.link).font(.system(size: 12.5)).fixedSize() }
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
    }

    private func draftLead(_ f: Factory) -> String {
        if let n = openCount, f.sources?.github != nil {
            return "Here is the draft for \(f.projectName). \(n) open \(n == 1 ? "issue matches" : "issues match") right now."
        }
        return "Here is the draft for \(f.projectName)."
    }

    private func takesWords(_ f: Factory) -> String {
        var parts: [String] = []
        if let label = f.sources?.github?.label { parts.append("GitHub issues labeled \(label)") }
        if let s = f.sources?.schedule { parts.append("On a schedule (\(FactorySchedules.words(FactorySchedule(s))))") }
        parts.append(parts.isEmpty ? "What you add to its queue" : "and what you add")
        return parts.joined(separator: ", ")
    }

    private func doesWords(_ f: Factory) -> String {
        switch f.playbook.ref {
        case "builtin:bug-fixer": "Reproduces each bug with a failing test, fixes it, checks, reviews and opens a pull request"
        case "builtin:dependency-keeper": "Updates outdated minor packages once a week in one pull request"
        case "builtin:test-writer": "Writes tests for recent changes that came without any"
        case "builtin:docs-keeper": "Updates documentation that fell behind merged code"
        default: "Writes a brief, implements, tests, reviews and opens a pull request"
        }
    }

    // MARK: Sentence parsing and draft actions

    private struct Parsed {
        var playbook: String?
        var label: String?
        var clearGithub = false
        var preset: Factory.Preset?
        var perJobUsd: Double?
        var perDayUsd: Double?
        var atOnce: Int?
    }

    private static func parse(_ raw: String, initial: Bool) -> Parsed {
        let lower = raw.lowercased()
        var out = Parsed()
        if lower.contains("bug") || lower.contains("failing test") || lower.contains("reproduce") {
            out.playbook = "builtin:bug-fixer"
        } else if lower.contains("dependenc") || lower.contains("package") || lower.contains("outdated") || (initial && lower.contains("weekly")) {
            out.playbook = "builtin:dependency-keeper"
        } else if lower.contains("without test") || lower.contains("missing test") || lower.contains("test writer") {
            out.playbook = "builtin:test-writer"
        } else if lower.contains("doc") && (lower.contains("keeper") || lower.contains("up to date") || lower.contains("weekly")) {
            out.playbook = "builtin:docs-keeper"
        } else if initial {
            out.playbook = "builtin:issue-to-pr"
        }

        if lower.contains("queue only") || lower.contains("no github") {
            out.clearGithub = true
        } else if let m = raw.firstMatch(of: /(?:labeled|label|etiqueta)\s+[`"']?([A-Za-z0-9_.:-]+)[`"']?/) {
            out.label = String(m.1)
        } else if initial, out.playbook == "builtin:bug-fixer" {
            out.label = "bug"
        } else if initial, out.playbook == "builtin:issue-to-pr", lower.contains("issue") || lower.contains("github") {
            out.label = "factory"
        }

        if lower.contains("ask me before") || lower.contains("approve each") || lower.contains("supervised") || lower.contains("approve the brief") || lower.contains("brief before") {
            out.preset = .supervised
        } else if lower.contains("only before merging") || lower.contains("hands-off") || lower.contains("hands off") {
            out.preset = .handsOff
        }

        if let m = raw.firstMatch(of: /\$(\d+(?:\.\d+)?)\s*(?:a|per|\/)\s*(?:job|ticket|issue)/) { out.perJobUsd = Double(m.1) }
        if let m = raw.firstMatch(of: /\$(\d+(?:\.\d+)?)\s*(?:a|per|\/)\s*day/) { out.perDayUsd = Double(m.1) }
        if lower.contains("1 at a time") || lower.contains("one at a time") { out.atOnce = 1 }
        else if lower.contains("2 at a time") || lower.contains("two at once") { out.atOnce = 2 }
        return out
    }

    private func submitSentence(_ raw: String, forcedPlaybook: String? = nil) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !project.isEmpty else { return }
        sentence = trimmed
        busy = true
        error = nil
        let parsed = Self.parse(trimmed, initial: true)
        Task {
            defer { busy = false }
            do {
                var made = try await engine.createFactory(project: project, playbook: forcedPlaybook ?? parsed.playbook ?? "builtin:issue-to-pr")
                let needsUpdate = parsed.label != nil || parsed.preset != nil || parsed.perJobUsd != nil || parsed.perDayUsd != nil || parsed.atOnce != nil
                if needsUpdate {
                    var lim = made.limits
                    if let v = parsed.perJobUsd { lim.perJobUsd = v }
                    if let v = parsed.perDayUsd { lim.perDayUsd = v }
                    if let v = parsed.atOnce { lim.atOnce = v }
                    made = try await engine.updateFactory(FactoriesUpdateParams(
                        id: made.id,
                        limits: FactoriesUpdateParams.Limits(atOnce: lim.atOnce, perJobUsd: lim.perJobUsd, perDayUsd: lim.perDayUsd, jobMinutes: lim.jobMinutes, jobTurns: lim.jobTurns, waitingForYou: lim.waitingForYou, outputCap: lim.outputCap),
                        preset: parsed.preset.flatMap { $0 == .supervised ? .supervised : .handsOff },
                        github: parsed.label.map { .value(.init(label: $0)) }
                    ))
                }
                draft = made
                await refreshDraftInfo(made)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func applyTweak() {
        let trimmed = tweakText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let current = draft else { return }
        tweakText = ""
        sentence = trimmed
        let parsed = Self.parse(trimmed, initial: false)
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                var active = current
                if let pb = parsed.playbook, pb != current.playbook.ref {
                    try? await engine.discardFactory(current.id)
                    active = try await engine.createFactory(project: current.project, playbook: pb)
                }
                var lim = active.limits
                if let v = parsed.perJobUsd { lim.perJobUsd = v }
                if let v = parsed.perDayUsd { lim.perDayUsd = v }
                if let v = parsed.atOnce { lim.atOnce = v }
                let gh: Nullable<FactoriesUpdateParams.Github>? = parsed.clearGithub ? .null : parsed.label.map { .value(.init(label: $0)) } ?? (active.id != current.id ? current.sources?.github.map { .value(.init(label: $0.label)) } : nil)
                active = try await engine.updateFactory(FactoriesUpdateParams(
                    id: active.id,
                    limits: FactoriesUpdateParams.Limits(atOnce: lim.atOnce, perJobUsd: lim.perJobUsd, perDayUsd: lim.perDayUsd, jobMinutes: lim.jobMinutes, jobTurns: lim.jobTurns, waitingForYou: lim.waitingForYou, outputCap: lim.outputCap),
                    preset: parsed.preset.flatMap { $0 == .supervised ? .supervised : .handsOff },
                    github: gh
                ))
                draft = active
                await refreshDraftInfo(active)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func toggleDraftPreset(_ f: Factory) {
        let next: FactoriesUpdateParams.Preset = f.preset == .supervised ? .handsOff : .supervised
        busy = true
        Task {
            defer { busy = false }
            do {
                let updated = try await engine.updateFactory(FactoriesUpdateParams(id: f.id, preset: next))
                draft = updated
            } catch { self.error = error.localizedDescription }
        }
    }

    private func cycleDraftBudget(_ f: Factory) {
        let (job, day): (Double, Double) = f.limits.perJobUsd < 5 ? (5, 25) : f.limits.perJobUsd < 10 ? (10, 50) : (3, 15)
        let l = f.limits
        busy = true
        Task {
            defer { busy = false }
            do {
                let updated = try await engine.updateFactory(FactoriesUpdateParams(id: f.id, limits: .init(atOnce: l.atOnce, perJobUsd: job, perDayUsd: day, jobMinutes: l.jobMinutes, jobTurns: l.jobTurns, waitingForYou: l.waitingForYou, outputCap: l.outputCap)))
                draft = updated
            } catch { self.error = error.localizedDescription }
        }
    }

    private func refreshDraftInfo(_ f: Factory) async {
        if let got = await engine.factory(f.id) { missing = got.missing ?? [] }
        if f.sources?.github != nil {
            loadingPreview = true
            defer { loadingPreview = false }
            if let res = try? await engine.previewFactory(f.id), res.error == nil {
                openRefs = Set(res.matches.filter { $0.status != .skipped }.map(\.ref))
                openCount = openRefs.count
            } else {
                openCount = nil
            }
        } else {
            openCount = nil
        }
    }

    private func turnOn(_ f: Factory) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                _ = try await engine.activateFactory(f.id, issues: startWithOpen ? openRefs : [])
                if let live = engine.factories.first(where: { $0.id == f.id }) { onActivated(live) } else { onActivated(f) }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func discardDraft() {
        guard let current = draft else { return }
        draft = nil
        missing = []
        openCount = nil
        Task { try? await engine.discardFactory(current.id) }
    }

    private func discardAndCancel(_ cancel: @escaping () -> Void) {
        if let current = draft { Task { try? await engine.discardFactory(current.id) } }
        cancel()
    }
}

private struct FactoryStarterCard: View {
    let title: String
    let subtitle: String
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text(subtitle).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            .padding(14)
            .frame(maxWidth: .infinity, minHeight: 92, alignment: .topLeading)
            .softCard(hovering: hovering)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// Sheet wrapper for creating a new factory from anywhere (Factories header, project right-click, ⌘K).
struct NewFactorySheet: View {
    let engine: EngineController
    var project: String? = nil
    var playbook: String? = nil
    let done: (Factory?) -> Void
    var onOpenJob: ((String) -> Void)? = nil

    var body: some View {
        NewFactoryView(
            engine: engine,
            initialProject: project,
            initialPlaybook: playbook,
            inSheet: true,
            onCancel: { done(nil) },
            onActivated: { done($0) },
            onOpenJob: { jobId in
                done(nil)
                onOpenJob?(jobId)
            }
        )
        .frame(width: 680, height: 520)
    }
}
