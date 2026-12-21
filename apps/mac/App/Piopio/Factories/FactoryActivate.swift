import PiopioKit
import SwiftUI

/// What matches a factory's GitHub source now (docs/spec/56 SF20): each issue with what would happen to it and why, from
/// metadata alone. Free: no model reads anything and nothing is kept. Preview Matches shows it; Activate lets you
/// select from it.
struct FactoryMatchesList: View {
    let engine: EngineController
    let factory: String
    let label: String
    /// Nil: only to look at. Else, what you selected to start now (SF19).
    var selected: Binding<Set<Int>>?
    /// Whether GitHub was read: Activate waits for it.
    @Binding var preview: FactoriesPreviewResult?
    @State private var reading = false
    @State private var failed: String?
    @State private var sample = ""
    @State private var sampleAnswer: String?

    private var matches: [FactoryMatch] {
        let order: [FactoryMatch.Status: Int] = [.eligible: 0, .needsAcceptance: 1, .skipped: 2]
        return (preview?.matches ?? []).enumerated().sorted { (order[$0.element.status]!, $0.offset) < (order[$1.element.status]!, $1.offset) }.map(\.element)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(head).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                Spacer()
                if reading { ProgressView().controlSize(.mini) } else {
                    Button("Look Again") { Task { await look() } }.buttonStyle(.link).font(.system(size: 12.5))
                }
            }
            if let error = preview?.error ?? failed {
                Text("GitHub couldn't be read, so this isn't what's there now. \(error)")
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
            } else if preview != nil && matches.isEmpty {
                empty
            } else if !matches.isEmpty {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(matches, id: \.number) { m in
                            row(m)
                            if m.number != matches.last?.number { Divider().padding(.leading, 14) }
                        }
                    }
                }
                .frame(height: min(300, CGFloat(matches.count) * 47))
                .settingsRows()
            }
        }
        .task(id: label) { await look() }
    }

    private var head: String {
        guard let p = preview, p.error == nil, failed == nil else { return reading ? "Reading GitHub…" : "Open issues labeled \(label)" }
        let n = matches.count
        let count = { (s: FactoryMatch.Status) in matches.filter { $0.status == s }.count }
        let accept = count(.needsAcceptance)
        let parts = [(count(.eligible), "eligible"), (accept, accept == 1 ? "needs acceptance" : "need acceptance"), (count(.skipped), "skipped")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }
        return (["\(n) open issue\(n == 1 ? "" : "s")"] + parts + ["read at \(FactoryWords.time(p.lookedAt))"]).joined(separator: " · ")
    }

    private func row(_ m: FactoryMatch) -> some View {
        HStack(spacing: 10) {
            if let selected {
                Toggle("", isOn: Binding { selected.wrappedValue.contains(m.number) } set: { on in
                    if on { selected.wrappedValue.insert(m.number) } else { selected.wrappedValue.remove(m.number) }
                })
                .toggleStyle(.checkbox).labelsHidden().disabled(m.status == .skipped)
                .accessibilityLabel("Start #\(m.number) \(m.title)")
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text("#\(m.number)").font(.system(size: 12.5)).monospacedDigit().foregroundStyle(Color.dsFg3)
                    Text(m.title).font(.system(size: 13)).foregroundStyle(m.status == .skipped ? Color.dsFg2 : Color.dsFg).lineLimit(1)
                }
                Text(why(m)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(word(m)).font(.system(size: 12)).foregroundStyle(m.status == .needsAcceptance ? Color.dsWarn : m.status == .eligible ? Color.dsGreen : Color.dsFg3).fixedSize()
            if let url = FactoryWords.link(m.url) {
                Link(destination: url) { Image(systemName: "arrow.up.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3) }.help("Open on GitHub")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 7)
        .frame(height: 46)
    }

    private func word(_ m: FactoryMatch) -> String {
        switch m.status {
        case .eligible: "Eligible"
        case .needsAcceptance: "Needs acceptance"
        case .skipped: "Skipped"
        }
    }

    private func why(_ m: FactoryMatch) -> String {
        switch m.status {
        case .eligible: "By \(m.author)"
        case .needsAcceptance: "By \(m.author), an outsider: waits for your Accept"
        case .skipped: m.why ?? "Skipped"
        }
    }

    /// Nothing matches: a pasted issue shows what would happen to one.
    private var empty: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("No open issue has the label \(label). Paste one to see what would happen to it.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
            TextEditor(text: $sample).font(.system(size: 12.5)).scrollContentBackground(.hidden).padding(6)
                .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous)).frame(height: 84)
                .accessibilityLabel("An issue: its title on the first line, then its text")
            HStack {
                if let sampleAnswer { Text(sampleAnswer).font(.system(size: 12.5)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true) }
                Spacer()
                Button("Try the Rules") { trySample() }.buttonStyle(PillStyle(kind: .toolbar)).disabled(sample.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .help("The rules only: no model reads it, and it isn't added anywhere")
            }
        }
        .padding(14)
        .settingsRows()
    }

    private func look() async {
        guard !label.isEmpty else { return }
        reading = true
        defer { reading = false }
        do {
            let p = try await engine.previewFactory(factory, label: label)
            guard !Task.isCancelled else { return }
            preview = p
            failed = nil
            // What was selected and no longer can start isn't selected any more.
            if let selected { selected.wrappedValue.formIntersection(p.matches.filter { $0.status != .skipped }.map(\.number)) }
        } catch {
            guard !Task.isCancelled else { return }
            preview = nil
            failed = error.localizedDescription
        }
    }

    private func trySample() {
        Task {
            do {
                guard let s = try await engine.previewFactory(factory, sample: sample).sample else { return }
                sampleAnswer = s.status == .skipped ? "Skipped: \(s.why ?? "")." : "“\(s.title)” would go in the queue. From outside the repository, it would wait for your Accept."
            } catch { sampleAnswer = error.localizedDescription }
        }
    }
}

/// Preview Matches, from Setup's sources (SF20).
struct FactoryPreviewSheet: View {
    let engine: EngineController
    let factory: Factory
    let label: String
    let done: () -> Void
    @State private var preview: FactoriesPreviewResult?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("What would match").font(.system(size: 15, weight: .semibold))
            Text("What would happen to each open issue labeled \(label). Free: no model reads them, and nothing starts from here.")
                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            FactoryMatchesList(engine: engine, factory: factory.id, label: label, preview: $preview)
            HStack {
                Spacer()
                Button("Done", action: done).buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 600)
    }
}

/// Activate (SF19): the playbook, what it may do, where work comes from and what it may cost, before anything runs. What
/// matches already starts only if you select it; turning a factory on never starts a backlog.
struct FactoryActivateSheet: View {
    let engine: EngineController
    let factory: Factory
    /// Done: nil when you cancelled, else the selected issues that couldn't start, with why.
    let done: ([FactoriesActivateResult.Left]?) -> Void
    @State private var preview: FactoriesPreviewResult?
    @State private var selected: Set<Int> = []
    @State private var working = false
    @State private var error: String?

    private var label: String? { factory.sources?.github?.label }
    /// With a GitHub source, only what GitHub said now can be turned on.
    private var ready: Bool { label == nil || (preview != nil && preview?.error == nil) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Activate \(factory.name)?").font(.system(size: 15, weight: .semibold))
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 14, verticalSpacing: 8) {
                fact("Playbook", factory.playbook.stations.map(\.name).joined(separator: " · "))
                fact("May", "Edit files and run commands in a worktree per job, push its own branch, and open draft pull requests in \(factory.projectName)")
                fact("Asks you", "To approve each brief, and to merge")
                fact("Takes", label.map { "Your queue, and issues labeled \($0) from now on" } ?? "What you put in its queue")
                fact("Spends", "At most \(FactoryWords.usd(factory.limits.perJobUsd)) a job and \(FactoryWords.usd(factory.limits.perDayUsd)) a day, \(factory.limits.atOnce == 1 ? "one job at a time" : "two jobs at once")")
                fact("Runs on", FactoryWords.place(factory))
            }
            if let label {
                Divider()
                VStack(alignment: .leading, spacing: 4) {
                    Text("Issues that match already").font(.system(size: 13.5, weight: .semibold))
                    Text("They don't start by themselves. Select the ones to start now.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                }
                FactoryMatchesList(engine: engine, factory: factory.id, label: label, selected: $selected, preview: $preview)
                Text(cost).font(.system(size: 12.5)).foregroundStyle(selected.isEmpty ? Color.dsFg3 : Color.dsFg)
            }
            if let error { Text(error).font(.system(size: 12.5)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(working ? "Activating…" : selected.isEmpty ? "Activate" : "Activate and Start \(selected.count)") { activate() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(working || !ready)
            }
        }
        .padding(20)
        .frame(width: 600)
    }

    private func fact(_ name: String, _ value: String) -> some View {
        GridRow {
            Text(name).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
            Text(value).font(.system(size: 13)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var cost: String {
        guard !selected.isEmpty else { return "None selected: it waits for new issues and your queue." }
        let most = Double(selected.count) * factory.limits.perJobUsd
        let day = most > factory.limits.perDayUsd ? ", spread over days: \(FactoryWords.usd(factory.limits.perDayUsd)) a day at most" : ""
        return "\(selected.count) selected · may cost up to \(FactoryWords.usd(most)) in all\(day)"
    }

    private func activate() {
        working = true
        error = nil
        Task {
            do { done(try await engine.activateFactory(factory.id, issues: selected.sorted())) } catch {
                self.error = error.localizedDescription
                working = false
            }
        }
    }
}
