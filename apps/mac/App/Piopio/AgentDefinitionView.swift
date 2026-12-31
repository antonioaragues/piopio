import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// The full setup, opened from the details panel (docs/spec/27 AU3, the agents and automations handoff, screen 3): who the agent is, never when it acts.
/// One centered column of four groups (Who it is · What it can use · Where you reach it · Limits), then a block on its
/// automations, which live in Automations, and History · View as file at its foot. It's a form over agent.json and
/// instructions.md that saves itself a moment after each change (a Save at the top went unseen: "I thought it saved on
/// its own"); saving validates first, errors show at the top with their path, and each save is a commit in the folder's
/// git history. View as file keeps Revert and Save: half-typed JSON can't be saved on its own.
struct AgentDefinitionView: View {
    let engine: EngineController
    let summary: SessionSummary
    /// The section to open at (a glance cell on the agent page).
    @Binding var section: String?
    /// Starts a request in its chat (routines set by asking).
    var askInChat: (String) -> Void = { _ in }
    @State private var runs: AgentRunsResult?
    @State private var loaded: AgentGetResult?
    @State private var def: AgentDef?
    @State private var original: AgentDef?
    @State private var instructions = ""
    @State private var originalInstructions = ""
    @State private var raw = ""
    @State private var editingJSON = false
    @State private var errors: [DefinitionError] = []
    @State private var saving = false
    /// The save waiting for typing to settle (the form saves itself).
    @State private var autosave: Task<Void, Never>?
    @State private var pickingModel = false
    @State private var jump: String?
    @State private var showingMemory = false
    /// Its kept files (docs/spec/06-agents §14): how many, and the sheet that lists them.
    @State private var showingFiles = false
    @State private var fileCount: Int?
    /// Facts it learned with you (the owner's partition), for "14 things learned".
    @State private var learned: Int?
    /// The project whose Who Can Ask sheet is open (docs/design/agent-projects, B).
    @State private var askingFor: String?

    private var dirty: Bool { def != original || instructions != originalInstructions || (editingJSON && raw != rawText(original)) }

