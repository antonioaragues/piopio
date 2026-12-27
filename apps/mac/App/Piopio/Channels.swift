import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// Where you reach an agent besides Piopio (docs/spec/63, docs/design/channels): Setup's rows, the sheet that connects
// Slack, what its shared memory holds, and the card in its chat when a channel stops working.

extension AgentChannels {
    func channel(_ id: ChannelKind) -> ChannelStatus? { channels.first { $0.id == id } }
    /// The first that stopped working.
    var broken: ChannelStatus? { channels.first { $0.connected && $0.broken != nil } }
    /// "Piopio, Telegram, Slack": where you reach it now.
    var places: String { (["Piopio"] + channels.filter { $0.connected && $0.paired && $0.broken == nil }.map(\.name)).joined(separator: ", ") }
}

extension AgentChannels.Preferred {
    var title: String {
        switch self {
        case .inapp: "Piopio"
        case .telegram: "Telegram"
        case .slack: "Slack"
        }
    }
}

private func words(_ error: any Error) -> String { (error as? EngineError)?.message ?? error.localizedDescription }

/// A channel's icon in its tile. Generic symbols: the services' own logos aren't ours to draw.
struct ChannelTile: View {
    /// In Setup, green says it answers there and red that it stopped (docs/design/channels/Connected.html, A).
    enum Look { case plain, on, stopped, warns }
    let symbol: String
    let look: Look

    init(_ symbol: String, _ look: Look = .plain) { self.symbol = symbol; self.look = look }
    init(_ kind: ChannelKind, _ look: Look = .plain) { self.init(kind == .slack ? "number" : "paperplane", look) }

    private var ink: Color {
        switch look {
        case .plain: .dsFg2
        case .on: .dsGreen
        case .stopped: .dsRed
        case .warns: .dsWarn
        }
    }

    private var fill: Color {
        switch look {
        case .plain, .warns: .dsChip
        case .on: Color(nsColor: DS.addbg)
        case .stopped: Color(nsColor: DS.delbg)
        }
    }

    var body: some View {
        Image(systemName: look == .warns || look == .stopped ? "exclamationmark.triangle" : symbol)
            .font(.system(size: 13, weight: .medium)).foregroundStyle(ink)
            .frame(width: 30, height: 30)
            .background(fill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityHidden(true)
    }
}

// MARK: - Setup

/// Setup › Where you reach it: each channel, how it is, and what you can change of it.
struct AgentChannelsGroup: View {
    let engine: EngineController
    let summary: SessionSummary
    /// Telegram is connected by pasting its key in the chat.
    let openChat: () -> Void
    @State private var connecting = false
    @State private var managing = false
    @State private var updating = false
    @State private var disconnecting: ChannelStatus?
    @State private var problem: String?

    private var agent: String { summary.ref.id }
    private var info: AgentChannels? { engine.channels[agent] }

