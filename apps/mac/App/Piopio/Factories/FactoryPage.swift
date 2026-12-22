import PiopioKit
import SwiftUI

/// A factory's page (docs/spec/56 §5.2, row D of docs/design/factories/concepts): its bar (name, project, place and
/// preset, Stop the line), then its four tabs (SF24): Line, Intake, History and Setup.
struct FactoryPage: View {
    let engine: EngineController
    let id: String
    @Binding var item: SidebarItem
    @State private var tab: FactoryTab = .line
    @State private var detail: FactoriesGetResult?
    @State private var missing = false
    @State private var error: String?
    @State private var confirmStop = false
    @State private var confirmDiscard = false

    var body: some View {
        VStack(spacing: 0) {
            if let f = detail?.factory {
                PageHeader(f.name, subtitle: FactoryWords.subtitle(f)) {
                    if f.state == .draft {
                        Button("Discard Draft") { confirmDiscard = true }.buttonStyle(PillStyle(kind: .toolbar))
                    } else if f.state == .stopped {
                        Button("Resume") { act { try await engine.resumeFactory(f.id) } }.buttonStyle(PillStyle(kind: .toolbar))
                    } else {
                        Button("Stop the Line") { confirmStop = true }.buttonStyle(PillStyle(kind: .toolbar))
                            .help("No new job starts and nothing is sent to GitHub; work in flight stops at once and keeps its changes")
                    }
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        if let error { Text(error).font(.system(size: 12.5)).foregroundStyle(Color.dsRed) }
                        switch tab {
                        case .line: FactoryLineView(engine: engine, detail: detail!, tab: $tab, item: $item)
                        case .intake: FactoryIntakeView(engine: engine, detail: detail!, tab: $tab, item: $item)
                        case .history: FactoryHistoryView(engine: engine, detail: detail!, tab: $tab, item: $item)
                        case .setup: FactorySetupView(engine: engine, factory: f, missing: detail?.missing ?? [], tab: $tab, item: $item) { left in
                            // Selected issues GitHub couldn't give in full: they didn't start.
                            error = FactoryWords.left(left)
                            tab = .line
                        }
                        }
                    }
                    .padding(.horizontal, 40).padding(.top, 14).padding(.bottom, 40)
                    .frame(maxWidth: tab == .setup ? 1100 : 900)
                    .frame(maxWidth: .infinity)
                }
            } else if missing {
                VStack(spacing: 10) {
                    Text("This factory is gone.").font(.system(size: 14, weight: .medium))
                    Button("Factories") { item = .factories }.buttonStyle(PillStyle())
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color.dsWin)
        .task(id: engine.factoriesGeneration) { await load() }
        // Captures: PIOPIO_DEMO_FACTORY_TAB=intake, history or setup opens on that tab.
        .onAppear { if DebugAutomation.enabled, let t = ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"].flatMap(FactoryTab.init) { tab = t } }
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

    private func load() async {
        guard let got = await engine.factory(id) else { missing = true; detail = nil; return }
        // A draft opens on Setup: there's nothing on its line.
        if detail == nil, got.factory.state == .draft { tab = .setup }
        detail = got
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
        }
    }
}

enum FactoryTab: String { case line, intake, history, setup }

/// The title row the tabs share: the name, Line · Intake · History · Setup, and what the tab puts on the right.
struct FactoryTitleRow<Trailing: View>: View {
    let factory: Factory
    @Binding var tab: FactoryTab
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            Text(factory.playbook.name).font(.system(size: 28, weight: .bold)).tracking(-0.6).foregroundStyle(Color.dsFg).lineLimit(1)
            NeutralSegmented(selection: $tab, options: [(FactoryTab.line, "Line"), (.intake, "Intake"), (.history, "History"), (.setup, "Setup")]).frame(width: 268)
            Spacer(minLength: 12)
            trailing
        }
    }
}

/// New factory (SF19, SF24): a git project and a playbook, Piopio's own or a copy of yours. It makes a draft, which its
/// Setup turns on.
struct NewFactorySheet: View {
    let engine: EngineController
    let done: (Factory?) -> Void
    @State private var project: String
    @State private var playbook = "builtin:issue-to-pr"
    @State private var making = false
    @State private var error: String?

    init(engine: EngineController, project: String? = nil, done: @escaping (Factory?) -> Void) {
        self.engine = engine
        self.done = done
        _project = State(initialValue: project ?? "")
    }

    private var projects: [ProjectInfo] { engine.projects.filter { $0.branch != nil && $0.missing != true } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("New factory").font(.system(size: 15, weight: .semibold))
            Text("Supervised, on this Mac: a brief you approve before anything changes, then a draft pull request you merge. This makes a draft: nothing runs until you've looked at its setup and activated it.")
                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            if projects.isEmpty {
                Text("Factories work in a git project. Add one first.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            } else {
                Picker("Project", selection: $project) {
                    ForEach(projects) { p in Text(p.name).tag(p.id) }
                }
                Picker("Playbook", selection: $playbook) {
                    ForEach(engine.factoryPlaybooks, id: \.ref) { p in Text(p.name).tag(p.ref) }
                }
                if let p = engine.factoryPlaybooks.first(where: { $0.ref == playbook }) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(p.stations.map(\.name).joined(separator: " · ")).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.dsFg)
                        Text(p.description).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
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
        .frame(width: 460)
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