    /// Older section names (glance cells, the identity card, captures) land on the group that holds them now.
    private static func group(_ name: String) -> String {
        switch name {
        case "What it does", "What it knows": "Who it is"
        case "Who it talks to": "Where you reach it"
        default: name
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        saveBar
                        if !errors.isEmpty { errorBox }
                        if editingJSON {
                            TextEditor(text: $raw)
                                .font(.system(size: 12, design: .monospaced))
                                .frame(minHeight: 480)
                                .padding(6)
                                .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color.dsLine))
                        } else if def != nil {
                            whoGroup.id("Who it is")
                            toolsGroup.id("What it can use")
                            projectsGroup.id("Projects")
                            VStack(alignment: .leading, spacing: 22) {
                                channelsGroup
                                peopleGroup
                            }
                            .id("Where you reach it")
                            limitsGroup.id("Limits")
                            automationsBlock.id("Automations")
                        }
                        historyGroup.id("History")
                        footerLinks
                    }
                    .padding(.horizontal, 40)
                    .padding(.top, 16).padding(.bottom, 40)
                    .frame(maxWidth: 800)
                    .frame(maxWidth: .infinity)
                }
                .onChange(of: jump) { _, target in
                    // A capture's window is behind the others, where animations don't run.
                    if let target { withAnimation(DebugAutomation.enabled ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(Self.group(target), anchor: .top) } }
                }
            }
        }
        .task(id: summary.ref.id) {
            await load()
            runs = await engine.agentRuns(summary.ref)
            if let section { jump = nil; DispatchQueue.main.async { jump = section } }
            await countLearned()
            fileCount = await engine.agentFiles(summary.ref)?.files.count
        }
        .onChange(of: section) { _, s in if let s { jump = nil; DispatchQueue.main.async { jump = s } } }
        .onChange(of: def) { _, _ in scheduleSave() }
        .onChange(of: engine.channels[summary.ref.id]) { before, _ in if before != nil { Task { await takeChannels() } } }
        .onChange(of: instructions) { _, _ in scheduleSave() }
        // Leaving Setup (Chat, another agent) saves what's still waiting.
        .onDisappear { if autosave != nil { autosave?.cancel(); autosave = nil; if dirty, !editingJSON { save() } } }
        .popover(isPresented: $pickingModel) {
            ModelPicker(engine: engine, selected: modelRef(def?.models.default), role: .agent) { ref in
                def?.models.default = modelString(ref)
                pickingModel = false
            }
        }
        .sheet(isPresented: Binding(get: { askingFor != nil }, set: { if !$0 { askingFor = nil } })) {
            if let id = askingFor {
                ProjectAccessSheet(agent: summary.title, project: projectName(id), people: projectPeople, spent: loaded?.projectSpend?[id] ?? 0, entry: projectBinding(id)) {
                    def?.projects?.removeAll { $0.project == id }
                    if def?.projects?.isEmpty == true { def?.projects = nil }
                    askingFor = nil
                }
            }
        }
        .sheet(isPresented: $showingFiles) { AgentFilesSheet(engine: engine, summary: summary) { fileCount = $0 } }
        .sheet(isPresented: $showingMemory, onDismiss: { Task { await countLearned() } }) { AgentMemorySheet(engine: engine, summary: summary) }
    }

    /// Piopio's own memory, not an MCP one: only then does `memory.learn` apply.
    private var ownMemory: Bool {
        guard case .object(let m)? = def?.memory, case .string(let provider)? = m["provider"] else { return true }
        return provider == "builtin"
    }

    /// The definition's `memory.learn` (on unless it says false); the form saves the change like any other.
    private var learns: Binding<Bool> {
        Binding(get: {
            guard case .object(let m)? = def?.memory, case .bool(let on)? = m["learn"] else { return true }
            return on
        }, set: { on in
            var m: [String: JSONValue] = [:]
            if case .object(let current)? = def?.memory { m = current }
            if m["provider"] == nil { m["provider"] = .string("builtin") }
            m["learn"] = .bool(on)
            def?.memory = .object(m)
        })
    }

    private func countLearned() async {
        if let count = await engine.agentLearned(summary.ref) { learned = count }
    }

    // MARK: Bars

    /// Saving… or Saved, small, above the groups on the right; the form saves itself. View as file: how many changes wait,
    /// with Revert and Save ⌘S.
    private var saveBar: some View {
        HStack(spacing: 10) {
            Spacer()
            if !editingJSON, dirty || saving {
                Text(errors.isEmpty ? "Saving…" : "Not saved: fix what's above").font(.system(size: 12)).foregroundStyle(errors.isEmpty ? Color.dsFg2 : Color.dsWarn)
            } else if dirty {
                Text("\(changeCount) unsaved change\(changeCount == 1 ? "" : "s")").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            } else if let at = loaded?.history.first?.at {
                Text("Saved \(BuildSessionView.relative(at))").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
            // Revert and Save only for the file, and only when there's something to save.
            if editingJSON, dirty || saving {
                Button("Revert") { Task { await load() } }.buttonStyle(PillStyle(compact: true)).disabled(saving)
                Button(saving ? "Saving…" : "Save ⌘S") { save() }.buttonStyle(PillStyle(kind: .primary, compact: true)).keyboardShortcut("s").disabled(saving)
            }
        }
        .frame(height: 30)
    }

    /// Roughly how many things changed (top-level fields, plus the instructions).
    private var changeCount: Int {
        guard let def, let original, let a = try? JSONEncoder.pretty.encode(def), let b = try? JSONEncoder.pretty.encode(original),
              let x = try? JSONDecoder().decode([String: JSONValue].self, from: a), let y = try? JSONDecoder().decode([String: JSONValue].self, from: b) else { return 1 }
        let keys = Set(x.keys).union(y.keys)
        return keys.filter { x[$0] != y[$0] }.count + (instructions != originalInstructions ? 1 : 0)
    }

    /// "History · View as file" at the foot.
    private var footerLinks: some View {
        HStack(spacing: 6) {
            Button(editingJSON ? "Back to the form" : "View as file") {
                if editingJSON, let parsed = parse(raw) { def = parsed } else if !editingJSON { raw = rawText(def) }
                editingJSON.toggle()
            }
            Text("·")
            Button("Reveal in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: summary.agent?.folder ?? "")]) }
        }
        .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
    }

    private var errorBox: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Not saved: fix these first").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2)
            ForEach(errors, id: \.self) { e in
                Text("\(e.path)  \(e.message)").font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.dsFg)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.dsFg2.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
    }

    /// Its automations, at the end (docs/spec/27 AU3, the handoff's closing block): how many, that they're set in
    /// Automations and not here, one row each (dimmed while paused), and Open Automations ›.
    private var automationsBlock: some View {
        let mine = engine.automations.filter { $0.runsAs == summary.ref.id }
        let name = summary.title
        return VStack(alignment: .leading, spacing: 12) {
            if mine.isEmpty {
                (Text("\(name) doesn't run any automations. ").foregroundStyle(Color.dsFg) + Text("When it acts on its own is set in Automations. You can just ask \(name): “every morning at 8, …”").foregroundStyle(Color.dsFg2))
                    .font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
            } else {
                (Text("\(name) runs \(mine.count) automation\(mine.count == 1 ? "" : "s"). ").fontWeight(.semibold).foregroundStyle(Color.dsFg) + Text("When they run is set in Automations, not here. You can also just ask \(name).").foregroundStyle(Color.dsFg2))
                    .font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
                VStack(spacing: 6) {
                    ForEach(mine) { a in
                        Button { NotificationCenter.default.post(name: .selectItem, object: SidebarItem.automation(a.id).raw) } label: {
                            HStack(spacing: 10) {
                                Text(a.name).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                                Spacer(minLength: 8)
                                Text(a.enabled ? a.label : "Paused · \(a.label)").font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                            }
                            .padding(.horizontal, 12).padding(.vertical, 9)
                            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            HStack(spacing: 16) {
                if !mine.isEmpty {
                    Button("Open Automations ›") { NotificationCenter.default.post(name: .selectItem, object: SidebarItem.automations(summary.ref.id).raw) }
                }
                Button(mine.isEmpty ? "Ask \(name) for one" : "Ask for another") { askInChat("Every morning at 8, ") }
                    .accessibilityLabel(mine.isEmpty ? "Ask \(name) for an automation" : "Ask \(name) for another automation")
            }
            .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsLink)
        }
        .padding(.horizontal, 18).padding(.vertical, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.dsSide, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    /// One tool (or app) and whether it may use it: Off · Asks · Allowed (design 2c), in place of one approval mode.
    private struct ToolChoice { let title: String; let detail: String; let tools: [String]; let apple: String? }

    private static let toolChoices: [ToolChoice] = [
        .init(title: "Search and read the web", detail: "", tools: ["web_search", "web_fetch"], apple: nil),
        .init(title: "Remember things", detail: "remember, recall, forget", tools: ["memory"], apple: nil),
        .init(title: "Send messages", detail: "to you, and to people it knows", tools: ["send_message"], apple: nil),
        .init(title: "Make its own automations", detail: "times and events, run as itself", tools: ["schedule"], apple: nil),
        .init(title: "Keep files", detail: "what you send it, to read later", tools: ["files"], apple: nil),
        .init(title: "Reminders", detail: "read, add, tick", tools: [], apple: "reminders"),
        .init(title: "Calendar", detail: "events and free time", tools: [], apple: "calendar"),
        .init(title: "Contacts", detail: "look people up", tools: [], apple: "contacts"),
        .init(title: "Notes", detail: "search, read, write", tools: [], apple: "notes"),
        .init(title: "Music", detail: "play and control", tools: [], apple: "music"),
    ]

    private var toolsGroup: some View {
        SetupGroup("What it can use", footer: "For each tool, whether it asks you first. Mac apps are served by Piopio while it's open; macOS asks once per app.", card: true) {
            ForEach(Self.toolChoices, id: \.title) { c in
                SetupRow(c.title, subtitle: c.detail.isEmpty ? nil : c.detail) {
                    NeutralSegmented(selection: Binding(get: { level(c) }, set: { setLevel(c, $0) }), options: [("off", "Off"), ("asks", "Asks"), ("allowed", "Allowed")])
                        .frame(width: 210)
                }
            }
            SetupRow("Shortcuts", subtitle: "Names it may run, comma-separated") {
                TextField("Log water, Morning routine", text: Binding(get: { def?.tools.shortcuts?.joined(separator: ", ") ?? "" }, set: { v in
                    let names = v.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                    def?.tools.shortcuts = names.isEmpty ? nil : names
                }))
                .textFieldStyle(.roundedBorder).frame(width: 260)
            }
            browserRows
            computerRows
        }
    }

    // MARK: Projects

    /// Projects it can ask Piopio about (docs/spec/65, docs/design/agent-projects, B): one line each, who can ask in a sheet.
    private var projectsGroup: some View {
        let mine = def?.projects ?? []
        let addable = engine.projects.filter { p in !mine.contains { $0.project == p.id } }
        return SetupGroup("Projects", trailing: "\(summary.title) can ask Piopio about these", footer: "Piopio answers there in Read only, or changes files in a worktree of its own. When someone else asks, it works only on that project's files: none of your apps, sign-ins or secrets.", card: true) {
            if mine.isEmpty {
                SetupRow("No projects yet", subtitle: "\(summary.title) can't see any of your code until you add one here.") {
                    if addable.isEmpty {
                        Text("No projects in Piopio yet").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    } else {
                        Menu("Add Project…") { ForEach(addable) { p in Button(p.name) { addProject(p.id) } } }
                            .menuStyle(.borderlessButton).fixedSize().font(.system(size: 13)).foregroundStyle(Color.dsLink)
                    }
                }
            }
            ForEach(mine) { p in
                SetupRow(projectName(p.project), subtitle: projectLine(p)) {
                    Button("Who Can Ask…") { askingFor = p.project }.buttonStyle(PillStyle(kind: .outline, compact: true))
                        .accessibilityLabel("Who can ask Piopio about \(projectName(p.project))")
                }
            }
            if !mine.isEmpty, !addable.isEmpty {
                Menu("+ Add a project") { ForEach(addable) { p in Button(p.name) { addProject(p.id) } } }
                    .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().font(.system(size: 13)).foregroundStyle(Color.dsLink)
                    .padding(.horizontal, 14).frame(height: 40, alignment: .leading)
            }
        }
    }

    private func projectName(_ id: String) -> String { engine.projects.first { $0.id == id }?.name ?? "A project no longer in Piopio" }

    /// Contacts and the channels it answers in, who may be let in: (id in the definition, name).
    private var projectPeople: [(id: String, name: String, place: Bool)] {
        let contacts = (def?.contacts ?? []).filter { $0.role != "owner" && !$0.name.isEmpty }.map { (id: $0.id, name: $0.name, place: false) }
        let places = (engine.channels[summary.ref.id]?.channel(.slack)?.places ?? []).map { (id: "place:slack_\($0.id)", name: $0.name, place: true) }
        return contacts + places
    }

    /// "Questions. You, Marta and #shop can ask · $3.20 of $20 this month", or "Changes. You and Marta can ask for changes,
    /// #shop questions · …"
    private func projectLine(_ p: AgentDef.Project) -> String {
        let join = { (names: [String]) in ListFormatter.localizedString(byJoining: names).replacingOccurrences(of: ", and ", with: " and ") }
        let named = { (level: String) in (p.others ?? []).filter { $0.level == level }.compactMap { o in projectPeople.first { $0.id == o.who }?.name } }
        let (asks, change) = (named("questions"), named("changes"))
        let who: String
        if p.level != "changes" {
            who = asks.isEmpty ? "Only you can ask" : "You, " + join(asks) + " can ask"
        } else {
            who = (change.isEmpty ? "Only you can ask for changes" : "You and " + join(change) + " can ask for changes") + (asks.isEmpty ? "" : ", \(join(asks)) questions")
        }
        let spent = loaded?.projectSpend?[p.project] ?? 0
        return "\(p.level == "changes" ? "Changes" : "Questions"). \(who) · \(MainSidebar.money(spent)) of $\(Int(p.budgetUsd ?? 20)) this month"
    }

    private func addProject(_ id: String) {
        def?.projects = (def?.projects ?? []) + [.init(project: id, level: "questions")]
    }

    private func projectBinding(_ id: String) -> Binding<AgentDef.Project> {
        Binding(get: { def?.projects?.first { $0.project == id } ?? .init(project: id, level: "questions") }, set: { new in
            if let i = def?.projects?.firstIndex(where: { $0.project == id }) { def?.projects?[i] = new }
        })
    }

    /// Apps on your Mac (docs/spec/23 U4): Off hides them; Asks asks you before it sees or uses any app; Allowed runs
    /// the apps listed at their level. Only while you're at the Mac: a locked Mac makes it wait in Needs you.
    @ViewBuilder private var computerRows: some View {
        SetupRow("Apps on this Mac", subtitle: "Only while you're at the Mac; taking the pointer always asks") {
            NeutralSegmented(selection: Binding(get: { def?.tools.computer?.use ?? "off" }, set: { v in
                if v == "off" { def?.tools.computer = nil } else { def?.tools.computer = .init(use: v, apps: def?.tools.computer?.apps) }
            }), options: [("off", "Off"), ("asks", "Asks"), ("allowed", "Allowed")])
            .frame(width: 210)
        }
        if def?.tools.computer?.use == "allowed" {
            ForEach(def?.tools.computer?.apps ?? []) { app in
                SetupRow(app.name, subtitle: app.level == "see" ? "Looks without asking; acting asks" : "Works in it without asking; risky steps still ask") {
                    Picker("", selection: Binding(get: { app.level }, set: { level in
                        if let i = def?.tools.computer?.apps?.firstIndex(where: { $0.id == app.id }) { def?.tools.computer?.apps?[i].level = level }
                    })) {
                        Text("See").tag("see")
                        Text("Use").tag("use")
                    }
                    .labelsHidden().fixedSize()
                    Button { def?.tools.computer?.apps?.removeAll { $0.id == app.id } } label: { Image(systemName: "minus.circle.fill").foregroundStyle(Color.dsFg3) }
                        .buttonStyle(.plain).help("Remove: it asks again")
                }
            }
            SetupRow("Add an app", subtitle: "From the apps open now") {
                Menu("Add") {
                    ForEach(Self.openApps.filter { app in !(def?.tools.computer?.apps ?? []).contains { $0.id == app.id } }, id: \.id) { app in
                        Button(app.name) { def?.tools.computer?.apps = (def?.tools.computer?.apps ?? []) + [.init(id: app.id, name: app.name, level: "use")] }
                    }
                }
                .fixedSize()
            }
        }
    }

    /// Apps with a Dock icon that are open now, without Piopio.
    private static var openApps: [(id: String, name: String)] {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular && $0.bundleIdentifier != nil && $0.bundleIdentifier != Bundle.main.bundleIdentifier }
            .map { ($0.bundleIdentifier!, $0.localizedName ?? $0.bundleIdentifier!) }
            .sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
    }

    /// Piopio's browser (docs/spec/22 W3): Off hides it; Asks asks you before it clicks or types on a site; Allowed
    /// doesn't ask on the sites listed. It browses with a profile of its own unless you give it yours.
    @ViewBuilder private var browserRows: some View {
        SetupRow("Browser", subtitle: "Read pages; clicking and typing on a site asks you") {
            NeutralSegmented(selection: Binding(get: { def?.tools.browser?.use ?? "off" }, set: { v in
                if v == "off" { def?.tools.browser = nil } else { def?.tools.browser = .init(use: v, sites: def?.tools.browser?.sites, profile: def?.tools.browser?.profile) }
            }), options: [("off", "Off"), ("asks", "Asks"), ("allowed", "Allowed")])
            .frame(width: 210)
        }
        if let browser = def?.tools.browser {
            if browser.use == "allowed" {
                SetupRow("Sites", subtitle: "It clicks and types on these without asking; other sites still ask") {
                    TextField("example.com, shop.example", text: Binding(get: { def?.tools.browser?.sites?.joined(separator: ", ") ?? "" }, set: { v in
                        let sites = v.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
                        def?.tools.browser?.sites = sites.isEmpty ? nil : sites
                    }))
                    .textFieldStyle(.roundedBorder).frame(width: 260)
                }
            }
            SetupRow("Sign-ins", subtitle: browser.profile == "yours" ? "It browses as you, signed in where you are" : "Its own, empty: sign it in with Watch on its page") {
                Picker("", selection: Binding(get: { def?.tools.browser?.profile ?? "own" }, set: { def?.tools.browser?.profile = $0 == "own" ? nil : $0 })) {
                    Text("Its own").tag("own")
                    Text("Yours").tag("yours")
                }
                .labelsHidden().fixedSize()
            }
        }
    }

    /// The rules that make a choice ask first: its tools by name, or `apple_<app>_*`.
    private func rules(_ c: ToolChoice) -> [String] { c.apple.map { ["apple_\($0)_*"] } ?? c.tools }

    private func level(_ c: ToolChoice) -> String {
        guard let def else { return "off" }
        let on = c.apple.map { def.tools.apple?.contains($0) ?? false } ?? c.tools.contains { def.tools.builtin.contains($0) }
        guard on else { return "off" }
        let asks = (def.policies?.requireApproval ?? []).contains { rule in
            rule == "*" || rules(c).contains { rule == $0 || rule.hasPrefix($0 + ":") } || (c.apple.map { rule.hasPrefix("apple_\($0)_") || rule == "apple_*" } ?? false)
        }
        return asks ? "asks" : "allowed"
    }

    private func setLevel(_ c: ToolChoice, _ value: String) {
        guard var d = def else { return }
        if let app = c.apple {
            var apps = (d.tools.apple ?? []).filter { $0 != app }
            if value != "off" { apps.append(app) }
            d.tools.apple = apps.isEmpty ? nil : apps
        } else {
            d.tools.builtin.removeAll { c.tools.contains($0) }
            if value != "off" { d.tools.builtin.append(contentsOf: c.tools) }
        }
        var p = d.policies ?? .init()
        var list = (p.requireApproval ?? []).filter { rule in !rules(c).contains { rule == $0 || rule.hasPrefix($0 + ":") } && !(c.apple.map { rule.hasPrefix("apple_\($0)_") } ?? false) }
        if value == "asks" { list.append(contentsOf: rules(c)) }
        p.requireApproval = list.isEmpty ? nil : list
        d.policies = p
        def = d
    }

    private var channelsGroup: some View {
        AgentChannelsGroup(engine: engine, summary: summary) { askInChat("") }
    }

    /// Connecting a channel, or letting someone in, writes in the definition on its own: this form takes it, and what you
    /// were changing stays. Saving without it would disconnect what was just connected.
    private func takeChannels() async {
        guard def != nil, let got = await engine.agentDefinition(summary.ref), let saved = AgentDef(got.definition) else { return }
        func merge(_ form: AgentDef?) -> AgentDef? {
            guard var form else { return nil }
            form.channels = saved.channels
            for c in saved.contacts {
                if let i = form.contacts.firstIndex(where: { $0.id == c.id }) {
                    form.contacts[i].channels = c.channels
                    form.contacts[i].preferred = c.preferred
                } else if original?.contacts.contains(where: { $0.id == c.id }) != true { form.contacts.append(c) }
            }
            return form
        }
        let now = merge(def), then = merge(original)
        original = then
        def = now
        loaded = got
    }

    // MARK: Groups

    /// Who it is: name and icon, its one line, its instructions, its model, and what it remembers.
    private var whoGroup: some View {
        SetupGroup("Who it is", card: true) {
            SetupRow("Name") {
                HStack(spacing: 6) {
                    AvatarPicker(avatar: optional(\.avatar))
                    TextField("Name", text: bind(\.name)).textFieldStyle(.roundedBorder).frame(width: 220)
                }
            }
            SetupRow("What it's for", subtitle: "Shown under its name") {
                TextField("Watches Acme, Brightly and Northwind", text: optional(\.description)).textFieldStyle(.roundedBorder).frame(width: 300)
            }
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Instructions").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    Spacer()
                    Text("Markdown · \(instructions.count / 4) tokens").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                }
                TextEditor(text: $instructions)
                    .font(.system(size: 13)).lineSpacing(3)
                    .scrollContentBackground(.hidden)
                    .frame(minHeight: 140)
                    .padding(.horizontal, -5)
                    .background(instructions != originalInstructions ? Color(nsColor: DS.addbg).opacity(0.5) : .clear)
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
            SetupRow("Model") {
                Button { pickingModel = true } label: {
                    HStack(spacing: 4) {
                        Text(engine.model(modelRef(def?.models.default)).map(ModelChip.short) ?? def?.models.default ?? "Choose…")
                        Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
                    }
                }
                .buttonStyle(ChipStyle())
            }
            SetupRow("Thinking") {
                Picker("", selection: Binding(get: { def?.thinking ?? "off" }, set: { def?.thinking = $0 == "off" ? nil : $0 })) {
                    ForEach(["off", "low", "medium", "high"], id: \.self) { Text($0.capitalized).tag($0) }
                }
                .labelsHidden().fixedSize()
            }
            SetupLink("Memory", value: learned.map { $0 == 0 ? "Nothing learned yet" : "\($0) thing\($0 == 1 ? "" : "s") learned" } ?? "…") { showingMemory = true }
            // Its learning switch lives on the agent (spec 45 SR1); Settings › Memory only lists it.
            if def?.tools.builtin.contains("memory") == true {
                SetupRow("Learns facts by itself", subtitle: ownMemory ? "What it learns shows in its conversation, with Undo" : "Its MCP memory decides what it keeps") {
                    Toggle("", isOn: learns).toggleStyle(.switch).labelsHidden().controlSize(.small).disabled(!ownMemory)
                }
            }
            if def?.tools.builtin.contains("files") == true {
                // With no files there's nothing to open: it only says how they get there.
                if fileCount == 0 {
                    SetupRow("Files", subtitle: "Send them in its chat") { Text("No files yet").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                } else {
                    SetupLink("Files", value: fileCount.map { "\($0) file\($0 == 1 ? "" : "s")" } ?? "…") { showingFiles = true }
                }
            }
        }
    }

    private var peopleGroup: some View {
        SetupGroup("People it talks to", footer: "When someone new writes to \(summary.title) on Slack, Piopio asks you. Contacts only see their own conversation, and \(summary.title) can tell them what's in its shared memory. They can't use your apps, your files or your other agents.", card: true) {
            ForEach(Array((def?.contacts ?? []).enumerated()), id: \.offset) { i, _ in
                HStack(spacing: 6) {
                    TextField("Name", text: contactBinding(i, \.name)).textFieldStyle(.roundedBorder).frame(width: 140)
                    Picker("", selection: contactBinding(i, \.role)) {
                        Text("Owner").tag("owner")
                        Text("Contact").tag("contact")
                    }
                    .labelsHidden().frame(width: 100)
                    TextField("About them", text: Binding(get: { def?.contacts[safe: i]?.notes ?? "" }, set: { def?.contacts[i].notes = $0.isEmpty ? nil : $0 })).textFieldStyle(.roundedBorder)
                    TextField("id", text: contactBinding(i, \.id)).textFieldStyle(.roundedBorder).frame(width: 80).font(.system(size: 12, design: .monospaced))
                    Button { def?.contacts.remove(at: i) } label: { Image(systemName: "minus.circle") }.buttonStyle(.plain).foregroundStyle(Color.dsFg3)
                }
                .padding(.horizontal, 14).padding(.vertical, 8)
            }
            Button("+ Add a person") {
                let n = (def?.contacts.count ?? 0) + 1
                def?.contacts.append(.init(id: "contact\(n)", name: "", role: "contact"))
            }
            .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsLink)
            .padding(.horizontal, 14).frame(height: 40, alignment: .leading)
            ForEach(engine.agents.filter { $0.ref.id != summary.ref.id }, id: \.ref.id) { other in
                SetupRow(other.title, subtitle: "Another agent") {
                    HStack(spacing: 12) {
                        Toggle("Can ask it", isOn: Binding(get: { def?.tools.agents?.contains(other.ref.id) ?? false }, set: { on in
                            var list = (def?.tools.agents ?? []).filter { $0 != other.ref.id }
                            if on { list.append(other.ref.id) }
                            def?.tools.agents = list.isEmpty ? nil : list
                        }))
                        Toggle("Accepts it", isOn: Binding(get: { def?.acceptFrom.map { $0.contains(other.ref.id) } ?? true }, set: { on in
                            let others = engine.agents.filter { $0.ref.id != summary.ref.id }.map(\.ref.id)
                            var list = def?.acceptFrom ?? others
                            list.removeAll { $0 == other.ref.id }
                            if on { list.append(other.ref.id) }
                            def?.acceptFrom = Set(list) == Set(others) ? nil : list
                        }))
                        Toggle("Shares memory", isOn: Binding(get: { def?.shareMemory?[other.ref.id]?.contains("shared") ?? false }, set: { on in
                            var share = def?.shareMemory ?? [:]
                            share[other.ref.id] = on ? ["shared"] : nil
                            def?.shareMemory = share.isEmpty ? nil : share
                        }))
                    }
                    .toggleStyle(.checkbox).font(.system(size: 12))
                }
            }
        }
    }

    private var limitsGroup: some View {
        SetupGroup("Limits", card: true) {
            SetupRow("Quiet hours", subtitle: "Messages wait until they end; urgent ones don't") {
                TextField("22:30-07:30", text: policy(\.quietHours)).textFieldStyle(.roundedBorder).frame(width: 110)
            }
            SetupRow("Time zone", subtitle: def?.timezone == nil ? "From this Mac" : nil) {
                TextField(TimeZone.current.identifier, text: Binding(get: { def?.timezone ?? "" }, set: { def?.timezone = $0.isEmpty ? nil : $0 }))
                    .textFieldStyle(.roundedBorder).frame(width: 180)
            }
            SetupRow("Monthly budget", subtitle: "It pauses itself when it's used up\(summary.agent?.status.map { " · \(MainSidebar.money($0.spendUsd)) spent this month" } ?? "")") {
                TextField("15", text: Binding(get: { def?.policies?.budgetUsdPerMonth.map { String(format: "%g", $0) } ?? "" }, set: { v in var p = def?.policies ?? .init(); p.budgetUsdPerMonth = Double(v); def?.policies = p }))
                    .textFieldStyle(.roundedBorder).frame(width: 70)
            }
            SetupRow("Messages a day", subtitle: "In all, and to each person") {
                HStack(spacing: 6) {
                    TextField("20", text: Binding(get: { def?.policies?.maxOutboundPerDay.map(String.init) ?? "" }, set: { v in var p = def?.policies ?? .init(); p.maxOutboundPerDay = Int(v); def?.policies = p }))
                        .textFieldStyle(.roundedBorder).frame(width: 60)
                    TextField("5", text: Binding(get: { def?.policies?.maxOutboundPerContactPerDay.map(String.init) ?? "" }, set: { v in var p = def?.policies ?? .init(); p.maxOutboundPerContactPerDay = Int(v); def?.policies = p }))
                        .textFieldStyle(.roundedBorder).frame(width: 60)
                }
            }
            SetupRow("Urgent messages", subtitle: "Go out during quiet hours") {
                Toggle("", isOn: Binding(get: { def?.policies?.urgentBypassesQuiet ?? false }, set: { v in var p = def?.policies ?? .init(); p.urgentBypassesQuiet = v ? true : nil; def?.policies = p }))
                    .toggleStyle(.switch).labelsHidden().controlSize(.small)
            }
            SetupRow("Unknown senders") {
                Picker("", selection: Binding(get: { def?.policies?.unknownSenders ?? unsetSenders }, set: { v in var p = def?.policies ?? .init(); p.unknownSenders = v; def?.policies = p })) {
                    Text("Ignore").tag("ignore")
                    Text("Canned reply").tag("reply_canned")
                    Text("Ask me").tag("ask_owner")
                }
                .labelsHidden().fixedSize()
            }
        }
    }

    /// What happens when nobody chose: Slack says who someone is, so it asks you; the others don't, so it ignores them.
    private var unsetSenders: String { engine.channels[summary.ref.id]?.channel(.slack)?.connected == true ? "ask_owner" : "ignore" }

    private var historyGroup: some View {
        SetupGroup("History", trailing: loaded?.folder, card: true) {
            ForEach(loaded?.history ?? [], id: \.self) { c in
                HStack {
                    Text(c.message).font(.system(size: 13))
                    Spacer()
                    Text("\(String(c.commit.prefix(7))) · \(BuildSessionView.relative(c.at))").font(.system(size: 11, design: .monospaced)).foregroundStyle(Color.dsFg3)
                }
                .padding(.horizontal, 14).frame(height: 36)
            }
        }
    }

    // MARK: Bindings

    private func bind(_ path: WritableKeyPath<AgentDef, String>) -> Binding<String> {
        Binding(get: { def?[keyPath: path] ?? "" }, set: { def?[keyPath: path] = $0 })
    }

    private func optional(_ path: WritableKeyPath<AgentDef, String?>) -> Binding<String> {
        Binding(get: { def?[keyPath: path] ?? "" }, set: { def?[keyPath: path] = $0.isEmpty ? nil : $0 })
    }

    private func policy(_ path: WritableKeyPath<AgentDef.Policies, String?>) -> Binding<String> {
        Binding(get: { def?.policies?[keyPath: path] ?? "" }, set: { v in var p = def?.policies ?? .init(); p[keyPath: path] = v.isEmpty ? nil : v; def?.policies = p })
    }

    private func contactBinding(_ i: Int, _ path: WritableKeyPath<AgentDef.Contact, String>) -> Binding<String> {
        Binding(get: { def?.contacts[safe: i]?[keyPath: path] ?? "" }, set: { def?.contacts[i][keyPath: path] = $0 })
    }

    private func scheduleBinding(_ i: Int, _ path: WritableKeyPath<AgentDef.Schedule, String>) -> Binding<String> {
        Binding(get: { def?.schedules?[safe: i]?[keyPath: path] ?? "" }, set: { def?.schedules?[i][keyPath: path] = $0 })
    }

    // MARK: Load and save

    private func load() async {
        guard let got = await engine.agentDefinition(summary.ref) else { return }
        loaded = got
        def = AgentDef(got.definition)
        original = def
        instructions = got.instructions
        originalInstructions = got.instructions
        raw = rawText(def) .isEmpty ? (String(data: (try? JSONEncoder.sorted.encode(got.definition)) ?? Data(), encoding: .utf8) ?? "") : rawText(def)
        errors = got.errors
        if def == nil { editingJSON = true }
    }

    /// The form saves itself once changes settle: a switch at once, typing after a pause.
    private func scheduleSave() {
        autosave?.cancel()
        guard !editingJSON, def != nil, dirty else { autosave = nil; return }
        autosave = Task {
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled else { return }
            autosave = nil
            if saving { scheduleSave() } else if dirty { save() }
        }
    }

    private func save() {
        let json: JSONValue
        if editingJSON {
            guard let data = raw.data(using: .utf8), let value = try? JSONDecoder().decode(JSONValue.self, from: data) else {
                errors = [DefinitionError(path: "/", message: "This isn't valid JSON.")]
                return
            }
            json = value
        } else {
            guard let def else { return }
            json = def.json
        }
        saving = true
        let sent = (def: def, instructions: instructions, file: editingJSON)
        Task {
            defer { saving = false }
            do {
                let result = try await engine.saveAgent(summary.ref, definition: json, instructions: sent.instructions, message: "")
                errors = result.errors
                guard result.errors.isEmpty else { return }
                if sent.file { await load(); return }
                // What was sent is saved; what was typed meanwhile stays and saves next (a reload would drop it).
                original = sent.def
                originalInstructions = sent.instructions
                if let got = await engine.agentDefinition(summary.ref) { loaded = got }
                if dirty { scheduleSave() }
            } catch {
                errors = [DefinitionError(path: "/", message: (error as? EngineError)?.message ?? String(describing: error))]
            }
        }
    }

    private func rawText(_ def: AgentDef?) -> String {
        guard let def, let data = try? JSONEncoder.pretty.encode(def) else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }

    private func parse(_ text: String) -> AgentDef? {
        guard let data = text.data(using: .utf8), let value = try? JSONDecoder().decode(JSONValue.self, from: data) else { return nil }
        return AgentDef(value)
    }
}

/// A System Settings-like group: a title, then rows in one card with inset dividers.
struct SetupGroup<Content: View>: View {
    let title: String
    var trailing: String?
    var footer: String?
    /// A white card with a hairline border (the agents and automations handoff), not hairlines above and below.
    var card = false
    @ViewBuilder var content: Content

    init(_ title: String, trailing: String? = nil, footer: String? = nil, card: Bool = false, @ViewBuilder content: () -> Content) {
        self.title = title
        self.trailing = trailing
        self.footer = footer
        self.card = card
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            // An empty title: only its rows.
            if !title.isEmpty {
                HStack {
                    Text(title).font(.system(size: 13, weight: .semibold))
                    Spacer()
                    if let trailing { Text(trailing).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.middle) }
                }
            }
            VStack(alignment: .leading, spacing: 0) {
                Group(subviews: content) { rows in
                    ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                        if i > 0 { Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.leading, 14) }
                        row
                    }
                }
            }
            .modifier(GroupChrome(card: card))
            if let footer { Text(footer).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
        }
    }
}

