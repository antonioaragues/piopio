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
                            case .intake: FactoryIntakeView(engine: engine, detail: detail, item: $item) {
                                sheet = nil
                                setupRow = "sources"
                                withAnimation(.snappy(duration: 0.2)) { inspectorOpen = true }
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
            missing: detail.missing ?? [],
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

/// One-sentence factory creator (docs/design/factories-simplify.md): describe what the factory should keep doing, review
/// the live draft card with open issue count, tweak in place or via the bottom field, and press Turn On. Used both as
/// Day 0 in Factories (when there are no factories yet) and inside NewFactorySheet.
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
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if projects.isEmpty {
                        VStack(spacing: 8) {
                            Text("Factories work in a git project").font(.system(size: 16, weight: .semibold))
                            Text("Add a git project first, then come back here to turn its issues into pull requests.")
                                .font(.system(size: 13)).foregroundStyle(Color.dsFg2).multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity).padding(.top, 80)
                    } else if let draft {
                        draftStage(draft)
                    } else {
                        initialStage
                    }
                    if let error {
                        Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, inSheet ? 28 : 40)
                .padding(.top, draft == nil ? (inSheet ? 26 : 56) : 22)
                .padding(.bottom, 24)
                .frame(maxWidth: 640, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            if draft != nil {
                VStack(spacing: 0) {
                    Rectangle().fill(Color.dsLine).frame(height: 0.5)
                    HStack(spacing: 8) {
                        TextField("", text: $tweakText, prompt: Text("Change the draft: \"only bugs\", \"label autopilot\", \"ask me before it starts\"…").foregroundStyle(Color.dsFg3))
                            .textFieldStyle(.plain).font(.system(size: 13))
                            .onSubmit(applyTweak)
                        Button(action: applyTweak) {
                            let canSend = !tweakText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !busy
                            Image(systemName: "arrow.up")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(canSend ? Color.dsInvFg : Color.dsFg3)
                                .frame(width: 26, height: 26)
                                .background(canSend ? Color.dsInv : Color.dsTrack, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .disabled(tweakText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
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

    private var header: some View {
        HStack(spacing: 10) {
            if inSheet {
                Text("New factory").font(.system(size: 14, weight: .semibold))
            } else {
                Text("Factories").font(.system(size: 14, weight: .semibold))
                TitleTag("Experimental")
            }
            Spacer()
            if !projects.isEmpty, draft == nil {
                HStack(spacing: 6) {
                    Text("Project").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    Picker("Project", selection: $project) {
                        ForEach(projects) { p in Text(p.name).tag(p.id) }
                    }
                    .labelsHidden()
                    .fixedSize()
                }
            } else if let name = selectedProject?.name {
                Text(name).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
            }
            if let onCancel {
                Button("Cancel") { discardAndCancel(onCancel) }.buttonStyle(PillStyle(compact: true)).keyboardShortcut(.cancelAction)
            }
        }
        .padding(.horizontal, inSheet ? 20 : 28)
        .frame(height: 48)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    private var initialStage: some View {
        VStack(alignment: .center, spacing: 20) {
            VStack(spacing: 6) {
                Text("Turn issues into pull requests")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(Color.dsFg)
                Text("Describe what you want Piopio to keep doing in \(selectedProject?.name ?? "your project"). It takes issues, writes the code and tests, and brings you pull requests ready to merge.")
                    .font(.system(size: 13.5)).foregroundStyle(Color.dsFg2)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 500)
            }
            VStack(alignment: .leading, spacing: 10) {
                TextField("", text: $promptText, prompt: Text("Take GitHub issues labeled autopilot, implement them, run the tests and open a pull request for each…").foregroundStyle(Color.dsFg3), axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .lineLimit(2...4)
                    .onSubmit { submitSentence(promptText) }
                HStack {
                    Text(selectedProject.map { "In \($0.name)" } ?? "").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    Spacer()
                    Button(busy ? "Drafting…" : "Continue") { submitSentence(promptText) }
                        .buttonStyle(PillStyle(kind: .primary))
                        .disabled(busy || promptText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || project.isEmpty)
                }
            }
            .padding(14)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))

            VStack(spacing: 10) {
                Text("Or start from one of these").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                HStack(alignment: .top, spacing: 10) {
                    ForEach(Self.starters) { s in
                        Button { submitSentence(s.prompt) } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(s.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                                Text(s.subtitle).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, minHeight: 84, alignment: .topLeading)
                            .settingsRows()
                        }
                        .buttonStyle(.plain)
                        .disabled(busy || project.isEmpty)
                    }
                }
            }
        }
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
                openCount = res.matches.count { $0.status != .skipped }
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
                _ = try await engine.activateFactory(f.id, allOpen: startWithOpen && (openCount ?? 0) > 0)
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
        .frame(width: 680, height: 540)
    }
}
