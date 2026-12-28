import PiopioKit
import SwiftUI

/// Which source Preview matches looks at: a label or a tracker's settings as you type them, or all a factory has.
struct FactoryMatchSource: Hashable {
    var label: String?
    var tracker: FactoryTracker?
    var settings: FactoryTrackerSource?
    /// After "issues": "labeled factory", "in Linear: Engineering, labeled factory".
    let words: String
    let place: String

    static func label(_ l: String) -> Self { .init(label: l, words: "labeled \(l)", place: "GitHub") }
    static func tracker(_ t: FactoryTracker, _ s: FactoryTrackerSource) -> Self { .init(tracker: t, settings: s, words: words(t, s), place: FactoryIssues.place(t)) }

    private static func words(_ t: FactoryTracker, _ s: FactoryTrackerSource) -> String { "\(FactoryIssues.at(t)): \(s.filter)" }

    static func of(_ f: Factory) -> Self? {
        let label = f.sources?.github?.label
        let there = FactoryIssues.trackers.compactMap { t in f.source(t).map { (t, $0) } }
        if there.isEmpty { return label.map(Self.label) }
        let words = [label.map { "labeled \($0)" }].compactMap { $0 } + there.map { Self.words($0.0, $0.1) }
        let places = (label == nil ? [] : ["GitHub"]) + there.map { FactoryIssues.place($0.0) }
        return .init(words: words.joined(separator: ", and "), place: places.formatted(.list(type: .or).locale(Locale(identifier: "en_US"))))
    }

    var none: String { label.map { "No open issue has the label \($0)." } ?? "No open issue matches." }
}