    var body: some View {
        SetupGroup("Where you reach it", card: true) {
            row(ChannelTile("bird", .on), "Piopio", "Its chat here, and notifications") { works("Always") }
            telegram
            slack
            if let info, info.channels.contains(where: { $0.connected && $0.paired }) { preferred(info) }
        }
        .task(id: summary.updatedAt) { await engine.loadChannels(agent) }
        .sheet(isPresented: $connecting) { ConnectSlackSheet(engine: engine, summary: summary) }
        .sheet(isPresented: $managing) { ChannelPlacesSheet(engine: engine, summary: summary) }
        .onAppear {
            // PIOPIO_DEMO_PLACES=1 (captures): the channels it answers in.
            if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_PLACES"] != nil { managing = true }
        }
        .confirmationDialog("Disconnect \(disconnecting?.name ?? "")?", isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } }), titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) {
                if let c = disconnecting { change("channels.disconnect", ChannelsDisconnectParams(agent: agent, channel: c.id)) }
                disconnecting = nil
            }
            Button("Cancel", role: .cancel) { disconnecting = nil }
        } message: {
            Text("\(summary.title) stops answering there, and Piopio forgets its keys. Its \(disconnecting?.id == .slack ? "app stays in Slack" : "bot stays in Telegram") until you remove it there.")
        }
        .alert("That didn't change", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK") { problem = nil }
        } message: { Text(problem ?? "") }
    }

    @ViewBuilder private var telegram: some View {
        let c = info?.channel(.telegram)
        if let c, c.connected {
            row(ChannelTile(.telegram, look(c)), "Telegram", c.broken.map(Self.stopped) ?? (c.paired ? "Messages reach you there too" : "Open the link in its chat to finish"), warns: c.broken != nil) {
                if c.broken == nil, c.paired { works("Connected") }
                quiet("Disconnect…") { disconnecting = c }
            }
            refused(c)
        } else {
            row(ChannelTile(.telegram), "Telegram", "Make a bot with @BotFather, then paste its token in this agent's chat") { connect(openChat) }
        }
    }

    @ViewBuilder private var slack: some View {
        let c = info?.channel(.slack)
        let workspaces = info?.workspaces ?? []
        if info?.noSlack == true {
            row(ChannelTile(.slack), "Slack", "Your cloud needs an update for this. Click Update in Settings › Cloud.") { value("Not yet") }
        } else if let c, c.connected {
            let there = c.paired && c.broken == nil
            row(ChannelTile(.slack, look(c)), "Slack", c.broken.map(Self.stopped) ?? (!c.paired ? "It doesn't know which account is yours yet" : c.place == nil ? "In your workspace" : "\(summary.title) in"), place: there ? c.place : nil, warns: c.broken != nil) {
                if c.broken != nil {
                    Button("Reconnect") { connecting = true }.buttonStyle(PillStyle(kind: .outline, compact: true))
                } else if c.paired { works("Connected") } else { link("Finish…") { connecting = true } }
                quiet("Disconnect…") { disconnecting = c }
            }
            if c.paired, c.broken == nil {
                places(c)
                sub("Approve from Slack", "Allow or deny there what \(summary.title) asks you. Anyone who gets into your Slack account could too.") {
                    Toggle("Approve from Slack", isOn: Binding(get: { c.approve }, set: { change("channels.approve", ChannelsApproveParams(agent: agent, channel: .slack, on: $0)) }))
                        .toggleStyle(.switch).labelsHidden().controlSize(.small)
                }
            }
            refused(c)
        } else if let waiting = info?.waiting {
            row(ChannelTile(.slack), "Slack", "Waiting for an administrator of \(waiting)") { link("Show…") { connecting = true } }
        } else {
            row(ChannelTile(.slack), "Slack", workspaces.count == 1 ? "In" : "In your workspace", place: workspaces.count == 1 ? workspaces[0].workspace : nil) {
                connect { connecting = true }.disabled(info == nil)
            }
        }
        ForEach(workspaces, id: \.team) { w in
            sub(w.as.isEmpty ? "Signed in to \(w.workspace)" : "Signed in as \(w.as)\(workspaces.count > 1 ? " in \(w.workspace)" : "")",
                "So your next agent connects in one click. It can make apps in your name.") {
                quiet("Sign Out") { change("channels.slackSignOut", ChannelsSlackSignOutParams(team: w.team)) }
            }
        }
    }

    /// The channels it answers in when it's mentioned (63 §9.1, docs/design/channels/Places.html, B): one line, and the rest in its sheet.
    @ViewBuilder private func places(_ c: ChannelStatus) -> some View {
        let title = "Channels it answers in"
        if let places = c.places {
            let how = "Mention \(summary.title) in one and Piopio asks you first."
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.system(size: 13))
                    Text("\(Text(verbatim: Self.names(places)).fontWeight(.medium).foregroundStyle(Color.dsFg))\(Text(verbatim: places.isEmpty ? how : ". \(how)"))")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                if places.isEmpty, c.refusedPlaces?.isEmpty ?? true { value("None yet") } else {
                    Button("Manage…") { managing = true }.buttonStyle(PillStyle(kind: .outline, compact: true))
                }
            }
            .padding(.leading, 54).padding(.trailing, 14).padding(.vertical, 8).frame(minHeight: 48)
        } else if let waiting = info?.waiting {
            sub(title, "Waiting for an administrator of \(waiting) to say yes to the new permission") { value("Waiting") }
        } else {
            sub(title, "Slack has to give \(summary.title) one more permission: to see the names of the channels it's in. It still can't read them.") {
                Button(updating ? "Updating…" : "Update in Slack") { update(c) }.buttonStyle(PillStyle(kind: .outline, compact: true)).disabled(updating)
            }
        }
    }

    /// "#pricing, #design-team and 2 more"
    static func names(_ places: [AnswerPlace]) -> String {
        let names = places.map(\.name)
        return names.count <= 4 ? names.joined(separator: ", ") : names.prefix(3).joined(separator: ", ") + " and \(names.count - 3) more"
    }

    /// Its app, made again with the permission it lacks. Without the sign-in that made it, the sheet that connects it.
    private func update(_ c: ChannelStatus) {
        guard let team = c.team, info?.workspaces.contains(where: { $0.team == team }) == true else { connecting = true; return }
        updating = true
        Task {
            defer { updating = false }
            do {
                let made = try await engine.channelCall("channels.slackMake", ChannelsSlackMakeParams(agent: agent, team: team), as: ChannelsSlackMakeResult.self)
                await engine.loadChannels(agent)
                if made.state == .connected, info?.channel(.slack)?.places == nil { problem = "Slack updated \(summary.title)'s app, but didn't give it the new permission. Disconnect it and connect it again." }
            } catch {
                await engine.loadChannels(agent)
                // Its sign-in had ended: the sheet asks for a new one, and connects it with the same app.
                if info?.workspaces.contains(where: { $0.team == team }) == false { connecting = true } else { problem = words(error) }
            }
        }
    }

    /// People you didn't let in: they get no answer until you change your mind.
    private func refused(_ c: ChannelStatus) -> some View {
        ForEach(c.refused, id: \.person) { p in
            sub(p.name, "You didn't let them in, so they get no answer") {
                link("Let In") { change("channels.letIn", ChannelsLetInParams(agent: agent, channel: c.id, person: p.person)) }
            }
        }
    }

    private func preferred(_ info: AgentChannels) -> some View {
        SetupRow("Writes to you first on", subtitle: "For what it does on its own. Answers go back to where you wrote.") {
            Picker("Writes to you first on", selection: Binding(get: { info.preferred }, set: { to in
                guard let channel = ChannelsPreferParams.Channel(rawValue: to.rawValue) else { return }
                change("channels.prefer", ChannelsPreferParams(agent: agent, channel: channel))
            })) {
                Text("Piopio").tag(AgentChannels.Preferred.inapp)
                ForEach(info.channels.filter { $0.connected && $0.paired }) { c in
                    if let to = AgentChannels.Preferred(rawValue: c.id.rawValue) { Text(c.name).tag(to) }
                }
            }
            .labelsHidden().fixedSize()
        }
    }

    private func change(_ method: String, _ params: some Encodable & Sendable) {
        Task {
            do { try await engine.spaceCall(method, params) } catch { problem = words(error) }
            await engine.loadChannels(agent)
        }
    }

    /// "Not working since 9:12: Rita was removed from Kiosko"
    static func stopped(_ b: ChannelStatus.Broken) -> String { "Not working since \(since(b.at)): \(b.why)" }

    static func since(_ iso: String) -> String {
        guard let at = (try? Date(iso, strategy: .iso8601.time(includingFractionalSeconds: true))) ?? (try? Date(iso, strategy: .iso8601)) else { return "a while ago" }
        return at.formatted(date: Calendar.current.isDateInToday(at) ? .omitted : .abbreviated, time: .shortened)
    }

    private func value(_ text: String) -> some View { Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize() }

    private func look(_ c: ChannelStatus) -> ChannelTile.Look { c.broken != nil ? .stopped : c.paired ? .on : .plain }

    /// It answers there: the one green thing of its row, as "Allowed" is in Settings.
    private func works(_ text: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "checkmark.circle.fill").font(.system(size: 13)).accessibilityHidden(true)
            Text(text).font(.system(size: 12, weight: .medium))
        }
        .foregroundStyle(Color.dsGreen).fixedSize()
    }

    private func connect(_ action: @escaping () -> Void) -> some View {
        Button("Connect…", action: action).buttonStyle(PillStyle(kind: .outline, compact: true))
    }

    /// Undoing it, which mustn't stand out more than how it is.
    private func quiet(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(PillStyle(compact: true)).padding(.horizontal, -4)
    }

    private func link(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor).fixedSize()
    }

    private func row<Control: View>(_ tile: ChannelTile, _ title: String, _ subtitle: String, place: String? = nil, warns: Bool = false, @ViewBuilder control: () -> Control) -> some View {
        HStack(spacing: 10) {
            tile
            titles(title, subtitle, place: place, warns: warns)
            Spacer(minLength: 8)
            HStack(spacing: 12) { control() }
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48)
    }

    /// What belongs to the channel above it, lined up with its name.
    private func sub<Control: View>(_ title: String, _ subtitle: String, @ViewBuilder control: () -> Control) -> some View {
        HStack(spacing: 10) {
            titles(title, subtitle)
            Spacer(minLength: 8)
            control()
        }
        .padding(.leading, 54).padding(.trailing, 14).padding(.vertical, 8).frame(minHeight: 48)
    }

    /// `place` ends the subtitle and stands out from it: which workspace.
    private func titles(_ title: String, _ subtitle: String, place: String? = nil, warns: Bool = false) -> some View {
        let there = Text(verbatim: place.map { " \($0)" } ?? "").fontWeight(.medium).foregroundStyle(Color.dsFg)
        return VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.system(size: 13))
            Text("\(Text(verbatim: subtitle))\(there)").font(.system(size: 12)).foregroundStyle(warns ? Color.dsRed : Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// The channels it answers in, and the ones you said no to: read what was said there, stop it, or let it answer.
struct ChannelPlacesSheet: View {
    let engine: EngineController
    let summary: SessionSummary
    @Environment(\.dismiss) private var dismiss
    @State private var people: [AgentPerson] = []
    @State private var stopping: AnswerPlace?
    @State private var error: String?

    private var slack: ChannelStatus? { engine.channels[summary.ref.id]?.channel(.slack) }

    var body: some View {
        let places = slack?.places ?? [], refused = slack?.refusedPlaces ?? []
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                ChannelTile(.slack, .on)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Channels \(summary.title) answers in").font(.system(size: 16, weight: .semibold))
                    Text("\(slack?.place.map { "\($0). " } ?? "")Mention \(summary.title) in one and Piopio asks you first.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, 22).padding(.top, 20).padding(.bottom, 14)
            ScrollView {
                SetupGroup("", card: true) {
                    if places.isEmpty, refused.isEmpty { Text("None yet").font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading) }
                    ForEach(places, id: \.id) { p in
                        let there = people.first { $0.contactId == "place:slack_\(p.id)" }
                        line(p.name, since(p, there)) {
                            if let there { Button("Read It") { read(there) }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor).accessibilityLabel("Read what was said in \(p.name)") }
                            Button("Stop…") { stopping = p }.buttonStyle(PillStyle(compact: true)).padding(.horizontal, -4).accessibilityLabel("Stop answering in \(p.name)")
                        }
                    }
                    ForEach(refused, id: \.id) { p in
                        line(p.name, "Doesn't answer there", grey: true) {
                            Button("Answer There") { answer(p.id, true) }.buttonStyle(PillStyle(compact: true)).padding(.horizontal, -4).accessibilityLabel("Answer in \(p.name)")
                        }
                    }
                }
                .padding(.horizontal, 22).padding(.vertical, 1)
            }
            .frame(maxHeight: 360).fixedSize(horizontal: false, vertical: true)
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).padding(.horizontal, 22).padding(.top, 8) }
            HStack {
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 22).padding(.vertical, 14)
        }
        .frame(width: 540)
        .background(Color.dsWin)
        .task(id: places.map(\.id)) { people = await engine.agentPeople(summary.ref) }
        .confirmationDialog("Stop answering in \(stopping?.name ?? "")?", isPresented: Binding(get: { stopping != nil }, set: { if !$0 { stopping = nil } }), titleVisibility: .visible) {
            Button("Stop") { if let p = stopping { answer(p.id, false) }; stopping = nil }
            Button("Cancel", role: .cancel) { stopping = nil }
        } message: {
            Text("\(summary.title) goes quiet there. What it remembers from it stays, for when you let it answer again.")
        }
    }

    private func line<Control: View>(_ name: String, _ detail: String, grey: Bool = false, @ViewBuilder control: () -> Control) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(.system(size: 13)).foregroundStyle(grey ? Color.dsFg2 : Color.dsFg)
                Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            Spacer(minLength: 8)
            control()
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48)
    }

    /// "Private channel. Since 27 Dec. Last there today at 12:20"
    private func since(_ p: AnswerPlace, _ there: AgentPerson?) -> String {
        let day = Self.date(p.since).map { "Since \($0.formatted(.dateTime.day().month(.abbreviated)))" }
        let last = there?.lastAt.flatMap(Self.date).map { at in
            "Last there \(Calendar.current.isDateInToday(at) ? "today at \(at.formatted(date: .omitted, time: .shortened))" : at.formatted(.dateTime.day().month(.abbreviated)))"
        }
        return [p.private == true ? "Private channel" : nil, day, last].compactMap { $0 }.joined(separator: ". ")
    }

    private static func date(_ iso: String) -> Date? { (try? Date(iso, strategy: .iso8601.time(includingFractionalSeconds: true))) ?? (try? Date(iso, strategy: .iso8601)) }

    private func read(_ there: AgentPerson) {
        dismiss()
        NotificationCenter.default.post(name: .openAgentRun, object: there.conversationId)
    }

    private func answer(_ place: String, _ on: Bool) {
        Task {
            do {
                try await engine.spaceCall("channels.answerIn", ChannelsAnswerInParams(agent: summary.ref.id, channel: .slack, place: place, on: on))
                error = nil
            } catch { self.error = words(error) }
            await engine.loadChannels(summary.ref.id)
        }
    }
}

