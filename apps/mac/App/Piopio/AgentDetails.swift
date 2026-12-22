import PiopioKit
import PiopioTranscript
import SwiftUI

/// Everything about an agent, beside its chat (docs/spec/18 §24): who it is, Run now and Pause, what it does on its own,
/// what it can use, what it remembers and keeps, and where it runs. Lists of what there is, not a form: a change is
/// asked for in the chat, or made in its full setup ("Edit everything…").
struct AgentDetails<More: View>: View {
    let engine: EngineController
    let summary: SessionSummary
    let def: AgentDef?
    /// It's moving to your cloud or back.
    let moving: Bool
    /// Opens the full setup, at a section when given.
    let edit: (String?) -> Void
    /// Starts a request in its chat.
    let ask: (String) -> Void
    let runNow: () -> Void
    let move: () -> Void
    @ViewBuilder let more: () -> More
    @State private var learned: Int?
    @State private var fileCount: Int?
    @State private var showingMemory = false
    @State private var showingFiles = false
    @State private var problem: String?

    /// How many of what it can use show before "N more".
    private static var toolsShown: Int { 5 }

    private var draft: Bool { summary.agent?.draft == true }
    private var inCloud: Bool { summary.agent?.location == .cloud }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                identity
                if !draft { actions }
                if !draft { automations }
                tools
                keeps
                Button("Edit everything…") { edit(nil) }.buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.accentColor)
                    .help("Its instructions, model, tools, limits and history")
            }
            .padding(.leading, 6).padding(.trailing, 14).padding(.top, 20).padding(.bottom, 20)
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
            Text(summary.title).font(.system(size: 17, weight: .bold)).foregroundStyle(Color.dsFg).lineLimit(2)
            if let line = summary.agent?.description ?? def?.description, !line.isEmpty {
                Text(line).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(3)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
    }

    private var actions: some View {
        HStack(spacing: 8) {
            // Not while it's working: a run now would queue behind what it's doing.
            Button("Run Now", action: runNow).disabled(engine.liveStatus[summary.ref.key] == .running)
            if let status = summary.agent?.status {
                Button(status.paused ? "Resume" : "Pause") {
                    attempt { try await engine.pause(summary.ref, paused: !status.paused) }
                }
                .help(status.paused ? "Its automations run again" : "Its automations stop until you resume it")
            }
            Menu("More") { more() }.menuStyle(.button).menuIndicator(.hidden).fixedSize()
        }
        .buttonStyle(DetailsButtonStyle())
    }

    /// Its automations (docs/spec/27): when each runs, and its switch. They open in Automations.
    private var automations: some View {
        let mine = engine.automations.filter { $0.runsAs == summary.ref.id }
        return SetupGroup("Does on its own", card: true) {
            ForEach(mine) { a in
                HStack(spacing: 8) {
                    Button { NotificationCenter.default.post(name: .selectItem, object: SidebarItem.automation(a.id).raw) } label: {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(a.name).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                            Text(a.label).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("\(a.name) · \(a.label)")
                    Toggle(a.name, isOn: Binding(get: { a.enabled }, set: { on in
                        attempt { _ = try await engine.updateAutomation(a.id, AutomationChange(enabled: on)) }
                    }))
                    .toggleStyle(.switch).labelsHidden().controlSize(.mini)
                }
                .padding(.horizontal, 14).frame(minHeight: 48)
            }
            Button { ask("Every morning at 8, ") } label: {
                Text(mine.isEmpty ? "Ask \(summary.title) for one…" : "Ask for another…").font(.system(size: 13)).foregroundStyle(Color.accentColor).lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading).padding(.horizontal, 14).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder private var tools: some View {
        if let def {
            let uses = def.uses
            SetupGroup("Can use", card: true) {
                ForEach(uses.prefix(Self.toolsShown), id: \.title) { u in
                    link(u.title, u.asks ? "Asks first" : "Allowed") { edit("What it can use") }
                }
                if uses.count > Self.toolsShown || uses.isEmpty {
                    link(uses.isEmpty ? "Only talking" : "\(uses.count - Self.toolsShown) more", "") { edit("What it can use") }
                }
            }
        }
    }

    private var keeps: some View {
        SetupGroup("Keeps", card: true) {
            link("Remembers", learned.map { $0 == 0 ? "Nothing yet" : "\($0) thing\($0 == 1 ? "" : "s")" } ?? "…") { showingMemory = true }
            if def?.tools.builtin.contains("files") == true {
                link("Files", fileCount.map { $0 == 0 ? "None yet" : "\($0)" } ?? "…") { showingFiles = true }
            }
            if !draft {
                // Where it runs (docs/spec/30 §3.3), and the way to keep it going with this Mac off.
                SetupRow(inCloud ? (engine.cloud?.kind == .server ? "On your server" : "In your cloud") : "On this Mac",
                         subtitle: inCloud ? "Keeps going with your Mac off" : "Works while it's awake") {
                    if moving { ProgressView().controlSize(.small) } else {
                        Button(inCloud ? "Bring back…" : "Always on…", action: move).buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.accentColor)
                            .help(inCloud ? "Move it to this Mac" : "Move it to your cloud, so it keeps going with your Mac off")
                    }
                }
            }
        }
    }

    /// A row that opens something: what it is, its value in grey, and a chevron.
    private func link(_ title: String, _ value: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                Spacer(minLength: 8)
                Text(value).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                Image(systemName: "chevron.right").font(.system(size: 8.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 14).frame(minHeight: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func attempt(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work() } catch { problem = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// The panel's buttons: white with a hairline, on the window's grey.
private struct DetailsButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12.5, weight: .medium)).foregroundStyle(enabled ? Color.dsFg : Color.dsFg3)
            .padding(.horizontal, 12).frame(height: 28)
            .background(configuration.isPressed ? Color.dsChip : Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous).strokeBorder(Color.dsLine))
            .contentShape(Rectangle())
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
                Button("Done") { dismiss() }.buttonStyle(PillStyle(kind: .strong, compact: true)).keyboardShortcut(.defaultAction)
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
