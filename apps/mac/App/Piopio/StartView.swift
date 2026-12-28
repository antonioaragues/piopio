import PiopioKit
import PiopioTranscript
import SwiftUI

// Start pages (docs/design/start-pages): each sidebar + opens a page for that kind in the main window. One layout for
// all of them: the kind, a title, one sentence, the composer card with the main action at its bottom right, then a
// "start from…" section and hints. Nothing is created until you start; what you type is kept as a draft.

// MARK: Drafts

/// What each start page holds while you write, saved under the engine home so it survives a relaunch.
@MainActor @Observable final class StartDrafts {
    static let shared = StartDrafts()
    /// The New conversation page's box is temporary (docs/spec/14 M4): its draft row says so.
    var temporaryChat = false

    struct Draft: Codable, Equatable {
        /// The message (chat) or the instructions (agent).
        var text = ""
        /// An agent's name.
        var name = ""
        var criteria = ""
        var instructions = ""
        var avatar = ""
        var template: String?
        /// An agent's schedule as a cron; empty for none.
        var schedule = ""

        init() {}

        /// Missing fields keep their defaults, so a draft saved by another version still opens.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
            name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
            criteria = try c.decodeIfPresent(String.self, forKey: .criteria) ?? ""
            instructions = try c.decodeIfPresent(String.self, forKey: .instructions) ?? ""
            avatar = try c.decodeIfPresent(String.self, forKey: .avatar) ?? ""
            template = try c.decodeIfPresent(String.self, forKey: .template)
            schedule = try c.decodeIfPresent(String.self, forKey: .schedule) ?? ""
        }
    }

    private var drafts: [String: Draft] = [:]
    private let url: URL

    init(home: URL = EngineClient.defaultHome()) {
        url = home.appending(path: "drafts/start.json")
        if let data = try? Data(contentsOf: url), let saved = try? JSONDecoder().decode([String: Draft].self, from: data) { drafts = saved }
    }

    subscript(kind: StartKind) -> Draft { self[key: kind.rawValue] }
    subscript(key key: String) -> Draft { drafts[key] ?? Draft() }

    func update(_ kind: StartKind, _ change: (inout Draft) -> Void) { update(key: kind.rawValue, change) }
    func update(key: String, _ change: (inout Draft) -> Void) {
        var draft = self[key: key]
        change(&draft)
        guard draft != self[key: key] else { return }
        drafts[key] = draft == Draft() ? nil : draft
        save()
    }

    func binding(_ kind: StartKind, _ field: WritableKeyPath<Draft, String>) -> Binding<String> { binding(key: kind.rawValue, field) }
    func binding(key: String, _ field: WritableKeyPath<Draft, String>) -> Binding<String> {
        Binding(get: { self[key: key][keyPath: field] }, set: { value in self.update(key: key) { $0[keyPath: field] = value } })
    }

    func clear(_ kind: StartKind) { clear(key: kind.rawValue) }
    func clear(key: String) {
        guard drafts[key] != nil else { return }
        drafts[key] = nil
        save()
    }

    /// Something typed, so the sidebar keeps a draft row for it.
    func hasContent(_ kind: StartKind) -> Bool { hasContent(key: kind.rawValue) }
    func hasContent(key: String) -> Bool {
        let d = self[key: key]
        return !(d.text + d.name + d.criteria + d.instructions).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The draft row's title: the name typed so far, or the kind's.
    func title(_ kind: StartKind) -> String {
        if kind == .chat, temporaryChat { return "Temporary chat" }
        let name = self[kind].name.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? kind.title : name
    }

    private func save() {
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try JSONEncoder().encode(drafts).write(to: url, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        } catch {}
    }
}

extension StartKind {
    var title: String {
        switch self {
        case .chat: "New conversation"
        case .agent: "New agent"
        case .project: "New project"
        }
    }

    var symbol: String {
        switch self {
        case .chat: "bubble.left"
        case .agent: "smallcircle.circle"
        case .project: "folder"
        }
    }
}

// MARK: Tokens (the handoff's, mapped onto the grey-ink ones; light and dark)

private enum StartStyle {
    static let column: CGFloat = 720
    static let gap: CGFloat = 28
    /// The dashed outline of the drop zone and of "Attach a file".
    static let dash = Color(nsColor: NSColor(name: nil) { a in
        a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor.white.withAlphaComponent(0.22) : NSColor(srgbRed: 0.81, green: 0.80, blue: 0.77, alpha: 1)
    })
    /// The kind tile and selected things: a soft wash of the accent.
    static let accentWash = Color.accentColor.opacity(0.12)
    static let accentFaint = Color.accentColor.opacity(0.06)
}

// MARK: Motion: the start page's composer becomes the conversation's

/// The namespace the start page's card and the conversation's composer share, so starting moves the card down into
/// place instead of cutting to the new view.
private struct ComposerSpaceKey: EnvironmentKey { static let defaultValue: Namespace.ID? = nil }
/// Back to where you were before the start page (Esc).
private struct StartBackKey: EnvironmentKey { static let defaultValue: (@MainActor @Sendable () -> Void)? = nil }

extension EnvironmentValues {
    var composerSpace: Namespace.ID? {
        get { self[ComposerSpaceKey.self] }
        set { self[ComposerSpaceKey.self] = newValue }
    }
    var startBack: (@MainActor @Sendable () -> Void)? {
        get { self[StartBackKey.self] }
        set { self[StartBackKey.self] = newValue }
    }
}