// MARK: - Connect Slack

/// Connecting an agent to Slack: a line to paste there and the code it gives back, or its two keys by hand. Once you're
/// signed in, the next agent is one click. It ends by asking where the agent writes to you first (CN8).
struct ConnectSlackSheet: View {
    let engine: EngineController
    let summary: SessionSummary
    @Environment(\.dismiss) private var dismiss

    enum Page: String { case paste, hand, next, waiting, done }
    @State private var page: Page?
    @State private var step = 0
    /// The line to paste in Slack.
    @State private var line: String?
    @State private var code = ""
    @State private var bot = ""
    @State private var app = ""
    /// By hand: what you send it in Slack, so it knows which account is yours.
    @State private var pairing: String?
    @State private var workspace: SlackWorkspace?
    @State private var working = false
    @State private var error: String?
    /// Where it wrote first before this.
    @State private var before = AgentChannels.Preferred.inapp
    @State private var prefer = AgentChannels.Preferred.slack

    private var agent: String { summary.ref.id }
    private var name: String { summary.title }
    private var info: AgentChannels? { engine.channels[agent] }
    private var slack: ChannelStatus? { info?.channel(.slack) }
    /// Its code arrived, or an administrator said yes.
    private var ready: Bool { slack.map { $0.connected && $0.paired && $0.broken == nil } ?? false }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: subtitle == nil ? .center : .top, spacing: 12) {
                ChannelTile(.slack)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 16, weight: .semibold))
                    if let subtitle { Text(subtitle).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 22).padding(.top, 20)
            Group {
                switch page {
                case .paste: pasteSteps; note(company)
                case .hand: handSteps; note(company)
                case .next: next
                case .waiting: note("You can close this. When they say yes, Piopio finishes and \(name) writes to you in Slack.")
                case .done: choices
                case nil: ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(.vertical, 24)
                }
            }
            footer
        }
        .frame(width: 540)
        .background(Color.dsWin)
        .task { await start() }
        .onChange(of: ready) { _, now in
            // An app made here ends when its making does (`make`).
            if now, page == .waiting || (page == .hand && step == 3) { finished() }
        }
    }

    private var title: String {
        switch page {
        case .hand: "Set up \(name) on Slack by hand"
        case .waiting: "Waiting for an administrator"
        case .done: "\(name) is on Slack"
        default: "Talk to \(name) on Slack"
        }
    }

    /// None over the list of workspaces, which says it itself.
    private var subtitle: String? {
        switch page {
        case .next where choosing: nil
        case .paste: "Paste one line in Slack and bring back the code it gives you."
        case .hand: "Make its app on Slack's site and paste its two keys."
        case .next: workspace.map { "In \($0.workspace)\($0.as.isEmpty ? "" : ", as \($0.as)")" } ?? "In your workspace"
        case .waiting: "\(info?.waiting ?? workspace?.workspace ?? "Your workspace") reviews new apps. Slack has sent them your request."
        case .done: "It has just written to you there."
        case nil: "In your workspace"
        }
    }

    private var company: String {
        "A company's Slack belongs to the company: its administrators may be able to read what you write there. On Slack's free plan a workspace holds 10 apps, and each agent is one."
    }

    // MARK: Pages

    private var pasteSteps: some View {
        steps {
            SheetStep(1, at: step, "Paste this in any Slack conversation", result: "Copied") {
                field {
                    if let line {
                        Text(line).font(.system(size: 12.5, design: .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                    } else if error == nil {
                        ProgressView().controlSize(.mini)
                        Text("Getting Slack's own tool ready…").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    } else {
                        Text("No line yet").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    }
                    Spacer(minLength: 8)
                    if line == nil, error != nil {
                        Button("Try Again") { askLine() }.buttonStyle(PillStyle(kind: .primary, compact: true))
                    } else {
                        Button("Copy and Open Slack") { copy(line ?? ""); step = 1 }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(line == nil)
                    }
                }
            }
            SheetStep(2, at: step, "Bring back the code", result: workspace.map { $0.as.isEmpty ? "Signed in" : "Signed in as \($0.as)" }) {
                hint("Slack asks you to confirm, for “Slack CLI”. That's Slack's own tool, which Piopio uses to make \(name)'s app.")
                PasteField("Code from Slack", text: $code, busy: working) { signIn() }
            }
            if step > 1 { making }
            problem
        }
    }

    private var handSteps: some View {
        steps {
            SheetStep(1, at: step, "Make the app", result: "Opened") {
                hint("Slack's site opens with everything filled in. Choose your workspace, then press **Next** and **Create**.")
                Button("Open Slack's Site") { openSite() }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(working)
            }
            SheetStep(2, at: step, "Paste its bot key", result: "Pasted") {
                hint("In **Install App**, install it and copy the **Bot User OAuth Token**.")
                PasteField("Starts with xoxb-", text: $bot, secret: true) { check(bot, starts: "xoxb-") }
            }
            SheetStep(3, at: step, "Paste its connection key", result: slack?.place.map { "\(name), in \($0)" } ?? "It connects") {
                hint("In **Basic Information › App-Level Tokens**, generate one with **connections:write**.")
                PasteField("Starts with xapp-", text: $app, secret: true, busy: working) { if check(app, starts: "xapp-", goesOn: false) { connect() } }
            }
            SheetStep(4, at: step, "Send this code to \(name) in Slack") {
                hint("It says which account is yours. It works once, for an hour.")
                HStack(spacing: 12) {
                    Text(pairing.map(Self.grouped) ?? "…").font(.system(size: 20, weight: .semibold, design: .monospaced)).textSelection(.enabled)
                    Spacer(minLength: 8)
                    if pairing == nil, error != nil {
                        Button("Try Again") { newCode() }.buttonStyle(PillStyle(kind: .primary, compact: true))
                    } else {
                        Button("Copy and Open Slack") { copy(pairing ?? "") }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(pairing == nil)
                    }
                }
                .padding(.leading, 16).padding(.trailing, 12).padding(.vertical, 12)
                .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
            }
            problem
        }
    }

    /// Already signed in: which workspace, and one button that names it.
    @ViewBuilder private var next: some View {
        if choosing { places } else { steps { if working { making }; problem } }
    }

    private var choosing: Bool { !working && error == nil }

    /// The workspaces you're signed in to, and one more. The list is there with only one too, so you see where it goes
    /// before connecting (docs/design/channels/Connected.html, C).
    private var places: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Which workspace?").font(.system(size: 13, weight: .medium))
            VStack(spacing: 0) {
                ForEach(info?.workspaces ?? [], id: \.team) { w in
                    let picked = w.team == workspace?.team
                    place(w.workspace, w.as.isEmpty ? "You're signed in" : "You're \(w.as) there") {
                        Image(systemName: picked ? "largecircle.fill.circle" : "circle").font(.system(size: 14)).foregroundStyle(picked ? Color.accentColor : Color.dsFg3).accessibilityHidden(true)
                    } tile: {
                        Text(w.workspace.prefix(1).uppercased()).font(.system(size: 14, weight: .bold)).foregroundStyle(Color.dsInvFg)
                            .frame(width: 30, height: 30).background(Color.dsInv, in: RoundedRectangle(cornerRadius: 8, style: .continuous)).accessibilityHidden(true)
                    } action: { workspace = w }
                    .accessibilityAddTraits(picked ? .isSelected : [])
                    Rectangle().fill(Color.dsLine).frame(height: 0.5)
                }
                place("Another workspace…", "Sign in to one more", weight: .regular) { Color.clear } tile: {
                    Image(systemName: "plus").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                        .frame(width: 30, height: 30).overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1)).accessibilityHidden(true)
                } action: { another() }
            }
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
        }
        .padding(.horizontal, 22).padding(.top, 16)
    }

    private func place<Mark: View, Tile: View>(_ title: String, _ detail: String, weight: Font.Weight = .semibold, @ViewBuilder mark: () -> Mark, @ViewBuilder tile: () -> Tile, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 11) {
                mark().frame(width: 16, height: 16)
                tile()
                VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: title).font(.system(size: 14, weight: weight)).lineLimit(1)
                    Text(verbatim: detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12).padding(.vertical, 9).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func another() { workspace = nil; turn(to: .paste); askLine() }

    /// The button says where. A very long name would push Cancel out: the list above has it whole.
    private var connectTitle: String {
        guard let there = workspace?.workspace, there.count <= 32 else { return "Connect" }
        return "Connect to \(there)"
    }

    private var choices: some View {
        let places = [AgentChannels.Preferred.telegram, .slack].filter { p in info?.channels.contains { $0.id.rawValue == p.rawValue && $0.connected && $0.paired } ?? false } + [.inapp]
        return VStack(alignment: .leading, spacing: 0) {
            options("When \(name) has something for you, where should it write?", places, picked: prefer, title: \.title, detail: { $0 == before && before != .inapp ? "As now" : $0 == .inapp ? "Only a notification on this Mac" : "" }) { prefer = $0 }
            if error != nil { problem.padding(.horizontal, 22) }
        }
    }

    private var making: some View {
        HStack(spacing: 12) {
            if working { ProgressView().controlSize(.small).frame(width: 22, height: 22) } else { Image(systemName: "exclamationmark.triangle").foregroundStyle(Color.dsWarn).frame(width: 22, height: 22) }
            Text(working ? "Making \(name)\(workspace.map { " in \($0.workspace)" } ?? "")…" : "\(name) isn't there yet").font(.system(size: 13, weight: .medium))
            Spacer(minLength: 8)
            if !working { Button("Try Again") { make() }.buttonStyle(PillStyle(kind: .outline, compact: true)) }
        }
        .padding(.vertical, 12)
    }

    private var footer: some View {
        HStack(spacing: 8) {
            switch page {
            case .paste: link("Set It Up by Hand") { turn(to: .hand) }.disabled(working)
            case .hand where step < 3: link("Use the Short Way") { turn(to: .paste); if line == nil { askLine() } }.disabled(working)
            case .next where error != nil: link("Use Another Workspace") { another() }.disabled(working)
            // Slack keeps the request: Piopio can only stop waiting for it.
            case .waiting: link("Stop Waiting") { Task { try? await engine.spaceCall("channels.slackCancel", ChannelsSlackCancelParams(agent: agent)); await engine.loadChannels(agent); dismiss() } }
            default: EmptyView()
            }
            Spacer()
            switch page {
            case .done: Button("Done") { choose() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
            case .waiting: Button("Close") { dismiss() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
            case .next:
                Button("Cancel") { dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                if !working { Button(error == nil ? connectTitle : "Try Again") { make() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction) }
            default: Button("Cancel") { dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
            }
        }
        .padding(.horizontal, 22).padding(.vertical, 14)
        .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
        .padding(.top, 14)
    }

    // MARK: Pieces

    private func steps<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Group(subviews: content()) { rows in
                ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                    if i > 0 { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
                    row
                }
            }
        }
        .padding(.horizontal, 22).padding(.top, 12)
    }

    @ViewBuilder private var problem: some View {
        if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true).textSelection(.enabled).padding(.vertical, 10) }
    }

    private func hint(_ text: LocalizedStringKey) -> some View {
        Text(text).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
    }

    private func note(_ text: String) -> some View {
        Text(text).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(Color.dsTrack, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .padding(.horizontal, 22).padding(.top, 14)
    }

    private func link(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.accentColor)
    }

    private func field<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        HStack(spacing: 8) { content() }.modifier(FieldChrome())
    }

    private func options<ID: Hashable>(_ question: String, _ all: [ID], picked: ID?, title: @escaping (ID) -> String, detail: @escaping (ID) -> String, pick: @escaping (ID) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(question).font(.system(size: 13, weight: .medium)).padding(.bottom, 8)
            ForEach(Array(all.enumerated()), id: \.element) { i, id in
                if i > 0 { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
                Button { pick(id) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: id == picked ? "largecircle.fill.circle" : "circle").font(.system(size: 14)).foregroundStyle(id == picked ? Color.accentColor : Color.dsFg3)
                        Text(title(id)).font(.system(size: 13))
                        Spacer(minLength: 8)
                        Text(detail(id)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    .padding(.horizontal, 4).frame(minHeight: 36).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(id == picked ? .isSelected : [])
            }
        }
        .padding(.horizontal, 22).padding(.top, 14)
    }

    /// "7f3a 92c1 04be": easier to read, and it's taken with or without the spaces.
    static func grouped(_ code: String) -> String {
        stride(from: 0, to: code.count, by: 4).map { String(code.dropFirst($0).prefix(4)) }.joined(separator: " ")
    }

    // MARK: Work

    private func start() async {
        await engine.loadChannels(agent)
        guard page == nil else { return }
        guard let info else { page = .paste; error = "Piopio isn't ready yet. Try again in a moment."; return }
        before = info.preferred
        if DebugAutomation.enabled, let demo = ProcessInfo.processInfo.environment["PIOPIO_DEMO_SLACK"]?.split(separator: ":"), let there = demo.first.flatMap({ Page(rawValue: String($0)) }) {
            page = there
            step = demo.count > 1 ? Int(demo[1]) ?? 0 : 0
            workspace = info.workspaces.first
            if there == .paste { askLine() }
            if there == .hand, step == 3 { newCode() }
            if there == .done { prefer = info.preferred }
            return
        }
        if info.waiting != nil { page = .waiting; return }
        // The sheet was closed before the code was sent.
        if let slack, slack.connected, !slack.paired, slack.broken == nil { page = .hand; step = 3; newCode(); return }
        workspace = info.workspaces.first { $0.workspace == slack?.place } ?? info.workspaces.first
        page = workspace == nil ? .paste : .next
        if page == .paste { askLine() }
    }

    private func turn(to other: Page) { page = other; step = 0; error = nil }

    private func askLine() {
        line = nil
        run { line = try await engine.channelCall("channels.slackSignIn", Empty(), as: ChannelsSlackSignInResult.self).line }
    }

    private func signIn() {
        let typed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return }
        run {
            workspace = try await engine.channelCall("channels.slackCode", ChannelsSlackCodeParams(code: typed), as: SlackWorkspace.self)
            code = ""
            step = 2
            try await makeIt()
        }
    }

    private func make() { run { try await makeIt() } }

    private func makeIt() async throws {
        guard let workspace else { return }
        let made: ChannelsSlackMakeResult
        do {
            made = try await engine.channelCall("channels.slackMake", ChannelsSlackMakeParams(agent: agent, team: workspace.team), as: ChannelsSlackMakeResult.self)
        } catch {
            await engine.loadChannels(agent)
            // Its sign-in had ended: a new line to paste.
            if info?.workspaces.contains(where: { $0.team == workspace.team }) == false {
                turn(to: .paste)
                line = try? await engine.channelCall("channels.slackSignIn", Empty(), as: ChannelsSlackSignInResult.self).line
            }
            throw error
        }
        await engine.loadChannels(agent)
        if made.state == .waiting { page = .waiting } else { finished() }
    }

    private func openSite() {
        run {
            let page = try await engine.channelCall("channels.slackPage", ChannelsSlackPageParams(agent: agent), as: ChannelsSlackPageResult.self)
            guard let url = URL(string: page.url), url.scheme == "https", url.host() == "api.slack.com" else { return }
            NSWorkspace.shared.open(url)
            step = 1
        }
    }

    /// A key that isn't the one asked for is caught before anything is sent.
    @discardableResult private func check(_ key: String, starts: String, goesOn: Bool = true) -> Bool {
        guard key.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix(starts) else { error = "That isn't the key: it starts with \(starts)"; return false }
        error = nil
        if goesOn { step += 1 }
        return true
    }

    private func connect() {
        let keys = ChannelsSlackKeysParams.Keys(bot: bot.trimmingCharacters(in: .whitespacesAndNewlines), app: app.trimmingCharacters(in: .whitespacesAndNewlines))
        run {
            pairing = try await engine.channelCall("channels.slackKeys", ChannelsSlackKeysParams(agent: agent, keys: keys), as: ChannelsSlackKeysResult.self).code
            bot = ""; app = ""
            step = 3
            await engine.loadChannels(agent)
        }
    }

    private func newCode() {
        run { pairing = try await engine.channelCall("channels.slackKeys", ChannelsSlackKeysParams(agent: agent), as: ChannelsSlackKeysResult.self).code }
    }

    private func finished() {
        error = nil
        prefer = info?.preferred ?? .slack
        page = .done
    }

    private func choose() {
        guard prefer != info?.preferred, let channel = ChannelsPreferParams.Channel(rawValue: prefer.rawValue) else { return dismiss() }
        run {
            try await engine.spaceCall("channels.prefer", ChannelsPreferParams(agent: agent, channel: channel))
            await engine.loadChannels(agent)
            dismiss()
        }
    }

    private func run(_ work: @escaping @MainActor () async throws -> Void) {
        guard !working else { return }
        working = true
        error = nil
        Task { @MainActor in
            defer { working = false }
            do { try await work() } catch { self.error = words(error) }
        }
    }

    /// To the clipboard, and Slack in front: its app, or its page when it isn't installed.
    private func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        let app = URL(string: "slack://open")!
        NSWorkspace.shared.open(NSWorkspace.shared.urlForApplication(toOpen: app) != nil ? app : URL(string: "https://app.slack.com/client")!)
    }
}

