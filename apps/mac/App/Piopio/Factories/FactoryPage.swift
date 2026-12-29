import PiopioKit
import SwiftUI

/// A factory's page (docs/design/factories-simplify.md): one stream with no tabs, a right-side inspector (`◨`) for
/// settings, and sheets for History and Intake. A draft opens its setup directly until turned on.
struct FactoryPage: View {
    let engine: EngineController
    let id: String
    @Binding var item: SidebarItem
    @State private var inspectorOpen = false
    @State private var sheet: Subpage?
    /// The part of Setup a strip sent you to.
    @State private var setupRow: String?
    @State private var detail: FactoriesGetResult?
    @State private var missing = false
    @State private var error: String?
    @State private var confirmStop = false
    @State private var confirmDiscard = false

    enum Subpage: String, Identifiable {
        case history, intake
        var id: String { rawValue }
    }

    var body: some View {
        VStack(spacing: 0) {
            if let f = detail?.factory, let detail {
                PageHeader(FactoryWords.short(f), subtitle: FactoryWords.subtitle(f)) {
                    if f.state == .draft {
                        Button("Discard Draft") { confirmDiscard = true }.buttonStyle(PillStyle(kind: .toolbar))
                    } else {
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
                            label: inspectorOpen ? "Hide factory settings" : "Show factory settings",
                            on: inspectorOpen
                        ) {
                            withAnimation(.snappy(duration: 0.2)) { inspectorOpen.toggle() }
                        }
                    }
                }
                if f.state == .draft {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                            setupView(f, detail, compact: false)
                        }
                        .padding(.horizontal, 40).padding(.top, 14).padding(.bottom, 40)
                        .frame(maxWidth: 1100)
                        .frame(maxWidth: .infinity)
                    }
                } else {
                    HStack(spacing: 0) {
                        VStack(spacing: 0) {
                            strips(f, detail)
                            FactoryLineView(
                                engine: engine,
                                detail: detail,
                                item: $item,
                                onOpenHistory: { sheet = .history },
                                onOpenIntake: { sheet = .intake }
                            )
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        if inspectorOpen {
                            Rectangle().fill(Color.dsLine).frame(width: 0.5)
                            ScrollView {
                                setupView(f, detail, compact: true)
                                    .padding(18)
                            }
                            .frame(width: 320)
                            .background(Color.dsWin)
                        }
                    }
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
        .background(Color.dsWin)
        .task(id: engine.factoriesGeneration) { await load() }
        .onAppear {
            if DebugAutomation.enabled, let t = ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] {
                if t == "history" { sheet = .history }
                else if t == "intake" { sheet = .intake }
                else if t == "setup" || FactoryTracker(rawValue: t) != nil || ["schedule", "automations", "scenario", "rule", "lights"].contains(t) { inspectorOpen = true }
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
                            case .intake: FactoryIntakeView(engine: engine, detail: detail, item: $item)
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

    @ViewBuilder private func strips(_ f: Factory, _ detail: FactoriesGetResult) -> some View {
        let hasStrip = error != nil || f.move != nil || f.away != nil || f.hold != nil || f.failures != nil || FactoryLightsOutWords.off(f) != nil
        if hasStrip {
            VStack(alignment: .leading, spacing: 10) {
                if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                if f.move != nil || f.away != nil { FactoryPlaceStrip(engine: engine, factory: f, underWay: detail.jobs.filter { !FactoryWords.finished($0) }.count) }
                FactoryHoldStrip(engine: engine, factory: f, item: $item) { row in
                    setupRow = row
                    withAnimation(.snappy(duration: 0.2)) { inspectorOpen = true }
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

    private func setupView(_ f: Factory, _ detail: FactoriesGetResult, compact: Bool) -> some View {
        FactorySetupView(
            engine: engine,
            factory: f,
            missing: detail.missing,
            scenarios: detail.scenarios,
            rules: detail.rules,
            canBeHandsOff: detail.figures != nil,
            compact: compact,
            onOpenHistory: { sheet = .history },
            onToggleStop: {
                if f.state == .stopped { act { try await engine.resumeFactory(f.id) } }
                else { confirmStop = true }
            },
            item: $item,
            row: $setupRow
        ) { left in
            error = FactoryWords.left(left)
            inspectorOpen = false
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

/// New factory (SF19, SF24): a git project and a playbook, Piopio's own or a copy of yours. It makes a draft, which its
/// Setup turns on.
struct NewFactorySheet: View {
    let engine: EngineController
    let done: (Factory?) -> Void
    @State private var project: String
    @State private var playbook: String
    @State private var making = false
    @State private var error: String?

    init(engine: EngineController, project: String? = nil, playbook: String? = nil, done: @escaping (Factory?) -> Void) {
        self.engine = engine
        self.done = done
        _project = State(initialValue: project ?? "")
        _playbook = State(initialValue: playbook ?? "builtin:issue-to-pr")
    }

    private var projects: [ProjectInfo] { engine.projects.filter { $0.branch != nil && $0.missing != true } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("New factory").font(.system(size: 15, weight: .semibold))
            if projects.isEmpty {
                Text("Factories work in a git project. Add one first.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            } else {
                Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 10) {
                    GridRow {
                        Text("Playbook").foregroundStyle(Color.dsFg2)
                        Picker("Playbook", selection: $playbook) {
                            ForEach(engine.factoryPlaybooks, id: \.ref) { p in Text(p.name).tag(p.ref) }
                        }
                        .labelsHidden().frame(maxWidth: .infinity, alignment: .leading)
                    }
                    GridRow {
                        Text("Project").foregroundStyle(Color.dsFg2)
                        Picker("Project", selection: $project) {
                            ForEach(projects) { p in Text(p.name).tag(p.id) }
                        }
                        .labelsHidden().frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .font(.system(size: 13))
                Text("Nothing runs until you activate it.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                if let p = projects.first(where: { $0.id == project }), p.trust != .trusted {
                    Text("\(p.name) isn't trusted yet: a factory runs its scripts and checks with nobody asked. Trust it in the project's settings before you activate it.")
                        .font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(making ? "Making…" : "Make Draft") { make() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(making || project.isEmpty)
            }
        }
        .padding(20)
        .frame(width: 420)
        .onAppear { if !projects.contains(where: { $0.id == project }) { project = projects.first?.id ?? "" } }
    }

    private func make() {
        making = true
        Task {
            do { done(try await engine.createFactory(project: project, playbook: playbook)) } catch {
                self.error = error.localizedDescription
                making = false
            }
        }
    }
}
