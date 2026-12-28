import PiopioKit
import PiopioTranscript
import SwiftUI

// Try one issue (docs/spec/56 SF21): a real run of one item on this Mac that publishes nothing. Here: the sheet that
// starts it, and its row on Setup. Its page is the job's (FactoryJobPage), which ends at a local preview.

/// What a trial needs, what it will run and the most it can spend, then Start Trial.
struct FactoryTrialSheet: View {
    let engine: EngineController
    let factory: Factory
    /// The trial that started; nil when you cancelled.
    let done: (FactoryJob?) -> Void
    @State private var plan: FactoryTrialPlan?
    @State private var preview: FactoriesPreviewResult?
    @State private var selected: Set<String> = []
    @State private var pasting = false
    @State private var text = ""
    @State private var starting = false
    @State private var error: String?

    private var source: FactoryMatchSource? { .of(factory) }
    private var pasted: Bool { source == nil || pasting }
    private var chosen: Bool { pasted ? !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty : !selected.isEmpty }

    /// Each model once, with its stations: "Triage, Fix and Review on Sonnet".
    private func runs(_ plan: FactoryTrialPlan) -> String {
        // What you paste is yours already: Triage has nothing to decide, and no model reads it there.
        let triage = Set(pasted ? factory.playbook.stations.filter { $0.kind == .triage }.map(\.name) : [])
        let models = plan.models.filter { !triage.contains($0.station) }
        var order: [String] = []
        for m in models where !order.contains(m.model) { order.append(m.model) }
        return order.map { model in
            let stations = models.filter { $0.model == model }.map(\.station)
            return "\(stations.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))) on \(name(model))"
        }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Try one issue").font(.system(size: 15, weight: .semibold))
                Text("A real run on \(factory.place == .server ? "your server" : "this Mac"), with this draft's line and limits. It stops at the brief for you, and ends with the changes, the evidence and the review to look at. Nothing is pushed or posted, and the issue isn't used up.")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            if let source {
                NeutralSegmented(selection: $pasting, options: [(false, "An issue"), (true, "Paste one")]).frame(width: 220)
                if !pasting { FactoryMatchesList(engine: engine, factory: factory.id, source: source, selected: $selected, single: true, preview: $preview) }
            }
            if pasted {
                TextEditor(text: $text).font(.system(size: 13)).scrollContentBackground(.hidden).padding(8)
                    .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous)).frame(height: 130)
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text("What should be different, on the first line. Then the details.").font(.system(size: 13)).foregroundStyle(Color.dsFg3)
                                .padding(.leading, 13).padding(.top, 8).allowsHitTesting(false)
                        }
                    }
                    .accessibilityLabel("What to try: its title on the first line, then its text")
            }
            Divider()
            if let plan {
                if !plan.needs.isEmpty { needs(plan.needs) }
                Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 14, verticalSpacing: 8) {
                    fact("Runs", runs(plan))
                    if let setup = plan.setup { fact("Setup", setup, code: true) }
                    if let check = plan.check { fact("Check", check, code: true) }
                    fact("Spends", "At most \(FactoryWords.usd(plan.mostUsd)) and \(plan.minutes) min. It counts in today's \(FactoryWords.usd(factory.limits.perDayUsd)).")
                    fact("Can't", "Use your sign-ins, push, or reach sites this project doesn't allow")
                }
                ForEach(plan.notes, id: \.self) { n in Text(n).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            } else if error == nil {
                ProgressView().controlSize(.small)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(starting ? "Starting…" : "Start Trial") { start() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(starting || !chosen || plan?.needs.isEmpty != true)
            }
        }
        .padding(20)
        .frame(width: 600)
        // Read again when you come back from fixing what it needs.
        .task { await look() }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didBecomeKeyNotification)) { _ in Task { await look() } }
    }

    private func needs(_ list: [FactoryTrialNeed]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Before it can start").font(.system(size: 13, weight: .semibold))
            VStack(spacing: 0) {
                ForEach(Array(list.enumerated()), id: \.offset) { i, n in
                    if i > 0 { Divider() }
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("!").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.dsWarn).frame(width: 14)
                        Text(n.text).font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 8)
                        fix(n.what)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
            .settingsRows()
        }
    }

    /// Where what's missing is fixed.
    @ViewBuilder private func fix(_ what: FactoryTrialNeed.What) -> some View {
        switch what {
        case .trust:
            Button("Project Settings…") {
                done(nil)
                Task {
                    // This sheet goes first: a window shows one at a time.
                    try? await Task.sleep(for: .milliseconds(400))
                    NotificationCenter.default.post(name: .projectSettings, object: factory.project + "|permissions")
                }
            }
            .buttonStyle(.link).font(.system(size: 12))
        case .runtime: Button("Models…") { openSettings(.models) }.buttonStyle(.link).font(.system(size: 12))
        case .github: Button("GitHub…") { openSettings(.connectors, .gitHub) }.buttonStyle(.link).font(.system(size: 12))
        case .linear, .jira: Button("Connectors…") { openSettings(.connectors) }.buttonStyle(.link).font(.system(size: 12))
        case .playbook: Button("Skills…") { openSettings(.skills, .skillsList) }.buttonStyle(.link).font(.system(size: 12))
        case .project, .origin, .packages, .sandbox, .budget: EmptyView()
        }
    }

    private func fact(_ name: String, _ value: String, code: Bool = false) -> some View {
        GridRow {
            Text(name).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            Text(value).font(.system(size: code ? 12 : 13, design: code ? .monospaced : .default)).foregroundStyle(Color.dsFg)
                .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func name(_ model: String) -> String { engine.models.first { "\($0.provider)/\($0.id)" == model }?.name ?? model }

    private func look() async {
        do { plan = try await engine.factoryTrialPlan(factory.id) } catch { self.error = error.localizedDescription }
    }

    private func start() {
        starting = true
        error = nil
        Task {
            do { done(try await engine.tryFactory(factory.id, issue: pasted ? nil : selected.first, text: pasted ? text : nil)) } catch {
                self.error = error.localizedDescription
                starting = false
            }
        }
    }
}

/// A draft's last trial, on Setup: what it tried, where it is, and what it spent. It opens the trial.
struct FactoryTrialRow: View {
    let trial: FactoryTrial
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(alignment: .center, spacing: 10) {
                StatusDot(status: trial.status == .waitingYou || trial.status == .waitingAccept ? .waiting : FactoryWords.ongoing(trial) ? .running : .idle)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Trial · \(trial.name.map { "\($0) " } ?? "")\(trial.title)").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                    Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 8)
                if trial.earlier {
                    Text("Tested an earlier draft").font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize()
                        .help("The draft's setup changed since this trial")
                }
                Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 16).padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .settingsRows()
    }

    private var detail: String {
        let state = FactoryWords.trial(trial)
        let why = trial.status == .failed ? trial.why : nil
        return [state.prefix(1).uppercased() + state.dropFirst(), why, FactoryWords.usd(trial.usd), FactoryWords.time(trial.at)].compactMap { $0 }.joined(separator: " · ")
    }
}

/// Asking for a draft's Try one issue sheet from elsewhere (the chat's card): its Setup opens it.
@MainActor @Observable final class TryOneRequest {
    static let shared = TryOneRequest()
    private(set) var factory: String?

    static func open(_ id: String) {
        shared.factory = id
        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.factory(id).raw)
    }

    /// Whether it's asked of this factory; it's cleared, so its page takes it once.
    func take(_ id: String) -> Bool {
        guard factory == id else { return false }
        factory = nil
        return true
    }
}
