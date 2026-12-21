import PiopioKit
import SwiftUI

/// A factory's page (docs/spec/56 §5.2, row D of docs/design/factories/concepts): its bar (name, project, place and
/// preset, Stop the line), then Line or Setup. FA-0a has these two tabs; Intake and History come with FA-0b.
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
                        case .setup: FactorySetupView(engine: engine, factory: f, missing: detail?.missing ?? [], tab: $tab) { left in
                            // Selected issues GitHub couldn't give in full: they didn't start.
                            error = left.isEmpty ? nil : "It's on. Not started: \(left.map { "#\($0.number) (\($0.why))" }.joined(separator: ", ")). Add them to the queue if you want them now."
                            tab = .line
                        }
                        }
                    }
                    .padding(.horizontal, 40).padding(.top, 14).padding(.bottom, 40)
                    .frame(maxWidth: tab == .line ? 900 : 1100)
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
        // Captures: PIOPIO_DEMO_FACTORY_TAB=setup opens on Setup.
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "setup" { tab = .setup } }
        .confirmationDialog("Discard this draft?", isPresented: $confirmDiscard) {
            Button("Discard Draft", role: .destructive) {
                Task {
                    do { try await engine.discardFactory(id); item = .factories } catch { self.error = error.localizedDescription }
                }
            }
        } message: {
            Text("Its settings are deleted. Nothing ran, so there's nothing else to undo.")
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

enum FactoryTab: String { case line, setup }

/// The title row both tabs share: the name, Line · Setup, and what the tab puts on the right.
struct FactoryTitleRow<Trailing: View>: View {
    let factory: Factory
    @Binding var tab: FactoryTab
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            Text(factory.playbook.name).font(.system(size: 28, weight: .bold)).tracking(-0.6).foregroundStyle(Color.dsFg).lineLimit(1)
            NeutralSegmented(selection: $tab, options: [(FactoryTab.line, "Line"), (FactoryTab.setup, "Setup")]).frame(width: 128)
            Spacer(minLength: 12)
            trailing
        }
    }
}

/// Factories (docs/spec/56 SF24): with none, how to make one; with several, one row each. All factories, with its
/// stations and figures, comes with FA-0b.
struct FactoriesPage: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var making = false

    var body: some View {
        VStack(spacing: 0) {
            PageHeader("Factories") {
                if !engine.factories.isEmpty { Button("New Factory…") { making = true }.buttonStyle(PillStyle(kind: .toolbar)) }
            }
            if engine.factories.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "shippingbox").font(.system(size: 30, weight: .light)).foregroundStyle(Color.dsFg3)
                    Text("A line your project keeps running").font(.system(size: 17, weight: .semibold))
                    Text("Put changes in its queue. Each one gets a brief you approve, its own worktree, evidence for every requirement and a review, and ends as a draft pull request you merge.")
                        .font(.system(size: 13)).foregroundStyle(Color.dsFg2).multilineTextAlignment(.center).frame(maxWidth: 420)
                    Button("New Factory…") { making = true }.buttonStyle(PillStyle(kind: .primary)).padding(.top, 4)
                    VStack(spacing: 4) {
                        ForEach(engine.factoryPlaybooks.filter(\.builtIn), id: \.ref) { p in Text("\(p.name) · \(p.stations.map(\.name).joined(separator: ", "))") }
                    }
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(engine.factories) { f in
                            Button { item = .factory(f.id) } label: { row(f) }.buttonStyle(.plain)
                            if f.id != engine.factories.last?.id { Divider().padding(.leading, 14) }
                        }
                    }
                    .settingsRows()
                    .padding(.horizontal, 40).padding(.vertical, 20)
                    .frame(maxWidth: 900).frame(maxWidth: .infinity)
                }
            }
        }
        .background(Color.dsWin)
        .sheet(isPresented: $making) { NewFactorySheet(engine: engine) { made in making = false; if let made { item = .factory(made.id) } } }
    }

    private func row(_ f: Factory) -> some View {
        HStack(spacing: 10) {
            if f.waiting > 0 { StatusDot(status: .waiting) }
            VStack(alignment: .leading, spacing: 2) {
                Text(f.name).font(.system(size: 13.5, weight: .medium)).foregroundStyle(Color.dsFg)
                Text(FactoryWords.subtitle(f)).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
            Spacer()
            Text(f.state == .draft ? "Draft" : f.state == .stopped ? "Stopped" : [f.waiting > 0 ? "\(f.waiting) need you" : nil, f.working > 0 ? "\(f.working) working" : nil, f.queued > 0 ? "\(f.queued) queued" : nil].compactMap { $0 }.joined(separator: " · ").ifEmpty("Quiet"))
                .font(.system(size: 12.5)).foregroundStyle(f.state == .stopped ? Color.dsWarn : Color.dsFg2)
            Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .contentShape(Rectangle())
    }
}

private extension String {
    func ifEmpty(_ other: String) -> String { isEmpty ? other : self }
}

/// New factory (SF19, SF24): a git project and a playbook, Piopio's own or a copy of yours. It makes a draft, which its
/// Setup turns on.
struct NewFactorySheet: View {
    let engine: EngineController
    let done: (Factory?) -> Void
    @State private var project: String = ""
    @State private var playbook = "builtin:issue-to-pr"
    @State private var making = false
    @State private var error: String?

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
        .onAppear { if project.isEmpty { project = projects.first?.id ?? "" } }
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