/// A step of the sheet: done with its result, the one you're on with what to do, or still to come.
private struct SheetStep<Content: View>: View {
    let number: Int
    let current: Int
    let title: String
    let result: String?
    let content: Content

    init(_ number: Int, at current: Int, _ title: String, result: String? = nil, @ViewBuilder content: () -> Content) {
        self.number = number; self.current = current; self.title = title; self.result = result; self.content = content()
    }

    private var done: Bool { number <= current }
    private var now: Bool { number == current + 1 }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Group {
                if done { Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsFg) } else { Text("\(number)").font(.system(size: 12)).foregroundStyle(now ? Color.dsInvFg : Color.dsFg2) }
            }
            .frame(width: 22, height: 22)
            .background(now ? Color.dsInv : done ? Color.dsChip : .clear, in: Circle())
            .overlay { if !now, !done { Circle().strokeBorder(Color.dsLine, lineWidth: 1) } }
            .accessibilityLabel(done ? "Step \(number), done" : "Step \(number)")
            VStack(alignment: .leading, spacing: 10) {
                Text(title).font(.system(size: 13, weight: now || done ? .medium : .regular)).foregroundStyle(now || done ? Color.dsFg : Color.dsFg2).frame(minHeight: 22)
                if now { content }
            }
            Spacer(minLength: 0)
            if done, let result { Text(result).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(minHeight: 22) }
        }
        .padding(.vertical, 12)
    }
}