private struct ComposerMorph: ViewModifier {
    @Environment(\.composerSpace) private var space
    func body(content: Content) -> some View {
        if let space { content.matchedGeometryEffect(id: "composer", in: space, properties: .frame, anchor: .bottom) } else { content }
    }
}

extension View {
    /// Marks the composer whose place the start page's card moves into (one on screen at a time: a column's has no
    /// `composerSpace`).
    func composerMorph() -> some View { modifier(ComposerMorph()) }
}

enum StartMotion {
    /// Long enough to follow the card down, short enough not to wait for it.
    static let morph = Animation.smooth(duration: 0.42)
}

/// Opens what was just started, moving the composer down into place.
@MainActor private func morph(to target: SidebarItem, _ item: Binding<SidebarItem>) {
    withAnimation(StartMotion.morph) { item.wrappedValue = target }
}

// MARK: Page

/// The start page for one kind.
struct StartView: View {
    let engine: EngineController
    let kind: StartKind
    @Binding var item: SidebarItem

    var body: some View {
        StartColumn(top: kind == .agent ? 112 : 128) {
            switch kind {
            case .chat: ChatStart(engine: engine, item: $item)
            case .agent: AgentStart(engine: engine, item: $item)
            case .project: EmptyView() // RootView shows NewProjectPage, with the conversation it continues
            }
        }
        .id(kind)
    }
}

/// A new conversation (docs/spec/18 §4): one question and Home's box. ⌘N and Conversations' + open it with no project,
/// a project's + with that project chosen; the box's chip can still change where it goes. One page for both, so changing
/// the chip keeps what's typed and attached.
struct ConversationStart: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    /// The box's own target ("chat", "project:<id>", "agent:<id>"), so the header and the sidebar follow the chip.
    @AppStorage("homeTarget") private var targetRaw = "chat"
    @Environment(\.startBack) private var back
    /// A temporary chat (docs/spec/14 M4): the corner button, or New Temporary Chat (⌃⌘N) through the box.
    @State private var temporary = false
    /// What's in the box: a suggestion fills it, and they step back once you write your own.
    @State private var written = ""

    private var project: ProjectInfo? {
        guard targetRaw.hasPrefix("project:") else { return nil }
        let id = String(targetRaw.dropFirst(8))
        return engine.projects.first { $0.id == id && $0.missing != true }
    }

    var body: some View {
        // The question, the box, and where to begin (docs/spec/18 §20, docs/design/waiting): with no project, three
        // suggestions and your latest projects; in one, its last conversations and what this one uses.
        AskPage {
            if temporary, project == nil {
                TemporaryChatIcon(size: 19, weight: .light).foregroundStyle(Color.dsTemporary).frame(width: 44, height: 44)
                    .background(Color.dsTemporaryTint, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityHidden(true)
                    .padding(.bottom, 16)
                    // Above the title, which stays where it was.
                    .padding(.top, -60)
            }
            AskTitle(title)
            AskBox(engine: engine, item: $item, showsWhere: false, prominent: true, temporary: $temporary, written: $written)
            if let project { inProject(project) } else { noProject }
        }
        .temporaryCorner($temporary, shown: targetRaw == "chat")
        .onExitCommand { back?() }
        // The sidebar marks where it goes: the project's row, or Conversations. Not once it has started (the box
        // resets its chip to no project as it opens the new conversation).
        .onChange(of: targetRaw) { _, raw in
            guard item == .start(.chat) || { if case .newSession = item { true } else { false } }() else { return }
            let next: SidebarItem = raw.hasPrefix("project:") ? .newSession(String(raw.dropFirst(8))) : .start(.chat)
            if next != item { item = next }
        }
    }

    /// "What's next in Tesis?"; "What's on your mind?" with no project; "Temporary chat".
    private var title: String {
        if let project { return "What's next in \(project.name)?" }
        return temporary ? "Temporary chat" : "What's on your mind?"
    }

    // MARK: In a project

    /// Its last conversations, to pick up, and what this one uses: linked folders and memory, which open the project's
    /// settings.
    @ViewBuilder private func inProject(_ place: ProjectInfo) -> some View {
        let recent = Array(engine.sessions(in: place).filter(\.listed).sorted { $0.updatedAt > $1.updatedAt }.prefix(3))
        if !recent.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                StartRowsLabel("Pick up where we left off")
                ForEach(recent, id: \.ref.id) { s in
                    StartRow(symbol: "bubble.left", title: s.title, trailing: BuildSessionView.relative(s.updatedAt), help: "Open “\(s.title)”") { item = .session(s.ref.id) }
                }
            }
            .padding(.top, 22)
        }
        uses(place).padding(.top, 16).padding(.leading, 12)
        // A project just made with no instructions (docs/spec/18 §17): they're written here, or later.
        if FreshProjects.shared.ids.contains(place.id), engine.sessions(in: place).isEmpty {
            instructionsLine(place).padding(.top, 14).padding(.leading, 12)
        }
    }

    /// "I'll also use 2 linked folders and what I remember from here."
    @ViewBuilder private func uses(_ place: ProjectInfo) -> some View {
        let linked = (place.folders ?? []).filter { $0.missing != true }.count
        let memory = FileManager.default.fileExists(atPath: ProjectFile.memory.url(place).path)
        if linked > 0 || memory {
            HStack(spacing: 4) {
                Text("I'll also use")
                if linked > 0 {
                    TextLink("\(linked) linked folder\(linked == 1 ? "" : "s")", help: "Every conversation here can use them") {
                        NotificationCenter.default.post(name: .projectSettings, object: place.id)
                    }
                }
                if linked > 0, memory { Text("and") }
                if memory {
                    TextLink("what I remember from here", help: "What its conversations keep for each other (NOTES.md)") {
                        NotificationCenter.default.post(name: .projectSettings, object: place.id + "|memory")
                    }
                }
            }
            .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
        }
    }

    /// "Instructions for every conversation here go in AGENTS.md. Write them": the project's settings, on the editor
    /// (18 §19).
    private func instructionsLine(_ p: ProjectInfo) -> some View {
        HStack(spacing: 4) {
            Text("Instructions for every conversation here go in AGENTS.md.")
            TextLink("Write them", help: "Edit \(p.name)'s AGENTS.md") { NotificationCenter.default.post(name: .projectSettings, object: p.id + "|instructions") }
        }
        .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
    }

    // MARK: With no project

    private var latest: [ProjectInfo] {
        Array(engine.projects.filter { $0.missing != true }
            .sorted { (engine.sessions(in: $0).map(\.updatedAt).max() ?? $0.addedAt) > (engine.sessions(in: $1).map(\.updatedAt).max() ?? $1.addedAt) }
            .prefix(3))
    }

    private var suggestions: [StartSuggestion] { StartSuggestion.all(latest: temporary ? nil : latest.first) }

    @ViewBuilder private var noProject: some View {
        let all = suggestions
        let own = !written.isEmpty && !all.contains { $0.text == written }
        VStack(alignment: .leading, spacing: 0) {
            ForEach(all) { s in
                StartRow(symbol: s.symbol, title: s.title, detail: s.detail, on: written == s.text, help: "Writes it in the box; nothing is sent") {
                    written = written == s.text ? "" : s.text
                    // About a project: it goes there, so Piopio can read it.
                    if let project = s.project { targetRaw = "project:" + project }
                }
            }
        }
        .padding(.top, 20)
        // They'd replace what you wrote.
        .disabled(own).opacity(own ? 0.45 : 1)
        if !temporary, !latest.isEmpty {
            FlowLayout(spacing: 8) {
                Text("Or start in").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(height: 28)
                ForEach(latest) { p in
                    Pill(symbol: "folder", text: p.name, help: "New conversation in \(p.name)") { targetRaw = "project:" + p.id }
                }
            }
            .padding(.top, 16).padding(.leading, 12)
        }
    }
}

