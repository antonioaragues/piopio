import PiopioKit
import PiopioTranscript
import SwiftUI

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
