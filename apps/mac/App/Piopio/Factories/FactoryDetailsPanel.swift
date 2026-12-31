import PiopioKit
import PiopioTranscript
import SwiftUI

/// Everything about a factory, beside its stream (modeled on `AgentDetails`): the essential settings are shown and
/// editable right here on the window canvas (`Color.dsWin`) in `SetupGroup(card: true)` cards, saving immediately.
/// Everything else (line stations, review rules, scenarios, other trackers, fine-grained limits) opens the full-page
/// Setup view via **More settings**.
struct FactoryDetailsPanel: View {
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
                        .foregroundStyle(Color.dsLink)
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