/// A way to begin, under the New conversation page's box: choosing it writes `text` in the box, to change or send.
struct StartSuggestion: Identifiable {
    let symbol: String
    let title: String
    let detail: String
    let text: String
    var project: String?
    var id: String { title }

    /// The first is about your latest project, when there's one: code to explain, or a folder to look through.
    static func all(latest: ProjectInfo?) -> [StartSuggestion] {
        let first: StartSuggestion = if let latest {
            latest.branch != nil
                ? .init(symbol: "folder", title: "Explain \(latest.name)", detail: "how it's laid out and what looks fragile",
                        text: "Explain this project to me: how it's laid out, how to run it and what looks fragile. Only read; don't change anything.", project: latest.id)
                : .init(symbol: "folder", title: "Look through \(latest.name)", detail: "what's in it and what needs you",
                        text: "Look through this folder and tell me what's in it and what needs my attention. Only read; don't change anything.", project: latest.id)
        } else {
            .init(symbol: "lightbulb", title: "Understand something", detail: "in plain words, at your pace",
                  text: "Explain something to me in plain words, one step at a time. First ask me what, and how much I already know.")
        }
        return [
            first,
            .init(symbol: "doc.on.doc", title: "Sort out some documents", detail: "you attach them, I make sense of them",
                  text: "Go through these documents and tell me what needs my attention."),
            .init(symbol: "bubble.left", title: "Think something through", detail: "I ask, you answer, we end with a draft",
                  text: "Help me think something through. Ask me one question at a time, and finish with a draft."),
        ]
    }
}

// MARK: One question (New conversation, New project)

/// A page with one question (docs/design/waiting): a 640pt column, left-aligned. The title starts at the same height on
/// every one of them, whatever goes under it (docs/design/sections).
struct AskPage<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        GeometryReader { g in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) { content }
                    .frame(maxWidth: 640, alignment: .leading)
                    .padding(.horizontal, 32)
                    .padding(.top, max(64, min(240, g.size.height * 0.234)))
                    .padding(.bottom, 48)
                    .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }
}

struct AskTitle: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        PageHeading(text)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.bottom, 24)
    }
}

struct StartRowsLabel: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.leading, 12).padding(.bottom, 6).accessibilityAddTraits(.isHeader)
    }
}

/// One way to begin: its glyph, what it is, a few words more, and when on the right.
struct StartRow: View {
    let symbol: String
    let title: String
    var detail = ""
    var trailing = ""
    var on = false
    let help: String
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18).accessibilityHidden(true)
                (Text(title).fontWeight(.semibold).foregroundColor(Color.dsFg) + Text(detail.isEmpty ? "" : " · \(detail)").foregroundColor(Color.dsFg2))
                    .font(.system(size: 13)).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 12)
                if !trailing.isEmpty { Text(trailing).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize() }
            }
            .padding(.horizontal, 12).frame(height: 44)
            .background(on || hovering ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(help)
        .accessibilityAddTraits(on ? [.isSelected] : [])
    }
}