/// What matches a factory's sources now (docs/spec/56 SF20): each issue with what would happen to it and why, from
/// metadata alone. Free: no model reads anything and nothing is kept. Preview Matches shows it; Activate lets you
/// select from it.
struct FactoryMatchesList: View {
    let engine: EngineController
    let factory: String
    let source: FactoryMatchSource
    /// Nil: only to look at. Else, what you selected to start now (SF19).
    var selected: Binding<Set<String>>?
    /// Only one can be selected: the one to try (SF21).
    var single = false
    /// Whether they were read: Activate waits for it.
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
                    Button("Look Again") { Task { await look() } }.buttonStyle(.link).font(.system(size: 12))
                }
            }
            if let error = preview?.error ?? failed {
                Text("\(source.place) couldn't be read, so this isn't what's there now. \(error)")
                    .font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
            } else if preview != nil && matches.isEmpty {
                if single { Text("\(source.none) Paste one to try it.").font(.system(size: 12)).foregroundStyle(Color.dsFg2) } else { empty }
            } else if !matches.isEmpty {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(matches, id: \.ref) { m in
                            row(m)
                            if m.ref != matches.last?.ref { Divider().padding(.leading, 14) }
                        }
                    }
                }
                .frame(height: min(300, CGFloat(matches.count) * 47))
                .settingsRows()
            }
        }
        .task(id: source) { await look() }
    }

    private var head: String {
        guard let p = preview, p.error == nil, failed == nil else { return reading ? "Reading \(source.place)…" : "Open issues \(source.words)" }
        let n = matches.count
        let count = { (s: FactoryMatch.Status) in matches.filter { $0.status == s }.count }
        let accept = count(.needsAcceptance)
        let parts = [(count(.eligible), "eligible"), (accept, accept == 1 ? "needs acceptance" : "need acceptance"), (count(.skipped), "skipped")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }
        return (["\(n) open issue\(n == 1 ? "" : "s")"] + parts + ["read at \(FactoryWords.time(p.lookedAt))"]).joined(separator: " · ")
    }

    private func row(_ m: FactoryMatch) -> some View {
        HStack(spacing: 10) {
            if let selected {
                if single {
                    let on = selected.wrappedValue.contains(m.ref)
                    Button { selected.wrappedValue = [m.ref] } label: {
                        Image(systemName: on ? "largecircle.fill.circle" : "circle").font(.system(size: 14)).foregroundStyle(on ? Color.accentColor : Color.dsFg3)
                    }
                    .buttonStyle(.plain).disabled(m.status == .skipped).opacity(m.status == .skipped ? 0.4 : 1)
                    .accessibilityLabel("Try \(m.name) \(m.title)").accessibilityAddTraits(on ? .isSelected : [])
                } else {
                    Toggle("", isOn: Binding { selected.wrappedValue.contains(m.ref) } set: { on in
                        if on { selected.wrappedValue.insert(m.ref) } else { selected.wrappedValue.remove(m.ref) }
                    })
                    .toggleStyle(.checkbox).labelsHidden().disabled(m.status == .skipped)
                    .accessibilityLabel("Start \(m.name) \(m.title)")
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(m.name).font(.system(size: 12)).monospacedDigit().foregroundStyle(Color.dsFg3)
                    Text(m.title).font(.system(size: 13)).foregroundStyle(m.status == .skipped ? Color.dsFg2 : Color.dsFg).lineLimit(1)
                }
                Text(why(m)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(word(m)).font(.system(size: 12)).foregroundStyle(m.status == .needsAcceptance ? Color.dsWarn : m.status == .eligible ? Color.dsGreen : Color.dsFg3).fixedSize()
            if let url = FactoryWords.link(m.url) {
                Link(destination: url) { Image(systemName: "arrow.up.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3) }.help(FactoryIssues.open(m.tracker))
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
            Text("\(source.none) Paste one to see what would happen to it.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            TextEditor(text: $sample).font(.system(size: 12)).scrollContentBackground(.hidden).padding(6)
                .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous)).frame(height: 84)
                .accessibilityLabel("An issue: its title on the first line, then its text")
            HStack {
                if let sampleAnswer { Text(sampleAnswer).font(.system(size: 12)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true) }
                Spacer()
                Button("Try the Rules") { trySample() }.buttonStyle(PillStyle(kind: .toolbar)).disabled(sample.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .help("The rules only: no model reads it, and it isn't added anywhere")
            }
        }
        .padding(14)
        .settingsRows()
    }

    private func look() async {
        if source.label == "" { return }
        reading = true
        defer { reading = false }
        do {
            let p = try await engine.previewFactory(factory, label: source.label, linear: source.tracker == .linear ? source.settings : nil, jira: source.tracker == .jira ? source.settings : nil)
            guard !Task.isCancelled else { return }
            preview = p
            failed = nil
            // What was selected and no longer can start isn't selected any more.
            if let selected { selected.wrappedValue.formIntersection(p.matches.filter { $0.status != .skipped }.map(\.ref)) }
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
    let source: FactoryMatchSource
    let done: () -> Void
    @State private var preview: FactoriesPreviewResult?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("What would match").font(.system(size: 15, weight: .semibold))
            Text("What would happen to each open issue \(source.words). Free: no model reads them, and nothing starts from here.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            FactoryMatchesList(engine: engine, factory: factory.id, source: source, preview: $preview)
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
    /// What its trial made joins the line (SF21): only if you say so. On from the start when you come from the trial.
    @State var trial = false
    /// What changed since the trial; nil until it's known.
    @State private var changed: [String]?
    @State private var preview: FactoriesPreviewResult?
    @State private var selected: Set<String> = []
    @State private var working = false
    @State private var error: String?

    private var source: FactoryMatchSource? { .of(factory) }
    /// With a source, only what it said now can be turned on.
    private var ready: Bool { source == nil || (preview != nil && preview?.error == nil) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Activate \(factory.name)?").font(.system(size: 15, weight: .semibold))
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 14, verticalSpacing: 8) {
                fact("Playbook", factory.playbook.stations.map(\.name).joined(separator: " · "))
                fact("May", "Edit files and run commands in a worktree per job, push its own branch, and open draft pull requests in \(factory.projectName)")
                ForEach(FactoryIssues.trackers, id: \.self) { t in
                    if let writes = factory.source(t)?.writes { fact("In \(FactoryIssues.place(t))", writes.prefix(1).uppercased() + writes.dropFirst()) }
                }
                fact("Asks you", factory.preset == .supervised ? "To approve each brief, and to merge" : "To merge, and about a brief it can't vouch for")
                fact("Takes", source.map { "Your queue, and issues \($0.words) from now on" } ?? "What you put in its queue")
                if let s = factory.sources?.schedule { fact("On a schedule", "“\(s.what)” \(FactorySchedules.words(FactorySchedule(s)))") }
                if let a = factory.sources?.automations { fact("Automations", "What \(FactoryAutomations.names(a, in: engine.automations).formatted(.list(type: .and).locale(Locale(identifier: "en_US")))) find\(a.count == 1 ? "s" : ""), from now on") }
                fact("Spends", "At most \(FactoryWords.usd(factory.limits.perJobUsd)) a job and \(FactoryWords.usd(factory.limits.perDayUsd)) a day, \(factory.limits.atOnce == 1 ? "one job at a time" : "two jobs at once")")
                fact("Runs on", FactoryWords.place(factory))
            }
            if let t = factory.trial, FactoryWords.ongoing(t) {
                Divider()
                if t.done { shipTrial(t) } else {
                    Text("The trial of \(FactoryWords.name(t)) isn't done. It goes on as a trial, and publishes nothing.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
            }
            if let source {
                Divider()
                VStack(alignment: .leading, spacing: 4) {
                    Text("Issues that match already").font(.system(size: 13, weight: .semibold))
                    Text("They don't start by themselves. Select the ones to start now.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                FactoryMatchesList(engine: engine, factory: factory.id, source: source, selected: $selected, preview: $preview)
                Text(cost).font(.system(size: 12)).foregroundStyle(started.isEmpty ? Color.dsFg3 : Color.dsFg)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(working ? "Activating…" : !started.isEmpty ? "Activate and Start \(started.count)" : trial ? "Activate and Ship It" : "Activate") { activate() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(working || !ready || (trial && changed == nil))
            }
        }
        .padding(20)
        .frame(width: 600)
        .task {
            guard factory.trial?.done == true else { return }
            do { changed = try await engine.factoryTrialChanged(factory.id) } catch { trial = false; self.error = "What the trial made can't join the line: \(error.localizedDescription)" }
        }
    }

    /// The issues that start, besides the trial's own, which goes on where its trial left it.
    private var started: Set<String> { trial ? selected.subtracting(factory.trial?.ref.map { [$0] } ?? []) : selected }

    private func shipTrial(_ t: FactoryTrial) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Toggle("", isOn: $trial).toggleStyle(.checkbox).labelsHidden().accessibilityLabel("Ship what the trial made")
            VStack(alignment: .leading, spacing: 3) {
                Text("Ship what the trial made").font(.system(size: 13, weight: .semibold))
                Text("\(t.name.map { "\($0) " } ?? "")\(t.title)").font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                Text(whatNext).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var whatNext: String {
        guard let changed else { return "Looking at what changed since…" }
        if changed.isEmpty { return "Nothing changed since, so it goes straight to Ship with its evidence: its branch is pushed and a draft pull request opens. The merge still waits for you." }
        return "Since then, \(changed.formatted(.list(type: .and))). So Check runs again first, and Review if it has to; then its branch is pushed and a draft pull request opens."
    }

    private func fact(_ name: String, _ value: String) -> some View {
        GridRow {
            Text(name).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            Text(value).font(.system(size: 13)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var cost: String {
        guard !started.isEmpty else { return "None selected: it waits for new issues and your queue." }
        let most = Double(started.count) * factory.limits.perJobUsd
        let day = most > factory.limits.perDayUsd ? ", spread over days: \(FactoryWords.usd(factory.limits.perDayUsd)) a day at most" : ""
        return "\(started.count) selected · may cost up to \(FactoryWords.usd(most)) in all\(day)"
    }

    private func activate() {
        working = true
        error = nil
        Task {
            do { done(try await engine.activateFactory(factory.id, issues: started, trial: trial)) } catch {
                self.error = error.localizedDescription
                working = false
            }
        }
    }
}
