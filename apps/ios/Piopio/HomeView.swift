import PiopioKit
import PiopioPhoneKit
import SwiftUI

enum Route: Hashable { case conversation(ContainerRef), project(String) }

/// One list (docs/spec/57 PP9): Needs you, Running, Projects, Agents, Chats.
struct HomeView: View {
    let menu: HomeMenu
    @State private var disconnecting = false
    @Environment(PhoneStore.self) private var store
    @State private var path: [Route] = []
    @State private var search = ""

    var body: some View {
        @Bindable var store = store
        NavigationStack(path: $path) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 22) {
                    places
                    if search.isEmpty { sections(store.home) } else { results }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
                .frame(maxWidth: 640).frame(maxWidth: .infinity)
            }
            .background(Color.ground).foregroundStyle(Color.fg)
            .navigationTitle("Piopio")
            .searchable(text: $search, prompt: "Search conversations")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    switch menu {
                    case .example(let leave, let setMac):
                        Menu("Example", systemImage: "ellipsis") {
                            Section("You're looking at an example") {
                                Button(store.mac.awake ? "Put the Mac to Sleep" : "Wake the Mac", systemImage: store.mac.awake ? "moon" : "sun.max") { setMac(!store.mac.awake) }
                                Button("Leave the Example", systemImage: "rectangle.portrait.and.arrow.right", action: leave)
                            }
                        }
                    case .paired(let mac, _):
                        Menu("Connection", systemImage: "ellipsis") {
                            Section("Connected to \(mac)") { Button("Disconnect This iPhone…", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { disconnecting = true } }
                        }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    if store.newChatPlaces.contains(.cloud) {
                        Menu("New chat", systemImage: "square.and.pencil") {
                            Button("In Your Cloud", systemImage: "cloud") { newChat(.cloud) }
                            Button("On Your Mac", systemImage: "desktopcomputer") { newChat(.mac) }.disabled(!store.mac.awake)
                        } primaryAction: { newChat(.cloud) }
                    } else {
                        Button("New chat", systemImage: "square.and.pencil") { newChat(.mac) }.disabled(!store.mac.awake)
                    }
                }
            }
            .navigationDestination(for: Route.self) { route in
                switch route {
                case .conversation(let ref): ConversationView(ref: ref)
                case .project(let id): ProjectView(id: id)
                }
            }
        }
        .alert(store.notice ?? "", isPresented: Binding(get: { store.notice != nil }, set: { if !$0 { store.notice = nil } })) { Button("OK") {} }
        .confirmationDialog("Disconnect this iPhone?", isPresented: $disconnecting, titleVisibility: .visible) {
            if case .paired(_, let disconnect) = menu { Button("Disconnect", role: .destructive, action: disconnect) }
        } message: { Text("It forgets its pairing. Remove it in Settings › Cloud on your Mac too, so it's gone from the list there.") }
        .onAppear {
            // `-open <id>` at launch: straight to a conversation, for captures.
            if let id = UserDefaults.standard.string(forKey: "open"), path.isEmpty {
                let kind: ContainerKind = id.hasPrefix("b_") ? .build : id.hasPrefix("thr_") ? .thread : .agent
                path = [.conversation(ContainerRef(kind: kind, id: id))]
            }
        }
    }

    private func newChat(_ place: Place) {
        Task { if let ref = await store.newChat(on: place) { path.append(.conversation(ref)) } }
    }

    @ViewBuilder private var places: some View {
        if let update = store.mac.update { Text(update).font(.subheadline).padding(14).frame(maxWidth: .infinity, alignment: .leading).background(Color.card, in: .rect(cornerRadius: 14)) }
        if store.unreached { unreachable }
        else if !store.loaded { ProgressView(store.mac.offline ? "Connecting to your cloud…" : "Loading…").font(.footnote).frame(maxWidth: .infinity).padding(.top, 60) }
        else {
            HStack(spacing: 14) {
                Label(store.mac.words, systemImage: store.mac.symbol)
                if !store.cloud.isEmpty { Label(store.cloud, systemImage: "cloud") }
            }
            .labelIconToTitleSpacing(5)
            .font(.footnote).foregroundStyle(Color.fg2).padding(.horizontal, 4)
        }
    }

    private var unreachable: some View {
        ContentUnavailableView("Can’t reach your cloud", systemImage: "wifi.slash", description: Text("Check this iPhone’s connection. It keeps trying.")).padding(.top, 60)
    }

    @ViewBuilder private func sections(_ home: HomeList) -> some View {
        if store.loaded, home.isEmpty {
            if store.mac.awake { ContentUnavailableView("Nothing yet", systemImage: "bubble.left", description: Text("Conversations from your Mac show here.")).padding(.top, 60) }
            else if store.mac.offline { unreachable }
            else { ContentUnavailableView("Your Mac is asleep", systemImage: "moon", description: Text("Its conversations show here once it wakes.")).padding(.top, 60) }
        }
        if !home.needsYou.isEmpty {
            section("Needs you", dot: true) {
                VStack(spacing: 8) {
                    ForEach(home.needsYou) { d in DecisionRow(decision: d) { if let s = store.summary(for: d) { path.append(.conversation(s.ref)) } } }
                }
            }
        }
        if !home.running.isEmpty { section("Running") { RowCard { ForEach(home.running) { SessionRow(session: $0, showsPlace: true) } } } }
        if !home.projects.isEmpty {
            section("Projects") {
                RowCard {
                    ForEach(home.projects) { p in
                        NavigationLink(value: Route.project(p.id)) {
                            Row(title: p.info.name, trailing: "\(p.sessions.count)") { Image(systemName: "folder").foregroundStyle(Color.fg2).frame(width: 28) }
                        }
                    }
                }
            }
        }
        if !home.agents.isEmpty { section("Agents") { RowCard { ForEach(home.agents) { SessionRow(session: $0) } } } }
        if !home.chats.isEmpty { section("Chats") { RowCard { ForEach(home.chats) { SessionRow(session: $0) } } } }
    }

    @ViewBuilder private var results: some View {
        let found = store.sessions.filter { $0.listedOnPhone && $0.title.localizedStandardContains(search) }
        if found.isEmpty { ContentUnavailableView.search(text: search) } else { RowCard { ForEach(found) { SessionRow(session: $0, showsPlace: true) } } }
    }

    private func section(_ title: String, dot: Bool = false, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                if dot { NeedsYouDot() }
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.fg2)
            }
            .padding(.horizontal, 4).accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
            content()
        }
    }
}