/// An underlined word in a sentence that opens something.
struct TextLink: View {
    let title: String
    let help: String
    let action: () -> Void
    init(_ title: String, help: String = "", action: @escaping () -> Void) { self.title = title; self.help = help; self.action = action }
    var body: some View {
        Button(action: action) { Text(title).underline().foregroundStyle(Color.dsFg) }.buttonStyle(.plain).help(help)
    }
}

/// The one centered column every start page uses: 720 wide, 28 between blocks.
struct StartColumn<Content: View>: View {
    let top: CGFloat
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: StartStyle.gap) { content }
                .padding(.horizontal, 32)
                .padding(.top, top)
                .padding(.bottom, 64)
                .frame(maxWidth: StartStyle.column + 64)
                .frame(maxWidth: .infinity)
        }
    }
}

// MARK: Shared parts

/// The 24pt tile with the kind's icon in the accent, and its name (or the project's, for a new session).
private struct KindLabel: View {
    let symbol: String
    let text: String
    init(kind: StartKind) { symbol = kind.symbol; text = kind.title }
    init(symbol: String, text: String) { self.symbol = symbol; self.text = text }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.accentColor)
                .frame(width: 24, height: 24)
                .background(StartStyle.accentWash, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg2)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The kind, the title (text or the name field) and the one-sentence description.
struct StartHeader<Title: View>: View {
    let kind: StartKind
    let description: String
    @ViewBuilder var title: Title

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            KindLabel(kind: kind).padding(.bottom, 4)
            title
            Text(description).font(.system(size: 15)).lineSpacing(4.5).foregroundStyle(Color.dsFg2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private enum TitleFont {
    static let font = Font.system(size: 34, weight: .bold)
    static let tracking: CGFloat = -0.68
}

struct TitleText: View {
    let text: String
    var body: some View {
        Text(text).font(TitleFont.font).tracking(TitleFont.tracking).foregroundStyle(Color.dsFg)
            .accessibilityAddTraits(.isHeader)
    }
}

/// An agent's name, typed in place as the title: no border, the placeholder in the same style.
struct TitleField: View {
    let placeholder: String
    @Binding var text: String
    var focused: FocusState<StartField?>.Binding
    let onSubmit: () -> Void

    var body: some View {
        TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(Color.dsFg3))
            .textFieldStyle(.plain)
            .font(TitleFont.font)
            .tracking(TitleFont.tracking)
            .foregroundStyle(Color.dsFg)
            .focused(focused, equals: .name)
            .onSubmit(onSubmit)
            .accessibilityLabel(placeholder)
    }
}

enum StartField: Hashable { case name, text, extra }

/// The composer card: the text, anything extra inside it, and a footer with settings on the left and the main action
/// at the bottom right.
private struct ComposerCard<Extra: View, Leading: View, Action: View>: View {
    /// What went wrong, as the strip on top of the card (docs/design/grey "Composer notice"); ✕ clears it.
    var error: Binding<String?> = .constant(nil)
    @ViewBuilder var text: AnyView
    @ViewBuilder var extra: Extra
    @ViewBuilder var leading: Leading
    @ViewBuilder var action: Action

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let message = error.wrappedValue {
                ComposerNoticeStrip(notice: ComposerNotice(id: "start", symbol: "exclamationmark.triangle", title: message, dismiss: { error.wrappedValue = nil }), radius: 16)
            }
            text
            extra
            HStack(spacing: 8) {
                leading
                Spacer(minLength: 8)
                action
            }
            .padding(.top, 10).padding(.horizontal, 12).padding(.bottom, 12)
        }
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
        .shadow(color: .black.opacity(0.04), radius: 1, y: 1)
        .shadow(color: .black.opacity(0.04), radius: 12, y: 8)
        .composerMorph()
    }
}

/// The card's text: 16pt, no border, a placeholder. Return submits when `returnSubmits`; ⇧↩ adds a line; ⌘↩ always
/// submits.
private struct CardText: View {
    let placeholder: String
    @Binding var text: String
    var focused: FocusState<StartField?>.Binding
    var field: StartField = .text
    var returnSubmits = false
    var minHeight: CGFloat = 56
    var escape: (() -> Void)?
    let submit: () -> Void

    var body: some View {
        ZStack(alignment: .topLeading) {
            if text.isEmpty {
                Text(placeholder).font(.system(size: 15)).foregroundStyle(Color.dsFg3).padding(.leading, 5).allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            TextEditor(text: $text)
                .font(.system(size: 15))
                .scrollContentBackground(.hidden)
                .focused(focused, equals: field)
                .frame(minHeight: minHeight, maxHeight: 220)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(placeholder)
                .onKeyPress(.return, phases: .down) { press in
                    if press.modifiers.contains(.command) || (returnSubmits && press.modifiers.isEmpty) { submit(); return .handled }
                    return .ignored
                }
                .onKeyPress(.escape) {
                    guard let escape else { return .ignored }
                    escape()
                    return .handled
                }
        }
        .padding(.horizontal, 20 - 5)
        .padding(.top, 18)
    }
}

/// The page's main action: dark, 36pt, radius 8, the label with its shortcut. Grey while it can't run yet.
struct MainAction: View {
    let title: String
    var busy = false
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if busy { ProgressView().controlSize(.mini) }
                Text(title)
            }
        }
        .buttonStyle(MainActionStyle(enabled: enabled && !busy))
        .keyboardShortcut(.return, modifiers: .command)
        .disabled(!enabled || busy)
    }
}

