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