struct Row<Mark: View>: View {
    let title: String
    var subtitle: String?
    var trailing: String?
    @ViewBuilder var mark: Mark

    var body: some View {
        HStack(spacing: 12) {
            mark
            VStack(alignment: .leading, spacing: 1) {
                Text(title).foregroundStyle(Color.fg).lineLimit(2).multilineTextAlignment(.leading)
                if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(Color.fg2) }
            }
            Spacer(minLength: 8)
            if let trailing { Text(trailing).font(.footnote).foregroundStyle(Color.fg2) }
            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
        }
        .padding(.horizontal, 14).padding(.vertical, 11).frame(minHeight: 48).contentShape(.rect)
    }
}

struct SessionRow: View {
    let session: SessionSummary
    var showsPlace = false
    @Environment(PhoneStore.self) private var store

    var body: some View {
        NavigationLink(value: Route.conversation(session.ref)) {
            Row(title: session.title, subtitle: showsPlace ? place : nil, trailing: showsPlace ? nil : session.agent != nil ? session.place.label : Date(engine: session.updatedAt)?.short) {
                switch store.live[session.id] {
                case .running?: RunningRing().frame(width: 28)
                case .waitingApproval? where session.agent == nil: NeedsYouDot().frame(width: 28)
                default:
                    if session.agent != nil { AgentTile(id: session.ref.id, name: session.title) }
                    else { Image(systemName: session.ref.kind == .build ? "chevron.left.forwardslash.chevron.right" : "bubble.left").font(.subheadline).foregroundStyle(Color.fg2).frame(width: 28) }
                }
            }
        }
    }