private struct MainActionStyle: ButtonStyle {
    let enabled: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(enabled ? Color.dsInvFg : Color.dsFg2)
            .padding(.horizontal, 14)
            .frame(height: 36)
            .background(enabled ? Color.dsInv : Color.dsTrack, in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
            .opacity(configuration.isPressed ? 0.75 : 1)
            .contentShape(Rectangle())
    }
}

/// The round 36pt send button: dark once there is something to send (the same on Chat and New session).
private struct SendCircle: View {
    let enabled: Bool
    var busy = false
    var label = "Send"
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if busy { ProgressView().controlSize(.mini) }
                else { Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold)) }
            }
            .foregroundStyle(enabled ? Color.dsInvFg : Color.dsFg2)
            .frame(width: 36, height: 36)
            .background(enabled ? Color.dsInv : Color.dsTrack, in: Circle())
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled || busy)
        .keyboardShortcut(.return, modifiers: .command)
        .accessibilityLabel(label)
        .help("\(label) (↩)")
    }
}

/// A footer selector: an icon, its value and a small chevron; a grey fill on hover.
private struct FooterSelector: View {
    let symbol: String?
    let title: String
    var body: some View {
        HStack(spacing: 5) {
            if let symbol { Image(systemName: symbol).font(.system(size: 12)) }
            Text(title)
            Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg3)
        }
        .font(.system(size: 13))
        .foregroundStyle(Color.dsFg2)
        .frame(height: 36)
    }
}

/// "Section title" in 13/600, with something on the right.
private struct SectionHeader<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg2).accessibilityAddTraits(.isHeader)
            Spacer()
            trailing
        }
    }
}

extension SectionHeader where Trailing == EmptyView {
    init(title: String) { self.init(title: title) { EmptyView() } }
}

/// The page's hints, 13pt muted, separated by dots.
private struct Hints: View {
    let items: [String]
    var body: some View {
        Text(items.joined(separator: "   ·   ")).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// What went wrong, and that nothing was lost.
struct StartError: View {
    let text: String?
    var body: some View {
        if let text {
            Label(text, systemImage: "exclamationmark.circle").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// "36 min", "5 d", "now".
private func age(_ iso: String) -> String {
    let seconds = Date().timeIntervalSince(MainSidebar.date(iso))
    if seconds < 60 { return "now" }
    if seconds < 3600 { return "\(Int(seconds / 60)) min" }
    if seconds < 86_400 { return "\(Int(seconds / 3600)) h" }
    return "\(Int(seconds / 86_400)) d"
}

// MARK: Chat

/// New chat.
private struct ChatStart: View {
    let engine: EngineController
    private let mode = StartKind.chat
    @Binding var item: SidebarItem
    private var drafts: StartDrafts { .shared }
    @State private var attachments: [PendingAttachment] = []
    @State private var model: ModelRef?
    @State private var showModels = false
    /// What the chat is about: a project (a chat in its folder).
    @State private var context: Context?
    @State private var sending = false
    @State private var error: String?
    /// The chat made for a message that then failed to send, so Retry doesn't make another.
    @State private var pending: ContainerRef?
    @FocusState private var focus: StartField?

    enum Context: Hashable { case project(String) }

    private var text: String { drafts[mode].text }
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canSend: Bool { !sending && !trimmed.isEmpty }

    var body: some View {
        StartHeader(kind: mode, description: "A conversation keeps its own history. Move it into a project whenever it grows into a subject.") {
            TitleText(text: "What's on your mind?")
        }
        VStack(alignment: .leading, spacing: 12) {
            ComposerCard(error: $error) {
                AnyView(CardText(placeholder: "Ask anything…", text: drafts.binding(mode, \.text), focused: $focus, returnSubmits: true, submit: send))
            } extra: {
                if !attachments.isEmpty { attachmentTiles.padding(.horizontal, 20).padding(.top, 8) }
            } leading: {
                AttachButton(pick: attach, size: 36)
            } action: {
                modelSelector
                sendButton
            }
        }
        contextSection
        Hints(items: ["\(QuickChatShortcut.current.label) Quick Chat from any app", "↩ send", "⇧↩ new line"])
        Color.clear.frame(height: 0)
            .onAppear { focus = .text }
    }

    // MARK: Chat

    private var modelSelector: some View {
        Button { showModels = true } label: { FooterSelector(symbol: nil, title: modelLabel(model ?? engine.preferredModel)) }
            .buttonStyle(SelectorStyle())
            .help("The model for this chat")
            .popover(isPresented: $showModels, arrowEdge: .bottom) {
                ModelPicker(engine: engine, selected: model ?? engine.preferredModel, agents: true) { m in model = m; showModels = false }
            }
    }

    private var sendButton: some View {
        SendCircle(enabled: canSend, busy: sending, action: send)
    }

    private var attachmentTiles: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(attachments) { a in
                    HStack(spacing: 6) {
                        Image(systemName: a.isImage ? "photo" : "doc").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                        Text(a.name).font(.system(size: 12)).foregroundStyle(Color.dsFg).lineLimit(1)
                        Button { attachments.removeAll { $0.id == a.id } } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg3) }
                            .buttonStyle(.plain).accessibilityLabel("Remove attachment \(a.name)")
                    }
                    .padding(.horizontal, 10).frame(height: 30)
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                }
            }
        }
    }