private struct FieldChrome: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.leading, 12).padding(.trailing, 6).frame(minHeight: 38)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
    }
}

/// A field with one button: Paste while it's empty, Continue once something is typed.
private struct PasteField: View {
    let placeholder: String
    @Binding var text: String
    let secret: Bool
    let busy: Bool
    let go: () -> Void

    init(_ placeholder: String, text: Binding<String>, secret: Bool = false, busy: Bool = false, go: @escaping () -> Void) {
        self.placeholder = placeholder; _text = text; self.secret = secret; self.busy = busy; self.go = go
    }

    var body: some View {
        HStack(spacing: 8) {
            Group {
                if secret { SecureField("", text: $text, prompt: hint) } else { TextField("", text: $text, prompt: hint) }
            }
            .textFieldStyle(.plain).font(.system(size: 12.5, design: .monospaced)).onSubmit(go)
            if busy { ProgressView().controlSize(.small).padding(.trailing, 6) } else {
                Button(text.isEmpty ? "Paste" : "Continue") {
                    if text.isEmpty { text = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
                    if !text.isEmpty { go() }
                }
                .buttonStyle(PillStyle(kind: .primary, compact: true))
            }
        }
        .modifier(FieldChrome())
        .disabled(busy)
    }

    private var hint: Text { Text(placeholder).foregroundStyle(Color.dsFg3) }
}

// MARK: - In its chat

/// Above the composer while a channel doesn't work: since when, why, and the way back.
struct ChannelBrokenCard: View {
    let agent: String
    let channel: ChannelStatus
    let reconnect: () -> Void