/// A group's rows: in a white card, or between hairlines (Settings).
private struct GroupChrome: ViewModifier {
    let card: Bool
    func body(content: Content) -> some View {
        if card {
            content
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color.dsLine))
        } else {
            content.settingsRows()
        }
    }
}

/// One row of a group: a title (and subtitle) on the left, the control on the right.
struct SetupRow<Control: View>: View {
    let title: String
    var subtitle: String?
    @ViewBuilder var control: Control

    init(_ title: String, subtitle: String? = nil, @ViewBuilder control: () -> Control) {
        self.title = title
        self.subtitle = subtitle
        self.control = control()
    }

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.system(size: 13))
                if let subtitle { Text(subtitle).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
            Spacer(minLength: 8)
            control
        }
        .padding(.horizontal, 14)
        .frame(minHeight: subtitle == nil ? 40 : 48)
    }
}

/// Who can ask Piopio about one of an agent's projects (docs/spec/65 PA1, PA5, PA13, PA18; docs/design/agent-projects,
/// B and Changes.html): what Piopio may do there, yours and the most anyone else gets; each contact and each channel it
/// answers in at Off, Questions or Changes, off until you choose; whether a finished change opens its draft pull request
/// without asking; and the month's limit. Changes go into the definition, which saves itself.
struct ProjectAccessSheet: View {
    let agent: String
    let project: String
    let people: [(id: String, name: String, place: Bool)]
    let spent: Double
    @Binding var entry: AgentDef.Project
    let remove: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var removing = false