    /// Projects to talk about, and a file to attach.
    @ViewBuilder private var contextSection: some View {
        let areas = Areas.shared.set
        let projects = areas.showsProjects ? Array(engine.projects.prefix(6)) : []
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "Talk about something you already have")
            FlowLayout(spacing: 8) {
                ForEach(projects) { p in
                    ContextChip(symbol: "folder", title: p.name, on: context == .project(p.id), help: "Chat in \(p.name): it can read the folder's files") {
                        context = context == .project(p.id) ? nil : .project(p.id)
                    }
                }
                ContextChip(symbol: "paperclip", title: "Attach a file", on: false, dashed: true, help: "Images, PDFs or text files", action: attach)
            }
            if let context { Text(contextNote(context)).font(.system(size: 13)).foregroundStyle(Color.dsFg2) }
        }
    }

    private func contextNote(_ context: Context) -> String {
        switch context {
        case .project(let id): "The chat opens in \(engine.projects.first { $0.id == id }?.name ?? "the project") and can read its files. It's listed under the project."
        }
    }

    private func modelLabel(_ ref: ModelRef?) -> String {
        engine.model(ref).map(ModelChip.short) ?? ref?.id ?? "Choose a model"
    }

    // MARK: Actions

    /// The +: files, or a folder's readable files (as the conversation's + does), from one panel.
    private func attach() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = true
        guard panel.runModal() == .OK else { return }
        for url in panel.urls {
            if url.hasDirectoryPath {
                let (files, note) = AttachmentLoader.folder(url)
                attachments.append(contentsOf: files)
                if let note { error = note }
                continue
            }
            do { attachments.append(try AttachmentLoader.load(url)) } catch { self.error = error.localizedDescription }
        }
    }

    private func send() {
        guard canSend else { return }
        error = nil
        sending = true
        Task {
            defer { sending = false }
            await sendChat()
        }
    }

    private func sendChat() async {
        let message = trimmed
        let created: ContainerRef?
        if let pending { created = pending } else {
            switch context {
            case .project(let id):
                guard let project = engine.projects.first(where: { $0.id == id }) else { error = "That project isn't available any more. Pick another, or none."; return }
                created = try? await engine.createBuildSession(in: project, workOn: .current, mode: nil, model: model, profile: .chat)
            case nil:
                created = await engine.createThread(model: model)
            }
        }
        guard let ref = created else {
            error = "Couldn't start the chat because the engine isn't connected. Nothing was created, and your message is kept."
            return
        }
        pending = ref
        let thread = engine.thread(ref)
        await thread.open()
        guard await thread.send(message, attachments: attachments.map(\.attachment)) else {
            let failed = thread.error ?? "Couldn't send"
            error = (failed.hasSuffix(".") ? failed : failed + ".") + " Your message is kept; try again."
            return
        }
        try? await engine.refreshCatalog()
        switch ref.kind {
        case .build: morph(to: .session(ref.id), $item)
        default: morph(to: .chat(ref.id), $item)
        }
        // Cleared once the page has moved on, so it doesn't flash empty first.
        drafts.clear(.chat)
        attachments = []
        pending = nil
    }
}

/// A 36pt pill: an icon and a name. Selected: an accent outline on a faint wash. "Attach a file" is dashed.
private struct ContextChip: View {
    let symbol: String
    let title: String
    let on: Bool
    var dashed = false
    let help: String
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(on ? Color.accentColor : Color.dsFg2)
                Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
            }
            .padding(.horizontal, 14)
            .frame(height: 36)
            .background(on ? StartStyle.accentFaint : (hovering ? Color.dsChip : Color.dsCard), in: Capsule())
            .overlay {
                if dashed { Capsule().strokeBorder(StartStyle.dash, style: StrokeStyle(lineWidth: 1, dash: [4, 3])) }
                else { Capsule().strokeBorder(on ? Color.accentColor : Color.dsLine, lineWidth: on ? 1.5 : 1) }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(help)
        .accessibilityAddTraits(on ? [.isSelected] : [])
    }
}

// MARK: Recent folders (Home's project menu)

/// A folder on this Mac that looks like somewhere you work: git repos in the usual places, and folders the pi CLI used.
struct RecentFolder: Identifiable, Hashable, Sendable {
    let url: URL
    let branch: String?
    let modified: Date
    var id: String { url.path }

    /// "~/Proyectos/piopio".
    var path: String { url.path.replacingOccurrences(of: FileManager.default.homeDirectoryForCurrentUser.path, with: "~") }

    nonisolated static func scan() -> [RecentFolder] {
        // Not what apps keep in ~/Library, such as Piopio's own worktrees.
        let library = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library").path + "/"
        return CodeFolders.scan(limit: 40).folders.filter { !$0.url.path.hasPrefix(library) }.map { RecentFolder(url: $0.url, branch: branch($0.url), modified: $0.modified) }
    }