    var body: some View {
        if let broken = channel.broken {
            HStack(spacing: 12) {
                ChannelTile(channel.id, .warns)
                VStack(alignment: .leading, spacing: 1) {
                    Text("\(channel.name) stopped working at \(AgentChannelsGroup.since(broken.at))").font(.system(size: 13, weight: .semibold))
                    Text("\(broken.why.capitalizedFirst). Until you reconnect it, \(agent) writes to you here.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                Button("Reconnect", action: reconnect).buttonStyle(PillStyle(kind: .outline, compact: true))
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
            .frame(maxWidth: DS.column)
        }
    }
}

/// What it can use with everyone it talks to, to look through before letting someone in (CN6).
struct SharedMemorySheet: View {
    let engine: EngineController
    let summary: SessionSummary
    @Environment(\.dismiss) private var dismiss
    @State private var provider: String?
    @State private var bank: String?
    @State private var records: [MemoryRecordInfo]?
    @State private var limited = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                ChannelTile("person.2")
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(summary.title)'s shared memory").font(.system(size: 16, weight: .semibold))
                    Text("\(summary.title) can use this with everyone it talks to.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                }
            }
            .padding(.horizontal, 22).padding(.top, 20).padding(.bottom, 14)
            ScrollView {
                SetupGroup("", card: true) {
                    if let records {
                        if limited { plain("This memory can't list what it stores.") } else if records.isEmpty { plain("Nothing here yet") }
                        ForEach(records) { r in
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(r.text).font(.system(size: 13)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                                    Text([r.source?.title, BuildSessionView.relative(r.at)].compactMap { $0 }.joined(separator: " · ")).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                                }
                                Spacer(minLength: 8)
                                Button("Remove") { remove(r) }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48)
                        }
                    } else { plain("Reading it…") }
                }
                .padding(.horizontal, 22).padding(.vertical, 1)
            }
            .frame(maxHeight: 360).fixedSize(horizontal: false, vertical: true)
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).padding(.horizontal, 22).padding(.top, 8) }
            HStack {
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 22).padding(.vertical, 14)
        }
        .frame(width: 540)
        .background(Color.dsWin)
        .task { await load() }
    }

    private func plain(_ text: String) -> some View {
        Text(text).font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }

    private func load() async {
        guard let info = await engine.agentMemory(summary.ref), let shared = info.partitions.first(where: { $0.id == "shared" }) else { error = "Its memory can't be read now."; records = []; return }
        provider = info.provider
        bank = shared.bank
        let list = await engine.memoryList(provider: info.provider, bank: shared.bank)
        records = (list?.records ?? []).filter { $0.kind != "message" }
        limited = list?.limited ?? false
    }

    private func remove(_ r: MemoryRecordInfo) {
        guard let provider, let bank else { return }
        Task {
            do {
                try await engine.spaceCall("memory.forget", MemoryIdParams(provider: provider, bank: bank, id: r.id))
                error = nil
                await load()
            } catch { self.error = words(error) }
        }
    }
}
