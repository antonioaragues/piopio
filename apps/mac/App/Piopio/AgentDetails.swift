import PiopioKit
import PiopioTranscript
import SwiftUI

/// Everything about an agent, beside its chat (docs/spec/18 §24): who it is, whether it's active and where it runs, its
/// automations, what it can use and what it keeps. Lists of what there is, not a form: a change is asked for in the
/// chat, or made in its full setup ("Instructions, model and limits").
struct AgentDetails<More: View>: View {
    let engine: EngineController
    let summary: SessionSummary
    let def: AgentDef?
    /// What it has coming up; in your cloud, that's where its automations are. Nil until read, or when it can't be.
    let upcoming: [AgentRunsResult.Upcoming]?
    /// It's moving to your cloud or back.
    let moving: Bool
    /// Opens the full setup, at a section when given.
    let edit: (String?) -> Void
    /// Starts a request in its chat.
    let ask: (String) -> Void
    /// Runs one of its automations now; in your cloud, one of its schedules there.
    let runNow: (String) -> Void
    let move: () -> Void
    @ViewBuilder let more: () -> More
    @State private var learned: Int?
    @State private var fileCount: Int?
    @State private var showingMemory = false
    @State private var showingFiles = false
    @State private var problem: String?
    /// What its switch was just set to, until the engine (or your cloud) has done it.
    @State private var turning: Bool?