    private var place: String {
        let folder = (session.projectPath ?? session.cwd).map { ($0 as NSString).lastPathComponent }
        return [folder, session.place.label].compactMap { $0 }.joined(separator: " · ")
    }
}

struct ProjectView: View {
    let id: String
    @Environment(PhoneStore.self) private var store

    var body: some View {
        let project = store.home.projects.first { $0.id == id }
        ScrollView {
            if let project, project.coordinator != nil || !project.sessions.isEmpty {
                // Its coordinator first, with how many of its threads wait on you; the threads are in it (docs/spec/61 CO14).
                RowCard {
                    if let coordinator = project.coordinator { CoordinatorRow(coordinator: coordinator, threads: project.grouped) }
                    ForEach(project.sessions) { SessionRow(session: $0) }
                }
                .padding(16).frame(maxWidth: 640).frame(maxWidth: .infinity)
            } else {
                ContentUnavailableView("No conversations yet", systemImage: "folder", description: Text("Start one in this project from your Mac."))
            }
        }
        .background(Color.ground)
        .navigationTitle(project?.info.name ?? "Project").navigationBarTitleDisplayMode(.inline)
    }
}

/// A project's coordinator (docs/spec/61), marked as on the Mac: how many of its threads wait on you, else the ring
/// while any works.
struct CoordinatorRow: View {
    let coordinator: SessionSummary
    let threads: CoordinatorThreads
    @Environment(PhoneStore.self) private var store

    var body: some View {
        NavigationLink(value: Route.conversation(coordinator.ref)) {
            Row(title: coordinator.title, subtitle: "Starts a thread for each piece of work", trailing: threads.waiting > 0 ? "\(threads.waiting)" : nil) {
                Group {
                    if threads.waiting > 0 { NeedsYouDot() }
                    else if threads.isWorking || store.live[coordinator.id] == .running { RunningRing() }
                    else { Image(systemName: "point.3.connected.trianglepath.dotted").font(.subheadline).foregroundStyle(Color.fg2) }
                }
                .frame(width: 28)
            }
        }
        .accessibilityValue(threads.waiting > 0 ? "\(threads.waiting) waiting on you" : "")
    }
}

/// Something that needs you, on Home: answered in place when the row shows all of it, else opened.
struct DecisionRow: View {
    let decision: Decision
    let open: () -> Void
    @Environment(PhoneStore.self) private var store

    var body: some View {
        let card = DecisionCard(decision)
        let reachable = store.reachable(decision.source.place)
        VStack(alignment: .leading, spacing: 10) {
            Button(action: open) {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("\(decision.source.title) · \(decision.source.place.label)").font(.footnote).foregroundStyle(Color.fg2)
                        Text(decision.title).font(.body.weight(.semibold)).foregroundStyle(Color.fg)
                    }
                    .multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            if card.fitsInARow {
                DecisionContent(content: decision.content)
                if reachable {
                    HStack(spacing: 8) {
                        ForEach(card.buttons) { a in
                            Button(a.label) { Task { await store.answer(decision, a) } }.buttonStyle(InkButton(primary: a.role == .allow, height: 44))
                        }
                    }
                    .disabled(store.answering.contains(decision.id))
                }
            }
            if reachable, card.answers.isEmpty { Text("Answer this on your Mac.").font(.footnote).foregroundStyle(Color.fg2) }
            if !reachable { Text("You can answer once your Mac is awake.").font(.footnote).foregroundStyle(Color.fg2) }
        }
        .padding(14).background(Color.card, in: .rect(cornerRadius: 14))
    }
}