    /// The checked-out branch from .git/HEAD, or nil without git.
    nonisolated static func branch(_ url: URL) -> String? {
        guard let head = try? String(contentsOf: url.appending(path: ".git/HEAD"), encoding: .utf8) else { return nil }
        let line = head.trimmingCharacters(in: .whitespacesAndNewlines)
        return line.hasPrefix("ref: refs/heads/") ? String(line.dropFirst(16)) : String(line.prefix(7))
    }
}

// MARK: Agent

/// New agent: icon and name as the title, what it should do in your words, and a template to start
/// from. Only the name is required.
private struct AgentStart: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    private var drafts: StartDrafts { .shared }
    @State private var templates: [AgentTemplate] = []
    @State private var creating = false
    @State private var error: String?
    @FocusState private var focus: StartField?
    /// Where it runs (docs/spec/30 CT1): this Mac, unless you pick your cloud (offered once one is connected).
    @State private var inCloud = false
    /// piopio trying on jobs (docs/spec/18 §21): one every few seconds while nothing is chosen or typed.
    @State private var piopio = Piopio(job: .secretary)

    private var draft: StartDrafts.Draft { drafts[.agent] }
    private var name: String { draft.name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var instructions: String { draft.text.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// Only its name, which it keeps, and which goes with it wherever you reach it: Slack's app takes the one it has when
    /// it's made. With no instructions (and no template) it interviews you and sets itself up (docs/spec/19 S2).
    private var canCreate: Bool { !name.isEmpty }

    /// A template or your own words settle what it's for: piopio stops changing jobs.
    private var settled: Bool { draft.template != nil || !instructions.isEmpty }

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            StartHeader(kind: .agent, description: "Give it a name and say what it should do, or leave that to it: it asks you a few questions and sets itself up. It remembers what you teach it and reaches you only when something matters.") {
                HStack(spacing: 14) {
                    AvatarPicker(avatar: drafts.binding(.agent, \.avatar), size: CGSize(width: 44, height: 44))
                    TitleField(placeholder: "Name your agent", text: drafts.binding(.agent, \.name), focused: $focus) { focus = .text }
                }
            }
            PiopioPerch(model: piopio, size: 76, bubbleBeside: true)
                .padding(.top, 22).padding(.trailing, 6)
                .help("piopio, trying on jobs. Click for another.")
        }
        VStack(alignment: .leading, spacing: 12) {
            ComposerCard(error: $error) {
                AnyView(CardText(placeholder: "What should it do? In your own words, e.g. “\(piopio.job?.example ?? PiopioJob.secretary.example)” Or leave it empty: it will ask you.", text: drafts.binding(.agent, \.text), focused: $focus, minHeight: 84, submit: create))
            } extra: {
                EmptyView()
            } leading: {
                // When it acts is set in Automations (docs/spec/27 AU3): a template's (or a draft's) schedule shows as
                // the automation it will make, which you can drop here but not edit.
                if !draft.schedule.isEmpty { TemplateAutomation(cron: drafts.binding(.agent, \.schedule)) }
                HStack(spacing: 5) {
                    Image(systemName: "bell").font(.system(size: 12))
                    Text("Notifies you in Piopio")
                }
                .font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.horizontal, 6)
                .help("It writes to you here, with a Mac notification. To talk on Telegram or Slack too, open its Setup once it's made.")
                if engine.cloudConnected {
                    Menu {
                        Button { inCloud = false } label: { Label("This Mac", systemImage: inCloud ? "" : "checkmark") }
                        Button { inCloud = true } label: { Label("Cloud", systemImage: inCloud ? "checkmark" : "") }
                    } label: {
                        Text(inCloud ? "Runs in your cloud" : "Runs on this Mac").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    }
                    .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().padding(.leading, 4)
                    .help(inCloud ? "Keeps going with your Mac off. Can't open files or apps on this Mac." : "Stops while your Mac sleeps or is off.")
                } else {
                    Text("Runs on this Mac").font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.leading, 4)
                }
            } action: {
                MainAction(title: "Create ⌘↩", busy: creating, enabled: canCreate, action: create)
                    .help(!canCreate ? "Give it a name first" : instructions.isEmpty && draft.template == nil ? "Create it: it asks you what it's for" : "Create the agent")
            }
        }
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "Start from a template")
            TemplateGrid(templates: ordered, selected: draft.template, owner: HomeView.firstName) { pick($0) }
        }
        Color.clear.frame(height: 0)
            .task {
                await engine.loadCloud()
                templates = await engine.agentTemplates()
                focus = name.isEmpty ? .name : .text
            }
            .task {
                if let job = PiopioJob.forTemplate(draft.template) { piopio.wear(job) }
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(2.8))
                    if !settled, let job = piopio.job { piopio.wear(job.next) }
                }
            }
            .onChange(of: draft.text) { _, text in piopio.typed(text) }
    }

    /// From scratch first, then a briefing, a watcher, an assistant, a coach and a helper.
    private var ordered: [AgentTemplate] {
        let order = ["daily-briefing", "research-watcher", "personal-assistant", "habit-coach", "family-helper"]
        return templates.sorted { (order.firstIndex(of: $0.id) ?? 9) < (order.firstIndex(of: $1.id) ?? 9) }
    }

    /// A template brings its automation, and drafts the name, icon and instructions unless you wrote your own.
    private func pick(_ t: AgentTemplate?) {
        if let job = PiopioJob.forTemplate(t?.id) { piopio.wear(job) }
        let previous = templates.first { $0.id == draft.template }
        drafts.update(.agent) { d in
            d.template = t?.id
            d.schedule = t?.schedule ?? ""
            if d.name.isEmpty || templates.contains(where: { $0.name == d.name }) { d.name = t?.name ?? "" }
            if d.avatar.isEmpty || templates.contains(where: { $0.avatar == d.avatar }) { d.avatar = t?.avatar ?? "" }
            let untouched = d.text.isEmpty || d.text == previous.map { Self.draft($0) }
            if untouched { d.text = t.map { Self.draft($0) } ?? "" }
        }
    }

    /// A template's instructions with your first name in place of {owner}.
    private static func draft(_ t: AgentTemplate) -> String {
        (t.instructions ?? t.description).replacingOccurrences(of: "{owner}", with: HomeView.firstName)
    }

    private func create() {
        guard !creating else { return }
        // ⌘↩ from what it should do: the cursor goes to what's missing.
        guard canCreate else { focus = .name; return }
        creating = true
        error = nil
        let schedule: Nullable<String> = draft.schedule.isEmpty ? .null : .value(draft.schedule)
        Task {
            defer { creating = false }
            do {
                let ref = try await engine.createAgent(name: name, template: draft.template, avatar: draft.avatar.trimmingCharacters(in: .whitespaces), instructions: instructions, schedule: schedule)
                // Made here, then sent up (it starts on this Mac either way, docs/spec/30 §3.3).
                if inCloud && engine.cloudConnected {
                    do { _ = try await engine.moveAgent(ref, to: .cloud) } catch {
                        self.error = "It was made on this Mac, but couldn't move to your cloud: " + ((error as? EngineError)?.message ?? String(describing: error))
                    }
                }
                UserDefaults.standard.set("Chat", forKey: "agentTab")
                drafts.clear(.agent)
                morph(to: .agent(ref.id), $item)
            } catch {
                self.error = ((error as? EngineError)?.message ?? String(describing: error)) + " Nothing was created, and what you typed is kept."
            }
        }
    }
}