    private var draft: Bool { summary.agent?.draft == true }
    private var inCloud: Bool { summary.agent?.location == .cloud }
    private var place: String { engine.cloud?.kind == .server ? "your server" : "your cloud" }
    private var active: Bool { turning ?? (summary.agent?.status?.paused != true) }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                identity
                if !draft {
                    state
                    automations
                }
                access
                SetupGroup("", card: true) {
                    link("Instructions, model and limits", "") { edit(nil) }
                        .help("Its full setup: instructions, model, tools, limits and history")
                }
            }
            .padding(.leading, 6).padding(.trailing, 14).padding(.top, 20).padding(.bottom, 20)
            .overlay(alignment: .topTrailing) {
                if !draft { moreMenu.padding(.top, 12).padding(.trailing, 14) }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .task(id: summary.updatedAt) { await count() }
        .sheet(isPresented: $showingMemory, onDismiss: { Task { await count() } }) { AgentMemorySheet(engine: engine, summary: summary) }
        .sheet(isPresented: $showingFiles) { AgentFilesSheet(engine: engine, summary: summary) { fileCount = $0 } }
        .alert("That didn't change", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK") { problem = nil }
        } message: { Text(problem ?? "") }
    }

    private func count() async {
        learned = await engine.agentLearned(summary.ref)
        fileCount = await engine.agentFiles(summary.ref)?.files.count
    }

    private var identity: some View {
        VStack(spacing: 4) {
            AgentFace(summary: summary, size: 56, running: engine.liveStatus[summary.ref.key] == .running).padding(.bottom, 6)
            Text(summary.title).font(.system(size: 20, weight: .bold)).foregroundStyle(Color.dsFg).lineLimit(2)
            if let line = summary.agent?.description ?? def?.description, !line.isEmpty {
                Text(line).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(3)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
    }

    private var moreMenu: some View {
        Menu { more() } label: {
            Image(systemName: "ellipsis").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg2)
                .frame(width: 26, height: 24).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .help("Export and more")
        .accessibilityLabel("More")
    }

    /// Whether it's active, and where it runs (docs/spec/30 §3.3): what each means, said under it.
    private var state: some View {
        SetupGroup("", card: true) {
            // One that hasn't done anything yet has no status: it's active.
            row(active ? "Active" : "Paused", stateLine) {
                Toggle("Active", isOn: Binding(get: { active }, set: setActive))
                    .toggleStyle(.switch).labelsHidden().controlSize(.mini).disabled(turning != nil)
                    .help(active ? "Pause it: it won't run or answer until you turn it on again" : "Turn it on again")
            }
            row(inCloud ? "Runs \(place == "your server" ? "on" : "in") \(place)" : "Runs on this Mac",
                inCloud ? "Keeps going with your Mac off" : "Only while your Mac is awake") {
                if moving { ProgressView().controlSize(.small) } else {
                    Button("Move…", action: move).buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsLink)
                        .help(inCloud ? "Move it to this Mac" : "Move it to your cloud, so it keeps going with your Mac off")
                }
            }
            link("Reach it on", engine.channels[summary.ref.id]?.places ?? "Piopio") { edit("Where you reach it") }
                .help("Telegram and Slack: connect them, and choose where it writes to you first")
        }
    }

    private var stateLine: String {
        if !active { return "Won't run or answer. Your messages are kept." }
        if let status = summary.agent?.status, let budget = status.budgetUsd, status.spendUsd >= budget { return "Its monthly budget is spent, so it won't run or answer." }
        return "Answers you and runs its automations"
    }

    private func setActive(_ on: Bool) {
        turning = on
        Task {
            do { try await engine.pause(summary.ref, paused: !on) } catch { problem = (error as? EngineError)?.message ?? error.localizedDescription }
            turning = nil
        }
    }

    /// Its automations (docs/spec/27): when each runs, Run now and its switch. They open in Automations. In your cloud
    /// it keeps them as its own schedules and reminders (docs/spec/30 K1), so those show, and the ones left on this Mac
    /// say they wait.
    private var automations: some View {
        let mine = engine.automations.filter { $0.runsAs == summary.ref.id }
        let there = inCloud ? upcoming ?? [] : []
        return SetupGroup("Automations", card: true) {
            ForEach(there) { u in
                row(u.label, u.cron.map(CronText.describe) ?? u.next.map { MainSidebar.when($0).capitalizedFirst }, lines: 1) {
                    if u.kind == .schedule { runButton(u.id) }
                }
                .help(u.label)
            }
            ForEach(mine) { a in
                HStack(spacing: 10) {
                    Button { NotificationCenter.default.post(name: .selectItem, object: SidebarItem.automation(a.id).raw) } label: {
                        titles(a.name, inCloud ? "Waits on this Mac, off" : a.label, lines: 1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("\(a.name) · \(a.label)")
                    if !inCloud {
                        runButton(a.id)
                        Toggle(a.name, isOn: Binding(get: { a.enabled }, set: { on in
                            attempt { _ = try await engine.updateAutomation(a.id, AutomationChange(enabled: on)) }
                        }))
                        .toggleStyle(.switch).labelsHidden().controlSize(.mini)
                    }
                }
                .padding(.horizontal, 14).frame(minHeight: 48)
            }
            if inCloud, upcoming == nil {
                // Its definition is read last: until then, they're still being read.
                row(def == nil ? "Checking…" : "Can't see them now", def == nil ? nil : "They're kept in \(place), which didn't answer.") {}
            } else if there.isEmpty, mine.isEmpty {
                row("No automations yet", "Work it starts by itself, at a time or when something happens.") {}
            }
            Button { ask("Every morning at 8, ") } label: {
                Text("Add automation…").font(.system(size: 13)).foregroundStyle(Color.dsLink).lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading).padding(.horizontal, 14).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Ask \(summary.title) for it in the chat")
        }
    }

    /// Not while it's paused, when nothing runs. While it's working, a run now would queue behind what it's doing.
    @ViewBuilder private func runButton(_ id: String) -> some View {
        if active {
            let working = engine.liveStatus[summary.ref.key] == .running
            Button("Run now") { runNow(id) }.buttonStyle(.plain).font(.system(size: 12))
                .foregroundStyle(working ? Color.dsFg3 : Color.dsLink).fixedSize().disabled(working)
                .help(working ? "\(summary.title) is working" : "Run it once now")
        }
    }

    private var access: some View {
        SetupGroup("Access and memory", card: true) {
            if let def { canUse(def.uses) }
            // The projects it can ask Piopio about (docs/spec/65, docs/design/agent-projects): Setup's group.
            let projects = (def?.projects ?? []).map { p in engine.projects.first { $0.id == p.project }?.name ?? "A removed project" }
            link("Projects", projects.isEmpty ? "None" : projects.joined(separator: ", ")) { edit("Projects") }
            link("Remembers", learned.map { $0 == 0 ? "Nothing yet" : "\($0) thing\($0 == 1 ? "" : "s")" } ?? "…") { showingMemory = true }
            if def?.tools.builtin.contains("files") == true {
                link("Files", fileCount.map { $0 == 0 ? "None yet" : "\($0)" } ?? "…") { showingFiles = true }
            }
        }
    }

    /// What it can use on one line when it fits; under it when there's more, or something asks you first.
    @ViewBuilder private func canUse(_ uses: [AgentDef.Use]) -> some View {
        let free = uses.filter { !$0.asks }.map(\.title).joined(separator: ", ")
        let asks = uses.filter(\.asks).map(\.title).joined(separator: ", ")
        let open = { edit("What it can use") }
        if asks.isEmpty, uses.count <= 3 {
            link("Can use", uses.isEmpty ? "Only talking" : free, action: open)
        } else {
            Button(action: open) {
                HStack(spacing: 6) {
                    titles("Can use", [free, asks.isEmpty ? "" : "Asks first: \(asks)"].filter { !$0.isEmpty }.joined(separator: "\n"), lines: 4)
                    Spacer(minLength: 8)
                    chevron
                }
                .padding(.horizontal, 14).padding(.vertical, 8).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    private func titles(_ title: String, _ line: String?, lines: Int? = nil) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
            if let line { Text(line).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(lines).fixedSize(horizontal: false, vertical: true) }
        }
        .multilineTextAlignment(.leading)
    }

    /// A row that says something: a title, what it means, and its control.
    private func row<Control: View>(_ title: String, _ line: String?, lines: Int? = nil, @ViewBuilder control: () -> Control) -> some View {
        HStack(spacing: 10) {
            titles(title, line, lines: lines).frame(maxWidth: .infinity, alignment: .leading)
            control()
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48)
    }

    private var chevron: some View {
        Image(systemName: "chevron.right").font(.system(size: 8.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
    }

    /// A row that opens something: what it is, its value in grey, and a chevron.
    private func link(_ title: String, _ value: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                Spacer(minLength: 8)
                Text(value).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                chevron
            }
            .padding(.horizontal, 14).frame(minHeight: 38).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func attempt(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work() } catch { problem = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// What it remembers, in a sheet: the panel's and Setup's.
struct AgentMemorySheet: View {
    let engine: EngineController
    let summary: SessionSummary
    var body: some View {
        AgentSheet(title: "What \(summary.title) remembers") { AgentMemoryView(engine: engine, summary: summary) }
    }
}

/// Its kept files (docs/spec/06-agents §14), in a sheet: the panel's and Setup's.
struct AgentFilesSheet: View {
    let engine: EngineController
    let summary: SessionSummary
    let counted: (Int) -> Void
    var body: some View {
        AgentSheet(title: "\(summary.title)'s files") { AgentFilesView(engine: engine, summary: summary) { counted($0) } }
    }
}

private struct AgentSheet<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(title).font(.system(size: 15, weight: .semibold))
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(PillStyle(kind: .primary, compact: true)).keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 16).padding(.top, 16)
            content
        }
        .frame(width: 640, height: 520)
        .background(Color.dsWin)
    }
}

extension EngineController {
    /// How many facts an agent has learned with you (the owner's partition), for "14 things".
    func agentLearned(_ ref: ContainerRef) async -> Int? {
        guard let info = await agentMemory(ref), let owner = info.partitions.first(where: { $0.id == "owner" }) ?? info.partitions.first else { return nil }
        return await memoryList(provider: info.provider, bank: owner.bank)?.records.filter { $0.kind != "message" }.count
    }
}

extension AgentDef {
    struct Use { let title: String; let asks: Bool }

    /// What it may use, in plain words, and whether it asks you first.
    var uses: [Use] {
        let rules = policies?.requireApproval ?? []
        func asks(_ names: [String]) -> Bool { rules.contains { r in r == "*" || names.contains { r == $0 || r.hasPrefix($0 + ":") || r.hasPrefix($0) } } }
        let own = Set(tools.builtin)
        var out: [Use] = []
        func add(_ title: String, _ names: [String]) { out.append(Use(title: title, asks: asks(names))) }
        if own.contains("web_search") || own.contains("web_fetch") { add("Web", ["web_search", "web_fetch"]) }
        if let browser = tools.browser { out.append(Use(title: "Browser", asks: browser.use != "allowed")) }
        if own.contains("send_message") { add("Messages", ["send_message"]) }
        for app in tools.apple ?? [] { add(app.capitalized, ["apple_\(app)_", "apple_*"]) }
        if let computer = tools.computer { out.append(Use(title: "Apps on this Mac", asks: computer.use != "allowed")) }
        if tools.shortcuts?.isEmpty == false { add("Shortcuts", ["apple_shortcuts_", "apple_*"]) }
        if own.contains("memory") { add("Memory", ["memory"]) }
        return out
    }
}