    private static let limits: [Double] = [5, 10, 20, 50, 100]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "folder").font(.system(size: 14)).foregroundStyle(Color.dsFg2)
                    .frame(width: 30, height: 30).background(Color.dsFg2.opacity(0.1), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Who can ask Piopio about \(project)").font(.system(size: 16, weight: .semibold))
                    Text(changes ? "Through \(agent). A change is made in a worktree of its own, and ends in a draft pull request." : "Through \(agent). Piopio answers in Read only, from \(project)'s files.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, 22).padding(.top, 20).padding(.bottom, 14)
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    SetupGroup("", card: true) {
                        line("What Piopio may do here", "For you, and the most anyone else can get") {
                            NeutralSegmented(selection: projectLevel, options: [("questions", "Questions"), ("changes", "Changes")]).fixedSize()
                        }
                    }
                    SetupGroup("", card: true) {
                        line("You", "In Piopio and in your private messages") { Text(changes ? "Changes" : "Questions").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                        ForEach(people, id: \.id) { p in
                            line(p.name, p.place ? "Everyone in it reads the answers, guests included" : "In their private messages, and when they mention \(agent) in a channel") {
                                NeutralSegmented(selection: level(p.id), options: changes ? [("off", "Off"), ("questions", "Questions"), ("changes", "Changes")] : [("off", "Off"), ("questions", "Questions")])
                                    .fixedSize().accessibilityLabel("What \(p.name) can ask for")
                            }
                        }
                        if people.isEmpty {
                            line("Nobody else yet", "Add people in People it talks to, or let \(agent) answer in a Slack channel.") { EmptyView() }
                        }
                    }
                    Label(changes ? "Their conversations can't use your apps or sign-ins, read files like .env, or reach sites the project doesn't allow. Their commands run in the sandbox." : "Their conversations can't use your apps, your sign-ins or files outside \(project), and don't read files like .env.", systemImage: "lock")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 2)
                    SetupGroup("", card: true) {
                        if changes {
                            line("Open draft pull requests without asking", "Off: a finished change waits for your yes on Home. A draft on a new branch is easy to close.") {
                                Toggle("", isOn: Binding(get: { entry.draftPrs ?? false }, set: { entry.draftPrs = $0 ? true : nil })).toggleStyle(.switch).controlSize(.small).labelsHidden()
                                    .accessibilityLabel("Open draft pull requests without asking")
                            }
                        }
                        line("Monthly limit", "What \(agent)'s requests here may spend. \(MainSidebar.money(spent)) so far") {
                            Picker("", selection: Binding(get: { entry.budgetUsd ?? 20 }, set: { entry.budgetUsd = $0 == 20 ? nil : $0 })) {
                                ForEach(Self.limits, id: \.self) { Text("$\(Int($0))").tag($0) }
                                if let own = entry.budgetUsd, !Self.limits.contains(own) { Text(MainSidebar.money(own)).tag(own) }
                            }
                            .labelsHidden().fixedSize()
                        }
                    }
                    .padding(.top, 6)
                }
                .padding(.horizontal, 22).padding(.vertical, 1)
            }
            .frame(maxHeight: 420).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Remove \(project)…") { removing = true }.buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsLink)
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 22).padding(.vertical, 14)
        }
        .frame(width: 540)
        .background(Color.dsWin)
        .confirmationDialog("Remove \(project) from \(agent)'s projects?", isPresented: $removing, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { remove() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("\(agent) can't ask Piopio about \(project) any more. What it asked there stays in \(project)'s list.")
        }
    }

    private var changes: Bool { entry.level == "changes" }

    /// The project's level. Down to Questions, nobody keeps Changes there, nor the switch that only changes have.
    private var projectLevel: Binding<String> {
        Binding(get: { entry.level }, set: { level in
            entry.level = level
            guard level == "questions" else { return }
            entry.others = entry.others?.map { .init(who: $0.who, level: "questions") }
            entry.draftPrs = nil
        })
    }

    /// One person's or channel's level: off (not in `others`), questions or changes.
    private func level(_ who: String) -> Binding<String> {
        Binding(get: { entry.others?.first { $0.who == who }?.level ?? "off" }, set: { level in
            var others = entry.others ?? []
            if let i = others.firstIndex(where: { $0.who == who }) {
                if level == "off" { others.remove(at: i) } else { others[i].level = level }
            } else if level != "off" { others.append(.init(who: who, level: level)) }
            entry.others = others.isEmpty ? nil : others
        })
    }

    private func line<Control: View>(_ name: String, _ detail: String, @ViewBuilder control: () -> Control) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(.system(size: 13))
                Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            control()
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48)
    }
}