/// The automation a template (or a draft) comes with, in words ("Weekdays at 8:00"): made with the agent, then
/// changed or paused in Automations like any other. The × drops it.
private struct TemplateAutomation: View {
    @Binding var cron: String

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "clock").font(.system(size: 12))
            Text(CronText.describe(cron))
            Button { cron = "" } label: { Image(systemName: "xmark").font(.system(size: 9, weight: .bold)) }
                .buttonStyle(.plain).foregroundStyle(Color.dsFg3)
                .help("Don't make this automation")
                .accessibilityLabel("Don't make this automation")
        }
        .font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.horizontal, 6)
        .help("Makes this automation with the agent. Change or pause it later in Automations, or just ask the agent.")
    }
}

/// Templates as a 3-column radio group of tiles: icon, name, what it does, when it runs.
private struct TemplateGrid: View {
    let templates: [AgentTemplate]
    let selected: String?
    let owner: String
    let pick: (AgentTemplate?) -> Void

    private var all: [AgentTemplate?] { [nil] + templates.map { Optional($0) } }

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 3), spacing: 12) {
            ForEach(all, id: \.?.id) { t in tile(t) }
        }
        .focusable()
        .focusEffectDisabled()
        .onKeyPress(.rightArrow) { move(1) }
        .onKeyPress(.downArrow) { move(3) }
        .onKeyPress(.leftArrow) { move(-1) }
        .onKeyPress(.upArrow) { move(-3) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Templates")
    }

    private func move(_ step: Int) -> KeyPress.Result {
        let i = all.firstIndex { $0?.id == selected } ?? 0
        let next = min(max(i + step, 0), all.count - 1)
        pick(all[next])
        return .handled
    }

    private func tile(_ t: AgentTemplate?) -> some View {
        let on = t?.id == selected
        return Button { pick(t) } label: {
            HStack(alignment: .top, spacing: 10) {
                AvatarGlyph(avatar: t?.avatar ?? "symbol:square.and.pencil", size: 15, color: on ? .accentColor : .dsFg2)
                    .frame(width: 28, height: 28)
                    .background(on ? StartStyle.accentWash : Color.dsTrack, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text(t?.name ?? "From scratch").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
                    Text(t?.description ?? "Instructions you write").font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Text(t?.schedule.map(CronText.describe) ?? "When you message it").font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
            .background(on ? StartStyle.accentFaint : Color.dsCard, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? Color.accentColor : Color.dsLine, lineWidth: on ? 1.5 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isSelected] : [])
        .accessibilityLabel(t?.name ?? "From scratch")
        .accessibilityHint(t?.description ?? "Instructions you write")
    }
}


/// "Or start in": a project, as a hairline capsule.
private struct Pill: View {
    let symbol: String
    let text: String
    let help: String
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: symbol).font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                Text(text).lineLimit(1).truncationMode(.tail)
            }
            .font(.system(size: 12)).foregroundStyle(hovering ? Color.dsFg : Color.dsFg2)
            .padding(.horizontal, 11).frame(height: 28)
            .frame(maxWidth: 220).fixedSize(horizontal: true, vertical: false)
            .background(hovering ? Color.dsChip : Color.clear, in: Capsule())
            .overlay(Capsule().strokeBorder(Color.dsLine, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(help)
    }
}