/// A setup row that opens something: the whole row is the button.
struct SetupLink: View {
    let title: String
    let value: String
    let open: () -> Void

    init(_ title: String, value: String, open: @escaping () -> Void) {
        self.title = title
        self.value = value
        self.open = open
    }

    var body: some View {
        Button(action: open) {
            SetupRow(title) {
                HStack(spacing: 8) {
                    Text(value).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle())
    }
}

/// "0 7 * * *" → "Every day at 7:00" (the common shapes; the cron itself otherwise).
enum CronText {
    static func describe(_ cron: String) -> String {
        let f = cron.split(separator: " ").map(String.init)
        guard f.count == 5, let m = Int(f[0]), let h = Int(f[1]), f[2] == "*", f[3] == "*" else { return cron }
        let time = String(format: "%d:%02d", h, m)
        switch f[4] {
        case "*": return "Every day at \(time)"
        case "1-5": return "Weekdays at \(time)"
        case "0,6", "6,0": return "Weekends at \(time)"
        default:
            let names = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"]
            if let d = Int(f[4]), names.indices.contains(d) { return "\(names[d]) at \(time)" }
            return cron
        }
    }

    /// "every day 7:00" for the agent header.
    static func short(_ cron: String) -> String {
        let text = describe(cron)
        return text == cron ? cron : text.replacingOccurrences(of: " at ", with: " ").lowercased()
    }
}

extension JSONEncoder {
    static var pretty: JSONEncoder {
        let e = JSONEncoder()
        e.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return e
    }
}

extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
